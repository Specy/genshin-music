<svelte:options css="injected" />

<script lang="ts">
  /**
   * A Published Song's own page (the interface study, 3.5, 3.7, 3.8, 3.10 and 3.14; the owner's
   * choices 4, 7, 9, 10 and 11; the additions A1, A5, A7, A8 and A10), at /library/song?id=…: the
   * title block, its facts and figures, the actions, the description and the credit, the Reviews
   * and the person's own, the songs made from it, more by its author, and its sheet. Listening,
   * playing it in the Player and seeing its sheet need no Download; practising does, so Practice
   * and Approach take the song into the person's songs first, in the same press. Loaded only while
   * the music switch is on (MusicOnly, in src/routes/[library=library]/song).
   */
  import { onMount, untrack } from 'svelte';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { resolve } from '$app/paths';
  import { game } from '$game';
  import IconMusic from '~icons/fa6-solid/music';
  import IconCrosshairs from '~icons/fa6-solid/crosshairs';
  import IconCircle from '~icons/fa6-regular/circle';
  import IconDownload from '~icons/fa6-solid/download';
  import IconSpinner from '~icons/fa6-solid/spinner';
  import IconPenToSquare from '~icons/fa6-solid/pen-to-square';
  import IconShare from '~icons/fa6-solid/share-nodes';
  import IconFlag from '~icons/fa6-solid/flag';
  import IconFolderOpen from '~icons/fa6-solid/folder-open';
  import IconWifi from '~icons/fa6-solid/wifi';
  import IconRotate from '~icons/fa6-solid/rotate';
  import IconTrash from '~icons/fa6-solid/trash';
  import IconTag from '~icons/fa6-solid/tag';
  import IconChevronRight from '~icons/fa6-solid/chevron-right';
  import { documentTitle } from '$lib/seo';
  import PageMetadata from '../../shell/PageMetadata.svelte';
  import PageHeading from '../../shell/PageHeading.svelte';
  import AppButton from '../../inputs/AppButton.svelte';
  import AppLink from '../../AppLink.svelte';
  import FloatingDropdown from '../../utility/FloatingDropdown.svelte';
  import Tooltip from '../../utility/Tooltip.svelte';
  import { hasTooltip } from '../../utility/tooltip';
  import FaEllipsisH from '../../icons/FaEllipsisH.svelte';
  import ListenButton from '../ListenButton.svelte';
  import MiniPlayer from '../MiniPlayer.svelte';
  import ProfilePicture from '../ProfilePicture.svelte';
  import ComplexityMark, { COMPLEXITY_WORDS } from './ComplexityMark.svelte';
  import FactPill from './FactPill.svelte';
  import LibrarySongRow, {
    authorName,
    authorPageOf,
    listenKeyOf,
    shownCount,
    songPageOf,
  } from './LibrarySongRow.svelte';
  import ReviewsSummary from './ReviewsSummary.svelte';
  import SongMenuRow from './SongMenuRow.svelte';
  import SongPlaceholder from './SongPlaceholder.svelte';
  import SongSheet from './SongSheet.svelte';
  import YourReview from './YourReview.svelte';
  import { accountStore } from '$stores/AccountStore.svelte';
  import { logger } from '$stores/LoggerStore.svelte';
  import { songsStore } from '$stores/SongsStore.svelte';
  import { setPageVisited } from '$stores/PageVisitStore.svelte';
  import { openInPlayer } from '$stores/PlayerSongRoute';
  import type { ListenRequest } from '$stores/ListenStore.svelte';
  import {
    REVIEW_AVERAGE_MIN,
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
  import { ReviewDraft, signInToReview, takeKeptScore } from '$lib/music/library/review.svelte';
  import {
    downloadAndSay,
    editCopy,
    errorText,
    playPublished,
    practise,
    publishedCopyOf,
    readSongId,
    shareSong,
    songOfFile,
  } from '$lib/music/library/songActions';
  import { songTime } from '$lib/music/listen/time';
  import { EMPTY_VIEW, libraryAddress } from '$lib/music/library/view';
  import { language, t, tInstrument } from '$i18n/binding.svelte';

  /** How many of the author's other songs "More by" shows. */
  const MORE_BY_SHOWN = 4;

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

  const id = $derived(readSongId(page.url.searchParams));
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
  const shown: Shown = $derived(
    id === null
      ? { kind: 'not-found' }
      : answer !== null && answer.request === request && !keptForAnother
        ? answer.shown
        : { kind: 'loading' }
  );
  const song = $derived(shown.kind === 'ready' ? shown.page.song : null);
  /** The song's ID and its author's, which stay as they are when its figures are read again. */
  const songId = $derived(song?.id ?? null);
  const authorId = $derived(song?.author.id ?? null);

  /** Whether there is a connection, as the browser last said. */
  let online = $state(typeof navigator === 'undefined' || navigator.onLine);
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
  /** Whether the song is the signed-in person's own: they see no "Your review". */
  const own = $derived(
    song !== null && account !== null && accountStore.ownProfile?.id === song.author.id
  );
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
      // A read that failed, or that gave the file kept, is tried again at the next press.
      read.then(
        (got) => {
          if ((!got.ok || got.seen !== null) && file?.read === read) file = null;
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
   * online, and when who is signed in changes.
   */
  let sheet = $state.raw<{
    readonly key: string;
    readonly song: ReturnType<typeof songOfFile>;
    readonly seen: { readonly at: number; readonly owner: Owner | undefined } | null;
    readonly failed: boolean;
  } | null>(null);
  let sheetReads = $state(0);
  const sheetShown = $derived(
    song !== null &&
      sheet !== null &&
      sheet.key === listenKeyOf(song) &&
      (sheet.seen === null || sheet.seen.owner === owner)
      ? sheet
      : null
  );
  let moreBy = $state.raw<{
    readonly request: number;
    readonly songs: readonly LibrarySong[];
  } | null>(null);
  /** Whether the page's song was read from its file, now or kept: it can be listened to offline. */
  const fileHere = $derived(sheetShown !== null && sheetShown.song !== null);
  /** The person's own song published as this one, as last looked for: `copy` null when there is none. */
  let publishedCopy = $state.raw<{ readonly song: string; readonly copy: string | null } | null>(
    null
  );
  /**
   * The person's own song published as this one, on this device: then the song is theirs, and
   * Download and "Edit a copy" give way to "View in my songs", and Play, Practice and Approach open
   * it. Without it on this device the page is as for anyone, a Download being how they get it back.
   */
  const yours = $derived(
    song !== null && publishedCopy !== null && publishedCopy.song === song.id
      ? publishedCopy.copy
      : null
  );
  /**
   * Whether the App knows that the person has no copy of the song: their songs were looked at, both
   * for one Downloaded from it and for their own published as it.
   */
  const noCopyKnown = $derived(
    song !== null &&
      downloadRows.known &&
      have === null &&
      publishedCopy !== null &&
      publishedCopy.song === song.id &&
      publishedCopy.copy === null
  );
  /** Play needs the song's file, which cannot come now; the person's own song needs nothing. */
  const cannotPlay = $derived(yours === null && away !== null && !fileHere);

  onMount(() => {
    setPageVisited('librarySong');
    return () => {
      alive = false;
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
        if (waiting !== null) logger.warn(t('library_song:kept_score_own'), 8000);
        return;
      }
      void review.load(waiting);
    });
  });

  // The song's sheet, its file read once for the page; again while it is the one kept or failed.
  $effect(() => {
    const of = song;
    void sheetReads;
    void owner;
    if (of === null) return;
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
    if (next.kind === 'ready' && next.seen === undefined)
      void libraryKeeper.keepSong(asked.owner, next.page);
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
    if (sheet?.key === key && sheet.seen === null && !sheet.failed) return;
    const by = libraryKeeper.owner();
    let got: FileRead;
    try {
      got = await readFile(of);
    } catch {
      got = { ok: false, error: { code: 'NO_ANSWER' } };
    }
    if (!alive || song === null || listenKeyOf(song) !== key) return;
    sheet = got.ok
      ? {
          key,
          song: songOfFile(of, got.song),
          seen: got.seen === null ? null : { at: got.seen, owner: by },
          failed: false,
        }
      : { key, song: null, seen: null, failed: got.error !== null };
  }

  async function readMoreBy(author: string, of: string, asked: number) {
    const service = music.service;
    if (service === null) return;
    try {
      const got = await service.public.authors.get({
        id: author,
        limit: MORE_BY_SHOWN + 1,
      });
      if (!alive || asked !== request) return;
      moreBy = {
        request: asked,
        songs: got.ok
          ? got.value.songs.filter((other) => other.id !== of).slice(0, MORE_BY_SHOWN)
          : [],
      };
    } catch (error) {
      console.error("library: the author's songs were not read", error);
    }
  }

  async function readPublishedCopy(songId: string) {
    try {
      const copy = await publishedCopyOf(songId);
      if (!alive || song?.id !== songId) return;
      publishedCopy = { song: songId, copy };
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
    if ((await takeDown(service, taken)) !== 'gone' || !alive || id !== taken.id) return;
    await goto(resolve('/[account=account]/songs', { account: 'account' }), { replaceState: true });
  }

  /** Whether "More details" is open. */
  let detailsOpen = $state(false);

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
      page: songPageOf(of.id),
      song: async () => {
        const got = song !== null && song.id === of.id ? await readFile(of) : null;
        const read = got ?? (await publishedFileOf(of));
        if (!read.ok) throw new Error(`the file did not come: ${read.error?.code ?? 'no song'}`);
        return read.song;
      },
    };
  }

  async function publishedFileOf(of: LibrarySong): Promise<FileAnswer> {
    const service = music.service;
    if (service === null) throw new Error('the Song Library is off');
    return publishedSongFile(service, of);
  }

  const numbers = $derived({
    average: new Intl.NumberFormat(language(), {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    }),
    whole: new Intl.NumberFormat(language()),
    short: new Intl.NumberFormat(language(), { notation: 'compact', maximumFractionDigits: 1 }),
    date: new Intl.DateTimeFormat(language(), { dateStyle: 'medium' }),
  });
  const average = $derived(
    song !== null && song.reviews.count >= REVIEW_AVERAGE_MIN ? song.reviews.overall : null
  );
  const instruments = $derived(
    song === null ? '' : [...new Set(song.facts.instruments)].map(tInstrument).join(', ')
  );
  const libraryPath = resolve('/[library=library]', { library: 'library' });

  /** Practice and Approach, the Player's two modes for learning a song: both are practising. */
  const practices = $derived(
    song === null
      ? []
      : ([
          {
            mode: 'practice',
            word: t('library_song:practice'),
            label: t('library_song:practice_song', { song_name: song.title }),
          },
          {
            mode: 'approaching',
            word: t('library_song:approach'),
            label: t('library_song:approach_song', { song_name: song.title }),
          },
        ] satisfies readonly {
          mode: 'practice' | 'approaching';
          word: string;
          label: string;
        }[])
  );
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
  text={documentTitle(song?.title ?? t('library:title'))}
  description={t('library_song:page_description', { app: game.display.name })}
/>

{#snippet rows(list: readonly LibrarySong[], label: string)}
  <div class="song-rows" role="list" aria-label={label}>
    {#each list as one (one.id)}
      <div role="listitem">
        <LibrarySongRow
          song={one}
          game={appGame}
          downloaded={downloadRows.downloads.get(one.id) ?? null}
          downloading={downloadsUnderWay.has(one.id)}
          unavailable={away}
          onDownload={(chosen) => void downloadRows.download(chosen)}
          onOpen={(chosen) => void downloadRows.open(chosen)}
        />
      </div>
    {/each}
  </div>
{/snippet}

<div class="song-page">
  {#if shown.kind === 'ready' && song !== null}
    {@const view = shown.page}
    {@const named = authorName(song.author)}
    {@const otherGame = song.facts.game !== appGame}
    {#if away !== null}
      <div class="song-offline-line">
        <span class="song-offline-words" role="status">
          <IconWifi />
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
      {@const shared = song.title}
      <div class="song-published" role="status">
        <span
          >{page.state.justPublished.again
            ? t('publish:published_again_line')
            : t('publish:now_in_library')}</span
        >
        <AppButton style="min-width:unset" onclick={() => void shareSong(shared, page.url.href)}>
          {#snippet icon()}<IconShare />{/snippet}
          {t('library_song:share')}
        </AppButton>
      </div>
    {/if}
    <div class="song-layout">
      <div class="song-main">
        <header class="song-head">
          <div class="song-title-row" bind:this={titleRow}>
            <h1 class="song-title">{song.title}</h1>
            <FloatingDropdown
              Icon={FaEllipsisH}
              class="song-more"
              style="background-color:var(--primary)"
              tooltip={t('settings:more_options')}
            >
              <SongMenuRow
                text={t('library_song:share')}
                onclick={() => void shareSong(song.title, page.url.href)}
              >
                {#snippet icon()}<IconShare />{/snippet}
              </SongMenuRow>
              <!-- Nobody reports their own song. -->
              {#if !own}
                <SongMenuRow
                  disabled={away !== null}
                  text={away === null
                    ? t('library_song:report')
                    : `${t('library_song:report')} · ${away}`}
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
              <!-- The author's own: publishing it again, and taking it down. -->
              {#if own && yours !== null}
                {@const copy = yours}
                <SongMenuRow
                  text={t('publish:publish_again')}
                  onclick={() => void act('publish', () => openPublishPage(copy))}
                >
                  {#snippet icon()}<IconRotate />{/snippet}
                </SongMenuRow>
              {/if}
              {#if own}
                {@const taken = { id: song.id, title: song.title }}
                <SongMenuRow
                  disabled={away !== null}
                  text={away === null
                    ? t('publish:take_down')
                    : `${t('publish:take_down')} · ${away}`}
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
              href={authorPageOf(song.author.id)}
              aria-label={t('library_song:published_by', { name: named })}
            >
              <ProfilePicture
                picture={song.author.picture}
                name={song.author.displayName ?? song.author.handle}
                size="1.5rem"
              />
              {#if song.author.displayName !== null}
                <span class="song-author-name">{song.author.displayName}</span>
              {/if}
              <span class="song-author-handle">@{song.author.handle}</span>
            </AppLink>
          </div>
          <div class="song-facts">
            <FactPill>{t(`library:kind_${song.facts.kind}`)}</FactPill>
            <FactPill>
              <ComplexityMark level={song.facts.complexity} tooltip={false} />
              {t(`library:complexity_level.${COMPLEXITY_WORDS[song.facts.complexity]}`)}
            </FactPill>
            <FactPill>
              <span
                aria-label={t('library:length_of', {
                  time: songTime(song.facts.lengthMs / 1000, language()),
                })}
              >
                {songTime(song.facts.lengthMs / 1000, language())}
              </span>
            </FactPill>
            {#if instruments !== ''}
              <FactPill>{instruments}</FactPill>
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
          <div class="song-figures">
            <span
              class={{ 'song-no-average': average === null }}
              role="img"
              aria-label={average === null
                ? t('library:few_reviews')
                : t('library_song:average_stars', { average: numbers.average.format(average) })}
            >
              ★ {average === null ? '–' : numbers.average.format(average)}
            </span>
            <span>
              {t('library_song:reviews_count', {
                count: song.reviews.count,
                number: numbers.whole.format(song.reviews.count),
              })}
            </span>
            <span>
              {t('library:downloads', {
                count: shownCount(song.downloads),
                number: numbers.short.format(song.downloads),
              })}
            </span>
            <span
              >{t('library_song:published_on', {
                date: numbers.date.format(song.publishedAt),
              })}</span
            >
          </div>
        </header>

        <div class="song-actions">
          <div class="song-actions-start">
            <ListenButton
              song={requestOf(song)}
              labelled
              disabled={away !== null && !fileHere}
              tooltip={fileHere ? undefined : (away ?? undefined)}
            />
            <div class="song-play-cluster">
              <AppButton
                disabled={cannotPlay || pressing !== null}
                ariaLabel={cannotPlay
                  ? `${t('library_song:play_song', { song_name: song.title })}. ${away}`
                  : t('library_song:play_song', { song_name: song.title })}
                tooltip={cannotPlay ? (away ?? undefined) : undefined}
                onclick={() => {
                  const mine = yours;
                  void act('play', (still) =>
                    mine !== null
                      ? openInPlayer(mine)
                      : playPublished(song, () => readFile(song), still)
                  );
                }}
              >
                {#snippet icon()}
                  {#if pressing === 'play'}<IconSpinner class="listen-spinner" />{:else}<IconMusic
                    />{/if}
                {/snippet}
                {t('library_song:play')}
              </AppButton>
              {#each practices as practice (practice.mode)}
                {@const opens = yours ?? have}
                {@const takes = opens === null}
                <AppButton
                  class="song-practice"
                  disabled={(takes && away !== null) ||
                    pressing !== null ||
                    downloadsUnderWay.has(song.id)}
                  ariaLabel={takes
                    ? `${practice.label}. ${away ?? t('library_song:adds_to_your_songs')}`
                    : practice.label}
                  tooltip={takes ? (away ?? undefined) : undefined}
                  onclick={() =>
                    void act(practice.mode, async (still) => {
                      const service = music.service;
                      if (service === null) return;
                      await practise(service, song, practice.mode, opens, still);
                      await downloadRows.read();
                    })}
                >
                  {#snippet icon()}
                    {#if pressing === practice.mode}
                      <IconSpinner class="listen-spinner" />
                    {:else if practice.mode === 'practice'}
                      <IconCrosshairs />
                    {:else}
                      <IconCircle />
                    {/if}
                  {/snippet}
                  {practice.word}
                </AppButton>
              {/each}
            </div>
          </div>
          <div class="song-actions-end">
            {#if yours !== null}
              {@const copy = yours}
              <AppButton
                cssVar="accent"
                disabled={pressing !== null}
                onclick={() => void act('view', () => openInPlayer(copy))}
              >
                {#snippet icon()}<IconFolderOpen />{/snippet}
                {t('library_song:view_in_my_songs')}
              </AppButton>
            {:else}
              <AppButton
                disabled={(have === null && away !== null) ||
                  pressing !== null ||
                  downloadsUnderWay.has(song.id)}
                ariaLabel={have === null && away !== null
                  ? `${t('library_song:edit_copy_song', { song_name: song.title })}. ${away}`
                  : t('library_song:edit_copy_song', { song_name: song.title })}
                tooltip={have === null ? (away ?? undefined) : undefined}
                onclick={() =>
                  void act('edit', async (still) => {
                    const service = music.service;
                    if (service === null) return;
                    // With no answer from the service, the copy the person has, with no new one offered.
                    await editCopy(service, song, have, still, away === null);
                    await downloadRows.read();
                  })}
              >
                {#snippet icon()}
                  {#if pressing === 'edit'}<IconSpinner
                      class="listen-spinner"
                    />{:else}<IconPenToSquare />{/if}
                {/snippet}
                {t('library_song:edit_copy')}
              </AppButton>
              <AppButton
                cssVar="accent"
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
                  {#if downloadsUnderWay.has(song.id)}<IconSpinner
                      class="listen-spinner"
                    />{:else}<IconDownload />{/if}
                {/snippet}
                {have === null ? t('common:download') : t('library_song:download_again')}
              </AppButton>
            {/if}
          </div>
        </div>
        <!-- While the person has no copy, Practice and Approach take one first: said once, here, and
             only while it is known and they can be pressed to do it. -->
        {#if noCopyKnown && away === null && !downloadsUnderWay.has(song.id)}
          <p class="song-actions-note">{t('library_song:practice_downloads_first')}</p>
        {/if}

        {#if song.description !== null || song.categories.length > 0 || view.editedFrom !== null}
          <div class="song-about">
            {#if song.description !== null}
              <p class="song-description">{song.description}</p>
            {/if}
            {#if song.categories.length > 0}
              <div class="song-categories" aria-label={t('library:categories')}>
                {#each song.categories as category (category)}
                  {@const known = SONG_CATEGORIES.find((one) => one === category)}
                  <!-- The library of every game for a song of the other game, where it is; a
                       category the App does not know opens no list, so it is only its name. -->
                  {#if known !== undefined}
                    <AppLink
                      class="song-category"
                      href={`/library?${libraryAddress({ ...EMPTY_VIEW, allGames: otherGame, categories: [known] })}`}
                    >
                      <IconTag class="song-category-icon" aria-hidden="true" />
                      {t(`library:category.${known}`)}
                    </AppLink>
                  {:else}
                    <span class={['song-category', 'song-category-unknown']}>
                      <IconTag class="song-category-icon" aria-hidden="true" />
                      {category}
                    </span>
                  {/if}
                {/each}
              </div>
            {/if}
            {#if view.editedFrom !== null}
              {@const original = view.editedFrom}
              <div class="song-edited-from">
                <span>{t('library_song:edited_from')}</span>
                <AppLink class="song-link" href={songPageOf(original.id)}>{original.title}</AppLink>
                <span aria-hidden="true">·</span>
                <AppLink class="song-link" href={authorPageOf(original.author.id)}>
                  {authorName(original.author)}
                </AppLink>
              </div>
            {/if}
          </div>
        {/if}

        <!-- A slim line that opens the details in place. -->
        <div class="song-details">
          <button
            class="song-details-toggle"
            aria-expanded={detailsOpen}
            aria-controls="song-details-list"
            onclick={() => (detailsOpen = !detailsOpen)}
          >
            <IconChevronRight
              class={['song-details-chevron', { 'song-details-chevron-open': detailsOpen }]}
              aria-hidden="true"
            />
            {t('library_song:more_details')}
          </button>
          {#if detailsOpen}
            <dl class="song-details-list" id="song-details-list">
              <dt>{t('library_song:tempo')}</dt>
              <dd>
                {t('library_song:tempo_value', { bpm: numbers.whole.format(song.facts.bpm) })}
              </dd>
              <dt>{t('library_song:notes')}</dt>
              <dd>{numbers.whole.format(song.facts.noteCount)}</dd>
              <dt>{t('library_song:published')}</dt>
              <dd>{numbers.date.format(song.publishedAt)}</dd>
              {#if song.updatedAt.getTime() !== song.publishedAt.getTime()}
                <dt>{t('library_song:updated')}</dt>
                <dd>{numbers.date.format(song.updatedAt)}</dd>
              {/if}
            </dl>
          {/if}
        </div>
      </div>

      <div class="song-cards">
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
      </div>
      {#if view.remixes.count > 0}
        <section class="song-section song-made-from" aria-labelledby="song-made-from-title">
          <div class="song-section-head">
            <h2 id="song-made-from-title" class="song-section-title">
              {t('library_song:made_from_this')}
            </h2>
            {#if view.remixes.count > view.remixes.songs.length}
              <AppLink
                class="song-link"
                href={`/library?games=all&madeFrom=${encodeURIComponent(song.id)}`}
              >
                {t('library_song:show_all', { number: numbers.whole.format(view.remixes.count) })}
              </AppLink>
            {/if}
          </div>
          {@render rows(view.remixes.songs, t('library_song:made_from_this'))}
        </section>
      {/if}
      {#if sheetShown !== null}
        <div class="song-sheet-place">
          {#if sheetShown.song === null}
            <div class="song-sheet-none">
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
            <SongSheet song={sheetShown.song.song} />
          {/if}
        </div>
      {/if}
      {#if moreBy !== null && moreBy.request === request && moreBy.songs.length > 0}
        <section class="song-section song-more-by" aria-labelledby="song-more-by-title">
          <div class="song-section-head">
            <h2 id="song-more-by-title" class="song-section-title">
              {t('library_song:more_by', { name: named })}
            </h2>
          </div>
          {@render rows(moreBy.songs, t('library_song:more_by', { name: named }))}
        </section>
      {/if}
    </div>
  {:else}
    <PageHeading text={t('library:title')} />
    {#if shown.kind === 'loading'}
      <div aria-busy="true"><SongPlaceholder /></div>
    {:else}
      <div class="song-state" role="status">
        <div class="song-state-text">
          {#if shown.kind === 'not-found'}
            <div>{t('library_song:not_found')}</div>
            {#if haveAfterGone !== null}
              <div>{t('library_song:copy_still_yours')}</div>
            {/if}
          {:else if shown.kind === 'offline'}
            {t('library:offline')}
          {:else if shown.kind === 'limited'}
            {errorText(shown.error)}
          {:else}
            {t('library:no_answer')}
          {/if}
        </div>
        <div class="song-state-buttons">
          {#if shown.kind === 'not-found' && haveAfterGone !== null}
            {@const copy = haveAfterGone}
            <AppButton cssVar="accent" onclick={() => void openInPlayer(copy)}>
              {t('common:open')}
            </AppButton>
          {/if}
          {#if shown.kind === 'limited' || shown.kind === 'failed'}
            <AppButton onclick={() => (reads += 1)}>{t('library:try_again')}</AppButton>
          {/if}
          <AppButton onclick={() => void goto(libraryPath)}>
            {t('library_song:back_to_library')}
          </AppButton>
        </div>
      </div>
    {/if}
  {/if}
  <MiniPlayer />
</div>

<style>
  .song-page {
    display: flex;
    flex-direction: column;
    gap: 0.8rem;
    padding-bottom: 1rem;
  }

  .song-published {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.4rem 1rem;
    padding: 0.4rem 0.4rem 0.4rem 0.7rem;
    border-left: 0.25rem solid var(--accent);
    border-radius: 0.3rem;
    background-color: var(--primary);
    color: var(--primary-text);
  }

  .song-title-row :global(.song-take-down-icon) {
    color: var(--red);
  }

  .song-offline-line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    padding: 0.4rem 0.7rem;
    border-left: 0.25rem solid var(--orange);
    border-radius: 0.3rem;
    background-color: var(--primary);
    color: var(--primary-text);
    font-size: 0.9rem;
  }

  .song-offline-words {
    display: flex;
    flex: 1;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }

  /* When the page kept was seen, after the offline line, at its end. */
  .song-seen {
    margin-left: auto;
    opacity: 0.8;
  }

  /* One column: the song, its Reviews, what was made from it, its sheet, more by its author. */
  .song-layout {
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }

  .song-main {
    display: flex;
    flex-direction: column;
    gap: 0.8rem;
    min-width: 0;
  }

  .song-head {
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
    container: song-head / inline-size;
  }

  .song-title-row {
    display: flex;
    align-items: flex-start;
    gap: 0.6rem;
  }

  .song-title {
    flex: 1;
    min-width: 0;
    margin: 0;
    font-size: 1.6rem;
    line-height: 1.2;
    overflow-wrap: anywhere;
  }

  .song-title-row :global(.song-more) {
    flex-shrink: 0;
  }

  .song-title-row :global(.song-more .floating-dropdown-children) {
    min-width: 12rem;
  }

  .song-credit {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.3rem 0.9rem;
    font-size: 0.95rem;
  }

  .song-artist {
    opacity: 0.85;
  }

  .song-credit :global(.song-author) {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    min-width: 0;
    color: inherit;
    text-decoration: none;
  }

  .song-author-handle {
    opacity: 0.75;
  }

  .song-facts {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
  }

  .song-game-mark {
    display: inline-flex;
    position: relative;
  }

  .song-figures {
    display: flex;
    flex-wrap: wrap;
    gap: 0.2rem 0;
    font-size: 0.9rem;
  }

  .song-figures > span + span::before {
    content: '·';
    margin: 0 0.45rem;
  }

  .song-no-average {
    opacity: 0.7;
  }

  /* Where the title block is narrow the figures wrap: a gap between them, and no dot to start a
     line with. */
  @container song-head (max-width: 34rem) {
    .song-figures {
      gap: 0.1rem 0.8rem;
    }

    .song-figures > span + span::before {
      content: none;
    }
  }

  /* Two groups that wrap whole: trying the song (Listen, and Play, Practice and Approach as one
     cluster) on the left, keeping it (Edit a copy, Download) on the right, also once wrapped. */
  .song-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 0.8rem;
  }

  .song-actions-start,
  .song-actions-end {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
  }

  .song-actions-end {
    justify-content: flex-end;
    margin-left: auto;
  }

  /* The three ways to play in the Player, joined: one control of three parts, a line between. */
  /* Its parts share one height, also where a long word wraps one of them on a narrow screen. */
  .song-play-cluster {
    display: inline-flex;
    align-items: stretch;
    max-width: 100%;
  }

  .song-play-cluster :global(.app-button) {
    min-width: unset;
    height: auto;
    margin: 0;
    padding-right: 0.75rem;
    border-radius: 0;
  }

  .song-play-cluster :global(.app-button:first-child) {
    border-radius: 0.3rem 0 0 0.3rem;
  }

  .song-play-cluster :global(.app-button:last-child) {
    border-radius: 0 0.3rem 0.3rem 0;
  }

  .song-play-cluster :global(.app-button + .app-button) {
    border-left: solid 1px var(--primary-layer-20);
  }

  .song-actions-note {
    margin: -0.3rem 0 0;
    font-size: 0.8rem;
    opacity: 0.75;
  }

  .song-about {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    padding-top: 0.7rem;
    border-top: solid 1px var(--secondary);
  }

  .song-description {
    margin: 0;
    white-space: pre-line;
    overflow-wrap: anywhere;
  }

  .song-categories {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
  }

  /* Links to the library filtered by each: outlined, unlike the facts' filled pills. */
  .song-categories :global(.song-category) {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    min-height: 1.9rem;
    padding: 0.15rem 0.75rem;
    border: solid 0.1rem var(--secondary);
    border-radius: 3rem;
    color: var(--background-text);
    font-size: 0.85rem;
    text-decoration: none;
  }

  /* A category the App does not know: its name, which opens nothing. */
  .song-category-unknown {
    border-style: dashed;
  }

  .song-categories :global(.song-category-icon) {
    font-size: 0.75em;
    opacity: 0.8;
  }

  .song-details {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.4rem;
  }

  .song-details-toggle {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    min-height: 2rem;
    padding: 0.2rem 0.7rem 0.2rem 0.5rem;
    border: none;
    border-radius: 0.3rem;
    background-color: var(--primary-darken-10);
    color: var(--primary-text);
    font-size: 0.85rem;
    cursor: pointer;
  }

  .song-details-toggle :global(.song-details-chevron) {
    font-size: 0.7rem;
    transition: transform 0.15s;
  }

  .song-details-toggle :global(.song-details-chevron-open) {
    transform: rotate(90deg);
  }

  .song-details-toggle:focus-visible {
    outline: solid 2px var(--accent);
    outline-offset: 2px;
  }

  .song-edited-from {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.4rem;
    font-size: 0.95rem;
  }

  .song-page :global(.song-link) {
    color: inherit;
    text-decoration: underline;
    text-underline-offset: 0.15em;
  }

  .song-page :global(.song-category:focus-visible),
  .song-page :global(.song-link:focus-visible),
  .song-credit :global(.song-author:focus-visible) {
    outline: solid 2px var(--accent);
    outline-offset: 2px;
    border-radius: 0.2rem;
  }

  @media (hover: hover) {
    .song-categories :global(a.song-category:hover) {
      border-color: var(--accent);
    }

    .song-details-toggle:hover {
      filter: brightness(1.1);
    }

    .song-credit :global(.song-author:hover) {
      text-decoration: underline;
      text-underline-offset: 0.15em;
    }
  }

  .song-details-list {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 0.3rem 1rem;
    margin: 0;
    padding: 0.5rem 0.7rem;
    border-radius: 0.3rem;
    background-color: var(--primary-darken-10);
    color: var(--primary-text);
    font-size: 0.9rem;
  }

  .song-details-list dd {
    margin: 0;
    font-variant-numeric: tabular-nums;
  }

  .song-sheet-none {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    font-size: 0.9rem;
  }

  /* When the file kept, shown for the sheet, was read. */
  .song-sheet-seen {
    margin-bottom: 0.4rem;
    font-size: 0.9rem;
    opacity: 0.8;
  }

  /* Reviews and "Your review" side by side when there is room for both. */
  .song-cards {
    display: flex;
    flex-wrap: wrap;
    gap: 0.8rem;
  }

  .song-cards > :global(.song-card) {
    flex: 1 1 16rem;
  }

  :global(.song-card) {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    min-width: 0;
    padding: 0.8rem;
    border: solid 2px var(--secondary);
    border-radius: 0.5rem;
  }

  :global(.song-card-title),
  :global(.song-section-title) {
    margin: 0;
    font-size: 1.15rem;
  }

  .song-section {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }

  .song-section-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.3rem 1rem;
  }

  .song-rows {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }

  .song-rows > div {
    display: flex;
    min-width: 0;
  }

  .song-state {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.6rem 1rem;
    padding: 0.8rem;
    border: solid 2px var(--secondary);
    border-radius: 0.5rem;
  }

  .song-state-text {
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
  }

  .song-state-buttons {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 0.5rem;
    margin-left: auto;
  }

  /* A desktop: the song and its sheet on the left, its Reviews on the right, and the lists of
     songs, which need the width of a row, across both. */
  @media screen and (min-width: 1000px) {
    .song-layout {
      display: grid;
      grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
      grid-template-areas:
        'main cards'
        'sheet cards'
        'made made'
        'more more';
      grid-template-rows: auto 1fr;
      align-items: start;
      gap: 1rem 1.4rem;
    }

    .song-main {
      grid-area: main;
    }

    .song-cards {
      grid-area: cards;
    }

    .song-sheet-place {
      grid-area: sheet;
    }

    .song-made-from {
      grid-area: made;
    }

    .song-more-by {
      grid-area: more;
    }

    .song-cards {
      flex-direction: column;
    }

    .song-cards > :global(.song-card) {
      flex: none;
    }
  }

  /* A phone held sideways: height runs out first, so the title block is tighter. */
  @media screen and (max-height: 500px) {
    .song-title {
      font-size: 1.35rem;
    }

    .song-head {
      gap: 0.3rem;
    }
  }
</style>
