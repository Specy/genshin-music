<script module lang="ts">
  /** The least a bounded menu is tall, in pixels: a row or two, whatever the screen. */
  const MENU_MIN = 96;
  /** Pixels left free between a menu bounded by the screen and the screen's edge. */
  const MENU_MARGIN = 8;
  /** Space between a menu and its button, in rem, where its arrow points at it: the arrow's tip
   *  spans it. A menu joined to its button by the neck has none (place()). */
  const MENU_GAP = 0.5;
  /** How far, in pixels, the arrow's middle keeps from the menu's sides: its half-width (8px in
   *  the CSS) past the menu's rounded corners. */
  const ARROW_INSET = 15;
  /** How long the menu takes to grow out of its button, in ms. */
  const OPENING_MS = 110;
  /** The toggle while its menu is open and joined to it by the neck: the top of the menu's shape,
   *  in the colour the menu is seen as (`--surface-seen`, its CSS), its X in the accent, its edge
   *  drawn by the neck (./neck.ts) with the menu's, its own (as wide, so nothing moves) left
   *  transparent. */
  const NECKED_TOGGLE =
    'background-color:var(--surface-seen);color:var(--accent);border:1px solid transparent;box-shadow:none;';
</script>

<script lang="ts">
  import { flushSync, untrack, type Component, type Snippet } from 'svelte';
  import type { ClassValue } from 'svelte/elements';
  import SongActionButton from '../inputs/SongActionButton.svelte';
  import AppButton from '../inputs/AppButton.svelte';
  import { provideFloatingDropdown } from './floatingDropdown';
  import { t } from '$i18n/binding.svelte';
  import { closesOnBack, type SurfaceName } from '$cmp/shell/closesOnBack.svelte';
  import {
    anchorPin,
    freeRoom,
    glassBlurs,
    openOver,
    released,
    type AnchoredLayer,
  } from './anchoredLayers';
  import { lengthPx, shapeNeck, type Neck } from './neck';

  // `.floating-dropdown*` CSS lives in this file's own style block at the
  // bottom. A select some callers put inside a dropdown row is AppSelect's
  // row variant: its list opens over this menu, which stays open under it
  // (anchoredLayers.ts), and a press in that list is not a press outside
  // (its popover carries `ignore_click_outside`).
  //
  // (Careful with comments in this file now that it carries a style block:
  // spelling a literal style or script tag name in brackets makes
  // svelte-check's tag scanner pair it with the real closing tag below and
  // report a phantom "script left open" error.)
  //
  // QUIRK: the toggle button below MUST use SongActionButton, not AppButton
  // - AppButton compiles fine (a compatible prop superset) but renders
  // `.app-button` instead of `.song-button`, which carries different
  // padding/min-width and makes the "..." toggle ~2.5x wider than the icon
  // buttons beside it.
  let {
    children,
    Icon,
    class: cls = '',
    style = '',
    onClose,
    tooltip,
    offset = 3,
    ignoreClickOutside = false,
    label,
    surface,
  }: {
    children: Snippet;
    /** Words beside the icon: the toggle is then the App's button (AppButton), the icon at its
     *  start, on the accent while the menu is open, and the menu hangs under it by its right edge
     *  (offset aside). Without it, the toggle is the square icon button that becomes an X. */
    label?: Snippet;
    /** What the toggle says on hover, and its name; "More options" where none is given. */
    tooltip?: string;
    Icon: Component;
    class?: ClassValue;
    /** How far, in rem, the menu's right edge stands past its button's left edge. */
    offset?: number;
    style?: string;
    ignoreClickOutside?: boolean;
    onClose?: () => void;
    /** Its name in the counts of what opens over the pages (closesOnBack), read once. */
    surface: SurfaceName;
  } = $props();

  let isActive = $state(false);
  /** Hidden under one of the App's dialogs opened over it (anchoredLayers.ts), still open. */
  let covered = $state(false);
  // The open menu is drawn in the browser's top layer (a manual popover), over everything else on
  // the page: the rail and the panels too, whatever stacking context its button is inside (a glass
  // card's blur makes one). It is placed in the window's pixels (pin): below its button, its right
  // edge `offset` past the button's start, and moved sideways to keep inside the room the rail
  // leaves (freeRoom); above its button (up) where it does not fit below and fits above; and where
  // it fits on neither side, on the side with more room, as tall as that room (bound), scrolling
  // inside. Measured as it opens and on every frame while open, so that it follows its button as
  // a panel moves (a scroll the browser follows itself: anchorPin); it closes once its button has
  // left the room.
  const uid = $props.id();
  const pin = anchorPin(`--floating-dropdown-${uid}`);
  let up = $state(false);
  let bound: number | null = $state(null);
  // The panel is the popover, placed in the window's pixels, with the arrow on its edge facing the
  // button drawn as part of it (so that the two are rounded to the screen's pixels as one). The
  // menu's box is two layers under the rows: its surface (the glass layer), reaching past the box
  // so that its edges are blurred too, and over it its edge (the frame: border, shadow). As the
  // menu opens the panel grows (unroll()), and is never clipped, faded or filtered: any of those
  // would cut the glass's blur off from the page.
  // The rows are in the list (ref) above it, which scrolls where the menu is bounded; the arrow
  // outside the list is not clipped by that.
  let panel: HTMLDivElement | undefined = $state();
  /** The menu's box as it opens (unroll()): its surface, edge and rows, without the neck, which
   *  stays where its button is. */
  let body: HTMLDivElement | undefined = $state();
  /** The opening's animation while it runs: the per-frame placing waits until it is over. */
  let opening: Animation | null = null;
  let ref: HTMLDivElement | undefined = $state();
  /** Whether the menu is drawn as the App's glass: where the glass blurs (glassBlurs). */
  let glass = $state(false);
  /** Where the arrow's tip is, in pixels from the panel's left edge: the button's middle, kept off
   *  the menu's corners. */
  let arrowX: number | null = $state(null);
  /** The neck (./neck.ts) joining the menu to its button, in the arrow's place, where the menu
   *  spans the button; its last shape, so that a frame that moves nothing writes nothing; and the
   *  toggle's corners and the menu's in pixels, measured as it opens. */
  let neck: Neck | null = $state(null);
  let neckKey = '';
  let toggleRadius = 0;
  let menuRadius = 6;

  // Own local click-outside handling below (hasFocusable + the $effect
  // further down), not the shared `clickOutside` action from
  // $lib/utils/clickOutside.ts - `ignoreClickOutside` here is checked inside
  // the click callback itself, not via the action's `active` gating.
  function hasFocusable(e: MouseEvent): boolean {
    const path = e.composedPath();
    return path.some((el) => {
      const element = el as HTMLElement;
      if (element.tagName === 'INPUT' || element.tagName === 'BUTTON') {
        return !(element.classList?.contains?.('include_click_outside') ?? false);
      }
      return element.classList?.contains?.('ignore_click_outside') ?? false;
    });
  }

  // This menu as the one-open rule (./anchoredLayers.ts) sees it; `close` is what another menu or
  // list calls when it supersedes this one. Note this ignores `ignoreClickOutside`: being
  // superseded is not a click-outside, and the single-open rule wins even mid-rename - the
  // caller's `onClose` still runs, so its rename state is reset rather than stranded on a closed
  // menu. It holds what is in its panel: a select in one of its rows opens over it, not instead.
  const instance: AnchoredLayer = {
    close,
    holds: (node) => panel?.contains(node) ?? false,
    element: () => panel,
    // Shown again by the per-frame placing below, once the dialog's closing has been drawn.
    setCovered: (hidden) => {
      covered = hidden;
      if (hidden) hide();
    },
  };
  // A row inside may close the menu (./floatingDropdown.ts); none of the App's own rows does.
  provideFloatingDropdown({ close });

  function close() {
    if (!isActive) return;
    isActive = false;
    covered = false;
    hide();
    // Measured anew as it opens again.
    pin.reset();
    arrowX = null;
    neck = null;
    neckKey = '';
    up = false;
    bound = null;
    released(instance);
    onClose?.();
  }

  // Back closes the menu the person opened, as a press beside it does.
  const counted = closesOnBack(
    untrack(() => surface),
    () => isActive,
    () => close()
  );

  function handleClickOutside(e: MouseEvent) {
    if (ignoreClickOutside) return;
    const clickedOutside = !(panel?.contains(e.target as Node) ?? false);
    if (clickedOutside) {
      if (hasFocusable(e)) return;
      counted.closing('backdrop');
      close();
    }
  }

  $effect(() => {
    if (!isActive) return;
    document.addEventListener('click', handleClickOutside);
    return () => {
      document.removeEventListener('click', handleClickOutside);
      // Also covers destroy-while-open: a torn-down menu left noted as open would have the next
      // `openOver` close a dead component. No `onClose` here - whatever this component is inside
      // is going away.
      released(instance);
    };
  });

  /** Measures where the open menu goes (above). Called from events and frames, never from an effect. */
  function place() {
    const holder = panel?.parentElement;
    if (
      !isActive ||
      ref === undefined ||
      panel === undefined ||
      holder === null ||
      holder === undefined
    )
      return;
    const button = holder.getBoundingClientRect();
    const room = freeRoom();
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    // Whole screen pixels: the browser draws the panel's border on whole pixels, the arrow (turned)
    // where it falls, so a panel placed between two would leave the arrow a fraction off its border.
    const scale = window.devicePixelRatio || 1;
    const snap = (value: number) => Math.round(value * scale) / scale;
    // Leftward from its button; moved right where it would pass the rail or the window's left
    // edge, and left where it would pass the right one. The left edge wins on a menu wider than
    // the room.
    const width = panel.offsetWidth;
    const left = snap(
      Math.max(
        room.left + MENU_MARGIN,
        Math.min(
          (label === undefined ? button.left + offset * rem : button.right) - width,
          room.right - MENU_MARGIN - width
        )
      )
    );
    // HUNG STRAIGHT FROM ITS BUTTON where it spans it, the neck (shapeNeck(), below) only the two
    // curves from the button's sides into its edge (user, 2026-12-09). Across a gap, the neck ran
    // down from a button inside something (a song row) over that thing's lower edge and the strip
    // of panel under it, which showed beside it in slivers; this way the menu lies over them. Where
    // it does not span its button its arrow points at it across the gap. Spanning as shapeNeck()
    // counts it, on the button's edges as drawn, so the two never disagree.
    const spans = snap(button.left) - left >= -0.5 && left + width - snap(button.right) >= -0.5;
    const gap = spans ? 0 : MENU_GAP * rem;
    // Its whole height, the panel's borders included, also while a bound holds it shorter.
    const borders = panel.offsetHeight - panel.clientHeight;
    const height = ref.scrollHeight + borders;
    const below = room.bottom - MENU_MARGIN - gap - button.bottom;
    const above = button.top - gap - room.top - MENU_MARGIN;
    if (height <= below) {
      up = false;
      bound = null;
    } else if (height <= above) {
      up = true;
      bound = null;
    } else {
      up = above > below;
      bound = Math.max(MENU_MIN, Math.floor(Math.max(above, below))) - borders;
    }
    const top = up ? null : snap(button.bottom + gap);
    const bottom = up ? snap(window.innerHeight - button.top + gap) : null;
    // Written only when it moved: this runs on every frame while the menu is open.
    pin.put(panel, button, { left, top, bottom });
    // On a whole pixel too, so that its two sides are drawn alike.
    const middle = snap(
      Math.max(ARROW_INSET, Math.min(button.left + button.width / 2 - left, width - ARROW_INSET))
    );
    if (arrowX !== middle) arrowX = middle;
    // The neck from the toggle (1px in its open edge) to the menu's edge, where the menu spans it.
    const drawn = shapeNeck({
      button,
      buttonRadius: toggleRadius,
      buttonEdge: 1,
      panelLeft: left,
      panelRight: left + width,
      panelEdgeY: top ?? window.innerHeight - (bottom ?? 0),
      up,
      panelBorder: 1,
      panelRadius: menuRadius,
      edged: true,
    });
    const key = drawn === null ? '' : JSON.stringify(drawn);
    if (key !== neckKey) {
      neckKey = key;
      neck = drawn;
    }
  }

  /** Whether the menu's button is hidden, or out of the room the rail leaves (scrolled away). */
  function buttonGone(): boolean {
    const holder = panel?.parentElement;
    if (holder === null || holder === undefined) return true;
    const button = holder.getBoundingClientRect();
    const room = freeRoom();
    return (
      (button.width === 0 && button.height === 0) ||
      button.right <= room.left ||
      button.left >= room.right ||
      button.bottom <= room.top ||
      button.top >= room.bottom
    );
  }

  function hide() {
    try {
      if (panel?.matches(':popover-open')) panel.hidePopover();
    } catch {
      // A browser without popovers draws the menu where it is, under what stacks above it.
    }
  }

  /** Back in the top layer, on top of what is there now, and placed afresh. */
  function reveal() {
    try {
      if (panel !== undefined && !panel.matches(':popover-open')) panel.showPopover();
    } catch {
      // No popovers in this browser: the menu is drawn in the page (hide()).
    }
    pin.reset();
  }

  // Follows its button while open: the page scrolls under it, a panel slides, the window turns.
  $effect(() => {
    if (!isActive) return;
    let hidden = false;
    let frame = requestAnimationFrame(function follow() {
      frame = requestAnimationFrame(follow);
      // Not while a dialog is over it: it is hidden, and its button under the dialog stays put.
      if (covered) {
        hidden = true;
        return;
      }
      // Not while it opens (unroll()): nothing moves in those few frames, and reading where things
      // are would only make the page lay itself out again in the middle of the opening.
      if (opening?.playState === 'running') return;
      if (buttonGone()) {
        cancelAnimationFrame(frame);
        close();
        return;
      }
      if (hidden) {
        hidden = false;
        reveal();
      }
      place();
    });
    return () => cancelAnimationFrame(frame);
  });

  function toggle() {
    if (isActive) {
      close();
      return;
    }
    isActive = true;
    if (panel?.parentElement) {
      openOver(instance, panel.parentElement);
      pin.tie(panel, panel.parentElement);
      glass = glassBlurs(panel.parentElement);
      const toggleButton = panel.parentElement.querySelector(':scope > button');
      if (toggleButton) {
        const toggleStyle = getComputedStyle(toggleButton);
        toggleRadius = lengthPx(
          toggleStyle.borderBottomLeftRadius,
          toggleButton.getBoundingClientRect().width
        );
      }
      menuRadius = lengthPx('0.4rem');
    }
    // Shown at once, so that it is measured before it is first drawn.
    flushSync();
    reveal();
    place();
    flushSync();
    unroll();
  }

  /**
   * The opening, as AppSelect's: the menu grows out of its button, from 90% of its height to all of
   * it, its edge on the button's side (the arrow's or the neck's) staying where it is, while its
   * rows fade in. Transform and opacity alone, which the compositor runs on its own whatever the
   * page's thread is doing. Nothing clips the glass as it grows (a clip growing over a blur is drawn
   * with the blur for the whole menu, ahead of the glass), and the menu is scaled, never faded: a
   * fade on something the glass is inside would cut its blur off from the page until it ended.
   * What grows is the menu's box (body), not the panel: the neck, which draws the toggle's outline,
   * stays put with the toggle instead of squashing. A menu joined to its toggle by a neck had
   * stopped growing for that, its rows fading in alone (user, 2026-12-09: it grows again).
   */
  function unroll() {
    if (!body?.animate || !ref) return;
    const appear = [{ opacity: 0 }, { opacity: 1 }];
    if (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      ref.animate(appear, { duration: 90 });
      return;
    }
    const timing = { duration: OPENING_MS, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' };
    const x = arrowX === null ? 'center' : `${arrowX}px`;
    body.style.transformOrigin = `${x} ${up ? 'bottom' : 'top'}`;
    opening = body.animate([{ transform: 'scaleY(0.9)' }, { transform: 'none' }], timing);
    ref.animate(appear, timing);
  }
</script>

<div
  class={[
    cls,
    'floating-dropdown',
    isActive && 'floating-dropdown-active',
    glass && 'floating-dropdown-glassy',
  ]}
>
  <!-- the `;` after {style} is load-bearing: callers pass declarations without a trailing one
       (e.g. the song rows' `background-color:...`), so without it the two run together into a
       single invalid declaration and the browser drops the accent background, leaving the X
       icon in --accent-text on the untouched default background. -->
  {#if label !== undefined}
    <AppButton
      style="margin:0;{style};{isActive && neck !== null ? NECKED_TOGGLE : ''}"
      onclick={toggle}
      toggled={isActive && neck === null}
      expanded={isActive}
      tooltip={isActive ? undefined : tooltip}
    >
      {#snippet icon()}<Icon aria-hidden="true" />{/snippet}
      {@render label()}
    </AppButton>
  {:else}
    <SongActionButton
      style="margin:0;{style};{isActive
        ? neck !== null
          ? NECKED_TOGGLE
          : 'background-color:var(--accent);color:var(--accent-text);'
        : ''}"
      onclick={toggle}
      ariaLabel={tooltip ?? t('settings:more_options')}
      expanded={isActive}
      tooltip={isActive ? undefined : tooltip}
    >
      {#if isActive}
        <svg
          stroke="currentColor"
          fill="currentColor"
          stroke-width="0"
          viewBox="0 0 352 512"
          height="1em"
          width="1em"
          xmlns="http://www.w3.org/2000/svg"
        >
          <path
            d="M242.72 256l100.07-100.07c12.28-12.28 12.28-32.19 0-44.48l-22.24-22.24c-12.28-12.28-32.19-12.28-44.48 0L176 189.28 75.93 89.21c-12.28-12.28-32.19-12.28-44.48 0L9.21 111.45c-12.28 12.28-12.28 32.19 0 44.48L109.28 256 9.21 356.07c-12.28 12.28-12.28 32.19 0 44.48l22.24 22.24c12.28 12.28 32.2 12.28 44.48 0L176 322.72l100.07 100.07c12.28 12.28 32.2 12.28 44.48 0l22.24-22.24c12.28-12.28 12.28-32.19 0-44.48L242.72 256z"
          />
        </svg>
      {:else}
        <Icon />
      {/if}
    </SongActionButton>
  {/if}
  <div
    bind:this={panel}
    popover="manual"
    class={[
      'floating-dropdown-panel',
      covered && 'floating-dropdown-panel-covered',
      up && 'floating-dropdown-panel-up',
      glass && 'floating-dropdown-panel-glass',
      neck !== null && 'floating-dropdown-panel-necked',
    ]}
    style:--arrow-x={arrowX === null ? undefined : `${arrowX}px`}
    style:--r-tl={neck !== null && !neck.up ? `${neck.cornerLeft}px` : undefined}
    style:--r-tr={neck !== null && !neck.up ? `${neck.cornerRight}px` : undefined}
    style:--r-bl={neck?.up ? `${neck.cornerLeft}px` : undefined}
    style:--r-br={neck?.up ? `${neck.cornerRight}px` : undefined}
  >
    <!-- The menu's box, which grows as it opens (unroll()); the neck, outside it, stays with the
         toggle. -->
    <div bind:this={body} class="floating-dropdown-body">
      <div class="floating-dropdown-glass" aria-hidden="true"></div>
      <div class="floating-dropdown-frame" aria-hidden="true"></div>
      <div
        bind:this={ref}
        class={['floating-dropdown-children', bound !== null && 'floating-dropdown-bounded']}
        style:max-height={bound === null ? undefined : `${bound}px`}
      >
        {@render children()}
      </div>
    </div>
    {#if neck !== null}
      <!-- The neck (./neck.ts) from the toggle to the menu, in the arrow's place, over the edge it
           opens through. -->
      <svg
        class="floating-dropdown-neck"
        aria-hidden="true"
        width={neck.width}
        height={neck.height}
        viewBox={neck.viewBox}
        style:left="{neck.left}px"
        style:top={neck.up ? 'auto' : `${neck.offset}px`}
        style:bottom={neck.up ? `${neck.offset}px` : 'auto'}
      >
        <g transform={neck.up ? 'scale(1 -1)' : undefined}>
          <path class="floating-dropdown-neck-fill" d={neck.fill} fill-rule="evenodd" />
          {#if neck.edge !== null}
            <path
              class="floating-dropdown-neck-edge"
              d={neck.edge}
              style:stroke-width="{neck.strokeWidth}px"
            />
          {/if}
        </g>
      </svg>
    {/if}
  </div>
</div>

<style>
  .floating-dropdown-panel {
    /* The menu's surface, solid or (as glass) see-through: the glass layer's and the arrow's. At no
       less than the floating surfaces' opacity, blurring what is under it where it is still
       see-through (ThemeVars' FLOATING SURFACES). */
    --panel-solid: var(--floating-primary);
    --panel-blur: var(--floating-primary-blur);
    --panel-bg: var(--panel-solid);
    /* Its corners: the neck (./neck.ts) writes those on its button's side over these. */
    --r-tl: 0.4rem;
    --r-tr: 0.4rem;
    --r-br: 0.4rem;
    --r-bl: 0.4rem;
    display: none;
    /* In the top layer, placed in the window's pixels (place()); its own width whatever its
       place, so that it is measured the same wherever it goes. The popover's own inset, margin,
       padding and overflow are taken back: the arrow and a row's tooltip reach out of it. Tied to
       its button (anchorPin), it stays drawn where its button has scrolled out of sight, as it was
       before the tie: place() closes it once the button leaves the window. */
    position: fixed;
    position-visibility: always;
    inset: auto;
    left: 0;
    top: 0;
    margin: 0;
    padding: 0;
    width: max-content;
    max-width: calc(100vw - 16px);
    overflow: visible;
    z-index: 100;
    /* Transparent, and drawn by the glass layer over it: kept so that everything measured from the
       panel's edges (place(), the arrow below) is where it was when the panel drew its own. */
    border: solid 1px transparent;
    background: none;
    color: var(--primary-text);
  }

  /* The menu's surface under its rows, reaching 24px past every edge of its box and clipped back to
     the box inside its border. A blur reads only what is under its own box, and at that box's edges
     it has nothing beyond to blend with: what ran under the menu's edge stayed sharp there. */
  .floating-dropdown-glass {
    position: absolute;
    inset: -24px;
    clip-path: inset(
      24px round max(0px, calc(var(--r-tl) - 1px)) max(0px, calc(var(--r-tr) - 1px))
        max(0px, calc(var(--r-br) - 1px)) max(0px, calc(var(--r-bl) - 1px))
    );
    background-color: var(--panel-bg);
    -webkit-backdrop-filter: var(--panel-blur);
    backdrop-filter: var(--panel-blur);
    pointer-events: none;
  }

  /* Over the surface, the menu's edge: the border and the shadow, the box as the panel drew it. */
  .floating-dropdown-frame {
    position: absolute;
    inset: -1px;
    border: solid 1px var(--secondary);
    border-radius: var(--r-tl) var(--r-tr) var(--r-br) var(--r-bl);
    box-shadow:
      0 20px 25px -5px rgb(0 0 0 / 0.2),
      0 8px 10px -6px rgb(0 0 0 / 0.2);
    pointer-events: none;
  }

  /* GLASS from the first frame, where the App's glass blurs: a surface a little see-through over a
     blur of what lies under the menu, as AppSelect's lists. The arrow's fill (::after) is a glass of its
     own beside the box's, not inside it: a blur inside another blurred element sees only that
     element, never the page. */
  .floating-dropdown-panel-glass {
    --panel-bg: color-mix(
      in oklab,
      var(--panel-solid) calc(var(--panel-glass-share) * 100%),
      transparent
    );
    --panel-blur: blur(12px) saturate(1.2);
  }

  /* On glass, a menu's row (FloatingDropdownRow, always flat) is the menu's own surface, not one
     of its own: solid rows would stripe the glass. A row the mouse is on is lit as AppSelect's
     options are (pointer-only, as App.css's `.app-button:hover` explains). */
  .floating-dropdown-panel-glass
    .floating-dropdown-children
    :global(.app-button-flat:not(.active)) {
    background-color: transparent;
  }

  @media (hover: hover) {
    .floating-dropdown-panel-glass
      .floating-dropdown-children
      :global(.app-button-flat:not(.active):not(:disabled):hover) {
      background-color: color-mix(in oklab, var(--primary-text) 10%, transparent);
      filter: none;
    }
  }

  .floating-dropdown-children {
    /* Above the glass layer, which is positioned and so would paint over rows that are not. */
    position: relative;
    display: flex;
    flex-direction: column;
    padding: 0.2rem;
    /* Inside the panel's border, so that a bounded list's scrollbar keeps to its rounded corners. */
    border-radius: max(0px, calc(var(--r-tl) - 1px)) max(0px, calc(var(--r-tr) - 1px))
      max(0px, calc(var(--r-br) - 1px)) max(0px, calc(var(--r-bl) - 1px));
  }

  /* The arrow on the panel's edge facing the button, its tip at --arrow-x (place()): upright, 16px
     wide, its tip (rounded a little) 7px out from the panel's border. Two shapes: the outline in
     the border's colour (::before), its base on the inner edge of the panel's border, so that its
     bottom row is the border itself; and over it the fill in the menu's colour (::after), 1px in
     from each side and reaching 1px into the panel, so that it covers the border where it stands
     and the border runs on round the tip. Drawn upright, its base is a straight edge on a whole
     screen pixel (the panel is placed on whole pixels): a shape turned on its corner leaves a soft
     edge there. A part of the panel, it is rounded to the screen's pixels, and animated, with it.
     --arrow-x is from the panel's outer left edge; the shapes are placed from the inner one, 1px
     (its border) further in, 8px (half their width) to its left. */
  .floating-dropdown-panel::before,
  .floating-dropdown-panel::after {
    content: '';
    position: absolute;
    top: -8px;
    left: calc(var(--arrow-x, 50%) - 9px);
    width: 16px;
    pointer-events: none;
  }

  /* The outline is a ring, the fill's shape cut out of it: under a see-through fill a solid
     triangle would tint the whole arrow with the border's colour. */
  .floating-dropdown-panel::before {
    height: 8px;
    background-color: var(--secondary);
    clip-path: path(
      evenodd,
      'M 0 8 L 6.5 1.5 Q 8 0 9.5 1.5 L 16 8 Z M 1.414 8 L 6.6 2.81 Q 8 1.1 9.4 2.81 L 14.586 8 Z'
    );
  }

  /* 1px in from a 45 degree side is 1.414px across: its sides run 1.414px inside the outline's. */
  .floating-dropdown-panel::after {
    height: 9px;
    background-color: var(--panel-bg);
    -webkit-backdrop-filter: var(--panel-blur);
    backdrop-filter: var(--panel-blur);
    clip-path: path('M 1.414 8 L 6.6 2.81 Q 8 1.1 9.4 2.81 L 14.586 8 L 14.586 9 L 1.414 9 Z');
  }

  /* Above its button, the arrow is on the panel's bottom edge, pointing down: the same shapes
     turned over, the fill's 1px into the panel now at its top. */
  .floating-dropdown-panel-up::before,
  .floating-dropdown-panel-up::after {
    top: auto;
    bottom: -8px;
    transform: scaleY(-1);
  }

  /* Joined to its button by the neck (./neck.ts), the menu draws no arrow. */
  .floating-dropdown-panel-necked::before,
  .floating-dropdown-panel-necked::after {
    display: none;
  }

  /* Out of the panel's box to the toggle; it takes no presses, which go to the toggle under it. Its
     surface and edge are the menu's. */
  .floating-dropdown-neck {
    position: absolute;
    overflow: visible;
    pointer-events: none;
  }

  .floating-dropdown-neck-fill {
    fill: var(--surface-seen);
  }

  .floating-dropdown-neck-edge {
    fill: none;
    stroke: var(--secondary);
    stroke-width: 1px;
  }

  /* Bounded by the screen (bound, above): the rows scroll inside, the menu's own colours kept. Only a
     real layout shows it: the pictures, at 800x360, are where it is checked. */
  .floating-dropdown-bounded {
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-width: thin;
    scrollbar-color: var(--accent) transparent;
  }

  /* Where the rows of accounts and the Song Library (class music-menu-row) sit among the App's
     own, a line sets them apart, before them and after them. Only those rows carry the class, so a
     menu without them looks as it always did. */
  .floating-dropdown-children > :global(:not(.music-menu-row) + .music-menu-row),
  .floating-dropdown-children > :global(.music-menu-row + :not(.music-menu-row)) {
    position: relative;
    margin-top: 0.45rem;
  }

  .floating-dropdown-children > :global(:not(.music-menu-row) + .music-menu-row)::before,
  .floating-dropdown-children > :global(.music-menu-row + :not(.music-menu-row))::before {
    content: '';
    position: absolute;
    top: -0.3rem;
    left: 0.4rem;
    right: 0.4rem;
    border-top: 1px solid var(--secondary);
    pointer-events: none;
  }

  /* THE COLOUR THE MENU IS SEEN AS: its colour at its opacity over the colour taken to lie under it
     (App.css's `--surface-under`), opaque. What joins the toggle to its menu (the open toggle, the
     neck) is drawn in it, so that the three read as one surface though only the menu is see-through
     (user, 2026-12-09), as the rail's open tab is drawn in its panel's colour (App.css, `.menu`'s
     `--menu-tab-fill`); drawn in the menu's colour, they stood out darker than the menu over a light
     panel. Exact over a plain page; over what is drawn on it, the menu shows that a little through
     where the toggle does not. Here, so that the toggle reads it as well as the panel. */
  .floating-dropdown {
    position: relative;
    /* the glass's share of the menu's colour (`.floating-dropdown-panel-glass`) */
    --panel-glass-share: 0.94;
    --seen-alpha: var(--floating-primary-alpha, 100%);
    --surface-seen: color-mix(
      in srgb,
      var(--floating-primary-opaque, var(--floating-primary)) var(--seen-alpha),
      var(--surface-under, var(--html-background))
    );
  }

  .floating-dropdown.floating-dropdown-glassy {
    --seen-alpha: calc(var(--floating-primary-alpha, 100%) * var(--panel-glass-share));
  }

  /* The menu's box, the panel's own (unroll()): its layers are placed against it. */
  .floating-dropdown-body {
    position: relative;
  }

  /* Its opening is unroll()'s, run as it opens. */
  .floating-dropdown-active .floating-dropdown-panel {
    display: block;
  }

  /* Out of the top layer while one of the App's dialogs is open over it (setCovered), and not
     drawn in the page either. */
  .floating-dropdown-active .floating-dropdown-panel-covered {
    display: none;
  }
</style>
