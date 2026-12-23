import type { Attachment } from 'svelte/attachments';
import { prefersReducedMotion } from '$lib/utils/reducedMotion';

/**
 * Keeps the field being typed in where it can be seen on a phone: once the on-screen keyboard is up,
 * the field is scrolled to the top part of the screen. The App lets the keyboard cover the page
 * (AppInit's virtualKeyboard.overlaysContent), so the browser neither shortens the page nor scrolls
 * the field clear of it by itself; where the browser has no such keyboard API (Safari), the visible
 * part of the page shrinks instead and is measured the same way.
 *
 * The page is given room under its content as tall as the keyboard (`onKeyboard`), so that a field
 * near its end can still be scrolled up. A field inside something held in place (a fixed sheet, a
 * sticky bar) is not scrolled: the page under it would move for nothing. A field focused with no
 * on-screen keyboard coming up (a mouse, a hardware keyboard) is left where it is.
 */

/** The fields a keyboard types into. */
const FIELD =
  'input:not([type=checkbox],[type=radio],[type=range],[type=button],[type=submit],[type=reset],[type=file],[type=color],[type=image],[type=hidden]), textarea, [contenteditable]:not([contenteditable=false])';
/** How long a focused field waits for the keyboard to come up, in milliseconds. */
const KEYBOARD_WAIT_MS = 1000;

type VirtualKeyboard = EventTarget & {
  overlaysContent: boolean;
  readonly boundingRect: DOMRect;
};

export function virtualKeyboard(): VirtualKeyboard | undefined {
  return (navigator as Navigator & { virtualKeyboard?: VirtualKeyboard }).virtualKeyboard;
}

/** How tall the on-screen keyboard is now, in pixels: 0 while it is down. */
export function keyboardHeight(): number {
  const keyboard = virtualKeyboard();
  if (keyboard?.overlaysContent) return Math.round(keyboard.boundingRect.height);
  const view = window.visualViewport;
  return view === null ? 0 : Math.max(0, Math.round(window.innerHeight - view.height));
}

/** Whether something between the field and the page is fixed or sticky. */
function heldInPlace(field: Element, page: Element): boolean {
  for (let at = field.parentElement; at !== null && at !== page; at = at.parentElement) {
    const { position } = getComputedStyle(at);
    if (position === 'fixed' || position === 'sticky') return true;
  }
  return false;
}

export function fieldsInSight(onKeyboard: (height: number) => void): Attachment<HTMLElement> {
  return (page) => {
    const keyboard = virtualKeyboard();
    const view = window.visualViewport;
    /** Stops waiting for the keyboard for the field focused last, if it still waits. */
    let stopWaiting: (() => void) | null = null;

    const measure = () => onKeyboard(keyboardHeight());

    /** Scrolls the field up once the room under the page is laid out. */
    function bringUp(field: HTMLElement) {
      measure();
      requestAnimationFrame(() => {
        if (document.activeElement !== field) return;
        // without motion (the OS's reduce-motion setting) the page jumps there instead
        field.scrollIntoView({
          block: 'start',
          behavior: prefersReducedMotion() ? 'auto' : 'smooth',
        });
      });
    }

    function focused(event: FocusEvent) {
      const field = event.target;
      if (!(field instanceof HTMLElement) || !field.matches(FIELD)) return;
      if (field.matches(':disabled, [readonly]') || heldInPlace(field, page)) return;
      if (!window.matchMedia('(pointer: coarse)').matches) return;
      stopWaiting?.();
      // From one field to the next, the keyboard is already up.
      if (keyboardHeight() > 0) {
        bringUp(field);
        return;
      }
      const shown = () => {
        if (keyboardHeight() === 0) return;
        stop();
        bringUp(field);
      };
      const timer = setTimeout(() => stop(), KEYBOARD_WAIT_MS);
      function stop() {
        clearTimeout(timer);
        keyboard?.removeEventListener('geometrychange', shown);
        view?.removeEventListener('resize', shown);
        stopWaiting = null;
      }
      keyboard?.addEventListener('geometrychange', shown);
      view?.addEventListener('resize', shown);
      stopWaiting = stop;
    }

    keyboard?.addEventListener('geometrychange', measure);
    view?.addEventListener('resize', measure);
    page.addEventListener('focusin', focused);
    return () => {
      stopWaiting?.();
      keyboard?.removeEventListener('geometrychange', measure);
      view?.removeEventListener('resize', measure);
      page.removeEventListener('focusin', focused);
    };
  };
}
