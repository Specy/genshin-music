<script lang="ts">
  let { time }: { time: number } = $props();

  let ref: HTMLDivElement | undefined = $state();

  // void time forces this effect to track and rerun on every time change, even though time's
  // value isn't otherwise read below - removing this line would stop the bounce animation from
  // re-triggering on each countdown tick.
  $effect(() => {
    void time;
    if (!ref) return;
    ref.animate([{ transform: 'scale(1.4)' }, { transform: 'scale(1)' }], {
      duration: 500,
      iterations: 1,
    });
  });
</script>

<div class="vsrg-player-countdown flex-centered" bind:this={ref}>
  {time}
</div>

<style>
  /* z-index for the 3-2-1 back into a paused run, which counts over notes already on screen: the
     pixi <canvas> is appended to the same wrapper after this, and at z-index auto it would paint
     over the number (VsrgLatestScore's readouts carry the same rule for the same reason). The count
     before a run starts needed none only because the scene is still empty then. */
  .vsrg-player-countdown {
    position: absolute;
    z-index: 1;
    pointer-events: none;
    top: 50%;
    left: calc(50% - 2.5rem);
    font-size: 5rem;
    width: 5rem;
    font-weight: bold;
    text-shadow: 0 0 0.2em var(--vsrg-playfield);
    transition: all 0.1s;
  }
</style>
