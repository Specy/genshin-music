import type { Attachment } from 'svelte/attachments';

/**
 * Keeps scrolling inside `node` from scrolling the page under it: a wheel turned or a finger
 * dragged over it scrolls the box under the pointer that can still move that way, and nothing
 * otherwise. For a fixed layer over a page that scrolls, such as the rail and its panels, where the
 * browser would hand the scroll to the page (scroll chaining). `overscroll-behavior` alone does
 * not stop it where the box under the pointer has nothing to scroll.
 */
export const containScroll: Attachment<HTMLElement> = (node) => {
  let lastX = 0;
  let lastY = 0;

  function onWheel(event: WheelEvent) {
    if (event.ctrlKey) return; // pinch zoom on a trackpad
    if (!canScroll(event.target, node, event.deltaX, event.deltaY)) event.preventDefault();
  }

  function onTouchStart(event: TouchEvent) {
    if (event.touches.length !== 1) return;
    lastX = event.touches[0].clientX;
    lastY = event.touches[0].clientY;
  }

  function onTouchMove(event: TouchEvent) {
    if (event.touches.length !== 1 || !event.cancelable) return;
    const touch = event.touches[0];
    // The content moves with the finger, so it scrolls the other way.
    const dx = lastX - touch.clientX;
    const dy = lastY - touch.clientY;
    lastX = touch.clientX;
    lastY = touch.clientY;
    if (!canScroll(event.target, node, dx, dy)) event.preventDefault();
  }

  node.addEventListener('wheel', onWheel, { passive: false });
  node.addEventListener('touchstart', onTouchStart, { passive: true });
  node.addEventListener('touchmove', onTouchMove, { passive: false });
  return () => {
    node.removeEventListener('wheel', onWheel);
    node.removeEventListener('touchstart', onTouchStart);
    node.removeEventListener('touchmove', onTouchMove);
  };
};

/** Whether a box from `target` up to `root` can still scroll by (dx, dy), along the larger of the two. */
function canScroll(target: EventTarget | null, root: HTMLElement, dx: number, dy: number): boolean {
  const vertical = Math.abs(dy) >= Math.abs(dx);
  const delta = vertical ? dy : dx;
  if (delta === 0) return true;
  let element = target instanceof Element ? target : null;
  while (element !== null) {
    if (element instanceof HTMLElement && scrollsBy(element, vertical, delta)) return true;
    if (element === root) break;
    element = element.parentElement;
  }
  return false;
}

function scrollsBy(element: HTMLElement, vertical: boolean, delta: number): boolean {
  const overflow = getComputedStyle(element)[vertical ? 'overflowY' : 'overflowX'];
  if (overflow !== 'auto' && overflow !== 'scroll') return false;
  const position = vertical ? element.scrollTop : element.scrollLeft;
  const room = vertical
    ? element.scrollHeight - element.clientHeight
    : element.scrollWidth - element.clientWidth;
  if (room <= 1) return false;
  return delta < 0 ? position > 0 : position < room - 1;
}
