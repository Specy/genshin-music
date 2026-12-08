<script module lang="ts">
  /** The least a bounded menu is tall, in pixels: a row or two, whatever the screen. */
  const MENU_MIN = 96;
  /** Pixels left free between a menu bounded by the screen and the screen's edge. */
  const MENU_MARGIN = 8;
  /** Space between a menu and its button, in rem: the arrow's tip spans it. */
  const MENU_GAP = 0.5;
  /** How far, in pixels, the arrow's middle keeps from the menu's sides: its half-width (8px in
   *  the CSS) past the menu's rounded corners. */
  const ARROW_INSET = 15;
  /** How far the menu's glass reaches past its box, so its edges are blurred too (its CSS: 24px). */
  const GLASS_REACH = 24;
</script>

<script lang="ts">
  import { flushSync, untrack, type Component, type Snippet } from 'svelte';
  import type { ClassValue } from 'svelte/elements';
  import SongActionButton from '../inputs/SongActionButton.svelte';
  import AppButton from '../inputs/AppButton.svelte';
  import { provideFloatingDropdown } from './floatingDropdown';
  import { t } from '$i18n/binding.svelte';
  import { closesOnBack, type SurfaceName } from '$cmp/shell/closesOnBack.svelte';
  import { freeRoom, glassBlurs, openOver, released, type AnchoredLayer } from './anchoredLayers';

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
  // The open menu is drawn in the browser's top layer (a manual popover), over everything else on
  // the page: the rail and the panels too, whatever stacking context its button is inside (a glass
  // card's blur makes one). It is placed in the window's pixels (at): below its button, its right
  // edge `offset` past the button's start, and moved sideways to keep inside the room the rail
  // leaves (freeRoom); above its button (up) where it does not fit below and fits above; and where
  // it fits on neither side, on the side with more room, as tall as that room (bound), scrolling
  // inside. Measured as it opens and on every frame while open, so that it follows its button as
  // the page scrolls or a panel moves; it closes once its button has left the room.
  let at: { left: number; top: number | null; bottom: number | null } | null = $state(null);
  let up = $state(false);
  let bound: number | null = $state(null);
  // The panel is the popover, placed in the window's pixels, with the arrow on its edge facing the
  // button drawn as part of it (so that the two are rounded to the screen's pixels as one). The
  // menu's box is two layers under the rows: its surface (glassLayer), reaching past the box so
  // that its edges are blurred too, and its edge (frame: border, shadow). The two are shown by
  // growing clips as the menu opens (unroll()) while the panel itself is never clipped, faded or
  // filtered: any of those would cut the glass's blur off from the page.
  // The rows are in the list (ref) above it, which scrolls where the menu is bounded; the arrow
  // outside the list is not clipped by that.
  let panel: HTMLDivElement | undefined = $state();
  let glassLayer: HTMLDivElement | undefined = $state();
  let frame: HTMLDivElement | undefined = $state();
  let ref: HTMLDivElement | undefined = $state();
  /** Whether the menu is drawn as the App's glass: where the glass blurs (glassBlurs). */
  let glass = $state(false);
  /** Where the arrow's tip is, in pixels from the panel's left edge: the button's middle, kept off
   *  the menu's corners. */
  let arrowX: number | null = $state(null);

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
  };
  // A row inside may close the menu (./floatingDropdown.ts); none of the App's own rows does.
  provideFloatingDropdown({ close });

  function close() {
    if (!isActive) return;
    isActive = false;
    hide();
    // Measured anew as it opens again.
    at = null;
    arrowX = null;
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
    const gap = MENU_GAP * rem;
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
    const top = up ? null : snap(button.bottom + gap);
    const bottom = up ? snap(window.innerHeight - button.top + gap) : null;
    // Written only when it moved: this runs on every frame while the menu is open.
    if (at?.left !== left || at.top !== top || at.bottom !== bottom) at = { left, top, bottom };
    // On a whole pixel too, so that its two sides are drawn alike.
    const middle = snap(
      Math.max(ARROW_INSET, Math.min(button.left + button.width / 2 - left, width - ARROW_INSET))
    );
    if (arrowX !== middle) arrowX = middle;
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

  // Follows its button while open: the page scrolls under it, a panel slides, the window turns.
  $effect(() => {
    if (!isActive) return;
    let frame = requestAnimationFrame(function follow() {
      if (buttonGone()) {
        close();
        return;
      }
      place();
      frame = requestAnimationFrame(follow);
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
      glass = glassBlurs(panel.parentElement);
    }
    // Shown at once, so that it is measured before it is first drawn.
    flushSync();
    try {
      if (panel !== undefined && !panel.matches(':popover-open')) panel.showPopover();
    } catch {
      // No popovers in this browser: the menu is drawn in the page (hide()).
    }
    place();
    flushSync();
    unroll();
  }

  /**
   * The opening, as AppSelect's: the menu unrolls from its edge facing the button, its glass shown
   * by a clip that grows away from there while the rows fade and slide in under the same clip. The
   * glass itself is never moved, scaled or faded, so its blur is never redrawn for a moving or
   * fading surface; the arrow is there from the first frame. The clip reaches 48 px past the
   * three free edges, the shadow with them, so nothing changes as the animation ends and the clip
   * is dropped. Literal px keyframes through WAAPI (a var() in composited keyframes is the
   * compositor bug Chrome has).
   */
  function unroll() {
    if (!glassLayer?.animate || !frame || !panel || !ref) return;
    if (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      ref.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 90 });
      return;
    }
    const timing = { duration: 130, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' };
    // The edge (border, shadow) starts a whole menu's height back, toward the button, and slides
    // out with the glass's moving edge: the shadow is cast by that edge, never below it.
    const outer = panel.offsetHeight;
    frame.animate(
      [{ transform: `translateY(${up ? outer : -outer}px)` }, { transform: 'none' }],
      timing
    );
    // The glass's own clip, the box inside the border, its far edge drawn in to the button's side.
    const edges = getComputedStyle(frame);
    const corner = `${Math.max(0, (parseFloat(edges.borderTopLeftRadius) || 0) - (parseFloat(edges.borderLeftWidth) || 0))}px`;
    const g = GLASS_REACH;
    const inner = panel.clientHeight;
    glassLayer.animate(
      [
        {
          clipPath: up
            ? `inset(${g + inner}px ${g}px ${g}px ${g}px round ${corner})`
            : `inset(${g}px ${g}px ${g + inner}px ${g}px round ${corner})`,
        },
        { clipPath: `inset(${g}px ${g}px ${g}px ${g}px round ${corner})` },
      ],
      timing
    );
    // The rows, shown by the same moving edge (their tooltips may reach out sideways).
    const rows = ref.offsetHeight;
    ref.animate(
      [
        {
          clipPath: up ? `inset(${rows}px -48px 0px -48px)` : `inset(0px -48px ${rows}px -48px)`,
          opacity: 0,
          transform: `translateY(${up ? 8 : -8}px)`,
        },
        { clipPath: 'inset(0px -48px 0px -48px)', opacity: 1, transform: 'none' },
      ],
      timing
    );
  }
</script>

<div class={[cls, 'floating-dropdown', isActive && 'floating-dropdown-active']}>
  <!-- the `;` after {style} is load-bearing: callers pass declarations without a trailing one
       (e.g. the song rows' `background-color:...`), so without it the two run together into a
       single invalid declaration and the browser drops the accent background, leaving the X
       icon in --accent-text on the untouched default background. -->
  {#if label !== undefined}
    <AppButton
      style="margin:0;{style}"
      onclick={toggle}
      toggled={isActive}
      expanded={isActive}
      tooltip={isActive ? undefined : tooltip}
    >
      {#snippet icon()}<Icon aria-hidden="true" />{/snippet}
      {@render label()}
    </AppButton>
  {:else}
    <SongActionButton
      style="margin:0;{style};{isActive
        ? 'background-color:var(--accent);color:var(--accent-text);'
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
      up && 'floating-dropdown-panel-up',
      glass && 'floating-dropdown-panel-glass',
    ]}
    style:left={at === null ? undefined : `${at.left}px`}
    style:top={at === null ? undefined : at.top === null ? 'auto' : `${at.top}px`}
    style:bottom={at?.bottom == null ? undefined : `${at.bottom}px`}
    style:--arrow-x={arrowX === null ? undefined : `${arrowX}px`}
  >
    <div bind:this={glassLayer} class="floating-dropdown-glass" aria-hidden="true"></div>
    <div class="floating-dropdown-frame" aria-hidden="true">
      <div bind:this={frame} class="floating-dropdown-frame-box"></div>
    </div>
    <div class="floating-dropdown-frame-near" aria-hidden="true"></div>
    <div
      bind:this={ref}
      class={['floating-dropdown-children', bound !== null && 'floating-dropdown-bounded']}
      style:max-height={bound === null ? undefined : `${bound}px`}
    >
      {@render children()}
    </div>
  </div>
</div>

<style>
  .floating-dropdown-panel {
    /* The menu's surface, solid or (as glass) see-through: the glass layer's and the arrow's. */
    --panel-solid: var(--primary);
    --panel-bg: var(--panel-solid);
    display: none;
    /* In the top layer, placed in the window's pixels (place()); its own width whatever its
       place, so that it is measured the same wherever it goes. The popover's own inset, margin,
       padding and overflow are taken back: the arrow and a row's tooltip reach out of it. */
    position: fixed;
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

  /* The menu's surface under its rows, reaching 24px (GLASS_REACH) past every edge of its box and
     clipped back to the box inside its border. A blur reads only what is under its own box, and at
     that box's edges it has nothing beyond to blend with: what ran under the menu's edge stayed
     sharp there. Its own layer, so that the opening's clip is on it and never on the panel (see
     `glassLayer` in the script). */
  .floating-dropdown-glass {
    position: absolute;
    inset: -24px;
    clip-path: inset(24px round calc(0.4rem - 1px));
    background-color: var(--panel-bg);
    pointer-events: none;
  }

  /* Over the surface, the menu's edge: the border and the shadow, the box as the panel drew it. */
  /* The box that draws it slides out as the menu opens (unroll()), inside a holder reaching 48px
     past the menu's sides and far edge for the shadow, and fading out over 1rem at the edge the
     menu opens from (the button's): there the box is hidden until it arrives, and the shadow its
     sides cast meets that edge softly rather than cut along a line. */
  .floating-dropdown-frame {
    position: absolute;
    top: -1px;
    left: -49px;
    right: -49px;
    bottom: -49px;
    pointer-events: none;
    -webkit-mask-image: linear-gradient(to bottom, transparent, #000 1rem);
    mask-image: linear-gradient(to bottom, transparent, #000 1rem);
  }

  .floating-dropdown-panel-up .floating-dropdown-frame {
    top: -49px;
    bottom: -1px;
    -webkit-mask-image: linear-gradient(to top, transparent, #000 1rem);
    mask-image: linear-gradient(to top, transparent, #000 1rem);
  }

  /* The box: the sides, the far edge, the shadow, the menu's own size inside the holder. Its edge
     on the button's side is the near piece's, which does not move while the box slides out (the
     arrow stands on it). */
  .floating-dropdown-frame-box {
    position: absolute;
    top: 0;
    left: 48px;
    right: 48px;
    bottom: 48px;
    border: solid 1px var(--secondary);
    border-top-width: 0;
    border-radius: 0.4rem;
    box-shadow:
      0 20px 25px -5px rgb(0 0 0 / 0.2),
      0 8px 10px -6px rgb(0 0 0 / 0.2);
  }

  .floating-dropdown-panel-up .floating-dropdown-frame-box {
    top: 48px;
    bottom: 0;
    border-top-width: 1px;
    border-bottom-width: 0;
  }

  /* The near piece: the border on the button's side, its corners and the sides down past the
     holder's fade, still while the box slides. */
  .floating-dropdown-frame-near {
    position: absolute;
    top: -1px;
    left: -1px;
    right: -1px;
    height: 1rem;
    border: solid 1px var(--secondary);
    border-bottom: none;
    border-radius: 0.4rem 0.4rem 0 0;
    pointer-events: none;
  }

  .floating-dropdown-panel-up .floating-dropdown-frame-near {
    top: auto;
    bottom: -1px;
    border-top: none;
    border-bottom: solid 1px var(--secondary);
    border-radius: 0 0 0.4rem 0.4rem;
  }

  /* GLASS from the first frame, where the App's glass blurs: a surface a little see-through over a
     blur of what lies under the menu, as AppSelect's lists. The arrow's fill (::after) is a glass of its
     own beside the box's, not inside it: a blur inside another blurred element sees only that
     element, never the page. */
  .floating-dropdown-panel-glass {
    --panel-bg: color-mix(in oklab, var(--panel-solid) 94%, transparent);
  }

  .floating-dropdown-panel-glass .floating-dropdown-glass,
  .floating-dropdown-panel-glass::after {
    -webkit-backdrop-filter: blur(12px) saturate(1.2);
    backdrop-filter: blur(12px) saturate(1.2);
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
    border-radius: calc(0.4rem - 1px);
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

  .floating-dropdown {
    position: relative;
  }

  /* Its opening is unroll()'s, run as it opens. */
  .floating-dropdown-active .floating-dropdown-panel {
    display: block;
  }
</style>
