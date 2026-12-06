/**
 * What a mini player shares with the page it floats over, when the two are not one component: the
 * Song Library's mini player is mounted once by its layout (LibraryListenBar), so that it stays on
 * screen from page to page, while each page keeps the room for it at the end of its own content
 * (MiniPlayerRoom) and may give it buttons of its own for the song (`offerActions`).
 */
import { untrack, type Snippet } from 'svelte';
import { fly, slide, type TransitionConfig } from 'svelte/transition';

/** How long the player takes to leave: as long as it takes to rise (mini-player-rise). */
const LEAVE_MS = 200;
/** Its easing, the mirror of the rise's ease-out: slow to start, quick at the end. */
const easeIn = (t: number) => t * t * t;

/** A page's buttons for the song, given the listen's key; one entry for each page that offers. */
interface Offer {
  readonly actions: Snippet<[string]>;
}

class MiniPlayerParts {
  /** How tall the mini player is, measured, for the room the page leaves under its content. */
  height = $state(0);
  #offers = $state.raw<readonly Offer[]>([]);

  /** The buttons of the page that offered last, while it is mounted; null for none. */
  get actions(): Snippet<[string]> | null {
    return this.#offers.at(-1)?.actions ?? null;
  }

  /**
   * Gives the mini player `actions()`, its buttons for the song, while the calling component is
   * mounted. Called while a component is set up.
   */
  offerActions(actions: () => Snippet<[string]>): void {
    $effect(() => {
      const offer: Offer = { actions: actions() };
      untrack(() => (this.#offers = [...this.#offers, offer]));
      return () => {
        this.#offers = this.#offers.filter((one) => one !== offer);
      };
    });
  }
}

export const miniPlayerParts = new MiniPlayerParts();

/**
 * The player's leaving, the mirror of its rise: down and out, and the room it kept under the page
 * closing with it, so that the end of the page glides back rather than jumps. At once with less
 * motion asked for, or where the page cannot animate (the test DOM has no Web Animations).
 */
export function miniPlayerLeave(node: HTMLElement, part: 'bar' | 'room'): TransitionConfig {
  if (
    typeof node.animate !== 'function' ||
    globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  )
    return { duration: 0 };
  return part === 'bar'
    ? fly(node, { y: '0.5rem', duration: LEAVE_MS, easing: easeIn })
    : slide(node, { duration: LEAVE_MS, easing: easeIn });
}
