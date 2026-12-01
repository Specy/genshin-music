// The bounds a song file must stay inside. Files come from strangers, so every number, string and
// list has an edge, and each edge below says where its number comes from. The app's own tests pin
// the ones that restate an app constant (test/songFormatDrift.test.ts).

/** The twelve Basepoints, in the order the app indexes them (its sharedConfig PITCHES). */
export const PITCHES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'] as const;

/** The most a Basepoint change moves a Note Number, in semitones: from C to B. */
const MAX_BASEPOINT_OFFSET = PITCHES.length - 1;

export const LIMITS = {
  /**
   * Tracks in one song: the composer's own cap (BASE_LAYER_LIMIT, 64), which it refuses to load a
   * song past. Recorded songs and charts take the same cap, since a recorded song is what a
   * composed one converts to.
   */
  tracks: 64,
  /**
   * Notes in one song, every track together, and Hit Objects in one chart. A note takes about ten
   * bytes in a file, and the largest songs people have are about 300 KB, so about 30,000 notes:
   * this allows three times that.
   */
  notes: 100_000,
  /**
   * Columns in one composed song. A column with no note still costs two bytes in `columnTempos`;
   * the same ceiling as notes keeps a file of empty columns inside the same budget.
   */
  columns: 100_000,
  /**
   * A time in a recorded song or a chart, in ms: four hours. Nothing is played that long; the edge
   * only keeps a time from being absurd.
   */
  timeMs: 4 * 60 * 60 * 1000,
  /** The tempo: the composer's own bpm setting stops at 10,000. */
  maxBpm: 10_000,
  /**
   * The lowest and highest Note Number: the MIDI axis, 0 to 127, widened by the largest Basepoint
   * change, because the app refuses to move a note off the axis but a Basepoint change afterwards
   * moves every note of a track without a clamp.
   */
  minNoteNumber: 0 - MAX_BASEPOINT_OFFSET,
  maxNoteNumber: 127 + MAX_BASEPOINT_OFFSET,
  /** Track volume, in percent: the app's volume slider runs from 0 to 125. */
  maxVolume: 125,
  /** A song's name. It usually comes from a file name, and file systems cap those at 255. */
  nameLength: 255,
  /** A track's alias: the app's alias inputs take 50 characters. */
  aliasLength: 50,
  /** The app's ids are 23 characters (Database.generateId); this leaves room for any older one. */
  idLength: 64,
  /**
   * An instrument name, a setting id or an option id. The longest the app names today is 19
   * characters (SFX_SpiritMantaCall): this is more than three times that, and still short enough to
   * store in any index and show on one line.
   */
  keyLength: 64,
  /** Instrument Settings one track stores: an instrument declares one at most today. */
  settings: 16,
  /**
   * A Published Song's ID, which the music App Service makes: the length its Contract allows
   * (PublishedSongId), checked before the shape so an overlong text is refused as one.
   */
  publishedSongIdLength: 64,
  /**
   * A Published Song's version: 1 at its first publishing and one more at each new file, up to
   * what its Contract allows (PublishedSongVersion).
   */
  publishedSongVersion: Number.MAX_SAFE_INTEGER,
} as const;

/**
 * The shape of a Published Song's ID, as the music App Service's Contract has it (PublishedSongId):
 * random, 16 to 64 ASCII letters, digits, `-` and `_`. The package does not import the Contract,
 * so that it stays a package of zod alone; the two are kept the same by hand.
 */
export const PUBLISHED_SONG_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

/**
 * The shape of an instrument name, a setting id and an option id. The package does not know which
 * instruments a game has, or what each declares: the games gain instruments often, and the app
 * decides what it can play, so a new instrument ships without a new release of this package. What
 * it does hold a name to is a shape every name the app has today fits (Lyre, Old-Zither,
 * SFX_TR-909, variant, ah): an ASCII letter, then ASCII letters, digits, `-` and `_`. No space,
 * dot, slash, quote or angle bracket, so a name is safe as a path or URL segment, in HTML and in a
 * log line, and none looks like another; the first letter keeps out names such as `__proto__` and
 * `-x`. The length is LIMITS.keyLength.
 */
export const KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_-]*$/;
