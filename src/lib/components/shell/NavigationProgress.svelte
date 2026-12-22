<script lang="ts">
  /**
   * A thin bar along the top of the screen while a navigation is slow: a page whose code or data
   * takes a while to load. A quick one shows nothing; past SHOW_AFTER_MS the bar grows, slower and
   * slower, towards GROW_TO of the width, and once the page is shown it runs to the end and fades.
   * Drawn with the Web Animations API on concrete values (never var()-reading keyframes, which
   * Chrome's compositor reads wrong at their edges), so the finish starts where the growth stands.
   * With less motion asked for, it does not grow: it shows, part of the way, and goes.
   */
  import { untrack } from 'svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import { navigating } from '$app/state';

  /** How long a navigation goes before the bar shows: a quick one shows none. */
  const SHOW_AFTER_MS = 500;
  /** How far the bar grows while the page loads, and how long it takes to get there. */
  const GROW_TO = 0.9;
  const GROW_MS = 8000;
  /** How long it takes to run to the end and fade once the page is shown. */
  const FINISH_MS = 450;

  const reducedMotion = new MediaQuery('(prefers-reduced-motion: reduce)');
  let bar: HTMLDivElement | undefined = $state();
  /** The bar's growth while a navigation runs; null while it shows nothing. */
  let growing: Animation | null = null;
  let finishing: Animation | null = null;

  const busy = $derived(navigating.to !== null);

  function start() {
    if (bar === undefined) return;
    finishing?.cancel();
    finishing = null;
    growing?.cancel();
    growing = reducedMotion.current
      ? bar.animate(
          [
            { transform: 'scaleX(0.3)', opacity: 1 },
            { transform: 'scaleX(0.3)', opacity: 1 },
          ],
          { duration: GROW_MS, fill: 'forwards' }
        )
      : bar.animate(
          [
            { transform: 'scaleX(0)', opacity: 1 },
            { transform: `scaleX(${GROW_TO})`, opacity: 1 },
          ],
          { duration: GROW_MS, easing: 'cubic-bezier(0.1, 0.7, 0.2, 1)', fill: 'forwards' }
        );
  }

  function finish() {
    if (bar === undefined || growing === null) return;
    const from = getComputedStyle(bar).transform;
    growing.cancel();
    growing = null;
    finishing = bar.animate(
      reducedMotion.current
        ? [
            { opacity: 1, transform: from },
            { opacity: 0, transform: from },
          ]
        : [
            { transform: from === 'none' ? 'scaleX(0)' : from, opacity: 1 },
            { transform: 'scaleX(1)', opacity: 1, offset: 0.55 },
            { transform: 'scaleX(1)', opacity: 0 },
          ],
      { duration: FINISH_MS, easing: 'ease-out', fill: 'forwards' }
    );
  }

  $effect(() => {
    if (!busy) {
      untrack(finish);
      return;
    }
    const id = setTimeout(start, SHOW_AFTER_MS);
    return () => clearTimeout(id);
  });
</script>

<div class="navigation-progress" bind:this={bar} aria-hidden="true"></div>

<style>
  .navigation-progress {
    position: fixed;
    z-index: var(--layer-loading);
    top: 0;
    left: 0;
    right: 0;
    height: 0.1875rem;
    background-color: var(--accent);
    box-shadow: 0 0 0.375rem var(--accent);
    transform: scaleX(0);
    transform-origin: left;
    opacity: 0;
    pointer-events: none;
  }
</style>
