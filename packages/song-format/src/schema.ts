// The song file format as schemas: the formats the app writes today, for every game it knows. The
// types of a song file are inferred from these schemas and from nothing else.
//
// Unknown fields are REFUSED, never dropped: a file from a stranger is stored and served to other
// people, and a field nothing reads is room to carry anything past every check. A newer app that
// writes a field this package does not know yet is refused too rather than losing that field, so a
// format change reaches the package, and the servers using it, before an app publishes in it.
import { z } from 'zod';
import type { GameRules } from './gameRules.ts';
import { GAME_IDS, GAMES, type GameId } from './games.generated.ts';
import {
  KEY_PATTERN,
  LIMITS,
  NOTES_FINGERPRINT_PATTERN,
  PITCHES,
  PROFILE_HANDLE_PATTERN,
  PROFILE_ID_PATTERN,
  PUBLISHED_SONG_ID_PATTERN,
  RECEIPT_KEY_PATTERN,
  RECEIPT_SIGNATURE_PATTERN,
  RECEIPT_TEXT_REFUSED,
} from './limits.ts';

export const SONG_KINDS = ['composed', 'recorded', 'vsrg'] as const;
export type SongKind = (typeof SONG_KINDS)[number];

/**
 * The version each kind is written in today. Older versions are for the app's own reader.
 *
 * A new field worth keeping raises the version of its kind, however small it is. An app writes a song
 * it edits or renames whole, in the format it knows: at the same version, an app from before the field
 * drops it without a word, and sync then takes it from every device. A song of a newer version that
 * app leaves as it is.
 */
export const CURRENT_VERSIONS = {
  composed: 5,
  recorded: 4,
  vsrg: 3,
} as const satisfies Record<SongKind, number>;

/** A track's note icon in the composer. */
export const NOTE_ICONS = ['line', 'circle', 'border'] as const;
/** How many Lanes a chart has. */
export const VSRG_KEYS = [4, 6] as const;
/** The chart composer's grid divisions of a beat. */
export const SNAP_POINTS = [1, 2, 4, 8, 16] as const;
/** Judgment Difficulty, from the most forgiving to the strictest. */
export const JUDGMENT_DIFFICULTY = { min: 1, max: 10 } as const;

/** The issue a check adds carries its refusal code here, for read.ts to report. */
function refusal(
  code: 'invalid-value' | 'too-long' | 'too-many' | 'inconsistent' | 'unknown-field'
) {
  return { params: { refusal: code } };
}

const idSchema = z.string().max(LIMITS.idLength).nullable();
const nameSchema = z.string().max(LIMITS.nameLength);
const pitchSchema = z.enum(PITCHES);
const bpmSchema = z.number().positive().max(LIMITS.maxBpm);
const timeSchema = z.number().min(0).max(LIMITS.timeMs);
const noteNumberSchema = z.number().int().min(LIMITS.minNoteNumber).max(LIMITS.maxNoteNumber);
const columnSchema = z
  .number()
  .int()
  .min(0)
  .max(LIMITS.columns - 1);

/** A setting id or an option id: checked by its shape, never by a list. */
const keySchema = z
  .string()
  .max(LIMITS.keyLength)
  .regex(KEY_PATTERN, 'A name is an ASCII letter, then ASCII letters, digits, - and _');

// A record drops a `__proto__` key without a word, so the ids are checked on the raw input, before
// the record is built: each must have the shape of a name, which `__proto__` has not.
const settingsSchema = z
  .unknown()
  .superRefine((value, context) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return;
    const ids = Object.keys(value);
    if (ids.length > LIMITS.settings) {
      context.addIssue({
        code: 'custom',
        message: `${ids.length} settings is more than ${LIMITS.settings}`,
        ...refusal('too-many'),
      });
      return;
    }
    for (const id of ids) {
      const tooLong = id.length > LIMITS.keyLength;
      if (tooLong || !KEY_PATTERN.test(id)) {
        context.addIssue({
          code: 'custom',
          path: [id],
          message: tooLong ? 'A setting id is too long' : `"${id}" is not a setting id`,
          ...refusal(tooLong ? 'too-long' : 'invalid-value'),
        });
        return;
      }
    }
  })
  .pipe(z.record(z.string(), keySchema));

/**
 * One track's instrument and the track's own properties (the app's SerializedInstrumentData), as
 * every kind of song stores them. The instrument's name is validated strictly against the game's
 * generated instrument roster (ADR-0020) so both validation and Complexity share exact Shape,
 * Sustain, and register tables; settings remain checked by shape alone.
 */
function trackInstrumentSchema(game: GameRules) {
  const known = new Set(Object.keys(game.instruments));
  const instrumentName = z
    .string()
    .max(LIMITS.keyLength)
    .refine((name) => known.has(name), {
      message: 'Unknown instrument for this game',
      ...refusal('invalid-value'),
    });
  return z.strictObject({
    name: instrumentName,
    volume: z.number().min(0).max(LIMITS.maxVolume),
    /** Stereo position; the app leaves it out for a centred track. */
    pan: z.number().min(-1).max(1).optional(),
    /** The track's own Basepoint; empty when it follows the song's. */
    pitch: z.enum(['', ...PITCHES]),
    visible: z.boolean(),
    icon: z.enum(NOTE_ICONS),
    // Optional because the app writes a chart track it has just added without one: VsrgTrack's
    // constructor hands InstrumentData an `alias` of undefined, which JSON then leaves out.
    alias: z.string().max(LIMITS.aliasLength).optional(),
    muted: z.boolean(),
    solo: z.boolean(),
    reverbOverride: z.boolean().nullable(),
    /**
     * The track's Track Colour: which colour of the theme's palette its note icon is drawn in. The
     * app leaves it out for colour 1, which is every track nobody picked a colour for.
     */
    color: z.number().int().min(1).max(LIMITS.maxTrackColor).optional(),
    /** Instrument Settings by setting id; the app writes it only for an instrument that has any. */
    settings: settingsSchema.optional(),
  });
}

/** A Published Song of the Song Library, by the ID the music App Service gave it. */
const publishedSongIdSchema = z
  .string()
  .max(LIMITS.publishedSongIdLength)
  .regex(
    PUBLISHED_SONG_ID_PATTERN,
    "A Published Song's ID is 16 to 64 ASCII letters, digits, - and _"
  );

/** A Published Song's version: 1 at its first publishing, and one more at each new file. */
const publishedVersionSchema = z.number().int().min(1).max(LIMITS.publishedSongVersion);

/** A music profile's public ID, by the shape the music App Service's Contract gives it. */
const profileIdSchema = z
  .string()
  .max(LIMITS.profileIdLength)
  .regex(PROFILE_ID_PATTERN, "A profile's ID is 16 to 64 ASCII letters, digits, - and _");

/** A music profile's handle, by the shape the Contract gives it. */
const profileHandleSchema = z
  .string()
  .max(LIMITS.profileHandleLength)
  .regex(PROFILE_HANDLE_PATTERN, 'A handle is 1 to 64 ASCII letters, digits, _, . and -');

/**
 * A text a person reads inside a receipt or a Last Editor: a title, a name. It holds no character
 * that the bytes a receipt signs would have to escape beyond `"` and `\` (receipt.ts).
 */
const shownTextSchema = z
  .string()
  .min(1)
  .max(LIMITS.receiptTextLength)
  .refine((text) => !RECEIPT_TEXT_REFUSED.test(text), {
    message: 'The text holds a control character or half of a surrogate pair',
    ...refusal('invalid-value'),
  });

/** A moment, in whole milliseconds since 1970. */
const momentSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

/** A Notes Fingerprint (fingerprint.ts). */
const notesFingerprintSchema = z
  .string()
  .max(64)
  .regex(NOTES_FINGERPRINT_PATTERN, 'A Notes Fingerprint is notes-v1: and 43 base64url characters');

/** A person as a Library Receipt names them: as the Song Library showed them when it signed. */
const receiptAuthorSchema = z.strictObject({
  id: profileIdSchema,
  handle: profileHandleSchema,
  /** Null for an author with no name to show. */
  name: shownTextSchema.nullable(),
});

/**
 * A Library Receipt: the Song Library's signed statement about one version of a Published Song
 * (the App's ADR 0027). Every field but `signature` is in the bytes the signature covers
 * (receipt.ts), so none can be changed without the check failing.
 */
const libraryReceiptSchema = z.strictObject({
  song: z.strictObject({
    id: publishedSongIdSchema,
    version: publishedVersionSchema,
    title: shownTextSchema,
  }),
  author: receiptAuthorSchema,
  /** The song this one is a Remix of, as the Library showed it; null for a song that is none. */
  remixOf: z
    .strictObject({
      id: publishedSongIdSchema,
      title: shownTextSchema,
      author: receiptAuthorSchema,
    })
    .nullable(),
  /** When the song was first published. */
  publishedAt: momentSchema,
  /** When this version was published. */
  updatedAt: momentSchema,
  /** When the Library handed this receipt out. */
  signedAt: momentSchema,
  /** The Notes Fingerprint of this version. */
  notes: notesFingerprintSchema,
  /** The ID of the key that signed it. */
  key: z.string().max(32).regex(RECEIPT_KEY_PATTERN, 'A key ID is 1 to 32 of a-z, 0-9 and -'),
  signature: z
    .string()
    .max(86)
    .regex(RECEIPT_SIGNATURE_PATTERN, 'A signature is 86 base64url characters'),
});

/**
 * What a song remembers of the Song Library, which any kind of song may carry:
 * - `receipt`: the Library Receipt of the Published Song and version this file was taken from;
 * - `downloadedFrom`: that Published Song and version alone, for a file that has no receipt of it:
 *   one taken before receipts were handed out, or one whose song is gone from the Song Library,
 *   which leaves this behind. Never beside `receipt`, which holds both itself;
 * - `publishedAs`: the Published Song this song was published as, to publish it again from, and
 *   the receipt of the version it was last published as.
 * Every part is optional, but the field is not left empty: an empty object says nothing and is
 * refused like a field the format does not have.
 */
const songLibrarySchema = z
  .strictObject({
    receipt: libraryReceiptSchema.optional(),
    downloadedFrom: z
      .strictObject({ id: publishedSongIdSchema, version: publishedVersionSchema })
      .optional(),
    publishedAs: z
      .strictObject({ id: publishedSongIdSchema, receipt: libraryReceiptSchema.optional() })
      .optional(),
  })
  .superRefine((library, context) => {
    const { receipt, downloadedFrom, publishedAs } = library;
    if (receipt === undefined && downloadedFrom === undefined && publishedAs === undefined) {
      context.addIssue({
        code: 'custom',
        message: 'The library field holds no receipt, no downloadedFrom and no publishedAs',
        ...refusal('unknown-field'),
      });
      return;
    }
    if (receipt !== undefined && downloadedFrom !== undefined) {
      context.addIssue({
        code: 'custom',
        path: ['downloadedFrom'],
        message: 'A receipt names its own song and version: downloadedFrom stands only without one',
        ...refusal('inconsistent'),
      });
      return;
    }
    if (publishedAs?.receipt !== undefined && publishedAs.receipt.song.id !== publishedAs.id) {
      context.addIssue({
        code: 'custom',
        path: ['publishedAs', 'receipt', 'song', 'id'],
        message: 'The receipt inside publishedAs is of another Published Song',
        ...refusal('inconsistent'),
      });
    }
  });

/**
 * The Last Editor: the person a song names as the last to change its notes while signed in (the
 * App's ADR 0027). Unsigned, so always a claim. `notes` is the Notes Fingerprint of the notes as
 * that person left them: a reader that finds another fingerprint knows they were changed since.
 */
const lastEditorSchema = z.strictObject({
  id: profileIdSchema,
  /** Only as far as the person's public profile showed them. */
  handle: profileHandleSchema.optional(),
  name: shownTextSchema.optional(),
  notes: notesFingerprintSchema,
});

/**
 * What every kind of song may say of itself beside its notes: who last edited it, and when it was
 * created and last changed, as the device that wrote them had the time. For sorting and showing
 * only: nothing in the format or the Song Library goes by these dates.
 */
const songHistoryFields = {
  editedBy: lastEditorSchema.optional(),
  createdAt: momentSchema.optional(),
  updatedAt: momentSchema.optional(),
};

/** The header every song carries. The game is the one whose schema is reading the file. */
function songDataSchema(game: GameRules, composed: boolean) {
  return z.strictObject({
    isComposed: z.literal(composed),
    isComposedVersion: z.literal(composed),
    appName: z.literal(game.storageId),
  });
}

/**
 * The legacy sheet fields a Sky download carries beside the current file, for third-party sheet
 * tools (ADR-0007, addendum of 2026-10-02). They are a lossy view the app never reads back, so they
 * are checked like any field and then dropped from the song that comes out.
 */
function legacySheetFields(composed: boolean) {
  return {
    isComposed: z.literal(composed).optional(),
    pitchLevel: z
      .number()
      .int()
      .min(0)
      .max(PITCHES.length - 1)
      .optional(),
    bitsPerPage: z.literal(16).optional(),
    isEncrypted: z.literal(false).optional(),
    songNotes: z
      .array(
        z.strictObject({
          time: timeSchema,
          key: z.string().regex(/^\d{1,2}Key\d{1,2}$/),
          l: z.number().int().min(0).max(LIMITS.tracks).optional(),
        })
      )
      .max(LIMITS.notes)
      .optional(),
  };
}

function withoutLegacySheetFields<T extends object>(
  song: T &
    Partial<
      Record<'isComposed' | 'pitchLevel' | 'bitsPerPage' | 'isEncrypted' | 'songNotes', unknown>
    >
) {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the names are what is left out
  const { isComposed, pitchLevel, bitsPerPage, isEncrypted, songNotes, ...current } = song;
  return current;
}

function tooMany(context: z.RefinementCtx, what: string, count: number, path: (string | number)[]) {
  context.addIssue({
    code: 'custom',
    path,
    message: `${count} ${what} is more than ${LIMITS.notes}`,
    ...refusal('too-many'),
  });
}

function inconsistent(context: z.RefinementCtx, message: string, path: (string | number)[]) {
  context.addIssue({ code: 'custom', path, message, ...refusal('inconsistent') });
}

/** Composed v5: per-track notes on a shared timeline of columns (ADR-0002, ADR-0007). */
function composedSongSchema(game: GameRules) {
  const trackInstrument = trackInstrumentSchema(game);
  const note = z.tuple([
    columnSchema,
    noteNumberSchema,
    /** Duration in columns; the app leaves it out when it is 1. */
    z.number().int().min(1).max(LIMITS.columns).optional(),
  ]);
  return z
    .strictObject({
      id: idSchema,
      folderId: idSchema,
      name: nameSchema,
      type: z.literal('composed'),
      version: z.literal(CURRENT_VERSIONS.composed),
      /** Whole beats per minute: the composer writes it through parseInt. */
      bpm: z.number().int().positive().max(LIMITS.maxBpm),
      pitch: pitchSchema,
      data: songDataSchema(game, true),
      library: songLibrarySchema.optional(),
      ...songHistoryFields,
      reverb: z.boolean(),
      breakpoints: z.array(columnSchema).max(LIMITS.columns),
      /** One tempo changer id per column; their count is the song's column count. */
      columnTempos: z
        .array(
          z
            .number()
            .int()
            .min(0)
            .max(game.tempoChangers.length - 1)
        )
        .max(LIMITS.columns),
      tracks: z
        .array(
          z.strictObject({
            instrument: trackInstrument,
            notes: z.array(note).max(LIMITS.notes),
          })
        )
        .max(LIMITS.tracks),
      ...legacySheetFields(true),
    })
    .superRefine((song, context) => {
      const total = song.tracks.reduce((sum, track) => sum + track.notes.length, 0);
      if (total > LIMITS.notes) {
        tooMany(context, 'notes', total, ['tracks']);
        return;
      }
      const columns = song.columnTempos.length;
      for (const [trackIndex, track] of song.tracks.entries()) {
        const seen = new Set<string>();
        for (const [noteIndex, [column, number, span = 1]] of track.notes.entries()) {
          const path = ['tracks', trackIndex, 'notes', noteIndex];
          if (column + span > columns) {
            inconsistent(context, `The note reaches past the song's ${columns} columns`, path);
            return;
          }
          // The app keeps one entry per note: the same number twice in a column of one track is a
          // file the app did not write.
          const key = `${column}:${number}`;
          if (seen.has(key)) {
            inconsistent(context, 'The note is listed twice', path);
            return;
          }
          seen.add(key);
        }
      }
    })
    .transform(withoutLegacySheetFields);
}

/** Recorded v4: per-track notes at the times they were played (ADR-0002, ADR-0007). */
function recordedSongSchema(game: GameRules) {
  const trackInstrument = trackInstrumentSchema(game);
  const note = z.tuple([
    noteNumberSchema,
    timeSchema,
    /** How long the note was held, in ms; the app leaves it out for a tap. */
    timeSchema.optional(),
  ]);
  return z
    .strictObject({
      id: idSchema,
      folderId: idSchema,
      name: nameSchema,
      type: z.literal('recorded'),
      version: z.literal(CURRENT_VERSIONS.recorded),
      bpm: bpmSchema,
      pitch: pitchSchema,
      data: songDataSchema(game, false),
      library: songLibrarySchema.optional(),
      ...songHistoryFields,
      reverb: z.boolean(),
      tracks: z
        .array(
          z.strictObject({
            instrument: trackInstrument,
            notes: z.array(note).max(LIMITS.notes),
          })
        )
        .max(LIMITS.tracks),
      ...legacySheetFields(false),
    })
    .superRefine((song, context) => {
      const total = song.tracks.reduce((sum, track) => sum + track.notes.length, 0);
      if (total > LIMITS.notes) tooMany(context, 'notes', total, ['tracks']);
    })
    .transform(withoutLegacySheetFields);
}

// What a chart track's colour is written as: one of the app's palette colours, or what its colour
// picker hands back, which is the `color` library's rgb() text.
const BYTE = '(25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)';
const TRACK_COLOR = new RegExp(`^#[0-9a-fA-F]{6}$|^rgb\\(${BYTE}, ${BYTE}, ${BYTE}\\)$`);

/** VSRG v3: a chart of Hit Objects in Lanes, over the song named by `audioSongId`. */
function vsrgSongSchema(game: GameRules) {
  const trackInstrument = trackInstrumentSchema(game);
  const hitObject = z.tuple([
    /** The Lane. */
    z
      .number()
      .int()
      .min(0)
      .max(Math.max(...VSRG_KEYS) - 1),
    /** When it is pressed, in ms. */
    timeSchema,
    /** How long it is held, in ms; 0 for a tap. */
    timeSchema,
    /** The Note Numbers it sounds: a set, so each at most once. */
    z.array(noteNumberSchema).max(LIMITS.maxNoteNumber - LIMITS.minNoteNumber + 1),
  ]);
  return z
    .strictObject({
      id: idSchema,
      folderId: idSchema,
      name: nameSchema,
      type: z.literal('vsrg'),
      version: z.literal(CURRENT_VERSIONS.vsrg),
      bpm: bpmSchema,
      pitch: pitchSchema,
      data: songDataSchema(game, false),
      library: songLibrarySchema.optional(),
      ...songHistoryFields,
      keys: z.literal(VSRG_KEYS),
      /** The chart's length in ms. */
      duration: timeSchema,
      audioSongId: idSchema,
      tracks: z
        .array(
          z.strictObject({
            instrument: trackInstrument,
            hitObjects: z.array(hitObject).max(LIMITS.notes),
            color: z.string().max(32).regex(TRACK_COLOR),
          })
        )
        .max(LIMITS.tracks),
      instruments: z.array(trackInstrument).max(LIMITS.tracks),
      trackModifiers: z
        .array(
          z.strictObject({
            hidden: z.boolean(),
            muted: z.boolean(),
            alias: z.string().max(LIMITS.aliasLength),
          })
        )
        .max(LIMITS.tracks),
      /** Times in ms. The app may keep one past `duration`, so they are not held to it. */
      breakpoints: z.array(timeSchema).max(LIMITS.notes),
      difficulty: z.number().int().min(JUDGMENT_DIFFICULTY.min).max(JUDGMENT_DIFFICULTY.max),
      snapPoint: z.literal(SNAP_POINTS),
    })
    .superRefine((song, context) => {
      const total = song.tracks.reduce((sum, track) => sum + track.hitObjects.length, 0);
      if (total > LIMITS.notes) {
        tooMany(context, 'Hit Objects', total, ['tracks']);
        return;
      }
      for (const [trackIndex, track] of song.tracks.entries()) {
        for (const [index, [lane, , , notes]] of track.hitObjects.entries()) {
          const path = ['tracks', trackIndex, 'hitObjects', index];
          if (lane >= song.keys) {
            inconsistent(context, `Lane ${lane} is past the chart's ${song.keys} keys`, path);
            return;
          }
          if (new Set(notes).size !== notes.length) {
            inconsistent(context, 'The Hit Object names a note twice', path);
            return;
          }
        }
      }
    });
}

function schemasFor(game: GameRules) {
  return {
    composed: composedSongSchema(game),
    recorded: recordedSongSchema(game),
    vsrg: vsrgSongSchema(game),
  };
}

type SongSchemas = ReturnType<typeof schemasFor>;

export type ComposedSongFile = z.output<SongSchemas['composed']>;
export type RecordedSongFile = z.output<SongSchemas['recorded']>;
export type VsrgSongFile = z.output<SongSchemas['vsrg']>;
export type SongFile = ComposedSongFile | RecordedSongFile | VsrgSongFile;
export type TrackInstrument = ComposedSongFile['tracks'][number]['instrument'];
/** What a song remembers of the Song Library; see songLibrarySchema. */
export type SongLibrary = z.output<typeof songLibrarySchema>;
/** A Library Receipt; see libraryReceiptSchema. */
export type LibraryReceipt = z.output<typeof libraryReceiptSchema>;
/** A person as a Library Receipt names them. */
export type ReceiptAuthor = z.output<typeof receiptAuthorSchema>;
/** The Last Editor; see lastEditorSchema. */
export type LastEditor = z.output<typeof lastEditorSchema>;

/** The schema of a Library Receipt on its own, for whoever is handed one outside a song. */
export { libraryReceiptSchema, lastEditorSchema };

const SCHEMAS = new Map<GameId, SongSchemas>(GAME_IDS.map((id) => [id, schemasFor(GAMES[id])]));

/** The schema that reads one kind of song of one game. */
export function songSchema<K extends SongKind>(game: GameId, kind: K): SongSchemas[K] | undefined {
  return SCHEMAS.get(game)?.[kind];
}
