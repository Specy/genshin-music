/**
 * Back closes what is open over the page: a dialog of its own (DialogFrame), a page's menu
 * (MenuPanelWrapper). As one opens, it gives the browser's history an entry for the page drawn,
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
 * - Every change to the history goes through one queue, in order: SvelteKit's `goto` and
 *   `history.back()` both finish later, and the next one reads the entry the last one left.
 * - What closes with the page, as another page is gone to, leaves its entry where it is: the page
 *   gone to has an entry of its own on top of it by then, which is not this one's to take off.
 * - SvelteKit runs the navigation hooks for a shallow `goto`; the App's pass them by
 *   (onlyShallow).
 * - After a reload the entries are still there with nothing open in them: Back then goes through
 *   them one by one with nothing to close (SvelteKit does not restore `page.state` on a reload).
 */
import { untrack } from 'svelte';
import { goto } from '$app/navigation';
import { page } from '$app/state';

interface Layer {
  readonly token: string;
  readonly close: () => void;
  /** Whether it has (or is about to have) an entry of its own, and so takes it off as it closes. */
  entry: boolean;
  /** Whether that entry is in the history yet: only then does its absence mean Back took it off. */
  pushed: boolean;
}

let count = 0;
/**
 * What is open with an entry of its own, in the order it opened. Not state: nothing is drawn from
 * it, and the watch below reads it only when `page.state` changes.
 */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, see the comment above
const layers = new Set<Layer>();
let queue: Promise<void> = Promise.resolve();

function inOrder(step: () => Promise<void>): void {
  queue = queue.then(step).catch((error: unknown) => {
    console.error('closesOnBack: the history did not move', error);
  });
}

function stateLayers(): readonly string[] {
  return page.state.layers ?? [];
}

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
          if (!layer.entry || !layer.pushed || held.has(layer.token)) continue;
          layer.entry = false;
          layers.delete(layer);
          layer.close();
        }
      });
    });
  });
}

function open(close: () => void): Layer {
  const layer: Layer = { token: `layer-${(count += 1)}`, close, entry: false, pushed: false };
  if (!(navigator.userActivation?.isActive ?? false)) return layer;
  watch();
  layer.entry = true;
  layers.add(layer);
  inOrder(async () => {
    if (!layer.entry) return;
    // The page's own address, as it is: no route to resolve, which is what the rule checks for.
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- see the comment above
    await goto('', {
      shallow: true,
      state: { ...page.state, layers: [...stateLayers(), layer.token] },
    });
    layer.pushed = stateLayers().includes(layer.token);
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
    // Taking this one's entry off takes off those of what opened over it, which then close.
    await goBack(held.length - at);
  });
}

/**
 * Gives what `isOpen` says is open an entry in the history while it is, for Back to close it with
 * `close`. Called once as a component starts; it lets go of the entry as `isOpen` turns false and
 * as the component is destroyed.
 */
export function closesOnBack(isOpen: () => boolean, close: () => void): void {
  let layer: Layer | null = null;
  $effect(() => {
    const now = isOpen();
    untrack(() => {
      if (now && layer === null) layer = open(close);
      else if (!now && layer !== null) {
        release(layer);
        layer = null;
      }
    });
  });
  // No dependency: its cleanup runs once, as the component is destroyed.
  $effect(() => () => {
    if (layer === null) return;
    release(layer);
    layer = null;
  });
}
