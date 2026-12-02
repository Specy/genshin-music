<svelte:options css="injected" />

<script lang="ts">
  /**
   * The mini player (the interface study, 3.4 and 3.6) that the Song Library's pages mount at
   * their foot: the song being listened to, with play and pause, a bar to drag to any point, the
   * time, and a cross that stops it. It shows only while a song is listened to, held above the page
   * and clear of the rail, and while one is mounted the listen goes on from page to page.
   *
   * A page mounts it as the last thing in its scrolling content: while it shows, it leaves room
   * there as tall as itself, so that the end of the page is never under it. A page may give it
   * buttons of its own for the song, before the cross (`actions`, given the listen's key): the
   * Song Library's is Download. A listen that carries the address of its song's page (its request's
   * `page`) has its title and author as a link to it, with a word that says so, unless that page is
   * the one open. While the song loads, one status region that stays says so.
   */
  import { onMount, type Snippet } from 'svelte';
  import { beforeNavigate } from '$app/navigation';
  import { page } from '$app/state';
  import { resolve } from '$app/paths';
  import IconPlay from '~icons/fa6-solid/play';
  import IconPause from '~icons/fa6-solid/pause';
  import IconSpinner from '~icons/fa6-solid/spinner';
  import IconXmark from '~icons/fa6-solid/xmark';
  import AppLink from '../AppLink.svelte';
  import Tooltip from '../utility/Tooltip.svelte';
  import { hasTooltip } from '../utility/tooltip';
  import { listenStore } from '$stores/ListenStore.svelte';
  import { songTime } from '$lib/music/listen/time';
  import { language, t } from '$i18n/binding.svelte';

  /** How far an arrow key moves the song, in seconds. */
  const STEP_S = 5;

  let { actions }: { actions?: Snippet<[string]> } = $props();

  /** The site's base, before every address in the App: '' at the root of its site. */
  const base = resolve('/').replace(/\/$/, '');

  onMount(() => listenStore.holdMini());

  beforeNavigate((navigation) => {
    if (navigation.to?.url.pathname === navigation.from?.url.pathname) return;
    listenStore.leavePage({ to: navigation.to?.route.id ?? null, arrived: navigation.complete });
  });

  const current = $derived(listenStore.current);
  /** The song's page to link to: none when the listen has none, or when it is the page open. */
  const pageOfSong = $derived(
    current === null || current.page === null || isOpen(current.page) ? null : current.page
  );
  const loading = $derived(current?.phase === 'loading');
  const durationS = $derived(current?.durationS ?? 0);
  const ready = $derived(current !== null && current.phase !== 'loading' && durationS > 0);
  /**
   * The bar being dragged: by which pointer, for which song, and to where, shown until it is let
   * go. Another pointer does not move it, and it is dropped when the song changes under it.
   */
  let drag = $state<{
    readonly pointerId: number;
    readonly key: string;
    readonly toS: number;
  } | null>(null);
  const dragged = $derived(drag !== null && drag.key === current?.key ? drag.toS : null);
  let bar: HTMLDivElement | undefined = $state();
  /** How tall the player is, measured, for the room it leaves under the page's content. */
  let height = $state(0);
  const shownS = $derived(dragged ?? current?.positionS ?? 0);
  const share = $derived(durationS > 0 ? Math.min(1, Math.max(0, shownS / durationS)) : 0);
  /**
   * The time as it is said: of the song's length as the page that offered it says it, so that one
   * song has one length wherever it is shown. The bar runs on to the end of its last notes' sound,
   * where the time stays at the length.
   */
  const lengthS = $derived(current?.lengthS ?? durationS);
  const position = $derived(songTime(Math.min(shownS, lengthS), language()));
  const duration = $derived(songTime(lengthS, language()));

  /** Whether `address`, as an AppLink is given it, is the page open now, whatever else its query holds. */
  function isOpen(address: string): boolean {
    const to = new URL(address, page.url.origin);
    const path = page.url.pathname.startsWith(base)
      ? page.url.pathname.slice(base.length)
      : page.url.pathname;
    const trimmed = (one: string) => (one.length > 1 ? one.replace(/\/$/, '') : one);
    return (
      trimmed(path) === trimmed(to.pathname) &&
      [...to.searchParams].every(([name, value]) =>
        page.url.searchParams.getAll(name).includes(value)
      )
    );
  }

  function secondsAt(event: PointerEvent): number {
    const box = bar?.getBoundingClientRect();
    if (box === undefined || box.width <= 0) return shownS;
    return Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)) * durationS;
  }

  function press(event: PointerEvent) {
    if (!ready || current === null) return;
    // A second finger while one drags the bar is not a second drag.
    if (dragged !== null && drag?.pointerId !== event.pointerId) return;
    bar?.setPointerCapture?.(event.pointerId);
    drag = { pointerId: event.pointerId, key: current.key, toS: secondsAt(event) };
  }

  function move(event: PointerEvent) {
    if (drag?.pointerId === event.pointerId) drag = { ...drag, toS: secondsAt(event) };
  }

  function letGo(event: PointerEvent) {
    if (drag?.pointerId !== event.pointerId) return;
    const { key } = drag;
    const to = secondsAt(event);
    drag = null;
    if (listenStore.current?.key === key) listenStore.seek(to);
  }

  /** The pointer went, or lost the bar: nothing is dragged any more. */
  function drop(event: PointerEvent) {
    if (drag?.pointerId === event.pointerId) drag = null;
  }

  /** Stops the song, and gives the focus back to the control it was started from. */
  function close() {
    const from = listenStore.close();
    if (from?.isConnected) from.focus();
  }

  function step(event: KeyboardEvent) {
    if (!ready) return;
    const to =
      event.key === 'ArrowRight' || event.key === 'ArrowUp'
        ? shownS + STEP_S
        : event.key === 'ArrowLeft' || event.key === 'ArrowDown'
          ? shownS - STEP_S
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? durationS
              : null;
    if (to === null) return;
    event.preventDefault();
    listenStore.seek(to);
  }
</script>

<!-- Says that the song is loading: there from the start, so that what comes into it is heard. -->
<div class="mini-player-status" role="status">{loading ? t('library:song_loading') : ''}</div>
{#if current !== null}
  <div
    class="mini-player-room"
    aria-hidden="true"
    style={height > 0 ? `height:calc(${height}px + 1.2rem)` : undefined}
  ></div>
  <div
    class="mini-player"
    role="region"
    aria-label={t('listen:now_playing')}
    bind:offsetHeight={height}
  >
    <button
      class={['mini-player-play', hasTooltip(current.phase !== 'loading')]}
      disabled={current.phase === 'loading'}
      aria-label={current.phase === 'playing' ? t('common:pause') : t('common:play')}
      onclick={() => {
        if (current.phase === 'playing') listenStore.pause();
        else void listenStore.resume();
      }}
    >
      {#if current.phase === 'loading'}
        <IconSpinner class="mini-player-spinner" />
      {:else if current.phase === 'playing'}
        <IconPause />
      {:else}
        <IconPlay />
      {/if}
      {#if current.phase !== 'loading'}
        <Tooltip position="top" style="left:0;white-space:nowrap">
          {current.phase === 'playing' ? t('common:pause') : t('common:play')}
        </Tooltip>
      {/if}
    </button>
    {#if pageOfSong !== null}
      <AppLink class={['mini-player-song', 'mini-player-song-link']} href={pageOfSong}>
        <span class="mini-player-name">{current.name}</span>
        <span class={['mini-player-author', 'mini-player-author-link']}>
          {#if current.author !== null}
            <span class="mini-player-by">{`${current.author} · `}</span>
          {/if}
          <span class="mini-player-open">{t('library:open_song_page')}</span>
        </span>
      </AppLink>
    {:else}
      <div class="mini-player-song">
        <div class="mini-player-name">{current.name}</div>
        {#if current.author !== null}
          <div class="mini-player-author">{current.author}</div>
        {/if}
      </div>
    {/if}
    <div class="mini-player-progress">
      <div
        bind:this={bar}
        class={['mini-player-bar', { 'mini-player-bar-ready': ready }]}
        role="slider"
        tabindex={ready ? 0 : -1}
        aria-label={t('listen:position')}
        aria-disabled={!ready}
        aria-valuemin={0}
        aria-valuemax={Math.round(durationS)}
        aria-valuenow={Math.round(shownS)}
        aria-valuetext={t('listen:position_of_duration', { position, duration })}
        onpointerdown={press}
        onpointermove={move}
        onpointerup={letGo}
        onpointercancel={drop}
        onlostpointercapture={drop}
        onkeydown={step}
      >
        <div class="mini-player-track">
          <div
            class={['mini-player-current', { 'mini-player-dragged': dragged !== null }]}
            style="transform:scaleX({share.toFixed(4)})"
          ></div>
        </div>
        {#if ready}
          <div class="mini-player-thumb" style="left:{(share * 100).toFixed(2)}%"></div>
        {/if}
      </div>
      {#if loading}
        <!-- Said to a screen reader by the status region, which stays when the time comes. -->
        <span class="mini-player-time" aria-hidden="true">{t('library:song_loading')}</span>
      {:else}
        <span class={['mini-player-time', { 'mini-player-waiting': !ready }]}>
          {position} / {duration}
        </span>
      {/if}
    </div>
    {@render actions?.(current.key)}
    <button
      class={['mini-player-close', hasTooltip(true)]}
      aria-label={t('listen:close_player')}
      onclick={close}
    >
      <IconXmark />
      <Tooltip position="top" style="right:0;white-space:nowrap">{t('listen:close_player')}</Tooltip
      >
    </button>
  </div>
{/if}

<style>
  /* Keeps the end of the page's own content above the player, which is held over it: as tall as
     the player and the space under and above it, once measured, and this until then. */
  .mini-player-room {
    flex-shrink: 0;
    height: 4.2rem;
  }

  .mini-player {
    position: fixed;
    z-index: 5;
    left: calc(var(--menu-size) + 0.6rem);
    right: 0.6rem;
    bottom: 0.6rem;
    max-width: 56rem;
    margin: 0 auto;
    display: flex;
    align-items: center;
    gap: 0.6rem;
    padding: 0.4rem 0.5rem;
    background-color: var(--primary);
    color: var(--primary-text);
    border: solid 2px var(--secondary);
    border-radius: 0.5rem;
    box-shadow: 0 4px 12px rgb(0 0 0 / 0.25);
    animation: mini-player-rise 0.2s ease-out;
  }

  @keyframes mini-player-rise {
    from {
      opacity: 0;
      transform: translateY(0.5rem);
    }
  }

  .mini-player-play,
  .mini-player-close {
    display: flex;
    flex-shrink: 0;
    justify-content: center;
    align-items: center;
    width: 2.4rem;
    height: 2.4rem;
    padding: 0;
    border: none;
    border-radius: 0.3rem;
    font-size: 1rem;
    cursor: pointer;
  }

  .mini-player-play {
    background-color: var(--accent);
    color: var(--accent-text);
  }

  .mini-player-close {
    background-color: var(--primary-layer-15);
    color: var(--primary-text);
  }

  /* A ring of dots that does not turn by itself, on an element of the icon component's own. */
  :global(.mini-player-spinner) {
    animation: mini-player-turn 1.2s linear infinite;
  }

  @keyframes mini-player-turn {
    to {
      transform: rotate(360deg);
    }
  }

  .mini-player-play:disabled {
    cursor: default;
    opacity: 0.8;
  }

  @media (hover: hover) {
    .mini-player-play:not(:disabled):hover,
    .mini-player-close:hover {
      filter: brightness(1.1);
    }
  }

  .mini-player :global(.mini-player-song) {
    display: flex;
    flex-direction: column;
    flex: 0 1 14rem;
    min-width: 0;
    line-height: 1.2;
  }

  .mini-player-name,
  .mini-player-author {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* The title and the author as a link to the song's page: the words after the author say so. */
  .mini-player :global(.mini-player-song-link) {
    padding: 0.1rem 0.3rem;
    margin: -0.1rem -0.3rem;
    border-radius: 0.3rem;
    color: inherit;
    text-decoration: none;
  }

  .mini-player :global(.mini-player-song-link:focus-visible) {
    outline: solid 2px var(--accent);
    outline-offset: 1px;
  }

  /* The author gives way first: the word that says the link opens the song's page stays whole. */
  .mini-player-author-link {
    display: flex;
    min-width: 0;
  }

  .mini-player-by {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: pre;
  }

  .mini-player-open {
    flex-shrink: 0;
    text-decoration: underline;
    text-underline-offset: 0.15em;
  }

  @media (hover: hover) {
    .mini-player :global(.mini-player-song-link:hover .mini-player-name) {
      text-decoration: underline;
      text-underline-offset: 0.15em;
    }
  }

  .mini-player-author {
    font-size: 0.85rem;
    opacity: 0.75;
  }

  .mini-player-progress {
    display: flex;
    flex: 1 1 10rem;
    align-items: center;
    gap: 0.6rem;
    min-width: 0;
  }

  /* A track in the primary colour darkened, what has played in the accent, and a round thumb on the
     track where the song is; the whole height of the bar takes a finger. */
  .mini-player-bar {
    position: relative;
    flex: 1;
    height: 2rem;
    touch-action: none;
  }

  .mini-player-bar:not(.mini-player-bar-ready) {
    opacity: 0.5;
  }

  .mini-player-bar-ready {
    cursor: pointer;
  }

  .mini-player-bar:focus-visible {
    outline: solid 2px var(--accent);
    outline-offset: 2px;
    border-radius: 0.2rem;
  }

  .mini-player-track {
    position: absolute;
    top: calc(50% - 0.2rem);
    left: 0;
    right: 0;
    height: 0.4rem;
    background-color: var(--primary-darken-20);
    border-radius: 0.2rem;
    overflow: hidden;
  }

  .mini-player-current {
    height: 100%;
    width: 100%;
    transform-origin: left;
    background-color: var(--accent);
    transition: transform 0.25s linear;
  }

  .mini-player-dragged {
    transition: none;
  }

  .mini-player-thumb {
    position: absolute;
    top: 50%;
    width: 0.95rem;
    height: 0.95rem;
    border: solid 2px var(--primary-text);
    border-radius: 50%;
    background-color: var(--accent);
    box-shadow: 0 1px 3px rgb(0 0 0 / 0.4);
    transform: translate(-50%, -50%);
    pointer-events: none;
  }

  .mini-player-status {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  /* Nothing to read before the song has loaded, but its place is kept so that nothing moves. */
  .mini-player-waiting {
    visibility: hidden;
  }

  .mini-player-time {
    flex-shrink: 0;
    font-size: 0.85rem;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  /* Above the phone tier a plain page is a column with a fifth of the width on each side
     (.default-page in App.css): the player keeps to the same column. */
  @media screen and (min-width: 921px) {
    .mini-player {
      left: 20vw;
      right: 20vw;
      max-width: none;
    }
  }

  /* The rail is a bar along the bottom in portrait: the player sits just above it. */
  @media screen and (orientation: portrait) {
    .mini-player {
      left: 0.6rem;
      bottom: calc(var(--menu-size) + 0.6rem);
    }
  }

  /* A narrow screen gives the bar a row of its own, along the top edge, away from the rail under
     the player. */
  @media screen and (max-width: 560px) {
    .mini-player {
      flex-wrap: wrap;
      row-gap: 0;
      padding-top: 0.1rem;
    }

    .mini-player :global(.mini-player-song) {
      flex: 1 1 0;
    }

    .mini-player-progress {
      order: -1;
      flex-basis: 100%;
    }

    .mini-player-bar {
      height: 1.6rem;
    }

    .mini-player-room {
      height: 6rem;
    }
  }

  /* With less motion asked for nothing moves by itself: no rise, no turning, no gliding bar. */
  @media (prefers-reduced-motion: reduce) {
    .mini-player {
      animation: none;
    }

    :global(.mini-player-spinner) {
      animation: none;
    }

    .mini-player-current {
      transition: none;
    }
  }
</style>
