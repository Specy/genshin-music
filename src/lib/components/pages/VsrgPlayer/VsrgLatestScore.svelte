<script module lang="ts">
  import { VSRG_SCORE_COLOR_MAP } from '$core/legacyConfig';
  import type { VsrgPlayerHitType } from '$stores/VsrgPlayerStore.svelte';

  /** How long a judgment stays up after the last one, in ms. */
  const SHOWN_FOR_MS = 800;
  const POP_MS = 150;

  // THE TILTS ARE WRITTEN ONCE. A judgment pops to a random tilt of a whole degree, from -13 to 12
  // (`Math.floor(Math.random() * 25 - 12.5)`), and rests at it: 26 tilts, so every transform the pop
  // can use is built here rather than as a new string on every judgment.
  const LEAST_TILT_DEG = -13;
  const TILTS = 26;
  const UPRIGHT = 'rotate(0) scale(1)';
  const RESTING: string[] = [];
  const POPPED: string[] = [];
  for (let i = 0; i < TILTS; i++) {
    RESTING.push(`rotate(${LEAST_TILT_DEG + i}deg)`);
    POPPED.push(`rotate(${LEAST_TILT_DEG + i}deg) scale(1.3)`);
  }

  // each judgment's colour, mixed toward the playfield's text so that it reads on any playfield,
  // built once for the same reason
  const JUDGMENT_COLORS: Record<VsrgPlayerHitType, string> = {
    amazing: judgmentColor('amazing'),
    perfect: judgmentColor('perfect'),
    great: judgmentColor('great'),
    good: judgmentColor('good'),
    bad: judgmentColor('bad'),
    miss: judgmentColor('miss'),
  };

  function judgmentColor(type: VsrgPlayerHitType): string {
    return `color-mix(in srgb, ${VSRG_SCORE_COLOR_MAP[type].trim()}, var(--vsrg-playfield-text) var(--vsrg-judgment-text-mix))`;
  }

  type PopKeyframe = { offset: number; transform: string };
</script>

<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { vsrgPlayerStore, type VsrgHitTiming } from '$stores/VsrgPlayerStore.svelte';
  import { t } from '$i18n/binding.svelte';

  /** The judgment on show, '' once it has gone blank. */
  let type: VsrgPlayerHitType | '' = $state('');
  let timing: VsrgHitTiming = $state('');
  // derived rather than read in the markup, so that the corner is rewritten only when the number or
  // the panel changes, not on a judgment that leaves the combo where it was (a second miss)
  const combo = $derived(vsrgPlayerStore.score.lastScore.combo);
  const resultsOpen = $derived(vsrgPlayerStore.score.scoreVisible);

  let word: HTMLDivElement | undefined = $state();

  // THE POP IS ONE ANIMATION, MADE ONCE AND PLAYED AGAIN FOR EVERY JUDGMENT, and it animates the
  // transform only, which the browser runs on the compositor. A judgment in a dense stream (10 to 20
  // a second) makes no Animation or KeyframeEffect of its own, and nothing repaints the word on the
  // main thread while it pops. The colour changes at once, with the word.
  //
  // It pops from the tilt the previous judgment rested at, out to its own tilt scaled 1.3, back to
  // upright, and then rests at its own tilt. The rest is the last keyframe, at the same offset 1 as
  // the upright one: while the pop plays it runs toward upright, and once it has ended `fill:
  // 'forwards'` holds the last keyframe at that offset (Web Animations: at progress 1, of several
  // keyframes at offset 1 the last one is the value). So the animation itself holds the tilt and no
  // style is written to keep it. A judgment that lands while the previous one still pops starts from
  // where that one would have rested.
  const keyframes: PopKeyframe[] = [
    { offset: 0, transform: UPRIGHT },
    { offset: 0.5, transform: UPRIGHT },
    { offset: 1, transform: UPRIGHT },
    { offset: 1, transform: UPRIGHT },
  ];
  let restingAt = UPRIGHT;
  let pop: { effect: KeyframeEffect; animation: Animation } | null = null;
  let coloredAs: VsrgPlayerHitType | '' = '';

  // THE WORD GOES BLANK SHOWN_FOR_MS AFTER THE LAST JUDGMENT, by one timer that is not cleared and
  // set again on every judgment: a judgment moves the deadline, and a timer that comes due before it
  // waits out the rest.
  let hideAt = 0;
  let hideTimer: ReturnType<typeof setTimeout> | null = null;

  function hideWhenDue() {
    const left = hideAt - performance.now();
    if (left > 0) {
      hideTimer = setTimeout(hideWhenDue, left);
      return;
    }
    hideTimer = null;
    //the Early/Late line goes with it, being inside the word's block; the combo stays
    type = '';
  }

  // Run untracked (see the effect below), so that whatever it reads, the effect depends on the score
  // alone.
  function showLatest() {
    const latest = vsrgPlayerStore.score.lastScore;
    type = latest.type;
    timing = latest.timing;
    if (latest.type === '') return;
    hideAt = performance.now() + SHOWN_FOR_MS;
    if (hideTimer === null) hideTimer = setTimeout(hideWhenDue, SHOWN_FOR_MS);
    if (word !== undefined && coloredAs !== latest.type) {
      coloredAs = latest.type;
      word.style.setProperty('color', JUDGMENT_COLORS[latest.type]);
    }
    const tilt = Math.floor(Math.random() * 25 - 12.5) - LEAST_TILT_DEG;
    keyframes[0].transform = restingAt;
    keyframes[1].transform = POPPED[tilt];
    keyframes[3].transform = RESTING[tilt];
    restingAt = RESTING[tilt];
    if (pop === null) return;
    pop.effect.setKeyframes(keyframes);
    //from the start whatever state it is in (running, finished or never played): a seek and a play,
    //neither of which needs the layout
    pop.animation.currentTime = 0;
    pop.animation.play();
  }

  onMount(() => {
    const el = word;
    // Web Animations is in every browser the app supports; a DOM without it (jsdom) shows the
    // judgments without the pop
    if (el !== undefined && typeof KeyframeEffect === 'function') {
      const effect = new KeyframeEffect(el, keyframes, {
        duration: POP_MS,
        easing: 'ease-out',
        fill: 'forwards',
      });
      pop = { effect, animation: new Animation(effect, document.timeline) };
    }
    return () => {
      pop?.animation.cancel();
      pop = null;
      if (hideTimer !== null) clearTimeout(hideTimer);
      hideTimer = null;
    };
  });

  // EVERY CHANGE TO THE SCORE POPS ITS LATEST JUDGMENT: reading the score subscribes to the store's
  // change counter rather than to a field, so two identical judgments in a row (two misses) are two
  // pops, and several judgments in one frame are one. Declared after onMount so that its first run
  // finds the animation made.
  //
  // QUIRK (kept): that includes the results panel opening (showScore), which changes no judgment. It
  // shows the run's last judgment again, popping, for another SHOWN_FOR_MS, even when it had already
  // gone blank: what this readout has always done as the panel opens. A reset (a new run, a Retry)
  // leaves the latest judgment empty, which blanks the word and pops nothing.
  $effect(() => {
    void vsrgPlayerStore.score;
    untrack(showLatest);
  });
</script>

<!-- Rendered into VsrgPlayerCanvas's snippet slot, so the offsets below are the PLAY COLUMN's, not
     the page's. -->
<div bind:this={word} class="vsrg-floating-score">
  {#if type}
    {t(`vsrg_player:${type}`)}
    <!-- FAST and SLOW, as the lane games print them under a judgment: which way a press was off, so
         a player who is always a little late can see it and not only lose Amazings. Not for an
         Amazing or a miss (the store leaves `timing` empty for those). -->
    {#if timing}
      <span class={['vsrg-floating-timing', `vsrg-floating-timing-${timing}`]}>
        {t(`vsrg_player:${timing}`)}
      </span>
    {/if}
  {/if}
</div>
<!-- goes blank the moment the result panel opens: that panel prints the run's PEAK combo, while
     this corner holds whatever the last judgment left behind (0 if the run ended on a miss), so
     keeping both up puts two disagreeing numbers on screen with only one of them labelled. -->
<div class="vsrg-floating-combo">
  {#if combo > 0 && !resultsOpen}
    {combo}x
  {/if}
</div>

<style>
  /* z-index is load-bearing, not decoration: VsrgPlayerRenderer appends the pixi <canvas> to this
     same wrapper AFTER this markup, and with both at z-index auto tree order wins, so a falling hit
     object would paint straight over the readouts. The countdown gets away without one only
     because the scene is still empty while it shows. */
  .vsrg-floating-score,
  .vsrg-floating-combo {
    position: absolute;
    z-index: 1;
    pointer-events: none;
    font-weight: bold;
    text-shadow: 0 0 0.22em var(--vsrg-playfield);
  }

  /* the judgment now takes the slot the combo vacated. Still a fixed-width centred box rather than
     a full-width one: the pop animation rotates about the element's centre, and a box as wide as
     the column would swing the text across it instead of tilting it in place. */
  .vsrg-floating-score {
    top: 30%;
    width: 12rem;
    left: calc(50% - 6rem);
    text-align: center;
    font-size: 2.4rem;
  }

  /* its own colours, not the judgment's (which the word takes): early and late have to be told
     apart at a glance whatever the judgment was, so cool for early and warm for late, as the lane
     games colour them */
  .vsrg-floating-timing {
    display: block;
    font-size: 0.45em;
    letter-spacing: 0.05em;
  }

  .vsrg-floating-timing-early {
    color: color-mix(in srgb, #8ec5ff, var(--vsrg-playfield-text) var(--vsrg-judgment-text-mix));
  }

  .vsrg-floating-timing-late {
    color: color-mix(in srgb, #ffb26b, var(--vsrg-playfield-text) var(--vsrg-judgment-text-mix));
  }

  /* the column's own top-left corner, which is only addressable from inside the canvas wrapper */
  .vsrg-floating-combo {
    top: 0.5rem;
    left: 0.75rem;
    text-align: left;
    font-size: 2.4rem;
    opacity: 0.8;
  }

  @media only screen and (max-width: 920px) {
    .vsrg-floating-score {
      top: 20%;
      font-size: 1.8rem;
    }

    .vsrg-floating-combo {
      font-size: 1.8rem;
    }
  }

  /* Upright the column is the whole width on a phone, so its top-left corner is also the window's,
     where the menu's opener sits (2.5rem wide, 0.5rem in: VsrgPlayerMenu). The combo starts past
     the opener by its usual 0.75rem, less whatever margin the column already has on a window wider
     than its 35rem cap (a portrait tablet), where the two never meet and it keeps its 0.75rem. */
  @media screen and (orientation: portrait) {
    .vsrg-floating-combo {
      left: max(0.75rem, 3.75rem - max(0rem, (100vw - 35rem) / 2));
    }
  }
</style>
