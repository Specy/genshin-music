/**
 * The check that lets a reader with no sign-in have a Reader Pass [0042]: Cloudflare Turnstile on the
 * library's pages, in managed mode with the interaction-only appearance (most people see nothing, a
 * doubtful one a checkbox), given the action the service checks the token for; or, with no site key
 * configured (READER_CHECK_SITE_KEY) and in the demo, a stand-in whose tokens name their verdict, as
 * the music service's local configuration takes them. Turnstile's script is loaded only when the
 * check first runs, in a build with the music switch on and a site key (ReaderCheck.svelte): as a
 * page shows a song the person could play, or as a file is first read where none shows, and a
 * check that cannot load or errors (mainland China) does not block: the read goes with no pass. One
 * that hangs is stopped by the keeper's budget (CHECK_BUDGET_MS, ./readerPass.ts), unless Turnstile
 * shows its checkbox, which a person takes the time to press.
 */
import { READER_PASS_CHECK_ACTION } from '../contract';
import type { CheckRun, CheckWatch, HumanCheck } from './readerPass';
import type { StandInVerdict } from '../demoChoice';

/** The stand-in's tokens, each naming its verdict; the service takes any other as failed. */
export const STAND_IN_CHECK_TOKENS = {
  passed: 'stand-in-check-passed',
  failed: 'stand-in-check-failed',
  unavailable: 'stand-in-check-unavailable',
} as const;

const UNAVAILABLE: CheckRun = { kind: 'unavailable' };

/** The stand-in check, at once. */
export function standInCheck(verdict: StandInVerdict): HumanCheck {
  return {
    run: async () =>
      verdict === 'cannot-load'
        ? UNAVAILABLE
        : { kind: 'token', token: STAND_IN_CHECK_TOKENS[verdict] },
  };
}

/** Turnstile's script, rendered explicitly by the page. */
export const TURNSTILE_SCRIPT =
  'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
/** How long the script may take to load before the check counts as one that cannot. */
export const TURNSTILE_LOAD_MS = 15_000;
/** How long a check that shows its checkbox may take, the pressing included, before the read goes without it. */
export const TURNSTILE_RUN_MS = 2 * 60_000;

/** What of Turnstile's API the page uses. */
export interface TurnstileApi {
  render(container: HTMLElement, options: TurnstileOptions): string | null | undefined;
  remove(widget: string): void;
}

export interface TurnstileOptions {
  readonly sitekey: string;
  readonly action: string;
  readonly appearance: 'interaction-only';
  readonly language: 'auto';
  readonly callback: (token: string) => void;
  readonly 'error-callback': () => boolean;
  readonly 'expired-callback': () => void;
  readonly 'timeout-callback': () => void;
  readonly 'unsupported-callback': () => void;
  readonly 'before-interactive-callback': () => void;
}

/** Where Turnstile lives in the page: its script's global, and the document to add the script to. */
export interface TurnstilePlace {
  readonly api: () => TurnstileApi | null;
  readonly document: Document;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const browserPlace = (): TurnstilePlace => ({ api: () => window.turnstile ?? null, document });

let loading: Promise<TurnstileApi | null> | null = null;

/** Turnstile's API, its script loaded once for the page; null when it cannot load. */
export function loadTurnstile(
  place: TurnstilePlace = browserPlace()
): Promise<TurnstileApi | null> {
  const ready = place.api();
  if (ready !== null) return Promise.resolve(ready);
  loading ??= new Promise<TurnstileApi | null>((resolve) => {
    const script = place.document.createElement('script');
    script.src = TURNSTILE_SCRIPT;
    script.async = true;
    const timer = setTimeout(() => resolve(null), TURNSTILE_LOAD_MS);
    script.addEventListener('load', () => {
      clearTimeout(timer);
      resolve(place.api());
    });
    script.addEventListener('error', () => {
      clearTimeout(timer);
      resolve(null);
    });
    place.document.head.append(script);
  }).then((api) => {
    // One that could not load is tried again on the next library page.
    if (api === null) loading = null;
    return api;
  });
  return loading;
}

/**
 * Turnstile in `container`, a widget rendered for each run, since a token is for one use: answers
 * its token, or nothing when it cannot load, errors, takes too long or is stopped (CheckWatch.signal);
 * says when it shows its checkbox (CheckWatch.asking). `close` takes the widget away, and a run under
 * way with it answers nothing at once: a checkbox no longer there is never waited for.
 */
export function turnstileCheck(
  container: HTMLElement,
  siteKey: string,
  place: TurnstilePlace = browserPlace()
): HumanCheck & { close(): void } {
  let widget: string | null = null;
  let api: TurnstileApi | null = null;
  /** Ends the run under way, answering nothing. */
  let endRun: (() => void) | null = null;
  const close = () => {
    if (api !== null && widget !== null) api.remove(widget);
    widget = null;
    const end = endRun;
    endRun = null;
    end?.();
  };
  return {
    close,
    async run(watch: CheckWatch) {
      const loaded = await loadTurnstile(place);
      if (loaded === null || watch.signal.aborted) return UNAVAILABLE;
      api = loaded;
      const turnstile = loaded;
      close();
      return new Promise<CheckRun>((resolve) => {
        let settled = false;
        const stopped = () => {
          close();
          done(UNAVAILABLE);
        };
        const done = (run: CheckRun) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          watch.signal.removeEventListener('abort', stopped);
          if (endRun === ended) endRun = null;
          resolve(run);
        };
        const ended = () => done(UNAVAILABLE);
        endRun = ended;
        const timer = setTimeout(() => done(UNAVAILABLE), TURNSTILE_RUN_MS);
        watch.signal.addEventListener('abort', stopped);
        try {
          widget =
            turnstile.render(container, {
              sitekey: siteKey,
              action: READER_PASS_CHECK_ACTION,
              appearance: 'interaction-only',
              language: 'auto',
              callback: (token) => done({ kind: 'token', token }),
              // Handled here: Turnstile then says nothing in the console of its own.
              'error-callback': () => {
                done(UNAVAILABLE);
                return true;
              },
              'expired-callback': () => done(UNAVAILABLE),
              'timeout-callback': () => done(UNAVAILABLE),
              'unsupported-callback': () => done(UNAVAILABLE),
              'before-interactive-callback': () => watch.asking(),
            }) ?? null;
        } catch (error) {
          console.warn('library: the check did not render', error);
          done(UNAVAILABLE);
        }
      });
    },
  };
}
