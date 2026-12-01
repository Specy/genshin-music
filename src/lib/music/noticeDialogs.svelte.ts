/**
 * The dialogs the App shows on its own once it opens (the interface study, 3.12): the service's
 * notices and the word that an Account is refused. Each waits its turn, one at a time, after the
 * App's own welcome and update prompts: none shows on the visit that still has the welcome to read,
 * none before the App has been open a few seconds (the update question comes in that time), and
 * none while another question is open. One that is showing steps aside when another question
 * opens, and comes back after it; one whose Account has gone, or whose switch went off, goes away
 * unshown. A dialog counts as done only when the person closes it; one not closed comes back the
 * next time the App opens.
 */
import { APP_NAME } from '$core/legacyConfig';
import { t } from '$i18n/binding.svelte';
import { asyncPromptStore, asyncSelect } from '$stores/AsyncPromptStore.svelte';

/** How long after the App opens the first dialog may show. */
export const SETTLE_MS = 5000;
/** How often an open question is looked at again. */
const LOOK_AGAIN_MS = 500;

/** How a dialog ended: the person closed it, or it stepped aside before they did. */
export type DialogEnd = 'closed' | 'withdrawn';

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
}

/** The dialogs as the App shows them: its own select dialog, with OK. */
export const BROWSER_DIALOGS: DialogParts = {
  sinceOpen: () => performance.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  welcomed: () => localStorage.getItem(APP_NAME + '_Visited') !== null,
  questionOpen: () =>
    asyncPromptStore.confirmState.deferred !== null ||
    asyncPromptStore.promptState.deferred !== null ||
    asyncPromptStore.selectState.deferred !== null,
  show(text, gone) {
    let withdrawn = false;
    const answer = asyncSelect(text, [{ value: 'ok', text: t('common:ok') }], true, {
      focus: 'ok',
    });
    const ours = asyncPromptStore.selectState.deferred;
    // Reactive, so that the dialog steps aside as soon as another question opens over it.
    const stopWatching = $effect.root(() => {
      $effect(() => {
        const other =
          asyncPromptStore.confirmState.deferred !== null ||
          asyncPromptStore.promptState.deferred !== null;
        if (!(other || gone()) || asyncPromptStore.selectState.deferred !== ours) return;
        withdrawn = true;
        asyncPromptStore.answerSelect(null);
      });
    });
    return answer.then(() => {
      stopWatching();
      // Another select put in its place answers this one too: then a question is still open.
      // The person's own answers (OK, Escape, a click beside it) leave none.
      const replaced = asyncPromptStore.selectState.deferred !== null;
      return withdrawn || replaced ? 'withdrawn' : 'closed';
    });
  },
};

export class NoticeDialogs {
  private turn: Promise<void> = Promise.resolve();
  private readonly parts: DialogParts;
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping of the queue, never shown
  private readonly added = new Set<string>();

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
    if (this.added.has(key)) return this.turn;
    this.added.add(key);
    this.turn = this.turn
      .then(async () => {
        const { parts } = this;
        if (!parts.welcomed()) return;
        const early = SETTLE_MS - parts.sinceOpen();
        if (early > 0) await parts.sleep(early);
        for (;;) {
          while (current() && parts.questionOpen()) await parts.sleep(LOOK_AGAIN_MS);
          if (!current()) {
            this.added.delete(key);
            return;
          }
          if ((await parts.show(text(), () => !current())) === 'closed') {
            await shown();
            return;
          }
        }
      })
      .catch((error: unknown) => console.error('music: a dialog failed', error));
    return this.turn;
  }
}
