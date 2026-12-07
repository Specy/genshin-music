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
// A page whose content is read after it opens (a song's page, swapping its placeholder for the
// song) is still opening when that content arrives a moment later: blocks that arrive this soon,
// before the person has pressed or typed anything, open too.
const SETTLING_MS = 1500;

/**
 * The drawn boxes among `parent`'s children. Look through `display: contents` and wrappers
 * around a reading veil so the veil stays visible. Track each wrapper for content that arrives later.
 */
function drawnChildren(parent: Element, levels: Set<Node>): HTMLElement[] {
  levels.add(parent);
  return [...parent.children].flatMap((child) => drawn(child, levels));
}

function drawn(element: Element, levels: Set<Node>): HTMLElement[] {
  if (!(element instanceof HTMLElement)) return [];
  const style = getComputedStyle(element);
  if (style.display === 'none' || style.position === 'fixed') return [];
  if (style.display === 'contents' || element.matches('.reading-veil, :has(.reading-veil)')) {
    return drawnChildren(element, levels);
  }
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

function play(blocks: readonly HTMLElement[]) {
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  let turn = 0;
  for (const block of blocks) {
    // No Web Animations (the test environment): the page is simply there.
    if (typeof block.animate !== 'function' || animating(block)) continue;
    // Below the window, a block is not seen opening (a long changelog has dozens of them).
    if (block.getBoundingClientRect().top > window.innerHeight) continue;
    block.animate(still ? FADE : RISE, {
      duration: still ? FADE_MS : DURATION_MS,
      delay: still ? 0 : Math.min(turn, LAST_TURN) * STAGGER_MS,
      easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)',
      fill: 'backwards',
    });
    turn += 1;
  }
}

export function openPage(root: HTMLElement): () => void {
  const levels = new Set<Node>();
  play(blocksOf(drawnChildren(root, levels), levels));

  const observer = new MutationObserver((records) => {
    const arrived = records
      .filter((record) => levels.has(record.target))
      .flatMap((record) => [...record.addedNodes])
      .flatMap((node) => (node instanceof Element ? drawn(node, levels) : []));
    play(blocksOf(arrived, levels));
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
