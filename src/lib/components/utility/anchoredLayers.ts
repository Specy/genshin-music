/**
 * WHAT OPENS OVER THE PAGE FROM A CONTROL: FloatingDropdown's menus and AppSelect's lists. Both are
 * drawn in the browser's top layer and placed in the window's pixels, inside the room the App's
 * rail leaves (freeRoom), and at most one of them is open at a time, but for the menu a list was
 * opened from (openOver).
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

/**
 * Whether the App's glass blurs where `element` is: under its own default theme only (App.css's
 * GLASS TOKENS; ThemeVars publishes `--glass-filter: none` under any other). A menu or a list
 * drawn as glass asks as it opens, and is solid where this says no.
 */
export function glassBlurs(element: Element): boolean {
  return getComputedStyle(element).getPropertyValue('--glass-filter').trim() !== 'none';
}

/** Something open over the page from a control, as the one-open rule sees it. */
export interface AnchoredLayer {
  close(): void;
  /** Whether `node` is inside it: a select in one of a menu's rows is inside that menu. */
  holds(node: Node): boolean;
  /** The element it is drawn as (the popover), marked while it is the one on top. */
  element(): Element | undefined;
}

/** Class on the page's root while a menu or a list is open. */
const LAYER_OPEN = 'anchored-layer-open';
/** Attribute on the one open on top: Tooltip.svelte shows only the tooltips inside it, as any
 *  other belongs to something under it and would be drawn under it (or, for a select in a row with
 *  a tooltip, show while the pointer is on the select's own list). */
const TOP_LAYER = 'data-top-anchored-layer';

// A plain module array, not `$state`: nothing renders from it, it only routes close calls. Only a
// click or a key ever writes it, so it stays empty through prerendering.
let open: AnchoredLayer[] = [];

/** Moves the marks above onto what is open now. */
function mark(): void {
  for (const marked of document.querySelectorAll(`[${TOP_LAYER}]`)) {
    marked.removeAttribute(TOP_LAYER);
  }
  open.at(-1)?.element()?.setAttribute(TOP_LAYER, '');
  document.documentElement.classList.toggle(LAYER_OPEN, open.length > 0);
}

/**
 * Notes `layer` as open, from the control `anchor`, and closes what else is open, but for what
 * holds the anchor: the menu a select was opened from stays open under its list. Without this,
 * the 3-dots menus of several song rows stayed open together (another row's toggle is a button,
 * which FloatingDropdown's click-outside deliberately passes over).
 */
export function openOver(layer: AnchoredLayer, anchor: Node): void {
  const others = open.filter((other) => other !== layer);
  const kept = others.filter((other) => other.holds(anchor));
  // Noted BEFORE the others close: their close() calls released() on themselves.
  open = [...kept, layer];
  for (const other of others) if (!kept.includes(other)) other.close();
  mark();
}

/** Notes `layer` as closed (or gone with its component). */
export function released(layer: AnchoredLayer): void {
  if (!open.includes(layer)) return;
  open = open.filter((other) => other !== layer);
  mark();
}
