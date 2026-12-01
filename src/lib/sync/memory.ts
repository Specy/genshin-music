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

/** The Account's version of a song changed on another device, held beside the device's own. */
export interface HeldVersion {
  readonly version: SongVersion;
  readonly song: SerializedSong;
}

/** Why the service will not take a song as it is now; it stays waiting. */
export type SongRefusal =
  | { readonly code: 'ALLOWANCE_FULL' }
  /** `edit` is the edit that was refused: the next edit may be small enough. */
  | { readonly code: 'FILE_TOO_LARGE'; readonly edit: number }
  /** The service did not read the file as a song, for `reason`: the next edit may be one it reads. */
  | { readonly code: 'NOT_A_SONG'; readonly reason: SongFileRefusal; readonly edit: number }
  /** The song's ID has a shape the service does not take, which only very old songs can have. */
  | { readonly code: 'ID_NOT_TAKEN' };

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
}

/** What the device remembers beside a folder of an Account. */
export interface FolderRecord {
  readonly id: FolderId;
  readonly account: ProfileId;
  /** What waits to be sent: the folder as it is on the device, or its removal. */
  readonly pending: 'put' | 'remove' | null;
  /** The Account had as many folders as it may when this one was sent. */
  readonly refused: boolean;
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
  /** Whether the offer to move this device's songs to the Account has been answered. */
  readonly offerAnswered: boolean;
  /** No call is made before this time, by the device's clock: 0 when calls may be made. */
  readonly retryAt: number;
  /** How many passes in a row got no answer, for how long to wait before the next. */
  readonly failures: number;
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
}

export function newAccountRecord(profile: ProfileId): AccountRecord {
  return {
    profile,
    position: 0,
    catchUp: null,
    allowance: null,
    lastPlace: 'account',
    offerAnswered: false,
    retryAt: 0,
    failures: 0,
  };
}

export const NEW_DEVICE_RECORD: DeviceRecord = { session: { kind: 'signed-out' }, endOwed: false };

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
  return { songs: value.songs, folders: value.folders };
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

function parseRefusal(value: unknown): SongRefusal | null | undefined {
  if (value === null) return null;
  if (!isObject(value)) return undefined;
  if (value.code === 'ALLOWANCE_FULL' || value.code === 'ID_NOT_TAKEN') return { code: value.code };
  if (value.code === 'FILE_TOO_LARGE' && isCount(value.edit))
    return { code: value.code, edit: value.edit };
  if (value.code === 'NOT_A_SONG' && isCount(value.edit)) {
    const reason = SONG_FILE_REFUSALS.find((known) => known === value.reason);
    if (reason !== undefined) return { code: value.code, reason, edit: value.edit };
  }
  return undefined;
}

function parseHeld(value: unknown): HeldVersion | null | undefined {
  if (value === null) return null;
  if (!isObject(value) || !isCount(value.version) || !isSerializedSong(value.song))
    return undefined;
  return { version: value.version, song: value.song };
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
  return { id, account, intent, version, changed, edit, editedAt, other, refusal };
}

export function parseFolderRecord(value: unknown): FolderRecord | undefined {
  if (!isObject(value)) return undefined;
  const { id, account, pending, refused } = value;
  if (typeof id !== 'string' || typeof account !== 'string' || typeof refused !== 'boolean')
    return undefined;
  if (pending !== 'put' && pending !== 'remove' && pending !== null) return undefined;
  return { id, account, pending, refused };
}

export function parseAccountRecord(value: unknown): AccountRecord | undefined {
  if (!isObject(value)) return undefined;
  const { profile, position, offerAnswered, retryAt, failures } = value;
  const catchUp = parseCatchUp(value.catchUp);
  const allowance = parseAllowance(value.allowance);
  const lastPlace = SONG_PLACES.find((place) => place === value.lastPlace);
  if (
    typeof profile !== 'string' ||
    !isCount(position) ||
    catchUp === undefined ||
    allowance === undefined ||
    lastPlace === undefined ||
    typeof offerAnswered !== 'boolean' ||
    typeof retryAt !== 'number' ||
    !isCount(failures)
  )
    return undefined;
  return { profile, position, catchUp, allowance, lastPlace, offerAnswered, retryAt, failures };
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
  return session === undefined ? undefined : { session, endOwed: value.endOwed };
}
