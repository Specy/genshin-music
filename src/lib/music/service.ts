/**
 * The music App Service as the App's pages call it: the sync engine's MusicService
 * (src/lib/sync/service.ts) and everything else the Contract has, under the Contract's own paths
 * and input shapes (specy-services, packages/specy-client/src/music/contract.ts; the types are
 * mirrored in ./contract.ts). The public reads are kept apart under `public`, as the Contract's
 * client keeps them, because they go without credentials and the edge keeps their answers.
 *
 * Every call answers instead of throwing, as the engine's do: an error is the Contract's code with
 * its data spread in, NO_ANSWER is a call that got no answer the Contract knows (offline, the
 * service down, an answer of another shape), INPUT_REFUSED one whose input the service could not
 * take (BAD_REQUEST), and APP_OUT_OF_DATE the service no longer serving this build. The real client is put behind this interface in the
 * last phase; until then the pages are built against the stand-in in ./standIn.ts.
 */
import type { AnyCall, MusicService } from '../sync/service';
import type {
  Author,
  AuthorFindInput,
  AuthorPage,
  AuthorPageInput,
  LibraryFileInput,
  LibraryPage,
  LibraryQuery,
  LibrarySongInput,
  LibrarySongPage,
  MusicError,
  MusicErrorCode,
  Notice,
  OwnProfile,
  OwnPublishedSong,
  OwnReview,
  ProfileChange,
  Published,
  PublishAgainInput,
  PublishedFile,
  PublishInput,
  ReaderChallenge,
  ReaderPass,
  ReaderPassInput,
  ReportInput,
  ReviewInput,
  SharedFile,
  ShareLink,
  ShareLinkFileInput,
  ShareLinkInput,
  ShareLinkPage,
  SongFigures,
  SongReceipts,
  SongReceiptsInput,
  SongVersions,
  SongVersionsInput,
} from './contract';
import type { RightsConfirmation } from './library/rightsWording';

/** What a call that needs a sign-in can end with besides. */
type Signed = 'SIGNED_OUT' | 'ACCOUNT_REFUSED';

/**
 * A call's answer: its value, or one of the codes it can end with. For the sync engine's codes it is
 * the engine's own Answer, since MusicError holds the engine's errors as they are.
 */
export type Answer<T, C extends MusicErrorCode = never> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: Extract<MusicError, { readonly code: C | AnyCall }> };

/** A publishing with what the person confirmed; the service refuses one without it. */
type Confirmed<Input> = Input & { readonly rights: RightsConfirmation };

/** Why a publishing, first or again, is refused; in each, nothing changed. */
export type PublishingRefusal =
  | 'FILE_TOO_LARGE'
  | 'NOT_A_SONG'
  | 'FILE_REMEMBERS_LIBRARY'
  | 'WRONG_GAME'
  | 'CHART_NOT_ACCEPTED'
  | 'EMPTY_SONG'
  | 'ALREADY_IN_LIBRARY'
  | 'NOTES_HIDDEN_BY_OWNER'
  | 'REMIX_NOT_FOUND'
  | 'TEXT_REFUSED'
  | 'TEXT_CHECK_UNAVAILABLE'
  | 'PUBLISHING_LIMIT_REACHED';

export interface MusicAppService extends MusicService {
  /** Available when this App talks to the service that holds the signed-in Account's data. */
  readonly accountData?: {
    download(): Promise<Answer<Blob, Signed>>;
  };
  /** The Song Library as an author sees it, and counting a Download. */
  readonly library: {
    /**
     * A Reader Pass [0042]: for the Account signed in, with no check; signed out, CHECK_NEEDED until
     * it carries the check's token, CHECK_FAILED when the token did not pass.
     */
    readerPass(
      input: ReaderPassInput
    ): Promise<Answer<ReaderPass, 'ACCOUNT_REFUSED' | 'CHECK_NEEDED' | 'CHECK_FAILED'>>;
    /**
     * A challenge of proof of work [0046], for a Reader Pass with no sign-in where CHECK_NEEDED
     * offers `work`: the device works it out (library/readerCheck.ts) and sends its token as the
     * pass's check, from the same network, within five minutes. WORK_NOT_OFFERED while the service
     * offers none.
     */
    readerChallenge(
      signal?: AbortSignal
    ): Promise<Answer<{ readonly challenge: ReaderChallenge }, 'WORK_NOT_OFFERED'>>;
    /** A first publishing, public at once; it gives the profile a handle and makes it public. */
    publish(input: Confirmed<PublishInput>): Promise<Answer<Published, Signed | PublishingRefusal>>;
    publishAgain(
      input: Confirmed<PublishAgainInput>
    ): Promise<
      Answer<
        Published,
        Signed | PublishingRefusal | 'PUBLISHED_SONG_NOT_FOUND' | 'REMIX_OF_ITSELF' | 'GAME_CHANGED'
      >
    >;
    /** Removes one of the person's own Published Songs, not hides it. */
    takeDown(input: {
      readonly id: string;
    }): Promise<Answer<{ readonly id: string }, Signed | 'PUBLISHED_SONG_NOT_FOUND'>>;
    /** The person's own Published Songs, the most recently published first; the handle is null until the first. */
    listOwn(): Promise<
      Answer<
        {
          readonly author: { readonly id: string; readonly handle: string | null };
          readonly songs: readonly OwnPublishedSong[];
        },
        Signed
      >
    >;
    getOwn(input: {
      readonly id: string;
    }): Promise<Answer<OwnPublishedSong, Signed | 'PUBLISHED_SONG_NOT_FOUND'>>;
    figures(): Promise<Answer<{ readonly songs: readonly SongFigures[] }, Signed>>;
    /**
     * Counts a Download, apart from fetching the file: once for each Account with a sign-in, and
     * every time with none; an author's own is not counted. `counted` says whether this one was.
     */
    countDownload(input: {
      readonly id: string;
    }): Promise<
      Answer<{ readonly counted: boolean }, 'ACCOUNT_REFUSED' | 'PUBLISHED_SONG_NOT_FOUND'>
    >;
  };
  readonly reviews: {
    /** Writes the person's Review whole; a score left out is none. */
    put(
      input: ReviewInput
    ): Promise<Answer<OwnReview, Signed | 'PUBLISHED_SONG_NOT_FOUND' | 'REVIEW_OF_OWN_SONG'>>;
    remove(input: {
      readonly songId: string;
    }): Promise<Answer<{ readonly removed: boolean }, Signed>>;
    getOwn(input: {
      readonly songId: string;
    }): Promise<Answer<{ readonly review: OwnReview | null }, Signed>>;
  };
  /**
   * Share Links [0047]: one for each of the person's Synced Songs that they share, through which
   * anyone opens the song as it is now (`public.shares`). Each change of one comes to every device
   * in the Account's changes too (`song-shared`, `song-unshared`), which the sync engine keeps
   * (SyncState.links).
   */
  readonly shares: {
    /**
     * Shares a Synced Song: its link, new, or the one it has already. SONG_NOT_FOUND when it is not
     * one of the Account's Synced Songs now. The App sends any change it still holds back for the
     * song first, so that the link does not serve an older version than the one on the screen.
     */
    create(input: {
      readonly songId: string;
    }): Promise<Answer<ShareLink, Signed | 'SONG_NOT_FOUND'>>;
    /** Stops sharing a song, for good: sharing again makes a new link. `ended`: it had one. */
    end(input: { readonly songId: string }): Promise<Answer<{ readonly ended: boolean }, Signed>>;
  };
  readonly reports: {
    /** Signed in or not. */
    send(
      input: ReportInput
    ): Promise<
      Answer<
        { readonly received: true },
        | 'ACCOUNT_REFUSED'
        | 'PUBLISHED_SONG_NOT_FOUND'
        | 'AUTHOR_NOT_FOUND'
        | 'SHARE_LINK_NOT_FOUND'
        | 'NOT_A_REMIX'
      >
    >;
  };
  readonly notices: {
    /** Read or not, the newest first. */
    list(): Promise<Answer<{ readonly notices: readonly Notice[] }, Signed>>;
    markRead(input: {
      readonly id: string;
    }): Promise<Answer<{ readonly id: string }, Signed | 'NOTICE_NOT_FOUND'>>;
  };
  readonly profile: {
    get(): Promise<Answer<OwnProfile, Signed>>;
    /**
     * Turns the Last Editor on or off for what leaves the person (ADR 0027): a file they export
     * and what their Share Links serve. Unlike `update`, it never makes the profile public.
     */
    setSignsEdits(input: { readonly signsEdits: boolean }): Promise<Answer<OwnProfile, Signed>>;
    /** Changes the profile and makes it public; nothing changes when anything is refused. */
    update(
      input: ProfileChange
    ): Promise<
      Answer<
        OwnProfile,
        | Signed
        | 'TEXT_REFUSED'
        | 'TEXT_CHECK_UNAVAILABLE'
        | 'HANDLE_TAKEN'
        | 'HANDLE_RESERVED'
        | 'HANDLE_CHANGED_RECENTLY'
      >
    >;
  };
  /** What anyone may read of the Song Library, with no Account and no credentials. */
  readonly public: {
    readonly songs: {
      list(input: LibraryQuery): Promise<Answer<LibraryPage, 'CURSOR_NOT_VALID'>>;
      get(input: LibrarySongInput): Promise<Answer<LibrarySongPage, 'PUBLISHED_SONG_NOT_FOUND'>>;
      /** The file at the version a list or page named. */
      /**
       * The file at the version a list or page named, carrying the Reader Pass [0042]: read it with
       * readerPasses.readFile (./library/readerPass.ts), which carries and renews the pass.
       */
      file(
        input: LibraryFileInput
      ): Promise<
        Answer<
          PublishedFile,
          'PUBLISHED_SONG_NOT_FOUND' | 'PASS_NEEDED' | 'LISTENING_LIMIT_REACHED'
        >
      >;
      /** The versions of the songs asked about that are shown now. */
      versions(input: SongVersionsInput): Promise<Answer<SongVersions>>;
      /**
       * The Library Receipts of the songs and versions asked about (ADR 0027), signed as they are
       * handed out: one for each that is shown and whose version the library knows, and nothing
       * for the rest. No Reader Pass, and nothing counted.
       */
      receipts(input: SongReceiptsInput): Promise<Answer<SongReceipts>>;
    };
    readonly authors: {
      get(
        input: AuthorPageInput
      ): Promise<Answer<AuthorPage, 'CURSOR_NOT_VALID' | 'AUTHOR_NOT_FOUND'>>;
      /**
       * The author with a handle now, while their page is shown, for a search of "@handle" alone
       * to open it; AUTHOR_NOT_FOUND for any other handle.
       */
      find(input: AuthorFindInput): Promise<Answer<Author, 'AUTHOR_NOT_FOUND'>>;
    };
    /**
     * A Synced Song read through its Share Link [0047], live, with no Reader Pass and no Listening
     * Limit: only the limit on calls. SHARE_LINK_NOT_FOUND for a link never made or ended for good,
     * and for a file at a version the song has moved on from, whose page is then read again.
     */
    readonly shares: {
      get(input: ShareLinkInput): Promise<Answer<ShareLinkPage, 'SHARE_LINK_NOT_FOUND'>>;
      file(input: ShareLinkFileInput): Promise<Answer<SharedFile, 'SHARE_LINK_NOT_FOUND'>>;
    };
  };
}
