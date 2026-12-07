import type { Attachment } from 'svelte/attachments';

export interface LongPressOptions {
  /** Whether a press may start now. */
  readonly enabled: () => boolean;
  /** Called with the `data-song-id` of the row held down, once it has been held long enough. */
  readonly onLongPress: (id: string) => void;
  /** How long the press is held, in milliseconds. */
  readonly delay?: number;
  /** How far the pointer may move, in pixels, before the press stops counting. */
  readonly slop?: number;
}

/** Controls that keep their own press: a long press never starts on them (except the song title). */
const OWN_PRESS = 'button:not(.song-row-title), a, input, select, textarea';
/** How long after a long press is released its click may still arrive, in milliseconds. */
const CLICK_WINDOW = 1000;

/**
 * A long press on a song row, by delegation from the element it is attached to: a primary press,
 * by touch, pen or mouse, held about half a second on an element inside `[data-song-id]` that is
 * not a control of its own. Lifting the pointer, leaving the row, scrolling or moving more than
 * `slop` pixels cancels it. Once it fires, the click its release would make is swallowed, so that
 * the release neither opens the song nor presses what has appeared under the pointer since; for
 * touch and pen, the context menu the same press raises is prevented too. A mouse's right click
 * is left alone. Scrolling by touch still works: nothing here cancels a touch event.
 */
export function longPress(options: LongPressOptions): Attachment<HTMLElement> {
  const delay = options.delay ?? 500;
  const slop = options.slop ?? 10;
  return (root) => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let press: {
      readonly id: string;
      readonly x: number;
      readonly y: number;
      readonly pointerId: number;
      readonly touch: boolean;
      readonly row: Element;
    } | null = null;
    // A touch or pen press that fired, whose context menu is still to come.
    let firedTouch = false;
    let swallowing = false;
    let swallowTimer: ReturnType<typeof setTimeout> | null = null;

    function swallowClick(event: MouseEvent) {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      stopSwallowing();
    }

    function stopSwallowing() {
      if (swallowTimer !== null) clearTimeout(swallowTimer);
      swallowTimer = null;
      if (!swallowing) return;
      swallowing = false;
      window.removeEventListener('click', swallowClick, true);
    }

    function cancel() {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      if (press !== null) press.row.removeEventListener('pointerleave', cancel);
      press = null;
      document.removeEventListener('scroll', cancel, true);
    }

    function fire() {
      timer = null;
      const fired = press;
      cancel();
      if (fired === null || !options.enabled()) return;
      firedTouch = fired.touch;
      swallowing = true;
      window.addEventListener('click', swallowClick, true);
      options.onLongPress(fired.id);
    }

    // Dropped at the next press anywhere: a click after that is the person's own.
    function anyDown() {
      stopSwallowing();
      firedTouch = false;
    }

    function down(event: PointerEvent) {
      cancel();
      if (!event.isPrimary || event.button !== 0 || !options.enabled()) return;
      const target = event.target;
      if (!(target instanceof Element) || target.closest(OWN_PRESS) !== null) return;
      const row = target.closest('[data-song-id]');
      const id = row?.getAttribute('data-song-id');
      if (row === null || row === undefined || !root.contains(row) || !id) return;
      press = {
        id,
        x: event.clientX,
        y: event.clientY,
        pointerId: event.pointerId,
        touch: event.pointerType !== 'mouse',
        row,
      };
      row.addEventListener('pointerleave', cancel);
      document.addEventListener('scroll', cancel, true);
      timer = setTimeout(fire, delay);
    }

    function move(event: PointerEvent) {
      if (press === null || event.pointerId !== press.pointerId) return;
      if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > slop) cancel();
    }

    function up(event: PointerEvent) {
      if (press !== null && event.pointerId === press.pointerId) cancel();
      // The release of a press that fired: its click, if it makes one, arrives about now.
      if (swallowing && swallowTimer === null)
        swallowTimer = setTimeout(stopSwallowing, CLICK_WINDOW);
    }

    function contextMenu(event: MouseEvent) {
      if ((press !== null && press.touch) || firedTouch) event.preventDefault();
    }

    window.addEventListener('pointerdown', anyDown, true);
    root.addEventListener('pointerdown', down);
    root.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
    root.addEventListener('contextmenu', contextMenu);
    return () => {
      cancel();
      stopSwallowing();
      window.removeEventListener('pointerdown', anyDown, true);
      root.removeEventListener('pointerdown', down);
      root.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
      root.removeEventListener('contextmenu', contextMenu);
    };
  };
}
