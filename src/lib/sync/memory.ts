/**
 * What the device remembers for sync, kept apart from the songs' own files so that a song's file
 * stays exactly as it is without an account. See ./indexedDbMemory.ts for where it is stored.
 */
import type { SerializedSong } from '$core/Songs/Song.svelte';
import { isSerializedSong } from './songFile';
import {
  REFUSAL_REASONS,
  SONG_FILE_REFUSALS,
  type Allowance,
  type ChangePosition,
  type FolderId,
  type MusicProfile,
  type ProfileId,
  type RefusalReason,
  type ShareLinkId,
  type SongFileRefusal,
  type SongId,
  type SongVersion,
} from './service';

/** Where a song is kept: in the Account (a Synced Song) or only on this device (a Local Song). */
export const SONG_PLACES = ['account', 'device'] as const;
export type SongPlace = (typeof SONG_PLACES)[number];

/**
 * What the device wants the service to hold for a song it has a record of: the song itself
 * (`synced`), nothing because the person moved it back to this device (`local`), or nothing
 * because they deleted it (`deleted`). The last two last only until the service is told.
 */
export const SONG_INTENTS = ['synced', 'local', 'deleted'] as const;
export type SongIntent = (typeof SONG_INTENTS)[number];

/** A song's name and folder: what a rename or a move to a folder changes, and nothing else. */
export interface SongDetails {
  readonly name: string;
  readonly folderId: string | null;
}

/** The Account's version of a song changed on another device, held beside the device's own. */
export interface HeldVersion {
  readonly version: SongVersion;
  /** The song exactly as the Account holds it at `version`. */
  readonly song: SerializedSong;
  /**
   * The name and folder this device gave the song since it took that version (a folder removed
   * meanwhile, say), when they differ from the Account's: kept on the song if the person keeps the
   * Account's version, so that they are not lost. null when there are none.
   */
  readonly local: SongDetails | null;
  /**
   * When the service wrote that version, by the service's clock, in milliseconds: only ever shown,
   * never compared with a time of the device's. null when it is not known.
   */
  readonly changedAt: number | null;
}

/**
 * When something the service would not take is tried again (rules.ts nextTry): `tries` have been
 * refused in a row, and none is made before `until`, by the device's clock.
 */
export interface Retry {
  readonly tries: number;
  readonly until: number;
}

/** Why a song waits: the service will not take it as it is now, or this build cannot read the Account's. */
export type SongRefusal =
  | { readonly code: 'ALLOWANCE_FULL' }
  /** `edit` is the edit that was refused: the next edit may be small enough. */
  | { readonly code: 'FILE_TOO_LARGE'; readonly edit: number }
  /** The service did not read the file as a song, for `reason`: the next edit may be one it reads. */
  | { readonly code: 'NOT_A_SONG'; readonly reason: SongFileRefusal; readonly edit: number }
  /** The song's ID has a shape the service does not take, which only very old songs can have. */
  | { readonly code: 'ID_NOT_TAKEN' }
  /**
   * The service could not take what was sent for the song, or refused it with an error this build does
   * not know (INPUT_REFUSED): the next edit may be one it takes, and so may the service later.
   */
  | ({ readonly code: 'INPUT_REFUSED'; readonly edit: number } & Retry)
  /**
   * The Account holds the song at `version` in a form this build cannot read, as a newer App saved it:
   * nothing is sent over it, whatever is edited here, until a build reads it. `refused`: the service
   * would not give it, with an error this build does not know, so what it holds is not known.
   */
  | ({
      readonly code: 'VERSION_NOT_READ';
      readonly version: SongVersion;
      readonly refused?: true;
    } & Retry);

/**
 * What the device remembers beside one song it has synced, or is about to. A song with no record
 * is a Local Song. Only the device's own clock is in it, and only to hold an edit back: no time
 * is ever compared with the service's.
 */
export interface SongRecord {
  readonly id: SongId;
  /** The Account the song is synced for. */
  readonly account: ProfileId;
  readonly intent: SongIntent;
  /** The service's version the device last agreed with: 0 when it has never held the song. */
  readonly version: SongVersion;
  /** Whether the device's song has changed since `version`, and the change is not sent yet. */
  readonly changed: boolean;
  /** Counts the device's edits, so that an edit made while a put was on its way is not lost. */
  readonly edit: number;
  /** When the last edit was made, by this device's clock. */
  readonly editedAt: number;
  /** The Account's version, when the song was changed on another device as well as here. */
  readonly other: HeldVersion | null;
  readonly refusal: SongRefusal | null;
  /**
   * When the service wrote the version `version`, by its clock, as HeldVersion's changedAt: known
   * when the device fetched that version, null otherwise (one it sent itself, or an older build).
   */
  readonly versionChangedAt: number | null;
  /**
   * When the first change not sent yet was made, by this device's clock: the hold before a put
   * runs from it (rules.ts whatToSend). Null when not known, and then `editedAt` stands for it.
   */
  readonly waitingSince: number | null;
  /** When this device last put the song, by its clock: null when never, or before this was kept. */
  readonly sentAt: number | null;
  /**
   * The digest of the song the device last agreed on with the service (serviceSong.ts songDigest),
   * which tells an edit made around sync, by a build that does not tell it (SyncEngine.noticed).
   * null when none is known: never agreed, or a record from before this was kept.
   */
  readonly digest: string | null;
}

/**
 * What the device notes of the writes of one song on it while sync runs, whoever writes it: sync,
 * an editor, a rename, a move to a folder, another tab. `mark` is new at every write; `content` is
 * the mark of the last write that changed more than the song's name and folder, which an editor
 * checks its save against, so that a rename or a move made meanwhile is no conflict
 * (SyncEngine.saveEdited). A song with none has not been written since sync began noting. The mark
 * is noted before the song is written, so that a write that fails half way leaves a mark newer than
 * any editor's, and its save is kept apart rather than written over it.
 */
export interface SongWrites {
  readonly id: SongId;
  readonly mark: string;
  /** null while no write of the content was noted. */
  readonly content: string | null;
  /**
   * When that write was sync's, of a version taken from the Account: the name and folder the
   * Account last gave the song, so that the Account's version is known exactly even once this
   * device renamed it or moved it to another folder. null when the write was this device's own.
   */
  readonly account: SongDetails | null;
}

/** What the device remembers beside a folder of an Account. */
export interface FolderRecord {
  readonly id: FolderId;
  readonly account: ProfileId;
  /**
   * What waits to be sent: the folder as it is on the device, or its removal from the Account
   * (removed here, or emptied of Synced Songs here, and then it stays on this device).
   */
  readonly pending: 'put' | 'remove' | null;
  /** The service would not take what waits, or the folder has no name the Account can keep. */
  readonly refused: boolean;
  /** When a refused one is sent again by itself, or null when only a change here sends it. */
  readonly retry: Retry | null;
  /**
   * A Synced Song was in it on this device when sync last finished reading the Account's changes:
   * a folder held then and empty now was emptied on this device, which takes it off the Account
   * (SyncEngine.leaveEmptiedFolders).
   */
  readonly held: boolean;
}

/**
 * A read of the whole collection from the start, after the service forgot the device's place
 * (PLACE_FORGOTTEN): the songs and folders the device had a record of when it began that the read
 * has not named yet. It is kept with the place, so that a read cut off half way goes on from there
 * and still knows what the pages before named.
 */
export interface CatchUp {
  readonly songs: readonly SongId[];
  readonly folders: readonly FolderId[];
  /**
   * The songs that had a Share Link when it began, which the read has not named a change of their
   * link for yet: a link the read does not name ended while this device was away.
   */
  readonly links: readonly SongId[];
}

/**
 * A Synced Song's Share Link [0047], as the Account's changes last said it (`song-shared`), until a
 * change says it ended (`song-unshared`). It is the service's to make and end; the device only
 * learns of it, so that it can offer to stop sharing a song, and warn before the song is deleted or
 * moved to this device.
 */
export interface SharedSong {
  readonly song: SongId;
  readonly link: ShareLinkId;
}

/** What the device remembers for one Account, in this game. */
export interface AccountRecord {
  readonly profile: ProfileId;
  /** The place in the order of changes up to which the device has taken every change. */
  readonly position: ChangePosition;
  /** The read from the start under way, or null when none is. */
  readonly catchUp: CatchUp | null;
  /** What the service last said of the Allowance, or null before it said anything. */
  readonly allowance: Allowance | null;
  /** The place the person last chose for a new song. */
  readonly lastPlace: SongPlace;
  /**
   * The Account's songs that have a Share Link, each once, as its changes said up to `position`:
   * learned again from the start with the songs, whenever the device reads from there.
   */
  readonly links: readonly SharedSong[];
  /** No call is made before this time, by the device's clock: 0 when calls may be made. */
  readonly retryAt: number;
  /** How many passes in a row got no answer, for how long to wait before the next. */
  readonly failures: number;
  /**
   * When a read of the Account's changes last ended, by the device's clock, in any tab: 0 when
   * never, or before this was kept. Every tab times its reads from it, so tabs read as one.
   */
  readonly readAt: number;
}

/** Who the app acts as, as far as this device knows. */
export type Session =
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'signed-in'; readonly profile: MusicProfile }
  /** The service said the sign-in had ended; nothing is removed until the person signs out. */
  | { readonly kind: 'ended'; readonly profile: MusicProfile }
  | { readonly kind: 'refused'; readonly profile: MusicProfile; readonly reason: RefusalReason };

export interface DeviceRecord {
  readonly session: Session;
  /** The person signed out while the service could not be told; it is told first next time. */
  readonly endOwed: boolean;
  /**
   * The songs sync took off this device, or kept as Local Songs, because they were deleted on
   * another device, the latest last: an editor that still holds one says so as it saves it
   * (SyncEngine.saveEdited). At most DELETED_ELSEWHERE_KEPT.
   */
  readonly deletedElsewhere: readonly SongId[];
  /**
   * When the service last said, while the device knew nobody signed in, that nobody was, or the
   * person signed out here, by the device's clock: a start asks again only once this is old
   * (SIGNED_OUT_CHECK_EVERY_MS), at the return of a sign-in, or on the account's page. Absent in a
   * new record, a record of before and one wiped and made again, which is asked at once: the
   * service's sign-in can outlive the device's memory of it.
   */
  readonly signedOutSeenAt?: number;
}

/** How many of the songs deleted on another device the device remembers (deletedElsewhere). */
export const DELETED_ELSEWHERE_KEPT = 100;

export function newAccountRecord(profile: ProfileId): AccountRecord {
  return {
    profile,
    position: 0,
    catchUp: null,
    allowance: null,
    lastPlace: 'account',
    links: [],
    retryAt: 0,
    failures: 0,
    readAt: 0,
  };
}

export const NEW_DEVICE_RECORD: DeviceRecord = {
  session: { kind: 'signed-out' },
  endOwed: false,
  deletedElsewhere: [],
};

/** A change to one record, made at once: given what is stored, what to store (undefined: none). */
export type RecordChange<T> = (stored: T | undefined) => T | undefined;

/**
 * The device's memory of sync. Every change is made by a function of what is stored at that moment,
 * applied at once, so that two tabs changing one record never write over each other.
 */
export interface SyncMemory {
  song(id: SongId): Promise<SongRecord | undefined>;
  songs(): Promise<SongRecord[]>;
  changeSong(id: SongId, change: RecordChange<SongRecord>): Promise<SongRecord | undefined>;
  writes(id: SongId): Promise<SongWrites | undefined>;
  changeWrites(id: SongId, change: RecordChange<SongWrites>): Promise<SongWrites | undefined>;
  folder(id: FolderId): Promise<FolderRecord | undefined>;
  folders(): Promise<FolderRecord[]>;
  changeFolder(id: FolderId, change: RecordChange<FolderRecord>): Promise<FolderRecord | undefined>;
  account(profile: ProfileId): Promise<AccountRecord>;
  changeAccount(
    profile: ProfileId,
    change: (stored: AccountRecord) => AccountRecord
  ): Promise<AccountRecord>;
  device(): Promise<DeviceRecord>;
  changeDevice(change: (stored: DeviceRecord) => DeviceRecord): Promise<DeviceRecord>;
}

/** The memory held in this tab only: the tests' memory, shared by the engines that stand for tabs. */
export function inMemorySyncMemory(): SyncMemory {
  const songs = new Map<SongId, SongRecord>();
  const writes = new Map<SongId, SongWrites>();
  const folders = new Map<FolderId, FolderRecord>();
  const accounts = new Map<ProfileId, AccountRecord>();
  let device = NEW_DEVICE_RECORD;
  function changeIn<K, T>(map: Map<K, T>, key: K, change: RecordChange<T>): T | undefined {
    const next = change(map.get(key));
    if (next === undefined) map.delete(key);
    else map.set(key, next);
    return next;
  }
  return {
    song: async (id) => songs.get(id),
    songs: async () => [...songs.values()],
    changeSong: async (id, change) => changeIn(songs, id, change),
    writes: async (id) => writes.get(id),
    changeWrites: async (id, change) => changeIn(writes, id, change),
    folder: async (id) => folders.get(id),
    folders: async () => [...folders.values()],
    changeFolder: async (id, change) => changeIn(folders, id, change),
    account: async (profile) => accounts.get(profile) ?? newAccountRecord(profile),
    async changeAccount(profile, change) {
      const next = change(accounts.get(profile) ?? newAccountRecord(profile));
      accounts.set(profile, next);
      return next;
    },
    device: async () => device,
    async changeDevice(change) {
      device = change(device);
      return device;
    },
  };
}

// Reading back what was stored: the memory is written by this module's callers only, but a
// stored value is checked as any value from outside is, so that a record from an older build is
// dropped rather than misread.
//
// So is a record of a NEWER build, in a tab still open on this one, that holds a word this build does
// not know: see syncDatabaseName (./indexedDbMemory.ts) before adding an intent, a refusal or a session.

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isIdList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function parseCatchUp(value: unknown): CatchUp | null | undefined {
  if (value === null) return null;
  if (!isObject(value) || !isIdList(value.songs) || !isIdList(value.folders)) return undefined;
  // A catch-up from an older build has no list: it knew of no link to settle.
  const links = isIdList(value.links) ? value.links : [];
  return { songs: value.songs, folders: value.folders, links };
}

/**
 * The songs with a Share Link, each once; a record from an older build has none, as it began reading
 * before any link could be read.
 */
function parseLinks(value: unknown): SharedSong[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.flatMap((item: unknown) => {
    if (!isObject(item) || typeof item.song !== 'string' || typeof item.link !== 'string')
      return [];
    if (seen.has(item.song)) return [];
    seen.add(item.song);
    return [{ song: item.song, link: item.link }];
  });
}

function parseAllowance(value: unknown): Allowance | null | undefined {
  if (value === null) return null;
  if (!isObject(value) || !isCount(value.allowed) || !isCount(value.used)) return undefined;
  return { allowed: value.allowed, used: value.used };
}

function parseProfile(value: unknown): MusicProfile | undefined {
  if (!isObject(value) || typeof value.id !== 'string') return undefined;
  const { displayName } = value;
  if (displayName !== null && typeof displayName !== 'string') return undefined;
  return { id: value.id, displayName };
}

/** One noted by an earlier build has none, and is tried at once. */
function parseRetry(value: Record<string, unknown>): Retry {
  return {
    tries: isCount(value.tries) ? value.tries : 0,
    until: parseTime(value.until) ?? 0,
  };
}

function parseRefusal(value: unknown): SongRefusal | null | undefined {
  if (value === null) return null;
  if (!isObject(value)) return undefined;
  if (value.code === 'ALLOWANCE_FULL' || value.code === 'ID_NOT_TAKEN') return { code: value.code };
  if (value.code === 'FILE_TOO_LARGE' && isCount(value.edit))
    return { code: value.code, edit: value.edit };
  if (value.code === 'INPUT_REFUSED' && isCount(value.edit))
    return { code: value.code, edit: value.edit, ...parseRetry(value) };
  if (value.code === 'VERSION_NOT_READ' && isCount(value.version))
    return {
      code: value.code,
      version: value.version,
      ...(value.refused === true && { refused: true }),
      ...parseRetry(value),
    };
  if (value.code === 'NOT_A_SONG' && isCount(value.edit)) {
    const reason = SONG_FILE_REFUSALS.find((known) => known === value.reason);
    if (reason !== undefined) return { code: value.code, reason, edit: value.edit };
  }
  return undefined;
}

/** A time of the service's, or null when none is known: a record from an older build has none. */
function parseTime(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function parseDetails(value: unknown): SongDetails | null | undefined {
  if (value === null) return null;
  if (!isObject(value) || typeof value.name !== 'string') return undefined;
  const { folderId } = value;
  if (folderId !== null && typeof folderId !== 'string') return undefined;
  return { name: value.name, folderId };
}

function parseHeld(value: unknown): HeldVersion | null | undefined {
  if (value === null) return null;
  if (!isObject(value) || !isCount(value.version) || !isSerializedSong(value.song))
    return undefined;
  return {
    version: value.version,
    song: value.song,
    changedAt: parseTime(value.changedAt),
    // A record from an older build has none: nothing of this device's own was kept beside it.
    local: parseDetails(value.local) ?? null,
  };
}

export function parseSongRecord(value: unknown): SongRecord | undefined {
  if (!isObject(value)) return undefined;
  const { id, account, version, changed, edit, editedAt } = value;
  const intent = SONG_INTENTS.find((known) => known === value.intent);
  const other = parseHeld(value.other);
  const refusal = parseRefusal(value.refusal);
  if (
    typeof id !== 'string' ||
    typeof account !== 'string' ||
    intent === undefined ||
    !isCount(version) ||
    typeof changed !== 'boolean' ||
    !isCount(edit) ||
    typeof editedAt !== 'number' ||
    other === undefined ||
    refusal === undefined
  )
    return undefined;
  return {
    id,
    account,
    intent,
    version,
    changed,
    edit,
    editedAt,
    other,
    refusal,
    // A record from an older build has none: the time is not known.
    versionChangedAt: parseTime(value.versionChangedAt),
    // Nor these: the hold runs from the last edit, and nothing waits on an earlier put.
    waitingSince: parseTime(value.waitingSince),
    sentAt: parseTime(value.sentAt),
    // Nor this: the song as it is at the next look is taken for the one agreed on.
    digest: typeof value.digest === 'string' ? value.digest : null,
  };
}

export function parseSongWrites(value: unknown): SongWrites | undefined {
  if (!isObject(value)) return undefined;
  const { id, mark, content } = value;
  const account = parseDetails(value.account);
  if (
    typeof id !== 'string' ||
    typeof mark !== 'string' ||
    (content !== null && typeof content !== 'string') ||
    account === undefined
  )
    return undefined;
  return { id, mark, content, account };
}

export function parseFolderRecord(value: unknown): FolderRecord | undefined {
  if (!isObject(value)) return undefined;
  const { id, account, pending, refused } = value;
  if (typeof id !== 'string' || typeof account !== 'string' || typeof refused !== 'boolean')
    return undefined;
  if (pending !== 'put' && pending !== 'remove' && pending !== null) return undefined;
  // An earlier build kept no `held`: such a folder is taken off the Account by nothing but a removal.
  const held = value.held === true;
  // Nor a `retry`: a refused one waits for a change here, as it did then.
  const retry = isObject(value.retry) ? parseRetry(value.retry) : null;
  return { id, account, pending, refused, retry, held };
}

export function parseAccountRecord(value: unknown): AccountRecord | undefined {
  if (!isObject(value)) return undefined;
  const { profile, position, retryAt, failures } = value;
  const catchUp = parseCatchUp(value.catchUp);
  const allowance = parseAllowance(value.allowance);
  const lastPlace = SONG_PLACES.find((place) => place === value.lastPlace);
  if (
    typeof profile !== 'string' ||
    !isCount(position) ||
    catchUp === undefined ||
    allowance === undefined ||
    lastPlace === undefined ||
    typeof retryAt !== 'number' ||
    !isCount(failures)
  )
    return undefined;
  return {
    profile,
    position,
    catchUp,
    allowance,
    lastPlace,
    links: parseLinks(value.links),
    retryAt,
    failures,
    // A record from an older build has none: the next read is due at once.
    readAt: parseTime(value.readAt) ?? 0,
  };
}

function parseSession(value: unknown): Session | undefined {
  if (!isObject(value)) return undefined;
  if (value.kind === 'signed-out') return { kind: 'signed-out' };
  const profile = parseProfile(value.profile);
  if (profile === undefined) return undefined;
  if (value.kind === 'signed-in' || value.kind === 'ended') return { kind: value.kind, profile };
  const reason = REFUSAL_REASONS.find((known) => known === value.reason);
  if (value.kind === 'refused' && reason !== undefined) return { kind: 'refused', profile, reason };
  return undefined;
}

export function parseDeviceRecord(value: unknown): DeviceRecord | undefined {
  if (!isObject(value) || typeof value.endOwed !== 'boolean') return undefined;
  const session = parseSession(value.session);
  // A record from an older build has no list: nothing was deleted elsewhere since.
  const deletedElsewhere = isIdList(value.deletedElsewhere) ? value.deletedElsewhere : [];
  if (session === undefined) return undefined;
  const signedOutSeenAt = parseTime(value.signedOutSeenAt);
  return {
    session,
    endOwed: value.endOwed,
    deletedElsewhere,
    ...(signedOutSeenAt !== null && { signedOutSeenAt }),
  };
}
