/**
 * The guard before any change to a person's song that was changed on another device (decision
 * 0037 of specy-services): renaming it, moving it to a folder or to the other place, deleting it,
 * opening it in an editor, removing its folder. The change goes on only once the person picked a
 * version in the choice (./versions.svelte.ts), and only if the song they meant is still there and
 * no longer marked; the change itself looks again under sync's lock as it is made.
 * Importing this file costs no more than the switch: with it off, or for a song not marked, a change
 * goes on at once, as it did before sync; the choice is loaded only when a song is marked.
 */
import type { SyncState } from '$lib/sync/engine';
import { music } from './switch.svelte';

/** Whether a change to the song `id` waits for the person to pick one of its two versions. */
export function mustPickFirst(id: string | null): boolean {
  return id !== null && music.on && music.changedElsewhere.has(id);
}

/**
 * Opens the choice of a version for the song `id`, named `name`, and answers whether a change to it
 * may go on now: true once the person picked, false when they closed the choice or it went away.
 */
export async function pickFirst(id: string, name: string): Promise<boolean> {
  try {
    const { chooseVersion } = await import('./versions.svelte');
    return (await chooseVersion(id, name)) === 'picked';
  } catch (error) {
    console.error('music: the choice of a version did not open', error);
    return false;
  }
}

/**
 * Makes `change` to the song `id`, named `name`: at once when it is not marked, as before sync, and
 * otherwise once the person has picked a version.
 */
export function guarded(id: string | null, name: string, change: () => unknown): void {
  if (id === null || !mustPickFirst(id)) {
    change();
    return;
  }
  void pickFirst(id, name).then((go) => {
    if (go) change();
  });
}

/**
 * Asks the person to pick a version of each of `songs` that is marked, one after the other, as a
 * change to all of them waits for: true once every one was picked, or none is marked; false as
 * soon as one choice is closed.
 */
export async function pickAllFirst(
  songs: readonly { readonly id: string | null; readonly name: string }[]
): Promise<boolean> {
  for (const { id, name } of songs)
    if (id !== null && mustPickFirst(id) && !(await pickFirst(id, name))) return false;
  return true;
}

/**
 * The songs changed on another device in `state`, as the switch keeps them: `before` itself while
 * they are the same, so that what asks the switch hears only a change of them.
 */
export function changedElsewhereOf(
  state: SyncState,
  before: ReadonlySet<string>
): ReadonlySet<string> {
  const now = state.session.kind === 'signed-in' ? state.changedElsewhere : [];
  if (now.length === before.size && now.every((id) => before.has(id))) return before;
  return new Set(now);
}
