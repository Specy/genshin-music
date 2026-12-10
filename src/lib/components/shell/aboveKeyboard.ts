import type { Attachment } from 'svelte/attachments';
import { keyboardHeight, virtualKeyboard } from './fieldsInSight';

/** Room kept between what is typed into and the on-screen keyboard's top, in pixels. */
const MARGIN = 12;

/** The nearest box around `field` that scrolls its content. */
function scrollingParent(field: HTMLElement): HTMLElement | null {
  for (let at = field.parentElement; at !== null; at = at.parentElement) {
    const { overflowY } = getComputedStyle(at);
    if (overflowY === 'auto' || overflowY === 'scroll') return at;
  }
  return null;
}

/**
 * Keeps a field typed into inside a panel that scrolls (a song's or a folder's new name, in the
 * Songs panel) above a phone's on-screen keyboard, so that what is written can be seen (user,
 * 2026-12-10). The App lets the keyboard cover the page (AppInit's virtualKeyboard.overlaysContent),
 * so nothing moves the field clear of it by itself; the pages' own fields have fieldsInSight, which
 * leaves a field in a panel held in place alone. Once the keyboard is up, the panel is scrolled until
 * the field's row (the closest `keep`, else the field) ends MARGIN above the keyboard; where the panel
 * has too little left to scroll (a row near its end), room is added under its content for as long as
 * the keyboard is up. A field typed into with no on-screen keyboard (a mouse, a hardware keyboard)
 * is left where it is.
 */
export function aboveKeyboard(keep?: string): Attachment<HTMLElement> {
  return (field) => {
    const keyboard = virtualKeyboard();
    const view = window.visualViewport;
    let scroller: HTMLElement | null = null;
    /** The panel's padding under its content as written before room was added, and the room. */
    let padding: string | null = null;
    let added = 0;

    function giveBack() {
      if (scroller !== null && padding !== null) scroller.style.paddingBottom = padding;
      padding = null;
      added = 0;
    }

    function bringUp() {
      if (document.activeElement !== field) return;
      const height = keyboardHeight();
      if (height === 0) {
        giveBack();
        return;
      }
      scroller ??= scrollingParent(field);
      if (scroller === null) return;
      const target = (keep === undefined ? null : field.closest(keep)) ?? field;
      const seen = Math.min(window.innerHeight - height, scroller.getBoundingClientRect().bottom);
      const below = target.getBoundingClientRect().bottom - (seen - MARGIN);
      if (below <= 0) return;
      const left = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
      if (left < below) {
        if (padding === null) padding = scroller.style.paddingBottom;
        const base = parseFloat(getComputedStyle(scroller).paddingBottom) - added || 0;
        added += Math.ceil(below - left);
        scroller.style.paddingBottom = `${base + added}px`;
      }
      // To where it ends up, measured from where it is now: the keyboard comes up over several
      // frames, each one measured, and a scroll by so much more on each would go past it.
      const smooth = !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      scroller.scrollTo({ top: scroller.scrollTop + below, behavior: smooth ? 'smooth' : 'auto' });
    }

    /** Once the layout has taken a change of the keyboard in: it comes up, grows, goes down. */
    const changed = () => requestAnimationFrame(bringUp);

    function focused() {
      if (!window.matchMedia?.('(pointer: coarse)').matches) return;
      keyboard?.addEventListener('geometrychange', changed);
      view?.addEventListener('resize', changed);
      // From one field to the next, the keyboard is already up.
      if (keyboardHeight() > 0) changed();
    }

    function blurred() {
      keyboard?.removeEventListener('geometrychange', changed);
      view?.removeEventListener('resize', changed);
      giveBack();
    }

    field.addEventListener('focus', focused);
    field.addEventListener('blur', blurred);
    // Focused as it was drawn (a song's name to rename), before this was attached.
    if (document.activeElement === field) focused();
    return () => {
      field.removeEventListener('focus', focused);
      field.removeEventListener('blur', blurred);
      blurred();
    };
  };
}
