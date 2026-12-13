<script lang="ts">
  import { onMount, type Snippet } from 'svelte';
  import type { VsrgHitObject } from '$core/Songs/VsrgSong.svelte';
  import type { VsrgPlayerRenderer, VsrgPlayerCanvasSizes } from './VsrgPlayerRenderer';
  import type { VsrgKeyboardLayout } from './VsrgPlayerKeyboard.svelte';
  import VsrgPlayerCountDown from './VsrgPlayerCountDown.svelte';

  // This file owns the wrapper DOM element, the renderer's lifecycle (construct/feed/destroy),
  // and the DOM-only VsrgPlayerCountDown sibling; VsrgPlayerRenderer owns the pixi objects.
  //
  // VsrgPlayerRenderer (and therefore pixi.js) must never be a static import here - only
  // `import type` (erased at compile time) for typing `renderer`, plus the dynamic
  // `await import(...)` inside onMount below, which never runs during prerender. A static
  // import would pull pixi.js into the prerendered bundle and break it.
  //
  interface VsrgPlayerCanvasProps {
    isPlaying: boolean;
    scrollSpeed: number;
    keyboardLayout: VsrgKeyboardLayout;
    /** The Timing offset setting, in ms: moves when presses are judged (VsrgPlayerRenderer). */
    inputOffset: number;
    /**
     * Where the run is, in ms, as it is heard (VsrgRunAudio): what is drawn and judged at. A frame
     * passes its own time; a press passes nothing and is read at the press.
     */
    runPositionMs: (frameTimeMs?: number) => number;
    onSizeChange: (sizes: VsrgPlayerCanvasSizes) => void;
    onTick: (timestamp: number) => void;
    playHitObject: (hitObject: VsrgHitObject, instrumentIndex: number) => void;
    /** A press hit no note. */
    onEmptyPress: () => void;
    /** A miss ended a long combo. */
    onComboBreak: () => void;
    //overlays that must be positioned against the PLAY COLUMN rather than the viewport. This
    //wrapper is `position:absolute`, so it is the containing block for whatever is rendered into
    //it - the only place `top:0;left:0` lands on the canvas's own corner. Everything else in this
    //page (the score readout, the stop/retry row) resolves against <body>, which App.css positions.
    children?: Snippet;
  }

  let {
    isPlaying,
    scrollSpeed,
    keyboardLayout,
    inputOffset,
    runPositionMs,
    onSizeChange,
    onTick,
    playHitObject,
    onEmptyPress,
    onComboBreak,
    children,
  }: VsrgPlayerCanvasProps = $props();

  let wrapperEl: HTMLDivElement | undefined;
  let renderer: VsrgPlayerRenderer | null = $state(null);
  // The run's clock as the renderer last reported it. Plain, not $state: it moves on every frame
  // of a run, and the count-in below is all that reads it.
  let timestamp = 0;

  // The count-in's number, or null once the first note has started to fall. The renderer's
  // callback reports the run's clock on every frame, and assigns this only on the few frames where
  // the number steps: A STEADY FRAME WRITES NOTHING REACTIVE, since a run draws at the display's
  // rate and a signal write per frame would schedule Svelte's work at that rate for a number that
  // did not change. Derived as well, so that a change of scroll speed shows at once rather than at
  // the next frame, which a paused run does not have.
  let countdownTime = $derived(countdownAt(timestamp));

  function countdownAt(t: number): number | null {
    return t + scrollSpeed < 0 ? Math.abs(Math.ceil(((t + scrollSpeed) / 1000) * 2)) + 1 : null;
  }

  onMount(() => {
    let cancelled = false;
    void (async () => {
      const { VsrgPlayerRenderer: VsrgPlayerRendererClass } = await import('./VsrgPlayerRenderer');
      if (cancelled || !wrapperEl) return;
      const instance = new VsrgPlayerRendererClass(
        wrapperEl,
        {
          isPlaying,
          scrollSpeed,
          keyboardLayout,
          inputOffset,
        },
        {
          runPositionMs,
          onSizeChange,
          onTick,
          playHitObject,
          onEmptyPress,
          onComboBreak,
          onTimestampChange: (t) => {
            timestamp = t;
            const next = countdownAt(t);
            if (next !== countdownTime) countdownTime = next;
          },
        }
      );
      await instance.init();
      if (cancelled) {
        instance.destroy();
        return;
      }
      renderer = instance;
    })();
    return () => {
      cancelled = true;
      renderer?.destroy();
      renderer = null;
    };
  });

  $effect(() => {
    renderer?.update({ isPlaying, scrollSpeed, keyboardLayout, inputOffset });
  });
</script>

<div class="vsrg-player-canvas box-shadow" bind:this={wrapperEl}>
  {#if countdownTime !== null}
    <VsrgPlayerCountDown time={countdownTime} />
  {/if}
  {@render children?.()}
</div>

<style>
  /* QUIRK: :global(canvas) below is REQUIRED, not a scoping violation to "fix". The actual
       <canvas> element is appended programmatically by VsrgPlayerRenderer.ts, not written in this
       file's own template, so it carries no Svelte scoping hash. :global() is what lets this
       selector reach an element outside this component's own markup - removing it would silently
       stop matching the canvas. */
  .vsrg-player-canvas {
    position: absolute;
    bottom: 0;
    width: 50vw;
    /* height: 190vh; magic number */
    height: 100vh;
    max-width: 35rem;
    background-color: var(--vsrg-playfield);
    color: var(--vsrg-playfield-text);
    border-left: solid 2px var(--secondary);
    border-right: solid 2px var(--secondary);
    /* transform-origin: bottom;
        transform: rotateX(35deg); */
    display: flex;
  }

  /* No border-radius: the canvas is opaque in the wrapper's own colour (VsrgPlayerRenderer), and
     nothing is drawn in its corners, so rounding them showed nothing and only made the browser
     clip the canvas on every frame. */
  .vsrg-player-canvas :global(canvas) {
    position: absolute;
  }

  /* UPRIGHT, THE COLUMN IS THE WHOLE WIDTH (still capped at 35rem, so a portrait tablet keeps it
     centred rather than drawing notes a quarter of the screen wide); the keys sit at its foot
     (VsrgPlayerKeyboard's matching block). `dvh` so that a browser bar showing at the top does
     not push the column's own top - where the notes come in and the combo sits - off the screen:
     the renderer measures this box on every resize, so the shorter column only shortens the fall.
     The `vh` above stays for a browser without `dvh`, which drops this line. */
  @media screen and (orientation: portrait) {
    .vsrg-player-canvas {
      width: 100vw;
      height: 100dvh;
    }
  }
</style>
