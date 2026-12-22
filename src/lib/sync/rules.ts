/**
 * The rules of sync as plain functions, with no storage, network or clock of their own: the engine
 * (./engine.ts) runs them against the device's memory and the service. Decision 0037 of
 * specy-services is where they come from; each choice the plan left open is marked "(chosen)".
 */
import type { SerializedSong } from '$core/Songs/Song.svelte';
import type {
  AccountRecord,
  CatchUp,
  HeldVersion,
  Retry,
  SharedSong,
  SongDetails,
  SongPlace,
  SongRecord,
  SongRefusal,
  SongWrites,
  FolderRecord,
} from './memory';
import { cutToLength, withoutRefusedCharacters } from '$lib/music/textFit';
import {
  FOLDER_NAME_MAX,
  FOLDER_SORT_ORDERS,
  SONG_NAME_MAX,
  type Allowance,
  type Change,
  type FolderChange,
  type FolderSortOrder,
  type LinkChange,
  type ProfileId,
  type SongChange,
  type SongVersion,
} from './service';
import { sameContent, sameSong, songEditKey } from './songFile';
import { readSongLibrary } from '$core/Songs/songLibrary';

/**
 * How long an edit is held back before it is sent, so that saves a few seconds apart become one
 * call rather than one each (chosen: 10 seconds).
 */
export const SEND_HOLD_MS = 10_000;

/**
 * How long after a song was last sent its next edit is held back, so that a song being edited goes
 * to the Account at most this often rather than at each of the Composer's automatic saves (ADR-0025,
 * chosen: 5 minutes). The person ends the wait whenever they like: pressing Save, closing the song
 * and leaving the page send it at once (SyncEngine.sendNow).
 */
export const SEND_GAP_MS = 5 * 60_000;

/**
 * How often a page that is shown asks what changed while nothing else makes it ask (ADR-0025,
 * chosen: 30 minutes). A hidden page does not ask at all.
 */
export const READ_EVERY_MS = 30 * 60_000;

/**
 * How long since the last read a page that is shown again, or a starting App, asks what changed at
 * once (ADR-0025, chosen: 5 minutes): a device picked up after another one was used shows what the
 * other did, and a person going back and forth between tabs costs no read.
 */
export const READ_ON_RETURN_MS = 5 * 60_000;

/**
 * How long a start of the App trusts the service's last word that nobody is signed in on this
 * device before it asks again (SyncEngine.start, chosen: a day). Every sign-in comes back to the
 * App's address, which asks at once, and so does the account's page; what this leaves is a sign-in
 * made where the App does not hear its return, such as the other game's App in the same browser,
 * which shows here by the next day, or as soon as the person opens their account.
 */
export const SIGNED_OUT_CHECK_EVERY_MS = 24 * 60 * 60_000;

/**
 * How long the account's page trusts that word (chosen: a minute): opened, it asks again unless the
 * App's start has just asked, so that a sign-in made in the other game's App shows there at once.
 */
export const SIGNED_OUT_CHECK_ON_ACCOUNT_MS = 60_000;

/** How long to wait after a pass got no answer, by how many in a row did (chosen). */
export const NO_ANSWER_WAITS_MS = [5_000, 15_000, 60_000, 5 * 60_000] as const;

export function waitAfterNoAnswer(failures: number): number {
  return NO_ANSWER_WAITS_MS[Math.min(Math.max(failures, 1), NO_ANSWER_WAITS_MS.length) - 1];
}

/** The first wait before a refusal is tried again, and the longest (nextTry, chosen). */
export const RETRY_FIRST_MS = 15 * 60_000;
export const RETRY_MOST_MS = 24 * 60 * 60_000;

/**
 * When what was just refused is tried again, `before` being the wait that ended with it: each wait is
 * twice the last, so that a refusal that ended is found out in about the time it lasted, and one that
 * never ends costs a call a day.
 */
export function nextTry(before: Retry | null, now: number): Retry {
  const tries = (before?.tries ?? 0) + 1;
  return { tries, until: now + Math.min(RETRY_FIRST_MS * 2 ** (tries - 1), RETRY_MOST_MS) };
}

/**
 * Whether what waits until `until`, by the device's clock, waits still. A time further away than
 * `most`, the longest such a wait lasts, was noted while the clock was ahead: it counts as past.
 */
export function stillWaits(until: number, now: number, most: number): boolean {
  return now < until && until - now <= most;
}

/**
 * The Account's record with the times a clock that was ahead left in it taken out: a last read later
 * than now, and a wait longer than any.
 */
export function withPastTimes(account: AccountRecord, now: number): AccountRecord {
  return {
    ...account,
    readAt: account.readAt > now ? 0 : account.readAt,
    retryAt: stillWaits(account.retryAt, now, RETRY_MOST_MS) ? account.retryAt : 0,
  };
}

/** Whether a refused folder waits still: until its time, or for a change here when it has none. */
export function folderHeld(record: FolderRecord, now: number): boolean {
  return (
    record.refused && (record.retry === null || stillWaits(record.retry.until, now, RETRY_MOST_MS))
  );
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
 * The place of a new song [0037]. The name prompt opens with "On this device" selected.
 * The account can be picked if the Allowance has room.
 * Where no prompt appears (a file read from disk, a copy), the person's last choice, or the device
 * when that is the Account and it is full (chosen: the song would only be refused). A Download
 * from the Song Library starts on this device without changing the person's last choice.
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
  return { place: input.prompted ? 'device' : input.lastPlace, accountAvailable: true };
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
    versionChangedAt: null,
    waitingSince: null,
    sentAt: null,
    digest: null,
  };
}

/**
 * The record once the person saved the song at `now`: an edit that waits to be sent. The hold runs
 * from the first change not sent yet (`waitingSince`), so that saves in a row cannot put it off.
 */
export function savedEdit(record: SongRecord, now: number): SongRecord {
  return {
    ...record,
    changed: true,
    edit: record.edit + 1,
    editedAt: now,
    waitingSince: record.changed ? (record.waitingSince ?? record.editedAt) : now,
  };
}

/**
 * The record once the person deleted the song or moved it back to this device: sent at once, whatever
 * was refused before. With no version agreed on yet, one that did not read stays noted, as the service
 * is asked for it first (whatToSend): the Account holds a song this device would hear no more of.
 */
export function leaving(record: SongRecord, intent: 'deleted' | 'local'): SongRecord {
  const { refusal, version } = record;
  const unread = version === 0 && refusal?.code === 'VERSION_NOT_READ';
  return { ...record, intent, refusal: unread ? { ...refusal, until: 0 } : null };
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
  /** The song is on its way to the Account, which held it before: it goes from this version. */
  | { readonly kind: 'start-from'; readonly version: SongVersion };

export function songChangeEffect(record: SongRecord | undefined, change: SongChange): SongEffect {
  // The service was put back to an earlier time, before the song came back to the Account: it does
  // not hold what this device agreed on since, as when a read of everything does not name the song.
  if (change.kind !== 'song-synced' && record !== undefined && change.version < record.version)
    return unnamedSongEffect(record);
  // A change the device already agrees with, or one older than it: its own put coming back.
  if (record !== undefined && change.version <= record.version) return { kind: 'nothing' };
  // The song left the Account before the person moved it there from this device, this device's own
  // move back read only now included: it goes, over what is left of it there.
  if (
    change.kind !== 'song-synced' &&
    record?.intent === 'synced' &&
    record.version === 0 &&
    record.other === null
  )
    return { kind: 'start-from', version: change.version };
  switch (change.kind) {
    case 'song-synced':
      // Waiting or not, with an edit of its own or not, the device looks at the new version: a
      // deletion here comes back when another device changed the song meanwhile (chosen), and a move
      // back to this device goes ahead with the version it fetched (agreed).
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
 * takes it without asking, also while a move back to it waits; one with an edit of its own keeps it
 * and holds the Account's beside it.
 * A device that holds the very same song is not in conflict with it, whoever wrote it (chosen: it
 * also settles a put whose answer was lost). `deviceAsSent` is the device's song as this device
 * sends it (serviceSong.ts songAsSent: in the current format, its name cut), which is what such a
 * put left in the Account when the device keeps the song in an older format (ADR-0024).
 */
export function fetchedEffect(
  record: SongRecord | undefined,
  deviceSong: SerializedSong | null,
  fetched: SerializedSong,
  deviceAsSent: SerializedSong | null = deviceSong
): FetchedEffect {
  if (deviceSong === null) return { kind: 'take' };
  if (sameSong(deviceSong, fetched) || (deviceAsSent !== null && sameSong(deviceAsSent, fetched)))
    return { kind: 'adopt' };
  // A Local Song under the same ID, left when an earlier sign-out kept it: the two are the same
  // song apart, so the person picks as for any song changed on another device (chosen).
  if (record === undefined) return { kind: 'hold' };
  if (record.intent === 'deleted') return { kind: 'take' };
  return record.changed || record.other !== null ? { kind: 'hold' } : { kind: 'take' };
}

/**
 * The record once the device agrees with the Account's `version`, holding the same song, whose
 * digest is `digest`. A move back to this device waits still, to go from that version.
 */
export function agreed(
  record: SongRecord | undefined,
  account: ProfileId,
  id: string,
  version: SongVersion,
  seenEdit: number,
  digest: string
): SongRecord {
  const base = record ?? { ...newSongRecord(id, account, 0), edit: 0 };
  return {
    ...base,
    account,
    intent: base.intent === 'local' ? 'local' : 'synced',
    version,
    // An edit made after the decision is still to be sent, from the version agreed now.
    changed: base.edit !== seenEdit,
    other: null,
    refusal: null,
    digest,
  };
}

/**
 * The record once the Account's version is held beside the device's own. A move back to this device is
 * given up: the person picks a version first, as for any song changed on another device.
 */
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

/** Whether a refusal still holds for the song as it is now, until it is tried again when it is one that is. */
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
    case 'INPUT_REFUSED':
      return refusal.edit === edit;
    case 'VERSION_NOT_READ':
    case 'ID_NOT_TAKEN':
      return true;
  }
}

/**
 * What the device sends for a song [0037]: a deletion or a move back to the device from the
 * version it last agreed with, and a put from that version once the edit has been held back,
 * unless the person has to pick between two versions first. An edit is held SEND_HOLD_MS after the
 * first change not sent yet, and SEND_GAP_MS after the song was last sent (ADR-0025): a change after
 * a quiet spell goes 10 seconds later, and a song being edited goes at most every 5 minutes, however
 * often it is saved. `flush` sends without holding
 * back, as signing out and pressing Save do. A Synced Song missing on the device is fetched again
 * rather than deleted (chosen): a database cleared or broken on one device must never delete songs
 * everywhere. What was refused for a while waits it out, `flush` or not; a song whose version in the
 * Account did not read is then fetched again and never sent, so that nothing is written over it.
 */
export function whatToSend(
  record: SongRecord,
  onDevice: boolean,
  allowance: Allowance | null,
  now: number,
  flush: boolean
): Send {
  const refusal = refusalHolds(record.refusal, record.edit, allowance) ? record.refusal : null;
  const retried = refusal !== null && 'until' in refusal;
  if (retried && stillWaits(refusal.until, now, RETRY_MOST_MS))
    return { kind: 'later', at: refusal.until };
  // Nothing was agreed on yet, and the Account holds a version that did not read: it is not forgotten.
  const unread = refusal?.code === 'VERSION_NOT_READ';
  if (unread && record.version === 0) return { kind: 'fetch' };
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
  if (unread) return { kind: 'fetch' };
  if (!onDevice) return record.version === 0 ? { kind: 'forget' } : { kind: 'fetch' };
  if (record.other !== null || !record.changed) return { kind: 'none' };
  if (refusal !== null && !retried) return { kind: 'none' };
  const at = Math.max(
    (record.waitingSince ?? record.editedAt) + SEND_HOLD_MS,
    record.sentAt === null ? 0 : record.sentAt + SEND_GAP_MS
  );
  if (!flush && stillWaits(at, now, SEND_GAP_MS)) return { kind: 'later', at };
  return { kind: 'put', startedFrom: record.version, edit: record.edit };
}

/** The record once a put from `sentEdit`, of a song whose digest is `digest`, was written as `version`, at `now`. */
export function afterPut(
  record: SongRecord,
  version: SongVersion,
  sentEdit: number,
  now: number,
  digest: string
): SongRecord {
  return {
    ...record,
    version: Math.max(record.version, version),
    // The service answers a put with no time.
    versionChangedAt: version > record.version ? null : record.versionChangedAt,
    changed: record.edit !== sentEdit,
    // An edit saved while the put was on its way waits from now, behind the gap.
    waitingSince: record.edit !== sentEdit ? now : null,
    refusal: null,
    sentAt: now,
    digest,
  };
}

export const CONFLICT_CHOICES = ['device', 'account', 'both'] as const;
export type ConflictChoice = (typeof CONFLICT_CHOICES)[number];

/**
 * The song that keeping the Account's version (or both) writes over the device's: the Account's,
 * with the name and folder this device gave it since it took that version (HeldVersion.local).
 */
export function takenVersion(id: string, other: HeldVersion): SerializedSong {
  return other.local === null
    ? { ...other.song, id }
    : { ...other.song, id, name: other.local.name, folderId: other.local.folderId };
}

/** Whether keeping the Account's version keeps a name or folder of this device's own, to send. */
function keepsLocalDetails(other: HeldVersion): boolean {
  return (
    other.local !== null &&
    (other.local.name !== other.song.name || other.local.folderId !== other.song.folderId)
  );
}

/**
 * The record once the person picked between this device's version and the Account's [0037].
 * Keeping this device's sends it from the Account's version, so that it replaces it; keeping the
 * Account's, or both, agrees with the Account's, which sync has written over the device's song,
 * the device's own going to a copy with keepBoth, and sends only the name and folder this device
 * gave the song since (takenVersion), when it gave any. The held version is only ever a version
 * the Account holds, so nothing else of this device's own is in it to send. `digest` is its digest,
 * the song agreed on from then.
 */
export function resolved(
  record: SongRecord,
  other: HeldVersion,
  choice: ConflictChoice,
  digest: string
): SongRecord {
  // A pick to send goes at once: neither the hold nor the gap since the last put holds it back.
  if (choice === 'device')
    return {
      ...record,
      version: other.version,
      versionChangedAt: other.changedAt,
      changed: true,
      edit: record.edit + 1,
      editedAt: 0,
      waitingSince: 0,
      sentAt: null,
      other: null,
      refusal: null,
      digest,
    };
  const local = keepsLocalDetails(other);
  return {
    ...record,
    version: other.version,
    versionChangedAt: other.changedAt,
    changed: local,
    edit: local ? record.edit + 1 : record.edit,
    editedAt: local ? 0 : record.editedAt,
    waitingSince: local ? 0 : record.waitingSince,
    sentAt: local ? null : record.sentAt,
    other: null,
    refusal: null,
    digest,
  };
}

/**
 * What an editor (the Composer, the VSRG Composer) holds of the song it opened, which each of its
 * saves says it was made from: the mark of the last write of the song's content then (SongWrites),
 * and its name and folder then, which a save leaves as the device has them unless the editor
 * changed them itself.
 */
export interface OpenedVersion {
  readonly id: string;
  /** null when no write of the song's content had been noted. */
  readonly content: string | null;
  readonly name: string;
  readonly folderId: string | null;
  /**
   * The song as the device held it then: a build that notes no write (SyncEngine.noticed) may write
   * it under the same mark, so a save compares the two (contentSince). null when it is not known.
   */
  readonly base: SerializedSong | null;
}

export function openedVersion(
  id: string,
  song: SerializedSong,
  writes: SongWrites | undefined
): OpenedVersion {
  return {
    id,
    content: writes?.content ?? null,
    name: song.name,
    folderId: song.folderId,
    base: song,
  };
}

/**
 * Whether the song's content was written since an editor opened it at `opened`, by anyone: its
 * mark moved, or the device holds (`deviceSong`) another content than the editor opened, edited by a
 * build that notes no mark (songEditKey: a song it only opened and saved is not edited).
 */
export function contentSince(
  opened: OpenedVersion,
  writes: SongWrites | undefined,
  deviceSong: SerializedSong | null
): boolean {
  if ((writes?.content ?? null) !== opened.content) return true;
  if (deviceSong === null) return false;
  const edit = (song: SerializedSong) => songEditKey({ ...song, name: '', folderId: null });
  return opened.base === null || edit(opened.base) !== edit(deviceSong);
}

/**
 * The song an editor's save writes over the device's (`deviceSong`): what the editor holds, with
 * the name and the folder the device has now, unless the editor changed them itself since it
 * opened the song: a rename or a move made meanwhile elsewhere is kept ("no folder" is a folder).
 * What the song remembers of the Song Library is the device's always: an editor never changes it,
 * and publishing the song or taking it down may have, while it was open (songLibrary.ts).
 */
export function mergedSave(
  edited: SerializedSong,
  opened: OpenedVersion,
  deviceSong: SerializedSong
): SerializedSong {
  const merged: SerializedSong = {
    ...edited,
    id: opened.id,
    name: edited.name === opened.name ? deviceSong.name : edited.name,
    folderId: edited.folderId === opened.folderId ? deviceSong.folderId : edited.folderId,
  };
  const library = readSongLibrary(deviceSong.library);
  if (library === undefined) delete merged.library;
  else merged.library = library;
  return merged;
}

/** Why an editor's save went to a separate Local Song rather than over the song it opened. */
export type CopyReason =
  /** The song's content was written since the editor opened it: what the device holds stays. */
  | 'changed'
  /** The device no longer holds the song: sync took it off because it was deleted elsewhere. */
  | 'deleted-elsewhere'
  /** The device no longer holds the song: deleted here, or taken off at a sign-out. */
  | 'gone';

/** What an editor's save does to the device and to the song's record (SyncEngine.saveEdited). */
export type EditorSaveEffect =
  /** Write it, with mergedSave: nothing but a name or a folder was written since it was opened. */
  | { readonly kind: 'write' }
  /**
   * Write it, and hold what the device holds now beside it as the Account's version: sync took
   * that version from the Account since the editor opened the song, and nothing was written over
   * it since, so it is what the Account holds; the person picks [0037].
   */
  | { readonly kind: 'hold'; readonly other: HeldVersion }
  /** Write it as a separate Local Song, under a new ID, and leave what the device holds as it is. */
  | { readonly kind: 'copy'; readonly why: CopyReason };

/**
 * What an editor's save of `edited`, made from `opened`, does: nothing anyone wrote meanwhile is
 * written over [0037]. A save made from what the device holds is written; one made from an older
 * content is written beside the newer one: as this device's version against the Account's, when the
 * newer one is exactly a version sync took from the Account, and as a separate Local Song
 * otherwise; and a song no longer on the device is kept as a new Local Song. `deletedElsewhere`:
 * whether sync took the song off this device, or kept it as a Local Song, because it was deleted
 * on another device.
 */
export function editorSaveEffect(
  opened: OpenedVersion,
  edited: SerializedSong,
  record: SongRecord | undefined,
  deviceSong: SerializedSong | null,
  writes: SongWrites | undefined,
  deletedElsewhere: boolean
): EditorSaveEffect {
  if (deviceSong === null)
    return { kind: 'copy', why: deletedElsewhere ? 'deleted-elsewhere' : 'gone' };
  if (!contentSince(opened, writes, deviceSong) || sameContent(edited, deviceSong))
    return { kind: 'write' };
  const account = writes?.account ?? null;
  if (
    account !== null &&
    record?.intent === 'synced' &&
    record.version > 0 &&
    !record.changed &&
    record.other === null
  ) {
    // Only the name and folder can have been written since the version was taken: the Account's
    // version is the device's song with the Account's name and folder.
    const local: SongDetails = { name: deviceSong.name, folderId: deviceSong.folderId };
    const same = local.name === account.name && local.folderId === account.folderId;
    return {
      kind: 'hold',
      other: {
        version: record.version,
        song: { ...deviceSong, name: account.name, folderId: account.folderId },
        changedAt: record.versionChangedAt,
        local: same ? null : local,
      },
    };
  }
  return { kind: 'copy', why: 'changed' };
}

/** Whether a song's own content is not in the Account yet: it would be lost by removing it. */
export function contentWaiting(record: SongRecord): boolean {
  return record.intent === 'synced' && (record.changed || record.other !== null);
}

/**
 * Whether the device is to hold the song as it was last agreed on: no edit, no version held beside it
 * and no deletion is noted. An edit made around sync shows as another song (SyncEngine.noticed).
 */
export function asAgreed(record: SongRecord): boolean {
  return record.intent !== 'deleted' && !record.changed && record.other === null;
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
 * it had then. Any other, an edit made since included, stays as a Local Song. While the Account is
 * `unsure` to hold its songs, as when its sign-in ended or was refused, which the deletion of the
 * Account does too, that goes for all of them: the device's copy may be the last one.
 */
export function signOutPlan(
  records: readonly SongRecord[],
  removable: ReadonlyMap<string, number>,
  unsure = false
): SignOutPlan {
  const remove: string[] = [];
  const keep: string[] = [];
  for (const record of records) {
    if (record.intent === 'deleted') continue;
    const onlyIfChosen = unsure || contentWaiting(record);
    const kept = onlyIfChosen && removable.get(record.id) !== record.edit;
    if (record.intent === 'local' || kept) keep.push(record.id);
    else remove.push(record.id);
  }
  return { remove, keep };
}

/**
 * What a chart says of the song it is played over. The rules over the device's songs take only the
 * fields they read, so that a song without its notes is enough (DeviceLibrary.infos).
 */
type ChartLink = Pick<SerializedSong, 'type'> & { audioSongId?: unknown };

/** The song a chart is played over, which travels with it [0037]. */
export function chartSongOf(song: ChartLink): string | null {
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
  songs: readonly (Pick<SerializedSong, 'id'> & ChartLink)[],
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

/**
 * A folder's name as the service takes it (the Contract's FolderName, a typed text of one line): the
 * characters it refuses taken out, a tab or a break between words made a space, and cut to
 * FOLDER_NAME_MAX by whole characters; the name on the device stays as the person typed it. Null
 * when nothing that shows is left, and the folder is set aside (chosen).
 */
export function folderNameForService(name: string): string | null {
  const fitted = cutToLength(withoutRefusedCharacters(name, false), FOLDER_NAME_MAX);
  return fitted.trim() === '' ? null : fitted;
}

/**
 * A song's name as it goes to the service in its file: cut to SONG_NAME_MAX by whole characters,
 * the song format's bound, so that a long name does not make the file no song. The song on the
 * device keeps its name.
 */
export function songNameForService(name: string): string {
  return cutToLength(name, SONG_NAME_MAX);
}

export function folderSortOrder(filterType: string): FolderSortOrder {
  return FOLDER_SORT_ORDERS.find((order) => order === filterType) ?? 'date-created';
}

/**
 * What a folder change read from the service does to the device. The last write to reach the
 * service wins, so a change of this device's own that waits to be sent wins over it. A removal of
 * a folder the device has no record of touches nothing: it is this device's own removal read back,
 * or one of a folder the device keeps as its own (one it never sent, or kept when it signed out).
 */
export function folderChangeEffect(
  record: FolderRecord | undefined,
  change: FolderChange
): 'write' | 'remove' | 'nothing' {
  if (record?.pending === 'put' || record?.pending === 'remove') return 'nothing';
  if (change.kind === 'folder-put') return 'write';
  return record === undefined ? 'nothing' : 'remove';
}

/**
 * A catch-up's list once the read from the start has named `change`: its song or folder is in
 * the Account still, whatever the change says of it. A kind this build does not know does not say
 * which of the two it names, so its ID is struck from both. A change of a song's link names the link
 * alone: the notice of a link that ended may outlast the song's own, which the song's change says.
 */
export function catchUpAfter(catchUp: CatchUp, change: Change): CatchUp {
  const { id } = change;
  switch (change.kind) {
    case 'folder-put':
    case 'folder-removed':
      return { ...catchUp, folders: catchUp.folders.filter((folder) => folder !== id) };
    case 'song-shared':
    case 'song-unshared':
      return { ...catchUp, links: catchUp.links.filter((song) => song !== id) };
    case 'unknown':
      return {
        ...catchUp,
        songs: catchUp.songs.filter((song) => song !== id),
        folders: catchUp.folders.filter((folder) => folder !== id),
      };
    default:
      return { ...catchUp, songs: catchUp.songs.filter((song) => song !== id) };
  }
}

/**
 * The Account's Share Links [0047] once `change` is taken: the song's link is the one it names, or
 * none once it ended. Each song has at most one.
 */
export function linksAfter(
  links: readonly SharedSong[],
  change: LinkChange
): readonly SharedSong[] {
  const others = links.filter((shared) => shared.song !== change.id);
  return change.kind === 'song-shared'
    ? [...others, { song: change.id, link: change.link }]
    : others;
}

/**
 * The Share Links an interface is shown, by song: those of the songs synced for `profile` on this
 * device now. A song deleted here or moved back to this device loses its link once the service is
 * told, so it shows none from the moment the person chose so; a song the device has no record of is
 * not the person's song here.
 */
export function shownLinks(
  links: readonly SharedSong[],
  records: readonly SongRecord[],
  profile: ProfileId | null
): ReadonlyMap<string, string> {
  if (profile === null || links.length === 0) return new Map();
  const synced = syncedSongIds(records, profile);
  return new Map(
    links.flatMap((shared) =>
      synced.has(shared.song) ? [[shared.song, shared.link] as const] : []
    )
  );
}

export type UnnamedSongEffect = Extract<
  SongEffect,
  { readonly kind: 'nothing' | 'forget' | 'keep-as-local' }
>;

/**
 * What becomes of a song the device has a record of when a read of the whole collection, from the
 * start, does not name it. While this device was away, the song was either deleted on another one or
 * moved back to it, and the service removed the notice that said which for good, CHANGES_KEPT_DAYS
 * after it or sooner. A device keeps its copy of a song moved back elsewhere [0037], which may be the
 * last one there is, so the song stays, as a Local Song: a deleted one is deleted here once more by
 * the person, and a lost one could not be brought back. A song that never reached the service is on
 * its way, not gone, unless the Account held one beside it, which it holds no more.
 */
export function unnamedSongEffect(record: SongRecord): UnnamedSongEffect {
  if (record.version === 0 && record.other === null) return { kind: 'nothing' };
  return { kind: contentWaiting(record) ? 'keep-as-local' : 'forget' };
}

/**
 * The same for a folder: removed on another device while this one was away, so it leaves this
 * device too, unless a change of this device's own waits to be sent, which wins as the last write
 * to reach the service (chosen, as for a removal read in time).
 */
export function unnamedFolderEffect(record: FolderRecord): 'remove' | 'nothing' {
  return record.pending === null ? 'remove' : 'nothing';
}

/** The IDs of the Synced Songs of `profile` this device has a record of, on their way ones too. */
export function syncedSongIds(records: readonly SongRecord[], profile: ProfileId): Set<string> {
  return new Set(
    records.flatMap((record) =>
      record.account === profile && record.intent === 'synced' ? [record.id] : []
    )
  );
}

/**
 * The folders a Synced Song is in on this device: the only folders that go to the Account, so that
 * a folder that holds only Local Songs stays this device's own and never shows, empty, on another
 * (chosen). A folder the Account keeps already stays there until it is emptied (SyncEngine).
 */
export function foldersOfSyncedSongs(
  songs: readonly Pick<SerializedSong, 'id' | 'folderId'>[],
  synced: ReadonlySet<string>
): Set<string> {
  return new Set(
    songs.flatMap((song) =>
      song.id !== null && song.folderId !== null && synced.has(song.id) ? [song.folderId] : []
    )
  );
}

/**
 * What a folder the Account no longer keeps does to this device, `inIt` the device's songs in it:
 * it stays, as this device's own, while a Local Song is in it, which the device that took it off
 * never knew of (chosen); otherwise it goes. Either way the Synced Songs leave it.
 */
export function folderLeftEffect(
  inIt: readonly Pick<SerializedSong, 'id'>[],
  synced: ReadonlySet<string>
): 'keep' | 'remove' {
  return inIt.some((song) => song.id === null || !synced.has(song.id)) ? 'keep' : 'remove';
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
  // Said with an edit here or without. A song that never was on this device has no mark to say it.
  if (record.refusal?.code === 'VERSION_NOT_READ' && record.refusal.version > record.version)
    return { status: 'refused', refusal: record.refusal };
  if (record.changed && refusalHolds(record.refusal, record.edit, allowance))
    return { status: 'refused', refusal: record.refusal };
  return { status: record.changed ? 'waiting' : 'up-to-date', refusal: null };
}
