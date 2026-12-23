<svelte:options css="injected" />

<script module lang="ts">
  import type { Game, LibrarySong } from '$lib/music/contract';
  import {
    GAME_MARKS as MARKS,
    authorName,
    listenRequestOf as requestOf,
  } from './LibrarySongRow.svelte';
  import { authorPageOf, songPageOf } from '$lib/music/library/addresses';

  // Defined with the row's other helpers; still exported here, for what imports them from the card.
  export const GAME_MARKS = MARKS;
  export const listenRequestOf = requestOf;
</script>

<script lang="ts">
  /**
   * A Published Song as the Song Library's pages show it: a see-through card of two rows. The
   * first: the round Listen button, the title (to the song's page; the whole card is that link's
   * target) with the other game's mark, the author and a small pill of the first instruments, and
   * Download. The second, a darker strip of four columns: the average of the Reviews, the
   * Downloads, the length and the Complexity, its word before its diamonds. A song with no average
   * keeps its column empty, and the diamonds end the strip, so that every fact stands at the same
   * place on every card. A song new and with too few Reviews (isNewSong) wears a "New" tag on its
   * corner, over the card's edge. `layout="row"` lays the same out on one line, for
   * a list as wide as the page, with the original artist and the author's picture. On a phone
   * (the App's phone tier) the card is tighter, its play button smaller with room round it, unless
   * `compact` says otherwise. Download stands as far from the card's right edge as from its top. Download is the
   * same as a LibrarySongRow's: a song the person already has shows a check, and opens it.
   */
  import IconDownload from '~icons/lucide/arrow-down-to-line';
  import IconCheck from '~icons/lucide/check';
  import IconClock from '~icons/lucide/clock';
  import IconMusic from '~icons/lucide/music';
  import IconStar from '~icons/fa6-solid/star';
  import IconSpinner from '~icons/fa6-solid/spinner';
  import AppLink from '../../AppLink.svelte';
  import Tooltip from '../../utility/Tooltip.svelte';
  import { hasTooltip } from '../../utility/tooltip';
  import ListenButton from '../ListenButton.svelte';
  import { READS_FILE_MARK } from '$lib/music/library/readsFile';
  import ProfilePicture from '../ProfilePicture.svelte';
  import ComplexityMark from './ComplexityMark.svelte';
  import { shownCount } from './LibrarySongRow.svelte';
  import { REVIEW_AVERAGE_MIN } from '$lib/music/contract';
  import { APP_NAMES } from '$lib/music/messages';
  import { isNewSong } from '$lib/music/library/newSong';
  import { songTime } from '$lib/music/listen/time';
  import { language, t, tInstrument } from '$i18n/binding.svelte';

  /** How many instruments the card names before "…". */
  const INSTRUMENTS_SHOWN = 3;

  let {
    song,
    game,
    downloaded,
    downloading,
    onDownload,
    onOpen,
    unavailable = null,
    withAuthor = true,
    layout = 'card',
    blur = true,
    compact,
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
    /** Why Download cannot be pressed now, such as no connection; null when it can. */
    unavailable?: string | null;
    /** False on the author's own page, where every card's author is the page's. */
    withAuthor?: boolean;
    /** A card in a grid, or one line in a list as wide as the page. */
    layout?: 'card' | 'row';
    /** False in a long list: the see-through fill without the blur behind it, which costs. */
    blur?: boolean;
    /** The phone's tighter card: true or false forces it; left out, it follows the screen. */
    compact?: boolean;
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

{#snippet facts()}
  {#if average !== null}
    <span
      class={['song-card-fact', 'song-card-average', hasTooltip(true)]}
      role="img"
      aria-label={`★ ${numbers.average.format(average)}. ${t('library:average_of', { count: song.reviews.count, number: numbers.whole.format(song.reviews.count) })}`}
    >
      <IconStar class="song-card-star" />{numbers.average.format(average)}
      <Tooltip style="left:0;width:max-content;max-width:12rem">
        {t('library:average_of', {
          count: song.reviews.count,
          number: numbers.whole.format(song.reviews.count),
        })}
      </Tooltip>
    </span>
  {:else if layout === 'row'}
    <!-- Its place kept, so that the facts of every row stand in columns. -->
    <span class={['song-card-fact', 'song-card-average']} aria-hidden="true"></span>
  {/if}
  <span class={['song-card-fact', 'song-card-quiet', 'song-card-downloads']}>
    <span class="song-card-hidden">
      {t('library:downloads', {
        count: shownCount(song.downloads),
        number: numbers.short.format(song.downloads),
      })}
    </span>
    <span class="song-card-fact" aria-hidden="true">
      <IconDownload />{numbers.short.format(song.downloads)}
    </span>
  </span>
  <span class={['song-card-fact', 'song-card-quiet', 'song-card-length']}>
    <span class="song-card-hidden">{t('library:length_of', { time: length })}</span>
    <span class="song-card-fact" aria-hidden="true"><IconClock />{length}</span>
  </span>
  <span class="song-card-complexity">
    <ComplexityMark level={song.facts.complexity} labelled wordFirst />
  </span>
{/snippet}

<div
  class={[
    'song-card',
    blur ? 'glass' : 'glass-plain',
    'glass-pressable',
    layout === 'row' ? 'song-card-row' : 'song-card-grid',
    { 'song-card-compact': compact === true, 'song-card-roomy': compact === false },
  ]}
  data-library-song={song.id}
>
  <div class="song-card-top">
    <ListenButton song={request} round readsFile class="song-card-listen" />
    <div class="song-card-main">
      <div class="song-card-first">
        <AppLink class="song-card-title" href={songPageOf(song)}>{song.title}</AppLink>
        {#if layout === 'row' && song.artist !== null}
          <span class="song-card-artist">{song.artist}</span>
        {/if}
        {#if otherGame}
          <span
            class={['song-card-game', hasTooltip(true)]}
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
      <div class="song-card-meta">
        {#if withAuthor && layout === 'row'}
          <AppLink
            class="song-card-author"
            href={authorPageOf(song.author)}
            aria-label={t('library:songs_by', { name: author })}
          >
            <ProfilePicture
              picture={song.author.picture}
              name={song.author.displayName ?? song.author.handle}
              size="1.25rem"
            />
            <span class="song-card-author-name">{author}</span>
          </AppLink>
        {:else if withAuthor}
          <span class="song-card-author">{author}</span>
        {/if}
        {#if instruments !== ''}
          <span class="song-card-hidden">{t('library:instruments_of', { names: instruments })}</span
          >
          <span class="song-card-instruments" aria-hidden="true">
            {#if layout === 'row'}<IconMusic />{/if}<span class="song-card-instruments-names"
              >{instruments}</span
            >
          </span>
        {/if}
      </div>
    </div>
    {#if layout === 'row'}
      <div class="song-card-facts">{@render facts()}</div>
    {/if}
    <button
      type="button"
      class={['song-card-download', hasTooltip(true), { 'song-card-has': downloaded !== null }]}
      {...READS_FILE_MARK}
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
        <IconCheck class="song-card-check" />
      {:else if downloading}
        <IconSpinner class="listen-spinner" />
      {:else}
        <IconDownload />
      {/if}
      <!-- Centred on the button (its arrow at the button's middle), a long reason wrapping. -->
      <Tooltip style="left:50%;translate:-50% 0;width:max-content">
        {downloaded !== null ? t('library:in_your_songs') : (unavailable ?? t('common:download'))}
      </Tooltip>
    </button>
  </div>
  {#if layout === 'card'}
    <div class="song-card-strip">{@render facts()}</div>
  {/if}
  {#if fresh}
    <span class="song-card-new" role="note" aria-label={t('library:new_song_label')}>
      {t('library:new_song')}
    </span>
  {/if}
</div>

<style>
  /* The sizes the phone's card changes, in one place (below). */
  .song-card {
    --song-card-pad: 0.75rem 0.75rem 0.625rem 0.75rem;
    --song-card-gap: 0.75rem;
    --song-card-listen: 2.75rem;
    --song-card-title: 1.125rem;
    --song-card-meta: 0.84375rem;
    --song-card-strip-pad: 0.5rem 0.875rem;
    --song-card-strip-size: 0.84375rem;
    --song-card-radius: var(--radius-card);
    position: relative;
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    height: 100%;
    min-width: 0;
    border-radius: var(--song-card-radius);
    /* The App's buttons' bevel lines (App.css's --bevel) in place of the glass's own top line, the
       glass's drop shadow kept under it. */
    box-shadow:
      var(--bevel),
      0 0.625rem 1.375rem -1rem rgba(0, 0, 0, 0.7);
    font-variant-numeric: lining-nums tabular-nums;
  }

  /* The phone's card: the App's phone tier, unless the page forces one or the other. */
  @media only screen and (max-width: 920px) {
    .song-card:not(.song-card-roomy) {
      --song-card-pad: 0.25rem 0.25rem 0.25rem 0.5rem;
      --song-card-gap: 0.5rem;
      --song-card-listen: 2.25rem;
      --song-card-title: 0.96875rem;
      --song-card-meta: 0.78125rem;
      --song-card-strip-pad: 0.1875rem 0.625rem;
      --song-card-strip-size: 0.78125rem;
      --song-card-radius: 0.625rem;
    }
  }

  .song-card-compact {
    --song-card-pad: 0.25rem 0.25rem 0.25rem 0.5rem;
    --song-card-gap: 0.5rem;
    --song-card-listen: 2.25rem;
    --song-card-title: 0.96875rem;
    --song-card-meta: 0.78125rem;
    --song-card-strip-pad: 0.1875rem 0.625rem;
    --song-card-strip-size: 0.78125rem;
    --song-card-radius: 0.625rem;
  }

  /* The phone's smaller circle is the card's only: a row keeps room enough round its own. */
  .song-card-grid {
    --listen-round-size: var(--song-card-listen);
  }

  .song-card-top {
    display: flex;
    align-items: center;
    gap: var(--song-card-gap);
    padding: var(--song-card-pad);
  }

  .song-card-main {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 0.0625rem;
    min-width: 0;
  }

  .song-card-first {
    display: flex;
    align-items: baseline;
    gap: 0.5rem;
    min-width: 0;
  }

  .song-card-first :global(.song-card-title) {
    min-width: 0;
    overflow: hidden;
    color: inherit;
    font-size: var(--song-card-title);
    font-weight: 700;
    line-height: 1.25;
    text-decoration: none;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* The title's link is the whole card's: its box covers the card, under the card's own buttons
     and the marks with a tooltip, which stand above it. */
  .song-card-first :global(.song-card-title)::after {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: var(--song-card-radius);
  }

  .song-card :global(.song-card-listen),
  .song-card-game,
  .song-card-download,
  .song-card-average,
  .song-card-meta :global(a.song-card-author) {
    position: relative;
    z-index: 1;
  }

  .song-card-first :global(.song-card-title:focus-visible) {
    outline: none;
  }

  .song-card-first :global(.song-card-title:focus-visible)::after {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  @media (hover: hover) {
    .song-card-first :global(.song-card-title:hover),
    .song-card-meta :global(a.song-card-author:hover .song-card-author-name) {
      text-decoration: underline;
      text-underline-offset: 0.15em;
    }
  }

  .song-card-game {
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

  .song-card-meta {
    display: flex;
    align-items: center;
    gap: 0.4375rem;
    min-width: 0;
    color: var(--text-quiet);
    font-size: var(--song-card-meta);
    font-weight: 500;
    line-height: 1.3;
    white-space: nowrap;
  }

  .song-card-meta > :global(*) {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  /* The author keeps their name whole while the instruments' pill gives way, cutting its names. */
  .song-card-author {
    flex-shrink: 0;
    max-width: 60%;
  }

  .song-card-instruments {
    display: inline-flex;
    flex-shrink: 2;
    align-items: center;
    gap: 0.3125rem;
    padding: 0.0625rem 0.5rem;
    border-radius: 999px;
    background-color: color-mix(in srgb, var(--inner-tile) 80%, transparent);
    font-size: 0.92em;
  }

  .song-card-instruments-names {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .song-card-download {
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

  .song-card-has {
    background-color: var(--accent);
    color: var(--accent-text);
    font-size: 1.375rem;
  }

  .song-card-download[aria-disabled='true'] {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .song-card-download:focus-visible {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  @media (hover: hover) {
    .song-card-download:not([aria-disabled='true']):hover {
      filter: brightness(1.14);
    }
  }

  /* The thicker check of a song the person has: lucide's stroke, drawn heavier. */
  .song-card-download :global(.song-card-check) {
    stroke-width: 2.6;
  }

  .song-card :global(.listen-spinner) {
    animation: song-card-spinner-turn 1.2s linear infinite;
  }

  @keyframes song-card-spinner-turn {
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .song-card :global(.listen-spinner) {
      animation: none;
    }
  }

  /* Four columns, the average's kept empty when there is none: the facts stand where they stand
     on every card. The Complexity's column is wide enough for its longest word in English. */
  .song-card-strip {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr)) auto;
    align-items: center;
    gap: 0.5rem;
    margin-top: auto;
    padding: var(--song-card-strip-pad);
    border-top: 1px solid var(--bevel-dark);
    border-radius: 0 0 var(--song-card-radius) var(--song-card-radius);
    background-color: color-mix(in srgb, var(--inner-tile) 50%, transparent);
    font-size: var(--song-card-strip-size);
    font-weight: 600;
    white-space: nowrap;
  }

  .song-card-fact {
    display: inline-flex;
    align-items: center;
    gap: 0.3125rem;
  }

  .song-card-fact :global(svg) {
    flex-shrink: 0;
    font-size: 0.875rem;
  }

  .song-card-average {
    grid-column: 1;
  }

  .song-card-downloads {
    grid-column: 2;
  }

  .song-card-length {
    grid-column: 3;
  }

  .song-card-complexity {
    display: flex;
    grid-column: 4;
    justify-content: flex-end;
    min-width: 7.5rem;
  }

  .song-card-average :global(.song-card-star) {
    color: var(--icon-color);
    font-size: 0.875rem;
  }

  .song-card-quiet {
    color: var(--text-quiet);
  }

  /* Words for screen readers only: the strip shows the short number beside its icon. */
  .song-card-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  /* "New": a small gold tag turned on the card's top right corner, over its edge. */
  .song-card-new {
    position: absolute;
    z-index: 1;
    top: -1px;
    right: -0.625rem;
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
    transform: rotate(45deg);
    pointer-events: none;
  }

  /* ONE LINE, for a list as wide as the page: the facts stand in columns before Download, and go
     to a line of their own under the title when the card is too narrow for both. */
  .song-card-row {
    container: song-card / inline-size;
  }

  .song-card-row .song-card-top {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto auto;
    grid-template-areas: 'listen main facts download';
    gap: 0.625rem 1.125rem;
    padding: 0.75rem;
  }

  /* The title and its line under it stand taller than the buttons: the buttons keep to the top's
     padding, so that Download is as far from the top edge as from the right. */
  .song-card-row :global(.song-card-listen) {
    grid-area: listen;
    align-self: start;
  }

  .song-card-row .song-card-main {
    grid-area: main;
    gap: 0.1875rem;
  }

  .song-card-row .song-card-download {
    grid-area: download;
    align-self: start;
  }

  @container song-card (max-width: 40rem) {
    .song-card-row .song-card-top {
      grid-template-columns: auto minmax(0, 1fr) auto;
      grid-template-areas:
        'listen main download'
        'facts facts facts';
      gap: 0.5rem 0.75rem;
    }

    .song-card-row .song-card-facts {
      grid-template-columns: repeat(3, minmax(0, 1fr)) auto;
      gap: 0.5rem;
      margin-left: 0;
    }
  }

  .song-card-row .song-card-first {
    flex-wrap: wrap;
    gap: 0.125rem 0.625rem;
  }

  .song-card-row .song-card-first :global(.song-card-title) {
    font-size: 1.25rem;
    line-height: 1.2;
  }

  .song-card-artist {
    min-width: 0;
    overflow: hidden;
    color: var(--text-quiet);
    font-size: 0.96875rem;
    font-style: italic;
    font-weight: 500;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .song-card-row .song-card-meta {
    font-size: 0.90625rem;
  }

  .song-card-meta > :global(a.song-card-author) {
    overflow: visible;
  }

  .song-card-author-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .song-card-meta :global(a.song-card-author) {
    display: inline-flex;
    min-width: 0;
    align-items: center;
    gap: 0.4375rem;
    color: var(--primary-text);
    text-decoration: none;
  }

  /* The author's link is a line of small text: its target reaches past it, over the card's own. */
  .song-card-meta :global(a.song-card-author)::before {
    content: '';
    position: absolute;
    inset: -0.75rem -0.25rem;
  }

  .song-card-meta :global(a.song-card-author:focus-visible) {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
    border-radius: 0.25rem;
  }

  /* The facts in columns of their own widths, as the strip's. */
  .song-card-facts {
    grid-area: facts;
    display: grid;
    grid-template-columns: 3.125rem 4.125rem 3.625rem 7.875rem;
    align-items: center;
    gap: 0.875rem;
    margin-left: auto;
    font-size: 0.9375rem;
    font-weight: 600;
    white-space: nowrap;
  }

  .song-card-facts .song-card-fact :global(svg) {
    font-size: 0.9375rem;
  }
</style>
