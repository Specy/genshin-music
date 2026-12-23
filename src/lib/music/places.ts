/**
 * Where each of a person's songs is kept, as the Songs panels show it (the interface study, 3.3):
 * the mark of a song, the status line, the filter by place, moving a song, and where a song added
 * with no question went. Loaded only while the switch is on and someone is signed in, apart from
 * the status line's one line for a person signed out: the parts that show it are placed behind
 * MusicPart, and the App's own code asks through ./songPlaces.svelte.ts.
 */
import { SvelteSet } from 'svelte/reactivity';
import { songService } from '$core/Services/SongService';
import { syncStore } from '$stores/SyncStore.svelte';
import { logger } from '$stores/LoggerStore.svelte';
import { asyncConfirm } from '$stores/AsyncPromptStore.svelte';
import type { AccountQuestion, MoveOutcome, NotKept, SyncState } from '$lib/sync/engine';
import { placeForNewSong, type NewSongPlace } from '$lib/sync/rules';
import type { SongPlace } from '$lib/sync/memory';
import type { Allowance, ProfileId, RefusalReason } from '$lib/sync/service';
import { language, t } from '$i18n/binding.svelte';
import { emit } from '$lib/telemetry';
import { messageOf, musicText, waitOf } from './messages';
import { withLinkWarning } from './shareLinks';
import {
  allowanceFullText,
  numbersOf,
  refusalKindOf,
  refusalText,
  songRefusalText,
  type RefusalKind,
} from './refusals';
import { music } from './switch.svelte';
import type { PlaceFilterChoice } from './songPlaces.svelte';

/**
 * The four marks of the study's table, before a song's name while signed in, and `sending` for a
 * song that waits while its call is on its way (ADR-0025): waiting is not sending.
 */
export type PlaceMarkKind =
  | 'in-account'
  | 'waiting'
  | 'sending'
  | 'on-device'
  | 'changed-elsewhere';

/**
 * What a song's mark shows, in plain values, so that two views of the same mark are equal
 * (sameMarkView) and a row changes only when its song's mark does.
 */
export interface PlaceMarkView {
  readonly kind: PlaceMarkKind;
  /** Why the Account did not take a song that waits, or null when nothing refused it. */
  readonly refusal: RefusalKind | null;
  /** The Allowance's numbers, said for a song a full Account refused; 0 otherwise. */
  readonly used: number;
  readonly allowed: number;
}

/** A song's mark, or null where none shows: signed out, or a song never saved. */
export function markView(state: SyncState, id: string | null): PlaceMarkView | null {
  if (state.session.kind !== 'signed-in' || id === null) return null;
  const mark = state.songs.get(id);
  const plain: Omit<PlaceMarkView, 'kind'> = { refusal: null, used: 0, allowed: 0 };
  if (mark === undefined) return { kind: 'on-device', ...plain };
  switch (mark.status) {
    case 'up-to-date':
      return { kind: 'in-account', ...plain };
    case 'changed-elsewhere':
      return { kind: 'changed-elsewhere', ...plain };
    case 'waiting':
      return { kind: state.sending.has(id) ? 'sending' : 'waiting', ...plain };
    case 'refused': {
      const { allowance } = state;
      const refusal = mark.refusal === null ? 'other' : refusalKindOf(mark.refusal, allowance);
      if (refusal === 'full' && allowance !== null)
        return { kind: 'waiting', refusal, ...allowance };
      return { ...plain, kind: 'waiting', refusal };
    }
  }
}

export function sameMarkView(a: PlaceMarkView | null, b: PlaceMarkView | null): boolean {
  if (a === null || b === null) return a === b;
  return (
    a.kind === b.kind && a.refusal === b.refusal && a.used === b.used && a.allowed === b.allowed
  );
}

/** What a mark says, as its tooltip and to a screen reader; a song the Account refused says why. */
export function markText(view: PlaceMarkView, name: string): string {
  switch (view.kind) {
    case 'in-account':
      return t('places:in_account');
    case 'on-device':
      return t('places:on_device');
    case 'changed-elsewhere':
      return t('places:changed_elsewhere');
    case 'sending':
      return t('places:sending');
    case 'waiting':
      switch (view.refusal) {
        case null:
          return t('places:waiting');
        case 'full':
          return allowanceFullText(view);
        default:
          return refusalText(view.refusal, name, null) ?? t('places:not_taken');
      }
  }
}

/**
 * What the Composer's Save button says of where its song is (ADR-0025): the song's mark in words,
 * and for an edit that waits, that pressing Save sends it now, or why it cannot go yet.
 */
export function saveText(
  view: PlaceMarkView,
  name: string,
  activity: SyncState['activity']
): string {
  if (view.kind !== 'waiting' || view.refusal !== null) return markText(view, name);
  if (activity.outOfDate) return musicText({ key: 'app_out_of_date' });
  if (activity.limited && activity.retryAt !== null)
    return t('places:limited', {
      wait: waitOf(Math.max(1, (activity.retryAt - Date.now()) / 1000), language()),
    });
  if (activity.offline) return t('places:waiting_offline');
  return t('places:waiting_save_now');
}

export { allowanceFullText };

/** One line of the status at the top of a Songs panel. */
export type StatusLine =
  | { readonly kind: 'saved'; readonly allowance: Allowance | null }
  /** Songs whose content waits to be saved to the Account. */
  | { readonly kind: 'waiting'; readonly number: number; readonly offline: boolean }
  /** Songs deleted here or moved back to this device, whose leaving the Account waits. */
  | { readonly kind: 'leaving'; readonly number: number; readonly offline: boolean }
  | { readonly kind: 'offline-saved' }
  /** The service no longer serves this build: nothing syncs until the App is updated. */
  | { readonly kind: 'out-of-date' }
  /** What waits is held back by the service's limit on calls until `retryAt`, by the device's clock. */
  | { readonly kind: 'limited'; readonly retryAt: number }
  /**
   * `songs`: the songs changed on another device, the first to be shown first; `shown`, the
   * first of them the panel lists, or null when it lists none. The line opens the choice of a
   * version for `shown`, or for the first of `songs` when it is null.
   */
  | { readonly kind: 'changed'; readonly songs: readonly string[]; readonly shown: string | null }
  | { readonly kind: 'full'; readonly allowance: Allowance }
  /** Songs the Account did not take for a reason of their own (too large, not read as a song). */
  | { readonly kind: 'not-taken'; readonly number: number }
  | { readonly kind: 'refused'; readonly reason: RefusalReason }
  /** Signed out with songs: they are on this device only. The cross hides it for good. */
  | { readonly kind: 'signed-out' }
  /** The sign-in ended on the service's side, and the person did not sign out. */
  | { readonly kind: 'ended' };

/**
 * The status line's lines (the interface study, 3.3): in words what the marks say one by one,
 * each kind counted for what it is. `songs` is how many songs the person has on this device,
 * `hidden` whether they hid the signed-out line, and `shows` whether the panel lists a song.
 */
export function statusLines(
  state: SyncState,
  songs: number,
  hidden: boolean,
  shows: (id: string) => boolean = () => true
): StatusLine[] {
  const { session } = state;
  switch (session.kind) {
    case 'signed-out':
      return songs > 0 && !hidden ? [{ kind: 'signed-out' }] : [];
    case 'ended':
      return [{ kind: 'ended' }];
    case 'refused':
      return [{ kind: 'refused', reason: session.reason }];
    case 'signed-in':
      break;
  }
  const lines: StatusLine[] = [];
  const changed = state.changedElsewhere;
  if (changed.length > 0)
    lines.push({ kind: 'changed', songs: changed, shown: changed.find(shows) ?? null });
  const marks = [...state.songs.values()];
  const full = marks.filter(
    (mark) => mark.status === 'refused' && mark.refusal?.code === 'ALLOWANCE_FULL'
  ).length;
  const notTaken = marks.filter((mark) => mark.status === 'refused').length - full;
  if (full > 0 && state.allowance !== null)
    lines.push({ kind: 'full', allowance: state.allowance });
  if (notTaken > 0) lines.push({ kind: 'not-taken', number: notTaken });
  const waiting = marks.filter((mark) => mark.status === 'waiting').length;
  const { offline, limited, outOfDate, retryAt } = state.activity;
  if (outOfDate) lines.push({ kind: 'out-of-date' });
  if (limited && retryAt !== null && (waiting > 0 || state.leaving > 0))
    lines.push({ kind: 'limited', retryAt });
  if (waiting > 0) lines.push({ kind: 'waiting', number: waiting, offline });
  if (state.leaving > 0) lines.push({ kind: 'leaving', number: state.leaving, offline });
  if (lines.length === 0)
    lines.push(offline ? { kind: 'offline-saved' } : { kind: 'saved', allowance: state.allowance });
  return lines;
}

/** The words of a status line. */
export function statusText(line: StatusLine): string {
  const numbers = new Intl.NumberFormat(language());
  switch (line.kind) {
    case 'saved':
      return line.allowance === null
        ? t('places:all_saved_uncounted')
        : t('places:all_saved', numbersOf(line.allowance));
    case 'waiting':
      return t(line.offline ? 'places:offline_waiting' : 'places:waiting_count', {
        number: numbers.format(line.number),
      });
    case 'leaving':
      return t(line.offline ? 'places:offline_leaving' : 'places:leaving_count', {
        number: numbers.format(line.number),
      });
    case 'offline-saved':
      return t('places:offline_saved');
    case 'out-of-date':
      return musicText({ key: 'app_out_of_date' });
    case 'limited':
      return t('places:limited', {
        wait: waitOf(Math.max(1, (line.retryAt - Date.now()) / 1000), language()),
      });
    case 'changed':
      return t('places:changed_count', { number: numbers.format(line.songs.length) });
    case 'full':
      return allowanceFullText(line.allowance);
    case 'not-taken':
      return t('places:not_taken_count', { number: numbers.format(line.number) });
    case 'refused': {
      const message = messageOf({ code: 'ACCOUNT_REFUSED', reason: line.reason });
      return message === null ? '' : musicText(message);
    }
    case 'signed-out':
      return t('places:signed_out_line');
    case 'ended':
      return musicText({ key: 'signed_out' });
  }
}

/**
 * Where a prompt for a new song's name starts, and whether "In my account" can be chosen: sync's
 * rule (placeForNewSong, which the engine answers with too) read from the state as the interface
 * reads it, so that a view of it follows the state; null while nobody is signed in.
 */
export function promptedPlace(state: SyncState = syncStore.state): NewSongPlace | null {
  if (state.session.kind !== 'signed-in') return null;
  return placeForNewSong({
    signedIn: true,
    prompted: true,
    lastPlace: state.lastPlace,
    allowance: state.allowance,
  });
}

/** The Account signed in now, which a question about where songs go is asked for. */
export function signedInAccount(): ProfileId | null {
  const { session } = syncStore.state;
  return session.kind === 'signed-in' ? session.profile.id : null;
}

/** Why a move to the Account had no room, with the numbers. */
export function noRoomText(outcome: Extract<MoveOutcome, { readonly kind: 'no-room' }>): string {
  const numbers = new Intl.NumberFormat(language());
  return outcome.room === 0
    ? allowanceFullText(outcome.allowance)
    : t('places:move_no_room', {
        needed: numbers.format(outcome.needed),
        room: numbers.format(outcome.room),
      });
}

/** Says why a new song is kept on this device, where the person chose their account. */
export function sayNotKept(notKept: NotKept): void {
  logger.warn(
    t('toast:saved_on_device'),
    notKept.kind === 'account-changed'
      ? t('places:new_song_account_changed')
      : t('places:new_song_no_room', { reason: noRoomText(notKept) })
  );
}

/**
 * The name of this device's version of the song `name` kept as a separate song, as keeping both
 * names it and an editor's save kept apart: "Name (this device)", one string in each language.
 */
export function copyName(name: string): string {
  return t('places:kept_both_name', { song_name: name });
}

/** The song `name` was not deleted: it changed while the person was asked (songsStore.removeAsked). */
export function sayNotRemoved(name: string): void {
  logger.warn(t('toast:song_not_deleted'), t('places:not_removed_changed', { song_name: name }));
}

/** The folder `folderName` was not deleted: `songNames`, in it, changed while the person was asked. */
export function sayFolderNotRemoved(folderName: string, songNames: readonly string[]): void {
  const songs = new Intl.ListFormat(language(), { type: 'conjunction' }).format(songNames);
  logger.warn(
    t('toast:folder_not_deleted'),
    t('places:folder_not_removed', { folder_name: folderName, songs })
  );
}

/** A new roll of the chart `name` was kept apart from it: the chart changed since it was made. */
export function sayRollKeptApart(name: string): void {
  logger.warn(t('toast:chart_saved_apart'), t('places:roll_kept_apart', { song_name: name }));
}

/** The filter of the Songs panel by place; while signed out it keeps every song. */
export function placeFilter(value: SongPlace): PlaceFilterChoice {
  return {
    value,
    keep: (id) => {
      const { state } = syncStore;
      if (state.session.kind !== 'signed-in') return true;
      const inAccount = id !== null && state.songs.has(id);
      return value === 'account' ? inAccount : !inAccount;
    },
  };
}

/**
 * The songs being moved now: a second press on one waits until the first has settled, and its
 * menu row is disabled until then.
 */
export const moving = new SvelteSet<string>();

/** The songs a move moved, saved where they went or on their way there: 0 for none. */
export function movedCount(outcome: MoveOutcome): number {
  return outcome.kind === 'moved' ? outcome.done.length + outcome.waiting.length : 0;
}

/** Counts a move of one song from its own menu, when it moved: `sync.enabled` or `sync.disabled`. */
function countMoved(outcome: MoveOutcome, to: SongPlace): void {
  const moved = movedCount(outcome);
  if (moved > 0) emit(to === 'account' ? 'sync.enabled' : 'sync.disabled', { value: moved });
}

/** Says what became of a move of the song `id`, named `name`, to `to`. */
function sayMoved(outcome: MoveOutcome, id: string, name: string, to: SongPlace): void {
  switch (outcome.kind) {
    case 'not-signed-in':
      logger.error(musicText({ key: 'signed_out' }));
      return;
    case 'account-changed':
      logger.error(t('toast:account_changed'), t('places:account_changed'));
      return;
    case 'song-changed':
      logger.warn(t('toast:song_not_moved'), t('places:song_changed', { song_name: name }));
      return;
    case 'choose-first':
      logger.warn(t('toast:choose_version_first'), t('places:choose_first', { song_name: name }));
      return;
    case 'no-room':
      logger.error(t('toast:no_room'), noRoomText(outcome));
      return;
    case 'moved':
      break;
  }
  if (!outcome.songs.includes(id)) {
    logger.error(t('logs:could_not_find_song'));
    return;
  }
  const refused = outcome.refused.find((song) => song.id === id);
  if (refused !== undefined)
    logger.error(
      t('toast:song_not_moved'),
      songRefusalText(refused.refusal, name, syncStore.state.allowance)
    );
  else if (outcome.done.includes(id))
    logger.success(
      t(to === 'account' ? 'toast:song_moved' : 'toast:song_kept_here'),
      t(to === 'account' ? 'places:moved_to_account' : 'places:kept_on_device', { song_name: name })
    );
  else if (outcome.waiting.includes(id))
    logger.warn(
      t('toast:song_waiting'),
      t(to === 'account' ? 'places:move_waiting_account' : 'places:move_waiting_device', {
        song_name: name,
      })
    );
  // It did not move: another device changed it, or let go of it, before this one's move was taken.
  else logger.warn(t('toast:song_not_moved'), t('places:song_changed', { song_name: name }));
}

/**
 * Moves a Local Song to the Account, with what moves together with it, and says what became of it
 * once the service has answered: in the Account, waiting to be saved, or why it was not taken.
 */
export async function moveToAccount(id: string, name: string): Promise<void> {
  await movedToAccount(id, name);
}

/**
 * The words of a full Account, when the move `outcome` met one for the song `id`: no room for it
 * (noRoomText), or the Account refused it as full; null for any other outcome.
 */
export function fullText(outcome: MoveOutcome, id: string): string | null {
  if (outcome.kind === 'no-room') return noRoomText(outcome);
  if (outcome.kind !== 'moved') return null;
  const refused = outcome.refused.find((song) => song.id === id);
  if (refused?.refusal.code !== 'ALLOWANCE_FULL') return null;
  const { allowance } = syncStore.state;
  return allowance === null ? null : allowanceFullText(allowance);
}

/**
 * Moves the song `id` to the Account as moveToAccount does, and answers what became of the move:
 * null when none was made (the song moving already, nobody signed in). `question`, the Account the
 * person was asked about, holds the move to it (the engine checks it as it moves the song). With
 * `sayFull` false, a full Account is left for the caller to say in a place of its own, as Share
 * says it in its dialog with a way to the account page; everything else is said as moveToAccount
 * says it.
 */
export async function movedToAccount(
  id: string,
  name: string,
  { question, sayFull = true }: { question?: AccountQuestion; sayFull?: boolean } = {}
): Promise<MoveOutcome | null> {
  if (moving.has(id)) return null;
  const { engine, state } = syncStore;
  if (!music.on || engine === null || state.session.kind !== 'signed-in') {
    logger.error(musicText({ key: 'signed_out' }));
    return null;
  }
  moving.add(id);
  try {
    const outcome = await engine.moveToAccount([id], question);
    countMoved(outcome, 'account');
    if (sayFull || fullText(outcome, id) === null) sayMoved(outcome, id, name, 'account');
    return outcome;
  } finally {
    moving.delete(id);
  }
}

/**
 * Keeps a Synced Song only on this device, once the person said so [0037]: it leaves the
 * Account, and their other devices keep their copies, only on those devices. A song changed on
 * another device waits for the person to pick a version. The answer holds only for the Account
 * and the song as they were when the person was asked: the engine checks both as it moves it.
 */
export async function keepOnDevice(id: string, name: string): Promise<void> {
  if (moving.has(id)) return;
  const { engine, state } = syncStore;
  if (!music.on || engine === null || state.session.kind !== 'signed-in') {
    logger.error(musicText({ key: 'signed_out' }));
    return;
  }
  moving.add(id);
  try {
    const ask = await engine.askToDevice([id]);
    if (ask.kind !== 'ask') {
      sayMoved(ask, id, name, 'device');
      return;
    }
    // A song shared by its link stops being shared as it leaves the Account (decision 0047).
    const keep = await asyncConfirm(
      withLinkWarning(t('places:keep_on_device_question', { song_name: name }), [id]),
      true,
      { safe: true }
    );
    // Sync stopped or started again while the person was asked: the answer was for another.
    if (keep !== true || !music.on || syncStore.engine !== engine) return;
    const outcome = await engine.moveToDevice([id], ask.question);
    countMoved(outcome, 'device');
    sayMoved(outcome, id, name, 'device');
  } finally {
    moving.delete(id);
  }
}

/**
 * `message`, that songs were added with no question, followed by where they went: `places` holds
 * each song's place as sync put it, null for one it did not take in (nobody signed in).
 */
export function withPlaces(message: string, places: readonly (SongPlace | null)[]): string {
  if (places.every((place) => place === null)) return message;
  const account = places.filter((place) => place === 'account').length;
  const device = places.length - account;
  const numbers = new Intl.NumberFormat(language());
  const place =
    device === 0
      ? t('places:added_to_account')
      : account === 0
        ? t('places:added_to_device')
        : t('places:added_mixed', {
            account: numbers.format(account),
            device: numbers.format(device),
          });
  return t('places:with_place', { message, place });
}

/**
 * Whether the person is signed in and every song on this device is in their Account as it is:
 * saved there and up to date. A song on its way, changed since, refused, or changed on another
 * device is not, and the backup is still its only copy.
 */
export async function songsAllInAccount(): Promise<boolean> {
  if (syncStore.state.session.kind !== 'signed-in') return false;
  const songs = await songService.getStorableSongs();
  const { state } = syncStore;
  return (
    state.session.kind === 'signed-in' &&
    songs.length > 0 &&
    songs.every((song) => song.id !== null && state.songs.get(song.id)?.status === 'up-to-date')
  );
}
