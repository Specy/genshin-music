/**
 * The music App Service as the sync engine calls it: the procedures of its Contract (specy-services,
 * packages/specy-client/src/music), with every limit, list and shape taken from its package,
 * @specy/specy-client/music, as the App holds them (View). The real client is behind this interface
 * in src/lib/music/clientService.ts; the tests use the stand-in in ./standIn.ts.
 *
 * Every call answers instead of throwing. An error is the Contract's code with its data, and three
 * codes are the App's own: NO_ANSWER stands for a call that got no answer at all (offline, the
 * service down, or an answer that is not the Contract's), and INPUT_REFUSED for a call the service
 * answered it could not take as it was sent (BAD_REQUEST: its input schema refused it), or with an
 * error this build does not know; and APP_OUT_OF_DATE for the service no longer serving this build.
 */
import type * as z from 'zod';
import type * as Contract from '@specy/specy-client/music';
import type { MusicClientError } from '@specy/specy-client/music/client';
import { SongId as SongIdSchema } from '@specy/specy-client/music';

export {
  SONG_FILE_MAX_BYTES,
  SONG_FILE_MAX_UNPACKED_BYTES,
  SONG_FILE_REFUSALS,
  FOLDER_NAME_MAX,
  SONG_NAME_MAX,
  CHANGES_PAGE_MAX,
  CHANGES_PAGE_DEFAULT,
  CHANGES_KEPT_DAYS,
  DELETED_SONGS_LIST_MAX,
  FOLDER_SORT_ORDERS,
  REFUSAL_REASONS,
} from '@specy/specy-client/music';

/**
 * A value of the Contract as the App holds it: read-only all through, an ID or a version a plain
 * string or number (the package brands the service's answers alone, so an answer is one of these
 * too), dates as Date and files as File.
 */
export type View<T> = T extends z.core.$brand
  ? T extends string
    ? string
    : T extends number
      ? number
      : T
  : T extends Date | Blob
    ? T
    : T extends object
      ? { readonly [K in keyof T]: View<T[K]> }
      : T;

/** A schema's value as the App holds it. */
type Of<S extends z.core.$ZodType> = View<z.input<S>>;

/**
 * Whether an ID is one the service takes for a song or a folder that a device made: the
 * Contract's shape of SongId, which FolderId shares.
 */
export function isServiceId(id: string): boolean {
  return SongIdSchema.safeParse(id).success;
}

export type SongFileRefusal = Of<typeof Contract.SongFileRefusal>;
export type FolderSortOrder = Of<typeof Contract.FolderSortOrder>;
/** A song's ID, chosen by the device that made it: the song's own `id`. */
export type SongId = Of<typeof Contract.SongId>;
/** A folder's ID, chosen by the device that made it: the folder's own `id`. */
export type FolderId = Of<typeof Contract.FolderId>;
/** The public ID of the music profile of the Account signed in: the only ID the app is told. */
export type ProfileId = Of<typeof Contract.ProfileId>;
/** The version of a Synced Song, which the service raises by one on every change; 0 for none. */
export type SongVersion = Of<typeof Contract.SongVersion>;
/** A place in the order of changes of an Account's collection for one game; 0 is the start. */
export type ChangePosition = Of<typeof Contract.ChangePosition>;
/** How many Synced Songs the Account may have across the music Apps, and how many it has. */
export type Allowance = Of<typeof Contract.Allowance>;
/**
 * One change in the order of an Account's collection for this game, at its place. Each song and
 * each folder appears once, as it is now, at the place of its last change.
 */
export type Change = Of<typeof Contract.Change> | UnknownChange;
/**
 * A change of a kind this build does not know, from a service newer than it, as the Contract reads
 * one: it says only that the song or folder `id` is in the Account's order still. Skipped, and never
 * taken for a song that is gone (rules.ts, catchUpAfter).
 */
export interface UnknownChange {
  readonly kind: 'unknown';
  readonly position: ChangePosition;
  readonly id: string;
}
export type SongChange = Extract<Change, { readonly version: SongVersion }>;
export type FolderChange = Extract<Change, { readonly kind: 'folder-put' | 'folder-removed' }>;
/**
 * A change of a song's Share Link [0047]: it has one (`song-shared`), or it ended for good
 * (`song-unshared`). It is a change of its own, beside the song's: a song with a link appears once
 * more, as `song-shared`, at the place its link last changed, so that a device reading from the start
 * learns the links as it learns the songs.
 */
export type LinkChange = Extract<Change, { readonly kind: 'song-shared' | 'song-unshared' }>;
/**
 * A Share Link's ID [0047]: 22 characters of base64url, unguessable, naming neither the song nor its
 * Account.
 */
export type ShareLinkId = Of<typeof Contract.ShareLinkId>;
/** A Synced Song deleted and kept, which can be brought back until `keptUntil`. */
export type DeletedSong = Of<typeof Contract.DeletedSong>;
export type RefusalReason = Of<typeof Contract.RefusalReason>;
export type MusicProfile = Of<typeof Contract.MusicProfile>;
export type SignInState = Of<typeof Contract.SignInState>;

/**
 * An error the Contract declares, as the App holds it: its code, with its data spread in. Read
 * from the client's own error types, so that each code carries exactly the data the Contract says;
 * data the Contract makes optional (CHECK_NEEDED's `checks`) is spread in as fields that may be
 * missing.
 */
export type ContractErrorView<E> = E extends {
  readonly code: infer C extends string;
  readonly data: infer D;
  readonly defined: boolean;
}
  ? unknown extends D
    ? { readonly code: C }
    : undefined extends D
      ? { readonly code: C } & Partial<View<Exclude<D, undefined>>>
      : { readonly code: C } & View<D>
  : never;

/**
 * The service's one word outside its Contract's errors: it no longer serves a build this old. It may
 * answer any call, so it is read before anything else of an answer (clientService.ts).
 */
export const APP_OUT_OF_DATE = 'APP_OUT_OF_DATE';

/** The App's own codes: what a call ends with that is no error its Contract declares. */
export type AppOwnError =
  | { readonly code: 'NO_ANSWER' }
  /**
   * The service could not take what was sent (BAD_REQUEST): a fault of what the App sent, which the
   * App checks first; never a sign of being offline. Also an error this build does not know.
   */
  | { readonly code: 'INPUT_REFUSED' }
  | { readonly code: typeof APP_OUT_OF_DATE };

/** The codes of the Contract's part that the sync engine calls. */
type SyncCode =
  | 'SIGNED_OUT'
  | 'ACCOUNT_REFUSED'
  | 'RETURN_NOT_ALLOWED'
  | 'SONG_NOT_FOUND'
  /** The service holds the song and has lost its file: every other song still syncs. */
  | 'SONG_FILE_MISSING'
  | 'VERSION_MOVED_ON'
  | 'FILE_TOO_LARGE'
  | 'NOT_A_SONG'
  | 'ALLOWANCE_FULL'
  | 'FOLDER_LIMIT_REACHED'
  | 'RATE_LIMITED'
  /**
   * The place a device read changes from is older than the oldest change the service still keeps:
   * a deletion after it may have been removed for good. Nothing is answered; the device reads
   * again from 0, the start, and settles what it holds against the whole collection.
   */
  | 'PLACE_FORGOTTEN';

export type ServiceError =
  | Extract<ContractErrorView<MusicClientError>, { readonly code: SyncCode }>
  | AppOwnError;

export type ServiceErrorCode = ServiceError['code'];

/** What any call can end with, whatever it asks: a limit on calls, or one of the App's own codes. */
export type AnyCall = 'RATE_LIMITED' | AppOwnError['code'];
/** What a call that needs a sign-in can end with besides. */
type Signed = 'SIGNED_OUT' | 'ACCOUNT_REFUSED';

export type Answer<T, C extends ServiceErrorCode = never> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: Extract<ServiceError, { readonly code: C | AnyCall }> };

/** A Synced Song as the Account holds it: `changedAt` is when the service wrote this version. */
export interface AccountVersion extends SongFileAnswer {
  readonly changedAt: Date;
}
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
    get(input: {
      readonly id: SongId;
    }): Promise<Answer<AccountVersion, Signed | 'SONG_NOT_FOUND' | 'SONG_FILE_MISSING'>>;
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
    }): Promise<
      Answer<
        SongFileAnswer & { readonly keptUntil: Date },
        Signed | 'SONG_NOT_FOUND' | 'SONG_FILE_MISSING'
      >
    >;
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
