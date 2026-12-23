/**
 * Screens (ADR-0022): the SvelteKit route id made into an event word with no part of the address,
 * the screen shown now (which every event carries), and the `screen.view` / `screen.leave` pair
 * around each stretch of a screen being visible.
 */
import type { EventName } from './catalog';
import type { EventExtra } from './sink';

/** The Collector's shape of a word (EVENT_WORD_PATTERN in @specy/specy-client/events) and its bound. */
const WORD = /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/;
const WORD_MAX = 48;

/** The screen of a route that matched nothing (route id null): SvelteKit's "page not found". */
export const NOT_FOUND_SCREEN = 'not-found';
/** The screen of a route whose word would not fit the Collector's shape; never expected. */
export const OTHER_SCREEN = 'other';

/**
 * Routes counted as one screen, whatever comes after: each blog post is its own static route, and
 * which post is read belongs in an event's detail, not in the screen.
 */
const ONE_SCREEN_BELOW: readonly (readonly [prefix: string, screen: string])[] = [
  ['/blog/posts/', 'blog.post'],
];

/**
 * The screen of a SvelteKit route id: its static segments joined by ".", a matched parameter
 * (`[library=library]`) by its matcher's name, other parameters and layout groups left out, and
 * `home` for the root. `/[library=library]/song/[id]/[[slug]]` → `library.song`,
 * `/[account=account]/published` → `account.published`, `/vsrg-composer` → `vsrg-composer`,
 * `/blog/posts/how-to-use-player` → `blog.post`.
 */
export function screenOf(routeId: string | null | undefined): string {
  if (routeId === null || routeId === undefined) return NOT_FOUND_SCREEN;
  for (const [prefix, screen] of ONE_SCREEN_BELOW) if (routeId.startsWith(prefix)) return screen;
  const words: string[] = [];
  for (const segment of routeId.split('/')) {
    if (segment === '' || /^\(.*\)$/.test(segment)) continue;
    const matched = /^\[([a-z0-9_]+)=([a-z0-9_]+)\]$/i.exec(segment);
    if (matched) words.push(matched[2].toLowerCase());
    else if (!segment.includes('[')) words.push(segment.toLowerCase());
  }
  const screen = words.length === 0 ? 'home' : words.join('.');
  return screen.length <= WORD_MAX && WORD.test(screen) ? screen : OTHER_SCREEN;
}

let shown: string | null = null;

/** The screen shown now, or null before the first navigation: what the Collector's client reads for each event. */
export function currentScreen(): string | null {
  return shown;
}

/** Makes `screen` the one currentScreen() gives: the App's own ScreenFollower (./start.ts) publishes to it. */
export function setCurrentScreen(screen: string | null): void {
  shown = screen;
}

type Emit = (name: EventName, extra?: EventExtra) => void;

/**
 * Emits `screen.view` when a screen is shown and `screen.leave` (with the ms it was visible) when it
 * is left, by a navigation to another path or by the page hiding. Time hidden is never counted: a
 * page hiding ends the stretch, and its showing again starts another (`screen.view` with value 1).
 * A navigation that keeps the path (a search or filter written into the address) is the same screen.
 */
export class ScreenFollower {
  #emit: Emit;
  #now: () => number;
  #publish: (screen: string | null) => void;
  #screen: string | null = null;
  #path: string | null = null;
  #visibleSince: number | null = null;
  #leftByHiding = false;

  /** `publish` is told each screen as it is shown (setCurrentScreen for the App's own). */
  constructor(
    emit: Emit,
    now: () => number = () => performance.now(),
    publish: (screen: string | null) => void = () => {}
  ) {
    this.#emit = emit;
    this.#now = now;
    this.#publish = publish;
  }

  /** After a navigation (not a shallow one) to `routeId` at `path`; `visible` says whether the page is shown. */
  navigated(routeId: string | null, path: string, visible: boolean): void {
    if (path === this.#path) return;
    const now = this.#now();
    this.#leave(now, false);
    const screen = screenOf(routeId);
    this.#screen = screen;
    this.#path = path;
    this.#leftByHiding = false;
    this.#visibleSince = visible ? now : null;
    this.#publish(screen);
    this.#emit('screen.view', { detail: screen });
  }

  /** The page is hidden or closing. */
  hidden(): void {
    if (this.#leftByHiding) return;
    this.#leave(this.#now(), true);
    this.#leftByHiding = this.#screen !== null;
    this.#visibleSince = null;
  }

  /** The page is shown again. */
  shown(): void {
    if (this.#screen === null || this.#visibleSince !== null) return;
    this.#visibleSince = this.#now();
    if (!this.#leftByHiding) return;
    this.#leftByHiding = false;
    this.#emit('screen.view', { detail: this.#screen, value: 1 });
  }

  /** Forgets the screen, as the App's shell goes. */
  reset(): void {
    this.#screen = null;
    this.#publish(null);
    this.#path = null;
    this.#visibleSince = null;
    this.#leftByHiding = false;
  }

  #leave(now: number, byHiding: boolean): void {
    if (this.#screen === null || this.#leftByHiding) return;
    const visibleMs = this.#visibleSince === null ? 0 : Math.round(now - this.#visibleSince);
    this.#emit('screen.leave', {
      detail: this.#screen,
      value: visibleMs,
      ...(byHiding && { value2: 1 }),
    });
  }
}
