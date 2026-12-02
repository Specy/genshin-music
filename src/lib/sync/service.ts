/**
 * The music App Service as the sync engine calls it: the procedures and shapes of its Contract
 * (specy-services, packages/specy-client/src/music/contract.ts and ids.ts), restated here so that
 * the app depends on no package that is not published yet. The real client is wired in later
 * behind this interface; the tests use the stand-in in ./standIn.ts.
 *
 * Every call answers instead of throwing. An error is the Contract's code with its data, and two
 * codes are the App's own: NO_ANSWER stands for a call that got no answer at all (offline, the
 * service down, or an answer that is not the Contract's), and INPUT_REFUSED for a call the service
 * answered it could not take as it was sent (BAD_REQUEST: its input schema refused it).
 */

/** The largest file of a Synced Song, as the app sends it, compressed. */
export const SONG_FILE_MAX_BYTES = 1024 * 1024;

/** The largest a song's file may be once decompressed. */
export const SONG_FILE_MAX_UNPACKED_BYTES = 2 * 1024 * 1024;

/** Why a file is not taken as a song (NOT_A_SONG). */
export const SONG_FILE_REFUSALS = [
  'not-compressed',
  'too-large-unpacked',
  'not-json',
  'not-a-song',
  'old-version',
  'newer-version',
  'invalid',
] as const;
export type SongFileRefusal = (typeof SONG_FILE_REFUSALS)[number];

/** The longest folder name the service takes, in UTF-16 code units. */
export const FOLDER_NAME_MAX = 100;

/**
 * The longest name of a song the service reads in its file, in UTF-16 code units: the song format's
 * bound, past which the file is not a song (NOT_A_SONG).
 */
export const SONG_NAME_MAX = 255;

/** The most changes one page of `changes.read` gives, and how many it gives when not asked. */
export const CHANGES_PAGE_MAX = 500;
export const CHANGES_PAGE_DEFAULT = 200;

/**
 * How long after a song or a folder is deleted, or a song moved back to its device, the notice of
 * it stays in the order of changes, in days: a device that has not read the changes in that time is
 * answered PLACE_FORGOTTEN, and reads the whole collection again from the start. The service also
 * keeps a bounded number of such notices, the oldest going first, with the same answer.
 */
export const CHANGES_KEPT_DAYS = 90;

/** The most kept songs `deletedSongs.list` gives. */
export const DELETED_SONGS_LIST_MAX = 500;

export const FOLDER_SORT_ORDERS = ['alphabetical', 'date-created'] as const;
export type FolderSortOrder = (typeof FOLDER_SORT_ORDERS)[number];

/** The shape of a song's or a folder's ID, which the device chooses and the service checks. */
const DEVICE_ID = /^[A-Za-z0-9_-]{1,64}$/;

export function isServiceId(id: string): boolean {
  return DEVICE_ID.test(id);
}

/** A song's ID, chosen by the device that made it: the song's own `id`. */
export type SongId = string;
/** A folder's ID, chosen by the device that made it: the folder's own `id`. */
export type FolderId = string;
/** The public ID of the music profile of the Account signed in: the only ID the app is told. */
export type ProfileId = string;
/** The version of a Synced Song, which the service raises by one on every change; 0 for none. */
export type SongVersion = number;
/** A place in the order of changes of an Account's collection for one game; 0 is the start. */
export type ChangePosition = number;

/** How many Synced Songs the Account may have across the music Apps, and how many it has. */
export interface Allowance {
  readonly allowed: number;
  readonly used: number;
}

/**
 * One change in the order of an Account's collection for this game, at its place. Each song and
 * each folder appears once, as it is now, at the place of its last change.
 */
export type Change =
  | {
      readonly kind: 'song-synced' | 'song-deleted' | 'song-made-local';
      readonly position: ChangePosition;
      readonly id: SongId;
      readonly version: SongVersion;
    }
  | {
      readonly kind: 'folder-put';
      readonly position: ChangePosition;
      readonly id: FolderId;
      readonly name: string;
      readonly sortOrder: FolderSortOrder;
    }
  | { readonly kind: 'folder-removed'; readonly position: ChangePosition; readonly id: FolderId };

export type SongChange = Extract<Change, { readonly version: SongVersion }>;
export type FolderChange = Exclude<Change, SongChange>;

/** A Synced Song deleted and kept, which can be brought back until `keptUntil`. */
export interface DeletedSong {
  readonly id: SongId;
  /** The name the song's file had at its last put, cut as the service keeps it; empty when it holds none. */
  readonly name: string;
  readonly version: SongVersion;
  readonly deletedAt: Date;
  readonly keptUntil: Date;
}

export const REFUSAL_REASONS = ['suspended', 'closed', 'removed'] as const;
export type RefusalReason = (typeof REFUSAL_REASONS)[number];

export interface MusicProfile {
  readonly id: ProfileId;
  readonly displayName: string | null;
}

export type SignInState =
  { readonly signedIn: false } | { readonly signedIn: true; readonly profile: MusicProfile };

export type ServiceError =
  | { readonly code: 'SIGNED_OUT' }
  | { readonly code: 'ACCOUNT_REFUSED'; readonly reason: RefusalReason }
  | { readonly code: 'RETURN_NOT_ALLOWED' }
  | { readonly code: 'SONG_NOT_FOUND' }
  | { readonly code: 'VERSION_MOVED_ON'; readonly version: SongVersion }
  | { readonly code: 'FILE_TOO_LARGE'; readonly maxBytes: number }
  /** The file is not a song the service takes, for the reason it carries. */
  | { readonly code: 'NOT_A_SONG'; readonly reason: SongFileRefusal }
  | ({ readonly code: 'ALLOWANCE_FULL' } & Allowance)
  | { readonly code: 'FOLDER_LIMIT_REACHED'; readonly max: number }
  | { readonly code: 'RATE_LIMITED'; readonly retryAfterSeconds: number }
  /**
   * The place a device read changes from is older than the oldest change the service still keeps:
   * a deletion after it may have been removed for good. Nothing is answered; the device reads
   * again from 0, the start, and settles what it holds against the whole collection.
   */
  | { readonly code: 'PLACE_FORGOTTEN' }
  | { readonly code: 'NO_ANSWER' }
  /**
   * The service could not take what was sent (BAD_REQUEST): a fault of what the App sent, which the
   * App checks first; never a sign of being offline.
   */
  | { readonly code: 'INPUT_REFUSED' };

export type ServiceErrorCode = ServiceError['code'];

/** What any call can end with, whatever it asks: a limit on calls, its input refused, or no answer. */
type AnyCall = 'RATE_LIMITED' | 'INPUT_REFUSED' | 'NO_ANSWER';
/** What a call that needs a sign-in can end with besides. */
type Signed = 'SIGNED_OUT' | 'ACCOUNT_REFUSED';

export type Answer<T, C extends ServiceErrorCode = never> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: Extract<ServiceError, { readonly code: C | AnyCall }> };

export interface SongFileAnswer {
  readonly id: SongId;
  readonly version: SongVersion;
  readonly file: File;
}

export interface MusicService {
  readonly signIn: {
    start(input: {
      readonly returnTo: string;
    }): Promise<Answer<{ readonly authorizeUrl: string }, 'RETURN_NOT_ALLOWED'>>;
    current(): Promise<Answer<SignInState, 'ACCOUNT_REFUSED'>>;
    end(): Promise<Answer<{ readonly ended: boolean }>>;
  };
  readonly songs: {
    put(input: {
      readonly id: SongId;
      readonly startedFrom: SongVersion;
      readonly file: File;
    }): Promise<
      Answer<
        { readonly id: SongId; readonly version: SongVersion },
        Signed | 'VERSION_MOVED_ON' | 'FILE_TOO_LARGE' | 'NOT_A_SONG' | 'ALLOWANCE_FULL'
      >
    >;
    /** `changedAt` is when the service wrote this version. */
    get(input: {
      readonly id: SongId;
    }): Promise<Answer<SongFileAnswer & { readonly changedAt: Date }, Signed | 'SONG_NOT_FOUND'>>;
    delete(input: {
      readonly id: SongId;
      readonly startedFrom: SongVersion;
    }): Promise<
      Answer<
        { readonly id: SongId; readonly version: SongVersion; readonly keptUntil: Date },
        Signed | 'VERSION_MOVED_ON' | 'SONG_NOT_FOUND'
      >
    >;
    makeLocal(input: {
      readonly id: SongId;
      readonly startedFrom: SongVersion;
    }): Promise<
      Answer<
        { readonly id: SongId; readonly version: SongVersion },
        Signed | 'VERSION_MOVED_ON' | 'SONG_NOT_FOUND'
      >
    >;
  };
  readonly deletedSongs: {
    list(): Promise<Answer<{ readonly songs: readonly DeletedSong[] }, Signed>>;
    get(input: {
      readonly id: SongId;
    }): Promise<Answer<SongFileAnswer & { readonly keptUntil: Date }, Signed | 'SONG_NOT_FOUND'>>;
    restore(input: {
      readonly id: SongId;
    }): Promise<
      Answer<
        { readonly id: SongId; readonly version: SongVersion },
        Signed | 'SONG_NOT_FOUND' | 'ALLOWANCE_FULL'
      >
    >;
  };
  readonly folders: {
    put(input: {
      readonly id: FolderId;
      readonly name: string;
      readonly sortOrder: FolderSortOrder;
    }): Promise<Answer<{ readonly id: FolderId }, Signed | 'FOLDER_LIMIT_REACHED'>>;
    remove(input: {
      readonly id: FolderId;
    }): Promise<Answer<{ readonly removed: boolean }, Signed>>;
  };
  readonly changes: {
    /**
     * `reading` is what the page before of this read answered, sent again with the next page: what
     * the service noted when the read began, which it seals. A read from the start needs it, to be
     * answered to its end however many pages it takes; a read's first page sends none, and so does
     * a read taken up again after it was cut off, which is a new read from the place it reached.
     */
    read(input: {
      readonly after: ChangePosition;
      readonly reading?: string;
      readonly limit?: number;
    }): Promise<
      Answer<
        {
          readonly changes: readonly Change[];
          readonly next: ChangePosition;
          readonly more: boolean;
          readonly allowance: Allowance;
          /** To send with the next page of this read. */
          readonly reading: string;
        },
        Signed | 'PLACE_FORGOTTEN'
      >
    >;
  };
}
