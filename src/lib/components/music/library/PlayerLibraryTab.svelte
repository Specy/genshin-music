<svelte:options css="injected" />

<script lang="ts">
  /**
   * The Player's Library tab while the music switch is on (the interface study, 3.4; the owner's
   * choice 5; the addition A2): a compact head with its title and "Full library", the way to the
   * library's page, always in reach; a quick search of the Song Library; and its first songs as the
   * library's song cards, fitted to the panel (LibrarySongRow). A card has one way to play: its play
   * button and its title, marked with a note, both play the song on the Player's keyboard at once,
   * without keeping it, as the old tab did, where the Player's own controls stop it; nothing here
   * starts a listen, which the Player's page has no mini player to stop. Download takes it into the
   * person's songs. A song plays once loaded only if the person still wants it (playLoaded).
   * The library is read only once the tab is open. Placed behind the switch (MusicPart, in
   * PlayerMenu.svelte), which shows its rows' shapes while the switch starts and hides the tab
   * when the switch stays off (musicComing). The Sheet Visualizer has the same
   * tab, its songs' sheets shown in the place of playing them (`picked`, `openedAs`).
   */
  import { onMount, untrack, type Component } from 'svelte';
  import { game } from '$game';
  import IconSearch from '~icons/fa6-solid/magnifying-glass';
  import IconSpinner from '~icons/fa6-solid/spinner';
  import IconXmark from '~icons/fa6-solid/xmark';
  import IconBookOpen from '~icons/fa6-solid/book-open';
  import AppButton from '../../inputs/AppButton.svelte';
  import AppLink from '../../AppLink.svelte';
  import Tooltip from '../../utility/Tooltip.svelte';
  import { hasTooltip } from '../../utility/tooltip';
  import LibraryPlaceholder from './LibraryPlaceholder.svelte';
  import LibrarySongRow from './LibrarySongRow.svelte';
  import ReaderCheck from './ReaderCheck.svelte';
  import { songService } from '$core/Services/SongService';
  import { ComposedSong } from '$core/Songs/ComposedSong.svelte';
  import { RecordedSong } from '$core/Songs/RecordedSong';
  import { logger } from '$stores/LoggerStore.svelte';
  import { playerStore } from '$stores/PlayerStore.svelte';
  import { songsStore } from '$stores/SongsStore.svelte';
  import { LIBRARY_SEARCH_MAX, type LibrarySong, type MusicError } from '$lib/music/contract';
  import { musicGameOf } from '$lib/music/accountView';
  import { music } from '$lib/music/switch.svelte';
  import { downloadedSongs, downloadsUnderWay } from '$lib/music/library/download';
  import { readSongFile } from '$lib/music/library/kept';
  import { isListeningRefusal } from '$lib/music/library/readerPass';
  import { downloadAndSay, errorText, songOfFile } from '$lib/music/library/songActions';
  import {
    EMPTY_VIEW,
    emptyListKey,
    libraryAddress,
    queryOf,
    readSearch,
    SEARCH_WORD_MIN,
    searchTooShort,
  } from '$lib/music/library/view';
  import { APP_NAMES } from '$lib/music/messages';
  import { language, t } from '$i18n/binding.svelte';
  import { emit } from '$lib/telemetry';
  import { SearchCount } from '$lib/music/library/libraryEvents';

  /** How many songs the tab shows: the library's page has the rest. */
  const QUICK_SONGS = 10;
  /** How long the search waits after the last key before it runs, as the library's page does. */
  const SEARCH_WAIT_MS = 400;

  let {
    open,
    play,
    recording = false,
    picked,
    openedAs = 'play',
  }: {
    /** Whether the tab is shown: the library is read only then. */
    open: boolean;
    /** Plays a song on the Player's keyboard, from its start (or shows its sheet: `picked`). */
    play: (song: RecordedSong | ComposedSong, start: number) => void;
    /** Whether the Player is recording notes: a song played would take the recording's place. */
    recording?: boolean;
    /** What a row's buttons say where `play` does not play the song (LibrarySongRow's `picked`). */
    picked?: {
      readonly icon: Component;
      readonly label: string;
      readonly name: (title: string) => string;
    };
    /** How a song opened from the tab is counted (library.song.opened). */
    openedAs?: 'play' | 'sheet';
  } = $props();

  type Listed =
    | { readonly kind: 'ready'; readonly songs: readonly LibrarySong[] }
    | { readonly kind: 'limited'; readonly error: MusicError }
    | { readonly kind: 'offline' | 'failed' };

  const appGame = musicGameOf(game.id);

  /** What is typed, and the search it ran, once the person stopped typing or pressed Enter. */
  let typed = $state('');
  let search = $state('');
  let searchTimer: ReturnType<typeof setTimeout> | null = null;

  /** Raised to read the songs again: "Try again", back online. */
  let reads = $state(0);
  let requests = 0;
  /** The newest request's number: an answer to an older one is never shown. */
  const request = $derived.by(() => {
    void search;
    void reads;
    void music.service;
    return ++requests;
  });
  /** The request last sent, so that opening the tab again does not send it twice. */
  let sent = 0;
  /** Each search answered, counted once per new text (library.search). */
  const searches = new SearchCount();
  let answer = $state.raw<{
    readonly request: number;
    readonly search: string;
    readonly listed: Listed;
  } | null>(null);
  const fetching = $derived(open && (answer === null || answer.request !== request));
  const shown = $derived(answer !== null ? answer.listed : null);
  const shownSearch = $derived(answer?.search ?? search);
  /** Whether a new search is debouncing or in flight while the previous results stay shown. */
  const waiting = $derived(
    readSearch(typed) !== search || (answer !== null && answer.request !== request)
  );
  /** Something typed with no word long enough to search: nothing is searched, and the tab says so. */
  const tooShort = $derived(searchTooShort(typed));
  /** With no song to show: none match the search, or there are none for this App's game. */
  const emptyWords = $derived(
    t(emptyListKey({ ...EMPTY_VIEW, search: shownSearch }), {
      app: APP_NAMES[appGame ?? 'genshin'],
    })
  );
  /** What the words say, for one status that stays in the tab: the songs shown, or that none are. */
  const status = $derived(
    tooShort
      ? t('library:search_too_short', { count: SEARCH_WORD_MIN })
      : waiting || shown?.kind !== 'ready'
        ? ''
        : shown.songs.length > 0
          ? t('library:shown_count', {
              number: new Intl.NumberFormat(language()).format(shown.songs.length),
            })
          : emptyWords
  );

  // On the server (Node's and the Worker's navigator have no onLine) it is online.
  let online = $state(typeof navigator === 'undefined' || navigator.onLine !== false);
  /** The person's songs Downloaded from each Published Song, read from their songs. */
  let downloads: ReadonlyMap<string, string> = $state.raw(new Map());
  let downloadReads = 0;
  /** The song whose title was pressed, until it plays or fails: a second press waits for it. */
  let playing = $state<string | null>(null);
  /** The last song the tab gave the Player, as the Player holds it, and the row it came from. */
  let started = $state.raw<{ id: string; song: RecordedSong | ComposedSong } | null>(null);
  /**
   * The row whose song the Player is running in a mode that pauses (play or approaching), and
   * whether it is paused: its play button pauses and resumes the run in the place of playing it
   * again, so that the person can listen through the list from here. Another song, a stop or
   * practice (whose notes wait for the person) gives the row its play button back.
   */
  const current = $derived.by(() => {
    if (openedAs !== 'play' || picked !== undefined || started === null) return null;
    const run = playerStore.state;
    if (run.song !== started.song || (run.eventType !== 'play' && run.eventType !== 'approaching'))
      return null;
    return { id: started.id, paused: run.paused };
  });

  /** The row's play button: pauses or resumes the song it is running, or plays it. */
  function pressPlay(song: LibrarySong) {
    if (current !== null && current.id === song.id) {
      emit('player.pause.toggled', { detail: current.paused ? 'resumed' : 'paused' });
      playerStore.togglePause();
      return;
    }
    void playLoaded(song, () => publishedSong(song));
  }

  let alive = true;
  onMount(() => () => {
    alive = false;
    if (searchTimer !== null) clearTimeout(searchTimer);
  });

  // The songs of the search, read once the tab is open, and again with each new request.
  $effect(() => {
    if (!open) return;
    const asked = { request, search: untrack(() => search), service: untrack(() => music.service) };
    untrack(() => {
      if (sent === asked.request) return;
      sent = asked.request;
      void readList(asked);
    });
  });

  // Which songs the person has from the library, read again whenever their songs change.
  $effect(() => {
    void songsStore.songs.map((song) => song.id).join();
    untrack(() => void readDownloads());
  });

  async function readList(asked: {
    request: number;
    search: string;
    service: typeof music.service;
  }) {
    if (asked.service === null || appGame === null) return;
    let listed: Listed;
    try {
      const query = queryOf({ ...EMPTY_VIEW, search: asked.search }, appGame);
      const got = await asked.service.public.songs.list({ ...query, limit: QUICK_SONGS });
      listed = got.ok
        ? { kind: 'ready', songs: got.value.songs }
        : got.error.code === 'RATE_LIMITED'
          ? { kind: 'limited', error: got.error }
          : { kind: got.error.code === 'NO_ANSWER' && !online ? 'offline' : 'failed' };
    } catch (error) {
      console.error('library: the songs were not read', error);
      listed = { kind: online ? 'failed' : 'offline' };
    }
    if (!alive || asked.request !== request) return;
    answer = { request: asked.request, search: asked.search, listed };
    if (listed.kind === 'ready') searches.answered(asked.search, listed.songs.length);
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

  function type(text: string) {
    typed = text;
    if (searchTimer !== null) clearTimeout(searchTimer);
    searchTimer = setTimeout(runSearch, SEARCH_WAIT_MS);
  }

  function runSearch() {
    if (searchTimer !== null) clearTimeout(searchTimer);
    searchTimer = null;
    search = readSearch(typed);
  }

  function clearSearch() {
    typed = '';
    runSearch();
  }

  /**
   * Plays on the keyboard the song `load` gives, from a title or the person's own copy alike, once
   * it has loaded, only if the person still wants it: the tab is still open, no notes are being
   * recorded, and nothing else was started in the Player since the press. Otherwise it does
   * nothing, and says so when the reason is a recording, whose Stop playing would hide.
   */
  async function playLoaded(
    song: LibrarySong,
    load: () => Promise<RecordedSong | ComposedSong | null>
  ) {
    if (playing !== null) return;
    if (recording) {
      logger.warn(t('toast:recording_on'), t('library_reading:recording'));
      return;
    }
    const pressed = playerStore.state.key;
    playing = song.id;
    logger.showPill(t('logs:loading_song'), { spinner: true });
    try {
      const loaded = await load();
      if (loaded === null || !alive || !open) return;
      if (recording) {
        logger.warn(t('toast:recording_on'), t('library_reading:recording'));
        return;
      }
      if (playerStore.state.key !== pressed) return;
      play(loaded, 0);
      started = { id: song.id, song: loaded };
      emit('library.song.opened', { detail: openedAs });
    } finally {
      playing = null;
      logger.hidePill();
    }
  }

  /** The Published Song, to play without keeping it, converted when it is the other game's. */
  async function publishedSong(song: LibrarySong): Promise<RecordedSong | ComposedSong | null> {
    const service = music.service;
    if (service === null) return null;
    try {
      const read = await readSongFile(service, song);
      const opened = read.ok ? songOfFile(song, read.song) : null;
      if (opened === null) {
        // A refusal of the Listening Limit is said by its own question.
        if (!read.ok && isListeningRefusal(read.error)) return null;
        logger.error(
          t('toast:cant_open_song'),
          read.ok || read.error === null
            ? t('library:not_a_song', { song_name: song.title })
            : errorText(read.error)
        );
        return null;
      }
      if (opened.lostNotes)
        logger.warn(t('toast:notes_wont_play'), t('logs:converted_song_stranded_notes'));
      return opened.song;
    } catch (error) {
      console.error('library: the song was not played', error);
      logger.error(t('toast:cant_open_song'), t('library:not_a_song', { song_name: song.title }));
      return null;
    }
  }

  async function download(song: LibrarySong) {
    const service = music.service;
    if (service === null || downloadsUnderWay.has(song.id) || downloads.has(song.id)) return;
    await downloadAndSay(service, song);
    await readDownloads();
  }

  /** The person's own song Downloaded from `song`, once their songs are looked at again. */
  async function downloadedSong(song: LibrarySong): Promise<RecordedSong | ComposedSong | null> {
    const found = await readDownloads();
    const id = found?.get(song.id);
    if (id === undefined) return null;
    try {
      const stored = await songService.getSongById(id);
      const parsed = stored === null ? null : songService.parseSong(stored);
      return parsed instanceof RecordedSong || parsed instanceof ComposedSong ? parsed : null;
    } catch (error) {
      console.error('library: the song Downloaded did not open', error);
      return null;
    }
  }

  const libraryHref = $derived.by(() => {
    const query = libraryAddress({ ...EMPTY_VIEW, search }).toString();
    return query === '' ? '/library' : `/library?${query}`;
  });
</script>

<svelte:window
  ononline={() => {
    online = true;
    if (shown?.kind === 'offline' || shown?.kind === 'failed') reads += 1;
  }}
  onoffline={() => (online = false)}
/>

<div class="library-tab">
  <div class="library-tab-head">
    <h2 class="library-tab-title">{t('library:title')}</h2>
    <AppLink href={libraryHref} class={['app-button', 'app-button-with-icon', 'library-tab-open']}>
      <IconBookOpen aria-hidden="true" />
      {t('library_reading:full_library')}
    </AppLink>
  </div>
  <div class={['library-tab-search', { 'library-tab-search-on': typed !== '' }]} role="search">
    <span class="library-tab-search-glass" aria-hidden="true">
      {#if fetching && shown !== null}
        <IconSpinner class="library-tab-spinner" />
      {:else}
        <IconSearch />
      {/if}
    </span>
    <input
      type="search"
      enterkeyhint="search"
      maxlength={LIBRARY_SEARCH_MAX}
      placeholder={t('library:search_placeholder')}
      aria-label={t('library:search_label')}
      aria-describedby={tooShort ? 'library-tab-search-hint' : undefined}
      value={typed}
      oninput={(event) => type(event.currentTarget.value)}
      onkeydown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          runSearch();
        }
      }}
    />
    {#if typed !== ''}
      <button
        class={['library-tab-search-icon', hasTooltip(true)]}
        aria-label={t('library:clear_search')}
        onclick={clearSearch}
      >
        <IconXmark />
        <Tooltip style="right:0;white-space:nowrap">{t('library:clear_search')}</Tooltip>
      </button>
    {/if}
  </div>
  <!-- Words too short are not searched (searchTooShort): the search waits for more of them. Always
       there, and seen only then, so that the songs under it never move as it comes and goes. -->
  <p
    id="library-tab-search-hint"
    class={['library-tab-search-hint', { 'library-tab-search-hint-on': tooShort }]}
    aria-hidden={!tooShort}
  >
    {t('library:search_too_short', { count: SEARCH_WORD_MIN })}
  </p>

  <div class="library-tab-status" role="status">{status}</div>
  <div
    class={['library-tab-list', { 'library-tab-list-waiting': waiting && shown !== null }]}
    aria-busy={shown === null || waiting}
  >
    {#if shown === null}
      <LibraryPlaceholder rows={3} list />
    {:else if shown.kind === 'ready'}
      {#if shown.songs.length === 0}
        <div class="library-tab-state">
          {emptyWords}
        </div>
      {:else}
        <ul class="library-tab-rows" aria-label={t('library:songs_label')}>
          {#each shown.songs as song (song.id)}
            <li aria-busy={playing === song.id}>
              <LibrarySongRow
                {song}
                game={appGame ?? 'genshin'}
                downloaded={downloads.get(song.id) ?? null}
                downloading={downloadsUnderWay.has(song.id)}
                unavailable={online ? null : t('library_song:offline')}
                playing={playing === song.id}
                playback={current?.id === song.id ? (current.paused ? 'paused' : 'playing') : null}
                {picked}
                onTitle={(chosen) => void playLoaded(chosen, () => publishedSong(chosen))}
                onPlay={pressPlay}
                onDownload={(chosen) => void download(chosen)}
                onOpen={(chosen) => void playLoaded(chosen, () => downloadedSong(chosen))}
              />
            </li>
          {/each}
        </ul>
      {/if}
    {:else if shown.kind === 'offline'}
      <div class="library-tab-state">{t('library:offline')}</div>
    {:else}
      <div class="library-tab-state">
        <span>{shown.kind === 'limited' ? errorText(shown.error) : t('library:no_answer')}</span>
        <AppButton onclick={() => (reads += 1)}>{t('library:try_again')}</AppButton>
      </div>
    {/if}
  </div>
</div>

<!-- The check of a reader with no sign-in, as on the library's pages: the tab reads files too. -->
<!-- The pass asked for once the open tab shows a song, to be ready by the first one played: the tab
     is there, closed, on every opening of the Player. -->
<ReaderCheck prepare={open && shown?.kind === 'ready' && shown.songs.length > 0} onIntent />

<style>
  .library-tab {
    display: flex;
    flex-direction: column;
    gap: 0.625rem;
    width: 100%;
  }

  /* The tab's title on the left and "Full library" on the right, on one line while they fit. */
  .library-tab-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.4rem 0.8rem;
  }

  /* A panel's heading, as the Song Library's pages size one. */
  .library-tab-title {
    margin: 0;
    font-size: 1.375rem;
    font-weight: 700;
    line-height: 1.2;
  }

  .library-tab-head :global(.library-tab-open) {
    min-width: unset;
    min-height: 2.75rem;
    margin-left: auto;
    padding: 0.4rem 0.875rem;
    border-radius: 0.625rem;
    font-weight: 700;
    text-decoration: none;
    white-space: nowrap;
  }

  .library-tab-head :global(.library-tab-open:focus-visible) {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  /* The library page's search field, fitted to the panel: its edge, a magnifier before the words,
     the accent outline while it holds a search, and a cross that clears it. */
  .library-tab-search {
    display: flex;
    box-sizing: border-box;
    align-items: center;
    min-width: 0;
    height: 2.75rem;
    border: 1px solid color-mix(in srgb, var(--primary-text) 16%, transparent);
    border-radius: 0.75rem;
    outline: solid 2px transparent;
    outline-offset: -2px;
    background-color: var(--primary);
    color: var(--primary-text);
    box-shadow:
      inset 0 1px 0 rgba(255, 255, 255, 0.05),
      0 0.625rem 1.375rem -1rem rgba(0, 0, 0, 0.7);
  }

  .library-tab-search-on {
    outline-color: var(--accent);
  }

  .library-tab-search:has(input:focus-visible) {
    outline-color: var(--icon-color);
  }

  .library-tab-search-glass {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    width: 1rem;
    margin-left: 0.875rem;
    color: var(--icon-color);
    font-size: 0.9rem;
  }

  .library-tab-search-glass :global(.library-tab-spinner) {
    animation: library-tab-spin 1.2s linear infinite;
  }

  @keyframes library-tab-spin {
    to {
      transform: rotate(360deg);
    }
  }

  /* The songs of the search before, while what is typed waits to be searched or answered. */
  .library-tab-list-waiting {
    opacity: 0.55;
    transition: opacity 0.2s;
  }

  @media (prefers-reduced-motion: reduce) {
    .library-tab-search-glass :global(.library-tab-spinner) {
      animation: none;
    }

    .library-tab-list-waiting {
      transition: none;
    }
  }

  /* Under the search, closer to it than the tab's gap, and its line is the space before the songs:
     the gap under it is taken back. Unseen while nothing is too short; the status says it to screen
     readers. */
  .library-tab-search-hint {
    margin: -0.25rem 0 -0.625rem 0.25rem;
    font-size: 0.9rem;
    opacity: 0.8;
    visibility: hidden;
  }

  .library-tab-search-hint-on {
    visibility: visible;
  }

  .library-tab-status {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  .library-tab-search input {
    flex: 1;
    min-width: 0;
    height: 100%;
    padding: 0 0.875rem 0 0.625rem;
    border: none;
    outline: none;
    background-color: transparent;
    color: inherit;
    font-family: inherit;
    font-size: 1rem;
    font-weight: 500;
    text-overflow: ellipsis;
  }

  .library-tab-search input::placeholder {
    color: var(--primary-text);
    opacity: 0.6;
  }

  .library-tab-search input::-webkit-search-cancel-button {
    display: none;
  }

  .library-tab-search-icon {
    display: flex;
    flex-shrink: 0;
    justify-content: center;
    align-items: center;
    width: 2.75rem;
    /* the field's height inside its edge */
    height: 100%;
    padding: 0;
    border: none;
    border-radius: calc(0.75rem - 1px);
    background-color: transparent;
    color: inherit;
    font-size: 0.95rem;
    cursor: pointer;
  }

  .library-tab-search-icon:focus-visible {
    outline: 2px solid var(--icon-color);
    outline-offset: -2px;
  }

  @media (hover: hover) {
    .library-tab-search-icon:hover {
      filter: brightness(1.1);
    }
  }

  /* One card under the other, the panel's width, so that a card's right edge lines up with the
     search field's. A card's "New" tag lies across its top edge, within its width. */
  .library-tab-rows {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .library-tab-rows > li {
    display: flex;
    min-width: 0;
  }

  .library-tab-state {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    padding: 0.75rem 0.875rem;
    border: solid 1px var(--secondary);
    border-radius: var(--radius-card);
    font-weight: 500;
  }
</style>
