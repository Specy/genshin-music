/**
 * Back closes what is open over the page: a dialog (DialogFrame), one of the App's questions that
 * can be closed unanswered (AsyncPrompt), a page's menu (MenuPanelWrapper), a dropdown, a panel of
 * filters, a popover, the Composer's tools. As one opens, it gives the browser's history an entry for the page drawn,
 * SvelteKit's shallow `goto`, holding its token in `page.state.layers`; Back (the button, a
 * phone's back gesture) takes that entry off, and what held the token closes. Closed any other way
 * (its close button, Escape, the backdrop, the page closing it) it takes its own entry off, so Back
 * then goes where it went before it opened.
 *
 * - Only what the person opened gets an entry: one pushed with no click or key behind it is passed
 *   over by Chromium's Back, which would leave the page with it open. Where the browser cannot say
 *   (no `navigator.userActivation`), nothing gets one, and Back is as it always was.
 * - Each opening has a token of its own, so that Forward to an entry of something closed since
 *   holds nothing open, and Back from a later opening of it still closes it.
 * - A question asked while the App decides whether to leave a page (canLeave) gets none: it is
 *   asked in the middle of a navigation, Back's own among them (withoutEntries).
 * - What closes as something else opens over it, by the same press (a dropdown's row that opens a
 *   dialog, one dropdown opened while another was), takes its entry off and puts back the entries
 *   of what opened over it, which stays open: the history then holds only what is open.
 * - Every change to the history goes through one queue, in order: SvelteKit's `goto` and
 *   `history.back()` both finish later, and the next one reads the entry the last one left.
 * - A page that keeps in its address what is chosen inside something open over it (the Song
 *   Library's filters) changes it under that (replaceUnderSurfaces), which stays open.
 * - What closes with the page, as another page is gone to, leaves its entry where it is: the page
 *   gone to has an entry of its own on top of it by then, which is not this one's to take off.
 * - SvelteKit runs the navigation hooks for a shallow `goto`; the App's pass them by
 *   (onlyShallow).
 * - A reload closes everything and leaves the entries: of what was open then, the entry the page
 *   is on and those under it, down to the page's own. The history steps back off them as the App
 *   starts (backToPagesOwnEntry), so that Back leaves the page as it would with nothing open. It
 *   knows how many there are from `page.state`, which SvelteKit restores after a reload for these
 *   entries (`persistState`).
 * - A token is of one load of the page: after a reload the old entries hold tokens that nothing
 *   opened since can have, so that Back to one of them (one not stepped off: its state was
 *   replaced without `persistState`) holds nothing open.
 * - Back to such an entry before anything new opened is, to SvelteKit, a navigation to the page
 *   drawn, with the hooks run: the App's pass that by too (onlyShallow), or the leave guard of a
 *   page that has one would undo every Back and the page could not be left.
 *
 * Escape closes them too, one a press, the one on top first: what the person sees open over the
 * page, whether it has an entry or not (a menu that started open with its page has none, and
 * closes on Escape all the same). Escape never goes back in the history itself, and never leaves a
 * page: with nothing open it is the page's own key (the Player's, the VSRG pages').
 *
 * - What is on top is what opened last of what is shown now. A dialog that is not the topmost of
 *   the App's dialog frames (one opened behind a question) is passed over for the one that is.
 * - What is on top takes the key whether or not it can close now: a question that must be answered,
 *   a dialog that is busy, stay as they are, and the key does not reach the page behind them (the
 *   VSRG Composer's deselect, the VSRG Player's stop).
 * - A held key closes only the first: its repeats are taken and do nothing, so that holding it
 *   does not close everything open one after another.
 * - Closed by Escape, it gives the focus back to what had it as it opened when the focus would
 *   otherwise be lost (left on the page's body), as a keyboard needs.
 *
 * Each thing that closes on Back is named (its `surface`, an event word such as
 * `composer.layer-settings`), and counted as it opens and closes (`surface.open`, `surface.close`
 * with the ms it was open and how it closed: $lib/telemetry/surfaces.ts). Every opening is counted,
 * with an entry or without one; the counting changes nothing of the history.
 */
import { tick, untrack } from 'svelte';
import { goto } from '$app/navigation';
import { page } from '$app/state';
import { SurfaceWatch, type CloseHow, type SurfaceName } from '$lib/telemetry/surfaces';

export type { CloseHow, SurfaceName } from '$lib/telemetry/surfaces';

interface Layer {
  readonly token: string;
  readonly close: () => void;
  /** Whether it has (or is about to have) an entry of its own, and so takes it off as it closes. */
  entry: boolean;
  /** Whether that entry is in the history yet: only then does its absence mean Back took it off. */
  pushed: boolean;
}

/** This load of the page, in every token of it: see the header on what a reload leaves. */
const load = Math.random().toString(36).slice(2, 8);
let count = 0;
/**
 * What is open with an entry of its own, in the order it opened. Not state: nothing is drawn from
 * it, and the watch below reads it only when `page.state` changes.
 */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, see the comment above
const layers = new Set<Layer>();
let queue: Promise<void> = Promise.resolve();
/** What a release takes off the history only to put back on: the watch leaves it open. */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, as `layers` is
const keeping = new Set<Layer>();
/** How many askings are under way in which what opens gets no entry (withoutEntries). */
let passingOver = 0;

/**
 * Runs `ask` with nothing that opens meanwhile given an entry: for the questions asked while a
 * navigation is decided, which an entry of their own would get in the way of.
 */
export function withoutEntries<T>(ask: () => Promise<T>): Promise<T> {
  passingOver += 1;
  const done = () => {
    passingOver -= 1;
  };
  let asked: Promise<T>;
  try {
    asked = ask();
  } catch (error) {
    done();
    throw error;
  }
  // Its own promise, as it is: whoever waits on it resumes when they would have without this.
  asked.then(done, done);
  return asked;
}

function personActed(): boolean {
  return navigator.userActivation?.isActive ?? false;
}

function inOrder(step: () => Promise<void>): void {
  queue = queue.then(step).catch((error: unknown) => {
    console.error('closesOnBack: the history did not move', error);
  });
}

/** Waits for a surface that just opened or closed to finish updating browser history. */
export async function waitForSurfaceHistory(): Promise<void> {
  await tick();
  await queue;
}

/** Use for route changes triggered by closing a menu or answering a dialog. */
export async function gotoAfterSurfaceHistory(...args: Parameters<typeof goto>): Promise<void> {
  await waitForSurfaceHistory();
  // eslint-disable-next-line svelte/no-navigation-without-resolve -- callers resolve the destination
  await goto(...args);
}

function stateLayers(): readonly string[] {
  return page.state.layers ?? [];
}

/** How many entries of what a load before this one had open the page is on top of, its own among them. */
function leftByReload(): number {
  return stateLayers().filter((token) => !token.startsWith(`layer-${load}-`)).length;
}

const moment = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Resolves once the browser has gone back `steps` entries, or after a moment if it never says. */
function goBack(steps: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      window.removeEventListener('popstate', done);
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(done, 1000);
    window.addEventListener('popstate', done);
    history.go(-steps);
  });
}

let watching = false;

/**
 * One watch for all of them: an entry taken off by Back (or Forward to an entry without it) closes
 * what holds it.
 */
function watch(): void {
  if (watching) return;
  watching = true;
  $effect.root(() => {
    $effect(() => {
      const held = new Set(stateLayers());
      untrack(() => {
        for (const layer of [...layers].reverse()) {
          if (!layer.entry || !layer.pushed || held.has(layer.token) || keeping.has(layer))
            continue;
          layer.entry = false;
          layers.delete(layer);
          layer.close();
        }
      });
    });
  });
}

/** Gives `layer` its entry, on top of the page's: called in the queue. */
async function push(layer: Layer): Promise<void> {
  // The page's own address, as it is: no route to resolve, which is what the rule checks for.
  // eslint-disable-next-line svelte/no-navigation-without-resolve -- see the comment above
  await goto('', {
    shallow: true,
    // Restored after a reload, which is how the entries it leaves are known (backToPagesOwnEntry).
    persistState: true,
    state: { ...page.state, layers: [...stateLayers(), layer.token] },
  });
  layer.pushed = stateLayers().includes(layer.token);
}

function open(close: () => void): Layer {
  const layer: Layer = {
    token: `layer-${load}-${(count += 1)}`,
    close,
    entry: false,
    pushed: false,
  };
  if (passingOver > 0 || !personActed()) return layer;
  watch();
  layer.entry = true;
  layers.add(layer);
  inOrder(async () => {
    if (layer.entry) await push(layer);
  });
  return layer;
}

function release(layer: Layer): void {
  if (!layer.entry) return;
  layer.entry = false;
  layers.delete(layer);
  inOrder(async () => {
    const held = stateLayers();
    const at = held.lastIndexOf(layer.token);
    // Not on this page's entries any more: another page was gone to, or Back took it already.
    if (at === -1) return;
    // Taking this one's entry off takes off those of what opened over it. What of that is still
    // open is kept open, and its entries go back on in the order they were in.
    const over = layersOf(held.slice(at + 1));
    for (const one of over) keeping.add(one);
    try {
      await goBack(held.length - at);
      await putBack(over);
    } finally {
      for (const one of over) keeping.delete(one);
    }
  });
}

/** The open layers that hold the entries `tokens`, in their order. */
function layersOf(tokens: readonly string[]): Layer[] {
  return tokens
    .map((token) => [...layers].find((one) => one.token === token))
    .filter((one): one is Layer => one !== undefined && one.entry);
}

/**
 * Puts back the entries of `over`, taken off the history while they stay open (in `keeping`):
 * called in the queue.
 */
async function putBack(over: readonly Layer[]): Promise<void> {
  for (const one of over) {
    if (!one.entry) continue;
    if (personActed()) {
      await push(one);
      continue;
    }
    // Put back without a press behind it, Back would pass it over: it stays open without one.
    one.entry = false;
    layers.delete(one);
  }
  // The watch reads the history as it is now before they are its to close again.
  await tick();
}

/**
 * Gives the page drawn the address `url` in place of its own, under what is open over it, which
 * stays open: for a change made inside something open that the page keeps in its address, as the
 * Song Library keeps its filters. A plain `goto` would replace the entry of what is on top, and
 * with it the token that holds it open, which would close it; and the page's own entry under it
 * would keep the old address, which Back and every other close go back to. So the entries of
 * what is open come off, the page's own entry gets the new address, and theirs go back on, in
 * the order they were in, as release() puts back what opened over what closes. In the queue, so
 * that it never runs across an opening or a closing.
 */
export function replaceUnderSurfaces(
  url: string,
  options: Omit<NonNullable<Parameters<typeof goto>[1]>, 'replace' | 'shallow'> = {}
): Promise<void> {
  return new Promise((resolve, reject) => {
    inOrder(async () => {
      const held = stateLayers();
      const over = layersOf(held);
      for (const one of over) keeping.add(one);
      try {
        if (held.length > 0) await goBack(held.length);
        // eslint-disable-next-line svelte/no-navigation-without-resolve -- callers resolve the destination
        await goto(url, { ...options, replace: true });
        await putBack(over);
        resolve();
      } catch (error) {
        reject(error);
      } finally {
        for (const one of over) keeping.delete(one);
      }
    });
  });
}

/**
 * Steps the history back to the page's own entry when the page was loaded on the entry of
 * something open (a reload, a tab restored or duplicated): nothing is open now, and Back from
 * there would only go through the entries of what was, one press each, with nothing to close.
 * They stay ahead, for Forward, until the next thing opens. Called once, as the App starts (the
 * root layout, on SvelteKit's `enter`).
 */
export function backToPagesOwnEntry(): void {
  inOrder(async () => {
    // SvelteKit hears the history only once its router has started, right after `enter`.
    await moment(0);
    const left = leftByReload();
    if (left === 0) return;
    await goBack(left);
    // SvelteKit takes the entry gone to as a navigation to the page drawn, which ends later: what
    // opens meanwhile waits here, or its own entry would stop that navigation half-way.
    for (let waited = 0; waited < 1000 && leftByReload() > 0; waited += 20) await moment(20);
  });
}

/** Something open over the page as Escape sees it: see the header on which one a press closes. */
interface Escapable {
  /** When it was last shown, in the order of the openings: the latest is on top. */
  shownAt: number;
  readonly shown: () => boolean;
  readonly hidden: () => boolean;
  /** Whether it can be closed now: what Back would close it by. */
  readonly closable: () => boolean;
  readonly close: () => void;
  /** What had the focus as it was shown, for Escape to give it back to. */
  focusBefore: Element | null;
}

// eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, read only on a key press
const escapables = new Set<Escapable>();
let showings = 0;

function onTop(): Escapable | undefined {
  let top: Escapable | undefined;
  for (const one of escapables) {
    if (!one.shown() || one.hidden()) continue;
    if (top === undefined || one.shownAt > top.shownAt) top = one;
  }
  return top;
}

/** Gives the focus back after an Escape when the close left it nowhere. */
async function focusBack(before: Element | null): Promise<void> {
  await tick();
  const now = document.activeElement;
  if (now !== null && now !== document.body) return;
  if (before instanceof HTMLElement && before.isConnected) before.focus();
}

/**
 * Heard before anything else on the page (the window, in the capture phase), so that what is open
 * takes the key before the page's own shortcuts do. Taken with stopPropagation, not
 * stopImmediatePropagation: what only watches the keys on the window (the counts of activity) still
 * hears it. DialogFrame's own window listener leaves Escape to this one.
 */
function onEscape(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || event.isComposing) return;
  const top = onTop();
  if (top === undefined) return;
  event.preventDefault();
  event.stopPropagation();
  if (event.repeat || !top.closable()) return;
  const before = top.focusBefore;
  top.close();
  void focusBack(before);
}

if (typeof window !== 'undefined') {
  window.addEventListener('keydown', onEscape, { capture: true });
  import.meta.hot?.dispose(() =>
    window.removeEventListener('keydown', onEscape, { capture: true })
  );
}

/** What a caller of closesOnBack tells of a closing it makes, for the count of how it closed. */
export interface SurfaceClosing {
  /**
   * Says how the close the caller is about to make is made: `escape`, `backdrop` (a press beside
   * it) or `button`; call it just before closing. Back is known without it, and a close nothing is
   * said of counts as `button` (or `replaced`, when something opens over it by the same press).
   */
  closing(how: Exclude<CloseHow, 'back' | 'replaced' | 'page'>): void;
}

/**
 * Gives what `isOpen` says is open an entry in the history while it is, for Back to close it with
 * `close`. Called once as a component starts; it lets go of the entry as `isOpen` turns false and
 * as the component is destroyed.
 *
 * `surface` names it for the counts of what opens over the pages (the header says how); every
 * caller names its own. `shown`, where it is wider than `isOpen`, is what counts as open for them:
 * a dialog that cannot be closed still opened (DialogFrame).
 *
 * `openWithPage`: what is already open as the component starts was opened by the page, not by the
 * person (a page's menu that starts open), and gets no entry until it is closed and opened again.
 * Without it, the click that went to the page still counts as the person acting, the menu would
 * get an entry, and the first Back would only close the menu instead of leaving the page. Not for
 * what is drawn only once it is open (a dialog under an `{#if}`): its start IS its opening. It is
 * not counted as opened either until it is opened again.
 *
 * Escape closes it by `close` as well, while it is the one on top (the header says which), and
 * takes the key without closing it while `shown` says it is open and `isOpen` that it cannot be
 * closed. It closes on Escape even where it started open with its page. `hidden`, read as the key
 * is pressed, passes it over for what is under it: open, but not to be seen now (a menu the
 * Composer hides while it plays, a panel on its way out).
 */
export function closesOnBack(
  surface: SurfaceName,
  isOpen: () => boolean,
  close: () => void,
  {
    openWithPage = false,
    shown,
    hidden = () => false,
  }: { openWithPage?: boolean; shown?: () => boolean; hidden?: () => boolean } = {}
): SurfaceClosing {
  const watch = new SurfaceWatch(surface);
  const closeByBack = () => {
    watch.closing('back');
    close();
  };
  const escapable: Escapable = {
    shownAt: 0,
    shown: shown ?? isOpen,
    hidden,
    closable: isOpen,
    close: () => {
      watch.closing('escape');
      close();
    },
    focusBefore: null,
  };
  escapables.add(escapable);
  let layer: Layer | null = null;
  let starting = openWithPage;
  $effect(() => {
    const now = isOpen();
    untrack(() => {
      const first = starting;
      starting = false;
      if (now && first) return;
      if (now && layer === null) layer = open(closeByBack);
      else if (!now && layer !== null) {
        release(layer);
        layer = null;
      }
    });
  });
  // The counts follow what is shown, apart from the entry: one opening each, entry or not.
  let countStarting = openWithPage;
  $effect(() => {
    const now = (shown ?? isOpen)();
    untrack(() => {
      if (now) {
        escapable.shownAt = showings += 1;
        escapable.focusBefore = document.activeElement;
      }
      const first = countStarting;
      countStarting = false;
      if (now && first) return;
      if (now) watch.opened();
      else watch.closed();
    });
  });
  // No dependency: its cleanup runs once, as the component is destroyed.
  $effect(() => () => {
    escapables.delete(escapable);
    watch.closed();
    if (layer === null) return;
    release(layer);
    layer = null;
  });
  return { closing: (how) => watch.closing(how) };
}
