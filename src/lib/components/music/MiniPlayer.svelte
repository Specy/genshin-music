<svelte:options css="injected" />

<script lang="ts">
  /**
   * The mini player (the interface study, 3.4 and 3.6) docked at the foot of the Song Library's
   * pages and the Sheet Visualizer: a dark bar over the page's column, on the window's bottom edge
   * or on the rail (`.docked-bar`, the rail's edge along its top and sides, with a fill and a blur
   * of its own, which do not follow the theme's transparency), one row low and thin at every width
   * so that it takes little of the page's height, its buttons drawn smaller than their targets.
   * It holds the song being listened to: play and pause, its title and author, the time played
   * and its length, a bar to drag to any point along its top edge, and a cross that stops it. It
   * shows only while a song is listened to, clear of the rail, and while one is mounted the listen
   * goes on from page to page. It rises in when a listen starts, and sinks out the way it came
   * when the listen ends or is closed.
   *
   * The Song Library's is mounted once by its layout (LibraryListenBar), so that it stays on screen
   * from page to page, with no `room`: each page keeps that room itself (MiniPlayerRoom). Mounted by
   * a page as the last thing in its scrolling content, it leaves that room there itself. A page may
   * give it buttons of its own for the song, before "Open song" (`actions`, given the listen's key,
   * or offered through miniPlayerParts by the page under the layout's): the Song Library's is
   * Download. A listen that carries the address of its song's page (its request's
   * `page`) has "Open song", an arrow linking to it, unless that page is the one open. While the song
   * loads, one status region that stays says so. A page that plays a part of the song (`section`,
   * the Sheet Visualizer's) has it drawn on the bar, the rest of the bar dimmed, with a handle at
   * each of its ends to drag or to move with the arrow keys; where a handle and the song's place
   * meet, a press drags the song's place. A page whose song is there to be
   * listened to before anything plays (`standby`, the Sheet Visualizer's) has the bar from the
   * start, ready: play starts its listen, from where the bar was dragged (a drag, as on a paused
   * song, moves it without playing it), and it has no cross, pause being all a stop would be; once
   * its listen ends, it is ready again.
   */
  import { onMount, type Snippet } from 'svelte';
  import { on } from 'svelte/events';
  import type { Attachment } from 'svelte/attachments';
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
  import {
    leavingOf,
    listenStore,
    type Listening,
    type ListenPhase,
    type ListenRequest,
  } from '$stores/ListenStore.svelte';
  import { songTime } from '$lib/music/listen/time';
  import { language, t } from '$i18n/binding.svelte';
  import MiniPlayerRoom from './MiniPlayerRoom.svelte';
  import {
    MINI_PLAYER_TOOLTIP,
    miniPlayerLeave,
    miniPlayerParts,
    type MiniPlayerSection,
    type SectionEdge,
  } from './miniPlayerParts.svelte';

  /** How far an arrow key moves the song, in seconds. */
  const STEP_S = 5;

  /**
   * Its height is measured while it is shown (miniPlayerParts), and is 0 once it has sunk out: a bar
   * of the page that stood on it (StickyActionBar) is back on the window's edge then.
   */
  function forgetHeightWhenGone() {
    return () => {
      miniPlayerParts.height = 0;
    };
  }

  /** The page's bar it stands on, as wide as it (StickyActionBar); null where the page has none. */
  const dock = $derived(miniPlayerParts.dock);
  /**
   * How near a section's handle a press on the bar takes the handle rather than the song, in px:
   * a finger lands beside a handle as often as on it.
   */
  const HANDLE_REACH_PX = 12;
  /**
   * How near the song's place (the round thumb) a press takes the song, in px either side of it:
   * the thumb's half width and a little. It comes before a handle's reach.
   */
  const THUMB_REACH_PX = 8;
  /** The round thumb's half width, and how far a bracket is drawn into its section, in px. */
  const THUMB_RADIUS_PX = 6;
  const BRACKET_PX = 7;

  let {
    actions,
    room = true,
    section,
    standby,
  }: {
    /** The page's own buttons for the song; those offered through miniPlayerParts when left out. */
    actions?: Snippet<[string]>;
    /** Whether it leaves its room under the page's content itself (MiniPlayerRoom). */
    room?: boolean;
    /** The part of the song the page plays, drawn on the bar with its two handles. */
    section?: MiniPlayerSection;
    /**
     * The page's song, shown ready while nothing is listened to; its `lengthS` is the bar's
     * length until its listen has loaded.
     */
    standby?: ListenRequest;
  } = $props();
  const pageActions = $derived(actions ?? miniPlayerParts.actions);
  /** How wide the page's buttons are, which the bar to drag stops short of. */
  let buttonsWidth = $state(0);

  /** The site's base, before every address in the App: '' at the root of its site. */
  const base = resolve('/').replace(/\/$/, '');

  onMount(() => listenStore.holdMini());

  beforeNavigate((navigation) => {
    if (onlyShallow(navigation)) return;
    if (navigation.to?.url.pathname === navigation.from?.url.pathname) return;
    listenStore.leavePage(leavingOf(navigation));
  });

  /** What the bar shows: the listen, or the page's song ready to be listened to (`standby`). */
  type Shown = Omit<Listening, 'phase'> & { readonly phase: ListenPhase | 'ready' };
  const listening = $derived(listenStore.current);
  const waiting = $derived(listening === null && standby !== undefined ? standby : null);
  /**
   * Where the page's song stands while it is only ready: dragged there, or moved there with the
   * keys, without playing it; play starts its listen from there. Of one song, and let go of once
   * its listen starts, so that the bar is back at the start when that listen ends.
   */
  let readyAt = $state<{ readonly key: string; readonly atS: number } | null>(null);
  const readyAtS = $derived(waiting !== null && readyAt?.key === waiting.key ? readyAt.atS : 0);
  const current = $derived.by((): Shown | null => {
    if (listening !== null) return listening;
    if (waiting === null) return null;
    return {
      key: waiting.key,
      name: waiting.name,
      author: waiting.author,
      phase: 'ready',
      positionS: readyAtS,
      durationS: waiting.lengthS ?? 0,
      lengthS: waiting.lengthS ?? null,
      page: waiting.page ?? null,
    };
  });
  /** The song's page to link to: none when the listen has none, or when it is the page open. */
  const pageOfSong = $derived(
    current === null || current.page === null || isOpen(current.page) ? null : current.page
  );
  const loading = $derived(current?.phase === 'loading');
  const durationS = $derived(current?.durationS ?? 0);
  const ready = $derived(current !== null && current.phase !== 'loading' && durationS > 0);
  /**
   * The bar being dragged: by which pointer, for which song, what (the song's place, or one end of
   * the section), and to where, shown until it is let go. Another pointer does not move it, and it
   * is dropped when the song changes under it.
   */
  let drag = $state<{
    readonly pointerId: number;
    readonly key: string;
    readonly what: 'position' | SectionEdge;
    readonly toS: number;
  } | null>(null);
  const dragged = $derived(
    drag !== null && drag.what === 'position' && drag.key === current?.key ? drag.toS : null
  );
  /** The section, while it is of the song in the player and the bar can be dragged. */
  const shownSection = $derived(
    section !== undefined && ready && current !== null && section.key === current.key
      ? section
      : null
  );
  const fromShare = $derived(
    shownSection === null ? 0 : Math.min(1, Math.max(0, shownSection.fromS / durationS))
  );
  const toShare = $derived(
    shownSection === null || shownSection.toS === null
      ? 1
      : Math.min(1, Math.max(0, shownSection.toS / durationS))
  );

  /** The section's two handles: where each is on the bar, and the time it stands at. */
  const handles = $derived(
    shownSection === null
      ? []
      : [
          { edge: 'from' as const, share: fromShare, atS: shownSection.fromS },
          { edge: 'to' as const, share: toShare, atS: shownSection.toS ?? durationS },
        ]
  );

  /**
   * Enters a section handle into the browser's touch adjustment, which otherwise hands a finger
   * landing beside it to a pressable neighbour (PlayerSlider's `touchAdjustmentTarget`): one real
   * mousedown listener, not delegated, is what the engine looks for.
   */
  const touchAdjustmentTarget: Attachment<HTMLElement> = (element) =>
    on(element, 'mousedown', () => {});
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

  /** Whether a press at `event` lands on the song's place, the round thumb. */
  function onThumb(event: PointerEvent): boolean {
    const box = bar?.getBoundingClientRect();
    if (box === undefined || box.width <= 0) return false;
    return Math.abs(event.clientX - (box.left + share * box.width)) <= THUMB_REACH_PX;
  }

  /**
   * Whether the round thumb is drawn over the bracket of `edge` (a section begun where the song
   * stands, as after a restart): the whole of that handle is then the song's to drag, until the
   * song is moved off it.
   */
  function thumbOver(edge: SectionEdge): boolean {
    const box = bar?.getBoundingClientRect();
    if (box === undefined || box.width <= 0) return false;
    const edgeX = box.left + (edge === 'from' ? fromShare : toShare) * box.width;
    const thumbX = box.left + share * box.width;
    const [left, right] =
      edge === 'from' ? [edgeX, edgeX + BRACKET_PX] : [edgeX - BRACKET_PX, edgeX];
    return thumbX + THUMB_RADIUS_PX >= left && thumbX - THUMB_RADIUS_PX <= right;
  }

  /** The section's handle a press on the bar at `event` is near enough to take; null for none. */
  function edgeNear(event: PointerEvent): SectionEdge | null {
    const box = bar?.getBoundingClientRect();
    if (shownSection === null || box === undefined || box.width <= 0) return null;
    const from = Math.abs(event.clientX - (box.left + fromShare * box.width));
    const to = Math.abs(event.clientX - (box.left + toShare * box.width));
    const nearest = Math.min(from, to);
    if (nearest > HANDLE_REACH_PX) return null;
    return from <= to ? 'from' : 'to';
  }

  /**
   * What a press under the pointer would take, for its cursor: a section's handle (the resize
   * cursor) or the song's place (the bar's own), the song's place first as press() takes it; while
   * something is dragged, what is dragged. Null with no pointer over the bar.
   */
  let pointerTakes = $state<'position' | 'edge' | null>(null);

  /**
   * What a press at `event`, on the bar or on one of the section's handles (`edge`), takes: the
   * song's place on the thumb, and on a handle the thumb is drawn over; the handle pressed or near
   * enough otherwise.
   */
  function taken(event: PointerEvent, edge?: SectionEdge): 'position' | SectionEdge {
    if (onThumb(event)) return 'position';
    const handle = edge ?? edgeNear(event);
    return handle === null || thumbOver(handle) ? 'position' : handle;
  }

  /** The pointer over the bar, or over one of the section's handles (`edge`): what it would take. */
  function hover(event: PointerEvent, edge?: SectionEdge) {
    if (drag?.pointerId === event.pointerId) {
      pointerTakes = drag.what === 'position' ? 'position' : 'edge';
      return;
    }
    pointerTakes = taken(event, edge) === 'position' ? 'position' : 'edge';
  }

  /** A press on the bar, or on one of the section's handles (`edge`). */
  function press(event: PointerEvent, edge?: SectionEdge) {
    if (!ready || current === null) return;
    // A second finger while one drags the bar is not a second drag.
    if (drag !== null && drag.key === current.key && drag.pointerId !== event.pointerId) return;
    // The song's place before a handle, even pressed through the handle drawn over it.
    const what = taken(event, edge);
    const toS = secondsAt(event);
    // Captured by what was pressed, whose own handlers then follow the pointer.
    if (event.currentTarget instanceof Element)
      event.currentTarget.setPointerCapture?.(event.pointerId);
    drag = { pointerId: event.pointerId, key: current.key, what, toS };
    pointerTakes = what === 'position' ? 'position' : 'edge';
    if (what !== 'position') shownSection?.move(what, toS, false);
  }

  function move(event: PointerEvent) {
    if (drag?.pointerId !== event.pointerId) return;
    drag = { ...drag, toS: secondsAt(event) };
    if (drag.what !== 'position' && section?.key === drag.key)
      section.move(drag.what, drag.toS, false);
  }

  function letGo(event: PointerEvent) {
    if (drag?.pointerId !== event.pointerId) return;
    const { key, what } = drag;
    const to = secondsAt(event);
    drag = null;
    if (what !== 'position') {
      if (section?.key === key) section.move(what, to, true);
    } else if (listenStore.current?.key === key) listenStore.seek(to);
    // Ready, nothing playing: the page's song stands where it was let go, still not playing.
    else if (waiting !== null && waiting.key === key) readyAt = { key, atS: to };
  }

  /**
   * The pointer went, or lost the bar: nothing is dragged any more, and a handle stays where it was
   * drawn last.
   */
  function drop(event: PointerEvent) {
    if (drag?.pointerId !== event.pointerId) return;
    const { key, what, toS } = drag;
    drag = null;
    if (what !== 'position' && section?.key === key) section.move(what, toS, true);
  }

  /** A section handle's arrow keys: one frame later or earlier. */
  function stepEdge(event: KeyboardEvent, edge: SectionEdge) {
    if (shownSection === null) return;
    const direction =
      event.key === 'ArrowRight' || event.key === 'ArrowUp'
        ? 1
        : event.key === 'ArrowLeft' || event.key === 'ArrowDown'
          ? -1
          : null;
    if (direction === null) return;
    event.preventDefault();
    shownSection.step(edge, direction);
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
    if (listenStore.current !== null) listenStore.seek(to);
    else if (waiting !== null)
      readyAt = { key: waiting.key, atS: Math.min(durationS, Math.max(0, to)) };
  }
</script>

<!-- Says that the song is loading: there from the start, so that what comes into it is heard. -->
<div class="mini-player-status" role="status">{loading ? t('library:song_loading') : ''}</div>
{#if room}
  <MiniPlayerRoom />
{/if}
{#if current !== null}
  <div
    class={['mini-player', 'docked-bar', { 'mini-player-on-bar': dock !== null }]}
    style:--mini-player-buttons="{buttonsWidth}px"
    style:--dock-left={dock === null ? undefined : `${dock.left}px`}
    style:--dock-width={dock === null ? undefined : `${dock.width}px`}
    style:--dock-height={dock === null ? undefined : `${dock.height}px`}
    role="region"
    aria-label={t('listen:now_playing')}
    bind:offsetHeight={miniPlayerParts.height}
    {@attach forgetHeightWhenGone}
    out:miniPlayerLeave={'bar'}
  >
    <button
      type="button"
      class={['mini-player-play', hasTooltip(current.phase !== 'loading')]}
      disabled={current.phase === 'loading'}
      aria-label={current.phase === 'ready'
        ? t('listen:listen_to', { song_name: current.name })
        : current.phase === 'playing'
          ? t('common:pause')
          : t('common:play')}
      onclick={(event) => {
        if (current.phase === 'ready') {
          if (waiting !== null) {
            const atS = readyAtS;
            readyAt = null;
            void listenStore.listen(waiting, event.currentTarget, atS > 0 ? atS : undefined);
          }
        } else if (current.phase === 'playing') listenStore.pause();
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
          {current.phase === 'ready'
            ? t('listen:listen')
            : current.phase === 'playing'
              ? t('common:pause')
              : t('common:play')}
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
    <span class="mini-player-clock">
      {#if loading}
        <!-- Said to a screen reader by the status region, which stays when the time comes. -->
        <span class="mini-player-time" aria-hidden="true">{t('library:song_loading')}</span>
      {:else}
        <span class={['mini-player-time', { 'mini-player-waiting': !ready }]}>{position}</span>
        <span class={{ 'mini-player-waiting': !ready }} aria-hidden="true">/</span>
        <span class={['mini-player-time', 'mini-player-length', { 'mini-player-waiting': !ready }]}
          >{duration}</span
        >
      {/if}
    </span>
    <!-- The bar, and the section's handles over it: beside it rather than in it, each a slider of
         its own, so that no control sits inside another. -->
    <div class="mini-player-progress">
      <div
        bind:this={bar}
        class={[
          'mini-player-bar',
          { 'mini-player-bar-ready': ready, 'mini-player-bar-takes-edge': pointerTakes === 'edge' },
        ]}
        role="slider"
        tabindex={ready ? 0 : -1}
        aria-label={t('listen:position')}
        aria-disabled={!ready}
        aria-valuemin={0}
        aria-valuemax={Math.round(durationS)}
        aria-valuenow={Math.round(shownS)}
        aria-valuetext={t('listen:position_of_duration', { position, duration })}
        onpointerdown={(event) => press(event)}
        onpointermove={(event) => {
          hover(event);
          move(event);
        }}
        onpointerleave={() => (pointerTakes = null)}
        onpointerup={letGo}
        onpointercancel={drop}
        onlostpointercapture={drop}
        onkeydown={step}
      >
        <div class="mini-player-track">
          {#if shownSection !== null}
            <!-- The section, its track a step lighter than the rest, under what has played. -->
            <div
              class="mini-player-inside"
              style="left:{(fromShare * 100).toFixed(2)}%;width:{(
                (toShare - fromShare) *
                100
              ).toFixed(2)}%"
            ></div>
          {/if}
          <div class="mini-player-current" style="transform:scaleX({share.toFixed(4)})"></div>
        </div>
        {#if shownSection !== null}
          <!-- What is outside the section, dimmed over the track and what has played. -->
          <div
            class="mini-player-outside"
            style="left:0;width:{(fromShare * 100).toFixed(2)}%"
          ></div>
          <div class="mini-player-outside" style="left:{(toShare * 100).toFixed(2)}%;right:0"></div>
        {/if}
        {#if ready}
          <div class="mini-player-thumb" style="left:{(share * 100).toFixed(2)}%"></div>
        {/if}
      </div>
      {#if shownSection !== null}
        {#each handles as handle (handle.edge)}
          <div
            class={[
              'mini-player-edge',
              `mini-player-edge-${handle.edge}`,
              { 'mini-player-edge-takes-song': pointerTakes === 'position' },
            ]}
            style="left:{(handle.share * 100).toFixed(2)}%"
            role="slider"
            tabindex="0"
            aria-label={handle.edge === 'from'
              ? t('listen:section_start')
              : t('listen:section_end')}
            aria-valuemin={0}
            aria-valuemax={Math.round(durationS)}
            aria-valuenow={Math.round(handle.atS)}
            aria-valuetext={songTime(handle.atS, language())}
            {@attach touchAdjustmentTarget}
            onpointerdown={(event) => press(event, handle.edge)}
            onpointermove={(event) => {
              hover(event, handle.edge);
              move(event);
            }}
            onpointerleave={() => (pointerTakes = null)}
            onpointerup={letGo}
            onpointercancel={drop}
            onlostpointercapture={drop}
            onkeydown={(event) => stepEdge(event, handle.edge)}
          ></div>
        {/each}
      {/if}
    </div>
    <div class="mini-player-buttons" bind:offsetWidth={buttonsWidth}>
      {@render pageActions?.(current.key)}
      {#if pageOfSong !== null}
        <AppLink class="mini-player-song-link" href={pageOfSong}>
          <span class="mini-player-open">{t('library:open_song_page')}</span>
          <IconChevronRight aria-hidden="true" />
        </AppLink>
      {/if}
      <!-- Nothing to stop while the page's song is only ready, and no cross on a page whose song
           stands by (`standby`): pausing is all a stop would be there, the bar staying. -->
      {#if current.phase !== 'ready' && standby === undefined}
        <button
          type="button"
          class={['mini-player-close', hasTooltip(true)]}
          aria-label={t('listen:close_player')}
          onclick={close}
        >
          <IconXmark />
          <Tooltip position="top" style={MINI_PLAYER_TOOLTIP}>{t('listen:close_player')}</Tooltip>
        </button>
      {/if}
    </div>
  </div>
{/if}

<style>
  /* DOCKED ON THE PAGE'S FOOT (`.docked-bar` in App.css: the rail's edge along its top and sides,
     its foot open), over the page's column (.default-content-column in App.css): 67.5rem at most,
     centred in the room right of the rail, with the page's own gutters; on the window's bottom
     edge, or on the rail where the rail is the bottom bar. One row at every width: play, the title
     and its author, the time and the page's buttons, and the bar to drag along its top edge. */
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
    --mini-player-button: 2.125rem;
    /* Its padding, the same above, below and at its ends, and the room between the row's parts. */
    --mini-player-pad: 0.25rem;
    --mini-player-gap: 0.625rem;
    /* Its buttons round as the page's own do (--control-radius), and its top corners are that
       corner grown by its padding and edge, so that the two curves run side by side. */
    --docked-bar-radius: calc(
      var(--control-radius) + var(--mini-player-pad) + var(--docked-bar-edge, 2px)
    );
    /* The bar to drag: how far its target reaches, unseen, above the bar, and its track's height. */
    --mini-player-reach: 0.875rem;
    --mini-player-track: 0.25rem;
    position: fixed;
    z-index: 5;
    left: calc(var(--page-rail, var(--menu-size)) + 2rem);
    right: 2rem;
    bottom: 0;
    max-width: 67.5rem;
    margin: 0 auto;
    display: flex;
    align-items: center;
    gap: var(--mini-player-gap);
    box-sizing: border-box;
    /* The phone's home bar kept clear under its buttons. */
    padding: var(--mini-player-pad) var(--mini-player-pad)
      calc(var(--mini-player-pad) + env(safe-area-inset-bottom, 0px));
    background-color: var(--mini-player-fill);
    font-variant-numeric: lining-nums tabular-nums;
    animation: mini-player-rise 0.2s ease-out;
    /* Its own blur of what is under it, whatever the theme (the glass's and the shared bar's are
       dropped outside the default theme; this one bar is small enough to keep it). */
    -webkit-backdrop-filter: blur(var(--mini-player-blur));
    backdrop-filter: blur(var(--mini-player-blur));
  }

  /* Up out of the edge it stands on (and down into it, in miniPlayerLeave). */
  @keyframes mini-player-rise {
    from {
      transform: translateY(100%);
    }
  }

  .mini-player-play,
  .mini-player-close {
    display: grid;
    flex-shrink: 0;
    place-items: center;
    padding: 0;
    border: none;
    border-radius: var(--control-radius);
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

  .mini-player-play {
    background-color: var(--accent);
    color: var(--accent-text);
    font-size: 0.875rem;
  }

  /* The triangle's weight sits left of its box: moved right a little, it looks centred. */
  .mini-player-play :global(.mini-player-play-icon) {
    margin-left: 0.125rem;
  }

  .mini-player-close {
    background-color: transparent;
    color: var(--text-quiet);
    font-size: 1.25rem;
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

  /* The title and its author on one line, the author after it in the quiet colour and the first
     to give way: a link to the song's page where it has one (AppLink's own <a>, so :global), drawn
     as the plain text it is otherwise, the title underlined under a pointer. */
  .mini-player :global(.mini-player-song) {
    display: flex;
    flex: 1 1 0;
    align-items: baseline;
    gap: var(--mini-player-gap);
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
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .mini-player-name {
    flex: 0 1 auto;
    font-size: 1rem;
    font-weight: 700;
    line-height: 1.25;
  }

  .mini-player-author {
    flex: 0 100 auto;
    color: var(--text-quiet);
    font-size: 0.875rem;
    font-weight: 500;
  }

  /* The time played and the song's length, before the page's buttons. */
  .mini-player-clock {
    display: flex;
    flex-shrink: 0;
    gap: 0.25rem;
    color: var(--text-quiet);
    font-size: 0.8125rem;
    font-weight: 600;
    white-space: nowrap;
  }

  /* THE BAR TO DRAG, along the bar's top edge, inside it: from past play to the page's buttons
     (their width measured, --mini-player-buttons), over the title and the time, so that a
     section's brackets stand over no button. Its track lies over the bar's edge, in the edge's own
     colour, so that the edge thickens where the song runs; what has played is in the accent, and
     the round thumb sits on it, across the edge (the section's brackets alone stay inside). Its
     target reaches unseen above the bar and a little into it, clear of the buttons. Measured from
     inside the edge, it is put back over the edge, and up by the target's reach. */
  .mini-player-progress {
    position: absolute;
    z-index: 1;
    top: calc(-1 * (var(--mini-player-reach) + var(--docked-bar-edge, 2px)));
    left: calc(var(--mini-player-pad) + var(--mini-player-button) + var(--mini-player-gap) / 2);
    right: calc(
      var(--mini-player-pad) + var(--mini-player-buttons, 0px) + var(--mini-player-gap) / 2
    );
  }

  .mini-player-bar {
    position: relative;
    height: calc(var(--mini-player-reach) + 0.5rem);
    touch-action: none;
  }

  .mini-player-bar:not(.mini-player-bar-ready) {
    opacity: 0.5;
  }

  .mini-player-bar-ready {
    cursor: pointer;
  }

  /* The cursor says what a press takes (pointerTakes): a section's end where the bar's own press
     takes it, near a handle; the song's place over a handle where the thumb stands on it. */
  .mini-player-bar-ready.mini-player-bar-takes-edge {
    cursor: ew-resize;
  }

  .mini-player-edge.mini-player-edge-takes-song {
    cursor: pointer;
  }

  .mini-player-bar:focus-visible {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
    border-radius: 0.25rem;
  }

  .mini-player-track {
    position: absolute;
    top: var(--mini-player-reach);
    left: 0;
    right: 0;
    height: var(--mini-player-track);
    border-radius: 0 0 calc(var(--mini-player-track) / 2) calc(var(--mini-player-track) / 2);
    background-color: var(--secondary);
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

  .mini-player-inside {
    position: absolute;
    top: 0;
    bottom: 0;
    background-color: color-mix(in srgb, var(--background-text) 22%, transparent);
  }

  /* Outside the section: the track and what has played under the bar's own fill, mostly hidden. */
  .mini-player-outside {
    position: absolute;
    top: var(--mini-player-reach);
    height: var(--mini-player-track);
    background-color: var(--mini-player-fill);
    opacity: 0.7;
    pointer-events: none;
  }

  /* THE SECTION'S ENDS as the Player's sheet marks them, a bracket in the accent, hanging from the
     track inside the bar: "⌊" where it begins, its stroke on the start and its arm along the
     section, "⌋" where it ends. Its target reaches past the bracket, as a finger's needs to (and
     HANDLE_REACH_PX from the bar's own press besides); over the round thumb, which is only drawn,
     though a press on the thumb drags the song (THUMB_REACH_PX). */
  .mini-player-edge {
    position: absolute;
    top: var(--mini-player-reach);
    z-index: 1;
    /* BRACKET_PX in the script, which tells where the thumb covers it. */
    width: 0.4375rem;
    height: 0.625rem;
    box-sizing: border-box;
    border: 0.1875rem solid var(--accent);
    border-top: none;
    cursor: ew-resize;
    touch-action: none;
  }

  .mini-player-edge::after {
    content: '';
    position: absolute;
    inset: -0.5rem -0.6rem -0.25rem;
  }

  .mini-player-edge-from {
    border-right: none;
    border-radius: 0 0 0 0.3125rem;
  }

  .mini-player-edge-to {
    border-left: none;
    border-radius: 0 0 0.3125rem 0;
    translate: -100% 0;
  }

  .mini-player-edge:focus-visible {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  .mini-player-thumb {
    position: absolute;
    top: calc(var(--mini-player-reach) + var(--mini-player-track) / 2);
    /* THUMB_RADIUS_PX in the script is half of it. */
    width: 0.75rem;
    height: 0.75rem;
    border-radius: 50%;
    background-color: var(--accent);
    box-shadow: 0 1px 3px rgb(0 0 0 / 0.4);
    transform: translate(-50%, -50%);
    pointer-events: none;
  }

  .mini-player-status,
  .mini-player-open {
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

  .mini-player-buttons {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: calc(var(--mini-player-pad) + var(--docked-bar-edge, 2px));
  }

  /* "Open song": its arrow alone, its words kept as its name. */
  .mini-player :global(.mini-player-song-link) {
    position: relative;
    display: inline-grid;
    place-items: center;
    width: var(--mini-player-button);
    height: var(--mini-player-button);
    border-radius: var(--control-radius);
    background-color: var(--primary);
    color: var(--primary-text);
    text-decoration: none;
  }

  .mini-player :global(.mini-player-song-link)::after {
    content: '';
    position: absolute;
    inset: calc((var(--mini-player-button) - 2.75rem) / 2);
  }

  /* A phone: the page's gutters (MiniPlayerRoom follows its height). */
  @media only screen and (max-width: 920px) {
    .mini-player {
      left: calc(var(--page-rail, var(--menu-size)) + 0.875rem);
      right: 0.875rem;
    }
  }

  /* The rail is a bar along the bottom in portrait: the player stands on it, the rail keeping the
     home bar clear. */
  @media screen and (orientation: portrait) {
    .mini-player {
      left: 2rem;
      bottom: var(--menu-size);
      padding-bottom: var(--mini-player-pad);
    }
  }

  /* `--mini-player-gutter`: a page whose own gutters are narrower here sets it on an ancestor, so
     the bar stays lined up with that page's edges (the Sheet Visualizer's 0.5rem). */
  @media only screen and (max-width: 920px) and (orientation: portrait) {
    .mini-player {
      left: var(--mini-player-gutter, 0.875rem);
      right: var(--mini-player-gutter, 0.875rem);
    }
  }

  /* A narrow screen: the row's parts closer, and the author's room given to the title (its name
     still read with it). */
  @media screen and (max-width: 560px) {
    .mini-player {
      --mini-player-gap: 0.5rem;
    }

    .mini-player-author {
      position: absolute;
      width: 1px;
      height: 1px;
      clip-path: inset(50%);
    }
  }

  /* ON A BAR OF THE PAGE that stays docked on the window's edge (StickyActionBar, Publish's): the
     player stands on it, edge to edge and as wide as it, where the bar says it is, so that the bar
     never moves for it; under the bar, so that it rises from behind it and sinks back behind it.
     The bar keeps the phone's home bar clear. */
  .mini-player.mini-player-on-bar {
    z-index: 3;
    left: var(--dock-left);
    right: auto;
    bottom: var(--dock-height);
    width: var(--dock-width);
    max-width: none;
    margin: 0;
    padding-bottom: var(--mini-player-pad);
  }

  @media screen and (orientation: portrait) {
    .mini-player.mini-player-on-bar {
      bottom: calc(var(--menu-size) + var(--dock-height));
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
