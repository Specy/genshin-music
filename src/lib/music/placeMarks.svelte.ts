/**
 * The marks of the songs, one by one (./places.ts): a row reads its song's mark here, which changes
 * only when that song's mark does, rather than the whole sync state, which changes with any song.
 * Follows sync from the first mark shown, which is only ever while someone is signed in.
 */
import { untrack } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { syncStore } from '$stores/SyncStore.svelte';
import { songsStore } from '$stores/SongsStore.svelte';
import type { SyncState } from '$lib/sync/engine';
import { markView, sameMarkView, type PlaceMarkView } from './places';

const views = new SvelteMap<string, PlaceMarkView | null>();
let following = false;

/** Writes each song's mark that changed, and forgets the songs gone. */
function update(state: SyncState, ids: readonly (string | null)[]): void {
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- the songs this one update saw, never shown
  const seen = new Set<string>();
  const take = (id: string) => {
    seen.add(id);
    const next = markView(state, id);
    if (!views.has(id) || !sameMarkView(views.get(id) ?? null, next)) views.set(id, next);
  };
  for (const id of ids) if (id !== null) take(id);
  for (const id of state.songs.keys()) if (!seen.has(id)) take(id);
  for (const id of [...views.keys()]) if (!seen.has(id)) views.delete(id);
}

/** Starts following sync, once: called by each mark as it is made. */
export function followPlaces(): void {
  if (following) return;
  following = true;
  $effect.root(() => {
    $effect(() => {
      const { state } = syncStore;
      const ids = songsStore.songs.map((song) => song.id);
      untrack(() => update(state, ids));
    });
  });
}

/**
 * The mark of the song `id`, or null where none shows. A song this does not follow yet (one saved
 * a moment ago) is worked out from the sync state, until it does.
 */
export function placeMarkOf(id: string | null): PlaceMarkView | null {
  if (id === null) return null;
  const view = views.get(id);
  if (view !== undefined) return view;
  return markView(syncStore.state, id);
}
