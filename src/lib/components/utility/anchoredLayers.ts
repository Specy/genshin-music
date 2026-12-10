import type { ShapeShade } from './joinedShape';

/**
 * WHAT OPENS OVER THE PAGE FROM A CONTROL: FloatingDropdown's menus and AppSelect's lists. Both are
 * drawn in the browser's top layer and placed in the window's pixels, inside the room the App's
 * rail leaves (freeRoom), tied to their control as the page scrolls (anchorPin), and at most one
 * of them is open at a time, but for the menu a list was opened from (openOver). One of the App's
 * dialogs opened over them hides them until it closes (coverWith).
 */

/** The part of the window a menu or a list may cover, in pixels. */
export interface Room {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * The window less the App's rail (MenuSidebar's `.menu`): its right edge where it is a column at
 * the left (landscape), its top edge where it is a bar along the bottom (portrait). A rail slid
 * out of the window takes nothing.
 */
export function freeRoom(): Room {
  const room = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
  for (const rail of document.querySelectorAll('.menu-wrapper > .menu')) {
    const box = rail.getBoundingClientRect();
    const shown =
      box.width > 0 &&
      box.height > 0 &&
      box.right > 0 &&
      box.bottom > 0 &&
      box.left < room.right &&
      box.top < room.bottom;
    if (!shown) continue;
    if (box.height >= box.width) {
      if (box.left < room.right / 2) room.left = Math.max(room.left, box.right);
    } else if (box.top > room.bottom / 2) {
      room.bottom = Math.min(room.bottom, box.top);
    }
  }
  return room;
}

/** What covers the top of a control (topCover()): where it ends, a window y above which the control
 *  is not seen, or -Infinity; the sticky element that ends there, if one does, and what it draws
 *  under its edge (ShapeShade), if anything; and the right edge of what clips the control inside
 *  its scroller (a song folder), or Infinity. */
export interface TopCover {
  top: number;
  by: HTMLElement | null;
  shade: ShapeShade | null;
  right: number;
}

/** What `sticky` draws under its bottom edge, as it is drawn now, or null. */
function shadeUnder(sticky: HTMLElement): ShapeShade | null {
  const under = getComputedStyle(sticky, '::after');
  const opacity = parseFloat(under.opacity);
  const height = parseFloat(under.height);
  if (under.content === 'none' || under.backgroundImage === 'none') return null;
  if (!(opacity > 0) || !(height > 0)) return null;
  return { image: under.backgroundImage, height, opacity };
}

/**
 * What covers the top of `control`, as the function returned measures it on each call (TopCover). What it scrolls under, up to its
 * scroller: the top edges of the scroller and of what clips it inside the scroller, and what sticks
 * at the scroller's top before it (a folder's header over its songs) where it is across `control`.
 * Found once, as a menu opens: a folder of a thousand songs is a thousand looks.
 */
export function topCover(control: HTMLElement): () => TopCover {
  const clips: HTMLElement[] = [];
  const stickies: HTMLElement[] = [];
  for (let child = control; child.parentElement !== null; child = child.parentElement) {
    for (
      let before = child.previousElementSibling;
      before;
      before = before.previousElementSibling
    ) {
      if (before instanceof HTMLElement && getComputedStyle(before).position === 'sticky') {
        stickies.push(before);
      }
    }
    const parent = child.parentElement;
    const overflow = getComputedStyle(parent).overflowY;
    if (overflow === 'visible') continue;
    clips.push(parent);
    if (overflow === 'auto' || overflow === 'scroll') break;
  }
  return () => {
    const box = control.getBoundingClientRect();
    const cover: TopCover = { top: -Infinity, by: null, shade: null, right: Infinity };
    for (const clip of clips) {
      const edges = clip.getBoundingClientRect();
      cover.top = Math.max(cover.top, edges.top + clip.clientTop);
      cover.right = Math.min(cover.right, edges.left + clip.clientLeft + clip.clientWidth);
    }
    for (const sticky of stickies) {
      const over = sticky.getBoundingClientRect();
      if (
        over.height > 0 &&
        over.left < box.right &&
        over.right > box.left &&
        over.bottom > cover.top
      ) {
        cover.top = over.bottom;
        cover.by = sticky;
      }
    }
    if (cover.by !== null) cover.shade = shadeUnder(cover.by);
    return cover;
  };
}

/**
 * Whether the App's glass blurs where `element` is: under its own default theme only (App.css's
 * GLASS TOKENS; ThemeVars publishes `--glass-filter: none` under any other). A menu or a list
 * drawn as glass asks as it opens, and is solid where this says no.
 */
export function glassBlurs(element: Element): boolean {
  return getComputedStyle(element).getPropertyValue('--glass-filter').trim() !== 'none';
}

/**
 * Whether `control` is in one of the App's side panels (MenuPanelWrapper's `.side-menu`) that is
 * closed or closing. What opened from it goes at once (user, 2026-12-10): drawn in the top layer, it
 * does not fade with the panel, and it stood over the page until the panel had faded out. Each
 * menu and list hides itself in its CSS from the moment its panel closes, and closes at once on
 * its next frame (their per-frame following).
 */
export function inClosedPanel(control: Element): boolean {
  const panel = control.closest('.side-menu');
  return panel !== null && !panel.classList.contains('side-menu-open');
}

/** Something open over the page from a control, as the one-open rule sees it. */
export interface AnchoredLayer {
  close(): void;
  /** Whether `node` is inside it: a select in one of a menu's rows is inside that menu. */
  holds(node: Node): boolean;
  /** The element it is drawn as (the popover), marked while it is the one on top. */
  element(): Element | undefined;
  /**
   * Hidden while one of the App's dialogs opened after it is open (coverWith), and shown again, where
   * it was, once none is: in the top layer it would be drawn over the dialog and its backdrop.
   */
  setCovered(covered: boolean): void;
}

/**
 * One of the App's dialogs (DialogFrame) while it is open, as the one-open rule sees it: a menu or
 * a list opened from inside it is drawn over it, and one opened before it is hidden under it. The
 * rule never closes it.
 */
export interface Cover {
  holds(node: Node): boolean;
  element(): Element | undefined;
}

/** Class on the page's root while a menu, a list or a dialog is open. */
const LAYER_OPEN = 'anchored-layer-open';
/** Attribute on the one open on top: Tooltip.svelte shows only the tooltips inside it, as any
 *  other belongs to something under it and would be drawn under it (or, for a select in a row with
 *  a tooltip, show while the pointer is on the select's own list). */
const TOP_LAYER = 'data-top-anchored-layer';

type Entry = { readonly layer: AnchoredLayer } | { readonly cover: Cover };

// What is open, in the order it opened: the last is on top. A plain module array, not `$state`:
// nothing renders from it, it only routes close calls. Only a click, a key or a dialog opening ever
// writes it, so it stays empty through prerendering.
let open: Entry[] = [];
/** The layers hidden under a dialog now, so that each hears only of a change. */
const covered = new Set<AnchoredLayer>();

function shownBy(entry: Entry): AnchoredLayer | Cover {
  return 'layer' in entry ? entry.layer : entry.cover;
}

/** Moves the marks above onto what is open now, and hides what a dialog is open over. */
function mark(): void {
  for (const marked of document.querySelectorAll(`[${TOP_LAYER}]`)) {
    marked.removeAttribute(TOP_LAYER);
  }
  const top = open.at(-1);
  if (top !== undefined) shownBy(top).element()?.setAttribute(TOP_LAYER, '');
  document.documentElement.classList.toggle(LAYER_OPEN, open.length > 0);
  let underCover = false;
  for (let index = open.length - 1; index >= 0; index--) {
    const entry = open[index];
    if (!('layer' in entry)) {
      underCover = true;
      continue;
    }
    if (covered.has(entry.layer) === underCover) continue;
    if (underCover) covered.add(entry.layer);
    else covered.delete(entry.layer);
    entry.layer.setCovered(underCover);
  }
}

/**
 * Notes `layer` as open, from the control `anchor`, and closes what else is open, but for what
 * holds the anchor and what is under that: the menu a select was opened from stays open under its
 * list, and a dialog a select was opened in stays with what it hides. Without this, the 3-dots
 * menus of several song rows stayed open together (another row's toggle is a button, which
 * FloatingDropdown's click-outside deliberately passes over). A dialog is never closed here.
 */
export function openOver(layer: AnchoredLayer, anchor: Node): void {
  const others = open.filter((other) => !('layer' in other) || other.layer !== layer);
  let holder = -1;
  for (let index = others.length - 1; index >= 0 && holder < 0; index--) {
    if (shownBy(others[index]).holds(anchor)) holder = index;
  }
  const kept = others.filter((other, index) => index <= holder || !('layer' in other));
  // Noted BEFORE the others close: their close() calls released() on themselves.
  open = [...kept, { layer }];
  for (const other of others) {
    if (kept.includes(other) || !('layer' in other)) continue;
    covered.delete(other.layer);
    other.layer.close();
  }
  mark();
}

/** Notes `layer` as closed (or gone with its component). */
export function released(layer: AnchoredLayer): void {
  covered.delete(layer);
  if (!open.some((entry) => 'layer' in entry && entry.layer === layer)) return;
  open = open.filter((entry) => !('layer' in entry) || entry.layer !== layer);
  mark();
}

/**
 * Notes one of the App's dialogs as open over what is open now, which it hides until the function
 * returned is called, as it closes.
 */
export function coverWith(cover: Cover): () => void {
  const entry: Entry = { cover };
  open = [...open, entry];
  mark();
  return () => {
    if (!open.includes(entry)) return;
    open = open.filter((other) => other !== entry);
    mark();
  };
}

/** Where a menu or a list goes, in the window's pixels: its left edge, and its top edge where it
 *  opens down or its bottom edge's distance from the window's bottom where it opens up. */
export interface Spot {
  left: number;
  top: number | null;
  bottom: number | null;
}

/** Whether the browser ties an element's place to another's (CSS anchor positioning). */
const anchoring = typeof CSS !== 'undefined' && CSS.supports('top', 'anchor(bottom, 0px)');
/** Less than this apart, in pixels, where a layer is drawn is where it was wanted: the browser
 *  draws on its own fractions of a pixel, never quite on a device pixel's. */
const SAME_PLACE = 0.05;
/** For this long after anything on the page scrolled, in milliseconds, a layer's offsets are left
 *  as they are (anchorPin's put()): see scrolledAt. */
const SCROLL_SETTLES = 150;
/** When something on the page last scrolled (performance.now()), or -Infinity. While a scroller
 *  scrolls the browser moves an anchored layer with its control itself, off the page's thread, so
 *  where the page's thread reads the layer as drawn on a frame of a scroll is a step behind or
 *  ahead of its control: corrected from that, it was put a step off on every such frame and caught
 *  up only once the scroll stopped (user, 2026-12-09: the menu lagged behind as a phone scrolled).
 *  A scroll does not move a layer from its control, so the offsets it had hold. */
let scrolledAt = -Infinity;
let watchingScrolls = false;
function watchScrolls(): void {
  if (watchingScrolls || typeof document === 'undefined') return;
  watchingScrolls = true;
  // Scroll events do not bubble; a listener on the capture side hears every scroller's.
  document.addEventListener(
    'scroll',
    () => {
      scrolledAt = performance.now();
    },
    { capture: true, passive: true }
  );
}

/**
 * Puts a menu or a list where its place() wants it, its edges written as offsets from its
 * control's (anchor()) where the browser has CSS anchor positioning. As a scroller under the
 * control scrolls, the browser then moves the layer with the control on the same frame, on the
 * compositor, which scrolls without waiting for the page's thread: placed in plain pixels from the
 * page's thread on each frame, a menu trailed a frame or two behind its button and smeared while
 * the side panel scrolled. Each call corrects the offsets from where the layer is drawn, so that
 * what anchor() leaves out (a transform on the control's panel as it slides) still puts it where
 * it is wanted, a frame late as before; not while something scrolls (scrolledAt). `name` is the
 * anchor's, unique to the control.
 */
export function anchorPin(name: string) {
  let tied: { layer: HTMLElement; control: HTMLElement } | null = null;
  let last: { x: number; y: number; up: boolean } | null = null;
  /** Names the two for each other, again where a write of the control's whole style took it. */
  function renew(): void {
    if (tied === null) return;
    if (tied.control.style.getPropertyValue('anchor-name') !== name) {
      tied.control.style.setProperty('anchor-name', name);
    }
    if (tied.layer.style.getPropertyValue('position-anchor') !== name) {
      tied.layer.style.setProperty('position-anchor', name);
    }
  }
  return {
    /** Ties `layer` to `control`, as it opens. */
    tie(layer: HTMLElement, control: HTMLElement): void {
      if (!anchoring) return;
      watchScrolls();
      tied = { layer, control };
      renew();
    },
    /** Puts `layer` at `spot`; `control` is its control's box, measured on this frame. */
    put(layer: HTMLElement, control: DOMRect, spot: Spot): void {
      const up = spot.top === null;
      const wantedY = spot.top ?? spot.bottom ?? 0;
      let x = spot.left;
      let y = wantedY;
      if (anchoring && last !== null && last.up === up) {
        renew();
        if (performance.now() - scrolledAt < SCROLL_SETTLES) return;
        const drawn = layer.getBoundingClientRect();
        const offX = spot.left - drawn.left;
        const offY = wantedY - (up ? window.innerHeight - drawn.bottom : drawn.top);
        x = Math.abs(offX) < SAME_PLACE ? last.x : last.x + offX;
        y = Math.abs(offY) < SAME_PLACE ? last.y : last.y + offY;
      } else if (anchoring) {
        renew();
        x = spot.left - control.left;
        y = wantedY - (up ? window.innerHeight - control.top : control.bottom);
      }
      if (last?.x === x && last.y === y && last.up === up) return;
      const at = (side: string, pixels: number) =>
        anchoring ? `calc(anchor(${side}, 0px) + ${pixels}px)` : `${pixels}px`;
      // Placed by its bottom edge, its top is let go of; placed by its top, its bottom is left to
      // the layer's own `inset: auto`.
      layer.style.left = at('left', x);
      layer.style.top = up ? 'auto' : at('bottom', y);
      layer.style.bottom = up ? at('top', y) : '';
      last = { x, y, up };
    },
    /** Forgets where it was put, as it closes or comes back from under a dialog: it is placed
     *  afresh. */
    reset(): void {
      last = null;
    },
  };
}
