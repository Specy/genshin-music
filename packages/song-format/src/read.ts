// The one entry: unknown data in, a song or the reason it is not one out. Nothing here throws for a
// bad file, whatever it holds.
import type { z } from 'zod';
import { GAME_IDS, GAMES, type GameId } from './games.generated.ts';
import {
  CURRENT_VERSIONS,
  SONG_KINDS,
  songSchema,
  type SongFile,
  type SongKind,
} from './schema.ts';

/** Why a file is not a song, as a code a server can store and an app can translate. */
export const REFUSAL_CODES = [
  /** Not an object with a song's `type`, or a list holding something else. */
  'not-a-song',
  /** A list of several songs, or of none. A file holds one song. */
  'not-one-song',
  /** A `type` the format does not have, such as a folder or a theme. */
  'unknown-kind',
  /** A song in an older format, which the app reads and saves anew in the current one. */
  'old-version',
  /** A song from a newer app than this package knows. */
  'newer-version',
  /** `data.appName` names no game. */
  'unknown-game',
  /** A track names an instrument its game does not have. */
  'unknown-instrument',
  /** A track stores a setting its instrument does not declare, or a value the setting lacks. */
  'invalid-setting',
  /** A field the format does not have. */
  'unknown-field',
  /** A field is missing or has the wrong type. */
  'wrong-type',
  /** A number is infinite or not a number. */
  'not-finite',
  /** A value is not one the field allows (a Basepoint, an icon, a number of keys...). */
  'invalid-value',
  /** A number is outside its bounds. */
  'out-of-range',
  /** A text is longer than its bound. */
  'too-long',
  /** A list holds more than its bound. */
  'too-many',
  /** Fields disagree: a note past the last column, a Lane past the chart's keys, a note twice. */
  'inconsistent',
] as const;

export type RefusalCode = (typeof REFUSAL_CODES)[number];

export type ReadResult =
  | { ok: true; game: GameId; song: SongFile }
  | {
      ok: false;
      code: RefusalCode;
      /** Where in the file, as keys and indexes; empty for the file itself. */
      path: (string | number)[];
      /** For people reading logs, in English. The code is what to act on. */
      message: string;
    };

function refuse(code: RefusalCode, message: string, path: (string | number)[] = []): ReadResult {
  return { ok: false, code, path, message };
}

function codeOf(issue: z.core.$ZodIssue): RefusalCode {
  switch (issue.code) {
    case 'custom':
      return REFUSAL_CODES.find((code) => code === issue.params?.['refusal']) ?? 'wrong-type';
    case 'unrecognized_keys':
      return 'unknown-field';
    case 'invalid_type':
      return typeof issue.input === 'number' && !Number.isFinite(issue.input)
        ? 'not-finite'
        : 'wrong-type';
    case 'too_big':
      if (issue.origin === 'string') return 'too-long';
      return issue.origin === 'array' ? 'too-many' : 'out-of-range';
    case 'too_small':
      return issue.origin === 'array' ? 'wrong-type' : 'out-of-range';
    case 'invalid_value':
    case 'invalid_format':
    case 'invalid_union':
      return 'invalid-value';
    default:
      return 'wrong-type';
  }
}

function pathOf(issue: z.core.$ZodIssue): (string | number)[] {
  return issue.path.map((key) => (typeof key === 'symbol' ? String(key) : key));
}

/**
 * Read unknown data, such as a parsed upload, as a song in the current format of any game, without
 * converting it. A file downloaded from the app is a list holding one song, so a list of exactly
 * one is read as that song. What comes back is the song as the file holds it, minus the legacy
 * sheet fields a Sky download adds.
 */
export function readSong(input: unknown): ReadResult {
  let candidate = input;
  if (Array.isArray(input)) {
    if (input.length !== 1) return refuse('not-one-song', `The list holds ${input.length} entries`);
    candidate = input[0];
  }
  if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) {
    return refuse('not-a-song', 'A song is an object');
  }
  if (!('type' in candidate) || typeof candidate.type !== 'string') {
    // The oldest files have no `type`: the Sky sheet format, and the app's first songs.
    const legacy =
      'songNotes' in candidate ||
      ('data' in candidate &&
        typeof candidate.data === 'object' &&
        candidate.data !== null &&
        'isComposedVersion' in candidate.data);
    return legacy
      ? refuse('old-version', 'A song from before the format had a type')
      : refuse('not-a-song', 'A song has a type', ['type']);
  }
  const type = candidate.type;
  const kind: SongKind | undefined = SONG_KINDS.find((known) => known === type);
  if (kind === undefined) return refuse('unknown-kind', `No song is of type "${type}"`, ['type']);
  const version = 'version' in candidate ? candidate.version : undefined;
  if (typeof version !== 'number') return refuse('wrong-type', 'A song has a version', ['version']);
  if (version < CURRENT_VERSIONS[kind]) {
    return refuse(
      'old-version',
      `A ${kind} song in v${version}, before v${CURRENT_VERSIONS[kind]}`,
      ['version']
    );
  }
  if (version > CURRENT_VERSIONS[kind]) {
    return refuse(
      'newer-version',
      `A ${kind} song in v${version}, after v${CURRENT_VERSIONS[kind]}`,
      ['version']
    );
  }
  const data = 'data' in candidate ? candidate.data : undefined;
  if (typeof data !== 'object' || data === null)
    return refuse('wrong-type', 'A song has data', ['data']);
  const appName = 'appName' in data ? data.appName : undefined;
  const game = GAME_IDS.find((id) => GAMES[id].storageId === appName);
  if (game === undefined)
    return refuse('unknown-game', 'The song names no known game', ['data', 'appName']);
  const schema = songSchema(game, kind);
  if (schema === undefined)
    return refuse('unknown-game', `No schema reads ${game}`, ['data', 'appName']);
  const parsed = schema.safeParse(candidate, { reportInput: true });
  if (parsed.success) return { ok: true, game, song: parsed.data };
  const [issue] = parsed.error.issues;
  if (issue === undefined) return refuse('wrong-type', 'The song did not pass its schema');
  return refuse(codeOf(issue), issue.message, pathOf(issue));
}
