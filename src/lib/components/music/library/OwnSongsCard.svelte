<svelte:options css="injected" />

<script lang="ts">
  /**
   * The account page's card "Your songs in the Song Library" (the interface study, 3.2 and 3.9; the
   * owner's choice 12): the person's Published Songs, the newest first, each with its state, the
   * average of its Reviews and its Downloads, and its "⋯"; and a button to the page of their
   * figures. With none, how a song is published. MusicPart places it only while the music switch
   * is on and someone is signed in.
   */
  import { onMount, untrack } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import IconDownload from '~icons/fa6-solid/download';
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
  <Card background="none" border="secondary" gap="0.8rem" class="own-songs-card">
    <Header type="h2">{t('own_songs:card_title')}</Header>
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
      <ul class="own-songs-list" aria-label={t('own_songs:card_title')}>
        {#each shown.songs.slice(0, SHOWN) as song (song.id)}
          {@const downloads = downloadsOf(song)}
          {@const average = song.reviews.count > 0 ? song.reviews.overall : null}
          <li class="own-songs-row">
            <div class="own-songs-main">
              {#if song.state === 'public'}
                <AppLink class="own-songs-title" href={songPageOf(song.id)}>{song.title}</AppLink>
              {:else}
                <span class="own-songs-title">{song.title}</span>
              {/if}
              <div class={['own-songs-state', { 'own-songs-hidden': song.state === 'hidden' }]}>
                {song.state === 'public'
                  ? t('own_songs:state_public')
                  : song.hiddenFor === null
                    ? t('own_songs:state_hidden')
                    : t('own_songs:hidden_because', {
                        reason: t(`account:song_hidden_reason.${song.hiddenFor}`),
                      })}
              </div>
            </div>
            <div class="own-songs-figures">
              <span
                class={{ 'own-songs-no-average': average === null }}
                role="img"
                aria-label={average === null
                  ? t('own_songs:no_reviews')
                  : t('own_songs:review_label', {
                      count: song.reviews.count,
                      number: numbers.whole.format(song.reviews.count),
                      average: numbers.average.format(average),
                    })}
              >
                ★ {average === null ? '–' : numbers.average.format(average)}
              </span>
              <span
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
    {#if shown.kind !== 'ready' || shown.songs.length > 0}
      <div class="own-songs-buttons">
        <AppButton onclick={() => void goto(songsPath)}>{t('own_songs:see_figures')}</AppButton>
      </div>
    {/if}
  </Card>
{/if}

<style>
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

  .own-songs-hidden {
    padding-left: 0.4rem;
    border-left: 0.2rem solid var(--orange);
    opacity: 1;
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

  .own-songs-no-average {
    opacity: 0.6;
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

  .own-songs-buttons {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 0.5rem;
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
