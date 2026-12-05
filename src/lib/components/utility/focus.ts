/**
 * How the App's dialogs hold focus while open and give it back as they close: AsyncPrompt's
 * questions, and the dialogs with a body of their own that the App's dialog frame holds modal
 * (src/lib/components/shell/DialogFrame.svelte).
 */

/**
 * Gives focus back, as a dialog ends, to what had it before (`to`), unless the person or another
 * dialog moved it since: it is still on the page's body, or in `dialog`.
 */
export function giveFocusBack(to: Element | null, dialog: HTMLElement | undefined): void {
  const now = document.activeElement;
  const stillHere = now === null || now === document.body || dialog?.contains(now) === true;
  if (!stillHere) return;
  if (to instanceof HTMLElement && to !== document.body && to.isConnected) to.focus();
  else if (now instanceof HTMLElement) now.blur();
}

const TAB_STOPS =
  'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

/** The elements in `within` that Tab reaches, in order: those shown, and not disabled. */
function tabStops(within: HTMLElement): HTMLElement[] {
  return [...within.querySelectorAll<HTMLElement>(TAB_STOPS)].filter(
    // A browser without checkVisibility (and jsdom) takes each as shown.
    (element) => element.checkVisibility?.() ?? true
  );
}

/**
 * Keeps Tab inside `within`, a modal dialog: from its last stop Tab goes to its first, from its
 * first Shift+Tab goes to its last, and from the dialog itself to one of them.
 */
export function keepTabInside(event: KeyboardEvent, within: HTMLElement): void {
  if (event.key !== 'Tab') return;
  const stops = tabStops(within);
  const first = stops.at(0);
  const last = stops.at(-1);
  if (first === undefined || last === undefined) {
    event.preventDefault();
    return;
  }
  const at = stops.findIndex((stop) => stop === document.activeElement);
  const wraps = event.shiftKey ? at <= 0 : at === -1 || at === stops.length - 1;
  if (!wraps) return;
  event.preventDefault();
  (event.shiftKey ? last : first).focus();
}
