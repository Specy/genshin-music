/**
 * The check that lets a reader with no sign-in have a Reader Pass [0042]: Cloudflare Turnstile on the
 * library's pages, in managed mode with the interaction-only appearance (most people see nothing, a
 * doubtful one a checkbox), given the action the service checks the token for; or, with no site key
 * configured (READER_CHECK_SITE_KEY) and in the demo, a stand-in whose tokens name their verdict, as
 * the music service's local configuration takes them. Turnstile's script is loaded only when the
 * check first runs, in a build with the music switch on and a site key (ReaderCheck.svelte): as a
 * page shows a song the person could play, or as a file is first read where none shows. One that
 * hangs is stopped by the keeper's budget (CHECK_BUDGET_MS, ./readerPass.ts), unless Turnstile shows
 * its checkbox, which a person takes the time to press.
 *
 * Where Turnstile cannot load (mainland China), the device works out a challenge of proof of work
 * instead [0046] (workCheck), in Web Workers, for a pass that reads fewer songs: the checks are
 * tried in the order the service named (fallbackCheck), Turnstile first when it named none, and
 * once Turnstile could not load, the work goes first for the rest of the page's life. The reader
 * sees nothing of it. A check that cannot run at all does not block: the read goes with no pass.
 */
import { readerProofToken, type ReaderProofSolution } from '@specy/specy-client/music/proof';
import { READER_PASS_CHECK_ACTION, type ReaderChallenge, type ReaderCheck } from '../contract';
import type { MusicAppService } from '../service';
import type { CheckRun, CheckWatch, HumanCheck } from './readerPass';
import type { ProofRequest } from './proofWork';
import { proofAnswerOf } from './proofWork';
import type { StandInVerdict } from '../demoChoice';

/** The stand-in's tokens, each naming its verdict; the service takes any other as failed. */
export const STAND_IN_CHECK_TOKENS = {
  passed: 'stand-in-check-passed',
  failed: 'stand-in-check-failed',
  unavailable: 'stand-in-check-unavailable',
} as const;

const UNAVAILABLE: CheckRun = { kind: 'unavailable' };

/** The stand-in check, at once: one that cannot load (or where nothing loads) answers nothing. */
export function standInCheck(verdict: StandInVerdict): HumanCheck {
  return {
    run: async () =>
      verdict === 'cannot-load' || verdict === 'nothing-loads'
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

// ---- proof of work [0046] ----

/** How many Web Workers share a challenge at most. */
export const WORKERS_MAX = 4;
/** How many share it where the browser does not say how many cores the device has. */
const WORKERS_UNSAID = 2;
/** How long the work may take, including asking for its challenge and solving it. */
export const WORK_MS = 20_000;
/**
 * How long Turnstile has, when the work follows it, to give its token or show its checkbox before
 * the work runs in its place; it may hang rather than fail where it cannot load.
 */
export const TURNSTILE_FIRST_MS = 4_000;
/** What each check after the first is given of the keeper's budget, as the first was (CHECK_BUDGET_MS). */
export const NEXT_CHECK_MS = 5_000;

/** How many Web Workers share the work on a device with `cores`: one each, at most WORKERS_MAX. */
export function workersFor(cores: number | undefined): number {
  const said = cores !== undefined && Number.isInteger(cores) && cores > 0 ? cores : WORKERS_UNSAID;
  return Math.min(WORKERS_MAX, said);
}

/** What of a Web Worker of proof of work (./proof.worker.ts) the check uses. */
export interface ProofWorker {
  postMessage(message: ProofRequest): void;
  terminate(): void;
  addEventListener(type: 'message', listener: (event: MessageEvent<unknown>) => void): void;
  addEventListener(type: 'error', listener: () => void): void;
}

/** Where the work runs: how many cores the device says it has, and a new worker. */
export interface WorkPlace {
  readonly cores: () => number | undefined;
  readonly worker: (signal: AbortSignal) => Promise<ProofWorker | null>;
}

/** The browser's: the worker's script, of the App's own origin, loaded the first time one starts. */
const browserWork = (): WorkPlace => ({
  cores: () => navigator.hardwareConcurrency,
  worker: async (signal) => {
    const { default: ProofWorkerScript } = await import('./proof.worker?worker');
    return signal.aborted ? null : new ProofWorkerScript({ name: 'proof-of-work' });
  },
});

/** A challenge from the service; null when it offers none (WORK_NOT_OFFERED), is limited or does not answer. */
function challengeFrom(
  service: MusicAppService,
  signal: AbortSignal
): Promise<ReaderChallenge | null> {
  return new Promise((resolve) => {
    const stopped = () => resolve(null);
    async function ask() {
      try {
        const answer = await service.library.readerChallenge(signal);
        resolve(answer.ok ? answer.value.challenge : null);
      } catch (error) {
        if (!signal.aborted) console.warn('library: no challenge came', error);
        resolve(null);
      } finally {
        signal.removeEventListener('abort', stopped);
      }
    }
    signal.addEventListener('abort', stopped, { once: true });
    void ask();
  });
}

/** Stops a step when its caller stops; answers what removes that link when the step ends. */
function stopWith(signal: AbortSignal, step: AbortController): () => void {
  const stop = () => step.abort();
  signal.addEventListener('abort', stop, { once: true });
  return () => signal.removeEventListener('abort', stop);
}

/**
 * The first solution of `challenge` that one of the workers finds, each from its own counter, as many
 * apart as there are workers; null when none does or the signal stops the work.
 * Every worker is ended as soon as there is an answer.
 */
function solve(
  challenge: ReaderChallenge,
  place: WorkPlace,
  signal: AbortSignal
): Promise<ReaderProofSolution | null> {
  return new Promise((resolve) => {
    const count = workersFor(place.cores());
    const workers: ProofWorker[] = [];
    let left = count;
    let settled = false;
    const done = (solution: ReaderProofSolution | null) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', stopped);
      for (const worker of workers) end(worker);
      resolve(solution);
    };
    const stopped = () => done(null);
    /** One worker more has finished with no solution: with none left, the work has none. */
    const finished = () => {
      left -= 1;
      if (left === 0) done(null);
    };
    signal.addEventListener('abort', stopped);
    for (let start = 0; start < count; start++) {
      place.worker(signal).then(
        (worker) => {
          if (worker === null) {
            finished();
            return;
          }
          if (settled) {
            end(worker);
            return;
          }
          workers.push(worker);
          let over = false;
          worker.addEventListener('message', (event) => {
            const solution = proofAnswerOf(event.data);
            if (solution === undefined || over) return;
            over = true;
            if (solution === null) finished();
            else done(solution);
          });
          worker.addEventListener('error', () => {
            if (over) return;
            over = true;
            console.warn('library: a worker of the work failed');
            finished();
          });
          worker.postMessage({ kind: 'solve', challenge, start, step: count });
        },
        (error: unknown) => {
          console.warn('library: a worker of the work did not start', error);
          finished();
        }
      );
    }
  });
}

/** Tells a worker to stop and ends it. */
function end(worker: ProofWorker): void {
  worker.postMessage({ kind: 'stop' });
  worker.terminate();
}

/**
 * Proof of work [0046]: asks for a challenge and works it out in Web Workers under one deadline.
 * The work's deadline stops only this step, so the next check can still run.
 */
export function workCheck(place: WorkPlace = browserWork()): HumanCheck {
  return {
    async run(watch) {
      if (watch.signal.aborted) return UNAVAILABLE;
      watch.extend(null);
      const step = new AbortController();
      const signal = step.signal;
      const release = stopWith(watch.signal, step);
      const timer = setTimeout(() => {
        console.warn('library: the work took too long');
        step.abort();
      }, WORK_MS);
      try {
        const challenge = await challengeFrom(watch.service, signal);
        if (challenge === null || signal.aborted) return UNAVAILABLE;
        const solution = await solve(challenge, place, signal);
        if (solution === null || signal.aborted) return UNAVAILABLE;
        return { kind: 'token', token: readerProofToken(challenge, solution), by: 'work' };
      } finally {
        clearTimeout(timer);
        release();
      }
    },
  };
}

/** What the page remembers of the checks while it is open. */
export interface CheckMemory {
  /** Turnstile could not load here: the work goes first from now on. */
  turnstileGone: boolean;
}

const pageMemory: CheckMemory = { turnstileGone: false };

/** The checks to try, in order: as the service named them, Turnstile first when it named none. */
function orderOf(
  named: readonly ReaderCheck[] | null,
  memory: CheckMemory
): readonly ReaderCheck[] {
  const order: readonly ReaderCheck[] = named ?? ['turnstile', 'work'];
  return memory.turnstileGone && order.includes('work')
    ? ['work', ...order.filter((check) => check !== 'work')]
    : order;
}

/**
 * Turnstile, given TURNSTILE_FIRST_MS to give its token or show its checkbox, since the work follows
 * it: one that answers nothing without asking the person is remembered as one that cannot load here.
 */
function turnstileFirst(
  turnstile: HumanCheck,
  watch: CheckWatch,
  memory: CheckMemory
): Promise<CheckRun> {
  const stop = new AbortController();
  return new Promise<CheckRun>((resolve) => {
    let settled = false;
    let asked = false;
    const done = (run: CheckRun) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      watch.signal.removeEventListener('abort', stopped);
      if (run.kind === 'unavailable' && !asked && !watch.signal.aborted)
        memory.turnstileGone = true;
      resolve(run);
    };
    const stopped = () => {
      stop.abort();
      done(UNAVAILABLE);
    };
    const timer = setTimeout(stopped, TURNSTILE_FIRST_MS);
    watch.signal.addEventListener('abort', stopped);
    const failed = (error: unknown) => {
      console.warn('library: the check did not run', error);
      done(UNAVAILABLE);
    };
    try {
      turnstile
        .run({
          service: watch.service,
          checks: watch.checks,
          asking: () => {
            asked = true;
            clearTimeout(timer);
            watch.asking();
          },
          extend: watch.extend,
          signal: stop.signal,
        })
        .then(done, failed);
    } catch (error) {
      failed(error);
    }
  });
}

/**
 * The checks in turn [0046]: in the order the service named (CheckWatch.checks), Turnstile and then
 * the work when it named none, the work first once Turnstile could not load on this page. Turnstile
 * followed by the work has TURNSTILE_FIRST_MS; each check after the first has NEXT_CHECK_MS of the
 * keeper's budget anew. The first token is the answer; nothing when none gives one.
 */
export function fallbackCheck(
  turnstile: HumanCheck,
  work: HumanCheck,
  memory: CheckMemory = pageMemory
): HumanCheck {
  return {
    async run(watch) {
      const order = orderOf(watch.checks, memory);
      for (const [at, name] of order.entries()) {
        if (watch.signal.aborted) return UNAVAILABLE;
        if (at > 0) watch.extend(NEXT_CHECK_MS);
        const last = at === order.length - 1;
        const run =
          name === 'work'
            ? await work.run(watch)
            : last
              ? await turnstile.run(watch)
              : await turnstileFirst(turnstile, watch, memory);
        if (run.kind === 'token') return run;
      }
      return UNAVAILABLE;
    },
  };
}

/**
 * The check of a library page: Turnstile in `container` with the build's site key, or the stand-in
 * with none or in the demo (`demo`, its verdict), then the work; in the demo's `nothing-loads`,
 * nothing at all. `close` takes Turnstile's widget away and stops any work in progress.
 */
export function pageCheck(
  container: HTMLElement,
  siteKey: string,
  demo: StandInVerdict | null,
  work: HumanCheck = workCheck()
): HumanCheck & { close(): void } {
  if (demo === 'nothing-loads') return { ...standInCheck(demo), close() {} };
  const turnstile =
    siteKey === '' || demo !== null
      ? { ...standInCheck(demo ?? 'passed'), close() {} }
      : turnstileCheck(container, siteKey);
  const check = fallbackCheck(turnstile, work);
  const closed = new AbortController();
  return {
    async run(watch) {
      if (closed.signal.aborted || watch.signal.aborted) return UNAVAILABLE;
      const run = new AbortController();
      const releaseWatch = stopWith(watch.signal, run);
      const releasePage = stopWith(closed.signal, run);
      try {
        return await check.run({ ...watch, signal: run.signal });
      } finally {
        releaseWatch();
        releasePage();
      }
    },
    close() {
      closed.abort();
      turnstile.close();
    },
  };
}
