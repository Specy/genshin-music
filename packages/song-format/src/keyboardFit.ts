// Keyboard Fit: how much of a song one keyboard of its game can play (CONTEXT.md). A song made to
// be listened to can spread over instruments and Basepoints that no single keyboard holds; this
// says how far a song is from being played by one person on one instrument.
//
// What is read is what is heard: the audible Tracks, each note through its own Track's instrument
// and effective Basepoint, Stranded Notes left out (./voicing.ts, as Complexity reads a song).
//
// A keyboard is one instrument of the game's roster at one Basepoint. It has a key for a note of a
// Pitched Button when one of its own Pitched Buttons sounds that Note Number. A note of an Assigned
// Button (a Ukulele chord, a drum) it has a key for only when it is that Track's own instrument at
// that Track's own Basepoint: the Note Number of an Assigned Button is an identity its instrument
// and the Basepoint carry, never a pitch, so no key of another keyboard stands in for it, whatever
// its number.
//
// Every Basepoint is tried, since moving a whole song to another one changes no key that is pressed.
//
// A Track on an instrument with no Pitched Button at all (a drum, an SFX pad) is accompaniment:
// its notes are not counted while the song has any other note, as what is learned is the melody.
// A song of such Tracks alone is counted on them.
//
// No runtime zod code, so a page can work this out without the schemas.
import { songGame } from './facts.ts';
import { GAME_IDS, GAMES, type GameId } from './games.generated.ts';
import { PITCHES } from './limits.ts';
import type { ComposedSongFile, RecordedSongFile } from './schema.ts';
import { trackVoicings } from './voicing.ts';

export type KeyboardFit = {
  /**
   * The instrument whose keyboard has a key for the most counted notes; null when none is counted.
   * Among keyboards that fit as many: the song's own instruments in track order, then the game's
   * default instrument, then the roster's order; and of one instrument, the Basepoint of its first
   * Track (the song's, for an instrument the song has not) before the others from C up.
   */
  readonly instrument: string | null;
  /** The Basepoint that keyboard is set to. */
  readonly basepoint: (typeof PITCHES)[number];
  /** The notes counted: those that sound, without the accompaniment the header describes. */
  readonly counted: number;
  /** Of the counted notes, those the keyboard has a key for. */
  readonly fitting: number;
  /**
   * `fitting` of `counted`, in percent, rounded down: 100 only for a song that fits whole. 0 when
   * no note is counted, as a song that sounds nothing is nothing to play.
   */
  readonly percent: number;
};

/** How many notes there are of each Note Number. */
type Tally = Map<number, number>;

/**
 * The notes of Assigned Buttons, by the one keyboard that has a key for them: the instrument, then
 * the semitones its Basepoint lifts it by.
 */
type AssignedTally = Map<string, Map<number, number>>;

/** The Note Numbers each instrument's Pitched Buttons sound at Basepoint C. */
const pitchedKeysByGame = new Map<GameId, ReadonlyMap<string, ReadonlySet<number>>>();

function pitchedKeysOf(gameId: GameId): ReadonlyMap<string, ReadonlySet<number>> {
  const known = pitchedKeysByGame.get(gameId);
  if (known !== undefined) return known;
  const keyboards = new Map<string, ReadonlySet<number>>();
  for (const [name, rule] of Object.entries(GAMES[gameId].instruments)) {
    const assigned = new Set(rule.assigned);
    keyboards.set(name, new Set(rule.soundings.filter((_, button) => !assigned.has(button))));
  }
  pitchedKeysByGame.set(gameId, keyboards);
  return keyboards;
}

function count(tally: Tally): number {
  let sum = 0;
  for (const notes of tally.values()) sum += notes;
  return sum;
}

function countAssigned(tally: AssignedTally): number {
  let sum = 0;
  for (const byOffset of tally.values()) sum += count(byOffset);
  return sum;
}

/** The notes of `tally` that `keys`, lifted by `offset` semitones, hold. */
function held(tally: Tally, keys: ReadonlySet<number>, offset: number): number {
  let sum = 0;
  for (const [noteNumber, notes] of tally) if (keys.has(noteNumber - offset)) sum += notes;
  return sum;
}

const NO_NOTES: Tally = new Map();

/** The semitones each Basepoint lifts a keyboard by, from C to B. */
const OFFSETS = PITCHES.map((_, offset) => offset);

/** The Keyboard Fit of a song. A chart has none: it is played on Lanes, not on a keyboard. */
export function keyboardFit(song: ComposedSongFile | RecordedSongFile): KeyboardFit {
  const gameId = songGame(song);
  const game = GAMES[gameId];
  const pitchedKeys = pitchedKeysOf(gameId);
  const voicings = trackVoicings(song, gameId);
  // Where a note holds its Note Number: [column, number, span] composed, [number, time, held] recorded.
  const numberAt = song.type === 'composed' ? 1 : 0;

  const pitched: Tally = new Map();
  const assigned: AssignedTally = new Map();
  const accompaniment: AssignedTally = new Map();
  // Each audible instrument once, in track order, with the Basepoint of the first Track that has it.
  const ownOffsets = new Map<string, number>();

  for (const [trackIndex, track] of song.tracks.entries()) {
    const voicing = voicings[trackIndex];
    if (voicing === null || voicing === undefined) continue;
    const { rule, basepointOffset } = voicing;
    const assignedButtons = new Set(rule.assigned);
    // An instrument with no Pitched Button is accompaniment, whatever it plays.
    const assignedOfTrack =
      rule.assigned.length === rule.soundings.length ? accompaniment : assigned;
    let sounds = false;
    for (const note of track.notes) {
      const noteNumber = note[numberAt];
      const button = voicing.buttonOf(noteNumber);
      if (button === undefined) continue; // Stranded Note: silent, so nothing to play.
      sounds = true;
      if (!assignedButtons.has(button)) {
        pitched.set(noteNumber, (pitched.get(noteNumber) ?? 0) + 1);
        continue;
      }
      let byOffset = assignedOfTrack.get(voicing.instrument);
      if (byOffset === undefined) assignedOfTrack.set(voicing.instrument, (byOffset = new Map()));
      byOffset.set(basepointOffset, (byOffset.get(basepointOffset) ?? 0) + 1);
    }
    if (sounds && !ownOffsets.has(voicing.instrument)) {
      ownOffsets.set(voicing.instrument, voicing.basepointOffset);
    }
  }

  const melody = count(pitched) + countAssigned(assigned);
  const countedPitched = melody > 0 ? pitched : NO_NOTES;
  const countedAssigned = melody > 0 ? assigned : accompaniment;
  const counted = melody > 0 ? melody : countAssigned(accompaniment);
  if (counted === 0) {
    return { instrument: null, basepoint: song.pitch, counted: 0, fitting: 0, percent: 0 };
  }

  const songOffset = Math.max(0, PITCHES.indexOf(song.pitch));
  // The order the keyboards are tried in is the order they are preferred in: only one that fits
  // more notes replaces the one kept.
  const instruments = new Set([
    ...ownOffsets.keys(),
    game.defaultInstrument,
    ...Object.keys(game.instruments),
  ]);
  let best = { instrument: '', offset: 0, fitting: -1 };
  search: for (const instrument of instruments) {
    const keys = pitchedKeys.get(instrument);
    if (keys === undefined) continue;
    const ownAssigned = countedAssigned.get(instrument);
    const preferred = ownOffsets.get(instrument) ?? songOffset;
    const offsets = [preferred, ...OFFSETS.filter((offset) => offset !== preferred)];
    for (const offset of offsets) {
      const fitting = held(countedPitched, keys, offset) + (ownAssigned?.get(offset) ?? 0);
      if (fitting > best.fitting) best = { instrument, offset, fitting };
      if (fitting === counted) break search;
    }
  }

  return {
    instrument: best.instrument,
    basepoint: PITCHES[best.offset] ?? song.pitch,
    counted,
    fitting: best.fitting,
    percent: Math.floor((best.fitting * 100) / counted),
  };
}

/** Whether a value read as JSON has what keyboardFit reads of a song: its game, tracks and notes. */
function isFitSong(value: unknown): value is ComposedSongFile | RecordedSongFile {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  if (!('type' in value) || !('data' in value) || !('tracks' in value) || !('pitch' in value)) {
    return false;
  }
  if (value.type !== 'composed' && value.type !== 'recorded') return false;
  if (!PITCHES.some((pitch) => pitch === value.pitch)) return false;
  const data = value.data;
  if (typeof data !== 'object' || data === null || !('appName' in data)) return false;
  const appName = data.appName;
  if (!GAME_IDS.some((id) => GAMES[id].storageId === appName)) return false;
  return Array.isArray(value.tracks);
}

/**
 * The Keyboard Fit of a song a page already holds as parsed JSON, without the schemas (the package's
 * `./keyboardFit` entry brings no zod, as `./complexity` brings none). Null for what is not a
 * recorded or composed song, a chart among them, and for one whose tracks do not read.
 */
export function keyboardFitFromRaw(input: unknown): KeyboardFit | null {
  if (!isFitSong(input)) return null;
  try {
    return keyboardFit(input);
  } catch {
    return null;
  }
}
