<svelte:options css="injected" />

<script lang="ts">
  /**
   * The account page's card of one's Published Songs (the interface study, 3.2 and 3.9; the owner's
   * choice 12): the newest first, each with its state, a hidden one marked, the average of its
   * Reviews once it has one and its Downloads, and its "⋯"; and beside the heading, a button to the
   * page of their figures. With none, how a song is published. MusicPart places it only while the
   * music switch is on and someone is signed in.
   */
  import { onMount, untrack } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import IconDownload from '~icons/fa6-solid/download';
  import IconStar from '~icons/fa6-solid/star';
  import IconTriangleExclamation from '~icons/fa6-solid/triangle-exclamation';
  import Card from '../../layout/Card.svelte';
  import Header from '../../header/Header.svelte';
  import AppButton from '../../inputs/AppButton.svelte';
  import AppLink from '../../AppLink.svelte';
  import OwnSongMenu from './OwnSongMenu.svelte';
  import { shownCount, songPageOf } from './LibrarySongRow.svelte';
  import { music } from '$lib/music/switch.svelte';
  import { downloadsOf, OwnFigures, signedInAccount } from '$lib/music/library/figures.svelte';
  import { changesOf } from '$lib/music/library/publishedChanges.svelte';
  import { language, t } from '$i18n/binding.svelte';

  /** How many songs the card lists; the page lists them all. */
  const SHOWN = 5;

  let online = $state(typeof navigator === 'undefined' || navigator.onLine);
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
    short: new Intl.NumberFormat(language(), { notation: 'compact', maximumFractionDigits: 1 }),
  });
  const away = $derived(online ? null : t('publish:offline'));
  const songsPath = resolve('/[account=account]/songs', { account: 'account' });

  onMount(() => () => figures.stop());

  /** What the last reading was asked for: a change of the Published Songs alone reads quietly. */
  let asked: { readonly session: number; readonly reads: number } | null = null;

  // Read on opening, again when asked, in each session while the card is there, and quietly
  // whenever this Account's Published Songs changed, here or in another tab.
  $effect(() => {
    const now = {
      session: music.session,
      reads,
      changes: account === null ? 0 : changesOf(account),
    };
    const service = music.service;
    if (account === null || service === null) return;
    untrack(() => {
      const quiet = asked !== null && asked.session === now.session && asked.reads === now.reads;
      asked = now;
      void figures.read(service, quiet);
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
  <Card
    background="none"
    border="secondary"
    gap="0.7rem"
    padding="0.8rem 1rem"
    class="own-songs-card"
  >
    <div class="own-songs-head">
      <Header type="h2" textSize="1.2rem">{t('own_songs:page_title')}</Header>
      {#if shown.kind !== 'ready' || shown.songs.length > 0}
        <AppButton onclick={() => void goto(songsPath)}>{t('own_songs:see_figures')}</AppButton>
      {/if}
    </div>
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
    {:else if shown.songs.length === 0}
      <div class="own-songs-muted">
        {t('own_songs:none', { action: t('publish:publish_to_library') })}
      </div>
    {:else}
      <ul class="own-songs-list" aria-label={t('own_songs:page_title')}>
        {#each shown.songs.slice(0, SHOWN) as song (song.id)}
          {@const downloads = downloadsOf(song)}
          {@const average = song.reviews.count > 0 ? song.reviews.overall : null}
          {@const hidden = song.state === 'hidden'}
          <li class={['own-songs-row', { 'own-songs-row-hidden': hidden }]}>
            <div class="own-songs-main">
              {#if song.state === 'public'}
                <AppLink class="own-songs-title" href={songPageOf(song.id)}>{song.title}</AppLink>
              {:else}
                <span class="own-songs-title">{song.title}</span>
              {/if}
              <div class="own-songs-state">
                {#if hidden}
                  <span class="own-songs-state-icon" aria-hidden="true">
                    <IconTriangleExclamation />
                  </span>
                {/if}
                <span>
                  {song.state === 'public'
                    ? t('own_songs:state_public')
                    : song.hiddenFor === null
                      ? t('own_songs:state_hidden')
                      : t('own_songs:hidden_because', {
                          reason: t(`account:song_hidden_reason.${song.hiddenFor}`),
                        })}
                </span>
              </div>
            </div>
            <div class="own-songs-figures">
              {#if average !== null}
                <span
                  role="img"
                  aria-label={t('own_songs:review_label', {
                    count: song.reviews.count,
                    number: numbers.whole.format(song.reviews.count),
                    average: numbers.average.format(average),
                  })}
                >
                  <IconStar />
                  {numbers.average.format(average)}
                </span>
              {/if}
              <span
                class={{ 'own-songs-none': downloads === 0 }}
                role="img"
                aria-label={t('library:downloads', {
                  count: shownCount(downloads),
                  number: numbers.short.format(downloads),
                })}
              >
                <IconDownload />
                {numbers.short.format(downloads)}
              </span>
            </div>
            <OwnSongMenu {song} unavailable={away} onGone={() => figures.remove(song.id)} />
          </li>
        {/each}
      </ul>
      {#if shown.songs.length > SHOWN}
        <div class="own-songs-muted">
          {t('own_songs:more_songs', {
            count: shown.songs.length - SHOWN,
            number: numbers.whole.format(shown.songs.length - SHOWN),
          })}
        </div>
      {/if}
    {/if}
  </Card>
{/if}

<style>
  /* The heading wraps within its own room before the button leaves its line: the line is laid out
     from the heading's longest word, and the button goes under it only when even that does not
     leave it room. */
  .own-songs-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.4rem 0.6rem;
  }

  .own-songs-head > :global(:first-child) {
    flex: 1 1 0;
  }

  .own-songs-head :global(.app-button) {
    flex-shrink: 0;
    margin-left: auto;
    white-space: nowrap;
  }

  .own-songs-list {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .own-songs-row {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    padding: 0.4rem 0.4rem 0.4rem 0.7rem;
    border-radius: 0.4rem;
    background-color: var(--primary);
    color: var(--primary-text);
  }

  .own-songs-main {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
  }

  .own-songs-main :global(.own-songs-title) {
    overflow: hidden;
    color: inherit;
    font-weight: bold;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .own-songs-state {
    font-size: 0.85rem;
    opacity: 0.85;
  }

  .own-songs-row-hidden {
    box-shadow: inset 0.2rem 0 0 var(--orange);
  }

  .own-songs-row-hidden .own-songs-state {
    opacity: 1;
  }

  .own-songs-state-icon {
    display: inline-flex;
    margin-right: 0.3rem;
    vertical-align: -0.1em;
  }

  .own-songs-figures {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: 0.8rem;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .own-songs-figures > span {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
  }

  .own-songs-none {
    opacity: 0.7;
  }

  .own-songs-line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 1rem;
  }

  .own-songs-muted {
    opacity: 0.8;
  }

  .own-songs-placeholder {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }

  .own-songs-placeholder-line {
    height: 2.6rem;
    border-radius: 0.4rem;
    background-color: var(--primary);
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

  @media (max-width: 480px) {
    .own-songs-row {
      flex-wrap: wrap;
    }

    .own-songs-main {
      flex-basis: 100%;
      order: 0;
    }

    .own-songs-figures {
      flex: 1;
    }
  }
</style>
