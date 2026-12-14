<svelte:options css="injected" />

<script lang="ts">
  /**
   * A Published Song's own page (the interface study, 3.5, 3.7, 3.8, 3.10 and 3.14; the owner's
   * choices 4, 7, 9, 10 and 11; the additions A1, A5, A7, A8 and A10), at /library/song/<id>/<slug>: the
   * way back to the Song Library, then the hero card (the title and its "⋯", the credit, the
   * categories, the facts, the description, the figures, Listen and Download, and the ways to open
   * the song as tiles), the Reviews panel with the person's own, the sheet, the song it was edited
   * from as one line with its author's link, the songs made from it and more by its author as song
   * cards, drawn without the glass's blur (behind a list of cards it is what costs most while the
   * page scrolls). A desktop puts the Reviews beside the hero; a phone puts them under it, as one
   * row when held sideways. Listening, playing it in the Player and seeing its sheet need no
   * Download; practising does, so Practice and Approach take the song into the person's songs
   * first, in the same press. Loaded only while the music switch is on (MusicOnly, in
   * src/routes/[library=library]/song/[id]/[[slug]]).
   */
  import { onMount, untrack } from 'svelte';
  import { goto } from '$app/navigation';
  import { waitForSurfaceHistory } from '$cmp/shell/closesOnBack.svelte';
  import { revealInSongsPanel } from '$cmp/shell/songsPanelReveal.svelte';
  import { page } from '$app/state';
  import { resolve } from '$app/paths';
  import { appBase } from '$lib/utils/appPathname';
  import { game } from '$game';
  import IconMusic from '~icons/lucide/music';
  import IconCrosshairs from '~icons/lucide/crosshair';
  import IconApproach from '~icons/lucide/circle-dot';
  import IconDownload from '~icons/lucide/arrow-down-to-line';
  import IconCheck from '~icons/lucide/check';
  import IconClock from '~icons/lucide/clock';
  import IconSpinner from '~icons/fa6-solid/spinner';
  import IconPenToSquare from '~icons/lucide/pencil';
  import IconShare from '~icons/fa6-solid/share-nodes';
  import IconFlag from '~icons/fa6-solid/flag';
  import IconFolderOpen from '~icons/fa6-solid/folder-open';
  import IconWifi from '~icons/fa6-solid/wifi';
  import IconRotate from '~icons/fa6-solid/rotate';
  import IconTrash from '~icons/fa6-solid/trash';
  import IconTag from '~icons/lucide/tag';
  import { documentTitle, jsonLdScriptTag } from '$lib/seo';
  import { songPicture } from '$lib/music/library/previewPicture';
  import { shortDescription, songLd } from '$lib/music/library/structuredData';
  import PageMetadata from '../../shell/PageMetadata.svelte';
  import PageHeading from '../../shell/PageHeading.svelte';
  import AppButton from '../../inputs/AppButton.svelte';
  import AppLink from '../../AppLink.svelte';
  import FloatingDropdown from '../../utility/FloatingDropdown.svelte';
  import Tooltip from '../../utility/Tooltip.svelte';
  import { hasTooltip } from '../../utility/tooltip';
  import FaEllipsisH from '../../icons/FaEllipsisH.svelte';
  import ListenButton from '../ListenButton.svelte';
  import ProfilePicture from '../ProfilePicture.svelte';
  import type { ComplexityBreakdown as ComplexityBreakdownData } from '@specy/song-format/complexity';
  import BannerArt from '../../theme/BannerArt.svelte';
  import ComplexityBreakdown from './ComplexityBreakdown.svelte';
  import IconWifiOff from '~icons/lucide/wifi-off';
  import IconMagnifyingGlass from '~icons/fa6-solid/magnifying-glass';
  import StatusCard from '../../shell/StatusCard.svelte';
  import ComplexityMark from './ComplexityMark.svelte';
  import OpenSongTiles, { type OpenWay } from './OpenSongTiles.svelte';
  import PlayableMark from './PlayableMark.svelte';
  import FactPill from './FactPill.svelte';
  import { authorName, listenKeyOf } from './LibrarySongRow.svelte';
  import {
    authorPageOf,
    openedFromShare,
    readSongIdParam,
    sharedSongAddress,
    songPageOf,
  } from '$lib/music/library/addresses';
  import PageHeader from './PageHeader.svelte';
  import ReviewsSummary from './ReviewsSummary.svelte';
  import SectionHeading from './SectionHeading.svelte';
  import SongCard from './SongCard.svelte';
  import SongMenuRow from './SongMenuRow.svelte';
  import SongPlaceholder from './SongPlaceholder.svelte';
  import SongSheet from './SongSheet.svelte';
  import ReaderCheck from './ReaderCheck.svelte';
  import { isListeningRefusal } from '$lib/music/library/readerPass';
  import { SaidRefusal } from '$lib/music/library/saidRefusal';
  import YourReview from './YourReview.svelte';
  import { accountStore } from '$stores/AccountStore.svelte';
  import { logger } from '$stores/LoggerStore.svelte';
  import { songsStore } from '$stores/SongsStore.svelte';
  import { setPageVisited } from '$stores/PageVisitStore.svelte';
  import { openInPlayer, revealInPlayer } from '$stores/PlayerSongRoute';
  import { emit } from '$lib/telemetry';
  import type { ListenRequest } from '$stores/ListenStore.svelte';
  import {
    FITS_ONE_KEYBOARD_FROM,
    SONG_CATEGORIES,
    type LibrarySong,
    type LibrarySongPage,
    type MusicError,
    type ReviewScore,
  } from '$lib/music/contract';
  import { musicGameOf } from '$lib/music/accountView';
  import { APP_NAMES } from '$lib/music/messages';
  import { music } from '$lib/music/switch.svelte';
  import { report } from '$lib/music/report.svelte';
  import { openPublishPage, takeDown } from '$lib/music/library/publish.svelte';
  import { RowDownloads } from '$lib/music/library/rowDownloads.svelte';
  import {
    downloadsUnderWay,
    publishedSongFile,
    type FileAnswer,
  } from '$lib/music/library/download';
  import {
    libraryKeeper,
    readSongFile,
    seenWords,
    type FileRead,
    type Owner,
  } from '$lib/music/library/kept';
  import { keepOnceKnown } from '$lib/music/library/keepOnceKnown.svelte';
  import { ReviewDraft, signInToReview, takeKeptScore } from '$lib/music/library/review.svelte';
  import {
    downloadAndSay,
    editCopy,
    editYourSong,
    errorText,
    playPublished,
    ownSongsFor,
    practise,
    shareSong,
    songOfFile,
  } from '$lib/music/library/songActions';
  import { songTime } from '$lib/music/listen/time';
  import { EMPTY_VIEW, libraryAddress, readSearch } from '$lib/music/library/view';
  import { moreByInput, moreByOf, type MoreByRead } from '$lib/music/library/moreBy';
  import { language, t, tInstrument } from '$i18n/binding.svelte';

  type Shown =
    | { readonly kind: 'loading' }
    /**
     * `seen`: the page as it was kept, shown while the service gives no answer, when it was seen
     * and for whom (A9).
     */
    | {
        readonly kind: 'ready';
        readonly page: LibrarySongPage;
        readonly seen?: { readonly at: number; readonly owner: Owner | undefined };
      }
    | { readonly kind: 'not-found' | 'offline' | 'failed' }
    | { readonly kind: 'limited'; readonly error: MusicError };

  const appGame = musicGameOf(game.id) ?? 'genshin';

  /**
   * The page the server rendered for its song (the route's load): shown until a read of the song in
   * the browser answers, and taken as the answer to the first one (readSong), so that the browser
   * does not read again what the page arrived with.
   */
  let {
    initial = null,
    initialMoreBy = null,
  }: {
    /**
     * The song read for the page before it shows: by the server that rendered it, or by the route's
     * load as the page is opened inside the App. Each is shown in place of a read of its own, once.
     */
    initial?: LibrarySongPage | null;
    /** "More by", read by the server with the song (../../../music/library/moreBy.ts). */
    initialMoreBy?: MoreByRead | null;
  } = $props();
  /** The last `initial` shown: a song opened afterwards from another song's page brings its own. */
  let initialTaken: LibrarySongPage | null = null;
  let initialMoreByTaken = false;

  const id = $derived(readSongIdParam(page.params.id));
  /** Raised to read the song again: "Try again", back online. */
  let reads = $state(0);
  let requests = 0;
  /** The number of the newest read of the song: an answer to an older one is never shown. */
  const request = $derived.by(() => {
    void id;
    void reads;
    void music.service;
    return ++requests;
  });
  let answer = $state.raw<{ readonly request: number; readonly shown: Shown } | null>(null);
  /** Who is signed in: a page kept is shown only to whom it was read for. */
  const owner = $derived(libraryKeeper.owner());
  /** The page kept that is shown for someone no longer signed in: it is read again. */
  const keptForAnother = $derived(
    answer !== null &&
      answer.shown.kind === 'ready' &&
      answer.shown.seen !== undefined &&
      answer.shown.seen.owner !== owner
  );
  const fromServer = $derived(
    initial !== null && initial.song.id === id && answer === null ? initial : null
  );
  const shown: Shown = $derived(
    id === null
      ? { kind: 'not-found' }
      : answer !== null && answer.request === request && !keptForAnother
        ? answer.shown
        : fromServer !== null
          ? { kind: 'ready', page: fromServer }
          : { kind: 'loading' }
  );
  const song = $derived(shown.kind === 'ready' ? shown.page.song : null);
  /** The picture a link to this page shows: the song's own, drawn for it, once there is a song. */
  const picture = $derived(
    songPicture(shown.kind === 'ready' ? shown.page : null, page.url.origin)
  );
  /**
   * The page's description for search engines and link previews: the song's own, cut to what a
   * result shows, else its title and author.
   */
  const description = $derived(
    song === null
      ? t('library_song:page_description', { app: game.display.name })
      : shortDescription(song.description) ||
          t('library_song:song_description', {
            song_name: song.title,
            author: authorName(song.author),
            app: game.display.name,
          })
  );
  /** The song's ID and its author's, which stay as they are when its figures are read again. */
  const songId = $derived(song?.id ?? null);
  const authorId = $derived(song?.author.id ?? null);

  /** Whether there is a connection, as the browser last said. */
  // On the server (Node's and the Worker's navigator have no onLine) it is online.
  let online = $state(typeof navigator === 'undefined' || navigator.onLine !== false);
  /**
   * Why what needs the service cannot be done now, as words: no connection, or no answer from the
   * service while the page kept is shown; null when it can.
   */
  const away = $derived(
    !online
      ? t('library_song:offline')
      : shown.kind === 'ready' && shown.seen !== undefined
        ? t('library:no_answer')
        : null
  );
  let alive = true;

  /** The rows' Download and Open, and the person's songs Downloaded from each Published Song. */
  const downloadRows = new RowDownloads(() => alive);
  const have = $derived(song === null ? null : (downloadRows.downloads.get(song.id) ?? null));
  const haveAfterGone = $derived(id === null ? null : (downloadRows.downloads.get(id) ?? null));

  /** The one action under way on the page: a second press waits for it to settle. */
  let pressing = $state<
    'play' | 'practice' | 'approaching' | 'edit' | 'view' | 'publish' | 'take-down' | null
  >(null);

  const account = $derived(
    accountStore.state.kind === 'signed-in' ? accountStore.state.profile.id : null
  );
  /**
   * Whether the song is the signed-in person's own: they see no "Your review". Known from who is
   * signed in, as their profile's ID is the one songs name as their author, before their profile is
   * read and while it cannot be.
   */
  const own = $derived(song !== null && account !== null && account === song.author.id);
  const draft = $derived.by(() => {
    const service = music.service;
    if (service === null || account === null || songId === null) return null;
    const asked = { account, song: songId, request };
    return new ReviewDraft(
      service,
      songId,
      () =>
        alive && account === asked.account && songId === asked.song && request === asked.request,
      () => void readFigures(asked.request, asked.song)
    );
  });
  /**
   * The score pressed while signed out on this song and kept through the sign-in started from that
   * press (A8): taken as the page opens, only on that sign-in's own return, for the Account it
   * signed in as.
   */
  let keptScore = $state.raw<{
    readonly account: NonNullable<typeof account>;
    readonly song: string;
    readonly score: ReviewScore;
  } | null>(null);

  /** The page's song read from its file once, for its sheet, Play and Listen. */
  let file: { readonly key: string; readonly read: Promise<FileRead> } | null = null;
  function readFile(of: LibrarySong): Promise<FileRead> {
    const service = music.service;
    if (service === null) return Promise.resolve({ ok: false, error: { code: 'NO_ANSWER' } });
    const key = listenKeyOf(of);
    if (file?.key !== key) {
      const read = readSongFile(service, of);
      file = { key, read };
      // A read that failed, or that gave the file kept, is tried again at the next press: a copy
      // kept for an Account is read again for whoever is signed in then.
      read.then(
        (got) => {
          if ((!got.ok || got.seen !== null || got.kept !== null) && file?.read === read)
            file = null;
        },
        () => {
          if (file?.read === read) file = null;
        }
      );
    }
    return file.read;
  }

  /**
   * The sheet of the song's file: `seen` when it is the file kept, with when and for whom, and
   * `failed` when the service gave no file this time; either is read again, at "Try again", back
   * online, and when who is signed in changes. `keptFor`: the Account the copy kept it was drawn
   * from is theirs, shown to them alone, and read again for anyone else.
   */
  let sheet = $state.raw<{
    readonly key: string;
    readonly song: ReturnType<typeof songOfFile>;
    /** Undefined while it is still worked out from the file; null where it cannot be. */
    readonly complexity: ComplexityBreakdownData | null | undefined;
    /** The instrument that has a key for every note of the file; null while unknown, or for none. */
    readonly fitOn: string | null;
    readonly seen: { readonly at: number; readonly owner: Owner | undefined } | null;
    readonly keptFor: Owner;
    readonly failed: boolean;
  } | null>(null);
  /** Whether a sheet may be shown to `by`: not one drawn from a copy kept for another Account. */
  const sheetFor = (one: NonNullable<typeof sheet>, by: Owner | undefined) =>
    (one.seen === null || one.seen.owner === by) && (one.keptFor === null || one.keptFor === by);
  let sheetReads = $state(0);
  let sheetRequest = 0;
  const sheetShown = $derived(
    song !== null && sheet !== null && sheet.key === listenKeyOf(song) && sheetFor(sheet, owner)
      ? sheet
      : null
  );
  /**
   * "More by" of the song it names, as last read: shown while that song is the page's, and kept
   * while it is read again. Drawn at first with the page the server rendered, before the service is
   * there to read it.
   */
  let moreBy = $state.raw<MoreByRead | null>(
    untrack(() =>
      initialMoreBy !== null && initial?.song.id === initialMoreBy.song ? initialMoreBy : null
    )
  );
  /** Whether the page's song was read from its file, now or kept: it can be listened to offline. */
  const fileHere = $derived(sheetShown !== null && sheetShown.song !== null);
  /** The person's own song for this one, as last looked for (ownSongsFor): null for none. */
  let publishedCopy = $state.raw<{
    readonly song: string;
    readonly own: string | null;
    readonly ownOrDownload: string | null;
  } | null>(null);
  /**
   * The person's own song for this one, on this device (songFor.ts): then the song is theirs,
   * Download gives way to "View in my songs", "Edit a copy" to Edit, and Play, Practice, Approach
   * and Edit open it. Without it on this device the page is as for anyone, a Download being how they get it back:
   * the author's Download remembers being published as it, and for its author one made before it
   * did is their song back all the same, of the App's own game (the Publish page publishes it again
   * as this one).
   */
  const yours = $derived.by(() => {
    if (song === null || publishedCopy === null || publishedCopy.song !== song.id) return null;
    return own && song.facts.game === appGame ? publishedCopy.ownOrDownload : publishedCopy.own;
  });
  /** Play needs the song's file, which cannot come now; the person's own song needs nothing. */
  const cannotPlay = $derived(yours === null && away !== null && !fileHere);

  /** What waits to be kept until who is signed in is known (keepOnceKnown): given up as the page closes. */
  const waitingToKeep: (() => void)[] = [];
  function keepSong(owner: Owner | undefined, kept: LibrarySongPage) {
    const waiting = keepOnceKnown(
      libraryKeeper,
      owner,
      (by) => void libraryKeeper.keepSong(by, kept)
    );
    if (waiting !== null) waitingToKeep.push(waiting);
  }

  onMount(() => {
    setPageVisited('librarySong');
    return () => {
      alive = false;
      for (const stop of waitingToKeep.splice(0)) stop();
    };
  });

  // The song, read again with each new request, for who is signed in as it is asked.
  $effect(() => {
    const asked = {
      request,
      id,
      service: untrack(() => music.service),
      owner: untrack(() => libraryKeeper.owner()),
    };
    untrack(() => void readSong(asked));
  });

  // The song shown, counted once as it first shows (library.song.viewed), and, when its address
  // says it was opened from a share (`?from=share`, decision 0023), as a shared song's page opened
  // (library.share.opened, library). For usage figures only, for now: the page is the same.
  let viewed: string | null = null;
  $effect(() => {
    if (song === null || song.id === viewed) return;
    viewed = song.id;
    emit('library.song.viewed', { detail: song.facts.kind });
    if (openedFromShare(untrack(() => page.url.searchParams)))
      emit('library.share.opened', { detail: 'library' });
  });

  // A page kept for someone no longer signed in is read again, for who is now (A9).
  $effect(() => {
    if (keptForAnother) untrack(() => (reads += 1));
  });

  // Which songs the person has from the library, read again whenever their songs change.
  $effect(() => {
    void songsStore.songs.map((one) => one.id).join();
    untrack(() => void downloadRows.read());
  });

  // A score kept through a sign-in, once the start has read the return it came back with.
  $effect(() => {
    const at = id;
    if (!music.ready || at === null) return;
    untrack(() => {
      const score = takeKeptScore(at, accountStore.takeMarkedReturn);
      const now = accountStore.state;
      if (score !== null && now.kind === 'signed-in')
        keptScore = { account: now.profile.id, song: at, score };
    });
  });

  // The person's own Review, once the song and who is signed in are known; then the score kept
  // through their sign-in, unless the song turns out to be their own.
  $effect(() => {
    const review = draft;
    const mine = own;
    if (review === null) return;
    untrack(() => {
      const kept = keptScore;
      const waiting =
        kept !== null && kept.account === account && kept.song === review.songId
          ? kept.score
          : null;
      if (waiting !== null) keptScore = null;
      if (mine) {
        if (waiting !== null)
          logger.warn(t('toast:review_not_sent'), t('library_song:kept_score_own'));
        return;
      }
      void review.load(waiting);
    });
  });

  // The song's sheet, its file read once for the page; again while it is the one kept or failed.
  // Not before the service has started: a page rendered on the server has its song before the App's
  // start code has set the service, and the song stays the same object once it has, so the read
  // waits for the service here rather than answering that no file came. Nor before the device's
  // memory has said who is signed in (no call to the service): until then the copy of the file kept
  // for them, and the Reader Pass the tab kept, cannot be used, and the file would be read again.
  // Unless sync waits for the songs' storage (music.syncWaits: updating, failed or newer), which may
  // not end: the file is read then as for nobody signed in, and kept for no one.
  $effect(() => {
    const of = song;
    const service = music.service;
    void sheetReads;
    void owner;
    const known = music.sessionRead || music.failed || music.syncWaits;
    if (of === null || service === null || !known) return;
    untrack(() => void readSheet(of));
  });

  // "More by", from the author's page.
  $effect(() => {
    const author = authorId;
    const of = songId;
    const asked = request;
    if (author === null || of === null) return;
    untrack(() => void readMoreBy(author, of, asked));
  });

  // The person's own song that remembers being published as this one, when it is on this device:
  // the page offers it in the place of a Download, and plays and practises it.
  $effect(() => {
    const of = songId;
    if (of === null) return;
    void songsStore.songs.length;
    untrack(() => void readPublishedCopy(of));
  });

  async function readSong(asked: {
    request: number;
    id: string | null;
    service: typeof music.service;
    owner: Owner | undefined;
  }) {
    if (asked.service === null || asked.id === null) return;
    if (initial !== null && initial !== initialTaken && initial.song.id === asked.id) {
      initialTaken = initial;
      answer = { request: asked.request, shown: { kind: 'ready', page: initial } };
      keepSong(asked.owner, initial);
      return;
    }
    let next: Shown;
    try {
      const got = await asked.service.public.songs.get({ id: asked.id });
      if (got.ok) next = { kind: 'ready', page: got.value };
      else if (got.error.code === 'PUBLISHED_SONG_NOT_FOUND') next = { kind: 'not-found' };
      else if (got.error.code === 'RATE_LIMITED') next = { kind: 'limited', error: got.error };
      else if (got.error.code === 'NO_ANSWER') next = await keptOr(asked.id, asked.owner);
      else next = { kind: 'failed' };
    } catch (error) {
      console.error('library: the song was not read', error);
      next = await keptOr(asked.id, asked.owner);
    }
    if (!alive || asked.request !== request) return;
    answer = { request: asked.request, shown: next };
    // Only an answer the page took is kept, for whom it was asked for; a song gone goes from all.
    if (next.kind === 'ready' && next.seen === undefined) keepSong(asked.owner, next.page);
    else if (next.kind === 'not-found') void libraryKeeper.forgetSong(asked.id);
  }

  /**
   * With no answer from the service, whether or not the browser says it is offline: the page as it
   * was last seen, when it was kept, or the line that says so.
   */
  async function keptOr(of: string, by: Owner | undefined): Promise<Shown> {
    const kept = await libraryKeeper.song(by, of);
    return kept === null
      ? { kind: online ? 'failed' : 'offline' }
      : { kind: 'ready', page: kept.page, seen: { at: kept.at, owner: by } };
  }

  /**
   * Reads the song again in its place, without showing it loading: its Reviews and figures after
   * the person's own Review changed. An answer for an older read, or that failed, changes nothing.
   */
  async function readFigures(asked: number, of: string) {
    const service = music.service;
    if (service === null) return;
    try {
      const got = await service.public.songs.get({ id: of });
      if (!alive || asked !== request || id !== of || !got.ok) return;
      answer = { request: asked, shown: { kind: 'ready', page: got.value } };
    } catch (error) {
      console.warn('library: the figures were not read again', error);
    }
  }

  async function readSheet(of: LibrarySong) {
    const key = listenKeyOf(of);
    const by = libraryKeeper.owner();
    if (sheet?.key === key && sheet.seen === null && !sheet.failed && sheetFor(sheet, by)) return;
    const req = ++sheetRequest;
    let got: FileRead;
    try {
      got = await readFile(of);
    } catch {
      got = { ok: false, error: { code: 'NO_ANSWER' } };
    }
    if (!alive || req !== sheetRequest || song === null || listenKeyOf(song) !== key) return;
    if (!got.ok) {
      sheet = {
        key,
        song: null,
        complexity: null,
        fitOn: null,
        seen: null,
        keptFor: null,
        failed: got.error !== null,
      };
      return;
    }
    const parsed = songOfFile(of, got.song);
    const baseSheet = {
      key,
      song: parsed,
      seen: got.seen === null ? null : { at: got.seen, owner: by },
      keptFor: got.kept?.account ?? null,
      failed: false,
    };
    // Publish the sheet immediately so SongSheet and offline Play are never blocked on Complexity.
    sheet = { ...baseSheet, complexity: undefined, fitOn: null };

    let complexity: ComplexityBreakdownData | null = null;
    let fitOn: string | null = null;
    try {
      const [{ complexityFromRaw }, { keyboardFitFromRaw }] = await Promise.all([
        import('@specy/song-format/complexity'),
        import('@specy/song-format/keyboardFit'),
      ]);
      complexity = complexityFromRaw(got.song)?.breakdown ?? null;
      // Named only for a song that fits whole, as the fact beside it says of the song.
      const fit = keyboardFitFromRaw(got.song);
      if (fit !== null && fit.percent >= FITS_ONE_KEYBOARD_FROM) fitOn = fit.instrument;
    } catch {
      // Keep the sheet rendered without a breakdown if the dynamic Complexity module fails to load.
    }
    if (!alive || req !== sheetRequest || song === null || listenKeyOf(song) !== key) return;
    // Null too: the breakdown's place, held until now, is given up.
    sheet = { ...baseSheet, complexity, fitOn };
  }

  async function readMoreBy(author: string, of: string, asked: number) {
    const service = music.service;
    if (service === null) return;
    // What the server read with the page, taken in place of a read of its own, once.
    if (!initialMoreByTaken && initialMoreBy !== null && initialMoreBy.song === of) {
      initialMoreByTaken = true;
      if (moreBy?.song !== of) moreBy = initialMoreBy;
      return;
    }
    try {
      const got = await service.public.authors.get(moreByInput(author));
      if (!alive || asked !== request) return;
      moreBy = { song: of, songs: got.ok ? moreByOf(got.value.songs, of) : [] };
    } catch (error) {
      console.error("library: the author's songs were not read", error);
    }
  }

  async function readPublishedCopy(songId: string) {
    try {
      const found = await ownSongsFor(songId);
      if (!alive || song?.id !== songId) return;
      publishedCopy = { song: songId, ...found };
    } catch (error) {
      console.error('library: the published song was not looked for', error);
    }
  }

  /**
   * Runs one of the page's actions, unless one is under way: it ends before another starts. `still`
   * says whether the person is still on this page, for this song: an action that waited goes
   * nowhere once they left it or opened another song.
   */
  async function act(
    which: NonNullable<typeof pressing>,
    run: (still: () => boolean) => Promise<void>
  ) {
    if (pressing !== null) return;
    const asked = id;
    pressing = which;
    try {
      await run(() => alive && id === asked);
    } finally {
      if (alive) pressing = null;
    }
  }

  /**
   * Takes the person's own song down after the question, the safe answer first. Once it is gone,
   * the page it was on is no more: the person's Published Songs take its place in the history, the
   * toast that says so there.
   */
  async function takeDownSong(taken: { readonly id: string; readonly title: string }) {
    const service = music.service;
    if (service === null) return;
    if ((await takeDown(service, taken)) !== 'gone') return;
    await waitForSurfaceHistory();
    if (!alive || id !== taken.id) return;
    await goto(resolve('/[account=account]/songs', { account: 'account' }), { replace: true });
  }

  /** The page's "⋯", where focus goes back once a report started from it ends. */
  let titleRow: HTMLDivElement | null = $state(null);

  async function download(of: LibrarySong, again: boolean) {
    const service = music.service;
    if (service === null || downloadsUnderWay.has(of.id)) return;
    await downloadAndSay(service, of, again ? 'again' : 'first');
    await downloadRows.read();
  }

  function requestOf(of: LibrarySong): ListenRequest {
    return {
      key: listenKeyOf(of),
      name: of.title,
      author: authorName(of.author),
      lengthS: of.facts.lengthMs / 1000,
      page: songPageOf(of),
      song: async () => {
        const got = song !== null && song.id === of.id ? await readFile(of) : null;
        const read = got ?? (await publishedFileOf(of));
        if (!read.ok)
          throw isListeningRefusal(read.error)
            ? new SaidRefusal(read.error.code)
            : new Error(`the file did not come: ${read.error?.code ?? 'no song'}`);
        return read.song;
      },
    };
  }

  /**
   * The address of the song's page in the App, as Share copies it: not the address bar's own, and
   * with `?from=share`, as every share of a Library song is (decision 0023).
   */
  function addressOf(of: { readonly id: string; readonly title: string }): string {
    return new URL(appBase() + sharedSongAddress(of.id, of.title), window.location.origin).href;
  }

  async function publishedFileOf(of: LibrarySong): Promise<FileAnswer> {
    const service = music.service;
    if (service === null) throw new Error('the Song Library is off');
    return publishedSongFile(service, of);
  }

  const numbers = $derived({
    whole: new Intl.NumberFormat(language()),
    short: new Intl.NumberFormat(language(), { notation: 'compact', maximumFractionDigits: 1 }),
    date: new Intl.DateTimeFormat(language(), { dateStyle: 'medium' }),
  });
  const instruments = $derived(
    song === null ? '' : [...new Set(song.facts.instruments)].map(tInstrument).join(', ')
  );
  const libraryPath = resolve('/[library=library]', { library: 'library' });

  /**
   * The hero's row of figures: only what the song's data has (no Pitch: the Contract's facts have
   * none), "Last changed" only once it was published again.
   */
  const stats = $derived(
    song === null
      ? []
      : [
          {
            id: 'downloads',
            name: t('own_songs:downloads'),
            value: numbers.short.format(song.downloads),
          },
          {
            id: 'published',
            name: t('library_song:published'),
            value: numbers.date.format(song.publishedAt),
          },
          ...(song.updatedAt.getTime() !== song.publishedAt.getTime()
            ? [
                {
                  id: 'updated',
                  name: t('library_song:updated'),
                  value: numbers.date.format(song.updatedAt),
                },
              ]
            : []),
          {
            id: 'tempo',
            name: t('library_song:tempo'),
            value: t('library_song:tempo_value', { bpm: numbers.whole.format(song.facts.bpm) }),
          },
          {
            id: 'notes',
            name: t('library_song:notes'),
            value: numbers.whole.format(song.facts.noteCount),
          },
        ]
  );

  /**
   * The ways to open the song, each a tile with its line: Play in the Player, Practice and Approach
   * (the Player's two modes for learning a song: both are practising), and Edit a copy, or, for the
   * person's own published song, Edit, which opens their song itself in the composer.
   */
  const ways = $derived.by(() => {
    if (song === null) return [];
    const of = song;
    const mine = yours;
    const opens = yours ?? have;
    const takes = opens === null;
    const busy = pressing !== null || downloadsUnderWay.has(of.id);
    const play = t('library_song:play_song', { song_name: of.title });
    const list: (OpenWay & { readonly id: 'play' | 'practice' | 'approaching' | 'edit' })[] = [
      {
        id: 'play',
        Icon: IconMusic,
        word: t('library_song:play'),
        hint: t('library_song:play_hint'),
        label: cannotPlay ? `${play}. ${away}` : play,
        disabled: cannotPlay || pressing !== null,
        tooltip: cannotPlay ? (away ?? undefined) : undefined,
        run: () =>
          void act('play', async (still) => {
            if (mine === null) return playPublished(of, () => readFile(of), still);
            emit('library.song.opened', { detail: 'play' });
            await openInPlayer(mine);
          }),
      },
      ...(['practice', 'approaching'] as const).map((mode) => {
        const label =
          mode === 'practice'
            ? t('library_song:practice_song', { song_name: of.title })
            : t('library_song:approach_song', { song_name: of.title });
        return {
          id: mode,
          Icon: mode === 'practice' ? IconCrosshairs : IconApproach,
          word: mode === 'practice' ? t('library_song:practice') : t('library_song:approach'),
          hint:
            mode === 'practice' ? t('library_song:practice_hint') : t('library_song:approach_hint'),
          label: takes ? `${label}. ${away ?? t('library_song:adds_to_your_songs')}` : label,
          disabled: (takes && away !== null) || busy,
          tooltip: takes ? (away ?? undefined) : undefined,
          run: () =>
            void act(mode, async (still) => {
              const service = music.service;
              if (service === null) return;
              await practise(service, of, mode, opens, still);
              await downloadRows.read();
            }),
        };
      }),
    ];
    if (mine !== null) {
      list.push({
        id: 'edit',
        Icon: IconPenToSquare,
        word: t('library_song:edit'),
        hint: t('library_song:edit_hint'),
        label: t('library_song:edit_song', { song_name: of.title }),
        disabled: busy,
        tooltip: undefined,
        run: () => void act('edit', (still) => editYourSong(mine, still)),
      });
    } else {
      const edit = t('library_song:edit_copy_song', { song_name: of.title });
      list.push({
        id: 'edit',
        Icon: IconPenToSquare,
        word: t('library_song:edit_copy'),
        hint: t('library_song:edit_copy_hint'),
        label: have === null && away !== null ? `${edit}. ${away}` : edit,
        disabled: (have === null && away !== null) || busy,
        tooltip: have === null ? (away ?? undefined) : undefined,
        run: () =>
          void act('edit', async (still) => {
            const service = music.service;
            if (service === null) return;
            // With no answer from the service, the copy the person has, with no new one offered.
            await editCopy(service, of, have, still, away === null);
            await downloadRows.read();
          }),
      });
    }
    return list;
  });
</script>

<svelte:window
  ononline={() => {
    online = true;
    // What did not come, or came from what was kept, is asked again: the song as it is now.
    if (shown.kind === 'loading' || shown.kind === 'offline' || shown.kind === 'failed') reads += 1;
    else if (shown.kind === 'ready' && shown.seen !== undefined) reads += 1;
    if (sheet !== null && (sheet.seen !== null || sheet.failed)) sheetReads += 1;
  }}
  onoffline={() => (online = false)}
/>

<PageMetadata
  image={picture}
  text={documentTitle(song?.title ?? t('library:title'))}
  {description}
  type={song === null ? 'website' : 'music.song'}
>
  {#if shown.kind === 'ready'}
    <!-- Machine-generated from the song's data; jsonLdScriptTag escapes < > & so nothing in a title
         or description can close the tag. -->
    <!-- eslint-disable-next-line svelte/no-at-html-tags -->
    {@html jsonLdScriptTag(songLd(shown.page, description, picture))}
  {/if}
</PageMetadata>

{#snippet cards(list: readonly LibrarySong[], labelledBy: string, layout: 'card' | 'row' = 'card')}
  <ul
    class={['song-card-list', { 'song-card-list-row': layout === 'row' }]}
    aria-labelledby={labelledBy}
  >
    {#each list as one (one.id)}
      <li>
        <SongCard
          song={one}
          game={appGame}
          downloaded={downloadRows.downloads.get(one.id) ?? null}
          downloading={downloadsUnderWay.has(one.id)}
          unavailable={away}
          onDownload={(chosen) => void downloadRows.download(chosen)}
          onOpen={(chosen) => void downloadRows.open(chosen)}
          {layout}
          blur={false}
        />
      </li>
    {/each}
  </ul>
{/snippet}

<div class="song-page">
  <PageHeader class="song-back" back={{ href: '/library', label: t('library:title') }} />
  {#if shown.kind === 'ready' && song !== null}
    {@const view = shown.page}
    {@const named = authorName(song.author)}
    {@const otherGame = song.facts.game !== appGame}
    {#if away !== null}
      <div class={['song-offline-line', 'glass-plain']}>
        <span class="song-offline-words" role="status">
          <span class="song-banner-badge" aria-hidden="true"><IconWifi /></span>
          {away}
          {#if shown.seen !== undefined}
            <span class="song-seen">{seenWords(shown.seen.at)}</span>
          {/if}
        </span>
        <!-- The page kept while the service is not answering: asked again, as it is now. -->
        {#if online && shown.seen !== undefined}
          <AppButton onclick={() => (reads += 1)}>{t('library:try_again')}</AppButton>
        {/if}
      </div>
    {/if}
    {#if page.state.justPublished?.id === song.id}
      {@const shared = song}
      <div class={['song-published', 'glass-plain']} role="status">
        <span class="song-published-words">
          <span class="song-banner-badge" aria-hidden="true"><IconCheck /></span>
          <span
            >{page.state.justPublished.again
              ? t('publish:published_again_line')
              : t('publish:now_in_library')}</span
          >
        </span>
        <AppButton style="min-width:unset" onclick={() => void shareSong(addressOf(shared))}>
          {#snippet icon()}<IconShare />{/snippet}
          {t('library_song:share')}
        </AppButton>
      </div>
    {/if}
    <div class="song-layout">
      <div class={['song-hero', 'glass']}>
        <BannerArt height="18.75rem" />
        <header class="song-head">
          <div class="song-title-row" bind:this={titleRow}>
            <h1 class="song-title">{song.title}</h1>
            <FloatingDropdown
              surface="library.song-menu"
              Icon={FaEllipsisH}
              class="song-more"
              offset={2.75}
              tooltip={t('settings:more_options')}
            >
              <SongMenuRow
                text={t('library_song:share')}
                onclick={() => void shareSong(addressOf(song))}
              >
                {#snippet icon()}<IconShare />{/snippet}
              </SongMenuRow>
              <!-- Nobody reports their own song. -->
              {#if !own}
                <SongMenuRow
                  disabled={away !== null}
                  text={t('library_song:report')}
                  reason={away}
                  onclick={() =>
                    void report(
                      {
                        about: 'song',
                        id: song.id,
                        title: song.title,
                        remix: view.editedFrom !== null,
                      },
                      titleRow?.querySelector('.song-more button') ?? null
                    )}
                >
                  {#snippet icon()}<IconFlag />{/snippet}
                </SongMenuRow>
              {/if}
              <!-- The author's own: taking it down (publishing it again is in the row under the
                   facts, beside "View in my songs"). -->
              {#if own}
                {@const taken = { id: song.id, title: song.title }}
                <SongMenuRow
                  disabled={away !== null}
                  text={t('publish:take_down')}
                  reason={away}
                  onclick={() => void act('take-down', () => takeDownSong(taken))}
                >
                  {#snippet icon()}<IconTrash class="song-take-down-icon" />{/snippet}
                </SongMenuRow>
              {/if}
            </FloatingDropdown>
          </div>
          <div class="song-credit">
            {#if song.artist !== null}
              <span class="song-artist"
                >{t('library_song:original_artist', { artist: song.artist })}</span
              >
            {/if}
            <AppLink
              class="song-author"
              href={authorPageOf(song.author)}
              aria-label={t('library_song:published_by', { name: named })}
            >
              <ProfilePicture
                picture={song.author.picture}
                name={song.author.displayName ?? song.author.handle}
                size="1.625rem"
              />
              <span class="song-author-name">{named}</span>
            </AppLink>
          </div>
          {#if song.categories.length > 0}
            <ul class="song-categories" aria-label={t('library:categories')}>
              {#each song.categories as category (category)}
                {@const known = SONG_CATEGORIES.find((one) => one === category)}
                <li class="song-category">
                  <!-- The library of every game for a song of the other game, where it is; a
                       category the App does not know opens no list, so it is only its name. -->
                  {#if known !== undefined}
                    <FactPill
                      outlined
                      href={`/library?${libraryAddress({ ...EMPTY_VIEW, allGames: otherGame, categories: [known] })}`}
                    >
                      <IconTag class="song-category-icon" aria-hidden="true" />
                      {t(`library:category.${known}`)}
                    </FactPill>
                  {:else}
                    <FactPill outlined>
                      <IconTag class="song-category-icon" aria-hidden="true" />
                      {category}
                    </FactPill>
                  {/if}
                </li>
              {/each}
            </ul>
          {/if}
          <div class="song-facts">
            <FactPill>{t(`library:kind_${song.facts.kind}`)}</FactPill>
            <FactPill>
              <ComplexityMark level={song.facts.complexity} tooltip={false} labelled />
            </FactPill>
            <FactPill>
              <PlayableMark fit={song.facts.keyboardFit} instrument={sheetShown?.fitOn ?? null} />
            </FactPill>
            <FactPill>
              <IconClock aria-hidden="true" />
              <span
                aria-label={t('library:length_of', {
                  time: songTime(song.facts.lengthMs / 1000, language()),
                })}
              >
                {songTime(song.facts.lengthMs / 1000, language())}
              </span>
            </FactPill>
            {#if instruments !== ''}
              <FactPill title={instruments}
                ><IconMusic aria-hidden="true" /><span class="fact-pill-text">{instruments}</span
                ></FactPill
              >
            {/if}
            {#if otherGame}
              <span class={['song-game-mark', hasTooltip(true)]}>
                <FactPill accent
                  >{t('library_song:made_for', { app: APP_NAMES[song.facts.game] })}</FactPill
                >
                <Tooltip style="left:0;width:max-content;max-width:14rem">
                  {t('library:other_game', { app: APP_NAMES[song.facts.game] })}
                </Tooltip>
              </span>
            {/if}
          </div>
        </header>

        {#if song.description !== null}
          <p class="song-description">{song.description}</p>
        {/if}

        <dl class="song-stats" style="--song-stats:{stats.length}">
          {#each stats as stat (stat.id)}
            <div class="song-stat">
              <dt>{stat.name}</dt>
              <dd>{stat.value}</dd>
            </div>
          {/each}
        </dl>

        <!-- Listening, the page's main action, and keeping the song: Download, again once the
             person has it, or their own published song in its place, which its author publishes
             again from here too. -->
        <div class={['song-actions', own && yours !== null && 'song-actions-three']}>
          <ListenButton
            song={requestOf(song)}
            labelled
            class="song-listen"
            disabled={away !== null && !fileHere}
            tooltip={fileHere ? undefined : (away ?? undefined)}
          />
          {#if yours !== null}
            {@const copy = yours}
            {@const chosen = song.id}
            <AppButton
              class="song-keep"
              disabled={pressing !== null}
              onclick={() =>
                void act('view', async () => {
                  if (!revealInSongsPanel(copy)) await revealInPlayer(copy);
                })}
            >
              {#snippet icon()}<IconFolderOpen />{/snippet}
              {t('library_song:view_in_my_songs')}
            </AppButton>
            {#if own}
              <AppButton
                class={['song-keep', 'song-keep-again']}
                disabled={pressing !== null}
                onclick={() => void act('publish', () => openPublishPage(copy, chosen))}
              >
                {#snippet icon()}<IconRotate />{/snippet}
                {t('publish:publish_again')}
              </AppButton>
            {/if}
          {:else}
            <AppButton
              class={['song-keep', have !== null && 'song-keep-again']}
              disabled={away !== null || downloadsUnderWay.has(song.id)}
              ariaLabel={`${
                have === null
                  ? t('library:download_song', { song_name: song.title })
                  : t('library_song:download_again_song', { song_name: song.title })
              }${away === null ? '' : `. ${away}`}`}
              tooltip={away ?? undefined}
              onclick={() => void download(song, have !== null)}
            >
              {#snippet icon()}
                {#if downloadsUnderWay.has(song.id)}
                  <IconSpinner class="listen-spinner" />
                {:else if have !== null}
                  <IconCheck />
                {:else}
                  <IconDownload />
                {/if}
              {/snippet}
              {have === null ? t('common:download') : t('library_song:download_again')}
            </AppButton>
          {/if}
        </div>

        <OpenSongTiles {ways} {pressing} />
      </div>

      <section class={['song-reviews', 'glass']} aria-labelledby="reviews-summary-title">
        <ReviewsSummary summary={song.reviews} spread={view.reviewSpread} />
        {#if !own && !(draft?.own ?? false)}
          <YourReview
            songId={song.id}
            title={song.title}
            {draft}
            {online}
            onSignIn={(score) => void signInToReview(song.id, score)}
          />
        {/if}
      </section>

      <!-- Both are drawn from the song's file, read in the browser: until then each is drawn from
           the first paint (prerendered too) with skeletons for its data, so nothing under them
           moves. -->
      {#if sheetShown === null || sheetShown.complexity === undefined}
        <ComplexityBreakdown breakdown={null} class="song-complexity-place" />
      {:else if sheetShown.complexity !== null}
        <ComplexityBreakdown breakdown={sheetShown.complexity} class="song-complexity-place" />
      {/if}

      <div class="song-sheet-place">
        {#if sheetShown === null}
          <SongSheet
            song={null}
            listen={requestOf(song)}
            listenDisabled={away !== null && !fileHere}
          />
        {:else if sheetShown.song === null}
          <div class={['song-sheet-none', 'glass-plain']}>
            <span>{t('library_song:sheet_not_shown')}</span>
            {#if sheetShown.failed}
              <AppButton onclick={() => (sheetReads += 1)}>{t('library:try_again')}</AppButton>
            {/if}
          </div>
        {:else}
          <!-- From the file kept under a page that came now; a page kept says so at its top. -->
          {#if sheetShown.seen !== null && shown.seen === undefined}
            <div class="song-sheet-seen">{seenWords(sheetShown.seen.at)}</div>
          {/if}
          <SongSheet
            song={sheetShown.song.song}
            listen={requestOf(song)}
            listenDisabled={away !== null && !fileHere}
          />
        {/if}
      </div>
      {#if view.editedFrom !== null}
        <section
          class={['song-section', 'song-edited-from']}
          aria-labelledby="song-edited-from-title"
        >
          <SectionHeading
            id="song-edited-from-title"
            title={t('library_song:edited_from_heading')}
          />
          <!-- One song only: one line, which links its author, as the card does not. -->
          {@render cards([view.editedFrom], 'song-edited-from-title', 'row')}
        </section>
      {/if}
      {#if view.remixes.count > 0}
        <section class={['song-section', 'song-made-from']} aria-labelledby="song-made-from-title">
          <SectionHeading
            id="song-made-from-title"
            title={t('library_song:made_from_this')}
            seeAll={view.remixes.count > view.remixes.songs.length
              ? { href: `/library?games=all&madeFrom=${encodeURIComponent(song.id)}` }
              : undefined}
            seeAllLabel={t('library_song:show_all', {
              number: numbers.whole.format(view.remixes.count),
            })}
          />
          {@render cards(view.remixes.songs, 'song-made-from-title')}
        </section>
      {/if}
      {#if moreBy !== null && moreBy.song === songId && moreBy.songs.length > 0}
        <section class={['song-section', 'song-more-by']} aria-labelledby="song-more-by-title">
          <SectionHeading
            id="song-more-by-title"
            title={t('library_song:more_by', { name: named })}
            seeAll={{ href: authorPageOf(song.author) }}
            seeAllLabel={t('profile:view_profile')}
          />
          {@render cards(moreBy.songs, 'song-more-by-title')}
        </section>
      {/if}
    </div>
  {:else}
    <PageHeading text={t('library:title')} />
    {#if shown.kind === 'loading'}
      <div aria-busy="true"><SongPlaceholder /></div>
    {:else}
      {@const slugWords = readSearch((page.params.slug ?? '').replace(/-+/g, ' '))}
      {@const slugSearch =
        slugWords === ''
          ? null
          : `${libraryPath}?${libraryAddress({ ...EMPTY_VIEW, search: slugWords })}`}
      <StatusCard
        level={2}
        title={shown.kind === 'not-found'
          ? t('library_song:not_found_title')
          : shown.kind === 'offline'
            ? t('account:offline_title')
            : t('library_song:load_failed_title')}
        tag={shown.kind === 'not-found'
          ? '404'
          : shown.kind === 'offline'
            ? t('account:offline_tag')
            : shown.kind === 'limited'
              ? '429'
              : undefined}
        tagTone={shown.kind === 'limited' || shown.kind === 'failed' ? 'danger' : 'neutral'}
      >
        {#snippet tagIcon()}
          {#if shown.kind === 'offline'}
            <IconWifiOff aria-hidden="true" />
          {/if}
        {/snippet}

        {#if shown.kind === 'not-found'}
          <p>{t('library_song:not_found')}</p>
          {#if haveAfterGone !== null}
            <p>{t('library_song:copy_still_yours')}</p>
          {/if}
        {:else if shown.kind === 'offline'}
          <p>{t('library:offline')}</p>
        {:else if shown.kind === 'limited'}
          <p>{errorText(shown.error)}</p>
        {:else}
          <p>{t('library:no_answer')}</p>
        {/if}

        {#snippet actions()}
          {#if shown.kind === 'not-found' && haveAfterGone !== null}
            {@const copy = haveAfterGone}
            <AppButton cssVar="accent" onclick={() => void openInPlayer(copy)}>
              {t('common:open')}
            </AppButton>
          {:else if shown.kind === 'not-found' && slugSearch !== null}
            <AppLink class="status-action-link app-button-accent" href={slugSearch}>
              <IconMagnifyingGlass aria-hidden="true" />
              <span>{t('shared_song:search_library', { words: slugWords })}</span>
            </AppLink>
          {:else if shown.kind === 'limited' || shown.kind === 'failed'}
            <AppButton cssVar="accent" onclick={() => (reads += 1)}>
              {t('library:try_again')}
            </AppButton>
          {/if}
          <AppButton onclick={() => void goto(libraryPath)}>
            {t('library_song:back_to_library')}
          </AppButton>
        {/snippet}
      </StatusCard>
    {/if}
  {/if}
</div>

<!-- The check of a reader with no sign-in, and the Reader Pass asked for as the page opens. -->
<!-- The pass asked for once the song shows, to be ready by its first listen. -->
<ReaderCheck prepare={song !== null} />

<style>
  .song-page {
    display: flex;
    flex-direction: column;
    gap: 1.25rem;
  }

  /* As far from the hero as from the window's top edge (PageHeader). */
  .song-page :global(.song-back) {
    margin-bottom: -0.5rem;
  }

  .song-published,
  .song-offline-line {
    --banner-tone: var(--accent);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1rem;
    padding: 0.5rem 0.625rem 0.5rem 0.75rem;
    border: 1px solid color-mix(in srgb, var(--banner-tone) 65%, transparent);
    border-radius: var(--radius-card);
    background-color: color-mix(in srgb, var(--banner-tone) 12%, var(--glass-fill));
    font-weight: 600;
  }

  .song-published {
    justify-content: space-between;
  }

  .song-offline-line {
    --banner-tone: var(--orange);
    font-size: 0.9375rem;
  }

  .song-published-words,
  .song-offline-words {
    display: flex;
    flex: 1;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.625rem;
    min-height: 2.25rem;
  }

  .song-banner-badge {
    display: grid;
    flex-shrink: 0;
    place-items: center;
    width: 2rem;
    height: 2rem;
    border-radius: 0.5rem;
    background-color: color-mix(in srgb, var(--banner-tone) 18%, transparent);
    color: var(--banner-tone);
    font-size: 1rem;
  }

  /* When the page kept was seen, after the offline line, at its end. */
  .song-seen {
    margin-left: auto;
    color: var(--text-quiet);
  }

  /* One column on a phone: the hero, the Reviews, the sheet, then the lists of songs. */
  .song-layout {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }

  .song-hero {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 1.125rem;
    min-width: 0;
    padding: 1.625rem 1.75rem 1.5rem;
    border-radius: var(--radius-panel);
  }

  /* Over the banner art, which is drawn first. */
  .song-head,
  .song-description,
  .song-stats,
  .song-actions {
    position: relative;
  }

  .song-head {
    display: flex;
    flex-direction: column;
    gap: 0.625rem;
  }

  .song-title-row {
    display: flex;
    align-items: flex-start;
    gap: 0.75rem;
  }

  .song-title {
    flex: 1;
    min-width: 0;
    margin: 0;
    font-size: 2.875rem;
    font-weight: 700;
    line-height: 1.05;
    letter-spacing: -0.01em;
    overflow-wrap: anywhere;
  }

  .song-title-row :global(.song-more) {
    flex-shrink: 0;
  }

  /* The "⋯", a finger's size, drawn as the "⋯" of an author's page and of one's own Published Songs
     are: an inner tile, opaque whatever the theme (a theme's see-through primary makes --inner-tile
     see-through, so the tile is laid over the primary's own opaque colour). Open, the dropdown
     paints it in the accent itself, which the tile would cover. */
  .song-title-row :global(.song-more > .song-button) {
    width: 2.75rem;
    height: 2.75rem;
    border: 1px solid color-mix(in srgb, var(--primary-text) 12%, var(--inner-tile));
    border-radius: 0.625rem;
    background-color: rgb(var(--primary-rgb));
    background-image: linear-gradient(var(--inner-tile), var(--inner-tile));
    font-size: 1.125rem;
  }

  .song-title-row :global(.song-more.floating-dropdown-active > .song-button) {
    background-image: none;
  }

  .song-title-row :global(.song-more > .song-button:focus-visible) {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  @media (hover: hover) {
    .song-title-row :global(.song-more:not(.floating-dropdown-active) > .song-button:hover) {
      background-image: linear-gradient(
        color-mix(in srgb, var(--primary-text) 10%, var(--inner-tile)),
        color-mix(in srgb, var(--primary-text) 10%, var(--inner-tile))
      );
    }
  }

  .song-title-row :global(.song-more .floating-dropdown-children) {
    min-width: 12rem;
  }

  .song-title-row :global(.song-take-down-icon) {
    color: var(--red);
  }

  .song-credit {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0 0.875rem;
    font-size: 1.0625rem;
    font-weight: 600;
  }

  /* The author's picture and name: a finger's height, reaching over the line's own. */
  .song-credit :global(.song-author) {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
    min-height: 2.75rem;
    margin: -0.375rem 0;
    border-radius: 0.375rem;
    color: inherit;
    text-decoration: none;
  }

  .song-categories {
    display: flex;
    flex-wrap: wrap;
    gap: 0.375rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .song-category {
    display: flex;
    max-width: 100%;
  }

  .song-facts {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin-top: 0.25rem;
  }

  .song-game-mark {
    display: inline-flex;
    position: relative;
  }

  .song-description {
    margin: 0;
    color: var(--text-quiet);
    font-size: 1rem;
    font-weight: 500;
    line-height: 1.45;
    white-space: pre-line;
    overflow-wrap: anywhere;
  }

  /* The figures in cells of one row, a line between them; as many cells as the song has figures. */
  .song-stats {
    display: grid;
    grid-template-columns: repeat(var(--song-stats, 4), minmax(0, 1fr));
    margin: 0 0 0 -0.875rem;
    font-variant-numeric: lining-nums;
  }

  .song-stat {
    display: flex;
    flex-direction: column;
    gap: 0.0625rem;
    min-width: 0;
    padding: 0.5rem 0.875rem;
  }

  .song-stat + .song-stat {
    border-left: 1px solid color-mix(in srgb, var(--secondary) 70%, transparent);
  }

  .song-stat dt {
    color: var(--text-quiet);
    font-size: 0.78125rem;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }

  .song-stat dd {
    margin: 0;
    font-size: 1.0625rem;
    font-weight: 700;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* Two equal buttons under a line: Listen in the accent, and the outlined one that keeps it, or the
     quiet tile of "Download again" once the person has it. No button is narrower than its label: when
     a label does not fit in half the line ("Download again" on a phone, longer still in Spanish or
     Japanese) the two stack, each the full width. A phone upright stacks them always (below). The
     basis is a little under half so that rounding never breaks a line the two do fit on. */
  .song-actions {
    --song-actions-gap: 0.625rem;
    display: flex;
    flex-wrap: wrap;
    gap: var(--song-actions-gap);
    padding-top: 1.125rem;
    border-top: 1px solid color-mix(in srgb, var(--secondary) 80%, transparent);
  }

  .song-actions :global(.app-button) {
    display: inline-flex;
    flex: 1 1 calc(50% - var(--song-actions-gap));
    justify-content: center;
    align-items: center;
    gap: 0.625rem;
    min-width: max-content;
    height: 3.25rem;
    margin: 0;
    padding: 0 1.375rem;
    border-radius: 0.75rem;
    white-space: nowrap;
  }

  /* The author's three (Listen, "View in my songs", Publish update): in one row while they fit. */
  .song-actions-three :global(.app-button) {
    flex-basis: calc(33.333% - var(--song-actions-gap));
  }

  .song-actions :global(.song-listen) {
    background-color: var(--accent);
    color: var(--accent-text);
    font-size: 1.1875rem;
    font-weight: 800;
  }

  /* An outlined button: the outline is its edge, so it wears none of the App's bevel lines (they
     drew a second border inside the first). */
  .song-actions :global(.song-keep) {
    border: 2px solid var(--accent);
    background-color: transparent;
    box-shadow: none;
    color: var(--primary-text);
    font-size: 1.125rem;
    font-weight: 700;
  }

  /* A tile, so the outline goes: the bevel lines are drawn inside a border, and a transparent one left
     a band of tile outside them that read as a second edge. Its width moves into the padding so that
     the label does not move as the state changes (the height is fixed). */
  .song-actions :global(.song-keep-again) {
    border: 0;
    padding: 0 calc(1.375rem + 2px);
    background-color: var(--inner-tile);
    box-shadow: var(--bevel);
  }

  .song-actions :global(.song-keep svg) {
    flex-shrink: 0;
    color: var(--accent);
  }

  .song-actions :global(.app-button:focus-visible) {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  @media (hover: hover) {
    .song-credit :global(.song-author:hover) {
      text-decoration: underline;
      text-underline-offset: 0.15em;
    }
  }

  .song-credit :global(.song-author:focus-visible) {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  .song-reviews {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    min-width: 0;
    padding: 1.25rem 1.375rem;
    border-radius: var(--radius-panel);
  }

  .song-sheet-place {
    display: flex;
    flex-direction: column;
    gap: 0.375rem;
    min-width: 0;
  }

  .song-sheet-none {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 1rem;
    padding: 0.75rem 1rem 0.75rem 1.25rem;
    border-radius: var(--radius-panel);
    font-weight: 600;
  }

  /* When the file kept, shown for the sheet, was read. */
  .song-sheet-seen {
    color: var(--text-quiet);
    font-size: 0.875rem;
    font-weight: 600;
  }

  .song-section {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    min-width: 0;
  }

  /* Song cards two by two; the New tag overhangs a card's corner, so nothing here clips. */
  .song-card-list {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.75rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .song-card-list > li {
    min-width: 0;
  }

  .song-card-list-row {
    grid-template-columns: minmax(0, 1fr);
  }

  /* A desktop: the hero with its Reviews beside it, and the rest across both. */
  @media only screen and (min-width: 921px) {
    .song-layout {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(16rem, 18.75rem);
      align-items: start;
      gap: 1.25rem;
    }

    .song-hero {
      grid-row: 1;
      grid-column: 1;
    }

    .song-reviews {
      grid-row: 1;
      grid-column: 2;
    }

    .song-page :global(.song-complexity-place),
    .song-sheet-place,
    .song-section {
      grid-column: 1 / -1;
    }

    .song-section {
      margin-top: 0.5rem;
    }
  }

  /* A phone: tighter panels and smaller words. */
  @media only screen and (max-width: 920px) {
    .song-page {
      gap: 0.75rem;
    }

    .song-hero {
      gap: 0.875rem;
      padding: 1rem;
      border-radius: 0.875rem;
    }

    .song-head {
      gap: 0.5rem;
    }

    .song-title-row {
      gap: 0.625rem;
    }

    .song-title {
      font-size: 1.875rem;
      line-height: 1.08;
    }

    .song-credit {
      gap: 0 0.75rem;
      font-size: 0.96875rem;
    }

    .song-facts {
      gap: 0.375rem;
      margin-top: 0.125rem;
    }

    .song-description {
      font-size: 0.9375rem;
    }

    .song-stat dt {
      font-size: 0.71875rem;
    }

    .song-stat dd {
      font-size: 0.96875rem;
    }

    .song-actions {
      --song-actions-gap: 0.5rem;
      padding-top: 0.875rem;
    }

    .song-actions :global(.app-button) {
      gap: 0.5rem;
      height: 3rem;
      padding: 0 0.875rem;
    }

    /* The outline's width in the padding, as on a wide screen (this padding came after that rule). */
    .song-actions :global(.song-keep-again) {
      padding: 0 calc(0.875rem + 2px);
    }

    .song-actions :global(.song-listen) {
      font-size: 1.0625rem;
    }

    .song-actions :global(.song-keep) {
      font-size: 0.9375rem;
    }

    .song-reviews {
      padding: 1rem;
      border-radius: 0.875rem;
    }

    .song-sheet-none,
    .song-section {
      gap: 0.5rem;
      margin-top: 0.25rem;
    }

    .song-card-list {
      gap: 0.5rem;
    }
  }

  /* A phone upright: the figures two by two, the songs one under another. The two buttons are
     always one under another, so that a Download turning into the longer "Download again" does not
     move anything. */
  @media only screen and (max-width: 920px) and (orientation: portrait) {
    .song-actions :global(.app-button) {
      flex-basis: 100%;
    }

    .song-stats {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 0.625rem 0.875rem;
      margin: 0;
    }

    .song-stat {
      padding: 0;
    }

    .song-stat + .song-stat {
      border-left: none;
    }

    .song-card-list {
      grid-template-columns: minmax(0, 1fr);
    }
  }

  /* A phone held sideways: the Reviews in one row under the hero. */
  @media only screen and (max-width: 920px) and (orientation: landscape) {
    .song-reviews {
      flex-direction: row;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem 1rem;
      padding: 0.5rem 0.75rem 0.5rem 1rem;
    }
  }
</style>
