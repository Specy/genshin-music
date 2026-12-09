<script module lang="ts">
  import { Instrument } from '$lib/audio/Instrument.svelte';

  // Module-scope so it's one shared singleton across every rendered frame (this component is
  // instantiated once per chunk, often dozens of times per page) rather than rebuilt per instance.
  const baseInstrument = new Instrument();
</script>

<script lang="ts">
  import { game } from '$game';
  import { SUSTAIN_VISUAL_THRESHOLD_MS } from '$core/legacyConfig';
  import type { Chunk } from '$core/Songs/VisualSong';
  import type { NoteNameType } from '$lib/games/types';
  import NoteLabel, { noteLabel } from '$cmp/NoteLabel.svelte';
  import { cn, cs } from '$core/utils/Utilities';

  // One note-grid "frame" tile - the small per-chunk sheet-music preview block rendered under
  // the player keyboard (fed RecordedSong chunks, duck-typed against this file's `Chunk` type).
  // CSS paints the empty-dot lattice; only filled notes render as explicitly placed grid children.
  let {
    chunk,
    rows,
    hasText,
    keyboardLayout,
    selected,
  }: {
    chunk: Chunk;
    rows: number;
    hasText: boolean;
    keyboardLayout: NoteNameType;
    selected?: boolean;
  } = $props();

  const columnsPerRow = $derived(game.notes.perRow);
  const filledNotes = $derived.by(() => {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- transient local accumulator, never UI-observed
    const byButton = new Map<number, { held: boolean; otherLayer: boolean }>();
    const max = columnsPerRow * rows;
    chunk.notes.forEach((note) => {
      //`displayButton`, resolved once at queue-build by resolvePlayerNoteButtons, which owns
      //this coordinate outright: the note's OWN track instrument's button (ADR-0004 keeps these
      //frames own-button), with the grid row a Stranded Note draws on as its own fallback. There
      //is no second answer to compute here — a Note Number means nothing without the track's
      //instrument and Basepoint, neither of which this frame has (ADR-0007). Deliberately NOT
      //the note's `keyboardButton`: that is the key on the player's on-screen keyboard, a
      //different coordinate space (see RecordedNote), and these frames are not that keyboard.
      const button = note.displayButton;
      if (button < 0 || button >= max) return;
      const seen = byButton.get(button);
      byButton.set(button, {
        held: note.duration >= SUSTAIN_VISUAL_THRESHOLD_MS || (seen?.held ?? false),
        //one button pressed by both hands at once is drawn as the main hand's
        otherLayer: note.trackIndex > 0 && (seen?.otherLayer ?? true),
      });
    });
    return [...byButton.entries()].map(([button, { held, otherLayer }]) => ({
      button,
      held,
      otherLayer,
      row: Math.floor(button / columnsPerRow) + 1,
      column: (button % columnsPerRow) + 1,
    }));
  });
  // cs() returns a CSSProperties-shaped object; Svelte's style attribute is string-only, so only
  // the one property this call produces is read directly rather than stringifying the whole object.
  // The edge ring (an outline over the border's outer pixel) takes the same colour, so the current
  // frame's accent mark keeps the border's full width.
  const borderColor = $derived(cs([selected, { borderColor: 'var(--accent)' }]).borderColor);
</script>

<div
  class={cn(
    'frame-outer-smaller',
    [chunk.notes.length === 0, 'visualizer-ball'],
    [keyboardLayout === '1 2 3', 'jianpu-mode']
  )}
  style={borderColor ? `border-color:${borderColor};outline-color:${borderColor}` : ''}
>
  {#if chunk.notes.length === 0}
    <div></div>
  {:else}
    <div class="visualizer-frame">
      {#each filledNotes as note (note.button)}
        <div
          class={[
            'frame-note-s',
            note.held && 'frame-note-held',
            note.otherLayer && 'frame-note-other-layer',
          ]}
          style="grid-row:{note.row};grid-column:{note.column}"
        >
          {#if hasText}
            <NoteLabel
              side="1.2em"
              label={noteLabel(
                baseInstrument.getNoteText(note.button, keyboardLayout, 'C'),
                keyboardLayout
              )}
            />
          {/if}
        </div>
      {/each}
    </div>
  {/if}
</div>

<style>
  .visualizer-frame {
    width: 94%;
    height: 90%;
    position: absolute;
    top: 5%;
    left: 3%;
    display: grid;
    grid-template-columns: repeat(var(--sheet-cols, 7), 1fr);
    grid-template-rows: repeat(3, 1fr);
    justify-items: center;
    align-items: center;
    background-image: radial-gradient(
      circle closest-side,
      var(--sheet-dot-color, var(--primary)) calc(var(--sheet-dot-r, 25%) - 0.5px),
      transparent var(--sheet-dot-r, 25%)
    );
    background-size: calc(100% / var(--sheet-cols, 7)) calc(100% / 3);
    print-color-adjust: exact;
    -webkit-print-color-adjust: exact;
  }

  /* Its edge, a 1px ring, as SheetFrame2's frames wear (see the reason there): an outline pulled
     1px in, the frame's own outermost pixel, so it takes none of the grid's 0.2rem gap, and the
     border stays the current frame's accent mark. A rest is a bare dot, with none. */
  .frame-outer-smaller {
    border-radius: 0.4rem;
    background-color: var(--primary);
    width: 100%;
    height: 100%;
    border: solid var(--primary) 0.18rem;
    outline: 1px solid var(--sheet-frame-edge, var(--primary-layer-20));
    outline-offset: -1px;
    padding-bottom: 49%;
    position: relative;
  }

  /* WHERE AN OUTLINE IS DRAWN SQUARE (Safari before 16.4, Chrome before 94, Firefox before 88): the
     ring as a box-shadow outside the frame, with the frame 1px in from its cell on every side to
     leave it the room, so the space between two rings is still the grid's whole gap. `lh` came in
     the same Safari release as rounded outlines and later than them in the other browsers, so a
     browser that knows it draws them rounded. Before .visualizer-ball, which takes the ring off a
     rest again by winning the tie. */
  @supports not (width: 1lh) {
    .frame-outer-smaller {
      outline: none;
      box-shadow: 0 0 0 1px var(--sheet-frame-edge, var(--primary-layer-20));
      margin: 1px;
      width: calc(100% - 2px);
    }
  }

  .frame-note-s {
    border-radius: 0.2rem;
    width: 80%;
    height: 80%;
    font-size: calc(0.6rem * var(--jianpu-label-scale, 1));
    display: flex;
    justify-content: center;
    align-items: center;
    position: relative;
    /* ThemeVars' LAYER COLOURS: the song's first layer here, a later one below */
    background-color: var(--layer-main);
    color: var(--layer-main-text);
  }

  .frame-note-other-layer {
    background-color: var(--layer-other);
    color: var(--layer-other-text);
  }

  /* held-note marker (Duration over the visual threshold) — replaces the inline-styled div */
  .frame-note-held::after {
    content: '';
    position: absolute;
    bottom: 8%;
    left: 22%;
    right: 22%;
    height: 0.14rem;
    border-radius: 1rem;
    background-color: currentColor;
    opacity: 0.75;
    pointer-events: none;
  }

  .visualizer-ball {
    display: flex;
    justify-content: center;
    align-items: center;
    height: 100%;
    border-color: transparent;
    background-color: transparent;
    outline: none;
    box-shadow: none;
  }

  .visualizer-ball div {
    width: 0.5rem;
    height: 0.5rem;
    position: absolute;
    top: calc(50% - 0.25rem);
    left: calc(50% - 0.25rem);
    background-color: #606876;
    border-radius: 50%;
    opacity: 0.5;
  }

  @media print {
    .frame-note-s {
      border-radius: 2px;
    }

    .visualizer-frame {
      --sheet-dot-color: black;
    }

    .visualizer-ball {
      border: none !important;
    }

    .frame-outer-smaller {
      box-shadow: none;
      outline: none;
    }
  }
</style>
