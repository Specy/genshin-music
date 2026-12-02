<script lang="ts">
  /**
   * The Song Library's page (the interface study, 3.4 and 3.14; the owner's choices 6, 7 and 14,
   * and the additions A3 and A4). The search, the order and the filters are in the page and in its
   * address; the list pages by 30 with "Show more"; a song can be listened to here and Downloaded,
   * and the mini player at the foot holds the song being listened to. Loaded only while the music
   * switch is on (MusicOnly, in src/routes/[library=library]).
   */
  import { onMount, tick, untrack } from 'svelte';
  import { SvelteMap, MediaQuery } from 'svelte/reactivity';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { resolve } from '$app/paths';
  import { game } from '$game';
  import IconSearch from '~icons/fa6-solid/magnifying-glass';
  import IconXmark from '~icons/fa6-solid/xmark';
  import IconFilter from '~icons/fa6-solid/filter';
  import IconDownload from '~icons/fa6-solid/download';
  import IconCheck from '~icons/fa6-solid/check';
  import IconSpinner from '~icons/fa6-solid/spinner';
  import IconArrowUpRightFromSquare from '~icons/fa6-solid/arrow-up-right-from-square';
  import AppButton from '../../inputs/AppButton.svelte';
  import AppLink from '../../AppLink.svelte';
  import Chip from '../../inputs/Chip.svelte';
  import MultipleOptionSlider from '../../MultipleOptionSlider.svelte';
  import Tooltip from '../../utility/Tooltip.svelte';
  import { hasTooltip } from '../../utility/tooltip';
  import MiniPlayer from '../MiniPlayer.svelte';
  import LibraryFilters from './LibraryFilters.svelte';
  import LibraryPlaceholder from './LibraryPlaceholder.svelte';
  import LibrarySongRow, { listenKeyOf, songPageOf } from './LibrarySongRow.svelte';
  import { COMPLEXITY_WORDS } from './ComplexityMark.svelte';
  import { ThemeProvider } from '$core/theme/ThemeProvider.svelte';
  import { logger } from '$stores/LoggerStore.svelte';
  import { songsStore } from '$stores/SongsStore.svelte';
  import { setPageVisited } from '$stores/PageVisitStore.svelte';
  import { openInPlayer } from '$stores/PlayerSongRoute';
  import { LIBRARY_SEARCH_MAX, type LibrarySong, type MusicError } from '$lib/music/contract';
  import { musicGameOf } from '$lib/music/accountView';
  import { messageOf, musicText } from '$lib/music/messages';
  import { music } from '$lib/music/switch.svelte';
  import { sayWithPlace } from '$lib/music/songPlaces.svelte';
  import {
    downloadedSongs,
    downloadPublishedSong,
    downloadsUnderWay,
  } from '$lib/music/library/download';
  import {
    filtersChosen,
    libraryAddress,
    narrowed,
    queryOf,
    readLibraryAddress,
    readSearch,
    viewKey,
    withoutFilters,
    type LibraryView,
  } from '$lib/music/library/view';
  import { language, t, tInstrument } from '$i18n/binding.svelte';

  /** How long the search waits after the last key before it runs. */
  const SEARCH_WAIT_MS = 400;

  type Listed =
    | {
        readonly kind: 'ready';
        readonly songs: readonly LibrarySong[];
        readonly next: string | null;
      }
    | { readonly kind: 'limited'; readonly error: MusicError }
    | { readonly kind: 'offline' | 'failed' };
  type Shown = Listed | { readonly kind: 'loading' };

  const appGame = musicGameOf(game.id);
  const accent = $derived(ThemeProvider.getValue('accent').toString());
  /** A window with room for the filters beside the first rows: they start open there. */
  const roomy = new MediaQuery('(min-width: 1000px) and (min-height: 700px)');
  const counts = $derived(new Intl.NumberFormat(language()));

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
  let answer = $state.raw<{ readonly request: number; readonly listed: Listed } | null>(null);
  const shown: Shown = $derived(
    answer !== null && answer.request === request ? answer.listed : { kind: 'loading' }
  );
  /** A "Show more" under way, or failed, for the first page it continues. */
  let more = $state.raw<{ readonly request: number; readonly failed: boolean } | null>(null);
  const moreLoading = $derived(more !== null && more.request === request && !more.failed);

  /** Every song this page listed, by its listen's key: what the mini player offers for it. */
  const seen = new SvelteMap<string, LibrarySong>();
  /** The person's songs Downloaded from each Published Song, read from their songs. */
  let downloads: ReadonlyMap<string, string> = $state.raw(new Map());
  let downloadReads = 0;

  /** Whether there is a connection, as the browser last said: not only what the page shows. */
  let online = $state(typeof navigator === 'undefined' || navigator.onLine);

  let filtersOpen = $state<boolean | null>(null);
  const open = $derived(filtersOpen ?? roomy.current);
  let filtersButton = $state<HTMLButtonElement | null>(null);
  let list = $state<HTMLDivElement | null>(null);

  /** What is typed in the search while it is the person's: dropped when the address changes from outside. */
  let draft = $state<string | null>(null);
  const typed = $derived(draft ?? view.search);
  let searchTimer: ReturnType<typeof setTimeout> | null = null;

  /** What the words say: the songs shown, or that none are, for one status that stays in the page. */
  const status = $derived(
    shown.kind !== 'ready'
      ? ''
      : shown.songs.length > 0
        ? t('library:shown_count', { number: counts.format(shown.songs.length) })
        : narrowed(view)
          ? t('library:no_results')
          : t('library:empty')
  );

  let alive = true;
  onMount(() => {
    setPageVisited('library');
    return () => {
      alive = false;
      dropTyping();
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
      dropTyping();
    });
  });

  // The first page of the view, asked again with each new request.
  $effect(() => {
    const asked = { request, view: untrack(() => view), service: untrack(() => music.service) };
    untrack(() => void readFirst(asked));
  });

  // Which songs the person has from the library, read again whenever their songs change.
  $effect(() => {
    void songsStore.songs.map((song) => song.id).join();
    untrack(() => void readDownloads());
  });

  async function readFirst(asked: {
    request: number;
    view: LibraryView;
    service: typeof music.service;
  }) {
    if (asked.service === null || appGame === null) return;
    let listed: Listed;
    try {
      const got = await asked.service.public.songs.list(queryOf(asked.view, appGame));
      listed = got.ok
        ? { kind: 'ready', songs: got.value.songs, next: got.value.next }
        : failureOf(got.error);
      if (got.ok && alive) remember(got.value.songs);
    } catch (error) {
      console.error('library: the songs were not read', error);
      listed = { kind: online ? 'failed' : 'offline' };
    }
    // Only the newest request's answer is shown, and none once the page is left.
    if (!alive || asked.request !== request) return;
    answer = { request: asked.request, listed };
  }

  async function showMore() {
    const service = music.service;
    if (service === null || appGame === null || shown.kind !== 'ready' || moreLoading) return;
    if (shown.next === null) return;
    const asked = { request, listed: shown };
    const query = queryOf(view, appGame, shown.next);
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
      logger.error(errorText(got.error));
      await tick();
      list?.querySelector<HTMLElement>('.library-more button')?.focus();
      return;
    }
    remember(got.value.songs);
    const known = new Set(asked.listed.songs.map((song) => song.id));
    const added = got.value.songs.filter((song) => !known.has(song.id));
    answer = {
      request: asked.request,
      listed: {
        kind: 'ready',
        songs: [...asked.listed.songs, ...added],
        next: got.value.next,
      },
    };
    more = null;
    // The button that had the focus is gone: it goes to the first song added, or to the button.
    await tick();
    const first = added.at(0);
    const row =
      first === undefined
        ? null
        : list?.querySelector(`[data-library-song="${CSS.escape(first.id)}"]`);
    (
      row?.querySelector<HTMLElement>('.library-row-title') ??
      list?.querySelector<HTMLElement>('.library-more button')
    )?.focus();
  }

  function remember(songs: readonly LibrarySong[]) {
    for (const song of songs) seen.set(listenKeyOf(song), song);
  }

  function failureOf(error: MusicError): Listed {
    if (error.code === 'RATE_LIMITED') return { kind: 'limited', error };
    if (error.code === 'NO_ANSWER' && !online) return { kind: 'offline' };
    return { kind: 'failed' };
  }

  function errorText(error: MusicError): string {
    const message = messageOf(error);
    return message === null ? t('library:no_answer') : musicText(message);
  }

  async function readDownloads(): Promise<ReadonlyMap<string, string> | null> {
    const read = ++downloadReads;
    try {
      const found = await downloadedSongs();
      if (!alive || read !== downloadReads) return null;
      downloads = found;
      return found;
    } catch (error) {
      console.error('library: the songs Downloaded were not read', error);
      return null;
    }
  }

  /**
   * Shows `next` in the place of the view: in the address, which Back restores. The address is
   * replaced rather than added to, so that Back leaves the page rather than undo each filter.
   */
  function show(next: LibraryView) {
    const query = libraryAddress(next).toString();
    const path = resolve('/[library=library]', { library: 'library' });
    wanted = next;
    pending = [...pending, query];
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- the path is resolve()'s, with the view's query after it
    void goto(query === '' ? path : `${path}?${query}`, {
      replaceState: true,
      keepFocus: true,
      noScroll: true,
    }).finally(() => {
      // A navigation that never arrived is waited for no more.
      if (!pending.includes(query) || viewKey(readLibraryAddress(page.url.searchParams)) === query)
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

  function clearSearch() {
    dropTyping();
    if (view.search !== '') show({ ...view, search: '' });
  }

  /** Changes the filters from a control that the change takes away: the focus goes to Filters. */
  async function showFromGone(next: LibraryView) {
    show(next);
    await tick();
    filtersButton?.focus();
  }

  /** Takes away the chosen chip at `index`: the focus goes to the chip after it, or before it. */
  async function removeChip(index: number, next: LibraryView) {
    show(next);
    await tick();
    const chips = list?.parentElement?.querySelectorAll<HTMLElement>('.library-chosen-chips .chip');
    (chips?.item(index) ?? chips?.item(index - 1) ?? filtersButton)?.focus();
  }

  async function download(song: LibrarySong) {
    const service = music.service;
    if (service === null || downloadsUnderWay.has(song.id) || downloads.has(song.id)) return;
    try {
      const outcome = await downloadPublishedSong(service, song);
      if (!outcome.ok) {
        logger.error(
          outcome.error === null
            ? t('library:not_a_song', { song_name: song.title })
            : errorText(outcome.error)
        );
        return;
      }
      if (!outcome.already) {
        sayWithPlace(
          t('library:downloaded', { song_name: song.title }),
          (text) => logger.success(text, 4000),
          [outcome.songId]
        );
        if (outcome.lostNotes) logger.warn(t('logs:converted_song_stranded_notes'), 8000);
      }
      await readDownloads();
    } catch (error) {
      console.error('library: the Download failed', error);
      logger.error(t('library:not_a_song', { song_name: song.title }));
    }
  }

  /**
   * Opens the person's song from `song` in the Player, once their songs are looked at again: one
   * deleted since they were read is no longer offered, and the button is Download again.
   */
  async function openSong(song: LibrarySong) {
    const found = await readDownloads();
    const id = found?.get(song.id);
    if (id !== undefined) await openInPlayer(id);
  }

  /** The chosen filters, a chip for each group that has any, each taking its group away. */
  const chosenChips = $derived.by(() => {
    const list = new Intl.ListFormat(language(), { type: 'disjunction' });
    const chips: { readonly id: string; readonly text: string; readonly next: LibraryView }[] = [];
    // Set by a song's "Show all" of the songs made from it (the study, 3.8), never by the filters.
    if (view.madeFrom !== '')
      chips.push({
        id: 'made-from',
        text: t('library_song:made_from_filter'),
        next: { ...view, madeFrom: '' },
      });
    if (view.allGames)
      chips.push({ id: 'games', text: t('library:all_games'), next: { ...view, allGames: false } });
    if (view.kinds.length > 0)
      chips.push({
        id: 'kinds',
        text: list.format(view.kinds.map((kind) => t(`library:kind_${kind}`))),
        next: { ...view, kinds: [] },
      });
    if (view.complexity.length > 0)
      chips.push({
        id: 'complexity',
        text: list.format(
          view.complexity.map((level) => t(`library:complexity_level.${COMPLEXITY_WORDS[level]}`))
        ),
        next: { ...view, complexity: [] },
      });
    if (view.lengths.length > 0)
      chips.push({
        id: 'lengths',
        text: list.format(view.lengths.map((range) => t(`library:length_range.${range}`))),
        next: { ...view, lengths: [] },
      });
    if (view.instruments.length > 0)
      chips.push({
        id: 'instruments',
        text: list.format(view.instruments.map(tInstrument)),
        next: { ...view, instruments: [] },
      });
    if (view.categories.length > 0)
      chips.push({
        id: 'categories',
        text: list.format(view.categories.map((category) => t(`library:category.${category}`))),
        next: { ...view, categories: [] },
      });
    return chips;
  });
</script>

<svelte:window
  ononline={() => {
    online = true;
    // Back online, a list that did not come is asked again; one held back for a time is not.
    if (shown.kind !== 'ready' && shown.kind !== 'limited') reads += 1;
  }}
  onoffline={() => (online = false)}
/>

{#snippet miniActions(listenKey: string)}
  {@const song = seen.get(listenKey)}
  {#if song !== undefined}
    {@const has = downloads.get(song.id) ?? null}
    <AppLink
      class={['library-mini-button', hasTooltip(true)]}
      href={songPageOf(song.id)}
      aria-label={t('library:open_song', { song_name: song.title })}
    >
      <IconArrowUpRightFromSquare />
      <Tooltip position="top" style="right:0;white-space:nowrap">{t('common:open')}</Tooltip>
    </AppLink>
    <button
      class={['library-mini-button', hasTooltip(true), { 'library-mini-has': has !== null }]}
      aria-label={has !== null
        ? t('library:open_in_player', { song_name: song.title })
        : downloadsUnderWay.has(song.id)
          ? t('library:downloading', { song_name: song.title })
          : t('library:download_song', { song_name: song.title })}
      aria-busy={downloadsUnderWay.has(song.id)}
      onclick={() => void (has !== null ? openSong(song) : download(song))}
    >
      {#if has !== null}
        <IconCheck />
      {:else if downloadsUnderWay.has(song.id)}
        <IconSpinner class="listen-spinner" />
      {:else}
        <IconDownload />
      {/if}
      <Tooltip position="top" style="right:0;white-space:nowrap">
        {has !== null ? t('library:in_your_songs') : t('common:download')}
      </Tooltip>
    </button>
  {/if}
{/snippet}

<div class="library-page">
  <div class="library-toolbar">
    <div class={['library-search', { 'library-search-on': typed !== '' }]} role="search">
      <input
        type="search"
        enterkeyhint="search"
        maxlength={LIBRARY_SEARCH_MAX}
        placeholder={t('library:search_placeholder')}
        aria-label={t('library:search_label')}
        value={typed}
        oninput={(event) => type(event.currentTarget.value)}
        onkeydown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            search();
          }
        }}
      />
      {#if typed !== ''}
        <button
          class={['library-search-icon', hasTooltip(true)]}
          aria-label={t('library:clear_search')}
          onclick={clearSearch}
        >
          <IconXmark />
          <Tooltip style="right:0;white-space:nowrap">{t('library:clear_search')}</Tooltip>
        </button>
      {:else}
        <span class="library-search-icon" aria-hidden="true"><IconSearch /></span>
      {/if}
    </div>
    <div class="library-toolbar-end">
      <button
        bind:this={filtersButton}
        class={['library-filters-button', { 'library-filters-button-open': open }]}
        aria-expanded={open}
        aria-controls="library-filters"
        onclick={() => (filtersOpen = !open)}
      >
        <IconFilter />
        <span class="library-filters-word">{t('library:filters')}</span>
        {#if chosen > 0}
          <span class="library-filters-count"
            >{new Intl.NumberFormat(language()).format(chosen)}</span
          >
        {/if}
      </button>
      <MultipleOptionSlider
        label={t('library:sort_label')}
        style="min-height:2.3rem;--slider-option-padding:0 0.8rem"
        options={[
          { value: 'best', text: t('library:sort_best'), color: accent },
          { value: 'newest', text: t('library:sort_newest'), color: accent },
        ]}
        selected={view.order}
        onChange={(order) => show({ ...view, order })}
      />
    </div>
  </div>

  {#if open}
    <LibraryFilters id="library-filters" {view} game={appGame ?? 'genshin'} onChange={show} />
    {#if chosen > 0}
      <div class="library-chosen library-chosen-open">
        {#if view.madeFrom !== ''}
          <!-- Not one of the filters below, so it shows here too, as the one chip to take away. -->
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
        {/if}
        <AppButton onclick={() => void showFromGone(withoutFilters(view))}
          >{t('library:clear_filters')}</AppButton
        >
      </div>
    {/if}
  {:else if chosen > 0}
    <div class="library-chosen">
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
      <button class="library-clear" onclick={() => void showFromGone(withoutFilters(view))}>
        {t('library:clear')}
      </button>
    </div>
  {/if}

  <div class="library-status" role="status">{status}</div>
  <div class="library-list" aria-busy={shown.kind === 'loading'} bind:this={list}>
    {#if shown.kind === 'loading'}
      <LibraryPlaceholder />
    {:else if shown.kind === 'ready'}
      {#if shown.songs.length === 0}
        <div class="library-state">
          <div>{narrowed(view) ? t('library:no_results') : t('library:empty')}</div>
          {#if narrowed(view)}
            <div class="library-state-buttons">
              {#if chosen > 0}
                <AppButton onclick={() => void showFromGone(withoutFilters(view))}>
                  {t('library:clear_filters')}
                </AppButton>
              {/if}
              {#if !view.allGames}
                <AppButton
                  cssVar="accent"
                  onclick={() => void showFromGone({ ...view, allGames: true })}
                >
                  {t('library:show_all_games')}
                </AppButton>
              {/if}
            </div>
          {/if}
        </div>
      {:else}
        <div class="library-rows" role="list" aria-label={t('library:songs_label')}>
          {#each shown.songs as song (song.id)}
            <div role="listitem">
              <LibrarySongRow
                {song}
                game={appGame ?? 'genshin'}
                downloaded={downloads.get(song.id) ?? null}
                downloading={downloadsUnderWay.has(song.id)}
                onDownload={(chosenSong) => void download(chosenSong)}
                onOpen={(chosenSong) => void openSong(chosenSong)}
              />
            </div>
          {/each}
        </div>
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
      {/if}
    {:else if shown.kind === 'offline'}
      <div class="library-state">
        <div>{t('library:offline')}</div>
        <div class="library-state-buttons">
          <AppButton onclick={() => void goto(resolve('/player'))}
            >{t('library:open_player')}</AppButton
          >
        </div>
      </div>
    {:else}
      <div class="library-state">
        <div>{shown.kind === 'limited' ? errorText(shown.error) : t('library:no_answer')}</div>
        <div class="library-state-buttons">
          <AppButton onclick={() => (reads += 1)}>{t('library:try_again')}</AppButton>
        </div>
      </div>
    {/if}
  </div>
  <MiniPlayer actions={miniActions} />
</div>

<style>
  .library-page {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    padding-bottom: 1rem;
  }

  .library-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }

  .library-toolbar-end {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin-left: auto;
  }

  /* The Songs panels' search box (SongMenuSearch): rounded, the accent outline while it holds a
     search, and a cross that clears it. */
  .library-search {
    display: flex;
    flex: 1 1 14rem;
    align-items: center;
    min-width: 0;
    height: 2.3rem;
    padding-right: 0.3rem;
    border-radius: 0.4rem;
    outline: solid 0.2rem transparent;
    outline-offset: -0.2rem;
    background-color: var(--primary);
    color: var(--primary-text);
  }

  .library-search-on {
    outline-color: var(--accent);
  }

  .library-search input {
    flex: 1;
    min-width: 0;
    height: 100%;
    padding: 0 0.8rem;
    border: none;
    outline: none;
    background-color: transparent;
    color: inherit;
    font-size: 0.95rem;
    text-overflow: ellipsis;
  }

  .library-search input::placeholder {
    color: var(--primary-text);
    opacity: 0.6;
  }

  .library-search input::-webkit-search-cancel-button {
    display: none;
  }

  .library-search-icon {
    display: flex;
    flex-shrink: 0;
    justify-content: center;
    align-items: center;
    width: 1.8rem;
    height: 1.8rem;
    padding: 0;
    border: none;
    border-radius: 0.3rem;
    background-color: transparent;
    color: inherit;
    font-size: 0.9rem;
  }

  button.library-search-icon {
    cursor: pointer;
  }

  .library-filters-button {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    height: 2.3rem;
    padding: 0 0.8rem;
    border: solid 0.1rem transparent;
    border-radius: 0.4rem;
    background-color: var(--primary);
    color: var(--primary-text);
    font-size: 0.95rem;
    cursor: pointer;
    white-space: nowrap;
  }

  .library-filters-button-open {
    border-color: var(--accent);
  }

  .library-filters-count {
    min-width: 1.3rem;
    padding: 0 0.35rem;
    border-radius: 1rem;
    background-color: var(--accent);
    color: var(--accent-text);
    font-size: 0.8rem;
    line-height: 1.3rem;
    text-align: center;
  }

  .library-filters-button:focus-visible,
  .library-clear:focus-visible,
  .library-search-icon:focus-visible {
    outline: solid 2px var(--accent);
    outline-offset: 2px;
  }

  @media (hover: hover) {
    .library-filters-button:hover,
    .library-clear:hover,
    button.library-search-icon:hover {
      filter: brightness(1.1);
    }
  }

  /* The chosen filters on one line: it scrolls sideways rather than grow, so that the first rows
     stay on a phone held sideways. */
  .library-chosen {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
  }

  .library-chosen-open {
    justify-content: flex-end;
  }

  .library-chosen-chips {
    display: flex;
    flex: 1;
    gap: 0.35rem;
    min-width: 0;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .library-chosen-chips :global(.chip) {
    max-width: 16rem;
  }

  .library-clear {
    flex-shrink: 0;
    padding: 0.3rem 0.6rem;
    border: none;
    border-radius: 0.3rem;
    background-color: transparent;
    color: var(--background-text);
    font-size: 0.9rem;
    text-decoration: underline;
    text-underline-offset: 0.15em;
    cursor: pointer;
  }

  .library-rows {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }

  .library-rows > div {
    display: flex;
    min-width: 0;
  }

  .library-more {
    display: flex;
    justify-content: center;
    min-height: 2.6rem;
    padding-top: 0.6rem;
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
    gap: 0.6rem 1rem;
    padding: 0.8rem;
    border: solid 2px var(--secondary);
    border-radius: 0.5rem;
  }

  .library-state-buttons {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 0.5rem;
    margin-left: auto;
  }

  /* The mini player's own buttons, given to it by this page: Open and Download. */
  :global(.library-mini-button) {
    display: flex;
    flex-shrink: 0;
    justify-content: center;
    align-items: center;
    width: 2.4rem;
    height: 2.4rem;
    padding: 0;
    border: none;
    border-radius: 0.3rem;
    background-color: var(--primary-layer-15);
    color: var(--primary-text);
    font-size: 1rem;
    cursor: pointer;
  }

  .library-mini-has {
    background-color: var(--accent);
    color: var(--accent-text);
  }

  @media (hover: hover) {
    :global(.library-mini-button:hover) {
      filter: brightness(1.1);
    }
  }

  /* Upright, height is not what runs out: the chosen filters wrap rather than scroll. */
  @media screen and (orientation: portrait) {
    .library-chosen-chips {
      flex-wrap: wrap;
      overflow-x: visible;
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

  /* A phone held upright: the filters' word gives its place to the search, and stays the button's
     name for screen readers. */
  @media screen and (max-width: 480px) {
    .library-filters-word {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
  }
</style>
