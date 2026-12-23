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

/**
 * Where a bar of the page docked on the window's bottom edge is (StickyActionBar), for the mini
 * player to stand on it, as wide as it: its left edge and width in the window's pixels, and its
 * height.
 */
export interface PlayerDock {
  readonly left: number;
  readonly width: number;
  readonly height: number;
}

/** A page's buttons for the song, given the listen's key; one entry for each page that offers. */
interface Offer {
  readonly actions: Snippet<[string]>;
}

class MiniPlayerParts {
  /**
   * How tall the mini player is, measured, for the room the page leaves under its content and for a
   * bar of the page it stands on (StickyActionBar); 0 while there is none.
   */
  height = $state(0);
  /** The bar of the page the mini player stands on; null where the page has none. */
  dock = $state.raw<PlayerDock | null>(null);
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
 * The style of a tooltip over one of the mini player's end buttons (its cross, and the buttons a
 * page gives it): flush with the button's right edge, so that it grows to the left, over the bar,
 * and stays on the screen beside the player's right end; as wide as its words up to the tooltip's
 * cap, wrapped past it; its arrow under the button's middle (`--mini-player-button` wide).
 */
export const MINI_PLAYER_TOOLTIP =
  'right:0;width:max-content;--tooltip-arrow-left:calc(100% - var(--mini-player-button, 2.75rem) / 2 - 7px)';

/**
 * The player's leaving, the mirror of its rise: down into the edge it stands on, and the room it kept under the page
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
    ? fly(node, { y: '100%', opacity: 1, duration: LEAVE_MS, easing: easeIn })
    : slide(node, { duration: LEAVE_MS, easing: easeIn });
}

/** One end of a mini player's section. */
export type SectionEdge = 'from' | 'to';

/**
 * The part of the song a page plays (its "section", as the Player calls it), drawn on the mini
 * player's bar with a handle at each end to drag: the Sheet Visualizer's. The page keeps where it
 * is and puts each end on a frame's start; the bar only says where a handle was dragged to.
 */
export interface MiniPlayerSection {
  /** The listen it is of (ListenRequest.key): drawn only while that one is in the player. */
  readonly key: string;
  /** Where the section begins, in seconds of the song. */
  readonly fromS: number;
  /** Where it ends, in seconds of the song; null at the song's end. */
  readonly toS: number | null;
  /** A handle dragged to `seconds`; `done` once it is let go. */
  readonly move: (edge: SectionEdge, seconds: number, done: boolean) => void;
  /** A handle moved by its arrow keys, one frame later (1) or earlier (-1). */
  readonly step: (edge: SectionEdge, direction: 1 | -1) => void;
}
