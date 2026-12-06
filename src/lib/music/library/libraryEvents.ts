/**
 * The Song Library's usage events (ADR-0022, $lib/telemetry/catalog/library.ts) that take more than
 * a call: which filter groups a change touched, and a search counted once per new text. Never the
 * text of a search: only how many songs it found.
 */
import { emit } from '$lib/telemetry';
import type { LibraryView } from './view';

/** A group of the library's order and filters, as `library.filter.changed` names it. */
export type FilterGroup =
  | 'order'
  | 'games'
  | 'kinds'
  | 'complexity'
  | 'lengths'
  | 'instruments'
  | 'categories'
  | 'playable'
  | 'made-from';

function sameList(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((value) => b.includes(value));
}

/** The groups of the order and filters that differ between `before` and `after` (the search not). */
export function filterChanges(before: LibraryView, after: LibraryView): FilterGroup[] {
  const changed: FilterGroup[] = [];
  if (before.order !== after.order) changed.push('order');
  if (before.allGames !== after.allGames) changed.push('games');
  if (!sameList(before.kinds, after.kinds)) changed.push('kinds');
  if (!sameList(before.complexity, after.complexity)) changed.push('complexity');
  if (!sameList(before.lengths, after.lengths)) changed.push('lengths');
  if (!sameList(before.instruments, after.instruments)) changed.push('instruments');
  if (!sameList(before.categories, after.categories)) changed.push('categories');
  if (before.playable !== after.playable) changed.push('playable');
  if (before.madeFrom !== after.madeFrom) changed.push('made-from');
  return changed;
}

/** Counts a change of the order or filters the person made: one event per group it touched. */
export function countFilterChange(before: LibraryView, after: LibraryView): void {
  for (const group of filterChanges(before, after))
    emit('library.filter.changed', { detail: group });
}

/**
 * Counts searches as they are answered, once per new text: the same text answered again (a "Try
 * again", a filter changed under it, a sign-in) is not another search. One per list that searches. */
export class SearchCount {
  #last = '';

  /**
   * The answer to `search` ('' for none, after which the same text again is a new search) has
   * come, with `songs` on its first page.
   */
  answered(search: string, songs: number): void {
    if (search === '') this.#last = '';
    if (search === '' || search === this.#last) return;
    this.#last = search;
    emit('library.search', { value: songs });
  }
}
