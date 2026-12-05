// Song Complexity: layout-aware "how hard it is to play by hand" metric (CONTEXT.md).
// Design rationale and calibration decisions live in docs/superpowers/specs/2026-12-03-song-complexity-design.md.
// This module imports no runtime zod code so browser pages can import `@specy/song-format/complexity`
// without pulling schema validation into their bundles.
import {
  createLaneStripLayout,
  layoutForGameShape,
  type ButtonPosition,
  type ComplexityLayout,
  type LayoutPoint,
} from './complexityLayout.ts';
import { songGame } from './facts.ts';
import { GAME_IDS, GAMES, type GameId } from './games.generated.ts';
import { PITCHES } from './limits.ts';
import type { ComposedSongFile, RecordedSongFile, SongFile, VsrgSongFile } from './schema.ts';

export const COMPLEXITY_LEVELS = [1, 2, 3, 4, 5] as const;
export type ComplexityLevel = (typeof COMPLEXITY_LEVELS)[number];

export const COMPLEXITY_PILLARS = ['pace', 'chords', 'jumps', 'hands', 'rhythm'] as const;
export type ComplexityPillar = (typeof COMPLEXITY_PILLARS)[number];

export const HAND_STYLES = ['one-hand', 'either', 'two-hands'] as const;
export type HandStyle = (typeof HAND_STYLES)[number];

export const BEYOND_HUMAN_REASONS = ['too-many-keys', 'unreachable-span', 'extreme-speed'] as const;
export type BeyondHumanReason = (typeof BEYOND_HUMAN_REASONS)[number];

export type ComplexityBreakdown = {
  /** Each playability pillar normalized to 0..10 (rounded to 2 decimals). */
  readonly pillars: Readonly<Record<ComplexityPillar, number>>;
  /** Strongest pillars explaining why the song is hard (up to 3, empty for Level-1 songs). */
  readonly drivers: readonly ComplexityPillar[];
  /** Whether the song plays comfortably one-handed, either way, or requires both hands. */
  readonly handStyle: HandStyle;
  /** The ComplexityLayout id used to score the song (e.g. 'genshin-3x7', 'sky-3x5'). */
  readonly layout: string;
  /** True when passages exceed typical human hand reach, finger count, or per-hand tap limits. */
  readonly beyondHuman: boolean;
  /** Specific physical limits exceeded when `beyondHuman` is true (empty otherwise). */
  readonly beyondHumanReasons: readonly BeyondHumanReason[];
};

export type Complexity = {
  /** Overall 1..5 grade (Very easy .. Very hard) for cards, filters, and at-a-glance display. */
  readonly level: ComplexityLevel;
  /** Continuous composite difficulty score (>= 0, rounded to 2 decimals). */
  readonly score: number;
  /** Structured explanation of why the song is hard, for the Song page and Publish preview. */
  readonly breakdown: ComplexityBreakdown;
};

export type ComplexityOptions = {
  /** Evaluate the song on an explicit ComplexityLayout instead of the song's own Shape(s). */
  readonly layout?: ComplexityLayout;
};

/**
 * Notes closer than this to the first note of a group are pressed together. Matches the app's
 * Chunk window (SIMULTANEOUS_NOTE_THRESHOLD_MS).
 */
export const CHUNK_WINDOW_MS = 50;

/** Disjoint active analysis section duration, in ms. */
export const COMPLEXITY_WINDOW_MS = 1500;
/** Step between active analysis sections, in ms (disjoint so short 1s spikes cannot echo across 6 windows). */
export const COMPLEXITY_STEP_MS = 1500;
/** Silent gap duration (ms) that splits active music into separate segments. */
const SILENCE_GAP_MS = 3000;
/** Minimum effective span (ms) so tiny snippets do not over-spike. */
const MIN_EFFECTIVE_SPAN_MS = 4500;
/** Hard cap on sampled sections per song so extreme low-BPM / sparse files stay bounded. */
const MAX_WINDOWS = 100_000;
/** Release tolerance (ms) so legato transitions ending right at the next onset do not count as held. */
const LEGATO_TOLERANCE_MS = 25;

/** Exponential decay time constant (ms) for per-hand and global press strain. */
const HAND_STRAIN_DECAY_MS = 240;
/** Exponential decay time constant (ms) for same-button repeat (jack / trill) strain. */
const JACK_STRAIN_DECAY_MS = 200;
/** Per-note human timing jitter slack (ms) so recorded micro-timing is not graded as rhythmic chaos. */
const RHYTHM_JITTER_MS = 25;

/**
 * Importance weights per pillar when combining into the overall score. Pace leads, closely followed
 * by Chords & Holds, Movement & Jumps, and Two-Hand Coordination; Rhythm shapes difficulty without
 * turning a slow quirky melody into "Very hard" alone.
 */
export const PILLAR_WEIGHTS: Readonly<Record<ComplexityPillar, number>> = {
  pace: 1.0,
  chords: 0.86,
  jumps: 0.82,
  hands: 0.78,
  rhythm: 0.52,
};

/**
 * osu!-style Minkowski exponent for combining weighted pillars: at p = 2.45 the worst/dominant
 * pillar clearly takes precedence (keeping Hero grades aligned with their top pillars) while
 * strong secondary pillars still meaningfully raise the overall grade.
 */
export const COMBINATION_EXPONENT = 2.45;

/** Composite score cutoffs from level 1->2 up to level 4->5. */
export const SCORE_LEVEL_EDGES = [1.8, 3.4, 5.2, 7.2] as const;

/** Per-pillar 0..10 cutoffs aligned with SCORE_LEVEL_EDGES for 5-diamond UI readouts. */
export const PILLAR_LEVEL_EDGES = [1.35, 3.0, 4.6, 6.6] as const;

type ResolvedEvent = {
  readonly timeMs: number;
  readonly sustainMs: number;
  readonly pos: ButtonPosition;
};

type PlayableChunk = {
  readonly timeMs: number;
  readonly pressed: readonly { readonly pos: ButtonPosition; readonly sustainMs: number }[];
  readonly held: readonly ButtonPosition[];
  readonly occupied: readonly ButtonPosition[];
};

type HandChoice = {
  readonly left: readonly ButtonPosition[];
  readonly right: readonly ButtonPosition[];
  readonly leftPressed: boolean;
  readonly rightPressed: boolean;
  readonly leftMove: number;
  readonly rightMove: number;
  readonly leftDtMs: number;
  readonly rightDtMs: number;
  readonly twoHandRequired: boolean;
  readonly impossibleSpan: boolean;
  readonly fingerOverload: number;
  readonly gripLoad: number;
  readonly sustainOverlap: number;
  readonly stretchedOneHand: boolean;
};

const EMPTY_HELD_ENDS: ReadonlyMap<number, number> = new Map();

type HandBox = {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  lastPressMs: number;
  /** Map of slot -> hold end timestamp for sustained keys held by this hand. */
  heldEnds: ReadonlyMap<number, number>;
};

type BoxBounds = {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly spanX: number;
  readonly spanY: number;
  readonly diameter: number;
};

const PITCH_INDEX = new Map<string, number>(PITCHES.map((pitch, index) => [pitch, index]));

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function defaultMoveDistance(from: LayoutPoint, to: LayoutPoint): number {
  return Math.hypot(to.x - from.x, to.y - from.y);
}

function centroidOf(positions: readonly ButtonPosition[]): LayoutPoint {
  let sx = 0;
  let sy = 0;
  for (const pos of positions) {
    sx += pos.x;
    sy += pos.y;
  }
  const n = positions.length || 1;
  return { x: sx / n, y: sy / n };
}

/** O(1) exact diameter for small hand clusters (<= 5 fingers), O(K) bounding diagonal above. */
function boundsOf(positions: readonly ButtonPosition[]): BoxBounds {
  const len = positions.length;
  if (len === 0) {
    return { minX: 0, maxX: 0, minY: 0, maxY: 0, spanX: 0, spanY: 0, diameter: 0 };
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < len; i++) {
    const pos = positions[i];
    if (pos === undefined) continue;
    if (pos.x < minX) minX = pos.x;
    if (pos.x > maxX) maxX = pos.x;
    if (pos.y < minY) minY = pos.y;
    if (pos.y > maxY) maxY = pos.y;
  }
  const spanX = maxX - minX;
  const spanY = maxY - minY;
  let diameter = Math.hypot(spanX, spanY);
  if (len <= 5) {
    diameter = 0;
    for (let i = 0; i < len; i++) {
      const a = positions[i];
      if (a === undefined) continue;
      for (let j = i + 1; j < len; j++) {
        const b = positions[j];
        if (b === undefined) continue;
        const d = Math.hypot(b.x - a.x, b.y - a.y);
        if (d > diameter) diameter = d;
      }
    }
  }
  return { minX, maxX, minY, maxY, spanX, spanY, diameter };
}

function defaultGripCost(
  positions: readonly ButtonPosition[],
  bounds: BoxBounds,
  layout: ComplexityLayout
): number {
  if (positions.length <= 1) return 0;
  const spanScale = Math.max(layout.oneHandSpan, 0.5);
  const ratio = bounds.diameter / spanScale;
  const baseStretch = ratio <= 0.6 ? ratio * 0.4 : 0.24 + (ratio - 0.6) * 1.8;
  // Stretching diagonally across both axes inside one hand is more awkward than a straight line.
  const normSpanX = bounds.spanX / spanScale;
  const normSpanY = bounds.spanY / spanScale;
  const diagonal = normSpanX > 0.2 && normSpanY > 0.2 ? 0.42 * Math.min(normSpanX, normSpanY) : 0;
  return baseStretch + diagonal;
}

function columnStarts(song: ComposedSongFile, gameId: GameId): number[] {
  const multipliers = GAMES[gameId].tempoChangers;
  const msPerBeat = 60000 / song.bpm;
  const starts = [0];
  let exact = 0;
  for (const tempo of song.columnTempos) {
    exact += msPerBeat * (multipliers[tempo] ?? 1);
    starts.push(exact);
  }
  return starts;
}

/**
 * Extracts audible, voiced notes from a composed or recorded song, resolving each note onto the
 * chosen ComplexityLayout and retaining Sustain duration only on instruments that declare Sustain.
 */
function extractSongEvents(
  song: ComposedSongFile | RecordedSongFile,
  gameId: GameId,
  layoutOverride: ComplexityLayout | undefined
): { layout: ComplexityLayout; events: ResolvedEvent[] } {
  const game = GAMES[gameId];
  const hasSolo = song.tracks.some((track) => track.instrument.solo);
  const starts = song.type === 'composed' ? columnStarts(song, gameId) : null;
  const lastCol = starts !== null ? starts.length - 1 : 0;

  type RawVoiced = {
    timeMs: number;
    sustainMs: number;
    button: number;
    nominal: number;
    sounding: number;
    noteNumber: number;
    shape: string;
  };

  const voiced: RawVoiced[] = [];
  const shapesSeen = new Set<string>();

  for (const track of song.tracks) {
    const inst = track.instrument;
    if (inst.muted) continue;
    if (hasSolo && !inst.solo) continue;
    if (!Object.hasOwn(game.instruments, inst.name)) continue;

    const rule = game.instruments[inst.name];
    if (rule === undefined) continue;

    const effectivePitch = inst.pitch === '' ? song.pitch : inst.pitch;
    const basepointOffset = PITCH_INDEX.get(effectivePitch) ?? 0;

    const soundingToButton = new Map<number, number>();
    for (let button = 0; button < rule.soundings.length; button++) {
      const sounding = rule.soundings[button];
      if (sounding !== undefined && !soundingToButton.has(sounding)) {
        soundingToButton.set(sounding, button);
      }
    }

    let trackHasVoiced = false;
    if (song.type === 'composed' && starts !== null) {
      for (const [column, noteNumber, span = 1] of track.notes) {
        const sounding = noteNumber - basepointOffset;
        const button = soundingToButton.get(sounding);
        if (button === undefined) continue; // Stranded Note: skipped at playback.
        const nominal = rule.nominals[button];
        if (nominal === undefined) continue;
        const timeMs = Math.round(starts[Math.min(column, lastCol)] ?? 0);
        const endMs = Math.round(starts[Math.min(column + span, lastCol)] ?? 0);
        const durationMs = span > 1 ? Math.max(0, endMs - timeMs) : 0;
        voiced.push({
          timeMs,
          sustainMs: rule.sustain ? durationMs : 0,
          button,
          nominal,
          sounding,
          noteNumber,
          shape: rule.shape,
        });
        trackHasVoiced = true;
      }
    } else if (song.type === 'recorded') {
      for (const [noteNumber, timeMs, durationMs = 0] of track.notes) {
        const sounding = noteNumber - basepointOffset;
        const button = soundingToButton.get(sounding);
        if (button === undefined) continue; // Stranded Note: skipped at playback.
        const nominal = rule.nominals[button];
        if (nominal === undefined) continue;
        voiced.push({
          timeMs,
          sustainMs: rule.sustain ? durationMs : 0,
          button,
          nominal,
          sounding,
          noteNumber,
          shape: rule.shape,
        });
        trackHasVoiced = true;
      }
    }
    if (trackHasVoiced) shapesSeen.add(rule.shape);
  }

  let layout: ComplexityLayout;
  if (layoutOverride !== undefined) {
    layout = layoutOverride;
  } else if (shapesSeen.size === 1) {
    const [onlyShape] = shapesSeen;
    layout = layoutForGameShape(gameId, onlyShape ?? game.canonicalShape, 'button');
  } else {
    layout = layoutForGameShape(gameId, game.canonicalShape, 'nominal');
  }

  const events: ResolvedEvent[] = [];
  for (const item of voiced) {
    const pos = layout.positionForNote({
      button: item.button,
      nominal: item.nominal,
      sounding: item.sounding,
      noteNumber: item.noteNumber,
    });
    if (pos === null) continue;
    events.push({ timeMs: item.timeMs, sustainMs: item.sustainMs, pos });
  }
  return { layout, events };
}

function extractVsrgEvents(
  song: VsrgSongFile,
  layoutOverride: ComplexityLayout | undefined
): { layout: ComplexityLayout; events: ResolvedEvent[] } {
  const layout = layoutOverride ?? createLaneStripLayout(song.keys);
  const events: ResolvedEvent[] = [];
  for (const track of song.tracks) {
    for (const [lane, timeMs, durationMs] of track.hitObjects) {
      const pos = layout.positionForNote({
        button: lane,
        nominal: lane,
        sounding: lane,
        noteNumber: lane,
      });
      if (pos === null) continue;
      events.push({ timeMs, sustainMs: durationMs, pos });
    }
  }
  return { layout, events };
}

/**
 * Merges notes into 50ms Chunks, deduplicating identical simultaneous buttons and tracking active
 * held notes (from Sustain instruments or VSRG holds) that remain down when each Chunk starts.
 * Re-pressing a held button releases the prior hold immediately so no ghost hold can leak.
 */
function buildChunks(events: readonly ResolvedEvent[]): PlayableChunk[] {
  if (events.length === 0) return [];
  const sorted = [...events].sort((a, b) => a.timeMs - b.timeMs || a.pos.slot - b.pos.slot);

  const chunks: PlayableChunk[] = [];
  const activeHolds = new Map<number, { pos: ButtonPosition; endMs: number }>();

  let index = 0;
  while (index < sorted.length) {
    const head = sorted[index];
    if (head === undefined) break;

    const next = sorted[index + 1];
    let pressed: { readonly pos: ButtonPosition; readonly sustainMs: number }[];
    if (next === undefined || next.timeMs - head.timeMs >= CHUNK_WINDOW_MS) {
      pressed = [{ pos: head.pos, sustainMs: head.sustainMs }];
      index++;
    } else {
      const pressedMap = new Map<number, { pos: ButtonPosition; sustainMs: number }>();
      while (index < sorted.length) {
        const current = sorted[index];
        if (current === undefined || current.timeMs - head.timeMs >= CHUNK_WINDOW_MS) break;
        const prior = pressedMap.get(current.pos.slot);
        if (prior === undefined || current.sustainMs > prior.sustainMs) {
          pressedMap.set(current.pos.slot, { pos: current.pos, sustainMs: current.sustainMs });
        }
        index++;
      }
      pressed = [...pressedMap.values()];
    }

    let held: ButtonPosition[] = [];
    if (activeHolds.size > 0) {
      held = [];
      for (const [slot, hold] of activeHolds.entries()) {
        const rePressed = pressed.some((item) => item.pos.slot === slot);
        if (hold.endMs <= head.timeMs + LEGATO_TOLERANCE_MS || rePressed) {
          // Expired naturally, or physically released to re-press this button.
          activeHolds.delete(slot);
        } else {
          held.push(hold.pos);
        }
      }
    }

    const firstPressed = pressed[0];
    const occupied: ButtonPosition[] =
      held.length === 0
        ? pressed.length === 1 && firstPressed !== undefined
          ? [firstPressed.pos]
          : pressed.map((item) => item.pos)
        : [...pressed.map((item) => item.pos), ...held];

    chunks.push({ timeMs: head.timeMs, pressed, held, occupied });

    for (const item of pressed) {
      if (item.sustainMs > LEGATO_TOLERANCE_MS) {
        activeHolds.set(item.pos.slot, {
          pos: item.pos,
          endMs: head.timeMs + item.sustainMs,
        });
      }
    }
  }

  return chunks;
}

function handFits(
  positions: readonly ButtonPosition[],
  layout: ComplexityLayout,
  precomputed?: BoxBounds
): {
  fits: boolean;
  overload: number;
  spanOverflow: number;
  grip: number;
  bounds: BoxBounds;
} {
  const bounds = precomputed ?? boundsOf(positions);
  if (positions.length === 0) {
    return { fits: true, overload: 0, spanOverflow: 0, grip: 0, bounds };
  }
  const fingerOver = Math.max(0, positions.length - layout.maxFingersPerHand);
  const widthOver = Math.max(0, bounds.spanX - layout.maxOneHandWidth);
  const heightOver = Math.max(0, bounds.spanY - layout.maxOneHandHeight);
  const spanOverflow = widthOver + heightOver;
  const fits = fingerOver === 0 && widthOver === 0 && heightOver === 0;
  const grip =
    layout.gripCost !== undefined
      ? layout.gripCost(positions)
      : defaultGripCost(positions, bounds, layout);
  return { fits, overload: fingerOver, spanOverflow, grip, bounds };
}

/**
 * Computes the minimal wrist shift needed to cover `target` from a hand's current resting envelope
 * `box` without moving when the new buttons already fit inside the hand's relaxed reach box.
 */
function boxShift(
  box: HandBox | null,
  target: BoxBounds,
  layout: ComplexityLayout,
  moveDist: (from: LayoutPoint, to: LayoutPoint) => number
): { dist: number; nextMinX: number; nextMaxX: number; nextMinY: number; nextMaxY: number } {
  if (box === null) {
    return {
      dist: 0,
      nextMinX: target.minX,
      nextMaxX: target.maxX,
      nextMinY: target.minY,
      nextMaxY: target.maxY,
    };
  }
  const relaxedW = layout.relaxedHandWidth ?? layout.maxOneHandWidth;
  const relaxedH = layout.maxOneHandHeight;

  const unionMinX = Math.min(box.minX, target.minX);
  const unionMaxX = Math.max(box.maxX, target.maxX);
  const unionMinY = Math.min(box.minY, target.minY);
  const unionMaxY = Math.max(box.maxY, target.maxY);

  let shiftX = 0;
  let nextMinX = unionMinX;
  let nextMaxX = unionMaxX;
  if (unionMaxX - unionMinX > relaxedW) {
    if (target.maxX > box.minX + relaxedW) {
      shiftX = target.maxX - (box.minX + relaxedW);
      nextMaxX = target.maxX;
      nextMinX = Math.min(target.minX, nextMaxX - relaxedW);
    } else if (target.minX < box.maxX - relaxedW) {
      shiftX = target.minX - (box.maxX - relaxedW);
      nextMinX = target.minX;
      nextMaxX = Math.max(target.maxX, nextMinX + relaxedW);
    }
  }

  let shiftY = 0;
  let nextMinY = unionMinY;
  let nextMaxY = unionMaxY;
  if (unionMaxY - unionMinY > relaxedH) {
    if (target.maxY > box.minY + relaxedH) {
      shiftY = target.maxY - (box.minY + relaxedH);
      nextMaxY = target.maxY;
      nextMinY = Math.min(target.minY, nextMaxY - relaxedH);
    } else if (target.minY < box.maxY - relaxedH) {
      shiftY = target.minY - (box.maxY - relaxedH);
      nextMinY = target.minY;
      nextMaxY = Math.max(target.maxY, nextMinY + relaxedH);
    }
  }

  const dist =
    shiftX === 0 && shiftY === 0
      ? 0
      : moveDist(
          { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 },
          {
            x: (box.minX + box.maxX) / 2 + shiftX,
            y: (box.minY + box.maxY) / 2 + shiftY,
          }
        );

  return { dist, nextMinX, nextMaxX, nextMinY, nextMaxY };
}

/**
 * Elapsed free travel time (ms) for a hand between its previous activity (last press OR the release
 * of a sustained key it had to hold down) and the current Chunk's timestamp.
 */
function handFreeDtMs(box: HandBox | null, nowMs: number): number {
  if (box === null) return 1000;
  let latestBusy = box.lastPressMs;
  for (const endMs of box.heldEnds.values()) {
    const effectiveEnd = Math.min(nowMs, endMs);
    if (effectiveEnd > latestBusy) latestBusy = effectiveEnd;
  }
  return Math.max(1, nowMs - latestBusy);
}

/**
 * Fast O(N) sequential two-hand spatial assignment using 2D resting hand envelopes:
 * - Stationary finger positions (e.g. A-S-D-F on 3×7 or 5-finger position on piano) produce zero
 *   wrist travel and remain one-handed.
 * - Sweeps beyond a hand's resting width, wide chords, or opposite-side patterns recruit both hands
 *   (up to 5 fingers per hand / 10 total).
 * - Fixed-split layouts (e.g. VSRG 4k/6k) assign left/right strictly around `splitX`.
 * - Split search is bounded to at most O(maxFingersPerHand) candidates per Chunk so 100k-note files
 *   run in tens of milliseconds.
 */
function assignHands(chunks: readonly PlayableChunk[], layout: ComplexityLayout): HandChoice[] {
  const moveDist = layout.moveDistance ?? defaultMoveDistance;
  const spanScale = Math.max(layout.oneHandSpan, 0.5);
  const maxF = layout.maxFingersPerHand;

  const travelCost = (
    box: HandBox | null,
    target: BoxBounds,
    dtMs: number
  ): {
    dist: number;
    cost: number;
    nextMinX: number;
    nextMaxX: number;
    nextMinY: number;
    nextMaxY: number;
  } => {
    const shift = boxShift(box, target, layout, moveDist);
    if (shift.dist === 0) return { ...shift, cost: 0 };
    const dtSec = Math.max(dtMs / 1000, 0.06);
    const speedFactor = 1 / Math.min(1.6, Math.max(0.2, dtSec * 1.4));
    return { ...shift, cost: (shift.dist / spanScale) * speedFactor * 1.35 };
  };

  const boxes: { left: HandBox | null; right: HandBox | null } = { left: null, right: null };
  let activeSingle: 'left' | 'right' = 'right';

  const choices: HandChoice[] = [];

  for (const chunk of chunks) {
    const prevLeft = boxes.left;
    const prevRight = boxes.right;
    const hasHeld = chunk.held.length > 0;
    const hasAnySustain = chunk.pressed.some((item) => item.sustainMs > LEGATO_TOLERANCE_MS);

    let pressedSlots: Set<number> | null = null;
    if (hasHeld) {
      pressedSlots = new Set<number>();
      for (const item of chunk.pressed) pressedSlots.add(item.pos.slot);
    }

    const isPressedSlot = (slot: number): boolean =>
      pressedSlots === null ? true : pressedSlots.has(slot);

    const leftDtMs = handFreeDtMs(prevLeft, chunk.timeMs);
    const rightDtMs = handFreeDtMs(prevRight, chunk.timeMs);

    const sortedX =
      chunk.occupied.length <= 1
        ? chunk.occupied
        : [...chunk.occupied].sort((a, b) => a.x - b.x || a.y - b.y);
    const total = sortedX.length;
    const allBounds = boundsOf(sortedX);
    const oneFit = handFits(sortedX, layout, allBounds);

    const heldContinuityPenalty = (
      sideSlots: readonly ButtonPosition[],
      otherBox: HandBox | null
    ): number => {
      if (!hasHeld || otherBox === null || otherBox.heldEnds.size === 0) return 0;
      let switched = 0;
      for (const pos of sideSlots) {
        if (!isPressedSlot(pos.slot) && otherBox.heldEnds.has(pos.slot)) switched++;
      }
      return switched * 12;
    };

    type Candidate = {
      left: readonly ButtonPosition[];
      right: readonly ButtonPosition[];
      leftMove: number;
      rightMove: number;
      leftNext: { minX: number; maxX: number; minY: number; maxY: number } | null;
      rightNext: { minX: number; maxX: number; minY: number; maxY: number } | null;
      cost: number;
      fits: boolean;
      overload: number;
      spanOverflow: number;
      grip: number;
      twoHand: boolean;
    };

    let best: Candidate | null = null;
    const consider = (candidate: Candidate) => {
      if (best === null || candidate.cost < best.cost) best = candidate;
    };

    if (layout.fixedSplit === true) {
      // Fixed-territory layouts (VSRG 4k/6k): left half always left hand, right half always right hand.
      const leftGroup: ButtonPosition[] = [];
      const rightGroup: ButtonPosition[] = [];
      for (const pos of sortedX) {
        if (pos.x < layout.splitX) leftGroup.push(pos);
        else rightGroup.push(pos);
      }
      const lFit = handFits(leftGroup, layout);
      const rFit = handFits(rightGroup, layout);
      const lMove = leftGroup.length > 0 ? travelCost(prevLeft, lFit.bounds, leftDtMs) : null;
      const rMove = rightGroup.length > 0 ? travelCost(prevRight, rFit.bounds, rightDtMs) : null;
      consider({
        left: leftGroup,
        right: rightGroup,
        leftMove: lMove?.dist ?? 0,
        rightMove: rMove?.dist ?? 0,
        leftNext:
          lMove !== null
            ? {
                minX: lMove.nextMinX,
                maxX: lMove.nextMaxX,
                minY: lMove.nextMinY,
                maxY: lMove.nextMaxY,
              }
            : null,
        rightNext:
          rMove !== null
            ? {
                minX: rMove.nextMinX,
                maxX: rMove.nextMaxX,
                minY: rMove.nextMinY,
                maxY: rMove.nextMaxY,
              }
            : null,
        cost: 0,
        fits: lFit.fits && rFit.fits,
        overload: lFit.overload + rFit.overload,
        spanOverflow: lFit.spanOverflow + rFit.spanOverflow,
        grip: Math.max(lFit.grip, rFit.grip) + 0.35 * Math.min(lFit.grip, rFit.grip),
        twoHand: leftGroup.length > 0 && rightGroup.length > 0,
      });
    } else {
      // 1. Single-hand candidates (all occupied notes on right hand, or all on left hand).
      const allCenterX = (allBounds.minX + allBounds.maxX) / 2;
      if (oneFit.fits) {
        for (const side of ['right', 'left'] as const) {
          const isRight = side === 'right';
          const box = isRight ? prevRight : prevLeft;
          const other = isRight ? prevLeft : prevRight;
          const dtMs = isRight ? rightDtMs : leftDtMs;
          const move = travelCost(box, allBounds, dtMs);

          const activeBox = activeSingle === 'right' ? prevRight : prevLeft;
          const shiftFromActive =
            activeBox !== null ? boxShift(activeBox, allBounds, layout, moveDist).dist : 0;

          const recruitingNewHand = box === null && other !== null;
          let switchCost = 0;
          if (recruitingNewHand) {
            // Only recruit the unused second hand when the active hand would have to shift outside
            // its comfortable resting envelope (and prefers natural left/right side of splitX).
            const naturalSide = isRight ? allCenterX > layout.splitX : allCenterX < layout.splitX;
            switchCost = shiftFromActive === 0 ? 5.0 : naturalSide ? 1.55 : 2.5;
          } else if (side !== activeSingle && other !== null) {
            // Both hands already active: keep each hand on its own side without crossing.
            const margin = spanScale * 0.2;
            const wrongSide =
              (isRight && prevLeft !== null && allCenterX < prevLeft.minX - margin) ||
              (!isRight && prevRight !== null && allCenterX > prevRight.maxX + margin);
            switchCost = wrongSide ? 3.5 : 0.22;
          }

          const sideBias =
            prevLeft === null && prevRight === null
              ? (isRight && allCenterX >= layout.splitX) ||
                (!isRight && allCenterX <= layout.splitX)
                ? 0
                : 0.1
              : 0;

          const continuity = heldContinuityPenalty(sortedX, other);
          const crowdedOneHand = total >= 4 ? (total - 3) * 0.85 : 0;

          consider({
            left: isRight ? [] : sortedX,
            right: isRight ? sortedX : [],
            leftMove: isRight ? 0 : move.dist,
            rightMove: isRight ? move.dist : 0,
            leftNext: isRight
              ? null
              : {
                  minX: move.nextMinX,
                  maxX: move.nextMaxX,
                  minY: move.nextMinY,
                  maxY: move.nextMaxY,
                },
            rightNext: isRight
              ? {
                  minX: move.nextMinX,
                  maxX: move.nextMaxX,
                  minY: move.nextMinY,
                  maxY: move.nextMaxY,
                }
              : null,
            cost:
              move.cost + oneFit.grip * 0.9 + crowdedOneHand + switchCost + sideBias + continuity,
            fits: true,
            overload: 0,
            spanOverflow: 0,
            grip: oneFit.grip,
            twoHand: false,
          });
        }
      }

      // 2. Two-hand split candidates, pruned to O(maxFingersPerHand) splits.
      const evaluateSplits = (ordered: readonly ButtonPosition[], checkCrossX: boolean) => {
        const minSplit = total > maxF * 2 ? Math.floor(total / 2) : Math.max(1, total - maxF);
        const maxSplit = total > maxF * 2 ? Math.floor(total / 2) : Math.min(total - 1, maxF);
        for (let split = minSplit; split <= maxSplit; split++) {
          const leftGroup = ordered.slice(0, split);
          const rightGroup = ordered.slice(split);
          const lFit = handFits(leftGroup, layout);
          const rFit = handFits(rightGroup, layout);
          const lMove = travelCost(prevLeft, lFit.bounds, leftDtMs);
          const rMove = travelCost(prevRight, rFit.bounds, rightDtMs);
          const continuity =
            heldContinuityPenalty(leftGroup, prevRight) +
            heldContinuityPenalty(rightGroup, prevLeft);
          const twoHandOverhead = 0.65;
          const infeasiblePenalty =
            (lFit.overload + rFit.overload) * 18 + (lFit.spanOverflow + rFit.spanOverflow) * 10;
          const lCenterX = (lFit.bounds.minX + lFit.bounds.maxX) / 2;
          const rCenterX = (rFit.bounds.minX + rFit.bounds.maxX) / 2;
          const crossPenalty = checkCrossX && lCenterX > rCenterX ? 6 : 0;

          consider({
            left: leftGroup,
            right: rightGroup,
            leftMove: lMove.dist,
            rightMove: rMove.dist,
            leftNext: {
              minX: lMove.nextMinX,
              maxX: lMove.nextMaxX,
              minY: lMove.nextMinY,
              maxY: lMove.nextMaxY,
            },
            rightNext: {
              minX: rMove.nextMinX,
              maxX: rMove.nextMaxX,
              minY: rMove.nextMinY,
              maxY: rMove.nextMaxY,
            },
            cost:
              lMove.cost +
              rMove.cost +
              (lFit.grip + rFit.grip) * 0.85 +
              twoHandOverhead +
              continuity +
              infeasiblePenalty +
              crossPenalty,
            fits: lFit.fits && rFit.fits,
            overload: lFit.overload + rFit.overload,
            spanOverflow: lFit.spanOverflow + rFit.spanOverflow,
            grip: Math.max(lFit.grip, rFit.grip) + 0.35 * Math.min(lFit.grip, rFit.grip),
            twoHand: true,
          });
        }
      };

      if (total >= 2) {
        evaluateSplits(sortedX, true);
        // Also consider vertical (Y) splitting when keys stack vertically (e.g. top-row melody +
        // bottom-row bass at the same column, or future vertical/circular Shapes).
        if (allBounds.spanY > allBounds.spanX * 1.2) {
          const sortedY = [...chunk.occupied].sort((a, b) => b.y - a.y || a.x - b.x);
          evaluateSplits(sortedY, false);
        }
      }
    }

    const picked: Candidate = best ?? {
      left: [],
      right: sortedX,
      leftMove: 0,
      rightMove: travelCost(prevRight, allBounds, rightDtMs).dist,
      leftNext: null,
      rightNext: {
        minX: allBounds.minX,
        maxX: allBounds.maxX,
        minY: allBounds.minY,
        maxY: allBounds.maxY,
      },
      cost: 0,
      fits: oneFit.fits,
      overload: oneFit.overload,
      spanOverflow: oneFit.spanOverflow,
      grip: oneFit.grip,
      twoHand: false,
    };

    const leftPressed = hasHeld
      ? picked.left.some((pos) => isPressedSlot(pos.slot))
      : picked.left.length > 0;
    const rightPressed = hasHeld
      ? picked.right.some((pos) => isPressedSlot(pos.slot))
      : picked.right.length > 0;

    let sustainOverlap = 0;
    if (hasHeld) {
      let leftHeldCount = 0;
      for (const pos of picked.left) {
        if (!isPressedSlot(pos.slot)) leftHeldCount++;
      }
      let rightHeldCount = 0;
      for (const pos of picked.right) {
        if (!isPressedSlot(pos.slot)) rightHeldCount++;
      }
      if (leftPressed && leftHeldCount > 0) sustainOverlap += 0.9 * leftHeldCount;
      if (rightPressed && rightHeldCount > 0) sustainOverlap += 0.9 * rightHeldCount;
      if (leftPressed && rightHeldCount > 0 && !rightPressed)
        sustainOverlap += 0.4 * rightHeldCount;
      if (rightPressed && leftHeldCount > 0 && !leftPressed) sustainOverlap += 0.4 * leftHeldCount;
    }

    // Only count as a stretched/full-hand grip when holding >= 3 keys or spanning > 65% of oneHandSpan.
    const stretchedOneHand =
      !picked.twoHand && (total >= 3 || allBounds.diameter > spanScale * 0.65);

    choices.push({
      left: picked.left,
      right: picked.right,
      leftPressed,
      rightPressed,
      leftMove: leftPressed ? picked.leftMove : 0,
      rightMove: rightPressed ? picked.rightMove : 0,
      leftDtMs,
      rightDtMs,
      twoHandRequired: !oneFit.fits,
      impossibleSpan: !picked.fits && picked.spanOverflow > spanScale * 0.15,
      fingerOverload: picked.overload,
      gripLoad: picked.grip,
      sustainOverlap,
      stretchedOneHand,
    });

    const nextHeldMap = (
      positions: readonly ButtonPosition[],
      prior: HandBox | null
    ): ReadonlyMap<number, number> => {
      if (!hasAnySustain && (!hasHeld || prior === null || prior.heldEnds.size === 0)) {
        return EMPTY_HELD_ENDS;
      }
      const map = new Map<number, number>();
      for (const pos of positions) {
        let newlyHeld: number | undefined;
        if (hasAnySustain) {
          for (const item of chunk.pressed) {
            if (item.pos.slot === pos.slot && item.sustainMs > LEGATO_TOLERANCE_MS) {
              newlyHeld = chunk.timeMs + item.sustainMs;
              break;
            }
          }
        }
        if (newlyHeld !== undefined) {
          map.set(pos.slot, newlyHeld);
        } else if (hasHeld && !isPressedSlot(pos.slot) && prior !== null) {
          const carried = prior.heldEnds.get(pos.slot);
          if (carried !== undefined) map.set(pos.slot, carried);
        }
      }
      return map.size === 0 ? EMPTY_HELD_ENDS : map;
    };

    if (picked.left.length > 0 && picked.leftNext !== null) {
      boxes.left = {
        minX: picked.leftNext.minX,
        maxX: picked.leftNext.maxX,
        minY: picked.leftNext.minY,
        maxY: picked.leftNext.maxY,
        lastPressMs: leftPressed ? chunk.timeMs : (prevLeft?.lastPressMs ?? chunk.timeMs),
        heldEnds: nextHeldMap(picked.left, prevLeft),
      };
      if (!picked.twoHand) activeSingle = 'left';
    } else if (prevLeft !== null && prevLeft.heldEnds.size > 0) {
      prevLeft.heldEnds = EMPTY_HELD_ENDS;
    }

    if (picked.right.length > 0 && picked.rightNext !== null) {
      boxes.right = {
        minX: picked.rightNext.minX,
        maxX: picked.rightNext.maxX,
        minY: picked.rightNext.minY,
        maxY: picked.rightNext.maxY,
        lastPressMs: rightPressed ? chunk.timeMs : (prevRight?.lastPressMs ?? chunk.timeMs),
        heldEnds: nextHeldMap(picked.right, prevRight),
      };
      if (!picked.twoHand) activeSingle = 'right';
    } else if (prevRight !== null && prevRight.heldEnds.size > 0) {
      prevRight.heldEnds = EMPTY_HELD_ENDS;
    }
  }

  return choices;
}

/**
 * osu!-style bounded top-section aggregation over ACTIVE (non-silent) 1.5s sections:
 * - Never includes silent gaps > 3s, so adding a stray note minutes later cannot dilute a hard song.
 * - Uses disjoint 1.5s sections with a fixed outlier trim (top 2 sections = 3s on songs >= 18s),
 *   so any 1-second flourish in a calm song is trimmed out completely while a real 12-20s chorus or
 *   solo in a long song retains full weight.
 * - Pads short snippets (< 4.5s) to `padTo` so a tiny 0.5s burst is not graded like a full chorus.
 */
function aggregateActiveWindows(values: readonly number[], padTo: number): number {
  if (values.length === 0) return 0;
  const padded =
    values.length < padTo
      ? [...values, ...new Array<number>(padTo - values.length).fill(0)]
      : [...values];
  padded.sort((a, b) => b - a);

  const skip = values.length >= 12 ? 2 : 0;
  const take = Math.min(16, padded.length - skip);
  let weightedSum = 0;
  let weightTotal = 0;
  let weight = 1;
  for (let i = 0; i < take; i++) {
    weightedSum += (padded[skip + i] ?? 0) * weight;
    weightTotal += weight;
    weight *= 0.86;
  }
  return weightTotal > 0 ? weightedSum / weightTotal : 0;
}

/** Combines the five pillars via an osu!-style weighted Minkowski p-norm. */
function combinePillars(pillars: Readonly<Record<ComplexityPillar, number>>): number {
  let sum = 0;
  for (const pillar of COMPLEXITY_PILLARS) {
    const weighted = PILLAR_WEIGHTS[pillar] * Math.max(0, pillars[pillar]);
    if (weighted > 0) sum += weighted ** COMBINATION_EXPONENT;
  }
  return sum > 0 ? sum ** (1 / COMBINATION_EXPONENT) : 0;
}

/** Maps a chord finger count (1..10+) to a progressive physical load curve. */
function chordCountLoad(occupiedCount: number): number {
  if (occupiedCount <= 1) return 0;
  if (occupiedCount === 2) return 1.35;
  if (occupiedCount === 3) return 2.7;
  if (occupiedCount === 4) return 4.1;
  if (occupiedCount === 5) return 5.55;
  if (occupiedCount <= 10) return 5.55 + (occupiedCount - 5) * 1.05;
  return 10.8 + (occupiedCount - 10) * 2.0;
}

/**
 * Quantizes an adjacent IOI ratio into a jitter-tolerant musical tier so human recording jitter
 * (±25ms) does not break phrase-repetition detection.
 */
function quantizedTimeRatioBucket(dtPrev: number, dtCurr: number): number {
  if (dtPrev <= 0 || dtCurr <= 0) return 0;
  if (Math.abs(dtCurr - dtPrev) <= RHYTHM_JITTER_MS * 2 + 4) return 0;
  const small = Math.min(dtPrev, dtCurr);
  const big = Math.max(dtPrev, dtCurr);
  const adjRatio = Math.max(1, (big - RHYTHM_JITTER_MS) / (small + RHYTHM_JITTER_MS));
  if (adjRatio <= 1.45) return 0;
  const sign = dtCurr >= dtPrev ? 1 : -1;
  if (adjRatio <= 2.3) return sign * 1;
  return sign * 2;
}

/**
 * Encodes Chunk transitions into compact 13-bit integer tokens and tracks 4-gram novelty inside a
 * single 52-bit safe integer key (zero string allocations, keeping 100k-note songs fast).
 */
function computeChunkNovelty(chunks: readonly PlayableChunk[], spanScale: number): Float64Array {
  const n = chunks.length;
  const novelty = new Float64Array(n);
  if (n === 0) return novelty;
  if (n <= 4) {
    novelty.fill(0.25);
    return novelty;
  }
  novelty.fill(0.25);

  const stepNorm = Math.max(spanScale / 2.6, 0.4);
  const tokens = new Uint16Array(n - 1);
  let prevC = centroidOf(chunks[0]?.occupied ?? []);

  for (let i = 1; i < n; i++) {
    const prev = chunks[i - 1];
    const curr = chunks[i];
    if (prev === undefined || curr === undefined) continue;
    const currC = centroidOf(curr.occupied);
    const dx = clamp(Math.round(((currC.x - prevC.x) / stepNorm) * 1.5), -7, 7) + 7;
    const dy = clamp(Math.round(((currC.y - prevC.y) / stepNorm) * 1.5), -3, 3) + 3;
    const dtPrev = i >= 2 ? Math.max(1, prev.timeMs - (chunks[i - 2]?.timeMs ?? prev.timeMs)) : 0;
    const dtCurr = Math.max(1, curr.timeMs - prev.timeMs);
    const ratioBucket = clamp(quantizedTimeRatioBucket(dtPrev, dtCurr), -2, 2) + 2;
    const sizeBucket = Math.min(5, curr.occupied.length);
    // 4 bits dx + 3 bits dy + 3 bits sizeBucket + 3 bits ratioBucket = 13 bits (< 8192).
    tokens[i - 1] = dx | (dy << 4) | (sizeBucket << 7) | (ratioBucket << 10);
    prevC = currC;
  }

  const seen = new Map<number, number>();
  const NGRAM = 4;
  for (let i = 0; i < tokens.length; i++) {
    if (i + 1 < NGRAM) {
      novelty[i + 1] = 0.3;
      continue;
    }
    const t0 = tokens[i - 3] ?? 0;
    const t1 = tokens[i - 2] ?? 0;
    const t2 = tokens[i - 1] ?? 0;
    const t3 = tokens[i] ?? 0;
    const gram = ((t0 * 8192 + t1) * 8192 + t2) * 8192 + t3;
    const count = seen.get(gram) ?? 0;
    seen.set(gram, count + 1);
    novelty[i + 1] = count === 0 ? 1.0 : count === 1 ? 0.35 : Math.max(0.08, 0.35 / count);
  }
  return novelty;
}

/**
 * Evaluates timing irregularity between two adjacent intervals with ±25ms per-note jitter slack and
 * explicit musical recognition of standard binary (1:1, 2:1, 4:1) and dotted (3:1, 3:2) ratios.
 */
function intervalIrregularity(prevDtMs: number, dtMs: number): number {
  if (prevDtMs <= 0 || dtMs <= 0 || prevDtMs > 1500 || dtMs > 1500) return 0;
  const diff = Math.abs(dtMs - prevDtMs);
  if (diff <= RHYTHM_JITTER_MS * 2 + 2) return 0;

  const small = Math.min(dtMs, prevDtMs);
  const big = Math.max(dtMs, prevDtMs);
  // Closest ratio consistent with ±RHYTHM_JITTER_MS per-note timing variance.
  const adjRatio = Math.max(1, (big - RHYTHM_JITTER_MS) / (small + RHYTHM_JITTER_MS));
  if (adjRatio <= 1.24) return 0;

  const ratio = big / small;
  const log2Ratio = Math.log2(ratio);
  const log2Adj = Math.log2(adjRatio);

  // Clean binary subdivisions: 1:1 (0), 2:1 (1), 4:1 (2).
  const nearestBinary = Math.round(log2Ratio);
  const binaryDev = Math.min(
    Math.abs(log2Ratio - nearestBinary),
    Math.abs(log2Adj - Math.round(log2Adj))
  );
  if (binaryDev <= 0.11) {
    return nearestBinary >= 1 ? Math.min(0.4, 0.15 * nearestBinary) : 0;
  }

  // Standard musical dotted / swing ratios: 3:1 (log2=1.585) and 3:2 (log2=0.585).
  const dist3to1 = Math.abs(log2Ratio - Math.log2(3));
  const dist3to2 = Math.abs(log2Ratio - Math.log2(1.5));
  if (dist3to1 <= 0.12) return 0.25;
  if (dist3to2 <= 0.12) return 0.38;

  // Genuine off-grid syncopation, triplets against duplets, or irregular phrasing.
  const minMusicalDist = Math.min(binaryDev, dist3to2 + 0.12, dist3to1 + 0.12);
  return 0.5 + minMusicalDist * 4.4;
}

function emptyComplexity(layoutId: string): Complexity {
  return {
    level: 1,
    score: 0,
    breakdown: {
      pillars: { pace: 0, chords: 0, jumps: 0, hands: 0, rhythm: 0 },
      drivers: [],
      handStyle: 'one-hand',
      layout: layoutId,
      beyondHuman: false,
      beyondHumanReasons: [],
    },
  };
}

/**
 * Splits chunks into active segments separated by silences longer than `SILENCE_GAP_MS` and
 * returns disjoint section start timestamps covering each segment cleanly without wasting budget on
 * silence or echoing short bursts across multiple overlapping windows.
 */
function activeWindowStarts(chunks: readonly PlayableChunk[]): number[] {
  const n = chunks.length;
  if (n === 0) return [];

  const segments: { start: number; end: number }[] = [];
  let segStart = chunks[0]?.timeMs ?? 0;
  let segEnd = segStart;

  for (let i = 1; i < n; i++) {
    const t = chunks[i]?.timeMs ?? segEnd;
    if (t - segEnd > SILENCE_GAP_MS) {
      segments.push({ start: segStart, end: segEnd });
      segStart = t;
    }
    segEnd = t;
  }
  segments.push({ start: segStart, end: segEnd });

  let activeSpan = 0;
  for (const seg of segments) {
    activeSpan += Math.max(COMPLEXITY_STEP_MS, seg.end - seg.start + 1);
  }
  const stepMs = Math.max(COMPLEXITY_STEP_MS, Math.ceil(activeSpan / MAX_WINDOWS));

  const starts: number[] = [];
  for (const seg of segments) {
    const steps = Math.floor((seg.end - seg.start) / stepMs);
    for (let k = 0; k <= steps; k++) {
      starts.push(seg.start + k * stepMs);
      if (starts.length >= MAX_WINDOWS) return starts;
    }
  }
  return starts;
}

/**
 * Computes how hard `song` is to play by hand on its active Shape (or an explicit `options.layout`),
 * returning both a glanceable 1–5 level and a five-pillar "why it is hard" breakdown.
 */
export function complexity(song: SongFile, options: ComplexityOptions = {}): Complexity {
  const gameId = songGame(song);
  const { layout, events } =
    song.type === 'vsrg'
      ? extractVsrgEvents(song, options.layout)
      : extractSongEvents(song, gameId, options.layout);

  const chunks = buildChunks(events);
  if (chunks.length === 0) return emptyComplexity(layout.id);

  const hands = assignHands(chunks, layout);
  const spanScale = Math.max(layout.oneHandSpan, 0.5);
  const novelties = computeChunkNovelty(chunks, spanScale);

  const n = chunks.length;
  const paceStrain = new Float64Array(n);
  const chordScore = new Float64Array(n);
  const jumpScore = new Float64Array(n);
  const handCoordScore = new Float64Array(n);
  const rhythmIrreg = new Float64Array(n);
  const jackHits = new Float64Array(n);

  // Per-hand and global exponential decaying strain (1-hand 8/s > 2-hand alternating 8/s, while
  // fast two-hand multi-key bursts still reflect total stream speed).
  let leftStrain = 0;
  let rightStrain = 0;
  let globalStrain = 0;
  let lastLeftStrainMs = -Infinity;
  let lastRightStrainMs = -Infinity;
  let lastGlobalStrainMs = -Infinity;

  // Per-button exponential decaying jack/trill strain.
  const slotStrain = new Map<number, { value: number; timeMs: number }>();

  let lastHandPattern: 'none' | 'left' | 'right' | 'both' = 'none';
  let prevDtMs = 0;
  let prevOccupiedKey = '';

  let maxOccupied = 0;
  let impossibleSpanChunks = 0;
  let requiredTwoHandChunks = 0;
  let stretchedOneHandChunks = 0;

  const spanNorm = Math.max(spanScale / 2.6, 0.4);

  for (let i = 0; i < n; i++) {
    const chunk = chunks[i];
    const choice = hands[i];
    if (chunk === undefined || choice === undefined) continue;

    const occupiedCount = chunk.occupied.length;
    if (occupiedCount > maxOccupied) maxOccupied = occupiedCount;
    if (choice.impossibleSpan || choice.fingerOverload > 0) impossibleSpanChunks++;
    if (choice.twoHandRequired) requiredTwoHandChunks++;
    if (choice.stretchedOneHand) stretchedOneHandChunks++;

    // 1. Pace & Bursts: decaying per-hand strain (L2 norm) blended with global stream strain,
    // plus fast same-key jack and fast-hand trill strain.
    if (lastLeftStrainMs > -Infinity) {
      leftStrain *= Math.exp(-Math.max(0, chunk.timeMs - lastLeftStrainMs) / HAND_STRAIN_DECAY_MS);
    }
    if (lastRightStrainMs > -Infinity) {
      rightStrain *= Math.exp(
        -Math.max(0, chunk.timeMs - lastRightStrainMs) / HAND_STRAIN_DECAY_MS
      );
    }
    if (lastGlobalStrainMs > -Infinity) {
      globalStrain *= Math.exp(
        -Math.max(0, chunk.timeMs - lastGlobalStrainMs) / HAND_STRAIN_DECAY_MS
      );
    }
    if (choice.leftPressed) {
      leftStrain += 1.0;
      lastLeftStrainMs = chunk.timeMs;
    }
    if (choice.rightPressed) {
      rightStrain += 1.0;
      lastRightStrainMs = chunk.timeMs;
    }
    if (choice.leftPressed || choice.rightPressed) {
      globalStrain += 1.0;
      lastGlobalStrainMs = chunk.timeMs;
    }

    const activeHandDtMs = Math.min(
      choice.leftPressed ? choice.leftDtMs : Infinity,
      choice.rightPressed ? choice.rightDtMs : Infinity
    );

    let maxJackExcess = 0;
    let isFastJack = false;
    for (const item of chunk.pressed) {
      const prior = slotStrain.get(item.pos.slot);
      let nextVal = 1.0;
      let slotDt = Infinity;
      if (prior !== undefined) {
        const dt = chunk.timeMs - prior.timeMs;
        if (dt > 0) {
          slotDt = dt;
          nextVal = prior.value * Math.exp(-dt / JACK_STRAIN_DECAY_MS) + 1.0;
          if (dt <= 105) isFastJack = true;
        }
      }
      slotStrain.set(item.pos.slot, { value: nextVal, timeMs: chunk.timeMs });
      // Penalize true same-key jacks (slotDt < 215ms) and rapid 1-hand trills (same hand < 190ms
      // returning to the same finger quickly), without penalizing comfortable 2-hand 4/s per hand.
      if (slotDt < 215 || activeHandDtMs < 190) {
        const excess = Math.max(0, nextVal - 1.18);
        if (excess > maxJackExcess) maxJackExcess = excess;
      }
    }
    if (isFastJack) jackHits[i] = 1;

    const handNorm = Math.hypot(leftStrain, rightStrain);
    const effStrain = 0.52 * handNorm + 0.48 * globalStrain;
    paceStrain[i] = Math.max(0, (effStrain - 0.85) * 3.25) + maxJackExcess * 3.1;

    // 2. Chords & Holds: simultaneous fingers + grip + sustain overlap, discounted when repeating
    // the exact same static chord without re-voicing.
    let staticFactor = 1.0;
    if (occupiedCount >= 2) {
      const occupiedKey = chunk.occupied
        .map((p) => p.slot)
        .sort((a, b) => a - b)
        .join(',');
      if (occupiedKey === prevOccupiedKey) staticFactor = 0.64;
      prevOccupiedKey = occupiedKey;
    } else {
      prevOccupiedKey = '';
    }

    const baseChord = chordCountLoad(occupiedCount) * staticFactor;
    const gripExtra = occupiedCount >= 2 ? choice.gripLoad * 1.05 * staticFactor : 0;
    const overloadExtra = choice.fingerOverload * 2.4 + (choice.impossibleSpan ? 2.5 : 0);
    chordScore[i] = baseChord + gripExtra + choice.sustainOverlap + overloadExtra;

    // 3. Movement & Jumps: per-hand wrist shift divided by THAT HAND's own free travel time.
    let maxJump = 0;
    if (choice.leftMove > 0) {
      const dtSec = clamp(choice.leftDtMs / 1000, 0.08, 1.5);
      const rate = (choice.leftMove / spanNorm / Math.pow(dtSec, 0.65)) * 0.95;
      if (rate > maxJump) maxJump = rate;
    }
    if (choice.rightMove > 0) {
      const dtSec = clamp(choice.rightDtMs / 1000, 0.08, 1.5);
      const rate = (choice.rightMove / spanNorm / Math.pow(dtSec, 0.65)) * 0.95;
      if (rate > maxJump) maxJump = rate;
    }
    jumpScore[i] = maxJump;

    // 4. Two-Hand Coordination: simultaneous two-hand chords, hold-vs-play asymmetry, and
    // cross-hand alternation (kept modest for trivial single-note L-R-L-R so 2-hand alternation
    // never out-scores harder 1-hand play at the same speed).
    const dtMs = i > 0 ? Math.max(1, chunk.timeMs - (chunks[i - 1]?.timeMs ?? chunk.timeMs)) : 1000;
    const dtSec = clamp(dtMs / 1000, 0.08, 1.5);
    const pattern: 'left' | 'right' | 'both' | 'none' =
      choice.left.length > 0 && choice.right.length > 0
        ? 'both'
        : choice.left.length > 0
          ? 'left'
          : choice.right.length > 0
            ? 'right'
            : 'none';
    let coord = 0;
    if (pattern === 'both') {
      const asymmetricHold = choice.leftPressed !== choice.rightPressed ? 1.35 : 0;
      const splitExtra = Math.min(1.8, Math.max(0, occupiedCount - 2) * 0.35);
      coord = (2.15 + splitExtra) * (staticFactor < 1 ? 0.72 : 1.0) + asymmetricHold;
    } else if (
      (pattern === 'left' && (lastHandPattern === 'right' || lastHandPattern === 'both')) ||
      (pattern === 'right' && (lastHandPattern === 'left' || lastHandPattern === 'both'))
    ) {
      if (dtMs < 850) {
        // Modest alternation cost: 2.5/s per hand (~200ms) -> ~1.1; fast 4/s per hand (~125ms) -> ~1.9.
        const speedBoost = clamp(0.24 / Math.max(dtSec, 0.1), 0.45, 1.55);
        const fromBoth = lastHandPattern === 'both' ? 1.55 : 1.0;
        coord = 1.05 * speedBoost * fromBoth;
      }
    }
    handCoordScore[i] = coord;
    if (pattern !== 'none') lastHandPattern = pattern;

    // 5. Rhythm irregularity (jitter-tolerant, dotted-rhythm-aware).
    if (i >= 2) {
      rhythmIrreg[i] = intervalIrregularity(prevDtMs, dtMs);
    }
    prevDtMs = dtMs;
  }

  const starts = activeWindowStarts(chunks);
  const windowSec = COMPLEXITY_WINDOW_MS / 1000;

  const paceWindows: number[] = [];
  const chordWindows: number[] = [];
  const jumpWindows: number[] = [];
  const handWindows: number[] = [];
  const rhythmWindows: number[] = [];
  const combinedWindows: number[] = [];
  const maxHandRateWindows: number[] = [];
  const jackRateWindows: number[] = [];
  const twoHandWindowFlags: number[] = [];

  let from = 0;
  let to = 0;

  for (const start of starts) {
    const end = start + COMPLEXITY_WINDOW_MS;
    while (to < n && (chunks[to]?.timeMs ?? Infinity) < end) to++;
    while (from < to && (chunks[from]?.timeMs ?? Infinity) < start) from++;

    const count = to - from;
    if (count === 0) {
      paceWindows.push(0);
      chordWindows.push(0);
      jumpWindows.push(0);
      handWindows.push(0);
      rhythmWindows.push(0);
      combinedWindows.push(0);
      maxHandRateWindows.push(0);
      jackRateWindows.push(0);
      continue;
    }

    let sumPace = 0;
    let maxPace = 0;
    let sumChord = 0;
    let maxChord = 0;
    let sumJump = 0;
    let maxJump = 0;
    let sumHand = 0;
    let sumIrreg = 0;
    let sumNovelty = 0;
    let sumJack = 0;
    let leftPressCount = 0;
    let rightPressCount = 0;
    let leftActive = 0;
    let rightActive = 0;
    let bothActive = 0;
    let singleSideActive = 0;
    const distinctSlots = new Set<number>();

    for (let i = from; i < to; i++) {
      const ps = paceStrain[i] ?? 0;
      sumPace += ps;
      if (ps > maxPace) maxPace = ps;
      const ch = chordScore[i] ?? 0;
      sumChord += ch;
      if (ch > maxChord) maxChord = ch;
      const jp = jumpScore[i] ?? 0;
      sumJump += jp;
      if (jp > maxJump) maxJump = jp;
      sumHand += handCoordScore[i] ?? 0;
      sumIrreg += rhythmIrreg[i] ?? 0;
      sumNovelty += novelties[i] ?? 0.25;
      sumJack += jackHits[i] ?? 0;

      const c = chunks[i];
      if (c !== undefined) {
        for (const item of c.pressed) distinctSlots.add(item.pos.slot);
      }

      const choice = hands[i];
      if (choice !== undefined) {
        if (choice.leftPressed) leftPressCount++;
        if (choice.rightPressed) rightPressCount++;
        const hasL = choice.left.length > 0;
        const hasR = choice.right.length > 0;
        if (hasL) leftActive++;
        if (hasR) rightActive++;
        if (hasL && hasR) bothActive++;
        else if (hasL || hasR) singleSideActive++;
      }
    }

    const rawRate = count / windowSec;
    const avgNovelty = sumNovelty / count;

    // Pace pillar: per-hand decaying strain (peak-weighted for short rapid hand bursts) with
    // gentle repetition relief and multi-key breadth factor (5+ distinct keys in 1.5s).
    const repeatFactor = 0.9 + 0.1 * clamp(avgNovelty, 0, 1);
    const keyBreadth = 1 + Math.min(0.16, Math.max(0, distinctSlots.size - 4) * 0.05);
    const paceDensity = Math.min(1, count / 1.5);
    const wPace =
      (0.55 * (sumPace / count) + 0.45 * maxPace) * paceDensity * repeatFactor * keyBreadth;

    // Chords pillar: average + peak chord/hold demand.
    const activityDamp = Math.min(1, count / 1.5);
    const wChords = (0.65 * (sumChord / count) + 0.35 * maxChord) * activityDamp;

    // Jumps pillar: sustained + peak wrist leaps.
    const wJumps = (0.62 * (sumJump / count) + 0.38 * maxJump) * Math.min(1, count / 1.5);

    // Hands pillar: distinguishes genuine polyphonic hand independence & rapid multi-key handoffs
    // (like a 7-key 2-hand sweep or bass + melody) from trivial 2-key L-R-L-R alternation.
    const bothInWindow = leftActive > 0 && rightActive > 0;
    const meanHand = sumHand / count;
    let independenceBonus = 0;
    if (bothInWindow) {
      const rateAsymmetry =
        Math.abs(leftPressCount - rightPressCount) / Math.max(1, leftPressCount + rightPressCount);
      const mixedSyncAndSolo = bothActive > 0 && singleSideActive > 0 ? 1.0 : 0.0;
      const multiKeyHandoff = Math.max(0, distinctSlots.size - 3) * 0.42;
      const polyphony = 0.2 + rateAsymmetry * 2.4 + mixedSyncAndSolo * 1.45 + multiKeyHandoff;
      const balance = Math.min(leftActive, rightActive) / Math.max(leftActive, rightActive);
      independenceBonus = polyphony * (0.45 + 0.55 * balance) * Math.min(1.55, rawRate / 2.5);
    }
    const wHands =
      Math.max(meanHand, 0.55 * meanHand + independenceBonus) * Math.min(1, count / 1.5);

    // Rhythm & Unpredictability pillar: timing irregularity leads; pure melodic novelty contributes
    // gently so metronomic steady songs stay low on rhythm.
    const meanIrreg = sumIrreg / count;
    const pacePresence = Math.min(1.25, Math.sqrt(rawRate / 2.0));
    const wRhythm = (meanIrreg * 1.65 + Math.max(0, avgNovelty - 0.35) * 1.5) * pacePresence;

    const wCombined = combinePillars({
      pace: wPace,
      chords: wChords,
      jumps: wJumps,
      hands: wHands,
      rhythm: wRhythm,
    });

    paceWindows.push(wPace);
    chordWindows.push(wChords);
    jumpWindows.push(wJumps);
    handWindows.push(wHands);
    rhythmWindows.push(wRhythm);
    combinedWindows.push(wCombined);
    maxHandRateWindows.push(Math.max(leftPressCount, rightPressCount) / windowSec);
    jackRateWindows.push(sumJack / windowSec);
    twoHandWindowFlags.push(bothInWindow || bothActive > 0 ? 1 : 0);
  }

  const minWindows = Math.max(1, Math.ceil(MIN_EFFECTIVE_SPAN_MS / COMPLEXITY_STEP_MS));

  const rawPillars: Record<ComplexityPillar, number> = {
    pace: aggregateActiveWindows(paceWindows, minWindows),
    chords: aggregateActiveWindows(chordWindows, minWindows),
    jumps: aggregateActiveWindows(jumpWindows, minWindows),
    hands: aggregateActiveWindows(handWindows, minWindows),
    rhythm: aggregateActiveWindows(rhythmWindows, minWindows),
  };

  const temporalScore = aggregateActiveWindows(combinedWindows, minWindows);
  const globalPillarScore = combinePillars(rawPillars);
  const rawScore = 0.78 * temporalScore + 0.22 * globalPillarScore;

  const below = SCORE_LEVEL_EDGES.filter((edge) => rawScore > edge).length;
  const level: ComplexityLevel = COMPLEXITY_LEVELS[below] ?? 5;

  const displayPillars: Record<ComplexityPillar, number> = {
    pace: round2(clamp(rawPillars.pace, 0, 10)),
    chords: round2(clamp(rawPillars.chords, 0, 10)),
    jumps: round2(clamp(rawPillars.jumps, 0, 10)),
    hands: round2(clamp(rawPillars.hands, 0, 10)),
    rhythm: round2(clamp(rawPillars.rhythm, 0, 10)),
  };

  // Top drivers: only emitted for songs past Level 1, thresholded by weighted impact so the #1
  // strongest pillar is never skipped while a weaker one gets included.
  const ranked = COMPLEXITY_PILLARS.map((pillar) => ({
    pillar,
    display: displayPillars[pillar],
    weighted: PILLAR_WEIGHTS[pillar] * rawPillars[pillar],
  })).sort((a, b) => b.weighted - a.weighted);

  const strongest = ranked[0];
  const drivers: ComplexityPillar[] = [];
  if (level >= 2 && strongest !== undefined && strongest.weighted > 0) {
    for (const entry of ranked) {
      if (drivers.length >= 3) break;
      if (entry.weighted >= 1.35 && entry.weighted >= strongest.weighted * 0.5) {
        drivers.push(entry.pillar);
      }
    }
    if (drivers.length === 0 && strongest.display >= 1.0) {
      drivers.push(strongest.pillar);
    }
  }

  // Hand style based on sustained active-window two-hand usage (not isolated one-off chords).
  const twoHandWindows = twoHandWindowFlags.reduce((sum, flag) => sum + flag, 0);
  const twoHandShare =
    twoHandWindowFlags.length > 0 ? twoHandWindows / twoHandWindowFlags.length : 0;
  const requiredShare = requiredTwoHandChunks / n;
  const stretchShare = stretchedOneHandChunks / n;
  const handStyle: HandStyle =
    requiredShare >= 0.15 ||
    (requiredTwoHandChunks >= 2 && twoHandShare >= 0.25) ||
    twoHandShare >= 0.35 ||
    rawPillars.hands >= 2.8
      ? 'two-hands'
      : requiredTwoHandChunks >= 1 ||
          twoHandShare >= 0.1 ||
          stretchShare >= 0.2 ||
          rawPillars.hands >= 1.1 ||
          rawPillars.chords >= 1.5
        ? 'either'
        : 'one-hand';

  // Physical beyond-human limits (per-hand speed, impossible span, or >10 simultaneous fingers).
  const peakSingleHandRate = aggregateActiveWindows(maxHandRateWindows, minWindows);
  const peakJackRate = aggregateActiveWindows(jackRateWindows, minWindows);
  const beyondHumanReasons: BeyondHumanReason[] = [];
  if (maxOccupied > layout.maxFingersPerHand * 2) beyondHumanReasons.push('too-many-keys');
  if (impossibleSpanChunks >= 2) beyondHumanReasons.push('unreachable-span');
  if (peakSingleHandRate > 11 || peakJackRate > 10) beyondHumanReasons.push('extreme-speed');

  return {
    level,
    score: round2(rawScore),
    breakdown: {
      pillars: displayPillars,
      drivers,
      handStyle,
      layout: layout.id,
      beyondHuman: beyondHumanReasons.length > 0,
      beyondHumanReasons,
    },
  };
}

/**
 * Lightweight Zod-free guard for already-trusted serialized song JSON (e.g. a Published Song's file
 * fetched on the Song page), allowing browser surfaces to import `@specy/song-format/complexity`
 * without pulling Zod into their bundle.
 */
function isComplexitySong(value: unknown): value is SongFile {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  if (!('type' in value) || !('data' in value) || !('tracks' in value) || !('bpm' in value)) {
    return false;
  }
  const type = value.type;
  if (type !== 'composed' && type !== 'recorded' && type !== 'vsrg') return false;
  if (typeof value.bpm !== 'number' || !Number.isFinite(value.bpm) || value.bpm <= 0) return false;
  if (!Array.isArray(value.tracks)) return false;
  const data = value.data;
  if (typeof data !== 'object' || data === null || !('appName' in data)) return false;
  const appName = data.appName;
  if (!GAME_IDS.some((id) => GAMES[id].storageId === appName)) return false;
  if (type === 'composed' && (!('columnTempos' in value) || !Array.isArray(value.columnTempos))) {
    return false;
  }
  if (type === 'vsrg' && (!('keys' in value) || typeof value.keys !== 'number')) return false;
  return true;
}

/**
 * Computes Complexity directly from an already-parsed serialized song object without running full
 * Zod schema validation. Returns null if the object is not a recognizable song file.
 */
export function complexityFromRaw(
  input: unknown,
  options: ComplexityOptions = {}
): Complexity | null {
  if (!isComplexitySong(input)) return null;
  try {
    return complexity(input, options);
  } catch {
    return null;
  }
}
