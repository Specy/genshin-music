/**
 * The signal that an Account's Published Songs changed: raised by publishing, publishing again and
 * taking down, wherever in the App they happen, and heard from the other tabs on the App's one
 * channel between them (src/lib/sync/tabs.ts, which SyncStore hands over). The views of one's
 * Published Songs read again on it. Loaded only while the music switch is on.
 */
import { SvelteMap } from 'svelte/reactivity';
import type { AccountTabSignal } from '$lib/sync/tabs';
import { forgetPublicReads } from '../publicReadCache';

const changes = new SvelteMap<string, number>();
let tabs: AccountTabSignal | null = null;

/** How many times the Published Songs of `account` changed since the App opened, as far as it heard. */
export function changesOf(account: string): number {
  return changes.get(account) ?? 0;
}

function raise(account: string): void {
  changes.set(account, changesOf(account) + 1);
}

/** The Published Songs of `account` changed here: this tab and the others hear it. */
export function publishedSongsChanged(account: string): void {
  raise(account);
  tabs?.tell(account);
}

/**
 * Hears the other tabs on `signal`, and tells them on it, until the answer is called. What this tab
 * kept of the public reads (../publicReadCache.ts) is forgotten first, so that the views read the
 * change.
 */
export function hearTabs(signal: AccountTabSignal | null): () => void {
  tabs = signal;
  const stop = signal?.listen((account) => {
    forgetPublicReads();
    raise(account);
  });
  return () => {
    stop?.();
    if (tabs === signal) tabs = null;
  };
}
