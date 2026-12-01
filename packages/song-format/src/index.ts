// @specy/song-format: the song file format of Sky Music and Genshin Music, and facts about a song.
// It holds no Svelte, no DOM and no audio, and reads a song of any game without converting it.
export { readSong, REFUSAL_CODES, type ReadResult, type RefusalCode } from './read.ts';
export {
  CURRENT_VERSIONS,
  JUDGMENT_DIFFICULTY,
  NOTE_ICONS,
  SNAP_POINTS,
  SONG_KINDS,
  VSRG_KEYS,
  songSchema,
  type ComposedSongFile,
  type RecordedSongFile,
  type SongFile,
  type SongKind,
  type SongLibrary,
  type TrackInstrument,
  type VsrgSongFile,
} from './schema.ts';
export {
  songBpm,
  songFacts,
  songGame,
  songInstruments,
  songKind,
  songLengthMs,
  songNoteCount,
  timedNotes,
  type SongFacts,
  type TimedNote,
} from './facts.ts';
export {
  busyPressRate,
  CHORD_NOTE_WEIGHT,
  CHUNK_WINDOW_MS,
  complexity,
  COMPLEXITY_LEVELS,
  LEVEL_EDGES,
  PACE_PERCENTILE,
  PACE_STEP_MS,
  PACE_WINDOW_MS,
  type Complexity,
  type ComplexityLevel,
} from './complexity.ts';
export { KEY_PATTERN, LIMITS, PITCHES, PUBLISHED_SONG_ID_PATTERN } from './limits.ts';
export { GAME_IDS, GAMES, type GameId } from './games.generated.ts';
export type { GameRules } from './gameRules.ts';
