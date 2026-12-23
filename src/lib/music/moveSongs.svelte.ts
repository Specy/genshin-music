/**
 * Moving many of a person's songs to their Account (the interface study, 3.3): the list for
 * choosing songs, which "Move songs to your account" on the account page opens. Nothing offers it
 * on its own at sign-in: with a small Allowance, most of a device's songs would not fit. Loaded
 * only while someone is signed in: MusicShell places the list, and the account page places its
 * button, each behind a dynamic import.
 *
 * Every answer is given for the Account signed in as the person was asked, and the engine acts
 * on it only while that Account is signed in, checking the room as it records the move.
 */
import { untrack } from 'svelte';
import { syncStore } from '$stores/SyncStore.svelte';
import { songsStore } from '$stores/SongsStore.svelte';
import { logger } from '$stores/LoggerStore.svelte';
import type { MoveChoice, MoveOutcome, SyncEngine } from '$lib/sync/engine';
import type { ProfileId } from '$lib/sync/service';
import type { SongPlace } from '$lib/sync/memory';
import { language, t } from '$i18n/binding.svelte';
import { musicText } from './messages';
import { allowanceFullText, movedCount, noRoomText } from './places';
import { emit } from '$lib/telemetry';
import { music } from './switch.svelte';
import { holdDialogs } from './noticeDialogs.svelte';
import { fits, stillChosen } from './songChoice';

/** Where the list reads the songs it shows, and when it is no longer for whom it was opened. */
export interface ListSource {
  /** The songs that can be chosen as they are now, or null once nobody is signed in. */
  readonly read: () => Promise<MoveChoice | null>;
  /** True once the list is no longer for the Account it was opened for. */
  readonly gone: () => boolean;
}

/** The list open now. What it shows follows the songs and sync while it is open. */
export class OpenList {
  /** The songs that can be chosen, what moves with each, and the room, as they are now. */
  choice: MoveChoice;
  /** Whether "Move" was pressed, and the songs are being read once more before they are sent. */
  checking = $state(false);
  /** What had focus as it opened, which has it again once it closes. */
  readonly returnFocus: Element | null;
  readonly #source: ListSource;
  readonly #resolve: (chosen: string[] | null) => void;
  /** Lets the App's own dialogs take their turn again (noticeDialogs.svelte.ts), once it closes. */
  readonly #release: () => void;
  #reads = 0;
  #stop = () => {};

  constructor(first: MoveChoice, source: ListSource, resolve: (chosen: string[] | null) => void) {
    this.choice = $state.raw(first);
    this.returnFocus = typeof document === 'undefined' ? null : document.activeElement;
    this.#source = source;
    this.#resolve = resolve;
    this.#release = holdDialogs();
  }

  /** Follows the songs and sync until it closes: read again on every change of either. */
  follow(): void {
    this.#stop = $effect.root(() => {
      $effect(() => {
        if (this.#source.gone()) {
          untrack(() => this.close(null));
          return;
        }
        void syncStore.state;
        for (const song of songsStore.songs) void song.id;
        untrack(() => void this.#read());
      });
    });
  }

  /** Reads the songs as they are now; answers null once it is closed, or nobody is signed in. */
  async #read(): Promise<MoveChoice | null> {
    const read = ++this.#reads;
    const choice = await this.#source.read();
    if (moveList.open !== this) return null;
    if (choice === null) {
      this.close(null);
      return null;
    }
    // An older read that ends after a newer one leaves what the newer one read.
    if (read === this.#reads) this.choice = choice;
    return choice;
  }

  /**
   * "Move": the songs are read once more, and only those still there are sent, when the room
   * has a place for all of them; otherwise the list stays open, showing why.
   */
  async move(chosen: ReadonlySet<string>): Promise<void> {
    if (this.checking) return;
    this.checking = true;
    try {
      const now = await this.#read();
      if (now === null) return;
      const still = stillChosen(chosen, now);
      if (still.size > 0 && fits(still, now)) this.close([...still]);
    } finally {
      this.checking = false;
    }
  }

  /** Closes the list, answering the songs chosen, or null. */
  close(chosen: string[] | null): void {
    this.#stop();
    if (moveList.open === this) moveList.open = null;
    this.#release();
    this.#resolve(chosen);
  }
}

class MoveList {
  /** The list open now, or null. */
  open: OpenList | null = $state.raw(null);
  /**
   * Whether "Move songs to your account" is at work, from its press until the songs chosen are
   * moved: a second press does nothing meanwhile.
   */
  busy = $state(false);
}

export const moveList = new MoveList();

/**
 * Opens the list for choosing songs with `first`, none chosen, and answers the songs chosen, or
 * null when it was closed, or when `source` says it is gone while it was open.
 */
export function chooseSongs(first: MoveChoice, source: ListSource): Promise<string[] | null> {
  moveList.open?.close(null);
  return new Promise((resolve) => {
    const open = new OpenList(first, source, resolve);
    moveList.open = open;
    open.follow();
  });
}

/** Whether `profile` is signed in now, with sync running on `engine`. */
function stillFor(engine: SyncEngine, profile: ProfileId): boolean {
  const { session } = syncStore.state;
  return (
    music.on &&
    syncStore.engine === engine &&
    session.kind === 'signed-in' &&
    session.profile.id === profile
  );
}

/** The list over `engine`'s songs for `profile`, closed once another Account is signed in. */
async function chooseFor(engine: SyncEngine, profile: ProfileId): Promise<string[] | null> {
  const first = await engine.songsToMove();
  if (first === null || !stillFor(engine, profile)) return null;
  return chooseSongs(first, {
    read: () => engine.songsToMove(),
    gone: () => !stillFor(engine, profile),
  });
}

/**
 * Says what became of a move of many songs to `to`, the Account unless said, in one toast: how
 * many moved, how many wait to reach it or leave it, and how many could not be moved, each on a
 * line of its own when not none. A Songs Panel's Selection says its moves with it too.
 */
export function sayMovedSongs(outcome: MoveOutcome, to: SongPlace = 'account'): void {
  const numbers = new Intl.NumberFormat(language());
  switch (outcome.kind) {
    case 'not-signed-in':
      logger.error(musicText({ key: 'signed_out' }));
      return;
    case 'account-changed':
      logger.error(t('toast:account_changed'), t('places:account_changed'));
      return;
    case 'song-changed':
    case 'choose-first':
      logger.warn(t('toast:songs_not_moved'), t('places:songs_changed'));
      return;
    case 'no-room':
      logger.error(t('toast:no_room'), noRoomText(outcome));
      return;
    case 'moved':
      break;
  }
  const { done, waiting, refused } = outcome;
  if (done.length + waiting.length + refused.length === 0) {
    logger.warn(t('toast:songs_not_moved'), t('places:songs_changed'));
    return;
  }
  const lines: string[] = [];
  const toAccount = to === 'account';
  if (done.length > 0)
    lines.push(
      t(toAccount ? 'places:moved_many' : 'places:kept_many_on_device', {
        number: numbers.format(done.length),
      })
    );
  if (waiting.length > 0)
    lines.push(
      t(toAccount ? 'places:waiting_count' : 'places:waiting_device_count', {
        number: numbers.format(waiting.length),
      })
    );
  // Those in none of the three changed on another device before they could move.
  const notMoved = outcome.songs.length - done.length - waiting.length;
  if (notMoved > 0 && !toAccount) lines.push(t('places:songs_changed'));
  else if (notMoved > 0) {
    lines.push(t('places:not_moved_count', { number: numbers.format(notMoved) }));
    const { allowance } = syncStore.state;
    if (allowance !== null && refused.some((song) => song.refusal.code === 'ALLOWANCE_FULL'))
      lines.push(allowanceFullText(allowance));
  }
  const text = lines.join('\n');
  if (notMoved > 0) logger.error(t('toast:some_songs_not_moved'), text);
  else if (waiting.length > 0) logger.warn(t('toast:songs_waiting'), text);
  else logger.success(t(toAccount ? 'toast:songs_moved' : 'toast:songs_kept_here'), text);
}

/**
 * "Move songs to your account" on the account page: the list, with none chosen, and the move of
 * the songs chosen, said once the service has answered. One at a time, from the press on.
 */
export async function moveSongsToAccount(): Promise<void> {
  const { engine, state } = syncStore;
  if (!music.on || engine === null || moveList.busy) return;
  if (state.session.kind !== 'signed-in') {
    logger.error(musicText({ key: 'signed_out' }));
    return;
  }
  const profile = state.session.profile.id;
  moveList.busy = true;
  try {
    const chosen = await chooseFor(engine, profile);
    if (chosen === null || chosen.length === 0) return;
    const outcome = await engine.moveToAccount(chosen, { account: profile });
    if (outcome.kind === 'moved')
      emit('sync.move-songs.finished', {
        value: movedCount(outcome),
        value2: outcome.refused.length,
      });
    sayMovedSongs(outcome);
  } catch (error) {
    console.error('music: moving songs failed', error);
    logger.error(t('toast:songs_not_moved'), t('places:move_failed'));
  } finally {
    moveList.busy = false;
  }
}
