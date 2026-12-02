<svelte:options css="injected" />

<script module lang="ts">
  import type { LibrarySong } from '$lib/music/contract';

  /** Names a Published Song's listen: every Listen button and the mini player share it. */
  export function listenKeyOf(song: Pick<LibrarySong, 'id' | 'version'>): string {
    return `library:${song.id}:${song.version}`;
  }

  /** The address of a Published Song's own page. */
  export function songPageOf(id: string): string {
    return `/library/song?id=${encodeURIComponent(id)}`;
  }

  /** The address of an author's profile. */
  export function authorPageOf(id: string): string {
    return `/library/author?id=${encodeURIComponent(id)}`;
  }

  /**
   * The count a written short number agrees with: "1.3K" is a count of thousands, which the words
   * after it agree with as a round number does, not as 1282 would.
   */
  export function shownCount(count: number): number {
    return count < 1000 ? count : Number(count.toPrecision(2));
  }

  /** The name an author is shown by: the one their profile gives, else their handle. */
  export function authorName(author: LibrarySong['author']): string {
    return author.displayName ?? `@${author.handle}`;
  }
</script>

<script lang="ts">
  /**
   * A song of the Song Library as its list shows it (the interface study, 3.4), built from the
   * App's song-row classes, in two lines. The first: the Listen button (or, where the row is
   * given `onPlay`, a play button that plays the song where the row is, and no listen), the title
   * (to the song's page) and the original artist, a mark when the song was made for the other game, and on the
   * right, at fixed widths so that the rows line up, the Complexity, the length, the average of
   * the Reviews ("New" while there are too few and the song is new, else nothing: isNewSong) and
   * Download. The second: who published it (to their profile), its first two instruments, and its
   * Downloads. In a narrow row the Complexity and the average, or "New", move to the end of the
   * second line, so that the title keeps the first. A song
   * the person already has from it shows a check in the place of Download, which opens their song
   * in the Player.
   */
  import IconDownload from '~icons/fa6-solid/download';
  import IconCheck from '~icons/fa6-solid/check';
  import IconSpinner from '~icons/fa6-solid/spinner';
  import IconPlay from '~icons/fa6-solid/play';
  import IconMusic from '~icons/fa6-solid/music';
  import AppLink from '../../AppLink.svelte';
  import SongActionButton from '../../inputs/SongActionButton.svelte';
  import Tooltip from '../../utility/Tooltip.svelte';
  import { hasTooltip } from '../../utility/tooltip';
  import ListenButton from '../ListenButton.svelte';
  import ComplexityMark from './ComplexityMark.svelte';
  import { REVIEW_AVERAGE_MIN, type Game } from '$lib/music/contract';
  import { APP_NAMES } from '$lib/music/messages';
  import { music } from '$lib/music/switch.svelte';
  import { readSongFile } from '$lib/music/library/kept';
  import { isNewSong } from '$lib/music/library/newSong';
  import { songTime } from '$lib/music/listen/time';
  import type { ListenRequest } from '$stores/ListenStore.svelte';
  import { language, t, tInstrument } from '$i18n/binding.svelte';

  /** The games' marks, their own names in every language. */
  const GAME_MARKS = { sky: 'Sky', genshin: 'Genshin' } as const satisfies Readonly<
    Record<Game, string>
  >;
  /** How many instruments the second line names before it counts the rest. */
  const INSTRUMENTS_SHOWN = 2;

  let {
    song,
    game,
    downloaded,
    downloading,
    onDownload,
    onOpen,
    onTitle,
    onPlay,
    playing = false,
    unavailable = null,
    withAuthor = true,
  }: {
    song: LibrarySong;
    /** The App's own game. */
    game: Game;
    /** The ID of the person's song Downloaded from it, or null when they have none. */
    downloaded: string | null;
    /** Whether a Download of it is under way. */
    downloading: boolean;
    onDownload: (song: LibrarySong) => void;
    /** Opens the person's song Downloaded from `song` in the Player. */
    onOpen: (song: LibrarySong) => void;
    /** What pressing the title does instead of opening the song's page: the Player's own tab plays it. */
    onTitle?: (song: LibrarySong) => void;
    /**
     * What the play button does in the place of Listen: the Player's own tab plays the song on its
     * keyboard, so that a row there has one way to play, which the Player can stop.
     */
    onPlay?: (song: LibrarySong) => void;
    /** Whether the song `onPlay` asked for is loading. */
    playing?: boolean;
    /** Why Download cannot be pressed now, such as no connection; null when it can. */
    unavailable?: string | null;
    /** False on the author's own page, where every row's author is the page's. */
    withAuthor?: boolean;
  } = $props();

  const otherGame = $derived(song.facts.game !== game);
  const author = $derived(authorName(song.author));
  const average = $derived(
    song.reviews.count >= REVIEW_AVERAGE_MIN && song.reviews.overall !== null
      ? song.reviews.overall
      : null
  );
  const fresh = $derived(average === null && isNewSong(song, Date.now()));
  const numbers = $derived({
    average: new Intl.NumberFormat(language(), {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    }),
    whole: new Intl.NumberFormat(language()),
    short: new Intl.NumberFormat(language(), { notation: 'compact', maximumFractionDigits: 1 }),
  });
  const length = $derived(songTime(song.facts.lengthMs / 1000, language()));
  const instruments = $derived.by(() => {
    const names = [...new Set(song.facts.instruments)];
    const shown = names.slice(0, INSTRUMENTS_SHOWN).map(tInstrument).join(', ');
    const rest = names.length - INSTRUMENTS_SHOWN;
    return rest > 0 ? `${shown} +${numbers.whole.format(rest)}` : shown;
  });

  const request: ListenRequest = $derived({
    key: listenKeyOf(song),
    name: song.title,
    author,
    lengthS: song.facts.lengthMs / 1000,
    page: songPageOf(song.id),
    song: async () => {
      const service = music.service;
      if (service === null) throw new Error('the Song Library is off');
      const file = await readSongFile(service, song);
      if (!file.ok) throw new Error(`the file did not come: ${file.error?.code ?? 'no song'}`);
      return file.song;
    },
  });

  function press() {
    if (downloaded === null && unavailable !== null) return;
    if (downloaded !== null) onOpen(song);
    else if (!downloading) onDownload(song);
  }
</script>

<div
  class={['song-row', 'library-row', { 'library-row-no-author': !withAuthor }]}
  data-library-song={song.id}
>
  {#if onPlay !== undefined}
    <SongActionButton
      class="library-row-listen"
      ariaLabel={t('library_reading:play_song', { song_name: song.title })}
      tooltip={t('common:play')}
      onclick={() => onPlay(song)}
    >
      {#if playing}<IconSpinner class="listen-spinner" />{:else}<IconPlay />{/if}
    </SongActionButton>
  {:else}
    <ListenButton song={request} class="library-row-listen" />
  {/if}
  <div class="library-row-main">
    <div class="library-row-first">
      {#if onTitle !== undefined}
        <button
          class={['library-row-title', 'library-row-title-play']}
          aria-label={t('library_reading:play_song', { song_name: song.title })}
          onclick={() => onTitle(song)}
          ><IconMusic class="library-row-title-icon" aria-hidden="true" />{song.title}</button
        >
      {:else}
        <AppLink class="library-row-title" href={songPageOf(song.id)}>{song.title}</AppLink>
      {/if}
      {#if song.artist !== null}
        <span class="library-row-artist">{song.artist}</span>
      {/if}
      {#if otherGame}
        <span
          class={['library-row-game', hasTooltip(true)]}
          role="note"
          aria-label={t('library:other_game', { app: APP_NAMES[song.facts.game] })}
        >
          {GAME_MARKS[song.facts.game]}
          <Tooltip style="left:0;width:max-content;max-width:14rem">
            {t('library:other_game', { app: APP_NAMES[song.facts.game] })}
          </Tooltip>
        </span>
      {/if}
    </div>
    <div class="library-row-second">
      {#if withAuthor}
        <AppLink
          class="library-row-author"
          href={authorPageOf(song.author.id)}
          aria-label={t('library:songs_by', { name: author })}
        >
          {#if song.author.displayName !== null}
            <span class="library-row-author-name">{song.author.displayName}</span>
          {/if}
          <span
            class={[
              'library-row-handle',
              { 'library-row-handle-named': song.author.displayName !== null },
            ]}>@{song.author.handle}</span
          >
        </AppLink>
      {/if}
      {#if instruments !== ''}
        <span class="library-row-instruments">{instruments}</span>
      {/if}
      <span class="library-row-downloads">
        <span class="library-row-downloads-words">
          {t('library:downloads', {
            count: shownCount(song.downloads),
            number: numbers.short.format(song.downloads),
          })}
        </span>
        <span class="library-row-downloads-short" aria-hidden="true">
          <IconDownload />{numbers.short.format(song.downloads)}
        </span>
      </span>
    </div>
    <div class="library-row-facts">
      <ComplexityMark level={song.facts.complexity} />
      <span class="library-row-length" aria-label={t('library:length_of', { time: length })}>
        {length}
      </span>
      {#if average !== null}
        <span
          class={['library-row-average', hasTooltip(true)]}
          role="note"
          aria-label={`★ ${numbers.average.format(average)}. ${t('library:average_of', { count: song.reviews.count, number: numbers.whole.format(song.reviews.count) })}`}
        >
          ★ {numbers.average.format(average)}
          <Tooltip style="right:0;width:max-content;max-width:12rem">
            {t('library:average_of', {
              count: song.reviews.count,
              number: numbers.whole.format(song.reviews.count),
            })}
          </Tooltip>
        </span>
      {:else if fresh}
        <span
          class={['library-row-average', 'library-row-new', hasTooltip(true)]}
          role="note"
          aria-label={t('library:new_song_label')}
        >
          {t('library:new_song')}
          <Tooltip style="right:0;width:max-content;max-width:12rem">
            {t('library:few_reviews')}
          </Tooltip>
        </span>
      {:else}
        <!-- Too few Reviews on a song that is not new: nothing, its place kept in a wide row. -->
        <span class={['library-row-average', 'library-row-no-average']} aria-hidden="true"></span>
      {/if}
    </div>
  </div>
  <button
    class={[
      'song-button',
      'library-row-download',
      hasTooltip(true),
      { 'library-row-has': downloaded !== null },
    ]}
    aria-label={downloaded !== null
      ? t('library:open_in_player', { song_name: song.title })
      : downloading
        ? t('library:downloading', { song_name: song.title })
        : unavailable !== null
          ? `${t('library:download_song', { song_name: song.title })}. ${unavailable}`
          : t('library:download_song', { song_name: song.title })}
    aria-busy={downloading}
    aria-disabled={downloaded === null && unavailable !== null ? 'true' : undefined}
    onclick={press}
  >
    {#if downloaded !== null}
      <IconCheck />
    {:else if downloading}
      <IconSpinner class="listen-spinner" />
    {:else}
      <IconDownload />
    {/if}
    <Tooltip style="right:0;white-space:nowrap">
      {downloaded !== null ? t('library:in_your_songs') : (unavailable ?? t('common:download'))}
    </Tooltip>
  </button>
</div>

<style>
  .library-row {
    container-type: inline-size;
    container-name: library-row;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
    min-height: 3.2rem;
  }

  .library-row :global(.library-row-listen) {
    flex-shrink: 0;
    margin-right: 0;
  }

  /* The row's own spinners turn by themselves: a row may be shown with no Listen button, whose
     spinner rule (ListenButton.svelte) is in the page only while one is. */
  .library-row :global(.listen-spinner) {
    animation: library-row-spinner-turn 1.2s linear infinite;
  }

  @keyframes library-row-spinner-turn {
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .library-row :global(.listen-spinner) {
      animation: none;
    }
  }

  /* The two lines on the left and the facts on the right, across both; in a narrow row the facts
     end the second line instead (below). */
  .library-row-main {
    display: grid;
    flex: 1;
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas:
      'first facts'
      'second facts';
    align-items: center;
    gap: 0.1rem 0.5rem;
    min-width: 0;
  }

  .library-row-first,
  .library-row-second {
    display: flex;
    align-items: baseline;
    gap: 0.45rem;
    min-width: 0;
    white-space: nowrap;
  }

  .library-row-first {
    grid-area: first;
  }

  .library-row-second {
    grid-area: second;
  }

  .library-row-first :global(.library-row-title) {
    flex-shrink: 1;
    min-width: 2rem;
    overflow: hidden;
    color: inherit;
    font-size: 1rem;
    text-decoration: none;
    text-overflow: ellipsis;
  }

  .library-row-artist {
    flex-shrink: 3;
    min-width: 0;
    overflow: hidden;
    font-size: 0.9rem;
    opacity: 0.7;
    text-overflow: ellipsis;
  }

  .library-row-game {
    flex-shrink: 0;
    align-self: center;
    padding: 0 0.4rem;
    border-radius: 3rem;
    background-color: var(--secondary);
    color: var(--secondary-text);
    font-size: 0.7rem;
    line-height: 1.3rem;
  }

  .library-row-second {
    font-size: 0.8rem;
    opacity: 0.8;
  }

  .library-row-second > :global(*) {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .library-row-second > :global(* + *)::before {
    content: '·';
    margin-right: 0.45rem;
  }

  .library-row-second :global(.library-row-author) {
    flex-shrink: 1;
    color: inherit;
    text-decoration: none;
  }

  .library-row-instruments {
    flex-shrink: 2;
  }

  .library-row-downloads {
    flex-shrink: 0;
  }

  .library-row-downloads-short {
    display: none;
  }

  .library-row-author-name {
    margin-right: 0.3rem;
  }

  .library-row-handle {
    opacity: 0.85;
  }

  .library-row-first :global(.library-row-title:focus-visible),
  .library-row-second :global(.library-row-author:focus-visible) {
    outline: solid 2px var(--accent);
    outline-offset: 1px;
    border-radius: 0.2rem;
  }

  @media (hover: hover) {
    .library-row-first :global(.library-row-title:hover),
    .library-row-second :global(.library-row-author:hover) {
      text-decoration: underline;
      text-underline-offset: 0.15em;
    }
  }

  /* Fixed widths, so that the facts of every row stand in columns. */
  .library-row-facts {
    grid-area: facts;
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: 0.5rem;
    font-size: 0.85rem;
    font-variant-numeric: tabular-nums;
  }

  .library-row-length {
    width: 2.4rem;
    text-align: right;
  }

  .library-row-average {
    min-width: 2.6rem;
    white-space: nowrap;
  }

  /* "New": too few Reviews for an average on a new song, said quietly where the average would be. */
  .library-row-new {
    font-size: 0.75rem;
    opacity: 0.6;
  }

  .library-row-download {
    flex-shrink: 0;
    margin-right: 0;
    background-color: var(--primary-layer-15);
  }

  .library-row-has {
    background-color: var(--accent);
    color: var(--accent-text);
  }

  .library-row-download[aria-disabled='true'] {
    opacity: 0.6;
    cursor: not-allowed;
  }

  /* The title as a button, for the Player's tab: it reads as the title a link would be. */
  .library-row-title-play {
    padding: 0;
    border: none;
    background: none;
    font: inherit;
    text-align: left;
    white-space: nowrap;
    cursor: pointer;
  }

  /* A note before the title: pressing it plays the song on the Player's keyboard. */
  .library-row-title-play :global(.library-row-title-icon) {
    margin-right: 0.35rem;
    font-size: 0.8em;
    vertical-align: -0.05em;
    opacity: 0.8;
  }

  /* A narrow row (a phone held upright, the Player's Library tab): the length and the instruments
     give their place to the title and the Downloads, which need it more; the song's page has them.
     The Complexity and the average, or "New", end the second line, so that the title has the whole
     first; the empty place of an average not shown goes. */
  @container library-row (max-width: 30rem) {
    .library-row-main {
      grid-template-areas:
        'first first'
        'second facts';
    }

    .library-row-facts {
      gap: 0.4rem;
      font-size: 0.8rem;
    }

    .library-row-average {
      width: auto;
    }

    .library-row-no-average,
    .library-row-length,
    .library-row-instruments,
    .library-row-artist,
    .library-row-handle-named {
      display: none;
    }

    .library-row-second :global(.library-row-author) {
      flex-shrink: 1;
    }

    /* With no author to name, the instruments have the room. */
    .library-row-no-author .library-row-instruments {
      display: inline;
    }

    .library-row-downloads {
      flex-shrink: 0;
    }

    /* The Downloads as the number beside the download icon, the words still their name for
       screen readers: nothing on the line is cut in the middle of a word. */
    .library-row-downloads-words {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }

    .library-row-downloads-short {
      display: inline-flex;
      align-items: center;
      gap: 0.25rem;
    }

    .library-row-downloads-short :global(svg) {
      font-size: 0.7rem;
    }
  }
</style>
