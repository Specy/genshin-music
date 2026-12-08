<svelte:options css="injected" />

<script lang="ts">
  /**
   * The mini player (the interface study, 3.4 and 3.6) floating at the foot of the Song Library's
   * pages and the Sheet Visualizer: a dark bar floating over the page's column (`.floating-bar`, with a fill and a blur
   * of its own, which do not follow the theme's transparency), low and thin so that it takes little
   * of the page's height, its buttons drawn smaller than their targets. It holds the song being
   * listened to: play and pause, its title and author, the time played and
   * its length on each side of a bar to drag to any point, and a cross that stops it. It shows
   * only while a song is listened to, clear of the rail, and while one is mounted the listen goes
   * on from page to page. It rises in when a listen starts, and sinks out the way it came when the
   * listen ends or is closed.
   *
   * The Song Library's is mounted once by its layout (LibraryListenBar), so that it stays on screen
   * from page to page, with no `room`: each page keeps that room itself (MiniPlayerRoom). Mounted by
   * a page as the last thing in its scrolling content, it leaves that room there itself. A page may
   * give it buttons of its own for the song, before "Open song" (`actions`, given the listen's key,
   * or offered through miniPlayerParts by the page under the layout's): the Song Library's is
   * Download. A listen that carries the address of its song's page (its request's
   * `page`) has "Open song ›", a link to it, unless that page is the one open. While the song
   * loads, one status region that stays says so.
   */
  import { onMount, type Snippet } from 'svelte';
  import { beforeNavigate } from '$app/navigation';
  import { onlyShallow } from '$lib/utils/shallowNavigation';
  import { page } from '$app/state';
  import { resolve } from '$app/paths';
  import IconPlay from '~icons/fa6-solid/play';
  import IconPause from '~icons/fa6-solid/pause';
  import IconSpinner from '~icons/fa6-solid/spinner';
  import IconXmark from '~icons/lucide/x';
  import IconChevronRight from '~icons/lucide/chevron-right';
  import AppLink from '../AppLink.svelte';
  import Tooltip from '../utility/Tooltip.svelte';
  import { hasTooltip } from '../utility/tooltip';
  import { leavingOf, listenStore } from '$stores/ListenStore.svelte';
  import { songTime } from '$lib/music/listen/time';
  import { language, t } from '$i18n/binding.svelte';
  import MiniPlayerRoom from './MiniPlayerRoom.svelte';
  import { miniPlayerLeave, miniPlayerParts } from './miniPlayerParts.svelte';

  /** How far an arrow key moves the song, in seconds. */
  const STEP_S = 5;

  let {
    actions,
    room = true,
  }: {
    /** The page's own buttons for the song; those offered through miniPlayerParts when left out. */
    actions?: Snippet<[string]>;
    /** Whether it leaves its room under the page's content itself (MiniPlayerRoom). */
    room?: boolean;
  } = $props();
  const pageActions = $derived(actions ?? miniPlayerParts.actions);

  /** The site's base, before every address in the App: '' at the root of its site. */
  const base = resolve('/').replace(/\/$/, '');

  onMount(() => listenStore.holdMini());

  beforeNavigate((navigation) => {
    if (onlyShallow(navigation)) return;
    if (navigation.to?.url.pathname === navigation.from?.url.pathname) return;
    listenStore.leavePage(leavingOf(navigation));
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

  /**
   * Stops the song, and gives the focus back to the control it was started from, where the page
   * stands: that control may be far up the page (the Sheet Visualizer's Listen, above its whole
   * sheet), and focusing it must not scroll the person back to it.
   */
  function close() {
    const from = listenStore.close();
    if (from?.isConnected) from.focus({ preventScroll: true });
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
{#if room}
  <MiniPlayerRoom />
{/if}
{#if current !== null}
  <div
    class={['mini-player', 'floating-bar']}
    role="region"
    aria-label={t('listen:now_playing')}
    bind:offsetHeight={miniPlayerParts.height}
    out:miniPlayerLeave={'bar'}
  >
    <button
      type="button"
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
        <IconPlay class="mini-player-play-icon" />
      {/if}
      {#if current.phase !== 'loading'}
        <Tooltip
          position="top"
          style="left:50%;translate:-50% 0;width:max-content;white-space:nowrap"
        >
          {current.phase === 'playing' ? t('common:pause') : t('common:play')}
        </Tooltip>
      {/if}
    </button>
    {#snippet songInfo()}
      <span class="mini-player-name">{current.name}</span>
      {#if current.author !== null}
        <span class="mini-player-author">{current.author}</span>
      {/if}
    {/snippet}
    <!-- The title and author open the song's page too, as "Open song" does, where it has one. -->
    {#if pageOfSong !== null}
      <AppLink class={['mini-player-song', 'mini-player-song-page']} href={pageOfSong}>
        {@render songInfo()}
      </AppLink>
    {:else}
      <div class="mini-player-song">
        {@render songInfo()}
      </div>
    {/if}
    <div class="mini-player-progress">
      {#if loading}
        <!-- Said to a screen reader by the status region, which stays when the time comes. -->
        <span class="mini-player-time" aria-hidden="true">{t('library:song_loading')}</span>
      {:else}
        <span class={['mini-player-time', { 'mini-player-waiting': !ready }]}>{position}</span>
      {/if}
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
          <div class="mini-player-current" style="transform:scaleX({share.toFixed(4)})"></div>
        </div>
        {#if ready}
          <div class="mini-player-thumb" style="left:{(share * 100).toFixed(2)}%"></div>
        {/if}
      </div>
      {#if !loading}
        <span class={['mini-player-time', 'mini-player-length', { 'mini-player-waiting': !ready }]}
          >{duration}</span
        >
      {/if}
    </div>
    <div class="mini-player-buttons">
      {@render pageActions?.(current.key)}
      {#if pageOfSong !== null}
        <AppLink class="mini-player-song-link" href={pageOfSong}>
          <span class="mini-player-open">{t('library:open_song_page')}</span>
          <IconChevronRight aria-hidden="true" />
        </AppLink>
      {/if}
      <button
        type="button"
        class={['mini-player-close', hasTooltip(true)]}
        aria-label={t('listen:close_player')}
        onclick={close}
      >
        <IconXmark />
        <Tooltip position="top" style="right:0;white-space:nowrap"
          >{t('listen:close_player')}</Tooltip
        >
      </button>
    </div>
  </div>
{/if}

<style>
  /* Over the page's column (.default-content-column in App.css): 67.5rem at most, centred in the
     room right of the rail, with the page's own gutters. */
  .mini-player {
    /* The fill: the theme's background for its colour only (--background-rgb carries no alpha, so a
       theme whose background is see-through does not multiply into it), a step darker, at 90%. */
    --mini-player-fill: color-mix(
      in srgb,
      color-mix(in srgb, rgb(var(--background-rgb)) 80%, black) 90%,
      transparent
    );
    /* How much what is under it is blurred. */
    --mini-player-blur: 6px;
    /* How large its buttons are drawn; their targets are 2.75rem all the same. */
    --mini-player-button: 2.5rem;
    /* Its padding, the same above, below and at its ends, and the room between its end buttons:
       that room adds the bar's 1px border, so the buttons stand as far from each other as from the
       bar's edge. */
    --mini-player-pad: 0.375rem;
    position: fixed;
    z-index: 5;
    left: calc(var(--page-rail, var(--menu-size)) + 2rem);
    right: 2rem;
    bottom: 0.625rem;
    max-width: 67.5rem;
    margin: 0 auto;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1rem;
    box-sizing: border-box;
    padding: var(--mini-player-pad);
    background-color: var(--mini-player-fill);
    font-variant-numeric: lining-nums tabular-nums;
    animation: mini-player-rise 0.2s ease-out;
    /* Its own blur of what is under it, whatever the theme (the glass's and the shared bar's are
       dropped outside the default theme; this one bar is small enough to keep it). */
    -webkit-backdrop-filter: blur(var(--mini-player-blur));
    backdrop-filter: blur(var(--mini-player-blur));
  }

  @keyframes mini-player-rise {
    from {
      opacity: 0;
      transform: translateY(0.5rem);
    }
  }

  .mini-player-play,
  .mini-player-close {
    display: grid;
    flex-shrink: 0;
    place-items: center;
    padding: 0;
    border: none;
    cursor: pointer;
  }

  /* Its own buttons and those the page gives it: drawn smaller than a finger's target, which a
     pseudo-element grows back to 2.75rem around each. */
  .mini-player-play,
  .mini-player .mini-player-buttons > :global(button) {
    position: relative;
    width: var(--mini-player-button);
    height: var(--mini-player-button);
  }

  .mini-player-play::after,
  .mini-player .mini-player-buttons > :global(button)::after {
    content: '';
    position: absolute;
    inset: calc((var(--mini-player-button) - 2.75rem) / 2);
  }

  /* The same rounded square as the cross at the bar's other end. */
  .mini-player-play {
    border-radius: 0.625rem;
    background-color: var(--accent);
    color: var(--accent-text);
    font-size: 1rem;
  }

  /* The triangle's weight sits left of its box: moved right a little, it looks centred. */
  .mini-player-play :global(.mini-player-play-icon) {
    margin-left: 0.125rem;
  }

  .mini-player-close {
    border-radius: 0.625rem;
    background-color: transparent;
    color: var(--text-quiet);
    font-size: 1.375rem;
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

  .mini-player-play:focus-visible,
  .mini-player-close:focus-visible,
  .mini-player :global(.mini-player-song-link:focus-visible) {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  @media (hover: hover) {
    .mini-player-play:not(:disabled):hover,
    .mini-player :global(.mini-player-song-link:hover) {
      filter: brightness(1.12);
    }

    .mini-player-close:hover {
      background-color: var(--glass-hover);
      color: var(--primary-text);
    }
  }

  /* The title and its author: a link to the song's page where it has one (AppLink's own <a>, so
     :global), drawn as the plain text it is otherwise, the title underlined under a pointer. */
  .mini-player :global(.mini-player-song) {
    display: flex;
    flex: 0 1 15.625rem;
    flex-direction: column;
    min-width: 0;
  }

  .mini-player :global(.mini-player-song-page) {
    border-radius: 0.375rem;
    color: inherit;
    text-decoration: none;
    cursor: pointer;
  }

  .mini-player :global(.mini-player-song-page:focus-visible) {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  @media (hover: hover) {
    .mini-player :global(.mini-player-song-page:hover .mini-player-name) {
      text-decoration: underline;
      text-underline-offset: 0.15em;
    }
  }

  .mini-player-name,
  .mini-player-author {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .mini-player-name {
    font-size: 1.0625rem;
    font-weight: 700;
    line-height: 1.25;
  }

  .mini-player-author {
    color: var(--text-quiet);
    font-size: 0.875rem;
    font-weight: 500;
  }

  .mini-player-progress {
    display: flex;
    flex: 1 1 13.75rem;
    align-items: center;
    gap: 0.625rem;
    min-width: 0;
    color: var(--text-quiet);
    font-size: 0.875rem;
    font-weight: 600;
  }

  /* A thin track, what has played in the accent, and a round thumb where the song is; the whole
     height of the bar takes a finger. */
  .mini-player-bar {
    position: relative;
    flex: 1;
    min-width: 3rem;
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
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
    border-radius: 0.25rem;
  }

  .mini-player-track {
    position: absolute;
    top: calc(50% - 0.1875rem);
    left: 0;
    right: 0;
    height: 0.375rem;
    border-radius: 0.1875rem;
    background-color: color-mix(in srgb, var(--background-text) 20%, transparent);
    overflow: hidden;
  }

  /* THE FILL STEPS with the time, four times a second, as the thumb does: it does not glide between
     them. A glide restarted on every tick never stops moving, so the bar was drawn again on every
     frame the screen shows for as long as a song played, and with it the bar's blur of the page
     under it (measured: ~87% of the page's compositing while listening). A step is under a pixel on
     a song of a few minutes. */
  .mini-player-current {
    height: 100%;
    width: 100%;
    transform-origin: left;
    background-color: var(--accent);
  }

  .mini-player-thumb {
    position: absolute;
    top: 50%;
    width: 0.75rem;
    height: 0.75rem;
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
    white-space: nowrap;
  }

  .mini-player-buttons {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: calc(var(--mini-player-pad) + 1px);
  }

  .mini-player :global(.mini-player-song-link) {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    min-height: var(--mini-player-button);
    padding: 0 0.875rem;
    border-radius: 0.625rem;
    background-color: var(--primary);
    color: var(--primary-text);
    font-size: 0.9375rem;
    font-weight: 700;
    text-decoration: none;
    white-space: nowrap;
  }

  .mini-player :global(.mini-player-song-link)::after {
    content: '';
    position: absolute;
    inset: calc((var(--mini-player-button) - 2.75rem) / 2) 0;
  }

  /* A phone: the page's gutters, lower still, the bar's own tighter padding, and its words and
     buttons smaller (MiniPlayerRoom follows its height). */
  @media only screen and (max-width: 920px) {
    .mini-player {
      --mini-player-button: 2.25rem;
      --mini-player-pad: 0.25rem;
      left: calc(var(--page-rail, var(--menu-size)) + 0.875rem);
      right: 0.875rem;
      bottom: 0.25rem;
      gap: 0.25rem 0.5rem;
      border-radius: 0.75rem;
    }

    .mini-player-name {
      font-size: 1rem;
      line-height: 1.2;
    }

    .mini-player-author {
      font-size: 0.8125rem;
    }

    .mini-player {
      flex-wrap: nowrap;
    }

    .mini-player :global(.mini-player-song) {
      flex: 0 1 11rem;
    }

    .mini-player-progress {
      flex: 1 1 6rem;
    }
  }

  /* The rail is a bar along the bottom in portrait: the player sits just above it. */
  @media screen and (orientation: portrait) {
    .mini-player {
      left: 2rem;
      bottom: calc(var(--menu-size) + 0.25rem);
    }
  }

  @media only screen and (max-width: 920px) and (orientation: portrait) {
    .mini-player {
      left: 0.875rem;
    }
  }

  /* A narrow screen gives the time and its bar a row of their own, along the top edge, and "Open
     song" shows its arrow alone, its words kept as its name. */
  @media screen and (max-width: 560px) {
    .mini-player {
      flex-wrap: wrap;
      padding-top: 0;
    }

    .mini-player :global(.mini-player-song) {
      flex: 1 1 0;
    }

    .mini-player-progress {
      order: -1;
      flex-basis: 100%;
      padding: 0 0.375rem;
    }

    .mini-player-bar {
      height: 1.75rem;
    }

    .mini-player :global(.mini-player-song-link) {
      justify-content: center;
      width: var(--mini-player-button);
      padding: 0;
    }

    .mini-player :global(.mini-player-song-link)::after {
      inset: calc((var(--mini-player-button) - 2.75rem) / 2);
    }

    .mini-player-open {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
  }

  /* With less motion asked for nothing moves by itself: no rise (nor sinking, in leave()), no
     turning. (The bar never glides, motion or not.) */
  @media (prefers-reduced-motion: reduce) {
    .mini-player {
      animation: none;
    }

    :global(.mini-player-spinner) {
      animation: none;
    }
  }
</style>
