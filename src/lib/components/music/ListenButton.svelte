<svelte:options css="injected" />

<script lang="ts">
  /**
   * The Listen button (the interface study, 3.6) that a row or a page of the Song Library places
   * for a song: ▶ to listen, a spinner while the song's file and its instruments load, ⏸ while it
   * plays. Every button given the same song's key shows the same listen, wherever it is. The small
   * square of a song row by default; `labelled` makes it a button with its word, for a page;
   * `round` the quiet circle of a song card, filled in the accent while it plays, as wide as
   * `--listen-round-size` says (2.75rem when unset), its press area never smaller than 2.75rem.
   */
  import type { ClassValue } from 'svelte/elements';
  import { beforeNavigate } from '$app/navigation';
  import { onlyShallow } from '$lib/utils/shallowNavigation';
  import IconPlay from '~icons/fa6-solid/play';
  import IconPause from '~icons/fa6-solid/pause';
  import IconSpinner from '~icons/fa6-solid/spinner';
  import AppButton from '../inputs/AppButton.svelte';
  import SongActionButton from '../inputs/SongActionButton.svelte';
  import Tooltip from '../utility/Tooltip.svelte';
  import { hasTooltip } from '../utility/tooltip';
  import { leavingOf, listenStore, type ListenRequest } from '$stores/ListenStore.svelte';
  import { t } from '$i18n/binding.svelte';
  import { READS_FILE_MARK } from '$lib/music/library/readsFile';

  let {
    song,
    labelled = false,
    round = false,
    disabled = false,
    tooltip,
    readsFile = false,
    class: cls = '',
  }: {
    song: ListenRequest;
    labelled?: boolean;
    /** The song card's look: a quiet round button, filled in the accent while it plays. */
    round?: boolean;
    /** Offline, for one: the song cannot come. A listen already playing can still be paused. */
    disabled?: boolean;
    /** Said under the pointer of a labelled button, as why it is disabled. */
    tooltip?: string;
    /** Whether a press may read a Published Song's file, which a page may ask its pass for ahead (READS_FILE). */
    readsFile?: boolean;
    class?: ClassValue;
  } = $props();
  const readsFileMark = $derived(readsFile ? READS_FILE_MARK : {});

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
    if (onlyShallow(navigation)) return;
    if (navigation.to?.url.pathname === navigation.from?.url.pathname) return;
    listenStore.leavePage(leavingOf(navigation));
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
{:else if round}
  <button
    type="button"
    class={[
      'listen-button',
      'listen-round',
      { 'listen-round-on': phase === 'playing' },
      hasTooltip(true),
      cls,
    ]}
    aria-label={name}
    onclick={press}
    {...readsFileMark}
  >
    {@render icon()}
    <!-- Centred on the circle, its arrow at the circle's middle. -->
    <Tooltip style="left:50%;translate:-50% 0;white-space:nowrap"
      >{phase === 'playing' ? t('common:pause') : t('listen:listen')}</Tooltip
    >
  </button>
{:else}
  <SongActionButton
    class={['listen-button', cls]}
    disabled={disabled && phase === null}
    ariaLabel={name}
    tooltip={phase === 'playing' ? t('common:pause') : t('listen:listen')}
    onclick={press}
  >
    {@render icon()}
  </SongActionButton>
{/if}

<style>
  /* A circle in the card's tile colour, as Download's square beside it, the icon in the accent;
     filled in the accent while its song plays. 2.75rem wide, or what --listen-round-size says (a
     phone's tighter card), its icon kept in proportion. On a row that is itself the tile colour,
     the host gives the circle another through --listen-round-fill. */
  .listen-round {
    position: relative;
    display: grid;
    flex-shrink: 0;
    place-items: center;
    width: var(--listen-round-size, 2.75rem);
    height: var(--listen-round-size, 2.75rem);
    padding: 0;
    border: none;
    border-radius: 50%;
    background-color: var(--listen-round-fill, var(--inner-tile));
    color: var(--accent);
    font-size: calc(var(--listen-round-size, 2.75rem) * 4 / 11);
    cursor: pointer;
    transition: filter 120ms;
  }

  /* A smaller circle is still a finger's target: its press area reaches past it to 2.75rem. */
  .listen-round::before {
    content: '';
    position: absolute;
    inset: min(0px, calc((var(--listen-round-size, 2.75rem) - 2.75rem) / 2));
  }

  /* The play triangle's weight is left of its box: nudged so that it looks centred in the circle. */
  .listen-round:not(.listen-round-on) :global(svg:not(.listen-spinner)) {
    margin-left: 0.15rem;
  }

  .listen-round-on {
    background-color: var(--accent);
    color: var(--accent-text);
  }

  .listen-round:focus-visible {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  @media (hover: hover) {
    .listen-round:hover {
      filter: brightness(1.14);
    }
  }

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
