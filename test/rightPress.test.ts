/**
 * THE RIGHT PRESS ON THE COMPOSER CANVAS (CONTEXT.md: Carried Note, End Drag), in its two pixi-free
 * halves: rightPress.ts decides what a press is about and where a held note stands, carryEdits.ts
 * makes the one write it ends in. The renderer that drives both is behind a dynamic pixi import, so
 * the rules are pinned here; the pointer and the drawing are checked in the browser.
 *
 * Instruments are picked by what their config says (sustain or not, how many buttons), never by
 * game, so the file runs unchanged for every game.
 */
import { describe, expect, it } from 'vite-plus/test';
import { ComposedSong, INSTRUMENTS, NoteColumn } from './imports';
import {
  END_HANDLE_FRACTION,
  carryStartColumn,
  compressedCarryRows,
  endDragSpan,
  findPressedNote,
  isOnEndHandle,
  nearestVoicedRow,
  proCarryRows,
  spanRoomAt,
} from '$cmp/pages/Composer/rightPress';
import { dropCarriedNote, endDragNote, toggleRightPress } from '$cmp/pages/Composer/carryEdits';
import { editableZone, proViewAxis, rowForNumber } from '$cmp/pages/Composer/proViewGeometry';
import { instrumentSupportsSustain } from '$core/Songs/midiImport';
import { buttonToNumber } from '$core/Songs/noteIds';
import {
  EDGE_CREEP_TOP_COLUMNS_PER_SECOND,
  RULER_EDGE_SCROLL_MAX_COLUMNS_PER_SECOND,
  rulerEdgeScrollAt,
} from '$cmp/pages/Composer/columnRuler';

const SUSTAINING = INSTRUMENTS.find((name) => instrumentSupportsSustain(name));
const PLAIN = INSTRUMENTS.find((name) => !instrumentSupportsSustain(name)) ?? INSTRUMENTS[0];

/** The first few Note Numbers the plain instrument's buttons write at C. */
function numbers(count: number): number[] {
  const out: number[] = [];
  for (let button = 0; out.length < count; button++) {
    const number = buttonToNumber(PLAIN, 'C', button);
    if (number === null) break;
    out.push(number);
  }
  return out;
}

function song(): ComposedSong {
  const composed = new ComposedSong('right press', [PLAIN, PLAIN]);
  composed.pitch = 'C';
  composed.attachHistory();
  while (composed.columns.length < 24) composed.addColumns(8, composed.columns.length);
  return composed;
}

/** Every note of one track as [column, number, span], in column order. */
function notesOf(composed: ComposedSong, trackIndex: number): Array<[number, number, number]> {
  return composed.columns.flatMap((column, index) =>
    column.notesOfTrack(trackIndex).map((note) => [index, note.id, note.span] as [number, number, number])
  );
}

describe('the rows a right press stands on', () => {
  it('maps every voiced Compressed View row back to the number it writes', () => {
    const rows = compressedCarryRows(PLAIN, 'C');
    expect(rows.voiced.length).toBeGreaterThan(0);
    for (const row of rows.voiced) {
      const number = rows.numberAt.get(row)!;
      //a row's number draws on that same row - pressing a row writes what its key writes
      expect(rows.rowOf(number)).toBe(row);
    }
    expect([...rows.voiced]).toEqual([...rows.voiced].sort((a, b) => a - b));
  });

  it('is the Editable Zone in the Pro View, one axis row per addable number', () => {
    const axis = proViewAxis();
    const rows = proCarryRows(PLAIN, 'C', axis);
    const zone = editableZone(PLAIN, 'C');
    expect(rows.voiced.length).toBe(zone.numbers.size);
    for (const number of zone.numbers) {
      expect(rows.numberAt.get(rowForNumber(axis, number))).toBe(number);
    }
  });

  it('snaps to the nearest voiced row, the upper one on a tie, and clamps past either end', () => {
    const voiced = [2, 4, 9];
    expect(nearestVoicedRow(4, voiced)).toBe(4);
    expect(nearestVoicedRow(3, voiced)).toBe(2);
    expect(nearestVoicedRow(7, voiced)).toBe(9);
    expect(nearestVoicedRow(-5, voiced)).toBe(2);
    expect(nearestVoicedRow(40, voiced)).toBe(9);
    expect(nearestVoicedRow(3, [])).toBeNull();
  });
});

describe('what a right press lands on', () => {
  const rowOf = (number: number) => number;
  function columns(): NoteColumn[] {
    const list = Array.from({ length: 10 }, () => new NoteColumn());
    list[2].addNote(0, 60, 3); //track 0, covers 2..4
    list[3].addNote(1, 62, 1); //another track
    list[6].addNote(0, 64, 1);
    return list;
  }
  const press = (column: number, row: number, trackIndex = 0) =>
    findPressedNote({
      columns: columns(),
      column,
      row,
      trackIndex,
      maxSpan: 3,
      rowOf,
      preferredNumber: null,
    });

  it('finds the note by any cell of its span', () => {
    expect(press(2, 60)).toEqual({ startColumn: 2, number: 60, span: 3 });
    expect(press(4, 60)).toEqual({ startColumn: 2, number: 60, span: 3 });
    expect(press(5, 60)).toBeNull();
  });

  it("never answers another track's note: that cell is empty to this track", () => {
    expect(press(3, 62)).toBeNull();
    expect(press(3, 62, 1)).toEqual({ startColumn: 3, number: 62, span: 1 });
  });

  it('puts the end handle on the right third of the last column, on instruments with Sustain', () => {
    const note = { startColumn: 2, number: 60, span: 3 };
    if (SUSTAINING) {
      const at = (column: number, fraction: number) =>
        isOnEndHandle({ note, column, fraction, instrumentName: SUSTAINING });
      expect(at(4, END_HANDLE_FRACTION)).toBe(true);
      expect(at(4, END_HANDLE_FRACTION - 0.01)).toBe(false);
      expect(at(3, 0.9)).toBe(false);
      //a one-column note has one too
      expect(
        isOnEndHandle({
          note: { startColumn: 6, number: 64, span: 1 },
          column: 6,
          fraction: 0.8,
          instrumentName: SUSTAINING,
        })
      ).toBe(true);
    }
    expect(isOnEndHandle({ note, column: 4, fraction: 0.9, instrumentName: PLAIN })).toBe(false);
  });
});

describe('how long a held note may be', () => {
  it('reaches up to the next note of its number, looking through the lifted one', () => {
    const list = Array.from({ length: 10 }, () => new NoteColumn());
    list[6].addNote(0, 60, 1);
    expect(spanRoomAt({ columns: list, startColumn: 2, trackIndex: 0, number: 60 })).toBe(4);
    expect(
      spanRoomAt({
        columns: list,
        startColumn: 2,
        trackIndex: 0,
        number: 60,
        ignore: { column: 6, number: 60 },
      })
    ).toBe(8);
    expect(spanRoomAt({ columns: list, startColumn: 2, trackIndex: 0, number: 61 })).toBe(8);
  });

  it('ends an End Drag on the pointer column, never before the start or past the room', () => {
    expect(endDragSpan({ startColumn: 2, pointerColumn: 5, room: 8 })).toBe(4);
    expect(endDragSpan({ startColumn: 2, pointerColumn: 0, room: 8 })).toBe(1);
    expect(endDragSpan({ startColumn: 2, pointerColumn: 20, room: 3 })).toBe(3);
  });

  it('keeps a carry’s grab offset, clamped to the song', () => {
    expect(carryStartColumn({ pointerColumn: 7, grabOffset: 2, columnCount: 10 })).toBe(5);
    expect(carryStartColumn({ pointerColumn: 1, grabOffset: 2, columnCount: 10 })).toBe(0);
    expect(carryStartColumn({ pointerColumn: 15, grabOffset: 0, columnCount: 10 })).toBe(9);
  });
});

describe('the write a right press ends in', () => {
  const [a, b] = numbers(2);

  it('toggles: adds on an empty cell, removes the note, refuses a tail', () => {
    const composed = song();
    expect(toggleRightPress(composed, { trackIndex: 0, kind: 'add', column: 1, number: a })).toBe(true);
    expect(notesOf(composed, 0)).toEqual([[1, a, 1]]);
    composed.setNoteSpan(1, 0, a, 3);
    expect(toggleRightPress(composed, { trackIndex: 0, kind: 'add', column: 2, number: a })).toBe(false);
    expect(toggleRightPress(composed, { trackIndex: 0, kind: 'remove', column: 1, number: a })).toBe(true);
    expect(notesOf(composed, 0)).toEqual([]);
  });

  it('drops a new note with Duration 1, and a moved one keeps its Duration', () => {
    const composed = song();
    dropCarriedNote(composed, { trackIndex: 0, origin: null, column: 3, number: a, span: 1 });
    composed.setNoteSpan(3, 0, a, 2);
    dropCarriedNote(composed, {
      trackIndex: 0,
      origin: { column: 3, number: a },
      column: 8,
      number: b,
      span: 2,
    });
    expect(notesOf(composed, 0)).toEqual([[8, b, 2]]);
  });

  it('undoes a whole move as ONE Undo Step', () => {
    const composed = song();
    composed.addNoteAt(3, 0, a);
    dropCarriedNote(composed, {
      trackIndex: 0,
      origin: { column: 3, number: a },
      column: 6,
      number: b,
      span: 1,
    });
    expect(notesOf(composed, 0)).toEqual([[6, b, 1]]);
    composed.undo();
    expect(notesOf(composed, 0)).toEqual([[3, a, 1]]);
  });

  it('writes nothing when the note goes back where it was, or is gone', () => {
    const composed = song();
    composed.addNoteAt(3, 0, a);
    expect(
      dropCarriedNote(composed, { trackIndex: 0, origin: { column: 3, number: a }, column: 3, number: a, span: 1 })
    ).toBe(false);
    expect(
      dropCarriedNote(composed, { trackIndex: 0, origin: { column: 9, number: a }, column: 4, number: a, span: 1 })
    ).toBe(false);
    expect(notesOf(composed, 0)).toEqual([[3, a, 1]]);
  });

  it('follows paste: merges onto a same-number note keeping the longer, cuts a tail it lands in', () => {
    const composed = song();
    composed.addNoteAt(2, 0, a, 4); //covers 2..5
    composed.addNoteAt(10, 0, b, 1);
    //into the tail of the long note: the long note ends before the drop
    dropCarriedNote(composed, { trackIndex: 0, origin: null, column: 4, number: a, span: 1 });
    expect(notesOf(composed, 0)).toEqual([
      [2, a, 2],
      [4, a, 1],
      [10, b, 1],
    ]);
    //onto the same number in the same cell: one note, the longer Duration
    composed.addNoteAt(12, 0, b, 1);
    dropCarriedNote(composed, {
      trackIndex: 0,
      origin: { column: 12, number: b },
      column: 10,
      number: b,
      span: 1,
    });
    expect(notesOf(composed, 0)).toEqual([
      [2, a, 2],
      [4, a, 1],
      [10, b, 1],
    ]);
  });

  it('cuts the dropped note short before a later note of its number', () => {
    const composed = song();
    composed.addNoteAt(6, 0, a, 1);
    dropCarriedNote(composed, { trackIndex: 0, origin: null, column: 3, number: a, span: 5 });
    expect(notesOf(composed, 0)).toEqual([
      [3, a, 3],
      [6, a, 1],
    ]);
  });

  it('sets an End Drag’s Duration within the room before the next note', () => {
    const composed = song();
    composed.addNoteAt(2, 0, a, 1);
    composed.addNoteAt(6, 0, a, 1);
    expect(endDragNote(composed, { trackIndex: 0, startColumn: 2, number: a, span: 3 })).toBe(true);
    expect(endDragNote(composed, { trackIndex: 0, startColumn: 2, number: a, span: 9 })).toBe(true);
    expect(notesOf(composed, 0)[0]).toEqual([2, a, 4]);
    expect(endDragNote(composed, { trackIndex: 0, startColumn: 2, number: a, span: 4 })).toBe(false);
  });
});

describe('the edge creep past the canvas', () => {
  const at = (x: number, outer = true) =>
    rulerEdgeScrollAt({
      x,
      stripInset: 30,
      canvasWidth: 1000,
      bandWidth: 40,
      ...(outer ? { outerLeft: -200, outerRight: 1100 } : {}),
    });

  it('is the band’s top speed at its outer limit, the shared top speed at the window’s edge', () => {
    expect(at(30)?.speed).toBe(RULER_EDGE_SCROLL_MAX_COLUMNS_PER_SECOND);
    expect(at(1000)?.speed).toBe(RULER_EDGE_SCROLL_MAX_COLUMNS_PER_SECOND);
    expect(at(-200)).toEqual({ direction: -1, speed: EDGE_CREEP_TOP_COLUMNS_PER_SECOND });
    expect(at(1100)).toEqual({ direction: 1, speed: EDGE_CREEP_TOP_COLUMNS_PER_SECOND });
    expect(at(5000)?.speed).toBe(EDGE_CREEP_TOP_COLUMNS_PER_SECOND);
  });

  it('ramps each side over its own room, so both reach one top speed', () => {
    const mid = (RULER_EDGE_SCROLL_MAX_COLUMNS_PER_SECOND + EDGE_CREEP_TOP_COLUMNS_PER_SECOND) / 2;
    //left room is 230px (30 → -200), right room is 100px (1000 → 1100)
    expect(at(30 - 115)?.speed).toBeCloseTo(mid);
    expect(at(1000 + 50)?.speed).toBeCloseTo(mid);
  });

  it('stays at the band’s top speed for a caller that passes no window', () => {
    expect(at(-200, false)?.speed).toBe(RULER_EDGE_SCROLL_MAX_COLUMNS_PER_SECOND);
    expect(at(5000, false)?.speed).toBe(RULER_EDGE_SCROLL_MAX_COLUMNS_PER_SECOND);
  });
});
