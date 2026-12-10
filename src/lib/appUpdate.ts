// Brings this tab to the newest build the server has, for a tab that must not stay on its own
// build: one that a newer build has locked out of the songs' database (plan: docs/superpowers/
// plans/2026-12-09-local-song-storage-implementation.md, task 1.8).
//
// A reload alone is not enough: a waiting worker takes over only when a page tells it to
// (`skipWaiting: false` in src/service-worker.ts), so the old worker would go on serving whenever
// the network does not answer. This asks the registration for the newest worker, lets it take over
// with the SKIP_WAITING message the worker already listens for, and reloads once it has.
//
// It shows nothing: it answers what it did, and the caller says it. Every wait has an end, so the
// caller always gets an answer or a reload.

/** What updateApp did. */
export type AppUpdateOutcome =
  /** The page is reloading, onto the newest build the browser could reach. */
  | 'reloading'
  /**
   * The newest build could not be fetched and none was waiting already: `update()` failed or did
   * not finish, or the new worker did not finish installing in time. Nothing changed; the player
   * can try again once connected.
   */
  | 'offline';

/** What updateApp reads of a service worker. */
export type UpdateWorker = {
  readonly state: string;
  postMessage(message: unknown): void;
  addEventListener(type: 'statechange', listener: () => void): void;
  removeEventListener(type: 'statechange', listener: () => void): void;
};

/** What updateApp reads of a service worker registration. */
export type UpdateRegistration = {
  readonly installing: UpdateWorker | null;
  readonly waiting: UpdateWorker | null;
  update(): Promise<unknown>;
};

/** What updateApp reads of `navigator.serviceWorker`. */
export type UpdateContainer = {
  readonly controller: UpdateWorker | null;
  getRegistration(): Promise<UpdateRegistration | undefined>;
  addEventListener(type: 'controllerchange', listener: () => void): void;
  removeEventListener(type: 'controllerchange', listener: () => void): void;
};

/** Everything updateApp touches, so that it can run without a browser. */
export type AppUpdateEnvironment = {
  /** `navigator.serviceWorker`; undefined where the browser has none (or not here: an insecure page). */
  readonly serviceWorker: UpdateContainer | undefined;
  reload(): void;
  setTimeout(run: () => void, ms: number): unknown;
  clearTimeout(timer: unknown): void;
};

/** After this, the page reloads even if the controller has not changed. */
export const TAKE_OVER_LIMIT_MS = 5_000;
/** How long `update()` (one fetch of the worker's script) may take before the network counts as gone. */
export const UPDATE_CHECK_LIMIT_MS = 30_000;
/** How long a new worker may take to install; its install keeps the Song Library's files. */
export const INSTALL_LIMIT_MS = 60_000;
/**
 * How long a call made after a reload began shares that reload instead of starting another. Long
 * enough for the page to unload; short enough that a reload the page refused (a "leave this page?"
 * the player said no to) can be tried again.
 */
export const RELOAD_SHARED_MS = 10_000;
/** More rounds than this of "a newer worker is installing" and the page reloads as it is. */
const MAX_INSTALL_ROUNDS = 3;

const browser: AppUpdateEnvironment = {
  get serviceWorker() {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return undefined;
    return navigator.serviceWorker ?? undefined;
  },
  reload: () => window.location.reload(),
  setTimeout: (run, ms) => window.setTimeout(run, ms),
  clearTimeout: (timer) => window.clearTimeout(timer as number),
};

/** The run in progress for an environment: a second call while it runs gets the same answer. */
const running = new WeakMap<AppUpdateEnvironment, Promise<AppUpdateOutcome>>();

/**
 * Reloads this tab onto the newest build, letting a newer service worker take over first.
 *
 * 1. With no service worker support, or no registration for this page, reloads: no worker
 *    serves this page, so the reload reaches the network.
 * 2. Asks the registration to check for a newer worker. If that fails, answers 'offline', unless
 *    a worker from an earlier visit is already waiting: that one can take over with no network.
 * 3. While a new worker installs, waits for it to finish.
 * 4. With a worker waiting, listens for the controller to change, then tells the worker to take
 *    over, and reloads when the controller changes, when the worker is active, or after
 *    TAKE_OVER_LIMIT_MS, whichever comes first.
 * 5. With none waiting or installing, the newest worker already serves this page: reloads.
 *
 * Calls made while one runs share its answer, so nothing is posted or reloaded twice.
 */
export function updateApp(environment: AppUpdateEnvironment = browser): Promise<AppUpdateOutcome> {
  const current = running.get(environment);
  if (current) return current;
  const run = updateOnce(environment).then((outcome) => {
    if (outcome === 'reloading') {
      environment.setTimeout(() => forget(environment, run), RELOAD_SHARED_MS);
    } else {
      forget(environment, run);
    }
    return outcome;
  });
  running.set(environment, run);
  return run;
}

function forget(environment: AppUpdateEnvironment, run: Promise<AppUpdateOutcome>): void {
  if (running.get(environment) === run) running.delete(environment);
}

async function updateOnce(environment: AppUpdateEnvironment): Promise<AppUpdateOutcome> {
  const reload = (): AppUpdateOutcome => {
    environment.reload();
    return 'reloading';
  };
  const container = environment.serviceWorker;
  if (!container) return reload();

  let registration: UpdateRegistration | undefined;
  try {
    registration = await within(environment, container.getRegistration(), UPDATE_CHECK_LIMIT_MS);
  } catch {
    // A browser that refuses service workers here (a private window, say) serves the page itself.
    return reload();
  }
  if (!registration) return reload();

  try {
    await within(environment, registration.update(), UPDATE_CHECK_LIMIT_MS);
  } catch {
    // Without the network there is still a newer build to reach when a worker finished installing
    // on an earlier visit: it has its files, and only waits to be told.
    if (!registration.waiting) return 'offline';
  }

  // A worker that ends up redundant (its install failed, or a newer one replaced it) leaves the
  // registration to be read again; the rounds end in a reload all the same.
  for (let round = 0; round < MAX_INSTALL_ROUNDS; round++) {
    const installing = registration.installing;
    if (installing) {
      if (!(await installed(environment, installing))) return 'offline';
      continue;
    }
    const waiting = registration.waiting;
    if (waiting) {
      await takeOver(environment, container, waiting);
      return reload();
    }
    break;
  }
  return reload();
}

/** True once `worker` has left 'installing' (for any state), false when INSTALL_LIMIT_MS passed first. */
function installed(environment: AppUpdateEnvironment, worker: UpdateWorker): Promise<boolean> {
  return new Promise((resolve) => {
    const onState = () => {
      if (worker.state === 'installing') return;
      finish(true);
    };
    const timer = environment.setTimeout(() => finish(false), INSTALL_LIMIT_MS);
    const finish = (done: boolean) => {
      environment.clearTimeout(timer);
      worker.removeEventListener('statechange', onState);
      resolve(done);
    };
    worker.addEventListener('statechange', onState);
    onState();
  });
}

/**
 * Lets the waiting `worker` take over, and settles when it has (the controller changed, or the
 * worker is active or gone) or after TAKE_OVER_LIMIT_MS. The listeners are attached before the
 * message is posted: the change can come before `postMessage` returns to this task.
 */
function takeOver(
  environment: AppUpdateEnvironment,
  container: UpdateContainer,
  worker: UpdateWorker
): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      environment.clearTimeout(timer);
      container.removeEventListener('controllerchange', finish);
      worker.removeEventListener('statechange', onState);
      resolve();
    };
    // Past 'installed', the worker took over by itself (another tab told it to) and the
    // controllerchange may have fired already; a page with no controller (a hard reload) may
    // never see one. Once the worker is activating, a reload is served by it.
    const onState = () => {
      if (worker.state !== 'installing' && worker.state !== 'installed') finish();
    };
    const timer = environment.setTimeout(finish, TAKE_OVER_LIMIT_MS);
    container.addEventListener('controllerchange', finish);
    worker.addEventListener('statechange', onState);
    onState();
    if (settled || container.controller === worker) return finish();
    try {
      // The message src/service-worker.ts listens for; the update prompt posts the same one.
      worker.postMessage({ type: 'SKIP_WAITING' });
    } catch {
      finish();
    }
  });
}

/** `promise`, or a rejection once `ms` have passed. */
function within<T>(environment: AppUpdateEnvironment, promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = environment.setTimeout(() => reject(new Error(`no answer within ${ms} ms`)), ms);
    promise.then(
      (value) => {
        environment.clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        environment.clearTimeout(timer);
        reject(error);
      }
    );
  });
}
