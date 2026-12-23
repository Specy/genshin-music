import { on } from 'svelte/events';

/**
 * THE PAGE OPENING: when a page opens, its top-level blocks rise 0.5rem and fade in, each a moment
 * after the one before, the whole of it under half a second. DefaultPage plays it on an in-app
 * arrival, and MusicOnly when a whole page arrives behind the music switch, after the route's
 * placeholder. Home has none: it appears at once. Used as an attachment: `{@attach openPage}` on the element whose
 * children are the page.
 *
 * Web Animations and not a CSS class:
 *   - it plays when the page opens and at no other time, so a block a list re-renders later, or a
 *     line that appears when a filter is chosen, never plays it again;
 *   - the blocks are found from the drawn layout: a `display: contents` wrapper has no box to
 *     animate and its children are the blocks, a page component's lone root is not a block but
 *     holds them, and PageHeading's off-screen h1 is not drawn at all;
 *   - the keyframes are concrete values (Chrome draws a composited animation whose keyframes read a
 *     var() at the var's fallback at its edges).
 *
 * `fill: 'backwards'` and nothing more: a block waiting for its turn is held at the first frame, and
 * once it has played it keeps no transform, which would make it the containing block of its fixed
 * descendants. A block that is already animating is left to its own animation.
 *
 * A cold load does not play it: the page is drawn from its prerendered HTML before any script runs,
 * and a block cannot be held back once it has been seen (DefaultPage fades its column instead).
 */

const RISE: Keyframe[] = [
  { opacity: 0, transform: 'translateY(0.5rem)' },
  { opacity: 1, transform: 'none' },
];
// With reduced motion, a short fade and no travel.
const FADE: Keyframe[] = [{ opacity: 0 }, { opacity: 1 }];
const DURATION_MS = 300;
const FADE_MS = 150;
const STAGGER_MS = 45;
// The fifth block and every one after it start together, so a long page still opens in 0.48s.
const LAST_TURN = 4;
// A page whose content is read after it opens is still opening when that content arrives a moment
// later: blocks that arrive this soon, before the person has pressed or typed anything, open too.
// Content that replaces a placeholder which has opened (a song's page, swapping its placeholder for
// the song) does not open a second time: it takes the placeholder's opening up where it is, and
// once that is over it is simply there.
const SETTLING_MS = 1500;

/**
 * The drawn boxes among `parent`'s children. Look through `display: contents` and wrappers
 * around a reading veil so the veil stays visible. Track each wrapper for content that arrives later.
 */
function drawnChildren(parent: Element, levels: Set<Node>): HTMLElement[] {
  levels.add(parent);
  return [...parent.children].flatMap((child) => drawn(child, levels));
}

/**
 * Whether `element` is a reading veil or holds one. Not `matches(':has(…)')`: Chrome before 105, Safari
 * before 15.4 and Firefox before 121 throw on `:has()` in a script. The error page is a DefaultPage too,
 * so it threw again as it opened, without end, and the tab stopped answering.
 */
function veiled(element: HTMLElement): boolean {
  return (
    element.classList.contains('reading-veil') || element.querySelector('.reading-veil') !== null
  );
}

function drawn(element: Element, levels: Set<Node>): HTMLElement[] {
  if (!(element instanceof HTMLElement)) return [];
  const style = getComputedStyle(element);
  if (style.display === 'none' || style.position === 'fixed') return [];
  if (style.display === 'contents' || veiled(element)) return drawnChildren(element, levels);
  const box = element.getBoundingClientRect();
  return box.width > 1 && box.height > 1 ? [element] : [];
}

/** Already animating: its own arrival, or this opening played from another root (MusicOnly's page
 * inside DefaultPage's column), and left to it. */
function animating(element: HTMLElement): boolean {
  return element.getAnimations?.().length > 0;
}

/** A page component's own root is one box that holds the page: its children are the blocks. */
function blocksOf(found: HTMLElement[], levels: Set<Node>): HTMLElement[] {
  let blocks = found;
  while (blocks.length === 1 && !animating(blocks[0])) {
    // Looked into on a copy: a lone box with nothing drawn inside stays a block, and a block is
    // not a level, or what is later drawn inside it would open a second time within it.
    const looked = new Set<Node>();
    const inner = drawnChildren(blocks[0], looked);
    if (inner.length === 0) break;
    for (const level of looked) levels.add(level);
    blocks = inner;
  }
  return blocks;
}

/** The blocks the opening has played, each with the moment its opening began (performance.now()). */
type Opened = Map<HTMLElement, number>;

/**
 * Opens `blocks` as one opening that began at `since`: now, for blocks that open on their own, or
 * the moment the blocks they replace began opening. A block then takes the opening up where it is,
 * and one whose turn is already over is simply there.
 */
function play(blocks: readonly HTMLElement[], opened: Opened, began?: number) {
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  const now = performance.now();
  const since = began ?? now;
  const elapsed = now - since;
  let turn = 0;
  for (const block of blocks) {
    // No Web Animations (the test environment): the page is simply there.
    if (typeof block.animate !== 'function' || animating(block)) continue;
    // Below the window, a block is not seen opening (a long changelog has dozens of them).
    if (block.getBoundingClientRect().top > window.innerHeight) continue;
    const duration = still ? FADE_MS : DURATION_MS;
    const delay = (still ? 0 : Math.min(turn, LAST_TURN) * STAGGER_MS) - elapsed;
    turn += 1;
    opened.set(block, since);
    if (delay + duration <= 0) continue;
    block.animate(still ? FADE : RISE, {
      duration,
      delay,
      easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)',
      fill: 'backwards',
    });
  }
}

/**
 * The earliest moment an opened block among `removed`, or inside one, began opening, or null when
 * none of them had opened. The blocks found are forgotten: they are no longer on the page.
 */
function replacedSince(removed: readonly Node[], opened: Opened): number | null {
  let since: number | null = null;
  for (const [block, at] of opened) {
    if (!removed.some((node) => node === block || node.contains(block))) continue;
    since = Math.min(since ?? at, at);
    opened.delete(block);
  }
  return since;
}

export function openPage(root: HTMLElement): () => void {
  const levels = new Set<Node>();
  const opened: Opened = new Map();
  play(blocksOf(drawnChildren(root, levels), levels), opened);
  // Once a block that opened is taken away (a placeholder giving way to what it stood for), what
  // arrives after it takes the opening up where it is, rather than opening a second time.
  let replaced: number | null = null;

  const observer = new MutationObserver((records) => {
    const changes = records.filter((record) => levels.has(record.target));
    const removed = replacedSince(
      changes.flatMap((record) => [...record.removedNodes]),
      opened
    );
    if (removed !== null) replaced = Math.min(replaced ?? removed, removed);
    const arrived = changes
      .flatMap((record) => [...record.addedNodes])
      .flatMap((node) => (node instanceof Element ? drawn(node, levels) : []));
    play(blocksOf(arrived, levels), opened, replaced ?? undefined);
  });
  observer.observe(root, { childList: true, subtree: true });
  const settled = () => observer.disconnect();
  const timer = setTimeout(settled, SETTLING_MS);
  const offPointer = on(window, 'pointerdown', settled, { capture: true });
  const offKey = on(window, 'keydown', settled, { capture: true });
  return () => {
    clearTimeout(timer);
    settled();
    offPointer();
    offKey();
  };
}
