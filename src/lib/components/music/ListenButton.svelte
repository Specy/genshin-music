<svelte:options css="injected" />

<script lang="ts">
  /**
   * The Listen button (the interface study, 3.6) that a row or a page of the Song Library places
   * for a song: ▶ to listen, a spinner while the song's file and its instruments load, ⏸ while it
   * plays. Every button given the same song's key shows the same listen, wherever it is. The small
   * square of a song row by default; `labelled` makes it a button with its word, for a page.
   */
  import type { ClassValue } from 'svelte/elements';
  import { beforeNavigate } from '$app/navigation';
  import IconPlay from '~icons/fa6-solid/play';
  import IconPause from '~icons/fa6-solid/pause';
  import IconSpinner from '~icons/fa6-solid/spinner';
  import AppButton from '../inputs/AppButton.svelte';
  import SongActionButton from '../inputs/SongActionButton.svelte';
  import { listenStore, type ListenRequest } from '$stores/ListenStore.svelte';
  import { t } from '$i18n/binding.svelte';

  let {
    song,
    labelled = false,
    disabled = false,
    tooltip,
    class: cls = '',
  }: {
    song: ListenRequest;
    labelled?: boolean;
    /** Offline, for one: the song cannot come. A listen already playing can still be paused. */
    disabled?: boolean;
    /** Said under the pointer of a labelled button, as why it is disabled. */
    tooltip?: string;
    class?: ClassValue;
  } = $props();

  const phase = $derived(
    listenStore.current !== null && listenStore.current.key === song.key
      ? listenStore.current.phase
      : null
  );
  const name = $derived(
    phase === 'loading'
      ? t('listen:loading_song', { song_name: song.name })
      : phase === 'playing'
        ? t('listen:pause_song', { song_name: song.name })
        : t('listen:listen_to', { song_name: song.name })
  );

  $effect(() => listenStore.holdButton(song.key));

  beforeNavigate((navigation) => {
    if (navigation.to?.url.pathname === navigation.from?.url.pathname) return;
    listenStore.leavePage({ to: navigation.to?.route.id ?? null, arrived: navigation.complete });
  });

  function press(event: MouseEvent) {
    listenStore.toggle(
      song,
      event.currentTarget instanceof HTMLElement ? event.currentTarget : null
    );
  }
</script>

{#snippet icon()}
  {#if phase === 'loading'}
    <IconSpinner class="listen-spinner" />
  {:else if phase === 'playing'}
    <IconPause />
  {:else}
    <IconPlay />
  {/if}
{/snippet}

{#if labelled}
  <AppButton
    class={['listen-button', cls]}
    toggled={phase === 'playing'}
    disabled={disabled && phase === null}
    {tooltip}
    ariaLabel={name}
    onclick={press}
    {icon}
  >
    {phase === 'playing' ? t('common:pause') : t('listen:listen')}
  </AppButton>
{:else}
  <SongActionButton
    class={['listen-button', cls]}
    ariaLabel={name}
    tooltip={phase === 'playing' ? t('common:pause') : t('listen:listen')}
    onclick={press}
  >
    {@render icon()}
  </SongActionButton>
{/if}

<style>
  /* The icon is a ring of dots that does not turn by itself (as in the old Library row), and it is
     an element of the icon component's own, hence :global on a name of this file's. */
  :global(.listen-spinner) {
    animation: listen-spinner-turn 1.2s linear infinite;
  }

  @keyframes listen-spinner-turn {
    to {
      transform: rotate(360deg);
    }
  }

  /* With less motion asked for, the ring of dots stands still: it still reads as loading. */
  @media (prefers-reduced-motion: reduce) {
    :global(.listen-spinner) {
      animation: none;
    }
  }
</style>
