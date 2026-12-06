export type TooltipPosition = 'top' | 'bottom' | 'left' | 'right';

export function hasTooltip(text?: string | boolean): string {
  return text ? 'has-tooltip' : '';
}

/** Class on the page's root while tooltips are warm: one has shown and the pointer is still among
 *  the elements that have one, or left them a moment ago. A warm tooltip shows at once. */
const TOOLTIPS_WARM = 'tooltips-warm';
/** How long the pointer rests on an element before its tooltip shows; matches the CSS's delay. */
const SHOW_DELAY_MS = 500;
/** How long tooltips stay warm once the pointer has left every element that has one. */
const WARM_FOR_MS = 500;

let warming = false;

/**
 * Lets the tooltips of nearby elements show at once: after one tooltip has shown, moving the mouse
 * onto another element with a tooltip shows its tooltip with no wait, until the mouse has been off
 * all of them for WARM_FOR_MS. One listener for the whole page, added by the first Tooltip; the
 * tooltips themselves stay plain CSS (Tooltip.svelte), which reads the class this sets.
 */
export function warmTooltips(): void {
  if (warming || typeof document === 'undefined') return;
  warming = true;
  const root = document.documentElement;
  let current: Element | null = null;
  let showTimer: ReturnType<typeof setTimeout> | undefined;
  let coolTimer: ReturnType<typeof setTimeout> | undefined;

  function enter(host: Element | null) {
    if (host === current) return;
    current = host;
    clearTimeout(showTimer);
    if (host === null) {
      if (root.classList.contains(TOOLTIPS_WARM) && coolTimer === undefined) {
        coolTimer = setTimeout(() => {
          coolTimer = undefined;
          root.classList.remove(TOOLTIPS_WARM);
        }, WARM_FOR_MS);
      }
      return;
    }
    clearTimeout(coolTimer);
    coolTimer = undefined;
    if (!root.classList.contains(TOOLTIPS_WARM)) {
      showTimer = setTimeout(() => root.classList.add(TOOLTIPS_WARM), SHOW_DELAY_MS);
    }
  }

  // A mouse only: a finger shows a tooltip while it presses (Tooltip.svelte), with its own wait.
  document.addEventListener(
    'pointerover',
    (e) => {
      if (e.pointerType !== 'mouse') return;
      enter(e.target instanceof Element ? e.target.closest('.has-tooltip') : null);
    },
    { passive: true }
  );
  // Out of the window: no pointerover follows.
  document.addEventListener(
    'pointerout',
    (e) => {
      if (e.pointerType === 'mouse' && e.relatedTarget === null) enter(null);
    },
    { passive: true }
  );
}
