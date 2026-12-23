import { getContext, setContext } from 'svelte';
import { SvelteSet } from 'svelte/reactivity';
import { emit } from '$lib/telemetry';

/**
 * How a Selection was opened, as `selection.started` names it: a song held (long-press), a song's
 * "Select" in its menu (menu), or a folder's "Select songs" (folder).
 */
export type SelectionStart = 'long-press' | 'menu' | 'folder';

/**
 * The Selection of one Songs Panel (CONTEXT.md): whether it is open, and the IDs of the songs
 * ticked in it. It belongs to the panel (SongMenu) and is never stored, so it ends with the page.
 * Unticking the last song leaves it open; only close() ends it.
 */
export class SongSelection {
  active = $state(false);
  readonly ticked = new SvelteSet<string>();
  /**
   * Counts the Selections opened and closed: an action captures it as it starts, and ends the
   * Selection when it finishes only if it is still the same one. Nothing renders from it.
   */
  generation = 0;

  /** Opens the Selection with `ids` ticked, and only them, the way `how` says (counted). */
  start(ids: Iterable<string>, how: SelectionStart): void {
    this.generation++;
    this.ticked.clear();
    for (const id of ids) this.ticked.add(id);
    this.active = true;
    emit('selection.started', { detail: how });
  }

  toggle(id: string): void {
    if (this.ticked.has(id)) this.ticked.delete(id);
    else this.ticked.add(id);
  }

  /** Ticks every one of `ids` when `on`, and unticks them otherwise. */
  setMany(ids: Iterable<string>, on: boolean): void {
    for (const id of ids) {
      if (on) this.ticked.add(id);
      else this.ticked.delete(id);
    }
  }

  has(id: string): boolean {
    return this.ticked.has(id);
  }

  close(): void {
    this.generation++;
    this.active = false;
    this.ticked.clear();
  }
}

const SELECTION = Symbol('song-selection');

/**
 * Gives the parts of a Songs Panel its Selection: null for a list with none, which also hides the
 * Selection of any panel it is placed inside.
 */
export function provideSongSelection(selection: SongSelection | null): void {
  setContext(SELECTION, selection);
}

/** The Selection of the Songs Panel this is in, or null outside one that has a Selection. */
export function songSelection(): SongSelection | null {
  return getContext<SongSelection | null | undefined>(SELECTION) ?? null;
}
