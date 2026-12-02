/**
 * The sync engine: it runs the rules of ./rules.ts against the device's songs (./device.ts), what
 * the device remembers (./memory.ts) and the music App Service (./service.ts). It works with no
 * Account (it does nothing), offline (it waits and tries again), and after a failure half way: every
 * step is written down before the next, and a change read from the service is taken again until the
 * device has written it. A song is only ever removed from the device when the Account holds it, or
 * when the person deleted it or chose so.
 *
 * Tabs: every talk with the service runs under one lock that all tabs of the app share, and each
 * record is changed in one step from what is stored at that moment, so two tabs neither send the
 * same change twice nor write over each other's records.
 */
import type { SerializedSong } from '$core/Songs/Song.svelte';
import type { DeviceLibrary } from './device';
import type {
  AccountRecord,
  Session,
  SongPlace,
  SongRecord,
  SongRefusal,
  SyncMemory,
} from './memory';
import {
  READ_EVERY_MS,
  agreed,
  anythingWaiting,
  catchUpAfter,
  contentWaiting,
  fetchedEffect,
  firstSignInOffer,
  folderChangeEffect,
  folderNameForService,
  folderSortOrder,
  holding,
  keptBothName,
  movingTogether,
  newSongRecord,
  placeForNewSong,
  refusalHolds,
  resolved,
  roomLeft,
  signOutPlan,
  songChangeEffect,
  songMark,
  unnamedFolderEffect,
  unnamedSongEffect,
  waitAfterNoAnswer,
  whatToSend,
  afterPut,
  type ConflictChoice,
  type FirstSignInOffer,
  type NewSongPlace,
  type SongEffect,
  type SongMark,
} from './rules';
import {
  CHANGES_PAGE_DEFAULT,
  SONG_FILE_MAX_BYTES,
  isServiceId,
  type Allowance,
  type Answer,
  type Change,
  type DeletedSong,
  type FolderChange,
  type MusicService,
  type ProfileId,
  type ServiceError,
  type ServiceErrorCode,
  type SongVersion,
} from './service';
import { decodeSongFile, encodeSongFile } from './songFile';
import { serializedCopy } from '$core/Songs/songLibrary';
import type { SyncLock, TabChannel } from './tabs';

export interface SyncClock {
  now(): number;
  /** Runs `task` after `ms`; the answer cancels it. */
  after(ms: number, task: () => void): () => void;
}

export const REAL_CLOCK: SyncClock = {
  now: () => Date.now(),
  after(ms, task) {
    const handle = setTimeout(task, ms);
    return () => clearTimeout(handle);
  },
};

export interface SyncEngineParts {
  readonly service: MusicService;
  readonly memory: SyncMemory;
  readonly device: DeviceLibrary;
  readonly lock: SyncLock;
  readonly clock?: SyncClock;
  readonly tabs?: TabChannel;
}

/** What an interface reads of sync. A song absent from `songs` is a Local Song. */
export interface SyncState {
  readonly session: Session;
  readonly allowance: Allowance | null;
  /** The place the person last chose for a new song. */
  readonly lastPlace: SongPlace;
  readonly songs: ReadonlyMap<string, SongMark>;
  /** How many songs have something waiting to be sent: an edit, a deletion or a move. */
  readonly waiting: number;
  /**
   * How many of those wait to leave the Account: deleted on this device, or moved back to it,
   * and the service not told yet.
   */
  readonly leaving: number;
  /** The songs changed on another device, for which the person has to pick a version. */
  readonly changedElsewhere: readonly string[];
  readonly activity: {
    readonly busy: boolean;
    /** The last try got no answer. */
    readonly offline: boolean;
    /** No call is made before this time, by the device's clock, after a refusal or no answer. */
    readonly retryAt: number | null;
  };
  /** The offer, once, to move this device's songs to the Account. */
  readonly firstSignInOffer: FirstSignInOffer | null;
  /** A sign-out stopped because these songs could not be sent: keep them, or remove them. */
  readonly signOut: { readonly waiting: readonly string[] } | null;
  /** Songs deleted on another device while this one had an edit of them: kept here, as Local. */
  readonly keptAsLocal: readonly string[];
}

export const SIGNED_OUT_STATE: SyncState = {
  session: { kind: 'signed-out' },
  allowance: null,
  lastPlace: 'account',
  songs: new Map(),
  waiting: 0,
  leaving: 0,
  changedElsewhere: [],
  activity: { busy: false, offline: false, retryAt: null },
  firstSignInOffer: null,
  signOut: null,
  keptAsLocal: [],
};

export type SignOutOutcome =
  /** `kept`: songs changed after the person was asked, kept on this device as Local Songs. */
  | { readonly kind: 'signed-out'; readonly kept: readonly string[] }
  /** These songs could not be sent: finishSignOut says whether to keep them, as Local Songs. */
  | { readonly kind: 'waiting'; readonly songs: readonly string[] }
  /** Another Account is on the device now than the one the person asked to leave: nothing done. */
  | { readonly kind: 'account-changed' }
  | { readonly kind: 'not-signed-in' };

/**
 * A sign-out stopped on songs that could not be sent, as the person is asked about them: the
 * Account, and each song with the edit it had then. The answer is about these alone.
 */
interface StoppedSignOut {
  readonly account: ProfileId;
  readonly edits: ReadonlyMap<string, number>;
}

/** A song a move to the Account sent, which the service would not take as it is. */
export interface RefusedMove {
  readonly id: string;
  readonly refusal: SongRefusal;
}

export type MoveOutcome =
  /**
   * The move is recorded, and the pass that sends it has ended. `songs` are the songs that moved
   * together; of them, `done` the service has answered for (it holds them, or let them go),
   * `waiting` it has not answered for yet (no answer, or it asked the device to wait), and
   * `refused` it would not take.
   */
  | {
      readonly kind: 'moved';
      readonly songs: readonly string[];
      readonly done: readonly string[];
      readonly waiting: readonly string[];
      readonly refused: readonly RefusedMove[];
    }
  /** These songs were changed on another device: the person picks a version first. */
  | { readonly kind: 'choose-first'; readonly songs: readonly string[] }
  | { readonly kind: 'not-signed-in' }
  /** The Allowance has no room for every song that moves together: `needed`, `room`. None moved. */
  | {
      readonly kind: 'no-room';
      readonly allowance: Allowance;
      readonly needed: number;
      readonly room: number;
    }
  /** Another Account is on the device than the one the person was asked about: none moved. */
  | { readonly kind: 'account-changed' }
  /** These songs changed after the person was asked about them: none moved. */
  | { readonly kind: 'song-changed'; readonly songs: readonly string[] };

/**
 * A move back to this device as the person is asked about it: the Account, and each Synced Song
 * that moves with the edit it has then. The answer holds for these alone (moveToDevice).
 */
export interface MoveQuestion {
  readonly account: ProfileId;
  readonly edits: ReadonlyMap<string, number>;
}

/**
 * Who a question about where songs go was asked for: the Account signed in as it was shown. An
 * answer holds only while the same Account is signed in; the engine checks it under its lock.
 */
export interface AccountQuestion {
  /** null: the question was asked while nobody was signed in. */
  readonly account: ProfileId | null;
}

/** The place a person chose for a new song in the question that asked its name. */
export interface ChosenPlace extends AccountQuestion {
  readonly place: SongPlace;
}

/** Why a new song was not kept where the person chose: it stays on this device. */
export type NotKept = Extract<MoveOutcome, { readonly kind: 'no-room' | 'account-changed' }>;

/** Where a song added on this device went (songAdded). */
export interface AddedSong {
  readonly place: SongPlace;
  /** Why it is not where the person chose, or null when it is, or nobody chose. */
  readonly notKept: NotKept | null;
}

/** What became of the answer to the first sign-in offer (answerFirstSignInOffer). */
export type OfferOutcome =
  | MoveOutcome
  /** "Not now": nothing moved, and the offer is not made again. */
  | { readonly kind: 'later' }
  /** Another tab answered it first: nothing was done. */
  | { readonly kind: 'answered' };

/** The songs a person can choose to move to the Account (songsToMove). */
export interface MoveChoice {
  /** This device's Local Songs, newest first. */
  readonly songs: readonly string[];
  /** For each of them, the other Local Songs that move with it: a chart's song [0037]. */
  readonly together: ReadonlyMap<string, readonly string[]>;
  /** How many more songs the Allowance has room for, or null before it is counted. */
  readonly room: number | null;
}

export type MoveAsk =
  | { readonly kind: 'ask'; readonly question: MoveQuestion; readonly songs: readonly string[] }
  | Extract<MoveOutcome, { readonly kind: 'choose-first' | 'not-signed-in' }>;

/** A move recorded under the lock, before its pass. */
interface RecordedMove {
  readonly kind: 'recorded';
  readonly profile: ProfileId;
  readonly songs: readonly string[];
}

/** A pass stops at an answer that no step can go past: no answer, a refusal, a sign-in ended. */
class PassStopped extends Error {
  constructor(readonly reason: ServiceError) {
    super(reason.code);
  }
}

function need<T, C extends ServiceErrorCode>(answer: Answer<T, C>): T {
  if (answer.ok) return answer.value;
  throw new PassStopped(answer.error);
}

/** Whether a song is on its way to `profile`'s Account: the service has never held it. */
function onItsWay(record: SongRecord, profile: ProfileId): boolean {
  return record.account === profile && record.intent === 'synced' && record.version === 0;
}

export class SyncEngine {
  private readonly service: MusicService;
  private readonly memory: SyncMemory;
  private readonly device: DeviceLibrary;
  private readonly lock: SyncLock;
  private readonly clock: SyncClock;
  private readonly tabs: TabChannel | undefined;
  private current: SyncState = SIGNED_OUT_STATE;
  private readonly listeners = new Set<(state: SyncState) => void>();
  private cancelTimer: (() => void) | null = null;
  private stopListening: (() => void) | null = null;
  private busy = false;
  private offline = false;
  private touched = false;
  private sent = false;
  private lastPassAt = 0;
  private keptAsLocal: string[] = [];
  private signOutWaiting: StoppedSignOut | null = null;
  private stopped = false;

  constructor(parts: SyncEngineParts) {
    this.service = parts.service;
    this.memory = parts.memory;
    this.device = parts.device;
    this.lock = parts.lock;
    this.clock = parts.clock ?? REAL_CLOCK;
    this.tabs = parts.tabs;
  }

  get state(): SyncState {
    return this.current;
  }

  /** Calls `listener` with the state now and on every change; the answer stops it. */
  subscribe(listener: (state: SyncState) => void): () => void {
    this.listeners.add(listener);
    listener(this.current);
    return () => this.listeners.delete(listener);
  }

  /** Starts: hears the other tabs, asks the service who is signed in, and syncs. */
  async start(): Promise<void> {
    this.stopped = false;
    this.stopListening =
      this.tabs?.listen(() => {
        void this.refreshState().then(() => this.device.refreshed());
      }) ?? null;
    await this.refreshState();
    await this.refreshSignIn();
  }

  stop(): void {
    this.stopped = true;
    this.cancelTimer?.();
    this.cancelTimer = null;
    this.stopListening?.();
    this.stopListening = null;
  }

  // What an interface asks.

  /** The place to preselect where a prompt asks a new song's name, or that one with none gets. */
  placeForNewSong(prompted: boolean): NewSongPlace {
    const { session, lastPlace, allowance } = this.current;
    return placeForNewSong({
      signedIn: session.kind === 'signed-in',
      prompted,
      lastPlace,
      allowance,
    });
  }

  /** Whether the person has to pick a version before any change to the song [0037]. */
  mustChooseFirst(id: string): boolean {
    return this.current.songs.get(id)?.status === 'changed-elsewhere';
  }

  /** The Account's version held beside the device's, to listen to before picking. */
  async heldVersion(id: string): Promise<SerializedSong | null> {
    return (await this.memory.song(id))?.other?.song ?? null;
  }

  /** Who is signed in, as the service says now: called at start and when a sign-in returns. */
  async refreshSignIn(): Promise<void> {
    await this.lock.run(async () => {
      if ((await this.memory.device()).endOwed && !(await this.payEndOwed())) return;
      let answer: Awaited<ReturnType<MusicService['signIn']['current']>>;
      try {
        answer = await this.service.signIn.current();
      } catch {
        return;
      }
      const { session } = await this.memory.device();
      if (!answer.ok) {
        // Offline or limited, the device goes on as it last knew.
        const { error } = answer;
        if (error.code === 'ACCOUNT_REFUSED' && session.kind !== 'signed-out')
          await this.setSession({
            kind: 'refused',
            profile: session.profile,
            reason: error.reason,
          });
        return;
      }
      if (!answer.value.signedIn) {
        if (session.kind === 'signed-in' || session.kind === 'refused')
          await this.setSession({ kind: 'ended', profile: session.profile });
        return;
      }
      const { profile } = answer.value;
      // Another Account's songs, left by a sign-in that ended without a sign-out, leave the
      // device as at a sign-out, and those not sent stay as Local Songs (chosen).
      if (session.kind !== 'signed-out' && session.profile.id !== profile.id)
        await this.leaveAccount(session.profile.id, new Map());
      await this.setSession({ kind: 'signed-in', profile });
    });
    await this.publish();
    await this.pass(false);
  }

  /**
   * A song was added on this device, with the place the person chose, or none where no prompt
   * asked. Answers where it went, or null when nobody is signed in and nobody was asked about it.
   * A choice holds only for the Account it was asked for, and "In my account" only while the
   * Allowance has room for the song and what moves with it: otherwise the song stays on this
   * device, and the answer says why.
   */
  async songAdded(id: string, chosen?: ChosenPlace): Promise<AddedSong | null> {
    // One after another, in the order they were added, so that each counts the songs before it.
    const placed = await this.lock.run(() => this.placeNewSong(id, chosen));
    if (placed !== null) await this.publish();
    return placed;
  }

  private async placeNewSong(id: string, chosen?: ChosenPlace): Promise<AddedSong | null> {
    const profile = await this.signedInProfile();
    if (chosen !== undefined && chosen.account !== profile)
      return { place: 'device', notKept: { kind: 'account-changed' } };
    if (profile === null) return null;
    const account =
      chosen === undefined
        ? await this.memory.account(profile)
        : await this.memory.changeAccount(profile, (stored) => ({
            ...stored,
            lastPlace: chosen.place,
          }));
    // The songs on their way take room that the service has not counted yet: an import of many
    // songs fills the Allowance as it goes, and those past it stay on the device.
    const onTheirWay = (await this.memory.songs()).filter(
      (record) => record.id !== id && onItsWay(record, profile)
    ).length;
    const { allowance } = account;
    const place =
      chosen?.place ??
      placeForNewSong({
        signedIn: true,
        prompted: false,
        lastPlace: account.lastPlace,
        allowance: allowance === null ? null : { ...allowance, used: allowance.used + onTheirWay },
      }).place;
    if (place === 'device') return { place, notKept: null };
    // A chart goes with the song it is played over: the room counts both.
    const noRoom = await this.noRoomFor(profile, [id]);
    if (noRoom !== null) return { place: 'device', notKept: chosen === undefined ? null : noRoom };
    return (await this.toAccount(profile, [id], this.clock.now())).includes(id)
      ? { place: 'account', notKept: null }
      : { place: 'device', notKept: null };
  }

  /** A song was saved on this device: an edit, a rename, a move to another folder. */
  async songSaved(id: string): Promise<void> {
    const now = this.clock.now();
    const record = await this.memory.changeSong(id, (stored) =>
      stored?.intent === 'synced'
        ? { ...stored, changed: true, edit: stored.edit + 1, editedAt: now }
        : stored
    );
    if (record !== undefined) await this.publish();
  }

  /**
   * A song was deleted on this device. Told to the other tabs even for a Local Song, which sync
   * holds no record of: a list of songs open in one of them follows it.
   */
  async songRemoved(id: string): Promise<void> {
    await this.memory.changeSong(
      id,
      (stored) => stored && { ...stored, intent: 'deleted', other: null }
    );
    await this.publish();
  }

  /** A folder was made, renamed or given another sort order on this device. */
  async folderSaved(id: string): Promise<void> {
    const profile = await this.signedInProfile();
    await this.memory.changeFolder(id, (stored) => {
      if (stored !== undefined) return { ...stored, pending: 'put', refused: false };
      return profile === null
        ? undefined
        : { id, account: profile, pending: 'put', refused: false };
    });
    await this.publish();
  }

  /** A folder was removed on this device. */
  async folderRemoved(id: string): Promise<void> {
    await this.memory.changeFolder(
      id,
      (stored) => stored && { ...stored, pending: 'remove', refused: false }
    );
    await this.publish();
  }

  /**
   * Moves Local Songs to the Account, each chart with the song it is played over, when the
   * Allowance has room for all of them; and sends them, answering once the service has answered.
   * With `question`, the Account the person chose them for, nothing moves unless it is the one
   * signed in.
   */
  async moveToAccount(ids: readonly string[], question?: AccountQuestion): Promise<MoveOutcome> {
    const recorded = await this.lock.run(async (): Promise<RecordedMove | MoveOutcome> => {
      const profile = await this.signedInProfile();
      if (profile === null) return { kind: 'not-signed-in' };
      if (question !== undefined && question.account !== profile)
        return { kind: 'account-changed' };
      const noRoom = await this.noRoomFor(profile, ids);
      if (noRoom !== null) return noRoom;
      return { kind: 'recorded', profile, songs: await this.toAccount(profile, ids, 0) };
    });
    if (recorded.kind !== 'recorded') return recorded;
    return this.sendMove(recorded, 'account');
  }

  /**
   * What moving songs back to this device asks the person about: the Account and the songs as
   * they are now, which the answer is given for (moveToDevice). A song changed on another device
   * waits for a pick.
   */
  async askToDevice(ids: readonly string[]): Promise<MoveAsk> {
    const { session } = await this.memory.device();
    if (session.kind === 'signed-out') return { kind: 'not-signed-in' };
    const account = session.profile.id;
    const moving = movingTogether(ids, await this.device.songs(), 'device');
    const records = await this.syncedRecords(moving, account);
    const conflicted = records.flatMap((record) => (record.other === null ? [] : [record.id]));
    if (conflicted.length > 0) return { kind: 'choose-first', songs: conflicted };
    return {
      kind: 'ask',
      question: { account, edits: new Map(records.map((record) => [record.id, record.edit])) },
      songs: moving,
    };
  }

  /**
   * Moves Synced Songs back to this device [0037]: they leave the Account, and every other
   * device keeps its copy as a Local Song. A song changed on another device waits for a pick.
   * With `question`, the person's answer to askToDevice, nothing moves unless the same Account
   * is on the device and every song that moves is as it was when they were asked. Answers once
   * the service has answered.
   */
  async moveToDevice(ids: readonly string[], question?: MoveQuestion): Promise<MoveOutcome> {
    const recorded = await this.lock.run(async (): Promise<RecordedMove | MoveOutcome> => {
      const { session } = await this.memory.device();
      if (session.kind === 'signed-out') return { kind: 'not-signed-in' };
      const account = session.profile.id;
      if (question !== undefined && question.account !== account)
        return { kind: 'account-changed' };
      const moving = movingTogether(ids, await this.device.songs(), 'device');
      const records = await this.syncedRecords(moving, account);
      const conflicted = records.flatMap((record) => (record.other === null ? [] : [record.id]));
      if (conflicted.length > 0) return { kind: 'choose-first', songs: conflicted };
      if (question !== undefined) {
        const now = new Map(records.map((record) => [record.id, record.edit]));
        const changed = [...new Set([...now.keys(), ...question.edits.keys()])].filter(
          (id) => now.get(id) !== question.edits.get(id)
        );
        if (changed.length > 0) return { kind: 'song-changed', songs: changed };
      }
      for (const id of moving)
        await this.memory.changeSong(id, (stored) =>
          stored?.intent === 'synced' && stored.account === account
            ? { ...stored, intent: 'local' }
            : stored
        );
      return { kind: 'recorded', profile: account, songs: moving };
    });
    if (recorded.kind !== 'recorded') return recorded;
    return this.sendMove(recorded, 'device');
  }

  /**
   * The person's pick for a song changed on another device [0037]. `thisDevice` is the words
   * "this device" in the person's language, which name the copy that keeping both makes.
   */
  async resolveConflict(id: string, choice: ConflictChoice, thisDevice: string): Promise<void> {
    await this.lock.run(async () => {
      const record = await this.memory.song(id);
      if (record?.other == null) return;
      const deviceSong = await this.device.song(id);
      // The copy is made before the device's song is written over, so a stop between the two
      // leaves two songs and never none. It is a copy (songLibrary.ts): what the song was
      // published as stays with the song that keeps its ID.
      if (choice === 'both' && deviceSong !== null)
        await this.device.copySong(
          serializedCopy({
            ...deviceSong,
            id: null,
            name: keptBothName(deviceSong.name, thisDevice),
          })
        );
      if (choice !== 'device') await this.device.writeSong({ ...record.other.song, id });
      await this.memory.changeSong(id, (stored) =>
        stored?.other == null ? stored : resolved(stored, stored.other, choice)
      );
    });
    this.device.refreshed();
    await this.publish();
    void this.pass(false);
  }

  /**
   * The Local Songs the person can choose to move to the Account, with what moves with each and
   * the room left, counted as moveToAccount counts it; null while nobody is signed in.
   */
  async songsToMove(): Promise<MoveChoice | null> {
    const profile = await this.signedInProfile();
    if (profile === null) return null;
    const songs = await this.device.songs();
    const local = await this.localSongs();
    const isLocal = new Set(local);
    const together = new Map(
      local.map((id) => [
        id,
        movingTogether([id], songs, 'account').filter(
          (other) => other !== id && isLocal.has(other)
        ),
      ])
    );
    const { allowance } = await this.memory.account(profile);
    const onTheirWay = (await this.memory.songs()).filter((record) =>
      onItsWay(record, profile)
    ).length;
    return {
      songs: local,
      together,
      room: allowance === null ? null : roomLeft(allowance, onTheirWay),
    };
  }

  /**
   * The answer to the first sign-in offer, given for `question`'s Account: the songs to move, or
   * none for "not now"; the songs are sent as moveToAccount sends them. The offer counts as
   * answered only when the answer is acted on: "not now", or a move recorded. Nothing is done when
   * another Account is signed in, when another tab answered first, when the Allowance has no room
   * for every song that moves (a chart with its song, counting the songs on their way), or when
   * none of the songs is still a Local Song; the offer is then made again.
   */
  async answerFirstSignInOffer(
    ids: readonly string[],
    question: AccountQuestion
  ): Promise<OfferOutcome> {
    const recorded = await this.lock.run(async (): Promise<RecordedMove | OfferOutcome> => {
      const profile = await this.signedInProfile();
      if (profile === null) return { kind: 'not-signed-in' };
      if (question.account !== profile) return { kind: 'account-changed' };
      if ((await this.memory.account(profile)).offerAnswered) return { kind: 'answered' };
      const answered = () =>
        this.memory.changeAccount(profile, (stored) => ({ ...stored, offerAnswered: true }));
      if (ids.length === 0) {
        await answered();
        return { kind: 'later' };
      }
      const local = new Set(await this.localSongs());
      const still = ids.filter((id) => local.has(id));
      if (still.length === 0) return { kind: 'song-changed', songs: [...ids] };
      const noRoom = await this.noRoomFor(profile, still);
      if (noRoom !== null) return noRoom;
      const songs = await this.toAccount(profile, still, 0);
      await answered();
      return { kind: 'recorded', profile, songs };
    });
    if (recorded.kind === 'recorded') return this.sendMove(recorded, 'account');
    await this.publish();
    return recorded;
  }

  /**
   * Signs out [0037] of `account` (the one signed in when left out): sends what waits, then
   * removes the Account's Synced Songs from the device; Local Songs stay. When some could not be
   * sent, nothing is removed yet: the answer names them, and finishSignOut or cancelSignOut
   * follows the person's answer.
   */
  async signOut(account?: ProfileId): Promise<SignOutOutcome> {
    const { session } = await this.memory.device();
    if (session.kind === 'signed-out') return { kind: 'not-signed-in' };
    const leaving = session.profile.id;
    if (account !== undefined && account !== leaving) return { kind: 'account-changed' };
    await this.pass(true);
    const waiting = (await this.memory.songs()).filter(
      (record) => record.account === leaving && contentWaiting(record)
    );
    if (waiting.length > 0) {
      this.signOutWaiting = {
        account: leaving,
        edits: new Map(waiting.map((record) => [record.id, record.edit])),
      };
      await this.publish();
      return { kind: 'waiting', songs: waiting.map((record) => record.id) };
    }
    return this.endSignOut(leaving, new Map(), false);
  }

  /**
   * Ends the sign-out stopped on songs that could not be sent, keeping them as Local Songs, or
   * not. The answer is the person's about the songs they were shown: a song changed since, or
   * one that waits and was not shown, stays on this device as a Local Song; and when another
   * Account is on the device now, nothing is done.
   */
  async finishSignOut(keepWaiting: boolean): Promise<SignOutOutcome> {
    const stopped = this.signOutWaiting;
    if (stopped === null) return { kind: 'not-signed-in' };
    return this.endSignOut(stopped.account, stopped.edits, !keepWaiting);
  }

  async cancelSignOut(): Promise<void> {
    this.signOutWaiting = null;
    await this.publish();
  }

  /**
   * Whether nothing is owed to the service of an earlier sign-out: what is owed is paid now. A
   * sign-in waits for it, or the sign-in it starts would be the one ended.
   */
  async settleSignOut(): Promise<boolean> {
    return this.lock.run(
      async () => !(await this.memory.device()).endOwed || (await this.payEndOwed())
    );
  }

  /** Reads what changed and sends what waits now, without holding edits back. */
  syncNow(): Promise<void> {
    return this.pass(true);
  }

  /** Reads and sends as the engine would on its own: held edits stay held. */
  nudge(): Promise<void> {
    return this.pass(false);
  }

  /** The Synced Songs deleted in the last 30 days. */
  async recentlyDeleted(): Promise<readonly DeletedSong[] | null> {
    try {
      const answer = await this.service.deletedSongs.list();
      return answer.ok ? answer.value.songs : null;
    } catch {
      return null;
    }
  }

  /** Brings a deleted Synced Song back, for every device; it counts again against the Allowance. */
  async restoreDeleted(id: string): Promise<ServiceError | null> {
    let answer: Awaited<ReturnType<MusicService['deletedSongs']['restore']>>;
    try {
      answer = await this.service.deletedSongs.restore({ id });
    } catch {
      return { code: 'NO_ANSWER' };
    }
    if (!answer.ok) return answer.error;
    await this.pass(false);
    return null;
  }

  // The pass: read what changed, then send what waits.

  private async pass(flush: boolean): Promise<void> {
    if (this.stopped) return;
    await this.lock.run(async () => {
      const { session, endOwed } = await this.memory.device();
      if (endOwed) await this.payEndOwed();
      if (session.kind !== 'signed-in') return;
      const profile = session.profile.id;
      if ((await this.memory.account(profile)).retryAt > this.clock.now()) return;
      this.busy = true;
      try {
        this.sent = false;
        await this.readChanges(profile);
        await this.sendFolders(profile);
        await this.sendSongs(profile, flush);
        // Read once more after sending: the device's own changes come back as already seen, and
        // the Allowance is the service's word on what was just sent.
        if (this.sent) await this.readChanges(profile);
        await this.memory.changeAccount(profile, (stored) => ({
          ...stored,
          retryAt: 0,
          failures: 0,
        }));
        await this.settleOffer(profile);
        this.offline = false;
      } catch (error) {
        await this.stoppedBy(profile, error);
      } finally {
        this.busy = false;
        this.lastPassAt = this.clock.now();
      }
    });
    if (this.touched) {
      this.touched = false;
      this.device.refreshed();
    }
    await this.publish();
  }

  private async stoppedBy(profile: ProfileId, error: unknown): Promise<void> {
    if (!(error instanceof PassStopped)) console.error('sync stopped', error);
    const reason: ServiceError =
      error instanceof PassStopped ? error.reason : { code: 'NO_ANSWER' };
    const now = this.clock.now();
    switch (reason.code) {
      case 'RATE_LIMITED':
        await this.memory.changeAccount(profile, (stored) => ({
          ...stored,
          retryAt: now + reason.retryAfterSeconds * 1000,
        }));
        return;
      case 'SIGNED_OUT':
      case 'ACCOUNT_REFUSED': {
        const { session } = await this.memory.device();
        if (session.kind !== 'signed-in') return;
        await this.setSession(
          reason.code === 'SIGNED_OUT'
            ? { kind: 'ended', profile: session.profile }
            : { kind: 'refused', profile: session.profile, reason: reason.reason }
        );
        return;
      }
      default:
        this.offline = true;
        await this.memory.changeAccount(profile, (stored) => ({
          ...stored,
          failures: stored.failures + 1,
          retryAt: now + waitAfterNoAnswer(stored.failures + 1),
        }));
    }
  }

  private async readChanges(profile: ProfileId): Promise<void> {
    // What the service noted when this read began, which each page answers and the next sends
    // back: with it a read from the start is answered to its end, however many pages it takes.
    // It is kept for this run only: a read taken up after it was cut off sends none, and is a new
    // read from the place it had reached.
    let reading: string | undefined;
    for (;;) {
      const { position } = await this.memory.account(profile);
      const answer = await this.service.changes.read({
        after: position,
        ...(reading === undefined ? {} : { reading }),
        limit: CHANGES_PAGE_DEFAULT,
      });
      // The service forgot the place: a deletion after it may be gone for good, so the device
      // reads the whole collection again from the start, noting first what it holds, and settles
      // at the end what the read did not name. A catch-up cut off before starts again too, with
      // what it holds now.
      if (!answer.ok && answer.error.code === 'PLACE_FORGOTTEN' && position > 0) {
        const songs = (await this.memory.songs()).filter((record) => record.account === profile);
        const folders = (await this.memory.folders()).filter(
          (record) => record.account === profile
        );
        await this.memory.changeAccount(profile, (stored) => ({
          ...stored,
          position: 0,
          catchUp: {
            songs: songs.map((record) => record.id),
            folders: folders.map((record) => record.id),
          },
        }));
        reading = undefined;
        continue;
      }
      const page = need(answer);
      reading = page.reading;
      await this.memory.changeAccount(profile, (stored) => ({
        ...stored,
        allowance: page.allowance,
      }));
      for (const change of page.changes) {
        await this.applyChange(profile, change);
        await this.advance(profile, change.position, change);
      }
      await this.advance(profile, page.next);
      if (!page.more) return this.finishCatchUp(profile);
    }
  }

  /**
   * Moves the place forward, never back (another tab may have gone further), past `change` when
   * one was taken: a catch-up under way strikes its song or folder off its list in the same step.
   */
  private async advance(profile: ProfileId, position: number, change?: Change): Promise<void> {
    await this.memory.changeAccount(profile, (stored) => ({
      ...stored,
      position: Math.max(stored.position, position),
      catchUp:
        change === undefined || stored.catchUp === null
          ? stored.catchUp
          : catchUpAfter(stored.catchUp, change),
    }));
  }

  /**
   * Ends a catch-up once the read from the start has reached the end: what it did not name was
   * removed from the Account for good while this device was away. Each step only removes or
   * forgets, so one stopped half way is done again whole the next time.
   */
  private async finishCatchUp(profile: ProfileId): Promise<void> {
    const { catchUp } = await this.memory.account(profile);
    if (catchUp === null) return;
    for (const id of catchUp.songs) {
      const record = await this.memory.song(id);
      if (record !== undefined && record.account === profile)
        await this.takeSongEffect(id, unnamedSongEffect(record));
    }
    for (const id of catchUp.folders) {
      const record = await this.memory.folder(id);
      if (
        record !== undefined &&
        record.account === profile &&
        unnamedFolderEffect(record) === 'remove'
      )
        await this.removeFolder(id);
    }
    await this.memory.changeAccount(profile, (stored) => ({ ...stored, catchUp: null }));
  }

  private async applyChange(profile: ProfileId, change: Change): Promise<void> {
    if (change.kind === 'folder-put' || change.kind === 'folder-removed')
      return this.applyFolderChange(profile, change);
    const { id } = change;
    const record = await this.memory.song(id);
    if (record !== undefined && record.account !== profile) return;
    const effect = songChangeEffect(record, change);
    if (effect.kind === 'fetch') return this.fetchAccountVersion(profile, id);
    await this.takeSongEffect(id, effect);
  }

  private async takeSongEffect(
    id: string,
    effect: Exclude<SongEffect, { readonly kind: 'fetch' }>
  ): Promise<void> {
    switch (effect.kind) {
      case 'nothing':
        return;
      case 'raise':
        await this.memory.changeSong(
          id,
          (stored) => stored && { ...stored, version: Math.max(stored.version, effect.version) }
        );
        return;
      case 'keep-as-local':
        this.keptAsLocal = [...this.keptAsLocal, id];
        await this.memory.changeSong(id, () => undefined);
        return;
      case 'forget':
        await this.memory.changeSong(id, () => undefined);
        return;
      case 'remove':
        await this.device.removeSong(id);
        this.touched = true;
        await this.memory.changeSong(id, () => undefined);
        return;
    }
  }

  private async applyFolderChange(profile: ProfileId, change: FolderChange): Promise<void> {
    const record = await this.memory.folder(change.id);
    if (record !== undefined && record.account !== profile) return;
    const effect = folderChangeEffect(record, change);
    if (effect === 'nothing') return;
    if (change.kind === 'folder-removed') return this.removeFolder(change.id);
    this.touched = true;
    await this.device.writeFolder({
      id: change.id,
      name: change.name,
      sortOrder: change.sortOrder,
    });
    await this.memory.changeFolder(change.id, () => ({
      id: change.id,
      account: profile,
      pending: null,
      refused: false,
    }));
  }

  private async removeFolder(id: string): Promise<void> {
    this.touched = true;
    await this.device.removeFolder(id);
    await this.memory.changeFolder(id, () => undefined);
  }

  /** Fetches the Account's version of a song and does with it what fetchedEffect says. */
  private async fetchAccountVersion(profile: ProfileId, id: string): Promise<void> {
    const got = await this.service.songs.get({ id });
    if (!got.ok) {
      // Gone since: the change that removed it comes later in the order.
      if (got.error.code === 'SONG_NOT_FOUND') return;
      throw new PassStopped(got.error);
    }
    const song = decodeSongFile(new Uint8Array(await got.value.file.arrayBuffer()), id);
    if (song === null) {
      console.error('sync: the Account holds a file that is no song', id);
      return;
    }
    await this.receive(profile, id, got.value.version, song);
  }

  private async receive(
    profile: ProfileId,
    id: string,
    version: SongVersion,
    song: SerializedSong
  ): Promise<void> {
    const record = await this.memory.song(id);
    const seenEdit = record?.edit ?? 0;
    const effect = fetchedEffect(record, await this.device.song(id), song);
    const hold = (stored: SongRecord | undefined) =>
      holding(stored, profile, id, { version, song });
    if (effect.kind === 'adopt') {
      await this.memory.changeSong(id, (stored) => agreed(stored, profile, id, version, seenEdit));
      return;
    }
    // An edit made here since the decision turns taking into holding: it is never written over.
    if (effect.kind === 'hold' || ((await this.memory.song(id))?.edit ?? 0) !== seenEdit) {
      await this.memory.changeSong(id, hold);
      return;
    }
    await this.device.writeSong(song);
    this.touched = true;
    await this.memory.changeSong(id, (stored) =>
      (stored?.edit ?? 0) === seenEdit
        ? agreed(stored, profile, id, version, seenEdit)
        : hold(stored)
    );
  }

  private async sendFolders(profile: ProfileId): Promise<void> {
    const onDevice = await this.device.folders();
    // A folder made with no Account, or before this one signed in, goes to it as well: folders
    // cost no Allowance, and on another device a folder shows only its Synced Songs (chosen).
    for (const folder of onDevice) {
      const { id } = folder;
      if (id === null || !isServiceId(id)) continue;
      await this.memory.changeFolder(
        id,
        (stored) => stored ?? { id, account: profile, pending: 'put', refused: false }
      );
    }
    for (const record of await this.memory.folders()) {
      if (record.account !== profile || record.pending === null) continue;
      const { id } = record;
      if (record.pending === 'remove') {
        this.sent = true;
        need(await this.service.folders.remove({ id }));
        await this.memory.changeFolder(id, (stored) =>
          stored?.pending === 'remove' ? undefined : stored
        );
        continue;
      }
      if (record.refused) continue;
      const folder = onDevice.find((candidate) => candidate.id === id);
      const name = folder === undefined ? null : folderNameForService(folder.name);
      if (folder === undefined || name === null) {
        await this.memory.changeFolder(id, (stored) => stored && { ...stored, refused: true });
        continue;
      }
      this.sent = true;
      const answer = await this.service.folders.put({
        id,
        name,
        sortOrder: folderSortOrder(folder.filterType),
      });
      if (!answer.ok && answer.error.code !== 'FOLDER_LIMIT_REACHED')
        throw new PassStopped(answer.error);
      await this.memory.changeFolder(
        id,
        (stored) => stored && { ...stored, pending: answer.ok ? null : 'put', refused: !answer.ok }
      );
    }
  }

  private async sendSongs(profile: ProfileId, flush: boolean): Promise<void> {
    // Deletions and moves first: they make room in the Allowance for the puts after them.
    const records = (await this.memory.songs())
      .filter((record) => record.account === profile)
      .sort((a, b) => Number(a.intent === 'synced') - Number(b.intent === 'synced'));
    for (const record of records) await this.sendSong(profile, record.id, flush, 1);
  }

  private async sendSong(
    profile: ProfileId,
    id: string,
    flush: boolean,
    triesLeft: number
  ): Promise<void> {
    const record = await this.memory.song(id);
    if (record === undefined || record.account !== profile) return;
    const deviceSong = await this.device.song(id);
    const { allowance } = await this.memory.account(profile);
    const send = whatToSend(record, deviceSong !== null, allowance, this.clock.now(), flush);
    switch (send.kind) {
      case 'none':
      case 'later':
        return;
      case 'forget':
        await this.memory.changeSong(id, (stored) => (stored?.version === 0 ? undefined : stored));
        return;
      case 'fetch':
        await this.fetchAccountVersion(profile, id);
        return;
      case 'delete': {
        this.sent = true;
        const answer = await this.service.songs.delete({ id, startedFrom: send.startedFrom });
        if (answer.ok || answer.error.code === 'SONG_NOT_FOUND') {
          await this.memory.changeSong(id, (stored) =>
            stored?.intent === 'deleted' ? undefined : stored
          );
          return;
        }
        // Changed on another device since: its version comes back rather than being deleted
        // unseen (chosen), and the person can delete it again.
        if (answer.error.code === 'VERSION_MOVED_ON') return this.fetchAccountVersion(profile, id);
        throw new PassStopped(answer.error);
      }
      case 'make-local': {
        this.sent = true;
        const answer = await this.service.songs.makeLocal({ id, startedFrom: send.startedFrom });
        if (answer.ok || answer.error.code === 'SONG_NOT_FOUND') {
          const version = answer.ok ? answer.value.version : 0;
          // Moved back to the Account while the move was on its way: it is put again, from the
          // version the move gave it.
          await this.memory.changeSong(id, (stored) =>
            stored?.intent === 'local'
              ? undefined
              : stored && { ...stored, version: Math.max(stored.version, version), changed: true }
          );
          return;
        }
        if (answer.error.code === 'VERSION_MOVED_ON') {
          const { version } = answer.error;
          await this.memory.changeSong(id, (stored) => stored && { ...stored, version });
          if (triesLeft > 0) await this.sendSong(profile, id, flush, triesLeft - 1);
          return;
        }
        throw new PassStopped(answer.error);
      }
      case 'put':
        if (deviceSong === null) return;
        await this.put(profile, deviceSong, record, send.startedFrom, send.edit, triesLeft);
        return;
    }
  }

  private async put(
    profile: ProfileId,
    song: SerializedSong,
    record: SongRecord,
    startedFrom: SongVersion,
    sentEdit: number,
    triesLeft: number
  ): Promise<void> {
    const { id } = record;
    if (!isServiceId(id)) {
      await this.memory.changeSong(
        id,
        (stored) => stored && { ...stored, refusal: { code: 'ID_NOT_TAKEN' } }
      );
      return;
    }
    const bytes = encodeSongFile(song);
    if (bytes.length > SONG_FILE_MAX_BYTES) {
      await this.refuseTooLarge(id, sentEdit);
      return;
    }
    this.sent = true;
    const answer = await this.service.songs.put({
      id,
      startedFrom,
      file: new File([bytes], `${id}.json.gz`, { type: 'application/gzip' }),
    });
    if (answer.ok) {
      const { version } = answer.value;
      await this.memory.changeSong(id, (stored) => stored && afterPut(stored, version, sentEdit));
      return;
    }
    const { error } = answer;
    switch (error.code) {
      case 'VERSION_MOVED_ON':
        return this.movedOn(profile, id, error.version, triesLeft);
      case 'ALLOWANCE_FULL':
        await this.memory.changeAccount(profile, (stored) => ({
          ...stored,
          allowance: { allowed: error.allowed, used: error.used },
        }));
        await this.memory.changeSong(
          id,
          (stored) => stored && { ...stored, refusal: { code: 'ALLOWANCE_FULL' } }
        );
        return;
      case 'FILE_TOO_LARGE':
        await this.refuseTooLarge(id, sentEdit);
        return;
      // Refused for this song as it is now, as a file too large is: the others go on.
      case 'NOT_A_SONG': {
        const { reason } = error;
        await this.memory.changeSong(
          id,
          (stored) =>
            stored && { ...stored, refusal: { code: 'NOT_A_SONG', reason, edit: sentEdit } }
        );
        return;
      }
      default:
        throw new PassStopped(error);
    }
  }

  private async refuseTooLarge(id: string, edit: number): Promise<void> {
    await this.memory.changeSong(
      id,
      (stored) => stored && { ...stored, refusal: { code: 'FILE_TOO_LARGE', edit } }
    );
  }

  /** A put refused because the Account's version moved on: see what the Account holds. */
  private async movedOn(
    profile: ProfileId,
    id: string,
    serverVersion: SongVersion,
    triesLeft: number
  ): Promise<void> {
    const got = await this.service.songs.get({ id });
    const song = got.ok
      ? decodeSongFile(new Uint8Array(await got.value.file.arrayBuffer()), id)
      : null;
    if (got.ok && song !== null) {
      await this.receive(profile, id, got.value.version, song);
      return;
    }
    if (!got.ok && got.error.code !== 'SONG_NOT_FOUND') throw new PassStopped(got.error);
    // The Account holds no Synced Song under this ID (it was deleted, or moved back to a device,
    // at that version) or none that can be read: the put goes again from its version.
    await this.memory.changeSong(
      id,
      (stored) => stored && { ...stored, version: Math.max(stored.version, serverVersion) }
    );
    if (triesLeft > 0) await this.sendSong(profile, id, true, triesLeft - 1);
  }

  /** The records of `ids` that are Synced Songs of `account`. */
  private async syncedRecords(ids: readonly string[], account: ProfileId): Promise<SongRecord[]> {
    const records = await Promise.all(ids.map((id) => this.memory.song(id)));
    return records.flatMap((record) =>
      record?.intent === 'synced' && record.account === account ? [record] : []
    );
  }

  /**
   * Under the lock: what is missing for every song that moves to the Account with `ids` (a chart
   * with its song), counting the songs on their way, or null when the Allowance has room for them,
   * or is not counted yet. A song the service holds still needs no room.
   */
  private async noRoomFor(
    profile: ProfileId,
    ids: readonly string[]
  ): Promise<Extract<MoveOutcome, { readonly kind: 'no-room' }> | null> {
    const songs = await this.device.songs();
    const records = (await this.memory.songs()).filter((record) => record.account === profile);
    // The service holds a song still while a move back to the device waits to be sent.
    const held = new Set(
      records.flatMap((record) =>
        record.intent === 'synced' || record.version > 0 ? [record.id] : []
      )
    );
    const needed = movingTogether(ids, songs, 'account').filter(
      (id) => songs.some((song) => song.id === id) && !held.has(id)
    ).length;
    const { allowance } = await this.memory.account(profile);
    if (allowance === null || needed === 0) return null;
    const room = roomLeft(allowance, records.filter((record) => onItsWay(record, profile)).length);
    return needed > room ? { kind: 'no-room', allowance, needed, room } : null;
  }

  /** Sends a move just recorded, and says what became of each of its songs. */
  private async sendMove(move: RecordedMove, to: SongPlace): Promise<MoveOutcome> {
    await this.publish();
    await this.pass(false);
    const { profile, songs } = move;
    const { allowance } = await this.memory.account(profile);
    const done: string[] = [];
    const waiting: string[] = [];
    const refused: RefusedMove[] = [];
    for (const id of songs) {
      const record = await this.memory.song(id);
      const own = record !== undefined && record.account === profile;
      if (to === 'device') {
        // Its record goes once the service has let it go; one synced again moved back since.
        if (!own) done.push(id);
        else if (record.intent === 'local') waiting.push(id);
        continue;
      }
      if (!own || record.intent !== 'synced') continue;
      if (record.version > 0 && !record.changed && record.other === null) done.push(id);
      else if (record.refusal !== null && refusalHolds(record.refusal, record.edit, allowance))
        refused.push({ id, refusal: record.refusal });
      else waiting.push(id);
    }
    return { kind: 'moved', songs, done, waiting, refused };
  }

  /** The offer is made once: a device with no Local Songs at its first sign-in never makes it. */
  private async settleOffer(profile: ProfileId): Promise<void> {
    const account = await this.memory.account(profile);
    if (account.offerAnswered) return;
    if ((await this.localSongs()).length === 0)
      await this.memory.changeAccount(profile, (stored) => ({ ...stored, offerAnswered: true }));
  }

  /** The IDs of this device's Local Songs, newest first. */
  private async localSongs(): Promise<string[]> {
    const recorded = new Set((await this.memory.songs()).map((record) => record.id));
    return (await this.device.songs())
      .flatMap((song) => (song.id === null || recorded.has(song.id) ? [] : [song.id]))
      .reverse();
  }

  /** Records songs as going to the Account, each chart with its song; answers the IDs recorded. */
  private async toAccount(
    profile: ProfileId,
    ids: readonly string[],
    editedAt: number
  ): Promise<string[]> {
    const songs = await this.device.songs();
    const moved: string[] = [];
    for (const id of movingTogether(ids, songs, 'account')) {
      if (!songs.some((song) => song.id === id)) continue;
      const record = await this.memory.changeSong(id, (stored) => {
        if (stored === undefined) return newSongRecord(id, profile, editedAt);
        // Moved back to the device and back again before the service heard: nothing to send.
        return stored.intent === 'local' && stored.account === profile
          ? { ...stored, intent: 'synced' }
          : stored;
      });
      if (record?.intent === 'synced' && record.account === profile) moved.push(id);
    }
    return moved;
  }

  /**
   * Signs `account` out: of the songs whose content waits, those the person was `asked` about
   * go when `remove` and they have the edit they had then, and every other stays as a Local
   * Song. Stops when another Account is on the device.
   */
  private async endSignOut(
    account: ProfileId,
    asked: ReadonlyMap<string, number>,
    remove: boolean
  ): Promise<SignOutOutcome> {
    const outcome = await this.lock.run(async (): Promise<SignOutOutcome> => {
      const { session } = await this.memory.device();
      if (session.kind === 'signed-out') return { kind: 'signed-out', kept: [] };
      if (session.profile.id !== account) return { kind: 'account-changed' };
      let ended = false;
      try {
        ended = (await this.service.signIn.end()).ok;
      } catch {
        ended = false;
      }
      const kept = await this.leaveAccount(account, remove ? asked : new Map(), asked);
      // A sign-in the service could not be told of ending is ended first next time.
      await this.memory.changeDevice(() => ({ session: { kind: 'signed-out' }, endOwed: !ended }));
      return { kind: 'signed-out', kept };
    });
    this.signOutWaiting = null;
    if (outcome.kind === 'signed-out') {
      this.keptAsLocal = [];
      this.device.refreshed();
    }
    await this.publish();
    return outcome;
  }

  /**
   * Removes an Account from the device, as signing out does; of the songs whose content waits,
   * only those in `removable` with the edit they have now go. Answers the songs whose content
   * waits that stay on the device, and that the person was not `asked` about as they are now.
   */
  private async leaveAccount(
    profile: ProfileId,
    removable: ReadonlyMap<string, number>,
    asked: ReadonlyMap<string, number> = removable
  ): Promise<string[]> {
    const records = (await this.memory.songs()).filter((record) => record.account === profile);
    const plan = signOutPlan(records, removable);
    for (const id of plan.remove) await this.device.removeSong(id);
    for (const record of records) await this.memory.changeSong(record.id, () => undefined);
    // The Account's folders leave with its songs when none of the device's songs is left in them
    // (chosen), so that the next person does not find their names either.
    const left = await this.device.songs();
    for (const record of await this.memory.folders()) {
      if (record.account !== profile) continue;
      if (!left.some((song) => song.folderId === record.id))
        await this.device.removeFolder(record.id);
      await this.memory.changeFolder(record.id, () => undefined);
    }
    await this.memory.changeAccount(profile, (stored) => ({
      ...stored,
      position: 0,
      catchUp: null,
      allowance: null,
      retryAt: 0,
      failures: 0,
    }));
    this.touched = true;
    return records.flatMap((record) =>
      plan.keep.includes(record.id) &&
      contentWaiting(record) &&
      asked.get(record.id) !== record.edit
        ? [record.id]
        : []
    );
  }

  private async payEndOwed(): Promise<boolean> {
    try {
      if (!(await this.service.signIn.end()).ok) return false;
    } catch {
      return false;
    }
    await this.memory.changeDevice((stored) => ({ ...stored, endOwed: false }));
    return true;
  }

  private async setSession(session: Session): Promise<void> {
    await this.memory.changeDevice((stored) => ({ ...stored, session }));
  }

  private async signedInProfile(): Promise<ProfileId | null> {
    const { session } = await this.memory.device();
    return session.kind === 'signed-in' ? session.profile.id : null;
  }

  // The state an interface reads, and when the engine runs next.

  private async publish(): Promise<void> {
    await this.refreshState();
    await this.schedule();
    this.tabs?.tell();
  }

  private async refreshState(): Promise<void> {
    const { session } = await this.memory.device();
    const profile = session.kind === 'signed-out' ? null : session.profile.id;
    const account: AccountRecord | null =
      profile === null ? null : await this.memory.account(profile);
    const records = (await this.memory.songs()).filter((record) => record.account === profile);
    const allowance = account?.allowance ?? null;
    const songs = new Map<string, SongMark>();
    for (const record of records) {
      const mark = songMark(record, allowance);
      if (mark !== null) songs.set(record.id, mark);
    }
    let offer: FirstSignInOffer | null = null;
    if (session.kind === 'signed-in' && account?.allowance && !account.offerAnswered) {
      const onTheirWay = records.filter(
        (record) => record.intent === 'synced' && record.version === 0
      ).length;
      offer = firstSignInOffer(await this.localSongs(), roomLeft(account.allowance, onTheirWay));
    }
    const now = this.clock.now();
    this.current = {
      session,
      allowance,
      lastPlace: account?.lastPlace ?? 'account',
      songs,
      waiting: records.filter(anythingWaiting).length,
      leaving: records.filter((record) => record.intent !== 'synced').length,
      changedElsewhere: records.flatMap((record) => (record.other === null ? [] : [record.id])),
      activity: {
        busy: this.busy,
        offline: this.offline,
        retryAt: account !== null && account.retryAt > now ? account.retryAt : null,
      },
      firstSignInOffer: offer,
      signOut:
        this.signOutWaiting === null ? null : { waiting: [...this.signOutWaiting.edits.keys()] },
      keptAsLocal: this.keptAsLocal,
    };
    for (const listener of this.listeners) listener(this.current);
  }

  private async schedule(): Promise<void> {
    this.cancelTimer?.();
    this.cancelTimer = null;
    if (this.stopped) return;
    const { session } = await this.memory.device();
    if (session.kind !== 'signed-in') return;
    const account = await this.memory.account(session.profile.id);
    const now = this.clock.now();
    let due = account.retryAt > now ? account.retryAt : this.lastPassAt + READ_EVERY_MS;
    if (account.retryAt <= now) {
      for (const record of await this.memory.songs()) {
        if (record.account !== account.profile) continue;
        const send = whatToSend(record, true, account.allowance, now, false);
        if (send.kind === 'later') due = Math.min(due, send.at);
        else if (send.kind !== 'none') due = Math.min(due, now);
      }
    }
    // At least a second after the last pass, so that nothing can make passes run back to back.
    const wait = Math.max(due, this.lastPassAt + 1000) - now;
    this.cancelTimer = this.clock.after(Math.max(0, wait), () => void this.pass(false));
  }
}
