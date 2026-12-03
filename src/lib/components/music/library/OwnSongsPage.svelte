<svelte:options css="injected" />

<script lang="ts">
  /**
   * The page of one's own Published Songs with their figures, /account/songs (the owner's choice
   * 12; the interface study, 3.2, 3.9 and 3.14): the totals of all of them at the top, then a card
   * for each, the newest first, twenty at a time with "Show more", with its Downloads in all and
   * with and without a sign-in, its Downloads by day as a small chart, its Reviews with their
   * averages and spread, and the Remixes made from it as a link to the library showing them. A hidden song says why and what the person
   * can do. Signed out, the address goes to the account page. Nothing of it is kept on the device:
   * with no answer the page says it is offline, or that the service did not answer, with "Try
   * again". Drawn as the account page is: the way back to it above the title, the totals as glass
   * tiles and each song a glass panel. Loaded only while the music switch is on (MusicOnly, in
   * src/routes/[account=account]/songs).
   */
  import { onMount, tick, untrack } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import IconStar from '~icons/fa6-solid/star';
  import IconTriangleAlert from '~icons/lucide/triangle-alert';
  import IconWifi from '~icons/fa6-solid/wifi';
  import Card from '../../layout/Card.svelte';
  import AppButton from '../../inputs/AppButton.svelte';
  import AppLink from '../../AppLink.svelte';
  import AccountPlaceholder from '../AccountPlaceholder.svelte';
  import DownloadsChart from './DownloadsChart.svelte';
  import PageHeader from './PageHeader.svelte';
  import OwnSongMenu from './OwnSongMenu.svelte';
  import { songPageOf } from '$lib/music/library/addresses';
  import { accountStore } from '$stores/AccountStore.svelte';
  import { setPageVisited } from '$stores/PageVisitStore.svelte';
  import { music, startMusic } from '$lib/music/switch.svelte';
  import { OWN_PUBLISHED_LIST_MAX } from '$lib/music/contract';
  import { changesOf } from '$lib/music/library/publishedChanges.svelte';
  import {
    downloadsOf,
    OwnFigures,
    signedInAccount,
    spreadBars,
    totalsOf,
  } from '$lib/music/library/figures.svelte';
  import { language, t } from '$i18n/binding.svelte';

  /** The cards drawn at first, and added by each "Show more". */
  const PAGE_SIZE = 20;

  // On the server (Node's and the Worker's navigator have no onLine) it is online.
  let online = $state(typeof navigator === 'undefined' || navigator.onLine !== false);
  const figures = new OwnFigures(() => online);
  const account = $derived(signedInAccount());
  const shown = $derived(figures.shown);
  /** Raised to read again: "Try again", back online. */
  let reads = $state(0);

  const numbers = $derived({
    average: new Intl.NumberFormat(language(), {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    }),
    whole: new Intl.NumberFormat(language()),
  });
  const totals = $derived(shown.kind === 'ready' ? totalsOf(shown.songs) : null);
  /** How many cards are drawn: a page at a time, as each draws a chart; a page again in another session. */
  let pages = $state({ session: music.session, limit: PAGE_SIZE });
  const limit = $derived(pages.session === music.session ? pages.limit : PAGE_SIZE);
  const listed = $derived(shown.kind === 'ready' ? shown.songs.slice(0, limit) : []);
  let list = $state<HTMLUListElement | null>(null);
  const away = $derived(online ? null : t('publish:offline'));
  const libraryPath = resolve('/[library=library]', { library: 'library' });
  const accountPath = resolve('/[account=account]', { account: 'account' });

  onMount(() => {
    setPageVisited('ownSongs');
    return () => figures.stop();
  });

  // Signed out, or no longer allowed, here or as the service answers, the page is the account
  // page's: it says why.
  $effect(() => {
    if (!music.ready) return;
    if (accountStore.state.kind === 'signed-in' && shown.kind !== 'signed-out') return;
    untrack(
      () => void goto(resolve('/[account=account]', { account: 'account' }), { replaceState: true })
    );
  });

  /** What the last reading was asked for: a change of the Published Songs alone reads quietly. */
  let asked: { readonly session: number; readonly reads: number } | null = null;

  // Read on opening, again when asked, in each session while the page is open, and quietly whenever
  // this Account's Published Songs changed, here or in another tab.
  $effect(() => {
    const now = {
      session: music.session,
      reads,
      changes: account === null ? 0 : changesOf(account),
    };
    const service = music.service;
    if (!music.ready || account === null || service === null) return;
    untrack(() => {
      const quiet = asked !== null && asked.session === now.session && asked.reads === now.reads;
      asked = now;
      void figures.read(service, quiet);
    });
  });

  /** The tiles of the totals: each number, and what it counts in the form the number asks for. */
  const tiles = $derived(
    totals === null
      ? []
      : [
          {
            id: 'songs',
            value: totals.songs,
            label: t('own_songs:total_songs', { count: totals.songs }),
          },
          {
            id: 'downloads',
            value: totals.downloads,
            label: t('own_songs:total_downloads', { count: totals.downloads }),
          },
          {
            id: 'reviews',
            value: totals.reviews,
            label: t('own_songs:total_reviews', { count: totals.reviews }),
          },
          {
            id: 'remixes',
            value: totals.remixes,
            label: t('own_songs:total_remixes', { count: totals.remixes }),
          },
        ]
  );

  /**
   * Draws the next page of cards, and takes the focus to the title of the first of them: a screen
   * reader then reads its title, not the whole card with its table of days.
   */
  async function showMore() {
    const from = limit;
    pages = { session: music.session, limit: limit + PAGE_SIZE };
    await tick();
    const added = list?.children.item(from)?.querySelector('.own-figures-title');
    if (added instanceof HTMLElement) added.focus();
  }

  /** The library's page showing only the Remixes made directly from the song `id`, of every game. */
  function remixesOf(id: string): string {
    return `${libraryPath}?games=all&madeFrom=${encodeURIComponent(id)}`;
  }
</script>

<svelte:window
  ononline={() => {
    online = true;
    if (shown.kind === 'offline' || shown.kind === 'failed') reads += 1;
  }}
  onoffline={() => (online = false)}
/>

{#snippet placeholder()}
  <div class="own-figures-placeholder" aria-busy="true">
    <div class="placeholder-block placeholder-totals"></div>
    {#each [0, 1] as card (card)}
      <div class="placeholder-block placeholder-card"></div>
    {/each}
  </div>
{/snippet}

{#snippet heading()}
  <PageHeader
    class="own-figures-heading"
    back={{ href: accountPath, label: t('account:page_title') }}
    title={t('own_songs:page_title')}
  />
{/snippet}

{#if music.failed}
  <div class="own-figures">
    <Card glass gap="0.8rem" padding="1.25rem 1.375rem">
      <div class="own-figures-line">
        <div class="own-figures-muted">{t('account:not_loaded')}</div>
        <AppButton onclick={() => void startMusic()}>{t('account:try_again')}</AppButton>
      </div>
    </Card>
  </div>
{:else if !music.ready || account === null || shown.kind === 'signed-out'}
  <AccountPlaceholder />
{:else if shown.kind === 'loading'}
  <div class="own-figures">
    {@render heading()}
    {@render placeholder()}
  </div>
{:else if shown.kind === 'offline' || shown.kind === 'failed'}
  <div class="own-figures">
    {@render heading()}
    <Card glass gap="0.8rem" padding="1.25rem 1.375rem">
      <div class="own-figures-line">
        <div class="own-figures-state" role="status">
          {#if shown.kind === 'offline'}
            <IconWifi />
            {t('own_songs:offline')}
          {:else}
            {shown.text}
          {/if}
        </div>
        {#if shown.kind === 'failed'}
          <AppButton onclick={() => (reads += 1)}>{t('library:try_again')}</AppButton>
        {/if}
      </div>
    </Card>
  </div>
{:else if shown.songs.length === 0}
  <div class="own-figures">
    {@render heading()}
    <Card glass gap="0.8rem" padding="1.25rem 1.375rem">
      <div>{t('own_songs:none', { action: t('publish:publish_to_library') })}</div>
      <div class="own-figures-buttons">
        <AppButton onclick={() => void goto(libraryPath)}>{t('own_songs:open_library')}</AppButton>
      </div>
    </Card>
  </div>
{:else}
  <div class="own-figures">
    {@render heading()}
    {#if away !== null}
      <div class="own-figures-offline" role="status"><IconWifi /> {away}</div>
    {/if}
    {#if totals !== null}
      <section class="own-figures-totals" aria-label={t('own_songs:totals_title')}>
        {#each tiles as tile (tile.id)}
          <div class={['own-figures-tile', 'glass', `own-figures-tile-${tile.id}`]}>
            <span class="own-figures-tile-value">{numbers.whole.format(tile.value)}</span>
            <span class="own-figures-tile-label">{tile.label}</span>
          </div>
        {/each}
      </section>
      <!-- The service gives at most so many songs, the newest: the totals are of those. -->
      {#if shown.songs.length >= OWN_PUBLISHED_LIST_MAX}
        <div class="own-figures-muted own-figures-newest">
          {t('own_songs:totals_newest', {
            count: OWN_PUBLISHED_LIST_MAX,
            number: numbers.whole.format(OWN_PUBLISHED_LIST_MAX),
          })}
        </div>
      {/if}
    {/if}
    <ul class="own-figures-songs" aria-label={t('own_songs:page_title')} bind:this={list}>
      {#each listed as song (song.id)}
        {@const downloads = downloadsOf(song)}
        {@const reviews = song.reviews}
        {@const hidden = song.state === 'hidden'}
        <li
          class={['own-figures-song', 'glass-plain', { 'own-figures-song-hidden': hidden }]}
          data-own-song={song.id}
        >
          <div class="own-figures-head">
            <div class="own-figures-title-block">
              <h2 class="own-figures-title" tabindex="-1">
                {#if song.state === 'public'}
                  <AppLink class="own-figures-title-link" href={songPageOf(song)}>
                    {song.title}
                  </AppLink>
                {:else}
                  {song.title}
                {/if}
              </h2>
              <span class={['own-figures-pill', { 'own-figures-pill-hidden': hidden }]}>
                {#if hidden}
                  <IconTriangleAlert aria-hidden="true" />
                {/if}
                {hidden ? t('own_songs:state_hidden') : t('own_songs:state_public')}
              </span>
            </div>
            <OwnSongMenu {song} unavailable={away} onGone={() => figures.remove(song.id)} />
          </div>
          {#if hidden}
            <div class="own-figures-hidden">
              {#if song.hiddenFor !== null}
                <div>{t(`account:song_hidden_reason.${song.hiddenFor}`)}</div>
              {/if}
              <div>{t('own_songs:hidden_what_to_do')}</div>
            </div>
          {/if}
          <div class="own-figures-body">
            <section class="own-figures-part own-figures-downloads">
              <h3 class="own-figures-part-title">{t('own_songs:downloads')}</h3>
              <DownloadsChart days={song.downloadsByDay} title={song.title}>
                {#snippet head()}
                  {@const number = numbers.whole.format(downloads)}
                  {@const said = t('library:downloads', { count: downloads, number })}
                  {@const at = said.indexOf(number)}
                  <div class="own-figures-total">
                    <!-- One counted sentence, its number drawn big wherever the language puts it. -->
                    <span class="own-figures-total-said">
                      {#if at < 0}
                        {said}
                      {:else}
                        {said.slice(0, at)}<span class="own-figures-big">{number}</span>{said.slice(
                          at + number.length
                        )}
                      {/if}
                    </span>
                    {#if downloads > 0}
                      <!-- Each part a small pill, which wraps as a whole. -->
                      <span class="own-figures-split">
                        <span class="own-figures-split-part">
                          {t('own_songs:signed_in_count', {
                            count: song.downloads.signedIn,
                            number: numbers.whole.format(song.downloads.signedIn),
                          })}
                        </span>
                        <span class="own-figures-split-part">
                          {t('own_songs:not_signed_in_count', {
                            count: song.downloads.signedOut,
                            number: numbers.whole.format(song.downloads.signedOut),
                          })}
                        </span>
                      </span>
                    {/if}
                  </div>
                {/snippet}
              </DownloadsChart>
            </section>
            <div class="own-figures-side">
              <section class="own-figures-part own-figures-reviews">
                <h3 class="own-figures-part-title">{t('library_song:reviews')}</h3>
                {#if reviews.count === 0 || reviews.overall === null}
                  <div class="own-figures-muted">{t('own_songs:no_reviews')}</div>
                {:else}
                  <div class="own-figures-review-head">
                    <div class="own-figures-average">
                      <span
                        class="own-figures-average-number"
                        role="img"
                        aria-label={t('library_song:average_stars', {
                          average: numbers.average.format(reviews.overall),
                        })}
                      >
                        <IconStar />
                        {numbers.average.format(reviews.overall)}
                      </span>
                      <span class="own-figures-muted own-figures-count">
                        {t('library_song:reviews_count', {
                          count: reviews.count,
                          number: numbers.whole.format(reviews.count),
                        })}
                      </span>
                    </div>
                    <ul class="own-figures-spread" aria-label={t('library_song:spread_label')}>
                      {#each spreadBars(song.reviewSpread) as bar (bar.stars)}
                        <li
                          class="own-figures-spread-row"
                          aria-label={t('library_song:spread_row', {
                            stars: numbers.whole.format(bar.stars),
                            number: numbers.whole.format(bar.given),
                          })}
                        >
                          <span class="own-figures-spread-stars" aria-hidden="true">
                            {numbers.whole.format(bar.stars)}
                          </span>
                          <span class="own-figures-bar own-figures-bar-thin" aria-hidden="true">
                            <span class="own-figures-bar-fill" style="width:{bar.share * 100}%"
                            ></span>
                          </span>
                          <span class="own-figures-spread-given" aria-hidden="true">
                            {numbers.whole.format(bar.given)}
                          </span>
                        </li>
                      {/each}
                    </ul>
                  </div>
                  {#each [{ id: 'accuracy', name: t('library_song:accuracy'), value: reviews.accuracy }, { id: 'playability', name: t('library_song:playability'), value: reviews.playability }] as score (score.id)}
                    <div class="own-figures-score">
                      <span class="own-figures-score-name">{score.name}</span>
                      {#if score.value === null}
                        <span class="own-figures-muted">–</span>
                      {:else}
                        <span class="own-figures-bar" aria-hidden="true">
                          <span
                            class="own-figures-bar-fill"
                            style="width:{(score.value / 5) * 100}%"
                          ></span>
                        </span>
                        <span class="own-figures-score-value">
                          {numbers.average.format(score.value)}
                        </span>
                      {/if}
                    </div>
                  {/each}
                {/if}
              </section>
              <section class="own-figures-part own-figures-remixes">
                <h3 class="own-figures-part-title">{t('own_songs:remixes')}</h3>
                {#if song.remixes === 0}
                  <div class="own-figures-muted">{t('own_songs:no_remixes')}</div>
                {:else}
                  <div class="own-figures-line">
                    <span>
                      {t('own_songs:remixes_count', {
                        count: song.remixes,
                        number: numbers.whole.format(song.remixes),
                      })}
                    </span>
                    <AppLink
                      class="own-figures-link"
                      href={remixesOf(song.id)}
                      aria-label={t('own_songs:show_remixes_of', { title: song.title })}
                    >
                      {t('own_songs:show_remixes')}
                    </AppLink>
                  </div>
                {/if}
              </section>
            </div>
          </div>
        </li>
      {/each}
    </ul>
    <!-- Stays once all are shown, so that it can say so. -->
    {#if shown.songs.length > PAGE_SIZE}
      <div class="own-figures-line own-figures-more">
        <span class="own-figures-muted" role="status">
          {t('own_songs:shown_of', {
            count: shown.songs.length,
            shown: numbers.whole.format(listed.length),
            number: numbers.whole.format(shown.songs.length),
          })}
        </span>
        {#if listed.length < shown.songs.length}
          <AppButton onclick={() => void showMore()}>{t('own_songs:show_more')}</AppButton>
        {/if}
      </div>
    {/if}
  </div>
{/if}

<style>
  .own-figures {
    display: flex;
    flex-direction: column;
    gap: 1.25rem;
    font-variant-numeric: lining-nums;
  }

  /* The page's buttons drawn as the account page's: a dark tile on the glass, 44px tall. Not the
     rows of a "⋯" menu (SongMenuRow); :where keeps the rule as specific as it was. */
  .own-figures :global(.app-button:not(:where(.floating-dropdown-children *))) {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.5rem;
    min-height: 2.75rem;
    padding: 0.375rem 1rem;
    border-radius: 0.625rem;
    background-color: var(--inner-tile);
    color: var(--primary-text);
    font-size: 1rem;
    font-weight: 700;
  }

  .own-figures :global(.app-button:focus-visible) {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  .own-figures-line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 1rem;
  }

  .own-figures-state {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
  }

  .own-figures-buttons {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 0.5rem;
  }

  .own-figures-muted {
    color: var(--text-quiet);
  }

  .own-figures-offline {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.625rem 0.875rem;
    border-radius: var(--radius-card);
    background-color: var(--secondary);
    color: var(--secondary-text);
  }

  .own-figures-totals {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 0.75rem;
  }

  .own-figures-tile {
    display: flex;
    flex-direction: column;
    gap: 0.125rem;
    min-width: 0;
    padding: 0.875rem 1.125rem;
    border-radius: var(--radius-card);
  }

  .own-figures-tile-value {
    font-size: 1.75rem;
    font-weight: 700;
    line-height: 1.1;
    font-variant-numeric: lining-nums tabular-nums;
  }

  .own-figures-tile-label {
    overflow: hidden;
    color: var(--text-quiet);
    font-size: 0.9375rem;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .own-figures-songs {
    display: flex;
    flex-direction: column;
    gap: 1.25rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  /* A glass panel without the blur: twenty of them on a page. */
  .own-figures-song {
    display: flex;
    flex-direction: column;
    gap: 0.875rem;
    padding: 1.25rem 1.375rem 1.375rem;
    border: 1px solid transparent;
    border-radius: var(--radius-panel);
  }

  .own-figures-song-hidden {
    border-color: color-mix(in srgb, var(--orange) 80%, transparent);
  }

  .own-figures-head {
    display: flex;
    align-items: center;
    gap: 0.6rem;
  }

  .own-figures-title-block {
    display: flex;
    flex: 1;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.3rem 0.6rem;
    min-width: 0;
  }

  .own-figures-title {
    min-width: 0;
    margin: 0;
    font-size: 1.375rem;
    font-weight: 700;
    line-height: 1.2;
    overflow-wrap: anywhere;
  }

  .own-figures-title:focus-visible,
  .own-figures-title :global(.own-figures-title-link:focus-visible) {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
    border-radius: 0.25rem;
  }

  .own-figures-title :global(.own-figures-title-link) {
    color: inherit;
  }

  /* As on the account page: Public ringed in the accent; Hidden filled in the warning colour, with
     its sign. */
  .own-figures-pill {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    gap: 0.375rem;
    height: 1.625rem;
    padding: 0 0.625rem;
    border: 1px solid var(--accent);
    border-radius: 999px;
    color: color-mix(in srgb, var(--accent) 55%, white);
    font-size: 0.84375rem;
    font-weight: 700;
  }

  .own-figures-pill-hidden {
    border-color: var(--orange);
    background-color: var(--orange);
    color: var(--text-dark);
  }

  .own-figures-hidden {
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
    padding: 0.625rem 0.875rem;
    border: 1px solid color-mix(in srgb, var(--orange) 55%, transparent);
    border-radius: var(--radius-card);
    background-color: color-mix(in srgb, var(--orange) 14%, transparent);
    font-size: 0.96875rem;
    font-weight: 600;
    line-height: 1.35;
  }

  .own-figures-body {
    display: grid;
    grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
    gap: 0.8rem 1.5rem;
  }

  .own-figures-side {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    min-width: 0;
  }

  .own-figures-part {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    min-width: 0;
  }

  /* Said by what each part shows; the names stay for screen readers, which move by them. */
  .own-figures-part-title {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    padding: 0;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
    border: 0;
  }

  .own-figures-total {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.1rem 0.8rem;
    min-width: 0;
    font-variant-numeric: lining-nums tabular-nums;
  }

  .own-figures-total-said {
    font-size: 0.85rem;
    font-weight: bold;
  }

  .own-figures-big {
    font-size: 1.4rem;
    line-height: 1.1;
  }

  /* Who downloaded it, each part a small pill on the inner tiles' colour, apart by the gap. */
  .own-figures-split {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem;
    min-width: 0;
    font-size: 0.8rem;
  }

  .own-figures-split-part {
    padding: 0.0625rem 0.4375rem;
    border-radius: 0.375rem;
    background-color: var(--inner-tile);
    white-space: nowrap;
  }

  .own-figures-remixes {
    padding-top: 0.5rem;
    border-top: 1px solid color-mix(in srgb, currentColor 16%, transparent);
    font-size: 0.9375rem;
  }

  .own-figures-more {
    padding: 0 0.2rem;
  }

  .own-figures-more :global(.app-button) {
    margin-left: auto;
  }

  .own-figures-review-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1.2rem;
  }

  .own-figures-average {
    display: flex;
    flex-direction: column;
  }

  .own-figures-average-number {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    font-size: 1.4rem;
    font-weight: bold;
    line-height: 1.1;
    white-space: nowrap;
  }

  .own-figures-average-number :global(svg) {
    color: var(--icon-color);
    font-size: 0.8em;
  }

  .own-figures-count {
    font-size: 0.85rem;
  }

  .own-figures-spread {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 0.15rem;
    min-width: 7rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .own-figures-spread-row {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    font-size: 0.7rem;
    line-height: 1;
  }

  .own-figures-spread-stars,
  .own-figures-spread-given {
    width: 1.2rem;
    font-variant-numeric: lining-nums tabular-nums;
    opacity: 0.8;
  }

  .own-figures-spread-stars {
    width: 0.7rem;
    text-align: right;
  }

  .own-figures-bar {
    position: relative;
    flex: 1;
    height: 0.5rem;
    border-radius: 1rem;
    background-color: color-mix(in srgb, currentColor 16%, transparent);
    overflow: hidden;
  }

  .own-figures-bar-thin {
    height: 0.3rem;
  }

  .own-figures-bar-fill {
    position: absolute;
    inset: 0 auto 0 0;
    border-radius: 1rem;
    background-color: var(--accent);
  }

  .own-figures-score {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    font-size: 0.9rem;
  }

  .own-figures-score-name {
    width: 6.5rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .own-figures-score .own-figures-bar {
    max-width: 8rem;
  }

  .own-figures-score-value {
    font-variant-numeric: lining-nums tabular-nums;
  }

  .own-figures-line :global(.own-figures-link) {
    display: inline-flex;
    align-items: center;
    min-height: 2.75rem;
    margin-left: auto;
    color: var(--accent);
    font-weight: 700;
    text-decoration: underline;
  }

  .own-figures-line :global(.own-figures-link:focus-visible) {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
    border-radius: 0.25rem;
  }

  .own-figures-placeholder {
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }

  .placeholder-block {
    border-radius: var(--radius-panel);
    background-color: rgba(var(--primary-rgb), var(--glass-opacity));
    opacity: 0.6;
    animation: own-figures-pulse 1.4s ease-in-out infinite;
  }

  .placeholder-totals {
    height: 4rem;
  }

  .placeholder-card {
    height: 12rem;
  }

  @keyframes own-figures-pulse {
    50% {
      opacity: 0.3;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .placeholder-block {
      animation: none;
    }
  }

  @media only screen and (max-width: 920px) {
    .own-figures {
      gap: 0.75rem;
    }

    .own-figures :global(.app-button:not(:where(.floating-dropdown-children *))) {
      padding: 0.375rem 0.875rem;
      font-size: 0.9375rem;
    }

    .own-figures-totals,
    .own-figures-songs {
      gap: 0.5rem;
    }

    .own-figures-tile {
      padding: 0.625rem 0.875rem;
    }

    .own-figures-tile-value {
      font-size: 1.5rem;
    }

    .own-figures-song {
      padding: 1rem;
      border-radius: 0.875rem;
    }

    .own-figures-title {
      font-size: 1.1875rem;
    }
  }

  @media (max-width: 600px) {
    .own-figures-totals {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    .own-figures-body {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
