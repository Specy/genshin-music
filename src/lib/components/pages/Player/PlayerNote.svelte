<script lang="ts">
  import { game } from '$game';
  import { SUSTAIN_VISUAL_THRESHOLD_MS } from '$core/legacyConfig';
  import { ThemeProvider as theme } from '$core/theme/ThemeProvider.svelte';
  import { preventDefault } from '$core/utils/Utilities';
  import type { ObservableNote } from '$lib/audio/Instrument.svelte';
  import type { InstrumentName, NoteStatus } from '$core/types';
  import type { ShapeDefinition } from '$lib/games/types';
  import type { ApproachingNote } from '$core/Songs/SongClasses';
  import GenshinNoteBorder from '$cmp/GenshinNoteBorder.svelte';
  import SvgNote from '$cmp/SvgNote.svelte';
  import NoteLabel, { type NoteLabelValue } from '$cmp/NoteLabel.svelte';
  import { suppressNativeTouch } from '$cmp/suppressNativeTouch';
  import { RING_SCALE, RING_STROKE, RING_VIEWBOX, ringGeometry } from '$lib/games/noteShape';

  let {
    note,
    shape,
    data,
    approachingNotes,
    noteText,
    hideNote,
    handleClick,
    handleRelease,
  }: {
    note: ObservableNote;
    /**
     * The Shape this button is drawn in (ADR-0005): the authority on the keyboard's geometry
     * and silhouette, handed down as an object rather than re-derived from the instrument
     * name — so the overlays below can't describe a different keyboard from the one on screen.
     */
    shape: ShapeDefinition;
    data: {
      approachRate: number;
      instrument: InstrumentName;
      /** Whether the theme's accent is the game's own: only then do instrument colours apply. */
      accentIsDefault: boolean;
      /** The accent with its hue turned half way round, the second row's circle colour. */
      oppositeAccent: string;
    };
    approachingNotes: ApproachingNote[];
    noteText: NoteLabelValue;
    hideNote: boolean;
    handleClick: (note: ObservableNote) => void;
    handleRelease?: (note: ObservableNote) => void;
  } = $props();

  function getTextColor() {
    const noteBg = theme.get('note_background');
    if (game.features.hasNoteFrame) {
      if (noteBg.luminosity() > 0.65) {
        return game.themes.baseConfig.text.note;
      } else {
        return noteBg.isDark()
          ? game.themes.baseConfig.text.light
          : game.themes.baseConfig.text.dark;
      }
    } else {
      return noteBg.isDark() ? game.themes.baseConfig.text.light : game.themes.baseConfig.text.dark;
    }
  }

  //banded by the row the button is DRAWN on, so the bands read across the keyboard on screen.
  //Asked of the Shape rather than of game.notes.perRow (the Song Grid's width): identical on
  //a full-size keyboard, where the two are the same number, and right on a narrower one -
  //a 2x4 drum kit used to be banded in sevens while being laid out in fours.
  function getApproachCircleColor(index: number) {
    const row = Math.floor(index / shape.columns);
    if (row === 0) return 'var(--accent)';
    if (row === 1) return data.oppositeAccent;
    if (row === 2) return 'var(--accent)';
    return 'var(--accent)';
  }

  function isNext(status: NoteStatus, disabled: boolean) {
    return !disabled && (status === 'toClickNext' || status === 'toClickAndNext');
  }

  //the next-note ring (ThemeVars' NEXT-NOTE RING): a framed key draws it on its frame; a key
  //with no frame gets the inset ring of .note-next-ring instead
  function parseBorderFill(status: NoteStatus, disabled: boolean) {
    if (disabled) return 'var(--note-border-fill)';
    if (status === 'clicked') return 'transparent';
    if (isNext(status, disabled)) return 'var(--next-ring)';
    return 'var(--note-border-fill)';
  }

  function parseClass(status: NoteStatus, disabled: boolean, otherLayer: boolean) {
    if (disabled) {
      switch (status) {
        case 'clicked':
          return 'click-event';
        default:
          return '';
      }
    }
    //the song's first layer and its later ones are drawn in two colours (ThemeVars' LAYER
    //COLOURS): two-layer sheets put one hand on each layer
    const layer = otherLayer ? 'other' : 'main';
    const nextRing = game.features.hasNoteFrame ? '' : 'note-next-ring';
    switch (status) {
      case 'clicked':
        return `click-event click-event-${layer}`;
      case 'toClick':
        return `note-to-click note-to-click-${layer}`;
      case 'toClickNext':
        return nextRing;
      case 'toClickAndNext':
        return `note-to-click note-to-click-${layer} ${nextRing}`;
      case 'approach-wrong':
        return 'click-event approach-wrong';
      case 'approach-correct':
        return 'click-event approach-correct';
      default:
        return '';
    }
  }

  const textColor = $derived(getTextColor());
  //THE PRESS IS DRAWN OVER THE SONG'S STATUS (NoteDataState.pressed): while the player's own press
  //lasts the key shows as clicked, in the main layer colour as a live press always was, and the
  //to-click state underneath comes back when it ends. An approach verdict outranks it - that
  //red or green is the answer to the very press.
  const showsPress = $derived(
    note.data.pressed &&
      note.data.status !== 'approach-wrong' &&
      note.data.status !== 'approach-correct'
  );
  const status: NoteStatus = $derived(showsPress ? 'clicked' : note.data.status);
  const otherLayer = $derived(!showsPress && note.data.otherLayer);
  //an instrument's own flash colour stands for the main layer only: a later layer's flash has to
  //stay told apart from it
  const clickColor = $derived(
    otherLayer ? undefined : game.instruments.data[data.instrument]?.clickColor
  );
  //a press lights at once; `delay` is how the key fades back out of it, or into the to-click
  //colour a practice repaint left underneath
  const backgroundDelay = $derived(showsPress ? 0 : note.data.delay);
  //a framed key draws no CSS border (its class sets `border: none`; the frame is
  //GenshinNoteBorder), so a border-color transition there only kept the property listed
  const borderColorTransition = game.features.hasNoteFrame ? '' : ', border-color 100ms';
  const transitionStyle = $derived(
    `background-color ${backgroundDelay}ms  ${backgroundDelay === game.notes.animationDelayMs ? 'ease' : 'linear'} , transform 0.15s${borderColorTransition}`
  );
  const noteClassName = $derived(
    `${game.notes.cssClasses.note} ${parseClass(status, hideNote, otherLayer)}`
  );
  const noteBackgroundColor = $derived(
    clickColor && status === 'clicked' && data.accentIsDefault ? clickColor : undefined
  );
  const borderFill = $derived(parseBorderFill(status, hideNote));
  const svgBackground = $derived(
    status === 'clicked'
      ? clickColor && data.accentIsDefault
        ? clickColor
        : otherLayer
          ? 'var(--layer-other)'
          : 'var(--layer-main)'
      : 'var(--note-background)'
  );
  const animationBorderColor = $derived(
    clickColor && data.accentIsDefault ? clickColor : otherLayer ? 'var(--layer-other)' : undefined
  );
  //the hold ring traces the silhouette of the layout being played, so it never reads as a
  //foreign shape laid over the keyboard - taken from the Shape this button is drawn in, the
  //same object the arrangement itself used.
  const ring = $derived(ringGeometry(shape.noteShape));

  /** The pointer pressing this button, if any. */
  let activePointerId: number | null = null;

  /**
   * Only the pointer that pressed may release. `pointerleave` fires for pointers that never
   * pressed — a mouse merely crossing the keyboard — and that stray release used to close the
   * recorded note and cut the sustain of a note being held by the PC keyboard or MIDI.
   */
  function endPointerPress(pointerId: number) {
    if (activePointerId !== pointerId) return;
    activePointerId = null;
    handleRelease?.(note);
  }
</script>

<button
  {@attach suppressNativeTouch}
  onpointerdown={(e) => {
    e.preventDefault();
    activePointerId = e.pointerId;
    handleClick(note);
  }}
  onpointerup={(e) => endPointerPress(e.pointerId)}
  onpointerleave={(e) => endPointerPress(e.pointerId)}
  onpointercancel={(e) => endPointerPress(e.pointerId)}
  oncontextmenu={preventDefault}
  class="button-hitbox-bigger"
>
  {#each approachingNotes as approachingNote (approachingNote.id)}
    <!-- held notes get a dashed outer ring plus their hold length as the "keep it pressed for N seconds" cue -->
    <div
      class={game.notes.cssClasses.approachCircle}
      style="animation:approach {data.approachRate}ms linear;border-color:{getApproachCircleColor(
        approachingNote.index
      )};{approachingNote.duration >= SUSTAIN_VISUAL_THRESHOLD_MS
        ? `outline:2px dashed ${getApproachCircleColor(approachingNote.index)};outline-offset:3px;display:flex;align-items:center;justify-content:center`
        : ''}"
    >
      {#if approachingNote.duration >= SUSTAIN_VISUAL_THRESHOLD_MS}
        <span
          style="font-size:0.65rem;font-weight:bold;color:{getApproachCircleColor(
            approachingNote.index
          )};pointer-events:none"
        >
          {(approachingNote.duration / 1000).toFixed(1)}s
        </span>
      {/if}
    </div>
  {/each}
  {#if note.data.holdTimerMs > 0}
    <!-- keyed on holdTimerId so re-pressing the same button restarts the sweep instead of
             leaving the previous (already unwound) animation in place -->
    {#key note.data.holdTimerId}
      <svg
        class="hold-release-ring"
        viewBox="0 0 {RING_VIEWBOX} {RING_VIEWBOX}"
        style="--ring-scale:{RING_SCALE};--ring-stroke:{RING_STROKE}"
        aria-hidden="true"
      >
        <path class="hold-release-ring-track" d={ring.d} />
        <path
          class="hold-release-ring-progress"
          d={ring.d}
          style="--ring-perimeter:{ring.perimeter};stroke-dasharray:{ring.perimeter};animation-duration:{note
            .data.holdTimerMs}ms"
        />
      </svg>
    {/key}
  {/if}
  {#if note.data.animationId !== 0}
    <!-- {#key} forces a fresh DOM node per animationId so the CSS pulse animation restarts on
             every click - an unchanged element wouldn't replay it. -->
    {#key note.data.animationId}
      <div
        class={game.notes.cssClasses.noteAnimation}
        style={animationBorderColor ? `border-color:${animationBorderColor}` : ''}
      ></div>
    {/key}
  {/if}
  <div
    class={noteClassName}
    style="transition:{transitionStyle};{noteBackgroundColor
      ? `background-color:${noteBackgroundColor}`
      : ''}"
  >
    {#if game.features.hasNoteFrame}
      <GenshinNoteBorder class="genshin-border" fill={borderFill} />
    {/if}
    <SvgNote
      name={note.noteImage}
      color={data.accentIsDefault ? game.instruments.data[data.instrument]?.fill : undefined}
      background={svgBackground}
    />
    {#if note.data.holdMs > 0 && !hideNote}
      <!-- practice hold hint: this note should be kept pressed -->
      <div
        style="z-index:2;position:absolute;bottom:6%;left:20%;right:20%;height:0.25rem;border-radius:0.2rem;background-color:var(--accent);pointer-events:none"
      ></div>
    {/if}
    <div class={game.notes.cssClasses.noteName} style="color:{textColor}">
      <NoteLabel label={noteText} />
    </div>
  </div>
</button>

<style>
  /* Practice-mode release ring: unwinds over a held note's remaining duration so the player
     knows when to lift. Drawn well outside the button because on touch the finger covers the
     button (and everything under it) for the whole hold. Its motion is a *sweep* where the
     approach circle's is a *scale*, so the two never read as the same signal. */
  .hold-release-ring {
    position: absolute;
    left: 0;
    right: 0;
    top: 0;
    bottom: 0;
    /* --ring-scale / --ring-stroke are set on the element from RING_SCALE / RING_STROKE in
       $lib/games/noteShape.ts — tune them there, not here. The literals are fallbacks only,
       for the case where the custom property never arrives. */
    transform: scale(var(--ring-scale, 1.3));
    transform-origin: 50% 50%;
    pointer-events: none;
    overflow: visible;
    /* above .note (z-index 10): at any scale that clears a fingertip the ring reaches into the
       neighbouring buttons, so it has to win against them or it reads as broken rather than
       merely overlapping. */
    z-index: 11;
  }

  .hold-release-ring path {
    fill: none;
    stroke-width: var(--ring-stroke, 4);
    stroke-linecap: round;
    /* No rotation to move the sweep's origin: ringGeometry() emits every outline starting at
       top centre already. Rotating would spin a rounded square into a diamond. */
  }

  .hold-release-ring-track {
    stroke: var(--accent);
    opacity: 0.25;
  }

  .hold-release-ring-progress {
    stroke: var(--accent);
    /* --ring-perimeter and the matching stroke-dasharray are set per element: each silhouette
       has its own outline length, and the sweep has to run exactly one lap of it. */
    animation: hold-release-ring linear forwards;
  }

  @keyframes hold-release-ring {
    from {
      stroke-dashoffset: 0;
    }
    to {
      stroke-dashoffset: var(--ring-perimeter);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    /* the ring is information, not decoration - keep it, just drop the easing-free sweep to a
       stepped countdown so it still communicates remaining time without continuous motion */
    .hold-release-ring-progress {
      animation-timing-function: steps(8);
    }
  }
</style>
