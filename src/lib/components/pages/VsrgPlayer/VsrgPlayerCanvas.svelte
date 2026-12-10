<script lang="ts">
  import { onMount, type Snippet } from 'svelte';
  import { ThemeProvider } from '$core/theme/ThemeProvider.svelte';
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
  // backgroundLayer10 below independently recomputes the identical formula VsrgPlayerRenderer.ts's
  // own handleThemeChange uses for its own pixi-side background - duplicated deliberately
  // (ThemeProvider is a global singleton either side can read directly) since nothing inside the
  // pixi scene needs this DOM div's background color, and vice versa.
  interface VsrgPlayerCanvasProps {
    isPlaying: boolean;
    scrollSpeed: number;
    keyboardLayout: VsrgKeyboardLayout;
    maxFps: number;
    /** The Timing offset setting, in ms: moves when presses are judged (VsrgPlayerRenderer). */
    inputOffset: number;
    /** Where the run is, in ms, as it is heard (VsrgRunAudio): what is drawn and judged at. */
    runPositionMs: () => number;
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
    maxFps,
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

  const backgroundLayer10 = $derived(ThemeProvider.layer('background', 0.18, 0.06).hex());
  // The count-in's number, or null once the first note has started to fall. The renderer's
  // callback assigns it on every frame, and an assignment of the number already shown - every
  // frame but the few where it steps - changes nothing and schedules no update. Derived as well,
  // so that a change of scroll speed shows at once rather than at the next frame, which a paused
  // run does not have.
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
          maxFps,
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
            countdownTime = countdownAt(t);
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
    renderer?.update({ isPlaying, scrollSpeed, keyboardLayout, maxFps, inputOffset });
  });
</script>

<div
  class="vsrg-player-canvas box-shadow"
  style="background-color:{backgroundLayer10}"
  bind:this={wrapperEl}
>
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
    background-color: var(--background-darken-10);
    border-left: solid 2px var(--secondary);
    border-right: solid 2px var(--secondary);
    /* transform-origin: bottom;
        transform: rotateX(35deg); */
    display: flex;
  }

  .vsrg-player-canvas :global(canvas) {
    position: absolute;
    border-radius: 0.6rem;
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
