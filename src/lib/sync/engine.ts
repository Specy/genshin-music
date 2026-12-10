/**
 * The sync engine: it runs the rules of ./rules.ts against the device's songs (./device.ts), what
 * the device remembers (./memory.ts) and the music App Service (./service.ts). It works with no
 * Account (it does nothing), offline (it waits and tries again), and after a failure half way: every
 * step is written down before the next, and a change read from the service is taken again until the
 * device has written it. A song is only ever removed from the device when the Account holds it, or
 * when the person deleted it or chose so.
 *
 * A DAMAGED song (its notes gone, ./device.ts DamagedSong) is on the device and cannot be read
 * whole: it is never taken for a song that is not there, so nothing is deleted or forgotten for it,
 * and nothing is sent from it. Its record waits, and a pass takes the Account's version of it, which
 * is written whole over it (sendSong, receive). Every read of a song goes through deviceSong.
 *
 * Tabs: every talk with the service runs under one lock that all tabs of the app share, and each
 * record is changed in one step from what is stored at that moment, so two tabs neither send the
 * same change twice nor write over each other's records.
 */
import type { SerializedSong } from '$core/Songs/Song.svelte';
import {
  isDamaged,
  isSkipped,
  type DamagedSong,
  type DeviceLibrary,
  type DeviceSong,
} from './device';
import {
  DELETED_ELSEWHERE_KEPT,
  type AccountRecord,
  type HeldVersion,
  type Session,
  type SongPlace,
  type SongDetails,
  type SongRecord,
  type SongRefusal,
  type SongWrites,
  type SyncMemory,
} from './memory';
import {
  READ_EVERY_MS,
  READ_ON_RETURN_MS,
  SIGNED_OUT_CHECK_EVERY_MS,
  agreed,
  anythingWaiting,
  catchUpAfter,
  contentSince,
  contentWaiting,
  editorSaveEffect,
  fetchedEffect,
  folderChangeEffect,
  folderLeftEffect,
  folderNameForService,
  folderSortOrder,
  foldersOfSyncedSongs,
  syncedSongIds,
  holding,
  linksAfter,
  mergedSave,
  movingTogether,
  newSongRecord,
  openedVersion,
  placeForNewSong,
  refusalHolds,
  resolved,
  roomLeft,
  savedEdit,
  shownLinks,
  signOutPlan,
  songChangeEffect,
  songMark,
  takenVersion,
  unnamedFolderEffect,
  unnamedSongEffect,
  waitAfterNoAnswer,
  whatToSend,
  afterPut,
  type ConflictChoice,
  type CopyReason,
  type EditorSaveEffect,
  type NewSongPlace,
  type OpenedVersion,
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
  type LinkChange,
  type MusicService,
  type ProfileId,
  type ServiceError,
  type ServiceErrorCode,
  type SongVersion,
} from './service';
import { sameContent, sameSong } from './songFile';
import { canonicalJson } from '$core/utils/canonicalJson';
import { decodeSongFileInWorker, encodeSongFileInWorker } from './songFileWorker';
import { songAsSent } from './serviceSong';
import { serializedCopy } from '$core/Songs/songLibrary';
import { inTabLock, type SyncLock, type TabChannel } from './tabs';
import { MemoryReplaced } from './replaced';
import { span } from '$lib/telemetry';

export interface SyncClock {
  now(): number;
  /** Runs `task` after `ms`; the answer cancels it. A test's clock may wait for what it answers. */
  after(ms: number, task: () => Promise<void>): () => void;
}

export const REAL_CLOCK: SyncClock = {
  now: () => Date.now(),
  after(ms, task) {
    const handle = setTimeout(() => void task(), ms);
    return () => clearTimeout(handle);
  },
};

/** Whether the page is shown, and when that changes: timed reads run only while it is (ADR-0025). */
export interface PageVisibility {
  visible(): boolean;
  /**
   * Calls `changed` each time the page is shown or hidden; the answer stops it. A test's page may
   * wait for what `changed` answers.
   */
  onChange(changed: () => Promise<void>): () => void;
}

/** A page always shown, for the tests and wherever no document says otherwise. */
const ALWAYS_SHOWN: PageVisibility = { visible: () => true, onChange: () => () => {} };

/**
 * Whether a pass reads the Account's changes before it sends (ADR-0025): `always`; `stale`, when the
 * last read is older than READ_ON_RETURN_MS (a start, a page shown again); `due`, when the timed read
 * is due on a page that is shown; `never`, only when what it sends needs it (sendsNeedRead).
 */
type ReadAsk = 'always' | 'stale' | 'due' | 'never';

export interface SyncEngineParts {
  readonly service: MusicService;
  readonly memory: SyncMemory;
  readonly device: DeviceLibrary;
  readonly lock: SyncLock;
  /**
   * The lock around each write of a song on the device and of its record, held for no more than
   * that, which every tab shares: sync's writes, an editor's saves and the App's own writes of a
   * song (syncHooks.written) take turns, so that none writes over another unseen. Taken inside
   * `lock` and never the other way round. One of this engine's own when left out.
   */
  readonly songLock?: SyncLock;
  readonly clock?: SyncClock;
  readonly tabs?: TabChannel;
  /** Whether the page is shown: always, when left out. */
  readonly page?: PageVisibility;
  /**
   * Told of each song the service did not take, as the refusal is kept, with the song's name on
   * the device: for the Error logs page, which shows it whether or not anyone was told (SyncStore).
   */
  readonly refused?: (
    song: { readonly id: string; readonly name: string },
    refusal: SongRefusal
  ) => void;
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
  /** The songs being put now, while their calls are on their way: waiting is not sending. */
  readonly sending: ReadonlySet<string>;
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
    /** The last try was refused by a limit on calls: `retryAt` says when the next is made. */
    readonly limited: boolean;
    /** No call is made before this time, by the device's clock, after a refusal or no answer. */
    readonly retryAt: number | null;
  };
  /** A sign-out stopped because these songs could not be sent: keep them, or remove them. */
  readonly signOut: { readonly waiting: readonly string[] } | null;
  /** Songs deleted on another device while this one had an edit of them: kept here, as Local. */
  readonly keptAsLocal: readonly string[];
  /**
   * The folders on this device the Account would not keep, set aside until they change: each by
   * its ID and its name as the device has it. The rest of sync goes on without them.
   */
  readonly refusedFolders: readonly { readonly id: string; readonly name: string }[];
  /**
   * The Share Link of each Synced Song that has one [0047], by song ID, as the Account's changes
   * said it: a song absent has none. A song deleted here or moved back to this device has none from
   * then, as its link ends once the service is told (rules.ts, shownLinks).
   */
  readonly links: ReadonlyMap<string, string>;
}

export const SIGNED_OUT_STATE: SyncState = {
  session: { kind: 'signed-out' },
  allowance: null,
  lastPlace: 'account',
  songs: new Map(),
  waiting: 0,
  sending: new Set(),
  leaving: 0,
  changedElsewhere: [],
  activity: { busy: false, offline: false, limited: false, retryAt: null },
  signOut: null,
  keptAsLocal: [],
  refusedFolders: [],
  links: new Map(),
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

/** A song changed on another device, as the person is shown it to pick a version [0037]. */
export interface HeldVersions {
  /** The Account the song is synced for. */
  readonly account: ProfileId;
  /** This device's version, and when it was last changed here by the device's clock, if known. */
  readonly device: { readonly song: SerializedSong; readonly changedAt: number | null };
  /** The Account's version, held beside it. */
  readonly held: HeldVersion;
  /** The device's edit counter as it is shown: the pick holds for this edit alone. */
  readonly edit: number;
}

/** The versions the person was shown as they picked one (resolveConflict). */
export interface ConflictQuestion {
  readonly account: ProfileId;
  /** The Account's version shown. */
  readonly held: SongVersion;
  /** The device's edit counter as shown. */
  readonly edit: number;
}

export type ConflictOutcome =
  | { readonly kind: 'resolved' }
  /** The song is no longer changed on another device: picked in another tab, or deleted. */
  | { readonly kind: 'not-marked' }
  /** One of the two versions changed since the person was shown them: nothing was done. */
  | { readonly kind: 'changed' }
  /** Another Account is signed in than the one the person was shown the song of. */
  | { readonly kind: 'account-changed' };

/** A song an editor opened, as it was on the device, with the version it was opened at. */
export interface OpenedSong {
  readonly song: SerializedSong;
  readonly opened: OpenedVersion;
}

/**
 * What became of an editor's save (saveEdited), and the version the editor holds from now on:
 * always somewhere on the device, never dropped.
 */
export type EditedSave =
  | { readonly kind: 'saved'; readonly opened: OpenedVersion }
  /**
   * Sync took a version from the Account since the editor opened the song: the save is this
   * device's version, the Account's is held beside it, and the song is marked changed on another
   * device.
   */
  | { readonly kind: 'kept-apart'; readonly opened: OpenedVersion }
  /**
   * Deleted on another device while the editor held it, and kept here as a Local Song because it
   * had a change not sent: the save is written to it, a Local Song.
   */
  | { readonly kind: 'kept-local'; readonly opened: OpenedVersion }
  /**
   * The save went to a separate Local Song, `copy` named `name`, which the editor holds from now
   * on (`opened`), as it was written (`song`: a copy remembers less of the Song Library than the
   * song it was made from); the song it opened stays as the device has it, or as it went.
   */
  | {
      readonly kind: 'copied';
      /**
       * 'replaced': this tab's memory of sync was taken over by a newer build (MemoryReplaced), so
       * the save could be marked against nothing (keepApart).
       */
      readonly why: CopyReason | 'replaced';
      readonly copy: string;
      readonly name: string;
      readonly song: SerializedSong;
      readonly opened: OpenedVersion;
    };

/** Names the copy of a song that keeping both makes, in the person's language: "Name (this device)". */
export type CopyName = (name: string) => string;

/**
 * A song as it was when the person was asked about it (seen): a change acted on after the answer
 * goes on only while the song was not written since, nor marked changed on another device.
 */
export interface SongSeen {
  /** SongWrites' mark then, or null when no write was noted. */
  readonly mark: string | null;
}

/**
 * A pick that failed half way (resolveConflict): what it had done by then. `copy` names the copy of
 * this device's version it made; `replaced` says whether the song holds the Account's version now.
 */
export class PickFailed extends Error {
  constructor(
    readonly copy: string | null,
    readonly replaced: boolean,
    cause: unknown
  ) {
    super('the pick of a version failed', { cause });
  }
}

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

/**
 * Where a song added on this device is asked to go: the person's choice in a prompt (ChosenPlace),
 * or `'device'` for a song that defaults to this device without changing the person's last choice
 * (a Download from the Song Library).
 */
export type AddedPlace = ChosenPlace | 'device';

/** Why a new song was not kept where the person chose: it stays on this device. */
export type NotKept = Extract<MoveOutcome, { readonly kind: 'no-room' | 'account-changed' }>;

/** Where a song added on this device went (songAdded). */
export interface AddedSong {
  readonly place: SongPlace;
  /** Why it is not where the person chose, or null when it is, or nobody chose. */
  readonly notKept: NotKept | null;
}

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

/** Which held edits a pass sends at once: every song's, none, or one song's alone. */
type Flush = boolean | { readonly only: string };

/** Whether `flush` sends the held edit of the song `id` at once. */
function flushes(flush: Flush, id: string): boolean {
  return typeof flush === 'boolean' ? flush : flush.only === id;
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

/** A song's name and folder. */
function detailsOf(song: SerializedSong): SongDetails {
  return { name: song.name, folderId: song.folderId };
}

/**
 * A damaged song as an editor's save is merged with (mergedSave): the save's own content, with the
 * name, folder and Song Library details the device holds.
 */
function damagedAsSaved(song: SerializedSong, damaged: DamagedSong): SerializedSong {
  const { light } = damaged;
  return {
    ...song,
    id: light.id,
    name: light.name,
    folderId: light.folderId,
    library: light.library,
  };
}

/**
 * Whether the device holds the same song as before a write: two whole songs the same, or a song
 * still damaged with the same details. A damaged song made whole, or whole made damaged, changed.
 */
function sameRead(before: SerializedSong | DamagedSong, after: SerializedSong | DamagedSong) {
  if (isDamaged(before) || isDamaged(after))
    return (
      isDamaged(before) &&
      isDamaged(after) &&
      canonicalJson(before.light) === canonicalJson(after.light)
    );
  return sameSong(before, after);
}

// --- Damaged and skipped songs --------------------------------------------------------------------
//
// A DAMAGED song (device.ts DamagedSong) has its details on the device and no notes: nothing the
// person does to it is sent as its content, nothing removes the Account's copy while this device
// cannot give the song whole, and the conflict rules hold for it as for any song. A SKIPPED song
// (SkippedSong) is one the update of the storage left in the copy from before the update until the
// person restores it: not here yet, never gone. Every way in, and what it does for each (the tests
// are test/syncDamagedRoads.test.ts, test/syncDamaged.test.ts, test/syncSkipped.test.ts and
// test/storageSyncSkipped.test.ts):
//
// | Way in                         | Damaged                                       | Skipped                                     |
// | ------------------------------ | --------------------------------------------- | ------------------------------------------- |
// | openSong                       | rejects with the storage's SongDamaged        | null: nothing to open                       |
// | onDevice / changedSince        | true / false (the editor keeps what it holds) | false / as a song gone                      |
// | saveEdited (an editor's save)  | written whole, healing it, only if nothing    | kept as a new song ('gone'); the skipped    |
// |                                | was written since it was opened and no        | one waits as it was                         |
// |                                | version is held; else kept apart ('changed') |                                             |
// | songWritten, songRemembering   | noted and waiting; sent once whole            | writes nothing, notes nothing               |
// | (an edit, a rename, a folder)  |                                               |                                             |
// | seen / replaceUnchanged        | as any song                                   | no mark / nothing written                   |
// | songRemoving (by hand)         | removed, the deletion sent; a heal fetching   | nothing recorded or sent: the Account's     |
// |                                | meanwhile never brings it back (receive)      | copy stays (no list shows the song)         |
// | songsCleared                   | cleared; what was read of songs is forgotten  | the same; still held while in the copy      |
// | moveToAccount, songAdded       | recorded; its first put waits until whole     | not moved: not on the device                |
// | moveToDevice                   | healed from the Account first; out of reach,  | as any song: the move is sent, and the copy |
// |                                | refused ('song-changed'), nothing changes;    | keeps the song                              |
// |                                | makeLocal never sent while it is damaged      |                                             |
// | resolveConflict / versions     | 'account' taken (heals it); 'device', 'both': | the same                                    |
// |                                | 'changed', nothing done / null                |                                             |
// | restoreDeleted, a version read | taken whole, its name and folder kept only    | held beside it while something waits; else  |
// | by a pass (receive)            | at the version it had; a deletion or a move   | taken under its id                          |
// |                                | back made here stands                         |                                             |
// | the pass's send (sendSong)     | its Account version fetched (synced, or       | held while something waits; else fetched    |
// |                                | moving back); waits if the Account never had  | under its id                                |
// |                                | it; a deletion is sent                        |                                             |
// | healFromAccount (a restore)    | 'healed', 'not-in-account' or 'unreachable',  | 'not-in-account'                            |
// |                                | asking the service as a pass would            |                                             |
// | songRestored                   | (not for it)                                  | read again; what waited goes                |
// | signOut, refreshSignIn         | removed as any Synced Song; reads forgotten   | removed, with the copy's record (D2), when  |
// | (leaving an Account)           |                                               | nothing waits; the person asked otherwise   |
// | schedule (the timed passes)    | soon while the Account holds a version not    | not woken for while held                    |
// |                                | asked for in vain; not woken for otherwise    |                                             |

/**
 * Whether something of a Synced Song waits to be sent from this device: an edit, a version held
 * beside the Account's, or its first send. A song the update skipped (SkippedSong) with such a
 * record is held as it is until the person restores it: nothing is fetched over it, sent, forgotten
 * or cleared meanwhile.
 */
function waitsToBeSent(record: SongRecord): boolean {
  return record.intent === 'synced' && (contentWaiting(record) || record.version === 0);
}

/** What a person's restore of a damaged song got from the Account (SyncEngine.healFromAccount). */
export type HealAnswer =
  /** Whole again, from the Account's version (or whole already). */
  | 'healed'
  /**
   * Not a song the Account holds for this device: a Local Song, one never sent, nobody signed in
   * with a record of it, or one the Account answered it no longer holds. Only then may the restore
   * take it from the songs from before the update.
   */
  | 'not-in-account'
  /**
   * A song the Account holds, which could not be reached now (no answer, a limit, a sign-in ended
   * or refused): nothing is restored, and a pass heals it by itself once the Account answers.
   */
  | 'unreachable';

/** Whether a song is on its way to `profile`'s Account: the service has never held it. */
function onItsWay(record: SongRecord, profile: ProfileId): boolean {
  return record.account === profile && record.intent === 'synced' && record.version === 0;
}

export class SyncEngine {
  private readonly service: MusicService;
  private readonly memory: SyncMemory;
  private readonly device: DeviceLibrary;
  private readonly lock: SyncLock;
  private readonly songLock: SyncLock;
  private readonly clock: SyncClock;
  private readonly tabs: TabChannel | undefined;
  private readonly page: PageVisibility;
  private readonly refused: SyncEngineParts['refused'];
  private current: SyncState = SIGNED_OUT_STATE;
  private readonly listeners = new Set<(state: SyncState) => void>();
  private cancelTimer: (() => void) | null = null;
  private stopListening: (() => void) | null = null;
  private stopWatchingPage: (() => void) | null = null;
  private busy = false;
  private offline = false;
  /** Whether the last pass was stopped by a limit on calls, until a pass gets through. */
  private limited = false;
  private touched = false;
  /** In a pass: whether it has read the Account's changes yet. */
  private readThisPass = false;
  /**
   * In a pass: whether it sent something after which the Account is read again, so that the
   * Allowance and the order of changes are the service's word: anything but an edit the service
   * took of a song it already held (ADR-0025).
   */
  private readAfter = false;
  /** In a pass: whether it made any call, which is what a round's timing measures. */
  private called = false;
  /** The songs being put now (SyncState.sending). */
  private readonly sending = new Set<string>();
  private lastPassAt = 0;
  private keptAsLocal: string[] = [];
  private signOutWaiting: StoppedSignOut | null = null;
  private stopped = false;
  /**
   * The songs an editor's save made here once this tab's memory was taken over (keepApart), each
   * as it was last written, by ID: a later save from that editor goes into its song while the
   * song is still as it was written.
   */
  private readonly keptApart = new Map<string, SerializedSong>();
  /**
   * The songs this tab last read as damaged (deviceSong): the timed passes do not wake for what
   * waits of them, which cannot be sent, and a pass takes the Account's version of them by itself.
   */
  private readonly damaged = new Set<string>();
  /**
   * Of the damaged songs, those whose Account version this tab asked for and that are still
   * damaged after it (the Account no longer holds them, or holds no song): not woken for again.
   */
  private readonly healFailed = new Set<string>();
  /**
   * The songs this tab last read as skipped by the update (deviceSong): the timed passes do not
   * wake for what waits of them, which is held until the person restores them.
   */
  private readonly skipped = new Set<string>();

  constructor(parts: SyncEngineParts) {
    this.service = parts.service;
    this.memory = parts.memory;
    this.device = parts.device;
    this.lock = parts.lock;
    this.songLock = parts.songLock ?? inTabLock();
    this.clock = parts.clock ?? REAL_CLOCK;
    this.tabs = parts.tabs;
    this.page = parts.page ?? ALWAYS_SHOWN;
    this.refused = parts.refused;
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

  /**
   * Starts: hears the other tabs, follows the page, asks the service who is signed in, and syncs.
   * A device that knows nobody is signed in does not ask at each opening of the App, which was a
   * call to the service's Worker from every signed-out visitor at every page loaded: only when
   * `signInReturned` (the App opened at the return of a sign-in) or when it last heard so more than
   * SIGNED_OUT_CHECK_EVERY_MS ago. A device that has never asked, or forgot, asks.
   */
  async start(signInReturned = false): Promise<void> {
    this.stopped = false;
    this.stopListening =
      this.tabs?.listen(() => {
        void this.refreshState().then(() => this.device.refreshed());
      }) ?? null;
    this.stopWatchingPage = this.page.onChange(() => this.pageChanged());
    await this.refreshState();
    // A return whose check does not come leaves the next start to ask again.
    if (signInReturned) await this.forgetSignedOutSeen();
    if (signInReturned || !(await this.knownSignedOut(SIGNED_OUT_CHECK_EVERY_MS)))
      await this.refreshSignIn();
  }

  /**
   * For the account's page: asks the service who is signed in when the device knows nobody is but
   * heard it more than `maxAgeMs` ago, so that a sign-in made where the App did not hear its return
   * (the other game's App in the same browser) shows as soon as the person looks for their account.
   * A device that knows someone is signed in asks nothing here.
   */
  async recheckSignedOut(maxAgeMs: number): Promise<void> {
    const { session } = await this.memory.device();
    if (session.kind === 'signed-out' && !(await this.knownSignedOut(maxAgeMs)))
      await this.refreshSignIn();
  }

  /**
   * Whether the device knows that nobody is signed in, from the service's word less than `maxAgeMs`
   * ago or a sign-out made here and told: not when a sign-out is still owed to the service, nor when
   * the device has no such word (new, from before, or its memory wiped while the service's sign-in
   * lived on).
   */
  private async knownSignedOut(maxAgeMs: number): Promise<boolean> {
    const { session, endOwed, signedOutSeenAt } = await this.memory.device();
    if (session.kind !== 'signed-out' || endOwed || signedOutSeenAt === undefined) return false;
    const age = this.clock.now() - signedOutSeenAt;
    return age >= 0 && age < maxAgeMs;
  }

  stop(): void {
    this.stopped = true;
    this.cancelTimer?.();
    this.cancelTimer = null;
    this.stopListening?.();
    this.stopListening = null;
    this.stopWatchingPage?.();
    this.stopWatchingPage = null;
  }

  /**
   * The page was hidden or shown again (ADR-0025). Hidden: what waits is sent now, as when the person
   * leaves, and timed reads stop. Shown: the Account is read when the last read is older than
   * READ_ON_RETURN_MS, so that what another device did meanwhile shows at once.
   */
  private async pageChanged(): Promise<void> {
    try {
      if (this.page.visible()) await this.pass(false, 'stale');
      else await this.sendNow();
    } catch (error) {
      console.error('sync', error);
    }
  }

  /**
   * The song `id` as the device holds it: whole, null when it is not there, or damaged. The one read
   * of a song the engine makes: what it learns of a damaged song is kept for the timed passes.
   */
  private async deviceSong(id: string): Promise<DeviceSong> {
    const song = await this.device.song(id);
    if (isDamaged(song)) this.damaged.add(id);
    else this.forgetDamaged(id);
    if (isSkipped(song)) this.skipped.add(id);
    else this.skipped.delete(id);
    return song;
  }

  /**
   * Whether `record` is a Synced Song this tab last read as damaged, or one moving back to this
   * device from the Account: nothing of it can be sent until it is whole (sendSong).
   */
  private waitsDamaged(record: SongRecord): boolean {
    return (
      this.damaged.has(record.id) &&
      (record.intent === 'synced' || (record.intent === 'local' && record.version > 0))
    );
  }

  /**
   * Whether a pass should come soon for the damaged song of `record`: the Account holds a version
   * of it (or it is moving back to this device from there) that this tab has not yet asked for in
   * vain. Taking that version heals it.
   */
  private healDue(record: SongRecord): boolean {
    return (
      this.damaged.has(record.id) &&
      !this.healFailed.has(record.id) &&
      record.version > 0 &&
      (record.intent === 'synced' || record.intent === 'local')
    );
  }

  /** The song `id` is written whole or gone: no longer read as damaged. */
  private forgetDamaged(id: string): void {
    this.damaged.delete(id);
    this.healFailed.delete(id);
  }

  /** Nothing read of the songs is kept: the Account was left, or every song was cleared. */
  private forgetReads(): void {
    this.damaged.clear();
    this.healFailed.clear();
    this.skipped.clear();
  }

  /**
   * Whether `record` is a Synced Song this tab last read as skipped by the update, with something
   * waiting to be sent: it is held until the person restores it.
   */
  private waitsSkipped(record: SongRecord): boolean {
    return this.skipped.has(record.id) && waitsToBeSent(record);
  }

  /** Whether the state has been read from the device's memory once: who is signed in is known. */
  get stateRead(): boolean {
    return this.current !== SIGNED_OUT_STATE;
  }

  /**
   * Sends again every song the service did not read as a song (NOT_A_SONG), as a build that sends
   * songs in another form asks (serviceSong.ts UPLOAD_FORM): what was refused may be taken now.
   * The refusal goes, and the edit stays, which questions still asked compare. The number of songs.
   */
  async retryUnreadSongs(): Promise<number> {
    const retried = await this.lock.run(async () => {
      let count = 0;
      for (const record of await this.memory.songs()) {
        if (record.refusal?.code !== 'NOT_A_SONG') continue;
        await this.memory.changeSong(record.id, (stored) => stored && { ...stored, refusal: null });
        count += 1;
      }
      return count;
    });
    if (retried > 0) await this.publish();
    return retried;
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

  /**
   * The two versions of a song changed on another device, as the person is shown them to pick
   * one, or null when it is not marked (any more). Read as one, so that the two belong together.
   */
  versions(id: string): Promise<HeldVersions | null> {
    return this.songLock.run(async () => {
      const record = await this.memory.song(id);
      if (record?.intent !== 'synced' || record.other === null) return null;
      const song = await this.deviceSong(id);
      // Damaged, this device's version cannot be shown: nothing to pick between. A pass takes the
      // Account's version in its place (sendSong). Skipped by the update, it is not here yet: the
      // person picks once it is restored.
      if (song === null || isDamaged(song) || isSkipped(song)) return null;
      return {
        account: record.account,
        device: { song, changedAt: record.editedAt > 0 ? record.editedAt : null },
        held: record.other,
        edit: record.edit,
      };
    });
  }

  /**
   * A song as an editor opens it, with the version it opens (OpenedVersion), read as one; null
   * when the device has no such song. An editor that opens a song knows of it what it reads now:
   * a deletion elsewhere it was told of before is not said again as it saves; not `fresh`, the song
   * is only read for an editor that opened it earlier, which has not been told.
   */
  openSong(id: string, fresh = true): Promise<OpenedSong | null> {
    return this.songLock.run(async () => {
      const song = await this.deviceSong(id);
      // Skipped by the update: not on the device yet, nothing to open.
      if (song === null || isSkipped(song)) return null;
      // Damaged: the storage's own error, which the editor says as a damaged song (storageMessages).
      if (isDamaged(song)) throw song.error;
      if (fresh) await this.forgetDeletedElsewhere(id);
      return { song, opened: openedVersion(id, song, await this.memory.writes(id)) };
    });
  }

  /** Whether the device holds the song `id`: a damaged one too, and not one the update skipped. */
  async onDevice(id: string): Promise<boolean> {
    const song = await this.deviceSong(id);
    return song !== null && !isSkipped(song);
  }

  /** Whether the song's content was written since an editor opened it at `opened`, by anyone. */
  async changedSince(opened: OpenedVersion): Promise<boolean> {
    const writes = await this.memory.writes(opened.id);
    const song = await this.deviceSong(opened.id);
    // Damaged, the device holds no content to give the editor in place of its own: the editor keeps
    // what it holds, whose save writes the song whole again (saveEdited).
    if (isDamaged(song)) return false;
    // Skipped by the update, as one not on the device.
    return contentSince(opened, writes, isSkipped(song) ? null : song);
  }

  /**
   * An editor's save of `song`, made from the version it opened (`opened`). Nothing anyone wrote
   * meanwhile is written over, and the save is never dropped (editorSaveEffect): it is written,
   * keeping a name and a folder given to the song meanwhile; or, made from an older content, it is
   * kept as this device's version beside the Account's, or as a separate Local Song named with
   * `nameCopy`, which the editor holds from then on; and a song no longer on the device is kept as
   * a new Local Song.
   */
  async saveEdited(
    song: SerializedSong,
    opened: OpenedVersion,
    nameCopy: CopyName
  ): Promise<EditedSave> {
    const { id } = opened;
    // The list of songs is told only of a song added (a copy): the editor shows its own save in
    // its row, as it did before sync.
    let refresh = false;
    // Whether the device was written before a failure: then the save is not made again apart.
    const step = { wrote: false };
    let saved: EditedSave;
    try {
      saved = await this.songLock.run(async (): Promise<EditedSave> => {
        const record = await this.memory.song(id);
        // Skipped by the update, as one gone: the save is kept as a new song, and the skipped one
        // waits in the copy as it was.
        const deviceRead = await this.deviceSong(id);
        const read = isSkipped(deviceRead) ? null : deviceRead;
        const writes = await this.memory.writes(id);
        const deletedElsewhere = (await this.memory.device()).deletedElsewhere.includes(id);
        // Damaged, the device holds no notes that the save could go over: the save is whole, and
        // is written whole, which ends the damage, with the name, folder and Song Library details
        // the device holds, as over any song (mergedSave); but only as a save over a whole song
        // would be. Content written since the editor opened it (a version taken from the Account,
        // say), or a version of the Account held beside it, keeps the save apart as its own song,
        // and the damaged song stays for the Account's version to heal.
        const deviceSong = isDamaged(read) ? damagedAsSaved(song, read) : read;
        const effect: EditorSaveEffect = isDamaged(read)
          ? contentSince(opened, writes, null) || (record?.other ?? null) !== null
            ? { kind: 'copy', why: 'changed' }
            : { kind: 'write' }
          : editorSaveEffect(opened, song, record, deviceSong, writes, deletedElsewhere);
        if (effect.kind === 'copy' || deviceSong === null) {
          const why = effect.kind === 'copy' ? effect.why : 'gone';
          const kept = deviceSong === null ? song : mergedSave(song, opened, deviceSong);
          const name = why === 'changed' ? nameCopy(kept.name) : kept.name;
          // A copy (songLibrary.ts): what the song was published as stays with the song it was.
          const made = serializedCopy({ ...kept, id: null, name });
          step.wrote = true;
          const copy = await this.device.copySong(made);
          const copyWrites = await this.noteWrite(copy, true, null);
          if (deviceSong === null) await this.forgetDeletedElsewhere(id);
          refresh = true;
          const copied = { ...made, id: copy };
          return {
            kind: 'copied',
            why,
            copy,
            name,
            song: copied,
            opened: openedVersion(copy, copied, copyWrites),
          };
        }
        const written = mergedSave(song, opened, deviceSong);
        // The mark first, then the song: a write that fails between the two leaves a mark newer than
        // any editor's, so that an older save is kept apart rather than written over this one.
        const next = openedVersion(id, written, await this.noteWrite(id, true, null));
        step.wrote = true;
        await this.device.writeSong(written);
        this.forgetDamaged(id);
        const now = this.clock.now();
        await this.memory.changeSong(id, (stored) => {
          if (stored === undefined) return undefined;
          const edited = stored.intent === 'synced' ? savedEdit(stored, now) : stored;
          return effect.kind === 'hold'
            ? { ...edited, other: effect.other, refusal: null }
            : edited;
        });
        if (effect.kind === 'hold') return { kind: 'kept-apart', opened: next };
        if (deletedElsewhere && record === undefined) {
          await this.forgetDeletedElsewhere(id);
          return { kind: 'kept-local', opened: next };
        }
        return { kind: 'saved', opened: next };
      });
    } catch (error) {
      if (!(error instanceof MemoryReplaced) || step.wrote) throw error;
      return this.keepApart(song, opened, nameCopy);
    }
    if (refresh) this.device.refreshed();
    await this.publish();
    return saved;
  }

  /**
   * An editor's save of `song`, made from `opened`, once this tab's memory of sync was taken over
   * by a newer build (MemoryReplaced): no write can be marked, so none goes over a song anyone else
   * may hold. The save is kept as a new song only on this device, named with `nameCopy` as a copy,
   * which the editor holds from then on and which needs no mark, since nothing else wrote it; a
   * later save from that editor goes into it while it is as it was written, and into another new
   * song otherwise. The list of songs and the other tabs hear of it as of a song added here.
   */
  private async keepApart(
    song: SerializedSong,
    opened: OpenedVersion,
    nameCopy: CopyName
  ): Promise<EditedSave> {
    const kept = await this.songLock.run(async () => {
      const before = this.keptApart.get(opened.id);
      const now = before === undefined ? null : await this.deviceSong(opened.id);
      // A damaged song is not as it was written: the save goes to a new song, as for one gone; so
      // does one the update skipped.
      if (
        before !== undefined &&
        now !== null &&
        !isDamaged(now) &&
        !isSkipped(now) &&
        sameSong(before, now)
      ) {
        const written = { ...song, id: opened.id };
        await this.device.writeSong(written);
        this.keptApart.set(opened.id, written);
        return written;
      }
      // A copy (songLibrary.ts): what the song was published as stays with the song it was.
      const made = serializedCopy({
        ...song,
        id: null,
        name: before === undefined ? nameCopy(song.name) : song.name,
      });
      const copied = { ...made, id: await this.device.copySong(made) };
      this.keptApart.set(copied.id, copied);
      return copied;
    });
    this.device.refreshed();
    this.tabs?.tell();
    return {
      kind: 'copied',
      why: 'replaced',
      copy: kept.id,
      name: kept.name,
      song: kept,
      opened: openedVersion(kept.id, kept, undefined),
    };
  }

  /**
   * Runs `write`, the App's own write of the song `id` on this device (an edit, a rename, a move
   * to a folder), which reads the song again itself, and records it as songSaved does, as one step
   * that sync's writes of songs and an editor's saves wait for: none writes over another unseen.
   * `content`: whether more than the song's name and folder may change.
   */
  async songWritten(id: string, write: () => Promise<unknown>, content: boolean): Promise<void> {
    const changed = await this.songLock.run(() => this.writeNoted(id, write, content));
    if (changed !== undefined) await this.publish();
  }

  /**
   * Runs `write`, which writes only what the song `id` remembers of the Song Library, reading the
   * song again itself (songLibrary.ts), as songWritten writes a rename: under the song lock, with a
   * mark that is no change of its content, so that an editor holding the song saves into it as
   * before, and the song goes to the Account as any change of it does. Not while the song is marked
   * changed on another device, which waits for the person to pick a version (decision 0037): false
   * then, writing nothing.
   */
  async songRemembering(id: string, write: () => Promise<unknown>): Promise<boolean> {
    const done = await this.songLock.run(async () => {
      if ((await this.memory.song(id))?.other != null) return null;
      return { changed: await this.writeNoted(id, write, false) };
    });
    if (done === null) return false;
    if (done.changed !== undefined) await this.publish();
    return true;
  }

  /**
   * Under the song lock: runs `write`, a write of the song `id` that reads it again itself, noted
   * as a write of its content or not (`content`), and records it as songSaved does. Answers the
   * song's record once something changed, undefined otherwise.
   */
  private async writeNoted(
    id: string,
    write: () => Promise<unknown>,
    content: boolean
  ): Promise<SongRecord | undefined> {
    // Read first: once the memory was taken over by a newer build, nothing is written.
    const prior = await this.memory.writes(id);
    const before = await this.deviceSong(id);
    // A write of a song no longer on the device writes nothing, nor one the update skipped, which
    // is not on it yet. A damaged song is on the device: its rename or folder (a patch, which needs
    // no notes) is noted and recorded as for any song, and waits until the song is whole again
    // (sendSong, receive).
    if (before === null || isSkipped(before)) {
      await write();
      return undefined;
    }
    // The mark first, then the song, as an editor's save does (saveEdited).
    await this.noteWrite(id, content, null);
    await write();
    try {
      const after = await this.deviceSong(id);
      if (after !== null && !isSkipped(after) && sameRead(before, after)) {
        // Nothing changed (the same name, the same folder): no new mark, which a question asked
        // meanwhile (seen) would read as a change.
        await this.memory.changeWrites(id, () => prior);
        return undefined;
      }
      return await this.recordSaved(id);
    } catch (error) {
      // The song is written, and its mark is new: what sync could not note of it is found again
      // by the next save.
      console.error('sync', error);
      return undefined;
    }
  }

  /**
   * The song `id` as it is now, for a change the person is about to be asked about. A song with no
   * mark yet is given its first, so that the answer is checked against a write (replaceUnchanged,
   * songRemoving): a song added a moment ago, say, as the chart generator adds one.
   */
  seen(id: string): Promise<SongSeen> {
    return this.songLock.run(async () => {
      const writes = await this.memory.writes(id);
      // A damaged song is on the device, and gets its mark as any song; one the update skipped is
      // not on it yet.
      const song = writes === undefined ? await this.deviceSong(id) : null;
      if (writes !== undefined || song === null || isSkipped(song))
        return { mark: writes?.mark ?? null };
      return { mark: (await this.noteWrite(id, false, null))?.mark ?? null };
    });
  }

  /**
   * Runs `write`, which writes the song `id` whole, only while the song is as it was `seen` and not
   * marked changed on another device: the song as it is once written, or null, writing nothing,
   * otherwise. `content` false: `write` changes only the song's name or folder.
   */
  async replaceUnchanged(
    id: string,
    seen: SongSeen,
    write: () => Promise<unknown>,
    content = true
  ): Promise<SongSeen | null> {
    const done = await this.songLock.run(async (): Promise<SongSeen | null> => {
      if (!(await this.unchangedSince(id, seen))) return null;
      // A song deleted since (in another tab, say) is not made again by its replacement, nor one
      // the update skipped. A damaged song is still there: its folder is written as any song's (a
      // patch, needing no notes).
      const song = await this.deviceSong(id);
      if (song === null || isSkipped(song)) return null;
      const writes = await this.noteWrite(id, content, null);
      await write();
      await this.recordSaved(id);
      return { mark: writes?.mark ?? null };
    });
    if (done !== null) await this.publish();
    return done;
  }

  /**
   * The person deleted the song `id` on this device: `remove` removes it, and sync records it, as
   * one step with every other write of songs. With `seen`, the song as it was when they were
   * asked, nothing is removed once it was written since or marked changed on another device:
   * 'changed' then. Told to the other tabs even for a Local Song, which sync holds no record of: a
   * list of songs open in one of them follows it.
   */
  async songRemoving(
    id: string,
    remove: () => Promise<unknown>,
    seen?: SongSeen
  ): Promise<'removed' | 'changed'> {
    const removed = await this.songLock.run(async () => {
      // Read first: once the memory was taken over by a newer build, nothing is removed.
      await this.memory.writes(id);
      if (seen !== undefined && !(await this.unchangedSince(id, seen))) return false;
      // Skipped by the update, the song is not on the device to delete (no list shows it): the
      // removal writes nothing, and nothing is recorded or sent, so that the Account's copy stays.
      const skipped = isSkipped(await this.deviceSong(id));
      await remove();
      this.forgetDamaged(id);
      if (!skipped) await this.recordRemoved(id);
      return true;
    });
    await this.publish();
    return removed ? 'removed' : 'changed';
  }

  /**
   * The person deleted every song on this device ("Delete all songs"): `clear` removes them, as one
   * step with every other write of songs, and their marks go with them. Their records stay: a
   * Synced Song comes back from the Account, as any song missing from the device does (whatToSend),
   * and an editor that still holds one keeps its save as a new song only on this device.
   */
  async songsCleared(clear: () => Promise<unknown>): Promise<void> {
    await this.lock.run(() =>
      this.songLock.run(async () => {
        const ids = (await this.device.infos()).flatMap((song) =>
          song.id === null ? [] : [song.id]
        );
        // The marks first: a clear that stops half way leaves songs with no mark, which an editor's
        // save compares with what it opened rather than writing over them.
        for (const id of ids) await this.memory.changeWrites(id, () => undefined);
        await clear();
        this.forgetReads();
      })
    );
    this.device.refreshed();
    await this.publish();
  }

  /** Under the song lock: whether the song is as it was `seen`, and not marked. */
  private async unchangedSince(id: string, seen: SongSeen): Promise<boolean> {
    if ((await this.memory.song(id))?.other != null) return false;
    return ((await this.memory.writes(id))?.mark ?? null) === seen.mark;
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
        else if (session.kind === 'signed-out') await this.heardSignedOut();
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
    // Another tab may have read a moment ago: an Account new here has never been read.
    await this.pass(false, 'stale');
  }

  /**
   * A song was added on this device, with the place the person chose, `'device'` for a song that
   * defaults to this device (a Download from the Song Library) without changing the person's last
   * choice, or none where no prompt asked. Answers where it went, or null when nobody is signed in
   * and nobody was asked about it. A choice holds only for the Account it was asked for, and "In my
   * account" only while the Allowance has room for the song and what moves with it: otherwise the
   * song stays on this device, and the answer says why.
   */
  async songAdded(id: string, chosen?: AddedPlace): Promise<AddedSong | null> {
    // One after another, in the order they were added, so that each counts the songs before it.
    const placed = await this.lock.run(() => this.placeNewSong(id, chosen));
    if (placed !== null) await this.publish();
    return placed;
  }

  private async placeNewSong(id: string, chosen?: AddedPlace): Promise<AddedSong | null> {
    const profile = await this.signedInProfile();
    if (chosen === 'device') return profile === null ? null : { place: 'device', notKept: null };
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
    const record = await this.songLock.run(async () => {
      await this.noteWrite(id, true, null);
      return this.recordSaved(id);
    });
    if (record !== undefined) await this.publish();
  }

  private recordSaved(id: string): Promise<SongRecord | undefined> {
    const now = this.clock.now();
    return this.memory.changeSong(id, (stored) =>
      stored?.intent === 'synced' ? savedEdit(stored, now) : stored
    );
  }

  /** A song was deleted on this device, as songRemoving records it. */
  async songRemoved(id: string): Promise<void> {
    await this.songLock.run(() => this.recordRemoved(id));
    await this.publish();
  }

  /** Under the song lock: the person deleted the song `id` on this device. */
  private async recordRemoved(id: string): Promise<void> {
    await this.memory.changeSong(
      id,
      (stored) => stored && { ...stored, intent: 'deleted', other: null }
    );
    await this.memory.changeWrites(id, () => undefined);
  }

  /**
   * A folder was made, renamed or given another sort order on this device: one the Account keeps
   * goes to it again. A new one goes with its first Synced Song (sendFolders), and one leaving the
   * Account leaves it all the same.
   */
  async folderSaved(id: string): Promise<void> {
    await this.memory.changeFolder(
      id,
      (stored) =>
        stored && {
          ...stored,
          pending: stored.pending === 'remove' ? 'remove' : 'put',
          refused: false,
        }
    );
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
    const moving = movingTogether(ids, await this.device.infos(), 'device');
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
    // A damaged song the Account holds is made whole from the Account's version first: the move
    // takes the song out of the Account, whose copy may be the only whole one. When that cannot be
    // done now, nothing moves, and the person is told to try again ('song-changed').
    const unhealed = await this.healBeforeLeaving(ids);
    if (unhealed.length > 0) return { kind: 'song-changed', songs: unhealed };
    const recorded = await this.lock.run(async (): Promise<RecordedMove | MoveOutcome> => {
      const { session } = await this.memory.device();
      if (session.kind === 'signed-out') return { kind: 'not-signed-in' };
      const account = session.profile.id;
      if (question !== undefined && question.account !== account)
        return { kind: 'account-changed' };
      const moving = movingTogether(ids, await this.device.infos(), 'device');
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
   * The damaged Synced Songs among those moving back to this device with `ids` that the Account
   * holds, each healed from it now (healFromAccount); answers those it could not reach.
   */
  private async healBeforeLeaving(ids: readonly string[]): Promise<string[]> {
    const { session } = await this.memory.device();
    if (session.kind !== 'signed-in') return [];
    const unhealed: string[] = [];
    for (const id of movingTogether(ids, await this.device.infos(), 'device')) {
      const record = await this.memory.song(id);
      if (record?.intent !== 'synced' || record.account !== session.profile.id) continue;
      if (record.version === 0) continue;
      if (!isDamaged(await this.songLock.run(() => this.deviceSong(id)))) continue;
      if ((await this.healFromAccount(id)) === 'unreachable') unhealed.push(id);
    }
    return unhealed;
  }

  /**
   * The person's pick for a song changed on another device [0037]. `nameCopy` names the copy that
   * keeping both makes, in the person's language. With `question`, the versions the person was
   * shown, nothing is done unless the same Account is signed in and both versions are still the
   * ones shown. A pick that fails half way throws PickFailed, which says what it had done.
   */
  async resolveConflict(
    id: string,
    choice: ConflictChoice,
    nameCopy: CopyName,
    question?: ConflictQuestion
  ): Promise<ConflictOutcome> {
    const outcome = await this.lock.run(() =>
      this.songLock.run(async (): Promise<ConflictOutcome> => {
        const record = await this.memory.song(id);
        if (record?.other == null) return { kind: 'not-marked' };
        if (question !== undefined) {
          const profile = await this.signedInProfile();
          if (profile !== question.account || record.account !== question.account)
            return { kind: 'account-changed' };
          if (record.other.version !== question.held || record.edit !== question.edit)
            return { kind: 'changed' };
        }
        // Damaged, or skipped by the update, since the person was shown the two versions: this
        // device's version can no longer be kept, nor kept beside the Account's, so the pick
        // changed under them ('changed', nothing done); the Account's can be taken, which ends the
        // damage (versions answers null for it, so no person is asked to pick for it now).
        const read = await this.deviceSong(id);
        if ((isDamaged(read) || isSkipped(read)) && choice !== 'account')
          return { kind: 'changed' };
        const deviceSong = isDamaged(read) || isSkipped(read) ? null : read;
        let copy: string | null = null;
        let replaced = false;
        try {
          // The copy is made before the device's song is written over, so a stop between the two
          // leaves two songs and never none. It is a copy (songLibrary.ts): what the song was
          // published as stays with the song that keeps its ID.
          if (choice === 'both' && deviceSong !== null) {
            const name = nameCopy(deviceSong.name);
            await this.device.copySong(serializedCopy({ ...deviceSong, id: null, name }));
            copy = name;
          }
          if (choice !== 'device') {
            const taken = takenVersion(id, record.other);
            // The mark first, then the song, as everywhere (saveEdited).
            await this.noteWrite(
              id,
              deviceSong === null || !sameContent(deviceSong, taken),
              detailsOf(record.other.song)
            );
            await this.device.writeSong(taken);
            this.forgetDamaged(id);
            replaced = true;
          }
          await this.memory.changeSong(id, (stored) =>
            stored?.other == null ? stored : resolved(stored, stored.other, choice)
          );
        } catch (error) {
          if (copy !== null || replaced) this.device.refreshed();
          throw new PickFailed(copy, replaced, error);
        }
        return { kind: 'resolved' };
      })
    );
    if (outcome.kind !== 'resolved') return outcome;
    // The pick is done: a step after it that fails (telling the lists of songs) does not undo it,
    // nor make it look undone.
    try {
      this.device.refreshed();
      await this.publish();
    } catch (error) {
      console.error('sync: after a pick', error);
    }
    void this.pass(false, 'always').catch((error: unknown) => console.error('sync', error));
    return outcome;
  }

  /**
   * The Local Songs the person can choose to move to the Account, with what moves with each and
   * the room left, counted as moveToAccount counts it; null while nobody is signed in.
   */
  async songsToMove(): Promise<MoveChoice | null> {
    const profile = await this.signedInProfile();
    if (profile === null) return null;
    const songs = await this.device.infos();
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
    await this.pass(true, 'always');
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
   * sign-in waits for it, or the sign-in it starts would be the one ended. The device no longer
   * counts as known signed out from here (knownSignedOut): a sign-in whose return is lost, or whose
   * check does not come, is asked about at the next start.
   */
  async settleSignOut(): Promise<boolean> {
    return this.lock.run(async () => {
      await this.forgetSignedOutSeen();
      return !(await this.memory.device()).endOwed || (await this.payEndOwed());
    });
  }

  /**
   * Reads what changed and sends what waits now, without holding edits back: those of every song,
   * or, given `id`, of that song alone, as sharing it asks (the music Apps' decision 0023), so that
   * its link does not open an older version than the one on the screen; the others' stay held.
   */
  syncNow(id?: string): Promise<void> {
    return this.pass(id === undefined ? true : { only: id }, 'always');
  }

  /**
   * Sends now what waits, without holding edits back: those of every song, or, given `id`, of that
   * song alone, as pressing Save, closing the song or hiding the page asks (ADR-0025). The Account
   * is read only when what is sent needs it, and nothing is called when nothing waits.
   */
  sendNow(id?: string): Promise<void> {
    return this.pass(id === undefined ? true : { only: id }, 'never');
  }

  /** Reads and sends as the engine would on its own: held edits stay held. */
  nudge(): Promise<void> {
    return this.pass(false, 'always');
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
    await this.pass(false, 'always');
    return null;
  }

  /**
   * A song the update skipped was restored from the songs from before the update (the Backup
   * page): read again, so that what waited of it is sent, or the person is asked, as for any song.
   */
  async songRestored(id: string): Promise<void> {
    // Read again: what waited of it, held while it was skipped, goes at the next pass, woken here.
    await this.songLock.run(() => this.deviceSong(id));
    await this.publish();
  }

  /**
   * Takes the Account's version of the damaged song `id` now, as a pass does by itself (sendSong),
   * for a person restoring it: the Account's copy is the newest there is. It asks the service as a
   * pass would: not while the service said to wait, and a limit, a sign-in ended or a refusal is
   * noted as a pass notes it (stoppedBy). No answer is not said as sync being offline, which only
   * a pass says. See HealAnswer for what it answers; only `not-in-account` lets the person's
   * restore take the song from elsewhere.
   */
  async healFromAccount(id: string): Promise<HealAnswer> {
    const answer = await this.lock.run(async (): Promise<HealAnswer> => {
      const read = await this.deviceSong(id);
      if (read === null || isSkipped(read)) return 'not-in-account';
      if (!isDamaged(read)) return 'healed';
      const { session } = await this.memory.device();
      const record = await this.memory.song(id);
      if (
        session.kind === 'signed-out' ||
        record === undefined ||
        record.account !== session.profile.id ||
        record.version === 0 ||
        record.intent === 'deleted'
      )
        return 'not-in-account';
      // The sign-in ended or was refused: the Account holds it, out of reach until it is back.
      if (session.kind !== 'signed-in') return 'unreachable';
      const profile = session.profile.id;
      if ((await this.memory.account(profile)).retryAt > this.clock.now()) return 'unreachable';
      try {
        await this.fetchAccountVersion(profile, id);
      } catch (error) {
        if (error instanceof MemoryReplaced) return 'unreachable';
        if (!(error instanceof PassStopped && error.reason.code === 'NO_ANSWER'))
          await this.stoppedBy(profile, error);
        return 'unreachable';
      }
      await this.answered(profile);
      const now = await this.deviceSong(id);
      if (now !== null && !isDamaged(now)) return 'healed';
      // The Account answered and holds no version of it that heals it.
      this.healFailed.add(id);
      return 'not-in-account';
    });
    if (this.touched) {
      this.touched = false;
      this.device.refreshed();
    }
    await this.publish();
    return answer;
  }

  /** The service answered: what it last said of waiting stands no more, as after a pass. */
  private async answered(profile: ProfileId): Promise<void> {
    await this.memory.changeAccount(profile, (stored) => ({
      ...stored,
      retryAt: 0,
      failures: 0,
    }));
    this.offline = false;
    this.limited = false;
  }

  // The pass: read what changed, then send what waits.

  /**
   * One pass. `flush` sends held edits too: of every song (true), of none (false), or of one song
   * alone (`only`), whose edit is then sent at once and every other song's after its hold. `ask`
   * says whether it reads the Account's changes before it sends (readsFirst). A pass with nothing
   * to read or send calls nothing.
   */
  private async pass(flush: Flush, ask: ReadAsk): Promise<void> {
    if (this.stopped) return;
    await this.lock.run(async () => {
      const { session, endOwed } = await this.memory.device();
      if (endOwed) await this.payEndOwed();
      if (session.kind !== 'signed-in') return;
      const profile = session.profile.id;
      if ((await this.memory.account(profile)).retryAt > this.clock.now()) return;
      this.busy = true;
      // A round that ends well is timed, when it called the service; one stopped by a failure is not.
      const round = span('timing.sync.round');
      try {
        this.readThisPass = false;
        this.readAfter = false;
        this.called = false;
        await this.leaveEmptiedFolders(profile);
        if (await this.readsFirst(profile, flush, ask)) await this.readChanges(profile);
        await this.sendFolders(profile);
        await this.sendSongs(profile, flush);
        // Read once more after sending what changes what the Account counts or holds: the device's
        // own changes come back as already seen, and the Allowance is the service's word on it.
        if (this.readAfter) await this.readChanges(profile);
        // A pass that called nothing learned nothing of the service: what it last said stands.
        if (this.called) {
          await this.answered(profile);
          round();
        }
      } catch (error) {
        // A newer build took the memory over: nothing more is noted, and the person is asked to
        // reload (SyncStore).
        if (error instanceof MemoryReplaced) return;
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
        this.limited = true;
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
      // A call the service could not take is no sign of being offline: the pass waits as after no
      // answer, and is said as the App's fault in the console.
      case 'INPUT_REFUSED':
        console.error('sync: the service could not take a call');
        await this.memory.changeAccount(profile, (stored) => ({
          ...stored,
          failures: stored.failures + 1,
          retryAt: now + waitAfterNoAnswer(stored.failures + 1),
        }));
        return;
      default:
        this.offline = true;
        await this.memory.changeAccount(profile, (stored) => ({
          ...stored,
          failures: stored.failures + 1,
          retryAt: now + waitAfterNoAnswer(stored.failures + 1),
        }));
    }
  }

  /**
   * Whether a pass reads the Account's changes before it sends (ADR-0025): as `ask` says, and
   * whenever what it sends needs it (sendsNeedRead).
   */
  private async readsFirst(profile: ProfileId, flush: Flush, ask: ReadAsk): Promise<boolean> {
    const account = await this.memory.account(profile);
    const since = this.clock.now() - account.readAt;
    if (ask === 'always') return true;
    if (ask === 'stale' && since >= READ_ON_RETURN_MS) return true;
    if (ask === 'due' && this.page.visible() && since >= READ_EVERY_MS) return true;
    return this.sendsNeedRead(profile, account, flush);
  }

  /**
   * Whether what a pass would send now needs the Account's changes read first, as every pass read
   * them before ADR-0025: a new song, a catch-up under way, an Account never read here and any work
   * on folders. An edit of a song the Account already holds, a deletion and a move back to the device
   * find out for themselves whether the song moved on in the Account (each answers
   * VERSION_MOVED_ON), and the pass reads then.
   */
  private async sendsNeedRead(
    profile: ProfileId,
    account: AccountRecord,
    flush: Flush
  ): Promise<boolean> {
    if (account.catchUp !== null || (account.readAt === 0 && account.position === 0)) return true;
    if (await this.folderWorkWaits(profile)) return true;
    const now = this.clock.now();
    for (const record of await this.memory.songs()) {
      // A damaged Synced Song sends nothing (sendSong), nor one the update skipped that is held.
      if (record.account !== profile || this.waitsDamaged(record) || this.waitsSkipped(record))
        continue;
      const send = whatToSend(record, true, account.allowance, now, flushes(flush, record.id));
      if (send.kind === 'put' && send.startedFrom === 0) return true;
    }
    return false;
  }

  /** Whether sendFolders would send anything now: a folder to remove, put or enrol. */
  private async folderWorkWaits(profile: ProfileId): Promise<boolean> {
    const records = new Map(
      (await this.memory.folders())
        .filter((record) => record.account === profile)
        .map((record) => [record.id, record])
    );
    for (const record of records.values())
      if (record.pending === 'remove' || (record.pending === 'put' && !record.refused)) return true;
    const held = await this.foldersHeld(profile);
    return (await this.device.folders()).some(
      ({ id }) => id !== null && isServiceId(id) && held.has(id) && !records.has(id)
    );
  }

  /**
   * Reads what changed in the Account and takes it, then notes which of its folders hold a Synced
   * Song now, even after a read cut off half way: an emptying noted after this one is this
   * device's own (leaveEmptiedFolders). A read that ends is noted for every tab (readAt).
   */
  private async readChanges(profile: ProfileId): Promise<void> {
    this.called = true;
    try {
      await this.readChangePages(profile);
    } finally {
      await this.noteHeldFolders(profile);
    }
    this.readThisPass = true;
    // What was sent before it is in what it read.
    this.readAfter = false;
    const readAt = this.clock.now();
    await this.memory.changeAccount(profile, (stored) => ({
      ...stored,
      readAt: Math.max(stored.readAt, readAt),
    }));
  }

  private async readChangePages(profile: ProfileId): Promise<void> {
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
            links: stored.links.map((shared) => shared.song),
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
    for (const id of catchUp.songs)
      await this.songLock.run(async () => {
        const record = await this.memory.song(id);
        if (record !== undefined && record.account === profile)
          await this.takeSongEffect(id, unnamedSongEffect(record));
      });
    for (const id of catchUp.folders) {
      const record = await this.memory.folder(id);
      if (
        record !== undefined &&
        record.account === profile &&
        unnamedFolderEffect(record) === 'remove'
      )
        await this.folderLeftAccount(profile, id);
    }
    // A link the read did not name ended while this device was away, its notice gone for good.
    const ended = new Set(catchUp.links);
    await this.memory.changeAccount(profile, (stored) => ({
      ...stored,
      links: stored.links.filter((shared) => !ended.has(shared.song)),
      catchUp: null,
    }));
  }

  private async applyChange(profile: ProfileId, change: Change): Promise<void> {
    if (change.kind === 'folder-put' || change.kind === 'folder-removed')
      return this.applyFolderChange(profile, change);
    if (change.kind === 'song-shared' || change.kind === 'song-unshared')
      return this.applyLinkChange(profile, change);
    const { id } = change;
    // Decided and done as one with the record as it is then, so that an edit saved meanwhile is
    // never removed with the song: it turns the removal into keeping the song as a Local Song.
    const effect = await this.songLock.run(async () => {
      const record = await this.memory.song(id);
      if (record !== undefined && record.account !== profile) return null;
      const decided = songChangeEffect(record, change);
      if (decided.kind !== 'fetch') await this.takeSongEffect(id, decided);
      return decided;
    });
    if (effect?.kind === 'fetch') await this.fetchAccountVersion(profile, id);
  }

  /**
   * A song gained or lost its Share Link [0047]: noted for the Account, and nothing else changes.
   * The song itself is the song's own changes' business, which come apart.
   */
  private async applyLinkChange(profile: ProfileId, change: LinkChange): Promise<void> {
    await this.memory.changeAccount(profile, (stored) => ({
      ...stored,
      links: linksAfter(stored.links, change),
    }));
  }

  /** Under the song lock: what a change, or a catch-up, does to a song and its record. */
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
        await this.rememberDeletedElsewhere(id);
        await this.memory.changeSong(id, () => undefined);
        return;
      case 'forget':
        await this.memory.changeSong(id, () => undefined);
        return;
      case 'remove':
        await this.rememberDeletedElsewhere(id);
        await this.device.removeSong(id);
        this.forgetDamaged(id);
        this.skipped.delete(id);
        this.touched = true;
        await this.memory.changeSong(id, () => undefined);
        await this.memory.changeWrites(id, () => undefined);
        return;
    }
  }

  /** A mark of a write of a song (SongWrites), unlike any other. */
  private newMark(): string {
    return `${this.clock.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  }

  /**
   * Under the song lock, before the song is written: notes a write of the song `id` on the device,
   * whoever makes it. `content`: whether more than its name and folder may change; `account`: when
   * it is sync's, of a version taken from the Account, that version's name and folder.
   */
  private noteWrite(
    id: string,
    content: boolean,
    account: SongDetails | null
  ): Promise<SongWrites | undefined> {
    const mark = this.newMark();
    return this.memory.changeWrites(id, (stored) => {
      if (content) return { id, mark, content: mark, account };
      // Only the name or the folder: the content's mark stays, and so does whose it was; a version
      // from the Account that changes only them gives the Account's name and folder anew.
      const before = stored?.account ?? null;
      return {
        id,
        mark,
        content: stored?.content ?? null,
        account: before !== null && account !== null ? account : before,
      };
    });
  }

  /** Notes a song deleted on another device, for an editor that still holds it (saveEdited). */
  private async rememberDeletedElsewhere(id: string): Promise<void> {
    await this.memory.changeDevice((stored) => ({
      ...stored,
      deletedElsewhere: [...stored.deletedElsewhere.filter((other) => other !== id), id].slice(
        -DELETED_ELSEWHERE_KEPT
      ),
    }));
  }

  private async forgetDeletedElsewhere(id: string): Promise<void> {
    if (!(await this.memory.device()).deletedElsewhere.includes(id)) return;
    await this.memory.changeDevice((stored) => ({
      ...stored,
      deletedElsewhere: stored.deletedElsewhere.filter((other) => other !== id),
    }));
  }

  private async applyFolderChange(profile: ProfileId, change: FolderChange): Promise<void> {
    const record = await this.memory.folder(change.id);
    if (record !== undefined && record.account !== profile) return;
    const effect = folderChangeEffect(record, change);
    if (effect === 'nothing') return;
    if (change.kind === 'folder-removed') return this.folderLeftAccount(profile, change.id);
    // The Account's copy of what this device sent, its name made one the Account keeps
    // (folderNameForService): the device keeps the name as the person typed it.
    const onDevice = (await this.device.folders()).find((folder) => folder.id === change.id);
    const sentFromHere =
      onDevice !== undefined &&
      folderNameForService(onDevice.name) === change.name &&
      folderSortOrder(onDevice.filterType) === change.sortOrder;
    if (!sentFromHere) {
      this.touched = true;
      await this.device.writeFolder({
        id: change.id,
        name: change.name,
        sortOrder: change.sortOrder,
      });
    }
    await this.memory.changeFolder(change.id, (stored) => ({
      id: change.id,
      account: profile,
      pending: null,
      refused: false,
      held: stored?.held ?? false,
    }));
  }

  /**
   * A folder the Account no longer keeps: removed, or emptied of Synced Songs, on another device.
   * As one step with every other write of songs, it leaves this device with its songs taken out of
   * it, or it stays as this device's own while a Local Song is in it (folderLeftEffect); the Synced
   * Songs in it leave it either way, so that it is not sent back with them. Only their folder
   * changes.
   */
  private async folderLeftAccount(profile: ProfileId, id: string): Promise<void> {
    this.touched = true;
    await this.songLock.run(async () => {
      const synced = syncedSongIds(await this.memory.songs(), profile);
      const inIt = (await this.device.infos()).filter((song) => song.folderId === id);
      const kept = folderLeftEffect(inIt, synced) === 'keep';
      const leaving = kept ? inIt.filter((song) => song.id !== null && synced.has(song.id)) : inIt;
      // The marks first, then the songs, as everywhere (saveEdited).
      for (const song of leaving) if (song.id !== null) await this.noteWrite(song.id, false, null);
      if (!kept) await this.device.removeFolder(id);
      else
        for (const song of leaving)
          await this.device.patchSong(song.id, (now) =>
            now.folderId === id ? { ...now, folderId: null } : undefined
          );
    });
    await this.memory.changeFolder(id, () => undefined);
  }

  /** The folders a Synced Song of `profile` is in on this device now. */
  private async foldersHeld(profile: ProfileId): Promise<Set<string>> {
    const synced = syncedSongIds(await this.memory.songs(), profile);
    return foldersOfSyncedSongs(await this.device.infos(), synced);
  }

  /**
   * Notes which of the Account's folders a Synced Song is in on this device now (FolderRecord.held),
   * once the Account's changes are read and taken.
   */
  private async noteHeldFolders(profile: ProfileId): Promise<void> {
    const records = (await this.memory.folders()).filter((record) => record.account === profile);
    if (records.length === 0) return;
    const held = await this.foldersHeld(profile);
    for (const { id } of records)
      await this.memory.changeFolder(id, (stored) =>
        stored === undefined || stored.held === held.has(id)
          ? stored
          : { ...stored, held: held.has(id) }
      );
  }

  /**
   * Takes off the Account each folder emptied of Synced Songs on this device since sync last read
   * the Account's changes: its last one moved to another folder, moved back to this device or
   * deleted. The folder stays on this device. Only an emptying of this device's own counts: one
   * read from the Account was another device's, which took the folder off itself if it was its to
   * take, so that a device that does not show every song the Account holds (one it cannot read,
   * say) never takes off a folder that still holds one.
   */
  private async leaveEmptiedFolders(profile: ProfileId): Promise<void> {
    const records = (await this.memory.folders()).filter(
      (record) => record.account === profile && record.held && record.pending !== 'remove'
    );
    if (records.length === 0) return;
    const held = await this.foldersHeld(profile);
    for (const { id } of records)
      if (!held.has(id))
        await this.memory.changeFolder(
          id,
          (stored) => stored && { ...stored, pending: 'remove', refused: false, held: false }
        );
  }

  /** Fetches the Account's version of a song and does with it what fetchedEffect says. */
  private async fetchAccountVersion(profile: ProfileId, id: string): Promise<void> {
    this.called = true;
    const got = await this.service.songs.get({ id });
    if (!got.ok) {
      // Gone since: the change that removed it comes later in the order.
      if (got.error.code === 'SONG_NOT_FOUND') return;
      throw new PassStopped(got.error);
    }
    const song = await decodeSongFileInWorker(
      new Uint8Array(await got.value.file.arrayBuffer()),
      id
    );
    if (song === null) {
      console.error('sync: the Account holds a file that is no song', id);
      return;
    }
    await this.receive(profile, id, got.value.version, song, got.value.changedAt.getTime());
  }

  /**
   * The Account's version of a song, fetched: decided and written as one step that the App's own
   * writes of songs and an editor's saves wait for, so that neither is written over unseen.
   * `changedAt` is when the service wrote it, by its clock.
   */
  private receive(
    profile: ProfileId,
    id: string,
    version: SongVersion,
    song: SerializedSong,
    changedAt: number | null
  ): Promise<void> {
    return this.songLock.run(async () => {
      const record = await this.memory.song(id);
      const seenEdit = record?.edit ?? 0;
      const read = await this.deviceSong(id);
      const hold = (stored: SongRecord | undefined) =>
        holding(stored, profile, id, { version, song, changedAt, local: null });
      // Skipped by the update, with something of it waiting to be sent: not here yet, and never
      // written over. The Account's version is held beside it, and the person picks once it is
      // restored. With nothing waiting, it is taken under its ID as for a song not on the device.
      if (isSkipped(read) && record !== undefined && waitsToBeSent(record)) {
        await this.memory.changeSong(id, hold);
        return;
      }
      // Deleted here from this version or a later one (since the fetch began, say): the deletion
      // stands, and the version is never written back over it. A newer version comes back, as
      // fetchedEffect says (changed on another device meanwhile).
      if (record?.intent === 'deleted' && version <= record.version) return;
      // Moved back to this device: the move stands, whatever the version (songChangeEffect's
      // `raise`). A damaged song is made whole from the Account's version first, so that the move
      // can go (sendSong never sends it damaged); the move then goes from that version.
      if (record?.intent === 'local') {
        if (isDamaged(read)) {
          await this.noteWrite(id, true, detailsOf(song));
          await this.device.writeSong({ ...song, id });
          this.forgetDamaged(id);
          this.touched = true;
        }
        await this.memory.changeSong(
          id,
          (stored) => stored && { ...stored, version: Math.max(stored.version, version) }
        );
        return;
      }
      // Damaged: the device holds no version to keep or to agree with, so the Account's is taken,
      // written whole over it, which ends the damage. A name or folder this device gave it since
      // its last version stays, and is sent with it (as takenVersion keeps one), but only when the
      // Account's version is the one this device had: a newer one is taken whole, its name and
      // folder included, and nothing of the damaged song is sent after it.
      const damaged = isDamaged(read) ? read.light : null;
      const deviceSong = isDamaged(read) || isSkipped(read) ? null : read;
      const asSent = deviceSong === null ? null : songAsSent(deviceSong);
      const effect = fetchedEffect(record, deviceSong, song, asSent);
      const keepsLocal =
        damaged !== null &&
        record?.changed === true &&
        version === record.version &&
        (damaged.name !== song.name || damaged.folderId !== song.folderId);
      const written =
        keepsLocal && damaged !== null
          ? { ...song, id, name: damaged.name, folderId: damaged.folderId }
          : song;
      if (effect.kind === 'adopt') {
        await this.memory.changeSong(id, (stored) => ({
          ...agreed(stored, profile, id, version, seenEdit),
          versionChangedAt: changedAt,
        }));
        return;
      }
      // An edit made here since the decision turns taking into holding: it is never written over.
      if (effect.kind === 'hold' || ((await this.memory.song(id))?.edit ?? 0) !== seenEdit) {
        await this.memory.changeSong(id, hold);
        return;
      }
      const before = await this.deviceSong(id);
      // A version that changes only the song's name or folder makes no editor's save stale. The
      // mark first, then the song, as everywhere (saveEdited). A damaged song's content is new.
      await this.noteWrite(
        id,
        before === null || isDamaged(before) || isSkipped(before) || !sameContent(before, written),
        detailsOf(song)
      );
      await this.device.writeSong(written);
      this.forgetDamaged(id);
      this.touched = true;
      await this.memory.changeSong(id, (stored) =>
        (stored?.edit ?? 0) === seenEdit
          ? {
              ...agreed(stored, profile, id, version, seenEdit),
              versionChangedAt: changedAt,
              // The name or folder kept waits to be sent.
              ...(keepsLocal ? { changed: true } : {}),
            }
          : hold(stored)
      );
    });
  }

  private async sendFolders(profile: ProfileId): Promise<void> {
    const onDevice = await this.device.folders();
    // A folder goes to the Account with its first Synced Song, whenever it was made: one that
    // holds only Local Songs stays this device's own (foldersOfSyncedSongs). On another device a
    // folder shows only its Synced Songs (chosen).
    const held = await this.foldersHeld(profile);
    for (const folder of onDevice) {
      const { id } = folder;
      if (id === null || !isServiceId(id) || !held.has(id)) continue;
      await this.memory.changeFolder(id, (stored) => {
        if (stored === undefined)
          return { id, account: profile, pending: 'put', refused: false, held: true };
        // Emptied, then given a Synced Song again before the Account heard: it stays there.
        if (stored.pending === 'remove') return { ...stored, pending: 'put', held: true };
        return stored;
      });
    }
    for (const record of await this.memory.folders()) {
      if (record.account !== profile || record.pending === null) continue;
      const { id } = record;
      if (record.pending === 'remove') {
        this.called = true;
        this.readAfter = true;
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
      this.called = true;
      this.readAfter = true;
      const answer = await this.service.folders.put({
        id,
        name,
        sortOrder: folderSortOrder(folder.filterType),
      });
      // A folder the Account will not keep is set aside, said, and the rest goes on.
      if (
        !answer.ok &&
        answer.error.code !== 'FOLDER_LIMIT_REACHED' &&
        answer.error.code !== 'INPUT_REFUSED'
      )
        throw new PassStopped(answer.error);
      await this.memory.changeFolder(
        id,
        (stored) => stored && { ...stored, pending: answer.ok ? null : 'put', refused: !answer.ok }
      );
    }
  }

  private async sendSongs(profile: ProfileId, flush: Flush): Promise<void> {
    // Deletions and moves first: they make room in the Allowance for the puts after them.
    const records = (await this.memory.songs())
      .filter((record) => record.account === profile)
      .sort((a, b) => Number(a.intent === 'synced') - Number(b.intent === 'synced'));
    for (const record of records)
      await this.sendSong(profile, record.id, flushes(flush, record.id), 1);
  }

  private async sendSong(
    profile: ProfileId,
    id: string,
    flush: boolean,
    triesLeft: number
  ): Promise<void> {
    const record = await this.memory.song(id);
    if (record === undefined || record.account !== profile) return;
    const deviceSong = await this.deviceSong(id);
    const intent = record.intent;
    if (
      isDamaged(deviceSong) &&
      (intent === 'synced' || (intent === 'local' && record.version > 0))
    ) {
      // A damaged Synced Song is on the device, never read as one gone: its record is neither
      // forgotten nor sent as a deletion, and nothing is put, as it has no notes to send. Once the
      // Account holds it, its version there, the newest there is, is taken and ends the damage
      // (receive); until then the record waits. A move back to this device of a song the Account
      // holds is never sent while this device holds it damaged (the Account's copy would be the
      // only whole one left): its Account version is taken first, keeping the move (receive), and
      // until it is, the move waits. A deletion needs no notes, and goes as for any song (below),
      // and so does a move back of a song the Account never held.
      if (record.version === 0) return;
      await this.fetchAccountVersion(profile, id);
      if (this.damaged.has(id)) {
        // The Account answered, and holds no version that heals it: not woken for again here.
        this.healFailed.add(id);
        return;
      }
      // Whole again: a name or folder kept from this device, or the move, goes now, as for any song.
      if (triesLeft > 0) await this.sendSong(profile, id, flush, triesLeft - 1);
      return;
    }
    const skipped = isSkipped(deviceSong);
    // Skipped by the update, with something of it waiting to be sent: held as it is until the
    // person restores it. Nothing is fetched over it, sent, forgotten or deleted. With nothing
    // waiting, the Account holds what this device last had: fetched under its ID as for a song not
    // on the device (whatToSend), and a restore then finds it already there.
    if (skipped && waitsToBeSent(record)) return;
    const { allowance } = await this.memory.account(profile);
    const send = whatToSend(
      record,
      deviceSong !== null && !skipped,
      allowance,
      this.clock.now(),
      flush
    );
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
        this.called = true;
        const answer = await this.service.songs.delete({ id, startedFrom: send.startedFrom });
        if (answer.ok || answer.error.code === 'SONG_NOT_FOUND') {
          await this.memory.changeSong(id, (stored) =>
            stored?.intent === 'deleted' ? undefined : stored
          );
          if (answer.ok) await this.leftAllowance(profile);
          return;
        }
        // Changed on another device since: its version comes back rather than being deleted
        // unseen (chosen), and the person can delete it again. The pass reads then, as it would
        // have before sending (ADR-0025): a song deleted or moved elsewhere is forgotten there.
        if (answer.error.code === 'VERSION_MOVED_ON') {
          this.readAfter = true;
          return this.fetchAccountVersion(profile, id);
        }
        throw new PassStopped(answer.error);
      }
      case 'make-local': {
        this.called = true;
        const answer = await this.service.songs.makeLocal({ id, startedFrom: send.startedFrom });
        if (answer.ok || answer.error.code === 'SONG_NOT_FOUND') {
          if (answer.ok) await this.leftAllowance(profile);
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
          this.readAfter = true;
          const { version } = answer.error;
          await this.memory.changeSong(id, (stored) => stored && { ...stored, version });
          if (triesLeft > 0) await this.sendSong(profile, id, flush, triesLeft - 1);
          return;
        }
        throw new PassStopped(answer.error);
      }
      case 'put':
        // Never a damaged song: a Synced Song's is handled above; nor one the update skipped.
        if (deviceSong === null || isDamaged(deviceSong) || isSkipped(deviceSong)) return;
        await this.put(profile, deviceSong, record, send.startedFrom, send.edit, triesLeft);
        return;
    }
  }

  /**
   * A Synced Song left the Account (deleted, or moved back to the device): it no longer counts
   * against the Allowance, which goes down by one here rather than being read again after it; the
   * next read brings the service's own word.
   */
  private async leftAllowance(profile: ProfileId): Promise<void> {
    await this.memory.changeAccount(profile, (stored) =>
      stored.allowance === null
        ? stored
        : {
            ...stored,
            allowance: { ...stored.allowance, used: Math.max(0, stored.allowance.used - 1) },
          }
    );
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
      await this.refuse(id, song.name, { code: 'ID_NOT_TAKEN' });
      return;
    }
    // In the current format whatever the device stores it in (ADR-0024); the device copy stays.
    const bytes = await encodeSongFileInWorker(songAsSent(song));
    if (bytes.length > SONG_FILE_MAX_BYTES) {
      await this.refuse(id, song.name, { code: 'FILE_TOO_LARGE', edit: sentEdit });
      return;
    }
    this.called = true;
    this.sending.add(id);
    this.showSending();
    let answer: Awaited<ReturnType<MusicService['songs']['put']>>;
    try {
      answer = await this.service.songs.put({
        id,
        startedFrom,
        file: new File([bytes], `${id}.json.gz`, { type: 'application/gzip' }),
      });
    } finally {
      this.sending.delete(id);
      this.showSending();
    }
    if (answer.ok) {
      const { version } = answer.value;
      // A new song counts against the Allowance; an edit of a song the Account held changes
      // nothing a read would bring back but this device's own put (ADR-0025).
      if (startedFrom === 0) this.readAfter = true;
      const now = this.clock.now();
      await this.memory.changeSong(
        id,
        (stored) => stored && afterPut(stored, version, sentEdit, now)
      );
      return;
    }
    this.readAfter = true;
    const { error } = answer;
    switch (error.code) {
      case 'VERSION_MOVED_ON':
        // Sent without reading first: the pass reads now, as it would have before sending, and the
        // song goes again from what the read left, so that it ends as it would have (ADR-0025).
        if (!this.readThisPass) {
          await this.readChanges(profile);
          return this.sendSong(profile, id, true, triesLeft);
        }
        return this.movedOn(profile, id, error.version, triesLeft);
      case 'ALLOWANCE_FULL':
        await this.memory.changeAccount(profile, (stored) => ({
          ...stored,
          allowance: { allowed: error.allowed, used: error.used },
        }));
        await this.refuse(id, song.name, { code: 'ALLOWANCE_FULL' });
        return;
      case 'FILE_TOO_LARGE':
        await this.refuse(id, song.name, { code: 'FILE_TOO_LARGE', edit: sentEdit });
        return;
      // Refused for this song as it is now, as a file too large is: the others go on.
      case 'INPUT_REFUSED':
        await this.refuse(id, song.name, { code: 'INPUT_REFUSED', edit: sentEdit });
        return;
      case 'NOT_A_SONG':
        await this.refuse(id, song.name, {
          code: 'NOT_A_SONG',
          reason: error.reason,
          edit: sentEdit,
        });
        return;
      default:
        throw new PassStopped(error);
    }
  }

  /** Keeps why the service did not take the song `id`, named `name`, and tells `refused`. */
  private async refuse(id: string, name: string, refusal: SongRefusal): Promise<void> {
    await this.memory.changeSong(id, (stored) => stored && { ...stored, refusal });
    try {
      this.refused?.({ id, name }, refusal);
    } catch (error) {
      console.error(error);
    }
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
      ? await decodeSongFileInWorker(new Uint8Array(await got.value.file.arrayBuffer()), id)
      : null;
    if (got.ok && song !== null) {
      await this.receive(profile, id, got.value.version, song, got.value.changedAt.getTime());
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
    const songs = await this.device.infos();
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
    await this.pass(false, 'always');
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

  /** The IDs of this device's Local Songs, newest first. */
  private async localSongs(): Promise<string[]> {
    const recorded = new Set((await this.memory.songs()).map((record) => record.id));
    return (await this.device.infos())
      .flatMap((song) => (song.id === null || recorded.has(song.id) ? [] : [song.id]))
      .reverse();
  }

  /** Records songs as going to the Account, each chart with its song; answers the IDs recorded. */
  private async toAccount(
    profile: ProfileId,
    ids: readonly string[],
    editedAt: number
  ): Promise<string[]> {
    const songs = await this.device.infos();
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
      await this.memory.changeDevice((stored) => ({
        ...stored,
        session: { kind: 'signed-out' },
        endOwed: !ended,
        signedOutSeenAt: this.clock.now(),
      }));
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
    // As one step with the App's writes of songs: an edit saved meanwhile is in the plan.
    const { records, plan, folders } = await this.songLock.run(async () => {
      const records = (await this.memory.songs()).filter((record) => record.account === profile);
      const plan = signOutPlan(records, removable);
      for (const id of plan.remove) {
        await this.device.removeSong(id);
        await this.memory.changeWrites(id, () => undefined);
      }
      for (const record of records) await this.memory.changeSong(record.id, () => undefined);
      this.forgetReads();
      // The Account's folders leave with its songs when none of the device's songs is left in
      // them (chosen), so that the next person does not find their names either.
      const left = await this.device.infos();
      const folders = (await this.memory.folders()).filter((record) => record.account === profile);
      for (const record of folders)
        if (!left.some((song) => song.folderId === record.id))
          await this.device.removeFolder(record.id);
      return { records, plan, folders };
    });
    for (const record of folders) await this.memory.changeFolder(record.id, () => undefined);
    await this.memory.changeAccount(profile, (stored) => ({
      ...stored,
      position: 0,
      catchUp: null,
      allowance: null,
      // Read again from the start with the songs, at the next sign-in.
      links: [],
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

  /** The session the device knows now: any other than signed out forgets when nobody was. */
  private async setSession(session: Session): Promise<void> {
    await this.memory.changeDevice(({ signedOutSeenAt: _forgotten, ...stored }) => ({
      ...stored,
      session,
    }));
  }

  /** The service said nobody is signed in, as the device knew: start trusts it for a while. */
  private async forgetSignedOutSeen(): Promise<void> {
    await this.memory.changeDevice(({ signedOutSeenAt: _forgotten, ...stored }) => stored);
  }

  private async heardSignedOut(): Promise<void> {
    await this.memory.changeDevice((stored) => ({
      ...stored,
      signedOutSeenAt: this.clock.now(),
    }));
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
    const now = this.clock.now();
    this.current = {
      session,
      allowance,
      lastPlace: account?.lastPlace ?? 'account',
      songs,
      waiting: records.filter(anythingWaiting).length,
      sending: new Set(this.sending),
      leaving: records.filter((record) => record.intent !== 'synced').length,
      changedElsewhere: records.flatMap((record) => (record.other === null ? [] : [record.id])),
      activity: {
        busy: this.busy,
        offline: this.offline,
        limited: this.limited,
        retryAt: account !== null && account.retryAt > now ? account.retryAt : null,
      },
      signOut:
        this.signOutWaiting === null ? null : { waiting: [...this.signOutWaiting.edits.keys()] },
      keptAsLocal: this.keptAsLocal,
      refusedFolders: await this.refusedFolders(profile),
      links: shownLinks(account?.links ?? [], records, profile),
    };
    for (const listener of this.listeners) listener(this.current);
  }

  /** Tells the listeners which songs are being put now, without reading the memory again. */
  private showSending(): void {
    this.current = { ...this.current, sending: new Set(this.sending) };
    for (const listener of this.listeners) listener(this.current);
  }

  private async refusedFolders(
    profile: ProfileId | null
  ): Promise<readonly { readonly id: string; readonly name: string }[]> {
    const refused = (await this.memory.folders()).filter(
      (record) => record.account === profile && record.refused && record.pending === 'put'
    );
    if (refused.length === 0) return [];
    const onDevice = await this.device.folders();
    return refused.flatMap(({ id }) => {
      const folder = onDevice.find((candidate) => candidate.id === id);
      return folder === undefined ? [] : [{ id, name: folder.name }];
    });
  }

  private async schedule(): Promise<void> {
    this.cancelTimer?.();
    this.cancelTimer = null;
    if (this.stopped) return;
    const { session } = await this.memory.device();
    if (session.kind !== 'signed-in') return;
    const account = await this.memory.account(session.profile.id);
    const now = this.clock.now();
    const retrying = account.retryAt > now;
    // The timed read is due READ_EVERY_MS after the last read in any tab, and only on a page that
    // is shown (ADR-0025); a hidden page wakes for what it has to send alone.
    let due = retrying
      ? account.retryAt
      : this.page.visible()
        ? account.readAt + READ_EVERY_MS
        : Infinity;
    if (!retrying) {
      for (const record of await this.memory.songs()) {
        if (record.account !== account.profile) continue;
        // A damaged song sends nothing. One the Account holds a version of is woken for soon, as
        // any song with something to send, and the pass takes that version (sendSong); one that
        // cannot be healed so (never in the Account, or asked for in vain) is not woken for, or it
        // would wake a pass at every second. A skipped song held until it is restored neither.
        if (this.healDue(record)) {
          due = Math.min(due, now);
          continue;
        }
        if (this.waitsDamaged(record) || this.waitsSkipped(record)) continue;
        const send = whatToSend(record, true, account.allowance, now, false);
        if (send.kind === 'later') due = Math.min(due, send.at);
        else if (send.kind !== 'none') due = Math.min(due, now);
      }
    }
    if (due === Infinity) return;
    // At least a second after the last pass, so that nothing can make passes run back to back.
    const wait = Math.max(due, this.lastPassAt + 1000) - now;
    // A pass after a failure reads again when the last read is not recent: it may be the one cut off.
    const ask: ReadAsk = retrying ? 'stale' : 'due';
    this.cancelTimer = this.clock.after(Math.max(0, wait), () =>
      this.pass(false, ask).catch((error: unknown) => console.error('sync', error))
    );
  }
}
