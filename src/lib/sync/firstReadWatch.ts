/**
 * Says what a start of sync waits on when it has not read the device's memory of sync after a
 * while. That read is the first thing a start does, of this device alone, and takes a moment; a
 * start whose read neither answers nor fails leaves the account row on "Loading…" and every editor
 * waiting to save a song (docs/bugs-backlog.md), and nothing else says why. It was seen on
 * a phone and not made to happen again, so the App says it itself the next time: what the memory
 * asked of the database and has no answer to, which of sync's locks are held (the start holds none
 * yet, so one held is another copy of the App at work), and whether the page is shown. Only said
 * here: whether the start waits on is SyncStore's to decide, which hears it.
 */

/** A read that takes this long is no longer only slow. */
export const FIRST_READ_SLOW_MS = 10_000;
/**
 * Said once more past the minute after which a browser drops a write that its page left
 * unfinished (Chromium, measured): a read still waiting then waits on something else.
 */
export const FIRST_READ_STUCK_MS = 75_000;

export interface FirstReadWatchParts {
  /** Whether the start has read the device's memory (SyncEngine.stateRead). */
  readonly read: () => boolean;
  /** What the memory waits on now (indexedDbMemory's waiting). */
  readonly waiting: () => readonly string[];
  /** The names of sync's locks between the tabs (SyncStore). */
  readonly lockNames: readonly string[];
  /** Takes a line; `stalled` false for the one that says the read came after all. */
  readonly say: (line: string, stalled: boolean) => void;
  /** The browser's locks; with none (an older browser, the tests), the line says so. */
  readonly locks?: Pick<LockManager, 'query'>;
  /** Whether the page is shown; the document's own when left out. */
  readonly page?: () => string;
  readonly now?: () => number;
  /** Runs `run` after `ms`; the answer cancels it. setTimeout when left out. */
  readonly after?: (ms: number, run: () => void) => () => void;
}

export interface FirstReadWatch {
  /** The engine's state changed: once it has read the memory, the watch ends. */
  heard(): void;
  stop(): void;
}

/** Which of `names` are held and which are waited for, as the browser says now. */
async function locksNow(
  locks: Pick<LockManager, 'query'> | undefined,
  names: readonly string[]
): Promise<string> {
  if (locks === undefined) return 'not known here';
  try {
    const { held = [], pending = [] } = await locks.query();
    const named = (list: readonly LockInfo[]) =>
      list.flatMap(({ name }) => (name !== undefined && names.includes(name) ? [name] : []));
    const holding = named(held);
    const asking = named(pending);
    if (holding.length === 0 && asking.length === 0) return 'none held';
    return [
      holding.length > 0 ? `held ${holding.join(', ')}` : 'none held',
      ...(asking.length > 0 ? [`waited for ${asking.join(', ')}`] : []),
    ].join('; ');
  } catch {
    return 'not known here';
  }
}

export function watchFirstRead(parts: FirstReadWatchParts): FirstReadWatch {
  const now = parts.now ?? (() => Date.now());
  const after =
    parts.after ??
    ((ms: number, run: () => void) => {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    });
  const page =
    parts.page ?? (() => (typeof document === 'undefined' ? 'unknown' : document.visibilityState));
  const locks = parts.locks ?? (typeof navigator === 'undefined' ? undefined : navigator.locks);
  const started = now();
  const seconds = () => Math.round((now() - started) / 1000);
  let over = false;
  let said = false;

  async function tell(): Promise<void> {
    if (over || parts.read()) return;
    // Taken now, with the time: the locks answer a moment later.
    const waited = seconds();
    const waiting = parts.waiting();
    const lockLine = await locksNow(locks, parts.lockNames);
    if (over || parts.read()) return;
    said = true;
    parts.say(
      `sync: the start has not read this device's memory of sync after ${waited} s. ` +
        `Waiting on: ${waiting.length > 0 ? waiting.join(', ') : 'nothing asked of the database'}. ` +
        `Locks of sync: ${lockLine}. The page is ${page()}.`,
      true
    );
  }

  const cancels = [FIRST_READ_SLOW_MS, FIRST_READ_STUCK_MS].map((ms) =>
    after(ms, () => {
      tell().catch((error: unknown) => console.warn('sync: the stalled start was not said', error));
    })
  );
  const end = () => {
    over = true;
    for (const cancel of cancels) cancel();
  };
  return {
    heard() {
      if (over || !parts.read()) return;
      end();
      if (said)
        parts.say(`sync: the start read this device's memory of sync after ${seconds()} s.`, false);
    },
    stop: end,
  };
}
