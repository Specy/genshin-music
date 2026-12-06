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
  BEYOND_HUMAN_REASONS,
  CHUNK_WINDOW_MS,
  COMBINATION_EXPONENT,
  complexity,
  complexityFromRaw,
  COMPLEXITY_LEVELS,
  COMPLEXITY_PILLARS,
  COMPLEXITY_STEP_MS,
  COMPLEXITY_WINDOW_MS,
  HAND_STYLES,
  PILLAR_LEVEL_EDGES,
  PILLAR_WEIGHTS,
  SCORE_LEVEL_EDGES,
  type BeyondHumanReason,
  type Complexity,
  type ComplexityBreakdown,
  type ComplexityLevel,
  type ComplexityOptions,
  type ComplexityPillar,
  type HandStyle,
} from './complexity.ts';
export {
  createGridLayout,
  createLaneStripLayout,
  createPianoLayout,
  HUMAN_FINGERS_PER_HAND,
  layoutForGameShape,
  type ButtonPosition,
  type ComplexityLayout,
  type GridLayoutOptions,
  type LayoutPoint,
  type PianoLayoutOptions,
  type PlayableNoteRef,
} from './complexityLayout.ts';
export { keyboardFit, keyboardFitFromRaw, type KeyboardFit } from './keyboardFit.ts';
export { KEY_PATTERN, LIMITS, PITCHES, PUBLISHED_SONG_ID_PATTERN } from './limits.ts';
export { GAME_IDS, GAMES, type GameId } from './games.generated.ts';
export type { GameRules, InstrumentRule, ShapeRule } from './gameRules.ts';
