/**
 * Surfaces and tabs (ADR-0022): what opens over a page and the tabs inside one, counted for every
 * page alike from the shared code that draws them (closesOnBack.svelte.ts, MenuPanelWrapper). A
 * caller names its surface; this file emits `surface.open`, `surface.close` and `surface.tab`
 * (their numbers are said in ./catalog/ui.ts).
 */
import type { EventName } from './catalog';
import { emit as emitEvent } from './index';
import type { EventExtra } from './sink';

/**
 * A surface's name: an event word `<screen-or-area>.<thing>`, such as `composer.layer-settings`,
 * `player.song-menu`, `library.filters`. Always written in code, never made of what a person typed.
 */
export type SurfaceName = `${string}.${string}`;

/**
 * How a surface closed, sent as `value2` of `surface.close` (./catalog/ui.ts says the same):
 * - `back`: Back took its entry off (the button, a phone's back gesture);
 * - `button`: the App's own close call: its close button, a choice in it, "Done", or the page
 *   closing it in code; what nothing else is said of;
 * - `escape`: the Escape key;
 * - `backdrop`: a press beside it;
 * - `replaced`: something else opened as it closed, by the same press (a menu's row that opens a
 *   dialog);
 * - `page`: it closed with its page, as another page was gone to.
 */
export type CloseHow = 'back' | 'button' | 'escape' | 'backdrop' | 'replaced' | 'page';

/** The number of each way of closing, in `surface.close`'s `value2`. Never renumber one. */
export const CLOSE_CODES: Readonly<Record<CloseHow, number>> = {
  back: 1,
  button: 2,
  escape: 3,
  backdrop: 4,
  replaced: 5,
  page: 6,
};

/** The Collector's shape of a word (EVENT_WORD_PATTERN in @specy/specy-client/events) and its bound. */
const WORD = /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/;
const WORD_MAX = 48;
/** The detail of a surface whose name would not fit the Collector's shape; never expected. */
export const OTHER_SURFACE = 'other';

/** How long a way of closing said by the caller (`closing`) holds for the close that follows it. */
const MARK_MS = 1000;
/** How close in time an opening is to a closing for the closing to count as replaced by it. */
const REPLACED_MS = 50;
/** How long a page change counts as under way, if its end is never heard. */
const LEAVING_MS = 3000;

type Emit = (name: EventName, extra?: EventExtra) => void;

let ids = 0;
/** The last surface to open, and when: what tells a closing that something replaced it. */
let lastOpen: { readonly id: number; readonly at: number } | null = null;
/** When the App started going to another page, or null when it is not. */
let leavingSince: number | null = null;

function clock(): number {
  return typeof performance === 'undefined' ? Date.now() : performance.now();
}

/**
 * The App starts (true) or ends (false) going to another page: what closes meanwhile closed with
 * its page. The root layout calls it on its navigation hooks, for a change of path only.
 */
export function pageChanging(changing: boolean): void {
  leavingSince = changing ? clock() : null;
}

/** Forgets what the last openings and page changes were; for the tests. */
export function resetSurfaces(): void {
  lastOpen = null;
  leavingSince = null;
}

/** `name` if it is a word the Collector takes, else OTHER_SURFACE. */
export function surfaceWord(name: string): string {
  return typeof name === 'string' && name.length <= WORD_MAX && WORD.test(name)
    ? name
    : OTHER_SURFACE;
}

/**
 * One surface's openings and closings: `opened()` as it opens, `closing(how)` just before the
 * caller closes it a way it knows (Escape, a press beside it, Back), `closed()` as it has closed.
 * `surface.close` carries the ms it was open and how it closed (CLOSE_CODES); a closing nothing
 * was said of is `button`, or `replaced` when another surface opened by the same press, which may
 * come just before or just after it: that one is sent a moment later, once the other could open.
 */
export class SurfaceWatch {
  readonly #detail: string;
  readonly #emit: Emit;
  readonly #now: () => number;
  readonly #id = (ids += 1);
  #openedAt: number | null = null;
  #mark: { readonly how: CloseHow; readonly at: number } | null = null;

  constructor(name: SurfaceName, emit: Emit = emitEvent, now: () => number = clock) {
    this.#detail = surfaceWord(name);
    this.#emit = emit;
    this.#now = now;
  }

  get isOpen(): boolean {
    return this.#openedAt !== null;
  }

  opened(): void {
    try {
      if (this.#openedAt !== null) return;
      const at = this.#now();
      this.#openedAt = at;
      this.#mark = null;
      lastOpen = { id: this.#id, at };
      this.#emit('surface.open', { detail: this.#detail });
    } catch {
      // Telemetry never breaks the App.
    }
  }

  /** Says how the close about to happen is made; it holds for a moment only. */
  closing(how: CloseHow): void {
    try {
      if (this.#openedAt !== null) this.#mark = { how, at: this.#now() };
    } catch {
      // Telemetry never breaks the App.
    }
  }

  closed(): void {
    try {
      const openedAt = this.#openedAt;
      if (openedAt === null) return;
      this.#openedAt = null;
      const at = this.#now();
      const mark = this.#mark !== null && at - this.#mark.at <= MARK_MS ? this.#mark.how : null;
      this.#mark = null;
      const send = (how: CloseHow) =>
        this.#emit('surface.close', {
          detail: this.#detail,
          value: Math.max(0, Math.round(at - openedAt)),
          value2: CLOSE_CODES[how],
        });
      if (leavingSince !== null && at - leavingSince <= LEAVING_MS) return send('page');
      if (mark !== null && mark !== 'button') return send(mark);
      if (this.#replacedSince(openedAt, at)) return send('replaced');
      // What opens by the same press may open just after this closed: looked at once it could.
      setTimeout(() => {
        try {
          send(this.#replacedSince(openedAt, at) ? 'replaced' : 'button');
        } catch {
          // Telemetry never breaks the App.
        }
      }, 0);
    } catch {
      // Telemetry never breaks the App.
    }
  }

  /** Whether another surface opened after this one did, and no earlier than a moment before `closedAt`. */
  #replacedSince(openedAt: number, closedAt: number): boolean {
    return (
      lastOpen !== null &&
      lastOpen.id !== this.#id &&
      lastOpen.at >= openedAt &&
      lastOpen.at >= closedAt - REPLACED_MS
    );
  }
}

/** A tab's name made a word: lower case, every other run of characters a dash ("No selection" → `no-selection`). */
export function tabWord(tab: string): string | null {
  const word = tab
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return word !== '' && WORD.test(word) ? word : null;
}

/**
 * Counts that the person chose (or opened on) the tab `tab` of `within` (a surface or a page's
 * area, such as `player.menu` or `library`): `surface.tab` with `<within>.<tab>`, or the tab's word
 * alone where both do not fit.
 */
export function tabChosen(within: string, tab: string, emit: Emit = emitEvent): void {
  try {
    const word = tabWord(tab);
    if (word === null) return;
    const both = `${within}.${word}`;
    emit('surface.tab', { detail: both.length <= WORD_MAX && WORD.test(both) ? both : word });
  } catch {
    // Telemetry never breaks the App.
  }
}
