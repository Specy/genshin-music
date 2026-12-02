/**
 * Moving many of a person's songs to their Account (the interface study, 3.3): the offer, once for
 * each Account, at the first sign-in on a device that has songs, and the list for choosing songs,
 * which "Move songs to your account" on the account page opens too. Loaded only while someone is
 * signed in: MusicShell asks the offer and places the list, and the account page places its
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
import { language, t } from '$i18n/binding.svelte';
import { musicText } from './messages';
import { allowanceFullText, noRoomText } from './places';
import { music } from './switch.svelte';
import { holdDialogs, type NoticeDialogs } from './noticeDialogs.svelte';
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
  /** The songs chosen as it opens, in this order, as many as fit. */
  readonly preselected: readonly string[];
  /** What had focus as it opened, which has it again once it closes. */
  readonly returnFocus: Element | null;
  readonly #source: ListSource;
  readonly #resolve: (chosen: string[] | null) => void;
  /** Lets the App's own dialogs take their turn again (noticeDialogs.svelte.ts), once it closes. */
  readonly #release: () => void;
  #reads = 0;
  #stop = () => {};

  constructor(
    first: MoveChoice,
    preselected: readonly string[],
    source: ListSource,
    resolve: (chosen: string[] | null) => void
  ) {
    this.choice = $state.raw(first);
    this.preselected = preselected;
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
 * Opens the list for choosing songs with `first`, and answers the songs chosen, or null when it
 * was closed, or when `source` says it is gone while it was open.
 */
export function chooseSongs(
  first: MoveChoice,
  preselected: readonly string[],
  source: ListSource
): Promise<string[] | null> {
  moveList.open?.close(null);
  return new Promise((resolve) => {
    const open = new OpenList(first, preselected, source, resolve);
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

/** The list over `engine`'s songs for `profile`, closed once `gone` or another Account is. */
async function chooseFor(
  engine: SyncEngine,
  profile: ProfileId,
  preselected: readonly string[],
  gone: () => boolean
): Promise<string[] | null> {
  const first = await engine.songsToMove();
  if (first === null || gone() || !stillFor(engine, profile)) return null;
  return chooseSongs(first, preselected, {
    read: () => engine.songsToMove(),
    gone: () => gone() || !stillFor(engine, profile),
  });
}

/**
 * The offer at the first sign-in of `profile` on this device, while it has songs (the owner's
 * choice 18): move all, when they fit, the main answer; choose songs, with as many as fit chosen,
 * newest first; or not now, the quiet one. It waits its turn among the App's dialogs, and asks until the person answers. The
 * engine counts the offer as answered once "not now" or a move is recorded; a move it could not
 * make (no room any more, the songs gone) is said, and the offer asked again as things are now.
 * When another tab answers it, the engine says so to this one, and the offer leaves the screen.
 */
export function offerFirstSignIn(dialogs: NoticeDialogs, profile: ProfileId): void {
  const current = () => {
    const { state } = syncStore;
    return (
      music.on &&
      state.session.kind === 'signed-in' &&
      state.session.profile.id === profile &&
      state.firstSignInOffer !== null
    );
  };
  void dialogs.addQuestion(
    `first-sign-in:${profile}`,
    async (ask, gone) => {
      const { engine } = syncStore;
      if (engine === null) return 'withdrawn';
      const left = () => gone() || !stillFor(engine, profile);
      for (;;) {
        const offer = syncStore.state.firstSignInOffer;
        if (offer === null || left()) return 'withdrawn';
        const numbers = new Intl.NumberFormat(language());
        const count = offer.songs.length;
        const number = numbers.format(count);
        const asked = await ask(
          t('places:offer_question', { count, number }),
          [
            // The main answer is the one that can be given: "Move all" where they all fit, and
            // "Choose songs…" where they do not, as "Move all" is then disabled.
            {
              value: 'all',
              text: t('places:offer_move_all', { count, number }),
              tone: offer.allFit ? 'main' : undefined,
              disabled: !offer.allFit,
              description: offer.allFit
                ? undefined
                : t('places:offer_room', { room: numbers.format(offer.room) }),
            },
            {
              value: 'choose',
              text: t('places:offer_choose'),
              tone: offer.allFit ? undefined : 'main',
            },
            {
              value: 'later',
              text: t('places:offer_later'),
              tone: 'quiet',
              description: t('places:offer_later_text', { count }),
            },
          ],
          left,
          { cancellable: false }
        );
        if (asked === null || left()) return 'withdrawn';
        // The question cannot be closed without an answer; were it closed, it waits for the next
        // time the App opens.
        if (asked.answer === null) return 'closed';
        let moving: readonly string[] = [];
        if (asked.answer === 'all') moving = offer.songs;
        else if (asked.answer === 'choose') {
          const chosen = await chooseFor(engine, profile, offer.preselected, left);
          if (left()) return 'withdrawn';
          // Closing the list goes back to the question.
          if (chosen === null || chosen.length === 0) continue;
          moving = chosen;
        }
        let outcome: Awaited<ReturnType<SyncEngine['answerFirstSignInOffer']>>;
        try {
          outcome = await engine.answerFirstSignInOffer(moving, { account: profile });
        } catch (error) {
          console.error('music: the first sign-in offer failed', error);
          logger.error(t('places:move_failed'), 8000);
          return 'closed';
        }
        switch (outcome.kind) {
          case 'later':
          case 'answered':
            return 'closed';
          case 'no-room':
          case 'song-changed':
            // Not answered: asked again, as things are now.
            sayMovedSongs(outcome);
            continue;
          case 'account-changed':
          case 'not-signed-in':
            sayMovedSongs(outcome);
            return 'withdrawn';
          default:
            sayMovedSongs(outcome);
            return 'closed';
        }
      }
    },
    current
  );
}

/**
 * Says what became of a move of many songs to the Account, in one toast: how many moved, how many
 * wait to be saved, and how many could not be moved, each on a line of its own when not none.
 */
function sayMovedSongs(outcome: MoveOutcome): void {
  const numbers = new Intl.NumberFormat(language());
  switch (outcome.kind) {
    case 'not-signed-in':
      logger.error(musicText({ key: 'signed_out' }));
      return;
    case 'account-changed':
      logger.error(t('places:account_changed'), 8000);
      return;
    case 'song-changed':
    case 'choose-first':
      logger.warn(t('places:songs_changed'), 8000);
      return;
    case 'no-room':
      logger.error(noRoomText(outcome), 8000);
      return;
    case 'moved':
      break;
  }
  const { done, waiting, refused } = outcome;
  if (done.length + waiting.length + refused.length === 0) {
    logger.warn(t('places:songs_changed'), 8000);
    return;
  }
  const lines: string[] = [];
  if (done.length > 0) lines.push(t('places:moved_many', { number: numbers.format(done.length) }));
  if (waiting.length > 0)
    lines.push(t('places:waiting_count', { number: numbers.format(waiting.length) }));
  if (refused.length > 0) {
    lines.push(t('places:not_moved_count', { number: numbers.format(refused.length) }));
    const { allowance } = syncStore.state;
    if (allowance !== null && refused.some((song) => song.refusal.code === 'ALLOWANCE_FULL'))
      lines.push(allowanceFullText(allowance));
  }
  const text = lines.join('\n');
  if (refused.length > 0) logger.error(text, 8000);
  else if (waiting.length > 0) logger.warn(text, 8000);
  else logger.success(text);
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
    const chosen = await chooseFor(engine, profile, [], () => false);
    if (chosen === null || chosen.length === 0) return;
    sayMovedSongs(await engine.moveToAccount(chosen, { account: profile }));
  } catch (error) {
    console.error('music: moving songs failed', error);
    logger.error(t('places:move_failed'), 8000);
  } finally {
    moveList.busy = false;
  }
}
