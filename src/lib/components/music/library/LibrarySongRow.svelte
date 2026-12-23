<svelte:options css="injected" />

<script module lang="ts">
  import type { Game, LibrarySong } from '$lib/music/contract';
  import type { ListenRequest } from '$stores/ListenStore.svelte';
  import { music } from '$lib/music/switch.svelte';
  import { readSongFile } from '$lib/music/library/kept';
  import { authorPageOf, songPageOf } from '$lib/music/library/addresses';
  import { isListeningRefusal } from '$lib/music/library/readerPass';
  import { READS_FILE_MARK } from '$lib/music/library/readsFile';
  import { SaidRefusal } from '$lib/music/library/saidRefusal';

  /** The games' marks, their own names in every language. */
  export const GAME_MARKS = { sky: 'Sky', genshin: 'Genshin' } as const satisfies Readonly<
    Record<Game, string>
  >;

  /** Names a Published Song's listen: every Listen button and the mini player share it. */
  export function listenKeyOf(song: Pick<LibrarySong, 'id' | 'version'>): string {
    return `library:${song.id}:${song.version}`;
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

  /** What the Listen of a Published Song plays: its file, read from the Song Library when pressed. */
  export function listenRequestOf(song: LibrarySong): ListenRequest {
    return {
      key: listenKeyOf(song),
      name: song.title,
      author: authorName(song.author),
      lengthS: song.facts.lengthMs / 1000,
      page: songPageOf(song),
      song: async () => {
        const service = music.service;
        if (service === null) throw new Error('the Song Library is off');
        const file = await readSongFile(service, song);
        if (!file.ok)
          throw isListeningRefusal(file.error)
            ? new SaidRefusal(file.error.code)
            : new Error(`the file did not come: ${file.error?.code ?? 'no song'}`);
        return file.song;
      },
    };
  }
</script>

<script lang="ts">
  /**
   * A Published Song in the Player's Library tab (and wherever a page still lists one this way): the
   * Song Library's card (SongCard.svelte) fitted to a menu panel, opaque on the panel's own colour
   * rather than see-through. The first row: the round play button, the title with the original
   * artist and the other game's mark, under it the author (to their profile) and a small pill of
   * the first instruments, and Download on the right. The second, a darker strip of four columns:
   * the average of the Reviews, the Downloads, the length and the Complexity, its word before its
   * diamonds. A song with no average keeps its column empty, and the diamonds end the strip, so
   * that every fact stands at the same place on every row. A new song with too few Reviews
   * (isNewSong) wears the "New" tag across its top edge. Where the row is given
   * `onPlay` its button plays the song where the row is, without a listen, and `onTitle` makes the
   * title play it too; otherwise they are Listen and a link to the song's page.
   * A song the person already has from it shows a check in the place of Download, which opens
   * their song in the Player. In a narrow row the artist and the Complexity's word give way. On a
   * phone the play button is smaller, with room round it, as the song card's; Download stands as
   * far from the row's right edge as from its top.
   */
  import IconDownload from '~icons/lucide/arrow-down-to-line';
  import IconCheck from '~icons/lucide/check';
  import IconClock from '~icons/lucide/clock';
  import IconStar from '~icons/fa6-solid/star';
  import IconSpinner from '~icons/fa6-solid/spinner';
  import type { Component } from 'svelte';
  import IconPlay from '~icons/fa6-solid/play';
  import IconPause from '~icons/fa6-solid/pause';
  import AppLink from '../../AppLink.svelte';
  import Tooltip from '../../utility/Tooltip.svelte';
  import { hasTooltip } from '../../utility/tooltip';
  import ListenButton from '../ListenButton.svelte';
  import ComplexityMark from './ComplexityMark.svelte';
  import { REVIEW_AVERAGE_MIN } from '$lib/music/contract';
  import { APP_NAMES } from '$lib/music/messages';
  import { isNewSong } from '$lib/music/library/newSong';
  import { songTime } from '$lib/music/listen/time';
  import { language, t, tInstrument } from '$i18n/binding.svelte';

  /** How many instruments the row names before "…", as a song card does. */
  const INSTRUMENTS_SHOWN = 3;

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
    playback = null,
    picked,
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
    /**
     * Whether the Player is running this row's song, playing or paused: its play button is then in
     * the accent colour, a pause while it plays, and `onPlay` pauses or resumes it. Null otherwise.
     */
    playback?: 'playing' | 'paused' | null;
    /**
     * What `onPlay`, `onTitle` and `onOpen` do where it is not playing the song (the Sheet
     * Visualizer's tab shows its sheet): its icon, its word under the pointer, and the name of its
     * buttons for a song, `title`. Left out, they play it.
     */
    picked?: {
      readonly icon: Component;
      readonly label: string;
      readonly name: (title: string) => string;
    };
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
    return names.length > INSTRUMENTS_SHOWN ? `${shown}…` : shown;
  });

  const request = $derived(listenRequestOf(song));

  function press() {
    if (downloaded === null && unavailable !== null) return;
    if (downloaded !== null) onOpen(song);
    else if (!downloading) onDownload(song);
  }
</script>

<div class={['library-row', { 'library-row-no-author': !withAuthor }]} data-library-song={song.id}>
  <div class="library-row-top">
    {#if onPlay !== undefined}
      <button
        type="button"
        class={[
          'library-row-listen',
          'library-row-play',
          { 'library-row-play-current': playback !== null },
          hasTooltip(true),
        ]}
        {...READS_FILE_MARK}
        aria-label={playback === 'playing'
          ? t('common:pause')
          : playback === 'paused'
            ? t('common:play')
            : (picked?.name(song.title) ??
              t('library_reading:play_song', { song_name: song.title }))}
        onclick={() => onPlay(song)}
      >
        {#if playing}<IconSpinner
            class="listen-spinner"
          />{:else if playback === 'playing'}<IconPause
            class="library-row-pause"
          />{:else if picked}<picked.icon />{:else}<IconPlay />{/if}
        <Tooltip style="left:0;white-space:nowrap"
          >{playback === 'playing'
            ? t('common:pause')
            : (picked?.label ?? t('common:play'))}</Tooltip
        >
      </button>
    {:else}
      <ListenButton song={request} round readsFile class="library-row-listen" />
    {/if}
    <div class="library-row-main">
      <div class="library-row-first">
        {#if onTitle !== undefined}
          <button
            type="button"
            class={['library-row-title', 'library-row-title-play']}
            {...READS_FILE_MARK}
            aria-label={picked?.name(song.title) ??
              t('library_reading:play_song', { song_name: song.title })}
            onclick={() => onTitle(song)}>{song.title}</button
          >
        {:else}
          <AppLink class="library-row-title" href={songPageOf(song)}>{song.title}</AppLink>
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
      {#if withAuthor || instruments !== ''}
        <div class="library-row-second">
          {#if withAuthor}
            <AppLink
              class="library-row-author"
              href={authorPageOf(song.author)}
              aria-label={t('library:songs_by', { name: author })}
              ><span class="library-row-author-name">{author}</span></AppLink
            >
          {/if}
          {#if instruments !== ''}
            <span class="library-row-hidden"
              >{t('library:instruments_of', { names: instruments })}</span
            >
            <span class="library-row-instruments" aria-hidden="true"
              ><span class="library-row-instruments-names">{instruments}</span></span
            >
          {/if}
        </div>
      {/if}
    </div>
    <button
      type="button"
      class={['library-row-download', hasTooltip(true), { 'library-row-has': downloaded !== null }]}
      {...READS_FILE_MARK}
      aria-label={downloaded !== null
        ? (picked?.name(song.title) ?? t('library:open_in_player', { song_name: song.title }))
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
        <IconCheck class="library-row-check" />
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
  <div class="library-row-facts">
    {#if average !== null}
      <span
        class={['library-row-fact', 'library-row-average', hasTooltip(true)]}
        role="note"
        aria-label={`★ ${numbers.average.format(average)}. ${t('library:average_of', { count: song.reviews.count, number: numbers.whole.format(song.reviews.count) })}`}
      >
        <IconStar class="library-row-star" aria-hidden="true" />{numbers.average.format(average)}
        <Tooltip style="left:0;width:max-content;max-width:12rem">
          {t('library:average_of', {
            count: song.reviews.count,
            number: numbers.whole.format(song.reviews.count),
          })}
        </Tooltip>
      </span>
    {/if}
    <span class={['library-row-fact', 'library-row-quiet', 'library-row-downloads']}>
      <span class="library-row-downloads-words">
        {t('library:downloads', {
          count: shownCount(song.downloads),
          number: numbers.short.format(song.downloads),
        })}
      </span>
      <span class={['library-row-fact', 'library-row-downloads-short']} aria-hidden="true">
        <IconDownload />{numbers.short.format(song.downloads)}
      </span>
    </span>
    <span
      class={['library-row-fact', 'library-row-quiet', 'library-row-length']}
      aria-label={t('library:length_of', { time: length })}
    >
      <IconClock aria-hidden="true" />{length}
    </span>
    <span class="library-row-complexity">
      <ComplexityMark level={song.facts.complexity} labelled wordFirst />
    </span>
  </div>
  {#if fresh}
    <!-- Over the top edge, the strip's average left out: too few Reviews yet on a new song. -->
    <span
      class={['library-row-average', 'library-row-new']}
      role="note"
      aria-label={t('library:new_song_label')}
    >
      {t('library:new_song')}
    </span>
  {/if}
</div>

<style>
  /* The sizes the phone's row changes, in one place (below). */
  .library-row {
    --library-row-pad: 0.625rem 0.625rem 0.5rem 0.625rem;
    --library-row-gap: 0.75rem;
    --listen-round-size: 2.75rem;
    --library-row-title: 1.0625rem;
    --library-row-meta: 0.84375rem;
    /* 1px less above the facts than below them, the line over them counted in (user, 2026-12-11) */
    --library-row-strip-pad: calc(0.4375rem - 1px) 0.75rem 0.4375rem;
    --library-row-strip-size: 0.84375rem;
    --library-row-radius: var(--radius-card);
    container: library-row / inline-size;
    position: relative;
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    width: 100%;
    min-width: 0;
    border-radius: var(--library-row-radius);
    background-color: var(--primary);
    color: var(--primary-text);
    /* The App's buttons' bevel lines (App.css's --bevel), the card's drop shadow kept under them. */
    box-shadow:
      var(--bevel),
      0 0.625rem 1.375rem -1rem rgba(0, 0, 0, 0.7);
    font-variant-numeric: lining-nums tabular-nums;
  }

  /* The phone's tighter row, as the song card's: the App's phone tier. */
  @media only screen and (max-width: 920px) {
    .library-row {
      --library-row-pad: 0.25rem 0.25rem 0.25rem 0.5rem;
      --library-row-gap: 0.5rem;
      --listen-round-size: 2.25rem;
      --library-row-title: 0.96875rem;
      --library-row-meta: 0.78125rem;
      --library-row-strip-pad: calc(0.1875rem - 1px) 0.625rem 0.1875rem;
      --library-row-strip-size: 0.78125rem;
      --library-row-radius: 0.625rem;
    }
  }

  .library-row-top {
    display: flex;
    align-items: center;
    gap: var(--library-row-gap);
    padding: var(--library-row-pad);
  }

  /* The song card's play button: ListenButton's round, a circle in the tile colour as Download's
     square, as wide as --listen-round-size (set above for the row's Listen too), its press area
     2.75rem. */
  .library-row-play {
    position: relative;
    display: grid;
    flex-shrink: 0;
    place-items: center;
    width: var(--listen-round-size);
    height: var(--listen-round-size);
    padding: 0;
    border: none;
    border-radius: 50%;
    background-color: var(--inner-tile);
    color: var(--accent);
    font-size: calc(var(--listen-round-size) * 4 / 11);
    cursor: pointer;
    transition: filter 120ms;
  }

  /* Its press area meets the author's link's, widened too, on the same line: where they touch, the
     play button's (or Listen's) is on top. */
  .library-row :global(.library-row-listen) {
    z-index: 1;
  }

  .library-row-play::before {
    content: '';
    position: absolute;
    inset: min(0px, calc((var(--listen-round-size) - 2.75rem) / 2));
  }

  /* The play triangle's weight is left of its box: nudged so that it looks centred in the circle. */
  .library-row-play :global(svg:not(.listen-spinner, .library-row-pause)) {
    margin-left: 0.15rem;
  }

  /* The row whose song the Player is running: filled with the accent, as the Player's own main
     button, so that the song playing is found in the list at a glance. */
  .library-row-play-current {
    background-color: var(--accent);
    color: var(--accent-text);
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

  .library-row-main {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 0.0625rem;
    min-width: 0;
  }

  .library-row-first,
  .library-row-second {
    display: flex;
    align-items: baseline;
    min-width: 0;
    white-space: nowrap;
  }

  .library-row-first {
    gap: 0.5rem;
  }

  .library-row-first :global(.library-row-title) {
    flex-shrink: 1;
    min-width: 2rem;
    overflow: hidden;
    color: inherit;
    font-size: var(--library-row-title);
    font-weight: 700;
    line-height: 1.25;
    text-decoration: none;
    text-overflow: ellipsis;
  }

  /* The title as a button, for the Player's tab: it reads as the title a link would be. */
  .library-row-title-play {
    padding: 0;
    border: none;
    background: none;
    font-family: inherit;
    text-align: start;
    white-space: nowrap;
    cursor: pointer;
  }

  /* The original artist gives its room first, the title last. */
  .library-row-artist {
    flex-shrink: 3;
    min-width: 0;
    overflow: hidden;
    color: var(--text-quiet);
    font-size: var(--library-row-meta);
    font-style: italic;
    font-weight: 500;
    text-overflow: ellipsis;
  }

  .library-row-game {
    flex-shrink: 0;
    align-self: center;
    padding: 0.125rem 0.5625rem 0.0625rem;
    border-radius: 999px;
    background-color: var(--secondary);
    color: var(--secondary-text);
    font-size: 0.78125rem;
    font-weight: 700;
    line-height: 1.2;
  }

  .library-row-second {
    gap: 0.4375rem;
    color: var(--text-quiet);
    font-size: var(--library-row-meta);
    font-weight: 500;
    line-height: 1.3;
  }

  .library-row-second > :global(*) {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  /* The author keeps their name whole while the instruments' pill gives way, cutting its names. */
  .library-row-second :global(.library-row-author) {
    position: relative;
    display: inline-flex;
    flex-shrink: 0;
    max-width: 60%;
    overflow: visible;
    color: inherit;
    text-decoration: none;
  }

  .library-row-author-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  /* The author's link is a line of small text: its target reaches a finger's height round it. */
  .library-row-second :global(.library-row-author)::after {
    content: '';
    position: absolute;
    inset: -0.75rem -0.25rem;
  }

  .library-row-instruments {
    display: inline-flex;
    flex-shrink: 2;
    padding: 0.0625rem 0.5rem;
    border-radius: 999px;
    background-color: var(--inner-tile);
    font-size: 0.92em;
  }

  .library-row-instruments-names {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .library-row-first :global(.library-row-title:focus-visible),
  .library-row-second :global(.library-row-author:focus-visible) {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
    border-radius: 0.25rem;
  }

  @media (hover: hover) {
    .library-row-first :global(.library-row-title:hover),
    .library-row-second :global(.library-row-author:hover) {
      text-decoration: underline;
      text-underline-offset: 0.15em;
    }
  }

  .library-row-download {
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
    transition: filter 120ms;
  }

  .library-row-has {
    background-color: var(--accent);
    color: var(--accent-text);
    font-size: 1.375rem;
  }

  /* The thicker check of a song the person has: lucide's stroke, drawn heavier. */
  .library-row-download :global(.library-row-check) {
    stroke-width: 2.6;
  }

  .library-row-download[aria-disabled='true'] {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .library-row-play:focus-visible,
  .library-row-download:focus-visible {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  @media (hover: hover) {
    .library-row-play:hover,
    .library-row-download:not([aria-disabled='true']):hover {
      filter: brightness(1.14);
    }
  }

  /* The strip of facts, darker, under the bevel's dark line: four columns, the average's
     kept empty when there is none, the Complexity's wide enough for its longest word in English. */
  .library-row-facts {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr)) auto;
    align-items: center;
    gap: 0.5rem;
    margin-top: auto;
    padding: var(--library-row-strip-pad);
    border-top: 1px solid var(--bevel-dark);
    border-radius: 0 0 var(--library-row-radius) var(--library-row-radius);
    background-color: color-mix(in srgb, var(--inner-tile) 50%, transparent);
    font-size: var(--library-row-strip-size);
    font-weight: 600;
    white-space: nowrap;
  }

  .library-row-fact {
    display: inline-flex;
    align-items: center;
    gap: 0.3125rem;
  }

  .library-row-fact :global(svg) {
    flex-shrink: 0;
    font-size: 0.875rem;
  }

  .library-row-facts .library-row-average {
    grid-column: 1;
  }

  .library-row-downloads {
    grid-column: 2;
  }

  .library-row-length {
    grid-column: 3;
  }

  .library-row-complexity {
    display: flex;
    grid-column: 4;
    justify-content: flex-end;
    min-width: 7.5rem;
  }

  .library-row-average :global(.library-row-star) {
    color: var(--icon-color);
  }

  .library-row-quiet {
    color: var(--text-quiet);
  }

  /* Words for screen readers only: the strip shows the short number beside its icon, the second
     line the instruments' names without saying what they are. */
  .library-row-downloads-words,
  .library-row-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  /* "New": the song card's small gold tag, lying flat across the row's top edge by its right
     corner, as the home page's "New!" tag does. It stays inside the row's width, so a list as wide
     as its panel, which clips its sides, need keep no room for it. */
  .library-row-new {
    position: absolute;
    z-index: 1;
    top: -0.40625rem;
    right: 0.5rem;
    padding: 0 0.4375rem;
    border-radius: 999px;
    background-color: var(--icon-color);
    color: var(--icon-color-text);
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.45);
    font-size: 0.5625rem;
    font-weight: 800;
    letter-spacing: 0.08em;
    line-height: 0.8125rem;
    text-transform: uppercase;
    pointer-events: none;
  }

  /* A narrow row (the Player's tab on a small screen): the original artist gives its room to the
     title, and the Complexity keeps its diamonds, whose name a screen reader still hears. */
  @container library-row (max-width: 24rem) {
    .library-row-artist,
    .library-row-facts :global(.complexity-word) {
      display: none;
    }

    .library-row-complexity {
      min-width: 0;
    }
  }
</style>
