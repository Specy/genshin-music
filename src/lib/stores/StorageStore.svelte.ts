/**
 * The storage state the shell shows (StorageGate.svelte): the build's library's own state, which it
 * follows, and `failed` when a list could not be read for any other reason. Plan:
 * docs/superpowers/plans/2026-12-09-local-song-storage-implementation.md, tasks 1.8 and 2.7.
 *
 * Its point is that a list never shows empty without saying why: a list whose read failed tells it
 * (`readFailed`), and the gate stays up until the state changes.
 *
 * Try again (`retry`) runs again the reads that failed: a caller hands `readFailed` the function
 * that reads its list again (the list's own sync), and every one handed since the last try is run.
 * A failure that came with none leaves nothing to run in place, and Try again then loads the page
 * again, which reads every list at start. A try that reads them all leaves the state `ready`.
 */
import { library } from '$core/Services/library';
import {
  StorageNewer,
  type StorageState,
  type StorageStatus,
} from '$core/Services/Database/songStorage';
import { emit, eventWord, type EventExtra, type EventName } from '$lib/telemetry';

export type { StorageState } from '$core/Services/Database/songStorage';

/** A list's own read, run again by Try again. */
export type ReadAgain = () => Promise<unknown>;

export type StorageStoreOptions = {
  /** Sends a Usage Event: telemetry's `emit` unless a test says otherwise. */
  send?: (name: EventName, extra?: EventExtra) => void;
  /** Loads the page again: Try again when no read said how to read again. */
  reload?: () => void;
};

export class StorageStore {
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

  /** Whether Try again is running the reads again. */
  retrying = $state(false);

  constructor(status: StorageStatus, options: StorageStoreOptions = {}) {
    this.#send = options.send ?? emit;
    this.#reload = options.reload ?? (() => window.location.reload());
    this.#library = status.state;
    // For as long as the page: the store is made once, for the library the page uses.
    status.watch((state) => {
      this.#library = state;
      this.#count();
    });
    this.#count();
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
   * Try again: runs again every read handed with a failure since the last try, or, with none,
   * loads the page again. With every read through and none failed meanwhile, the state is `ready`;
   * a read that fails again leaves it `failed`, with that error. Nothing happens while a try runs,
   * or when there is no failure of this store's to try again.
   */
  async retry(): Promise<void> {
    if (this.retrying || this.#failure === null) return;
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

  /** Counts the state the first time it is `newer` or `failed` in this page load. */
  #count(): void {
    const state = this.state;
    if ((state !== 'newer' && state !== 'failed') || this.#sent.has(state)) return;
    this.#sent.add(state);
    if (state === 'newer') {
      this.#send('app.storage.newer');
      return;
    }
    const error = this.#failure?.error;
    const name =
      typeof error === 'object' &&
      error !== null &&
      typeof (error as { name?: unknown }).name === 'string'
        ? eventWord((error as { name: string }).name)
        : undefined;
    this.#send('app.storage.failed', { detail: name ?? 'unknown' });
  }
}

/** The storage state of the build's library. */
export const storageStore = new StorageStore(library.status);
