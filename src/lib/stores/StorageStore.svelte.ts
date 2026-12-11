/**
 * The storage state the shell shows (StorageGate.svelte): the build's library's own state, which it
 * follows, and `failed` when a list could not be read for any other reason. Plan:
 * docs/superpowers/plans/2026-12-09-local-song-storage-implementation.md, tasks 1.8, 2.7 and 2.8 (each
 * state that needs a message is counted once a page load, #count).
 *
 * Its point is that a list never shows empty without saying why: a list whose read failed tells it
 * (`readFailed`), and the gate stays up until the state changes.
 *
 * Try again (`retry`) runs again the reads that failed: a caller hands `readFailed` the function
 * that reads its list again (the list's own sync), and every one handed since the last try is run.
 * A failure that came with none leaves nothing to run in place, and Try again then loads the page
 * again, which reads every list at start. A try that reads them all leaves the state `ready`.
 * When the library's own work has failed (its open, or the move out of the v4 stores), Try again
 * runs that again (`library.retry()`): the reads waiting on it then go on by themselves.
 *
 * It also holds the rest of what the gate shows (task 2.7), so that a test can hand the gate a store
 * of its own: the move's progress, whether the failure is the library's own and whether it is for
 * lack of space, how many songs the move skipped (read once the state is first `ready`), the ids of
 * the damaged songs (the integrity check's last answer), and "Download my songs".
 */
import { library } from '$core/Services/library';
import {
  StorageNewer,
  type StorageProgress,
  type StorageState,
  type StorageStatus,
} from '$core/Services/Database/songStorage';
import { downloadCopy, type CopyFile } from '$core/Services/legacyCopyDownload';
import { emit, type EventExtra, type EventName } from '$lib/telemetry';
import { failureWord } from '$lib/telemetry/storageEvents';
import { saySongsSkippedOnce } from './storageMessages';

export type { StorageProgress, StorageState } from '$core/Services/Database/songStorage';

/** What the store reads of the integrity check (the library's `integrity`): the damaged songs' ids. */
export type DamagedSource = {
  readonly last: { readonly damaged: readonly string[] } | null;
  watch(listener: (report: { readonly damaged: readonly string[] }) => void): () => void;
};

/** A list's own read, run again by Try again. */
export type ReadAgain = () => Promise<unknown>;

export type StorageStoreOptions = {
  /** Sends a Usage Event: telemetry's `emit` unless a test says otherwise. */
  send?: (name: EventName, extra?: EventExtra) => void;
  /** Loads the page again: Try again when no read said how to read again. */
  reload?: () => void;
  /** Runs the library's own failed work again (Library.retry): Try again while its state is `failed`. */
  retryLibrary?: () => void;
  /**
   * How many songs the move skipped wait to be restored (the move's record): read the first time
   * the state is `ready`, and again whenever `watchSkipped` says they may have changed. Without it,
   * none.
   */
  skippedSongs?: () => Promise<number>;
  /** Calls a listener whenever the songs waiting to be restored may have changed; answers a stop. */
  watchSkipped?: (listener: () => void) => () => void;
  /**
   * Says that the move skipped `count` songs (above zero), once the App is open: called once a page
   * load, after `skippedSongs` answered. The App's says it once per device (saySongsSkippedOnce).
   */
  tellSkipped?: (count: number) => void;
  /** The integrity check, for the damaged songs' ids. Without it, none. */
  integrity?: DamagedSource;
  /**
   * Hands the person the songs as they were kept before the update, as a file ("Download my songs":
   * downloadCopy of the library's copy, which works when the database could not be opened).
   */
  downloadCopy?: () => Promise<CopyFile>;
};

/** The states counted the first time they are shown in a page load, each as its Usage Event. */
const COUNTED = {
  waiting: 'app.storage.waiting',
  blocked: 'app.storage.blocked',
  newer: 'app.storage.newer',
  failed: 'app.storage.failed',
} as const satisfies Partial<Record<StorageState, EventName>>;

type CountedState = keyof typeof COUNTED;

/** failureWord's answer for a full disk. */
const QUOTA_WORD = 'quotaexceedederror';

function isCounted(state: StorageState): state is CountedState {
  return state in COUNTED;
}

export class StorageStore {
  /** The library's status, followed. */
  readonly #status: StorageStatus;
  /** The library's state, as it last said. */
  #library: StorageState = $state('ready');
  /** The last read that failed and was not tried again since, boxed: any value can be thrown. */
  #failure: { readonly error: unknown } | null = $state.raw(null);
  /** The reads to run again on Try again. Not state: nothing is drawn from it. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, see the comment above
  readonly #again = new Set<ReadAgain>();
  /** The states already counted this page load. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, as #again is
  readonly #sent = new Set<StorageState>();
  readonly #send: NonNullable<StorageStoreOptions['send']>;
  readonly #reload: NonNullable<StorageStoreOptions['reload']>;
  readonly #retryLibrary: NonNullable<StorageStoreOptions['retryLibrary']>;
  readonly #skippedSongs: StorageStoreOptions['skippedSongs'];
  readonly #downloadCopy: StorageStoreOptions['downloadCopy'];
  readonly #tellSkipped: StorageStoreOptions['tellSkipped'];
  /** The library's own failure while its state is `failed`, boxed as #failure is. */
  #libraryFailure: { readonly failure: unknown } | null = $state.raw(null);
  /** How far the move has got while the library's state is `moving`. */
  #progress: StorageProgress | null = $state.raw(null);
  /** Whether the skipped songs were asked for in this page load. */
  #skippedAsked = false;

  /** Whether Try again is running the reads again. */
  retrying = $state(false);
  /**
   * How many songs the move skipped wait to be restored (or left: "Continue without them"), as last
   * read once the state was first `ready`; null until then. While above zero the gate says so, and
   * sync waits for them (src/lib/music/start.ts).
   */
  skipped: number | null = $state(null);
  /** The ids of the damaged songs (details with no notes), from the integrity check's last answer. */
  damaged: readonly string[] = $state.raw([]);

  constructor(status: StorageStatus, options: StorageStoreOptions = {}) {
    this.#send = options.send ?? emit;
    this.#reload = options.reload ?? (() => window.location.reload());
    this.#retryLibrary = options.retryLibrary ?? (() => {});
    this.#skippedSongs = options.skippedSongs;
    this.#downloadCopy = options.downloadCopy;
    this.#tellSkipped = options.tellSkipped;
    this.#status = status;
    this.#follow();
    // For as long as the page: the store is made once, for the library the page uses.
    status.watch(() => {
      this.#follow();
      this.#count();
    });
    this.#count();
    // For as long as the page, as the store is: a restore or "Continue without them" changes it.
    options.watchSkipped?.(() => void this.#countSkipped());
    const integrity = options.integrity;
    if (integrity !== undefined) {
      this.damaged = integrity.last?.damaged ?? [];
      integrity.watch((report) => {
        this.damaged = report.damaged;
      });
    }
  }

  /** Takes the library's state, failure and progress as they are now. */
  #follow(): void {
    const status = this.#status;
    this.#library = status.state;
    this.#libraryFailure = status.state === 'failed' ? { failure: status.failure } : null;
    this.#progress = status.state === 'moving' ? status.progress : null;
    if (status.state === 'ready') void this.#readSkipped();
  }

  /** Reads the songs the move skipped, the first time the library is `ready` in this page load. */
  async #readSkipped(): Promise<void> {
    if (this.#skippedAsked || this.#skippedSongs === undefined) return;
    this.#skippedAsked = true;
    let count: number;
    try {
      count = await this.#skippedSongs();
    } catch (error) {
      // Only the notice about them is missed; the Backup page lists them all the same.
      console.error('storage: the songs the update skipped were not counted', error);
      return;
    }
    this.skipped = count;
    if (count > 0) this.#tellSkipped?.(count);
  }

  /** Reads again how many songs wait to be restored, once they were read a first time. */
  async #countSkipped(): Promise<void> {
    if (!this.#skippedAsked || this.#skippedSongs === undefined) return;
    try {
      this.skipped = await this.#skippedSongs();
    } catch (error) {
      console.error('storage: the songs the update skipped were not counted again', error);
    }
  }

  /** How far the move has got (`position` of `total`) while the state is `moving`; null otherwise. */
  get progress(): StorageProgress | null {
    return this.state === 'moving' ? this.#progress : null;
  }

  /**
   * Whether the state is `failed` because the library's own work failed (its open, or the move out
   * of the v4 stores), not a list's read.
   */
  get libraryFailed(): boolean {
    return this.#library === 'failed';
  }

  /** Whether the library's own work stopped for lack of free space on the device (F19 included). */
  get noSpace(): boolean {
    const failed = this.#libraryFailure;
    return failed !== null && failureWord(failed.failure) === QUOTA_WORD;
  }

  /**
   * "Download my songs": the songs as they were kept before the update, as a file. Rejects when
   * they cannot be read, or when the store was given no way to download them.
   */
  downloadSongs(): Promise<CopyFile> {
    if (this.#downloadCopy === undefined) {
      return Promise.reject(new Error('storage: nothing to download the songs with'));
    }
    return this.#downloadCopy();
  }

  /** What the shell shows. The library's own state comes first: `newer` hides any other failure. */
  get state(): StorageState {
    if (this.#library !== 'ready') return this.#library;
    return this.#failure === null ? 'ready' : 'failed';
  }

  /** What made the state `failed`, or null. */
  get error(): unknown {
    return this.#failure?.error ?? null;
  }

  /**
   * A list's read of the library failed with `error`. `again` reads that list again; Try again
   * runs it. A StorageNewer needs nothing: the library is `newer` already, and says so itself.
   */
  readFailed(error: unknown, again?: ReadAgain): void {
    if (error instanceof StorageNewer) return;
    if (again !== undefined) this.#again.add(again);
    this.#failure = { error };
    this.#count();
  }

  /**
   * Try again. When the library's own state is `failed`, its failed work runs again
   * (`retryLibrary`), and the calls waiting on it go on by themselves. Then, as for any failed read:
   * runs again every read handed with a failure since the last try, or, with none, loads the page
   * again. With every read through and none failed meanwhile, the state is `ready`; a read that
   * fails again leaves it `failed`, with that error. The library's work is run again on every press
   * while it is `failed`, even while a try runs: that try's reads may be the ones waiting on it.
   * Otherwise nothing happens while a try runs (its reads are not started twice), or when there is
   * no failure to try again.
   */
  async retry(): Promise<void> {
    if (this.#library === 'failed') this.#retryLibrary();
    if (this.retrying) return;
    if (this.#failure === null) return;
    const again = [...this.#again];
    if (again.length === 0) {
      this.#reload();
      return;
    }
    this.#again.clear();
    const failure = this.#failure;
    this.retrying = true;
    try {
      const results = await Promise.allSettled(again.map((read) => read()));
      results.forEach((result, i) => {
        if (result.status === 'rejected') this.readFailed(result.reason, again[i]);
      });
      // A read that failed meanwhile told readFailed itself (the lists' own sync catches its
      // errors), and that newer failure stays.
      if (this.#failure === failure) this.#failure = null;
    } finally {
      this.retrying = false;
    }
  }

  /**
   * Counts the state the first time it is `waiting`, `blocked`, `newer` or `failed` in this page
   * load. `failed` carries the name of what failed as a word (failureWord): the library's own
   * failure (its open or the move) when the library is `failed`, otherwise the list's read; a full
   * disk is `quotaexceedederror` whichever way it arrived (plan F19).
   */
  #count(): void {
    const state = this.state;
    if (!isCounted(state) || this.#sent.has(state)) return;
    this.#sent.add(state);
    if (state !== 'failed') {
      this.#send(COUNTED[state]);
      return;
    }
    const failure =
      this.#library === 'failed' ? this.#status.failure : (this.#failure?.error ?? null);
    this.#send(COUNTED.failed, { detail: failureWord(failure) });
  }
}

/** The storage state of the build's library. */
export const storageStore = new StorageStore(library.status, {
  retryLibrary: () => {
    library.retry();
  },
  skippedSongs: () => library.copy.skippedCount(),
  watchSkipped: (listener) => library.copy.watchSkipped(listener),
  tellSkipped: saySongsSkippedOnce,
  integrity: library.integrity,
  downloadCopy: () => downloadCopy(library.copy),
});
