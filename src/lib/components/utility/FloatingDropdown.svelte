<script module lang="ts">
  /** The least a bounded menu is tall, in pixels: a row or two, whatever the screen. */
  const MENU_MIN = 96;
  /** Pixels left free between a menu bounded by the screen and the screen's edge. */
  const MENU_MARGIN = 8;
  /** Space between a menu and its button, in rem, where its arrow points at it: the arrow's tip
   *  spans it. A menu that is one shape with its button has none (place()). */
  const MENU_GAP = 0.5;
  /** How far, in pixels, the arrow's middle keeps from the menu's sides: its half-width (8px in
   *  the CSS) past the menu's rounded corners. */
  const ARROW_INSET = 15;
  /** How long the menu takes to grow out of its button, in ms. */
  const OPENING_MS = 110;
  /** The copy of the toggle that the menu's shape draws where the toggle is (./joinedShape.ts):
   *  the toggle's own box and icon in its open look, the accent, on nothing of its own, its edge
   *  (as wide, so nothing moves) the shape's. */
  const FACE =
    'width:100%;height:100%;background-color:transparent;border-color:transparent;box-shadow:none;color:var(--accent);transition:none;';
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
    topCover,
    type TopCover,
    freeRoom,
    glassBlurs,
    inClosedPanel,
    openOver,
    released,
    type AnchoredLayer,
  } from './anchoredLayers';
  import JoinedShape from './JoinedShape.svelte';
  import {
    joinShape,
    lengthPx,
    rowsSeen,
    runShape,
    SHAPE_OPENING_MS,
    shapeOpens,
    type JoinedShape as Shape,
    type JoinedShapeInput,
    type ShapeShade,
  } from './joinedShape';
  import ScrollThumb from './ScrollThumb.svelte';
  import { edgeFades } from './edgeFade';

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
  /**
   * What covers its button's top as it scrolls (topCover(), found as it opens): a folder's sticky
   * header, the top of the panel it scrolls in. Opening down, the menu goes UNDER it with its button,
   * cut off where it ends, and closes once all of it is under it: it scrolls past it as the page
   * does. Opening up, towards it, the menu stays over it, and closes once its button is under it
   * (user, 2026-12-09).
   */
  let coverTop: (() => TopCover) | null = null;
  /**
   * What the sticky header the menu goes under draws below its bottom edge (its `::after`: a song
   * folder's header fades the songs going under it into its colour), drawn over the menu too where
   * it goes under, so that the menu is seen under it as the songs are (user, 2026-12-09); the menu
   * is in the top layer, over the header and its fade, which would otherwise not fall on it.
   */
  let shade = $state<ShapeShade | null>(null);
  /** The scroll thumb over a bounded menu's rows (ScrollThumb), as a select's list has. */
  let thumb = $state<ScrollThumb>();
  let thumbRail = $state<HTMLDivElement>();
  /** Where a bounded menu has more rows past its edge, which fades there (updateFade()). */
  let fadeTop = $state(false);
  let fadeBottom = $state(false);
  // The panel is the popover, placed in the window's pixels, with the arrow on its edge facing the
  // button drawn as part of it (so that the two are rounded to the screen's pixels as one). The
  // menu's box is two layers under the rows: its surface (the glass layer), reaching past the box
  // so that its edges are blurred too, and over it its edge (the frame: border, shadow). As the
  // menu opens the panel grows (unroll()), and is never clipped, faded or filtered: any of those
  // would cut the glass's blur off from the page.
  // The rows are in the list (ref) above it, which scrolls where the menu is bounded; the arrow
  // outside the list is not clipped by that.
  let panel: HTMLDivElement | undefined = $state();
  /** The menu's box as it opens (unroll()): its surface, edge and rows. */
  let body: HTMLDivElement | undefined = $state();
  /** The opening's animation while it runs: the per-frame placing waits until it is over. */
  let opening: Animation | null = null;
  let ref: HTMLDivElement | undefined = $state();
  /** Whether the menu is drawn as the App's glass: where the glass blurs (glassBlurs). */
  let glass = $state(false);
  /** Where the arrow's tip is, in pixels from the panel's left edge: the button's middle, kept off
   *  the menu's corners. */
  let arrowX: number | null = $state(null);
  /**
   * The toggle and the menu drawn as ONE SHAPE (./joinedShape.ts), in the arrow's place, where the
   * menu spans the toggle: what it is drawn from, how far open it is drawn (0 to 1), the shape so
   * drawn and its last key, so that a frame that changes nothing writes nothing; the menu's corners
   * on the toggle's side it gives; and the toggle's corners and the menu's in pixels, measured as
   * it opens.
   */
  let shapeAt: JoinedShapeInput | null = null;
  let shapeProgress = 1;
  let shape: Shape | null = $state(null);
  let shapeKey = '';
  let corners: { up: boolean; left: number; right: number } | null = $state(null);
  /** Stops the shape growing out of the toggle while that runs (growShape()). */
  let morph: (() => void) | null = null;
  /** The colour the toggle's icon had before it opened: the shape's copy of it fades from it. */
  let faceFrom = $state('');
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
    morph?.();
    morph = null;
    fitShape(null);
    coverTop = null;
    shade = null;
    up = false;
    bound = null;
    fadeTop = false;
    fadeBottom = false;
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
    // What it scrolls in and under (coverTop): measured once a frame.
    const view = coverTop?.() ?? null;
    // Leftward from its button; moved right where it would pass the rail or the window's left
    // edge, and left where it would pass the right one, or what clips its button (a song folder,
    // whose header it goes under as the folder scrolls: past the folder's edge, its corner stood
    // out beside the header; user, 2026-12-09), though never off its button. The left edge wins
    // on a menu wider than the room.
    const width = panel.offsetWidth;
    const right = Math.min(
      room.right - MENU_MARGIN,
      Math.max(button.right, view?.right ?? Infinity)
    );
    const left = snap(
      Math.max(
        room.left + MENU_MARGIN,
        Math.min(
          (label === undefined ? button.left + offset * rem : button.right) - width,
          right - width
        )
      )
    );
    // HUNG STRAIGHT FROM ITS BUTTON where it spans it, the neck of their one shape (fitShape(),
    // below) only the two curves from the button's sides into its edge (user, 2026-12-09). Across a
    // gap, the neck ran down from a button inside something (a song row) over that thing's lower
    // edge and the strip of panel under it; this way the menu lies over them. Where it does not
    // span its button its arrow points at it across the gap. Spanning as joinShape() counts it, on
    // the button's edges as drawn, so the two never disagree.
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
    // The bound on the rows at once, not when the page is next drawn: the shape is measured round
    // the menu just below, and measured round the whole of it, it grew past the screen's edge as
    // it opened and snapped back to the bound once it had.
    const maxHeight = bound === null ? '' : `${bound}px`;
    if (ref.style.maxHeight !== maxHeight) {
      ref.style.maxHeight = maxHeight;
      updateFade();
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
    // One shape with the toggle where it spans it, drawn round the menu as it is drawn: its height
    // what it holds or the bound it is held to, its width to the fraction of a pixel.
    if (!spans) {
      fitShape(null);
      putShade(null);
      return;
    }
    // Opening down, cut off where it goes under what covers its button (coverTop).
    const cover = up ? null : view;
    const drawnBox = panel.getBoundingClientRect();
    const edgeY = top ?? window.innerHeight - (bottom ?? 0);
    fitShape({
      button,
      buttonRadius: toggleRadius,
      panel: {
        left,
        right: left + drawnBox.width,
        top: up ? edgeY - drawnBox.height : edgeY,
        bottom: up ? edgeY : edgeY + drawnBox.height,
      },
      up,
      border: 1,
      radius: menuRadius,
      cut: cover?.top,
    });
    putShade(cover);
  }

  /** The shade (shade) of what the menu goes under, as it is drawn there now, or none. */
  function putShade(cover: TopCover | null) {
    const next = cover !== null && shape?.cut != null ? cover.shade : null;
    if (JSON.stringify(next) !== JSON.stringify(shade)) shade = next;
  }

  /**
   * The ONE SHAPE of the toggle and its menu (./joinedShape.ts), or none (null): where the menu
   * spans the toggle, the toggle, the neck and the menu are one glass in one outline, and the
   * toggle is drawn on it (its face copied there) while the toggle itself is not seen. Its corners
   * on the toggle's side are the menu's.
   */
  function fitShape(at: JoinedShapeInput | null) {
    const full = at === null ? null : joinShape(at, 1);
    shapeAt = full === null ? null : at;
    const next =
      full === null || at === null
        ? null
        : { up: at.up, left: full.cornerLeft, right: full.cornerRight };
    if (JSON.stringify(next) !== JSON.stringify(corners)) corners = next;
    drawShape(shapeProgress);
  }

  /** The shape drawn `progress` open (0 to 1), and the rows shown as far as it is open, coming in
   *  as it grows. */
  function drawShape(progress: number) {
    shapeProgress = progress;
    const drawn = shapeAt === null ? null : joinShape(shapeAt, progress);
    const key = drawn === null ? '' : JSON.stringify(drawn);
    if (key !== shapeKey) {
      shapeKey = key;
      shape = drawn;
    }
    if (!body || !ref) return;
    // Its rows cut off with it where it goes under what covers its button.
    const cut =
      drawn === null || shapeAt === null || shapeAt.cut === undefined
        ? 0
        : Math.max(0, shapeAt.cut - shapeAt.panel.top - shapeAt.border);
    if (drawn === null || (progress >= 1 && cut === 0)) {
      body.style.removeProperty('clip-path');
      ref.style.removeProperty('opacity');
      thumbRail?.style.removeProperty('opacity');
      return;
    }
    const hidden = drawn.hidden;
    body.style.clipPath = `inset(${Math.max(hidden.top, cut)}px ${hidden.right}px ${hidden.bottom}px ${hidden.left}px)`;
    // The thumb comes in with the rows.
    for (const seen of [ref, thumbRail]) {
      if (!seen) continue;
      if (progress >= 1) seen.style.removeProperty('opacity');
      else seen.style.opacity = String(rowsSeen(progress));
    }
  }

  /** A bounded menu's edges fade where it has more rows past them, as AppSelect's list does. */
  function updateFade() {
    if (!ref) return;
    const bounded = bound !== null;
    const fades = edgeFades(ref, { top: bounded, bottom: bounded });
    fadeTop = fades.top;
    fadeBottom = fades.bottom;
    thumb?.update();
  }

  /** Whether the shape grows: where things can be animated and motion is welcome. */
  function shapeMoves(): boolean {
    return (
      typeof body?.animate === 'function' &&
      !globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    );
  }

  /**
   * The opening where the menu is one shape with its toggle (user, 2026-12-09): it grows out of
   * the toggle, from the toggle's width at the menu's edge to all of it, while its rows come in as
   * far as it has grown; the toggle's half never moves. Drawn afresh on each frame (runShape()),
   * its outline being one path: a transform would squash the toggle's half with the menu's. It
   * closes at once, as it always did.
   */
  function growShape() {
    morph?.();
    morph = null;
    if (!shapeMoves()) {
      drawShape(1);
      return;
    }
    morph = runShape(
      shapeProgress,
      1,
      SHAPE_OPENING_MS * (1 - shapeProgress),
      shapeOpens,
      drawShape,
      () => {
        morph = null;
        drawShape(1);
      }
    );
  }

  /**
   * Whether the menu's button is hidden, or out of the room the rail leaves (scrolled away), or
   * under what covers its top (coverTop). Opening down, the menu goes under that with its button,
   * and is open until all of it is under it or above the room: it scrolls on past the button.
   */
  function buttonGone(): boolean {
    const holder = panel?.parentElement;
    if (holder === null || holder === undefined) return true;
    const button = holder.getBoundingClientRect();
    const room = freeRoom();
    const above = Math.max(room.top, coverTop?.().top ?? -Infinity);
    // Opening down, the menu's bottom; never above its button's (a menu not drawn has no box).
    const lowest = up
      ? button.bottom
      : Math.max(button.bottom, panel?.getBoundingClientRect().bottom ?? button.bottom);
    return (
      (button.width === 0 && button.height === 0) ||
      button.right <= room.left ||
      button.left >= room.right ||
      lowest <= above ||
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
      // Its side panel closing: gone at once, its opening or a dialog over it notwithstanding.
      if (panel && inClosedPanel(panel)) {
        cancelAnimationFrame(frame);
        close();
        return;
      }
      // Not while a dialog is over it: it is hidden, and its button under the dialog stays put.
      if (covered) {
        hidden = true;
        return;
      }
      // Not while it opens (unroll(), growShape()): nothing moves in those few frames, and reading
      // where things are would only make the page lay itself out again in the middle of the opening.
      if (opening?.playState === 'running' || morph !== null) return;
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
    // Its shape starts at the toggle (growShape()), the toggle's icon as it is now.
    shapeProgress = shapeMoves() ? 0 : 1;
    const shown = panel?.parentElement?.querySelector(':scope > button');
    faceFrom = shown ? getComputedStyle(shown).color : '';
    isActive = true;
    if (panel?.parentElement) {
      openOver(instance, panel.parentElement);
      pin.tie(panel, panel.parentElement);
      coverTop = topCover(panel.parentElement);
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
    // From its first row each time it opens, not scrolled where it was left (user, 2026-12-10):
    // once its rows scroll (the bound's class, just drawn), or the browser puts them back there.
    if (ref) ref.scrollTop = 0;
    updateFade();
    if (shape !== null) growShape();
    else unroll();
  }

  /**
   * The opening, as AppSelect's: the menu grows out of its button, from 90% of its height to all of
   * it, its edge on the button's side (the arrow's) staying where it is, while its
   * rows fade in. Transform and opacity alone, which the compositor runs on its own whatever the
   * page's thread is doing. Nothing clips the glass as it grows (a clip growing over a blur is drawn
   * with the blur for the whole menu, ahead of the glass), and the menu is scaled, never faded: a
   * fade on something the glass is inside would cut its blur off from the page until it ended.
   * What grows is the menu's box (body), not the panel. A menu that is one shape with its toggle
   * grows out of it instead (growShape()).
   */
  function unroll() {
    if (!body?.animate || !ref) return;
    const appear = [{ opacity: 0 }, { opacity: 1 }];
    if (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      ref.animate(appear, { duration: 90 });
      thumbRail?.animate(appear, { duration: 90 });
      return;
    }
    const timing = { duration: OPENING_MS, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' };
    const x = arrowX === null ? 'center' : `${arrowX}px`;
    body.style.transformOrigin = `${x} ${up ? 'bottom' : 'top'}`;
    opening = body.animate([{ transform: 'scaleY(0.9)' }, { transform: 'none' }], timing);
    ref.animate(appear, timing);
    thumbRail?.animate(appear, timing);
  }
</script>

<!-- The X the toggle shows while its menu is open. -->
{#snippet closeGlyph()}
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
{/snippet}

<!-- The toggle as the menu's shape draws it over the toggle (fitShape()): the same button, open,
     a copy that takes no presses or focus. -->
{#snippet toggleFace()}
  {#if label !== undefined}
    <AppButton style="margin:0;{style};{FACE}">
      {#snippet icon()}<Icon aria-hidden="true" />{/snippet}
      {@render label()}
    </AppButton>
  {:else}
    <SongActionButton style="margin:0;{style};{FACE}">{@render closeGlyph()}</SongActionButton>
  {/if}
{/snippet}

<div class={[cls, 'floating-dropdown', isActive && 'floating-dropdown-active']}>
  <!-- the `;` after {style} is load-bearing: callers pass declarations without a trailing one
       (e.g. the song rows' `background-color:...`), so without it the two run together into a
       single invalid declaration and the browser drops the accent background, leaving the X
       icon in --accent-text on the untouched default background. -->
  {#if label !== undefined}
    <!-- Not seen while the menu's shape draws it (fitShape()), still taking its presses. -->
    <AppButton
      style="margin:0;{style};{isActive && shape !== null && !covered ? 'opacity:0;' : ''}"
      onclick={toggle}
      toggled={isActive && (shape === null || covered)}
      expanded={isActive}
      tooltip={isActive ? undefined : tooltip}
    >
      {#snippet icon()}<Icon aria-hidden="true" />{/snippet}
      {@render label()}
    </AppButton>
  {:else}
    <!-- Not seen while the menu's shape draws it (fitShape()), still taking its presses. -->
    <SongActionButton
      style="margin:0;{style};{isActive
        ? shape !== null && !covered
          ? 'opacity:0;'
          : 'background-color:var(--accent);color:var(--accent-text);'
        : ''}"
      onclick={toggle}
      ariaLabel={tooltip ?? t('settings:more_options')}
      expanded={isActive}
      tooltip={isActive ? undefined : tooltip}
    >
      {#if isActive}
        {@render closeGlyph()}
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
      shape !== null && 'floating-dropdown-panel-shaped',
    ]}
    style:--arrow-x={arrowX === null ? undefined : `${arrowX}px`}
    style:--r-tl={corners !== null && !corners.up ? `${corners.left}px` : undefined}
    style:--r-tr={corners !== null && !corners.up ? `${corners.right}px` : undefined}
    style:--r-bl={corners?.up ? `${corners.left}px` : undefined}
    style:--r-br={corners?.up ? `${corners.right}px` : undefined}
  >
    {#if shape}
      <!-- The toggle and the menu as one shape (fitShape()), in the arrow's place, under the rows,
           reaching out of the menu's box over the toggle, whose face it copies there. -->
      <JoinedShape {shape} face={toggleFace} {faceFrom} {shade} />
    {/if}
    <!-- The menu's box, which grows as it opens (unroll()). Where a shape is drawn (fitShape()),
         its own surface and edge are the shape's. -->
    <div bind:this={body} class="floating-dropdown-body">
      <div class="floating-dropdown-glass" aria-hidden="true"></div>
      <div class="floating-dropdown-frame" aria-hidden="true"></div>
      <div
        bind:this={ref}
        class={[
          'floating-dropdown-children',
          bound !== null && 'floating-dropdown-bounded',
          fadeTop && 'fade-top',
          fadeBottom && 'fade-bottom',
        ]}
        style:max-height={bound === null ? undefined : `${bound}px`}
        onscroll={updateFade}
      >
        {@render children()}
      </div>
      <!-- Over the rows' right edge, taking none of their width, as a select's list's. -->
      <ScrollThumb bind:this={thumb} bind:rail={thumbRail} scroller={ref} />
    </div>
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
    /* Its corners: its shape with its toggle (fitShape()) writes those on the toggle's side over
       these. */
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
    --panel-bg: color-mix(in oklab, var(--panel-solid) 94%, transparent);
    --panel-blur: blur(12px) saturate(1.2);
  }

  /* Without color-mix (Safari before 16.2) the glass's colour is no colour and the panel would be
     drawn see-through: it is drawn solid. */
  @supports not (color: color-mix(in srgb, red, red)) {
    .floating-dropdown-panel-glass {
      --panel-bg: var(--panel-solid);
    }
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

  /* ONE SHAPE with its toggle (fitShape(), JoinedShape): no arrow, and the shape draws the menu's
     surface, edge and shadow round the toggle and the menu both, in place of its own layers. */
  .floating-dropdown-panel-shaped {
    --shape-bg: var(--panel-bg);
    --shape-blur: var(--panel-blur);
    --shape-edge: var(--secondary);
    --shape-shadow: 0 20px 25px -5px rgb(0 0 0 / 0.2), 0 8px 10px -6px rgb(0 0 0 / 0.2);
  }

  .floating-dropdown-panel-shaped::before,
  .floating-dropdown-panel-shaped::after,
  .floating-dropdown-panel-shaped .floating-dropdown-glass,
  .floating-dropdown-panel-shaped .floating-dropdown-frame {
    display: none;
  }

  /* Bounded by the screen (bound, above): the rows scroll inside, the menu's own colours kept. Only a
     real layout shows it: the pictures, at 800x360, are where it is checked. */
  /* The browser's scrollbar hidden, the App's thumb drawn over the rows instead (ScrollThumb), as a
     select's list's (user, 2026-12-09). */
  .floating-dropdown-bounded {
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-width: none;
  }

  .floating-dropdown-bounded::-webkit-scrollbar {
    display: none;
  }

  /* Where more rows are hidden past its edge, the edge fades, as AppSelect's list does (user,
     2026-12-09): as strongly as there is more of it past that edge (edgeFades(), --fade-top and
     --fade-bottom, 0 to 1; user, 2026-12-10). */
  .floating-dropdown-children {
    --fade-top-alpha: rgb(0 0 0 / calc(1 - var(--fade-top, 1)));
    --fade-bottom-alpha: rgb(0 0 0 / calc(1 - var(--fade-bottom, 1)));
  }

  .floating-dropdown-children.fade-top {
    -webkit-mask-image: linear-gradient(to bottom, var(--fade-top-alpha) 0, #000 2.25rem);
    mask-image: linear-gradient(to bottom, var(--fade-top-alpha) 0, #000 2.25rem);
  }

  .floating-dropdown-children.fade-bottom {
    -webkit-mask-image: linear-gradient(to top, var(--fade-bottom-alpha) 0, #000 2.25rem);
    mask-image: linear-gradient(to top, var(--fade-bottom-alpha) 0, #000 2.25rem);
  }

  .floating-dropdown-children.fade-top.fade-bottom {
    -webkit-mask-image: linear-gradient(
      to bottom,
      var(--fade-top-alpha) 0,
      #000 2.25rem,
      #000 calc(100% - 2.25rem),
      var(--fade-bottom-alpha) 100%
    );
    mask-image: linear-gradient(
      to bottom,
      var(--fade-top-alpha) 0,
      #000 2.25rem,
      #000 calc(100% - 2.25rem),
      var(--fade-bottom-alpha) 100%
    );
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

  /* IN A SIDE PANEL THAT CLOSES, gone from the moment it starts to (inClosedPanel(), user,
     2026-12-10), not left over the page while the panel fades out under it; the per-frame
     following closes it on the next frame. */
  :global(.side-menu:not(.side-menu-open)) .floating-dropdown-active .floating-dropdown-panel {
    display: none;
  }
</style>
