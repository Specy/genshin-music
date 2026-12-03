/**
 * What the Apps need of the music App Service's Contract (specy-services,
 * packages/specy-client/src/music), mirrored by hand, since the package is not published yet. Each
 * part names the file it mirrors, so that the phase that puts the published client in place can
 * compare them part by part. The part the sync engine uses (sign-in, Synced Songs, deleted songs,
 * folders, changes) is in src/lib/sync/service.ts and is not restated here.
 *
 * The rules of typed text (text.ts) are copied whole in ./text.ts, for the App to refuse first what
 * the server would. IDs are plain strings, dates are Date, files are File.
 */
import type { ServiceError } from '../sync/service';

// Of the sync engine's part, what the rest of the Contract names too.
export {
  SONG_FILE_MAX_UNPACKED_BYTES,
  SONG_FILE_REFUSALS,
  type SongFileRefusal,
} from '../sync/service';

// ---- choices.ts ----

export const REVIEW_SCORES = [1, 2, 3, 4, 5] as const;
export type ReviewScore = (typeof REVIEW_SCORES)[number];

/**
 * How many Reviews a song needs before its averages and the spread of its overall scores are shown
 * in public; the count is always shown. Accuracy and Playability each need that many of their own.
 */
export const REVIEW_AVERAGE_MIN = 3;

export const SONG_REPORT_REASONS = [
  'broken',
  'misleading',
  'offensive',
  'copied',
  'not-made-from-original',
  'other',
] as const;
export type SongReportReason = (typeof SONG_REPORT_REASONS)[number];

export const PROFILE_REPORT_REASONS = [
  'offensive-name',
  'offensive-description',
  'impersonation',
  'spam-links',
  'other',
] as const;
export type ProfileReportReason = (typeof PROFILE_REPORT_REASONS)[number];

/** The longest note of a report, which only the owner reads. */
export const REPORT_NOTE_MAX = 1000;

export const SONG_HIDING_REASONS = [
  'broken',
  'misleading',
  'offensive',
  'copied',
  'other',
] as const;
export type SongHidingReason = (typeof SONG_HIDING_REASONS)[number];

export const PROFILE_HIDING_REASONS = [
  'offensive-name',
  'offensive-description',
  'impersonation',
  'spam-links',
  'other',
] as const;
export type ProfileHidingReason = (typeof PROFILE_HIDING_REASONS)[number];

export const RESTORING_REASONS = ['reviewed', 'changed', 'mistake'] as const;
export type RestoringReason = (typeof RESTORING_REASONS)[number];

/** The set a profile's picture is chosen from; none chosen shows the App's own default. */
export const PROFILE_PICTURES = [
  'lyre',
  'harp',
  'flute',
  'horn',
  'drum',
  'bell',
  'piano',
  'violin',
  'star',
  'moon',
  'sun',
  'cloud',
  'lantern',
  'bird',
  'candle',
  'compass',
  'lute',
  'boat',
] as const;
export type ProfilePicture = (typeof PROFILE_PICTURES)[number];

export const LINK_SERVICES = [
  'youtube',
  'bilibili',
  'discord',
  'x',
  'tiktok',
  'twitch',
  'weibo',
  'niconico',
  'pixiv',
  'instagram',
  'soundcloud',
] as const;
export type LinkService = (typeof LINK_SERVICES)[number];

/**
 * The shape of a person's name at each service, as it goes in the address the App builds. Where
 * dots are allowed a name is never dots alone: "." and ".." are steps in an address.
 */
export const LINK_NAME_PATTERNS = {
  youtube: /^(?!\.+$)[A-Za-z0-9._-]{3,30}$/,
  bilibili: /^[1-9][0-9]{0,15}$/,
  discord: /^[A-Za-z0-9-]{2,32}$/,
  x: /^[A-Za-z0-9_]{1,15}$/,
  tiktok: /^(?!\.+$)[A-Za-z0-9._]{2,24}$/,
  twitch: /^[A-Za-z0-9_]{4,25}$/,
  weibo: /^[1-9][0-9]{4,15}$/,
  niconico: /^[1-9][0-9]{0,11}$/,
  pixiv: /^[1-9][0-9]{0,11}$/,
  instagram: /^(?!\.+$)[A-Za-z0-9._]{1,30}$/,
  soundcloud: /^[a-z0-9_-]{3,25}$/,
} as const satisfies Readonly<Record<LinkService, RegExp>>;

/** The most links a profile has, one for each service at most. */
export const PROFILE_LINKS_MAX = 6;

/** A handle a person chooses: lowercase ASCII letters, digits and underscores, the first a letter. */
export const HANDLE_MIN = 3;
export const HANDLE_MAX = 20;
export const HANDLE_PATTERN = new RegExp(`^[a-z][a-z0-9_]{${HANDLE_MIN - 1},${HANDLE_MAX - 1}}$`);

/** The words no handle may be once its underscores are taken out (RESERVED_HANDLES). */
export const RESERVED_NAMES = ['specy', 'skymusic', 'genshinmusic', 'specymusic'] as const;
export const OFFICE_WORDS = [
  'admin',
  'administrator',
  'moderator',
  'mod',
  'mods',
  'staff',
  'support',
  'helpdesk',
  'official',
  'system',
  'root',
  'owner',
  'team',
  'dev',
  'developer',
  'verified',
  'employee',
  'security',
] as const;
/** Office words that are also people's names, which a profile's own name may hold as a word. */
export const OFFICE_WORDS_THAT_ARE_NAMES = ['dev'] as const;
/** Words that join an office word to another without changing what it claims (`TheAdmin`). */
export const JOINING_WORDS = [
  'the',
  'your',
  'our',
  'real',
  'true',
  'and',
  'not',
  'from',
  'for',
] as const;
export const ROUTE_WORDS = [
  'sky',
  'genshin',
  'help',
  'library',
  'account',
  'settings',
  'api',
  'www',
  'null',
  'undefined',
  'me',
] as const;
export const RESERVED_HANDLES = [...RESERVED_NAMES, ...OFFICE_WORDS, ...ROUTE_WORDS] as const;
export const RESERVED_HANDLE_STARTS = ['specy', 'official', 'admin', 'moderator'] as const;

/** A handle may be changed once in this many days; the first choice over a generated one always. */
export const HANDLE_CHANGE_DAYS = 30;
/** How long a released handle stays unavailable to others, in days. */
export const HANDLE_HOLD_DAYS = 90;

// ---- contract.ts: songs and the Song Library as an author sees it ----

export const GAMES = ['sky', 'genshin'] as const;
export type Game = (typeof GAMES)[number];

export const PUBLISHED_KINDS = ['recorded', 'composed'] as const;
export type PublishedKind = (typeof PUBLISHED_KINDS)[number];

export const PUBLISHED_SONG_STATES = ['public', 'hidden'] as const;
export type PublishedSongState = (typeof PUBLISHED_SONG_STATES)[number];

/** How hard a song is to learn and play, worked out from its notes. */
export const COMPLEXITY_LEVELS = [1, 2, 3, 4, 5] as const;
export type Complexity = (typeof COMPLEXITY_LEVELS)[number];

/** A placeholder list for the owner to decide, as the Contract says. */
export const SONG_CATEGORIES = [
  'game',
  'anime',
  'film-tv',
  'pop',
  'rock',
  'electronic',
  'classical',
  'jazz',
  'folk',
  'holiday',
  'meme',
  'original',
] as const;
export type SongCategory = (typeof SONG_CATEGORIES)[number];
export const SONG_CATEGORIES_MAX = 3;

/** In UTF-16 code units, as a string's length counts them; the server trims each first. */
export const PUBLISHED_TITLE_MAX = 100;
export const PUBLISHED_ARTIST_MAX = 100;
export const PUBLISHED_DESCRIPTION_MAX = 1000;

/** The most Published Songs `library.listOwn` and `library.figures` give. */
export const OWN_PUBLISHED_LIST_MAX = 1000;

/** What a person types when publishing. A text left out is none; the categories each at most once. */
export interface PublishedText {
  readonly title: string;
  readonly artist?: string;
  readonly description?: string;
  readonly categories: readonly SongCategory[];
  /** The Published Song this one was edited from, making it a Remix. */
  readonly remixOf?: string;
}

/**
 * A first publishing: the song's file, gzip as a Synced Song's (src/lib/sync/songFile.ts), with no
 * `library` field (FILE_REMEMBERS_LIBRARY).
 */
export interface PublishInput extends PublishedText {
  readonly file: File;
}

/**
 * A publishing again: with a new file, or with none to change the text alone. Every text is given
 * again; one left out is cleared.
 */
export interface PublishAgainInput extends PublishedText {
  readonly id: string;
  readonly file?: File;
}

export const CHECKED_TEXT_FIELDS = ['title', 'artist', 'description'] as const;
export type CheckedTextField = (typeof CHECKED_TEXT_FIELDS)[number];

/** What the server worked out from a Published Song's file. */
export interface PublishedFacts {
  readonly game: Game;
  readonly kind: PublishedKind;
  readonly instruments: readonly string[];
  /** From its start to the end of its last note. */
  readonly lengthMs: number;
  readonly noteCount: number;
  readonly bpm: number;
  readonly complexity: Complexity;
}

/** One of the signed-in person's own Published Songs, as its author sees it. */
export interface OwnPublishedSong {
  readonly id: string;
  readonly version: number;
  readonly state: PublishedSongState;
  readonly title: string;
  readonly artist: string | null;
  readonly description: string | null;
  readonly categories: readonly SongCategory[];
  /** The Published Song it was edited from, while that song is in the library. */
  readonly remixOf: string | null;
  readonly facts: PublishedFacts;
  readonly publishedAt: Date;
  /** Its last publishing, of a new file or of the text alone. */
  readonly updatedAt: Date;
}

/** An author as every answer names one: the profile's public ID and handle. */
export interface Author {
  readonly id: string;
  readonly handle: string;
}

export interface Published {
  readonly song: OwnPublishedSong;
  readonly author: Author;
}

/**
 * A song's Reviews: the count always, and each average, rounded to two decimals, once enough
 * Reviews give it (REVIEW_AVERAGE_MIN in public, one for the song's own author); null until then.
 */
export interface ReviewSummary {
  readonly count: number;
  readonly overall: number | null;
  readonly accuracy: number | null;
  readonly playability: number | null;
}

/** How many Reviews gave an overall score of 1, 2, 3, 4 and 5, in that order. */
export type ReviewSpread = readonly [number, number, number, number, number];

/** A Review: an overall score and, optionally, Accuracy and Playability. No text. */
export interface ReviewInput {
  readonly songId: string;
  readonly overall: ReviewScore;
  readonly accuracy?: ReviewScore;
  readonly playability?: ReviewScore;
}

export interface OwnReview {
  readonly songId: string;
  readonly overall: ReviewScore;
  readonly accuracy: ReviewScore | null;
  readonly playability: ReviewScore | null;
  readonly updatedAt: Date;
}

/** A report of a Published Song or of an author's profile, with a reason and an optional note. */
export type ReportInput =
  | {
      readonly about: 'song';
      readonly id: string;
      readonly reason: SongReportReason;
      readonly note?: string;
    }
  | {
      readonly about: 'profile';
      readonly id: string;
      readonly reason: ProfileReportReason;
      readonly note?: string;
    };

/** The most notices `notices.list` gives, the newest first. */
export const NOTICES_LIST_MAX = 100;

export const NOTICE_KINDS = [
  'song-hidden',
  'song-restored',
  'profile-hidden',
  'profile-restored',
] as const;
export type NoticeKind = (typeof NOTICE_KINDS)[number];

/** The song a notice is about, with its title as it was when the notice was left. */
export interface NoticeSong {
  readonly id: string;
  readonly title: string;
}

interface NoticeBase {
  readonly id: string;
  readonly at: Date;
  readonly read: boolean;
}

/** Something the owner did that an author is told inside the App. */
export type Notice =
  | (NoticeBase & {
      readonly kind: 'song-hidden';
      readonly song: NoticeSong;
      readonly reason: SongHidingReason;
    })
  | (NoticeBase & {
      readonly kind: 'song-restored';
      readonly song: NoticeSong;
      readonly reason: RestoringReason;
    })
  | (NoticeBase & { readonly kind: 'profile-hidden'; readonly reason: ProfileHidingReason })
  | (NoticeBase & { readonly kind: 'profile-restored'; readonly reason: RestoringReason });

/** In UTF-16 code units; the server trims each first. */
export const PROFILE_NAME_MAX = 40;
export const PROFILE_DESCRIPTION_MAX = 1000;

export interface ProfileLink {
  readonly service: LinkService;
  /** The person's name at that service, in the shape of LINK_NAME_PATTERNS. */
  readonly name: string;
}

export const PROFILE_TEXT_FIELDS = ['name', 'description'] as const;
export type ProfileTextField = (typeof PROFILE_TEXT_FIELDS)[number];

/**
 * A change of the signed-in person's profile: each part left out stays as it is, and null clears
 * it. Links are given whole. Any change, an empty one too, makes the profile public.
 */
export interface ProfileChange {
  readonly name?: string | null;
  readonly picture?: ProfilePicture | null;
  readonly description?: string | null;
  readonly links?: readonly ProfileLink[];
  /** Taken in lower case, under HANDLE_PATTERN. */
  readonly handle?: string;
}

/** The signed-in person's own music profile, one for both Apps, as they edit it. */
export interface OwnProfile {
  readonly id: string;
  /** Null until the profile is first made public. */
  readonly handle: string | null;
  /** The name it set for itself, or null while it follows the Account's. */
  readonly name: string | null;
  readonly accountName: string | null;
  readonly picture: ProfilePicture | null;
  readonly description: string | null;
  readonly links: readonly ProfileLink[];
  /** Whether it has a public page: from its first publishing, or once it is set up. */
  readonly public: boolean;
  /** Why the owner hid its page, while it is hidden. */
  readonly hiddenFor: ProfileHidingReason | null;
  /** When its handle may next be changed, while a change is not allowed yet. */
  readonly handleChangeAfter: Date | null;
}

/** How many days of Downloads an author's figures give, one entry each, the oldest first. */
export const FIGURES_DAYS = 30;

export interface DayDownloads {
  /** A day in UTC, as YYYY-MM-DD. */
  readonly day: string;
  readonly signedIn: number;
  readonly signedOut: number;
}

/** What an author sees of one of their Published Songs. */
export interface SongFigures {
  readonly id: string;
  readonly title: string;
  readonly state: PublishedSongState;
  readonly hiddenFor: SongHidingReason | null;
  readonly downloads: { readonly signedIn: number; readonly signedOut: number };
  /** With every average from the first Review. */
  readonly reviews: ReviewSummary;
  readonly reviewSpread: ReviewSpread;
  /** The Remixes in the library that name it as their original. */
  readonly remixes: number;
  readonly downloadsByDay: readonly DayDownloads[];
}

// ---- contract.ts: the public reads (musicPublicContract), with no credentials ----

export const LIBRARY_ORDERS = ['best', 'newest'] as const;
export type LibraryOrder = (typeof LIBRARY_ORDERS)[number];

export const LENGTH_RANGES = ['under-1-min', '1-to-3-min', '3-to-5-min', 'over-5-min'] as const;
export type LengthRange = (typeof LENGTH_RANGES)[number];

export const LIBRARY_PAGE_MAX = 50;
export const LIBRARY_PAGE_DEFAULT = 30;
/** The longest search, and the most of its words that are matched. */
export const LIBRARY_SEARCH_MAX = 100;
export const LIBRARY_SEARCH_WORDS_MAX = 6;
/** The most instruments a filter names, and the longest name of one. */
export const LIBRARY_INSTRUMENTS_MAX = 20;
export const INSTRUMENT_NAME_MAX = 50;
/** How many of the Remixes made directly from a song its page shows, the best first. */
export const REMIXES_SHOWN = 5;

/** An author as the public library names one. Of a profile the owner hid: no name, no picture. */
export interface PublicAuthor {
  readonly id: string;
  readonly handle: string;
  readonly displayName: string | null;
  readonly picture: ProfilePicture | null;
}

/** A Published Song as anyone sees it in a list. */
export interface LibrarySong {
  readonly id: string;
  /** The version of its file, which `public.songs.file` asks for. */
  readonly version: number;
  readonly title: string;
  readonly artist: string | null;
  readonly author: PublicAuthor;
  readonly facts: PublishedFacts;
  /** Its Downloads, signed in or not. */
  readonly downloads: number;
  readonly reviews: ReviewSummary;
  readonly publishedAt: Date;
  readonly updatedAt: Date;
}

/** A page of songs, and where the next begins: null after the last. */
export interface LibraryPage {
  readonly songs: readonly LibrarySong[];
  readonly next: string | null;
}

interface Paging {
  readonly order?: LibraryOrder;
  /** The `next` of the page before, in the same order, passed back as it was given. */
  readonly cursor?: string;
  /** From 1 to LIBRARY_PAGE_MAX; LIBRARY_PAGE_DEFAULT when left out. */
  readonly limit?: number;
}

/**
 * A page of the library. The game is the App's own; `otherGames` adds the other games' songs. A
 * filter left out or empty is no filter, and a list is any of what it names. `search` is matched
 * against the title, the original artist and the author's name and handle, every word somewhere.
 */
export interface LibraryQuery extends Paging {
  readonly game: Game;
  readonly otherGames?: boolean;
  /** From 1 to LIBRARY_SEARCH_MAX characters once trimmed; leave it out for none. */
  readonly search?: string;
  readonly kinds?: readonly PublishedKind[];
  readonly complexity?: readonly Complexity[];
  readonly lengths?: readonly LengthRange[];
  readonly instruments?: readonly string[];
  readonly categories?: readonly SongCategory[];
  /** Only the Remixes made directly from this song. */
  readonly madeFrom?: string;
}

/** A Published Song's own page. */
export interface LibrarySongPage {
  readonly song: LibrarySong & {
    readonly description: string | null;
    readonly categories: readonly SongCategory[];
  };
  /** From REVIEW_AVERAGE_MIN Reviews; null under it. */
  readonly reviewSpread: ReviewSpread | null;
  /** The song it was edited from, while that song is shown. */
  readonly editedFrom: LibrarySong | null;
  /** The Remixes made directly from it, the best first, at most REMIXES_SHOWN, and how many in all. */
  readonly remixes: { readonly songs: readonly LibrarySong[]; readonly count: number };
}

/** An author's page: the profile, its totals, and a page of its songs of every game. */
export interface AuthorPage extends LibraryPage {
  readonly author: PublicAuthor & {
    readonly songs: number;
    readonly downloads: number;
    readonly description: string | null;
    readonly links: readonly ProfileLink[];
  };
}

export interface LibrarySongInput {
  readonly id: string;
}

export interface LibraryFileInput {
  readonly id: string;
  readonly version: number;
  /**
   * The Reader Pass (`library.readerPass`) the read carries [0042], inside its `data` like the rest
   * of its input, so that the read stays a plain GET; the edge keeps the file under `{ id, version }`
   * only. Left out, the read counts as one with no pass.
   */
  readonly pass?: string;
}

// ---- the Listening Limit and the Reader Pass [0042] (contract.ts, library.readerPass and
// public.songs.file) ----

/** The longest Reader Pass the service gives, and how long one lasts. */
export const READER_PASS_MAX_LENGTH = 512;
export const READER_PASS_SECONDS = 60 * 60;
/** The longest token of the check (Turnstile) a signed-out `readerPass` carries. */
export const CHECK_TOKEN_MAX_LENGTH = 2048;
/** The action the check's widget is given, which the service checks the token for. */
export const READER_PASS_CHECK_ACTION = 'library-files';

/** What a Listening Limit is counted over: a rolling hour, or the UTC day. */
export const LISTENING_PERIODS = ['hour', 'day'] as const;
export type ListeningPeriod = (typeof LISTENING_PERIODS)[number];

/** What `library.readerPass` asks for: the check's token, signed out; a signed-in call ignores it. */
export interface ReaderPassInput {
  readonly check?: string;
}

/** A Reader Pass: a short-lived signed value the App never reads, and when it runs out. */
export interface ReaderPass {
  readonly pass: string;
  readonly expiresAt: Date;
}

export interface PublishedFile {
  readonly id: string;
  readonly version: number;
  /** gzip, as the App sent it. */
  readonly file: File;
}

export interface AuthorPageInput extends Paging {
  readonly id: string;
}

/** The most Published Songs one `public.songs.versions` asks about. */
export const PUBLISHED_VERSIONS_MAX = 50;

/** From 1 to PUBLISHED_VERSIONS_MAX Published Song IDs. */
export interface SongVersionsInput {
  readonly ids: readonly string[];
}

/** The versions of those of the songs asked about that are shown now. */
export interface SongVersions {
  readonly songs: readonly { readonly id: string; readonly version: number }[];
}

// ---- contract.ts: the errors, each code with its data ----

/**
 * Every answer a call can end with that is not its value: the sync engine's (ServiceError, which
 * also holds NO_ANSWER, the App's own code for a call that got no answer the Contract knows), and
 * the rest of the Contract's. TEXT_REFUSED names the fields of a publishing or of a profile,
 * whichever was sent.
 */
export type MusicError =
  | ServiceError
  /**
   * The file sent to be published carries the format's `library` field, what the person's own copy
   * remembers of the Song Library: the App takes it out of the copy it sends, so this is a fault of
   * the App, never the person's.
   */
  | { readonly code: 'FILE_REMEMBERS_LIBRARY' }
  | { readonly code: 'WRONG_GAME'; readonly game: Game }
  | { readonly code: 'CHART_NOT_ACCEPTED' }
  | { readonly code: 'EMPTY_SONG'; readonly minNotes: number; readonly minLengthMs: number }
  /**
   * The library shows a song with the same notes: `song`, the caller's own when `own` (theirs
   * first, then the oldest shown).
   */
  | { readonly code: 'ALREADY_IN_LIBRARY'; readonly song: string; readonly own: boolean }
  | { readonly code: 'NOTES_HIDDEN_BY_OWNER' }
  | { readonly code: 'REMIX_NOT_FOUND' }
  | {
      readonly code: 'TEXT_REFUSED';
      readonly fields: readonly (CheckedTextField | ProfileTextField)[];
    }
  | { readonly code: 'TEXT_CHECK_UNAVAILABLE' }
  | {
      readonly code: 'PUBLISHING_LIMIT_REACHED';
      readonly limit: number;
      readonly retryAfterSeconds: number;
    }
  | { readonly code: 'PUBLISHED_SONG_NOT_FOUND' }
  | { readonly code: 'REMIX_OF_ITSELF' }
  | { readonly code: 'GAME_CHANGED'; readonly game: Game }
  | { readonly code: 'REVIEW_OF_OWN_SONG' }
  | { readonly code: 'AUTHOR_NOT_FOUND' }
  | { readonly code: 'NOT_A_REMIX' }
  | { readonly code: 'NOTICE_NOT_FOUND' }
  | { readonly code: 'HANDLE_TAKEN' }
  | { readonly code: 'HANDLE_RESERVED' }
  | { readonly code: 'HANDLE_CHANGED_RECENTLY'; readonly changeAfter: Date }
  | { readonly code: 'CURSOR_NOT_VALID' }
  /** A signed-out `readerPass` carried no check token: run the check, and ask again with its token. */
  | { readonly code: 'CHECK_NEEDED' }
  /** The check's token did not pass. */
  | { readonly code: 'CHECK_FAILED' }
  /**
   * A read of a song's file with no pass, or one that ran out, is not the service's or was given to
   * another network address, past the songs a day that need none: get a pass, and read once more.
   */
  | { readonly code: 'PASS_NEEDED' }
  /**
   * A new song past the reader's Listening Limit, signed in or not, over the hour or the day; a new
   * song may be read after `retryAfterSeconds`. Songs already opened that day still play.
   */
  | {
      readonly code: 'LISTENING_LIMIT_REACHED';
      readonly signedIn: boolean;
      readonly per: ListeningPeriod;
      readonly limit: number;
      readonly retryAfterSeconds: number;
    };

export type MusicErrorCode = MusicError['code'];

// ---- sign-in/return.ts: the return from the accounts site, not a Contract call but a page load,
// which comes back to `returnTo` with these in its query; the reader is in ./signInReturn.ts. ----

/** The names of the parameters that the App Service writes the result in. */
export const SIGN_IN_RETURN_PARAMS = {
  result: 'signin',
  reason: 'reason',
  retryAfter: 'retry_after',
} as const;

/** What a sign-in that came back ended as. */
export const SIGN_IN_RESULTS = ['signed-in', 'failed', 'refused'] as const;
export type SignInResult = (typeof SIGN_IN_RESULTS)[number];

/** Why a sign-in came back without completing, with `signin=failed`. */
export const SIGN_IN_FAILURES = [
  'expired',
  'cancelled',
  'platform_error',
  'wrong_issuer',
  'incomplete',
  'platform_unavailable',
  'platform_refused',
  'platform_malformed',
  'not_started_here',
  'rate_limited',
] as const;
export type SignInFailure = (typeof SIGN_IN_FAILURES)[number];

/** Why the App Service's own records refuse the Account, with `signin=refused`. */
export const SIGN_IN_REFUSALS = ['suspended', 'closed', 'removed'] as const;
export type SignInRefusal = (typeof SIGN_IN_REFUSALS)[number];

/**
 * The reason read when the address carries a result the App does not know, such as one a newer App
 * Service writes, or one written by hand: signing in did not work.
 */
export const UNREADABLE_RETURN = 'unreadable';

export type SignInReturn =
  | { readonly kind: 'signed-in' }
  | {
      readonly kind: 'failed';
      readonly reason: Exclude<SignInFailure, 'rate_limited'> | typeof UNREADABLE_RETURN;
    }
  | {
      readonly kind: 'failed';
      readonly reason: 'rate_limited';
      readonly retryAfterSeconds: number;
    }
  | { readonly kind: 'refused'; readonly reason: SignInRefusal };

export interface ReadSignInReturn {
  /** The result of the sign-in that just came back, or null when the address carries none. */
  readonly result: SignInReturn | null;
  /**
   * The address without the result's parameters, or as it was given when it carries none (and
   * then also its own `reason` or `retry_after`, if it has them).
   */
  readonly address: string;
}
