// Writes src/games.generated.ts from the app's game configuration (src/lib/games/<id>/), so the
// package never holds a hand-written copy of what a game ships (ADR-0020). Run it with
// `pnpm --filter @specy/song-format run generate` after a game, Shape, or instrument changes;
// the drift test in test/songFormatDrift.test.ts fails until then.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const GAMES_DIR = join(import.meta.dirname, '..', '..', '..', 'src', 'lib', 'games');
const OUTPUT = join(import.meta.dirname, '..', 'src', 'games.generated.ts');

const PITCH_CLASSES: Readonly<Record<string, number>> = {
  Cb: 11,
  C: 0,
  'C#': 1,
  Db: 1,
  D: 2,
  'D#': 3,
  Eb: 3,
  E: 4,
  'E#': 5,
  Fb: 4,
  F: 5,
  'F#': 6,
  Gb: 6,
  G: 7,
  'G#': 8,
  Ab: 8,
  A: 9,
  'A#': 10,
  Bb: 10,
  B: 11,
  'B#': 0,
};

function fail(message: string): never {
  throw new Error(`[song-format generate] ${message}`);
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function field(value: unknown, key: string, context: string): unknown {
  if (!isRecord(value) || !(key in value)) fail(`${context}: missing "${key}"`);
  return value[key];
}

function nearestChromaticMatch(nominal: number, pitchClass: number): number | null {
  const upward = (((pitchClass - nominal) % 12) + 12) % 12;
  const offset = upward <= 6 ? upward : upward - 12;
  return Math.abs(offset) >= 6 ? null : nominal + offset;
}

function parseNoteName(name: string): number | null {
  const match = /^([A-G](?:#|b)?)(-?\d{1,2})$/.exec(name);
  if (match === null) return null;
  const pitchClass = PITCH_CLASSES[match[1] ?? ''];
  if (pitchClass === undefined) return null;
  return (Number(match[2]) + 1) * 12 + pitchClass;
}

/**
 * Mirrors src/lib/games/registry.ts `normalizeNotes` derivation for nominal & sounding Note Numbers
 * so `@specy/song-format` resolves notes identically without importing Svelte or Vite globs.
 */
function resolveInstrumentNotes(
  context: string,
  authoredNotes: unknown,
  presets: Record<string, unknown>,
  register: unknown
): { nominals: number[]; soundings: number[]; assigned: number[] } {
  const raw = typeof authoredNotes === 'string' ? presets[authoredNotes] : authoredNotes;
  if (!Array.isArray(raw) || raw.length === 0) {
    fail(`${context}: notes must be a known preset or non-empty array`);
  }
  const resolved = raw.map((entry, index) => {
    const nominal = field(entry, 'nominal', `${context} note ${index}`);
    if (typeof nominal !== 'number' || !Number.isInteger(nominal)) {
      fail(`${context} note ${index}: nominal must be an integer`);
    }
    const baseNote = field(entry, 'baseNote', `${context} note ${index}`);
    if (typeof baseNote !== 'string') {
      fail(`${context} note ${index}: baseNote must be a string`);
    }
    const pitched = isRecord(entry) ? entry['pitched'] !== false : true;
    let sounding = nominal;
    if (pitched) {
      const pitchClass = PITCH_CLASSES[baseNote];
      if (pitchClass === undefined) {
        fail(`${context} note ${index}: unknown baseNote "${baseNote}"`);
      }
      const match = nearestChromaticMatch(nominal, pitchClass);
      if (match === null) {
        fail(`${context} note ${index}: tritone ambiguity for baseNote "${baseNote}" / ${nominal}`);
      }
      sounding = match;
    }
    return { nominal, pitched, sounding };
  });
  if (register !== undefined) {
    if (typeof register !== 'string') fail(`${context}: register must be a string`);
    const pitchedNotes = resolved.filter((n) => n.pitched);
    if (pitchedNotes.length === 0) fail(`${context}: register declared with no pitched buttons`);
    const anchor = parseNoteName(register);
    if (anchor === null) fail(`${context}: invalid register "${register}"`);
    const lowest = pitchedNotes.reduce((a, b) => (b.sounding < a.sounding ? b : a));
    if ((anchor - lowest.sounding) % 12 !== 0) {
      fail(`${context}: register "${register}" pitch class disagrees with lowest pitched button`);
    }
    const displacement = anchor - lowest.sounding;
    if (displacement !== 0) {
      for (const note of resolved) note.sounding += displacement;
    }
  }
  return {
    nominals: resolved.map((note) => note.nominal),
    soundings: resolved.map((note) => note.sounding),
    assigned: resolved.flatMap((note, button) => (note.pitched ? [] : [button])),
  };
}

/**
 * Strips line/block comments while preserving string literals so balanced-brace scanning of
 * `shapes.ts` never matches commented-out properties or braces inside comments.
 */
function stripComments(source: string): string {
  let out = '';
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      out += ch;
      i++;
      while (i < source.length) {
        const c = source[i];
        out += c;
        if (c === '\\' && i + 1 < source.length) {
          out += source[i + 1];
          i += 2;
          continue;
        }
        i++;
        if (c === quote) break;
      }
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

/**
 * Extracts Shape capacity & columns from src/lib/games/<id>/shapes.ts (which cannot be imported
 * directly in plain Node because it imports Svelte components). Uses balanced-brace scanning over
 * the exported `shapes` object so nested braces (inline `noteShape` objects, `assign` callbacks)
 * and comments cannot break parsing. Verified against live Shapes in test/songFormatDrift.test.ts.
 */
function parseShapesFile(gameId: string): Record<string, { capacity: number; columns?: number }> {
  const path = join(GAMES_DIR, gameId, 'shapes.ts');
  const clean = stripComments(readFileSync(path, 'utf8'));
  const exportMatch = /export\s+const\s+shapes\b[^=]*=\s*\{/.exec(clean);
  if (exportMatch === null) fail(`${gameId}/shapes.ts: missing "export const shapes = {"`);
  const shapes: Record<string, { capacity: number; columns?: number }> = {};

  let i = exportMatch.index + exportMatch[0].length;
  let depth = 1;
  while (i < clean.length && depth > 0) {
    const ch = clean[i];
    if (depth === 1 && (ch === "'" || ch === '"')) {
      const keyMatch = /^['"]([a-z0-9-]+)['"]\s*:\s*\{/.exec(clean.slice(i));
      if (keyMatch !== null) {
        const id = keyMatch[1];
        const bodyStart = i + keyMatch[0].length;
        let scan = bodyStart;
        let inner = 1;
        while (scan < clean.length && inner > 0) {
          if (clean[scan] === '{') inner++;
          else if (clean[scan] === '}') inner--;
          scan++;
        }
        if (inner !== 0) fail(`${gameId}/shapes.ts: unclosed brace for shape "${String(id)}"`);
        // Only inspect top-level fields of the shape block (ignoring nested braces).
        const fullBody = clean.slice(bodyStart, scan - 1);
        let topLevel = '';
        let nested = 0;
        for (let k = 0; k < fullBody.length; k++) {
          const c = fullBody[k];
          if (c === '{') nested++;
          else if (c === '}') nested--;
          else if (nested === 0) topLevel += c;
        }
        const capacityMatch = /\bcapacity\s*:\s*(\d+)/.exec(topLevel);
        if (capacityMatch === null)
          fail(`${gameId}/shapes.ts: shape "${String(id)}" missing capacity`);
        const capacity = Number(capacityMatch[1]);
        const columnsMatch = /\bcolumns\s*:\s*(\d+)/.exec(topLevel);
        if (id !== undefined) {
          shapes[id] =
            columnsMatch !== null ? { capacity, columns: Number(columnsMatch[1]) } : { capacity };
        }
        i = scan;
        continue;
      }
    }
    if (ch === '{') depth++;
    else if (ch === '}') depth--;
    i++;
  }
  if (Object.keys(shapes).length === 0) fail(`${gameId}/shapes.ts: no shapes parsed`);
  return shapes;
}

function gameRules(id: string): Record<string, unknown> {
  const gameDir = join(GAMES_DIR, id);
  const gameJson = readJson(join(gameDir, 'game.json'));
  const presetsRaw = readJson(join(gameDir, 'presets.json'));
  if (!isRecord(presetsRaw)) fail(`${id}/presets.json must be an object`);
  const storageId = field(gameJson, 'storageId', `${id}/game.json`);
  if (typeof storageId !== 'string') fail(`${id}: storageId must be a string`);
  const composer = field(gameJson, 'composer', `${id}/game.json`);
  const changers = field(composer, 'tempoChangers', `${id}/game.json composer`);
  if (!Array.isArray(changers)) fail(`${id}: composer.tempoChangers must be an array`);
  // A composed column stores an index into this list, which is why each id must be its position.
  const tempoChangers = changers.map((changer: unknown, index) => {
    if (field(changer, 'id', `${id} tempo changer ${index}`) !== index) {
      fail(`${id}: tempo changer ${index} must have id ${index}`);
    }
    const multiplier = field(changer, 'changer', `${id} tempo changer ${index}`);
    if (typeof multiplier !== 'number' || !(multiplier > 0)) {
      fail(`${id}: tempo changer ${index} needs a positive multiplier`);
    }
    return multiplier;
  });

  const notesConfig = field(gameJson, 'notes', `${id}/game.json`);
  const gridColumns = field(notesConfig, 'perRow', `${id}/game.json notes`);
  const canonicalNoteIds = field(notesConfig, 'canonicalNoteIds', `${id}/game.json notes`);
  if (typeof gridColumns !== 'number' || !Number.isInteger(gridColumns) || gridColumns <= 0) {
    fail(`${id}: notes.perRow must be a positive integer`);
  }
  if (
    !Array.isArray(canonicalNoteIds) ||
    !canonicalNoteIds.every((n) => typeof n === 'number' && Number.isInteger(n))
  ) {
    fail(`${id}: notes.canonicalNoteIds must be an integer array`);
  }

  const shapes = parseShapesFile(id);
  const instrumentsDir = join(gameDir, 'instruments');
  const instrumentNames = readdirSync(instrumentsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  if (instrumentNames.length === 0) fail(`${id}: no instruments under ${instrumentsDir}`);

  const instruments: Record<string, unknown> = {};
  for (const name of instrumentNames) {
    const context = `${id}/instruments/${name}/meta.json`;
    const meta = readJson(join(instrumentsDir, name, 'meta.json'));
    const shape = field(meta, 'shape', context);
    if (typeof shape !== 'string' || !(shape in shapes)) {
      fail(`${context}: unknown shape "${String(shape)}"`);
    }
    const sustainRaw = isRecord(meta) ? meta['sustain'] : undefined;
    const sustain = isRecord(sustainRaw) && sustainRaw['loopMode'] !== 'one-shot';
    const { nominals, soundings, assigned } = resolveInstrumentNotes(
      context,
      field(meta, 'notes', context),
      presetsRaw,
      isRecord(meta) ? meta['register'] : undefined
    );
    instruments[name] = { shape, sustain, nominals, soundings, assigned };
  }

  const instrumentsConfig = field(gameJson, 'instruments', `${id}/game.json`);
  const listed = field(instrumentsConfig, 'list', `${id}/game.json instruments`);
  if (!Array.isArray(listed) || typeof listed[0] !== 'string') {
    fail(`${id}: instruments.list must have a default instrument`);
  }
  const defaultInst = instruments[listed[0]];
  if (!isRecord(defaultInst) || typeof defaultInst['shape'] !== 'string') {
    fail(`${id}: default instrument "${listed[0]}" missing from instruments`);
  }
  const canonicalShape = defaultInst['shape'];
  const canonicalRule = shapes[canonicalShape];
  if (
    canonicalRule === undefined ||
    canonicalRule.capacity !== canonicalNoteIds.length ||
    canonicalRule.columns !== gridColumns
  ) {
    fail(
      `${id}: canonicalShape "${canonicalShape}" disagrees with notes.canonicalNoteIds / perRow`
    );
  }

  return {
    storageId,
    tempoChangers,
    defaultInstrument: listed[0],
    canonicalShape,
    gridColumns,
    canonicalNoteIds,
    shapes,
    instruments,
  };
}

const ids = readdirSync(GAMES_DIR, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .filter((name) => {
    try {
      return readdirSync(join(GAMES_DIR, name)).includes('game.json');
    } catch {
      return false;
    }
  })
  .sort();
if (ids.length === 0) fail(`no game folder under ${GAMES_DIR}`);

const games = Object.fromEntries(ids.map((id) => [id, gameRules(id)]));
writeFileSync(
  OUTPUT,
  [
    '// GENERATED by scripts/generateGames.ts from src/lib/games. Do not edit: run the script.',
    "import type { GameRules } from './gameRules.ts';",
    '',
    `export const GAME_IDS = ${JSON.stringify(ids)} as const;`,
    '',
    'export type GameId = (typeof GAME_IDS)[number];',
    '',
    `export const GAMES: Readonly<Record<GameId, GameRules>> = ${JSON.stringify(games)};`,
    '',
  ].join('\n')
);
