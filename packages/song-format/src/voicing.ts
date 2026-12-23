// Which Tracks of a song sound, and which Button each of their notes presses. Complexity and
// Keyboard Fit both read a song through here, so the two agree on what is heard: Mute and Solo as
// the app's isTrackAudible reads them, each Track's effective Basepoint, and Stranded Notes left out.
// No runtime zod code, as complexity.ts asks of everything it imports.
import { GAMES, type GameId } from './games.generated.ts';
import type { InstrumentRule } from './gameRules.ts';
import { PITCHES } from './limits.ts';
import type { ComposedSongFile, RecordedSongFile } from './schema.ts';

const PITCH_INDEX = new Map<string, number>(PITCHES.map((pitch, index) => [pitch, index]));

/** How one audible Track turns its Note Numbers into Buttons. */
export type TrackVoicing = {
  /** The Track's instrument, by the name the file gives. */
  readonly instrument: string;
  /** That instrument's rule in its game's generated roster. */
  readonly rule: InstrumentRule;
  /** Semitones the Track's effective Basepoint (its own, else the song's) lifts each Button by. */
  readonly basepointOffset: number;
  /** The Button that sounds a Note Number on this Track; undefined for a Stranded Note. */
  readonly buttonOf: (noteNumber: number) => number | undefined;
};

/**
 * The voicing of each Track of a song, in track order: null for a Track that does not sound, which
 * is one that is muted, one that is not Solo while another is, or one whose instrument its game's
 * roster does not hold.
 */
export function trackVoicings(
  song: ComposedSongFile | RecordedSongFile,
  gameId: GameId
): (TrackVoicing | null)[] {
  const game = GAMES[gameId];
  const hasSolo = song.tracks.some((track) => track.instrument.solo);
  return song.tracks.map((track) => {
    const inst = track.instrument;
    if (inst.muted) return null;
    if (hasSolo && !inst.solo) return null;
    if (!Object.hasOwn(game.instruments, inst.name)) return null;
    const rule = game.instruments[inst.name];
    if (rule === undefined) return null;

    const effectivePitch = inst.pitch === '' ? song.pitch : inst.pitch;
    const basepointOffset = PITCH_INDEX.get(effectivePitch) ?? 0;

    // Two Buttons with one Note Number: the first one sounds it.
    const soundingToButton = new Map<number, number>();
    for (let button = 0; button < rule.soundings.length; button++) {
      const sounding = rule.soundings[button];
      if (sounding !== undefined && !soundingToButton.has(sounding)) {
        soundingToButton.set(sounding, button);
      }
    }
    return {
      instrument: inst.name,
      rule,
      basepointOffset,
      buttonOf: (noteNumber) => soundingToButton.get(noteNumber - basepointOffset),
    };
  });
}
