<script module lang="ts">
  import { Instrument } from '$lib/audio/Instrument.svelte';

  // Own module-scope singleton (see SheetFrame.svelte) - a separate Instrument instance, not
  // shared with that file's baseInstrument.
  const baseInstrument = new Instrument();
</script>

<script lang="ts">
  import { game } from '$game';
  import type { TempoChunk } from '$core/Songs/VisualSong';
  import type { NoteNameType } from '$lib/games/types';
  import NoteLabel, { noteLabel } from '$cmp/NoteLabel.svelte';

  // The tempo-bracketed sheet-music frame row the sheet-visualizer page renders - one call per
  // `VisualSong` chunk, each producing 1+ column tiles (tempo-changer brackets can group several
  // `TempoChunkColumn`s into one visual chunk).
  let {
    chunk,
    rows,
    keyboardLayout,
    colorByRow,
    from = 0,
    to,
    offset = 0,
    section = null,
    frameLabel,
  }: {
    chunk: TempoChunk;
    rows: number;
    keyboardLayout: NoteNameType;
    /**
     * The "different colour rows" setting: each keyboard row in its own colour, read from the
     * host's `--sheet-row-color-N`. Off, the notes are coloured by layer instead.
     */
    colorByRow: boolean;
    /**
     * The chunk's columns drawn here, `from` up to `to` (its end when left out): a host that groups
     * its frames in blocks draws a chunk that straddles two of them in two parts. A part keeps its
     * place in the bracket, so only the chunk's own first and last columns are rounded.
     */
    from?: number;
    to?: number;
    /** Where the cell of column `from` stands in the whole sheet's drawing order, which `section` counts in. */
    offset?: number;
    /**
     * The part of the song a listen plays, by the first and last of its frames in the whole sheet's
     * drawing order: a bracket at each end, the frames outside it dimmed. Null for none.
     */
    section?: { readonly first: number; readonly last: number } | null;
    /**
     * Each frame a button of this name, which a host's own handler on the sheet answers (the Sheet
     * Visualizer's frame menu); left out, the frames are only drawn.
     */
    frameLabel?: string;
  } = $props();

  function getBackgroundColor(tempoChanger: number) {
    if (tempoChanger === 0) return 'transparent';
    return `var(--tempo-changer-${tempoChanger})`;
  }

  function getBorderStyle(index: number, total: number): string {
    if (index === 0) {
      return 'border-top-left-radius:0.5rem;border-bottom-left-radius:0.5rem';
    } else if (index === total - 1) {
      return 'border-top-right-radius:0.5rem;border-bottom-right-radius:0.5rem';
    }
    return '';
  }

  const columnsPerRow = $derived(game.notes.perRow);
  // Produces the {column, filledNotes, outerStyle} triples the template below iterates; outerStyle
  // folds the background/getBorderStyle(...) values into one CSS-text string per column so the
  // template attribute stays a simple single-expression interpolation.
  const columnsWithNotes = $derived.by(() => {
    return chunk.columns.map((column, i) => {
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- transient local accumulator, never UI-observed
      const byCell = new Map<number, { held: boolean; otherLayer: boolean }>();
      const max = columnsPerRow * rows;
      column.notes.forEach((note) => {
        const cell = note.note;
        if (cell < 0 || cell >= max) return;
        const seen = byCell.get(cell);
        byCell.set(cell, {
          held: note.held || (seen?.held ?? false),
          otherLayer: note.otherLayer && (seen?.otherLayer ?? true),
        });
      });
      const filledNotes = [...byCell.entries()].map(([cell, { held, otherLayer }]) => {
        const rowIndex = Math.floor(cell / columnsPerRow);
        return {
          cell,
          held,
          otherLayer,
          rowIndex,
          gridRow: rowIndex + 1,
          gridColumn: (cell % columnsPerRow) + 1,
        };
      });
      const background =
        chunk.columns.length - 1 === i && chunk.endingTempoChanger !== chunk.tempoChanger
          ? `linear-gradient(to right, ${getBackgroundColor(chunk.tempoChanger)} 50%, ${getBackgroundColor(chunk.endingTempoChanger)} 50%)`
          : getBackgroundColor(chunk.tempoChanger);
      const outerStyle = `background:${background};${getBorderStyle(i, chunk.columns.length)}`;
      return { index: i, column, filledNotes, outerStyle };
    });
  });
  const drawn = $derived(
    from === 0 && to === undefined ? columnsWithNotes : columnsWithNotes.slice(from, to)
  );
</script>

{#each drawn as { index, column, filledNotes, outerStyle } (index)}
  {@const frame = offset + index - from}
  <svelte:element
    this={frameLabel === undefined ? 'div' : 'button'}
    type={frameLabel === undefined ? undefined : 'button'}
    aria-label={frameLabel}
    aria-haspopup={frameLabel === undefined ? undefined : 'menu'}
    class={[
      'frame-outer-background',
      keyboardLayout === '1 2 3' && 'jianpu-mode',
      frameLabel !== undefined && 'frame-button',
      section !== null && (frame < section.first || frame > section.last) && 'frame-outside',
      section !== null && frame === section.first && 'frame-section-first',
      section !== null && frame === section.last && 'frame-section-last',
    ]}
    style={outerStyle}
  >
    <div class={['frame-outer', column.notes.length === 0 && 'visualizer-ball']}>
      <!-- Dead code, deliberately kept inert (disabled in old too, never rendered either
                 way): a never-finished "emptyAhead" hourglass-icon counter. Not a cleanup miss -
                 check with product before deleting or reviving it. -->
      {#if column.notes.length === 0}
        <div></div>
      {:else}
        <div class="visualizer-frame">
          {#each filledNotes as f (f.cell)}
            <div
              class={[
                'frame-note-s',
                f.held && 'frame-note-held',
                !colorByRow && f.otherLayer && 'frame-note-other-layer',
              ]}
              style="grid-row:{f.gridRow};grid-column:{f.gridColumn}{colorByRow
                ? `;background-color:var(--sheet-row-color-${f.rowIndex})`
                : ''}"
            >
              {#if keyboardLayout !== 'No Text'}
                <NoteLabel
                  side="1.2em"
                  label={noteLabel(
                    baseInstrument.getNoteText(f.cell, keyboardLayout, 'C'),
                    keyboardLayout
                  )}
                />
              {/if}
            </div>
          {/each}
        </div>
      {/if}
    </div>
  </svelte:element>
{/each}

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

  /* A FRAME'S HEIGHT IS ITS WIDTH'S, through its shape, never its contents': the frame's own box
     decides it, so a host that skips drawing frames off the screen (the Sheet Visualizer's blocks,
     content-visibility) can tell their height without drawing them, and a frame drawn as it comes
     into sight does not change the page's height. `--sheet-frame-ratio` is the host's to set when it
     needs the number too; 1.5 is near the old padding-drawn shape at the sizes a sheet is read at. */
  .frame-outer-background {
    position: relative;
    width: 100%;
    aspect-ratio: var(--sheet-frame-ratio, 1.5);
    padding: 0.25rem;
  }

  /* A frame that opens its menu: the button's own look taken away, so it is drawn as the frame. */
  .frame-button {
    display: block;
    margin: 0;
    border: none;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }

  .frame-button:focus-visible {
    outline: 2px solid var(--icon-color, var(--accent));
    outline-offset: -2px;
    border-radius: 0.5rem;
  }

  /* THE SECTION, as the Player's sheet draws it: frames outside it dimmed, still pressable, and a
     bracket in the accent around its first and last frames, in the room the cell's padding leaves
     around the frame (a block of frames clips what goes past it, content-visibility). */
  .frame-outside {
    opacity: 0.45;
  }

  .frame-section-first::before,
  .frame-section-last::after {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    width: 32%;
    border: 0.15rem solid var(--accent);
    pointer-events: none;
  }

  .frame-section-first::before {
    left: 0;
    border-right: none;
    border-radius: 0.55rem 0 0 0.55rem;
  }

  .frame-section-last::after {
    right: 0;
    border-left: none;
    border-radius: 0 0.55rem 0.55rem 0;
  }

  /* THE FRAME'S FILL IS THE HOST'S TO CHOOSE, through `--sheet-frame-fill` (a frame with notes)
     and `--sheet-rest-fill` (a rest's, bare unless set), and never by a rule of its own on these
     elements: such a rule ties with the heard frame's outline below, and wherever the host's
     stylesheet came later the outline was gone.
     ITS EDGE, a 1px ring in the primary a step toward contrast (lighter on a dark theme, darker
     on a light one), so a frame reads off the panel under it (user, 2026-12-08): a ring and not
     the border, which stays the heard frame's accent mark, and which would change the frame's
     size. The ring is an outline pulled 1px in, the frame's own outermost pixel, so it takes
     none of the room between frames (user, 2026-12-09: outside, it had eaten most of the
     Player's 0.2rem gap); the heard frame's outline turns accent with its border, so the mark
     keeps the border's full width. The Player's frames (SheetFrame) wear the same. A rest's frame
     has one only where the host draws it as a tile (`--sheet-rest-edge`, with its
     `--sheet-rest-fill`). Where outlines are drawn square, see the @supports below. */
  .frame-outer {
    border-radius: 0.4rem;
    background-color: var(--sheet-frame-fill, var(--primary));
    width: 100%;
    height: 100%;
    border: solid var(--sheet-frame-fill, var(--primary)) 0.18rem;
    outline: 1px solid var(--sheet-frame-edge, var(--primary-layer-20));
    outline-offset: -1px;
    position: relative;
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
    /* ThemeVars' LAYER COLOURS: the song's first layer here, a later one below. The row
       colours, when they are on, are set on the element instead. */
    background-color: var(--layer-main);
    color: var(--layer-main-text);
  }

  .frame-note-other-layer {
    background-color: var(--layer-other);
    color: var(--layer-other-text);
  }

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
    border-color: var(--sheet-rest-fill, transparent);
    background-color: var(--sheet-rest-fill, transparent);
    outline-color: var(--sheet-rest-edge, transparent);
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

  /* WHERE AN OUTLINE IS DRAWN SQUARE (Safari before 16.4, Chrome before 94, Firefox before 88): the
     ring as a box-shadow outside the frame, as it was first drawn; the cell's 0.25rem padding has
     the room for it. `lh` came in the same Safari release as rounded outlines and later than them
     in the other browsers, so a browser that knows it draws them rounded. After the two rules it
     replaces, so it wins the ties with them. */
  @supports not (width: 1lh) {
    .frame-outer {
      outline: none;
      box-shadow: 0 0 0 1px var(--sheet-frame-edge, var(--primary-layer-20));
    }

    .visualizer-ball {
      box-shadow: 0 0 0 1px var(--sheet-rest-edge, transparent);
    }
  }

  /* THE MARK OF A LISTEN (sheetFollow.svelte.ts puts data-heard on the cell heard): the frame is
     outlined in the accent, as the Player marks its current one, a rest's empty frame too, its
     dot left as it is, so the mark is seen to wait through a rest for as long as it lasts. With
     the playhead (the Playhead setting, SheetVisualizerSettings) only a frame with notes is marked:
     through a rest the mark stays on the last one heard, and the playhead shows the rest go by. */
  .frame-outer-background:global([data-heard]) .frame-outer {
    border-color: var(--accent);
    outline-color: var(--accent);
  }

  @media print {
    .frame-note-s {
      border-radius: 2px;
    }

    .visualizer-frame {
      --sheet-dot-color: black;
    }

    .frame-outer {
      background-color: white !important;
      border: solid 0.1rem black;
      box-shadow: none;
      outline: none;
    }

    /* nor the listen's mark: the paper is the sheet, not where a listen had got to */
    .frame-outer-background:global([data-heard]) .frame-outer {
      border-color: black;
    }

    .visualizer-ball {
      border: none !important;
    }

    /* a listen's section is the screen's: on paper every frame is the sheet */
    .frame-outside {
      opacity: 1;
    }

    .frame-section-first::before,
    .frame-section-last::after {
      display: none;
    }
  }
</style>
