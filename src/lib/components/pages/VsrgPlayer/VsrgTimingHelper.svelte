<script lang="ts">
  import IconStopwatch from '~icons/fa6-solid/stopwatch';
  import { onMount, untrack } from 'svelte';
  import DialogFrame from '$cmp/shell/DialogFrame.svelte';
  import AppButton from '$cmp/inputs/AppButton.svelte';
  import { t } from '$i18n/binding.svelte';

  // THE TIMING HELPER: notes fall onto a ring at a steady pace, as in the game, and the person taps
  // (or presses any key) as each one covers it. How late or early the taps land is the Timing
  // offset that makes their presses count as on time (the setting's own note: positive is late).
  // A lane like the game's and not a beat to tap along to: the offset moves the JUDGING of presses
  // against what is drawn (VsrgPlayerRenderer `inputOffset`), so what is measured has to be a press
  // against what is drawn. The first taps find the pace and are not counted; the middle of the
  // rest (the median) is the answer, so one stray tap does not move it.
  interface VsrgTimingHelperProps {
    /** The offset found, in ms, rounded to the setting's step: becomes the Timing offset. */
    onApply: (offsetMs: number) => void;
    onClose: () => void;
  }

  let { onApply, onClose }: VsrgTimingHelperProps = $props();

  const PERIOD_MS = 750;
  const FALL_MS = 1500;
  const WARMUP_TAPS = 4;
  const COUNTED_TAPS = 12;
  const STEP_MS = 5;
  const LIMIT_MS = 300;

  let overlay: HTMLDivElement | undefined = $state();
  const returnFocus = untrack(() =>
    typeof document === 'undefined' ? null : document.activeElement
  );

  let laneHeight = $state(0);
  let noteSize = $state(0);
  /** How far down the lane each falling note is, 0 (top) to 1 (on the ring). */
  let falling: { id: number; at: number }[] = $state([]);
  let taps = $state(0);
  let result: number | null = $state(null);
  let firstArrival = 0;
  let errors: number[] = [];
  let frame = 0;

  const left = $derived(Math.max(0, WARMUP_TAPS + COUNTED_TAPS - taps));

  function begin() {
    errors = [];
    taps = 0;
    result = null;
    firstArrival = performance.now() + FALL_MS;
  }

  function draw() {
    const now = performance.now();
    const shown: { id: number; at: number }[] = [];
    if (result === null) {
      const first = Math.max(0, Math.floor((now - firstArrival) / PERIOD_MS));
      for (let k = first; ; k++) {
        const arrival = firstArrival + k * PERIOD_MS;
        const ahead = arrival - now;
        if (ahead > FALL_MS) break;
        // a note stays a beat past the ring, so a late tap still sees what it was aimed at
        if (ahead >= -PERIOD_MS / 3) shown.push({ id: k, at: 1 - ahead / FALL_MS });
      }
    }
    falling = shown;
    frame = requestAnimationFrame(draw);
  }

  function tap(at: number) {
    if (result !== null) return;
    const beat = Math.round((at - firstArrival) / PERIOD_MS);
    if (beat < 0) return;
    taps += 1;
    if (taps <= WARMUP_TAPS) return;
    errors.push(at - (firstArrival + beat * PERIOD_MS));
    if (errors.length < COUNTED_TAPS) return;
    const sorted = [...errors].sort((a, b) => a - b);
    const middle = sorted.length / 2;
    const median = (sorted[Math.floor(middle - 0.5)] + sorted[Math.ceil(middle - 0.5)]) / 2;
    result = Math.max(-LIMIT_MS, Math.min(LIMIT_MS, Math.round(median / STEP_MS) * STEP_MS));
  }

  function onKeyDown(event: KeyboardEvent) {
    // Tab moves on, and Escape is the dialog's (it closes it): every other key is a tap
    if (event.key === 'Tab' || event.key === 'Escape') return;
    event.preventDefault();
    if (!event.repeat) tap(event.timeStamp);
  }

  onMount(() => {
    begin();
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  });
</script>

<DialogFrame
  surface="vsrg-player.timing-helper"
  bind:overlay
  look={{ actions: 'end' }}
  head={{ title: t('vsrg_player:timing_helper'), text: t('vsrg_player:timing_helper_text') }}
  close={{ onclose: onClose, button: true }}
  modal={{
    returnFocus,
    focus: () => overlay?.querySelector<HTMLElement>('.vsrg-timing-lane'),
  }}
>
  {#snippet icon()}<IconStopwatch />{/snippet}
  <div class="vsrg-timing-body">
    <!-- the event's own timeStamp, not the time the handler runs: it is on performance.now()'s
         clock, and it is when the finger landed rather than when the page got to it -->
    <button
      type="button"
      class="vsrg-timing-lane"
      aria-label={t('vsrg_player:timing_helper_tap')}
      bind:clientHeight={laneHeight}
      onpointerdown={(event) => tap(event.timeStamp)}
      onkeydown={onKeyDown}
    >
      <span class="vsrg-timing-ring" bind:offsetWidth={noteSize}></span>
      {#each falling as note (note.id)}
        <span
          class="vsrg-timing-note"
          style="transform:translateY({note.at * Math.max(0, laneHeight - noteSize - 12)}px)"
        ></span>
      {/each}
    </button>
    <p class="vsrg-timing-status" aria-live="polite">
      {#if result === null}
        {t('vsrg_player:timing_helper_left', { count: left })}
      {:else if result > 0}
        {t('vsrg_player:timing_helper_late', { ms: result })}
      {:else if result < 0}
        {t('vsrg_player:timing_helper_early', { ms: -result })}
      {:else}
        {t('vsrg_player:timing_helper_on_time')}
      {/if}
    </p>
  </div>
  {#snippet actions()}
    {#if result !== null}
      <AppButton onclick={begin}>{t('vsrg_player:timing_helper_again')}</AppButton>
      <AppButton cssVar="accent" onclick={() => result !== null && onApply(result)}>
        {t('vsrg_player:timing_helper_apply')}
      </AppButton>
    {/if}
  {/snippet}
</DialogFrame>

<style>
  .vsrg-timing-body {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.75rem;
  }

  /* one lane of the game's: the ring sits 12px off the bottom and a note on time covers it */
  .vsrg-timing-lane {
    position: relative;
    width: 5rem;
    height: 15rem;
    padding: 0;
    border: none;
    border-left: solid 2px var(--secondary);
    border-right: solid 2px var(--secondary);
    background-color: var(--background-layer-10, var(--primary));
    cursor: pointer;
    overflow: hidden;
    touch-action: manipulation;
  }

  .vsrg-timing-ring,
  .vsrg-timing-note {
    position: absolute;
    left: 50%;
    width: 3rem;
    height: 3rem;
    margin-left: -1.5rem;
    border-radius: 50%;
    box-sizing: border-box;
  }

  .vsrg-timing-ring {
    bottom: 12px;
    border: solid 3px var(--secondary);
  }

  .vsrg-timing-note {
    top: 0;
    border: solid 5px var(--accent);
    background-color: var(--primary);
  }

  .vsrg-timing-status {
    margin: 0;
    min-height: 1.5em;
    text-align: center;
  }
</style>
