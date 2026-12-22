<svelte:options css="injected" />

<script lang="ts">
  /**
   * The Song Library's page (the interface study, 3.4 and 3.14; the owner's choices 6, 7 and 14,
   * and the additions A3 and A4; its look is the redesign in HANDOFF.md, 8.1). Its header offers
   * "Publish a song", and beside it, to someone signed in, "Your published songs"
   * (/account/published); under it, the search and the Filters button, whose panel floats over the
   * songs (LibraryFilters) and holds the order too. The search, the order and the filters are in
   * the page and in its address. With none of them, the page shows two sections: "Best rated", the
   * first songs of the library's own order, as many as two rows of cards hold (three on a phone
   * held upright), and "Newest", the first page of the newest songs without those; each has "See
   * all", which shows that order as one list, with a way back to the two sections on its heading
   * (as has the newest order however it was chosen, while nothing else narrows the songs). With
   * any of them, it is that one list of results, paged by 30 with "Show more". A song can be listened to here and Downloaded, and the mini
   * player at the foot holds the song being listened to. Loaded only while the music switch is on
   * (MusicOnly, in src/routes/[library=library]).
   */
  import { onMount, tick, untrack } from 'svelte';
  import { SvelteMap } from 'svelte/reactivity';
  import { goto } from '$app/navigation';
  import { replaceUnderSurfaces } from '$cmp/shell/closesOnBack.svelte';
  import { page } from '$app/state';
  import { resolve } from '$app/paths';
  import { game } from '$game';
  import { MediaQuery } from 'svelte/reactivity';
  import IconBookOpen from '~icons/fa6-solid/book-open';
  import IconSearch from '~icons/lucide/search';
  import IconUserSearch from '~icons/lucide/user-round-search';
  import IconXmark from '~icons/lucide/x';
  import IconFilter from '~icons/lucide/funnel';
  import IconGlobe from '~icons/lucide/globe';
  import IconChart from '~icons/lucide/chart-no-axes-column';
  import IconChevronLeft from '~icons/lucide/chevron-left';
  import IconDownload from '~icons/lucide/arrow-down-to-line';
  import IconCheck from '~icons/lucide/check';
  import IconSpinner from '~icons/fa6-solid/spinner';
  import IconWifi from '~icons/fa6-solid/wifi';
  import IconTriangleExclamation from '~icons/fa6-solid/triangle-exclamation';
  import AppButton from '../../inputs/AppButton.svelte';
  import AppLink from '../../AppLink.svelte';
  import Chip from '../../inputs/Chip.svelte';
  import Tooltip from '../../utility/Tooltip.svelte';
  import { hasTooltip } from '../../utility/tooltip';
  import { MINI_PLAYER_TOOLTIP, miniPlayerParts } from '../miniPlayerParts.svelte';
  import LibraryFilters, { chosenChipsOf } from './LibraryFilters.svelte';
  import LibraryPlaceholder from './LibraryPlaceholder.svelte';
  import LibraryEarlier from './LibraryEarlier.svelte';
  import SongCard from './SongCard.svelte';
  import ReaderCheck from './ReaderCheck.svelte';
  import SectionHeading from './SectionHeading.svelte';
  import HandleMarks, { searchesByHandle } from './HandleMarks.svelte';
  import { listenKeyOf } from './LibrarySongRow.svelte';
  import { logger } from '$stores/LoggerStore.svelte';
  import { songsStore } from '$stores/SongsStore.svelte';
  import { setPageVisited } from '$stores/PageVisitStore.svelte';
  import {
    LIBRARY_SEARCH_MAX,
    handleSearchOf,
    type Game,
    type LibraryPage as LibraryPageData,
    type LibrarySong,
    type MusicError,
  } from '$lib/music/contract';
  import { musicGameOf } from '$lib/music/accountView';
  import { APP_NAMES, messageOf, musicText } from '$lib/music/messages';
  import { music } from '$lib/music/switch.svelte';
  import { accountStore } from '$stores/AccountStore.svelte';
  import { downloadsUnderWay } from '$lib/music/library/download';
  import { RowDownloads } from '$lib/music/library/rowDownloads.svelte';
  import { READS_FILE_MARK } from '$lib/music/library/readsFile';
  import { libraryKeeper, type Owner } from '$lib/music/library/kept';
  import { keepOnceKnown } from '$lib/music/library/keepOnceKnown.svelte';
  import { EarlierLists, earlierFor } from '$lib/music/library/earlierLists.svelte';
  import { cachedLibraryView, rememberLibraryView } from '$lib/music/library/libraryCache';
  import { authorRoute } from '$lib/music/library/addresses';
  import {
    emptyListKey,
    filtersChosen,
    libraryAddress,
    narrowed,
    queryOf,
    readLibraryAddress,
    readSearch,
    SEARCH_WORD_MIN,
    searchTooShort,
    viewKey,
    withoutFilters,
    type LibraryView,
  } from '$lib/music/library/view';
  import { language, t } from '$i18n/binding.svelte';
  import { tabChosen } from '$lib/telemetry/surfaces';
  import { countFilterChange, SearchCount } from '$lib/music/library/libraryEvents';

  /** How long the search waits after the last key before it runs. */
  const SEARCH_WAIT_MS = 400;
  /** A list longer than this drops the blur behind its cards, which costs one filter a card. */
  const BLURRED_MAX = 12;
  /** The cards' least width and the gap between them, in rem, as the grid below lays them out. */
  const CARD_MIN_REM = 18.75;
  const CARD_GAP_REM = 0.75;

  type Listed =
    | {
        readonly kind: 'ready';
        readonly songs: readonly LibrarySong[];
        readonly next: string | null;
      }
    | { readonly kind: 'limited'; readonly error: MusicError }
    /** 'no-answer': the service gave none, whether or not the browser says it is offline (A9). */
    | { readonly kind: 'no-answer' | 'failed' };
  type Shown = Listed | { readonly kind: 'loading' };

  const appGame = musicGameOf(game.id);
  const counts = $derived(new Intl.NumberFormat(language()));

  /**
   * The view the server rendered (the route's load), named by its key: its first page and, while
   * the sections show, the newest songs. Shown until reads in the browser answer, and taken as the
   * answers to the first ones (readFirst, readNewest), so that the browser does not read again what
   * the page arrived with.
   */
  let {
    initial = null,
  }: {
    initial?: {
      readonly key: string;
      readonly first: LibraryPageData;
      readonly newest: LibraryPageData | null;
    } | null;
  } = $props();
  let firstTaken = false;
  let newestTaken = false;
  /** Each search answered, counted once per new text (library.search). */
  const searches = new SearchCount();

  /** The view in the address, as it was read last. */
  const address = $derived(readLibraryAddress(page.url.searchParams));
  /**
   * The view last asked for while its address is not in place yet: what the page shows, and what
   * the next change is built from, so that quick changes one after another all count.
   */
  let wanted = $state.raw<LibraryView | null>(null);
  const view = $derived(wanted ?? address);
  const key = $derived(viewKey(view));
  const chosen = $derived(filtersChosen(view));
  /** The addresses this page asked for that have not arrived yet, oldest first. */
  let pending: string[] = [];

  /** Raised to read the first page again: "Try again", back online, a cursor no longer valid. */
  let reads = $state(0);
  let requests = 0;
  /**
   * The number of the newest request of a first page: each has its own, so that an answer to an
   * older one, even for the same view, is never shown.
   */
  const request = $derived.by(() => {
    void key;
    void reads;
    void music.service;
    return ++requests;
  });
  /** The answer to a first-page request, and the pages "Show more" added to it. */
  let answer = $state.raw<{
    readonly request: number;
    readonly view: LibraryView;
    readonly listed: Listed;
  } | null>(null);
  const seed = $derived(initial !== null && initial.key === key ? initial : cachedLibraryView(key));
  /** True while a newer view's request is in flight and the previous answer stays on screen. */
  const fetching = $derived(answer !== null && answer.request !== request);
  const shown: Shown = $derived(
    answer !== null
      ? answer.listed
      : seed !== null
        ? { kind: 'ready', songs: seed.first.songs, next: seed.first.next }
        : { kind: 'loading' }
  );
  const shownView = $derived(answer !== null ? answer.view : view);
  const shownKey = $derived(viewKey(shownView));
  /** A "Show more" under way, or failed, for the first page it continues. */
  let more = $state.raw<{ readonly request: number; readonly failed: boolean } | null>(null);
  const moreLoading = $derived(more !== null && more.request === request && !more.failed);

  /**
   * The view whose "See all" of Best rated was pressed: it shows as one list, until the view
   * changes. Not in the address, as the order it shows is the library's own.
   */
  let allOf = $state<string | null>(null);
  /** Whether the requested view shows its two sections (drives reading Newest). */
  const sections = $derived(!narrowed(view) && view.order === 'best' && allOf !== key);
  /** Whether the currently displayed answer is in the two-section layout. */
  const shownSections = $derived(
    !narrowed(shownView) && shownView.order === 'best' && allOf !== shownKey
  );
  /**
   * Whether the one list is one of the two sections shown whole: Best rated's, or only the newest
   * order. Its heading then has the way back to the sections.
   */
  const shownSectionWhole = $derived(
    allOf === shownKey || (!narrowed(shownView) && shownView.order === 'newest')
  );
  /** Set by the way back from the newest order's list, until the sections it goes back to come. */
  let focusNewest = false;
  /** Set by "See all" of Newest, until the Results list replaces the two sections. */
  let focusResults = false;
  /** The newest songs, read beside the first page of the view while the sections show. */
  let newest = $state.raw<{ readonly request: number; readonly listed: Listed } | null>(null);
  const newestShown: Shown = $derived(
    newest !== null
      ? newest.listed
      : seed?.newest != null
        ? { kind: 'ready', songs: seed.newest.songs, next: seed.newest.next }
        : { kind: 'loading' }
  );
  /** How wide the list is, measured: Best rated shows as many cards as two of its rows hold. */
  let listWidth = $state(0);
  const columns = $derived.by(() => {
    if (listWidth <= 0 || typeof document === 'undefined') return 3;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    return Math.max(
      1,
      Math.floor((listWidth + CARD_GAP_REM * rem) / ((CARD_MIN_REM + CARD_GAP_REM) * rem))
    );
  });
  /** Two rows of cards; three cards where they stand one under another. */
  const bestCount = $derived(columns === 1 ? 3 : columns * 2);
  const best = $derived(shown.kind === 'ready' ? shown.songs.slice(0, bestCount) : []);
  const newestSongs = $derived.by(() => {
    if (newestShown.kind !== 'ready') return [];
    const above = new Set(best.map((song) => song.id));
    return newestShown.songs.filter((song) => !above.has(song.id));
  });
  /** A phone: the search's shorter words. */
  const phone = new MediaQuery('max-width: 920px', false);
  let resultsHead = $state<HTMLDivElement | null>(null);

  /** Every song this page listed, by its listen's key: what the mini player offers for it. */
  const seen = new SvelteMap<string, LibrarySong>();
  /** The rows' Download and Open, and the person's songs Downloaded from each Published Song. */
  const rows = new RowDownloads(() => alive);

  /** Whether there is a connection, as the browser last said: not only what the page shows. */
  // On the server (Node's and the Worker's navigator have no onLine) it is online.
  let online = $state(typeof navigator === 'undefined' || navigator.onLine !== false);

  /** Whether the filters' panel is open: folded at the start in every window, so the songs show first. */
  let open = $state(false);
  let filtersButton = $state<HTMLButtonElement | null>(null);
  let list = $state<HTMLDivElement | null>(null);
  let chosenLine = $state<HTMLDivElement | null>(null);

  /** What is typed in the search while it is the person's: dropped when the address changes from outside. */
  let draft = $state<string | null>(null);
  const typed = $derived(draft ?? view.search);
  const waiting = $derived(readSearch(typed) !== view.search || fetching);
  let searchTimer: ReturnType<typeof setTimeout> | null = null;

  /** Something typed with no word long enough to search: nothing is searched, and the page says so. */
  const tooShort = $derived(searchTooShort(typed));
  /** The words of a list with no songs. */
  const emptyKey = $derived(emptyListKey(shownView));
  /**
   * What the words say: the songs shown, or that none are, for one status that stays in the page.
   * The two sections show some of the first page and the newest songs besides: those are counted.
   */
  const status = $derived(
    tooShort
      ? t('library:search_too_short', { count: SEARCH_WORD_MIN })
      : waiting || shown.kind !== 'ready'
        ? ''
        : shown.songs.length > 0
          ? t('library:shown_count', {
              number: counts.format(
                shownSections ? best.length + newestSongs.length : shown.songs.length
              ),
            })
          : t(emptyKey, { app: APP_NAMES[appGame ?? 'genshin'] })
  );

  /** The lists kept, shown under the line that says the service gave no answer (LibraryEarlier). */
  const earlier = new EarlierLists();
  const kept = $derived(earlier.of(libraryKeeper.owner(), request));
  const keptShown = $derived(earlierFor(kept, key).shown);

  /**
   * What the panel says of the songs that match, as far as the service tells: it answers no total,
   * so it is how many of them are shown, "or more" while it has more of them to give; while they
   * load, that they do; with no answer, that it is not known, or how many songs seen earlier show.
   */
  const matching = $derived(
    shown.kind === 'loading' || fetching
      ? t('library:matching_loading')
      : shown.kind === 'ready'
        ? shown.songs.length === 0
          ? t('library:no_results')
          : t(shown.next === null ? 'library:matching' : 'library:matching_more', {
              number: counts.format(shown.songs.length),
            })
        : shown.kind === 'no-answer' && keptShown !== null && keptShown.songs.length > 0
          ? t('library:matching_kept', { number: counts.format(keptShown.songs.length) })
          : t('library:matching_unknown')
  );

  let alive = true;
  /** What waits to be kept until who is signed in is known (keepOnceKnown): given up as the page closes. */
  const waitingToKeep: (() => void)[] = [];
  function keepList(owner: Owner | undefined, view: string, songs: readonly LibrarySong[]) {
    const waiting = keepOnceKnown(
      libraryKeeper,
      owner,
      (by) => void libraryKeeper.keepList(by, view, songs)
    );
    if (waiting !== null) waitingToKeep.push(waiting);
  }

  onMount(() => {
    setPageVisited('library');
    return () => {
      alive = false;
      dropTyping();
      for (const stop of waitingToKeep.splice(0)) stop();
    };
  });

  // The address as it arrives: one this page asked for lets the view rest on it; any other came
  // from outside (Back, a link), and what was asked or typed and is still waiting gives way to it.
  $effect(() => {
    const arrived = viewKey(readLibraryAddress(page.url.searchParams));
    untrack(() => {
      const at = pending.indexOf(arrived);
      if (at >= 0) {
        pending = pending.slice(at + 1);
        if (pending.length === 0) wanted = null;
        return;
      }
      pending = [];
      wanted = null;
      allOf = null;
      dropTyping();
    });
  });

  // The first page of the view, asked again with each new request, for who is signed in as it is
  // asked: what it shows is kept for them (A9).
  $effect(() => {
    const asked = {
      request,
      view: untrack(() => view),
      service: untrack(() => music.service),
      owner: untrack(() => libraryKeeper.owner()),
    };
    untrack(() => void readFirst(asked));
  });

  // The newest songs, for the sections, once with each request of the first page while they show.
  $effect(() => {
    if (!sections || untrack(() => newest?.request) === request) return;
    const asked = {
      request,
      view: untrack(() => view),
      service: untrack(() => music.service),
      owner: untrack(() => libraryKeeper.owner()),
    };
    untrack(() => void readNewest(asked));
  });

  // With no answer, the lists kept, read for who is signed in at this request: again for each
  // person signed in, so that what another saw is never shown.
  $effect(() => {
    if (shown.kind !== 'no-answer') return;
    const asked = { owner: libraryKeeper.owner(), request };
    return untrack(() => earlier.read(asked.owner, asked.request));
  });

  // "See all" of Newest fetches a view of its own while keeping the sections on screen: once the
  // Results list replaces them, move focus to its heading unless the person moved it elsewhere.
  $effect(() => {
    if (shown.kind === 'loading' || fetching || !focusResults) return;
    focusResults = false;
    if (shownSections || resultsHead === null) return;
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    resultsHead.focus();
  });

  // Back from the newest order's list, the focus, lost with the way back, goes to Newest's "See
  // all" once the sections have come (Best rated's when Newest has none to show), unless the
  // person has put it somewhere since.
  $effect(() => {
    if (shown.kind === 'loading' || fetching || !focusNewest) return;
    focusNewest = false;
    if (!shownSections || list === null) return;
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    (
      list.querySelector<HTMLElement>('[aria-labelledby="library-newest"] .section-heading-more') ??
      list.querySelector<HTMLElement>('.section-heading-more')
    )?.focus();
  });

  // Which songs the person has from the library, read again whenever their songs change.
  $effect(() => {
    void songsStore.songs.map((song) => song.id).join();
    untrack(() => void rows.read());
  });

  type Asked = {
    request: number;
    view: LibraryView;
    service: typeof music.service;
    owner: Owner | undefined;
  };

  /** The first page of `of`, as the page shows it. */
  async function firstPage(
    service: NonNullable<typeof music.service>,
    of: LibraryView,
    appGame: Game
  ): Promise<Listed> {
    try {
      const got = await service.public.songs.list(queryOf(of, appGame));
      if (!got.ok) return failureOf(got.error);
      if (alive) remember(got.value.songs);
      return { kind: 'ready', songs: got.value.songs, next: got.value.next };
    } catch (error) {
      console.error('library: the songs were not read', error);
      return { kind: 'no-answer' };
    }
  }

  async function readFirst(asked: Asked) {
    if (asked.service === null || appGame === null) return;
    if (!firstTaken && initial !== null && initial.key === viewKey(asked.view)) {
      firstTaken = true;
      remember(initial.first.songs);
      rememberLibraryView(initial);
      answer = {
        request: asked.request,
        view: asked.view,
        listed: { kind: 'ready', songs: initial.first.songs, next: initial.first.next },
      };
      searches.answered(asked.view.search, initial.first.songs.length);
      keepList(asked.owner, initial.key, initial.first.songs);
      return;
    }
    const listed = await firstPage(asked.service, asked.view, appGame);
    // Only the newest request's answer is shown, and none once the page is left.
    if (!alive || asked.request !== request) return;
    answer = { request: asked.request, view: asked.view, listed };
    if (listed.kind === 'ready') {
      searches.answered(asked.view.search, listed.songs.length);
      const listKey = viewKey(asked.view);
      keepList(asked.owner, listKey, listed.songs);
      const newestData =
        newest !== null && newest.request === asked.request && newest.listed.kind === 'ready'
          ? { songs: newest.listed.songs, next: newest.listed.next }
          : null;
      rememberLibraryView({
        key: listKey,
        first: { songs: listed.songs, next: listed.next },
        newest: newestData,
      });
    }
  }

  /** The Newest section's songs: the first page of the view in the newest order, kept as that list. */
  async function readNewest(asked: Asked) {
    if (asked.service === null || appGame === null) return;
    const of: LibraryView = { ...asked.view, order: 'newest' };
    const kept = initial?.newest ?? null;
    if (!newestTaken && kept !== null && initial?.key === viewKey(asked.view)) {
      newestTaken = true;
      remember(kept.songs);
      newest = {
        request: asked.request,
        listed: { kind: 'ready', songs: kept.songs, next: kept.next },
      };
      keepList(asked.owner, viewKey(of), kept.songs);
      return;
    }
    const listed = await firstPage(asked.service, of, appGame);
    if (!alive || asked.request !== request) return;
    newest = { request: asked.request, listed };
    if (listed.kind === 'ready') {
      keepList(asked.owner, viewKey(of), listed.songs);
      if (answer !== null && answer.request === asked.request && answer.listed.kind === 'ready') {
        rememberLibraryView({
          key: viewKey(asked.view),
          first: { songs: answer.listed.songs, next: answer.listed.next },
          newest: { songs: listed.songs, next: listed.next },
        });
      }
    }
  }

  /** "See all" of a section: the one list of its order, with the focus on its heading. */
  async function seeAll(order: LibraryView['order']) {
    tabChosen('library', `all-${order}`);
    if (order === view.order) {
      allOf = key;
      await tick();
      resultsHead?.focus();
      return;
    }
    show({ ...view, order });
    focusResults = true;
  }

  /**
   * Back from a section's whole list to the two sections, with the focus on the "See all" that
   * left them. Best rated's list is the answer the sections show, so its "See all" is there at
   * once; the newest order is a view of its own, so the focus waits for its answer (focusNewest).
   */
  async function backToSections() {
    tabChosen('library', 'sections');
    if (allOf === key) {
      allOf = null;
      await tick();
      list?.querySelector<HTMLElement>('.section-heading-more')?.focus();
      return;
    }
    show({ ...view, order: 'best' });
    focusNewest = true;
  }

  async function showMore() {
    const service = music.service;
    if (service === null || appGame === null || fetching || shown.kind !== 'ready' || moreLoading)
      return;
    if (shown.next === null) return;
    const asked = {
      request,
      view: shownView,
      listed: shown,
      viewKey: key,
      owner: libraryKeeper.owner(),
    };
    const query = queryOf(shownView, appGame, shown.next);
    more = { request: asked.request, failed: false };
    // It belongs to the first page it continues: dropped once another is asked or the page is left.
    const still = () => alive && asked.request === request && answer?.listed === asked.listed;
    let got: Awaited<ReturnType<typeof service.public.songs.list>>;
    try {
      got = await service.public.songs.list(query);
    } catch (error) {
      console.error('library: more songs were not read', error);
      got = { ok: false, error: { code: 'NO_ANSWER' } };
    }
    if (!still()) return;
    if (!got.ok) {
      // The order moved on under the cursor: the list is read again from its start.
      if (got.error.code === 'CURSOR_NOT_VALID') {
        more = null;
        reads += 1;
        return;
      }
      more = { request: asked.request, failed: true };
      logger.error(t('toast:songs_not_loaded'), errorText(got.error));
      await tick();
      list?.querySelector<HTMLElement>('.library-more button')?.focus();
      return;
    }
    remember(got.value.songs);
    const known = new Set(asked.listed.songs.map((song) => song.id));
    const added = got.value.songs.filter((song) => !known.has(song.id));
    const songs = [...asked.listed.songs, ...added];
    answer = {
      request: asked.request,
      view: asked.view,
      listed: { kind: 'ready', songs, next: got.value.next },
    };
    keepList(asked.owner, asked.viewKey, songs);
    more = null;
    // The button that had the focus is gone: it goes to the first song added, or to the button.
    await tick();
    const first = added.at(0);
    const row =
      first === undefined
        ? null
        : list?.querySelector(`[data-library-song="${CSS.escape(first.id)}"]`);
    (
      row?.querySelector<HTMLElement>('.song-card-title') ??
      list?.querySelector<HTMLElement>('.library-more button')
    )?.focus();
  }

  function remember(songs: readonly LibrarySong[]) {
    for (const song of songs) seen.set(listenKeyOf(song), song);
  }

  function failureOf(error: MusicError): Listed {
    if (error.code === 'RATE_LIMITED') return { kind: 'limited', error };
    if (error.code === 'NO_ANSWER') return { kind: 'no-answer' };
    return { kind: 'failed' };
  }

  function errorText(error: MusicError): string {
    const message = messageOf(error);
    return message === null ? t('library:no_answer') : musicText(message);
  }

  /**
   * Shows `next` in the place of the view: in the address, which Back restores. The address is
   * replaced rather than added to, so that Back leaves the page rather than undo each filter; it is
   * the page's own entry that is replaced, under the Filters panel's while it is open, so that a
   * filter chosen there leaves it open and is still the view once it closes (replaceUnderSurfaces).
   */
  function show(next: LibraryView) {
    focusResults = false;
    focusNewest = false;
    const query = libraryAddress(next).toString();
    const path = resolve('/[library=library]', { library: 'library' });
    if (query !== key) allOf = null;
    wanted = next;
    pending = [...pending, query];
    void replaceUnderSurfaces(query === '' ? path : `${path}?${query}`, { reset: false })
      .catch((error: unknown) => console.error('library: the view was not shown', error))
      .finally(() => {
        // A navigation that never arrived is waited for no more.
        if (
          !pending.includes(query) ||
          viewKey(readLibraryAddress(page.url.searchParams)) === query
        )
          return;
        pending = pending.filter((one) => one !== query);
        if (pending.length === 0) wanted = null;
      });
  }

  function dropTyping() {
    if (searchTimer !== null) clearTimeout(searchTimer);
    searchTimer = null;
    draft = null;
  }

  function type(text: string) {
    draft = text;
    if (searchTimer !== null) clearTimeout(searchTimer);
    searchTimer = setTimeout(search, SEARCH_WAIT_MS);
  }

  function search() {
    if (searchTimer !== null) clearTimeout(searchTimer);
    searchTimer = null;
    const next = readSearch(typed);
    if (next !== view.search) show({ ...view, search: next });
  }

  /** The handle Enter looks up (enter), while its answer is awaited. */
  let finding = $state<string | null>(null);

  /**
   * Enter in the search: a search that is one "@handle" alone (the Contract's handleSearchOf) opens
   * that author's page when the library has one, and otherwise stays the search for their songs,
   * which runs now as any other search does.
   */
  async function enter() {
    search();
    const handle = handleSearchOf(readSearch(typed));
    const service = music.service;
    if (handle === null || service === null || finding !== null) return;
    finding = handle;
    try {
      const got = await service.public.authors.find({ handle });
      // Left alone when the page closed or the search changed meanwhile.
      if (!alive || !got.ok || handleSearchOf(readSearch(typed)) !== handle) return;
      await goto(
        resolve(
          '/[library=library]/author/[id]/[[slug]]',
          authorRoute(got.value.id, got.value.handle)
        )
      );
    } catch (error) {
      console.error('library: the author was not looked up', error);
    } finally {
      finding = null;
    }
  }

  function clearSearch() {
    dropTyping();
    if (view.search !== '') show({ ...view, search: '' });
  }

  /** Shows `next`, a change of the order or filters the person made, and counts it. */
  function changeFilters(next: LibraryView) {
    countFilterChange(view, next);
    show(next);
  }

  /** Changes the filters from a control that the change takes away: the focus goes to Filters. */
  async function showFromGone(next: LibraryView) {
    changeFilters(next);
    await tick();
    filtersButton?.focus();
  }

  /** Takes away the chosen chip at `index`: the focus goes to the chip after it, or before it. */
  async function removeChip(index: number, next: LibraryView) {
    changeFilters(next);
    await tick();
    const chips = chosenLine?.querySelectorAll<HTMLElement>('.library-chosen-chips .chip');
    (chips?.item(index) ?? chips?.item(index - 1) ?? filtersButton)?.focus();
  }

  /** The chosen filters, a chip for each group that has any, each taking its group away. */
  const chosenChips = $derived(chosenChipsOf(view));

  // The library layout's mini player shows this page's buttons for the song while it is open.
  miniPlayerParts.offerActions(() => miniActions);
</script>

<svelte:window
  ononline={() => {
    online = true;
    // Back online, a list that did not come is asked again; one held back for a time is not.
    if (shown.kind !== 'ready' && shown.kind !== 'limited') reads += 1;
  }}
  onoffline={() => (online = false)}
/>

{#snippet cardList(songs: readonly LibrarySong[], labelledBy: string)}
  <ul class="library-cards" aria-labelledby={labelledBy}>
    {#each songs as song (song.id)}
      <li>
        <SongCard
          {song}
          game={appGame ?? 'genshin'}
          downloaded={rows.downloads.get(song.id) ?? null}
          downloading={downloadsUnderWay.has(song.id)}
          blur={songs.length <= BLURRED_MAX}
          onDownload={(chosenSong) => void rows.download(chosenSong)}
          onOpen={(chosenSong) => void rows.open(chosenSong)}
        />
      </li>
    {/each}
  </ul>
{/snippet}

{#snippet keptRow(song: LibrarySong)}
  <SongCard
    {song}
    game={appGame ?? 'genshin'}
    downloaded={rows.downloads.get(song.id) ?? null}
    downloading={downloadsUnderWay.has(song.id)}
    unavailable={online ? t('library:no_answer') : t('library_song:offline')}
    blur={false}
    onDownload={(chosenSong) => void rows.download(chosenSong)}
    onOpen={(chosenSong) => void rows.open(chosenSong)}
  />
{/snippet}

{#snippet miniActions(listenKey: string)}
  {@const song = seen.get(listenKey)}
  {#if song !== undefined}
    {@const has = rows.downloads.get(song.id) ?? null}
    <button
      type="button"
      class={['library-mini-button', hasTooltip(true), { 'library-mini-has': has !== null }]}
      {...READS_FILE_MARK}
      aria-label={has !== null
        ? t('library:open_in_player', { song_name: song.title })
        : downloadsUnderWay.has(song.id)
          ? t('library:downloading', { song_name: song.title })
          : t('library:download_song', { song_name: song.title })}
      aria-busy={downloadsUnderWay.has(song.id)}
      onclick={() => void (has !== null ? rows.open(song) : rows.download(song))}
    >
      {#if has !== null}
        <IconCheck />
      {:else if downloadsUnderWay.has(song.id)}
        <IconSpinner class="listen-spinner" />
      {:else}
        <IconDownload />
      {/if}
      <Tooltip position="top" style={MINI_PLAYER_TOOLTIP}>
        {has !== null ? t('library:in_your_songs') : t('common:download')}
      </Tooltip>
    </button>
  {/if}
{/snippet}

{#snippet madeFromLine()}
  <!-- Not one of the groups below, so it shows here too, as the one chip to take away. -->
  <div class="library-chosen-chips">
    <Chip
      removable
      ariaLabel={t('library:remove_filter', {
        filter: t('library_song:made_from_filter'),
      })}
      onclick={() => void showFromGone({ ...view, madeFrom: '' })}
    >
      {t('library_song:made_from_filter')}
    </Chip>
  </div>
{/snippet}

{#snippet backAside()}
  <button type="button" class="library-back" onclick={() => void backToSections()}>
    <IconChevronLeft aria-hidden="true" />{t('library:best_and_newest')}
  </button>
{/snippet}

{#snippet tryAgain()}
  <AppButton onclick={() => (reads += 1)}>{t('library:try_again')}</AppButton>
{/snippet}

{#snippet emptyState()}
  {@const noMatch = emptyKey === 'library:no_results'}
  <div class="library-state">
    <div class="library-state-words">
      {#if noMatch}
        <IconSearch class="library-state-icon" aria-hidden="true" />
      {/if}
      <span>
        {t(emptyKey, { app: APP_NAMES[appGame ?? 'genshin'] })}
        {noMatch ? t('library:try_another_search') : t('library:be_first')}
      </span>
    </div>
    <div class="library-state-buttons">
      {#if noMatch && filtersChosen(shownView) > 0}
        <AppButton onclick={() => void showFromGone(withoutFilters(view))}>
          {t('library:clear_filters')}
        </AppButton>
      {/if}
      {#if !shownView.allGames}
        <AppButton
          cssVar={noMatch ? 'accent' : undefined}
          onclick={() => void showFromGone({ ...view, allGames: true })}
        >
          {t('library:show_all_games')}
        </AppButton>
      {/if}
      {#if !noMatch}
        <AppButton
          cssVar="accent"
          onclick={() => void goto(resolve('/[library=library]/publish', { library: 'library' }))}
        >
          {t('library:publish_song')}
        </AppButton>
      {/if}
    </div>
  </div>
{/snippet}

<div class="library-page">
  <!-- The header, the search and Filters; the filters' panel floats under them, over the songs. -->
  <div class="library-top">
    <div class="library-head">
      <IconBookOpen class="library-head-icon" aria-hidden="true" />
      <!-- The route's off-screen h1 (PageHeading) names the page: this is only its face. -->
      <div class="library-head-title" aria-hidden="true">
        <span class="library-title-long">{t('library:title')}</span>
        <span class="library-title-short">{t('library:title_short')}</span>
      </div>
      <p class="library-head-description">{t('library:home_text')}</p>
      <div class="library-head-actions">
        <!-- One's own Published Songs and their figures: only for someone signed in. On a phone
             only its icon, its words kept for screen readers. -->
        {#if accountStore.state.kind === 'signed-in'}
          <AppLink class="library-own glass" href="/account/published">
            <IconChart aria-hidden="true" />
            <span class="library-own-word">{t('library:your_published_songs')}</span>
          </AppLink>
        {/if}
        <!-- The publish page picks the song, and signs in when it publishes (PublishPage). -->
        <AppLink class="library-publish" href="/library/publish">
          <IconGlobe aria-hidden="true" />
          <span class="library-publish-long">{t('library:publish_song')}</span>
          <span class="library-publish-short">{t('library:publish_short')}</span>
        </AppLink>
      </div>
    </div>
    <div class="library-toolbar">
      <div class={['library-search', 'glass', { 'library-search-on': typed !== '' }]} role="search">
        <span class="library-search-glass" aria-hidden="true">
          {#if fetching || finding !== null}
            <IconSpinner class="library-search-spinner" />
          {:else if searchesByHandle(typed)}
            <IconUserSearch />
          {:else}
            <IconSearch />
          {/if}
        </span>
        <HandleMarks text={typed}>
          <input
            type="search"
            enterkeyhint="search"
            maxlength={LIBRARY_SEARCH_MAX}
            placeholder={phone.current
              ? t('library:search_placeholder_short')
              : t('library:search_placeholder')}
            aria-label={t('library:search_label')}
            aria-describedby={tooShort ? 'library-search-hint' : undefined}
            value={typed}
            oninput={(event) => type(event.currentTarget.value)}
            onkeydown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                void enter();
              }
            }}
          />
        </HandleMarks>
        {#if typed !== ''}
          <button
            type="button"
            class={['library-search-clear', hasTooltip(true)]}
            aria-label={t('library:clear_search')}
            onclick={clearSearch}
          >
            <IconXmark />
            <Tooltip style="right:0;white-space:nowrap">{t('library:clear_search')}</Tooltip>
          </button>
        {/if}
      </div>
      <button
        type="button"
        bind:this={filtersButton}
        class={['library-filters-button', 'glass', { 'library-filters-button-open': open }]}
        aria-expanded={open}
        aria-controls="library-filters"
        onclick={() => (open = !open)}
      >
        <IconFilter aria-hidden="true" />
        <span class="library-filters-word">{t('library:filters')}</span>
        {#if chosen > 0}
          <span class="library-filters-count">{counts.format(chosen)}</span>
        {/if}
      </button>
    </div>
    <!-- In the page closed too: it goes back into Filters as it closes. -->
    <LibraryFilters
      {open}
      id="library-filters"
      {view}
      game={appGame ?? 'genshin'}
      onChange={changeFilters}
      onClose={() => (open = false)}
      button={filtersButton}
      {matching}
      top={view.madeFrom !== '' ? madeFromLine : undefined}
    />
  </div>

  <!-- Words too short are not searched (searchTooShort): the search waits for more of them. Always
       there, and seen only then, so that the songs under it never move as it comes and goes; out of
       the top, so that the filters' panel still opens right under the search. -->
  <p
    id="library-search-hint"
    class={['library-search-hint', { 'library-search-hint-on': tooShort }]}
    aria-hidden={!tooShort}
  >
    {t('library:search_too_short', { count: SEARCH_WORD_MIN })}
  </p>

  {#if !open && chosen > 0}
    <div class="library-chosen" bind:this={chosenLine}>
      <div class="library-chosen-chips">
        {#each chosenChips as chip, index (chip.id)}
          <Chip
            removable
            ariaLabel={t('library:remove_filter', { filter: chip.text })}
            onclick={() => void removeChip(index, chip.next)}
          >
            {chip.text}
          </Chip>
        {/each}
      </div>
      <button
        type="button"
        class="library-clear"
        onclick={() => void showFromGone(withoutFilters(view))}
      >
        {t('library:clear')}
      </button>
    </div>
  {/if}

  <div class="library-status" role="status">{status}</div>
  <div
    class={['library-list', { 'library-list-waiting': waiting && shown.kind !== 'loading' }]}
    aria-busy={shown.kind === 'loading' || waiting}
    bind:this={list}
    bind:clientWidth={listWidth}
  >
    {#if shown.kind === 'no-answer'}
      <!-- The service gave no answer: offline as the browser says, or the library not answering. -->
      <div class={['library-state', online ? 'library-state-failed' : 'library-state-offline']}>
        <div class="library-state-words">
          <span class="library-state-badge" aria-hidden="true">
            {#if online}
              <IconTriangleExclamation class="library-state-icon" aria-hidden="true" />
            {:else}
              <IconWifi class="library-state-icon" aria-hidden="true" />
            {/if}
          </span>
          <span>{online ? t('library:no_answer') : t('library:offline')}</span>
        </div>
        <div class="library-state-buttons">
          {#if online}
            {@render tryAgain()}
          {:else}
            <AppButton onclick={() => void goto(resolve('/player'))}
              >{t('library:open_player')}</AppButton
            >
          {/if}
        </div>
      </div>
      <LibraryEarlier {view} {kept} row={keptRow} />
    {:else if shown.kind === 'failed' || shown.kind === 'limited'}
      <div class={['library-state', 'library-state-failed']}>
        <div class="library-state-words">
          <span class="library-state-badge" aria-hidden="true">
            <IconTriangleExclamation class="library-state-icon" aria-hidden="true" />
          </span>
          <span>{shown.kind === 'limited' ? errorText(shown.error) : t('library:no_answer')}</span>
        </div>
        <div class="library-state-buttons">{@render tryAgain()}</div>
      </div>
    {:else if shownSections && shown.kind === 'ready' && shown.songs.length === 0}
      {@render emptyState()}
    {:else if shownSections}
      <section class="library-section" aria-labelledby="library-best">
        <SectionHeading
          id="library-best"
          title={t('library:best_rated')}
          seeAll={shown.kind === 'ready' ? { onclick: () => void seeAll('best') } : undefined}
        />
        {#if shown.kind === 'ready'}
          {@render cardList(best, 'library-best')}
        {:else}
          <LibraryPlaceholder rows={bestCount} />
        {/if}
      </section>
      {#if shown.kind === 'ready' && (newestShown.kind !== 'ready' || newestSongs.length > 0)}
        <section class="library-section" aria-labelledby="library-newest">
          <SectionHeading
            id="library-newest"
            title={t('library:newest')}
            seeAll={{ onclick: () => void seeAll('newest') }}
          />
          {#if newestShown.kind === 'loading'}
            <LibraryPlaceholder rows={columns} />
          {:else if newestShown.kind === 'ready'}
            {@render cardList(newestSongs, 'library-newest')}
          {:else}
            <div class={['library-state', 'library-state-failed']}>
              <div class="library-state-words">
                <span class="library-state-badge" aria-hidden="true">
                  <IconTriangleExclamation class="library-state-icon" aria-hidden="true" />
                </span>
                <span>
                  {newestShown.kind === 'limited'
                    ? errorText(newestShown.error)
                    : online
                      ? t('library:no_answer')
                      : t('library:offline')}
                </span>
              </div>
              <div class="library-state-buttons">{@render tryAgain()}</div>
            </div>
          {/if}
        </section>
      {/if}
    {:else}
      <section class="library-section" aria-labelledby="library-results">
        <!-- Takes the focus from a "See all" that went with the sections. -->
        <div class="library-results-head" tabindex="-1" bind:this={resultsHead}>
          <SectionHeading
            id="library-results"
            title={!shownSectionWhole
              ? t('library:results')
              : allOf === shownKey
                ? t('library:best_rated')
                : t('library:newest')}
            aside={shownSectionWhole ? backAside : undefined}
          />
        </div>
        {#if shown.kind === 'ready' && shown.songs.length === 0}
          {@render emptyState()}
        {:else if shown.kind === 'ready'}
          {@render cardList(shown.songs, 'library-results')}
          {#if shown.next !== null}
            <div class="library-more">
              {#if moreLoading}
                <span
                  class="library-more-loading"
                  role="status"
                  aria-label={t('library:loading_more')}
                >
                  <IconSpinner class="listen-spinner" />
                </span>
              {:else}
                <AppButton onclick={() => void showMore()}>{t('library:show_more')}</AppButton>
              {/if}
            </div>
          {/if}
        {:else}
          <LibraryPlaceholder />
        {/if}
      </section>
    {/if}
  </div>
</div>

<!-- The check of a reader with no sign-in, and the Reader Pass asked for as the page opens. -->
<!-- The pass asked for once a song shows, to be ready by the first listen; an empty library asks
     for none until a file is read. -->
<ReaderCheck prepare={shown.kind === 'ready' && shown.songs.length > 0} onIntent />

<style>
  .library-page {
    --library-gap: 1.25rem;
    display: flex;
    flex-direction: column;
    gap: var(--library-gap);
  }

  /* The header, the search and Filters: positioned and above the songs, for the filters' panel
     that floats out of it. */
  .library-top {
    position: relative;
    z-index: 6;
    display: flex;
    flex-direction: column;
    gap: var(--library-gap);
  }

  /* The book, the title over its line, and "Publish a song" on the right. */
  .library-head {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    grid-template-areas:
      'icon title publish'
      'icon description publish';
    align-items: center;
    gap: 0.25rem 1.125rem;
    padding-bottom: 0.25rem;
  }

  .library-head :global(.library-head-icon) {
    grid-area: icon;
    width: 4.875rem;
    height: 3.25rem;
    color: var(--icon-color);
  }

  .library-head-title {
    grid-area: title;
    align-self: end;
    min-width: 0;
    font-size: 2.75rem;
    font-weight: 700;
    line-height: 1.1;
    letter-spacing: -0.01em;
  }

  .library-title-short {
    display: none;
  }

  .library-head-description {
    grid-area: description;
    align-self: start;
    margin: 0;
    color: var(--text-quiet);
    font-size: 1.0625rem;
    font-weight: 500;
    line-height: 1.35;
  }

  .library-head-actions {
    grid-area: publish;
    display: flex;
    align-items: center;
    gap: 0.625rem;
  }

  /* With two buttons the line under the title runs under them too, rather than wrapping beside. */
  @media (width > 920px) {
    .library-head:has(:global(.library-own)) {
      grid-template-areas:
        'icon title publish'
        'icon description description';
    }
  }

  /* "Your published songs": the glass, quieter than "Publish a song" beside it. */
  .library-head :global(.library-own) {
    display: inline-flex;
    align-items: center;
    gap: 0.625rem;
    min-height: 3rem;
    padding: 0 1.125rem;
    border-radius: 0.75rem;
    font-size: 1.0625rem;
    font-weight: 700;
    text-decoration: none;
    white-space: nowrap;
  }

  .library-head :global(.library-own svg) {
    flex-shrink: 0;
    font-size: 1.25rem;
  }

  .library-head :global(.library-publish) {
    display: inline-flex;
    align-items: center;
    gap: 0.625rem;
    min-height: 3rem;
    padding: 0 1.125rem;
    border-radius: 0.75rem;
    background-color: var(--accent);
    color: var(--accent-text);
    font-size: 1.0625rem;
    font-weight: 800;
    text-decoration: none;
    white-space: nowrap;
  }

  .library-head :global(.library-publish svg) {
    flex-shrink: 0;
    font-size: 1.25rem;
  }

  .library-publish-short {
    display: none;
  }

  .library-toolbar {
    display: flex;
    gap: 0.75rem;
    min-width: 0;
  }

  /* Under the search, closer to it than the page's gap, and its line is the space before what
     follows: the gap under it is taken back. Unseen while nothing is too short; the status says it
     to screen readers. */
  .library-search-hint {
    margin: calc(0.5rem - var(--library-gap)) 0 calc(-1 * var(--library-gap)) 0.25rem;
    font-size: 0.9rem;
    opacity: 0.8;
    visibility: hidden;
  }

  .library-search-hint-on {
    visibility: visible;
  }

  .library-search,
  .library-filters-button {
    box-sizing: border-box;
    height: 3.25rem;
    border: 1px solid color-mix(in srgb, var(--primary-text) 16%, transparent);
    border-radius: 0.75rem;
  }

  .library-search {
    display: flex;
    flex: 1 1 13.75rem;
    align-items: center;
    gap: 0.75rem;
    min-width: 0;
    padding: 0 0.375rem 0 1rem;
  }

  .library-search-on {
    border-color: var(--icon-color);
  }

  .library-search:focus-within {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  .library-search-glass {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    width: 1.375rem;
    height: 1.375rem;
    color: var(--icon-color);
    font-size: 1.375rem;
  }

  .library-search-glass :global(.library-search-spinner) {
    animation: library-search-spin 1.2s linear infinite;
  }

  @keyframes library-search-spin {
    to {
      transform: rotate(360deg);
    }
  }

  .library-search input {
    flex: 1;
    min-width: 0;
    height: 100%;
    padding: 0;
    border: none;
    outline: none;
    background-color: transparent;
    color: inherit;
    font-size: 1.125rem;
    font-weight: 600;
    text-overflow: ellipsis;
  }

  .library-search input::placeholder {
    color: inherit;
    opacity: 0.8;
  }

  .library-search input::-webkit-search-cancel-button {
    display: none;
  }

  .library-search-clear {
    display: grid;
    flex-shrink: 0;
    place-items: center;
    width: 2.75rem;
    height: 2.75rem;
    padding: 0;
    border: none;
    border-radius: 0.5rem;
    background-color: transparent;
    color: inherit;
    font-size: 1.25rem;
    cursor: pointer;
  }

  .library-filters-button {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    gap: 0.625rem;
    padding: 0 1.125rem;
    font-size: 1.0625rem;
    font-weight: 700;
    white-space: nowrap;
    cursor: pointer;
  }

  .library-filters-button :global(svg) {
    flex-shrink: 0;
    font-size: 1.25rem;
  }

  .library-filters-button-open {
    border-color: var(--icon-color);
  }

  .library-filters-count {
    min-width: 1.375rem;
    padding: 0 0.375rem;
    border-radius: 999px;
    background-color: var(--icon-color);
    color: var(--icon-color-text);
    font-size: 0.8125rem;
    font-weight: 800;
    font-variant-numeric: lining-nums tabular-nums;
    line-height: 1.375rem;
    text-align: center;
  }

  .library-filters-button:focus-visible,
  .library-search-clear:focus-visible,
  .library-clear:focus-visible,
  .library-back:focus-visible,
  .library-head :global(.library-own:focus-visible),
  .library-head :global(.library-publish:focus-visible) {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  @media (hover: hover) {
    .library-search-clear:hover,
    .library-clear:hover,
    .library-head :global(.library-publish:hover) {
      filter: brightness(1.1);
    }

    .library-filters-button:hover,
    .library-head :global(.library-own:hover) {
      background-color: var(--glass-hover);
    }

    .library-back:hover {
      text-decoration: underline;
      text-underline-offset: 0.2em;
    }
  }

  /* The chosen filters while the panel is closed, on one line: it scrolls sideways rather than
     grow, so that the first songs stay on a phone held sideways. */
  .library-chosen {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
    margin-top: -0.5rem;
  }

  .library-chosen-chips {
    display: flex;
    flex: 1;
    gap: 0.5rem;
    min-width: 0;
    padding: 0.125rem;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .library-chosen-chips :global(.chip) {
    max-width: 16rem;
  }

  .library-clear {
    flex-shrink: 0;
    min-height: 2.75rem;
    padding: 0 0.625rem;
    border: none;
    border-radius: 0.5rem;
    background-color: transparent;
    color: var(--background-text);
    font-size: 0.96875rem;
    font-weight: 700;
    text-decoration: underline;
    text-underline-offset: 0.15em;
    cursor: pointer;
  }

  /* Upright, height is not what runs out: the chosen filters wrap rather than scroll. */
  @media screen and (orientation: portrait) {
    .library-chosen-chips {
      flex-wrap: wrap;
      overflow-x: visible;
    }
  }

  .library-list {
    display: flex;
    flex-direction: column;
    gap: 1.875rem;
    min-width: 0;
  }

  .library-list-waiting {
    opacity: 0.55;
    transition: opacity 0.2s;
  }

  @media (prefers-reduced-motion: reduce) {
    .library-search-glass :global(.library-search-spinner) {
      animation: none;
    }

    .library-list-waiting {
      transition: none;
    }
  }

  .library-section {
    display: flex;
    flex-direction: column;
    gap: 1.25rem;
    min-width: 0;
  }

  .library-section:first-child {
    margin-top: 0.625rem;
  }

  .library-results-head {
    outline: none;
  }

  .library-back {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    min-height: 2.75rem;
    margin: -0.5rem 0;
    padding: 0 0.25rem;
    border: none;
    border-radius: 0.375rem;
    background: none;
    color: var(--icon-color);
    font-size: 0.96875rem;
    font-weight: 700;
    white-space: nowrap;
    cursor: pointer;
  }

  /* The cards, as many to a row as are 18.75rem wide (CARD_MIN_REM, CARD_GAP_REM above). Nothing
     here clips: a card's "New" tag stands over its corner. */
  .library-cards {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(18.75rem, 100%), 1fr));
    gap: 0.75rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .library-cards > li {
    min-width: 0;
  }

  .library-more {
    display: flex;
    justify-content: center;
    min-height: 2.75rem;
  }

  .library-more-loading {
    display: flex;
    align-items: center;
    font-size: 1.2rem;
  }

  .library-state {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem 1rem;
    padding: 1rem 1.125rem;
    border: 1px solid var(--secondary);
    border-radius: var(--radius-panel);
    background-color: rgba(var(--primary-rgb), var(--glass-opacity));
    color: var(--primary-text);
    font-size: 1.0625rem;
    font-weight: 500;
  }

  .library-list > .library-state:first-child {
    margin-top: 0.625rem;
  }

  /* Each state with its icon: none found, no connection, no answer; the last two framed and lightly
     tinted in the App's own orange and red, matching the song and account notices. */
  .library-state-words {
    display: flex;
    flex: 1 1 14rem;
    align-items: center;
    gap: 0.75rem;
  }

  .library-state :global(.library-state-icon) {
    flex-shrink: 0;
    font-size: 1.25rem;
    color: var(--icon-color);
  }

  .library-state-badge {
    display: grid;
    flex-shrink: 0;
    place-items: center;
    width: 2.25rem;
    height: 2.25rem;
    border-radius: 0.5625rem;
    background-color: color-mix(in srgb, var(--state-tone) 18%, transparent);
    color: var(--state-tone);
  }

  .library-state-badge :global(.library-state-icon) {
    font-size: 1.125rem;
    color: inherit;
  }

  .library-state-offline {
    --state-tone: var(--orange);
  }

  .library-state-failed {
    --state-tone: var(--red);
  }

  :is(.library-state-offline, .library-state-failed) {
    border-color: color-mix(in srgb, var(--state-tone) 65%, transparent);
    background-color: color-mix(in srgb, var(--state-tone) 12%, var(--glass-fill));
  }

  .library-state-buttons {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 0.5rem;
    margin-left: auto;
  }

  /* The App's buttons, at a finger's height and the page's size of a button's words. */
  .library-state-buttons :global(.app-button),
  .library-more :global(.app-button) {
    min-height: 2.75rem;
    padding: 0 1rem;
    border-radius: 0.625rem;
    font-size: 0.96875rem;
    font-weight: 700;
  }

  /* The mini player's own button, given to it by this page: Download, as a card's. */
  :global(.library-mini-button) {
    display: grid;
    flex-shrink: 0;
    place-items: center;
    width: 2.75rem;
    height: 2.75rem;
    padding: 0;
    border: none;
    border-radius: 0.625rem;
    background-color: var(--inner-tile);
    color: var(--primary-text);
    font-size: 1.25rem;
    cursor: pointer;
  }

  :global(.library-mini-button.library-mini-has) {
    background-color: var(--accent);
    color: var(--accent-text);
  }

  :global(.library-mini-button:focus-visible) {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  @media (hover: hover) {
    :global(.library-mini-button:hover) {
      filter: brightness(1.14);
    }
  }

  /* Read by screen readers, and not seen. */
  .library-status {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  /* A phone: everything tighter, so that the first songs show on the first screen; Filters is its
     icon, its word kept for screen readers. */
  @media only screen and (max-width: 920px) {
    .library-page {
      --library-gap: 0.75rem;
    }

    .library-list {
      gap: 1.125rem;
    }

    .library-section {
      gap: 0.5rem;
    }

    .library-section:first-child {
      margin-top: 0.25rem;
    }

    .library-cards {
      gap: 0.5rem 0.625rem;
    }

    .library-head :global(.library-publish) {
      gap: 0.5rem;
      min-height: 2.75rem;
      padding: 0 0.875rem;
      border-radius: 0.625rem;
      font-size: 0.9375rem;
    }

    .library-head :global(.library-publish svg) {
      font-size: 1.125rem;
    }

    .library-publish-long {
      display: none;
    }

    .library-publish-short {
      display: inline;
    }

    .library-head-actions {
      gap: 0.5rem;
    }

    .library-head :global(.library-own) {
      justify-content: center;
      width: 2.75rem;
      min-height: 2.75rem;
      padding: 0;
      border-radius: 0.625rem;
    }

    .library-head :global(.library-own svg) {
      font-size: 1.25rem;
    }

    .library-own-word {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }

    .library-toolbar {
      gap: 0.625rem;
    }

    .library-search input {
      font-size: 1rem;
    }

    .library-filters-button {
      position: relative;
      justify-content: center;
      width: 3.25rem;
      padding: 0;
    }

    .library-filters-button :global(svg) {
      font-size: 1.375rem;
    }

    .library-filters-word {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }

    .library-filters-count {
      position: absolute;
      top: -0.375rem;
      right: -0.375rem;
    }

    .library-state {
      padding: 0.75rem 0.875rem;
      font-size: 0.96875rem;
    }
  }

  /* A phone held upright: the title on a line with "Publish", its line under them. */
  @media only screen and (max-width: 920px) and (orientation: portrait) {
    .library-head {
      grid-template-areas:
        'icon title publish'
        'description description description';
      gap: 0.375rem 0.625rem;
      padding-bottom: 0;
    }

    .library-head :global(.library-head-icon) {
      width: 2.375rem;
      height: 1.75rem;
    }

    .library-head-title {
      align-self: center;
      overflow: hidden;
      font-size: 1.75rem;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .library-head-description {
      font-size: 0.90625rem;
    }

    /* With "Your published songs" beside "Publish", "Song Library" would be cut: one word. */
    .library-head:has(:global(.library-own)) .library-title-long {
      display: none;
    }

    .library-head:has(:global(.library-own)) .library-title-short {
      display: inline;
    }
  }

  /* A phone held sideways: height is what runs out, so one line holds "Library", the search,
     Filters and "Publish", and the line under the title goes. */
  @media only screen and (max-width: 920px) and (orientation: landscape) {
    .library-top {
      flex-direction: row;
      align-items: center;
    }

    .library-head,
    .library-toolbar {
      display: contents;
    }

    .library-head :global(.library-head-icon) {
      order: 0;
      width: 1.875rem;
      height: 1.375rem;
      flex-shrink: 0;
    }

    .library-head-title {
      order: 1;
      align-self: center;
      flex-shrink: 0;
      margin-right: 0.25rem;
      font-size: 1.25rem;
    }

    .library-title-long,
    .library-head-description {
      display: none;
    }

    .library-title-short {
      display: inline;
    }

    .library-search {
      order: 2;
    }

    .library-filters-button {
      order: 3;
    }

    .library-head-actions {
      order: 4;
      flex-shrink: 0;
    }

    .library-search,
    .library-filters-button {
      height: 2.75rem;
      border-radius: 0.625rem;
    }

    .library-filters-button {
      width: 2.75rem;
    }

    .library-page {
      --library-gap: 0.625rem;
    }

    .library-list {
      gap: 0.875rem;
    }

    .library-section {
      gap: 0.375rem;
    }

    .library-section:first-child {
      margin-top: 0;
    }
  }
</style>
