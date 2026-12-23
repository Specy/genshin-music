import { page } from '$app/state';
import { APP_NAME, APP_VERSION } from '$core/legacyConfig';
import {
  createErrorLog,
  localErrorStore,
  type CaptureOptions,
  type ErrorEntry,
  type ErrorLog,
  type ErrorStore,
  type RecentErrors,
} from '@specy/specy-client/errors';
import type { ReportCode } from '@specy/specy-client/events';
import { errorEvents } from '$lib/telemetry/errorReports';
import { BUILD_NUMBER } from '$lib/telemetry/config';
import { currentScreen } from '$lib/telemetry/screen';
import { moveOldLogs } from './oldErrorLogs';

/**
 * THE APP'S ERROR LOG (specy-services' error reports plan, piece 10; ADR-0022): a thin Svelte store
 * over `createErrorLog` of @specy/specy-client/errors, which does the work.
 *
 * - It hears the window's uncaught errors and unhandled rejections, and console.error outside
 *   localhost (on localhost the console stays the browser's own, for development).
 * - The App's own sources call `capture`: an error toast (LoggerStore.error) and a song sync could
 *   not save or a start that stalls (SyncStore), each with the i18n key of what the person was shown
 *   ($i18n/keyOf), never the text rendered from it.
 * - Each new error goes to the Collector as an Error Report once, at most five while the page stays
 *   loaded, and keeps its code, which the /error page and an error toast shown with it show.
 * - Every entry is cleaned as it is taken (no query, ID, email, file name, quoted text...), so what
 *   is kept on the device under STORE_KEY, the last 30 across reloads, is what could be sent: the
 *   feedback form sends `document()` with every message, unseen (specy-services decision 0067).
 */

/** Where the entries outlast a reload: an error often breaks the page, and it is reloaded before /error is opened. */
export const STORE_KEY = `${APP_NAME}_Recent_Errors`;
/** Where builds before Recent Errors kept their logs: moved once into STORE_KEY, then deleted (./oldErrorLogs.ts). */
export const OLD_STORE_KEY = `${APP_NAME}_Error_Logs`;

/** Where an error was caught, as the /error page says it: the App's word, or how it was caught. */
export type LogSource = string;

/** One entry as the /error page shows it. */
export type Log = {
  message: string;
  source: LogSource;
  /** The last time it came, ms since 1970, to the minute. */
  time: number;
  /** The route it happened on, cleaned: `/[shared=shared]/[id]`. */
  page: string;
  /** How many times it came. */
  count: number;
  /** The code of its Error Report, which the person can quote. */
  code?: string;
  /** The build that threw it; none for one kept from before builds were kept. */
  build?: string;
};

/** An entry's text: name and message, its stack, and its causes, as the /error page shows it. */
export function entryText(entry: ErrorEntry): string {
  const head = `${entry.name}: ${entry.message}`;
  // V8 starts a stack with the name and message; WebKit and Firefox give only the frames.
  const own =
    entry.stack === undefined
      ? head
      : entry.stack.startsWith(head)
        ? entry.stack
        : `${head}\n${entry.stack}`;
  const causes = (entry.causes ?? []).map((cause) => {
    const said = `Caused by: ${cause.name}: ${cause.message}`;
    return cause.stack === undefined ? said : `${said}\n${cause.stack}`;
  });
  return [own, ...causes].join('\n');
}

export function logOf(entry: ErrorEntry): Log {
  return {
    message: entryText(entry),
    source: entry.source ?? entry.kind,
    time: entry.lastAt,
    page: entry.page,
    count: entry.count,
    ...(entry.code === undefined ? {} : { code: entry.code }),
    ...(entry.build === undefined ? {} : { build: entry.build }),
  };
}

/** The route's pattern, such as `/[shared=shared]/[id]`, which names no song, link or person. */
function routeId(): string | null {
  try {
    return page.route.id ?? null;
  } catch {
    return null;
  }
}

class LogsStore {
  /** Every entry, cleaned, oldest first: what `document()` would send. */
  entries: readonly ErrorEntry[] = $state.raw([]);
  /** The entries as the /error page shows them. */
  logs: readonly Log[] = $derived(this.entries.map(logOf));
  #log: ErrorLog;
  #listeners = new Set<(code: ReportCode) => void>();

  constructor() {
    this.#log = this.#create();
  }

  #create(): ErrorLog {
    const browser = typeof window !== 'undefined' && typeof localStorage !== 'undefined';
    if (browser) moveOldLogs(localStorage, OLD_STORE_KEY, STORE_KEY);
    const kept = browser ? localErrorStore(STORE_KEY) : null;
    // Each change the error log saves is also what the page shows.
    const store: ErrorStore = {
      load: () => kept?.load() ?? null,
      save: (entries) => {
        kept?.save(entries);
        this.#show(entries);
      },
    };
    const log = createErrorLog({
      build: BUILD_NUMBER,
      events: errorEvents,
      store,
      route: routeId,
      screen: currentScreen,
      listen: {
        window: browser,
        console: browser && window.location.hostname !== 'localhost',
      },
    });
    log.onCode((code) => {
      for (const listener of this.#listeners) listener(code);
    });
    this.#show(log.entries());
    return log;
  }

  #show(entries: readonly ErrorEntry[]) {
    try {
      this.entries = entries;
    } catch {
      // Taken while Svelte computes a value, where state may not change: shown just after.
      queueMicrotask(() => (this.entries = this.#log.entries()));
    }
  }

  /**
   * Takes an error the App caught and gives its Error Report's code, or null. `report: false` for
   * what the App already showed the person (a toast, a song sync could not save): no crash, and
   * sending it would spend the few Error Reports a page has on what is expected.
   */
  capture(failure: unknown, options?: CaptureOptions): ReportCode | null {
    // Nothing is kept while the server renders a page: no person's errors are held there.
    if (typeof window === 'undefined') return null;
    return this.#log.capture(failure, options);
  }

  /** The Recent Errors a message sends, unseen; null with none. */
  document(): RecentErrors | null {
    return this.#log.document();
  }

  /** The code of the report sent in the last `withinMs`: for an error toast shown now. */
  recentCode(withinMs: number): ReportCode | null {
    return this.#log.recentCode(withinMs);
  }

  /** Calls `listener` with each new report's code; gives back what stops it. */
  onCode(listener: (code: ReportCode) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  clearLogs() {
    this.#log.clear();
  }

  /** Starts the error log again, as a page load would, with what the device keeps: for the tests. */
  restart() {
    this.#log.stop();
    this.#log = this.#create();
  }

  /** Everything a bug report needs, logs plus the environment they happened in. */
  getReport() {
    const standalone =
      typeof matchMedia !== 'undefined' &&
      ['standalone', 'fullscreen'].some((m) => matchMedia(`(display-mode: ${m})`).matches);
    return {
      app: APP_NAME,
      version: APP_VERSION,
      build: BUILD_NUMBER,
      date: new Date().toISOString(),
      userAgent: navigator.userAgent,
      language: navigator.language,
      standalone,
      screen: `${screen.width}x${screen.height}@${devicePixelRatio}`,
      logs: this.logs.map(({ message, source, time, page, count, code, build }) => ({
        time: new Date(time).toISOString(),
        page,
        source,
        count,
        ...(code !== undefined && { code }),
        ...(build !== undefined && { build }),
        message,
      })),
    };
  }
}
export const logsStore = new LogsStore();
