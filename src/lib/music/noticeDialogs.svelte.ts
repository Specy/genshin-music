/**
 * The dialogs the App shows on its own once it opens (the interface study, 3.12): the service's
 * notices and the word that an Account is refused, and the offer at the first sign-in on a device
 * that has songs (3.3), which asks rather than tells (addQuestion). Each waits its turn, one at a time, after the
 * App's own welcome and update prompts: none shows on the visit that still has the welcome to read,
 * none before the App has been open a few seconds (the update question comes in that time), and
 * none while another question is open. One that is showing steps aside when another question
 * opens, and comes back after it; one whose Account has gone, or whose switch went off, goes away
 * unshown. A dialog counts as done only when the person closes it; one not closed comes back the
 * next time the App opens.
 */
import { APP_NAME } from '$core/legacyConfig';
import { t } from '$i18n/binding.svelte';
import {
  asyncPromptStore,
  asyncSelect,
  type AsyncSelectOption,
} from '$stores/AsyncPromptStore.svelte';

/** How long after the App opens the first dialog may show. */
export const SETTLE_MS = 5000;
/** How often an open question is looked at again. */
const LOOK_AGAIN_MS = 500;

/**
 * The App's own dialogs that are not its shared questions but take their turn with them: a report
 * (report.svelte.ts), the list for moving songs (moveSongs.svelte.ts) and the choice of a version
 * (versions.svelte.ts). While one is open, it counts as a question open, so that no dialog of the
 * queue opens over it, and one showing steps aside until it closes.
 */
class OwnDialogs {
  open = $state(0);
}

const ownDialogs = new OwnDialogs();

/** Takes a turn for one of the App's own dialogs as it opens; the answer gives it back as it closes. */
export function holdDialogs(): () => void {
  ownDialogs.open += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    ownDialogs.open -= 1;
  };
}

/**
 * Waits its turn for one of the App's own dialogs that opens on its own rather than at a press (the
 * choice of a version): while another of them is open (a report, the list for moving songs, another
 * choice), it waits, as the dialogs of the queue below do, and then takes its turn as holdDialogs
 * does. Answers what gives the turn back, or null once `gone` turned true, with no turn taken.
 */
export async function dialogTurn(
  gone: () => boolean,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
): Promise<(() => void) | null> {
  while (!gone() && ownDialogs.open > 0) await sleep(LOOK_AGAIN_MS);
  return gone() ? null : holdDialogs();
}

/** How a dialog ended: the person closed it, or it stepped aside before they did. */
export type DialogEnd = 'closed' | 'withdrawn';

/**
 * Asks `question` with `options` until the person answers, or until another question opens or
 * `gone` turns true, which withdraw it: null then. An answer of null is the person's closing it.
 */
export type DialogAsk = <T>(
  question: string,
  options: AsyncSelectOption<T>[],
  gone: () => boolean,
  choices?: { readonly cancellable?: boolean; readonly focus?: T }
) => Promise<{ readonly answer: T | null } | null>;

export interface DialogParts {
  /** Milliseconds since the App opened. */
  readonly sinceOpen: () => number;
  readonly sleep: (ms: number) => Promise<void>;
  /** Whether the person has been through the App's welcome. */
  readonly welcomed: () => boolean;
  /** Whether a question of the App's is open. */
  readonly questionOpen: () => boolean;
  /**
   * Shows a dialog until the person closes it, or until another question opens or `gone` turns
   * true, which withdraw it.
   */
  readonly show: (text: string, gone: () => boolean) => Promise<DialogEnd>;
  /** A question of the App's own that waits its turn as the dialogs do (addQuestion). */
  readonly ask: DialogAsk;
}

/** The App's own select dialog, withdrawn when another question opens over it or `gone` turns true. */
const askWithSelect: DialogAsk = (question, options, gone, choices = {}) => {
  let withdrawn = false;
  const answer = asyncSelect(
    question,
    options,
    choices.cancellable ?? true,
    'focus' in choices ? { focus: choices.focus } : {}
  );
  const ours = asyncPromptStore.selectState.deferred;
  // Reactive, so that the dialog steps aside as soon as another question opens over it.
  const stopWatching = $effect.root(() => {
    $effect(() => {
      const other =
        asyncPromptStore.confirmState.deferred !== null ||
        asyncPromptStore.promptState.deferred !== null ||
        ownDialogs.open > 0;
      if (!(other || gone()) || asyncPromptStore.selectState.deferred !== ours) return;
      withdrawn = true;
      asyncPromptStore.answerSelect(null);
    });
  });
  return answer.then((value) => {
    stopWatching();
    // Another select put in its place answers this one too: then a question is still open.
    // The person's own answers (a button, Escape, a click beside it) leave none.
    const replaced = asyncPromptStore.selectState.deferred !== null;
    return withdrawn || replaced ? null : { answer: value };
  });
};

/** The dialogs as the App shows them: its own select dialog, with OK. */
export const BROWSER_DIALOGS: DialogParts = {
  sinceOpen: () => performance.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  welcomed: () => localStorage.getItem(APP_NAME + '_Visited') !== null,
  questionOpen: () =>
    asyncPromptStore.confirmState.deferred !== null ||
    asyncPromptStore.promptState.deferred !== null ||
    asyncPromptStore.selectState.deferred !== null ||
    ownDialogs.open > 0,
  async show(text, gone) {
    const answer = await askWithSelect(text, [{ value: 'ok', text: t('common:ok') }], gone, {
      focus: 'ok',
    });
    return answer === null ? 'withdrawn' : 'closed';
  },
  ask: askWithSelect,
};

export class NoticeDialogs {
  private turn: Promise<void> = Promise.resolve();
  private readonly parts: DialogParts;
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping of the queue, never shown
  private readonly added = new Set<string>();
  /** Reactive, so that a dialog showing steps aside as soon as the queue stops. */
  private stopped = $state(false);

  constructor(parts: DialogParts = BROWSER_DIALOGS) {
    this.parts = parts;
  }

  /**
   * Shows `text` in its turn while `current` holds, then calls `shown` once the person closed it;
   * a dialog the welcome holds back is not shown. A dialog under a `key` already added in this
   * page load is not added again, unless it went away because it was no longer `current`.
   */
  add(
    key: string,
    text: () => string,
    shown: () => unknown,
    current: () => boolean = () => true
  ): Promise<void> {
    return this.addQuestion(
      key,
      async (_ask, gone) => {
        const end = await this.parts.show(text(), gone);
        if (end === 'closed') await shown();
        return end;
      },
      current
    );
  }

  /**
   * As add, for a dialog that asks: `run` asks with `ask`, does what the answer says, and ends
   * 'closed' once the person answered, or 'withdrawn' when the question stepped aside, which
   * brings it back in its turn. `gone` is true once the dialog is no longer `current`.
   */
  addQuestion(
    key: string,
    run: (ask: DialogAsk, gone: () => boolean) => Promise<DialogEnd>,
    current: () => boolean = () => true
  ): Promise<void> {
    if (this.added.has(key)) return this.turn;
    this.added.add(key);
    this.turn = this.turn
      .then(async () => {
        const { parts } = this;
        if (!parts.welcomed()) return;
        const early = SETTLE_MS - parts.sinceOpen();
        if (early > 0) await parts.sleep(early);
        const live = () => !this.stopped && current();
        for (;;) {
          while (live() && parts.questionOpen()) await parts.sleep(LOOK_AGAIN_MS);
          if (!live()) {
            this.added.delete(key);
            return;
          }
          if ((await run(parts.ask, () => !live())) === 'closed') return;
        }
      })
      .catch((error: unknown) => console.error('music: a dialog failed', error));
    return this.turn;
  }

  /** Ends the queue, as the part that placed it goes: a dialog showing steps aside, none follows. */
  stop(): void {
    this.stopped = true;
  }
}
