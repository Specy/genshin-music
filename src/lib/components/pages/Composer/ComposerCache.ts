import { game } from '$game';
import { COMPOSER_CACHE_DATA } from '$core/legacyConfig';
import Color, { type ColorInstance } from 'color';
import { Application, Graphics, Rectangle, Texture } from 'pixi.js';
import { NoteLayer } from '$core/Songs/Layer';
import type { ComposerGridPalette } from './composerGridPalette';

const { layersCombination, breakpoints } = COMPOSER_CACHE_DATA;
const NOTES_PER_COLUMN = game.notes.perColumn;
const TEMPO_CHANGERS = game.composer.tempoChangers;
const horizontalLineBreak = game.notes.perColumn / 3;
/** The line at a column's right edge, in px; the column that ends a bar draws the wider one. */
export const GRID_LINE_WIDTH = 1;
export const GRID_BAR_LINE_WIDTH = 2;
/**
 * THE HATCH ON THE PRO VIEW'S UNAVAILABLE ROWS: one tile, a 45 degree line every this many px,
 * repeated over each row. Sparse on purpose - those rows are nearly half of a diatonic instrument's
 * grid, and a band on every one of them washed the whole grid out.
 */
export const GRID_HATCH_SPACING = 7;

/**
 * THE CUT BAND (CONTEXT.md: Cut): the columns a pending cut will move, drawn as a faint band in the
 * tools selection's colour with a dashed outline round the range - the spreadsheet's mark for cut
 * cells, and deliberately not the hatch above, which on this canvas already means "this row takes
 * no note". Static dashes: the canvas renders on demand, and marching ants would keep it rendering.
 *
 * ONE TEXTURE PER COMBINATION OF RANGE EDGES a column can carry, indexed as a bitmask - see
 * cutEdgesOf - because a column's outline depends on whether its neighbours are cut too, while the
 * column itself is the same either way.
 */
export const CUT_EDGE_LEFT = 1;
export const CUT_EDGE_RIGHT = 2;
/** The band's fill, as an alpha of the tools selection's colour - fainter than that band's own. */
const CUT_BAND_ALPHA = 0.18;
/** The outline's thickness, and the length of one dash plus its gap, in px. */
const CUT_LINE_WIDTH = 2;
const CUT_DASH_PERIOD = 10;

/**
 * The cut band texture a column takes: which ends of a run of cut columns it stands at, as an index
 * into ComposerCacheData.cut. A column whose left neighbour is not cut starts a run and carries the
 * left side of the outline; one whose right neighbour is not cut ends one and carries the right.
 */
export function cutEdgesOf(leftIsCut: boolean, rightIsCut: boolean): number {
  return (leftIsCut ? 0 : CUT_EDGE_LEFT) | (rightIsCut ? 0 : CUT_EDGE_RIGHT);
}

interface ComposerCacheProps {
  width: number;
  height: number;
  margin: number;
  timelineHeight: number;
  /**
   * ONE CELL'S HEIGHT, and with it the size of every note icon this cache bakes. Defaults to the
   * Compressed View's `height / perColumn` — the Song Grid's own row — and is passed explicitly by
   * the Pro View, whose rows are `proViewGeometry.proRowHeight` (the region over the current layer's
   * Editable Zone plus its framing, capped at the game's own note size) because its axis is
   * chromatic and framed rather than the game's 21/15-row layout. That height therefore moves with
   * the LAYER there, and the renderer rebuilds this cache when it does — the same rebuild a resize
   * takes.
   *
   * AN INPUT RATHER THAN A `proView` BRANCH INSIDE THE DRAWING: a cache instance is per view by
   * construction (a mode flip remounts the whole renderer through Composer.svelte's `{#key}`, the
   * same way a `columnsPerCanvas` change does), so the two views differ in what they ASK this class
   * for and not in what it does with the answer.
   */
  noteHeight?: number;
  /**
   * THE HORIZONTAL RULES ON A COLUMN'S BACKGROUND, as y offsets in px. Defaults to the Song Grid's
   * two group separators (at a third and two thirds of the column), which is what the Compressed
   * View has always drawn.
   *
   * The Pro View passes an EMPTY LIST: those two rules divide the grid's 21/15 rows into the game's
   * three note groups, and its axis has no such groups — the rows there are semitones, and what
   * makes them readable (octave bands, the inert rows inside the Editable Zone) is drawn per frame
   * over the background instead, because it moves with the camera and the zone.
   */
  columnLines?: number[];
  app: Application;
  colors: {
    accent: ColorInstance;
    mainLayer: ColorInstance;
    secondLayer: ColorInstance;
    /**
     * The ink an OFF-SCALE hint is drawn in ON TOP OF a filled note (see drawAccidental): the
     * theme's own readable-text answer for `composer_main_layer`, so the glyph reads in both a
     * light and a dark theme without this file deciding what "contrast" means. A note with no
     * main-layer fill draws the hint in `secondLayer` instead - the colour that instrument icon
     * is already legible in over the bar background.
     */
    accidental: ColorInstance;
    bars: typeof COMPOSER_CACHE_DATA.standards;
    /** The theme's grid colours: every column's edge line and group rules come from it. */
    grid: ComposerGridPalette;
  };
}

/**
 * OFF-SCALE HINTS (ADR-0007 / spec §11 D) are BAKED INTO THE NOTE TEXTURE, one variant per layer
 * combination per accidental, and this is the key that names them.
 *
 * Not a second sprite over the note: a column view's children are a fixed prefix plus note sprites
 * grown on demand (see ColumnView), pixi draws them in array order, and an overlay pool would have
 * to be kept last in that order for the life of the pool. Baking keeps the hint part of the note's
 * own paint - one sprite per row, unchanged child order, no invalidation channel of its own - which
 * is the NoteColumn.version repaint contract's whole requirement: the hint is a function of the same
 * (notes, instruments, Basepoint) the sprite already is.
 */
export function noteTextureKey(layerStatus: number, accidental: -1 | 0 | 1): string {
  if (accidental === 0) return `${layerStatus}`;
  return `${layerStatus}${accidental < 0 ? 'b' : '#'}`;
}

/**
 * THE CIRCLE MARK'S RADIUS (layer 3's icon), capped to the content box the other three marks
 * already share: `[margin / 2, noteWidth - margin / 2]`, which is what the filled rect, the border
 * rect and the line all span.
 *
 * The height rule is the one this icon has always had, and it stays the answer wherever it fits.
 * The width term bites only where a cell is TALLER THAN IT IS WIDE - routine in the Pro View, whose
 * rows are the Editable Zone's semitones rather than the game's 21/15 and grow further with the
 * zoom. There the height rule drew a circle wider than its own column, and the texture frame (the
 * full column) clipped it flat at the column's very edge, past the margin every other mark keeps.
 *
 * The `- 0.5` on both terms is the stroke allowance: the circle is stroked at width 1 centred on
 * the path, so half that width lies outside the radius.
 */
export function noteCircleRadius(noteWidth: number, noteHeight: number, margin: number): number {
  return Math.min(noteHeight / 3 - 0.5, (noteWidth - margin) / 2 - 0.5);
}

export type ComposerCacheData = {
  columns: Texture[];
  notes: {
    [key in string]: Texture;
  };
  standard: Texture[];
  columnsLarger: Texture[];
  standardLarger: Texture[];
  breakpoints: Texture[];
  /** The hatch tile (see GRID_HATCH_SPACING), white, to be tinted by the fill that repeats it. */
  hatch: Texture | null;
  /** The cut band, one per combination of range edges (cutEdgesOf); see CUT_EDGE_LEFT. */
  cut: Texture[];
};

export class ComposerCache {
  width: number;
  height: number;
  cache: ComposerCacheData;
  timelineHeight: number;
  margin: number;
  noteWidth: number;
  noteHeight: number;
  /** The background's horizontal rules, in px from the column's top - see ComposerCacheProps. */
  columnLines: number[];
  app: Application | null;
  colors: {
    accent: ColorInstance;
    mainLayer: ColorInstance;
    secondLayer: ColorInstance;
    accidental: ColorInstance;
    bars: { color: number }[];
    grid: ComposerGridPalette;
  };

  constructor({
    width,
    height,
    margin = 4,
    timelineHeight = 30,
    noteHeight,
    columnLines,
    app,
    colors,
  }: ComposerCacheProps) {
    this.cache = {
      columns: [],
      notes: {},
      standard: [],
      columnsLarger: [],
      standardLarger: [],
      breakpoints: [],
      hatch: null,
      cut: [],
    };
    this.width = width;
    this.height = height;
    this.timelineHeight = timelineHeight;
    this.margin = margin;
    this.noteWidth = this.width;
    this.noteHeight = noteHeight ?? this.height / NOTES_PER_COLUMN;
    //the Compressed View's own two rules, computed from the SONG GRID's row (not from noteHeight
    //above, which the Pro View replaces) so the default is the expression this class has always used
    this.columnLines =
      columnLines ?? [1, 2].map((i) => (this.height / NOTES_PER_COLUMN) * horizontalLineBreak * i);
    this.colors = colors;
    this.app = app;
    this.generate();
  }

  destroy = () => {
    this.cache.columns.forEach((e) => e.destroy(true));
    this.cache.standard.forEach((e) => e.destroy(true));
    this.cache.columnsLarger.forEach((e) => e.destroy(true));
    this.cache.standardLarger.forEach((e) => e.destroy(true));
    this.cache.breakpoints.forEach((e) => e.destroy(true));
    this.cache.hatch?.destroy(true);
    this.cache.cut.forEach((e) => e.destroy(true));
    Object.values(this.cache.notes).forEach((e) => e.destroy(true));
    this.app = null;
  };
  /**
   * The hatch tile: a white diagonal and its two neighbours, so the tile meets itself at every edge.
   * Repeating (addressMode) because a fill tiles it over a whole row.
   */
  private drawHatch = (): Texture | null => {
    if (!this.app) return null;
    const size = GRID_HATCH_SPACING;
    const g = new Graphics();
    for (const k of [-1, 0, 1]) g.moveTo(k * size, size).lineTo(k * size + size, 0);
    g.stroke({ width: 1, color: 0xffffff });
    const texture = this.app.renderer.generateTexture({
      target: g,
      resolution: window?.devicePixelRatio || 1,
      frame: new Rectangle(0, 0, size, size),
      textureSourceOptions: { scaleMode: 'linear', addressMode: 'repeat' },
    });
    g.destroy(true);
    return texture;
  };

  generate = () => {
    this.cache.hatch = this.drawHatch();
    for (let edges = 0; edges <= (CUT_EDGE_LEFT | CUT_EDGE_RIGHT); edges++) {
      const texture = this.drawCutBand(edges);
      if (texture) this.cache.cut.push(texture);
    }
    TEMPO_CHANGERS.forEach((tempoChanger) => {
      const texture = this.drawColumn(tempoChanger, false);
      if (texture) this.cache.columns.push(texture);
    });
    this.colors.bars.forEach((standardColumn) => {
      const texture = this.drawColumn(standardColumn, false);
      if (texture) this.cache.standard.push(texture);
    });
    this.colors.bars.forEach((standardColumn) => {
      const texture = this.drawColumn(standardColumn, true);
      if (texture) this.cache.standardLarger.push(texture);
    });
    layersCombination.forEach((note) => {
      //three variants of every note icon: the plain one, and the two an OFF-SCALE strand takes
      //(see noteTextureKey). The accidental is part of the icon, so it costs no extra sprite and
      //no extra repaint - only these textures, built once per cache generation like the rest.
      ([0, 1, -1] as const).forEach((accidental) => {
        const texture = this.drawNote(note, accidental);
        if (texture) this.cache.notes[noteTextureKey(note, accidental)] = texture;
      });
    });
    TEMPO_CHANGERS.forEach((tempoChanger) => {
      const texture = this.drawColumn(tempoChanger, true);
      if (texture) this.cache.columnsLarger.push(texture);
    });
    breakpoints.forEach((breakpoint) => {
      const g = new Graphics();
      const size = this.timelineHeight / 6;
      if (breakpoint.type === 'short') {
        g.circle(size, this.timelineHeight / 2, size).fill(this.colors.accent.rgb().rgbNumber());
        // THE SAME renderer as every other texture here, now that the mini-timeline shares the notes
        // canvas. The split existed only because there were two: generateTexture returns a
        // RenderTexture whose source has `uploadMethodId: 'unknown'`, so binding one in a DIFFERENT
        // renderer falls through to _initEmptyTexture2D and draws blank - a marker rendered on the
        // notes Application and drawn on the timeline one was invisible.
        if (!this.app) return;
        const texture = this.app.renderer.generateTexture({
          target: g,
          resolution: 2,
          frame: new Rectangle(0, 0, size * 2, this.timelineHeight),
          textureSourceOptions: { scaleMode: 'linear' },
        });
        this.cache.breakpoints.push(texture);
        g.destroy(true);
      } else {
        g.moveTo(0, this.height)
          .lineTo(this.noteWidth / 2, this.height)
          .lineTo(0, this.height - this.noteHeight)
          .fill(this.colors.accent.rgb().rgbNumber());
        g.moveTo(this.width, this.height)
          .lineTo(this.noteWidth / 2, this.height)
          .lineTo(this.width, this.height - this.noteHeight)
          .fill(this.colors.accent.rgb().rgbNumber());
        g.moveTo(0, 0)
          .lineTo(this.noteWidth / 2, 0)
          .lineTo(0, this.noteHeight)
          .fill(this.colors.accent.rgb().rgbNumber());
        g.moveTo(this.width, 0)
          .lineTo(this.noteWidth / 2, 0)
          .lineTo(this.width, this.noteHeight)
          .fill(this.colors.accent.rgb().rgbNumber());
        if (!this.app) return;
        const texture = this.app.renderer.generateTexture({
          target: g,
          resolution: 2,
          textureSourceOptions: { scaleMode: 'linear' },
        });
        this.cache.breakpoints.push(texture);
        g.destroy(true);
      }
    });
  };

  /**
   * One note icon: the layer combination's own marks, plus the OFF-SCALE hint when this variant
   * carries one. Split out of generate() when the hint arrived, so the three variants are one
   * drawing with one extra step rather than three drawings that have to be kept in step.
   */
  private drawNote = (note: number, accidental: -1 | 0 | 1): Texture | undefined => {
    //THE CELL THE GRID LINE LEAVES, not the whole column: drawColumn puts each column's edge line
    //INSIDE its own right edge, so a mark centred on the full width sat a line's width closer to
    //its right neighbour than to its left one (2px of margin on the left, 1px on the right). Centred
    //on what is left of the column, it has the same margin on both sides of every ordinary column;
    //the bar column's line is a pixel wider, so its notes are half a pixel tighter on the right.
    //The frame below stays the whole column, which is what the sprite is placed by.
    const noteWidth = this.noteWidth - GRID_LINE_WIDTH;
    const noteHeight = this.noteHeight;
    const radius = this.noteWidth > 20 ? 3 : 2;
    const layer = new NoteLayer(note);
    const g = new Graphics();
    if (layer.test(0)) {
      //layer 1
      g.roundRect(
        this.margin / 2,
        this.margin / 2,
        noteWidth - this.margin,
        noteHeight - this.margin,
        radius
      )
        .fill(new Color(this.colors.mainLayer).rgb().rgbNumber())
        .stroke({ width: 1, color: new Color(this.colors.mainLayer).rgb().rgbNumber() });
    }
    if (layer.test(1)) {
      //layer 2
      const strokeWidth = this.margin === 4 ? 3 : 2;
      g.roundRect(
        this.margin / 2,
        this.margin / 2,
        noteWidth - this.margin,
        noteHeight - this.margin,
        radius
      ).stroke({
        width: strokeWidth,
        color: new Color(this.colors.secondLayer).rgb().rgbNumber(),
      });
    }
    if (layer.test(2)) {
      //layer 3
      g.circle(noteWidth / 2, noteHeight / 2, noteCircleRadius(noteWidth, noteHeight, this.margin))
        .fill(new Color(this.colors.secondLayer).rgb().rgbNumber())
        .stroke({ width: 1, color: new Color(this.colors.secondLayer).rgb().rgbNumber() });
    }

    if (layer.test(3)) {
      //layer 4
      const lineWidth = this.margin === 4 ? 3 : 2;
      g.moveTo(this.margin / 2, noteHeight / 2)
        .lineTo(noteWidth - this.margin / 2, noteHeight / 2)
        .stroke({
          width: lineWidth,
          color: new Color(this.colors.secondLayer).darken(0.15).rgb().rgbNumber(),
        });
    }
    if (accidental !== 0) {
      //ON TOP of every layer mark, so the hint is never hidden under the circle or the line
      //icon of a track drawn after it
      this.drawAccidental(
        g,
        noteWidth,
        accidental,
        //the ink that reads where the glyph actually lands: over the main layer's FILL when
        //there is one, over the bar background otherwise
        layer.test(0)
          ? new Color(this.colors.accidental).rgb().rgbNumber()
          : new Color(this.colors.secondLayer).rgb().rgbNumber()
      );
    }
    if (!this.app) return undefined;
    const texture = this.app.renderer.generateTexture({
      target: g,
      resolution: 2,
      frame: new Rectangle(0, 0, this.noteWidth, this.noteHeight),
      textureSourceOptions: { scaleMode: 'linear' },
    });
    g.destroy(true);
    return texture;
  };

  /**
   * THE OFF-SCALE HINT: a ♯ or a ♭ in the note icon's trailing corner, saying that this note's
   * Note Number falls BETWEEN two Song-Grid rows and is drawn on the nearest one (spec §4's grid-row
   * rule). Without it an off-scale note is indistinguishable from a note the track's instrument
   * merely cannot voice - both are dimmed strands on a canonical row.
   *
   * SIGN ONLY, no magnitude, and that is a decision rather than a shortcut. Every off-scale number
   * INSIDE the grid's span is exactly one semitone from its row (the grid is a diatonic ladder), so
   * a magnitude would read "1" on every note a user can actually produce; the only numbers further
   * out are ones that fell off the ends of the grid entirely, where the distance is an octave-plus
   * and a digit that size is unreadable at this glyph's height anyway.
   *
   * Drawn from line segments alone - no curves, no text. A pixi Text would need a font this canvas
   * does not otherwise load, and the bowl of a ♭ at ~12px is two strokes either way.
   */
  private drawAccidental = (g: Graphics, noteWidth: number, accidental: -1 | 1, color: number) => {
    //a fraction of the icon, so it scales with the canvas (which is viewport-derived) instead of
    //carrying a pixel constant that is right at one window size. `noteWidth` is drawNote's cell,
    //so the hint sits in the icon's corner rather than under the grid line.
    const height = (this.noteHeight - this.margin) * 0.62;
    const width = Math.min(height * 0.62, (noteWidth - this.margin) * 0.28);
    if (height <= 0 || width <= 0) return;
    const x = noteWidth - this.margin / 2 - Math.max(1.5, width * 0.35) - width;
    const y = (this.noteHeight - height) / 2;
    const stroke = { width: Math.max(1, height * 0.1), color, alpha: 1 };
    if (accidental > 0) {
      //♯: two verticals crossed by two rising bars
      const left = x + width * 0.3;
      const right = x + width * 0.72;
      g.moveTo(left, y + height * 0.08).lineTo(left, y + height * 0.92);
      g.moveTo(right, y + height * 0.08).lineTo(right, y + height * 0.92);
      g.moveTo(x, y + height * 0.44).lineTo(x + width, y + height * 0.32);
      g.moveTo(x, y + height * 0.72).lineTo(x + width, y + height * 0.6);
      g.stroke(stroke);
      return;
    }
    //♭: a full-height stem with a bowl hung off its lower half
    const stem = x + width * 0.28;
    g.moveTo(stem, y).lineTo(stem, y + height);
    g.moveTo(stem, y + height * 0.5)
      .lineTo(x + width, y + height * 0.72)
      .lineTo(stem, y + height);
    g.stroke(stroke);
  };

  /**
   * One column background: its colour, the line at its right edge and the Compressed View's group
   * rules, all in a tone of that colour (composerGridPalette). `bar` is the column that ends a bar,
   * whose edge line is wider and stronger.
   *
   * The edge line is a rect INSIDE the frame rather than a stroke centred on the edge: a centred
   * stroke lost half its width to the texture frame, which left a 1px line half a pixel wide.
   */
  /**
   * One column of the cut band (see CUT_EDGE_LEFT): the faint fill, dashes along the top and the
   * bottom, and a dashed side at each range edge `edges` names.
   *
   * THE DASHES ARE LAID PER COLUMN, a whole number of periods to the column, so every column's are
   * the same and the line reads as one across the range: a dash pattern laid in the song's
   * coordinates would need a texture per phase, and these are shared by every cut column.
   */
  private drawCutBand = (edges: number): Texture | undefined => {
    if (!this.app) return;
    const color = this.colors.bars[3].color;
    const { width, height } = this;
    const g = new Graphics();
    g.rect(0, 0, width, height).fill({ color, alpha: CUT_BAND_ALPHA });
    const across = Math.max(1, Math.round(width / CUT_DASH_PERIOD));
    const stepX = width / across;
    for (let i = 0; i < across; i++) {
      const x = i * stepX + stepX / 4;
      g.rect(x, 0, stepX / 2, CUT_LINE_WIDTH);
      g.rect(x, height - CUT_LINE_WIDTH, stepX / 2, CUT_LINE_WIDTH);
    }
    const down = Math.max(1, Math.round(height / CUT_DASH_PERIOD));
    const stepY = height / down;
    for (let i = 0; i < down; i++) {
      const y = i * stepY + stepY / 4;
      if (edges & CUT_EDGE_LEFT) g.rect(0, y, CUT_LINE_WIDTH, stepY / 2);
      if (edges & CUT_EDGE_RIGHT) g.rect(width - CUT_LINE_WIDTH, y, CUT_LINE_WIDTH, stepY / 2);
    }
    g.fill({ color, alpha: 1 });
    const texture = this.app.renderer.generateTexture({
      target: g,
      resolution: window?.devicePixelRatio || 1,
      frame: new Rectangle(0, 0, width, height),
      textureSourceOptions: { scaleMode: 'linear' },
    });
    g.destroy(true);
    return texture;
  };

  drawColumn = (data: { color: number }, bar: boolean) => {
    const g = new Graphics();
    const background = new Color(data.color);
    g.rect(0, 0, this.width, this.height).fill(data.color);
    for (const y of this.columnLines) {
      g.rect(0, Math.round(y) - 0.5, this.width, 1);
    }
    if (this.columnLines.length > 0) g.fill(this.colors.grid.line(background).rgbNumber());
    const lineWidth = bar ? GRID_BAR_LINE_WIDTH : GRID_LINE_WIDTH;
    g.rect(this.width - lineWidth, 0, lineWidth, this.height).fill(
      this.colors.grid.line(background, bar).rgbNumber()
    );
    if (!this.app) return;
    const texture = this.app.renderer.generateTexture({
      target: g,
      resolution: window?.devicePixelRatio || 1,
      frame: new Rectangle(0, 0, this.width, this.height),
      textureSourceOptions: { scaleMode: 'linear' },
    });
    g.destroy(true);
    return texture;
  };
}
