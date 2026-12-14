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
  /**
   * The highest Track Colour a track may store. A Track Colour is a number, never a colour: the app
   * works out what each number looks like from the theme in use, and today it has six. Later
   * versions may add more between those six, so a file may carry a number past six, which an older
   * app draws as one of its own six; this edge leaves room for that and stops a number from being
   * absurd. The app restates it (TRACK_COLOR_STORED_MAX).
   */
  maxTrackColor: 64,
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
  /**
   * A text inside a Library Receipt or a Last Editor: a Published Song's title, a person's name.
   * The Contract holds a title to 100 characters and a profile's own name to 40, and an Account's
   * name is the Platform's to bound; a song's own name length is taken here, as more than any.
   */
  receiptTextLength: 255,
  /** A music profile's ID and its handle: the lengths the Contract allows (ProfileId, ProfileHandle). */
  profileIdLength: 64,
  profileHandleLength: 64,
} as const;

/**
 * The shape of a Published Song's ID, as the music App Service's Contract has it (PublishedSongId):
 * random, 16 to 64 ASCII letters, digits, `-` and `_`. The package does not import the Contract,
 * so that it stays a package of zod alone; the two are kept the same by hand.
 */
export const PUBLISHED_SONG_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

/**
 * The shape of a setting id, an option id, and every shipped instrument name (Lyre, Old-Zither,
 * SFX_TR-909, variant, ah): an ASCII letter, then ASCII letters, digits, `-` and `_`. Instrument
 * names themselves are additionally validated against each game's generated roster (ADR-0020),
 * while settings remain checked by this shape alone so new settings need no package release.
 * No space, dot, slash, quote or angle bracket keeps names safe as path/URL/log segments, and the
 * leading letter excludes names such as `__proto__` and `-x`. Length is capped by LIMITS.keyLength.
 */
export const KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_-]*$/;

/**
 * The shape of a music profile's public ID, as the music App Service's Contract has it (ProfileId).
 * Kept the same by hand, like PUBLISHED_SONG_ID_PATTERN.
 */
export const PROFILE_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

/** The shape of a music profile's handle, as the Contract has it (ProfileHandle). */
export const PROFILE_HANDLE_PATTERN = /^[A-Za-z0-9_.-]{1,64}$/;

/**
 * A Notes Fingerprint (fingerprint.ts): its tag, then the SHA-256 of the notes in base64url, which
 * is 43 characters. A new way of timing notes gets a new tag, and a new pattern beside this one.
 */
export const NOTES_FINGERPRINT_PATTERN = /^notes-v1:[A-Za-z0-9_-]{43}$/;

/** The ID of a key a Song Library signs receipts with: short, lower case, safe in any log. */
export const RECEIPT_KEY_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/;

/** A receipt's signature: the 64 bytes of an ECDSA P-256 signature in base64url, 86 characters. */
export const RECEIPT_SIGNATURE_PATTERN = /^[A-Za-z0-9_-]{86}$/;

/**
 * What a text inside a receipt may not hold: a character below U+0020, U+007F, or half of a
 * surrogate pair on its own. With these refused, the bytes a receipt signs (receipt.ts) need no
 * escape beyond `"` and `\`, so a reader in any language writes them the same. Read by code point
 * (the `u` flag), where a whole pair is one character above the surrogates and half of one is in
 * their range: a lookbehind would say the same, but Safari before 16.4 cannot parse one. A copy that
 * looks for every match keeps the flag (`flags + 'g'`).
 */
export const RECEIPT_TEXT_REFUSED =
  // eslint-disable-next-line no-control-regex -- the control characters are what it refuses
  /[\u0000-\u001f\u007f\ud800-\udfff]/u;
