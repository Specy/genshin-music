// WHAT A RIGHT PRESS ON THE COMPOSER CANVAS MEANS, as pure decisions - no pixi, no DOM, no writes.
//
// CONTEXT.md: Carried Note, End Drag. A right press in either view toggles the cell it lands on,
// and once it travels past the stage's drag slop it becomes a CARRY (a note following the pointer,
// not part of the song until the drop) or, when it started on a long note's END HANDLE, an END
// DRAG (the note's end following the pointer). ComposerRenderer owns the pointer and the drawing;
// Composer.svelte owns the writes (carryEdits.ts). What is here is the arithmetic both views share,
// stated once so a plain vitest can reach it - the renderer is behind a dynamic pixi import.
//
// ROWS ARE DISPLAY ROWS: the vertical slot a note is drawn in, counted from the top. In the
// Compressed View that is a Song-Grid row's slot (COMPOSER_NOTE_POSITIONS); in the Pro View it is
// an axis row (rowForNumber). Everything below speaks display rows, which is what lets one set of
// rules serve both views - the two `*CarryRows` builders are the only view-specific code.

import { COMPOSER_NOTE_POSITIONS, type Pitch } from '$core/legacyConfig';
import type { NoteColumn } from '$core/Songs/SongClasses';
import {
  buttonToNumber,
  gridRowForNumberCached,
  type RuntimeInstrumentName,
} from '$core/Songs/noteIds';
import { instrumentSupportsSustain } from '$core/Songs/midiImport';
import { editableZone, rowForNumber, type ProViewAxis } from './proViewGeometry';

/**
 * WHERE A NOTE'S END HANDLE STARTS, as a fraction of its last column's width (CONTEXT.md: End
 * Drag): the right third. A one-column note has one too, so a tail can be pulled out of any note;
 * the rest of the note is what a right drag picks up.
 */
export const END_HANDLE_FRACTION = 2 / 3;

/**
 * THE CURRENT TRACK'S ROWS for one press: which display rows it can voice, the Note Number each of
 * those rows writes, and where any of its notes is drawn.
 *
 * `voiced` is ascending (top to bottom) so the nearest-row search can stop early; `numberAt` is
 * keyed by the same rows.
 */
export interface CarryRows {
  voiced: readonly number[];
  numberAt: ReadonlyMap<number, number>;
  /** The display row a Note Number of this track is drawn on, or null when it draws on none. */
  rowOf: (number: number) => number | null;
}

/**
 * THE COMPRESSED VIEW'S ROWS: every Button of the instrument at the track's Basepoint, on the
 * Song-Grid slot that Button's nominal draws on - the same row its keyboard key fills, so a right
 * press on a row writes what pressing that row's key would.
 */
export function compressedCarryRows(
  instrumentName: RuntimeInstrumentName,
  pitch: Pitch
): CarryRows {
  const numberAt = new Map<number, number>();
  for (let button = 0; ; button++) {
    const number = buttonToNumber(instrumentName, pitch, button);
    if (number === null) break;
    const row = gridRowForNumberCached(instrumentName, pitch, number).row;
    if (row === -1) continue;
    const slot = COMPOSER_NOTE_POSITIONS[row];
    if (slot === undefined || numberAt.has(slot)) continue;
    numberAt.set(slot, number);
  }
  return {
    voiced: [...numberAt.keys()].sort((a, b) => a - b),
    numberAt,
    rowOf: (number) => {
      const row = gridRowForNumberCached(instrumentName, pitch, number).row;
      return row === -1 ? null : (COMPOSER_NOTE_POSITIONS[row] ?? null);
    },
  };
}

/**
 * THE PRO VIEW'S ROWS: the Editable Zone's addable numbers, one axis row each. The zone's inert rows
 * (inside the band, no button) are simply absent, which is what makes a carry skip them.
 */
export function proCarryRows(
  instrumentName: RuntimeInstrumentName,
  pitch: Pitch,
  axis: ProViewAxis
): CarryRows {
  const numberAt = new Map<number, number>();
  for (const number of editableZone(instrumentName, pitch).numbers) {
    const row = rowForNumber(axis, number);
    if (row < 0 || row >= axis.rowCount) continue;
    numberAt.set(row, number);
  }
  return {
    voiced: [...numberAt.keys()].sort((a, b) => a - b),
    numberAt,
    rowOf: (number) => {
      const row = rowForNumber(axis, number);
      return row < 0 || row >= axis.rowCount ? null : row;
    },
  };
}

/**
 * THE VOICED ROW A CARRIED NOTE STANDS ON when the pointer is over `row`: that row if the track can
 * voice it, else the nearest one that it can - so past the top or bottom of what the track reaches
 * it stays on the highest or lowest voiced row. A tie goes to the upper row. Null only for a track
 * that voices nothing.
 */
export function nearestVoicedRow(row: number, voiced: readonly number[]): number | null {
  let best: number | null = null;
  let bestDistance = Infinity;
  for (const candidate of voiced) {
    const distance = Math.abs(candidate - row);
    //strictly closer: `voiced` is ascending, so on a tie the upper row was seen first and stays
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
    if (candidate > row) break;
  }
  return best;
}

/** A note of the current track that a press landed on: where it starts, its number, its Duration. */
export interface PressedNote {
  startColumn: number;
  number: number;
  span: number;
}

/**
 * THE NOTE OF THE CURRENT TRACK UNDER A PRESS, by any cell of its span (CONTEXT.md: Carried Note):
 * the note drawn on `row` whose span covers `column`, the nearest start winning.
 *
 * `preferredNumber` settles the one ambiguity the Compressed View has: a voiced note and an
 * off-scale strand can both be drawn on one Song-Grid row, and a press there means the voiced one.
 * Other tracks are never looked at - a right press edits the current track or nothing.
 *
 * `maxSpan` bounds the backward scan (the song's longest Duration), so a press costs a few columns,
 * not the song.
 */
export function findPressedNote(input: {
  columns: readonly NoteColumn[];
  column: number;
  row: number;
  trackIndex: number;
  maxSpan: number;
  rowOf: (number: number) => number | null;
  preferredNumber: number | null;
  /** A note to look straight through, as if it were not there - the one a gesture has lifted. */
  ignore?: { column: number; number: number } | null;
}): PressedNote | null {
  const { columns, column, row, trackIndex, rowOf, preferredNumber, ignore } = input;
  const first = Math.max(0, column - Math.max(1, input.maxSpan) + 1);
  for (let start = Math.min(column, columns.length - 1); start >= first; start--) {
    let found: PressedNote | null = null;
    for (const note of columns[start].notes) {
      if (note.trackIndex !== trackIndex) continue;
      if (start + Math.max(1, note.span) <= column) continue;
      if (ignore && ignore.column === start && ignore.number === note.id) continue;
      if (rowOf(note.id) !== row) continue;
      const candidate = { startColumn: start, number: note.id, span: Math.max(1, note.span) };
      if (note.id === preferredNumber) return candidate;
      found ??= candidate;
    }
    if (found) return found;
  }
  return null;
}

/**
 * WHETHER AN INSTRUMENT'S NOTES HAVE END HANDLES AT ALL (CONTEXT.md: End Drag): only with Sustain,
 * the rule every other Duration control follows - elsewhere a tail changes nothing anyone hears.
 */
export function hasEndHandles(instrumentName: string): boolean {
  return instrumentSupportsSustain(instrumentName);
}

/**
 * WHETHER A PRESS ON A NOTE IS ON ITS END HANDLE (CONTEXT.md: End Drag): in the right third of the
 * note's LAST column, on an instrument with Sustain - elsewhere the whole note is what a drag picks
 * up. `fraction` is how far across its column the press landed, 0 at the left edge.
 */
export function isOnEndHandle(input: {
  note: PressedNote;
  column: number;
  fraction: number;
  instrumentName: string;
}): boolean {
  if (!hasEndHandles(input.instrumentName)) return false;
  return (
    input.column === input.note.startColumn + input.note.span - 1 &&
    input.fraction >= END_HANDLE_FRACTION
  );
}

/**
 * THE LONGEST DURATION a note may take at `startColumn`: up to the next note of the same number on
 * the track, or the song's end - ComposedSong.maxSpanAt, restated over plain columns so the drawing
 * can preview what the write will clamp to. `ignore` is the note a carry lifted: the drop removes it
 * before it lands, so it never limits where the dropped note may reach.
 */
export function spanRoomAt(input: {
  columns: readonly NoteColumn[];
  startColumn: number;
  trackIndex: number;
  number: number;
  ignore?: { column: number; number: number } | null;
}): number {
  const { columns, startColumn, trackIndex, number, ignore } = input;
  for (let i = startColumn + 1; i < columns.length; i++) {
    if (ignore && ignore.column === i && ignore.number === number) continue;
    if (columns[i].findNote(trackIndex, number)) return i - startColumn;
  }
  return Math.max(1, columns.length - startColumn);
}

/**
 * AN END DRAG'S DURATION with the pointer over `pointerColumn`: the note ends on that column, never
 * before its own start (one column at least) and never past the room it has.
 */
export function endDragSpan(input: {
  startColumn: number;
  pointerColumn: number;
  room: number;
}): number {
  const wanted = input.pointerColumn - input.startColumn + 1;
  return Math.max(1, Math.min(Math.max(1, input.room), wanted));
}

/**
 * WHERE A CARRIED NOTE STARTS with the pointer over `pointerColumn`: the grab keeps its offset (a
 * note picked up by its third column stays held by its third column), clamped to the song.
 */
export function carryStartColumn(input: {
  pointerColumn: number;
  grabOffset: number;
  columnCount: number;
}): number {
  const start = input.pointerColumn - input.grabOffset;
  return Math.max(0, Math.min(input.columnCount - 1, start));
}
