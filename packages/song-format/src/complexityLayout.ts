// Pluggable physical Shape / layout adapters for the hand-playability Complexity engine
// (CONTEXT.md: Complexity Layout). To support a new Shape (such as a straight piano or a circular
// pad), implement a ComplexityLayout describing 2D button positions and hand reach without editing
// the core playability scoring math.
import { GAMES, type GameId } from './games.generated.ts';

/** 2D point in key-width units (1 = adjacent key spacing). */
export type LayoutPoint = {
  /** Horizontal coordinate, increasing left to right. */
  readonly x: number;
  /** Vertical coordinate, increasing top to bottom (0 = top row). */
  readonly y: number;
};

/** Physical 2D coordinate of a playable button, in key-width units. */
export type ButtonPosition = LayoutPoint & {
  /** Physical button slot id, used to deduplicate simultaneous presses and detect same-key repeats. */
  readonly slot: number;
};

/** Identity of one voiced note passed to a ComplexityLayout for physical placement. */
export type PlayableNoteRef = {
  /** Button index (0..N-1) on the note's own Track instrument, or Lane index for VSRG charts. */
  readonly button: number;
  /** Nominal Id on the game's Song Grid (same as button for VSRG charts). */
  readonly nominal: number;
  /** Note Number at Basepoint C (noteNumber minus effective Basepoint offset). */
  readonly sounding: number;
  /** Absolute Note Number stored in the song (Basepoint included). */
  readonly noteNumber: number;
};

/**
 * Physical geometry and hand-comfort rules of a Shape. The Complexity engine uses this interface
 * exclusively so every game grid and any future non-grid Shape (e.g. a straight piano) shares the
 * same two-hand strain, coordination, and rhythm engine.
 */
export type ComplexityLayout = {
  readonly id: string;
  /**
   * Fingers one hand plays with. On a Shape's own layout it is the human limit (4: nobody presses
   * with all five, and three is the common most); the engine also grades the song for players who
   * use fewer (beginners play with one finger per hand, or two) by lowering it.
   */
  readonly maxFingersPerHand: number;
  /**
   * Hands the player uses (default 2). With 1, every key goes to the same hand and no chord is
   * split between hands.
   */
  readonly hands?: 1 | 2;
  /**
   * Comfortable 2D diameter (in key-width units) one hand can span without strain.
   * Also sets the normalized movement scale so adjacent steps cost ~0 jump load on any layout.
   */
  readonly oneHandSpan: number;
  /** Maximum horizontal reach (x-span) of a single hand before both hands are required. */
  readonly maxOneHandWidth: number;
  /** Maximum vertical reach (y-span) of a single hand before both hands are required. */
  readonly maxOneHandHeight: number;
  /**
   * Relaxed horizontal width one hand can play across sequentially without shifting the wrist
   * (e.g. ~3.1 on a 3×7 grid for stationary A-S-D-F; ~5.2 on a straight piano for a 5-finger span,
   * while an octave 7.0 requires stretching/shifting). Defaults to `maxOneHandWidth`.
   */
  readonly relaxedHandWidth?: number;
  /**
   * Distance (key-width units) between neighbouring fingers of a resting hand. A hand playing with
   * f fingers reaches (f − 1) × spacing plus a little slack from the keys it last pressed without a
   * finger travelling, so with one finger every change of key is a move; travel beyond it scores
   * Movement & Jumps even when the wrist stays put, as on button grids where two resting hands reach
   * every key. Left undefined where only the wrist shift is movement: lane strips (each finger rests
   * over its own lane) and the piano (a finger position is free, its leaps shift the wrist).
   */
  readonly fingerSpacing?: number;
  /** Horizontal midpoint separating natural left-hand vs right-hand territory. */
  readonly splitX: number;
  /**
   * When true, buttons with `x < splitX` always belong to the left hand and `x >= splitX` always
   * belong to the right hand (e.g. fixed-finger VSRG lane strips).
   */
  readonly fixedSplit?: boolean;
  /** Resolve a voiced note onto a physical 2D position on this layout, or null if unplayable. */
  readonly positionForNote: (note: PlayableNoteRef) => ButtonPosition | null;
  /** Optional layout-specific ergonomic grip cost for >= 2 simultaneous keys held by ONE hand. */
  readonly gripCost?: (positions: readonly ButtonPosition[]) => number;
  /** Optional layout-specific travel distance between two 2D hand coordinates. */
  readonly moveDistance?: (from: LayoutPoint, to: LayoutPoint) => number;
};

export type GridLayoutOptions = {
  readonly id: string;
  readonly columns: number;
  readonly capacity: number;
  /** When set, maps notes by their Nominal Id onto grid slots instead of own Button index. */
  readonly nominalOrder?: readonly number[];
  readonly oneHandSpan?: number;
  readonly maxOneHandWidth?: number;
  readonly maxOneHandHeight?: number;
  readonly relaxedHandWidth?: number;
  readonly fingerSpacing?: number;
  readonly maxFingersPerHand?: number;
};

/** The most fingers a hand plays with: nobody presses with all five, three is the common most. */
export const HUMAN_FINGERS_PER_HAND = 4;

/**
 * Builds a ComplexityLayout for any rectangular rows×columns button grid (Genshin 3×7, 2×7, 2×4;
 * Sky 3×5, 2×4, 2×3, 2×2; or future grid Shapes).
 */
export function createGridLayout(options: GridLayoutOptions): ComplexityLayout {
  const { id, columns, capacity, nominalOrder } = options;
  if (!Number.isInteger(columns) || columns <= 0) {
    throw new RangeError(`Grid layout "${id}" requires a positive integer column count`);
  }
  if (!Number.isInteger(capacity) || capacity <= 0) {
    throw new RangeError(`Grid layout "${id}" requires a positive integer capacity`);
  }
  const rows = Math.max(1, Math.ceil(capacity / columns));
  const nominalToSlot =
    nominalOrder !== undefined
      ? new Map<number, number>(nominalOrder.map((nominal, slot) => [nominal, slot]))
      : null;

  // Hand reach defaults tuned for button-pad grids (3×7, 3×5, 2×7, 2×4, 2×2):
  // - On 3×7 (width 6): one hand comfortably covers ~3 wide × 2 tall (4 adjacent keys = width 3.0).
  // - On 3×5 (width 4): one hand comfortably covers ~2-3 wide × 2 tall (width 2.5).
  // - On 2×4 (width 3): opposite edges (width 3) recruit both hands cleanly.
  const defaultOneHandSpan = columns >= 7 ? 2.6 : columns >= 5 ? 2.35 : 2.15;
  const defaultMaxWidth =
    columns >= 7 ? 3.2 : columns >= 5 ? 2.6 : columns >= 4 ? 2.4 : Math.max(2.1, columns - 1);
  const defaultMaxHeight = rows >= 3 ? 2.15 : Math.max(1.2, rows - 1 + 0.15);

  return {
    id,
    maxFingersPerHand: options.maxFingersPerHand ?? HUMAN_FINGERS_PER_HAND,
    oneHandSpan: options.oneHandSpan ?? defaultOneHandSpan,
    maxOneHandWidth: options.maxOneHandWidth ?? defaultMaxWidth,
    maxOneHandHeight: options.maxOneHandHeight ?? defaultMaxHeight,
    relaxedHandWidth: options.relaxedHandWidth ?? defaultMaxWidth,
    // Neighbouring fingers rest on neighbouring buttons.
    fingerSpacing: options.fingerSpacing ?? 1,
    splitX: (columns - 1) / 2,
    positionForNote(note: PlayableNoteRef): ButtonPosition | null {
      const slot = nominalToSlot !== null ? (nominalToSlot.get(note.nominal) ?? -1) : note.button;
      if (slot < 0 || slot >= capacity) return null;
      return {
        x: slot % columns,
        y: Math.floor(slot / columns),
        slot,
      };
    },
  };
}

export type PianoLayoutOptions = {
  readonly id?: string;
  /** Lowest MIDI pitch on the keyboard (default 21 = A0, full 88-key piano). */
  readonly lowestMidi?: number;
  /** Highest MIDI pitch on the keyboard (default 108 = C8, full 88-key piano). */
  readonly highestMidi?: number;
  /** Center split MIDI note separating left and right hands (default 60 = middle C). */
  readonly splitMidi?: number;
  /** Whether to place notes using Basepoint-included `noteNumber` (default true) or `sounding`. */
  readonly useAbsolutePitch?: boolean;
};

// Semitone offset within an octave -> white-key horizontal coordinate (black keys sit at half-steps).
const PIANO_X_IN_OCTAVE = [0, 0.5, 1, 1.5, 2, 3, 3.5, 4, 4.5, 5, 5.5, 6] as const;
const PIANO_IS_BLACK = [
  false,
  true,
  false,
  true,
  false,
  false,
  true,
  false,
  true,
  false,
  true,
  false,
] as const;

function midiToPianoX(midi: number): number {
  const octave = Math.floor(midi / 12);
  const pc = ((midi % 12) + 12) % 12;
  return octave * 7 + (PIANO_X_IN_OCTAVE[pc] ?? 0);
}

/**
 * Builds a ComplexityLayout for a straight chromatic piano keyboard: white keys spaced 1 unit apart
 * horizontally at y = 0, black keys offset at half-steps at y = -0.65. An 88-key default range
 * (A0..C8, MIDI 21..108) covers every shipped instrument including Sky Contrabass (C1..C3) and
 * Genshin Ukulele chord buttons. A relaxed 5-finger position (~5 white keys = a 6th) requires zero
 * hand shifting, whereas an octave (7 white keys) incurs real horizontal leap/stretch cost.
 */
export function createPianoLayout(options: PianoLayoutOptions = {}): ComplexityLayout {
  const id = options.id ?? 'straight-piano';
  const lowestMidi = options.lowestMidi ?? 21;
  const highestMidi = options.highestMidi ?? 108;
  const splitMidi = options.splitMidi ?? 60;
  const useAbsolutePitch = options.useAbsolutePitch ?? true;
  const originX = midiToPianoX(lowestMidi);
  const splitX = midiToPianoX(splitMidi) - originX;

  return {
    id,
    maxFingersPerHand: HUMAN_FINGERS_PER_HAND,
    oneHandSpan: 7.0,
    maxOneHandWidth: 7.6,
    maxOneHandHeight: 1.5,
    // 5-finger position (C..G = 4 white keys, up to a 6th = 5 white keys) stays stationary;
    // alternating octaves (7 white keys) stretches/shifts the hand.
    relaxedHandWidth: 5.1,
    splitX,
    positionForNote(note: PlayableNoteRef): ButtonPosition | null {
      const midi = useAbsolutePitch ? note.noteNumber : note.sounding;
      if (midi < lowestMidi || midi > highestMidi) return null;
      const pc = ((midi % 12) + 12) % 12;
      return {
        x: midiToPianoX(midi) - originX,
        y: PIANO_IS_BLACK[pc] ? -0.65 : 0,
        slot: midi,
      };
    },
    gripCost(positions: readonly ButtonPosition[]): number {
      if (positions.length <= 1) return 0;
      let minX = Infinity;
      let maxX = -Infinity;
      let hasBlack = false;
      let hasWhite = false;
      for (const pos of positions) {
        if (pos.x < minX) minX = pos.x;
        if (pos.x > maxX) maxX = pos.x;
        if (pos.y < 0) hasBlack = true;
        else hasWhite = true;
      }
      const span = maxX - minX;
      const stretchRatio = span / 7.0;
      const stretch =
        stretchRatio <= 0.55 ? stretchRatio * 0.45 : 0.25 + (stretchRatio - 0.55) * 2.1;
      const mix = hasBlack && hasWhite ? 0.22 : 0;
      return stretch + mix;
    },
  };
}

/**
 * Builds a 1×N horizontal Lane-strip layout for VSRG charts (`vsrg-4k`, `vsrg-6k`) with fixed
 * left/right hand assignment (left half of lanes -> left hand, right half -> right hand) and
 * fingers resting over their own lanes (zero wrist jump within a half).
 */
export function createLaneStripLayout(lanes: number): ComplexityLayout {
  if (!Number.isInteger(lanes) || lanes <= 0) {
    throw new RangeError(`Lane strip layout requires a positive integer lane count`);
  }
  const half = Math.max(1, Math.ceil(lanes / 2));
  return {
    id: `vsrg-${lanes}k`,
    maxFingersPerHand: HUMAN_FINGERS_PER_HAND,
    oneHandSpan: Math.max(1.5, half),
    maxOneHandWidth: Math.max(1.1, half - 0.8),
    maxOneHandHeight: 0.5,
    relaxedHandWidth: Math.max(1.1, half - 0.8),
    splitX: (lanes - 1) / 2,
    fixedSplit: true,
    positionForNote(note: PlayableNoteRef): ButtonPosition | null {
      if (note.button < 0 || note.button >= lanes) return null;
      return { x: note.button, y: 0, slot: note.button };
    },
  };
}

const cachedGameLayouts = new Map<string, ComplexityLayout>();

/**
 * Returns the ComplexityLayout for a shipped game's Shape:
 * - `mode: 'button'` places each note at its instrument's own Button on `shapeId`;
 * - `mode: 'nominal'` places each note by Nominal Id onto the game's canonical Song Grid
 *   (used when a song mixes audible Tracks of different Shapes).
 */
export function layoutForGameShape(
  gameId: GameId,
  shapeId: string,
  mode: 'button' | 'nominal'
): ComplexityLayout {
  const game = GAMES[gameId];
  const resolvedId = Object.hasOwn(game.shapes, shapeId) ? shapeId : game.canonicalShape;
  const cacheKey = `${gameId}:${resolvedId}:${mode}`;
  const existing = cachedGameLayouts.get(cacheKey);
  if (existing !== undefined) return existing;

  const shape = game.shapes[resolvedId];
  const capacity = shape?.capacity ?? game.canonicalNoteIds.length;
  const columns = shape?.columns ?? game.gridColumns;
  const layout = createGridLayout({
    id: resolvedId,
    columns,
    capacity,
    ...(mode === 'nominal' ? { nominalOrder: game.canonicalNoteIds } : {}),
  });
  cachedGameLayouts.set(cacheKey, layout);
  return layout;
}
