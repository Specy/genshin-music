/**
 * The rules of sync as plain functions, with no storage, network or clock of their own: the engine
 * (./engine.ts) runs them against the device's memory and the service. Decision 0037 of
 * specy-services is where they come from; each choice the plan left open is marked "(chosen)".
 */
import type { SerializedSong } from '$core/Songs/Song.svelte';
import type {
  CatchUp,
  HeldVersion,
  SongPlace,
  SongRecord,
  SongRefusal,
  FolderRecord,
} from './memory';
import {
  FOLDER_NAME_MAX,
  FOLDER_SORT_ORDERS,
  type Allowance,
  type Change,
  type FolderChange,
  type FolderSortOrder,
  type ProfileId,
  type SongChange,
  type SongVersion,
} from './service';
import { sameSong } from './songFile';

/**
 * How long an edit is held back before it is sent, so that the composer's automatic saves, a few
 * edits apart, become one call rather than one each (chosen: 10 seconds).
 */
export const SEND_HOLD_MS = 10_000;

/** How often the device asks what changed while nothing else makes it ask (chosen: 5 minutes). */
export const READ_EVERY_MS = 5 * 60_000;

/** How long to wait after a pass got no answer, by how many in a row did (chosen). */
export const NO_ANSWER_WAITS_MS = [5_000, 15_000, 60_000, 5 * 60_000] as const;

export function waitAfterNoAnswer(failures: number): number {
  return NO_ANSWER_WAITS_MS[Math.min(Math.max(failures, 1), NO_ANSWER_WAITS_MS.length) - 1];
}

/** Whether the Allowance has room for `more` songs new to the count; unknown counts as room. */
export function hasRoom(allowance: Allowance | null, more = 1): boolean {
  return allowance === null || allowance.used + more <= allowance.allowed;
}

/** How many more songs the Allowance has room for, less the new songs still on their way. */
export function roomLeft(allowance: Allowance, onTheirWay: number): number {
  return Math.max(0, allowance.allowed - allowance.used - onTheirWay);
}

export interface NewSongPlace {
  /** The place a prompt preselects, or a song that arrives with no prompt gets. */
  readonly place: SongPlace;
  /** Whether "in my account" can be picked: signed in, with room in the Allowance. */
  readonly accountAvailable: boolean;
}

/**
 * The place of a new song [0037]. Where a prompt asks the song's name, "in my account" while the
 * Allowance has room; with the Allowance full it cannot be picked, and the device is preselected.
 * Where no prompt appears (a file read from disk, a copy, a Download), the person's last choice,
 * or the device when that is the Account and it is full (chosen: the song would only be refused).
 */
export function placeForNewSong(input: {
  readonly signedIn: boolean;
  readonly prompted: boolean;
  readonly lastPlace: SongPlace;
  readonly allowance: Allowance | null;
}): NewSongPlace {
  if (!input.signedIn) return { place: 'device', accountAvailable: false };
  const room = hasRoom(input.allowance);
  if (!room) return { place: 'device', accountAvailable: false };
  return { place: input.prompted ? 'account' : input.lastPlace, accountAvailable: true };
}

/** A record for a song that is to go to the Account, put at once or after the hold. */
export function newSongRecord(id: string, account: ProfileId, editedAt: number): SongRecord {
  return {
    id,
    account,
    intent: 'synced',
    version: 0,
    changed: true,
    edit: 1,
    editedAt,
    other: null,
    refusal: null,
  };
}

/** What a song change read from the service does to the device, before anything is fetched. */
export type SongEffect =
  | { readonly kind: 'nothing' }
  /** Fetch the Account's version; fetchedEffect says what to do with it. */
  | { readonly kind: 'fetch' }
  /** Remove the song from the device, and its record. */
  | { readonly kind: 'remove' }
  /** Forget the record: the song stays on the device as a Local Song. */
  | { readonly kind: 'forget' }
  /** Forget the record and keep the song as a Local Song, because it has an edit not sent. */
  | { readonly kind: 'keep-as-local' }
  /** The service moved on while a move back to the device waits: send it from this version. */
  | { readonly kind: 'raise'; readonly version: SongVersion };

export function songChangeEffect(record: SongRecord | undefined, change: SongChange): SongEffect {
  // A change the device already agrees with, or one older than it: its own put coming back.
  if (record !== undefined && change.version <= record.version) return { kind: 'nothing' };
  switch (change.kind) {
    case 'song-synced':
      if (record === undefined) return { kind: 'fetch' };
      // The person moved it back to this device: the move goes ahead from the new version, and
      // the other device's edit stays there as a Local Song, so nothing is lost (chosen).
      if (record.intent === 'local') return { kind: 'raise', version: change.version };
      // Waiting or not, with an edit of its own or not, the device looks at the new version;
      // a deletion here comes back when another device changed the song meanwhile (chosen).
      return { kind: 'fetch' };
    case 'song-deleted':
      if (record === undefined) return { kind: 'nothing' };
      if (record.intent !== 'synced') return { kind: 'forget' };
      // Deleted on another device while this one has an edit not sent: the edit is kept, as a
      // Local Song, rather than lost (chosen).
      if (record.changed || record.other !== null) return { kind: 'keep-as-local' };
      return { kind: 'remove' };
    case 'song-made-local':
      // Every other device keeps its copy as a Local Song [0037].
      return record === undefined ? { kind: 'nothing' } : { kind: 'forget' };
  }
}

export type FetchedEffect =
  /** Write the Account's version to the device, and agree with it. */
  | { readonly kind: 'take' }
  /** Keep the device's song and hold the Account's beside it: changed on another device. */
  | { readonly kind: 'hold' }
  /** The device already holds what the Account has: agree with its version, write nothing. */
  | { readonly kind: 'adopt' };

/**
 * What the Account's version of a song does to the device [0037]: a device that is only behind
 * takes it without asking; one with an edit of its own keeps it and holds the Account's beside it.
 * A device that holds the very same song is not in conflict with it, whoever wrote it (chosen: it
 * also settles a put whose answer was lost).
 */
export function fetchedEffect(
  record: SongRecord | undefined,
  deviceSong: SerializedSong | null,
  fetched: SerializedSong
): FetchedEffect {
  if (deviceSong === null) return { kind: 'take' };
  if (sameSong(deviceSong, fetched)) return { kind: 'adopt' };
  // A Local Song under the same ID, left when an earlier sign-out kept it: the two are the same
  // song apart, so the person picks as for any song changed on another device (chosen).
  if (record === undefined) return { kind: 'hold' };
  if (record.intent === 'deleted') return { kind: 'take' };
  return record.changed || record.other !== null ? { kind: 'hold' } : { kind: 'take' };
}

/** The record once the device agrees with the Account's `version`, holding the same song. */
export function agreed(
  record: SongRecord | undefined,
  account: ProfileId,
  id: string,
  version: SongVersion,
  seenEdit: number
): SongRecord {
  const base = record ?? { ...newSongRecord(id, account, 0), edit: 0 };
  return {
    ...base,
    account,
    intent: 'synced',
    version,
    // An edit made after the decision is still to be sent, from the version agreed now.
    changed: base.edit !== seenEdit,
    other: null,
    refusal: null,
  };
}

/** The record once the Account's version is held beside the device's own. */
export function holding(
  record: SongRecord | undefined,
  account: ProfileId,
  id: string,
  other: HeldVersion
): SongRecord {
  const base = record ?? newSongRecord(id, account, 0);
  return { ...base, account, intent: 'synced', changed: true, other, refusal: null };
}

/** What the device sends for one record now, if anything. */
export type Send =
  | { readonly kind: 'none' }
  /** A put held back after an edit, until this time. */
  | { readonly kind: 'later'; readonly at: number }
  | { readonly kind: 'put'; readonly startedFrom: SongVersion; readonly edit: number }
  | { readonly kind: 'delete'; readonly startedFrom: SongVersion }
  | { readonly kind: 'make-local'; readonly startedFrom: SongVersion }
  /** The record is missing its song on the device: fetch the Account's again. */
  | { readonly kind: 'fetch' }
  /** Nothing ever reached the service: forget the record. */
  | { readonly kind: 'forget' };

/** Whether a refusal still holds for the song as it is now. */
export function refusalHolds(
  refusal: SongRefusal | null,
  edit: number,
  allowance: Allowance | null
): boolean {
  if (refusal === null) return false;
  switch (refusal.code) {
    case 'ALLOWANCE_FULL':
      return !hasRoom(allowance);
    case 'FILE_TOO_LARGE':
    case 'NOT_A_SONG':
      return refusal.edit === edit;
    case 'ID_NOT_TAKEN':
      return true;
  }
}

/**
 * What the device sends for a song [0037]: a deletion or a move back to the device from the
 * version it last agreed with, and a put from that version once the edit has been held back,
 * unless the person has to pick between two versions first. `flush` sends without holding back,
 * as signing out does. A Synced Song missing on the device is fetched again rather than deleted
 * (chosen): a database cleared or broken on one device must never delete songs everywhere.
 */
export function whatToSend(
  record: SongRecord,
  onDevice: boolean,
  allowance: Allowance | null,
  now: number,
  flush: boolean
): Send {
  switch (record.intent) {
    case 'deleted':
      return record.version === 0
        ? { kind: 'forget' }
        : { kind: 'delete', startedFrom: record.version };
    case 'local':
      return record.version === 0
        ? { kind: 'forget' }
        : { kind: 'make-local', startedFrom: record.version };
    case 'synced':
      break;
  }
  if (!onDevice) return record.version === 0 ? { kind: 'forget' } : { kind: 'fetch' };
  if (record.other !== null || !record.changed) return { kind: 'none' };
  if (refusalHolds(record.refusal, record.edit, allowance)) return { kind: 'none' };
  const at = record.editedAt + SEND_HOLD_MS;
  if (!flush && now < at) return { kind: 'later', at };
  return { kind: 'put', startedFrom: record.version, edit: record.edit };
}

/** The record once a put from `sentEdit` was written as `version`. */
export function afterPut(record: SongRecord, version: SongVersion, sentEdit: number): SongRecord {
  return {
    ...record,
    version: Math.max(record.version, version),
    changed: record.edit !== sentEdit,
    refusal: null,
  };
}

export const CONFLICT_CHOICES = ['device', 'account', 'both'] as const;
export type ConflictChoice = (typeof CONFLICT_CHOICES)[number];

/**
 * The record once the person picked between this device's version and the Account's [0037].
 * Keeping this device's sends it from the Account's version, so that it replaces it; keeping the
 * Account's, or both, agrees with the Account's, the device's own going to a copy with keepBoth.
 */
export function resolved(
  record: SongRecord,
  other: HeldVersion,
  choice: ConflictChoice
): SongRecord {
  if (choice === 'device')
    return {
      ...record,
      version: other.version,
      changed: true,
      edit: record.edit + 1,
      editedAt: 0,
      other: null,
      refusal: null,
    };
  return { ...record, version: other.version, changed: false, other: null, refusal: null };
}

/**
 * The name of this device's version kept as a separate Local Song, as the owner chose: "Name
 * (this device)". `suffix` is "this device" in the person's language, given by the interface.
 */
export function keptBothName(name: string, suffix: string): string {
  return `${name} (${suffix})`;
}

/** Whether a song's own content is not in the Account yet: it would be lost by removing it. */
export function contentWaiting(record: SongRecord): boolean {
  return record.intent === 'synced' && (record.changed || record.other !== null);
}

/** Whether anything about a song waits to be sent: its content, a deletion or a move. */
export function anythingWaiting(record: SongRecord): boolean {
  return record.intent !== 'synced' || contentWaiting(record);
}

export interface SignOutPlan {
  /** Songs removed from the device: the Account has them. */
  readonly remove: readonly string[];
  /** Songs kept on the device as Local Songs. */
  readonly keep: readonly string[];
}

/**
 * What signing out does to an Account's songs on the device [0037]: its Synced Songs leave the
 * device, and Local Songs stay. A song whose content could not be sent leaves only when the person
 * chose to remove it as it was when they were asked: `removable` holds those, each with the edit
 * it had then. Any other, an edit made since included, stays as a Local Song.
 */
export function signOutPlan(
  records: readonly SongRecord[],
  removable: ReadonlyMap<string, number>
): SignOutPlan {
  const remove: string[] = [];
  const keep: string[] = [];
  for (const record of records) {
    if (record.intent === 'deleted') continue;
    const waitingKept = contentWaiting(record) && removable.get(record.id) !== record.edit;
    if (record.intent === 'local' || waitingKept) keep.push(record.id);
    else remove.push(record.id);
  }
  return { remove, keep };
}

export interface FirstSignInOffer {
  /** This device's Local Songs, newest first. */
  readonly songs: readonly string[];
  /** As many of them as fit in the Allowance, newest first: what "Choose songs" starts with. */
  readonly preselected: readonly string[];
  /** Whether all of them fit, so that "Move all" can be offered. */
  readonly allFit: boolean;
  readonly room: number;
}

/**
 * The first sign-in on a device that has songs [0037]: they stay Local Songs, and the device
 * offers once to move them, newest first, up to the Allowance (the owner's choice 18).
 */
export function firstSignInOffer(
  localNewestFirst: readonly string[],
  room: number
): FirstSignInOffer | null {
  if (localNewestFirst.length === 0) return null;
  return {
    songs: localNewestFirst,
    preselected: localNewestFirst.slice(0, room),
    allFit: localNewestFirst.length <= room,
    room,
  };
}

/** The song a chart is played over, which travels with it [0037]. */
export function chartSongOf(song: SerializedSong): string | null {
  if (song.type !== 'vsrg' || !('audioSongId' in song)) return null;
  return typeof song.audioSongId === 'string' ? song.audioSongId : null;
}

/**
 * The songs that move together with `ids`: to the Account, each chart's song goes with it; back to
 * the device, the charts played over a song go with it, so that no Synced chart is left without
 * its song (chosen).
 */
export function movingTogether(
  ids: readonly string[],
  songs: readonly SerializedSong[],
  to: SongPlace
): string[] {
  const moving = new Set(ids);
  for (const song of songs) {
    const chartSong = chartSongOf(song);
    if (chartSong === null || song.id === null) continue;
    if (to === 'account' && moving.has(song.id)) moving.add(chartSong);
    if (to === 'device' && moving.has(chartSong)) moving.add(song.id);
  }
  return [...moving];
}

/** A folder's name as the service takes it: at most FOLDER_NAME_MAX, and never empty. */
export function folderNameForService(name: string): string | null {
  const cut = name.slice(0, FOLDER_NAME_MAX);
  return cut.length === 0 ? null : cut;
}

export function folderSortOrder(filterType: string): FolderSortOrder {
  return FOLDER_SORT_ORDERS.find((order) => order === filterType) ?? 'date-created';
}

/**
 * What a folder change read from the service does to the device. The last write to reach the
 * service wins, so a change of this device's own that waits to be sent wins over it.
 */
export function folderChangeEffect(
  record: FolderRecord | undefined,
  change: FolderChange
): 'write' | 'remove' | 'nothing' {
  if (record?.pending === 'put' || record?.pending === 'remove') return 'nothing';
  return change.kind === 'folder-put' ? 'write' : 'remove';
}

/**
 * A catch-up's list once the read from the start has named `change`: its song or folder is in
 * the Account still, whatever the change says of it.
 */
export function catchUpAfter(catchUp: CatchUp, change: Change): CatchUp {
  const { id } = change;
  return change.kind === 'folder-put' || change.kind === 'folder-removed'
    ? { ...catchUp, folders: catchUp.folders.filter((folder) => folder !== id) }
    : { ...catchUp, songs: catchUp.songs.filter((song) => song !== id) };
}

export type UnnamedSongEffect = Extract<
  SongEffect,
  { readonly kind: 'nothing' | 'remove' | 'forget' | 'keep-as-local' }
>;

/**
 * What becomes of a song the device has a record of when a read of the whole collection, from the
 * start, does not name it. The service removes a deletion's notice for good CHANGES_KEPT_DAYS
 * after it, so the song was deleted on another device while this one was away: it goes as a
 * deletion read in time would, and one with an edit here not sent stays as a Local Song rather
 * than being lost (chosen, as for a deletion read in time). A song that never reached the service
 * is on its way, not gone.
 */
export function unnamedSongEffect(record: SongRecord): UnnamedSongEffect {
  if (record.version === 0) return { kind: 'nothing' };
  if (record.intent !== 'synced') return { kind: 'forget' };
  if (contentWaiting(record)) return { kind: 'keep-as-local' };
  return { kind: 'remove' };
}

/**
 * The same for a folder: removed on another device while this one was away, so it leaves this
 * device too, unless a change of this device's own waits to be sent, which wins as the last write
 * to reach the service (chosen, as for a removal read in time).
 */
export function unnamedFolderEffect(record: FolderRecord): 'remove' | 'nothing' {
  return record.pending === null ? 'remove' : 'nothing';
}

export type SongStatus = 'up-to-date' | 'waiting' | 'changed-elsewhere' | 'refused';

/** A Synced Song's state as the interface marks it; a song with no mark is a Local Song. */
export interface SongMark {
  readonly status: SongStatus;
  readonly refusal: SongRefusal | null;
}

export function songMark(record: SongRecord, allowance: Allowance | null): SongMark | null {
  if (record.intent !== 'synced') return null;
  if (record.other !== null) return { status: 'changed-elsewhere', refusal: null };
  if (record.changed && refusalHolds(record.refusal, record.edit, allowance))
    return { status: 'refused', refusal: record.refusal };
  return { status: record.changed ? 'waiting' : 'up-to-date', refusal: null };
}
