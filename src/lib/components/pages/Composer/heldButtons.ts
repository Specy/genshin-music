// THE KEYBOARD'S HELD MARKS, as Composer.svelte's `heldButtons` derived reads them: the Buttons of
// the current layer's instrument that a note's span is still holding in the selected column. That
// derived re-runs on every column advance - every playback tick, every column a drag, a wheel or a
// coast crosses - so what it costs is paid tens of times a second, and two rules here keep it small.
//
// THE WALK BACK IS BOUNDED BY THE TRACK'S LONGEST SPAN. A note that starts at column `s` with span
// `n` covers the selected column only while `s + n > selected`, so a column farther back than the
// track's longest span holds nothing that can be held. The walk used to run all the way back to
// column 0, a cost that grew with the position in the song; it now stops where the longest span
// says nothing can reach, and its answer is the same for every song (see collectHeldButtons).
//
// THE ANSWER KEEPS ITS IDENTITY WHILE IT KEEPS ITS MEMBERS (NumberSetMemo). Most advances hold the
// same buttons as the one before - usually none - and a fresh Set each time makes every key of the
// keyboard re-ask whether it is held.
import type { NoteColumn } from '$core/Songs/SongClasses';
import type { Pitch } from '$lib/games/types';

/**
 * THE LONGEST SPAN OF EACH TRACK IN THE SONG, by track index; a track with no note is absent. What
 * bounds the held-buttons walk, so it must be at least every span of the track that could hold a
 * button - and it is exactly the largest, over the whole song, before and after the selection
 * alike.
 *
 * ONE PASS OVER THE NOTES, made only when the song's content changes: the page keeps it as a
 * `$derived` of `song.columns`, whose getter subscribes to the song's structure version, so an edit
 * (or a song install, which replaces `song`) recomputes it and a column advance never does.
 *
 * `>` and not Math.max, so that a NaN span - an unsanitized file the deserializer has not been
 * through - cannot poison the maximum. Such a note never holds a button either: `start + NaN >
 * selected` is false, which is why leaving it out of the bound changes nothing.
 */
export function longestSpansByTrack(columns: readonly NoteColumn[]): ReadonlyMap<number, number> {
  const longest = new Map<number, number>();
  for (const column of columns) {
    for (const note of column.notes) {
      if (note.span > (longest.get(note.trackIndex) ?? 0)) longest.set(note.trackIndex, note.span);
    }
  }
  return longest;
}

export type HeldButtonsQuery = {
  /** The song's columns, read once by the caller (each read of `song.columns` is a subscription). */
  columns: readonly NoteColumn[];
  /** The selected column. */
  selected: number;
  /** The track the keyboard shows: only its notes can mark its keys. */
  track: number;
  /** That track's longest span (longestSpansByTrack), 0 when it has no note. */
  longestSpan: number;
  /** The keyboard on screen: the track's instrument, whose Buttons the marks are. */
  keyboard: { getButtonOfNumber: (noteNumber: number, pitch: Pitch) => number };
  /** The track's effective Basepoint, which every note's number is read at. */
  pitch: Pitch;
};

/**
 * Adds to `held` the Buttons held in the selected column: every earlier note of the track whose span
 * still covers it, plus the selected column's own notes that are longer than one column (a span
 * start, so that a long note reads as long). `seen` is the walk's working set, emptied by the
 * caller; both are handed in so that a read allocates nothing.
 *
 * ONLY THE NEAREST EARLIER NOTE OF EACH NOTE NUMBER IS ASKED (`seen`): under the no-overlap
 * invariant it is the only one that could still be sounding, and a farther one is skipped even
 * where a damaged song's spans would let it reach. That rule is the walk's own and stays.
 *
 * WHY STOPPING AT THE LONGEST SPAN GIVES THE SAME ANSWER AS WALKING TO COLUMN 0. With L the track's
 * longest span, the walk visits `selected - 1` down to the last column `start` with
 * `start > selected - L`, in the same order as the full walk, so up to there both have done the
 * very same thing: the same notes asked in the same order, the same `seen` and the same `held`.
 * Every note in a column the full walk would go on to, `start <= selected - L`, adds nothing: its
 * span is at most L (or NaN, or not positive), so `start + span <= selected` (or the comparison is
 * false) and its button is never added. Its one other effect is on `seen`, and `seen` is only ever
 * read by notes still farther back, which add nothing for the same reason. So the rest of the full
 * walk changes nothing, and stopping before it is exact. The selected column's own part does not
 * walk at all and is unchanged.
 *
 * At most L - 1 earlier columns are visited, wherever the selection is in the song, plus the
 * selected one. The notes are filtered by track in place rather than through `notesOfTrack`, which
 * built an array per column: the same notes, in the same order.
 */
export function collectHeldButtons(
  query: HeldButtonsQuery,
  held: Set<number>,
  seen: Set<number>
): void {
  const { columns, selected, track, longestSpan, keyboard, pitch } = query;
  //`start > selected - longestSpan` is `start + longestSpan > selected`: the earliest column whose
  //note could still reach the selection. A fractional span (an unsanitized file) bounds it the
  //same way, and an infinite one walks to column 0 as the full walk did.
  const reach = selected - longestSpan;
  for (let start = selected - 1; start >= 0 && start > reach; start--) {
    const column = columns[start];
    if (column === undefined) continue;
    for (const note of column.notes) {
      if (note.trackIndex !== track) continue;
      if (seen.has(note.id)) continue;
      seen.add(note.id);
      if (start + note.span > selected) {
        const button = keyboard.getButtonOfNumber(note.id, pitch);
        if (button !== -1) held.add(button);
      }
    }
  }
  const current = columns[selected];
  if (current === undefined) return;
  for (const note of current.notes) {
    if (note.trackIndex !== track) continue;
    if (note.span > 1) {
      const button = keyboard.getButtonOfNumber(note.id, pitch);
      if (button !== -1) held.add(button);
    }
  }
}

/**
 * A SET OF NUMBERS THAT KEEPS ITS IDENTITY WHILE ITS MEMBERS STAY THE SAME, for a `$derived` that
 * rebuilds one on every column advance. A derived propagates only when its value is a different
 * object, so handing back the previous answer when it has the same members stops everything
 * downstream from re-running to show the same thing - and the empty answer is always the one
 * constant the memo was made with, the same object every other "nothing" in the page is.
 *
 * Each read fills the memo's own working set (`start()`), so a read whose answer did not change
 * allocates nothing; only a changed answer is copied out, into a Set that is never written again.
 * What it hands back must therefore be treated as read-only, which its type says.
 */
export class NumberSetMemo {
  readonly #empty: ReadonlySet<number>;
  #last: ReadonlySet<number>;
  readonly #working = new Set<number>();

  constructor(empty: ReadonlySet<number>) {
    this.#empty = empty;
    this.#last = empty;
  }

  /** The working set, emptied, for this read to fill. */
  start(): Set<number> {
    this.#working.clear();
    return this.#working;
  }

  /** What this read filled in: the previous answer if it has the same members, else a new copy. */
  finish(): ReadonlySet<number> {
    const working = this.#working;
    if (working.size === 0) return this.none();
    if (working.size === this.#last.size && isSubset(working, this.#last)) return this.#last;
    this.#last = new Set(working);
    return this.#last;
  }

  /** The empty answer, for a read that knows it without filling anything. */
  none(): ReadonlySet<number> {
    this.#last = this.#empty;
    return this.#empty;
  }
}

function isSubset(members: ReadonlySet<number>, of: ReadonlySet<number>): boolean {
  for (const member of members) if (!of.has(member)) return false;
  return true;
}

/**
 * The held-buttons read the page makes: the bounded walk, into a memo so that an unchanged answer
 * comes back as the same object (see the module header). One per page, since the memo is the
 * previous answer of that page's keyboard.
 */
export class HeldButtonsReader {
  readonly #memo: NumberSetMemo;
  readonly #seen = new Set<number>();

  constructor(empty: ReadonlySet<number>) {
    this.#memo = new NumberSetMemo(empty);
  }

  read(query: HeldButtonsQuery): ReadonlySet<number> {
    this.#seen.clear();
    collectHeldButtons(query, this.#memo.start(), this.#seen);
    return this.#memo.finish();
  }

  /** Nothing held: the keyboard is missing, or its marks are cleared (`noteStatesCleared`). */
  none(): ReadonlySet<number> {
    return this.#memo.none();
  }
}
