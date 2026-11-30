// Facts about a song that passed readSong, worked out from the file as it is: no song is converted
// to another game or kind to answer them.
import { GAME_IDS, GAMES, type GameId } from './games.generated.ts';
import type { ComposedSongFile, SongFile, SongKind } from './schema.ts';

/** One note as it sounds: when it starts and how long it is held, in ms from the song's start. */
export type TimedNote = {
  timeMs: number;
  /** 0 for a one-shot: a composed note of one column, a tapped recorded note, a tapped Hit Object. */
  durationMs: number;
  /** What is pressed: the Note Number of a song's note, the Lane of a chart's Hit Object. */
  key: number;
};

export type SongFacts = {
  game: GameId;
  kind: SongKind;
  /**
   * The instruments of the tracks that hold notes, by the names the file gives, each once, in track
   * order. A name is well formed but may be one no game has yet: the app decides what it can play.
   */
  instruments: string[];
  lengthMs: number;
  noteCount: number;
  /** The song's tempo in beats per minute, as the file states it. */
  bpm: number;
};

/** The game a song belongs to. Throws only for a value that did not come from readSong. */
export function songGame(song: SongFile): GameId {
  const game = GAME_IDS.find((id) => GAMES[id].storageId === song.data.appName);
  if (game === undefined) throw new TypeError('Not a song from readSong: its game is unknown');
  return game;
}

export function songKind(song: SongFile): SongKind {
  return song.type;
}

/** The names the file gives the instruments of its tracks that hold notes, each once, in order. */
export function songInstruments(song: SongFile): string[] {
  const names =
    song.type === 'vsrg'
      ? song.tracks
          .filter((track) => track.hitObjects.length > 0)
          .map((track) => track.instrument.name)
      : song.tracks.filter((track) => track.notes.length > 0).map((track) => track.instrument.name);
  return [...new Set(names)];
}

/** Notes in a song, every track together; Hit Objects in a chart. */
export function songNoteCount(song: SongFile): number {
  if (song.type === 'vsrg')
    return song.tracks.reduce((sum, track) => sum + track.hitObjects.length, 0);
  return song.tracks.reduce((sum, track) => sum + track.notes.length, 0);
}

export function songBpm(song: SongFile): number {
  return song.bpm;
}

/**
 * When each column of a composed song starts, in ms, with one more entry for where the last one
 * ends. The arithmetic is the app's own (ComposedSong.toRecordedSong): exact times added up column
 * by column and rounded only when read, so a composed song and its recorded conversion agree to
 * the millisecond.
 */
function columnStarts(song: ComposedSongFile): number[] {
  const multipliers = GAMES[songGame(song)].tempoChangers;
  const msPerBeat = 60000 / song.bpm;
  const starts = [0];
  let exact = 0;
  for (const tempo of song.columnTempos) {
    exact += msPerBeat * (multipliers[tempo] ?? 1);
    starts.push(exact);
  }
  return starts;
}

/** Every note of a song, or every Hit Object of a chart, with its time, in file order. */
export function timedNotes(song: SongFile): TimedNote[] {
  if (song.type === 'recorded') {
    return song.tracks.flatMap((track) =>
      track.notes.map(([key, timeMs, durationMs = 0]) => ({ timeMs, durationMs, key }))
    );
  }
  if (song.type === 'vsrg') {
    return song.tracks.flatMap((track) =>
      track.hitObjects.map(([key, timeMs, durationMs]) => ({ timeMs, durationMs, key }))
    );
  }
  const starts = columnStarts(song);
  const last = starts.length - 1;
  return song.tracks.flatMap((track) =>
    track.notes.map(([column, key, span = 1]) => {
      const timeMs = Math.round(starts[Math.min(column, last)] ?? 0);
      const end = Math.round(starts[Math.min(column + span, last)] ?? 0);
      return { timeMs, durationMs: span > 1 ? end - timeMs : 0, key };
    })
  );
}

/** From the song's start to the moment its last note stops being held, in ms. */
export function songLengthMs(song: SongFile): number {
  return timedNotes(song).reduce(
    (length, note) => Math.max(length, note.timeMs + note.durationMs),
    0
  );
}

export function songFacts(song: SongFile): SongFacts {
  return {
    game: songGame(song),
    kind: songKind(song),
    instruments: songInstruments(song),
    lengthMs: songLengthMs(song),
    noteCount: songNoteCount(song),
    bpm: songBpm(song),
  };
}
