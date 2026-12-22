/**
 * What the App says once the music App Service answers that it no longer serves this build
 * (APP_OUT_OF_DATE): one dialog, in the App's own question, which offers the update. It waits its turn
 * as the App's other dialogs do (noticeDialogs.svelte.ts), and is asked once in a page load, however
 * many calls end so. The App itself goes on: the songs, the players and the Composer need no service.
 *
 * Pressing Update can bring the same build again, while the newer one has not reached this person: the
 * build that was tried is remembered, and the dialog is not shown to it again, so that it never leads
 * to itself. What was asked of the service still says why it did not go (messages.ts, places.ts), and
 * the App's usual prompt for a new version comes once there is one.
 */
import { APP_NAME } from '$core/legacyConfig';
import { BUILD_NUMBER } from '$lib/telemetry/config';
import { updateApp as updateToNewest, type AppUpdateOutcome } from '$lib/appUpdate';
import { t } from '$i18n/binding.svelte';
import { logger } from '$stores/LoggerStore.svelte';
import { askWithSelect, BROWSER_DIALOGS, NoticeDialogs } from './noticeDialogs.svelte';

/** Where the build whose update was tried is kept, on this device. */
export const TRIED_KEY = APP_NAME + '_out_of_date_tried';

function triedBuild(): string | null {
  try {
    return localStorage.getItem(TRIED_KEY);
  } catch {
    return null;
  }
}

function rememberTried(build: string | null): void {
  try {
    if (build === null) localStorage.removeItem(TRIED_KEY);
    else localStorage.setItem(TRIED_KEY, build);
  } catch {
    // Without storage the dialog comes back after an update that brought nothing: only once a load,
    // and it can be closed.
  }
}

/** What says that this build is out of date: `say` for each answer that said so. */
export class OutOfDate {
  readonly #updateApp: () => Promise<AppUpdateOutcome>;
  readonly #build: string;
  readonly #dialogs: NoticeDialogs;

  constructor(
    updateApp: () => Promise<AppUpdateOutcome> = updateToNewest,
    build = BUILD_NUMBER,
    parts = BROWSER_DIALOGS
  ) {
    this.#updateApp = updateApp;
    this.#build = build;
    this.#dialogs = new NoticeDialogs({ ...parts, show: (text, gone) => this.#ask(text, gone) });
  }

  say = (): Promise<void> => {
    if (triedBuild() === this.#build) return Promise.resolve();
    return this.#dialogs.add(
      'out-of-date',
      () => t('music:app_out_of_date'),
      () => undefined
    );
  };

  async #ask(text: string, gone: () => boolean): Promise<'closed' | 'withdrawn'> {
    for (let question = text; ; question = t('storage:update_offline')) {
      const asked = await askWithSelect(
        question,
        [
          { value: 'update', text: t('storage:update'), tone: 'main' },
          { value: 'later', text: t('listen:not_now'), tone: 'quiet' },
        ],
        gone,
        { focus: 'update' }
      );
      if (asked === null) return 'withdrawn';
      if (asked.answer !== 'update') return 'closed';
      // Before the update: the reload can begin before its answer reaches this page.
      rememberTried(this.#build);
      logger.info(t('storage:updating'));
      if ((await this.#updateApp()) === 'reloading') return 'closed';
      rememberTried(null);
    }
  }
}

const outOfDate = new OutOfDate();

/** The service answered that it no longer serves this build: says so, once in a page load. */
export function sayOutOfDate(): void {
  void outOfDate.say();
}
