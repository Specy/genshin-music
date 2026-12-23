/**
 * What a library page keeps for reading with no connection (./kept.ts) is kept for who is signed in
 * when it was asked for; on a page's first load the start may not have read that yet, as the page
 * the server rendered is shown before it has (the switch opens the service, then sync reads the
 * session). What was asked for then is kept once who is signed in is known, unless the page closed
 * first: what a page took is never dropped for having come early.
 */
import { untrack } from 'svelte';
import type { Owner } from './kept';

/** Who is signed in, as the keeper reads it: undefined while it is not known yet. */
export interface OwnerSource {
  owner(): Owner | undefined;
}

/**
 * Calls `keep` with who is signed in: at once when `asked` is known, else as soon as `source` knows
 * it. Answers what gives up waiting, or null when it did not wait.
 */
export function keepOnceKnown(
  source: OwnerSource,
  asked: Owner | undefined,
  keep: (owner: Owner) => void
): (() => void) | null {
  if (asked !== undefined) {
    keep(asked);
    return null;
  }
  let waiting = true;
  const stop = $effect.root(() => {
    $effect(() => {
      const known = source.owner();
      if (known === undefined || !waiting) return;
      waiting = false;
      untrack(() => keep(known));
      queueMicrotask(() => stop());
    });
  });
  return () => {
    waiting = false;
    stop();
  };
}
