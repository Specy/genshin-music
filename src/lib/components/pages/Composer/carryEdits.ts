// THE WRITES A RIGHT PRESS ENDS IN (CONTEXT.md: Carried Note, End Drag) - toggle, drop, end drag.
//
// The song stays untouched for the whole of a carry or an End Drag; these run once, at the
// release, through the song's own public mutators, so the Undo Step machinery (ADR-0013) records
// them like any other edit. A drop is several writes (lift, trim, land) and is grouped into ONE
// Step here rather than by the caller, so no caller can land half of it.
//
// THE DROP FOLLOWS THE RULE PASTE AND THE MOVE TOOL ALREADY FOLLOW (#mergeTrackDuplicates,
// normalizeSpans): two notes of one number in one column merge, keeping the longer Duration; an
// earlier note's span is cut short to end before the next note of its number; and the dropped
// note itself is cut short before a later one. A drop never deletes a note it did not lift.

import type { ComposedSong } from '$core/Songs/ComposedSong.svelte';

/** Where a lifted note was, by its start column and Note Number. */
export interface CarryOrigin {
  column: number;
  number: number;
}

/** A Carried Note's release: the note lands with this start, number and Duration on this track. */
export interface CarryDrop {
  trackIndex: number;
  /** The note the carry picked up, or null for a new note. */
  origin: CarryOrigin | null;
  column: number;
  number: number;
  span: number;
}

/** A right press released without moving: add on an empty cell, remove the note it landed on. */
export interface RightToggle {
  trackIndex: number;
  kind: 'add' | 'remove';
  column: number;
  number: number;
}

/**
 * LAND A CARRIED NOTE. @returns whether the song changed.
 *
 * Nothing is written when the drop puts a lifted note back where it was, when the lifted note is no
 * longer there to lift (an undo shortcut mid-carry), or when the target is outside the song.
 */
export function dropCarriedNote(song: ComposedSong, drop: CarryDrop): boolean {
  const { trackIndex, origin, column, number } = drop;
  if (!(column >= 0 && column < song.columns.length)) return false;
  if (origin) {
    if (origin.column === column && origin.number === number) return false;
    if (song.columns[origin.column]?.findNote(trackIndex, origin.number) == null) return false;
  }
  const span = Math.max(1, Math.round(drop.span));
  const history = song.history;
  history?.beginGroup();
  try {
    if (origin) song.removeNoteAt(origin.column, trackIndex, origin.number);
    //an earlier note of this number whose tail reaches the drop column ends just before it
    const covering = song.getSpanCovering(column, trackIndex, number);
    if (covering) {
      song.setNoteSpan(covering.startColumn, trackIndex, number, column - covering.startColumn);
    }
    const existing = song.columns[column].findNote(trackIndex, number);
    if (existing) {
      //two of one number in one cell are one note, with the longer Duration (setNoteSpan clamps it
      //before the next note of that number)
      if (span > existing.span) song.setNoteSpan(column, trackIndex, number, span);
    } else {
      song.addNoteAt(
        column,
        trackIndex,
        number,
        Math.min(span, song.maxSpanAt(column, trackIndex, number))
      );
    }
  } finally {
    history?.endGroup();
  }
  return true;
}

/**
 * A RIGHT CLICK'S TOGGLE. @returns whether the song changed.
 *
 * `remove` names the note by its START column - a press on a tail removes the note that owns it,
 * which the renderer resolved. `add` refuses a cell that is already the track's (a note there, or
 * a tail of one running through it): the renderer only asks for an add on an empty cell, so this
 * is the model-side check, not the rule.
 */
export function toggleRightPress(song: ComposedSong, toggle: RightToggle): boolean {
  const { trackIndex, column, number } = toggle;
  const target = song.columns[column];
  if (!target) return false;
  if (toggle.kind === 'remove') {
    if (target.findNote(trackIndex, number) == null) return false;
    song.removeNoteAt(column, trackIndex, number);
    return true;
  }
  if (target.findNote(trackIndex, number) != null) return false;
  if (song.getSpanCovering(column, trackIndex, number)) return false;
  song.addNoteAt(column, trackIndex, number);
  return true;
}

/**
 * AN END DRAG'S RELEASE: the note at `startColumn` takes this Duration, clamped by setNoteSpan to
 * one column and to the room before its next note. @returns whether the song changed.
 */
export function endDragNote(
  song: ComposedSong,
  edit: { trackIndex: number; startColumn: number; number: number; span: number }
): boolean {
  const note = song.columns[edit.startColumn]?.findNote(edit.trackIndex, edit.number);
  if (!note) return false;
  const before = note.span;
  const after = song.setNoteSpan(edit.startColumn, edit.trackIndex, edit.number, edit.span);
  return after !== null && after !== before;
}
