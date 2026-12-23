/**
 * What the Apps take of the music App Service's Contract: its package, @specy/specy-client/music
 * (specy-services, packages/specy-client), imported here once for the App's pages, so that nothing
 * of it is written again in the App. Every list and limit is the package's own, and every shape is
 * its schema's, as the App holds it (View): read-only, with plain strings and numbers for the IDs,
 * whose brands the package gives the service's answers alone, dates as Date and files as File. The
 * part the sync engine uses (sign-in, Synced Songs, deleted songs, folders, changes) is in
 * src/lib/sync/service.ts; the typed client is behind the switch, in ./clientService.ts.
 *
 * The errors (MusicError) are the Contract's, each code with its data spread in, read from the
 * client's own types, and the App's two codes for a call the service could not answer
 * (src/lib/sync/service.ts, ServiceError).
 */
import type * as z from 'zod';
import type * as Contract from '@specy/specy-client/music';
import type { MusicClient, MusicClientError } from '@specy/specy-client/music/client';
import type { AppOwnError, ContractErrorView, View } from '../sync/service';

export type { View } from '../sync/service';

export {
  // choices.ts
  REVIEW_SCORES,
  REVIEW_AVERAGE_MIN,
  SONG_REPORT_REASONS,
  SHARE_LINK_REPORT_REASONS,
  PROFILE_REPORT_REASONS,
  REPORT_NOTE_MAX,
  SONG_HIDING_REASONS,
  PROFILE_HIDING_REASONS,
  RESTORING_REASONS,
  PROFILE_PICTURES,
  LINK_SERVICES,
  LINK_NAME_PATTERNS,
  PROFILE_LINKS_MAX,
  HANDLE_MIN,
  HANDLE_MAX,
  HANDLE_PATTERN,
  RESERVED_NAMES,
  OFFICE_WORDS,
  OFFICE_WORDS_THAT_ARE_NAMES,
  JOINING_WORDS,
  ROUTE_WORDS,
  RESERVED_HANDLES,
  RESERVED_HANDLE_STARTS,
  HANDLE_CHANGE_DAYS,
  HANDLE_HOLD_DAYS,
  // contract.ts: songs and the Song Library as an author sees it
  GAMES,
  SONG_FILE_MAX_UNPACKED_BYTES,
  SONG_FILE_REFUSALS,
  PUBLISHED_KINDS,
  PUBLISHED_SONG_STATES,
  COMPLEXITY_LEVELS,
  FITS_ONE_KEYBOARD_FROM,
  SONG_CATEGORIES,
  SONG_CATEGORIES_MAX,
  PUBLISHED_TITLE_MAX,
  PUBLISHED_ARTIST_MAX,
  PUBLISHED_DESCRIPTION_MAX,
  OWN_PUBLISHED_LIST_MAX,
  CHECKED_TEXT_FIELDS,
  NOTICES_LIST_MAX,
  NOTICE_KINDS,
  PROFILE_NAME_MAX,
  PROFILE_DESCRIPTION_MAX,
  PROFILE_TEXT_FIELDS,
  FIGURES_DAYS,
  // contract.ts: the public reads
  LIBRARY_ORDERS,
  LENGTH_RANGES,
  LIBRARY_PAGE_MAX,
  LIBRARY_PAGE_DEFAULT,
  LIBRARY_SEARCH_MAX,
  LIBRARY_SEARCH_WORDS_MAX,
  LIBRARY_INSTRUMENTS_MAX,
  INSTRUMENT_NAME_MAX,
  REMIXES_SHOWN,
  PUBLISHED_VERSIONS_MAX,
  RECEIPTS_MAX,
  HANDLE_MARK,
  handleWordOf,
  handleSearchOf,
  holdsHandleMark,
  // contract.ts: the Listening Limit and the Reader Pass [0042]
  READER_PASS_MAX_LENGTH,
  READER_PASS_SECONDS,
  CHECK_TOKEN_MAX_LENGTH,
  READER_PASS_CHECK_ACTION,
  READER_CHECKS,
  READER_CHALLENGE_ALGORITHM,
  LISTENING_PERIODS,
} from '@specy/specy-client/music';

export {
  SIGN_IN_RETURN_PARAMS,
  SIGN_IN_RESULTS,
  SIGN_IN_FAILURES,
  SIGN_IN_REFUSALS,
  UNREADABLE_RETURN,
  type SignInResult,
  type SignInFailure,
  type SignInRefusal,
  type SignInReturn,
  type ReadSignInReturn,
} from '@specy/specy-client/sign-in';

/** A schema's value as the App holds it. */
type Of<S extends z.core.$ZodType> = View<z.input<S>>;
/** What a procedure of the client is given, and what it answers, as the App holds them. */
type InputOf<F> = F extends (input: infer I, ...rest: never[]) => unknown
  ? View<Exclude<I, undefined>>
  : never;
type OutputOf<F> = F extends (...rest: never[]) => Promise<infer O> ? View<O> : never;

type Library = MusicClient['library'];
type PublicSongs = MusicClient['public']['songs'];
type PublicShares = MusicClient['public']['shares'];

// ---- choices.ts ----

export type ReviewScore = Of<typeof Contract.ReviewScore>;
export type SongReportReason = Of<typeof Contract.SongReportReason>;
/** Why a Share Link is reported [0047]: a song's reasons, but for the one about a Remix. */
export type ShareLinkReportReason = Of<typeof Contract.ShareLinkReportReason>;
export type ProfileReportReason = Of<typeof Contract.ProfileReportReason>;
export type SongHidingReason = Of<typeof Contract.SongHidingReason>;
export type ProfileHidingReason = Of<typeof Contract.ProfileHidingReason>;
export type RestoringReason = Of<typeof Contract.RestoringReason>;
export type ProfilePicture = Of<typeof Contract.ProfilePicture>;
export type LinkService = Of<typeof Contract.LinkService>;

// ---- contract.ts: songs and the Song Library as an author sees it ----

export type Game = Of<typeof Contract.Game>;
export type SongFileRefusal = Of<typeof Contract.SongFileRefusal>;
export type PublishedKind = Of<typeof Contract.PublishedKind>;
export type PublishedSongState = Of<typeof Contract.PublishedSongState>;
export type Complexity = Of<typeof Contract.Complexity>;
export type KeyboardFit = Of<typeof Contract.KeyboardFit>;
export type SongCategory = Of<typeof Contract.SongCategory>;

/**
 * A first publishing: the song's file, gzip as a Synced Song's (src/lib/sync/songFile.ts), with no
 * `library` field (FILE_REMEMBERS_LIBRARY), and what the person typed.
 */
export type PublishInput = Of<typeof Contract.PublishInput>;
/**
 * A publishing again: with a new file, or with none to change the text alone. Every text is given
 * again; one left out is cleared.
 */
export type PublishAgainInput = Of<typeof Contract.PublishAgainInput>;
/** What a person types when publishing, first or again. */
export type PublishedText = Omit<PublishInput, 'file' | 'rights'>;

export type CheckedTextField = Of<typeof Contract.CheckedTextField>;
export type PublishedFacts = Of<typeof Contract.PublishedFacts>;
export type OwnPublishedSong = Of<typeof Contract.OwnPublishedSong>;
export type Author = Of<typeof Contract.Author>;
export type Published = Of<typeof Contract.Published>;
export type ReviewSummary = Of<typeof Contract.ReviewSummary>;
export type ReviewSpread = Of<typeof Contract.ReviewSpread>;
export type ReviewInput = Of<typeof Contract.ReviewInput>;
export type OwnReview = Of<typeof Contract.OwnReview>;
export type ReportInput = Of<typeof Contract.ReportInput>;
export type Notice = Of<typeof Contract.Notice>;
export type NoticeKind = Contract.NoticeKind;
/** The song a notice is about, with its title as it was when the notice was left. */
export type NoticeSong = Extract<Notice, { readonly song: unknown }>['song'];
export type ProfileLink = Of<typeof Contract.ProfileLink>;
export type ProfileTextField = Of<typeof Contract.ProfileTextField>;
export type ProfileChange = Of<typeof Contract.ProfileChange>;
export type OwnProfile = Of<typeof Contract.OwnProfile>;
/**
 * A Published Song's figures. Its game, original artist and first publishing came to the Contract
 * after the client the App pins (specy-services, SongFigures): optional here until the App pins a
 * client with them, which makes them required, as the service sends them. The pinned client passes
 * an answer on as it came, so a service that sends them is read already.
 */
export type SongFigures = Of<typeof Contract.SongFigures> & {
  readonly game?: Game;
  readonly artist?: string | null;
  readonly publishedAt?: Date;
};
/** One day of an author's figures: a day in UTC, as YYYY-MM-DD, and its Downloads. */
export type DayDownloads = SongFigures['downloadsByDay'][number];

// ---- contract.ts: the public reads (musicPublicContract), with no credentials ----

export type LibraryOrder = Of<typeof Contract.LibraryOrder>;
export type LengthRange = Of<typeof Contract.LengthRange>;
export type PublicAuthor = Of<typeof Contract.PublicAuthor>;
export type LibrarySong = Of<typeof Contract.LibrarySong>;
export type LibraryPage = Of<typeof Contract.LibraryPage>;
export type LibraryQuery = Of<typeof Contract.LibraryQuery>;
export type LibrarySongPage = Of<typeof Contract.LibrarySongPage>;
export type AuthorPage = Of<typeof Contract.AuthorPage>;
export type LibrarySongInput = Of<typeof Contract.LibrarySongInput>;
/**
 * The file at the version a list or page named, with the Reader Pass (`library.readerPass`) the
 * read carries [0042], inside its `data` like the rest of its input, so that the read stays a plain
 * GET; the edge keeps the file under `{ id, version }` only. Left out, the read counts as one with
 * no pass.
 */
export type LibraryFileInput = Of<typeof Contract.LibraryFileInput>;
/**
 * What an author's page asks for. Its game and filters (the library's, LibraryQuery's) came to the
 * Contract after the client the App pins (specy-services, AuthorPageInput): written here until the
 * App pins a client with them. The pinned client sends an input as it is given, and a service
 * before them leaves them out, answering with every song of the author, as it did.
 */
export type AuthorPageInput = Of<typeof Contract.AuthorPageInput> &
  Partial<
    Pick<
      LibraryQuery,
      | 'game'
      | 'otherGames'
      | 'search'
      | 'kinds'
      | 'complexity'
      | 'lengths'
      | 'instruments'
      | 'categories'
      | 'fitsOneKeyboard'
    >
  >;
/** What finding an author by handle asks for (`public.authors.find`). */
export type AuthorFindInput = Of<typeof Contract.AuthorFindInput>;
export type SongVersionsInput = Of<typeof Contract.LibraryVersionsInput>;
/** The versions of those of the songs asked about that are shown now. */
export type SongVersions = OutputOf<PublicSongs['versions']>;
/** A song's file: gzip, as the App sent it, with the Library Receipt of that version (ADR 0027). */
export type PublishedFile = OutputOf<PublicSongs['file']>;
/** What a read of receipts asks: Published Songs, each by its ID and a version. */
export type SongReceiptsInput = InputOf<PublicSongs['receipts']>;
/** The Library Receipts of those asked about that are shown and whose version the library knows. */
export type SongReceipts = OutputOf<PublicSongs['receipts']>;

// ---- contract.ts: Share Links [0047] ----

/** A Share Link's ID: 22 characters of base64url, unguessable, naming neither song nor Account. */
export type ShareLinkId = Of<typeof Contract.ShareLinkId>;
/** A song shared (`shares.create`): its link, new or the one it had already. */
export type ShareLink = OutputOf<MusicClient['shares']['create']>;
export type ShareLinkInput = Of<typeof Contract.ShareLinkInput>;
/**
 * A Share Link's page (`public.shares.get`): the Synced Song it opens as it is now, by its game, its
 * version and its sharer's public handle (null until their profile is public). `title` is the song's
 * name once the automatic check of text let it be shown, and null otherwise: the App then shows a
 * title of its own, never the name inside the file, which nobody checked.
 */
export type ShareLinkPage = Of<typeof Contract.ShareLinkPage>;
/** The file of a shared song at the version its page answered, with no Reader Pass. */
export type ShareLinkFileInput = Of<typeof Contract.ShareLinkFileInput>;
/** A shared song's file: gzip, as the sharer's App sent it. */
export type SharedFile = OutputOf<PublicShares['file']>;

// ---- the Listening Limit and the Reader Pass [0042] ----

export type ListeningPeriod = Of<typeof Contract.ListeningPeriod>;
/** What `library.readerPass` asks for: the check's token, signed out; a signed-in call ignores it. */
export type ReaderPassInput = InputOf<Library['readerPass']>;
/** A Reader Pass: a short-lived signed value the App never reads, and when it runs out. */
export type ReaderPass = OutputOf<Library['readerPass']>;
/**
 * A check a Reader Pass with no sign-in may be given for [0046]: Turnstile, or proof of work, which
 * the device works out when Turnstile cannot load.
 */
export type ReaderCheck = Of<typeof Contract.ReaderCheck>;
/** A challenge of proof of work, which the device works out and sends back whole in its token. */
export type ReaderChallenge = Of<typeof Contract.ReaderChallenge>;

// ---- the errors, each code with its data ----

/**
 * Every answer a call can end with that is not its value: each error the Contract declares, its
 * code with its data spread in, and the App's own two (AppOwnError).
 */
export type MusicError = ContractErrorView<MusicClientError> | AppOwnError;
export type MusicErrorCode = MusicError['code'];
