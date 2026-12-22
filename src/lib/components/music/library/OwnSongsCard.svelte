<svelte:options css="injected" />

<script lang="ts">
  /**
   * The account page's panel of one's Published Songs (the interface study, 3.2 and 3.9; the owner's
   * choice 12): their number beside the heading, a button to the page of their figures and "Publish a
   * song" (the Publish page, which then lists the person's songs to pick from); then the newest
   * first, each drawn as the Song Library's cards: its title (the whole card is its link) and its
   * "⋯", then a darker strip of three columns, the average of its Reviews once it has one, its
   * Downloads and its Remixes, with a Public or Hidden pill at its end. A hidden song is outlined in
   * orange, with a strip under it that says why and, while the person's song it was published from
   * is on this device,
   * "Publish update" (the "⋯"'s own). Only the songs of the App's own game are listed and counted, as
   * the Song Library shows them first; the page of their figures offers the other game's in its
   * Filters. With none, how a song is published, or, with songs of the other game only, that none is
   * of this one. MusicPart places it only while the music switch is on and someone is signed in.
   */
  import { onMount, untrack } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { game } from '$game';
  import IconChart from '~icons/lucide/chart-no-axes-column';
  import IconDownload from '~icons/lucide/arrow-down-to-line';
  import IconRemix from '~icons/lucide/git-fork';
  import IconGlobe from '~icons/lucide/globe';
  import IconPencil from '~icons/lucide/pencil';
  import IconStar from '~icons/fa6-solid/star';
  import IconTriangleAlert from '~icons/lucide/triangle-alert';
  import AppButton from '../../inputs/AppButton.svelte';
  import AppLink from '../../AppLink.svelte';
  import PanelCard from '$cmp/layout/PanelCard.svelte';
  import OwnSongMenu, { copyNameOf, copyOf } from './OwnSongMenu.svelte';
  import { shownCount } from './LibrarySongRow.svelte';
  import { songPageOf } from '$lib/music/library/addresses';
  import { musicGameOf } from '$lib/music/accountView';
  import { APP_NAMES } from '$lib/music/messages';
  import { guarded } from '$lib/music/songGuard';
  import { music } from '$lib/music/switch.svelte';
  import { openPublishPage } from '$lib/music/library/publish.svelte';
  import { downloadsOf, OwnFigures, signedInAccount } from '$lib/music/library/figures.svelte';
  import { changesOf } from '$lib/music/library/publishedChanges.svelte';
  import { language, t } from '$i18n/binding.svelte';

  /** How many songs the card lists; the page lists them all. */
  const SHOWN = 5;

  // On the server (Node's and the Worker's navigator have no onLine) it is online.
  let online = $state(typeof navigator === 'undefined' || navigator.onLine !== false);
  const figures = new OwnFigures(() => online);
  const account = $derived(signedInAccount());
  const shown = $derived(figures.shown);
  /** The App's own game: only its songs are listed (null for a game with no Song Library: all). */
  const appGame = musicGameOf(game.id);
  /** The songs listed: those of the App's own game (one with no game, from an older service, too). */
  const songs = $derived(
    shown.kind === 'ready'
      ? shown.songs.filter(
          (song) => appGame === null || song.game === undefined || song.game === appGame
        )
      : []
  );
  /** Raised to read again: "Try again", back online. */
  let reads = $state(0);

  const numbers = $derived({
    average: new Intl.NumberFormat(language(), {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    }),
    whole: new Intl.NumberFormat(language()),
    short: new Intl.NumberFormat(language(), { notation: 'compact', maximumFractionDigits: 1 }),
  });
  const away = $derived(online ? null : t('publish:offline'));
  const songsPath = resolve('/[account=account]/published', { account: 'account' });

  onMount(() => () => figures.stop());

  /** Set while the Publish page opens from a hidden song's strip: a second press does nothing. */
  let opening = false;

  /** "Publish update" from the person's song `own`, as the "⋯" does it: after the guard. */
  function publishAgain(own: string, song: { readonly id: string; readonly title: string }) {
    if (opening || away !== null) return;
    guarded(own, copyNameOf(own, song.title), () => {
      opening = true;
      void openPublishPage(own, song.id).finally(() => (opening = false));
    });
  }

  /** What the last reading was asked for: a change of the Published Songs alone reads quietly. */
  let asked: { readonly session: number; readonly reads: number } | null = null;

  // Read on opening (or shown from the page's reading of the last minute, of the same Published
  // Songs), again when asked, in each session while the card is there, and quietly whenever this
  // Account's Published Songs changed, here or in another tab.
  $effect(() => {
    const now = {
      session: music.session,
      reads,
      changes: account === null ? 0 : changesOf(account),
    };
    const service = music.service;
    if (account === null || service === null) return;
    untrack(() => {
      const opening = asked === null || asked.session !== now.session;
      const quiet = !opening && asked?.reads === now.reads;
      asked = now;
      void figures.read(service, quiet, { changes: now.changes, opening });
    });
  });
</script>

<svelte:window
  ononline={() => {
    online = true;
    if (shown.kind === 'offline' || shown.kind === 'failed') reads += 1;
  }}
  onoffline={() => (online = false)}
/>

<!-- Signed out on the service's side: nothing of the figures stays, and the account page says the rest. -->
{#if shown.kind !== 'signed-out'}
  <PanelCard
    title={t('own_songs:page_title')}
    count={songs.length > 0 ? numbers.whole.format(songs.length) : undefined}
    divided={false}
    class="own-songs-card"
  >
    {#snippet actions()}
      <div class="own-songs-head">
        {#if shown.kind !== 'ready' || shown.songs.length > 0}
          <AppButton onclick={() => void goto(songsPath)}>
            {#snippet icon()}<IconChart />{/snippet}
            {t('own_songs:see_figures')}
          </AppButton>
        {/if}
        <!-- The Publish page with no song picked: it lists the person's songs to pick from. -->
        <AppLink class="own-songs-publish" href="/library/publish">
          <IconGlobe aria-hidden="true" />
          {t('library:publish_song')}
        </AppLink>
      </div>
    {/snippet}
    {#if shown.kind === 'loading'}
      <div class="own-songs-placeholder" aria-busy="true">
        {#each [0, 1] as line (line)}
          <div class="own-songs-placeholder-line"></div>
        {/each}
      </div>
    {:else if shown.kind === 'offline' || shown.kind === 'failed'}
      <div class="own-songs-line">
        <div class="own-songs-muted" role="status">
          {shown.kind === 'offline' ? t('own_songs:offline') : shown.text}
        </div>
        {#if shown.kind === 'failed'}
          <AppButton onclick={() => (reads += 1)}>{t('library:try_again')}</AppButton>
        {/if}
      </div>
    {:else if songs.length === 0}
      <div class="own-songs-muted">
        {shown.songs.length > 0 && appGame !== null
          ? t('own_songs:none_this_game', { app: APP_NAMES[appGame] })
          : t('own_songs:none', { action: t('publish:publish_to_library') })}
      </div>
    {:else}
      <ul class="own-songs-list" aria-label={t('own_songs:page_title')}>
        {#each songs.slice(0, SHOWN) as song (song.id)}
          {@const downloads = downloadsOf(song)}
          {@const average = song.reviews.count > 0 ? song.reviews.overall : null}
          {@const hidden = song.state === 'hidden'}
          {@const copy = hidden ? copyOf(song.id, song.game) : null}
          <li
            class={[
              'own-songs-row',
              'glass-plain',
              { 'glass-pressable': !hidden, 'own-songs-row-hidden': hidden },
            ]}
          >
            <div class="own-songs-top">
              <div class="own-songs-main">
                {#if song.state === 'public'}
                  <AppLink class="own-songs-title" href={songPageOf(song)}>{song.title}</AppLink>
                {:else}
                  <span class="own-songs-title">{song.title}</span>
                {/if}
              </div>
              <div class="own-songs-more">
                <OwnSongMenu {song} unavailable={away} onGone={() => figures.remove(song.id)} />
              </div>
            </div>
            <!-- Three columns, as the Song Library's cards, so that each figure stands at the same
                 place on every card; the Public or Hidden pill at the end, going to a line of its own
                 when the strip is too short for both. -->
            <div class="own-songs-strip">
              <div class="own-songs-figures">
                {#if average !== null}
                  <span
                    class="own-songs-fact"
                    role="img"
                    aria-label={t('own_songs:review_label', {
                      count: song.reviews.count,
                      number: numbers.whole.format(song.reviews.count),
                      average: numbers.average.format(average),
                    })}
                  >
                    <IconStar class="own-songs-star" />
                    {numbers.average.format(average)}
                  </span>
                {:else}
                  <span class={['own-songs-fact', 'own-songs-quiet']}>
                    {t('own_songs:no_reviews')}
                  </span>
                {/if}
                <span
                  class={['own-songs-fact', 'own-songs-quiet']}
                  role="img"
                  aria-label={t('library:downloads', {
                    count: shownCount(downloads),
                    number: numbers.short.format(downloads),
                  })}
                >
                  <IconDownload />
                  {numbers.short.format(downloads)}
                </span>
                <span
                  class={['own-songs-fact', 'own-songs-quiet']}
                  role="img"
                  aria-label={t('own_songs:remixes_count', {
                    count: song.remixes,
                    number: numbers.whole.format(song.remixes),
                  })}
                >
                  <IconRemix />
                  {numbers.short.format(song.remixes)}
                </span>
              </div>
              <span class="own-songs-state">
                {#if hidden}
                  <IconTriangleAlert aria-hidden="true" />
                {/if}
                {hidden ? t('own_songs:state_hidden') : t('own_songs:state_public')}
              </span>
            </div>
            {#if hidden}
              <div class="own-songs-why">
                <p class="own-songs-why-text">
                  {#if song.hiddenFor !== null}
                    <strong>{t('own_songs:why_hidden')}</strong>
                    {t(`account:song_hidden_reason.${song.hiddenFor}`)}
                  {/if}
                  {t('own_songs:hidden_until')}
                </p>
                <!-- Only while the person's song it was published from is on this device, as the "⋯"
                     can do it; the "⋯" says why when it is not. -->
                {#if copy !== null}
                  <AppButton
                    class="own-songs-again"
                    disabled={away !== null}
                    ariaLabel={t('own_songs:publish_again_named', { title: song.title })}
                    onclick={() => publishAgain(copy, song)}
                  >
                    {#snippet icon()}<IconPencil />{/snippet}
                    {t('publish:publish_again')}
                  </AppButton>
                {/if}
              </div>
            {/if}
          </li>
        {/each}
      </ul>
      {#if songs.length > SHOWN}
        <div class="own-songs-muted">
          {t('own_songs:more_songs', {
            count: songs.length - SHOWN,
            number: numbers.whole.format(songs.length - SHOWN),
          })}
        </div>
      {/if}
    {/if}
  </PanelCard>
{/if}

<style>
  /* The account's header is the one 26px heading on a desktop page of 22px ones. */
  @media not all and (max-width: 920px) {
    :global(.own-songs-card.panel-card .panel-card-title) {
      font-size: 1.625rem;
    }

    :global(.own-songs-card.panel-card .panel-card-count) {
      font-size: inherit;
    }
  }

  .own-songs-head {
    display: flex;
    flex-wrap: wrap;
    gap: 0.625rem;
  }

  /* A link drawn as the page's main action. */
  .own-songs-head :global(.own-songs-publish) {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    min-height: 2.75rem;
    padding: 0.375rem 1rem;
    border-radius: 0.625rem;
    background-color: var(--accent);
    color: var(--accent-text);
    font-size: 1rem;
    font-weight: 800;
    line-height: 1.15;
    text-decoration: none;
  }

  .own-songs-head :global(.own-songs-publish svg) {
    flex-shrink: 0;
    width: 1em;
    height: 1em;
  }

  .own-songs-head :global(.own-songs-publish:focus-visible) {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  @media (hover: hover) {
    .own-songs-head :global(.own-songs-publish:hover) {
      filter: brightness(1.1);
    }
  }

  @media only screen and (max-width: 920px) {
    .own-songs-head :global(.own-songs-publish) {
      padding: 0.375rem 0.875rem;
      font-size: 0.9375rem;
    }
  }

  .own-songs-list {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  /* A Published Song drawn as the Song Library's cards (SongCard.svelte): the glass with the App's
     bevel lines and its drop shadow, the title's link reaching over the whole card, and a darker
     strip of figures under it. Not clipped, and no blur (which would make a layer of its own): the
     "⋯" menu opens out of the card, over the ones under it. The strips take the card's bottom
     corners themselves. */
  .own-songs-row {
    position: relative;
    display: flex;
    flex-direction: column;
    border-radius: var(--radius-card);
    box-shadow:
      var(--bevel),
      0 0.625rem 1.375rem -1rem rgba(0, 0, 0, 0.7);
    font-variant-numeric: lining-nums tabular-nums;
  }

  /* A hidden song's orange edge: a line laid over the card, so that it keeps its size and the
     strips' fills do not cover it. With no z-index, it stays under an open "⋯" menu above it. */
  .own-songs-row-hidden::before {
    content: '';
    position: absolute;
    inset: 0;
    border: 1px solid color-mix(in srgb, var(--orange) 80%, transparent);
    border-radius: var(--radius-card);
    pointer-events: none;
  }

  /* The title beside the "⋯", which stands as far from the card's top edge as from its right. */
  .own-songs-top {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    padding: 0.5rem 0.5rem 0.5rem 1rem;
  }

  .own-songs-main {
    flex: 1;
    min-width: 0;
  }

  .own-songs-main :global(.own-songs-title) {
    max-width: 100%;
    color: inherit;
    font-size: 1.1875rem;
    font-weight: 700;
    line-height: 1.2;
    text-decoration: none;
    overflow-wrap: anywhere;
  }

  /* The title's link is the whole card's: its box covers the card, under the "⋯", which stands
     above it. */
  .own-songs-main :global(a.own-songs-title)::after {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: var(--radius-card);
  }

  .own-songs-main :global(a.own-songs-title:focus-visible) {
    outline: none;
  }

  .own-songs-main :global(a.own-songs-title:focus-visible)::after {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  @media (hover: hover) {
    .own-songs-main :global(a.own-songs-title:hover) {
      text-decoration: underline;
      text-underline-offset: 0.2em;
    }
  }

  .own-songs-more {
    position: relative;
    z-index: 1;
    flex-shrink: 0;
  }

  /* The "⋯" as the card's Download button, a tile with no edge of its own, and smaller than the
     figures page's: a title of one line sets the card's top, not the button. */
  .own-songs-more :global(.own-song-more > .song-button) {
    width: 2.25rem;
    height: 2.25rem;
    border: none;
    border-radius: 0.5rem;
    font-size: 1rem;
  }

  .own-songs-state {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    gap: 0.3125rem;
    height: 1.25rem;
    margin-left: auto;
    padding: 0 0.5rem;
    border: 1px solid var(--accent);
    border-radius: 999px;
    color: color-mix(in srgb, var(--accent) 55%, white);
    font-size: 0.75rem;
    font-weight: 700;
  }

  .own-songs-row-hidden .own-songs-state {
    border-color: var(--orange);
    background-color: var(--orange);
    color: var(--text-dark);
  }

  /* Its right edge as far in as the "⋯" above, for the pill at its end. */
  .own-songs-strip {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.375rem 0.75rem;
    padding: 0.5rem 0.5rem 0.5rem 1rem;
    border-top: 1px solid var(--bevel-dark);
    border-radius: 0 0 var(--radius-card) var(--radius-card);
    background-color: color-mix(in srgb, var(--inner-tile) 50%, transparent);
    font-size: 0.875rem;
    font-weight: 600;
    white-space: nowrap;
  }
  /* Columns of set widths from the start, not spread over the card's width: the first wide enough
     for "No reviews yet", and every figure at the same place on every card. */
  .own-songs-figures {
    display: grid;
    grid-template-columns: minmax(max-content, 8rem) repeat(2, minmax(max-content, 5rem));
    align-items: center;
    gap: 0.5rem 0.75rem;
  }

  /* A hidden song's strip of why follows: the figures' strip gives it the corners. */
  .own-songs-row-hidden .own-songs-strip {
    border-radius: 0;
  }

  .own-songs-fact {
    display: inline-flex;
    align-items: center;
    gap: 0.3125rem;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .own-songs-fact :global(svg) {
    flex-shrink: 0;
    font-size: 0.875rem;
  }

  .own-songs-fact :global(.own-songs-star) {
    color: var(--icon-color);
  }

  .own-songs-quiet {
    color: var(--text-quiet);
  }

  .own-songs-why {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 0.875rem;
    padding: 0.625rem 0.625rem 0.625rem 1rem;
    border-top: 1px solid color-mix(in srgb, var(--orange) 55%, transparent);
    border-radius: 0 0 var(--radius-card) var(--radius-card);
    background-color: color-mix(in srgb, var(--orange) 14%, transparent);
  }

  .own-songs-why-text {
    flex: 1 1 18.75rem;
    min-width: 0;
    margin: 0;
    font-size: 0.96875rem;
    font-weight: 600;
    line-height: 1.35;
  }

  .own-songs-why-text strong {
    font-weight: 800;
  }

  .own-songs-why :global(.own-songs-again) {
    background-color: var(--orange);
    color: var(--text-dark);
    font-weight: 800;
  }

  .own-songs-line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 1rem;
  }

  .own-songs-muted {
    color: var(--text-quiet);
  }

  .own-songs-placeholder {
    display: flex;
    flex-direction: column;
    gap: var(--account-song-list-gap);
  }

  .own-songs-placeholder-line {
    height: var(--account-song-placeholder-height);
    border-radius: var(--radius-card);
    background-color: var(--inner-tile);
    opacity: 0.6;
    animation: own-songs-pulse 1.4s ease-in-out infinite;
  }

  @keyframes own-songs-pulse {
    50% {
      opacity: 0.3;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .own-songs-placeholder-line {
      animation: none;
    }
  }

  @media only screen and (max-width: 920px) {
    .own-songs-top {
      padding: 0.5rem 0.5rem 0.5rem 0.75rem;
    }

    .own-songs-strip {
      column-gap: 0.5rem;
      padding: 0.375rem 0.5rem 0.375rem 0.75rem;
      font-size: 0.8125rem;
    }

    /* Narrower columns, so that the pill keeps to the figures' line on a phone. */
    .own-songs-figures {
      grid-template-columns: minmax(max-content, 6.5rem) repeat(2, minmax(max-content, 3rem));
      column-gap: 0.5rem;
    }

    .own-songs-main :global(.own-songs-title) {
      font-size: 1.09375rem;
    }

    .own-songs-why {
      padding: 0.625rem 0.75rem;
    }

    .own-songs-why-text {
      font-size: 0.9375rem;
    }
  }
</style>
