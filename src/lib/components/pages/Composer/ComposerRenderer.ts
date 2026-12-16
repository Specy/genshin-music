// This class owns all pixi state: ONE Application (the notes region and, below it, the
// mini-timeline strip - see timelineStrip), the ComposerCache, the scroll/drag state machine, and
// the update(state) entry point. It keeps a POOL of per-column views (see ColumnView below) and
// diffs the state it last PAINTED against the one it was handed now to decide how much of the scene
// to repaint - see update() and paintedState. ComposerCanvas.svelte owns lifecycle only - it
// constructs this class in onMount, awaits init(), feeds it state via update(), and renders the
// surrounding DOM.
//
// `notesApp`, `notesColumnsContainer`, `drawNotesStage` keep their names now that the timeline
// shares the canvas: "notes" names the REGION the columns occupy, which is what every one of those
// sites is about, and the strip is stated against it (its y is composerTimelineStripY's, which is
// `height + TIMELINE_BAND_PADDING` in the Compressed View and the canvas' TOP in the Pro View; its
// x and its width are the canvas' less the DOM buttons' footprint - see stripWidth()).
// `this.height` is that region and not the canvas - see canvasHeight() for the only two places that
// want the whole thing. WHICH END OF THE CANVAS EACH REGION IS AT is written exactly three times, in
// positionNotesRegion, positionTimelineStrip and positionColumnRuler; everything else in this class
// is stated in the notes region's own coordinates and is unaware of the view.
//
// The Pro View has a THIRD region between those two: the Column Ruler's ~20px band (CONTEXT.md:
// Column Ruler), a scale of the visible window marked with the timestamp each labelled column begins
// at. It is that view's only click-to-select-column surface - a settled tap on the notes stage there
// EDITS a cell. A press on it selects the column under it and sounds it, a drag along it is a Ruler
// Scrub (the canvas holds still and the selection follows the finger), and the release is what
// brings the canvas to the landed column - see ADR-0014 for why that recentring is the feature.
//
// Theme reaches this class via subscribeTheme(cb); ComposerCanvas.svelte separately derives the
// handful of theme values its own DOM needs via $derived off the same ThemeProvider singleton.
// This duplicates a few color formulas between the two files (numeric here for pixi draw calls,
// CSS strings there) - deliberate, not an oversight. What this class hands back through
// ComposerRendererCallbacks.onGeometryChange is the canvas' width, the split between its two
// regions and hasCache: pixi/DOM-measurement-derived values the template cannot re-derive on its
// own, and which the three absolutely-positioned timeline buttons are placed against. The other
// callbacks carry user input the same way round - a pointer on either region becomes a selectColumn
// or a toggleBreakpoint.
import { game } from '$game';
import { noteLabelForDisplay } from '$lib/games/jianpu';
import type { ControllerGlyph } from '$cmp/NoteLabel.svelte';
import { inkScale } from '$cmp/utility/inkFit';
import { OrdinalSlots, PARKED_X, type SlotKind } from '$cmp/pixiSpriteSlots';
import {
  COAST_ARRIVAL_PX,
  COAST_DECAY_PER_MS,
  FLICK_MAX_SPEED_PX_PER_MS,
  FLICK_MIN_SPEED_PX_PER_MS,
  FLICK_WINDOW_MS,
} from '$cmp/canvasFlick';
import { isMobile } from 'is-mobile';
import Color, { type ColorInstance } from 'color';
import {
  Application,
  Container,
  Graphics,
  Matrix,
  Rectangle,
  Sprite,
  Mesh,
  MeshGeometry,
  Texture,
  type FederatedPointerEvent,
  type RendererPreference,
  type Text,
} from 'pixi.js';
import type { Instrument } from '$lib/audio/Instrument.svelte';
import { ThemeProvider, subscribeTheme } from '$core/theme/ThemeProvider.svelte';
import { clamp, colorToRGB, nearestEven } from '$core/utils/Utilities';
import type { Timer } from '$core/utils/Utilities';
import { TEMPO_CHANGERS, type NoteNameType, type Pitch } from '$core/legacyConfig';
import type { NoteColumn, ColumnNote, InstrumentData } from '$core/Songs/SongClasses';
// A pure two-function module and not the song model itself: this file is behind the dynamic pixi
// import, so a value import of $core/Songs/ComposedSong.svelte would pull the whole model in with it.
import { isFixedBreakpoint, withFixedBreakpoints } from '$core/Songs/breakpoints';
// The canvas is the Song Grid, so it places through the *Grid* helpers (ADR-0004/ADR-0007: a
// note's row is gridRowForNumber's answer for its OWN track), never computeButtonCellMarks,
// which the composer KEYBOARD uses - there a row genuinely IS a Button of the selected instrument,
// and numbers it cannot voice are dropped rather than drawn. This surface is where those notes
// stay visible.
import {
  computeGridRowCellMarks,
  computeGridStrandedMarks,
  effectiveTrackPitch,
  gridRowForNumberCached,
  numberToButton,
} from '$core/Songs/noteIds';
// THE PRO VIEW'S SECOND VIEW FUNCTION (CONTEXT.md: Pro View), in two pixi-free modules beside this
// one: proViewGeometry owns the axis, the rows and the camera, proViewNotes what a song's notes and
// the roster decide on them. Every symbol from either is read on a `state.proView` branch and
// nowhere else - the Compressed View's placement is the *Grid* helpers above, unchanged.
import {
  clampCameraY,
  clampProZoom,
  editableZone,
  isAddable,
  lockedCameraY,
  numberAtY,
  numberForRow,
  offscreenZoneDirection,
  proRowHeight,
  proStripWidth,
  proViewAxis,
  rowForNumber,
  visibleRowRange,
  zoomedCameraY,
  type EditableZone,
  type ProScroll,
  type ProViewAxis,
} from './proViewGeometry';
// ...and the Pro View's INPUT rules, in the same pixi-free shape (spec §7): what a release on the
// notes stage means, which cell a pointer is on, and what a tap on that cell does. Read on a
// `state.proView` branch and nowhere else, except COMPOSER_LONG_PRESS_MS' one shared timing.
import {
  COMPOSER_LONG_PRESS_MS,
  pinchSpan,
  pinchZoomFactor,
  proTapTarget,
  stagePressArmsLongPress,
  stageReleaseIntent,
  wheelIsProVerticalScroll,
  wheelIsProZoom,
  wheelZoomFactor,
  type ProCellTarget,
  type ScreenRect,
} from './composerInput';
import { NO_MARKS, withBlock } from '$core/Songs/cellMarks';
import { currentTrackPalette } from '$core/theme/trackPalette';
import {
  computeNumberCellMarks,
  computeNumberStrandedMarks,
  proRowLabel,
  songNumberSpan,
} from './proViewNotes';
import {
  ComposerCache,
  cutEdgesOf,
  GRID_BAR_LINE_WIDTH,
  GRID_HATCH_SPACING,
  GRID_LINE_WIDTH,
  notePictureKey,
  type ComposerCacheData,
} from './ComposerCache';
import { composerGridPalette, type ComposerGridPalette } from './composerGridPalette';
import {
  CANVAS_SIDE_BUTTON_WIDTH,
  COLUMN_RULER_HEIGHT,
  TIMELINE_BAND_PADDING,
  TIMELINE_INSET_LEFT,
  TIMELINE_INSET_RIGHT,
  composerCanvasElementHeight,
  composerCanvasSize,
  composerColumnRulerY,
  composerNotesRegionY,
  composerTimelineHeight,
  composerTimelineStripY,
  rootFontScale,
} from './composerCanvasGeometry';
// THE COLUMN RULER'S CADENCE (CONTEXT.md: Column Ruler; spec 2026-08-27 §4), in the same pixi-free
// shape proViewGeometry and composerInput are in: which columns of the top band carry a printed
// timestamp, what each one reads, and - `rulerEdgeScrollAt` - whether a held scrub is pushing
// against an edge band and how fast it creeps there. Read on a `state.proView` branch and nowhere
// else - the Compressed View has no ruler at all (its mini-timeline is at the BOTTOM, so "below
// the timeline" does not parse there, and a stage tap already selects the column).
//
// `columnRulerBarLength` is deliberately NOT imported: it is a mirror of this class' own
// counterLimit(), and the renderer passes counterLimit() itself as `barLength` rather than
// re-deriving `beatMarks` through a second copy of the same three cases - the mirror exists so the
// pure module can be exercised without this one, not so this one can call it.
import {
  COLUMN_RULER_BASE_LABEL_STEP,
  COLUMN_RULER_LABEL_FONT_PX,
  columnRulerLabelStep,
  columnRulerLabels,
  isColumnRulerLabel,
  rulerEdgeScrollAt,
  type RulerEdgeScroll,
} from './columnRuler';
// THE RIGHT PRESS (CONTEXT.md: Carried Note, End Drag), in the same pixi-free shape: which note a
// press landed on, whether on its end handle, which rows the current track voices, and how long a
// dragged end may reach. The writes are Composer.svelte's (carryEdits.ts) - only their shapes are
// imported here.
import {
  carryStartColumn,
  compressedCarryRows,
  endDragSpan,
  findPressedNote,
  hasEndHandles,
  isOnEndHandle,
  nearestVoicedRow,
  proCarryRows,
  spanRoomAt,
  type CarryRows,
  type PressedNote,
} from './rightPress';
import type { CarryDrop, RightToggle } from './carryEdits';
import {
  COMPOSER_TIMELINE_MINIMAP_CONFIG,
  ComposerTimelineMinimapBuilder,
} from './composerTimelineMinimap';
import { PIXI_RENDERER_PREFERENCE } from '$cmp/pixiRendererPreference';
import { FrameLoop } from '$core/FrameLoop';
import {
  observeWebGLContext,
  pixiResolution,
  skipRendersOnLostContext,
} from '$cmp/pixiContextRecovery';
import { composerUsage } from './composerUsage';

export type ComposerPlayheadVariant = 'line' | 'rectangle';

/**
 * The two transport states the table below distinguishes. `isPlaying` is the whole test: a pause
 * mid-song and a full stop are the same thing to someone reading a canvas that is standing still,
 * so both are `standby`.
 */
export type ComposerPlayheadTransportState = 'playing' | 'standby';

export interface ComposerPlayheadConfig {
  /** One variant per view PER TRANSPORT STATE - see the constant below. */
  variant: Record<
    'compressed' | 'pro',
    Record<ComposerPlayheadTransportState, ComposerPlayheadVariant>
  >;
  borderRadius?: number;
}

/**
 * Source-level configuration for the composer playhead variant.
 * 'line' draws a vertical bar with arrowheads at the canvas' top and bottom.
 * 'rectangle' wraps the column the composer is ON, from the playhead to that column's right edge -
 * which while the transport runs is the sounding column and at standby is `selected`.
 *
 * A VARIANT PER VIEW PER TRANSPORT STATE - one axis more than PLAYHEAD_X_FRACTION's pair of
 * positions needs, because the mark wants to be a different KIND of thing at rest than in motion,
 * and the two views disagree about that:
 *
 *  - the COMPRESSED View's canvas is a readout of whole columns. Standing still, the question it
 *    answers is "which column am I on", and the rectangle around the sounding one is what answers
 *    it - a bare line falls BETWEEN two columns and leaves the eye to decide which side it belongs
 *    to. Once the grid is moving that question answers itself: the column under the mark is the one
 *    arriving, and a box travelling over the notes starts reading as a box drawn AROUND them, so
 *    playback swaps to the thin line and stopping (or pausing mid-song) swaps back.
 *  - the PRO View's is an editing surface a bar deep, where the rectangle never made sense in
 *    either state: one column wide over 38 rows of chromatic axis, it reads as a box drawn around
 *    some notes rather than as a position. It is the line throughout, which is why its row has the
 *    same value twice rather than being absent.
 *
 * THE WHOLE TABLE IS HERE and neither axis is a branch at the draw site, so changing any of the
 * four cells is changing this table and nothing else. playheadVariant() is the only reader;
 * update() redraws on the flip through syncPlayheadVariant.
 */
export const COMPOSER_PLAYHEAD_CONFIG: ComposerPlayheadConfig = {
  variant: {
    compressed: { playing: 'line', standby: 'rectangle' },
    pro: { playing: 'line', standby: 'line' },
  },
  borderRadius: 4,
};

const NOTES_PER_COLUMN = game.notes.perColumn;
const COMPOSER_NOTE_POSITIONS = game.notes.composerPositions;

/**
 * THE PLAYHEAD, and the coordinate system the whole class is written in.
 *
 * A vertical line at the canvas' horizontal centre. It is not a cursor that moves over the
 * columns - the columns move under IT, and where it crosses them is the START of the column the
 * composer is on. So `scrollPosition` (a FRACTIONAL column index, see the field) is by definition
 * the column-space coordinate under this line, and the container offset that realises it is
 * `playheadX - scrollPosition * columnWidth` - see containerX().
 *
 * IT LEAVES THAT ANCHOR IN EXACTLY ONE GESTURE (CONTEXT.md: Playhead, Ruler Scrub). A Ruler Scrub
 * holds the canvas still and carries the selection under the finger, so the mark that means "the
 * column you are on" travels with it and rides the release's ease back home - columnRulerFlagX
 * decides where it stands, and syncColumnRuler moves this Graphics by `x` rather than redrawing it.
 * The coordinate system above is untouched by that: `containerX()` still reads `playheadX()`, and
 * during a scrub nothing moves the container at all.
 *
 * The LAYOUT is the same in both scroll modes: the offset puts the START of the scrolled-to column
 * at the centre either way. Before the playhead existed it put that column's RIGHT edge there, so
 * the column being played sat left of the middle - that is the change this coordinate system made,
 * and it applies whether or not the line is drawn.
 *
 * WHETHER THE MARK IS ON SCREEN is playheadIsVisible, written onto playheadGraphics.visible by
 * init() and by update() - see overlayColumn for the overlay it is mutually exclusive with.
 *
 * WHAT IS DRAWN is a bar spanning the NOTES REGION's height plus a triangle at each end pointing
 * INWARDS along it - down from the top, up from the bottom. The notes region's bottom is where the
 * canvas' own bottom edge was before the mini-timeline moved into this canvas; running the bar to
 * the canvas height instead would put it and its arrowhead through the strip. The bar alone is a
 * thin line over a busy grid of note icons and bar shading, and it is the only column marker in
 * glide mode; the arrowheads are
 * what make it findable at a glance without widening the bar enough to hide the notes beside it.
 *
 * ...AND IN THE PRO VIEW, A FLAG ABOVE IT: a rounded-top rectangle filling the Column Ruler's band,
 * which the top arrowhead continues out of. It is drawn by drawColumnRulerFlags and lives in the
 * ruler's own container rather than in this Graphics, because the band is a later child of the stage
 * and a negative-y shape here would be drawn under its ticks. See COLUMN_RULER_FLAG_HALF_WIDTH.
 *
 * The colour is the theme's `accent` and comes through ComposerRendererTheme.playhead rather than
 * being read here - see that field, and note that the mark is redrawn only by drawPlayhead's three
 * callers, of which the resize/theme one is what normally makes it trail a theme edit by the same
 * debounce the textures do.
 *
 * WHICH OF THE TWO MARKS IS DRAWN is COMPOSER_PLAYHEAD_CONFIG's business - the arrowheaded bar
 * described above is the Compressed View's playing mark and the Pro View's only one; standing still
 * the Compressed View draws the rectangle instead.
 */
const PLAYHEAD_WIDTH = 3;
/** The BAR's alpha, and the Column Ruler flag's; the arrowheads are opaque - see drawPlayhead. */
const PLAYHEAD_ALPHA = 0.9;
/** Half-width and length of each arrowhead, in px. */
const PLAYHEAD_ARROW_HALF_WIDTH = 6;
const PLAYHEAD_ARROW_LENGTH = 8;

/**
 * WHERE THE PLAYHEAD STANDS, as a fraction of the canvas' width — and therefore where every column
 * is placed, since `containerX = playheadX − scrollPosition * columnWidth` is the whole coordinate
 * system (see PLAYHEAD_WIDTH's block above).
 *
 * The Compressed View keeps the centre it has always had. The Pro View moves it to a QUARTER
 * (spec §2), because that canvas is the editing surface rather than a readout: with the line at the
 * middle, half of a full-height canvas shows columns already played, and the notes a user is about
 * to write are crowded into the right half. A quarter keeps a bar of context behind the playhead and
 * three ahead of it.
 *
 * A CONSTANT PAIR AND NOT A BRANCH INSIDE playheadX(), so the two views' fractions sit side by side
 * and `width * 0.5` is provably the `width / 2` it replaces (0.5 is a power of two, so the scaling
 * is exact in both spellings and no compressed pixel moves).
 */
const PLAYHEAD_X_FRACTION = { compressed: 0.5, pro: 0.25 } as const;

/**
 * A button label's size as a fraction of the row, and the px ceiling it is capped at. 0.65 since
 * the 2026-08-22 legibility pass (it was 0.42): the strip's letters are read at a glance while the
 * eye is on the notes beside them, and the cap is what keeps a tall row from printing a giant one.
 */
const PRO_LABEL_FONT_ROWS = 0.65;
const PRO_LABEL_FONT_MAX = 15;
/** An absolute pitch name (a row with no button) prints at this fraction of a button label's size. */
const PRO_FAINT_LABEL_SCALE = 0.82;
const PRO_FAINT_LABEL_ALPHA = 0.45;
/**
 * A controller button label (the PlayStation and Switch name types) is drawn as its glyph, sized by
 * its ink at this many label font sizes (NoteLabel.svelte, inkFit.ts) - the sheet frames' size, so a
 * shoulder button's ink stays inside its row.
 */
const PRO_GLYPH_SIDE = 1.2;
/**
 * How tall a glyph's image is rasterised, in px of ink: about twice the tallest the strip draws one
 * (a face button at PRO_LABEL_FONT_MAX, 18px, at a 2x resolution), mipmapped down from there.
 */
const PRO_GLYPH_RASTER_PX = 64;
/**
 * The strip's own backing, so a label stays legible over the notes scrolling under it. High rather
 * than half-transparent for exactly that reason - measured at 0.82 a note icon passing under the
 * strip still reads as a bright box behind the letter.
 */
const PRO_STRIP_BACKGROUND_ALPHA = 0.94;

/**
 * THE EDITABLE ZONE'S DRAWING (CONTEXT.md: Editable Zone; spec §2): two alphas, and the inert rows.
 *
 * `OUT_OF_ZONE` is the overlay over everything the current layer cannot reach — it DIMS and never
 * hides, which is the rule the whole view rests on: another track's note, and a stranded one, stay
 * on screen under it (that is what makes this canvas the place a strand can be found and, from
 * phase D, deleted). It is lighter than it was (0.35, was 0.5) and, while the song plays, it may be
 * dropped altogether — see the flag under it.
 *
 * The INERT ROWS are the rows INSIDE the band that map to no button — they belong to the zone and
 * accept no note, so they are marked rather than dimmed away. The mark is a faint hatch (the usual
 * sign of "cannot use this") in a colour worked out from the column under it (composerGridPalette):
 * a solid band on each of them covered nearly half a diatonic instrument's grid and washed it out.
 *
 * There was a fourth, `OCTAVE_BAND` — a faint twelve-row alternation, retired 2026-08-29. See
 * paintProRowBands for the seam it drew across the middle of the zone and why nothing replaced it.
 */
const PRO_OUT_OF_ZONE_ALPHA = 0.35;
/**
 * ...AND LIGHTER ON A LIGHT THEME (user, 2026-12-10): 0.35 of black over a light `primary` turned
 * the out-of-zone rows a heavy mid-grey, under which a breakpoint's ink read poorly. Which one a
 * theme gets is composerProTheme's `outOfZoneAlpha`.
 */
const PRO_OUT_OF_ZONE_ALPHA_LIGHT_THEME = 0.2;
/**
 * WHETHER THE DIM IS DROPPED WHILE THE SONG PLAYS, leaving the zone's two EDGE LINES to say where
 * the band is (user experiment, 2026-08-22).
 *
 * A code-only flag with no setting behind it: playback is a readout rather than an edit, and the
 * question this answers - "is a dimmed out-of-zone band worth the contrast it costs while the notes
 * are moving?" - is one to look at rather than to argue. Toggle it HERE.
 */
const PRO_HIDE_OUT_OF_ZONE_OVERLAY_WHILE_PLAYING = true;
const PRO_ZONE_LINE_ALPHA = 0.9;
/** The zone's two boundary lines, in px. */
const PRO_ZONE_LINE_WIDTH = 2;
/**
 * THE OFFSCREEN-ZONE ARROW (spec §6, user addition 2026-08-27): a triangle at the notes region's
 * top or bottom edge, horizontally centred, shown when the camera window shows NONE of the current
 * layer's Editable Zone and pointing the way to it (proViewGeometry.offscreenZoneDirection) — the
 * "I just switched instrument, where did it go?" signpost an unlocked frame otherwise lacks.
 *
 * Sized as a glyph rather than as rows: the arrow is chrome, like the strip's labels, so it must
 * not balloon with a zoomed row or vanish with a thin one. The margin keeps it clear of the
 * region's edge (top: right under the mini-timeline band; bottom: just over the keyboard sliver's
 * band), the corners are rounded so it reads as a soft glyph rather than a sharp caret, and it is
 * filled in the theme's ACCENT — the zone it points at is drawn in the layer's own note colour, so
 * the pointer borrows the palette's attention colour instead of competing on the same hue.
 */
const PRO_ARROW_WIDTH = 22;
const PRO_ARROW_HEIGHT = 11;
const PRO_ARROW_EDGE_MARGIN = 6;
const PRO_ARROW_ALPHA = 0.9;
const PRO_ARROW_CORNER_RADIUS = 3;
/**
 * THE ARROW'S TAP TARGET (user addition, same day): a band at the region's edge around the glyph,
 * far larger than the triangle itself — a 22px glyph is no finger target, and a tap retargeted by
 * a browser's own slop must still land inside (the Blink touch-target lesson). A settled tap in
 * the band, while THAT edge's arrow is shown, centres the zone in the region instead of editing
 * the cell underneath — decided by the tap dispatch (handleStageUp) the way the row-label strip's
 * inertness is, never by the Graphics, which stays `eventMode: 'none'` so a drag STARTING on the
 * arrow still pans.
 */
const PRO_ARROW_HIT_WIDTH = 48;
const PRO_ARROW_HIT_HEIGHT = 32;

/**
 * THE ADD-PAGE BUTTON (user, 2026-12-08). The canvas past the last column is where the next page
 * goes, so the button that appends one stands there instead of in the CanvasTool column: a ghost of
 * that page - its counterLimit columns (what the button adds) at their real width, marked by faint
 * dotted lines and glued to the last column (it reads as "add these columns" and takes exactly the
 * room they will) - with a plus in its middle. The lines on a bar's edge (every `beatMarks` columns)
 * are a little firmer than the rest, the way the real grid groups its columns into bars.
 *
 * NO BORDER, AND AS TALL AS THE COLUMNS ARE (user, later 2026-12-08): the page reads as more columns
 * standing there, not as a box. Its lines run edge to edge over whatever height the real columns
 * cover - the notes region, and in the Pro View the Column Ruler's band above it too, which the
 * columns bleed into (proGeometry's `topBleed`). The ruler's band stays the ruler's to press
 * (addPageHitAt).
 *
 * THE PLUS STANDS IN THE MIDDLE OF WHAT IS SHOWN: horizontally at the page's middle, where it stays
 * when only part of the page is on screen (user, 2026-12-08: the whole page is what a tap hits, so
 * the plus need not chase the part that shows), and vertically at the middle of the page's height
 * on the canvas, which does not move with the Pro View's camera (user, later 2026-12-08).
 *
 * LIKE COLUMNS IN THE PRO VIEW TOO: the page is drawn under the Editable Zone's dim and lines, so the
 * zone frames the ghost page exactly as it frames the real ones. THE PLUS ALONE IS DRAWN OVER THEM
 * (user, later 2026-12-08), on its own stage layer (addPagePlusLayer): with the plus fixed in the
 * middle of the canvas, the camera can leave it in the dimmed rows, and it must stay legible there.
 * The small backing that stops the page's middle bar line around it stays in the page, under the
 * dim with the line it hides.
 *
 * Drawn in `stripText`, the theme's readable ink for the canvas' clear colour (that empty canvas is
 * `primary` - see COLUMN_RULER_TICK_WIDTH's block), at a whisper of a fill so it reads as a place to
 * tap rather than as more song.
 */
const ADD_PAGE_FILL_ALPHA = 0.05;
/** The plus' backing's corner radius (the page itself is square, like the columns it continues). */
const ADD_PAGE_RADIUS = 6;
/** The ghost columns' dotted dividers: a dash, the gap after it, and their two strengths. */
const ADD_PAGE_DASH = 3;
const ADD_PAGE_DASH_GAP = 4;
const ADD_PAGE_DIVIDER_WIDTH = 1;
const ADD_PAGE_DIVIDER_ALPHA = 0.12;
const ADD_PAGE_BAR_DIVIDER_ALPHA = 0.26;
const ADD_PAGE_PLUS_ALPHA = 0.6;
/** The plus' size as a fraction of the notes region's height, kept between these two px bounds. */
const ADD_PAGE_PLUS_HEIGHT_FRACTION = 0.16;
const ADD_PAGE_PLUS_MIN = 20;
const ADD_PAGE_PLUS_MAX = 44;
/** The plus' arm thickness as a fraction of its size. */
const ADD_PAGE_PLUS_THICKNESS = 0.22;
/** How far the plus' backing reaches past its arms, as a fraction of its size (drawAddPage). */
const ADD_PAGE_PLUS_BACKING = 0.25;
/** The whole button's alpha at rest; a mouse over it brings it to 1. */
const ADD_PAGE_IDLE_ALPHA = 0.8;
/**
 * HOW LONG A TAP ON THE NEW PAGE IS IGNORED after the button added it. The page lands exactly where
 * the button was, so a quick second tap would otherwise write a note into it (Pro View) or jump the
 * selection into it (Compressed View) - a double tap is the likeliest way to hit it.
 */
const ADD_PAGE_TAP_GUARD_MS = 400;

/**
 * Where the plus stands in the card's coordinates: its middle (ADD_PAGE_FILL_ALPHA's block). One
 * statement for the plus, on its own layer, and for its backing, drawn in the card.
 */
function addPageMiddle(card: { left: number; right: number; top: number; bottom: number }): {
  x: number;
  y: number;
} {
  return { x: (card.left + card.right) / 2, y: (card.top + card.bottom) / 2 };
}

/**
 * WHAT THE COLUMN RULER IS DRAWN WITH (CONTEXT.md: Column Ruler; spec 2026-08-27 §4/§5).
 *
 * The band's HEIGHT and its y are composerCanvasGeometry's (COLUMN_RULER_HEIGHT,
 * composerColumnRulerY - they are terms of the canvas' own sum, which the prerendered placeholder
 * has to reproduce), and WHICH columns carry a reading is columnRuler.ts'. These are the third
 * piece: the marks themselves. They live here rather than in that pure module for the reason every
 * other draw constant in this file does - a tick height means nothing without the Graphics it is
 * queued against, and columnRuler.ts is exercisable from plain vitest precisely because it holds no
 * such number. The one number that crosses the line is COLUMN_RULER_LABEL_FONT_PX, which is over
 * there because MIN_LABEL_SPACING_PX is DERIVED from it and a constant whose derivation lives in
 * another file is a constant nobody re-derives when it moves.
 *
 * THE BAND HAS NO BACKING OF ITS OWN, and that is a decision rather than an omission. It is left as
 * the canvas' clear colour - `primary`, which is also what the empty canvas past the last column
 * shows - because that is the one colour on this canvas that is neither the mini-timeline's band
 * flush above it (`layer('primary', 0.1)`) nor a column's own background below it, so the ruler
 * reads as its own strip with no rectangle painted for it. REJECTED: the row-label strip's
 * `layer('primary', 0.12)`, which is within a hair of the mini-timeline's 0.1 - the two bands would
 * have merged into one 56px slab needing a hairline drawn between them purely to undo the fill.
 * What that choice buys downstream is that `pro.stripText` is exactly the right ink here: the theme
 * derives it as readable against `primary`, which is literally the surface these marks stand on.
 *
 * The ruler scale uses:
 *  - a MINOR tick every COLUMN_RULER_BASE_LABEL_STEP columns,
 *  - a MAJOR tick at each labelled column (isColumnRulerLabel is both predicates - a major tick IS
 *    a reading's tick),
 *  - and NO PER-COLUMN TICKS. At 50 columns/canvas on a phone those are 8px apart and read as a
 *    picket fence, and the notes grid immediately below already draws every column boundary - so a
 *    per-column tick would be a second, fainter statement of a line the user can already see.
 *
 * BOTH TICKS ARE FLUSH WITH THE BAND'S BOTTOM EDGE and grow upward, so a tick's lower end lands
 * exactly on the notes region's top edge and continues the column boundary drawn under it. That is
 * the visible half of "a tick and its column are always at one x" - the arithmetic half is the
 * strip's content carrying the same `notesColumnsContainer.x` offset (see syncColumnRuler).
 *
 * 4 and 8, over a 20px band: the major tick is a quarter of the band and the minor half of that, so
 * the two are told apart by length. The gutter keeps the label beside the tick, and the label sits
 * high in the band to leave room for the breakpoint pennants at its lower edge.
 */
const COLUMN_RULER_TICK_WIDTH = 1;
const COLUMN_RULER_MINOR_TICK_HEIGHT = 4;
const COLUMN_RULER_MAJOR_TICK_HEIGHT = 8;
/**
 * The two ticks' alphas over `pro.stripText`. The minor tick is a subdivision mark and the major
 * one belongs to a reading, so the pair is legible as a hierarchy before either is legible as a
 * number - the same reason the inert rows are the faintest mark the zone draws.
 */
const COLUMN_RULER_MINOR_TICK_ALPHA = 0.35;
const COLUMN_RULER_MAJOR_TICK_ALPHA = 0.7;
/**
 * HOW FAR RIGHT OF ITS TICK A TIMESTAMP IS PRINTED, in px, and the label is anchored at its LEFT
 * edge (0, 0.5) rather than centred the way the row-label strip's are.
 *
 * Left-aligned because the reading names the tick's own position: a centred label straddles the
 * mark it belongs to, and at scroll position 0 - where the leading 25% of the band is empty exactly
 * as the notes region is - half of `0:00` would be printed out there, left of a column that has no
 * time before it. Left-aligned, nothing is ever drawn left of column 0's tick and spec §5's "draw
 * no negative times" is true of the pixels and not only of the arithmetic.
 *
 * Three px, which is the clearance MIN_LABEL_SPACING_PX' own derivation already accounts for: it
 * budgets ~28px for the widest reading (`10:00` at this type size) plus an 18px gutter, so a label
 * offset 3 ends at 31 with 15px of clear air before the next tick at 46.
 */
const COLUMN_RULER_LABEL_GUTTER_PX = 3;
/**
 * The timestamps' alpha. Just under full, so the readings sit a shade behind the notes they are a
 * scale for - chrome, like the row-label strip's faint pitch names, rather than content.
 */
const COLUMN_RULER_LABEL_ALPHA = 0.85;
// Keep the timestamps above the pennants within the existing ruler height.
const COLUMN_RULER_LABEL_Y = 7;
/**
 * THE PRO VIEW'S BREAKPOINT MARK: a pennant on a dashed pole, drawn by drawBreakpointFlags over every
 * other mark on the canvas, the zone's edge lines and the playhead included (user, 2026-12-10).
 * The pennant starts under the band's timestamps and hangs across the band's foot into the notes
 * region, which is where it has the room to be tall. It is at least half a column wide, and never
 * narrower than BREAKPOINT_FLAG_MIN_WIDTH unless the column itself is.
 */
const BREAKPOINT_FLAG_TOP = 13;
const BREAKPOINT_FLAG_HEIGHT = 12;
const BREAKPOINT_FLAG_MIN_WIDTH = 14;
const BREAKPOINT_GUIDE_DASH = 5;
const BREAKPOINT_GUIDE_PERIOD = 10;
const BREAKPOINT_GUIDE_ALPHA = 0.85;
/**
 * THE PLAYHEAD'S FLAG: the part of the mark that stands in the Column Ruler's band (user, with the
 * reference screenshot, 2026-08-29). ADR-0014 already called the band's mark "the playhead's flag,
 * not a position indicator"; this is that sentence drawn literally, and it retires the down-pointing
 * triangle that stood in for it.
 *
 * ONE CONTINUOUS PIN, which is what fixes the width: a rounded-top rectangle filling the 20px band,
 * exactly as wide as the arrowhead's base (2 x PLAYHEAD_ARROW_HALF_WIDTH), so the straight sides run
 * down into the taper with no shoulder and the whole mark has ONE width at every zoom. Only the TOP
 * corners are rounded - the bottom edge is the notes region's top, where the existing arrowhead
 * continues - and the radius is the playhead config's own, so the two marks the composer draws round
 * their corners by the same number. The bar and the two arrowheads are unchanged: see drawPlayhead.
 *
 * WHERE IT STANDS is the one thing about the playhead that is not fixed. Normally it is `playheadX`,
 * the anchor the whole coordinate system hangs off; while a Ruler Scrub owns the band it is the
 * column under the finger, and the release rides it home - see columnRulerFlagX.
 *
 * IT IS DRAWN IN BOTH SCROLL MODES, and in SNAP mode it is the whole of the mark: `playheadIsVisible`
 * is false there, so the flag alone marks a scrub's column while the bar and arrowheads stay hidden.
 */
const COLUMN_RULER_FLAG_HALF_WIDTH = PLAYHEAD_ARROW_HALF_WIDTH;
const COLUMN_RULER_FLAG_CORNER_RADIUS = COMPOSER_PLAYHEAD_CONFIG.borderRadius ?? 4;
/**
 * THE HOVER GHOST'S ALPHA. A desktop mouse over the band is asking "which column would I get", and
 * the honest answer is the flag it would move here, drawn faint - the SAME shape at a lower alpha
 * rather than a mark of its own, so nothing on the band means anything the playhead does not. It
 * carries no bar and no arrowhead (see drawColumnRulerFlags), which is what keeps a hovered column
 * from reading as a second playhead.
 */
const COLUMN_RULER_FLAG_HOVER_ALPHA = 0.5;

/**
 * HOW OFTEN A RULER SCRUB MAY SOUND A COLUMN, in ms (CONTEXT.md: Ruler Scrub; spec §2/§6) - the one
 * number in this file that is about the EARS rather than about pixels or about the hand.
 *
 * THE SELECTION IS NOT THROTTLED AND THE AUDIO IS. Every column the finger crosses is selected
 * exactly, in order, because the selection is what the whole composer downstream reasons in terms of
 * - the mark, the `song-info` readout, a running Duration Hold's span, the tools range a scrub
 * sweeps out. What a sweep must not do is fire a preview per crossing: a fast drag across a wide
 * canvas crosses ~50 columns in 200ms, and every one of them is a chord of `playSound` calls into
 * the same voices, which is a wall of noise rather than a run through the song. So a crossing that
 * lands inside this window is handed `ignoreAudio`, and the first one past it sounds - the column
 * the finger is on NOW, never a queued one, so what you hear is always where you are.
 *
 * 50ms is ~20 columns a second, which is fast enough that a deliberate sweep still reads as a run
 * (a demisemiquaver at 150bpm) and slow enough that each preview's attack is audible before the next
 * one starts. It is compared against `now()` at the last SOUNDED crossing and not against a fixed
 * grid, so a slow scrub - anything under 20 columns a second - sounds every single column it
 * touches and pays nothing for the throttle existing.
 *
 * REJECTED (spec §2): a minimum DWELL, i.e. sound a column only once the finger has rested on it.
 * That silences fast sweeps entirely, and a silent sweep is the gesture failing rather than the
 * gesture being rate-limited. Also rejected: no limit at all, which is where this started.
 */
const RULER_SCRUB_AUDIO_MS = 50;

/** A breakpoint remains legible even when a long song makes one timeline column sub-pixel wide. */
const TIMELINE_BREAKPOINT_MIN_WIDTH = 3;
const TIMELINE_BREAKPOINT_INSET = 5;

/**
 * THE CUT ON THE TIMELINE (CONTEXT.md: Cut), drawn as the canvas draws it at the strip's scale: a
 * faint fill in the tools selection's colour with a dashed line along its top and bottom - no sides,
 * which at one or two px a column read as stray marks rather than ends.
 *
 * THE DASHES ARE INSET to clear the visible window's outline, a 3px line round the strip's edge
 * (draw()'s viewportGraphics): an outline ON the edge was hidden under it wherever the cut was on
 * screen, which is exactly when it is drawn. Same minimum width as a breakpoint, for the same reason.
 */
const TIMELINE_CUT_FILL_ALPHA = 0.22;
const TIMELINE_CUT_INSET = 5;
const TIMELINE_CUT_LINE_WIDTH = 2;
const TIMELINE_CUT_DASH = 3;
const TIMELINE_CUT_DASH_PERIOD = 6;
const TIMELINE_CUT_MIN_WIDTH = 3;

/**
 * The breakpoint ink on the grid, the ruler and the mini-timeline, in BOTH views (user, 2026-12-10:
 * one theme for the two composers, and that theme's own colour): the theme's `composer_accent`,
 * taken light or dark - whichever stands out more against `primary`, the surface the marks stand
 * on. A colour already lighter (or darker) than its target keeps its own lightness.
 *
 * The two lightnesses (HSL %) were 67 and 25 at first (the fixed teals this replaced, #77ded3 and
 * #176b64). User, 2026-12-10: too bright on dark themes, too dark to read on light ones - so both
 * moved toward the middle, and the zone's dim is lighter on a light theme (proOutOfZoneAlpha).
 */
const BREAKPOINT_INK_LIGHT = 60;
const BREAKPOINT_INK_DARK = 34;
function composerBreakpointMarkerColor(): ColorInstance {
  const background = ThemeProvider.get('primary');
  const accent = ThemeProvider.get('composer_accent');
  const lightness = accent.lightness();
  const light = accent.lightness(Math.max(lightness, BREAKPOINT_INK_LIGHT));
  const dark = accent.lightness(Math.min(lightness, BREAKPOINT_INK_DARK));
  return background.contrast(light) >= background.contrast(dark) ? light : dark;
}

/**
 * THE THEME'S GRID COLOURS (composerGridPalette): the two beat columns, the lines and the unavailable
 * rows. One function because generateCache bakes the columns and lines and composerProTheme takes
 * the rows, and the two must come from the same palette.
 */
function composerGrid(): ComposerGridPalette {
  return composerGridPalette(ThemeProvider.get('primary'));
}

/**
 * The Pro View's theme-derived colours - see ComposerRendererTheme.pro for what each is. One
 * function rather than a repeated literal, because the two theme captures (the constructor's
 * placeholder and handleThemeChange's real one) must agree.
 */
function composerProTheme(): ComposerRendererTheme['pro'] {
  const primary = ThemeProvider.get('primary');
  const grid = composerGrid();
  const stripBackground = ThemeProvider.layer('primary', 0.12);
  return {
    inertRows: {
      standard: [grid.light, grid.dark].map((c) => grid.inertRow(c).rgbNumber()),
      tempo: TEMPO_CHANGERS.map((t) => grid.inertRow(new Color(t.color), true).rgbNumber()),
    },
    stripInertRow: grid.inertRow(stripBackground).rgbNumber(),
    stripEdge: grid.line(stripBackground).rgbNumber(),
    zoneLine: ThemeProvider.get('composer_main_layer').rgb().rgbNumber(),
    //the theme's own attention colour, for the offscreen-zone arrow - see PRO_ARROW_WIDTH
    accent: ThemeProvider.get('accent').rgb().rgbNumber(),
    //a LAYER of the primary rather than the primary itself, the way the mini-timeline's own bar is
    //(`ThemeProvider.layer('primary', 0.1)`): the canvas clears to primary, so a strip painted in it
    //would be invisible against the empty canvas beside the first column
    stripBackground: stripBackground.rgb().rgbNumber(),
    //the theme's own readable-text answer for the strip's backing, the way the off-scale hint takes
    //it for the layer colour it is drawn over
    stripText: ThemeProvider.getTextColorFromBackground(primary).rgb().rgbNumber(),
    outOfZoneAlpha: primary.isDark() ? PRO_OUT_OF_ZONE_ALPHA : PRO_OUT_OF_ZONE_ALPHA_LIGHT_THEME,
  };
}

/**
 * How long the canvas takes to reach a column it was asked to ease to WHILE SMOOTH SCROLLING IS ON
 * - see easeTo, whose gate makes every ease an instant settle while it is off.
 *
 * Wheel input does not ease while events are arriving: the hardware's deltas move the canvas
 * directly. This duration is used only after the wheel falls idle and settles to a whole column,
 * the same as a drag release.
 */
const SCROLL_EASE_MS = 140;

/**
 * HOW LONG THE PRO VIEW'S CAMERA TAKES TO REACH A NEW EDITABLE ZONE — a layer switch, an instrument
 * swap or a Basepoint change (spec §9), each of which moves the locked framing.
 *
 * THE SCROLL'S OWN DURATION AND CURVE, reused rather than chosen again: both eases are the canvas
 * travelling to somewhere it was told to be, one horizontally and one vertically, and two different
 * timings would read as two different surfaces. syncProCamera mirrors easeTo's `smoothScroll` GATE as
 * well - with the setting off the camera arrives at once, exactly as a settle does, since a user who
 * turned smooth motion off did not turn it off in one axis.
 */
const PRO_CAMERA_EASE_MS = SCROLL_EASE_MS;

/** How long after the hardware's last wheel delta the canvas waits before settling to its grid. */
const WHEEL_SETTLE_IDLE_MS = 100;

/** DOM_DELTA_LINE has no pixel definition; this is its conventional CSS-pixel approximation. */
const WHEEL_LINE_PX = 16;

/**
 * How far a pointer must travel across the notes stage before the press becomes a DRAG rather than
 * a click - see handleStageSlide.
 *
 * Before this it was a whole column: `handleStageSlide` only acted once the accumulated movement
 * crossed `columnSize.width`, so a 0.9-column drag still released as a click and jumped the canvas
 * to wherever the pointer happened to be. A few pixels is enough to keep a jittery click a click.
 *
 * The whole-column threshold is back for the drag's STEP while smooth scrolling is off (see
 * snapManualPosition), and deliberately NOT for this discriminator, which is a few px in both
 * modes: what counts as a click rather than a scroll is a question about the hand, not about the
 * grid the scroll then moves on.
 */
const DRAG_SLOP_PX = 3;

/**
 * HOW LONG AFTER A RIGHT PRESS ENDS a `contextmenu` is still swallowed wherever it lands, in ms. On
 * Windows the menu is dispatched after the mouseup, which has already ended the gesture - and a
 * carry is often let go over the panels beside the canvas, where nothing else would stop it.
 */
const CONTEXT_MENU_SWALLOW_MS = 500;

/**
 * WHAT ABANDONS A RIGHT DRAG mid-gesture, writing nothing (CONTEXT.md: Carried Note): the song
 * starting to play (right presses do nothing then), the song locking, a recording, a layer switch,
 * and the canvas being handed a different song or view - the press was aimed at what it no longer
 * shows.
 */
function rightPressCancelledBy(
  previous: ComposerRendererState | null,
  next: ComposerRendererState
): boolean {
  if (next.isPlaying || next.songLocked || next.isRecordingAudio) return true;
  if (!previous) return false;
  return (
    next.currentLayer !== previous.currentLayer ||
    next.columns !== previous.columns ||
    next.proView !== previous.proView
  );
}

/**
 * What ComposerRenderer.overlayColumn holds when NO column carries the selected overlay, which is
 * the whole of R1's "the line and the highlight are mutually exclusive" in one value. A column index
 * is a non-negative array index, so `index === NO_OVERLAY_COLUMN` is false for every drawn column
 * and the pool holds no view for it (`columnSlots.holding(NO_OVERLAY_COLUMN)` is undefined) - so
 * paintColumn, paintSelectionOverlay and
 * syncOverlayColumn all need no mode test of their own.
 */
const NO_OVERLAY_COLUMN = -1;

/**
 * Columns of over-draw kept on each side of the strip the canvas actually shows.
 *
 * With a snapping scroll one column of bleed would do - the window moved a whole column at a time,
 * so a column was either drawn or off-screen. A gliding scroll spends most of its time BETWEEN two
 * integer positions, with a column straddling each edge, and the frame that first needs the column
 * beyond it is the frame it becomes visible on. The bleed is what makes entering columns get
 * painted before they are on screen rather than on the frame they appear.
 */
const WINDOW_BLEED_COLUMNS = 2;

/**
 * An ascending list of column indexes as its runs of adjacent ones, `[first, last]` each - what the
 * timeline outlines a cut as (CONTEXT.md: Cut). A cut is one run when it is made, and splits only
 * where a column has since been inserted inside it.
 */
export function columnRuns(indexes: readonly number[]): [number, number][] {
  const runs: [number, number][] = [];
  for (const index of indexes) {
    const run = runs.at(-1);
    if (run !== undefined && index === run[1] + 1) run[1] = index;
    else runs.push([index, index]);
  }
  return runs;
}

/**
 * The PIXEL half of what the drawn window is a function of - the other half is the scroll position,
 * which is fractional and travels separately (see isColumnVisible). `columnsPerCanvas` is NOT in it
 * and cannot be: `columnWidth` is `nearestEven(width / columnsPerCanvas)`, so a canvas fits between about
 * `columnsPerCanvas` and `columnsPerCanvas + 2.5` whole columns depending on how that rounding
 * landed, and at the small widths the mobile/preview canvases use the slack is the larger figure.
 * The window is derived from the pixels for that reason rather than from a column count plus a
 * margin that would have to be big enough for the worst rounding.
 */
export interface ColumnWindowGeometry {
  /** The notes canvas' width, in px. */
  width: number;
  /** One column's width, in px. */
  columnWidth: number;
  /** The playhead's distance from the canvas' left edge, in px. */
  playheadX: number;
}

interface ComposerRendererTheme {
  timeline: {
    hex: string;
    hexNumber: number;
    selected: number;
    border: number;
  };
  sideButtons: {
    hex: string;
    rgb: string;
  };
  main: {
    background: number;
    backgroundHex: string;
    backgroundOpacity: number;
  };
  /**
   * The span-tail colour of the CURRENT layer. Captured here rather than read live in the draw
   * path: a `ThemeProvider.get(...)` inside a draw is both an allocation per painted column and a
   * reactive read, which would join (and, on any run that skipped it, leave) the canvas $effect's
   * dependency set. The channel that repaints tails after a theme edit is subscribeTheme ->
   * handleThemeChange -> recalculateCacheAndSizes, which drops the pool and repaints everything.
   *
   * paintTails does not read THIS field - see ComposerRenderer.paintTailAccent for the copy it
   * reads instead and why the two are updated at different moments.
   */
  tailAccent: number;
  /**
   * The playhead's colour, captured for the same reason tailAccent is: drawPlayhead must not do a
   * live `ThemeProvider.get(...)`.
   *
   * It is the SAME theme key as tailAccent - `accent`, which is what the current layer's span tails
   * are drawn in - so the line matches the layer being edited rather than being a colour of its
   * own.
   *
   * READ BY drawColumnRulerFlags TOO, and through THIS field rather than through `pro.accent`
   * beside it, which holds the very same number: the ruler's transient hover/scrub triangle borrows
   * the playhead's shape and colour. If the playhead is recoloured away from `accent`, this related
   * pointer feedback must move with it rather than stay behind with the offscreen-zone arrow.
   *
   * They are separate fields because tailAccent has a second copy that moves at a different
   * moment (paintTailAccent), and this one does not: of drawPlayhead's three callers - init(),
   * recalculateCacheAndSizes and syncPlayheadVariant - the second is the theme path, so the usual
   * story is that the line and the pool are recoloured by the same call. The exception is a
   * TRANSPORT FLIP landing inside that debounce: handleThemeChange replaces this.theme
   * synchronously, so a play press in those 50ms redraws the mark in the new colour a moment before
   * the pool catches up. Harmless, and worth having stated rather than looking like a bug.
   */
  playhead: number;
  /**
   * The selected column's overlay colour, `composer_accent` - the same key generateCache bakes into
   * the "current" bar texture ColumnView.paintSelection lays over the notes region. Captured for
   * the Column Ruler's continuation of that overlay (columnRulerSelection), which is drawn by
   * drawColumnRulerFlags and so must not do a live `ThemeProvider.get(...)` either.
   */
  selectedColumn: number;
  /** Flat colours used by the tiny raster marks; alpha is applied per head/tail by the builder. */
  minimap: {
    current: number;
    visible: number;
  };
  /**
   * THE PRO VIEW'S OWN INK (CONTEXT.md: Pro View), captured with the rest for the reason tailAccent
   * is: these are read inside draw calls, and a live `ThemeProvider.get(...)` there is an allocation
   * per painted column and a reactive read besides. Built in both views - five Color reads on a
   * channel that already does a dozen - so the two theme literals stay one shape.
   *
   * The unavailable rows are a colour per column background rather than one tint over all of them
   * (composerGridPalette): each is that column's own colour, sunk and greyed, so a row crossing a
   * tempo column stays a tone of it. A white wash at 0.2 was the loudest mark on a dark theme's grid.
   */
  pro: {
    /**
     * An unavailable row's colour on each column background: `standard` by the beat alternation
     * (light, dark - generateCache's bars 0 and 1) and `tempo` by tempo changer id.
     */
    inertRows: { standard: number[]; tempo: number[] };
    /** The same row on the row-label strip's backing, and the strip's right edge. */
    stripInertRow: number;
    stripEdge: number;
    /** The two zone lines, in the CURRENT layer's own note colour - the zone is that layer's reach. */
    zoneLine: number;
    /** The offscreen-zone arrow's fill - the theme's attention colour (see PRO_ARROW_WIDTH). */
    accent: number;
    /** The row-label strip's backing and the ink of the labels standing on it. */
    stripBackground: number;
    /**
     * ...and the COLUMN RULER'S ink as well, for its ticks and its timestamps alike.
     *
     * The reuse is exact rather than convenient: this is
     * `getTextColorFromBackground(primary)` - the theme's own readable answer for text standing on
     * `primary` - and the ruler's band is left as the canvas' clear colour, which IS `primary` (see
     * COLUMN_RULER_TICK_WIDTH's block for why the band paints no backing of its own). The strip
     * takes the same ink over its 0.12 layer of the same colour. A second field holding the same
     * number would be a second thing to keep in step for no answer of its own.
     */
    stripText: number;
    /** The out-of-zone dim's alpha: PRO_OUT_OF_ZONE_ALPHA, lighter on a light theme. */
    outOfZoneAlpha: number;
  };
}

interface MinimapIdleDeadline {
  timeRemaining(): number;
}

type MinimapIdleSchedule = { kind: 'idle'; id: number } | { kind: 'timeout'; id: number };

/**
 * THE IDLE PREFILL OF CELL PICTURES (ADR-0031), its knobs. A picture is baked the first time a cell
 * needs it; the paint of the columns on screen bakes what they need at once, and this walks the rest
 * of the song in idle time so that a column entering the canvas later finds its picture ready.
 * Both halves of the work are sliced: the walk works out each column's pictures (CPU), a bake is a
 * generateTexture (GPU), and a song can have thousands of columns.
 */
export const COMPOSER_NOTE_PREFILL_CONFIG = {
  /** The most pictures one slice bakes while the canvas rests and the song is stopped. */
  maxBakesPerSlice: 4,
  /** The most columns one slice walks. A column already walked costs one lookup. */
  maxColumnsPerSlice: 256,
  /** The most one slice spends, in ms, whatever idle time the browser offers. */
  sliceBudgetMs: 6,
  /** Where requestIdleCallback is missing (Safari): the wait before each timer slice. */
  fallbackDelayMs: 8,
  /** requestIdleCallback's own timeout, so that a page that is never idle still gets there. */
  idleTimeoutMs: 250,
  /**
   * WHILE THE SONG PLAYS OR THE CANVAS MOVES, a slice works only in real idle time (a
   * requestIdleCallback that did not time out) and only while at least this much of it is left,
   * and bakes one picture at most: the time before the next frame is what keeps a slice from
   * costing one. Where there is no idle time to read, it waits this long and looks again.
   */
  movingMinIdleMs: 6,
  movingRetryMs: 250,
} as const;

/** The prefill's state - see ComposerRenderer.syncNotePrefill. */
interface NotePrefill {
  /** What the pictures depend on: a change of any of these starts a new walk from nothing. */
  cache: ComposerCache;
  currentLayer: number;
  instruments: InstrumentData[];
  songPitch: Pitch;
  /** What the walk covers: a change of either starts the walk again, keeping what it knows. */
  columns: NoteColumn[];
  structureVersion: number;
  /**
   * EACH COLUMN WALKED, with the `version` it had (NoteColumn.version): a column whose version has
   * not moved holds the same notes, so its pictures are already baked or queued. This is what makes
   * a walk started again by an edit cost one lookup per column but the edited ones. Weak, so that a
   * column removed from the song is not kept alive by it.
   */
  walked: WeakMap<NoteColumn, number>;
  /** Keys (notePictureKey) found missing, baked in this order from `next` on. */
  queue: number[];
  next: number;
  /** The keys in `queue` from `next` on, so that a key is queued once. */
  queued: Set<number>;
  /** The column the walk began at (where the canvas stood), and how many it has walked from it. */
  start: number;
  visited: number;
}

interface TimelineMinimapBuild {
  generation: number;
  graphics: Graphics;
  builder: ComposerTimelineMinimapBuilder;
  readyToInstall: boolean;
}

// The reactive input ComposerCanvas.svelte pushes into update() on every relevant change via its
// own $effect.
//
// EVERY FIELD HERE IS A VALUE OR A PLAIN ARRAY - no `$state` proxy, and nothing reached through the
// song. Two separate reasons, both load-bearing:
//
//  - update() DIFFS these fields (see needsUnconditionalRepaint, and update() for the version half). A field reached through a live song is the
//    same object on both sides of the comparison, so the branch it gates is permanently false -
//    silently. `structureVersion` exists because the column array keeps one identity across the
//    edits that mutate it in place, so an identity comparison does not see those; `columns`'
//    identity is diffed beside it, because a structure version is per-instance and a freshly loaded
//    song starts at 0.
//  - draw() indexes the arrays per column and per note (hundreds of element reads per full
//    repaint), and an element read through Svelte's deep proxy is a Proxy trap plus a dependency
//    registration - measured at ~20x a plain read. `columns` comes from ComposedSong's
//    `#structure`-guarded getter; `instruments`, `breakpoints` and `selectedColumns` are
//    `$state.raw` at their declarations. A future field backed by a deep `$state` array must be
//    hoisted into a plain copy in the canvas's $effect rather than indexed in the loops.
//
// `beatMarks`, `columnsPerCanvas`, `bpm` and `smoothScroll` are the settings values this class
// needs, taken as scalars rather than as the `ComposerSettings.data` object they come
// from. That object's identity never changes when a setting is edited, so a diff could not see one;
// and reading them in the canvas's $effect - rather than deep inside a draw that may or may not run
// - is what subscribes that effect to them at all. ComposerCanvas.svelte's $effect is the one place
// all four are read off `settings`, which is also what keeps `bpm` the same number the transport
// spaces columns by - see that field.
export interface ComposerRendererState {
  columns: NoteColumn[];
  /**
   * ComposedSong's graph version, captured. Comparable only against another capture from the SAME
   * song, which is why `columns` above is diffed alongside it.
   */
  structureVersion: number;
  /**
   * Whether the song is playing, which is half of the `isPlaying && smoothScroll` condition -
   * "the transport owns the scroll position" - that syncScrollSchedule and handleWheel both gate
   * on. It used to be read nowhere in this class and was excluded from the repaint diff on the
   * grounds that it changed no pixel - true while the scroll snapped. It decides whether a moved
   * `selected` is a glide or a jump now, so syncScrollSchedule reads it on every update, and since
   * the playhead swap it also decides WHICH mark the playhead is (COMPOSER_PLAYHEAD_CONFIG). It is
   * still not in needsUnconditionalRepaint: neither of those is a COLUMN's appearance, and the
   * playhead has its own redraw-on-the-flip path rather than riding a full repaint - see
   * syncPlayheadVariant.
   */
  isPlaying: boolean;
  /**
   * Absolute `performance.now()`-domain time at which `selected` begins sounding during playback.
   * Composer maps the transport's AudioContext boundary into this clock before publishing the
   * state. Keeping the boundary explicit lets the renderer wait for a future anchor margin, or
   * catch up fractionally when a transport callback reaches the main thread late, instead of
   * pretending callback arrival is the audio boundary.
   */
  playbackColumnStartMs: number;
  /**
   * Monotonic identity of the current playback anchor. It stays unchanged for ordinary transport
   * advances and increments whenever Composer anchors/re-anchors (play start or a manual seek).
   * `selected + 1` is therefore a continuous transport tick only when this value is unchanged; a
   * manual one-column seek is a discontinuity despite having the same numeric delta.
   */
  playbackAnchorGeneration: number;
  isRecordingAudio: boolean;
  // The instrument roster, passed as its OWN field rather than reached through the song. It used
  // to be `song: ComposedSong` and the draw path read `state.song.instruments` - which meant the
  // canvas's $effect depended on the roster only implicitly, through a read that happens deep
  // inside renderer.update(). That worked while every edit handed the effect a freshly cloned
  // `song`; with a stable song identity the effect would never re-run on an instrument change,
  // and it is dropped entirely on any early-returning draw. Explicit prop, explicit dependency.
  //
  // Diffed BY ARRAY IDENTITY: InstrumentSettingsPopup edits the live InstrumentData in place and
  // ComposedSong.setInstrument then publishes a clone of it, so a value comparison between two
  // captures compares the mutated object against its own copy and reports equal.
  instruments: InstrumentData[];
  /**
   * The SONG's Basepoint. Its own field for the same reason `instruments` is: since ADR-0007 a
   * note's grid row is `gridRowForNumber(track instrument, effective Basepoint, number)`, so
   * this decides where every note DRAWS, not just how it sounds. Diffed in
   * needsUnconditionalRepaint — a Basepoint change also rewrites every number and touches every
   * column, so the narrowed path would repaint anyway; the field is diffed so the two reasons
   * stay independent rather than one silently relying on the other.
   */
  songPitch: Pitch;
  selected: number;
  currentLayer: number;
  // Read by computeCanvasSize, which runs at init and on the resize/theme path rather than per
  // draw. It scales BOTH canvas dimensions, so it decides every column's x, every note's y and the
  // size of both canvases. Composer.svelte passes it as a static prop, which is the reason
  // needsUnconditionalRepaint does not compare it.
  inPreview?: boolean;
  /**
   * THE PREVIEW CARD'S MEASURED HEIGHT, in px, and only /theme sends one (composerCanvasSize's
   * `frameHeight`): the Pro View fills the box the composer is laid out in, which is the window on
   * the composer route and that card in the preview.
   *
   * It is on the state object for the canvas' $effect to read like every other input, but update()
   * does not act on it - a changed frame is a RESIZE, and ComposerCanvas.svelte calls
   * recalculateCacheAndSizes for it, which re-reads the state this holds.
   */
  previewHeight?: number;
  /** ...and its width, which the preview's canvas fills in both views (composerCanvasSize's
   * `frameWidth`). Handled exactly like `previewHeight`: a resize, not an update. */
  previewWidth?: number;
  /** ComposerSettings' `beatMarks`, as a number: decides the light/dark bar-group alternation. */
  beatMarks: number;
  /**
   * THE SONG REFUSES EDITS (a MIDI import holds it). The only pixel it decides is the add-page
   * button past the last column, which is hidden while it is set - the other edits are refused by
   * Composer.svelte, behind the callbacks.
   */
  songLocked: boolean;
  /**
   * ComposerSettings' `columnsPerCanvas`, as a number. Read ONCE, in the constructor: a changed
   * value arrives as a fresh ComposerRenderer instead, because Composer.svelte wraps the canvas in
   * {#key settings.columnsPerCanvas.value}. It is on the state object so the canvas's $effect
   * reads it like every other input, not because update() re-reads it.
   */
  columnsPerCanvas: number;
  /**
   * ComposerSettings' `proView` (CONTEXT.md: Pro View / Compressed View), as the user has it -
   * /theme's preview included, where the frame the view fills is `previewHeight` above.
   *
   * Read like `columnsPerCanvas` is - once, for geometry - because it arrives the same way: a flip
   * remounts this class through the parent's `{#key}`, since the canvas' size, the ComposerCache's
   * texture sizes and the whole scene's layout all depend on it. It is on the state object so the
   * canvas' $effect reads it through the one channel every other input uses (see that file's
   * dependency rule), not because update() re-reads it.
   *
   * WHAT IT DECIDES, now that phases C and D have landed: the mini-timeline strip is at the TOP of
   * the canvas with the notes region below it and the canvas fills the window's leftover height
   * (phase B); a note draws at its absolute Note Number's own row on the chromatic axis instead of
   * on its Song-Grid slot, framed by the current layer's Editable Zone and its overlay, striping and
   * row-label strip; the playhead stands at a quarter of the width instead of the middle (spec §6,
   * PLAYHEAD_X_FRACTION); and a settled tap on the stage EDITS the cell under it instead of
   * selecting its column, while a hold opens the duration popover (spec §7 - see handleStageUp).
   */
  proView: boolean;
  /**
   * THE VIEW LOCK (CONTEXT.md: View Lock; spec §2), in the Pro View only - `true` is the default and
   * the Compressed View leaves it meaningless (there is no frame to lock: every row of a column is on
   * screen at once).
   *
   * LOCKED, the frame is pinned to the current layer's Editable Zone and nothing but a zone change
   * moves it. UNLOCKED, a stage drag pans the camera as well (dy through clampCameraY, dx unchanged),
   * and the frame stays where the hand left it THROUGH EVERYTHING - a zone change included (user
   * revision 2026-08-27) - see handleStageSlide and syncProCamera.
   *
   * EPHEMERAL UI STATE and not a setting: Composer.svelte owns it (every mount starts locked) and it
   * arrives through the props channel like every other reactive value, read in ComposerCanvas.svelte's
   * $effect object per that file's dependency rule. It is DIFFED here rather than only read, because
   * the false->true transition is itself a command: re-locking eases the camera back to the zone
   * (syncProView), which nothing else on the state object could ask for.
   */
  viewLocked: boolean;
  /**
   * WHETHER THE PRO VIEW'S KEYBOARD SHEET IS UP (CONTEXT.md: Pro View; spec §8), which this class
   * needs for one reason only: a settled tap on the canvas PUTS IT DOWN and edits nothing
   * (composerInput.stageReleaseIntent's `dismiss-sheet`).
   *
   * It used to need nothing at all, because the sheet's backdrop covered the canvas and the press
   * never reached pixi. The scrim covers the keyboard's own band now - the canvas above it stays
   * bright and live, which is what lets a DRAG scroll the song while the sheet is up - so the
   * swallow is a rule this class applies rather than an element that ate the event.
   *
   * Composer.svelte's `keyboardRaised || isRecordingAudio`, i.e. the same flag the raised class on
   * the grid is written from, so the rule and the picture cannot disagree. Ephemeral like the View
   * Lock, read in ComposerCanvas.svelte's $effect object per that file's dependency rule; nothing
   * here DIFFS it (it changes no pixel this class draws).
   */
  keyboardRaised: boolean;
  /**
   * ComposerSettings' `noteNameType`: the wording the composer keyboard prints on its keys, and
   * therefore what the Pro View's row-label strip prints on the rows that ARE keys (spec §2 - the
   * strip shows what the key shows, resolved through the same Instrument.getNoteText call).
   *
   * READ IN ComposerCanvas.svelte's $effect object like every other scalar, per that file's
   * dependency rule, and DIFFED here: unlike `proView` it can change under a live renderer (the
   * settings row is one click away) and it changes no column's pixels, so nothing else on the state
   * would notice it - see syncProStrip's key.
   */
  noteNameType: NoteNameType;
  breakpoints: number[];
  selectedColumns: number[];
  /**
   * CONTEXT.md: Cut. The columns a pending cut will move, as indexes into `columns`, drawn as the
   * cut band (ColumnView.paintSelection) and outlined on the timeline. REPLACED, never edited, by
   * its owner - Composer.svelte's `cutColumnIndexes`, which hands over one constant empty array
   * while no cut pends - and compared by identity like `selectedColumns` for that reason.
   */
  cutColumns: number[];
  /**
   * ComposerSettings' `smoothScroll`, which chooses between TWO MUTUALLY EXCLUSIVE ways of marking
   * where the composer is - and, since it also gates manual motion, between a canvas that moves
   * continuously and one that moves in whole columns. It decides six things:
   *  - whether a playback tick GLIDES through its column or snaps to it (syncScrollSchedule);
   *  - whether the playhead is on screen at all (playheadIsVisible, which also gates it on the
   *    recording flag, written onto playheadGraphics.visible by init() and update());
   *  - whether the SELECTED-column overlay exists at all (overlayColumn, which is
   *    NO_OVERLAY_COLUMN while this is on);
   *  - whether the WHEEL follows hardware deltas and idle-settles the canvas, or only moves
   *    `selected` and lets the transport re-anchor (handleWheel);
   *  - whether a manual DRAG follows the pointer continuously or moves a whole column at a time,
   *    on the notes stage and on the mini-timeline alike (snapManualPosition);
   *  - whether wheel deltas move continuously before an idle EASE, or step whole columns at once.
   * The last two are a deliberate reversal: manual motion was continuous in both modes for one
   * round, and the setting now covers it. The tools-selection overlay is a different sprite state
   * and is unaffected by this in either direction - see ColumnView.paintSelection.
   *
   * It does NOT change the layout: the container offset puts the start of the scrolled-to column
   * under the canvas centre in both modes, so the two are comparable at one layout.
   *
   * It is keyed on the SETTING and not on `isPlaying`, so a stopped composer with this on shows the
   * playhead and no overlay - the standby MARK, which in the Compressed View is the rectangle
   * around the column rather than the line (COMPOSER_PLAYHEAD_CONFIG); `isPlaying` chooses between
   * the two marks and never between the playhead and the overlay, which stays this setting's
   * question alone. needsUnconditionalRepaint compares it, because a toggle changes pixels on
   * columns whose own `version` counter did not move.
   */
  smoothScroll: boolean;
  /**
   * ComposerSettings' `bpm`, as a number: what lets this class work out how long a column lasts and
   * therefore how fast to travel through it - see columnDurationMs.
   *
   * THE SETTING AND NOT `song.bpm`, and the two must carry the same number: the transport this
   * glide keeps time with commits columns on the SONG's boundary grid (ADR-0008 -
   * ComposedSong.columnsDurationMs, at `song.bpm`), so a disagreement is a glide that outruns or
   * lags the audio it accompanies. Composer.svelte is what holds them equal: it seeds `song.bpm`
   * from these settings at declaration and again when the stored ones land, writes every bpm edit
   * straight onto the song (handleSettingChange's songSetting branch), and re-seeds the setting FROM
   * the song whenever one is loaded.
   *
   * This field records what that sync going missing looks like: reading `song.bpm` here, back when
   * a persisted composer bpm was not seeded onto a fresh song, left the glide running at one tempo
   * and the transport at another for anyone who opened the composer with no songId.
   */
  bpm: number;
}

// onGeometryChange reports pixi/DOM-measurement-derived geometry back up to the Svelte template,
// which cannot compute it independently. Since the mini-timeline moved onto the notes canvas, the
// SPLIT between the two regions is part of that: the three timeline buttons are absolutely
// positioned over the strip the canvas draws, so the template needs the strip's own top and height
// to put them there rather than a second copy of composerCanvasGeometry.composerTimelineHeight().
// It reports no INSET: where the buttons sit horizontally is decided by App.css, and the renderer
// derives the strip's own bounds from the same TIMELINE_INSET_* constants that stylesheet is
// cross-checked against (test/composerCanvasCss.test.ts) - a reported inset would be a second
// statement of a number the CSS already owns.
/**
 * A RIGHT PRESS'S SOUNDS AND WRITES (CONTEXT.md: Carried Note, End Drag). The renderer resolves
 * which note or cell the press is about and when the gesture ends; Composer.svelte owns the song.
 * Each write is called once, at the release - nothing is written while a note is carried.
 */
export interface ComposerRightPressCallbacks {
  /** Sound a Note Number on the pressing track - on the press and on each new row, Mute and Solo aside. */
  sound: (trackIndex: number, number: number) => void;
  /** A right click released without moving. */
  toggle: (toggle: RightToggle) => void;
  /** A Carried Note let go. */
  drop: (drop: CarryDrop) => void;
  /**
   * An End Drag let go with a Duration other than the one it started at. `button` is the mouse
   * button that pulled it - the handle answers the left one too - so the canvas can treat a left
   * press the way it treats every other left-button edit.
   */
  endDrag: (edit: {
    trackIndex: number;
    startColumn: number;
    number: number;
    span: number;
    button: 0 | 2;
  }) => void;
}

export interface ComposerRendererCallbacks {
  /** `forceAnchor` marks a gesture's release, even when it lands on its last published floor. */
  selectColumn: (index: number, ignoreAudio?: boolean, forceAnchor?: boolean) => void;
  toggleBreakpoint: () => void;
  /**
   * A SETTLED TAP ON A PRO VIEW CELL (spec §7): the column the pointer was over and the Note Number
   * its row stands for, both already resolved here - and nothing else. What the tap DOES with them
   * (add / remove / nothing) is Composer.svelte's, because it is a question about the song, the
   * current layer and its Basepoint; this class knows only where the finger was.
   *
   * NEVER CALLED IN THE COMPRESSED VIEW, where the same release selects a column instead.
   */
  onProCellTap: (column: number, number: number) => void;
  /**
   * A PRO VIEW CELL HELD past the composer keyboard's own long-press threshold without the pointer
   * leaving the slop (spec §7): the cell, plus where it is ON SCREEN so the duration popover can
   * anchor to a rectangle that has no element.
   *
   * @returns whether anything TOOK the long press. `true` consumes the gesture - the release that
   * follows edits nothing, and every further move of the still-held pointer feeds
   * onProCellLongPressDrag below (user revision, 2026-08-22) - and `false` leaves it an ordinary
   * press, which is what makes a hold on an empty cell (deliberately untaken: a finger pausing
   * before a scroll must not write a note - user, 2026-08-22) or on any cell while the song plays
   * (where holding means recording a sustain) behave exactly like a hold on a keyboard key that
   * opens no popover: it still completes as a tap.
   */
  onProCellLongPress: (column: number, number: number, rect: ScreenRect) => boolean;
  /**
   * THE CONSUMED HOLD'S OWN DRAG (spec §7, user revision 2026-08-22): the duration popover is open
   * under the still-held finger, and this is that finger's horizontal travel FROM THE PRESS ORIGIN,
   * absolute and re-reported on every move - the same origin+delta rule the keyboard's
   * drag-after-hold applies, so a wander back restores the span it started at. Fired only while the
   * long press was taken; the press can no longer pan, tap, or edit anything else.
   */
  onProCellLongPressDrag: (deltaX: number) => void;
  /**
   * THE TAKEN HOLD'S FINGER CAME UP (CONTEXT.md: Duration Hold): the Duration Hold this canvas
   * opened is over. The popover OUTLIVES it - this says nothing about dismissing it - but the rules
   * that hold only while a finger is down end here: a column change dismisses again, and the
   * selection can no longer move the span.
   *
   * Fired exactly once per taken hold, by whatever ends the press (the release, a cancel, a blur,
   * the renderer being destroyed), and never for a hold nothing took.
   */
  onProCellLongPressEnd: () => void;
  /**
   * A SETTLED TAP ON THE CANVAS WHILE THE KEYBOARD SHEET IS UP: put it down, and edit nothing
   * (spec §2's dismiss-and-swallow, decided by composerInput.stageReleaseIntent).
   *
   * The Pro View only, and never together with onProCellTap - the two are exclusive branches of the
   * same release, which is what makes "the first tap dismisses" true of a tap anywhere on the
   * canvas, cell or no cell.
   */
  onKeyboardDismiss: () => void;
  /**
   * THE USER TOOK THE FRAME: a pinch or a ctrl+wheel zoomed the rows while the View Lock was closed
   * (spec §7, user revision 2026-08-22), so the padlock has to follow the gesture.
   *
   * The Pro View only, and one-way: this class never asks for the lock to CLOSE - that is the
   * button's, and closing it is what resets the zoom (syncProCamera's 'relock'). Called only on the
   * transition, so a zoom made while already unlocked says nothing.
   */
  onViewUnlock: () => void;
  /**
   * A settled tap on the add-page button past the last column (ADD_PAGE_FILL_ALPHA): append a page.
   * How many columns that is, and whether the song takes them, is Composer.svelte's.
   */
  onAddPage: () => void;
  /** CONTEXT.md: Carried Note, End Drag - what a right press on the notes stage sounds and writes. */
  rightPress: ComposerRightPressCallbacks;
  /**
   * THE PRO VIEW'S VERTICAL CAMERA, for the scrollbar ComposerCanvas.svelte stands over the notes
   * region's right edge: where the window is down the axis, how long the axis is, and how tall the
   * window - see proViewGeometry.ProScroll.
   *
   * Reported from the seams that paint the camera (applyCameraY, and drawNotesStage's Pro View
   * layers), and only when one of the three numbers moved: a playback tick that moves nothing
   * vertical reports nothing. Never called in the Compressed View, which has no vertical camera.
   * Optional because only that scrollbar listens.
   */
  onProScroll?: (scroll: ProScroll) => void;
  onGeometryChange: (geometry: {
    width: number;
    /** the NOTES region's height - the canvas is this plus timelineHeight */
    height: number;
    /** Legacy split field, now zero because the former padding is part of timelineHeight. */
    timelinePadding: number;
    timelineHeight: number;
    /**
     * The strip's top edge on the canvas, which is the ONE number that says which end of it the
     * mini-timeline is at: `height + timelinePadding` in the Compressed View, `timelinePadding`
     * (i.e. 0) in the Pro View, where the strip is at the TOP and the notes region below it.
     *
     * Reported rather than re-derived in the template, for the same reason the split already was:
     * the DOM row of timeline buttons is absolutely positioned over the strip THIS class drew, so a
     * second statement of where that is could disagree with it silently. Both come from
     * composerCanvasGeometry.composerTimelineStripY.
     */
    timelineTop: number;
    /**
     * THE COLUMN RULER'S BAND (CONTEXT.md: Column Ruler; spec 2026-08-27 §5) - its own top edge on
     * the canvas and its own height - in the Pro View, and 0/0 in the Compressed one, which has no
     * ruler at all.
     *
     * REPORTED FOR THE REASON THE STRIP'S TOP IS. ComposerCanvas.svelte reads both values to extend
     * the mobile side chevrons over the ruler without re-deriving
     * `TIMELINE_BAND_PADDING * 2 + timelineHeight` or copying the ruler's height. That second copy is
     * exactly what this whole report exists to prevent, especially in a mobile-only branch.
     *
     * The three reported tops TILE the canvas with no gap and no overlap - `timelineTop +
     * timelineHeight === rulerTop` and `rulerTop + rulerHeight === composerNotesRegionY(...)` in the
     * Pro View - which is the property test/composerCanvasCss.test.ts checks of the geometry module
     * and test/composerRenderer.test.ts checks of this report.
     */
    rulerTop: number;
    rulerHeight: number;
    /**
     * ONE ROW'S HEIGHT in the Pro View, 0 in the Compressed one - reported for the same reason the
     * strip's own top is: a DOM element over the canvas is positioned against it, and a second
     * statement of it could disagree.
     *
     * It moves with the user's ZOOM as well as with the window (proRowHeight - since spec §4's
     * 2026-08-27 revision a layer switch moves it no more), so ComposerCanvas.svelte cannot derive
     * it from the reported region height alone - the left side chevron is inset by
     * `proStripWidth(rowHeight)` so it does not stand on the row labels, and that inset follows a
     * pinch.
     */
    rowHeight: number;
    hasCache: boolean;
  }) => void;
}

/**
 * Whether a column is inside the drawn window. This is the DEFINITION - stated as the overlap test
 * it really is, over the strip the column occupies - and visibleColumnRange() below is the closed
 * form of the same set. test/composerRenderer.test.ts pins the two against each other rather than
 * assuming they agree, over the option list it reads out of ComposerSettings.data.columnsPerCanvas
 * and over fractional scroll positions as well as integer ones.
 *
 * `scrollPosition` is fractional during a glide, which is what the two forms have to agree on:
 * every column-counting shortcut that was exact while the scroll snapped stops being exact halfway
 * between two columns.
 *
 * Strict on both sides, so a column touching the bleed boundary exactly is outside. That is a
 * choice about a measure-zero case and not a claim that it matters; what matters is that both forms
 * make the SAME choice.
 */
export function isColumnVisible(
  pos: number,
  scrollPosition: number,
  geometry: ColumnWindowGeometry
) {
  const { width, columnWidth, playheadX } = geometry;
  const bleed = WINDOW_BLEED_COLUMNS * columnWidth;
  //where the column's own strip lands on the canvas, in px from its left edge
  const left = playheadX + (pos - scrollPosition) * columnWidth;
  return left + columnWidth > -bleed && left < width + bleed;
}

/**
 * WHERE THE PRO VIEW PUTS A NOTE, handed to a column view as one object: the axis its rows are on,
 * the camera offset that axis is looked at through, and one row's height (spec §4).
 *
 * NULL IS THE COMPRESSED VIEW, and that is the whole of the switch a painted column sees - the
 * Song-Grid path below reads none of these and cannot be reached with them present. All three move
 * only through ComposerRenderer (the axis with the song's structure, the camera with the lock's
 * framing or the user's own pan, the row height with the canvas and the zoom), so a view never has
 * to ask for them.
 */
interface ProPaintGeometry {
  axis: ProViewAxis;
  cameraY: number;
  rowHeight: number;
  /** Pixels above the notes region that remain visible through the translucent ruler. */
  topBleed: number;
}

/**
 * THE INERT ROWS ON SCREEN, which every column of one paint shares (ComposerRenderer.proRowBands):
 * which rows they are depends on the axis, the zone, the row height, the camera and the region, and
 * nothing of the column, so they are worked out once for all of them and again only when one of
 * those moves. ONE OBJECT, WRITTEN IN PLACE, and its arrays only ever grow, as proPaint is.
 */
interface ProRowBands {
  /** What the rows were worked out from - the key the next paint compares against. */
  axis: ProViewAxis | null;
  zone: EditableZone | null;
  rowHeight: number;
  cameraY: number;
  regionHeight: number;
  topBleed: number;
  /** How many inert rows are on screen; the arrays hold at least that many. */
  count: number;
  /** Each one's top in a column's own coordinates, `row * rowHeight - cameraY`, in row order. */
  tops: number[];
  /**
   * Where the hatch tile starts above the camera's top, `cameraY % GRID_HATCH_SPACING`: the `y`
   * offset hatchFill gave the Graphics' texture fill, which laid its tile in the song's rows.
   */
  tileTop: number;
}

/** Where a view's band mesh sits among its children: after the background, the overlay, the marker. */
const BAND_CHILD_START = 3;
/** A band is a quad: its four corners, as buildRectangle triangulates a rect. */
const BAND_QUAD_VERTICES = 4;

/**
 * How many rows between a zone's two lines take no note: the most row bands a column can show,
 * which it does when the whole zone is on screen.
 */
function inertRowCount(zone: EditableZone): number {
  let count = 0;
  for (let number = zone.min; number <= zone.max; number++) if (!isAddable(zone, number)) count++;
  return count;
}

interface ColumnPaintParams {
  index: number;
  notes: ColumnNote[];
  currentLayer: number;
  instruments: InstrumentData[];
  songPitch: Pitch;
  sizes: { width: number; height: number };
  cache: ComposerCacheData;
  /**
   * The cache whose data `cache` is, asked for each cell's picture (ComposerCache.notePicture),
   * which it bakes the first time a cell needs it (ADR-0031).
   */
  pictures: ComposerCache;
  background: Texture;
  isBreakpoint: boolean;
  isSelected: boolean;
  isToolsSelected: boolean;
  /**
   * CONTEXT.md: Cut. Null off the cut; on it, which ends of its run of cut columns this one stands
   * at (ComposerCache's cutEdgesOf), which is the cut band texture it takes.
   */
  cutEdges: number | null;
  /** CONTEXT.md: Pro View. Null in the Compressed View, whose rows are the Song Grid's. */
  pro: ProPaintGeometry | null;
}

/**
 * WHICH COLUMN a pooled view last painted, as the PAIR that identifies it - written by
 * ComposerRenderer.paintColumn, read by columnIsAlreadyPainted (2026-08-06 reactive-model plan,
 * phase 4).
 *
 * Both halves are load-bearing, and neither is sufficient alone:
 *  - `version` is NoteColumn's plain render counter, bumped by ComposedSong's mutators over the
 *    range a changed note COVERS. It is what says the same column's CONTENT moved.
 *  - `column` is the NoteColumn object itself, because the counter is monotonic per INSTANCE and
 *    two different columns' counters are unrelated numbers (see the CONSUMER CONTRACT at
 *    NoteColumn.version). addColumns, removeColumns and pasteColumns splice the live array IN
 *    PLACE, so column objects move to new indexes under an array identity that never changed -
 *    and two of them sitting at the same number is an ordinary coincidence, not a rare one.
 *    test/composerRenderer.test.ts builds both collisions deliberately and asserts them, because
 *    the row that merely inserts a column does not happen to produce either.
 *
 * The version comparison is `!==` and not `>`, which is what NoteColumn.version's CONSUMER CONTRACT
 * asks of a consumer - a restored or freshly inserted column carries a counter BELOW every live
 * one. Stated as it actually stands: while `column` is in the key the two forms cannot differ,
 * because a given NoteColumn's counter only ever increments, so the version read at paint time is
 * never above the one read now. `!==` is what keeps that from being load-bearing - the equivalence
 * disappears the moment the object half does, and both version-only forms (with `!==` and with `>`)
 * fail the collision rows.
 *
 * `column` NULL IS "THERE IS NOTHING HERE TO COMPARE A COLUMN AGAINST", which no column equals. A
 * view owns ONE key and its painter writes both halves in place: a key object per painted column
 * was garbage made for every column entering the window.
 */
interface ColumnPaintKey {
  column: NoteColumn | null;
  version: number;
}

/**
 * WHAT IS MOVING THE SCROLL POSITION, as six mutually exclusive states. One field holds it (see
 * ComposerRenderer.motion), which is what makes "two sources wrote the position in the same frame"
 * unrepresentable rather than merely unlikely.
 *
 * THE FRAME RULE, and the whole of R2's idle requirement in one line: the renderer's frame loop
 * (`frameLoop`, a FrameLoop) runs if and only if this is not `resting`. FOUR methods write the field
 * - enterMotion, rest, settleAt and destroy - and each pairs its write with the matching
 * startMotionFrames / stopMotionFrames call in the same statement pair, which is what keeps the two
 * from drifting apart. enterMotion is the only one that starts them; the other three all assign
 * `resting`. While it runs it calls back on every frame the display shows, at whatever rate that
 * is: there is no cap (ADR-0028).
 *
 * THE RESTING INVARIANT: `resting` means the position is the whole column index this class last
 * asked `selectColumn` for, and every transition into it that anything can observe goes through
 * rest() or settleAt() - destroy() is the third and nothing reads the field after it. rest()
 * assigns from `state.selected` rather than from the position, because `selected` is what every
 * click, edit and jump downstream reasons in terms of; settleAt() assigns the position a finished
 * motion reached, which is the index it handed `selectColumn` on the way in.
 *
 * ITS SCOPE IS WHAT `smoothScroll` DECIDES, and the invariant's content is the same either way:
 *  - GLIDING: "at rest" is a strictly smaller set of moments than "the position is an integer" - a
 *    playback glide, a drag, a wheel gesture, an ease or a Coast splits them for the length of the
 *    gesture, and `resting` is the name for when they are back together.
 *  - SNAPPING: the two are the same set again. `playback` is unreachable (its only entry is inside
 *    `isPlaying && smoothScroll`), so is `easing` (easeTo settles instead), and so is `coasting`
 *    (its only entry, settleStageDrag's Flick test, is gated on
 *    `smoothScroll && !isPlaying && !isRecordingAudio`), which collapses this union to
 *    `resting | dragging`; `wheeling` is also unreachable because handleWheel takes its quantised
 *    branch in that mode, and `dragging` holds only quantised values. So the position is
 *    a whole column at EVERY instant, not merely at rest - one assertion that catches any smooth
 *    motion in that mode from any source, including one added later.
 */
type Motion =
  /** Nothing is moving the position. */
  | { kind: 'resting' }
  /**
   * The scrollSegments queue owns the position - see ScrollSegment and scrollPositionAt. Entered
   * only while smooth scrolling is on.
   */
  | { kind: 'playback' }
  /**
   * A drag release or an idle wheel settling to a whole column over SCROLL_EASE_MS. Entered only
   * while smooth scrolling is on - see the gate at the top of easeTo.
   */
  | { kind: 'easing'; from: number; to: number; startMs: number; durationMs: number }
  /**
   * A Flick's Coast: position(t) = to − (to − from) * e^(−COAST_DECAY_PER_MS * elapsed), leaving at
   * the release's own speed and landing on the whole column `to` once `durationMs` is up - see
   * motionPositionAt for the curve and coastFromRelease for how `to` and `durationMs` are fixed
   * at birth. Entered only by settleStageDrag's Flick test, so only while smooth scrolling is on,
   * the song is stopped and no recording runs.
   *
   * Unlike `easing`, entry pre-selects NOTHING: `publishedColumn` is the last column the frame
   * handed selectColumn - floor crossings publish one at a time, exactly the drag's own rule, and
   * arrival publishes `to` itself. It doubles as syncScrollSchedule's discriminator between the
   * Coast's own selectColumn round-trip and an external jump, which is why it lives ON the motion
   * rather than in a field beside it. A press during a Coast is the Catch - see handleStageDown.
   */
  | {
      kind: 'coasting';
      from: number;
      to: number;
      startMs: number;
      durationMs: number;
      publishedColumn: number;
    }
  /**
   * Hardware-driven wheel motion. Every event adds its normalised pixel delta to `position`; the
   * frame applies the latest value without interpolation, so OS/trackpad acceleration is preserved
   * and a faster event stream merely coalesces. `publishedColumn` is the floor last handed to
   * selectColumn and is also the discriminator for its reactive round-trip in syncScrollSchedule.
   * The idle timer replaces this with an ordinary `easing` settle.
   */
  | { kind: 'wheeling'; position: number; publishedColumn: number }
  /**
   * A pointer is down and the canvas is following it. `position` is written by the pointermove
   * handler and read by the frame - the handler paints nothing itself, so a pointer stream faster
   * than the frame rate coalesces into one applyScrollPosition per frame instead of one per event.
   *
   * It is the one motion both modes reach. While smooth scrolling is OFF the handlers write it
   * through snapManualPosition, so it holds a whole column and moves once per column crossed.
   *
   * ON THE `ruler` SURFACE THE FINGER NEVER WRITES `position` - THE EDGE BANDS CREEP IT
   * (CONTEXT.md: Ruler Scrub; spec §6 and its 2026-08-27 USER REVISION). A Ruler Scrub holds the
   * canvas STILL while the selection follows the finger, and "still" is not a state this class has:
   * what it has is `syncScrollSchedule` returning at its first statement for as long as a drag runs,
   * so every playback tick, snap and re-anchor is suspended and the frames go on painting whatever
   * `position` holds. Entered once at the press with the position the canvas is already at, that is
   * a canvas that does not move - for exactly as long as the finger is down, which is ADR-0014's
   * "the suspension is bounded by the gesture". The release eases to `state.selected` and the
   * invariant is back.
   *
   * THE ONE WRITER IS advanceRulerCreep, ON THE FRAME AND NOT ON A MOVE, which is what keeps the
   * sentence above true of the finger: a scrub pushed into either edge band walks the position
   * toward the song's start or end at a speed the band's depth sets, and a scrub anywhere else
   * writes nothing at all, ever. It is a frame writer BECAUSE a finger held motionless in the band
   * emits no pointer events - the creep is a state the hand holds, not a motion it makes - and the
   * frames are already running for the whole of any drag by the frame rule above.
   *
   * REJECTED: a fourth `kind` for it, or a `frozen` flag beside the position. Both would put a
   * second answer to "what is moving the canvas" in the union - and every branch that reasons about
   * a drag (the hitarea deferrals, the wheel's abdication, the schedule's suspension, the repaint
   * suppression update() lifts for this surface alone) wants exactly the drag's answer here. What
   * distinguishes a Ruler Scrub from the other two is not what moves the position; it is what does
   * not - the finger.
   */
  | { kind: 'dragging'; surface: 'stage' | 'timeline' | 'ruler' | 'carry'; position: number };
// `carry` is a right drag's EDGE CREEP (CONTEXT.md: Carried Note): entered the first time a Carried
// Note or an End Drag is pushed into an edge band, written only by advanceCarryCreep (and the wheel
// while it runs), and settled by the release. Like the ruler's, the pointer never writes it.

/**
 * WHAT A PRESS AT ONE POINT OF THE NOTES STAGE IS ABOUT (CONTEXT.md: Carried Note, End Drag): the
 * cell, the current track's rows, the current track's note on that cell (by any cell of its span)
 * and whether the point is on that note's end handle - see rightPressTargetAt.
 */
interface RightPressTarget {
  cell: { column: number; fraction: number; row: number };
  rows: CarryRows;
  note: PressedNote | null;
  endHandle: boolean;
}

/**
 * A RIGHT PRESS ON THE NOTES STAGE IN PROGRESS (CONTEXT.md: Carried Note, End Drag) - or a left
 * press on an end handle that moved, which is an End Drag the same way. See the `rightPress` field,
 * which is the only thing that ever holds one.
 */
interface RightPressGesture {
  /** The pointer that pressed; moves and releases of any other are not this gesture's. */
  id: number;
  /**
   * The `buttons` bit holding the gesture: 2 for a right press, 1 for a left press on an end handle
   * that became an End Drag (CONTEXT.md: End Drag - the handle answers both buttons).
   */
  buttonMask: 1 | 2;
  /** The track the press edits - the current one at the press; a layer switch cancels the gesture. */
  trackIndex: number;
  /** `carry` moves a note (or places a new one); `end` drags a note's end (its Duration). */
  kind: 'carry' | 'end';
  /** Canvas x/y at the press, and the latest. A window listener feeds these, in canvas space. */
  pressX: number;
  pressY: number;
  x: number;
  y: number;
  /** The canvas element's client origin at the press, which turns a window event into canvas x/y. */
  clientLeft: number;
  clientTop: number;
  /** The window's two edges in canvas x - how far past the canvas the creep keeps speeding up. */
  outerLeft: number;
  outerRight: number;
  /** Past the stage's drag slop: a carry or an End Drag. Until then the release is a toggle. */
  moved: boolean;
  /** The cell the press landed on. */
  pressColumn: number;
  pressRow: number;
  /** The current track's note the press landed on (by any cell of its span), or null. */
  origin: PressedNote | null;
  /** Columns from the note's start to the pressed column, which a carry keeps under the pointer. */
  grabOffset: number;
  /** What the gesture shows right now: the note's start, number, display row and Duration. */
  column: number;
  number: number | null;
  row: number | null;
  span: number;
  /** An edge creep's unrounded position, or null while no creep has run. */
  creepPosition: number | null;
  creepAtMs: number;
}

/**
 * A RULER SCRUB IN PROGRESS - see the `rulerPointer` field, which is the only thing that ever holds
 * one, for what each field is and why. Named rather than written inline there because two methods
 * take one as a parameter (crossRulerColumn from the move path and from the creep's frame).
 */
interface RulerScrub {
  id: number;
  column: number;
  soundedAtMs: number;
  lastX: number;
  creepPosition: number;
  creepAtMs: number;
  /**
   * The window's two edges in canvas x, measured at the press: past the canvas the creep keeps
   * speeding up until the window's edge (columnRuler's EDGE_CREEP_TOP_COLUMNS_PER_SECOND).
   */
  outerLeft: number;
  outerRight: number;
}

/**
 * ONE COLUMN'S WORTH OF PLAYHEAD TRAVEL, as an absolute wall-clock schedule: between `startMs` and
 * `endMs` the playhead moves from the start of column `from` to the start of column `from + 1`,
 * linearly. Tempo changers need no special handling anywhere - a 1/4 column simply schedules a
 * segment a quarter as long over the same distance, so the scroll speeds up through it.
 *
 * WHY A QUEUE OF THESE rather than a single "current glide". A tick anchors its column's segment
 * at the performance-clock time Composer mapped from the audio boundary, so after a tick the queue
 * holds the just-started segment - but the
 * previous one is consumed only as frames read past its end (scrollPositionAt drops expired
 * entries lazily), so around every boundary two segments are live at once, and the frames and the
 * ticks run on different cadences: a 1/8 column at 220bpm lasts 34ms, two frames at 60Hz and less
 * than one when a frame comes late, and a backgrounded tab takes no frames at all while the
 * transport's worker-timer ticks keep appending. What the queue guarantees is the CHAIN: each
 * appended segment begins, in position, exactly where the previous one's travel ends (`from`
 * advances by one), so
 * however the two cadences interleave a frame reads one contiguous timeline rather than whatever
 * single segment survived.
 *
 * `endMs` starts as a PREDICTION from the bpm and the column's tempo changer, because the segment
 * has to be drawable before the tick that ends it arrives. The next state's explicit start time is
 * the authoritative boundary: scheduleScrollSegment shortens an overlong prediction to it, while
 * never stretching a segment backwards under a playhead already drawn past that point.
 */
interface ScrollSegment {
  /** The column whose START the playhead is at when this segment begins. */
  from: number;
  startMs: number;
  endMs: number;
}

/**
 * One column of the notes stage, owned by ComposerRenderer's pool and REUSED: the pool is an
 * OrdinalSlots keyed by the column's index (see ComposerRenderer.columnSlots), so a column keeps
 * one view for as long as it is in the drawn window, a column entering the window takes the view
 * at its place in the ring, and a column leaving it PARKS its view (park(), PARKED_X) - which stays
 * a child of the notes group, so neither adds nor removes one. Views are destroyed only with the
 * texture cache they borrow from. Before the pool existed, drawNotesStage destroyed and rebuilt
 * every display object in the window on every update - ~276 of them per playback tick at the
 * default columnsPerCanvas; before the views were kept by index, a view entering or leaving was
 * added to or removed from the group, and pixi rebuilt the group's instructions for each.
 *
 * Three child slots come first and are fixed for the life of the view - background, selection
 * overlay, breakpoint marker - then, in the Pro View, the ROW BANDS' mesh (added once, when a zone
 * first has inert rows - growBands), then the tail Graphics, then note sprites grown on demand.
 * THAT ORDER IS THE DRAW ORDER: pixi renders a container's children in array order, and `zIndex`
 * decides nothing unless the PARENT sets sortableChildren, which nothing here does. It is the same
 * order the pre-pool code produced by nesting the overlay and the breakpoint marker inside the
 * background Sprite and adding the rest as siblings, and the bands sit exactly where they were drawn
 * when they were the first shapes of the tail Graphics.
 *
 * paint() writes the view's own placement and presentation (the container's x, y and alpha) and
 * every property of a child that varies from column to column - the background's texture, the
 * overlay's texture, alpha and place, the marker's texture and place, and each note sprite's
 * texture, row, alpha and place - whether or not THIS column uses it: an unused overlay is parked,
 * a surplus note sprite is parked. Writing them without first checking what the view already holds
 * is what makes a reused view safe; a "set it only if it changed" paint is how a pool ends up
 * showing the previous occupant's texture, alpha or row.
 *
 * PARKED, NEVER HIDDEN, the pool's own rule one level down (PARKED_X): a child this column does not
 * use is moved to PARKED_X and one it uses is put back at the container's origin, x 0. Flipping its
 * `visible` (or `renderable`) instead marks the notes group's structure as changed, and pixi then
 * rebuilds the group's whole instruction set on the next render - a column entering the window
 * with a breakpoint, a different count of notes or an overlay the column before it on that view
 * did not have would rebuild it once per column crossed. A moved sprite costs pixi its own transform
 * and four vertices repacked into the batch it is already in, and a parked one is still drawn, off
 * the canvas, which the GPU clips. `alpha` 0 would keep the structure too, and would make the GPU
 * blend a whole transparent column of pixels for an unused overlay; nothing in a view is hit-tested
 * (the notes group's `interactiveChildren` is false), so a parked child's pointer state is left
 * alone.
 *
 * What it leaves alone: the child positions that are the same for every column (y 0 for the
 * overlay and the marker, which sit at the container's origin when shown), and the tail Graphics'
 * DRAWING - ComposerRenderer.paintTails redraws that immediately after every paint(), through
 * tails() and closeTails() below. Nothing writes that Graphics' own placement or alpha, so it draws
 * from the container's origin at full opacity and the per-bar alpha lives in the fill ops. The row
 * bands are written by paintBands, which ComposerRenderer.paintProRowBands calls after every
 * Pro View paint().
 *
 * test/composerRenderer.test.ts is what keeps those paragraphs honest rather than aspirational:
 * it reads the placement, texture, position, alpha and visibility of every child off a pool that
 * has been driven incrementally, and compares them both against the drawing rules and against a
 * second renderer freshly mounted at the same state.
 */
class ColumnView {
  readonly container = new Container();
  /**
   * Redrawn by ComposerRenderer.paintTails - the view owns the object, not the drawing. It held the
   * held notes' tails and the Pro View's row bands; both are drawn by objects pixi only moves now
   * (tailSprites, the band mesh), and it holds the bands only on pixi's Canvas renderer, which has
   * no pipe for a mesh. Its place among the children is where the tails and the bands were drawn.
   */
  readonly tailGraphics = new Graphics();
  /**
   * Whether tailGraphics holds any shape, as of the last paint's closeTails(); a new Graphics holds
   * none. What lets a column with no tail, painted on a view whose last column had none either,
   * leave the Graphics untouched (see tails()).
   */
  private tailsHeld = false;
  /** Whether this paint has drawn into tailGraphics yet - see tails(). */
  /**
   * The held notes' tails, one sprite per tail the column shows, after the tail Graphics and before
   * the note sprites: grown by growTails and never shrunk, the ones a paint does not use parked.
   */
  private readonly tailSprites: Sprite[] = [];
  /** How many of tailSprites the last paint showed. */
  private paintedTails = 0;
  /** Whether this paint has drawn into tailGraphics yet - see tails(). */
  private tailsStarted = false;
  /**
   * What this view last painted, its `column` null for "there is nothing here to compare a column
   * against". Owned by ComposerRenderer rather than by paint(): it is written by paintColumn
   * immediately after paint() + paintTails, so the key and the pixels are recorded in one place, and
   * cleared by park().
   *
   * WHAT MAKES A KEY WITH A COLUMN MEAN "this view is showing that column, at the index it is held for"
   * is the hold/paint pairing: columnIsAlreadyPainted only ever reads a view the pool says it
   * HOLDS for that index (OrdinalSlots.holding), and the pool hands a view to a new index only
   * through `show`, whose callers in ComposerRenderer.paintWindow paint every view they did not find
   * held for its index, writing this field on the line after the paint. So the key cannot describe
   * a different column, a different index, or a moment before the view's current occupancy.
   *
   * It carries no index for that reason - the pool's ordinal is the index - and the index-derived
   * half of a column's paint (its x, its bar-group slot, the every-4th larger variant) cannot have
   * moved under a view that has been held for one index since it was painted.
   *
   * CLEARING IT ON PARK IS REDUNDANT AGAINST THAT PAIRING, and kept anyway: a parked view keeps
   * every pixel it painted and can wait out arbitrarily many updates off the canvas, including the
   * full repaints that would have corrected it, so if a future path ever showed a view WITHOUT
   * painting it, a stale key would be the difference between a repaint and another column's
   * pixels. Stated as a redundancy rather than as the mechanism because no test in
   * test/composerRenderer.test.ts distinguishes the two.
   */
  readonly paintKey: ColumnPaintKey = { column: null, version: 0 };
  private readonly background: Sprite;
  private readonly overlay: Sprite;
  private readonly breakpointMarker: Sprite;
  private readonly noteSprites: Sprite[] = [];
  /** How many of noteSprites are currently shown; the rest are parked, not hidden or removed. */
  private paintedNotes = 0;
  /**
   * The Pro View's row bands, ONE MESH holding a quad per band (BAND_QUAD_VERTICES each), made the
   * first time the view is to hold any and its child BAND_CHILD_START from then on. Null in the
   * Compressed View and on pixi's Canvas renderer, which draw none this way (see
   * ComposerRenderer.paintProRowBands).
   */
  private bandMesh: Mesh<MeshGeometry> | null = null;
  /** How many quads bandMesh holds; the ones past paintedBands are collapsed to a point. */
  private bandQuads = 0;
  /** How many of the quads the last paint showed. */
  private paintedBands = 0;
  /**
   * The tile every band repeats: the cache's hatch, which every band of the pool shares, so that a
   * band never takes a texture its batch does not already hold. Null only for a cache with no hatch,
   * where a band is the plain tinted fill the Graphics drew there.
   */
  private readonly bandTile: Texture | null;

  /**
   * `cache` is the texture cache the pool's first paint draws from (the pool makes its whole ring
   * then, OrdinalSlots), so that a view's sprites start on textures of the cache the batch is
   * already drawing. Undefined only if a view were made with no cache, which nothing paints.
   * `bands` is how many row bands to make it with - see ComposerRenderer.ensureBandCapacity.
   */
  constructor(cache: ComposerCacheData | undefined, bands: number) {
    this.background = new Sprite(cache?.standard[0]);
    this.overlay = new Sprite(cache?.standard[2]);
    this.overlay.x = PARKED_X;
    this.breakpointMarker = new Sprite(cache?.breakpoints[1]);
    this.breakpointMarker.x = PARKED_X;
    this.bandTile = cache?.hatch ?? null;
    this.container.addChild(this.background);
    this.container.addChild(this.overlay);
    this.container.addChild(this.breakpointMarker);
    this.container.addChild(this.tailGraphics);
    this.growBands(bands);
  }

  /**
   * Makes the view hold at least `count` row bands. The first time, that adds the band mesh just
   * before the tail Graphics, which is a change of the notes group's structure; after it, a mesh
   * with more vertices than its batch was built for is one too (MeshPipe.validateRenderable). So
   * ComposerRenderer grows every view of the pool in one paint (ensureBandCapacity) rather than
   * each as its column enters. The bands already shown are kept.
   */
  growBands(count: number): void {
    if (count <= this.bandQuads) return;
    const positions = new Float32Array(count * BAND_QUAD_VERTICES * 2);
    const uvs = new Float32Array(positions.length);
    const indices = new Uint32Array(count * 6);
    for (let quad = 0; quad < count; quad++) {
      //buildRectangle's two triangles over its four vertices, in its order: top left, top right,
      //bottom left, bottom right
      const first = quad * BAND_QUAD_VERTICES;
      indices.set([first, first + 1, first + 2, first + 1, first + 3, first + 2], quad * 6);
    }
    const geometry = new MeshGeometry({ positions, uvs, indices });
    //a batch of its own past 100 vertices would be a draw call per view
    geometry.batchMode = 'batch';
    const mesh = this.bandMesh;
    if (mesh === null) {
      //a plain tinted fill where the cache has no hatch, which is what hatchFill gave the Graphics
      this.bandMesh = new Mesh({ geometry, texture: this.bandTile ?? Texture.WHITE });
      this.container.addChildAt(this.bandMesh, BAND_CHILD_START);
    } else {
      const previous = mesh.geometry;
      positions.set(previous.positions);
      uvs.set(previous.uvs);
      mesh.geometry = geometry;
      previous.destroy();
    }
    this.bandQuads = count;
  }

  /**
   * THE ROW BANDS, written as the paint rule writes every child: each quad shown is given its
   * corners and its tile coordinates on every paint, the ones shown before and not now collapse to
   * a point, and the mesh takes the column's tint. Its texture, its count of vertices and its place
   * among the children never change, so pixi repacks its vertices into the batch it is in and
   * rebuilds nothing (MeshPipe.validateRenderable).
   *
   * EACH QUAD IS THE RECT THE GRAPHICS DREW, to the bit: the same four corners in the same order
   * (buildRectangle, `0, top, width, rowHeight`), whose y the column's transform leaves as it is, and
   * the same tile coordinates, worked out with the very arithmetic the Graphics' texture fill used
   * (generateTextureMatrix's global space over hatchFill's matrix, then buildUvs): `u = s * x + p * s`
   * and `v = s * y + q * s`, `s` one over the tile's size, `p` and `q` where the tile starts left of
   * the column's edge and above the camera's top. Both are stored as 32-bit floats, as the batch
   * stores the Graphics' own.
   *
   * `rows` is null where there is no zone, which shows none; `tint` is the inert-row colour of the
   * column, `width` the column's less its edge line, `tileX` the tile's start (`p`).
   */
  paintBands(rows: ProRowBands | null, tint: number, width: number, tileX: number): void {
    const count = rows === null ? 0 : rows.count;
    if (count > this.bandQuads) this.growBands(count);
    const mesh = this.bandMesh;
    if (mesh === null) return;
    const geometry = mesh.geometry;
    const positions = geometry.positions;
    const uvs = geometry.uvs;
    if (rows !== null && count > 0) {
      mesh.tint = tint;
      const tile = this.bandTile;
      //a fill with no tile is a plain colour: every vertex samples the white texture at 0, 0
      const s = tile === null ? 0 : 1 / tile.source.width;
      const tx = tileX * s;
      const ty = rows.tileTop * s;
      const right = 0 + width;
      for (let i = 0; i < count; i++) {
        const top = rows.tops[i];
        const bottom = top + rows.rowHeight;
        const at = i * BAND_QUAD_VERTICES * 2;
        positions[at] = 0;
        positions[at + 1] = top;
        positions[at + 2] = right;
        positions[at + 3] = top;
        positions[at + 4] = 0;
        positions[at + 5] = bottom;
        positions[at + 6] = right;
        positions[at + 7] = bottom;
        if (tile === null) continue;
        uvs[at] = s * 0 + tx;
        uvs[at + 1] = s * top + ty;
        uvs[at + 2] = s * right + tx;
        uvs[at + 3] = s * top + ty;
        uvs[at + 4] = s * 0 + tx;
        uvs[at + 5] = s * bottom + ty;
        uvs[at + 6] = s * right + tx;
        uvs[at + 7] = s * bottom + ty;
      }
    }
    //a quad collapsed to the origin covers no pixel
    positions.fill(0, count * BAND_QUAD_VERTICES * 2, this.paintedBands * BAND_QUAD_VERTICES * 2);
    if (count > 0 || this.paintedBands > 0) {
      geometry.getBuffer('aPosition').update();
      geometry.getBuffer('aUV').update();
    }
    this.paintedBands = count;
  }

  /**
   * Paints the view for one column. Returns false when a cell's picture could not be had (the
   * cache may not bake while the page is hidden, ComposerCache.notePicture): that cell is left
   * empty, and the caller paints the column again once a bake is possible (see
   * ComposerRenderer.notePicturesMissed). True otherwise, which is every paint of a shown page.
   */
  paint(params: ColumnPaintParams): boolean {
    const { cache, pictures, notes, instruments, currentLayer, songPitch, sizes } = params;
    this.container.x = sizes.width * params.index;
    // The other two of the container's own presentation properties, written for the same reason
    // the child properties below are: this object outlives the column it is painting for, and the
    // pool is keyed on it. Nothing in this class writes them elsewhere today, so these are writes
    // of the values they already hold - which is the point: a park that starts fading a view does
    // not need a matching restore added somewhere else to be safe. Its `visible` is not one of
    // them: the pool parks a view by its `x` (park()) and nothing ever hides one, and a write of it
    // here could only ever flip it, which is a change of the group's structure (see PARKED, NEVER
    // HIDDEN above).
    this.container.y = 0;
    this.container.alpha = 1;
    this.background.texture = params.background;
    //The Pro background has no baked horizontal rules (ComposerCache receives `columnLines: []`),
    //so extending it vertically is a plain colour continuation rather than a stretched grid. It
    //fills the area the translucent ruler reveals; the row-specific bands below decide which part
    //of that continuation is shaded. Write the compressed values too because a pooled view owns
    //the property for its whole lifetime.
    const topBleed = params.pro?.topBleed ?? 0;
    this.background.y = topBleed === 0 ? 0 : -topBleed;
    this.background.height = sizes.height + topBleed;
    this.paintSelection(cache, params.isSelected, params.isToolsSelected, params.cutEdges);
    this.breakpointMarker.texture = cache.breakpoints[1];
    this.breakpointMarker.x = params.isBreakpoint ? 0 : PARKED_X;
    if (params.pro) return this.paintProNotes(params, params.pro);
    //`row` is the note's CANONICAL Song-Grid slot, not any instrument's button (ADR-0004),
    //resolved for the note's OWN track at its own Basepoint (ADR-0007) — which is what puts a
    //tuned button on the row its label prints and an off-scale strand on its nearest row.
    //The MARK carries both of the row's stranded facts: whether to dim it, and (for an off-scale
    //strand) which way its number sits off the row it is drawn on.
    //THE SAME (marks, accidental) PAIR ComposerRenderer's idle prefill works out for every column
    //of the song (prefillColumnPictures): change one and change the other, or the prefill bakes
    //pictures this never asks for and misses the ones it does
    const strandedRows = computeGridStrandedMarks(notes, instruments, songPitch);
    let painted = 0;
    let complete = true;
    for (const [row, marks] of computeGridRowCellMarks(
      notes,
      currentLayer,
      instruments,
      songPitch
    )) {
      //a cell whose every note is on a hidden track shows nothing
      if (marks === NO_MARKS) continue;
      const mark = strandedRows.get(row);
      //the hint is part of the note's own picture (ComposerCache.notePictureKey), so it repaints
      //with the sprite and needs no invalidation channel of its own
      const texture = pictures.notePicture(marks, mark ?? 0);
      if (texture === null) {
        complete = false;
        continue;
      }
      const sprite = this.noteSpriteAt(painted, texture);
      sprite.texture = texture;
      sprite.y = (COMPOSER_NOTE_POSITIONS[row] * sizes.height) / NOTES_PER_COLUMN;
      //stranded notes (no button on their own instrument at its Basepoint) are visibly dimmed
      sprite.alpha = mark === undefined ? 1 : 0.45;
      //the place, which is what brings back a sprite the last paint parked
      sprite.x = 0;
      painted++;
    }
    for (let i = painted; i < this.paintedNotes; i++) this.noteSprites[i].x = PARKED_X;
    this.paintedNotes = painted;
    return complete;
  }

  /**
   * THE PRO VIEW'S HALF OF paint(): one sprite per Note Number this column holds, at that number's
   * own row (spec §6). Everything above this line is shared - the placement is the only thing the
   * two views disagree about.
   *
   * NO FOLDING AND NO NEAREST-ROW COMPRESSION. A number IS a row here, so nothing is dropped for
   * having no Song-Grid slot and nothing is drawn a semitone from where it sounds; what the ♯/♭
   * texture variants carry instead is WHY a note cannot sound (see proViewNotes'
   * computeNumberStrandedMarks), which is the same visual language reading as a different sentence.
   *
   * VERTICAL CULLING, which the Compressed View has no use for: its 21/15 rows are the region, while
   * this axis is two to three screens tall, so a column's notes above or below the camera window get
   * no sprite at all. The window is the paint's own `cameraY`, which is exactly why a camera move
   * repaints the drawn columns rather than merely translating them - see ComposerRenderer.applyCameraY.
   * Its TOP includes `pro.topBleed`: the Column Ruler is translucent and later in the scene, so a
   * row remains visible behind that band until its bottom clears the ruler's top edge.
   */
  private paintProNotes(params: ColumnPaintParams, pro: ProPaintGeometry): boolean {
    const { pictures, notes, instruments, currentLayer, songPitch, sizes } = params;
    //the idle prefill's pair as well, for this view (prefillColumnPictures): see paint()
    const strandedNumbers = computeNumberStrandedMarks(notes, instruments, songPitch);
    let painted = 0;
    let complete = true;
    for (const [number, marks] of computeNumberCellMarks(notes, currentLayer, instruments)) {
      if (marks === NO_MARKS) continue;
      //yForNumber's statement, without the object its call takes, once per note of every column
      //entering the window
      const y = rowForNumber(pro.axis, number) * pro.rowHeight - pro.cameraY;
      if (y <= -pro.rowHeight - pro.topBleed || y >= sizes.height) continue;
      const mark = strandedNumbers.get(number);
      const texture = pictures.notePicture(marks, mark ?? 0);
      if (texture === null) {
        complete = false;
        continue;
      }
      const sprite = this.noteSpriteAt(painted, texture);
      sprite.texture = texture;
      sprite.y = y;
      //...AND THE SPRITE IS SCALED TO THE LIVE ROW, which is a no-op at every resting moment and the
      //whole of what makes a pinch cheap (spec §7, user revision 2026-08-22). The texture is baked
      //at the row height by generateCache, so this equals the texture's own height whenever the
      //cache is current; during a zoom gesture the cache is 50ms behind (one debounced rebuild per
      //gesture, never per frame - see ComposerRenderer.applyProZoom), and this is what keeps the
      //notes the size of the rows they are placed on until it lands.
      sprite.height = pro.rowHeight;
      //the Compressed View's own dimming, on the Pro View's own definition of stranded: no button on
      //the note's OWN track's instrument at that track's Basepoint
      sprite.alpha = mark === undefined ? 1 : 0.45;
      //the place, which is what brings back a sprite the last paint parked
      sprite.x = 0;
      painted++;
    }
    for (let i = painted; i < this.paintedNotes; i++) this.noteSprites[i].x = PARKED_X;
    this.paintedNotes = painted;
    return complete;
  }

  /**
   * The selection overlay: ONE sprite carrying two different states, so texture AND alpha depend on
   * the (isSelected, isToolsSelected) PAIR rather than on either alone. `toolsOnly` is what makes
   * the selected column win over a tools selection covering it.
   *
   * With smooth scrolling ON, `isSelected` is false for every column (ComposerRenderer.overlayColumn
   * is NO_OVERLAY_COLUMN, which no index equals), so `toolsOnly` collapses to `isToolsSelected` and
   * this draws the tools band and nothing else. That is R1's mutual exclusion, and it needs no code
   * here: a column that is both the playhead's column and tools-selected shows the tools band, with
   * the line crossing it. The precedence above is what OFF mode still gets.
   *
   * THE CUT BAND IS THE SAME SPRITE'S THIRD STATE (CONTEXT.md: Cut), and the weakest: the selected
   * column wins over it as it wins over the tools band, and so does the tools band, although those
   * two never meet in practice - a cut empties the tools selection, and nothing selects again until
   * the clipboard is cleared, which ends the cut. Its texture carries its own alpha (the faint fill
   * and the solid dashes), so the sprite's is 1.
   */
  paintSelection(
    cache: ComposerCacheData,
    isSelected: boolean,
    isToolsSelected: boolean,
    cutEdges: number | null
  ): void {
    if (cutEdges !== null && !isSelected && !isToolsSelected) {
      this.overlay.texture = cache.cut[cutEdges];
      this.overlay.alpha = 1;
      this.overlay.x = 0;
      return;
    }
    const toolsOnly = isToolsSelected && !isSelected;
    this.overlay.texture = toolsOnly ? cache.standard[3] : cache.standard[2];
    this.overlay.alpha = toolsOnly ? 0.4 : 0.8;
    //parked rather than hidden, as every child here (see the class)
    this.overlay.x = isSelected || isToolsSelected ? 0 : PARKED_X;
  }

  private noteSpriteAt(index: number, texture: Texture): Sprite {
    const existing = this.noteSprites[index];
    if (existing) return existing;
    //grown on demand and never shrunk: the array ends up as deep as the densest column this view
    //has ever held, bounded by the number of Song Grid rows (game.notes.canonicalNoteIds.length)
    const sprite = new Sprite(texture);
    this.noteSprites.push(sprite);
    this.container.addChild(sprite);
    return sprite;
  }

  /** How many note sprites the view holds, shown or parked - see ComposerRenderer.ensureNoteCapacity. */
  get noteCapacity(): number {
    return this.noteSprites.length;
  }

  /** The texture the view's last note sprite holds, which the other views grow theirs on. */
  lastNoteTexture(): Texture | null {
    const last = this.noteSprites[this.noteSprites.length - 1];
    return last === undefined ? null : last.texture;
  }

  /**
   * Makes the view hold at least `count` note sprites, the new ones parked on `texture` - a note
   * icon the batch already draws, so that showing one later with it needs no new texture slot.
   */
  growNotes(count: number, texture: Texture): void {
    while (this.noteSprites.length < count) {
      const sprite = new Sprite(texture);
      sprite.x = PARKED_X;
      this.noteSprites.push(sprite);
      this.container.addChild(sprite);
    }
  }

  /** Opens a paint of the tail Graphics: nothing in it is cleared until tails() is first asked. */
  openTails(): void {
    this.tailsStarted = false;
  }

  /** How many tail sprites the view holds, shown or parked - see ComposerRenderer.ensureTailCapacity. */
  get tailCapacity(): number {
    return this.tailSprites.length;
  }

  /**
   * Makes the view hold at least `count` tail sprites, each parked and added after the tail
   * Graphics and the tail sprites before it, so before every note sprite: tails draw under notes.
   */
  growTails(count: number): void {
    while (this.tailSprites.length < count) {
      const sprite = new Sprite(Texture.WHITE);
      sprite.x = PARKED_X;
      const at = this.container.getChildIndex(this.tailGraphics) + 1 + this.tailSprites.length;
      this.container.addChildAt(sprite, at);
      this.tailSprites.push(sprite);
    }
  }

  /**
   * THE `shown`th HELD-NOTE TAIL OF THIS PAINT, a bar `width` by `height` at `x`, `y` in `color` at
   * `alpha`: a sprite of pixi's white texture, scaled and tinted, written whole as the paint rule
   * writes every child (ComposerRenderer.paintTails). It is the rect and fill the tail Graphics drew,
   * vertex for vertex - the sprite's left and top are the rect's `x` and `y`, its right and bottom
   * the rect's far edges, under the same column transform - and in the same colour and alpha, which
   * pixi packs into the vertices the same way for both; and a white texel is white wherever it is
   * sampled. Only its place, size, tint and alpha change, never its texture, so pixi rebuilds
   * nothing for it.
   */
  showTail(
    shown: number,
    x: number,
    y: number,
    width: number,
    height: number,
    color: number,
    alpha: number
  ): void {
    if (shown >= this.tailSprites.length) this.growTails(shown + 1);
    const tail = this.tailSprites[shown];
    tail.x = x;
    tail.y = y;
    tail.width = width;
    tail.height = height;
    tail.tint = color;
    tail.alpha = alpha;
  }

  /** Parks the tail sprites past the `shown` this paint used that the last paint showed. */
  parkTails(shown: number): void {
    for (let i = shown; i < this.paintedTails; i++) this.tailSprites[i].x = PARKED_X;
    this.paintedTails = shown;
  }

  /**
   * THE TAIL GRAPHICS TO DRAW THE NEXT SHAPE INTO, cleared before the first shape of the paint if
   * it held any. Asked for every shape rather than once per paint, so that a paint that draws
   * nothing never clears a Graphics that is already empty: any change to a Graphics' shapes, a
   * clear() of an empty one included, makes pixi rebuild the notes group's whole instruction set
   * on the next render (GraphicsPipe.validateRenderable asks for a rebuild for every batchable
   * Graphics that changed), and most columns of most songs draw no tail at all - so a column
   * entering the window, painted on a view whose last column drew none either, changes nothing
   * pixi has to redo. A column that draws a tail, or a view that held one, still does.
   */
  tails(): Graphics {
    if (!this.tailsStarted) {
      if (this.tailsHeld) this.tailGraphics.clear();
      this.tailsStarted = true;
    }
    return this.tailGraphics;
  }

  /** Closes the paint: a Graphics that held shapes and was given none this time is cleared now. */
  closeTails(): void {
    if (!this.tailsStarted && this.tailsHeld) this.tailGraphics.clear();
    this.tailsHeld = this.tailsStarted;
  }

  /**
   * TAKEN OFF THE CANVAS when its column leaves the drawn window (the pool's SlotKind.park): moved
   * to PARKED_X and left in the notes group, where it is still in its batch and draws nowhere -
   * which costs pixi a transform update of this view, where removing it rebuilt the whole group's
   * instructions. Its pointer state is not touched: the notes group hit-tests its own hitArea and
   * none of its children (`interactiveChildren = false`). paint() writes `x` again, which is what
   * brings it back. The key goes, for the reason paintKey gives.
   */
  park(): void {
    this.container.x = PARKED_X;
    this.paintKey.column = null;
  }

  destroy(): void {
    // `context: true` also destroys the tail Graphics' own GraphicsContext (and its GPU geometry);
    // Container.destroy hands the same options to every child. There is no `texture` key, so the
    // ComposerCache textures the sprites merely BORROW are left alone - the cache owns those and
    // destroys them itself.
    this.container.destroy({ children: true, context: true });
  }
}

export class ComposerRenderer {
  private notesApp: Application | null = null;
  private wheelCanvas: HTMLCanvasElement | null = null;
  private contextLost = false;
  private contextRecoveryDispose: (() => void) | null = null;
  private replacingLostRenderer = false;
  /** A renderer instance gets one fresh WebGL context before its terminal Canvas fallback. */
  private hasRestartedWebGL = false;
  private destroyed = false;
  /**
   * THE FRAME LOOP, the canvas' one source of frames (ADR-0029, and see the Motion type for the rule
   * that says when it runs) and, between motions, of the single frames a change asks for
   * (requestRender). Built in the constructor, since it is handed onFrame, and kept for the
   * renderer's life - across a replaced Application too, which reads nothing of the loop.
   *
   * It does NOT step while the page is hidden (`stepWhileHidden: false`). Playback advances on the
   * transport's own worker-timer ticks, which go on appending scroll segments in a background tab
   * (see ScrollSegment), and a frame only draws where they put the playhead: a step no one can see
   * would only render unseen. A running loop waits on its animation frame instead, and the first
   * frame after the page is shown reads the schedule at its own time and lands where the song is. A
   * render asked for while the page is hidden waits for that frame the same way: it is not lost.
   */
  private readonly frameLoop: FrameLoop;
  /** Something changed the scene since the last render: the next frame renders it (requestRender). */
  private needsRender = false;
  /** Inside onFrame, before its render: a render asked for now is the render about to happen. */
  private inFrame = false;
  /** The one-shot idle settle reset by every direct wheel delta. */
  private wheelSettleTimeout: Timer = 0;
  private cache: ComposerCache | null = null;
  private themeDispose: (() => void) | null = null;

  // Persistent scene objects, created once per renderer instance - in FIELD INITIALISERS rather than
  // in init(), which test/composerRenderer.test.ts relies on: it counts plain Container
  // constructions after mounting to mean "the pool grew", so a container built inside init() would
  // read as a pooled view against nothing. notesColumnsContainer's children are the column pool's
  // two half-containers, which hold every ColumnView the pool has made, drawn or parked (see the
  // pool below, columnSlots); timelineContentContainer's are rebuilt by
  // drawTimelineStage, which only runs from draw() - on the full repaint and on the narrowed one
  // alike, which is why draw()'s own docstring lists the whole timeline rebuild among the things
  // narrowing does not save.
  private readonly notesColumnsContainer = new Container();
  /**
   * THE MINI-TIMELINE'S PLACE ON THE ONE CANVAS: a plain container holding the timeline's content
   * and its viewport outline, offset to `(TIMELINE_INSET_LEFT, height + TIMELINE_BAND_PADDING)` so
   * everything below it stays written in strip-local coordinates - drawTimelineStage's whole
   * geometry, viewportGraphics' 1.5px inset and testTimelineHitarea's `0..stripWidth()` by
   * `0..timelineHeight` bounds alike (pixi inverts the container's world transform before calling
   * `contains`, so the hitarea never sees either offset).
   *
   * THE POINTER HANDLERS ARE NOT COVERED BY THAT. `FederatedPointerEvent.globalX` is canvas space,
   * so handleTimelineDown and handleTimelineSlide convert it with stripX() explicitly; assuming the
   * container transform reaches them is what leaves handleTimelineDown's `sliderOffset` mixing two
   * coordinate spaces.
   *
   * ADDED TO THE STAGE LAST, and that order is load-bearing rather than cosmetic: pixi's
   * EventBoundary.hitTestRecursive walks a container's children in REVERSE and returns on the first
   * hit, so the strip is asked about a pointer before the notes container is. See
   * testTimelineHitarea for the deferral that makes the two agree, and test/composerRenderer.test.ts's
   * mount(), which states the whole child order.
   *
   * NOT its own render group: RenderGroupPipe breaks the stage's batch around every group, so a
   * second one buys an extra draw call and saves nothing - moving viewportGraphics queues only that
   * child, never a walk of the strip's static children.
   */
  private readonly timelineStrip = new Container();
  private readonly timelineContentContainer = new Container();
  private readonly viewportGraphics = new Graphics();
  /** The current background Graphics; the completed minimap sprite is nested under it. */
  private timelineBackground: Graphics | null = null;
  /** One static quad during ordinary rendering; replaced only after an idle build completes. */
  private timelineMinimapSprite: Sprite | null = null;
  private timelineMinimapTexture: Texture | null = null;
  private timelineMinimapBuild: TimelineMinimapBuild | null = null;
  private timelineMinimapSchedule: MinimapIdleSchedule | null = null;
  private timelineMinimapGeneration = 0;
  /** True when the latest visible-note state has not reached a completed sprite yet. */
  private timelineMinimapPending = true;
  /** Transport state seen by the minimap channel (its first update may have no previousState). */
  private timelineMinimapWasPlaying: boolean;
  /** Inputs of the latest requested build, including direct theme/resize invalidations. */
  private timelineMinimapInputKey: {
    columns: NoteColumn[];
    structureVersion: number;
    instruments: InstrumentData[];
    songPitch: Pitch;
    currentLayer: number;
    width: number;
    height: number;
    currentColor: number;
    visibleColor: number;
  } | null = null;
  /**
   * THE IDLE PREFILL OF CELL PICTURES (ADR-0031), null until a cache exists: what it was started
   * for, how far its walk over the song has gone, and the pictures it found missing and has not
   * baked yet. See syncNotePrefill.
   */
  private notePrefill: NotePrefill | null = null;
  private notePrefillSchedule: MinimapIdleSchedule | null = null;
  /** Bumped by every cancel, so a slice queued before it finds it is stale and does nothing. */
  private notePrefillGeneration = 0;
  /** A prefill slice stopped while the page was hidden; showing the page queues it again. */
  private notePrefillParked = false;
  /**
   * A PAINT LEFT A CELL EMPTY because its picture could not be baked (the page was hidden, see
   * ColumnView.paint), so the drawn window does not show what it should. Showing the page repaints
   * it whole (handleVisibilityChange), and dropping the pool clears it, since everything is then
   * painted again from nothing. Only a hidden page can set it: every paint path already stops while
   * the context is lost, and a restored context rebuilds the cache and repaints everything.
   */
  private notePicturesMissed = false;
  /**
   * THE STRIP'S `overflow: hidden`, for the one child that needs it.
   *
   * A SIBLING of viewportGraphics and not a child of it: the outline is MOVED every frame
   * (syncTimelineViewport writes its x and nothing else), and a mask parented to it would travel
   * with it and clip nothing. As a child of timelineStrip it stands still in strip space while the
   * outline slides under it.
   *
   * Redrawn only when the strip's size changes (syncViewportClip), which keeps it off both the
   * per-frame path and the per-update one: a `clear()` here would otherwise land in
   * test/composerRenderer.test.ts's global Graphics-clear count, which is how that file attributes
   * a repaint to a column.
   */
  private readonly viewportClip = new Graphics();
  /**
   * The playhead. A sibling of notesColumnsContainer on the notes stage, added AFTER it so it
   * renders on top, and never moved: it is the fixed thing in this coordinate system and the
   * columns are what scroll. Two things redraw it - a RESIZE, because its height is the canvas',
   * and a TRANSPORT FLIP, because which of the two marks it is depends on `isPlaying` in the
   * Compressed View (COMPOSER_PLAYHEAD_CONFIG) - which is why drawPlayhead is called from init,
   * from recalculateCacheAndSizes and from syncPlayheadVariant, and nowhere else. Neither of those
   * is a per-frame or a per-update event; see syncPlayheadVariant for what keeps the second one off
   * the update path.
   *
   * SHOWN AND HIDDEN through `visible`, written from playheadIsVisible by init() and by update().
   * Not by skipping the drawing: `clear()` dirties the GraphicsContext, so a draw/clear toggle pays
   * a geometry rebuild per click, while `visible` keeps the uploaded geometry and pixi skips an
   * invisible container's whole subtree at render time.
   */
  private readonly playheadGraphics = new Graphics();
  /**
   * The variant playheadGraphics is CURRENTLY HOLDING, which is the whole mechanism that makes the
   * transport swap cost a redraw on the flip and nothing on the thousands of updates around it -
   * see syncPlayheadVariant. `null` until init() draws the first mark.
   *
   * Written by drawPlayhead itself rather than by its callers, so the resize/theme path keeps it
   * true without having to remember that it exists.
   */
  private drawnPlayheadVariant: ComposerPlayheadVariant | null = null;
  /**
   * THE ADD-PAGE BUTTON past the last column (ADD_PAGE_FILL_ALPHA): the page-sized card in one
   * container on the notes stage, in BOTH views, and its plus in a second one (addPagePlusLayer). A
   * sibling of notesColumnsContainer rather than a child, because that container's children are the
   * column pool's alone (columnSlots); so it is MOVED by its `x` on every scroll the way the Column Ruler's
   * content is (see syncAddPage), and redrawn only when the page's width, the region's height, the
   * view or the theme's ink changes.
   *
   * `eventMode: 'none'` like the Pro View's arrow: the TAP that adds a page is the tap dispatch's
   * decision (addPageHitAt, asked from handleStageUp), so the object swallows nothing and a drag
   * starting on it still scrolls the canvas.
   */
  private readonly addPageContainer = new Container();
  private readonly addPageCard = new Graphics();
  /**
   * THE PLUS' OWN LAYER, a later stage child than the Pro View's zone and arrows so the plus draws
   * over the zone's dim (ADD_PAGE_FILL_ALPHA's block). It mirrors addPageContainer exactly - the
   * same x, y, visibility and alpha, written beside each of that container's own writes - so the
   * plus keeps its place in the card's coordinates.
   */
  private readonly addPagePlusLayer = new Container();
  private readonly addPagePlus = new Graphics();
  /**
   * The card rect (addPageRect) and ink the two Graphics were last drawn at - null until the first
   * draw. It is also what the hit test reads (within the notes region), so a tap lands on exactly
   * what is on screen.
   */
  private addPageDrawn: {
    left: number;
    right: number;
    top: number;
    bottom: number;
    ink: number;
    backing: number;
    columnWidth: number;
  } | null = null;
  /** Whether a mouse is over the button (it brightens and the cursor becomes a pointer). */
  private addPageHovered = false;
  /** The now() before which a stage tap is ignored - see ADD_PAGE_TAP_GUARD_MS. */
  private addPageGuardUntil = 0;

  // ── the Pro View's own scene (CONTEXT.md: Pro View, Editable Zone) ────────────────────────────
  //
  // CONSTRUCTED IN BOTH VIEWS AND ATTACHED IN ONE. These are field initialisers like every other
  // persistent object above, so they exist wherever the class does; init() adds them to the stage
  // ONLY on the pro branch, which is what keeps the Compressed View's stage the three children
  // test/composerRenderer.test.ts states (columns, playhead, strip) rather than six. An unattached
  // Graphics costs an object and no GPU resource at all - nothing is ever drawn into these while the
  // setting is off.
  /**
   * THE ZONE'S FRAMING, in ONE Graphics: the two translucent rects dimming everything the current
   * layer cannot reach, and the two lines at the band's edges (spec §2/§6). Redrawn only when the
   * zone or the camera moves - both of which already repaint the notes - so it is off the frame path
   * except during a camera ease, which is the one thing that moves it by itself.
   */
  private readonly proZoneGraphics = new Graphics();
  /**
   * THE OFFSCREEN-ZONE ARROW, in one Graphics OVER the zone's dim (the arrow shows exactly when
   * the window is deep in overlay territory, and must read at full contrast there) and under the
   * playhead: one rounded triangle at the region's top or bottom edge, horizontally centred,
   * pointing at the current layer's Editable Zone when the window shows none of it (spec §6, user
   * addition 2026-08-27 - see drawProArrows). `eventMode: 'none'` like the zone's Graphics: the
   * TAP that centres the zone is the tap dispatch's decision (proArrowTapAt, the strip's own
   * pattern), so the object itself swallows nothing and a drag starting on it still pans.
   */
  private readonly proArrowsGraphics = new Graphics();
  /**
   * THE ROW-LABEL STRIP: a sticky column at the notes region's left inside edge, its own backing
   * Graphics plus one pooled Text per visible row (spec §2's VSRG-style strip).
   *
   * A CONTAINER SO THE TEXTS ARE POOLED RATHER THAN REBUILT. A pixi Text owns a rasterised texture,
   * so building ~26 of them per camera move is the one thing spec §12 names as this view's cost
   * risk; the pool is grown on demand, never shrunk, and its labels are re-set only when the visible
   * row SET, the zone, the labels' inputs or the theme change - see syncProStrip's key.
   */
  private readonly proStripContainer = new Container();
  private readonly proStripBackground = new Graphics();
  private readonly proStripLabels: Text[] = [];
  /** How many of proStripLabels are currently shown; the rest are hidden, not destroyed. */
  private proStripPainted = 0;
  /**
   * pixi's Text and the audio tier's Instrument, taken by DYNAMIC IMPORT in init() and only on the
   * pro branch - null in the Compressed View, where nothing reads them.
   *
   * Deferred rather than imported at the top of this file for two reasons, and the first is the
   * ordinary one: `Instrument.svelte.ts` drags the keybind store and the keyboard provider in with
   * it, and the Compressed View has no use for either. The second is that this module is imported by
   * test/composerRenderer.test.ts against a hand-written pixi mock which models no Text at all; a
   * top-level `Text` binding would make every one of those tests depend on a class the Compressed
   * View never constructs.
   */
  private proTextClass: typeof Text | null = null;
  private proInstrumentClass: typeof Instrument | null = null;
  /**
   * ONE Instrument per name, built lazily for its LABELS alone (`getNoteText`) and never loaded, so
   * no audio buffer is ever fetched for one. Keyed by name because that is all `getNoteText`'s
   * answer depends on besides the two arguments it is given.
   */
  private readonly proLabelInstruments = new Map<string, Instrument>();
  /**
   * NoteLabel's controller glyphs and the pixi module whose classes turn one into a texture, taken
   * by dynamic import beside the two above and for the same reasons; null until then. The classes
   * are read off the module only when a glyph is rasterised: the test file's pixi mock defines no
   * CanvasSource, and reading a missing export off a mock throws.
   */
  private proGlyphs: {
    controllerGlyph: typeof import('$cmp/NoteLabel.svelte').controllerGlyph;
    controllerGlyphSvg: typeof import('$cmp/NoteLabel.svelte').controllerGlyphSvg;
    pixi: typeof import('pixi.js');
  } | null = null;
  /**
   * One sprite per strip slot, beside proStripLabels' text, made the first time that slot shows a
   * controller glyph - so a strip that never shows one builds none.
   */
  private readonly proStripGlyphs: (Sprite | undefined)[] = [];
  /** Whether each strip slot shows its glyph sprite rather than its text, as of the last rebuild. */
  private readonly proStripGlyphShown: boolean[] = [];
  /** Each controller glyph's texture, rasterised once; null while its image decodes. */
  private readonly proGlyphTextures = new Map<ControllerGlyph, Texture | null>();
  /**
   * THE CAMERA (spec §4): how far down the axis the notes region is looking, in px. Written only
   * through applyCameraY, which is what keeps every dependent layer in step with it.
   *
   * LOCKED, this is `lockedCameraY` for the current layer's Editable Zone at every resting moment -
   * `cameraTarget` is that value and this is where the ease has got to. UNLOCKED, the two disagree
   * for as long as the user's pan says they do: `cameraTarget` goes on tracking the zone (it is what
   * re-locking eases back to) while this is wherever the hand left the frame.
   */
  private cameraY = 0;
  private cameraTarget = 0;
  /**
   * The running camera ease, or null. Its curve and duration are the scroll's (easeOutCubic over
   * PRO_CAMERA_EASE_MS), read at the frame's own time by the same frame - see advanceCameraEase.
   *
   * IT IS THE SECOND THING THAT CAN KEEP THE FRAME LOOP RUNNING, which is the one place it touches
   * the Motion rule: the frames run while this is non-null even at scroll rest (stopMotionFrames
   * defers to it). Null in the Compressed View at every instant, so that rule is unchanged there.
   */
  private cameraEase: { from: number; to: number; startMs: number; durationMs: number } | null =
    null;
  /**
   * The Pro View's axis, cached against (columns identity, structure version) - the same pair
   * maxSpanCache uses and for the same reason: the axis widens for a song's outlier numbers, so it
   * moves when the graph does and at no other time. See proAxis().
   */
  private proAxisCache: {
    columns: NoteColumn[];
    structureVersion: number;
    axis: ProViewAxis;
  } | null = null;
  /**
   * The axis the notes on screen were PLACED on, or null for "nothing pro has been painted". The
   * axis' counterpart of paintedState, and what makes an axis that moved under a narrowed repaint
   * force a full one - every note's row is stated against `axis.max`, so a widened axis moves all of
   * them while no column's own version counter did.
   */
  private paintedAxis: ProViewAxis | null = null;
  /** The current layer's Editable Zone, or null in the Compressed View. Identity-stable per (instrument, Basepoint). */
  private proZone: EditableZone | null = null;
  /**
   * THE ROW HEIGHT THE CAMERA IS MEASURED IN, or 0 before the first framing.
   *
   * The Pro View's row height is a game constant at a given window and zoom (spec §4's 2026-08-27
   * revision - a layer switch re-scales nothing any more), but the ZOOM half still moves: a pinch,
   * and the re-lock that resets it. `cameraY` is a distance down the axis in px, so it means
   * something different on either side of such a move - this is what lets syncProCamera notice,
   * rescale the offset it is holding, and take the new framing at once instead of easing between
   * two coordinate systems (applyProZoom writes it itself for the gesture's own frames).
   */
  private cameraRowHeight = 0;
  /**
   * THE USER'S VERTICAL ZOOM (spec §7, user revision 2026-08-22): the multiplier a pinch or a
   * ctrl+wheel has put on the FITTED row height, 1 for "the fit itself".
   *
   * EPHEMERAL AND RENDERER-INTERNAL, exactly like `cameraY` beside it and for the same reason: it is
   * where the user has the frame at this instant, not a property of the song or a setting - nothing
   * persists it, a remount starts at 1, and the Compressed View never touches it. It is not on the
   * state object either, because no Svelte value decides it; what DOES cross the boundary is the
   * View Lock, which a zoom opens (onViewUnlock) and which resets this to 1 when it closes again
   * (syncProCamera's 'relock').
   */
  private proZoom = 1;
  /** proRowHeightPx's answer and the height and zoom it was worked out for (NaN: never). */
  private readonly rowHeightFor = { height: Number.NaN, zoom: Number.NaN, rowHeight: 0 };
  /** The object proGeometry() writes its answer into, made at its first call in the Pro View. */
  private proPaint: ProPaintGeometry | null = null;
  /**
   * THE PINCH IN PROGRESS, or null. Two fingers on the notes stage, the distance between them as it
   * was last measured, and nothing else: the zoom itself lives in `proZoom` above, so an interrupted
   * pinch leaves the view where it got to rather than snapping back.
   *
   * A SECOND POINTER USED TO BE A GUARD CASE - handleStageDown ignored it outright, since the
   * composer has one scroll position and a second finger could only corrupt the first one's drag.
   * It is a gesture of its own now (beginProPinch), and the guard is what makes the two coexist: the
   * first finger's press is marked `moved` when the pinch starts, so the release that ends it is
   * never a tap, never an edit and never a long press.
   */
  private proPinch: {
    a: { id: number; x: number; y: number };
    b: { id: number; x: number; y: number };
    distance: number;
  } | null = null;
  /** Everything the strip's labels are a function of, as one comparable string - see syncProStrip. */
  private proStripKey = '';
  /** The camera as onProScroll last reported it, or null before the first report - see notifyProScroll. */
  private reportedProScroll: ProScroll | null = null;
  private jianpuFontRequested = false;
  private jianpuFontReady = false;

  // ── the Column Ruler (CONTEXT.md: Column Ruler, Ruler Scrub; spec 2026-08-27) ─────────────────
  //
  // CONSTRUCTED IN BOTH VIEWS AND ATTACHED IN ONE, exactly as the Pro View's other layers above
  // are, and for the same reason: field initialisers are what test/composerRenderer.test.ts reads
  // its "the pool grew" signal against, so a container built inside init() would count as a pooled
  // column view. Every method that touches any of these returns at once unless `state.proView` -
  // that single boolean is the whole of what the Compressed View knows about the ruler, and it is
  // what makes that view a byte-identical no-op here (nothing is added to its stage, and in
  // particular nothing ever calls `clear()` on these, which would land in that file's global
  // Graphics-clear count and be attributed to a column).
  /**
   * THE BAND'S PLACE ON THE ONE CANVAS: a plain container at `composerColumnRulerY`, a SIBLING of
   * timelineStrip and notesColumnsContainer, so everything under it is written in band-local
   * coordinates - `0..COLUMN_RULER_HEIGHT` in y, canvas x in x. The pattern timelineStrip already
   * uses; see that field for the pixi rule it rests on (the world transform is inverted before
   * `hitArea.contains` and applied when rendering children, so nothing below carries the offset).
   *
   * ITS x IS 0 AND NOT TIMELINE_INSET_LEFT, which is the one place the two strips part company.
   * Those insets exist to clear the three DOM timeline buttons, and those buttons stand over the
   * MINI-TIMELINE's band - a different 36.4px of canvas, flush above this one. Nothing floats over
   * the ruler, so it spans the whole canvas (spec §6), and column 0's tick is at the same x as
   * column 0's own left edge rather than 80px right of it.
   *
   * ADDED LATER THAN THE NOTES and before the row-label strip and timelineStrip. The first relation
   * is hit order: pixi's EventBoundary walks children in REVERSE and returns on the first hit, so a
   * press on the band wins over the note underneath it (spec §6). The row-label strip is
   * `eventMode: none`, so putting it later changes only drawing: its backing and pitch labels cover
   * the ruler at the far left. The timeline remains last and decides first over its own band. The
   * exact sequence is asserted in test/composerRenderer.test.ts.
   */
  private readonly columnRulerStrip = new Container();
  /**
   * THE HALF OF THE BAND THAT SCROLLS: the ticks and the pooled timestamps, under a container whose
   * x is `notesColumnsContainer.x` itself. That offset is the whole mechanism of "a tick and its
   * column are always at one x" - the ruler's contents are written in COLUMN space (`index *
   * columnWidth`), exactly as the notes region's are, and the one number that maps column space onto
   * the canvas is written in one place and read here rather than recomputed (see syncColumnRuler).
   *
   * NOT ITS OWN RENDER GROUP, unlike notesColumnsContainer, which moves on the same frames. That
   * one holds a few hundred sprites, so pixi's CPU transform pass was the reason for the group; this
   * holds one Graphics and at most ~14 labels, which is well inside the "a few hundred matrix
   * appends" the group was bought against - and a group costs a broken batch and an extra draw call
   * whatever it holds. If the band ever gains a mark per column this is the field to revisit.
   */
  private readonly columnRulerContent = new Container();
  /**
   * The minor and major ticks, in ONE Graphics: two queued passes and two fills, so the two
   * hierarchies cannot drift apart in colour and so a band with only labelled columns on it pays no
   * fill for the minor set (drawColumnRulerTicks - the pattern drawProZone and the row-label strip's
   * inert rows both use).
   */
  private readonly columnRulerTicks = new Graphics();
  /**
   * THE BREAKPOINT MARKS, pennant and pole (BREAKPOINT_FLAG_TOP). The strip's LAST child rather than
   * one of columnRulerContent's: the strip is drawn after the zone's layers and the playhead's bar,
   * and this after the playhead's own ruler flag, so a breakpoint is on top of all of them. It
   * scrolls by its own `x`, written beside columnRulerContent's in syncColumnRuler.
   */
  private readonly columnRulerBreakpoints = new Graphics();
  /**
   * THE SELECTED COLUMN'S OVERLAY, CARRIED UP THROUGH THE BAND (user, 2026-12-08). In snap mode the
   * selected column wears an overlay over the notes region (ColumnView.paintSelection) and the flag
   * is hidden, which left this band as the one strip of that column unmarked - the highlight stopped
   * short of the canvas' top. This continues it: the same colour at the same alpha, one column
   * wide, under the ticks and the readings so those stay legible across it.
   *
   * It follows `paintedOverlayColumn` and not `overlayColumn`, so it moves in the same paint as the
   * overlay below it rather than a call ahead of it, and it is hidden whenever that field holds no
   * column (glide mode, where the playhead's line and flag are the mark instead). MOVED by its `x`
   * like the flags, and redrawn only when the column width it was drawn at changes (a zoom or a
   * resize) or the theme does - see drawColumnRulerSelection.
   */
  private readonly columnRulerSelection = new Graphics();
  /** columnRulerLabelStepFor's answer and the two inputs it was worked out for (NaN: never). */
  private readonly labelStepFor = { columnWidth: Number.NaN, barLength: Number.NaN, labelStep: 0 };
  /** The column width columnRulerSelection was last drawn at; 0 until its first draw. */
  private columnRulerSelectionWidth = 0;
  /**
   * THE PLAYHEAD'S FLAG and, behind it, the HOVER GHOST - two Graphics carrying the same shape at
   * two alphas (COLUMN_RULER_FLAG_HALF_WIDTH). Both are drawn ONCE at their own local origin and
   * MOVED by their `x` - viewportGraphics' pattern, and for the same reason: `clear()` dirties a
   * GraphicsContext and forces a geometry rebuild, so a mark that moves must not be redrawn to move.
   * The shape is a function of nothing but COLUMN_RULER_HEIGHT and the theme, so drawColumnRulerFlags
   * runs from init() and from the resize/theme path and nowhere else, while syncColumnRuler writes
   * where each one stands.
   *
   * THE GHOST IS THE EARLIER CHILD, so a hovered column that happens to be the playhead's own is
   * drawn under it rather than washing it out.
   */
  private readonly columnRulerHoverFlag = new Graphics();
  private readonly columnRulerFlag = new Graphics();
  /**
   * THE POOLED TIMESTAMPS (spec §5). A pixi Text owns a rasterised texture and re-rasterises on
   * every `text` write, so a band that moves with every scroll frame must not touch its labels per
   * frame - the same rule, and the same mitigation, as the Pro View's row-label strip: grown on
   * demand, never shrunk, re-set only when columnRulerKey below says the visible label SET moved.
   *
   * Indexed by POSITION IN THE LABEL ARRAY and not by column, unlike proStripLabels' `row - first`.
   * That mapping is stable there because a row keeps its slot as the camera slides; here every slot
   * is rewritten on every refill anyway (a refill happens exactly when something the labels are a
   * function of moved, and a moved window changes which column every slot carries), so a slot is
   * just "the i-th reading on screen" and the labels array's own order is what it means.
   */
  private readonly columnRulerLabelPool: Text[] = [];
  /** How many of columnRulerLabelPool are currently shown; the rest are hidden, not destroyed. */
  private columnRulerLabelsPainted = 0;
  /**
   * EVERYTHING THE BAND'S MARKS ARE A FUNCTION OF, as one comparable record - proStripKey's
   * counterpart, and an object rather than a joined string for the one field that cannot be joined:
   * `columns` is compared by IDENTITY, the way needsUnconditionalRepaint compares it.
   *
   * It is ONE key for the ticks AND the labels even though the ticks depend on strictly less (they
   * are a function of the window, the ladder and the column width; the readings additionally depend
   * on the ms grid). Two gates would save a `clear()` and ~14 rects on a bpm edit and cost a second
   * thing that can be updated without the first - so the ticks ride along, and the tick Graphics'
   * own clear count is a usable "the band was refilled" signal for exactly that reason.
   *
   * THE MS GRID IS IN IT AS ITS OWN THREE FIELDS - `columns`, `structureVersion`, `bpm` - which are
   * precisely columnMsPrefixCache's key. A bpm edit moves no column's `version`, no scroll position
   * and nothing needsUnconditionalRepaint compares, so without those three the ruler would go on
   * printing the previous tempo's timestamps until something else happened to move the window.
   */
  private columnRulerKey: {
    /** the drawn window the band was last synced at - written in place when only it moved */
    first: number;
    last: number;
    /**
     * WHAT OF THE WINDOW THE MARKS ARE A FUNCTION OF: the first and last column in it carrying a
     * tick (a multiple of COLUMN_RULER_BASE_LABEL_STEP), and the first and last carrying a
     * breakpoint (-1 for none) - see syncColumnRuler for why these four decide the whole band.
     */
    tickFirst: number;
    tickLast: number;
    flagFirst: number;
    flagLast: number;
    labelStep: number;
    columnWidth: number;
    columns: NoteColumn[];
    structureVersion: number;
    bpm: number;
    ink: number;
    breakpoints: number[];
    breakpointInk: number;
    /** the notes region's height, which is how far each breakpoint's pole runs */
    height: number;
  } | null = null;
  /**
   * THE RULER SCRUB IN PROGRESS, or null for "no pointer is down on the band" (CONTEXT.md: Ruler
   * Scrub; spec §6 and its 2026-08-27 USER REVISION). stagePointer's counterpart for this surface,
   * and it carries what a scrub is - who owns it, where it has got to, when it last made a sound,
   * and where the finger is STANDING - and nothing else.
   *
   * `id` IS THE ONE-GESTURE-AT-A-TIME RULE, and it is here for the reason stagePointer's is rather
   * than by symmetry: pixi dispatches per pointerId AND per mouse button, so "a second pointer" is a
   * second finger on a touch screen or a right-button press during a left-button drag, and the
   * composer has ONE scroll position and ONE selection - a second concurrent press on this band
   * cannot be a second scrub, it can only walk this one's column and throttle. The FIRST press owns
   * the band until it is released; every handler below compares before it acts. (The hitarea cannot
   * make that call: pixi hands `contains` a point and no pointerId - see testRulerHitarea.)
   *
   * `column` IS WHAT THE SELECTION LAST TRACKED, and it is the field the moves are diffed against
   * rather than `state.selected`. The two are the same column whenever the round-trip has landed,
   * and they come apart for exactly one microtask after every crossing: `selectColumn` reaches
   * Svelte and comes back as an update, so a second pointermove arriving inside that gap would read
   * a stale `selected`, decide the column had changed again and re-publish it - once per event on a
   * 1000Hz pointer, each one a full Svelte round-trip. It is also what the cursor flag is drawn from
   * (columnRulerFlagX), so the mark under the finger is this record and never a value that has
   * been through another object.
   *
   * `soundedAtMs` is the throttle's whole state - see RULER_SCRUB_AUDIO_MS. Seeded at the press,
   * which SOUNDS, so the window opens closed and the first crossing of a slow scrub is already past
   * it. On the shared now() timebase, like stagePointer.samples, so the tests drive it with the same
   * fake clock everything else in this class is driven with.
   *
   * `lastX` IS WHERE THE FINGER IS STANDING, in canvas x, written at the press and by every move -
   * and it is here because the EDGE CREEP is driven by the frames rather than by the pointer stream.
   * A finger held motionless in an edge band emits no events at all, so the thing that has to keep
   * asking "is it still pushing?" is advanceRulerCreep on the frame, and the only x it can ask
   * about is the last one an event reported. Canvas x and not band-local, because that is what
   * rulerColumnAt and rulerEdgeScrollAt both take.
   *
   * `creepPosition` IS THE CREEP'S OWN UNROUNDED POSITION, and it exists because `motion.position`
   * cannot hold one while snapping: with smooth scrolling off the Motion invariant says a dragging
   * position is a whole column at EVERY instant, so the motion is written through
   * snapManualPosition and reading it back as the creep's accumulator would round 2 columns/second
   * away to nothing every frame. Seeded from the motion's own starting position at the press.
   *
   * `creepAtMs` is the instant the last creep frame integrated up to - the dt the next one advances
   * over, on the same now() timebase as `soundedAtMs`.
   */
  private rulerPointer: RulerScrub | null = null;
  /**
   * WHETHER THE CANVAS IS EASING HOME FROM A RULER RELEASE - the second of columnRulerFlagX's two
   * states, and the whole of what makes the playhead RIDE that ease instead of snapping to its
   * anchor and marking whatever slides under it.
   *
   * A FLAG AND NOT A TEST ON `motion.kind === 'easing'`, which would have been free: every settle in
   * this class eases, and during a DRAG's release `state.selected` is a sub-column away from the
   * canvas' fractional position - so reading `selected` through those eases would make the playhead
   * wobble by a fraction of a column on every drag and wheel. This ease is the one whose target the
   * mark is already standing on.
   *
   * SET AFTER easeTo RATHER THAN BEFORE, and only if a motion actually began: `easeTo` is a no-op in
   * snap mode (settleAt arrives at once, with nothing to ride) and when the canvas is already there.
   * CLEARED BY enterMotion, settleAt and rest - which is every path out of a motion, so a gesture
   * that interrupts the ease takes the flag with it and the ease's own arrival clears it too.
   */
  private rulerSettling = false;
  /** The last canvas x of a mouse over the ruler, or null when it is not being hovered. */
  private rulerHoverX: number | null = null;
  /**
   * The View Lock this class is OPERATING UNDER, seeded from the constructor's state - the left-hand
   * side of the one transition that is a COMMAND rather than a description (see syncProView).
   *
   * Its own field and not a read of `paintedState`/`previousState`: both are null until an update
   * has been through, and a lock pressed before then would be silently dropped.
   *
   * "Operating under" and not merely "last saw", because applyProZoom writes it too: a zoom ASKS
   * Composer.svelte to open the padlock and the answer is an update away, so this is what keeps a
   * pinch's many frames from asking many times - and what makes a refused unlock read as a re-lock.
   */
  private proViewLocked: boolean;

  /**
   * THE COLUMN POOL, KEYED BY COLUMN INDEX (OrdinalSlots, src/lib/components/pixiSpriteSlots.ts):
   * the drawn window is a contiguous ascending range of indexes, which is exactly the ordinal
   * window that pool is made for. A column keeps one view for as long as it is drawn; one entering
   * the window takes the view at its place in the ring and one leaving it parks its view, so a
   * column crossed adds and removes no child of the notes group and changes nothing pixi has to
   * rebuild its instructions for. Only paintWindow opens a paint of it.
   *
   * DRAW ORDER IS ASCENDING INDEX ORDER, as it was when the views were kept in the group in counted
   * order, and that is not cosmetic: a view's sprites can reach past its column's edge, so which of
   * two neighbours is on top is part of the picture, and it is what makes the pooled scene graph
   * draw what the pre-pool rebuild drew. The pool keeps it for every two indexes less than its size
   * apart - its two half-containers, each in slot order, the newer generation's on top (see
   * OrdinalSlots) - and the window is always narrower than that, since the pool is sized from the
   * window's widest (windowCapacity) and grows by its own reseat if a window is ever wider.
   *
   * Every view holds textures from the CURRENT ComposerCache, so cache regeneration destroys the
   * pool's views outright (dropColumnPool) rather than parking them - see recalculateCacheAndSizes.
   * Its two half-containers outlive that, in the notes group, empty until the next paint.
   */
  private readonly columnKind: SlotKind<ColumnView> = {
    //the whole ring is made at the pool's first paint, which only paints with a cache in hand, and
    //each view with as many row bands as the others hold (ensureBandCapacity)
    create: () => {
      const view = new ColumnView(this.cache?.cache, this.bandsAsMeshes() ? this.bandCapacity : 0);
      //...and as many note sprites (ensureNoteCapacity)
      if (this.noteGrowTexture) view.growNotes(this.noteCapacity, this.noteGrowTexture);
      view.growTails(this.tailCapacity);
      this.columnViews.push(view);
      return view;
    },
    node: (view) => view.container,
    park: (view) => view.park(),
    //nothing to give back: paint() writes the place park() took, and every property beside it
    unpark: () => {},
    destroy: (view) => view.destroy(),
  };
  private readonly columnSlots = new OrdinalSlots(this.notesColumnsContainer, 1, this.columnKind);
  /**
   * Every view the pool holds, drawn, parked or spare, in the order they were made: what
   * ensureBandCapacity grows, since the pool hands out only the views it draws. Emptied with the
   * pool (dropColumnPool).
   */
  private readonly columnViews: ColumnView[] = [];
  /**
   * HOW MANY ROW BANDS EVERY VIEW HOLDS: the most inert rows any zone this renderer has painted has
   * had, which is the most a column can show at any camera or zoom. Only grows, and outlives the
   * pool, so that a pool made again is made with them.
   */
  private bandCapacity = 0;
  /**
   * HOW MANY NOTE SPRITES EVERY VIEW HOLDS: the most a column painted on this pool has drawn. A view
   * grew one as a column with more notes than it held entered, which adds a child to the notes group
   * and so rebuilds its instructions; the views of a ring are each used for the first time over its
   * first lap, so that was about one rebuild per column crossed until the ring had gone round. Every
   * view now grows to the new most in the paint that first needs it (ensureNoteCapacity), and the
   * views made later are made with it. Reset with the pool, whose views' textures it was grown on.
   */
  private noteCapacity = 0;
  /** The note texture the views last grew their note sprites on, from the current cache. */
  private noteGrowTexture: Texture | null = null;
  /**
   * HOW MANY TAIL SPRITES EVERY VIEW HOLDS: the most tails a column painted on this pool has shown,
   * grown on every view at once for the reason noteCapacity is (ensureTailCapacity). Reset with the
   * pool.
   */
  private tailCapacity = 0;
  /** The inert rows on screen, written in place by proRowBands - see ProRowBands. */
  private readonly rowBands: ProRowBands = {
    axis: null,
    zone: null,
    rowHeight: 0,
    cameraY: 0,
    regionHeight: 0,
    topBleed: 0,
    count: 0,
    tops: [],
    tileTop: 0,
  };
  /** The object paintColumn hands every ColumnView.paint, made at the first paint - see there. */
  private paintParams: ColumnPaintParams | null = null;
  /** What visibleColumnRange answers in, rewritten by every call - see there. */
  private readonly drawnWindow = { first: 0, last: -1 };

  private state: ComposerRendererState;
  /**
   * The state of the last update() that actually PAINTED the notes stage, or null when nothing
   * on screen can be trusted to match a state at all - no cache yet, recording audio, or the pool
   * just dropped. Null forces the next update onto the full path.
   *
   * It is the left-hand side of every comparison in needsUnconditionalRepaint and of update()'s
   * version comparison; `this.state` is NOT, because
   * that one is overwritten on every call including the ones that paint nothing - diffing against
   * it would compare the incoming state against a moment that never reached the screen.
   *
   * THE FRAMES also paint, and do not touch this - which is not an omission. Everything this is
   * compared for is CONTENT, and a frame changes none of it: it moves the scroll position, which is
   * not a field of the state at all, and paints the columns that entered the window as a
   * consequence. So the columns on screen after a frame still show what this state says they show.
   *
   * Holding the object is safe: ComposerCanvas.svelte's $effect builds a fresh literal per run and
   * never mutates one it has handed over.
   */
  private paintedState: ComposerRendererState | null = null;
  /**
   * The state of the PREVIOUS update() call, whatever that call did - which is a different moment
   * from paintedState, and the difference is load-bearing.
   *
   * paintedState is the baseline for "what do the pixels currently show", so it is deliberately
   * only recorded by a run that painted. syncScrollSchedule is asking something else: "what did the
   * composer last tell me", so that a `selected` one higher than last time reads as a playback tick
   * and anything else reads as a jump. Those two questions had one answer while every update either
   * painted or changed nothing - and stopped having one when a running MOTION gave update() a third
   * outcome, the call that records a baseline and leaves the screen to the frame. Reading
   * paintedState there made every update after a non-painting one look like a discontinuity, which
   * re-anchored the schedule and snapped the playhead back to `selected` mid-column.
   */
  private previousState: ComposerRendererState | null = null;
  /**
   * The longest span in the song, cached against (columns identity, structure version) - the same
   * pair the two sites diff, for the same reason: needsUnconditionalRepaint holds the array
   * identity, update() holds the version, because a moved version narrows the repaint instead of
   * forcing it. The version moves on a graph edit but reads 0
   * on two different songs; the array identity moves on a song swap but not on every edit. Dropping
   * either half of the key returns a bound from the previous graph for the case the other half
   * covers, and test/composerRenderer.test.ts has a row for each.
   *
   * It bounds the backward scan in paintTails; an underestimate silently drops tails, so it is
   * recomputed rather than maintained incrementally. O(notes) once per structural edit, which is
   * user-paced - a tick that only moves `selected` leaves both halves of the key alone and reuses
   * the cached span.
   */
  private maxSpanCache: { columns: NoteColumn[]; structureVersion: number; span: number } | null =
    null;
  /** The scroll schedule's ms boundary grid, cached against what it is a function of - see columnMsPrefix(). */
  private columnMsPrefixCache: {
    columns: NoteColumn[];
    structureVersion: number;
    bpm: number;
    prefix: number[];
  } | null = null;
  /**
   * The tail accent the pool is painted in, which is a different moment from `theme.tailAccent`.
   *
   * handleThemeChange replaces `this.theme` synchronously and then schedules the repaint through
   * recalculateCacheAndSizes' 50ms debounce. An update() landing in between takes the fast path and
   * repaints only the column that entered the window - so reading the new accent there would put
   * one column in the new colour beside a window still painted in the old one. This copy moves with
   * the repaint instead, so the columns on screen agree with each other. (The notes stage as a
   * whole still trails the DOM and the timeline for the length of that debounce; the textures do
   * too, and both catch up in the same repaint.)
   */
  private paintTailAccent: number;
  /** Moves with the cache repaint so both canvas and timeline breakpoint markers always match. */
  private paintBreakpointColor: number;

  /**
   * WHERE THE CANVAS IS SCROLLED TO, as a fractional column index: the column-space coordinate
   * under the playhead (see PLAYHEAD_COLOR's note for the coordinate system). An integer while
   * `motion` is `resting`, fractional for the length of any other motion.
   *
   * It is this class's own value and NOT a mirror of `state.selected`, which is the whole point:
   * `selected` moves in whole columns at column boundaries, while this travels continuously
   * THROUGH the column being heard - a fraction past `selected`'s start for most of every column -
   * and during a drag or an ease it moves with the user's hand while `selected` steps a column at
   * a time behind it. See the Motion type for the invariant that says when the two are back
   * together.
   */
  private scrollPosition = 0;
  /**
   * WHICH COLUMN CARRIES THE SELECTED OVERLAY, or NO_OVERLAY_COLUMN for "no column does". Recomputed
   * from the incoming state by update() and by the constructor, and by nothing else; read by
   * paintColumn, paintSelectionOverlay and syncOverlayColumn. The first two must agree, because the
   * narrowed repaint reaches columns through both.
   *
   * It is `state.smoothScroll ? NO_OVERLAY_COLUMN : state.selected` - R1's mutual exclusion, keyed
   * on the setting and not on whether the song is playing. In snap mode that is the rule the class
   * had before the playhead existed; in glide mode there is no overlay for the playhead to disagree
   * with, which is what retired the "follow the playhead, not `selected`" rule this field used to
   * implement.
   */
  private overlayColumn: number;
  /**
   * WHICH COLUMN THE POOL CURRENTLY SHOWS THE OVERLAY ON, or null for "nothing on screen has been
   * painted for a state at all". The painted counterpart of overlayColumn, in the same relation to
   * it as paintedState is to state, and it is what lets a frame move the overlay without a caller
   * having to hand it the previous value - see syncOverlayColumn.
   *
   * Reset by dropColumnPool alongside paintedState, because the pool it describes has stopped
   * existing.
   */
  private paintedOverlayColumn: number | null = null;
  /**
   * The scheduled travel, oldest first and contiguous - see ScrollSegment. Empty means nothing is
   * gliding and scrollPosition is wherever it was put.
   */
  private scrollSegments: ScrollSegment[] = [];
  /** What is moving the scroll position, and with it whether the frame loop runs - see Motion. */
  private motion: Motion = { kind: 'resting' };
  /**
   * The rounded viewport x the outline was last MOVED to, or NaN for "it has never been moved". The
   * gate that keeps the outline off the per-frame path - see syncTimelineViewport.
   */
  private writtenViewportX = Number.NaN;
  /** The strip size viewportClip was last cut to, or NaN for "never" - see syncViewportClip. */
  private clipWidth = Number.NaN;
  private clipHeight = Number.NaN;

  private numberOfColumnsPerCanvas: number;
  private width: number;
  private height: number;
  private columnSize: { width: number; height: number };
  private timelineHeight = 30;
  /**
   * The live root font size over 16px (composerCanvasGeometry.rootFontScale), read where the canvas
   * is sized. The DOM buttons the strip and the ruler's creep bands stand clear of are sized in rem,
   * so the scale option's root font size has to reach their px insets here too.
   */
  private remScale = 1;
  private stageBackgroundColor: number;
  private theme: ComposerRendererTheme;

  /**
   * The press a stage drag may grow out of, or null for "no pointer is down on the notes stage".
   *
   * Separate from `motion` because a press is NOT yet a drag: the motion is entered only once the
   * pointer has travelled DRAG_SLOP_PX (see handleStageSlide), so a click during a playback glide
   * or a wheel's settle ease leaves the motion it landed on completely alone. The one exception is
   * Catch: a press during a COAST is the grab itself, and handleStageDown enters the drag at the
   * press. The drag is stated as an OFFSET from (`x`,
   * `anchorPosition`) rather than accumulated per move - an accumulator drifts, and a drift here is
   * a canvas that has slid out from under the finger.
   *
   * `x` is the press. `anchorPosition` is written twice on the ordinary path and only the second
   * write is the one that matters: handleStageSlide replaces it with the live scroll position at
   * the instant the drag starts, which is what keeps a glide running under a hesitating finger
   * from being given back. The press's value is what the field is initialised to - and under a
   * Catch there IS no second write: the drag exists from the press, so handleStageSlide skips its
   * anchor re-take, and the press's value is the anchor. Correct there rather than merely
   * tolerated, because the Catch froze the canvas at exactly that position.
   *
   * `samples` is the pointer's recent x history on the shared now() timebase: seeded at the press
   * and pushed on EVERY owning move, the pre-slop ones included - the first DRAG_SLOP_PX of a
   * throw carries part of its speed, and a short sharp flick spends most of its samples there.
   * Each push prunes to the trailing FLICK_WINDOW_MS, which bounds the array AND is the whole of
   * the Flick's memory: a pointer held still drains it of anything a release could read a speed
   * from. Read once, by settleStageDrag, via the release record that handleStageUp and
   * resetPointerDown capture BEFORE nulling this field.
   *
   * `id` IS THE POINTER THAT OWNS THE GESTURE, and it is what makes this one field rather than a
   * map: the composer has exactly one scroll position, so a second concurrent pointer cannot be a
   * second drag - it can only corrupt this one. pixi dispatches per pointerId AND per mouse button
   * (EventBoundary.mapPointerDown fires 'pointerdown' for every button, and EventSystem registers
   * pointerdown on the canvas element), so "a second pointer" is a second finger on a touch screen
   * OR a right-button press during a left-button drag. Without the id, that second press reached
   * handleStageDown and overwrote (`x`, `anchorPosition`) with its own; the first pointer's next
   * move was then measured against a position it had never been at, and a 10px nudge moved the
   * canvas 7 columns. Every handler below compares before it acts, so the FIRST press owns the
   * surface until it is released and the second is ignored outright.
   *
   * The merge is what made this reachable: before it, a press over the mini-timeline landed on a
   * DIFFERENT canvas element with its own EventBoundary, so the two surfaces could not see each
   * other's pointers.
   */
  private stagePointer: {
    id: number;
    x: number;
    /**
     * THE PRESS'S y, and the camera it was taken against - the vertical pair of (`x`,
     * `anchorPosition`), used by the unlocked Pro View's pan and by nothing else. `y` is the PRESS
     * (never re-taken, exactly as `x` is not), while `anchorCameraY` is re-taken at the instant the
     * drag starts, for the reason `anchorPosition` is: whatever was moving the camera in between - a
     * zone ease - must not be given back on the first drag frame.
     */
    y: number;
    anchorPosition: number;
    anchorCameraY: number;
    /**
     * Whether this press has travelled past DRAG_SLOP_PX in EITHER axis. The Pro View's whole
     * tap-vs-gesture question (a tap there EDITS, so a press that visibly moved must not be one), and
     * what cancels a pending long press. Written on the pro path only - the Compressed View's
     * click-vs-drag test is the horizontal one in handleStageSlide, untouched.
     */
    moved: boolean;
    samples: Array<{ x: number; t: number }>;
    /**
     * A MOUSE'S LEFT PRESS ON A NOTE'S END HANDLE (CONTEXT.md: End Drag), or null: the handle answers
     * the left button as it does the right. Until the press moves past the slop it is an ordinary
     * press - a click, a long press - and the moment it does it becomes an End Drag instead of a
     * scroll (see handleStageSlide).
     */
    endHandle: RightPressTarget | null;
  } | null = null;
  /**
   * The pending Pro View long press, or 0 for none: armed at a press on the notes stage, cancelled by
   * movement past the slop and by every path that ends a press, fired once by the clock.
   *
   * A TIMER AND NOT A HELD-DURATION TEST, because nothing else wakes this class while a finger rests
   * still on the canvas - the frames are stopped at scroll rest, and the popover has to open under a
   * motionless finger.
   */
  private proLongPressTimeout: Timer = 0;
  /**
   * Whether the long press that fired on the CURRENT press was taken (see onProCellLongPress). It is
   * the canvas' copy of the composer keyboard's `longPressFired`, and it exists for the same reason:
   * the release of a press that opened the popover must not also toggle the note it was opened on.
   *
   * It is also the whole of "a Duration Hold is running on this canvas" (CONTEXT.md: Duration Hold),
   * which is what the second finger below and endProHold's notification are gated on.
   */
  private proPressConsumed = false;
  /**
   * THE SECOND FINGER WHILE A DURATION HOLD IS RUNNING: it SCROLLS the song (user revision,
   * 2026-08-22), where with no hold running it would start a pinch.
   *
   * That is not a special case bolted on: a Duration Hold edits the span by whole columns, from the
   * pointer's travel AND from the selection moving underneath it - so the second finger is how a
   * hold reaches a length the first finger cannot travel to, and zooming the rows mid-hold is not
   * something a hand asks for. The pinch is untouched whenever no hold is running.
   *
   * A record of its own rather than the stage's, because the stage's belongs to the finger holding
   * the popover open and must keep the origin its travel is measured from. It carries only what a
   * scroll needs - the pointer, its press x, and the position the canvas was at - so it can neither
   * tap, edit, nor Flick: this gesture's release settles, and that is all.
   */
  private proHoldScroll: { id: number; x: number; anchorPosition: number } | null = null;
  /**
   * The pointerId scrubbing the mini-timeline, or null for "no pointer is down on the strip".
   *
   * THE STRIP'S HALF OF THE ONE-GESTURE-AT-A-TIME RULE - see stagePointer's `id` for the other half
   * and for why an id rather than a boolean. The timeline needs a field of its own because its press
   * IS its drag (handleTimelineDown enters the motion at once), so `motion` would answer "a timeline
   * drag is running" for a gesture the window listener had already cancelled.
   */
  private timelinePointer: number | null = null;
  /**
   * THE RIGHT PRESS ON THE NOTES STAGE, or null (CONTEXT.md: Carried Note, End Drag) - its own
   * record beside the left-button ones, because it is its own gesture: it never scrolls by its own
   * travel, never selects a column, and ends in a write rather than a settle.
   *
   * FED BY WINDOW LISTENERS, not pixi's. A carry is meant to be pushed past the canvas - over the
   * side panels, where the creep runs faster - and released anywhere; a window listener hears all of
   * that, and it hears the right button's own state in `buttons`, which is how a release is noticed
   * when another button is still down (the Pointer Events chord rule sends no pointerup then).
   * Registered at the press and removed with the record, in endRightPress.
   */
  private rightPress: RightPressGesture | null = null;
  /**
   * THE NOTE A CARRY OR AN END DRAG LIFTED OUT OF THE DRAWING, or null: the song still holds it (the
   * song is untouched until the release), so paintColumn and paintTails look straight through it
   * while the carry layer draws it under the pointer instead.
   */
  private carryHidden: { column: number; trackIndex: number; number: number; span: number } | null =
    null;
  /** The Carried Note's own layer: a highlighted cell, the tail, the note, its outline. */
  private readonly carryLayer = new Container();
  private readonly carryBack = new Graphics();
  private readonly carrySprite = new Sprite();
  private readonly carryFront = new Graphics();
  /** The current track's rows, memoised by what they are built from - see carryRowsFor. */
  private carryRowsMemo: { key: string; rows: CarryRows } | null = null;
  /**
   * THE END GRIP A HOVERING MOUSE IS SHOWN, or null (CONTEXT.md: End Drag): the resizable note of the
   * current track under the mouse (its start, Duration and display row), and whether the mouse is on
   * its end handle itself - which is also what turns the cursor into a horizontal resize arrow.
   */
  private hoverGrip: { column: number; span: number; row: number; active: boolean } | null = null;
  /**
   * Until when a `contextmenu` is swallowed even off the canvas: on Windows the menu fires after the
   * mouseup, which ends the gesture first, wherever the pointer was let go.
   */
  private contextMenuSwallowUntil = 0;
  /**
   * The distance, in timeline px, from the position the viewport rectangle stands for to where the
   * pointer grabbed it - so the rectangle stays under the finger rather than jumping its centre
   * there. Only meaningful while `onSlider` - the two are written together by handleTimelineDown.
   */
  private sliderOffset = 0;
  /** Whether the timeline press landed inside the viewport rectangle rather than beside it. */
  private onSlider = false;
  private cacheRecalculateDebounce: Timer = 0;
  /**
   * A cache rebuild that came due while the page was hidden and waits for it to be shown (see
   * rebuildCacheAndSizes). One flag rather than a queue: a rebuild reads the size and theme of the
   * moment it runs, so any number asked for while hidden are the same one rebuild.
   */
  private cacheRebuildOwed = false;
  /**
   * A timeline minimap job stopped while the page was hidden, before its next slice (see
   * runTimelineMinimapSlice); showing the page queues that slice again.
   */
  private timelineMinimapParked = false;

  constructor(
    private readonly canvasContainer: HTMLElement,
    initialState: ComposerRendererState,
    private readonly callbacks: ComposerRendererCallbacks
  ) {
    this.state = initialState;
    this.frameLoop = new FrameLoop(this.onFrame, { stepWhileHidden: false });
    this.proViewLocked = initialState.viewLocked;
    this.timelineMinimapWasPlaying = initialState.isPlaying;
    this.scrollPosition = initialState.selected;
    // Seeded here as well as in update() because a renderer can paint a whole scene without ever
    // being handed a state: init() -> subscribeTheme -> recalculateCacheAndSizes -> draw().
    this.overlayColumn = initialState.smoothScroll ? NO_OVERLAY_COLUMN : initialState.selected;
    this.numberOfColumnsPerCanvas = initialState.columnsPerCanvas;
    // Placeholders - init() always overwrites width/height/columnSize with the real computed
    // size before any Application is created.
    this.width = 300;
    this.height = 150;
    this.columnSize = { width: nearestEven(300 / this.numberOfColumnsPerCanvas), height: 150 };
    this.stageBackgroundColor = ThemeProvider.get('primary').rgb().rgbNumber();
    // Placeholder - init() calls subscribeTheme(this.handleThemeChange) before anything else
    // runs, and that callback fires synchronously once, overwriting this before first draw().
    this.theme = {
      timeline: {
        hex: ThemeProvider.layer('primary', 0.1).toString(),
        hexNumber: ThemeProvider.layer('primary', 0.1).rgb().rgbNumber(),
        selected: ThemeProvider.get('composer_accent').negate().rgb().rgbNumber(),
        border: ThemeProvider.get('composer_accent').rgb().rgbNumber(),
      },
      sideButtons: {
        hex: ThemeProvider.get('primary').darken(0.08).toString(),
        rgb: colorToRGB(ThemeProvider.get('primary').darken(0.08)).join(','),
      },
      main: {
        background: ThemeProvider.get('primary').rgb().rgbNumber(),
        backgroundHex: ThemeProvider.get('primary').toString(),
        backgroundOpacity: ThemeProvider.get('primary').alpha(),
      },
      tailAccent: ThemeProvider.get('accent').rgbNumber(),
      playhead: ThemeProvider.get('accent').rgbNumber(),
      selectedColumn: ThemeProvider.get('composer_accent').rgb().rgbNumber(),
      minimap: {
        current: ThemeProvider.get('composer_main_layer').rgbNumber(),
        visible: ThemeProvider.get('composer_secondary_layer').rgbNumber(),
      },
      pro: composerProTheme(),
    };
    this.paintTailAccent = this.theme.tailAccent;
    this.paintBreakpointColor = composerBreakpointMarkerColor().rgbNumber();
  }

  // ComposerCanvas.svelte's onMount must await this before ever calling update().
  async init(): Promise<void> {
    //BEFORE computeCanvasSize, which reads it: the Pro View's notes region is what the window
    //leaves once the strip's band is taken off it, so the field's 30px placeholder would size the
    //canvas 6.4px tall in the wrong direction on the very first paint.
    this.timelineHeight = composerTimelineHeight();
    const { width, height, columnWidth } = this.computeCanvasSize();
    this.width = width;
    this.height = height;
    this.columnSize = { width: columnWidth, height };

    this.notesApp = await this.createNotesApplication(PIXI_RENDERER_PREFERENCE);
    this.canvasContainer.appendChild(this.notesApp.canvas);
    this.wheelCanvas = this.notesApp.canvas;
    this.observeNotesContext(this.wheelCanvas);
    // ON THE CANVAS ELEMENT, which now covers the mini-timeline as well - so a wheel over the strip
    // scrolls the composer where before the merge it reached no listener at all. Deliberate: the
    // strip is part of the same surface now, and the alternative would be an element-space y test
    // here purely to reproduce a dead zone nobody asked for.
    this.wheelCanvas.addEventListener('wheel', this.handleWheel, { passive: false });
    this.applyNotesCanvasOpacity();
    this.notesApp.renderer.background.color = this.theme.main.background;
    //THE TWO CURSORS THE CANVAS SHOWS OF ITS OWN (CONTEXT.md: End Drag, Carried Note) are set with
    //`!important`, because App.css pins this canvas to `cursor: pointer !important` - the surface
    //says "press me" everywhere, and a plain style write from pixi loses to that. Every other mode
    //is pixi's own plain write, which hands the canvas back to the stylesheet's pointer.
    //(`events` is optional-chained for the renderer tests' stand-in pixi, which has no EventSystem)
    const canvasStyle = this.notesApp.canvas.style;
    const cursorStyles = this.notesApp.renderer.events?.cursorStyles;
    for (const cursor of ['ew-resize', 'grabbing']) {
      if (cursorStyles) {
        cursorStyles[cursor] = () => canvasStyle.setProperty('cursor', cursor, 'important');
      }
    }
    this.notesColumnsContainer.eventMode = 'static';
    this.notesColumnsContainer.interactiveChildren = false;
    this.notesColumnsContainer.hitArea = this.testStageHitarea;
    this.notesColumnsContainer.on('pointerdown', this.handleStageDown);
    this.notesColumnsContainer.on('pointerup', this.handleStageUp);
    this.notesColumnsContainer.on('pointermove', this.handleStageSlide);
    //BEFORE ANY PRO LAYER IS BUILT: the row-label strip needs pixi's Text and the audio tier's
    //Instrument, both of which this class takes by dynamic import on the pro branch alone (see
    //proTextClass). Awaited here so everything below stays synchronous.
    if (this.state.proView) await this.loadProViewClasses();
    this.notesApp.stage.addChild(this.notesColumnsContainer);
    /**
     * ITS OWN RENDER GROUP, which is what makes scrolling it cheap enough to do every frame.
     *
     * pixi applies a plain container's transform on the CPU: moving one marks it in its parent
     * render group, and the next render runs updateTransformAndChildren over EVERY descendant,
     * handing each one that has a render pipe to updateRenderable - which for a Sprite repacks its
     * four vertices into the batch buffer (visibility is not tested there; RenderGroupPipe.execute
     * does that later). The window here is a few hundred nodes, so that is a few hundred
     * matrix appends and vertex repacks per frame. A render group root's transform is applied at
     * draw time as a uniform instead, and updateTransformAndChildren does not recurse into one
     * (node_modules/pixi.js/lib/scene/container/utils/updateRenderGroupTransforms.mjs, the
     * `if (!container.renderGroup)` guard), so moving this costs one matrix update whatever it
     * holds.
     *
     * What it costs back: the group cannot merge into the stage's batch, so the playhead and the
     * timeline strip beside it are a second draw call. And whatever changes the group's structure -
     * the pool's generation swap once every pool-size columns, a cache rebuild's new ring - sets
     * structureDidChange on THIS group rather than on the stage's, so the instruction rebuild it
     * forces leaves the playhead's alone. A column entering or leaving the window changes no
     * structure at all: its view is shown or parked in place (columnSlots).
     *
     * Not cacheAsTexture: that also enables a render group, but its texture is only refreshed by an
     * explicit updateCacheTexture() call, so the pool painting and parking views would show stale
     * pixels until something asked.
     */
    this.notesColumnsContainer.enableRenderGroup();
    //THE PRO VIEW'S TWO STAGE LAYERS, in spec §6's draw order: the zone's overlay and lines go OVER
    //every note (they dim what the current layer cannot reach) and UNDER the playhead, which marks
    //the column being edited and must stay legible through the dimming.
    //THE ADD-PAGE BUTTON, right over the columns it continues and so UNDER the Pro View's zone dim
    //and lines, which frame it the way they frame a column - see the field
    for (const layer of [this.addPageContainer, this.addPagePlusLayer]) {
      layer.eventMode = 'none';
      layer.visible = false;
      layer.alpha = ADD_PAGE_IDLE_ALPHA;
    }
    this.addPageContainer.addChild(this.addPageCard);
    this.addPagePlusLayer.addChild(this.addPagePlus);
    this.notesApp.stage.addChild(this.addPageContainer);
    this.notesColumnsContainer.on('pointerout', this.handleStageOut);
    if (this.state.proView) {
      this.proZoneGraphics.eventMode = 'none';
      this.notesApp.stage.addChild(this.proZoneGraphics);
      //...and the offscreen-note arrows over the dim, so pointing at a note outside the zone is
      //never itself dimmed - see the field
      this.proArrowsGraphics.eventMode = 'none';
      this.notesApp.stage.addChild(this.proArrowsGraphics);
    }
    //...and the add-page button's plus over the zone's layers too, for the same reason: it stays
    //legible when the camera leaves it in the dimmed rows (in the Compressed View, which has no
    //zone, this lands right over the card)
    this.notesApp.stage.addChild(this.addPagePlusLayer);
    //a sibling added after the columns, so it renders over them
    this.notesApp.stage.addChild(this.playheadGraphics);
    this.drawPlayhead();
    //THE CARRIED NOTE'S LAYER is built here and joins the stage on the first right drag (see
    //mountCarryLayer), so a canvas nobody right-drags on keeps exactly the scene it always had
    this.carryLayer.eventMode = 'none';
    this.carryLayer.visible = false;
    this.carryLayer.addChild(this.carryBack);
    this.carryLayer.addChild(this.carrySprite);
    this.carryLayer.addChild(this.carryFront);
    //...and the browser's own menu never opens over the canvas: a right press here is an edit
    window.addEventListener('contextmenu', this.swallowContextMenu, true);
    //R1's half of the mode gate that update() cannot cover: a renderer can paint a whole scene
    //without ever being handed a state, through subscribeTheme below
    this.playheadGraphics.visible = this.playheadIsVisible(this.state);

    //THE FRAMES COME FROM `frameLoop`, NOT FROM pixi'S TICKER - see disownTicker for what is left of
    //that one. ONE LOOP FOR THE WHOLE CANVAS: the mini-timeline is a container on this same stage, so
    //it rides on the render a frame already makes and never asks for one of its own.
    this.disownTicker(this.notesApp);

    this.timelineContentContainer.eventMode = 'static';
    this.timelineContentContainer.interactiveChildren = false;
    this.timelineContentContainer.hitArea = this.testTimelineHitarea;
    this.timelineContentContainer.on('pointerdown', this.handleTimelineDown);
    this.timelineContentContainer.on('pointerup', this.handleTimelineUp);
    this.timelineContentContainer.on('pointermove', this.handleTimelineSlide);
    this.timelineStrip.addChild(this.timelineContentContainer);
    // viewportGraphics is a sibling added after the content container, so it renders on top.
    this.timelineStrip.addChild(this.viewportGraphics);
    this.initViewportClip();
    this.positionNotesRegion();
    this.positionTimelineStrip();
    this.positionColumnRuler();
    //the locked framing, taken WITHOUT an ease: there is no previous frame for the camera to slide
    //away from, and the first paint must already show the current layer's zone centred - whatever
    //the View Lock says, since a camera that has never been anywhere is holding no pan to preserve
    if (this.state.proView) this.syncProCamera(this.state, 'frame');
    //...and the Column Ruler's band between the two. It stays later than the notes container for
    //hit order, while the row-label strip is added AFTER it below so the strip's backing and pitch
    //labels own the ruler's upper-left corner instead of ticks drawing across them. Its marks are
    //filled in by the first draw(), like every other pro layer's; only the cursor flag's shape is
    //drawn here (see drawColumnRulerFlags).
    if (this.state.proView) this.initColumnRuler();
    //THE PITCH STRIP ABOVE THE RULER as well as above the playhead: both are canvas chrome, but the
    //strip identifies the row under it and must stay uninterrupted through the ruler bleed. It is
    //eventMode `none`, so drawing it later does not take the ruler's pointer surface away.
    if (this.state.proView) this.initProStrip();
    //THE LAST child of the stage, which is what makes pixi hit-test the strip before the columns -
    //see the field. Draw order is free here, the two regions never overlapping in y.
    this.notesApp.stage.addChild(this.timelineStrip);

    window.addEventListener('resize', this.recalculateCacheAndSizes);
    window.addEventListener('pointerup', this.resetPointerDown);
    // pointercancel, which pixi does not deliver at all: EventSystem._addEvents registers
    // pointermove/down/leave/over/up on the DOM and nothing for cancel, so an OS gesture, an edge
    // swipe or palm rejection ends the pointer stream with no event either handler can see. A drag
    // is a MOTION now rather than a boolean, and a `dragging` motion nothing ends freezes the whole
    // canvas: syncScrollSchedule returns at its first statement on every update after it, so the
    // scene stops following `selected` while the song plays on, and the frame rule keeps the
    // frames running for the life of the renderer.
    window.addEventListener('pointercancel', this.resetPointerDown);
    window.addEventListener('blur', this.resetPointerDown);
    //...and the page being shown, which runs what was held back while it was hidden: a cache
    //rebuild (rebuildCacheAndSizes) and a timeline minimap job (runTimelineMinimapSlice)
    document.addEventListener('visibilitychange', this.handleVisibilityChange);

    // REPORTED HERE AND NOT ONLY FROM recalculateCacheAndSizes, which is behind a 50ms debounce:
    // the three timeline buttons are absolutely positioned from this report now, so waiting for the
    // debounce would render them collapsed to nothing for those 50ms. `hasCache` is false here,
    // which is the value the template already starts at, so the only thing this moves earlier is
    // the geometry.
    this.notifyGeometry();
    this.themeDispose = subscribeTheme(this.handleThemeChange);
    // subscribeTheme's callback fires synchronously once before returning, which already
    // calls recalculateCacheAndSizes via handleThemeChange - no separate call needed here.
  }

  private async createNotesApplication(
    preference: RendererPreference | RendererPreference[]
  ): Promise<Application> {
    const app = new Application();
    await app.init({
      preference,
      width: this.width,
      //the whole canvas: the notes region AND the band the mini-timeline sits in - see canvasHeight
      height: this.canvasHeight(),
      background: this.stageBackgroundColor,
      autoDensity: true,
      autoStart: false,
      antialias: true,
      resolution: pixiResolution(),
    });
    skipRendersOnLostContext(app.renderer);
    return app;
  }

  /**
   * THE APPLICATION'S OWN TICKER, LEFT INERT. pixi's TickerPlugin creates it during
   * `Application.init` and registers `app.render` on it at UPDATE_PRIORITY.LOW whatever `autoStart`
   * says - `autoStart: false` only decides that `start()` is not called
   * (node_modules/pixi.js/lib/app/TickerPlugin.mjs). This class never starts it: its frames come
   * from `frameLoop`, at the display's rate. The render listener is removed as well, so that the
   * ticker holds no listener at all, and a pixi Ticker with no listener asks for no animation frame
   * even when started (`_requestIfNeeded` tests `_head.next`): nothing that might call
   * `app.start()` can bring back a second loop or a render this class did not ask for. The ticker
   * itself is left in place rather than detached, because `app.start()`/`app.stop()` and the
   * plugin's own destroy hook all read it; Application.destroy destroys it.
   *
   * Called for the first Application in init() and for a replacement after a lost context, which is
   * the only other place an Application is made.
   */
  private disownTicker(app: Application): void {
    app.ticker.remove(app.render, app);
  }

  private observeNotesContext(canvas: HTMLCanvasElement): void {
    this.contextRecoveryDispose?.();
    this.contextRecoveryDispose = observeWebGLContext(canvas, {
      onLost: this.handleContextLost,
      onRestored: this.handleContextRestored,
      onRecoveryTimeout: this.replaceUnrestoredRenderer,
    });
  }

  private handleContextLost = () => {
    this.contextLost = true;
    // RenderTextures generated by ComposerCache and by the timeline minimap cannot retain their
    // pixels through a restored WebGL context. Stop every GPU path until Pixi has restored its own
    // systems, and make the next paint start from no trusted baseline.
    this.paintedState = null;
    this.timelineMinimapPending = true;
    this.cancelTimelineMinimapBuild();
    //...and the note prefill, whose pictures go with the cache: the restore's rebuild starts it again
    this.cancelNotePrefill();
    this.notePrefill = null;
  };

  private handleContextRestored = () => {
    if (this.destroyed || this.replacingLostRenderer) return;
    this.contextLost = false;
    // A context restored while the page is hidden is often taken away again before the page is
    // shown, and rebuilding on it then is what fails to compile (see rebuildCacheAndSizes): the
    // rebuild is only owed here, and showing the page runs it.
    if (this.pageHidden) {
      this.cacheRebuildOwed = true;
      return;
    }
    // This rebuilds every generated texture, drops all sprites borrowing the old ones, and renders
    // the current state. It is intentionally the same path as theme/geometry invalidation.
    this.recalculateCacheAndSizes();
  };

  private get pageHidden(): boolean {
    return document.visibilityState === 'hidden';
  }

  /**
   * THE PAGE SHOWN AGAIN: what was held back while it was hidden runs now, in this event, which
   * comes before the first animation frame of the shown page, so that frame already draws from the
   * new cache. A debounced rebuild still pending is folded into this one, since both would read
   * the same size and theme.
   */
  private handleVisibilityChange = () => {
    if (this.destroyed || this.pageHidden) return;
    if (this.cacheRebuildOwed) {
      if (this.cacheRecalculateDebounce) clearTimeout(this.cacheRecalculateDebounce);
      this.rebuildCacheAndSizes();
    }
    //after the rebuild, which starts a minimap job of its own (invalidateTimelineMinimap) and so
    //cancels a parked one rather than leaving two
    const build = this.timelineMinimapBuild;
    if (build && this.timelineMinimapParked) {
      this.timelineMinimapParked = false;
      this.scheduleTimelineMinimapSlice(build.generation);
    }
    //A PAINT WHILE HIDDEN LEFT CELLS EMPTY (a playback tick in snap mode paints the columns it
    //brings in, and no picture may be baked then): the drawn window is painted again whole, now that
    //their pictures can be baked, before the first frame of the shown page renders it. A rebuild
    //above has already painted everything from nothing and cleared the flag.
    if (this.notePicturesMissed) {
      this.notePicturesMissed = false;
      this.draw();
    }
    //...and a prefill slice that found the page hidden goes on from where it stopped
    if (this.notePrefill && this.notePrefillParked) {
      this.notePrefillParked = false;
      this.scheduleNotePrefillSlice(
        this.notePrefillGeneration,
        COMPOSER_NOTE_PREFILL_CONFIG.fallbackDelayMs
      );
    }
  };

  /**
   * Some WebKit losses never emit a restoration. Keep this ComposerRenderer (and therefore its
   * live state/motion/callbacks) but swap only the failed Pixi Application. The first swap gets one
   * fresh WebGL context; if that cannot be created or later becomes permanently lost too, Canvas
   * is the terminal backend rather than retrying WebGL forever under the same memory pressure.
   */
  private replaceUnrestoredRenderer = () => {
    void this.replaceUnrestoredRendererAsync();
  };

  private async replaceUnrestoredRendererAsync(): Promise<void> {
    const oldApp = this.notesApp;
    const oldCanvas = this.wheelCanvas;
    if (this.destroyed || this.replacingLostRenderer || !this.contextLost || !oldApp || !oldCanvas)
      return;

    this.replacingLostRenderer = true;
    const preference: RendererPreference = this.hasRestartedWebGL ? 'canvas' : 'webgl';
    if (preference === 'webgl') this.hasRestartedWebGL = true;
    let replacement: Application;
    try {
      replacement = await this.createNotesApplication(preference);
    } catch (error) {
      this.replacingLostRenderer = false;
      if (preference === 'webgl') {
        console.warn('Could not restart a lost Pixi WebGL renderer; using Canvas.', error);
        await this.replaceUnrestoredRendererAsync();
      } else {
        console.error('Could not replace a lost Pixi renderer with Canvas.', error);
      }
      return;
    }
    if (this.destroyed) {
      replacement.destroy(true, { children: true });
      return;
    }

    this.contextRecoveryDispose?.();
    this.contextRecoveryDispose = null;
    oldCanvas.removeEventListener('wheel', this.handleWheel);
    oldApp.stage.removeChild(this.notesColumnsContainer);
    oldApp.stage.removeChild(this.proZoneGraphics);
    oldApp.stage.removeChild(this.proArrowsGraphics);
    oldApp.stage.removeChild(this.addPageContainer);
    oldApp.stage.removeChild(this.addPagePlusLayer);
    oldApp.stage.removeChild(this.playheadGraphics);
    oldApp.stage.removeChild(this.proStripContainer);
    oldApp.stage.removeChild(this.columnRulerStrip);
    oldApp.stage.removeChild(this.timelineStrip);

    this.dropColumnPool();
    this.destroyTimelineMinimap();
    this.cancelNotePrefill();
    this.notePrefill = null;
    this.cache?.destroy();
    this.cache = null;

    this.notesApp = replacement;
    this.wheelCanvas = replacement.canvas;
    replacement.renderer.background.color = this.theme.main.background;
    replacement.stage.addChild(this.notesColumnsContainer);
    replacement.stage.addChild(this.addPageContainer);
    //...in init()'s own order, so a renderer that survived a lost context draws the Pro View's
    //layers in the same order the one that mounted did
    if (this.state.proView) replacement.stage.addChild(this.proZoneGraphics);
    if (this.state.proView) replacement.stage.addChild(this.proArrowsGraphics);
    replacement.stage.addChild(this.addPagePlusLayer);
    replacement.stage.addChild(this.playheadGraphics);
    //...the Column Ruler remaining after the notes for hit order, with the inert pitch strip after
    //it for draw order. A renderer that survived a lost context must reproduce both relationships,
    //not merely preserve all the same children. Their own children survived the swap - these
    //containers belong to the renderer and not the Application.
    if (this.state.proView) replacement.stage.addChild(this.columnRulerStrip);
    if (this.state.proView) replacement.stage.addChild(this.proStripContainer);
    replacement.stage.addChild(this.timelineStrip);
    //...and its ticker as inert as the first one's. A motion running through the swap goes on: its
    //frames come from `frameLoop`, which keeps running and reads `notesApp` afresh on every frame.
    this.disownTicker(replacement);

    oldCanvas.replaceWith(replacement.canvas);
    replacement.canvas.addEventListener('wheel', this.handleWheel, { passive: false });
    this.applyNotesCanvasOpacity();
    if (preference === 'webgl') this.observeNotesContext(replacement.canvas);
    oldApp.destroy(true, false);

    this.contextLost = false;
    this.replacingLostRenderer = false;
    this.recalculateCacheAndSizes();
  }

  /**
   * THE ONLY DOM MEASUREMENT this class makes. The arithmetic over it lives in
   * composerCanvasGeometry.composerCanvasSize, which ComposerCanvas.svelte also renders as a CSS
   * expression for the placeholder it shows before this renderer exists - see that function.
   */
  private computeCanvasSize(): { width: number; height: number; columnWidth: number } {
    const sizes = document.body.getBoundingClientRect();
    this.remScale = rootFontScale();
    const { width: canvasWidth, height } = composerCanvasSize({
      remScale: this.remScale,
      bodyWidth: sizes.width,
      bodyHeight: sizes.height,
      inPreview: Boolean(this.state.inPreview),
      proView: this.state.proView,
      //THE FRAME THE PRO VIEW FILLS, which is the window everywhere except /theme's preview - and
      //there it is the card, whose height only that page can measure (see the state field). Left
      //undefined off the preview so the body rect above stays the single reading on the route.
      frameHeight: this.state.inPreview ? this.state.previewHeight : undefined,
      frameWidth: this.state.inPreview ? this.state.previewWidth : undefined,
      //the strip's band - and, in the Pro View, the Column Ruler's with it - comes off the window
      //before the notes region gets what is left, so this and canvasHeight() below must be handed
      //the same timeline height AND the same view, or the region and the canvas disagree by a band
      timelineHeight: this.timelineHeight,
    });
    // A collapsed preview or very narrow window can leave less than a pixel per column.
    // Keep both sizes positive and even. The column width divides the pool and scroll geometry.
    const width = Math.max(2, canvasWidth);
    const columnWidth = Math.max(2, nearestEven(width / this.numberOfColumnsPerCanvas));
    return { width, height, columnWidth };
  }

  /**
   * THE WHOLE CANVAS: the notes region, the band the mini-timeline sits in, and the Column Ruler's
   * band in the Pro View. The only two things that want this number are the Application's initial
   * size and the resize - everything else in this class wants `this.height`, which is the notes
   * region and is what every note's y, every tail, the cache's texture height, the playhead and the
   * stage hitarea are stated against.
   *
   * It remains exactly the height the composer's canvas + timeline DIVs occupied before the merge:
   * the former two 0.2rem padding rows have moved inside timelineHeight, so the grid does not reflow.
   *
   * ...AND EXACTLY THE HEIGHT IT WAS BEFORE THE RULER, in both views. In the Compressed View the
   * flag is false and every term is unchanged; in the Pro View computeCanvasSize already took
   * COLUMN_RULER_HEIGHT off `this.height` (composerCanvasGeometry's proNotesRegionHeight), so
   * putting it back here restores the same `100vh - inset` element and moves only the split inside
   * it. THE FLAG IS NOT OPTIONAL HERE: this and positionNotesRegion are one layout statement in two
   * halves, and a canvas sized without the band under a region placed below it loses the axis' last
   * 20px off the bottom edge.
   */
  private canvasHeight(): number {
    return composerCanvasElementHeight(this.height, this.timelineHeight, this.state.proView);
  }

  /**
   * The strip's place on the canvas: directly against the notes region, and inset from the left by
   * the two breakpoint buttons that float over the canvas there.
   *
   * THE ONE WRITE THAT PUTS THE WHOLE SUBTREE IN STRIP-LOCAL COORDINATES. drawTimelineStage's
   * geometry, viewportGraphics' position and testTimelineHitarea's bounds are all written as
   * `0..stripWidth()` and never carry the inset themselves, because pixi inverts this container's
   * world transform before calling `hitArea.contains` and applies it when rendering the children.
   * The two POINTER HANDLERS are the exception and must convert explicitly - see stripX().
   */
  private positionTimelineStrip(): void {
    this.timelineStrip.x = this.timelineInsetLeft();
    this.timelineStrip.y = composerTimelineStripY(this.state.proView, this.height);
    this.syncTimelineMinimapSpriteSize();
  }

  /**
   * WHERE THE COLUMN RULER'S BAND SITS - flush under the mini-timeline's whole band, which in the
   * Pro View is at the canvas' top (composerCanvasGeometry.composerColumnRulerY). The write that
   * puts the ticks, the labels and the cursor flag in band-local coordinates, exactly as
   * positionTimelineStrip does for the strip's own subtree.
   *
   * NO x, deliberately: the band is the whole canvas wide (spec §6), so its origin is the canvas'
   * and nothing below has an inset to undo - see the columnRulerStrip field for why the
   * TIMELINE_INSET_* the strip beside it carries do not apply here.
   *
   * WRITTEN IN BOTH VIEWS, like positionNotesRegion's pro layers: composerColumnRulerY answers only
   * for the Pro View and takes no flag to say so, but in the Compressed View this container is not
   * on the stage at all, so a y on it reaches no renderer. Called from init() and from the resize
   * path beside positionTimelineStrip - `composerTimelineHeight()` is the only thing it is a
   * function of and that is fixed at init(), so this moves nothing after the first call; it is here
   * so that "where each region is" stays exactly one write per region rather than becoming a
   * constant somebody has to notice is constant.
   */
  private positionColumnRuler(): void {
    this.columnRulerStrip.y = composerColumnRulerY(this.timelineHeight);
  }

  /**
   * WHERE THE NOTES REGION SITS ON THE CANVAS - 0 in the Compressed View, below the strip in the Pro
   * View (composerCanvasGeometry.composerNotesRegionY) - written onto the two stage children that
   * live in canvas coordinates.
   *
   * THIS IS WHY NOTHING ELSE IN THE CLASS HAD TO MOVE. Every note's y, every tail, the cache's
   * texture height, the column hitarea and the playhead are all stated against `this.height` in the
   * REGION's own space; putting the offset on the container (and on the playhead beside it) is what
   * keeps them written that way. It also keeps testStageHitarea exact for free: pixi inverts the
   * container's transform before calling `contains`, so its `0..this.height` y bound goes on meaning
   * the notes region and a press on the strip still reaches no column.
   */
  private positionNotesRegion(): void {
    const y = composerNotesRegionY(this.state.proView, this.timelineHeight);
    this.notesColumnsContainer.y = y;
    //a SIBLING of the columns rather than a child (see playheadIsVisible), so it carries the offset
    //itself instead of inheriting it
    this.playheadGraphics.y = y;
    //...and so are the Pro View's own layers, which are drawn in the region's own coordinates like
    //everything else in this class. Written in both views: all are 0 in the Compressed View, where
    //none of these objects is on the stage at all.
    this.proZoneGraphics.y = y;
    this.proArrowsGraphics.y = y;
    this.proStripContainer.y = y;
    //...and the add-page button and its plus, which are in BOTH views' stages
    this.addPageContainer.y = y;
    this.addPagePlusLayer.y = y;
    //...and the Carried Note's layer, drawn in the region's coordinates like a column
    this.carryLayer.y = y;
  }

  // ── the Pro View (CONTEXT.md: Pro View, Editable Zone, View Lock) ─────────────────────────────
  //
  // EVERY METHOD BELOW IS REACHED FROM A `state.proView` BRANCH and from nowhere else. What they
  // draw is spec §6's four extra layers - the row bands under the notes, the zone's overlay and
  // lines over them, the row-label strip above that - plus the camera the whole framing hangs off.

  /**
   * The two classes the row-label strip needs, resolved once per pro renderer - see proTextClass for
   * why they are dynamic imports rather than top-level ones.
   */
  private async loadProViewClasses(): Promise<void> {
    const [pixi, instrument, noteLabel] = await Promise.all([
      import('pixi.js'),
      import('$lib/audio/Instrument.svelte'),
      import('$cmp/NoteLabel.svelte'),
    ]);
    this.proTextClass = pixi.Text;
    this.proInstrumentClass = instrument.Instrument;
    this.proGlyphs = {
      controllerGlyph: noteLabel.controllerGlyph,
      controllerGlyphSvg: noteLabel.controllerGlyphSvg,
      pixi,
    };
  }

  /** The strip's own container: its backing first, so every pooled label draws over it. */
  private initProStrip(): void {
    this.proStripContainer.eventMode = 'none';
    this.proStripContainer.addChild(this.proStripBackground);
    this.notesApp?.stage.addChild(this.proStripContainer);
  }

  /**
   * THE AXIS THE PRO VIEW IS DRAWING, cached against (columns identity, structure version) - the
   * pair maxSpan() uses, for the reason its own declaration gives: the axis is the game's
   * addressable span WIDENED by the song's own outlier numbers, so it moves when the graph moves and
   * cannot move without it.
   *
   * O(notes) on a structural edit and nothing at all on a playback tick, which is the same trade
   * maxSpan makes. A song with no notes at all falls back to the addressable span alone.
   */
  private proAxis(): ProViewAxis {
    const { columns, structureVersion } = this.state;
    const cached = this.proAxisCache;
    if (cached && cached.columns === columns && cached.structureVersion === structureVersion) {
      return cached.axis;
    }
    const axis = proViewAxis(songNumberSpan(columns));
    this.proAxisCache = { columns, structureVersion, axis };
    return axis;
  }

  /**
   * ONE ROW'S HEIGHT: the notes region over the game's CANONICAL frame - the widest Editable Zone
   * any instrument has - capped at the game's own note size and multiplied by the user's own zoom
   * (proRowHeight, spec §4's 2026-08-27 and 2026-08-22 revisions).
   *
   * A CONSTANT OF (window, zoom), and deliberately not of the current layer any more: a layer
   * switch, an instrument swap or a Basepoint change moves the camera's TARGET and never the
   * scale, so nothing stretches and nothing re-bakes on a swap. `this.proZoom` is the one live
   * input: the zoom multiplies the fit HERE, in the one function every row-sized surface - the
   * note placement, the zone's own drawing, the strip, the tap resolution, the texture cache -
   * already goes through, so nothing else in this class has to know a gesture happened.
   */
  private proRowHeightPx(): number {
    //REMEMBERED against its two inputs, since every frame that moves the Pro View's canvas asks for
    //it and the call takes an object; any other read of the same height and zoom is this number
    if (this.rowHeightFor.height !== this.height || this.rowHeightFor.zoom !== this.proZoom) {
      this.rowHeightFor.height = this.height;
      this.rowHeightFor.zoom = this.proZoom;
      this.rowHeightFor.rowHeight = proRowHeight({
        notesRegionHeight: this.height,
        zoom: this.proZoom,
      });
    }
    return this.rowHeightFor.rowHeight;
  }

  /**
   * THE VERTICAL ZOOM APPLIED (spec §7, user revision 2026-08-22): a new multiplier, anchored at the
   * point the gesture is centred on, with the frame handed to the user.
   *
   * FIVE THINGS HAPPEN HERE and each is a rule rather than bookkeeping:
   *  - THE MULTIPLIER IS CLAMPED, once, through proViewGeometry's own range; a gesture that asks for
   *    more than the range holds simply stops, and a zoom that changes no row height (the range's
   *    ends, and the px floor under a thin row) returns before anything else.
   *  - THE FOCAL POINT KEEPS ITS ROW (zoomedCameraY). `focalCanvasY` is a CANVAS y - a wheel's
   *    `offsetY`, or the midpoint between two fingers - and the notes region starts below the
   *    mini-timeline strip, which is the same one conversion proTapTargetAt makes.
   *  - THE CAMERA'S OWN BOOKKEEPING is written HERE rather than left for the next update() to
   *    notice: `cameraRowHeight` so syncProCamera does not ALSO rescale the offset (it would, top-
   *    anchored, and undo the anchoring above), and `cameraTarget` so the locked framing the next
   *    update compares against is the one these rows give - without it the update that arrives with
   *    the unlock would see a moved target and ease the frame back to the zone.
   *  - THE TEXTURES FOLLOW ON THE DEBOUNCE, not on this frame. The cell height is baked into the
   *    ComposerCache, and the ONLY path that re-bakes it is recalculateCacheAndSizes - the same one
   *    a layer switch and a resize take. Its 50ms debounce is what makes a continuous pinch cheap:
   *    every gesture frame re-arms it and none of them rebuilds, so the gesture costs one repaint
   *    per event (applyCameraY, which is what a note edit costs) and one texture rebuild once the
   *    fingers stop. In between, a note sprite is SCALED to the live row height (ColumnView's pro
   *    paint sets its height), so the picture is right during the gesture and crisp after it.
   *  - AND THE VIEW UNLOCKS. Zooming is taking manual control of the frame, so the padlock follows
   *    the gesture (spec §2); re-locking is what puts the multiplier back to 1.
   */
  private applyProZoom(zoom: number, focalCanvasY: number): void {
    if (!this.state.proView || this.state.isRecordingAudio) return;
    const next = clampProZoom(zoom);
    if (next === this.proZoom) return;
    const rowHeight = this.proRowHeightPx();
    this.proZoom = next;
    const nextRowHeight = this.proRowHeightPx();
    if (nextRowHeight === rowHeight) return;
    const axis = this.proAxis();
    this.cameraEase = null;
    const cameraY = zoomedCameraY({
      axis,
      notesRegionHeight: this.height,
      cameraY: this.cameraY,
      focalY: focalCanvasY - composerNotesRegionY(this.state.proView, this.timelineHeight),
      rowHeight,
      nextRowHeight,
    });
    this.cameraRowHeight = nextRowHeight;
    if (this.proZone) {
      this.cameraTarget = lockedCameraY({
        axis,
        zone: this.proZone,
        rowHeight: nextRowHeight,
        notesRegionHeight: this.height,
      });
    }
    this.applyCameraY(cameraY);
    //the strip's width moves with the row height, and a DOM element over the canvas is held clear of
    //it (ComposerCanvas.svelte's chevron inset) - the same report a layer switch sends, sent now
    //rather than 50ms later with the rebuild
    this.notifyGeometry();
    this.recalculateCacheAndSizes();
    //ONCE PER GESTURE, not once per frame of it: `proViewLocked` is the lock this class is
    //operating under, and asking for it to open is a state change it can see immediately - the
    //answer arrives one update later, and a pinch delivers many moves before then. If that answer
    //comes back LOCKED anyway, the next syncProView reads it as a fresh re-lock command and resets
    //the zoom, which is exactly what a refused unlock should do.
    this.takeProFrame();
  }

  /**
   * THE PADLOCK FOLLOWS THE HAND: a gesture that moved the frame while the View Lock was closed asks
   * Composer.svelte to open it, ONCE per gesture - applyProZoom's comment at its call says why
   * `proViewLocked` is what makes it once, and what a refused unlock then does.
   */
  private takeProFrame(): void {
    if (this.state.viewLocked && this.proViewLocked) {
      this.proViewLocked = false;
      this.callbacks.onViewUnlock();
    }
  }

  /**
   * SHIFT+WHEEL IS THE PRO VIEW'S VERTICAL SCROLL (user, 2026-08-22) — the unlocked drag's
   * vertical half restated for the wheel: the same clampCameraY travel, applied directly per
   * event with nothing for a frame to interpolate (the drag's own reasoning, in handleStageSlide).
   * A running camera ease is cancelled first for the same reason a Catch stops a Coast: the hand
   * took the frame.
   *
   * AND IT TAKES THE FRAME the way the zoom does: scrolling away from the Editable Zone is manual
   * control of the camera, so the padlock follows the gesture — same once-per-gesture ask, same
   * refused-unlock outcome (the next relock command eases the frame home). The one-update window
   * applyProZoom describes is narrower here: a pan does not change the row height, so nothing
   * rebuilds in between, and an ordinary 'ease' sync leaves an untouched camera alone.
   */
  private panProCameraBy(deltaPx: number): void {
    if (!this.state.proView || this.state.isRecordingAudio) return;
    if (!Number.isFinite(deltaPx) || deltaPx === 0) return;
    this.cameraEase = null;
    const target = clampCameraY({
      axis: this.proAxis(),
      rowHeight: this.proRowHeightPx(),
      notesRegionHeight: this.height,
      cameraY: this.cameraY + deltaPx,
    });
    if (target !== this.cameraY) this.applyCameraY(target);
    this.takeProFrame();
  }

  /**
   * THE PRO VIEW'S SCROLLBAR (ProViewScrollbar.svelte, over the notes region's right edge): the
   * camera put at an absolute offset down the axis - on every move of a thumb drag, and once for a
   * press on the track.
   *
   * The wheel's rule above restated for an absolute target: clamped to the axis' travel, a running
   * ease replaced because the hand took the frame, and the padlock following the gesture. ONE
   * DIFFERENCE: here the padlock follows only a camera that MOVES. A press on the thumb that drags
   * nowhere is a scrollbar being grabbed, not a frame being taken, and a locked view survives it.
   *
   * `smooth` is the track press - a jump of up to the whole axis - eased exactly as the zone arrow's
   * jump is (centerProZoneCamera: same duration, same `smoothScroll` gate). A drag's moves are never
   * eased; the first one simply replaces a press's ease that is still running.
   */
  scrollProCameraTo(cameraY: number, smooth: boolean = false): void {
    if (!this.state.proView || this.state.isRecordingAudio) return;
    if (!Number.isFinite(cameraY)) return;
    const target = clampCameraY({
      axis: this.proAxis(),
      rowHeight: this.proRowHeightPx(),
      notesRegionHeight: this.height,
      cameraY,
    });
    if (target === this.cameraY) return;
    if (smooth && this.state.smoothScroll) {
      this.cameraEase = {
        from: this.cameraY,
        to: target,
        startMs: this.now(),
        durationMs: PRO_CAMERA_EASE_MS,
      };
      this.startMotionFrames();
    } else {
      this.cameraEase = null;
      this.applyCameraY(target);
    }
    this.takeProFrame();
  }

  /**
   * A WHEEL OVER THE PRO VIEW'S SCROLLBAR. The scrollbar is a DOM element standing over the canvas,
   * so its wheel never reaches handleWheel - and over a vertical scrollbar every wheel means the
   * vertical axis, so it is shift+wheel's pan with or without the shift (shiftedWheelDeltaPx reads
   * whichever axis the browser put the travel on).
   */
  wheelProScrollbar(e: WheelEvent): void {
    this.panProCameraBy(this.shiftedWheelDeltaPx(e));
  }

  /**
   * What a column view needs to place its notes, or null in the Compressed View.
   *
   * ONE OBJECT, WRITTEN IN PLACE on every call (proPaint): it is asked by every paint of the window,
   * which in the Pro View is every frame that moves the canvas, and a frame of a steady glide builds
   * nothing. Its holders use it for the paint that asked for it and keep nothing of it - drawNotesStage
   * records the axis itself (proAxis), not this object.
   */
  private proGeometry(): ProPaintGeometry | null {
    if (!this.state.proView) return null;
    const axis = this.proAxis();
    const rowHeight = this.proRowHeightPx();
    const pro = this.proPaint;
    if (!pro) {
      this.proPaint = { axis, cameraY: this.cameraY, rowHeight, topBleed: COLUMN_RULER_HEIGHT };
      return this.proPaint;
    }
    pro.axis = axis;
    pro.cameraY = this.cameraY;
    pro.rowHeight = rowHeight;
    return pro;
  }

  /** The current layer's instrument name and effective Basepoint - what the zone and the strip both ask. */
  private proCurrentTrack(state: ComposerRendererState): { name: string; pitch: Pitch } {
    const instrument = state.instruments[state.currentLayer];
    return {
      name: instrument?.name ?? '',
      pitch: effectiveTrackPitch(instrument, state.songPitch),
    };
  }

  /**
   * EVERYTHING THE PRO VIEW HAS TO NOTICE IN AN UPDATE, in one call, and what it returns is whether
   * the scene needs a FULL repaint because of it.
   *
   * Three things can invalidate it, and each is a different question from the ones
   * needsUnconditionalRepaint asks:
   *  - THE ZONE MOVED (a layer switch, an instrument swap, a Basepoint change - spec §9). Each of
   *    those already forces a full repaint on its own, so the `true` here is belt to that brace; what
   *    this branch really does is RETARGET THE CAMERA - the locked frame's ease, which nothing else
   *    would start (an unlocked frame holds still there - see syncProCamera).
   *  - THE AXIS MOVED. A song's outlier number widens it, so deleting or adding one restates every
   *    row's position while only the edited column's version counter moved - the narrowed repaint
   *    would leave every other column a row out.
   *  - THE LABEL WORDING MOVED (`noteNameType`). It changes no column's pixels at all, so nothing
   *    else on the state object can see it; the strip's own key would catch it on the next paint,
   *    and this is what makes sure there IS one.
   *  - PLAY/PAUSE FLIPPED, and only while PRO_HIDE_OUT_OF_ZONE_OVERLAY_WHILE_PLAYING is on, because
   *    that flag is what makes the zone's overlay a function of `isPlaying` at all. `isPlaying` is
   *    deliberately not in needsUnconditionalRepaint (it changes the SCHEDULE, not a column's
   *    appearance - see it), and drawProZone runs only from draw() and applyCameraY, so without this
   *    the dim would stay up for the whole of a playback that started on a still canvas.
   *
   * ...and one thing that invalidates NOTHING and still has to be noticed here: RE-LOCKING. The
   * View Lock going false->true is a command rather than a description (spec §2: "re-locking eases
   * back to the zone"), and it is the one camera move whose target may be exactly the target the
   * last update already had - so it is passed down as its own mode instead of being inferred.
   */
  private syncProView(
    previous: ComposerRendererState | null,
    state: ComposerRendererState
  ): boolean {
    //the View Lock CLOSING, diffed against this class's own copy rather than against `previous` -
    //that one is null until the second update(), and a re-lock is a command that must be obeyed
    //whenever it arrives
    const relocked = !this.proViewLocked && state.viewLocked;
    this.proViewLocked = state.viewLocked;
    const zoneMoved = this.syncProCamera(state, relocked ? 'relock' : 'ease');
    const axis = this.proAxis();
    const axisMoved =
      this.paintedAxis === null ||
      this.paintedAxis.min !== axis.min ||
      this.paintedAxis.max !== axis.max;
    const wordingMoved = previous !== null && previous.noteNameType !== state.noteNameType;
    const overlayMoved =
      PRO_HIDE_OUT_OF_ZONE_OVERLAY_WHILE_PLAYING &&
      previous !== null &&
      previous.isPlaying !== state.isPlaying;
    return zoneMoved || axisMoved || wordingMoved || overlayMoved;
  }

  /**
   * THE LOCKED FRAMING (spec §4): the camera that centres the current layer's Editable Zone, and the
   * three occasions the camera is moved TO it.
   *
   * @returns whether the ZONE itself changed, which is what the caller repaints for.
   *
   * `mode` is:
   *  - 'frame' for the FIRST framing, where there is neither anything to slide from nor a pan to
   *    preserve: the camera has never been anywhere, so it goes to the zone whatever the lock says;
   *  - 'rebuild' for a resize or a theme rebuild, which restate the row height under the camera -
   *    instant for the same reason, but an UNLOCKED frame is the user's, so it is re-clamped to the
   *    new travel rather than hauled back to the zone;
   *  - 'ease' for an ordinary update, which moves the camera only while the View Lock is CLOSED
   *    and the framing it is aimed at MOVED (a layer switch, an instrument swap, a Basepoint
   *    change - spec §9). AN OPEN LOCK'S CAMERA IS THE USER'S AND A ZONE CHANGE NEVER MOVES IT
   *    (USER REVISION 2026-08-27 - was: the zone change eased in either lock state): the swap
   *    repaints the zone's framing where the hand left the frame, and only the travel is still
   *    enforced, so an axis that shrank back under the pan re-clamps instead of stranding the
   *    view past its end;
   *  - 'relock' for the View Lock closing, which eases even when the target is exactly where it was:
   *    that is the whole point of the button.
   * The ease applies the same `smoothScroll` gate easeTo does, so with smooth motion off even those
   * arrive at once.
   *
   * WHAT THE LOCK CHANGES HERE: the 'rebuild' (see above), and since the 2026-08-27 revision the
   * whole of 'ease' - a closed lock follows the zone, an open one holds still.
   *
   * ...AND ONE THING NEITHER THE LOCK NOR THE MODE DECIDES: A ROW HEIGHT THAT MOVED. The row
   * height is a game constant at a given window and zoom now (spec §4's 2026-08-27 revision), so
   * inside this method it moves for exactly one reason - 'relock' resetting the zoom just above -
   * but whenever it does, `cameraY`, a px distance down the axis, stops meaning what it meant. The
   * offset is rescaled by the ratio (which holds the same axis position at the top of the region)
   * and the framing is taken AT ONCE whatever the mode asked for: an ease from a camera measured
   * in the old rows is an ease from nowhere, the same reason 'rebuild' is instant. The note
   * textures are baked at the old cell height too, so the cache is regenerated through the resize
   * path rather than a new one of its own.
   */
  private syncProCamera(
    state: ComposerRendererState,
    mode: 'frame' | 'rebuild' | 'ease' | 'relock'
  ): boolean {
    const { name, pitch } = this.proCurrentTrack(state);
    //RE-LOCKING RESETS THE ZOOM (spec §7, user revision 2026-08-22). The lock owns the frame, and
    //the frame it owns is the FIT - so closing it puts the multiplier back to 1 here, before the row
    //height below is taken, and the rest of this method treats the result as exactly what it is: a
    //row height that moved, which this class already knows how to take at once and re-bake for.
    if (mode === 'relock') this.proZoom = 1;
    //identity-stable per (instrument, Basepoint) - editableZone memoizes on exactly that pair, which
    //is what lets "same zone as last update?" be a reference comparison
    const zone = editableZone(name, pitch);
    const zoneMoved = zone !== this.proZone;
    this.proZone = zone;
    //after the zoom reset above, which it reads; the zone no longer feeds it (spec §4, 2026-08-27)
    const rowHeight = this.proRowHeightPx();
    const rowHeightMoved = this.cameraRowHeight > 0 && rowHeight !== this.cameraRowHeight;
    if (rowHeightMoved) {
      this.cameraY *= rowHeight / this.cameraRowHeight;
      this.cameraEase = null;
      //the same rebuild a resize takes, debounced with it: it makes a cache at the new cell height,
      //whose note pictures are baked as the repaint and the idle prefill ask for them, drops the
      //column pool and repaints. Not called on the two instant modes -
      //'rebuild' IS that path (calling it from inside itself would re-arm its own debounce), and
      //'frame' runs in init() before the first cache exists.
      if (mode === 'ease' || mode === 'relock') this.recalculateCacheAndSizes();
    }
    this.cameraRowHeight = rowHeight;
    const target = lockedCameraY({
      axis: this.proAxis(),
      zone,
      rowHeight: this.proRowHeightPx(),
      notesRegionHeight: this.height,
    });
    const targetMoved = target !== this.cameraTarget;
    this.cameraTarget = target;
    //A RESCALED AXIS JOINS THE TWO INSTANT MODES, for their own reason: there is no sliding between
    //two row heights. The unlocked branch keeps the user's pan - rescaled just above, re-clamped
    //here to the travel the new rows give the axis - and the locked one lands on the new framing.
    //Nothing is painted from here: a row height only moves when the ZOOM does (the re-lock reset
    //above - spec §4's 2026-08-27 revision took the zone out of it), and that path has just armed
    //the debounced rebuild that repaints.
    if (mode === 'frame' || mode === 'rebuild' || rowHeightMoved) {
      this.cameraEase = null;
      //A ZOOM HAS ALREADY TAKEN THE FRAME, whatever `viewLocked` says at this instant (spec §7, user
      //revision 2026-08-22): the gesture asks Composer.svelte to open the padlock and that answer
      //arrives on a later update, so for the rebuild in between the multiplier is what says whose
      //frame this is. Re-locking resets it to 1 (above), which is what makes the two agree again.
      this.cameraY =
        (state.viewLocked && this.proZoom === 1) || mode === 'frame'
          ? target
          : clampCameraY({
              axis: this.proAxis(),
              rowHeight: this.proRowHeightPx(),
              notesRegionHeight: this.height,
              cameraY: this.cameraY,
            });
      return zoneMoved;
    }
    if (mode === 'ease' && !state.viewLocked) {
      //THE UNLOCKED CAMERA IS THE USER'S AND NOTHING ELSE'S (user revision 2026-08-27): a zone
      //change repaints the zone's framing - the caller's `zoneMoved` - and moves the frame
      //nowhere. Only the travel is enforced, because the axis can SHRINK under a held pan (the
      //song edit that deletes its last outlier): the clamp usually changes nothing and costs no
      //repaint then; where it bites, applyCameraY is what puts the pulled-back rows on screen.
      const clamped = clampCameraY({
        axis: this.proAxis(),
        rowHeight,
        notesRegionHeight: this.height,
        cameraY: this.cameraY,
      });
      if (clamped !== this.cameraY) this.applyCameraY(clamped);
      return zoneMoved;
    }
    if (mode === 'ease' && !targetMoved && !zoneMoved) return false;
    if (!state.smoothScroll || target === this.cameraY) {
      this.cameraEase = null;
      //applyCameraY rather than a bare assignment, unlike the two instant modes above: a re-lock can
      //move the camera on an update that invalidates nothing else (same zone, same axis, same
      //wording), so this is the only thing that would repaint the notes at their new offset. Guarded
      //on the value really moving, so an arrive-at-once that arrives at where it already is costs no
      //repaint at all.
      if (target !== this.cameraY) this.applyCameraY(target);
      return zoneMoved;
    }
    this.cameraEase = {
      from: this.cameraY,
      to: target,
      startMs: this.now(),
      durationMs: PRO_CAMERA_EASE_MS,
    };
    //the frames are what move it from here - see the Motion rule at stopMotionFrames
    this.startMotionFrames();
    return zoneMoved;
  }

  /**
   * ONE FRAME OF THE CAMERA EASE, at the frame's time and with the scroll's own easeOutCubic - see
   * motionPositionAt for why every position in this class is read from the clock rather than
   * integrated from a delta, and why the elapsed time is clamped at 0: the ease is stamped by a
   * handler, which can run after the frame it is first read in began.
   */
  private advanceCameraEase(nowMs: number): void {
    const ease = this.cameraEase;
    if (!ease) return;
    const elapsed = Math.max(0, nowMs - ease.startMs);
    if (elapsed >= ease.durationMs) {
      //cleared BEFORE the apply, so the stop below is not declined by the ease it just finished
      this.cameraEase = null;
      this.applyCameraY(ease.to);
      if (this.motion.kind === 'resting') this.stopMotionFrames();
      return;
    }
    const t = ease.durationMs > 0 ? elapsed / ease.durationMs : 1;
    const eased = 1 - (1 - t) ** 3;
    this.applyCameraY(ease.from + (ease.to - ease.from) * eased);
  }

  /**
   * MOVE THE CAMERA AND BRING THE SCENE WITH IT - applyScrollPosition's vertical counterpart, and it
   * repaints for a reason that one does not have.
   *
   * A COLUMN'S NOTES ARE PAINTED AT `axisY − cameraY` AND CULLED AGAINST THE WINDOW, so a view that
   * stayed in the window does NOT keep what it painted when the camera moves: its sprites are at the
   * old offset and the rows that just entered have no sprite at all. Translating the container
   * instead would fix the first half and not the second - and it would put the notes region's own
   * hitarea (`0..height` in container space, testStageHitarea) somewhere the pointer is not. So the
   * drawn window is repainted, which costs what one note edit costs and happens only while a camera
   * ease is running - and renders once in the frame, however many camera moves a pinch or a wheel
   * delivers before it (requestRender).
   */
  private applyCameraY(cameraY: number): void {
    this.cameraY = cameraY;
    if (!this.notesApp || this.contextLost || this.replacingLostRenderer) return;
    const cacheData = this.cache?.cache;
    if (!cacheData || this.state.isRecordingAudio) return;
    const { first, last } = this.visibleColumnRange();
    this.paintWindow(first, last, cacheData, 'all');
    this.syncOverlayColumn(cacheData);
    this.drawProZone();
    this.drawProArrows();
    this.syncProStrip();
    this.notifyProScroll();
    //a camera move changes the row under a held note (CONTEXT.md: Carried Note), and takes a hover
    //grip's note out from under the mouse
    if (this.rightPress?.moved) this.syncCarry();
    else if (this.hoverGrip) this.setHoverGrip(null);
    this.requestRender();
  }

  /**
   * THE EDITABLE ZONE DRAWN (spec §2): everything outside the current layer's reach dimmed by one
   * translucent rect above the band and one below it, and the band's two edges marked.
   *
   * THE OVERLAY IS BLACK IN EVERY THEME, unlike the row bands beside it (which flip - see
   * ComposerRendererTheme.pro). Dimming is the point, and it works on a dark theme too: the column
   * backgrounds are deliberately LIGHTENED away from a near-black primary by generateCache, so there
   * is something for black to take back. A flipping overlay would light the out-of-zone rows up on
   * exactly those themes, which reads as highlighting them.
   *
   * The lines are the CURRENT LAYER's note colour, because the band is that layer's reach and
   * nothing else's - the same colour its own notes are painted in.
   *
   * WHILE THE SONG PLAYS the two dim rects may be skipped and the LINES drawn anyway (see
   * PRO_HIDE_OUT_OF_ZONE_OVERLAY_WHILE_PLAYING): the band still reads, and the notes outside it are
   * at full contrast for the one activity that is about watching them. The transition is repainted
   * by syncProView, which invalidates on an isPlaying flip for exactly this.
   */
  private drawProZone(): void {
    const graphics = this.proZoneGraphics;
    graphics.clear();
    const zone = this.proZone;
    if (!zone) return;
    const axis = this.proAxis();
    const rowHeight = this.proRowHeightPx();
    const height = this.height;
    //The ruler paints no background of its own. Its translucent/transparent result is the Pro
    //scene continuing behind it, so the zone overlay must cover the same negative-y bleed as the
    //column backgrounds, row bands, notes and tails. Otherwise the undimmed column backing alone
    //shows through here and looks like an opaque ruler fill laid over the dark overlay.
    const surfaceTop = -COLUMN_RULER_HEIGHT;
    const top = rowForNumber(axis, zone.max) * rowHeight - this.cameraY;
    //the +1 is the bottom row's own height: the band ends at the BOTTOM edge of zone.min's row
    const bottom = (rowForNumber(axis, zone.min) + 1) * rowHeight - this.cameraY;
    const dimming = !(PRO_HIDE_OUT_OF_ZONE_OVERLAY_WHILE_PLAYING && this.state.isPlaying);
    let dimmed = false;
    if (dimming && top > surfaceTop) {
      graphics.rect(0, surfaceTop, this.width, Math.min(top, height) - surfaceTop);
      dimmed = true;
    }
    if (dimming && bottom < height) {
      const from = Math.max(surfaceTop, bottom);
      graphics.rect(0, from, this.width, height - from);
      dimmed = true;
    }
    if (dimmed) graphics.fill({ color: 0x000000, alpha: this.theme.pro.outOfZoneAlpha });
    let lined = false;
    for (const edge of [top, bottom]) {
      if (edge < surfaceTop || edge > height) continue;
      graphics.rect(0, edge - PRO_ZONE_LINE_WIDTH / 2, this.width, PRO_ZONE_LINE_WIDTH);
      lined = true;
    }
    if (lined) {
      graphics.fill({ color: this.theme.pro.zoneLine, alpha: PRO_ZONE_LINE_ALPHA });
    }
  }

  /**
   * THE OFFSCREEN-ZONE ARROW DRAWN (spec §6, user addition 2026-08-27): a rounded triangle at the
   * notes region's top edge when the current layer's Editable Zone is wholly above the camera
   * window, at the bottom edge when wholly below, and nothing while any of the band is on screen
   * (proViewGeometry.offscreenZoneDirection) — the "where did my instrument go" signpost, pointing
   * the way to pan, and tappable to jump there (proArrowTapAt / centerProZoneCamera). Horizontally
   * centred, filled in the theme's accent (see PRO_ARROW_WIDTH).
   *
   * A function of (zone, camera) exactly like drawProZone beside it, so it redraws from the same
   * two seams — draw() and applyCameraY — and from nowhere else: a locked frame re-centres on every
   * zone change, so in practice this appears when an UNLOCKED pan and an instrument or layer switch
   * part ways (the camera holds still there since the same day's revision).
   */
  private drawProArrows(): void {
    const graphics = this.proArrowsGraphics;
    graphics.clear();
    const zone = this.proZone;
    if (!zone) return;
    const direction = offscreenZoneDirection({
      axis: this.proAxis(),
      zone,
      rowHeight: this.proRowHeightPx(),
      cameraY: this.cameraY,
      notesRegionHeight: this.height,
    });
    if (!direction) return;
    const centre = this.width / 2;
    const half = PRO_ARROW_WIDTH / 2;
    //the tip sits on the edge margin and the base opens toward the region's middle, so the
    //triangle points at the zone: up when the band is above the window, down when below.
    //roundShape rather than poly for the soft corners - see PRO_ARROW_CORNER_RADIUS - and the
    //`true` is QUADRATIC corner rounding, which is load-bearing: pixi 8.19's default arc-based
    //rounding degenerates on this triangle (verified: it collapses the 22x11 glyph to a ~13x5
    //sliver with the tip cut off, in either winding), while the quadratic path lerps toward each
    //neighbour and curves through the corner, which survives any corner angle.
    if (direction === 'above') {
      const tip = PRO_ARROW_EDGE_MARGIN;
      const base = tip + PRO_ARROW_HEIGHT;
      graphics.roundShape(
        [
          { x: centre, y: tip },
          { x: centre + half, y: base },
          { x: centre - half, y: base },
        ],
        PRO_ARROW_CORNER_RADIUS,
        true
      );
    } else {
      const tip = this.height - PRO_ARROW_EDGE_MARGIN;
      const base = tip - PRO_ARROW_HEIGHT;
      graphics.roundShape(
        [
          { x: centre, y: tip },
          { x: centre + half, y: base },
          { x: centre - half, y: base },
        ],
        PRO_ARROW_CORNER_RADIUS,
        true
      );
    }
    graphics.fill({ color: this.theme.pro.accent, alpha: PRO_ARROW_ALPHA });
  }

  /**
   * WHETHER A SETTLED TAP LANDED ON THE SHOWN ARROW (spec §7, user addition 2026-08-27): inside
   * the edge band the glyph stands in (PRO_ARROW_HIT_WIDTH/HEIGHT), at the edge whose arrow is
   * actually up — the band at the OTHER edge stays ordinary cells, so the target only ever covers
   * a place where there is something to tap.
   *
   * Asked from handleStageUp's cell-tap branch and nowhere else: a drag, a hold or a
   * sheet-dismissing tap over the same pixels keeps its own meaning, exactly as they do over the
   * row-label strip.
   */
  private proArrowTapAt(canvasX: number, canvasY: number): boolean {
    const zone = this.proZone;
    if (!zone) return false;
    const direction = offscreenZoneDirection({
      axis: this.proAxis(),
      zone,
      rowHeight: this.proRowHeightPx(),
      cameraY: this.cameraY,
      notesRegionHeight: this.height,
    });
    if (!direction) return false;
    if (Math.abs(canvasX - this.width / 2) > PRO_ARROW_HIT_WIDTH / 2) return false;
    const y = canvasY - composerNotesRegionY(this.state.proView, this.timelineHeight);
    return direction === 'above'
      ? y >= 0 && y <= PRO_ARROW_HIT_HEIGHT
      : y >= this.height - PRO_ARROW_HIT_HEIGHT && y <= this.height;
  }

  /**
   * BRING THE ZONE TO THE MIDDLE OF THE REGION — what tapping the arrow does (spec §7, user
   * addition 2026-08-27): the locked framing's own centring (lockedCameraY), taken ONCE, without
   * touching the View Lock. The frame stays the user's afterwards: this is a navigation jump to
   * where the instrument is, not a re-lock, so the padlock button keeps its one meaning.
   *
   * The ease is syncProCamera's own tail restated - same duration, same `smoothScroll` gate - so
   * "the camera slides to the zone" feels identical whichever of the two asked for it. The zoom is
   * left alone too: the user chose that scale, and the centring is exact at any of them.
   */
  private centerProZoneCamera(): void {
    const zone = this.proZone;
    if (!zone) return;
    const target = lockedCameraY({
      axis: this.proAxis(),
      zone,
      rowHeight: this.proRowHeightPx(),
      notesRegionHeight: this.height,
    });
    this.cameraTarget = target;
    if (!this.state.smoothScroll || target === this.cameraY) {
      this.cameraEase = null;
      if (target !== this.cameraY) this.applyCameraY(target);
      return;
    }
    this.cameraEase = {
      from: this.cameraY,
      to: target,
      startMs: this.now(),
      durationMs: PRO_CAMERA_EASE_MS,
    };
    this.startMotionFrames();
  }

  /**
   * THE ROW BANDS, drawn by the column's OWN view and therefore between its background and its
   * notes - which is the draw order spec §6 asks for and the only place in the pooled scene that
   * sits between those two (a view's children are a fixed prefix, the bands, the tail Graphics and
   * the note sprites, and pixi draws them in array order). They also stay under the held notes'
   * tails, and over the selection overlay, as they did when they were the first shapes of that
   * Graphics.
   *
   * ONE KIND, stated per row rather than per note: the INERT ROWS INSIDE THE BAND - numbers between
   * the zone's two lines that map to no button (an instrument that skips a semitone, or one whose
   * table has a hole). They are part of the zone - framed and lit with it - and accept nothing,
   * which is the DAW black-key pattern. Out-of-zone rows need none of it: the overlay above covers
   * them wholesale.
   *
   * THERE WAS A SECOND KIND AND IT IS GONE (user, 2026-08-29): a faint alternation twelve rows at a
   * time, meant to make octave boundaries readable. What it actually produced was a seam ACROSS THE
   * MIDDLE OF THE ZONE - the band's edge fell wherever an octave boundary did, and because the inert
   * rows' own 0.2 swamped a 0.07 wash, the change showed only on the ADDABLE rows, so the rows a
   * user is aiming at were two different shades above and below an arbitrary line. Nothing was lost
   * with it: the inert pattern IS the octave landmark (the 2/3 black-key grouping is asymmetric, so
   * C is always findable), and the row-label strip prints a pitch name on every row besides. If
   * octave orientation is ever missed while the song plays - where the out-of-zone dim is dropped on
   * purpose, so the two regions differ only by the zone's edge lines - the cheap thing to add back
   * is a 1px line at each C, not a fill.
   *
   * PER COLUMN AND NOT ONCE FOR THE CANVAS, which also decides where the bands stop: they are drawn
   * exactly where the song's columns are, so the empty canvas beyond the last column stays empty
   * rather than being ruled to the edge.
   *
   * ONE MESH PER COLUMN, A QUAD PER INERT ROW ON SCREEN, rather than rects in the view's tail
   * Graphics (2026-12-13). pixi rebuilds the notes group's whole instruction set for any change to a
   * batchable Graphics (GraphicsPipe.validateRenderable) and triangulates its shapes again, and
   * nearly every column in this view has bands, so nearly every column entering the window, and
   * every camera move, rebuilt it. The mesh only has its vertices, its tile coordinates and its tint
   * rewritten, which pixi repacks into the batch it is in. And it is the same picture to the bit:
   * the quads are the Graphics' rects, corner for corner and in its triangle order, with the tile
   * coordinates its texture fill worked out, in its arithmetic, drawn by the same batch shader with
   * the same tile and tint (see ColumnView.paintBands); the screenshots of 2026-12-13 found no pixel
   * changed. A TilingSprite per band was tried first: its tile coordinates come out of a matrix
   * inversion, a rounding away from the fill's, and a few dozen pixels of a shot moved by one level.
   *
   * pixi's Canvas renderer, the last of the renderers this canvas falls back to, has no pipe for a
   * mesh, so there the bands are still the Graphics' rects, drawn first into the tail Graphics.
   *
   * WHICH ROWS is the same for every column of a paint (proRowBands); what a column adds is its
   * tint, its width and where the tile starts across it.
   */
  private paintProRowBands(
    view: ColumnView,
    index: number,
    sizes: { width: number; height: number },
    pro: ProPaintGeometry
  ): void {
    if (!this.proZone) {
      view.paintBands(null, 0, 0, 0);
      return;
    }
    const rows = this.proRowBands(pro, sizes.height);
    //the colour of THIS column's background (paintColumn's choice, made again from the same
    //inputs), so the row is a tone of the column it crosses
    const { tempoChanger } = this.state.columns[index];
    const limit = this.counterLimit();
    const { inertRows } = this.theme.pro;
    const color =
      tempoChanger === 0
        ? inertRows.standard[Number(index % (limit * 2) >= limit)]
        : inertRows.tempo[tempoChanger];
    //short of the column's edge line, which stays unbroken down the column
    const lineWidth = (index + 1) % 4 === 0 ? GRID_BAR_LINE_WIDTH : GRID_LINE_WIDTH;
    if (!this.bandsAsMeshes()) {
      for (let i = 0; i < rows.count; i++) {
        view.tails().rect(0, rows.tops[i], sizes.width - lineWidth, pro.rowHeight);
      }
      if (rows.count > 0)
        view.tails().fill(this.hatchFill(color, index * sizes.width, pro.cameraY));
      return;
    }
    //the tile laid in the SONG's coordinates, as hatchFill lays it: the column's left edge is
    //`index * width` into the song, and the tile starts that much modulo its size left of it
    view.paintBands(
      rows,
      color,
      sizes.width - lineWidth,
      (index * sizes.width) % GRID_HATCH_SPACING
    );
  }

  /**
   * Whether the row bands are band meshes: everywhere but on pixi's Canvas renderer, which has no
   * pipe for a mesh (see paintProRowBands).
   */
  private bandsAsMeshes(): boolean {
    return this.notesApp?.renderer.name !== 'canvas';
  }

  /**
   * The inert rows on screen at this paint's camera, worked out again only when the axis, the zone,
   * the row height, the camera or the region moved - see ProRowBands. A zone it has not seen yet
   * grows every view to the zone's whole count of inert rows first, which no camera or zoom can
   * exceed, so that a view never grows as its column enters.
   */
  private proRowBands(pro: ProPaintGeometry, regionHeight: number): ProRowBands {
    const bands = this.rowBands;
    const zone = this.proZone;
    const { axis, rowHeight, cameraY, topBleed } = pro;
    if (
      bands.axis === axis &&
      bands.zone === zone &&
      bands.rowHeight === rowHeight &&
      bands.cameraY === cameraY &&
      bands.regionHeight === regionHeight &&
      bands.topBleed === topBleed
    ) {
      return bands;
    }
    if (zone && zone !== bands.zone) this.ensureBandCapacity(inertRowCount(zone));
    bands.axis = axis;
    bands.zone = zone;
    bands.rowHeight = rowHeight;
    bands.cameraY = cameraY;
    bands.regionHeight = regionHeight;
    bands.topBleed = topBleed;
    let count = 0;
    if (zone) {
      const { first, last } = visibleRowRange({
        axis,
        rowHeight,
        cameraY,
        notesRegionHeight: regionHeight,
        topBleed,
      });
      for (let row = first; row <= last; row++) {
        const number = numberForRow(axis, row);
        if (number < zone.min || number > zone.max || isAddable(zone, number)) continue;
        bands.tops[count] = row * rowHeight - cameraY;
        count++;
      }
    }
    bands.count = count;
    bands.tileTop = cameraY % GRID_HATCH_SPACING;
    //never more than the zone's own count, which the line above the key grew every view to
    this.ensureBandCapacity(count);
    return bands;
  }

  /**
   * Makes every view of the pool hold as many note sprites as `grown` has just grown to, in this one
   * paint, parked on the note texture it grew its last on - see noteCapacity. A parked sprite is
   * drawn off the canvas, so the picture is the one the views drew growing one by one.
   */
  private ensureNoteCapacity(grown: ColumnView): void {
    const texture = grown.lastNoteTexture();
    if (texture === null) return;
    this.noteCapacity = grown.noteCapacity;
    this.noteGrowTexture = texture;
    const views = this.columnViews;
    for (let i = 0; i < views.length; i++) views[i].growNotes(this.noteCapacity, texture);
  }

  /**
   * Makes every view of the pool hold `count` tail sprites, in this one paint, as ensureNoteCapacity
   * does for note sprites: a view adding one is a change of the notes group's structure, which is
   * paid once for the pool rather than once for each view as a column with more tails reaches it.
   */
  private ensureTailCapacity(count: number): void {
    this.tailCapacity = count;
    const views = this.columnViews;
    for (let i = 0; i < views.length; i++) views[i].growTails(count);
  }

  /**
   * Makes every view of the pool hold `count` row bands, in this one paint: growing is adding
   * children, a change of the notes group's structure, so it is paid once for the whole pool rather
   * than once per column as each entered the window. Views the pool makes later are made with them.
   */
  private ensureBandCapacity(count: number): void {
    if (count <= this.bandCapacity || !this.bandsAsMeshes()) return;
    this.bandCapacity = count;
    const views = this.columnViews;
    for (let i = 0; i < views.length; i++) views[i].growBands(count);
  }

  /**
   * A fill that repeats the cache's hatch tile in `color`, or the plain colour when there is no tile
   * yet, for the row-label strip's inert rows. The tile is laid against the camera rather than the
   * Graphics' own origin: `x` and `y` are where that origin sits (its left edge, the camera's top), so
   * the diagonals move with the rows they mark. The columns' bands lay it the same way, as tile
   * offsets of their own (paintProRowBands).
   */
  private hatchFill(color: number, x: number, y: number) {
    const texture = this.cache?.cache.hatch;
    if (!texture) return { color, alpha: 1 };
    const matrix = new Matrix().translate(-(x % GRID_HATCH_SPACING), -(y % GRID_HATCH_SPACING));
    return { texture, color, alpha: 1, matrix, textureSpace: 'global' as const };
  }

  /**
   * THE ROW-LABEL STRIP (spec §2): every visible row's label, in the wording the composer keyboard
   * uses for the key that plays it, and a faint absolute pitch name for the rows that are no key.
   *
   * TWO SEPARATE COSTS, and only one of them is paid per camera frame. Setting a pixi Text's string
   * or style RASTERISES it, so the labels themselves are re-set only when something they depend on
   * moves - the visible row SET, the instrument, its Basepoint, the wording, the row height or the
   * theme, all of which are in `proStripKey`. Their POSITIONS are plain numbers and are written
   * every time, which is what lets the strip track a camera ease without re-rasterising anything.
   *
   * THE POOL IS INDEXED BY `row − first`, deliberately, and not by "the labels drawn so far": a row
   * whose centre has slid off the region's edge is HIDDEN rather than skipped, so the mapping from
   * pool slot to row does not shift as the camera moves and a stale label cannot end up beside the
   * wrong row.
   */
  private syncProStrip(): void {
    const TextClass = this.proTextClass;
    if (!TextClass) return;
    if (this.state.noteNameType === '1 2 3' && !this.jianpuFontRequested && document.fonts) {
      this.jianpuFontRequested = true;
      // Pixi rasterises Text once. Rebuild the labels after the bundled font loads, including when
      // the user switches to numbered notation after the renderer was created.
      void document.fonts
        .load('16px XVACLE', '1zx')
        .then((faces) => {
          if (this.destroyed || faces.length === 0) return;
          this.jianpuFontReady = true;
          this.proStripKey = '';
          this.draw();
        })
        .catch(() => {
          // Keep the readable Unicode labels if the font cannot load.
        });
    }
    const axis = this.proAxis();
    const rowHeight = this.proRowHeightPx();
    const { first, last } = visibleRowRange({
      axis,
      rowHeight,
      cameraY: this.cameraY,
      notesRegionHeight: this.height,
      topBleed: COLUMN_RULER_HEIGHT,
    });
    const { name, pitch } = this.proCurrentTrack(this.state);
    //the strip's own width, from the statement the tap dispatch and the side chevron's inset also
    //read - see proViewGeometry.proStripWidth
    const width = proStripWidth(rowHeight);
    const fontSize = Math.min(PRO_LABEL_FONT_MAX, rowHeight * PRO_LABEL_FONT_ROWS);
    const key = [
      first,
      last,
      name,
      pitch,
      this.state.noteNameType,
      rowHeight,
      this.theme.pro.stripText,
      this.theme.pro.stripBackground,
    ].join('|');
    const rebuild = key !== this.proStripKey;
    if (rebuild) this.proStripKey = key;
    //THE BACKING IS REDRAWN EVERY TIME and the LABELS are not, which is the split this method
    //exists to make: setting a pixi Text's string or style rasterises it, while these are rects the
    //GPU re-uploads for nothing. They have to be redrawn per camera move, because half of what they
    //draw is per ROW (see below) and rows slide continuously under a camera ease.
    this.proStripBackground.clear();
    //Continue the strip itself behind the translucent ruler, not only the row labels and inert-row
    //stripes below. The ruler is later in the scene, so these negative-y pixels remain underneath
    //it and cannot leak over its chrome.
    this.proStripBackground.rect(0, -COLUMN_RULER_HEIGHT, width, this.height + COLUMN_RULER_HEIGHT);
    this.proStripBackground.fill({
      color: this.theme.pro.stripBackground,
      alpha: PRO_STRIP_BACKGROUND_ALPHA,
    });
    //THE STRIP IS STRIPED LIKE THE CANVAS IS. A row that maps to no button is inert on the grid and
    //marked there (paintProRowBands' DAW black-key pattern); left uniform here, the strip was the
    //one place on the canvas where a key row and a row you cannot play looked alike - only the
    //label's own faintness told them apart, at 10px. Worked out the way the grid's inert rows are,
    //from the strip's own backing, so the two halves of a row read as one band.
    //
    //`isAddable` and not `numberToButton`: it is the zone's own Set, so this is a lookup per
    //visible row rather than a table walk, and it answers for the rows OUTSIDE the zone too - which
    //map to no button either, and which the canvas beside them dims wholesale.
    const zone = this.proZone;
    let striped = false;
    if (zone) {
      for (let row = first; row <= last; row++) {
        if (isAddable(zone, numberForRow(axis, row))) continue;
        this.proStripBackground.rect(0, row * rowHeight - this.cameraY, width, rowHeight);
        striped = true;
      }
    }
    if (striped) {
      this.proStripBackground.fill(this.hatchFill(this.theme.pro.stripInertRow, 0, this.cameraY));
    }
    //...and an edge, so the strip reads as a strip rather than as a column whose notes went
    //missing: its backing is a layer of the primary colour, which on most themes is close to what
    //the empty canvas beside it already is
    //(a grid line's colour, from the strip's backing)
    this.proStripBackground.rect(
      width - 1,
      -COLUMN_RULER_HEIGHT,
      1,
      this.height + COLUMN_RULER_HEIGHT
    );
    this.proStripBackground.fill({ color: this.theme.pro.stripEdge, alpha: 1 });
    const noteText = this.proNoteText(name, pitch);
    for (let row = first; row <= last; row++) {
      const number = numberForRow(axis, row);
      const slot = row - first;
      const label = this.proStripLabelAt(slot, TextClass);
      if (rebuild) {
        const resolved = proRowLabel(number, numberToButton(name, pitch, number), noteText);
        //A CONTROLLER BUTTON IS DRAWN AS ITS GLYPH, as on the keys (NoteLabel). Until its image has
        //decoded the text stands in, and the decode rebuilds the strip.
        const glyph = resolved.faint
          ? undefined
          : this.proGlyphs?.controllerGlyph(resolved.text, this.state.noteNameType);
        const glyphTexture = glyph ? this.proGlyphTexture(glyph) : null;
        this.proStripGlyphShown[slot] = glyphTexture !== null;
        if (glyph && glyphTexture) {
          const sprite = this.proStripGlyphAt(slot);
          sprite.texture = glyphTexture;
          const square = fontSize * PRO_GLYPH_SIDE * inkScale(glyph.ink);
          sprite.width = glyph.ink[0] * square;
          sprite.height = glyph.ink[1] * square;
          sprite.tint = this.theme.pro.stripText;
        }
        label.text = noteLabelForDisplay(
          resolved.text,
          this.jianpuFontReady ? this.state.noteNameType : 'Note name'
        );
        const jianpu =
          this.state.noteNameType === '1 2 3' && this.jianpuFontReady && !resolved.faint;
        label.style.fontSize = resolved.faint ? fontSize * PRO_FAINT_LABEL_SCALE : fontSize;
        label.style.fontFamily = jianpu
          ? 'XVACLE, Arial, Helvetica, sans-serif'
          : 'Arial, Helvetica, sans-serif';
        //x-Vacle's @font-face size-adjust (120%, App.css) enlarges it on the canvas too, so no
        //size multiplier here; the line box is one enlarged em, as in the DOM labels
        label.style.lineHeight = jianpu ? fontSize * 1.2 : 0;
        label.style.fill = this.theme.pro.stripText;
        label.alpha = resolved.faint ? PRO_FAINT_LABEL_ALPHA : 1;
      }
      const centre = (row + 0.5) * rowHeight - this.cameraY;
      //CENTRED IN THE STRIP, both ways (the anchor below is what makes this the label's middle and
      //not its left edge). A left-aligned label sat against the strip's padding, so a one-character
      //key label ("Q") and a four-character pitch name ("C♯4") started at the same x and ended
      //nowhere near each other - a ragged right edge down a column of rows that are otherwise
      //identical. The strip's width is what the labels are measured against, so centring is the
      //only alignment that does not depend on which wording the user picked.
      label.x = width / 2;
      label.y = centre;
      //A row whose LABEL no longer touches the visible surface keeps its slot and stops being drawn
      //(see the pool rule in this method's block). At the top that surface includes the translucent
      //ruler, so the label remains until its bottom clears the ruler's top. The bottom has no such
      //overlay and keeps the existing full-fit rule.
      const inView =
        centre + fontSize / 2 > -COLUMN_RULER_HEIGHT && centre + fontSize / 2 <= this.height;
      const glyphShown = this.proStripGlyphShown[slot] === true;
      label.visible = inView && !glyphShown;
      const sprite = this.proStripGlyphs[slot];
      if (sprite) {
        sprite.x = width / 2;
        sprite.y = centre;
        sprite.visible = inView && glyphShown;
      }
    }
    const painted = Math.max(0, last - first + 1);
    for (let i = painted; i < this.proStripPainted; i++) {
      this.proStripLabels[i].visible = false;
      const sprite = this.proStripGlyphs[i];
      if (sprite) sprite.visible = false;
    }
    this.proStripPainted = painted;
  }

  /**
   * Show or hide the zone's framing, the offscreen-note arrows, the row-label strip and the Column
   * Ruler's band together - the columns' own gate, which all of them exist to frame or to scale.
   * Writes in the Compressed View too, where none of these objects is on the stage: a `visible` on
   * an unparented Graphics reaches no renderer.
   *
   * THE RULER BELONGS IN HERE (spec §7): a recording blanks the notes stage, and a scale marked in
   * the timestamps of columns nobody can see is a scale for nothing - so the band goes with the
   * columns it scales, exactly as the zone's framing and the row-label strip do. `draw()` passes the
   * same `Boolean(cacheData) && !isRecordingAudio` gate the columns take, and update()'s recording
   * branch passes false directly.
   *
   * WHAT DOES NOT MOVE IS THE MINI-TIMELINE, which is hidden by a recording too - a rule that
   * predates the ruler and is written in update()'s own branch, not here. Spec §7 reads "the
   * mini-timeline stays up, unchanged"; only the second half of that is true of this code, and the
   * ruler is not the change that would make the first half true. It is stated because it is the
   * kind of sentence that looks like a bug report later: the strip's own gate is deliberately
   * untouched by this phase.
   */
  private setProLayersVisible(visible: boolean): void {
    this.proZoneGraphics.visible = visible;
    this.proArrowsGraphics.visible = visible;
    this.proStripContainer.visible = visible;
    this.columnRulerStrip.visible = visible;
    if (!visible) {
      this.rulerHoverX = null;
      this.columnRulerHoverFlag.visible = false;
    }
  }

  /** One pooled label, grown on demand and never shrunk - the strip holds at most a screen of rows. */
  private proStripLabelAt(index: number, TextClass: typeof Text): Text {
    const existing = this.proStripLabels[index];
    if (existing) return existing;
    const label = new TextClass({
      text: '',
      style: { fontFamily: 'Arial, Helvetica, sans-serif', fontSize: 12, fill: 0xffffff },
    });
    //anchored at its own middle in BOTH axes, so a label sits on its row's centre line whatever the
    //row height is and on the strip's own centre line whatever the wording is (see syncProStrip)
    label.anchor.set(0.5, 0.5);
    label.eventMode = 'none';
    this.proStripLabels.push(label);
    this.proStripContainer.addChild(label);
    return label;
  }

  /** The glyph sprite of one strip slot, made the first time the slot needs one (proStripGlyphs). */
  private proStripGlyphAt(slot: number): Sprite {
    const existing = this.proStripGlyphs[slot];
    if (existing) return existing;
    const sprite = new Sprite();
    //anchored at its middle, as the slot's text is (proStripLabelAt)
    sprite.anchor.set(0.5, 0.5);
    sprite.eventMode = 'none';
    this.proStripGlyphs[slot] = sprite;
    this.proStripContainer.addChild(sprite);
    return sprite;
  }

  /**
   * A controller glyph's texture: NoteLabel's white SVG of it, decoded and drawn to a canvas once,
   * mipmapped so the strip's small sizes stay smooth, and tinted by each sprite to the theme's ink.
   * Null while the image decodes; the decode then rebuilds the strip, as the x-Vacle font's load
   * does (syncProStrip). A glyph whose image fails keeps its text.
   */
  private proGlyphTexture(glyph: ControllerGlyph): Texture | null {
    const known = this.proGlyphTextures.get(glyph);
    if (known !== undefined) return known;
    const glyphs = this.proGlyphs;
    if (!glyphs) return null;
    this.proGlyphTextures.set(glyph, null);
    const image = new Image();
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
      glyphs.controllerGlyphSvg(glyph, PRO_GLYPH_RASTER_PX)
    )}`;
    void image
      .decode()
      .then(() => {
        if (this.destroyed) return;
        const canvas = document.createElement('canvas');
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        canvas.getContext('2d')?.drawImage(image, 0, 0);
        const { CanvasSource, Texture } = glyphs.pixi;
        const source = new CanvasSource({ resource: canvas, autoGenerateMipmaps: true });
        this.proGlyphTextures.set(glyph, new Texture({ source }));
        this.proStripKey = '';
        this.draw();
      })
      .catch(() => {
        // Keep the text label if the image cannot decode.
      });
    return null;
  }

  /**
   * THE KEYBOARD'S OWN LABEL FUNCTION for one instrument at one Basepoint - `Instrument.getNoteText`,
   * the very call ComposerKeyboard makes for the key it draws, so the strip cannot spell a keybind
   * or a note name differently from the key beneath it.
   *
   * The Instrument is built for its labels alone and never `load()`ed, so no audio buffer is fetched
   * for one; instances are cached by name because that is all the labels depend on besides the two
   * arguments. What this does NOT do is subscribe to anything: a keybind edit under a live composer
   * moves the labels on the next repaint rather than at once, which is the same channel the note
   * textures' theme colours are on.
   */
  private proNoteText(instrumentName: string, pitch: Pitch): (button: number) => string {
    const InstrumentClass = this.proInstrumentClass;
    if (!InstrumentClass) return () => '';
    let instrument = this.proLabelInstruments.get(instrumentName);
    if (!instrument) {
      instrument = new InstrumentClass(
        instrumentName as ConstructorParameters<typeof Instrument>[0]
      );
      this.proLabelInstruments.set(instrumentName, instrument);
    }
    const resolved = instrument;
    return (button: number) => resolved.getNoteText(button, this.state.noteNameType, pitch);
  }

  // ── the Column Ruler (CONTEXT.md: Column Ruler, Ruler Scrub; spec 2026-08-27 §5) ──────────────
  //
  // EVERY METHOD BELOW IS REACHED ONLY WITH `state.proView` SET - the two that are called from
  // shared paths (syncColumnRuler from applyScrollPosition, drawColumnRulerFlags from the
  // resize/theme path) test it themselves rather than making their callers do it, which is what
  // keeps the Compressed View's paths free of a ruler branch entirely.
  //
  // WHAT IS DRAWN LIVES HERE AND WHAT IS PRESSED DOES NOT (spec §5 against §6). The band's input -
  // testRulerHitarea and the three handleRuler* handlers - sits beside the mini-timeline's own,
  // among the other pointer routing, because the questions it has to answer are that
  // neighbourhood's: which surface a point reaches, which pointer owns a gesture, what a release
  // settles. The one seam between the two halves is columnRulerFlagX below, which is where the
  // flag stops being the playhead's and starts being the finger's.

  /**
   * The band's own container: the scrolling half first, so the FIXED cursor flag draws over the
   * ticks and the timestamps it stands among rather than under them.
   *
   * TWO LAYERS AND NOT ONE, which is the same split the canvas itself is built on: the ticks and
   * the readings live in COLUMN space and travel with `notesColumnsContainer.x`, while the cursor
   * lives at a fixed x on the canvas and the columns pass under it (see PLAYHEAD_WIDTH's block for
   * the coordinate system this mirrors). Written this way, a scroll frame moves two numbers -
   * `columnRulerContent.x` and the cursor's - and touches nothing else on the band.
   *
   * THE BAND AS A WHOLE IS THE TARGET, and everything inside it is inert: `eventMode: 'static'`
   * plus a hitArea on the strip, `interactiveChildren = false` so pixi never descends past it, and
   * `'none'` on all three marks. That is notesColumnsContainer's own arrangement, and it is what
   * makes "every column on the band is pressable" true of the EMPTY parts of it too - a press
   * between two ticks, or on the 25% of the band that is blank at scroll position 0, resolves
   * through the same columnAtCanvasX as a press on a tick. Were the marks targets, the answer would
   * depend on whether a finger happened to land on a 1px tick or on a reading's glyph.
   *
   * The three listeners are registered on the STRIP for the same reason: they are the band's, not a
   * mark's, and the strip is the one node whose local space is the band's own (its x is 0, its y is
   * composerColumnRulerY), so `contains` is handed exactly the coordinates spec §6 states the hit
   * area in - see testRulerHitarea.
   */
  private initColumnRuler(): void {
    this.columnRulerStrip.eventMode = 'static';
    this.columnRulerStrip.interactiveChildren = false;
    this.columnRulerStrip.hitArea = this.testRulerHitarea;
    this.columnRulerStrip.on('pointerdown', this.handleRulerDown);
    this.columnRulerStrip.on('pointerup', this.handleRulerUp);
    this.columnRulerStrip.on('pointermove', this.handleRulerSlide);
    this.columnRulerStrip.on('pointerover', this.handleRulerHover);
    this.columnRulerStrip.on('pointerout', this.handleRulerOut);
    this.columnRulerContent.eventMode = 'none';
    this.columnRulerSelection.eventMode = 'none';
    this.columnRulerSelection.visible = false;
    //ColumnView.paintSelection's alpha for the selected (not tools-selected) overlay
    this.columnRulerSelection.alpha = 0.8;
    this.columnRulerTicks.eventMode = 'none';
    this.columnRulerHoverFlag.eventMode = 'none';
    this.columnRulerHoverFlag.visible = false;
    this.columnRulerHoverFlag.alpha = COLUMN_RULER_FLAG_HOVER_ALPHA;
    this.columnRulerFlag.eventMode = 'none';
    this.columnRulerFlag.visible = false;
    this.columnRulerFlag.alpha = PLAYHEAD_ALPHA;
    this.columnRulerContent.addChild(this.columnRulerSelection);
    this.columnRulerContent.addChild(this.columnRulerTicks);
    this.columnRulerBreakpoints.eventMode = 'none';
    this.columnRulerStrip.addChild(this.columnRulerContent);
    this.columnRulerStrip.addChild(this.columnRulerHoverFlag);
    this.columnRulerStrip.addChild(this.columnRulerFlag);
    this.columnRulerStrip.addChild(this.columnRulerBreakpoints);
    this.notesApp?.stage.addChild(this.columnRulerStrip);
    this.drawColumnRulerFlags();
  }

  /**
   * THE CANVAS X OF A COLUMN'S LEFT EDGE - containerX()'s own expression solved for a column, which
   * is the edge the playhead stands on. The one arithmetic both flags and the playhead's offset are
   * written from.
   */
  private columnRulerColumnX(column: number): number {
    return this.playheadX() + (column - this.scrollPosition) * this.columnSize.width;
  }

  /**
   * WHERE THE PLAYHEAD STANDS, in canvas x - and it is the ONLY thing about the playhead that moves.
   *
   * `playheadX()` at rest: the anchor the coordinate system hangs off, and the answer for every
   * gesture in this class but one. A RULER SCRUB is the exception (CONTEXT.md: Ruler Scrub, Playhead)
   * - it holds the canvas still and carries the selection under the finger, so the mark that means
   * "the column you are on" has to go with it. Two states, in the order they occur:
   *
   *  - WHILE THE BAND OWNS A POINTER, the scrub's own column, taken from `rulerPointer` rather than
   *    from `state.selected` so the mark does not wait for a Svelte round-trip. That is also what
   *    carries the edge creep for free: the creep publishes its crossings through the same record.
   *  - WHILE THE RELEASE SETTLES (`rulerSettling`), `state.selected` - so the playhead RIDES THE EASE
   *    home instead of snapping to the anchor and marking whatever slides under it. The two
   *    expressions agree exactly at the ease's last frame, where `scrollPosition === selected` makes
   *    this `playheadX()`, so the mark never jumps at either end of the gesture.
   *
   * A HOVER IS NOT ONE OF THEM. Pointing at the band moves nothing; the ghost is a separate mark at
   * columnRulerHoverX, and it is what tells the user a press WOULD bring the playhead here.
   */
  private columnRulerFlagX(): number {
    const scrubbed = this.rulerPointer?.column;
    if (scrubbed !== undefined) return this.columnRulerColumnX(scrubbed);
    if (this.rulerSettling) return this.columnRulerColumnX(this.state.selected);
    return this.playheadX();
  }

  /**
   * WHERE THE HOVER GHOST STANDS - the column under a desktop mouse resting on the band, or null
   * when there is none (touch, a pointer that has left, or a scrub, which owns the real flag and
   * needs no preview of itself).
   *
   * RE-RESOLVED FROM THE STORED X rather than remembered as a column, which matters when playback or
   * an ease moves columns beneath a stationary mouse: the ghost stays under the pointer instead of
   * following the column that happened to be there when it arrived.
   */
  private columnRulerHoverX(): number | null {
    if (this.rulerPointer || this.rulerHoverX === null) return null;
    return this.columnRulerColumnX(this.rulerColumnAt(this.rulerHoverX));
  }

  /**
   * THE FLAG'S SHAPE, drawn once into EACH of the two Graphics at their own origin so that moving
   * either costs an `x` write rather than a geometry rebuild - see the columnRulerFlag field, and
   * viewportGraphics for the same trade on the mini-timeline.
   *
   * A ROUNDED-TOP RECTANGLE FILLING THE BAND: `COLUMN_RULER_FLAG_HALF_WIDTH` either side of the
   * column's left edge, from the band's top down to the notes region's, with the top two corners
   * rounded and the bottom two square - the bottom edge is a seam and not an end, because the
   * playhead's own arrowhead continues from it. Filled in `theme.playhead` rather than in a second
   * read of `accent`, so recolouring the playhead recolours its flag with it.
   *
   * TWICE, AND NOT ONE CONTEXT SHARED BY TWO Graphics: the duplication is two roundRects on a path
   * that runs at init, on a resize and on a theme change, and a shared GraphicsContext would make
   * either object's future `clear()` silently empty the other.
   *
   * GEOMETRY IS ALWAYS OPAQUE and the difference between the two is `alpha`, written once at init
   * (PLAYHEAD_ALPHA / COLUMN_RULER_FLAG_HOVER_ALPHA) and never per frame.
   *
   * Called from init() and from recalculateCacheAndSizes, which are exactly drawPlayhead's own
   * non-transport callers: the shape is a function of the band's height (fixed) and the theme, so
   * the theme path is the only thing that can invalidate it. It does NOT move on a resize - the
   * band's height is a constant on both platforms - but the theme reaches this class through that
   * same debounced rebuild, so that is where it is redrawn.
   */
  private drawColumnRulerFlags(): void {
    if (!this.state.proView) return;
    const half = COLUMN_RULER_FLAG_HALF_WIDTH;
    const radius = COLUMN_RULER_FLAG_CORNER_RADIUS;
    const foot = COLUMN_RULER_HEIGHT;
    for (const graphics of [this.columnRulerFlag, this.columnRulerHoverFlag]) {
      graphics.clear();
      //ONE CLOSED SUBPATH AND NOT `roundRect` PLUS A SQUARING `rect`, which is what this looked like
      //first: pixi rounds all four corners, and pixi's batcher multiplies the object's alpha into
      //each primitive's own vertices rather than compositing the Graphics as a group - so two
      //overlapping primitives blend TWICE where they meet. At the hover ghost's 0.5 that seam prints
      //at 0.75, a bright band across the flag's foot. Traced by hand, there is one region and one
      //blend. Corners: quadratic curves off the corner points. The PLAYHEAD'S flag keeps its bottom
      //two square because that edge is a SEAM - the playhead's arrowhead continues out of it. The
      //HOVER GHOST has no arrowhead under it, so its bottom is rounded too (user, 2026-12-10).
      const roundFoot = graphics === this.columnRulerHoverFlag;
      graphics.moveTo(-half, roundFoot ? foot - radius : foot);
      graphics.lineTo(-half, radius);
      graphics.quadraticCurveTo(-half, 0, -half + radius, 0);
      graphics.lineTo(half - radius, 0);
      graphics.quadraticCurveTo(half, 0, half, radius);
      if (roundFoot) {
        graphics.lineTo(half, foot - radius);
        graphics.quadraticCurveTo(half, foot, half - radius, foot);
        graphics.lineTo(-half + radius, foot);
        graphics.quadraticCurveTo(-half, foot, -half, foot - radius);
      } else {
        graphics.lineTo(half, foot);
      }
      graphics.closePath();
      graphics.fill({ color: this.theme.playhead, alpha: 1 });
    }
    //the selected column's continuation takes its colour from the theme too, so it is redrawn on
    //the same path
    this.drawColumnRulerSelection();
  }

  /**
   * The selected column's continuation into the band (columnRulerSelection), one column wide at the
   * width it is drawn at: called from drawColumnRulerFlags (init and the theme path) and by
   * syncColumnRuler when the column width has moved since.
   */
  private drawColumnRulerSelection(): void {
    const width = this.columnSize.width;
    this.columnRulerSelectionWidth = width;
    this.columnRulerSelection.clear();
    this.columnRulerSelection
      .rect(0, 0, width, COLUMN_RULER_HEIGHT)
      .fill({ color: this.theme.selectedColumn, alpha: 1 });
  }

  /**
   * columnRulerLabelStep for this column width and bar length, REMEMBERED against the two: the
   * ladder is asked on every frame that moves the Pro View's canvas (syncColumnRuler), its argument
   * is an object, and its answer moves only with a resize or a beat-marks change.
   */
  private columnRulerLabelStepFor(columnWidth: number, barLength: number): number {
    const remembered = this.labelStepFor;
    if (remembered.columnWidth !== columnWidth || remembered.barLength !== barLength) {
      remembered.columnWidth = columnWidth;
      remembered.barLength = barLength;
      remembered.labelStep = columnRulerLabelStep({ columnWidth, barLength });
    }
    return remembered.labelStep;
  }

  /**
   * THE BAND, BROUGHT INTO AGREEMENT WITH THE SCROLL - applyScrollPosition's Column Ruler half, and
   * called from the three seams the notes region is painted from: the frame path
   * (applyScrollPosition), the full repaint (drawNotesStage's pro branch), and the tempo flip
   * (syncColumnRulerTempo, which is the one caller that reads the answer below).
   *
   * @returns whether the marks were actually REFILLED, i.e. whether the gate opened. Two of the
   * three callers ignore it - they are already inside a paint that ends in a render - and the third
   * is nothing but this answer: a tempo edit repaints nothing else in this class, so it has to know
   * whether it owes the canvas a render.
   *
   * TWO NUMBERS PER CALL AND EVERYTHING ELSE BEHIND A GATE, which is spec §5's "never per frame" in
   * one method:
   *  - the scrolling content takes `notesColumnsContainer.x` - THE FIELD, read back, rather than a
   *    second call to containerX(). The two agree today (both of that container's writers assign
   *    containerX()), and reading the field is what makes them agree by construction instead: there
   *    is one offset, the notes have it, and the ruler is told what it is. That is the whole of "a
   *    tick and its column are always at one x", and it is also why nothing here has to reproduce
   *    the empty leading quarter at scroll position 0 - the offset already puts column 0's tick at
   *    `playheadX`, and the band is simply unmarked to the left of it because no column is there;
   *  - the FLAGS and the playhead's offset take columnRulerFlagX()/columnRulerHoverX(), which are
   *    the one seam a Ruler Scrub moves - see syncPlayheadOffset for why the playhead's line is
   *    moved from here at all rather than from a paint of its own.
   * Everything below is gated on columnRulerKey: a scroll that stays inside one column, a playback
   * tick, a camera ease, a note edit outside the labelled set - none of them changes a tick's
   * position or a reading's string, and none of them may rasterise a Text.
   *
   * THE LADDER IS EVALUATED PER CALL and is two comparisons deep (columnRuler.columnRulerLabelStep
   * steps while `labelStep * columnWidth < MIN_LABEL_SPACING_PX`, and at desktop widths the first
   * test already passes). `counterLimit()` is handed to it as `barLength` rather than `beatMarks`
   * being re-derived: columnRulerBarLength is a MIRROR of that method, and the mirror exists so the
   * pure module can be tested without pixi, not so this class can take the long way round to its
   * own answer.
   *
   * THE ms ACCESSOR IS THE ONE RULE HERE THAT IS NOT ARITHMETIC. It reads columnMsPrefix(), this
   * class' own cumulative grid, which accumulates `msPerBeat * changer` left to right in the same
   * order ComposedSong.#msPrefix does and is therefore bit-identical to it by construction. That is
   * what makes `Math.round(prefix[i])` the SAME NUMBER as `ComposedSong.columnsDurationMs(0, i)`:
   * that method is `roundTime(prefix[i]) - roundTime(prefix[0])` over the same grid, `prefix[0]` is
   * 0, and `roundTime` is `Math.round`. Which is the exact ms the transport commits column `i` at.
   * The ROUNDING IS PER ENDPOINT and never of a difference - that is the whole of ADR-0008. NEVER
   * Utilities.calculateSongLength: it accumulates unrounded and is a second implementation, so a
   * ruler marked from it drifts against the playhead standing on the column it labels - 43ms by
   * column 236 at bpm 110, which test/columnRuler.test.ts pins. The `song-info` readout at the
   * window's bottom prints the same grid for the selected column, so this is a correctness check a
   * user can see.
   */
  private syncColumnRuler(): boolean {
    if (!this.state.proView) {
      //the offset is the playhead's and not the band's, so leaving the Pro View has to put it back
      //rather than leave the Compressed View's mark standing wherever a scrub left this one
      this.playheadGraphics.x = 0;
      return false;
    }
    this.columnRulerContent.x = this.notesColumnsContainer.x;
    this.columnRulerBreakpoints.x = this.notesColumnsContainer.x;
    const flagX = this.columnRulerFlagX();
    //THE FLAG IS THE MARK IN SNAP MODE. `playheadIsVisible` is false with smooth scrolling off, so
    //the bar and its arrowheads are not drawn there at all; the band would then give a scrub no
    //feedback whatsoever, on the one surface the finger is actually touching. So it is shown
    //whenever the playhead is - and, beyond that, for as long as a scrub owns the band.
    this.columnRulerFlag.visible =
      !this.state.isRecordingAudio && (this.state.smoothScroll || this.rulerPointer !== null);
    this.columnRulerFlag.x = flagX;
    const hoverX = this.columnRulerHoverX();
    this.columnRulerHoverFlag.visible = hoverX !== null;
    if (hoverX !== null) this.columnRulerHoverFlag.x = hoverX;
    //the selected column's overlay, carried up through the band: in column space like the ticks,
    //so it rides `columnRulerContent.x` and only moves itself when the painted overlay does
    const overlayColumn = this.paintedOverlayColumn;
    const marksOverlay = overlayColumn !== null && overlayColumn !== NO_OVERLAY_COLUMN;
    this.columnRulerSelection.visible = marksOverlay;
    if (marksOverlay) {
      if (this.columnSize.width !== this.columnRulerSelectionWidth) this.drawColumnRulerSelection();
      this.columnRulerSelection.x = overlayColumn * this.columnSize.width;
    }
    //...AND THE BAR AND ARROWHEADS FOLLOW IT, as an offset from the anchor they were DRAWN at. One
    //property write; redrawing them at a new centre would rebuild the GraphicsContext on every
    //column a scrub crosses, which is the cost drawPlayhead's whole caller list exists to avoid.
    this.playheadGraphics.x = flagX - this.playheadX();
    //the labels need pixi's Text, which this class takes by dynamic import on the pro branch alone
    //(see proTextClass). Before it lands there is nothing to print; the ticks wait with it rather
    //than being drawn into a band whose readings are still missing.
    const TextClass = this.proTextClass;
    if (!TextClass) return false;
    const columnWidth = this.columnSize.width;
    const { first, last } = this.visibleColumnRange();
    const labelStep = this.columnRulerLabelStepFor(columnWidth, this.counterLimit());
    const { columns, structureVersion, bpm, breakpoints } = this.state;
    const ink = this.theme.pro.stripText;
    const breakpointInk = this.paintBreakpointColor;
    const previous = this.columnRulerKey;
    const unmoved =
      previous !== null &&
      previous.labelStep === labelStep &&
      previous.columnWidth === columnWidth &&
      previous.columns === columns &&
      previous.structureVersion === structureVersion &&
      previous.bpm === bpm &&
      previous.ink === ink &&
      previous.breakpoints === breakpoints &&
      previous.breakpointInk === breakpointInk &&
      previous.height === this.height;
    if (unmoved && previous.first === first && previous.last === last) return false;
    //THE WINDOW MOVED, AND THE MARKS MAY NOT HAVE. The ticks are on the multiples of the base step
    //in the window and the readings on the multiples of the label step, which are multiples of the
    //base step too (the ladder's rule), so the ticks' first and last column decide both sets. The
    //breakpoint marks are the song's breakpoints in the window, which is every one of them between
    //the first and the last there, so those two decide that set. A window that moved by a column
    //carrying none of them draws exactly the ops the band already holds, and is not redrawn: each
    //redraw of these Graphics rebuilds the stage group's instructions, and a refill writes the
    //readings, so a frame crossing a column used to pay both twice per column crossed and now pays
    //them only when a tick, a reading or a breakpoint comes or goes.
    const base = COLUMN_RULER_BASE_LABEL_STEP;
    const tickFirst = Math.ceil(first / base) * base;
    const tickLast = Math.floor(last / base) * base;
    let flagFirst = -1;
    let flagLast = -1;
    for (let index = first; index <= last; index++) {
      if (breakpoints.includes(index) || isFixedBreakpoint(index, columns.length)) {
        if (flagFirst === -1) flagFirst = index;
        flagLast = index;
      }
    }
    if (
      unmoved &&
      previous.tickFirst === tickFirst &&
      previous.tickLast === tickLast &&
      previous.flagFirst === flagFirst &&
      previous.flagLast === flagLast
    ) {
      previous.first = first;
      previous.last = last;
      return false;
    }
    this.columnRulerKey = {
      first,
      last,
      tickFirst,
      tickLast,
      flagFirst,
      flagLast,
      labelStep,
      columnWidth,
      columns,
      structureVersion,
      bpm,
      ink,
      breakpoints,
      breakpointInk,
      height: this.height,
    };
    this.drawColumnRulerTicks(first, last, labelStep, columnWidth, ink);
    this.drawBreakpointFlags(first, last, columnWidth);
    const prefix = this.columnMsPrefix();
    const lastPrefix = prefix.length - 1;
    const labels = columnRulerLabels({
      first,
      last,
      labelStep,
      //clamped exactly as columnDurationMs clamps the same prefix: `last` is already bounded by the
      //song (visibleColumnRange clamps it to columns.length - 1), so this is a statement that the
      //grid is only ever read inside itself and not a case that arises
      columnStartMs: (index) => Math.round(prefix[clamp(index, 0, lastPrefix)]),
    });
    //THE STYLE IS REWRITTEN ONLY WHEN THE INK MOVED, and the string and the position on every
    //refill. pixi guards `text` against a no-op write itself (AbstractText's setter returns early
    //on an unchanged string), but a TextStyle write invalidates unconditionally - so the one input
    //that changes without the label set changing gets the one test it needs.
    const restyle = !previous || previous.ink !== ink;
    //...AND EVERY SLOT THE LAST REFILL DID NOT PAINT, whose fill is whatever ink it was last SHOWN
    //in rather than the current one. A theme edit reaches only the readings on screen when it
    //lands - the loop below stops at `labels.length` - so a slot hidden across the flip and
    //revealed by a later widening would print the previous theme's ink, which across a light/dark
    //flip is white on white. syncProStrip has no such case because its restyle is gated on the
    //WHOLE key (`first`/`last` included), so any growth of its painted count restyles by
    //construction; this pool is indexed by position in the label array, which leaves the COUNT as
    //the thing to compare. The added term costs a TextStyle write only on slots that already
    //existed but were hidden - a brand-new slot is built with the current ink (columnRulerLabelAt).
    const previouslyPainted = this.columnRulerLabelsPainted;
    for (let i = 0; i < labels.length; i++) {
      const label = this.columnRulerLabelAt(i, TextClass);
      label.text = labels[i].text;
      if (restyle || i >= previouslyPainted) label.style.fill = ink;
      //Left-anchored beside its tick and above the breakpoint flags.
      label.x = labels[i].index * columnWidth + COLUMN_RULER_LABEL_GUTTER_PX;
      label.y = COLUMN_RULER_LABEL_Y;
      label.visible = true;
    }
    //a reading that has left the window keeps its slot and stops being drawn, the row-label strip's
    //rule: the pool grows to the widest band this canvas has ever shown and is never shrunk
    for (let i = labels.length; i < this.columnRulerLabelsPainted; i++) {
      this.columnRulerLabelPool[i].visible = false;
    }
    this.columnRulerLabelsPainted = labels.length;
    return true;
  }

  /**
   * A TEMPO EDIT REACHES THE BAND, and it is the one input to the readings that nothing else in
   * this class would notice - syncPlayheadVariant's shape, on the flip and not on the frame.
   *
   * `bpm` changes no column's pixels, moves no `version` counter, is not in
   * needsUnconditionalRepaint (see its closing paragraph, which puts `bpm` with `isPlaying` as a
   * thing that changes the SCHEDULE rather than a column's appearance), and does not move
   * `structureVersion` - ComposedSong writes it outside `#bumpStructure` precisely because it has no
   * graph edit behind it. So a bpm edit on a stopped composer reaches update()'s closing `return`
   * having repainted nothing at all, which was exactly right until the ruler existed and is exactly
   * wrong now: every timestamp on the band is a function of the tempo, and the ruler would go on
   * printing the previous one until something unrelated happened to move the drawn window.
   *
   * The other seven fields of columnRulerKey each already have a path: the window and the column
   * width move only with a scroll or a resize, both of which sync; `beatMarks` and the `columns`
   * identity are in needsUnconditionalRepaint; `structureVersion` takes the narrowed repaint; the
   * ink arrives through recalculateCacheAndSizes. This closes the eighth.
   *
   * IT ASKS FOR ITS OWN RENDER for the reason syncPlayheadVariant does: nothing else in the update
   * is guaranteed to, and a tempo the band only shows once the user next scrolls is not a tempo edit
   * they can see. Which is also why THE BAND'S OWN KEY IS THE DECIDER and not the `previous`
   * comparison above it - that comparison is a cheap pre-filter for the thousands of updates that
   * carry an unchanged tempo, and it cannot answer the FIRST update, where `previousUpdate` is null
   * and the bpm may still differ from the one the constructor's state was built with. So the
   * fallthrough asks syncColumnRuler, which consults the key it holds and reports whether it
   * actually refilled; a first update carrying the tempo the band was already drawn at costs the
   * ladder and a comparison, and no render at all.
   *
   * PLACED BEFORE syncScrollSchedule in update(), which keeps `scrollPosition` and the notes
   * container's offset consistent with each other while this runs. An update that moves the tempo
   * AND the selection therefore refills twice - once here for the old window, once from
   * applyScrollPosition for the new one - which is correct both times and is the rarest pair of
   * changes the composer can deliver in one update.
   */
  private syncColumnRulerTempo(
    previous: ComposerRendererState | null,
    next: ComposerRendererState
  ): void {
    if (!next.proView || next.isRecordingAudio) return;
    if (previous && previous.bpm === next.bpm) return;
    //the grid is three of columnRulerKey's own fields, so re-running the sync IS the notice - and it
    //is the same call the frame path makes, so there is no second way for the band to be filled
    if (!this.syncColumnRuler()) return;
    this.requestRender();
  }

  /**
   * THE TICKS (spec §4): a MINOR tick every COLUMN_RULER_BASE_LABEL_STEP columns, a MAJOR tick at
   * each labelled column, and nothing at all on the columns in between - see
   * COLUMN_RULER_TICK_WIDTH's block for why there is no per-column tick.
   *
   * TWO PASSES AND TWO FILLS over one Graphics, which is this class' own idiom for a layer drawn in
   * two weights (drawProZone's dim and its edge lines, the row-label strip's backing and its inert
   * stripes): each pass queues its rects and fills them together, and a pass that queued nothing
   * fills nothing rather than issuing an empty draw.
   *
   * The two loops are INDEPENDENT rather than one loop with a branch, and the minor pass excludes
   * the labelled columns rather than the major pass excluding the minor grid. `isColumnRulerLabel`
   * is the definition of "carries a reading" - the ladder guarantees every step is a multiple of
   * the base, so the label set is a subset of the minor grid today; stating each pass against its
   * own predicate is what keeps that a property of the ladder rather than an assumption here.
   *
   * BOUNDED BY THE DRAWN WINDOW, which visibleColumnRange has already clamped to the song - so the
   * band past the last column is unmarked, exactly as the canvas past the last column is empty, and
   * the ruler never runs a scale over music that does not exist (paintProRowBands makes the same
   * choice about the row bands, for the same reason).
   */
  private drawColumnRulerTicks(
    first: number,
    last: number,
    labelStep: number,
    columnWidth: number,
    ink: number
  ): void {
    const graphics = this.columnRulerTicks;
    graphics.clear();
    let minor = false;
    for (let index = first; index <= last; index++) {
      if (index % COLUMN_RULER_BASE_LABEL_STEP !== 0) continue;
      if (isColumnRulerLabel(index, labelStep)) continue;
      graphics.rect(
        index * columnWidth,
        COLUMN_RULER_HEIGHT - COLUMN_RULER_MINOR_TICK_HEIGHT,
        COLUMN_RULER_TICK_WIDTH,
        COLUMN_RULER_MINOR_TICK_HEIGHT
      );
      minor = true;
    }
    if (minor) graphics.fill({ color: ink, alpha: COLUMN_RULER_MINOR_TICK_ALPHA });
    let major = false;
    for (let index = first; index <= last; index++) {
      if (!isColumnRulerLabel(index, labelStep)) continue;
      graphics.rect(
        index * columnWidth,
        COLUMN_RULER_HEIGHT - COLUMN_RULER_MAJOR_TICK_HEIGHT,
        COLUMN_RULER_TICK_WIDTH,
        COLUMN_RULER_MAJOR_TICK_HEIGHT
      );
      major = true;
    }
    if (major) graphics.fill({ color: ink, alpha: COLUMN_RULER_MAJOR_TICK_ALPHA });
  }

  /**
   * Every visible breakpoint's pennant and dashed pole, in band-local coordinates: the pole runs
   * from the pennant's foot to the notes region's, which is a band's height below its own top.
   * Two fills, pennants first: the pole is translucent and starts where the pennant ends, so the
   * two never overlap and blend twice (see drawPlayhead's note on pixi's batcher).
   */
  private drawBreakpointFlags(first: number, last: number, columnWidth: number): void {
    const graphics = this.columnRulerBreakpoints;
    graphics.clear();
    const { breakpoints, columns } = this.state;
    const marked: number[] = [];
    for (let index = first; index <= last; index++) {
      if (breakpoints.includes(index) || isFixedBreakpoint(index, columns.length)) {
        marked.push(index);
      }
    }
    if (!marked.length) return;
    const width = Math.min(columnWidth, Math.max(columnWidth / 2, BREAKPOINT_FLAG_MIN_WIDTH));
    const stem = Math.min(2, width / 3);
    const top = BREAKPOINT_FLAG_TOP;
    const bottom = top + BREAKPOINT_FLAG_HEIGHT;
    const end = COLUMN_RULER_HEIGHT + this.height;
    for (const index of marked) {
      const x = index * columnWidth;
      graphics.poly([
        x,
        top,
        x + width,
        top,
        x + width * 0.75,
        top + BREAKPOINT_FLAG_HEIGHT / 2,
        x + width,
        bottom,
        x,
        bottom,
      ]);
    }
    graphics.fill({ color: this.paintBreakpointColor, alpha: 1 });
    for (const index of marked) {
      const x = index * columnWidth;
      for (let y = bottom; y < end; y += BREAKPOINT_GUIDE_PERIOD) {
        graphics.rect(x, y, stem, Math.min(BREAKPOINT_GUIDE_DASH, end - y));
      }
    }
    graphics.fill({ color: this.paintBreakpointColor, alpha: BREAKPOINT_GUIDE_ALPHA });
  }

  /**
   * One pooled timestamp, grown on demand and never shrunk - proStripLabelAt's counterpart, and the
   * band holds at most a canvas of readings (~14 at the widest shipped `columnsPerCanvas`).
   *
   * The font size and the alpha are written HERE and never in the refill, because neither is a
   * function of anything that moves: COLUMN_RULER_LABEL_FONT_PX is the constant
   * MIN_LABEL_SPACING_PX is derived from, and the alpha is chrome's. Only `fill` follows the theme,
   * and syncColumnRuler writes that on the one key that can change it.
   */
  private columnRulerLabelAt(index: number, TextClass: typeof Text): Text {
    const existing = this.columnRulerLabelPool[index];
    if (existing) return existing;
    const label = new TextClass({
      text: '',
      style: {
        fontFamily: 'Arial, Helvetica, sans-serif',
        fontSize: COLUMN_RULER_LABEL_FONT_PX,
        fill: this.theme.pro.stripText,
      },
    });
    //LEFT edge, vertical middle: the reading names its tick's position and is printed beside it, so
    //its left edge is the anchored end - see COLUMN_RULER_LABEL_GUTTER_PX
    label.anchor.set(0, 0.5);
    label.alpha = COLUMN_RULER_LABEL_ALPHA;
    label.eventMode = 'none';
    this.columnRulerLabelPool.push(label);
    this.columnRulerContent.addChild(label);
    return label;
  }

  /**
   * Attaches the clip that keeps the viewport outline inside the strip. The outline intentionally
   * overflows at the first and last half-canvas of a song; without this clip it would draw through
   * the gaps around the timeline buttons.
   *
   * ADDED TO THE STRIP AFTER the outline, so it neither renders (a mask is `includeInBuild = false`
   * while it is one) nor changes what draws over what. What it DOES change is hit testing on
   * viewportGraphics, which pixi prunes against a container's mask: that container has no hitArea
   * and its only interactive sibling sets `interactiveChildren = false`, so it was never a pointer
   * target to begin with.
   */
  private initViewportClip(): void {
    this.timelineStrip.addChild(this.viewportClip);
    this.viewportGraphics.mask = this.viewportClip;
    this.syncViewportClip();
  }

  /**
   * The clip's shape, which is the strip's own: exactly what drawTimelineStage gives the background.
   *
   * GATED ON THE SIZE HAVING MOVED. Only a resize or a theme change can change it, and rebuilding a
   * GraphicsContext per draw() would both dirty geometry no frame needs and put a `clear()` inside
   * the window test/composerRenderer.test.ts counts Graphics clears in to decide which columns a
   * repaint touched.
   */
  private syncViewportClip(): void {
    const width = this.stripWidth();
    if (width === this.clipWidth && this.timelineHeight === this.clipHeight) return;
    this.clipWidth = width;
    this.clipHeight = this.timelineHeight;
    this.viewportClip.clear();
    this.viewportClip.rect(0, 0, width, this.timelineHeight);
    //a mask is read as coverage rather than as colour, so the fill's own colour never reaches a pixel
    this.viewportClip.fill({ color: 0xffffff });
  }

  /** TIMELINE_INSET_LEFT at the live root font size - the DOM buttons it clears are rem-sized. */
  private timelineInsetLeft(): number {
    return TIMELINE_INSET_LEFT * this.remScale;
  }

  /** TIMELINE_INSET_RIGHT at the live root font size - see timelineInsetLeft. */
  private timelineInsetRight(): number {
    return TIMELINE_INSET_RIGHT * this.remScale;
  }

  /**
   * THE STRIP'S DRAWN WIDTH: the canvas less the two ends the DOM buttons stand on (see
   * TIMELINE_INSET_LEFT). Every timeline value that means "across the whole song" divides by this;
   * every value that means "what the canvas is showing" still divides by `this.width`.
   *
   * FLOORED AT 1 because it is a divisor. The insets come to a fixed 121.6px whatever the canvas is,
   * and computeCanvasSize can in principle land below that in preview at an extreme viewport
   * (`body * 0.85 - 45`, then times 0.8) - the floor turns a non-finite scroll position into a
   * degenerate but finite one rather than propagating NaN into `selected`.
   */
  private stripWidth(): number {
    return Math.max(1, this.width - this.timelineInsetLeft() - this.timelineInsetRight());
  }

  private syncTimelineMinimapSpriteSize(): void {
    if (!this.timelineMinimapSprite) return;
    this.timelineMinimapSprite.width = this.stripWidth();
    this.timelineMinimapSprite.height = this.timelineHeight;
  }

  /** One song column's width ON THE STRIP - the one statement timelineViewport() and draw() share. */
  private timelineColumnWidth(): number {
    return this.stripWidth() / Math.max(1, this.state.columns.length);
  }

  /**
   * A pointer's x in the STRIP'S own space. `FederatedPointerEvent.globalX` is CANVAS space
   * (node_modules/pixi.js/lib/events/FederatedMouseEvent.mjs), and the container transform pixi
   * inverts for `hitArea.contains` has no reach over it - so the two handlers that read `globalX`
   * convert here rather than relying on positionTimelineStrip's offset.
   */
  private stripX(canvasX: number): number {
    return canvasX - this.timelineInsetLeft();
  }

  /**
   * WHERE THE PLAYHEAD STANDS AS A FRACTION of a width - the one statement of the per-view anchor,
   * because two things must agree on it exactly: the playhead's own x on the canvas (playheadX
   * below) and the mark inside the timeline's viewport rectangle, which is that same playhead seen
   * through the timeline's linear canvas->strip map and therefore sits at the same fraction of the
   * viewport's width. Written once so the mark cannot stay at the middle when a view moves the
   * playhead - which is exactly the bug this refactor removed.
   */
  private playheadXFraction(): number {
    return this.state.proView ? PLAYHEAD_X_FRACTION.pro : PLAYHEAD_X_FRACTION.compressed;
  }

  /**
   * The playhead's x, and with it the anchor of every column position - see PLAYHEAD_COLOR. A
   * QUARTER of the way across in the Pro View and the middle in the Compressed one, which is the
   * only thing either view changes about the coordinate system (see PLAYHEAD_X_FRACTION).
   */
  private playheadX(): number {
    return this.width * this.playheadXFraction();
  }

  /** The notes container's offset that puts `scrollPosition` under the playhead. */
  private containerX(): number {
    return this.playheadX() - this.scrollPosition * this.columnSize.width;
  }

  /**
   * WHETHER THE MARK IS ON SCREEN, whichever of the two it currently is - this asks nothing about
   * the variant, and `isPlaying` reaches the playhead through playheadVariant alone.
   *
   * `smoothScroll` is the mode gate R1 states; `isRecordingAudio` is
   * there because the playhead is a SIBLING of notesColumnsContainer rather than a child of it, so
   * drawNotesStage hiding the columns for a recording has no reach over it - without this the
   * recording shows an empty background with a red line standing still in the middle of it, still
   * because applyScrollPosition returns before touching anything while that flag is set.
   */
  private playheadIsVisible(state: ComposerRendererState): boolean {
    return state.smoothScroll && !state.isRecordingAudio;
  }

  /**
   * WHICH MARK THIS STATE ASKS FOR: the view's row of COMPOSER_PLAYHEAD_CONFIG, then the transport
   * state's cell of that row. Read from the table the way playheadX() reads its fraction from
   * PLAYHEAD_X_FRACTION - nothing here decides anything, and in particular nothing branches on
   * `isPlaying` by itself, so a table saying "the Pro View is the line in both states" produces no
   * redraw when the transport moves rather than producing one that draws the same shape again.
   */
  private playheadVariant(state: ComposerRendererState): ComposerPlayheadVariant {
    const view = COMPOSER_PLAYHEAD_CONFIG.variant[state.proView ? 'pro' : 'compressed'];
    return view[state.isPlaying ? 'playing' : 'standby'];
  }

  /**
   * THE TRANSPORT SWAP, on the flip and not on the frame.
   *
   * drawPlayhead clears and refills a GraphicsContext, which is a geometry rebuild - the same cost
   * the `visible` toggle beside it exists to avoid paying per click. So it must not run once per
   * update, and an update lands on every playback tick: drawnPlayheadVariant is what makes this a
   * no-op for the whole of playback and for every update that did not move the transport, in both
   * views.
   *
   * IT ASKS FOR ITS OWN RENDER when the mark is on screen, because nothing else in the update is
   * guaranteed to. The graphics is a sibling of the columns rather than a child, so a play press
   * that finds the scroll position already where the transport wants it reaches update()'s resting
   * tail and returns without asking, and a swap the user only sees when something else next moves
   * the canvas is not a swap on the flip. When the playhead is hidden - snap mode, or a recording -
   * there is nothing to show yet, and whatever makes it visible again asks then.
   */
  private syncPlayheadVariant(state: ComposerRendererState): void {
    if (this.playheadVariant(state) === this.drawnPlayheadVariant) return;
    this.drawPlayhead();
    if (this.playheadIsVisible(state)) this.requestRender();
  }

  /**
   * The bar and its two arrowheads, in TWO fills of ONE colour: the bar at PLAYHEAD_ALPHA first,
   * then both arrowheads over it, opaque. Filling all three together is what this looked like at
   * first and it cannot be done - see the fills themselves - so the pairing that has to be held
   * here is the COLOUR, which is read once into a local and used for both.
   *
   * Each arrowhead is a triangle whose apex points INWARDS along the bar - the top one down, the
   * bottom one up - with its base flush against the canvas edge, so nothing is drawn outside the
   * canvas and neither arrow needs clipping. Both are centred on the same x the bar is, which is
   * what makes the whole mark read as one object rather than three.
   *
   * The rectangle is the other half of the same method rather than a method of its own, so the two
   * marks cannot drift apart in colour, alpha or centre - and so that recording which one is on
   * screen is one write in one place (see drawnPlayheadVariant).
   */
  private drawPlayhead(): void {
    const centre = this.playheadX();
    const bottom = this.height;
    this.playheadGraphics.clear();
    const variant = this.playheadVariant(this.state);
    this.drawnPlayheadVariant = variant;
    if (variant === 'rectangle') {
      const strokeWidth = PLAYHEAD_WIDTH;
      const halfStroke = strokeWidth / 2;
      const radius = COMPOSER_PLAYHEAD_CONFIG.borderRadius ?? 4;
      //ON THE GRID LINES, not on the column's box: each column draws its edge line inside its own
      //right edge (ComposerCache.drawColumn), so the boundaries the eye sees are centred half a line
      //left of the column's box edges - and that is where this frame's strokes are centred, which
      //also puts its middle on the note icons' (centred in the cell the line leaves)
      this.playheadGraphics.roundRect(
        centre - GRID_LINE_WIDTH / 2,
        halfStroke,
        this.columnSize.width,
        bottom - strokeWidth,
        radius
      );
      this.playheadGraphics.stroke({
        width: strokeWidth,
        color: this.theme.playhead,
        alpha: PLAYHEAD_ALPHA,
      });
    } else {
      const color = this.theme.playhead;
      this.playheadGraphics.rect(centre - PLAYHEAD_WIDTH / 2, 0, PLAYHEAD_WIDTH, bottom);
      this.playheadGraphics.fill({ color, alpha: PLAYHEAD_ALPHA });
      //TWO FILLS, BAR FIRST AND ARROWHEADS OPAQUE - do not merge them back into one call. Pixi's
      //batcher triangulates each queued primitive on its own and bakes the fill's alpha into that
      //primitive's vertices rather than compositing the Graphics as a group, so shapes filled
      //TOGETHER still blend twice where they overlap: at 0.9 each, the bar's 3px column printed
      //through the arrowheads at 0.99 against their 0.9 wings, a stripe that reads as the line
      //being drawn ON TOP of its own triangles. A later fill is a later batch, and opaque the
      //triangles cover that overlap outright instead of tinting it. drawColumnRulerFlags records
      //the same trap at the ruler flag's foot - and that flag keeps its translucency, which it
      //carries on the OBJECT (initColumnRuler), not from anything written here.
      this.playheadGraphics.poly([
        centre - PLAYHEAD_ARROW_HALF_WIDTH,
        0,
        centre + PLAYHEAD_ARROW_HALF_WIDTH,
        0,
        centre,
        PLAYHEAD_ARROW_LENGTH,
      ]);
      this.playheadGraphics.poly([
        centre - PLAYHEAD_ARROW_HALF_WIDTH,
        bottom,
        centre + PLAYHEAD_ARROW_HALF_WIDTH,
        bottom,
        centre,
        bottom - PLAYHEAD_ARROW_LENGTH,
      ]);
      //The two triangles never meet, so they are safe to share a fill with each other.
      this.playheadGraphics.fill({ color, alpha: 1 });
    }
  }

  /**
   * THE RESIZE PATH: the window's `resize` listener, and the one call the outside makes into it.
   *
   * PUBLIC BECAUSE THE FRAME CAN MOVE WITHOUT THE WINDOW DOING SO. /theme's preview lays this
   * composer out in a card, and the Pro View's canvas is sized against that card
   * (computeCanvasSize's `frameHeight`) - so when the measurement lands, or changes, there is no
   * window event for this to arrive on and ComposerCanvas.svelte calls it directly. Its own 50ms
   * debounce is what makes that safe to call from an effect: the state object carrying the new
   * height is written by the update() beside it, long before this reads it.
   */
  public recalculateCacheAndSizes = () => {
    if (this.contextLost || this.replacingLostRenderer || this.destroyed) return;
    if (this.cacheRecalculateDebounce) clearTimeout(this.cacheRecalculateDebounce);
    this.cacheRecalculateDebounce = setTimeout(this.rebuildCacheAndSizes, 50);
  };

  /**
   * THE REBUILD ITSELF, which the debounce above runs, and showing the page runs when one came due
   * while it was hidden (handleVisibilityChange).
   *
   * NO GPU WORK WHILE THE PAGE IS HIDDEN. Android can take the GPU away from a backgrounded tab
   * (and Chrome restores a lost context while the tab is still hidden), and a program compiled in
   * the moment between the GPU going and Blink marking the context lost fails to link with empty
   * logs: pixi logs "Could not initialize shader." and then throws reading its empty uniforms.
   * Every generateTexture here compiles the batch shader again after a restore, so a rebuild that
   * comes due while hidden only records that it is owed, and the page being shown runs it, once,
   * against whatever size and theme hold by then. Nothing is lost by waiting: nothing is seen, and
   * the frames wait for the page to be shown too (FrameLoop).
   */
  private rebuildCacheAndSizes = () => {
    if (!this.notesApp || this.contextLost || this.replacingLostRenderer || this.destroyed) return;
    if (this.pageHidden) {
      this.cacheRebuildOwed = true;
      return;
    }
    this.cacheRebuildOwed = false;
    const { width, height, columnWidth } = this.computeCanvasSize();
    const oldCache = this.cache;
    // BEFORE the resize, which is what canvasHeight() reads: it is stated against `this.height`,
    // so resizing first would size the canvas to the PREVIOUS frame's notes region and leave the
    // strip drawn over the columns until the next resize caught up.
    this.width = width;
    this.height = height;
    this.columnSize = { width: columnWidth, height };
    this.notesApp.renderer.resize(width, this.canvasHeight());
    //...and the two regions are placed against that new height: the strip sits under the notes
    //region (over it in the Pro View), and the notes region under the strip's band there
    this.positionNotesRegion();
    this.positionTimelineStrip();
    this.positionColumnRuler();
    //...and the camera is re-taken WITHOUT an ease: the row height is derived from the notes
    //region, so a resize (or a theme rebuild, which comes through here too) restates the axis
    //under it, and sliding from a camera measured in the old rows would be a slide from nowhere.
    //The locked view is at its target anyway, so this moves nothing a user can see; an unlocked
    //one keeps the pan it is holding, re-clamped to the travel the new row height gives the axis.
    if (this.state.proView) this.syncProCamera(this.state, 'rebuild');
    const breakpointColor = composerBreakpointMarkerColor();
    this.cache = this.generateCache(
      columnWidth,
      height,
      isMobile() ? 2 : 4,
      this.timelineHeight,
      breakpointColor
    );
    //...and the one it replaces bakes nothing more and answers nothing more, through the 500ms it
    //is kept below (ComposerCache.retire)
    oldCache?.retire();
    // EVERY input to a pooled view changed here: the column geometry AND every texture it holds
    // (the old cache's textures are destroyed 500ms below, so a surviving pool would end up
    // pointing at destroyed GPU resources). Nothing in the state diff can see any of this - theme
    // and resize have no props channel - so the pool's views are dropped outright rather than
    // parked for reuse, the pool is sized for the new window (windowCapacity), and draw() below
    // repaints from nothing.
    this.dropColumnPool();
    this.columnSlots.reserve(this.windowCapacity());
    // ...and the accent the pool paints tails in moves here, with the repaint below, rather than
    // when handleThemeChange replaced this.theme - see the field.
    this.paintTailAccent = this.theme.tailAccent;
    //The cache received this exact Color instance above; its notes-canvas marker and the timeline
    //line therefore change to the same colour in the same repaint.
    this.paintBreakpointColor = breakpointColor.rgbNumber();
    //either mark spans the notes region's height and is placed from its horizontal centre (the
    //rectangle is a column wide from there, so it takes the column width too), so every input
    //drawPlayhead reads just moved
    this.drawPlayhead();
    //...and the Column Ruler's flag, which is the same mark one band higher: its SHAPE survives a
    //resize (the band is a constant height on both platforms) and not a theme edit, and the theme
    //reaches this class through this very rebuild. Where it STANDS is syncColumnRuler's, and the
    //draw() below is what re-runs that with the new width.
    this.drawColumnRulerFlags();
    this.notifyGeometry();
    // draw() rebuilds and explicitly repaints the static scenes after cache regeneration.
    this.draw();
    // The new cache holds no note picture: the draw above baked the ones the drawn columns need,
    // and the rest of the song's are baked from idle time (syncNotePrefill sees the new cache).
    this.syncNotePrefill();
    // Theme and dimensions both affect the raster. Keep the old sprite through the repaint and
    // replace it later from idle time (or defer the job outright while playback is active).
    this.invalidateTimelineMinimap();
    // QUIRK: destroying the previous cache is delayed 500ms after the new one is created -
    // destroying it immediately causes visible texture glitches (found empirically; root
    // cause not identified).
    setTimeout(() => {
      oldCache?.destroy();
    }, 500);
  };

  /**
   * The textures every column view draws from. The Pro View asks for the SAME set at a different
   * CELL SIZE - its rows are `proRowHeight`, not the Song Grid's - and for no horizontal rules,
   * since its axis has none of the game's three note groups (see ComposerCacheProps). Both are
   * inputs rather than a branch inside the cache: a mode flip remounts this renderer, so a cache
   * instance already belongs to exactly one view.
   *
   * THE PRO CELL HEIGHT MOVES WITH THE WINDOW AND THE USER'S ZOOM, and with nothing else since
   * spec §4's 2026-08-27 revision (the row height is the game's canonical fit, so an instrument
   * swap re-bakes nothing) - both still land here through the same debounced rebuild, the only
   * path that re-bakes these textures. `proRowHeightPx()` and not the `height` parameter alone,
   * so the cell is the row the scene is being painted at; the caller writes `this.height` first.
   */
  private generateCache(
    columnWidth: number,
    height: number,
    margin: number,
    timelineHeight: number,
    breakpointColor: ColorInstance
  ): ComposerCache | null {
    const grid = composerGrid();
    const colors = { l: grid.light, d: grid.dark };
    if (!this.notesApp) return null;
    return new ComposerCache({
      width: columnWidth,
      height,
      margin,
      timelineHeight,
      noteHeight: this.state.proView ? this.proRowHeightPx() : undefined,
      columnLines: this.state.proView ? [] : undefined,
      app: this.notesApp,
      colors: {
        accent: breakpointColor,
        mainLayer: ThemeProvider.get('composer_main_layer'),
        secondLayer: ThemeProvider.get('composer_secondary_layer'),
        //the theme's own readable-text answer for the layer colour the off-scale hint is drawn
        //over, so the glyph flips with the theme instead of this file guessing at contrast
        accidental: ThemeProvider.getTextColorFromBackground(
          ThemeProvider.get('composer_main_layer')
        ),
        bars: [
          { color: colors.l.rgb().rgbNumber() }, //lighter
          { color: colors.d.rgb().rgbNumber() }, //darker
          { color: ThemeProvider.get('composer_accent').rgb().rgbNumber() }, //current
          { color: ThemeProvider.get('composer_accent').negate().rgb().rgbNumber() }, //selected
        ],
        grid,
        //the theme's Track Palette (ADR-0031), read with the theme it comes from: a theme change
        //reaches this class only through this rebuild, which makes the palette again with it
        trackPalette: currentTrackPalette(),
      },
      canBake: this.canBakeNotePictures,
    });
  }

  /**
   * Whether the cache may bake a note picture now: never while the page is hidden or the context is
   * lost or being replaced, for the reason rebuildCacheAndSizes gives (a generateTexture then fails
   * to compile and throws), and never for a renderer that is gone.
   */
  private canBakeNotePictures = (): boolean =>
    !this.destroyed && !this.contextLost && !this.replacingLostRenderer && !this.pageHidden;

  /**
   * Mark the static note bitmap stale and start a latest-state build when transport is stopped.
   * The old sprite is deliberately left attached until installTimelineMinimap swaps it atomically.
   */
  private invalidateTimelineMinimap(): void {
    this.timelineMinimapPending = true;
    this.cancelTimelineMinimapBuild();
    this.timelineMinimapInputKey = {
      columns: this.state.columns,
      structureVersion: this.state.structureVersion,
      instruments: this.state.instruments,
      songPitch: this.state.songPitch,
      currentLayer: this.state.currentLayer,
      width: this.stripWidth(),
      height: this.timelineHeight,
      currentColor: this.theme.minimap.current,
      visibleColor: this.theme.minimap.visible,
    };
    const app = this.notesApp;
    if (!app || this.state.isPlaying) return;

    const graphics = new Graphics();
    const builder = new ComposerTimelineMinimapBuilder(
      {
        columns: this.state.columns,
        instruments: this.state.instruments,
        songPitch: this.state.songPitch,
        currentLayer: this.state.currentLayer,
        width: this.stripWidth(),
        height: this.timelineHeight,
        palette: this.theme.minimap,
        showSustainTails: COMPOSER_TIMELINE_MINIMAP_CONFIG.showSustainTails,
      },
      {
        rect: (x, y, width, height, style) => {
          graphics.rect(x, y, width, height).fill(style);
        },
      }
    );
    const generation = this.timelineMinimapGeneration;
    this.timelineMinimapBuild = { generation, graphics, builder, readyToInstall: false };
    this.scheduleTimelineMinimapSlice(generation);
  }

  /** Pause/cancel obsolete work. A future job always receives a different generation token. */
  private cancelTimelineMinimapBuild(): void {
    this.timelineMinimapGeneration++;
    this.timelineMinimapParked = false;
    const scheduled = this.timelineMinimapSchedule;
    if (scheduled?.kind === 'idle' && typeof window.cancelIdleCallback === 'function') {
      window.cancelIdleCallback(scheduled.id);
    } else if (scheduled?.kind === 'timeout') {
      window.clearTimeout(scheduled.id);
    }
    this.timelineMinimapSchedule = null;
    this.timelineMinimapBuild?.graphics.destroy(true);
    this.timelineMinimapBuild = null;
  }

  private scheduleTimelineMinimapSlice(generation: number): void {
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(
        (deadline) => this.runTimelineMinimapSlice(generation, deadline),
        { timeout: 250 }
      );
      this.timelineMinimapSchedule = { kind: 'idle', id };
      return;
    }
    const id = window.setTimeout(() => {
      const started = performance.now();
      this.runTimelineMinimapSlice(generation, {
        timeRemaining: () =>
          Math.max(
            0,
            COMPOSER_TIMELINE_MINIMAP_CONFIG.sliceBudgetMs - (performance.now() - started)
          ),
      });
    }, COMPOSER_TIMELINE_MINIMAP_CONFIG.fallbackDelayMs);
    this.timelineMinimapSchedule = { kind: 'timeout', id };
  }

  private runTimelineMinimapSlice(generation: number, deadline: MinimapIdleDeadline): void {
    this.timelineMinimapSchedule = null;
    const build = this.timelineMinimapBuild;
    if (!build || build.generation !== generation || generation !== this.timelineMinimapGeneration)
      return;
    if (this.state.isPlaying) {
      this.timelineMinimapPending = true;
      this.cancelTimelineMinimapBuild();
      return;
    }
    // A hidden page keeps running idle callbacks, and the install is a generateTexture: GPU work
    // that must wait for the page to be shown (see rebuildCacheAndSizes). The slices before it only
    // build geometry, and wait as well, since nothing hidden needs the result sooner. The job keeps
    // its progress and handleVisibilityChange queues its next slice.
    if (this.pageHidden) {
      this.timelineMinimapParked = true;
      return;
    }
    // A drag, wheel settle or Coast owns responsiveness just as strongly as playback. Idle work is
    // simply re-queued; no progress is lost and the old completed sprite remains visible.
    if (this.motion.kind !== 'resting') {
      this.scheduleTimelineMinimapSlice(generation);
      return;
    }

    // Texture generation gets an idle callback of its own instead of sharing the last geometry
    // slice. The upload is tiny (the strip is only ~32-36px tall), but yielding here keeps the two
    // kinds of work from combining into one avoidable long task.
    if (build.readyToInstall) {
      this.installTimelineMinimap(build);
      return;
    }

    const started = performance.now();
    let columnsDrawn = 0;
    let complete: boolean;
    do {
      complete = build.builder.drawNextColumn();
      columnsDrawn++;
      if (complete) break;
    } while (
      columnsDrawn < COMPOSER_TIMELINE_MINIMAP_CONFIG.maxColumnsPerIdleSlice &&
      performance.now() - started < COMPOSER_TIMELINE_MINIMAP_CONFIG.sliceBudgetMs &&
      deadline.timeRemaining() > 1
    );

    if (!complete) {
      this.scheduleTimelineMinimapSlice(generation);
      return;
    }
    build.readyToInstall = true;
    this.scheduleTimelineMinimapSlice(generation);
  }

  private installTimelineMinimap(build: TimelineMinimapBuild) {
    const app = this.notesApp;
    if (
      !app ||
      this.contextLost ||
      this.state.isPlaying ||
      this.timelineMinimapBuild !== build ||
      build.generation !== this.timelineMinimapGeneration
    ) {
      this.timelineMinimapPending = true;
      this.cancelTimelineMinimapBuild();
      return;
    }

    const texture = app.renderer.generateTexture({
      target: build.graphics,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
      frame: new Rectangle(0, 0, this.stripWidth(), this.timelineHeight),
      textureSourceOptions: { scaleMode: 'linear' },
    });
    build.graphics.destroy(true);
    this.timelineMinimapBuild = null;

    const sprite = new Sprite(texture);
    sprite.eventMode = 'none';
    const previousSprite = this.timelineMinimapSprite;
    previousSprite?.parent?.removeChild(previousSprite);
    previousSprite?.destroy();
    this.timelineMinimapTexture?.destroy(true);
    this.timelineMinimapSprite = sprite;
    this.timelineMinimapTexture = texture;
    this.syncTimelineMinimapSpriteSize();
    this.timelineBackground?.addChild(sprite);
    this.timelineMinimapPending = false;
    // Completion happens while stopped/resting, outside the normal update path. One render, asked
    // for here and made in the next frame, makes the atomic texture swap visible: the sprite is
    // swapped in now and the old one is already out of the scene before its texture is destroyed
    // above, so that frame can only show the new one. Playback never pays this render or its
    // generation.
    this.requestRender();
  }

  private syncTimelineMinimapState(next: ComposerRendererState): void {
    const wasPlaying = this.timelineMinimapWasPlaying;
    this.timelineMinimapWasPlaying = next.isPlaying;
    const key = this.timelineMinimapInputKey;
    const invalidated =
      key === null ||
      key.columns !== next.columns ||
      key.structureVersion !== next.structureVersion ||
      key.instruments !== next.instruments ||
      key.songPitch !== next.songPitch ||
      key.currentLayer !== next.currentLayer ||
      key.width !== this.stripWidth() ||
      key.height !== this.timelineHeight ||
      key.currentColor !== this.theme.minimap.current ||
      key.visibleColor !== this.theme.minimap.visible;

    if (next.isPlaying || next.isRecordingAudio) {
      if (invalidated || this.timelineMinimapBuild) this.timelineMinimapPending = true;
      if (this.timelineMinimapBuild || this.timelineMinimapSchedule)
        this.cancelTimelineMinimapBuild();
      return;
    }
    if (invalidated || (wasPlaying && this.timelineMinimapPending)) {
      this.invalidateTimelineMinimap();
    }
  }

  private destroyTimelineMinimap(): void {
    this.cancelTimelineMinimapBuild();
    this.timelineMinimapSprite?.parent?.removeChild(this.timelineMinimapSprite);
    this.timelineMinimapSprite?.destroy();
    this.timelineMinimapTexture?.destroy(true);
    this.timelineMinimapSprite = null;
    this.timelineMinimapTexture = null;
    this.timelineMinimapPending = false;
    this.timelineMinimapInputKey = null;
  }

  /**
   * THE IDLE PREFILL OF CELL PICTURES (ADR-0031), started again where what it depends on moved.
   *
   * Cell pictures are baked the first time a cell needs one (ComposerCache.notePicture). THE SCREEN
   * FIRST is the paint itself: painting the drawn columns asks the cache for every cell, and the
   * cache bakes what it lacks then and there. THE REST OF THE SONG is this: a walk over every
   * column, from idle time, that works out the pictures each would be painted with and bakes the
   * ones the cache does not hold, a few at a time, so that a column entering the canvas later finds
   * its picture ready rather than baking it in the frame it enters.
   *
   * Which pictures a song needs depends on the cache (a new one holds none: a resize, a theme
   * change and, in the Pro View, a zoom all make one), on which track is current (its own mark
   * gives way to the block), on the roster (each track's colour, icon and visibility; `instruments`
   * is replaced, never edited in place, see needsUnconditionalRepaint) and on the Basepoint (which
   * notes strand, and so which pictures carry a hint). A change of any of them starts a walk from
   * nothing. A change of the song's notes starts the walk again from where the canvas stands,
   * keeping what it knows: the columns whose version has not moved are passed over at the cost of a
   * lookup, and the pictures already queued stay queued. Nothing else touches a prefill that runs.
   *
   * Called at the head of every update, after a cache rebuild has painted the window, and from
   * nowhere else.
   */
  private syncNotePrefill(): void {
    const cache = this.cache;
    if (cache === null || this.destroyed) {
      this.cancelNotePrefill();
      this.notePrefill = null;
      return;
    }
    const state = this.state;
    const prefill = this.notePrefill;
    if (
      prefill === null ||
      prefill.cache !== cache ||
      prefill.currentLayer !== state.currentLayer ||
      prefill.instruments !== state.instruments ||
      prefill.songPitch !== state.songPitch
    ) {
      this.notePrefill = {
        cache,
        currentLayer: state.currentLayer,
        instruments: state.instruments,
        songPitch: state.songPitch,
        columns: state.columns,
        structureVersion: state.structureVersion,
        walked: new WeakMap<NoteColumn, number>(),
        queue: [],
        next: 0,
        queued: new Set<number>(),
        start: this.notePrefillStart(),
        visited: 0,
      };
    } else if (
      prefill.columns !== state.columns ||
      prefill.structureVersion !== state.structureVersion
    ) {
      prefill.columns = state.columns;
      prefill.structureVersion = state.structureVersion;
      prefill.start = this.notePrefillStart();
      prefill.visited = 0;
    } else {
      return;
    }
    this.cancelNotePrefill();
    //no GPU work against a lost context: the rebuild its restore makes starts the prefill again
    if (this.contextLost || this.replacingLostRenderer) return;
    this.scheduleNotePrefillSlice(
      this.notePrefillGeneration,
      COMPOSER_NOTE_PREFILL_CONFIG.fallbackDelayMs
    );
  }

  /**
   * WHERE A WALK BEGINS: the column the canvas stands on, so that the columns about to enter it,
   * the ones playback and a drag reach next, are walked first. It goes round to the song's start
   * after its end.
   */
  private notePrefillStart(): number {
    const position = Math.floor(this.scrollPosition);
    return Number.isFinite(position) && position > 0 ? position : 0;
  }

  /** Drops the slice queued, if any; the prefill keeps its progress for the next one. */
  private cancelNotePrefill(): void {
    this.notePrefillGeneration++;
    this.notePrefillParked = false;
    const scheduled = this.notePrefillSchedule;
    if (scheduled?.kind === 'idle' && typeof window.cancelIdleCallback === 'function') {
      window.cancelIdleCallback(scheduled.id);
    } else if (scheduled?.kind === 'timeout') {
      window.clearTimeout(scheduled.id);
    }
    this.notePrefillSchedule = null;
  }

  /**
   * One slice, as the timeline minimap queues its own: an idle callback where the browser has them,
   * whose deadline is real idle time, else a timer after `fallbackDelayMs` with a deadline of the
   * slice budget, which says nothing about the frame.
   */
  private scheduleNotePrefillSlice(generation: number, fallbackDelayMs: number): void {
    const config = COMPOSER_NOTE_PREFILL_CONFIG;
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(
        (deadline) => this.runNotePrefillSlice(generation, deadline, !deadline.didTimeout),
        { timeout: config.idleTimeoutMs }
      );
      this.notePrefillSchedule = { kind: 'idle', id };
      return;
    }
    const id = window.setTimeout(() => {
      const started = performance.now();
      this.runNotePrefillSlice(
        generation,
        {
          timeRemaining: () => Math.max(0, config.sliceBudgetMs - (performance.now() - started)),
        },
        false
      );
    }, fallbackDelayMs);
    this.notePrefillSchedule = { kind: 'timeout', id };
  }

  /**
   * ONE SLICE OF THE PREFILL: bake what the walk has queued, a few pictures at most, and walk on
   * while there is time, then queue the next slice if anything is left. `idle` says whether the
   * deadline is real idle time before the next frame.
   *
   * WHILE THE SONG PLAYS OR THE CANVAS MOVES the prefill goes on, since baking the columns ahead of
   * the playhead before they enter is exactly what it is for, but it must never cost a frame: it
   * works only in real idle time with at least `movingMinIdleMs` of it left, and bakes one picture
   * a slice. A timer has no idle time to read (Safari has no requestIdleCallback), so there it
   * waits for the canvas to rest, looking again every `movingRetryMs`. A picture still missing when
   * its column enters is baked by the paint, which is always correct, at the price of that frame.
   *
   * NO GPU WORK WHILE THE PAGE IS HIDDEN (see rebuildCacheAndSizes): a slice that finds it hidden
   * parks, keeping its progress, and showing the page queues it again (handleVisibilityChange). A
   * lost context cancels the prefill outright (handleContextLost), and the cache its restore
   * rebuilds starts a new one.
   */
  private runNotePrefillSlice(
    generation: number,
    deadline: MinimapIdleDeadline,
    idle: boolean
  ): void {
    this.notePrefillSchedule = null;
    if (generation !== this.notePrefillGeneration) return;
    const prefill = this.notePrefill;
    const cache = this.cache;
    if (prefill === null || cache === null || prefill.cache !== cache || this.destroyed) return;
    if (this.contextLost || this.replacingLostRenderer) return;
    if (this.pageHidden) {
      this.notePrefillParked = true;
      return;
    }
    const config = COMPOSER_NOTE_PREFILL_CONFIG;
    const moving = this.state.isPlaying || this.motion.kind !== 'resting';
    if (moving && !idle) {
      this.scheduleNotePrefillSlice(generation, config.movingRetryMs);
      return;
    }
    const columns = prefill.columns;
    const reserve = moving ? config.movingMinIdleMs : 1;
    const maxBakes = moving ? 1 : config.maxBakesPerSlice;
    const started = performance.now();
    let bakes = 0;
    let walked = 0;
    //at rest the first step of a slice always runs, so that a page that is never idle (its idle
    //callbacks all time out) still gets through the song; while moving none runs without the time
    let worked = false;
    for (;;) {
      if (
        (worked || moving) &&
        (performance.now() - started >= config.sliceBudgetMs || deadline.timeRemaining() < reserve)
      )
        break;
      if (prefill.next < prefill.queue.length && bakes < maxBakes) {
        const key = prefill.queue[prefill.next];
        //the paint may have baked it since it was queued, which costs nothing here
        if (!cache.holdsNotePicture(key)) {
          if (cache.notePictureByKey(key) === null) {
            //the cache may not bake now, which the checks above leave to its own Application
            //being gone: wait for the page to be shown again rather than retrying on a timer
            this.notePrefillParked = true;
            return;
          }
          bakes++;
        }
        prefill.next++;
        prefill.queued.delete(key);
        worked = true;
        continue;
      }
      if (prefill.visited < columns.length && walked < config.maxColumnsPerSlice) {
        this.prefillColumnPictures(prefill, columns);
        walked++;
        worked = true;
        continue;
      }
      break;
    }
    if (prefill.next === prefill.queue.length) {
      prefill.queue.length = 0;
      prefill.next = 0;
    }
    if (prefill.next < prefill.queue.length || prefill.visited < columns.length) {
      this.scheduleNotePrefillSlice(generation, config.fallbackDelayMs);
    }
  }

  /**
   * ONE STEP OF THE WALK: the next column's pictures, queued where the cache lacks them.
   *
   * THE SAME (marks, accidental) PAIRS THE PAINT ASKS FOR, worked out by the same two functions
   * for the view this renderer draws: computeGridRowCellMarks and computeGridStrandedMarks as
   * ColumnView.paint uses them, computeNumberCellMarks and computeNumberStrandedMarks as
   * paintProNotes does, a cell with no mark skipped by both. So the prefill bakes no picture the
   * paint would not ask for and misses none it would. Two things the paint leaves out are walked
   * anyway, since they are painted soon: the Pro View's rows off the camera, which a camera move
   * brings in, and a note a right drag has lifted (paintColumn's `carryHidden`), which is back in
   * its column when it lands. What a column shows while a note is lifted off it is the paint's to
   * bake, as is anything else the walk has not reached.
   */
  private prefillColumnPictures(prefill: NotePrefill, columns: NoteColumn[]): void {
    const index = (prefill.start + prefill.visited) % columns.length;
    prefill.visited++;
    const column = columns[index];
    const notes = column.notes;
    if (notes.length === 0) return;
    if (prefill.walked.get(column) === column.version) return;
    prefill.walked.set(column, column.version);
    const { currentLayer, instruments, songPitch } = prefill;
    if (this.state.proView) {
      const strandedNumbers = computeNumberStrandedMarks(notes, instruments, songPitch);
      for (const [number, marks] of computeNumberCellMarks(notes, currentLayer, instruments)) {
        if (marks === NO_MARKS) continue;
        this.queueNotePicture(prefill, notePictureKey(marks, strandedNumbers.get(number) ?? 0));
      }
      return;
    }
    const strandedRows = computeGridStrandedMarks(notes, instruments, songPitch);
    for (const [row, marks] of computeGridRowCellMarks(
      notes,
      currentLayer,
      instruments,
      songPitch
    )) {
      if (marks === NO_MARKS) continue;
      this.queueNotePicture(prefill, notePictureKey(marks, strandedRows.get(row) ?? 0));
    }
  }

  private queueNotePicture(prefill: NotePrefill, key: number): void {
    if (prefill.queued.has(key) || prefill.cache.holdsNotePicture(key)) return;
    prefill.queued.add(key);
    prefill.queue.push(key);
  }

  // The notes canvas' own CSS opacity, taken from the theme's background alpha. It is a DOM style
  // on the pixi canvas ELEMENT rather than anything in the pixi scene, so a scene description
  // cannot see it while it drives the whole canvas to invisible on its own.
  // test/composerRenderer.test.ts reads the element's whole inline style beside the scene, and
  // states the declaration it expects from ThemeProvider - see its expectedCanvasStyle.
  private applyNotesCanvasOpacity = () => {
    if (this.wheelCanvas)
      this.wheelCanvas.style.opacity = String(this.theme.main.backgroundOpacity);
  };

  // ── the scroll schedule ────────────────────────────────────────────────────────────────────────

  /**
   * How long column `index` lasts, by the arithmetic the transport commits columns with: the
   * difference between two adjacent boundaries of the rounded cumulative ms grid (ADR-0008 —
   * ComposedSong.columnsDurationMs builds the same grid for the audio side, and `Song.roundTime`
   * is `Math.round`). Rounding each column on its own instead — what this did — drifts against
   * that grid wherever `(60000 / bpm) * changer` is not whole ms, so a glide and the column it
   * travels through would end at the same place only at the tempos where the two policies happen
   * to agree.
   *
   * The number is exact and the segment's start comes from the explicit performance-clock boundary
   * on ComposerRendererState. That timestamp, rather than callback arrival, absorbs worker-timer and
   * Svelte-flush latency without asking this arithmetic to know about either.
   *
   * The floor stays for the degenerate inputs a difference can still be zero on: an index past the
   * last column, or a column shorter than a millisecond. A zero-length segment would teleport the
   * playhead across the column instead of gliding it; the transport guards the same class of input
   * with its own DURATION_FLOOR_S.
   */
  private columnDurationMs(index: number): number {
    const prefix = this.columnMsPrefix();
    const last = prefix.length - 1;
    const start = Math.round(prefix[clamp(index, 0, last)]);
    const end = Math.round(prefix[clamp(index + 1, 0, last)]);
    return Math.max(1, end - start);
  }

  /**
   * The cumulative ms grid columnDurationMs differences, prefix[i] being the EXACT ms at which
   * column `i` begins. Accumulated left to right, one `msPerBeat * changer` at a time, because the
   * song's grid is: the same additions in the same order are what make the two bit-identical
   * rather than merely equal in theory.
   *
   * Rebuilt on read when its key moved, the way maxSpan() does it and for the same reason — the
   * grid is a function of the graph and the tempo, and a tick that only moves `selected` must not
   * pay for a rebuild. `bpm` joins the key because it is the one input that changes with no
   * structural edit behind it.
   */
  private columnMsPrefix(): number[] {
    const { columns, structureVersion, bpm } = this.state;
    const cached = this.columnMsPrefixCache;
    if (
      cached &&
      cached.columns === columns &&
      cached.structureVersion === structureVersion &&
      cached.bpm === bpm
    ) {
      return cached.prefix;
    }
    //a zero/absent bpm would make every segment infinitely long and freeze the playhead
    const msPerBeat = 60000 / (bpm > 0 ? bpm : 220);
    const prefix = new Array<number>(columns.length + 1);
    prefix[0] = 0;
    let exact = 0;
    for (let i = 0; i < columns.length; i++) {
      exact += msPerBeat * (TEMPO_CHANGERS[columns[i].tempoChanger]?.changer ?? 1);
      prefix[i + 1] = exact;
    }
    this.columnMsPrefixCache = { columns, structureVersion, bpm, prefix };
    return prefix;
  }

  private scheduleScrollSegment(column: number, startMs: number, durationMs: number): void {
    const last = this.scrollSegments[this.scrollSegments.length - 1];
    // The explicit next boundary replaces the prediction - see ScrollSegment - but ONLY WHERE IT
    // SHORTENS the previous segment. Stretching it instead would move the playhead BACKWARDS: the
    // position inside a segment is a fraction of its length, so lengthening one at a fixed instant
    // puts the playhead behind where the frame before it already drew. Nothing accumulates either
    // way, because every segment is anchored on its audio-derived performance time rather than on
    // callback arrival or on the segment before it.
    if (last && startMs > last.startMs && startMs < last.endMs) last.endMs = startMs;
    this.scrollSegments.push({ from: column, startMs, endMs: startMs + durationMs });
  }

  /**
   * The scheduled position at an instant on the performance.now() timeline - a frame's own time -
   * or null when nothing is scheduled.
   *
   * Expired segments are dropped as it goes, EXCEPT the last one, which is kept so a schedule that
   * has run out holds the playhead at the end of the column it reached rather than snapping back to
   * an integer or resetting to `selected`. That is what a late tick looks like: a brief stall at
   * the line, which reads as the music being late rather than as the canvas glitching.
   *
   * DROPPED IN ONE STEP, not one `shift()` at a time. A steady frame drops none or one, but the first
   * frame after a hidden stretch finds every segment the transport appended meanwhile (the loop
   * takes no frames while the page is hidden - see `frameLoop`), and shifting thousands one by one
   * moves the rest of the array each time: measured in V8 at 3ms for 10,000 segments and 240ms for
   * 54,000 (half an hour of 1/8 columns at 220bpm), a stall on the very frame the page comes back
   * on, against under a millisecond for one splice. One expired segment still goes by shift(),
   * which unlike splice() builds no array of what it removed, so a steady frame allocates nothing.
   */
  private scrollPositionAt(nowMs: number): number | null {
    const segments = this.scrollSegments;
    let expired = 0;
    while (expired < segments.length - 1 && segments[expired].endMs <= nowMs) expired++;
    if (expired === 1) segments.shift();
    else if (expired > 1) segments.splice(0, expired);
    const segment = segments[0];
    if (!segment) return null;
    if (nowMs <= segment.startMs) return segment.from;
    const length = segment.endMs - segment.startMs;
    const progress = length > 0 ? Math.min(1, (nowMs - segment.startMs) / length) : 1;
    return segment.from + progress;
  }

  /**
   * What update() decides about the scroll before anything paints, because every path below it
   * reads `scrollPosition` for the container offset.
   *
   * WHILE THE SONG PLAYS WITH SMOOTH SCROLLING ON, three cases, and the schedule is the same
   * statement in all of them: an update carrying `selected = i` also carries the performance-clock
   * instant at which column i starts. The playhead remains at i before it, catches up when the update
   * arrives after it, and travels through the column over that column's length.
   *  - A PLAYBACK TICK - `selected` advancing by exactly one from a state that was ALSO playing -
   *    with the SAME playbackAnchorGeneration appends that segment to the queue. The one before it
   *    ends where this one begins, which is what makes the timeline contiguous. A manual +1 seek
   *    bumps the generation and is therefore a discontinuity, not a transport tick by coincidence.
   *  - ANY OTHER MOVE - play being pressed, a click, the wheel, a drag, a breakpoint jump - is a
   *    discontinuity, so the queue is dropped and the playhead re-anchored on the new column
   *    before the same segment is scheduled from its supplied audio boundary. WITHOUT THAT
   *    SCHEDULE the new column's own
   *    travel would never exist: the queue stays empty until the NEXT boundary's tick, so the
   *    playhead would stand at the anchor for that column's whole length and then leap over it to
   *    the following column's start. It is the same missing first segment at play time and after a
   *    jump; both are here.
   *  - `selected` NOT MOVING leaves the schedule alone, so an edit made during playback - note
   *    entry is not gated on isPlaying - does not interrupt the glide.
   *
   * Everything else snaps: any move while smooth scrolling is off or the song is stopped. Stopping
   * lands on `selected` too - by a 140ms ease rather than a jump when it halts a mid-column glide
   * (the pause branch below) - because a playhead left anywhere `selected` is not would disagree
   * with every click, edit and jump downstream, all of which reason in terms of `selected`.
   *
   * SIX STATEMENTS ABOUT THE MANUAL MOTIONS OUTRANK PARTS OF THAT, all guarded near the top:
   *  - a DRAG outranks everything for its duration. It is the user's hand on the canvas, so a tick
   *    arriving mid-drag is dropped rather than queued and the snap below cannot yank the canvas
   *    back to a column boundary the drag has just left - which would fire once per column crossed,
   *    Svelte flushing the selectColumn round-trip in a microtask between two pointermove events.
   *    The release settles, and the next tick after it takes the discontinuity branch and resumes.
   *    The one thing that branch DOES do is re-quantise the live position when `smoothScroll` went
   *    off mid-gesture.
   *  - a WHEEL gesture has the same authority between its first hardware delta and its idle settle:
   *    its own floor-selection round-trips leave it alone, while play, recording, a mode flip or an
   *    external selected move cancels its timer and lets the corresponding branch take over.
   *  - an EASE CANNOT OUTLIVE THE MODE it belongs to: with `smoothScroll` off there is no eased
   *    motion, so a running one finishes at its own target at once.
   *  - a COAST dies with the mode too, but NOT at its own target: a Flick's landing can be twenty
   *    columns out, and settling there would teleport the canvas across all of them. It settles at
   *    `publishedColumn` - the column it last handed selectColumn, the one `selected` already
   *    agrees with - so the flip moves the canvas by at most the fraction it was mid-crossing.
   *  - an EASE otherwise outranks the SNAP but not the transport. It is already heading for a column
   *    it asked for, so resting would just jump it to its own destination; but a playback tick, a
   *    breakpoint jump or an undo moving `selected` off that target abandons it, which is the snap
   *    those paths expect. `state.selected === motion.to` is what tells the two apart.
   *  - a COAST outranks the snap the same way, on a different discriminator: its target is
   *    deliberately never pre-selected, so `state.selected === motion.publishedColumn` is what
   *    marks an update as its own round-trip. That update also re-aims the Coast when the song
   *    shrank under it; anything else - an external jump - falls through and snaps, like an
   *    abandoned ease.
   */
  private syncScrollSchedule(
    previous: ComposerRendererState | null,
    state: ComposerRendererState
  ): void {
    if (this.motion.kind === 'dragging') {
      // A MODE FLIP MID-GESTURE. The gesture continues - the anchor is what the finger grabbed, and
      // re-taking it would jump the canvas under a pointer that never moved - so all that changes
      // is the grid the position is written on. Without this the canvas would sit on a fraction
      // until the next pointermove or the release, while the overlay the same update just turned
      // back on sits on a whole column.
      //
      // FLOOR, and not the round every later move uses: floor is the column the drag has ALREADY
      // handed to selectColumn, so it is the column the mark is on, and landing there is how the
      // canvas and the mark end up on the same one without this method calling selectColumn from
      // inside an update. From the next pointermove onwards snapManualPosition rounds, and that
      // move publishes its own column in the ordinary way.
      //
      // Written unconditionally rather than behind a change test, for the reason ColumnView.paint
      // writes properties the object already holds: flooring an integer is a no-op. (OFF->ON needs
      // nothing at all: the next move writes a continuous position, and the anchor was never
      // quantised - see snapManualPosition.)
      if (!state.smoothScroll) this.motion.position = Math.floor(this.motion.position);
      return;
    }
    if (this.motion.kind === 'wheeling') {
      if (!state.smoothScroll) {
        this.cancelWheelSettle();
        return this.settleAt(this.motion.publishedColumn);
      }
      if (
        !state.isPlaying &&
        !state.isRecordingAudio &&
        state.selected === this.motion.publishedColumn
      ) {
        this.scrollSegments.length = 0;
        return;
      }
      //Something with higher authority is taking over below, or selected moved externally.
      this.cancelWheelSettle();
    }
    // RECORDING OUTRANKS EVERYTHING, including a drag - the guard above it is the one exception
    // this branch is deliberately placed after, since a pointer cannot be down during a recording
    // the user started with the same pointer.
    //
    // The transport runs the whole song while AudioRecorder captures it in real time, so every tick
    // below would schedule a segment and keep the frame loop running for the length of the recording.
    // Nothing it computed would reach the screen - applyScrollPosition returns before touching the
    // scene while this flag is set, and drawNotesStage hides the columns - but the frames were still
    // taken: measured, when the loop was pixi's capped ticker, at 62 rAF callbacks a second on a
    // 60Hz clock, against a capture that drops out if the main thread stalls; uncapped, it would be
    // every frame the display shows. rest() is what makes it zero.
    //
    // What it does NOT stop is the once-per-tick repaint: `isRecordingAudio` is on
    // needsUnconditionalRepaint, so every transport tick still reaches draw(), which hides the
    // columns, rebuilds the timeline content and asks for one render of the canvas - measured at
    // one render per tick, back when that was one render of each of two Applications. That is the rate the
    // composer ran at before any of the smooth-scroll
    // work existed, and the timeline strip stays visible during a recording, so it is also the only
    // sign the recording is progressing.
    if (state.isRecordingAudio) return this.rest();
    // AN EASE CANNOT SURVIVE THE MODE IT BELONGS TO. Turning smooth scrolling off mid-ease would
    // otherwise leave 140ms of smooth motion running in the mode whose whole point is that there is
    // none. settleAt(motion.to) rather than falling through to rest(): the ease's target is the
    // column that was ASKED for, and `selected` may still be a microtask behind it, so resting
    // would yank the canvas back and the next update would push it forward again.
    if (!state.smoothScroll && this.motion.kind === 'easing') return this.settleAt(this.motion.to);
    // NEITHER CAN A COAST, and its landing place differs: settleAt(publishedColumn) and NOT the
    // target. The ease's target is at most a column away and already selected; a Flick's landing
    // can be twenty columns out and was never pre-selected, so settling there would teleport the
    // canvas across columns `selected` never visited. `publishedColumn` is the column the Coast
    // last handed selectColumn - the one the rest of the composer already agrees on - so the flip
    // costs at most the fraction of a column it was mid-crossing.
    if (!state.smoothScroll && this.motion.kind === 'coasting')
      return this.settleAt(this.motion.publishedColumn);
    if (state.isPlaying && state.smoothScroll && previous !== null) {
      const samePlaybackAnchor =
        state.playbackAnchorGeneration === previous.playbackAnchorGeneration;
      const advancedOneColumn =
        previous.isPlaying && samePlaybackAnchor && state.selected === previous.selected + 1;
      if (advancedOneColumn) {
        this.scheduleScrollSegment(
          state.selected,
          state.playbackColumnStartMs,
          this.columnDurationMs(state.selected)
        );
        this.enterMotion({ kind: 'playback' });
        return;
      }
      if (previous.isPlaying && samePlaybackAnchor && state.selected === previous.selected) {
        // The glide carries on untouched - an edit during playback is not a discontinuity. The
        // QUEUE is what decides whether that is a motion at all: with nothing scheduled there is
        // nothing to travel through, and entering `playback` anyway would leave the frames running
        // against an empty schedule for as long as the song played.
        if (this.scrollSegments.length > 0) this.enterMotion({ kind: 'playback' });
        else this.rest();
        return;
      }
      this.scrollSegments.length = 0;
      this.scrollPosition = state.selected;
      this.scheduleScrollSegment(
        state.selected,
        state.playbackColumnStartMs,
        this.columnDurationMs(state.selected)
      );
      this.enterMotion({ kind: 'playback' });
      return;
    }
    if (this.motion.kind === 'easing' && state.selected === this.motion.to) {
      this.scrollSegments.length = 0;
      return;
    }
    // THE COAST'S OWN ROUND-TRIP: its frames publish floor(position) as they cross it, and this is
    // that call coming back through Svelte. `publishedColumn` and not the target, because the
    // Coast never pre-selects where it is going - any update whose `selected` is somewhere else
    // is an external jump and falls through to the snap below, exactly like an abandoned ease.
    if (this.motion.kind === 'coasting' && state.selected === this.motion.publishedColumn) {
      this.scrollSegments.length = 0;
      const lastColumn = Math.max(0, state.columns.length - 1);
      if (this.motion.to > lastColumn) {
        // COLUMNS REMOVED MID-COAST (a shortcut or an undo can shrink the song without moving
        // `selected`): the landing no longer exists, so re-aim at the clamped one - a fresh curve
        // from wherever the canvas is now, same λ, duration recomputed by the same formula. When
        // the clamped landing is where the canvas already stands there is nothing left to travel,
        // and that is an arrival: publish it if the crossings have not, and settle.
        const from = this.scrollPosition;
        if (Math.abs(lastColumn - from) * this.columnSize.width <= COAST_ARRIVAL_PX) {
          if (this.motion.publishedColumn !== lastColumn)
            this.callbacks.selectColumn(lastColumn, true);
          return this.settleAt(lastColumn);
        }
        this.enterMotion({
          kind: 'coasting',
          from,
          to: lastColumn,
          startMs: this.now(),
          durationMs: this.coastDurationMs(from, lastColumn),
          publishedColumn: this.motion.publishedColumn,
        });
      }
      return;
    }
    if (
      this.motion.kind === 'playback' &&
      previous !== null &&
      previous.isPlaying &&
      !state.isPlaying
    ) {
      // PAUSING, which is the one stop that is not a discontinuity: the playhead is mid-glide and
      // halting it dead is the jump this eases away. It settles on `state.selected` - the column
      // that was SOUNDING when the stop landed, the very one the playhead is inside - so the 140ms
      // ease gives back only the fraction of that column already travelled, and pressing play
      // again resumes on the column the pause interrupted. The stop retracted that column's
      // successors from the audio clock, so easing back to its start parks the line on the last
      // column that actually sounded.
      //
      // THE END OF THE SONG arrives as the same transition and needs no case of its own:
      // onFinished stops playback with `selected` still on the last column, which by then IS the
      // column the playhead just finished travelling - the same settle, from the far end of the
      // column instead of partway in.
      //
      // NO selectColumn CALL on the way in, unlike every manual settle: the target IS
      // `state.selected`, so the composer already stands exactly where the playhead is easing to,
      // and a publish would only round-trip a value the state holds. The ease still survives any
      // further update landing mid-slide through the `easing && selected === to` branch above -
      // `selected` equals the target without a publish having had to make it so.
      //
      // SWITCHING SMOOTH SCROLLING OFF mid-glide also leaves the playhead mid-column, and does NOT
      // ease. That is a mode change rather than a transport one: the line disappears and the
      // overlay appears in the same update, so there is nothing left on screen for a 140ms slide to
      // be a slide OF. It normally falls through to rest() (this branch needs `motion.kind ===
      // 'playback'`, which the mode change does not produce on its own); when the setting goes off
      // and the song pauses in the SAME update it reaches here instead, and easeTo's own gate
      // settles it. Either way it does not ease.
      this.easeTo(clamp(state.selected, 0, Math.max(0, state.columns.length - 1)));
      return;
    }
    this.rest();
  }

  /**
   * The clock an EVENT is stamped with: performance.now(), the same timeline a frame's own time is
   * on (onMotionFrame). A frame reads its positions at the frame's time instead, and the stamps this
   * returns can be LATER than that time - see onMotionFrame for where the two meet.
   */
  private now(): number {
    return performance.now();
  }

  /**
   * ENTER A MOTION, and with it start the frames. The only writer that enters a NON-resting motion
   * and the only caller of startMotionFrames, which is what keeps the frame loop's running state from
   * drifting out of step with `motion` (rest, settleAt and destroy are the three that leave one,
   * and each stops the frames in the same statement pair).
   *
   * ANY MOTION THAT IS NOT `playback` DROPS THE QUEUE, which is what gives the union ownership of
   * it. Without this a drag left the pre-drag segments lying there - syncScrollSchedule returns at
   * its first statement for the whole drag, so nothing extends or clears them - and they describe
   * columns the canvas left seconds ago. syncScrollSchedule's "an edit during playback is not a
   * discontinuity" branch tests only whether the queue is NON-EMPTY, so it would re-enter
   * `playback` on that dead queue, and scrollPositionAt keeps its last segment forever: measured at
   * a jump from column 60.6 back to 42 on the next frame.
   */
  private enterMotion(next: Exclude<Motion, { kind: 'resting' }>): void {
    if (next.kind !== 'playback') this.scrollSegments.length = 0;
    //ANY new motion ends the ruler's ride home, this method's own caller in handleRulerUp included -
    //which is why that one sets the flag afterwards. See rulerSettling.
    this.rulerSettling = false;
    this.motion = next;
    this.startMotionFrames();
  }

  /**
   * BACK TO REST ON `state.selected`. One of the three methods that assign `resting` (settleAt and
   * destroy are the others) and the only one that assigns the position from the STATE rather than
   * from where a motion got to - see the Motion type for why `selected` is the authority at rest.
   *
   * It does not paint, and it does not have to: its only caller is syncScrollSchedule, which runs
   * before update()'s repaint decision, and update() applies the position it left behind when that
   * position moved.
   */
  private rest(): void {
    this.rulerSettling = false;
    this.motion = { kind: 'resting' };
    this.stopMotionFrames();
    this.scrollSegments.length = 0;
    this.scrollPosition = this.state.selected;
  }

  /**
   * A MOTION FINISHING WHERE IT SAID IT WOULD: applies `position` and rests there, rather than on
   * `state.selected`. The two are the same column - every settle asks selectColumn for exactly this
   * index on its way in - and if that callback were ever ignored, the next update()'s rest() would
   * assign `selected` and update() would apply it, so the disagreement cannot outlive one update.
   */
  private settleAt(position: number): void {
    this.rulerSettling = false;
    this.motion = { kind: 'resting' };
    this.stopMotionFrames();
    this.scrollSegments.length = 0;
    this.applyScrollPosition(position);
  }

  /**
   * Ease to a whole column over SCROLL_EASE_MS, starting from wherever the canvas is now.
   *
   * Wheel events themselves do not call this. They move directly for as long as the hardware emits
   * deltas, then the idle timeout calls this once to settle the fractional position exactly like a
   * drag release.
   */
  private easeTo(target: number): void {
    // SNAP MODE HAS NO EASED MOTION AT ALL. Every caller here is a manual settle or a pause, and
    // with the setting off the canvas moves in whole columns and arrives at once. The gate is here
    // rather than at the four call sites so a fifth caller inherits it instead of having to
    // remember it, and so no caller can reach an ease by calling easeTo directly.
    if (!this.state.smoothScroll) return this.settleAt(target);
    if (target === this.scrollPosition) return this.settleAt(target);
    this.enterMotion({
      kind: 'easing',
      from: this.scrollPosition,
      to: target,
      startMs: this.now(),
      durationMs: SCROLL_EASE_MS,
    });
  }

  /** Starts the frame loop; a second start while it runs is the same loop (FrameLoop.start). */
  private startMotionFrames(): void {
    this.frameLoop.start();
  }

  /**
   * THE CAMERA'S HALF OF THE FRAME RULE (see the Motion type): the frames run while `motion` is not
   * `resting` OR while the Pro View's camera is easing to a new Editable Zone. A scroll motion
   * ending must not stop a camera ease that is still mid-slide, so this defers to it.
   *
   * `cameraEase` is null at every instant in the Compressed View - nothing there ever assigns it -
   * so the rule there is exactly the one the Motion type states.
   */
  private stopMotionFrames(): void {
    if (this.cameraEase) return;
    this.frameLoop.stop();
  }

  /**
   * WHERE THE CURRENT MOTION PUTS THE PLAYHEAD at an instant on the performance.now() timeline - the
   * frame's own time, from onMotionFrame - or null for "nowhere new".
   *
   * Read off THAT CLOCK rather than integrated from the time between frames, in every branch: a
   * hidden tab's missed frames, a frame the browser dropped and the uneven spacing of frames that do
   * come all fall out of a position that is a function of the time, where an integrated one would
   * lose or gain whatever it mis-stepped.
   *
   * AN EASE OR A COAST NEVER READS BEFORE ITS START. Both are stamped `startMs` by an event handler
   * (now()), and a handler that runs in the same frame as the callback, before it, stamps a time
   * LATER than the frame's own: a frame begins before the events it delivers are handled. So the
   * elapsed time is clamped at 0, and a frame earlier than the start reads the motion's `from`,
   * which is where the canvas already is - never a point behind it, and never the curve evaluated
   * at a negative time (the Coast's exponential would overshoot past `from` there).
   */
  private motionPositionAt(nowMs: number): number | null {
    const motion = this.motion;
    switch (motion.kind) {
      case 'resting':
        //the scroll is not moving: reached only on a frame a camera ease keeps the loop running for
        return null;
      case 'playback':
        return this.scrollPositionAt(nowMs);
      case 'easing': {
        //clamped: see the doc block
        const elapsed = Math.max(0, nowMs - motion.startMs);
        if (elapsed >= motion.durationMs) return motion.to;
        const t = motion.durationMs > 0 ? elapsed / motion.durationMs : 1;
        //easeOutCubic: leaves at speed and lands softly, which is what a flick should feel like
        const eased = 1 - (1 - t) ** 3;
        return motion.from + (motion.to - motion.from) * eased;
      }
      case 'coasting': {
        //clamped: see the doc block
        const elapsed = Math.max(0, nowMs - motion.startMs);
        //durationMs was fixed at birth as the instant the remainder decays to COAST_ARRIVAL_PX,
        //so returning `to` exactly from then on is the same arrival pattern easing uses
        if (elapsed >= motion.durationMs) return motion.to;
        //exponential decay: departs at the release's own speed and slows all the way in
        return motion.to - (motion.to - motion.from) * Math.exp(-COAST_DECAY_PER_MS * elapsed);
      }
      case 'wheeling':
        //the wheel handler already wrote it; the frame only applies the latest hardware delta
        return motion.position;
      case 'dragging':
        //the pointer handler already wrote it; the frame only applies it
        return motion.position;
    }
  }

  /**
   * THE FRAME: `frameLoop`'s callback, and the ONLY place this canvas renders (ADR-0029). It steps
   * the motion when the frame is one of the frame rule's (onMotionFrame), and then renders once if
   * anything asked since the last render - whatever asked, and however many times.
   *
   * A frame that is not the frame rule's is a single one some change asked for (requestRender), and
   * it steps nothing: with nothing moving there is nothing to step, and a creep or an ease that
   * began since is a motion, which starts the loop and makes this frame one of its own.
   *
   * `finally`, so that a frame that throws does not leave every later requestRender believing a
   * render is about to happen.
   */
  private onFrame = (frameTimeMs: number): void => {
    this.inFrame = true;
    try {
      if (this.frameLoop.isRunning) this.onMotionFrame(frameTimeMs);
      if (this.needsRender) {
        this.needsRender = false;
        this.renderScene();
      }
    } finally {
      this.inFrame = false;
    }
  };

  /**
   * ASK FOR THE SCENE TO BE RENDERED: it renders once, in the next frame (onFrame), however many
   * changes asked before that frame - a playback tick's update, a pointer or wheel move, an edit, a
   * frame's own move of the position - where each of them used to render on its own, and a tick
   * and a frame, or an edit and a frame, rendered the canvas twice in one frame. While the loop
   * runs that frame comes anyway; otherwise one is requested (FrameLoop.requestFrame), and every
   * request before it runs is that same frame. Asked inside a frame, before its render, it is that
   * render.
   *
   * IT ADDS NO LATENCY. The canvas reaches the screen only when the browser next paints, and a frame
   * requested from an event handler, a timer or a microtask runs in the rendering step before that
   * paint - so an edit shows in the frame it was made in, as it did when every change rendered at
   * once.
   *
   * WHAT A DEFERRED RENDER MUST NOT BREAK. Only the render waits: everything that changes the scene
   * still paints it at once (the pool, the offsets, the Graphics, the baseline update() diffs
   * against), so the frame renders whatever is current when it runs and never a half-updated
   * scene, and the Svelte callbacks a repaint makes (notifyGeometry, notifyProScroll) are made from
   * the paint as before. A rebuilt cache has dropped and repainted the pool before the old one's
   * delayed destroy, so the frame finds no texture of the old cache however late it comes (a hidden
   * page). The context guards are read in renderScene, when the render happens. A frame asked for
   * while the page is hidden waits for the page to be shown (FrameLoop), and destroy() cancels one
   * still pending.
   */
  private requestRender(): void {
    this.needsRender = true;
    if (!this.inFrame) this.frameLoop.requestFrame();
  }

  /**
   * The one render, from onFrame alone. The guards are evaluated HERE, at the render, rather than
   * when it was asked for: a context lost or a renderer destroyed in between renders nothing, and
   * the restore or the replacement repaints the whole scene and asks again.
   */
  private renderScene(): void {
    const app = this.notesApp;
    if (!app || this.destroyed || this.contextLost || this.replacingLostRenderer) return;
    app.render();
  }

  /**
   * THE MOTION'S HALF OF A FRAME (onFrame calls it on every frame of the frame rule), and the only
   * per-frame work this class does - see Motion for when the loop runs. It is handed the frame's own
   * time (the requestAnimationFrame timestamp, on the performance.now() timeline), and that is the
   * instant everything it positions is read at:
   * the camera ease, the two edge creeps and the motion's position, which for playback is the scroll
   * schedule's anchors mapped from the audio clock. Reading performance.now() here instead would
   * place each frame at whatever moment in the frame the callback happened to run, which moves with
   * how much work came before it and shows as uneven motion.
   *
   * WHERE THE FRAME'S TIME MEETS AN EVENT'S. A frame's time is when the frame BEGAN, and an input
   * handler that ran in that frame before this callback has already stamped what it started with a
   * later now(): an ease's or a Coast's `startMs`, a camera ease's, a creep's `creepAtMs`. Each place
   * that compares the two is made to take the later one: motionPositionAt and advanceCameraEase
   * clamp the elapsed time at 0, and the creeps neither advance nor move their stamp back on a
   * frame earlier than it. So no frame ever shows a motion going backwards or evaluates a curve
   * before its start. (A Ruler Scrub's preview throttle is the one stamp left on now(): it is about
   * the sound and is compared with event times only - see crossRulerColumn.)
   *
   * One applyScrollPosition per frame at most, for playback, drag, wheel, ease and Coast alike, and
   * none at all on a frame where the position did not move: a pointer or wheel stream faster than
   * the frame rate coalesces here, and a schedule stalled on a late tick costs this call and no
   * render at all. The render itself is onFrame's, after this returns, so a frame that moved the
   * position and a change that landed in the same frame render once between them.
   *
   * TWO MOTIONS PUBLISH FROM THEIR OWN FRAMES, and they are the two that have no other writer: the
   * Coast, below, and a Ruler Scrub's edge creep, which runs at the top of this method and reaches
   * the selection through crossRulerColumn - see advanceRulerCreep for why the frame is the only
   * place a held, motionless finger can be noticed at all.
   *
   * THE COAST: each floor crossing hands selectColumn
   * the column under the playhead - ignoreAudio, at most once per column, the drag's own rule, so
   * Coasted columns are selected and never sounded. Its arrival settles the way the ease's does,
   * and needs no publish of its own: `to` is a whole column, so the frame that reaches it has an
   * integral floor and the crossing test above it has just published exactly that column. The ease
   * never publishes here because easeTo's callers select the target on the way in; the Coast's
   * entry deliberately does not - see settleStageDrag.
   *
   * A SNAP-MODE DRAG moves the position only once per column crossed, so most of its frames do
   * nothing here - and the overlay that mode draws can move while the position does not. That is
   * not this method's problem to solve: `overlayColumn` is written in the constructor and by
   * update(), and the constructor's write precedes any frame - so once the loop is running, an
   * update is the only thing that can make it stale, and update() carries the matching condition.
   */
  private onMotionFrame = (frameTimeMs: number): void => {
    const now = frameTimeMs;
    //THE PRO VIEW'S CAMERA FIRST, and it is the one thing here that can run at scroll REST: a layer
    //switch eases the framing while nothing is scrolling, which is what stopMotionFrames defers to.
    //A no-op in the Compressed View, where `cameraEase` is never assigned.
    if (this.cameraEase) this.advanceCameraEase(now);
    //...THEN THE RULER SCRUB'S EDGE CREEP, which is the one thing that WRITES a motion position from
    //inside this loop rather than reading one: a finger held against an edge band emits no events,
    //so its push has to be re-asked per frame. It writes `motion.position`, so it must run before
    //motionPositionAt reads it - a creep applied after the read would paint one frame late and would
    //publish a column against an offset the canvas no longer has. A no-op unless a Ruler Scrub is
    //live and standing in a band; there is no such thing outside the Pro View.
    if (this.rulerPointer) this.advanceRulerCreep(now);
    //...and a right drag's, for the same reason: a held note pushed into an edge band is a hand
    //that has stopped moving (CONTEXT.md: Carried Note)
    if (this.rightPress) this.advanceCarryCreep(now);
    const position = this.motionPositionAt(now);
    if (position === null) return;
    if (this.motion.kind === 'easing' && position === this.motion.to)
      return this.settleAt(position);
    if (this.motion.kind === 'coasting') {
      const column = Math.floor(position);
      if (column !== this.motion.publishedColumn) {
        this.motion.publishedColumn = column;
        this.callbacks.selectColumn(column, true);
      }
      //this doubles as the arrival's publish - see the doc block
      if (position === this.motion.to) return this.settleAt(position);
    }
    if (position !== this.scrollPosition) this.applyScrollPosition(position);
  };

  /**
   * MOVE THE SCENE TO A SCROLL POSITION, INCREMENTALLY. Brings the notes container's offset, the
   * drawn window's membership, the selection overlay and the timeline viewport into agreement with
   * `scrollPosition` without touching what any surviving column painted. draw() does the same four
   * things from scratch on its own path; this is the version a frame can afford, and it is reached
   * from the frame and, for everything that snaps, from update().
   *
   * It is the same work the pre-playhead drawSelectedMoved did, minus the assumption that the
   * position is an integer. What a column paints is a function of its index and its content, so a
   * view that stays in the window keeps what it has; only membership, the two overlays and the
   * offsets move.
   */
  private applyScrollPosition(position: number): void {
    if (!this.notesApp) return;
    this.scrollPosition = position;
    if (this.contextLost || this.replacingLostRenderer) return;
    const cacheData = this.cache?.cache;
    if (!cacheData || this.state.isRecordingAudio) return;
    this.notesColumnsContainer.x = this.containerX();
    this.syncAddPage();
    const { first, last } = this.visibleColumnRange();
    // Columns that were already in the window keep what they painted: their content, their
    // index-derived background and their tails are all unchanged by a window shift. Only a column
    // entering it is painted, and one leaving it is parked; neither changes the notes group's
    // structure (columnSlots).
    this.paintWindow(first, last, cacheData, 'entering');
    this.syncOverlayColumn(cacheData);
    this.syncTimelineViewport();
    //...and the Column Ruler with them, which is where the band gets its scroll offset: the ticks
    //and the timestamps travel with the columns, so a frame that moved the notes and left the band
    //behind would slide every reading off the column it names. A no-op in the Compressed View, and
    //two number writes in the Pro one unless the drawn window itself moved - see syncColumnRuler.
    this.syncColumnRuler();
    //...and a held note, whose column is whatever the moving canvas has brought under the pointer
    //(CONTEXT.md: Carried Note - the wheel and the edge creep scroll the canvas under it). A hover
    //grip goes instead: the note it marked has moved out from under a mouse that has not moved, and
    //the next move asks again.
    if (this.rightPress?.moved) this.syncCarry();
    else if (this.hoverGrip) this.setHoverGrip(null);
    this.requestRender();
  }

  /**
   * MOVE THE SELECTED OVERLAY to the column overlayColumn now names, if it is not already there.
   *
   * The two columns are the one that lost the overlay and the one that gained it. Neither changes
   * its BACKGROUND - selection is a separate overlay sprite - and after a large jump either may be
   * outside the window, in which case paintSelectionOverlay finds no view and does nothing; a column
   * entering the window later is painted in full by paintColumn, which writes the overlay from the
   * same field.
   *
   * With smooth scrolling on this repaints ONE column ONCE - the one that was carrying the overlay
   * when the setting was turned on - and nothing after that: overlayColumn stays NO_OVERLAY_COLUMN
   * for as long as the setting is on, so the comparison holds from the update after the toggle
   * onwards. (`paintSelectionOverlay(NO_OVERLAY_COLUMN)` finds no view and is the no-op half.)
   */
  private syncOverlayColumn(cacheData: ComposerCacheData): void {
    const previous = this.paintedOverlayColumn;
    if (previous === this.overlayColumn) return;
    this.paintedOverlayColumn = this.overlayColumn;
    if (previous !== null) this.paintSelectionOverlay(previous, cacheData);
    this.paintSelectionOverlay(this.overlayColumn, cacheData);
  }

  /**
   * THE TIMELINE VIEWPORT, and the gate that keeps the outline off the per-frame path.
   *
   * The whole song spans the canvas width here, so on a song of a few hundred columns the rectangle
   * moves a fraction of a pixel per frame while the notes container moves several whole ones. What
   * is gated is the WRITE: assigning `viewportGraphics.x` puts the Graphics into the stage render
   * group's childrenToUpdate, and the next render hands it to GraphicsPipe.updateRenderable ->
   * Batcher.updateElement, which sets the stage batcher dirty and makes BatcherPipe re-upload that
   * batcher's whole attribute buffer - the playhead, the strip's background/minimap quad, its
   * selection band, breakpoint lines and this outline together. Skipping a write until the outline
   * has moved by a whole pixel leaves the batcher clean and the buffer alone.
   *
   * Before the two canvases were merged this gated a second Application's render() instead. What it
   * must NOT gate now is the render (requestRender), which is shared with the columns: those move
   * several whole pixels on exactly the frames this skips.
   *
   * HOW FAR THE OUTLINE CAN TRAIL THE CANVAS: just under a whole pixel, not half of one. The gate
   * compares ROUNDED positions, so two x values that round to the same integer are held to be the
   * same - and those can be almost 1.0 apart (write at x = 10.4999, then skip every frame down to
   * x = 9.5001). Measured over a 600-move drag on a 400-column song at the shipped defaults, the
   * worst gap between the outline's x and the position the canvas was actually at came to 0.89px;
   * test/composerRenderer.test.ts states the bound as < 1px and would fail if this became a floor or
   * a wider quantiser. On the song this matters on - a few hundred columns across the strip - a
   * pixel is a quarter of a column, which is finer than the outline's own edge.
   *
   * WHAT ALSO MOVED with the rewrite: the previous code wrote `viewportGraphics.x` unconditionally
   * and gated the second Application's render(), so the SCENE always held the exact value and only
   * the frame lagged. The error now lives in the scene graph. Nothing reads it - handleTimelineDown's
   * grab test goes through timelineViewport() rather than through the Graphics - but a future reader
   * that reached for `viewportGraphics.x` would be reading a position up to a pixel old.
   */
  private syncTimelineViewport(): void {
    const x = this.timelineViewportX();
    const rounded = Math.round(x);
    if (rounded === this.writtenViewportX) return;
    this.writtenViewportX = rounded;
    this.viewportGraphics.x = x;
  }

  /**
   * The outline on the mini-timeline, as the span of the song the canvas is showing. Both numbers
   * are derived from the pixel geometry for the reason ColumnWindowGeometry gives - the canvas does
   * not hold exactly `columnsPerCanvas` columns - and both the drawn rectangle and the
   * drag-the-viewport hit test in handleTimelineDown read them from here, so the thing the user
   * grabs is the thing they see.
   */
  private timelineViewport(): { x: number; width: number } {
    const relativeColumnWidth = this.timelineColumnWidth();
    //...while THIS stays a canvas quantity: it answers "which columns is the canvas showing", not
    //"where on the strip", so scaling it by the inset as well would shrink the outline's span twice
    //and make the rectangle report a different set of columns than the canvas holds
    const columnsOnScreen = this.width / this.columnSize.width;
    return {
      x: this.timelineViewportX(),
      width: Math.floor(relativeColumnWidth * columnsOnScreen),
    };
  }

  /**
   * timelineViewport's `x` alone, which is all the frame reads (syncTimelineViewport): a number,
   * where the pair is an object a frame of a steady glide would build to read one field of.
   */
  private timelineViewportX(): number {
    //a canvas quantity, for timelineViewport's reason
    const firstVisible = this.scrollPosition - this.playheadX() / this.columnSize.width;
    return this.timelineColumnWidth() * firstVisible;
  }

  /**
   * A POINTER-DERIVED POSITION, on the grid the mode asks for: unchanged while smooth scrolling is
   * on, the NEAREST whole column while it is off.
   *
   * ROUND rather than floor, and that is a property rather than a taste: the snap-mode drag sits at
   * any instant exactly where the glide-mode drag would SETTLE to from the same pointer position
   * (settleStageDrag and handleTimelineUp both round), so the release is a no-op instead of a jump
   * and the two modes are related by one equation the tests can state. The cost is that the canvas
   * can lead the finger by up to half a column, which is what snapping to a grid does everywhere.
   *
   * Applied to the position WRITTEN INTO THE MOTION and never to the anchor. An anchor rounded once
   * per move accumulates its own rounding and the canvas walks away from the finger.
   */
  private snapManualPosition(position: number): number {
    return this.state.smoothScroll ? position : Math.round(position);
  }

  /**
   * The column under a canvas x, fractional - the inverse of the offset containerX() applies.
   *
   * `position` defaults to where the canvas IS, which is what every hit test wants. The edge creep
   * passes the position it has just written into the motion and the frame has not applied yet, so
   * the column it publishes is the one the finger will be over once this same frame paints - a
   * crossing computed against the pre-creep offset would name the column one frame behind the
   * pixels.
   */
  private columnAtCanvasX(x: number, position = this.scrollPosition): number {
    return position + (x - this.playheadX()) / this.columnSize.width;
  }

  /** Convert the WheelEvent's declared unit to the screen pixels the stage drag is stated in. */
  private wheelDeltaPx(e: WheelEvent): number {
    if (e.deltaMode === WheelEvent.DOM_DELTA_LINE) return e.deltaY * WHEEL_LINE_PX;
    if (e.deltaMode === WheelEvent.DOM_DELTA_PAGE) return e.deltaY * this.width;
    return e.deltaY;
  }

  /**
   * A SHIFTED wheel's delta, in px. Not wheelDeltaPx: browsers move a shift+wheel's travel onto
   * `deltaX` and zero out `deltaY` (shift is their own "scroll the other axis" convention — see
   * composerInput.wheelIsProVerticalScroll), while some keep `deltaY`, so this reads whichever
   * axis carries it. Page-mode deltas scale by the HEIGHT here, because the axis being scrolled is
   * the vertical one.
   */
  private shiftedWheelDeltaPx(e: WheelEvent): number {
    const delta = e.deltaY !== 0 ? e.deltaY : e.deltaX;
    if (e.deltaMode === WheelEvent.DOM_DELTA_LINE) return delta * WHEEL_LINE_PX;
    if (e.deltaMode === WheelEvent.DOM_DELTA_PAGE) return delta * this.height;
    return delta;
  }

  private cancelWheelSettle(): void {
    if (!this.wheelSettleTimeout) return;
    clearTimeout(this.wheelSettleTimeout);
    this.wheelSettleTimeout = 0;
  }

  /** The hardware has gone quiet: round the direct wheel position and use the normal settle ease. */
  private settleWheel = (): void => {
    this.wheelSettleTimeout = 0;
    const motion = this.motion;
    if (motion.kind !== 'wheeling') return;
    const target = clamp(Math.round(motion.position), 0, this.state.columns.length - 1);
    this.callbacks.selectColumn(target, true, true);
    this.easeTo(target);
  };

  /**
   * THE WHEEL, in two modes:
   *  - With smooth scrolling ON and the transport stopped, the event's pixel delta is applied
   *    DIRECTLY to a fractional column position. There is no interpolation and no added momentum:
   *    the OS/trackpad supplies both cadence and acceleration. Events faster than the renderer's
   *    frame cap coalesce in `wheeling`, exactly like pointer moves coalesce in `dragging`. Each new
   *    floor under the playhead is selected silently, while a 100ms gap ends the gesture and eases
   *    once to the nearest whole column.
   *  - While snapping, or while playback owns the smooth position, the historical one logical
   *    column per event remains. Snap mode arrives immediately; playback changes `selected` and lets
   *    syncScrollSchedule re-anchor the transport rather than fighting it with a manual position.
   *
   * A DRAG OUTRANKS IT: a mouse wheel used with the button held must not replace the pointer's
   * motion and make its eventual release fall through to the sounding click path.
   *
   * ...AND CTRL/META + WHEEL IS THE PRO VIEW'S ZOOM (spec §7, user revision 2026-08-22), which is
   * what a browser delivers for a trackpad PINCH - see composerInput.wheelIsProZoom. The
   * `preventDefault` above is what stops the browser zooming the whole PAGE on that gesture; it was
   * already unconditional here (a plain wheel over this canvas has never scrolled the document
   * either), so the Compressed View is untouched by this branch in both directions: no zoom, and no
   * page zoom over the canvas that it did not already have.
   *
   * ...AND SHIFT + WHEEL IS ITS VERTICAL SCROLL (user, 2026-08-22) — see the branch's own comment
   * and panProCameraBy for the frame-taking rule it shares with the zoom.
   */
  private handleWheel = (e: WheelEvent) => {
    e.preventDefault();
    //A RIGHT DRAG'S CREEP owns the scroll, and the wheel still moves the canvas under the held note
    //(CONTEXT.md: Carried Note) - through the creep's own position, so the two never disagree
    if (this.motion.kind === 'dragging' && this.motion.surface === 'carry') {
      return this.wheelCarryCreep(e);
    }
    if (this.motion.kind === 'dragging') return;
    //...AND SHIFT + WHEEL SCROLLS IT VERTICALLY (user, 2026-08-22). Decided BEFORE the deltaY===0
    //return below, which would otherwise eat the gesture whole: browsers deliver a shifted wheel's
    //travel on deltaX with deltaY zero (see wheelIsProVerticalScroll). Zoom still outranks it —
    //the decision itself refuses ctrl/meta — and in the Compressed View it answers false, where
    //the swapped delta then lands on that same return: a shifted wheel there stays the no-op it
    //has always been.
    if (
      wheelIsProVerticalScroll({
        proView: this.state.proView,
        shiftKey: e.shiftKey,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
      })
    ) {
      this.panProCameraBy(this.shiftedWheelDeltaPx(e));
      return;
    }
    if (e.deltaY === 0) return;
    if (wheelIsProZoom({ proView: this.state.proView, ctrlKey: e.ctrlKey, metaKey: e.metaKey })) {
      //`offsetY` is the pointer's y inside the canvas ELEMENT, which is the canvas' own coordinate
      //space (autoDensity keeps the CSS box the size this class draws in) - the same space a pixi
      //pointer's `globalY` is in, and no layout read to get it
      this.applyProZoom(this.proZoom * wheelZoomFactor(this.wheelDeltaPx(e)), e.offsetY);
      return;
    }

    this.cancelWheelSettle();
    //The notes stage is hidden during capture, and a recording deliberately keeps the frame loop
    //idle (see the recording branch of syncScrollSchedule).
    if (this.state.isRecordingAudio) return;
    const transportOwned = this.state.isPlaying && this.state.smoothScroll;
    if (!this.state.smoothScroll || transportOwned) {
      const from = transportOwned ? this.state.selected : this.scrollPosition;
      const target = clamp(
        Math.round(from) + Math.sign(e.deltaY),
        0,
        this.state.columns.length - 1
      );
      this.callbacks.selectColumn(target, true);
      if (transportOwned) return;
      this.easeTo(target);
      return;
    }

    const previousMotion = this.motion;
    const from = previousMotion.kind === 'wheeling' ? previousMotion.position : this.scrollPosition;
    const position = clamp(
      from + this.wheelDeltaPx(e) / this.columnSize.width,
      0,
      this.state.columns.length - 1
    );
    const publishedColumn =
      previousMotion.kind === 'wheeling' || previousMotion.kind === 'coasting'
        ? previousMotion.publishedColumn
        : this.state.selected;
    const wheelMotion: Extract<Motion, { kind: 'wheeling' }> = {
      kind: 'wheeling',
      position,
      publishedColumn,
    };
    this.enterMotion(wheelMotion);

    const column = Math.floor(position);
    if (column !== wheelMotion.publishedColumn) {
      wheelMotion.publishedColumn = column;
      this.callbacks.selectColumn(column, true);
    }
    this.wheelSettleTimeout = setTimeout(this.settleWheel, WHEEL_SETTLE_IDLE_MS);
  };

  /**
   * A pointer going down on the notes stage. On the ordinary path it records the press and NOTHING
   * else - the drag motion is entered by the first move past DRAG_SLOP_PX (see handleStageSlide),
   * so a click during a playback glide or a wheel's settle ease leaves that motion running.
   *
   * THE CATCH is the one exception: a press during a Coast IS the grab. A Coast is the user's own
   * throw still travelling, and the point of putting a finger on it is to stop it - so the drag is
   * entered here, at the press, with no slop wait, and the canvas freezes on this very frame.
   * snapManualPosition is the identity on this path (a Coast exists only while smooth scrolling is
   * on) and is applied anyway, so every manual position keeps going through the one quantiser. The
   * press's anchorPosition, written just above, is the anchor the whole gesture keeps -
   * handleStageSlide's re-take is for presses that become drags later, and `dragging` being
   * already true skips it. The release of a motionless Catch settles instead of clicking - see
   * handleStageUp.
   *
   * IGNORED OUTRIGHT WHILE ANOTHER POINTER ALREADY OWNS THE SURFACE - see stagePointer's `id`. The
   * hitarea cannot make this decision: pixi hands `contains` a point and no pointerId, so the guard
   * has to live where the event does.
   */
  private handleStageDown = (e: FederatedPointerEvent) => {
    //A RIGHT PRESS IS ITS OWN GESTURE (CONTEXT.md: Carried Note, End Drag) - asked first, because
    //every branch below is about a press that scrolls, pinches or taps, and a right press does none
    //of those. pixi fires `pointerdown` for every mouse button, which is why it is asked at all.
    if (e.button === 2) return this.beginRightPress(e);
    //...UNLESS A DURATION HOLD IS RUNNING, where the second finger SCROLLS instead of pinching
    //(CONTEXT.md: Duration Hold; user revision 2026-08-22). Asked before the pinch, which would
    //otherwise take the same press.
    if (this.beginProHoldScroll(e)) return;
    //A SECOND FINGER IS A PINCH, and it is asked FIRST because the guard below is exactly what used
    //to swallow it (spec §7, user revision 2026-08-22).
    if (this.beginProPinch(e)) return;
    if (this.stagePointer || this.state.isRecordingAudio) return;
    //A press keeps ordinary click semantics, but the wheel's idle timer must not move the canvas
    //under it later. Begin the same settle now; a move past slop will replace that ease with a drag.
    if (this.motion.kind === 'wheeling') {
      this.cancelWheelSettle();
      this.settleWheel();
    }
    this.stagePointer = {
      id: e.pointerId,
      x: e.globalX,
      y: e.globalY,
      anchorPosition: this.scrollPosition,
      anchorCameraY: this.cameraY,
      moved: false,
      samples: [{ x: e.globalX, t: this.now() }],
      //only a mouse: the grip is a hover affordance, and a finger's drag is the canvas' scroll
      endHandle:
        e.pointerType === 'mouse' && this.motion.kind !== 'coasting'
          ? this.endHandlePressAt(e.globalX, e.globalY)
          : null,
    };
    this.proPressConsumed = false;
    //the Catch - see the doc block
    const catching = this.motion.kind === 'coasting';
    if (catching) {
      this.enterMotion({
        kind: 'dragging',
        surface: 'stage',
        position: this.snapManualPosition(this.scrollPosition),
      });
    }
    //THE PRO VIEW'S LONG PRESS starts counting here - or does not, which is composerInput's rule
    //and not this file's: a Catch arms nothing, and neither does a press made while the keyboard
    //sheet is up, where the release is a dismissal (see stagePressArmsLongPress).
    if (
      stagePressArmsLongPress({
        proView: this.state.proView,
        catching,
        sheetRaised: this.state.keyboardRaised,
      })
    ) {
      this.proLongPressTimeout = setTimeout(this.fireProLongPress, COMPOSER_LONG_PRESS_MS);
    }
  };

  /**
   * A SECOND POINTER ON THE NOTES STAGE BECOMES A PINCH (spec §7, user revision 2026-08-22).
   *
   * @returns whether this press was taken as the start of one, in which case handleStageDown does
   * nothing else with it.
   *
   * IT WAS A GUARD CASE, and the guard is still right about what it was guarding: the composer has
   * ONE scroll position, so a second finger cannot be a second drag - it could only corrupt the
   * first one's anchor (see stagePointer's `id`). What it can be is the other end of a pinch, which
   * is a gesture about the frame rather than about the scroll, so it takes the surface over from the
   * drag instead of competing with it:
   *  - THE FIRST FINGER STOPS BEING A TAP. `moved` is what composerInput.stageReleaseIntent asks, so
   *    setting it here is what makes "a pinch is never a drag, a tap or an edit" true at the release
   *    end as well - and the pending long press goes with it.
   *  - A DRAG ALREADY UNDER WAY IS SETTLED, at once and with no Flick: the canvas stops where the
   *    hand had it (a settle rounds to the nearest column, which is what a drag's release does) and
   *    the pinch starts from a still canvas rather than fighting a Coast.
   *  - THE SHEET IS NOT DISMISSED and nothing is edited. Pinching with the keyboard up is allowed
   *    and means only what it says; the dismissal is a settled TAP, which this press can no longer
   *    become.
   */
  private beginProPinch(e: FederatedPointerEvent): boolean {
    const first = this.stagePointer;
    if (!this.state.proView || this.state.isRecordingAudio) return false;
    if (!first || this.proPinch || e.pointerId === first.id) return false;
    //NEVER WHILE A DURATION HOLD IS RUNNING (CONTEXT.md: Duration Hold). The second finger was taken
    //by beginProHoldScroll before this was asked; this is the THIRD, and it must not be able to
    //start a pinch against the finger holding the popover open - which would settle that hold's
    //press into a gesture it can no longer be.
    if (this.proPressConsumed || this.proHoldScroll) return false;
    first.moved = true;
    this.cancelProLongPress();
    const motion = this.motion;
    if (motion.kind === 'dragging' && motion.surface === 'stage') this.settleStageDrag();
    this.proPinch = {
      a: { id: first.id, x: first.x, y: first.y },
      b: { id: e.pointerId, x: e.globalX, y: e.globalY },
      distance: pinchSpan(first, { x: e.globalX, y: e.globalY }).distance,
    };
    return true;
  }

  /**
   * ONE FRAME OF A PINCH: move whichever finger reported, and zoom by how much the two have spread
   * since they were last measured, anchored at the point between them.
   *
   * INCREMENTAL rather than measured from the gesture's start, which is what makes the clamp feel
   * right at both ends: a pinch that has reached 3x and reverses starts shrinking on the next frame
   * instead of first having to give back the spread it was never allowed to apply.
   */
  private slideProPinch(e: FederatedPointerEvent): void {
    const pinch = this.proPinch;
    if (!pinch) return;
    const finger =
      e.pointerId === pinch.a.id ? pinch.a : e.pointerId === pinch.b.id ? pinch.b : null;
    if (!finger) return;
    finger.x = e.globalX;
    finger.y = e.globalY;
    const span = pinchSpan(pinch.a, pinch.b);
    const factor = pinchZoomFactor(pinch.distance, span.distance);
    pinch.distance = span.distance;
    this.applyProZoom(this.proZoom * factor, span.centerY);
  }

  /**
   * THE PINCH IS OVER, whichever finger left first - and the gesture takes the whole press record
   * with it.
   *
   * The remaining finger is NOT handed back the drag: it never pressed with a drag's intent, its
   * anchor belongs to a canvas that has since been rescaled, and picking a scroll up mid-pinch is
   * exactly the corruption the second-pointer guard exists to prevent. Clearing `stagePointer` also
   * makes its own eventual release mean nothing (composerInput.stageReleaseIntent's `pressed`), so
   * lifting two fingers cannot edit a cell.
   */
  private endProPinch(): void {
    this.proPinch = null;
    this.stagePointer = null;
    //a no-op in practice - a pinch cannot begin while a hold is running, the second finger scrolls
    //instead (beginProHoldScroll) - and stated through the one exit so the flag has a single owner
    this.endProHold();
    this.cancelProLongPress();
  }

  /**
   * A SECOND FINGER LANDING DURING A DURATION HOLD TAKES THE SCROLL (see proHoldScroll).
   *
   * @returns whether this press was taken as one, in which case handleStageDown does nothing else
   * with it - the hold's own finger keeps the stage record, its origin, and the popover.
   */
  private beginProHoldScroll(e: FederatedPointerEvent): boolean {
    const first = this.stagePointer;
    if (!this.state.proView || this.state.isRecordingAudio) return false;
    if (!this.proPressConsumed || !first || this.proHoldScroll) return false;
    if (e.pointerId === first.id) return false;
    this.proHoldScroll = { id: e.pointerId, x: e.globalX, anchorPosition: this.scrollPosition };
    return true;
  }

  /**
   * ONE FRAME OF THAT SCROLL: handleStageSlide's own arithmetic, over this finger's record.
   *
   * The same offset-from-the-anchor rule, the same re-anchor at either end of the song, the same
   * quantiser, and the same "publish the FLOOR, once per column crossed" - which is the point of the
   * whole gesture: every crossing reaches Composer.svelte as a selectColumn, and a running Duration
   * Hold turns each one into a column of span (CONTEXT.md: Duration Hold).
   *
   * What it deliberately does NOT do is record Flick samples or touch `moved`: this finger's release
   * settles the canvas and can never Coast, tap or edit.
   */
  private slideProHoldScroll(e: FederatedPointerEvent): void {
    const scroll = this.proHoldScroll;
    if (!scroll) return;
    const lastColumn = this.state.columns.length - 1;
    const raw = scroll.anchorPosition + (scroll.x - e.globalX) / this.columnSize.width;
    const clamped = clamp(raw, 0, lastColumn);
    if (clamped !== raw) {
      scroll.x = e.globalX;
      scroll.anchorPosition = clamped;
    }
    const position = this.snapManualPosition(clamped);
    const motion = this.motion;
    if (motion.kind === 'dragging' && motion.surface === 'stage') motion.position = position;
    else this.enterMotion({ kind: 'dragging', surface: 'stage', position });
    const column = Math.floor(position);
    if (column !== this.state.selected) this.callbacks.selectColumn(column, true);
  }

  /** That finger left: the canvas settles where it got to, exactly as a one-finger drag's release does. */
  private endProHoldScroll(): void {
    if (!this.proHoldScroll) return;
    this.proHoldScroll = null;
    //no release record, so no Flick: a scroll made with the other hand still on a popover is not a throw
    this.settleStageDrag();
  }

  /**
   * THE DURATION HOLD IS OVER (CONTEXT.md: Duration Hold), told once to whoever took it. Every path
   * that ends the press this canvas consumed goes through here rather than clearing the flag itself,
   * which is what makes "exactly once per taken hold" true of a release, a cancel and a blur alike.
   */
  private endProHold(): void {
    if (!this.proPressConsumed) return;
    this.proPressConsumed = false;
    this.callbacks.onProCellLongPressEnd();
  }

  /** Drop any pending long press. Every path that ends or invalidates a press calls this. */
  private cancelProLongPress(): void {
    if (!this.proLongPressTimeout) return;
    clearTimeout(this.proLongPressTimeout);
    this.proLongPressTimeout = 0;
  }

  /**
   * THE HOLD CAME GOOD: resolve the cell still under the motionless pointer and offer it to
   * Composer.svelte, which answers whether it took it (see onProCellLongPress).
   *
   * Resolved NOW rather than at the press, from the press point and the LIVE scroll position: the
   * pointer cannot have moved (movement past the slop cancelled this), but the canvas under it can
   * have - a settle ease started before the press is still arriving - and the cell the user is
   * looking at is the one under the finger at this instant.
   */
  private fireProLongPress = (): void => {
    this.proLongPressTimeout = 0;
    const pointer = this.stagePointer;
    if (!pointer || !this.state.proView || this.state.isRecordingAudio) return;
    const target = this.proTapTargetAt(pointer.x, pointer.y);
    if (!target) return;
    const rect = this.proCellScreenRect(target);
    if (!rect) return;
    this.proPressConsumed = this.callbacks.onProCellLongPress(target.column, target.number, rect);
  };

  /**
   * THE STAGE DRAG, on the grid `smoothScroll` asks for: with it ON the canvas follows the pointer
   * continuously, in pixels rather than whole columns; with it OFF the position is quantised to the
   * nearest column and the canvas steps once per column crossed. snapManualPosition is the whole of
   * that difference, and it is applied to the position but never to the anchor.
   *
   * It paints nothing. The position is written into the motion and the frame applies it, which is
   * what keeps a pointer stream faster than the frame rate from producing a render per event.
   *
   * `selectColumn` is called with the FLOOR of the position, and only when that floor changes -
   * at most once per column crossed. Floor because the playhead marks the START of the column it is
   * in, so at position 40.9 the column under the line is 40 and `selected` must agree with the line
   * at every instant. (The release rounds instead - see settleStageDrag.) While snapping, the
   * position is already whole and the floor is the identity.
   */
  private handleStageSlide = (e: FederatedPointerEvent) => {
    //A MOUSE moving with no button down is a hover, and two things on the stage answer one: the
    //add-page button, and a note's end handle (CONTEXT.md: End Drag)
    if (e.pointerType === 'mouse') {
      const idle = !this.stagePointer && !this.rightPress;
      this.setAddPageHover(idle && this.addPageHitAt(e.globalX, e.globalY));
      this.setHoverGrip(idle ? this.hoverGripAt(e.globalX, e.globalY) : null);
    }
    //A PINCH OWNS BOTH FINGERS' MOVES, and it is asked before the id guard below - which would drop
    //the second finger's stream as "a pointer that is not holding the drag"
    if (this.proPinch) return this.slideProPinch(e);
    //...and so does a DURATION HOLD'S SECOND FINGER, for the same reason: the id guard below knows
    //only about the finger holding the popover open (see proHoldScroll)
    if (this.proHoldScroll && e.pointerId === this.proHoldScroll.id) {
      return this.slideProHoldScroll(e);
    }
    const pointer = this.stagePointer;
    //a move from a pointer that is not the one holding the drag would be measured against an anchor
    //it never pressed at - see stagePointer's `id`
    if (!pointer || e.pointerId !== pointer.id) return;
    //A CONSUMED HOLD OWNS THE REST OF ITS PRESS (spec §7, user revision 2026-08-22): the duration
    //popover is open under this finger, and horizontal travel from the press origin IS the span
    //edit - the keyboard's own drag-after-hold, arriving from the canvas. Before the Flick memory
    //and before every gesture gate, because none of them may see these moves: the press can no
    //longer become a pan or a drag, and its release is already 'nothing'
    //(stageReleaseIntent's longPressConsumed), so no motion state is left half-entered.
    if (this.proPressConsumed) {
      this.callbacks.onProCellLongPressDrag(e.globalX - pointer.x);
      return;
    }
    //A LEFT PRESS ON AN END HANDLE that moves past the slop is an END DRAG, not a scroll (CONTEXT.md:
    //End Drag): asked before any drag can start, so the canvas never moves under it
    if (
      pointer.endHandle &&
      this.motion.kind !== 'dragging' &&
      (Math.abs(e.globalX - pointer.x) > DRAG_SLOP_PX ||
        Math.abs(e.globalY - pointer.y) > DRAG_SLOP_PX)
    ) {
      return this.endDragFromLeftPress(pointer.id, pointer.x, pointer.y, pointer.endHandle, e);
    }
    // THE FLICK'S MEMORY, fed before anything can return: the pre-slop moves belong in it too -
    // the first DRAG_SLOP_PX of a throw carries part of its speed, and a short sharp flick spends
    // most of its samples there. Pruned at every push, so the array is bounded by the window
    // rather than by the gesture's length - see FLICK_WINDOW_MS.
    const sampleMs = this.now();
    pointer.samples.push({ x: e.globalX, t: sampleMs });
    while (pointer.samples[0].t < sampleMs - FLICK_WINDOW_MS) pointer.samples.shift();
    const motion = this.motion;
    const dragging = motion.kind === 'dragging' && motion.surface === 'stage';
    // THE PRO VIEW'S GESTURE GATE, on the same slop and in EITHER axis: past it the press stops
    // being a tap (a tap EDITS there) and the pending long press is off. Recorded even while the
    // frame is locked, where the vertical half moves nothing - a press that visibly travelled is not
    // a hold in either state. The Compressed View writes nothing here and keeps the horizontal-only
    // test below, so a vertical wander still releases as the click it always did.
    if (
      this.state.proView &&
      !pointer.moved &&
      (Math.abs(e.globalX - pointer.x) > DRAG_SLOP_PX ||
        Math.abs(e.globalY - pointer.y) > DRAG_SLOP_PX)
    ) {
      pointer.moved = true;
      this.cancelProLongPress();
    }
    if (!dragging) {
      //UNLOCKED, either axis starts the drag: a straight-down pan has no horizontal component at all
      //and must still take the canvas with it. Locked (and compressed), the test is the horizontal
      //one it has always been.
      if (this.proPanning() ? !pointer.moved : Math.abs(e.globalX - pointer.x) <= DRAG_SLOP_PX)
        return;
      // THE ANCHOR IS TAKEN HERE, at the instant the drag actually starts, and not at the press.
      // The press is not the grab - the slop test above is - and whatever was already moving the
      // canvas keeps writing the position in between: a glide, or a wheel settle. Anchoring on the
      // press gives all of that back on the first drag frame, measured at 0.41 columns backward for
      // a 0.4-column hesitation on a playing song, which is the most ordinary way to use the
      // gesture. `this.scrollPosition` is what is on screen, which is the thing a finger grabs.
      // (A Catch never gets here: its press already entered the drag, so `dragging` above is true
      // and the press's anchor stands - which is right, the canvas froze at exactly that value.)
      pointer.anchorPosition = this.scrollPosition;
      //...and the CAMERA's anchor beside it, on the axis the unlocked Pro View just gained. A zone
      //ease still running is the vertical counterpart of the glide above: the hand grabs what is on
      //screen, so the ease is dropped here rather than fought for the length of the drag.
      if (this.proPanning()) {
        pointer.anchorCameraY = this.cameraY;
        this.cameraEase = null;
      }
    }
    const lastColumn = this.state.columns.length - 1;
    const raw = pointer.anchorPosition + (pointer.x - e.globalX) / this.columnSize.width;
    const clamped = clamp(raw, 0, lastColumn);
    // RE-ANCHORED at either end: without this, dragging past the end and back leaves a dead zone
    // the size of the overshoot before the canvas moves again. On the CONTINUOUS value, before the
    // quantiser below - see snapManualPosition for why the anchor is never rounded.
    if (clamped !== raw) {
      pointer.x = e.globalX;
      pointer.anchorPosition = clamped;
    }
    const position = this.snapManualPosition(clamped);
    if (dragging) motion.position = position;
    else this.enterMotion({ kind: 'dragging', surface: 'stage', position });
    // THE VERTICAL HALF OF AN UNLOCKED DRAG (spec §7), and it is applied HERE rather than written
    // into the motion for the frame to pick up: a camera move repaints the drawn window (see
    // applyCameraY) instead of translating a container, so there is nothing for a frame to
    // interpolate - and the browser already coalesces pointermoves to about one per frame. Clamped
    // to the axis' own travel, which is what stops the pan at either end.
    if (this.proPanning()) {
      const target = clampCameraY({
        axis: this.proAxis(),
        rowHeight: this.proRowHeightPx(),
        notesRegionHeight: this.height,
        cameraY: pointer.anchorCameraY - (e.globalY - pointer.y),
      });
      if (target !== this.cameraY) this.applyCameraY(target);
    }
    // With smooth scrolling off the position is already integral, so this floor is the identity.
    // What it does NOT do on its own is keep the mark and the canvas together: this call reaches
    // Svelte and comes back as an update, while the position written above reaches the screen on
    // the next frame, and the two orders are not the same picture. onMotionFrame and update() are
    // where that is resolved - see both.
    const column = Math.floor(position);
    // NOT FREE, and left as it is deliberately: Composer.svelte's selectColumn ALSO extends the
    // tools selection while that panel is open, which replaces `selectedColumns` and so lands on
    // needsUnconditionalRepaint - a full window repaint plus a whole timeline rebuild, once per
    // column crossed. That is what dragging with the tools panel open has always done; making the
    // drag able to say "move the cursor, do not extend the selection" would need a third argument
    // on ComposerRendererCallbacks and would change what the gesture means.
    if (column !== this.state.selected) this.callbacks.selectColumn(column, true);
  };

  /**
   * A pointer coming up over the notes stage: a drag settles, a press that never became one is a
   * CLICK and picks the column under it.
   *
   * A click is a pick rather than a scroll, so it snaps - and `selectColumn` here is called WITHOUT
   * `ignoreAudio`, so the clicked column sounds at once; easing the canvas to a column the user has
   * already heard would put the picture behind the sound.
   *
   * A CATCH RELEASES AS A DRAG even when the pointer never moved: the press itself entered
   * `dragging` (see handleStageDown), so the branch below routes it to settleStageDrag - round
   * plus ease, nothing sounds. That is the one ratified exception to "a stationary press and
   * release is a click", and it holds only during a Coast: the press was aimed at a canvas in
   * motion, so the column under the release point is an accident of where the Coast was stopped.
   *
   * THE RELEASE RECORD IS CAPTURED BEFORE THE NULL, which is the only order that works: the Flick
   * decision reads the press record's samples, and the field must be cleared before anything else
   * runs (testStageHitarea answers the whole canvas while it is set). A pixi pointerup is a real
   * release, so it passes `mayCoast: true` - the window backstop is the one that has to say no
   * (see resetPointerDown).
   */
  private handleStageUp = (e: FederatedPointerEvent) => {
    //A RIGHT RELEASE IS NEVER A CLICK: the right press's own window listener ends it (and a press
    //refused at the down - the song playing, say - must not reach the "no press recorded" path
    //below, which picks a column in the Compressed View)
    if (e.button === 2 || this.rightPress) return;
    //A PINCH ENDS ON THE FIRST FINGER TO LEAVE, whichever it is - asked before the id guard below,
    //which would drop the second finger's release and leave the pinch running against a hand that
    //is no longer there
    if (this.proPinch) return this.endProPinch();
    //A DURATION HOLD'S SECOND FINGER LEAVING ends its scroll and NOTHING ELSE: the hold, its press
    //record and the popover are the other finger's, and they stay (CONTEXT.md: Duration Hold)
    if (this.proHoldScroll && e.pointerId === this.proHoldScroll.id) {
      return this.endProHoldScroll();
    }
    //...and the HOLD'S OWN finger leaving while that scroll is still running ends the hold and
    //nothing else: the canvas goes on following the finger that is still down, so settling here
    //would round the scroll out from under it.
    if (this.proHoldScroll && this.stagePointer && e.pointerId === this.stagePointer.id) {
      this.stagePointer = null;
      this.cancelProLongPress();
      this.endProHold();
      return;
    }
    //a release from a pointer that never owned the press is not this gesture ending - see
    //stagePointer's `id`. It must not settle the drag under the finger still holding it, and it must
    //not take the click path below, which SOUNDS the column it lands on.
    if (this.stagePointer && e.pointerId !== this.stagePointer.id) return;
    const pointer = this.stagePointer;
    const release = pointer
      ? { samples: pointer.samples, atMs: this.now(), mayCoast: true }
      : undefined;
    this.stagePointer = null;
    this.cancelProLongPress();
    const consumed = this.proPressConsumed;
    this.endProHold();
    const motion = this.motion;
    //WHAT THIS RELEASE MEANS, in one pure decision shared by both views - see stageReleaseIntent for
    //each outcome and for why the Compressed View asks nothing of the two Pro View flags.
    const intent = stageReleaseIntent({
      proView: this.state.proView,
      becameDrag: motion.kind === 'dragging' && motion.surface === 'stage',
      pressed: pointer !== null,
      moved: pointer?.moved ?? false,
      longPressConsumed: consumed,
      sheetRaised: this.state.keyboardRaised,
    });
    if (intent === 'settle-drag') return this.settleStageDrag(release);
    if (intent === 'nothing') return;
    //the sheet goes down and the cell under the finger is never resolved: dismissing IS the whole
    //of this release (spec §2), so nothing else can also happen on it
    if (intent === 'dismiss-sheet') return this.callbacks.onKeyboardDismiss();
    //THE PAGE THE BUTTON JUST ADDED is under the finger now - see ADD_PAGE_TAP_GUARD_MS. Only the
    //two taps are dropped: a drag settled above, and a dismissal is harmless.
    if (this.now() < this.addPageGuardUntil) return;
    //A TAP ON THE ADD-PAGE BUTTON adds a page and resolves nothing under it, in both views. A
    //release with no press of its own (`pointer` null) is not a tap on anything.
    if (pointer && this.addPageHitAt(e.globalX, e.globalY)) return this.addPage();
    if (intent === 'cell-tap') {
      //A TAP ON THE SHOWN ARROW IS NAVIGATION, NOT AN EDIT (spec §7, user addition 2026-08-27):
      //it brings the zone to the middle of the region and the cell under it is never resolved -
      //the same precedence the row-label strip's band has, decided in the same place
      if (this.proArrowTapAt(e.globalX, e.globalY)) return this.centerProZoneCamera();
      const target = this.proTapTargetAt(e.globalX, e.globalY);
      //the dispatch itself is Composer.svelte's: this class resolved the cell and stops there
      if (target) this.callbacks.onProCellTap(target.column, target.number);
      return;
    }
    // The column the pointer is actually OVER, inverted through the live scroll position rather
    // than derived from `selected` and a fixed slot. The two agree whenever the scroll is at
    // rest; during a glide the canvas sits a fraction of a column past `selected`'s start, and
    // this is what makes a click land where it was aimed.
    const clicked = Math.floor(this.columnAtCanvasX(e.globalX));
    if (clicked === this.state.selected) return;
    this.callbacks.selectColumn(clamp(clicked, 0, this.state.columns.length - 1));
  };

  // ── the add-page button (ADD_PAGE_FILL_ALPHA) ────────────────────────────────────────────────

  /**
   * Whether the button is on the stage at all: wherever the columns are (a cache, no recording -
   * drawNotesStage's own gate) and the song takes edits. Read off the current state, so the hit test
   * and the drawing can never disagree about it.
   */
  private addPageShown(): boolean {
    return Boolean(this.cache?.cache) && !this.state.isRecordingAudio && !this.state.songLocked;
  }

  /** One page, in px: counterLimit columns, which is what the button appends. */
  private addPagePageWidth(): number {
    return this.counterLimit() * this.columnSize.width;
  }

  /**
   * THE CARD'S RECT, in the container's own coordinates: x from the last column's right edge (the
   * container's own x) and exactly one page wide, so the ghost columns inside it are the real ones'
   * width; y as far as the columns reach, the way a column's is: the notes region, and in the Pro
   * View the Column Ruler's band above it as well, where the columns bleed (proGeometry's
   * `topBleed`; the band paints no backing of its own, so the page shows through it like they do).
   */
  private addPageRect(): { left: number; right: number; top: number; bottom: number } {
    return { left: 0, right: this.addPagePageWidth(), top: this.addPageTop(), bottom: this.height };
  }

  /** The card's top: addPageRect's, read alone by the frame, which builds no rect to compare. */
  private addPageTop(): number {
    return this.state.proView ? -COLUMN_RULER_HEIGHT : 0;
  }

  /**
   * PUT THE BUTTON WHERE THE SONG ENDS: the container's x on the last column's right edge, read off
   * the offset notesColumnsContainer was just given (so the two cannot drift a frame apart), and the
   * plus in the card's middle, where it stays however much of the card is on screen
   * (ADD_PAGE_FILL_ALPHA's block): the card scrolls in with the plus on it. The card's middle in y
   * is the middle of the canvas' height it covers, so the Pro View's camera never moves the plus.
   *
   * Called from applyScrollPosition (every frame that moves the columns: a few number writes) and
   * from drawNotesStage (every repaint, which is where a resize, a theme edit, a view switch, a page
   * added or a lock flip arrive); the GraphicsContexts are rebuilt only when the rect or the ink
   * they were drawn at moved.
   *
   * THE FRAME BUILDS NOTHING HERE: the rect is compared as four numbers against the one it was
   * drawn at, and is built as an object (addPageRect) only on the call that redraws it, and the
   * plus' middle is written from the same numbers addPageMiddle states it with.
   */
  private syncAddPage(): void {
    const shown = this.addPageShown();
    this.addPageContainer.visible = shown;
    this.addPagePlusLayer.visible = shown;
    if (!shown) {
      this.setAddPageHover(false);
      return;
    }
    const right = this.addPagePageWidth();
    const top = this.addPageTop();
    const bottom = this.height;
    const ink = this.theme.pro.stripText;
    //with the rect's width, the column width decides how many dividers it holds (a page of 12
    //columns and one of 16 can be equally wide)
    const columnWidth = this.columnSize.width;
    const backing = this.theme.main.background;
    const drawn = this.addPageDrawn;
    if (
      !drawn ||
      drawn.left !== 0 ||
      drawn.right !== right ||
      drawn.top !== top ||
      drawn.bottom !== bottom ||
      drawn.ink !== ink ||
      drawn.backing !== backing ||
      drawn.columnWidth !== columnWidth
    ) {
      const card = this.addPageRect();
      this.addPageDrawn = { ...card, ink, backing, columnWidth };
      this.drawAddPage(card, ink, backing, columnWidth);
    }
    const x = this.notesColumnsContainer.x + this.state.columns.length * this.columnSize.width;
    this.addPageContainer.x = x;
    this.addPagePlusLayer.x = x;
    //addPageMiddle's statement, for the card at (0, top, right, bottom)
    this.addPagePlus.x = right / 2;
    this.addPagePlus.y = (top + bottom) / 2;
  }

  /**
   * The card at its rect (addPageRect) with its ghost columns, and the plus at its own origin so
   * syncAddPage places it by `x`/`y` alone; its size follows the notes region's height (the Pro
   * View's ruler bleed above it does not grow it). The plus is ONE polygon rather than two crossing
   * bars: two translucent bars would blend twice where they overlap and print a darker square in
   * the middle.
   *
   * THE PLUS STANDS ON A BACKING of the card's own colour (the canvas' clear colour, `backing`,
   * under the card's tint), so the ghost column line that runs down the page's middle - a bar edge,
   * since a page is a whole number of bars - stops around it instead of striking through it. The
   * backing is drawn in the CARD, at the spot syncAddPage puts the plus (addPageMiddle): it belongs
   * under the zone's dim with the line it hides, while the plus is on the layer over the dim.
   */
  private drawAddPage(
    card: { left: number; right: number; top: number; bottom: number },
    ink: number,
    backing: number,
    columnWidth: number
  ): void {
    const graphics = this.addPageCard;
    const height = card.bottom - card.top;
    graphics.clear();
    graphics
      .rect(card.left, card.top, card.right - card.left, height)
      .fill({ color: ink, alpha: ADD_PAGE_FILL_ALPHA });
    //THE GHOST COLUMNS: a dotted line on every column edge from the top of the card to its bottom,
    //one fill per strength. Dashes rather than a stroke pattern because pixi strokes have none. The
    //left edge is the last real column's own; the right one is the page's last bar line, which
    //marks where the page ends now that no border does.
    const count = Math.round((card.right - card.left) / columnWidth);
    const bar = this.state.beatMarks > 0 ? this.state.beatMarks : count;
    const period = ADD_PAGE_DASH + ADD_PAGE_DASH_GAP;
    for (const onBar of [false, true]) {
      let drew = false;
      for (let column = 1; column <= count; column++) {
        if ((column % bar === 0 || column === count) !== onBar) continue;
        const x = card.left + column * columnWidth - ADD_PAGE_DIVIDER_WIDTH / 2;
        for (let y = card.top; y < card.bottom; y += period) {
          graphics.rect(x, y, ADD_PAGE_DIVIDER_WIDTH, Math.min(ADD_PAGE_DASH, card.bottom - y));
        }
        drew = true;
      }
      if (drew) {
        graphics.fill({
          color: ink,
          alpha: onBar ? ADD_PAGE_BAR_DIVIDER_ALPHA : ADD_PAGE_DIVIDER_ALPHA,
        });
      }
    }
    const size = clamp(
      this.height * ADD_PAGE_PLUS_HEIGHT_FRACTION,
      ADD_PAGE_PLUS_MIN,
      ADD_PAGE_PLUS_MAX
    );
    const h = size / 2;
    const k = Math.max(1.5, (size * ADD_PAGE_PLUS_THICKNESS) / 2);
    const pad = size * ADD_PAGE_PLUS_BACKING;
    const middle = addPageMiddle(card);
    const backingLeft = middle.x - h - pad;
    const backingTop = middle.y - h - pad;
    const backingSize = size + 2 * pad;
    graphics
      .roundRect(backingLeft, backingTop, backingSize, backingSize, ADD_PAGE_RADIUS)
      .fill({ color: backing, alpha: 1 })
      .roundRect(backingLeft, backingTop, backingSize, backingSize, ADD_PAGE_RADIUS)
      .fill({ color: ink, alpha: ADD_PAGE_FILL_ALPHA });
    const plus = this.addPagePlus;
    plus.clear();
    //the same quadratic rounding the Pro View's arrow uses, for the same reason (drawProArrows)
    plus.roundShape(
      [
        { x: -k, y: -h },
        { x: k, y: -h },
        { x: k, y: -k },
        { x: h, y: -k },
        { x: h, y: k },
        { x: k, y: k },
        { x: k, y: h },
        { x: -k, y: h },
        { x: -k, y: k },
        { x: -h, y: k },
        { x: -h, y: -k },
        { x: -k, y: -k },
      ],
      k * 0.6,
      true
    );
    plus.fill({ color: ink, alpha: ADD_PAGE_PLUS_ALPHA });
  }

  /**
   * WHETHER A POINTER AT THESE CANVAS COORDINATES IS ON THE BUTTON: the card as it was last drawn,
   * cut at the canvas' edges. Nothing past its left edge: that is the last column. Nothing above
   * the notes region either: in the Pro View the card reaches up behind the Column Ruler, and a
   * press there is the ruler's (testRulerHitarea), as it is over the real columns.
   */
  private addPageHitAt(canvasX: number, canvasY: number): boolean {
    const card = this.addPageDrawn;
    if (!this.addPageContainer.visible || !card) return false;
    const x = this.addPageContainer.x;
    if (canvasX < Math.max(x + card.left, 0) || canvasX > Math.min(x + card.right, this.width)) {
      return false;
    }
    const y = canvasY - composerNotesRegionY(this.state.proView, this.timelineHeight);
    return y >= Math.max(card.top, 0) && y <= card.bottom;
  }

  /** The mouse hover: the button comes to full alpha and the cursor becomes a pointer. */
  private setAddPageHover(hovered: boolean): void {
    if (hovered === this.addPageHovered) return;
    this.addPageHovered = hovered;
    const alpha = hovered ? 1 : ADD_PAGE_IDLE_ALPHA;
    this.addPageContainer.alpha = alpha;
    this.addPagePlusLayer.alpha = alpha;
    this.syncStageCursor();
    this.requestRender();
  }

  /** The mouse left the stage, past the button's right edge (the canvas') included. */
  private handleStageOut = (e: FederatedPointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    this.setAddPageHover(false);
    this.setHoverGrip(null);
  };

  /**
   * THE STAGE'S ONE CURSOR, from everything that asks for one: a pointer over the add-page button, a
   * horizontal resize arrow over a note's end handle and for the length of an End Drag, a closed
   * hand while a note is carried.
   */
  private syncStageCursor(): void {
    const press = this.rightPress;
    const cursor = this.addPageHovered
      ? 'pointer'
      : press?.moved
        ? press.kind === 'end'
          ? 'ew-resize'
          : 'grabbing'
        : this.hoverGrip?.active
          ? 'ew-resize'
          : 'default';
    if (this.notesColumnsContainer.cursor === cursor) return;
    this.notesColumnsContainer.cursor = cursor;
    //applied now rather than on pixi's next hit test, which is a move away: a carry ending under a
    //still mouse must not keep showing the closed hand
    this.notesApp?.renderer.events?.setCursor(cursor);
  }

  /** Show the end grip a hovering mouse earns (or none) - redrawn and re-cursored only on a change. */
  private setHoverGrip(
    grip: { column: number; span: number; row: number; active: boolean } | null
  ): void {
    const current = this.hoverGrip;
    if (
      current === grip ||
      (current &&
        grip &&
        current.column === grip.column &&
        current.span === grip.span &&
        current.row === grip.row &&
        current.active === grip.active)
    )
      return;
    this.hoverGrip = grip;
    this.syncStageCursor();
    //a right drag owns the layer while it runs, and draws its own grip
    if (this.rightPress?.moved) return;
    this.drawCarry();
    this.requestRender();
  }

  // ── the right press (CONTEXT.md: Carried Note, End Drag) ──────────────────────────────────────
  //
  // A right press in either view toggles the cell it lands on; moved past the drag slop it carries
  // a note (a new one, or the current track's note it landed on) or, from a note's end handle, drags
  // its end. The song is untouched until the release, which makes ONE call to Composer.svelte. The
  // rules themselves are rightPress.ts'; what is here is the pointer, the canvas and the drawing.

  /** The current track's rows in this view, at its Basepoint - rebuilt only when one of those moves. */
  private carryRowsFor(trackIndex: number): CarryRows | null {
    const instrument = this.state.instruments[trackIndex];
    if (!instrument) return null;
    const pitch = effectiveTrackPitch(instrument, this.state.songPitch);
    const axis = this.state.proView ? this.proAxis() : null;
    const key = `${axis ? `pro ${axis.min} ${axis.max}` : 'grid'} ${instrument.name} ${pitch}`;
    if (this.carryRowsMemo?.key === key) return this.carryRowsMemo.rows;
    const rows = axis
      ? proCarryRows(instrument.name, pitch, axis)
      : compressedCarryRows(instrument.name, pitch);
    this.carryRowsMemo = { key, rows };
    return rows;
  }

  /** One display row's height in px: an axis row in the Pro View, a Song-Grid slot in the Compressed. */
  private carryRowHeight(): number {
    return this.state.proView ? this.proRowHeightPx() : this.columnSize.height / NOTES_PER_COLUMN;
  }

  /**
   * THE CELL UNDER A CANVAS POINT: its column, how far across that column (0 at its left edge) and
   * its display row - or null off the notes (the pitch strip, past the song's end, off the axis).
   *
   * `clampToStage` is a carry's version of the question. The pointer can be anywhere by then - over
   * the side panels, above the ruler, off the window - and the note stands on the nearest cell of
   * the stage instead: the edge column past either side, the top or bottom visible row beyond them.
   */
  private rightCellAt(
    canvasX: number,
    canvasY: number,
    clampToStage: boolean
  ): { column: number; fraction: number; row: number } | null {
    const pro = this.state.proView;
    const rowHeight = this.carryRowHeight();
    const last = this.state.columns.length - 1;
    if (!(rowHeight > 0) || !(this.columnSize.width > 0) || last < 0) return null;
    const left = pro ? proStripWidth(rowHeight) : 0;
    let x = canvasX;
    let y = canvasY - composerNotesRegionY(pro, this.timelineHeight);
    if (clampToStage) {
      x = clamp(x, left, Math.max(left, this.width - 1));
      y = clamp(y, 0, Math.max(0, this.height - 1));
    } else if (x < left || x > this.width || y < 0 || y >= this.height) {
      return null;
    }
    const position = this.columnAtCanvasX(x);
    let column = Math.floor(position);
    if (clampToStage) column = clamp(column, 0, last);
    else if (column < 0 || column > last) return null;
    const rowCount = pro ? this.proAxis().rowCount : NOTES_PER_COLUMN;
    let row = Math.floor((y + (pro ? this.cameraY : 0)) / rowHeight);
    if (clampToStage) row = clamp(row, 0, rowCount - 1);
    else if (row < 0 || row >= rowCount) return null;
    return { column, fraction: position - column, row };
  }

  /**
   * WHAT A RIGHT PRESS AT THIS POINT IS ABOUT: the cell, the current track's note on it (by any
   * cell of its span) and whether the point is on that note's end handle - or null for a point no
   * right press acts on. Other tracks' notes are never the answer: a cell holding only theirs is
   * an empty cell to this track.
   */
  private rightPressTargetAt(canvasX: number, canvasY: number): RightPressTarget | null {
    const state = this.state;
    const trackIndex = state.currentLayer;
    const instrument = state.instruments[trackIndex];
    if (!instrument || !this.cache?.cache) return null;
    const cell = this.rightCellAt(canvasX, canvasY, false);
    if (!cell) return null;
    const rows = this.carryRowsFor(trackIndex);
    if (!rows) return null;
    const note = findPressedNote({
      columns: state.columns,
      column: cell.column,
      row: cell.row,
      trackIndex,
      maxSpan: this.maxSpan(),
      rowOf: rows.rowOf,
      preferredNumber: rows.numberAt.get(cell.row) ?? null,
    });
    const endHandle =
      note !== null &&
      isOnEndHandle({
        note,
        column: cell.column,
        fraction: cell.fraction,
        instrumentName: instrument.name,
      });
    return { cell, rows, note, endHandle };
  }

  /**
   * THE END GRIP FOR A MOUSE HERE - the hover half of CONTEXT.md: End Drag: the current track's note
   * under the mouse when its instrument has Sustain (so it has an end handle at all), and whether
   * the mouse is on that handle. Null wherever a right press could not pull an end: off every note,
   * on an instrument without Sustain, while the song plays or is locked.
   */
  private hoverGripAt(
    canvasX: number,
    canvasY: number
  ): { column: number; span: number; row: number; active: boolean } | null {
    const state = this.state;
    if (state.isPlaying || state.songLocked || state.isRecordingAudio) return null;
    const instrument = state.instruments[state.currentLayer];
    if (!instrument || !hasEndHandles(instrument.name)) return null;
    const target = this.rightPressTargetAt(canvasX, canvasY);
    if (!target?.note) return null;
    return {
      column: target.note.startColumn,
      span: target.note.span,
      row: target.cell.row,
      active: target.endHandle,
    };
  }

  /**
   * A RIGHT PRESS GOING DOWN on the notes stage: record it, listen for the rest of it on the window,
   * and SOUND it - the press sounds whatever it turns into, a toggle or a drag (CONTEXT.md: Carried
   * Note). Nothing is written and nothing is drawn yet: until it moves past the slop it is a click.
   *
   * REFUSED while the song plays (a right press does nothing then), while the song is locked or a
   * recording runs, and while any left-button gesture owns the canvas.
   */
  private beginRightPress(e: FederatedPointerEvent): void {
    const state = this.state;
    if (this.rightPress || this.stagePointer || this.rulerPointer) return;
    if (this.timelinePointer !== null || this.proPinch) return;
    if (state.isPlaying || state.songLocked || state.isRecordingAudio) return;
    const target = this.rightPressTargetAt(e.globalX, e.globalY);
    if (!target) return;
    const press = this.startPressGesture(e.pointerId, e.globalX, e.globalY, target, 2);
    if (press?.number != null) this.callbacks.rightPress.sound(press.trackIndex, press.number);
  }

  /**
   * THE END HANDLE UNDER A MOUSE'S LEFT PRESS, or null (CONTEXT.md: End Drag): the same handle the
   * hover grip marks, on the same terms - an instrument with Sustain, a song that is stopped and
   * open to edits, and no other gesture holding the canvas.
   */
  private endHandlePressAt(canvasX: number, canvasY: number): RightPressTarget | null {
    if (this.rightPress || this.rulerPointer || this.timelinePointer !== null) return null;
    if (!this.hoverGripAt(canvasX, canvasY)?.active) return null;
    const target = this.rightPressTargetAt(canvasX, canvasY);
    return target?.endHandle ? target : null;
  }

  /**
   * A LEFT PRESS ON AN END HANDLE HAS MOVED PAST THE SLOP: it stops being the stage's press (no
   * scroll, no tap, no long press) and becomes an End Drag from where it went down, exactly as a
   * right press there would have - see handleStageSlide, which asks.
   */
  private endDragFromLeftPress(
    id: number,
    pressX: number,
    pressY: number,
    target: RightPressTarget,
    e: FederatedPointerEvent
  ): void {
    this.stagePointer = null;
    this.cancelProLongPress();
    this.proPressConsumed = false;
    const press = this.startPressGesture(id, pressX, pressY, target, 1);
    if (!press) return;
    press.x = e.globalX;
    press.y = e.globalY;
    press.moved = true;
    this.liftCarry(press);
    this.engageCarryCreep(press);
    this.syncCarry();
    this.requestRender();
  }

  /**
   * RECORD A PRESS GESTURE and listen for the rest of it on the window - the shared start of a right
   * press and of a left press that became an End Drag. `buttonMask` is the `buttons` bit that holds
   * it (2 the right button, 1 the left), which is how its release is noticed under a chord.
   */
  private startPressGesture(
    id: number,
    canvasX: number,
    canvasY: number,
    target: RightPressTarget,
    buttonMask: 1 | 2
  ): RightPressGesture | null {
    const canvas = this.notesApp?.canvas;
    if (!canvas) return null;
    const { cell, note } = target;
    const bounds = canvas.getBoundingClientRect();
    const press: RightPressGesture = {
      id,
      buttonMask,
      trackIndex: this.state.currentLayer,
      kind: target.endHandle ? 'end' : 'carry',
      pressX: canvasX,
      pressY: canvasY,
      x: canvasX,
      y: canvasY,
      clientLeft: bounds.left,
      clientTop: bounds.top,
      outerLeft: -bounds.left,
      outerRight: window.innerWidth - bounds.left,
      moved: false,
      pressColumn: cell.column,
      pressRow: cell.row,
      origin: note,
      grabOffset: note ? cell.column - note.startColumn : 0,
      column: note?.startColumn ?? cell.column,
      number: note?.number ?? target.rows.numberAt.get(cell.row) ?? null,
      row: cell.row,
      span: note?.span ?? 1,
      creepPosition: null,
      creepAtMs: 0,
    };
    this.rightPress = press;
    //CAPTURE PHASE, so a release is ours before the canvas' own window backstop (resetPointerDown)
    //hears it, and an Escape before the composer's shortcuts do
    window.addEventListener('pointermove', this.handleRightMove, true);
    window.addEventListener('pointerup', this.handleRightUp, true);
    window.addEventListener('pointercancel', this.cancelRightPress, true);
    window.addEventListener('blur', this.cancelRightPress);
    window.addEventListener('keydown', this.handleRightKey, true);
    //the hover grip gives way to the gesture: an End Drag draws its own, on the end it pulls
    this.setHoverGrip(null);
    return press;
  }

  /** A move of the pressing pointer, anywhere on the page. */
  private handleRightMove = (e: PointerEvent): void => {
    const press = this.rightPress;
    if (!press || e.pointerId !== press.id) return;
    //THE HOLDING BUTTON CAME UP while another is still down: the Pointer Events chord rule reports
    //that as a move with the button's bit cleared, and sends no pointerup until the last one is up
    if ((e.buttons & press.buttonMask) === 0) return this.finishRightPress();
    press.x = e.clientX - press.clientLeft;
    press.y = e.clientY - press.clientTop;
    if (!press.moved) {
      if (
        Math.abs(press.x - press.pressX) <= DRAG_SLOP_PX &&
        Math.abs(press.y - press.pressY) <= DRAG_SLOP_PX
      )
        return;
      press.moved = true;
      this.liftCarry(press);
    }
    this.engageCarryCreep(press);
    this.syncCarry();
    this.requestRender();
  };

  /** The pressing pointer came up, wherever it is. */
  private handleRightUp = (e: PointerEvent): void => {
    const press = this.rightPress;
    if (!press || e.pointerId !== press.id) return;
    this.finishRightPress();
  };

  /** The system took the pointer, or the window lost focus: abandon the gesture, write nothing. */
  private cancelRightPress = (e: Event): void => {
    const press = this.rightPress;
    if (!press) return;
    if ('pointerId' in e && (e as PointerEvent).pointerId !== press.id) return;
    this.endRightPress();
  };

  /** Escape abandons a right drag (CONTEXT.md: Carried Note) and does nothing else while one runs. */
  private handleRightKey = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape' || !this.rightPress) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    this.endRightPress();
  };

  /** The browser's menu never opens over the canvas, nor at the end of a right drag let go elsewhere. */
  private swallowContextMenu = (e: Event): void => {
    const onCanvas = this.notesApp !== null && e.target === this.notesApp.canvas;
    if (onCanvas || this.rightPress || this.now() < this.contextMenuSwallowUntil)
      e.preventDefault();
  };

  /**
   * THE PRESS BECAME A DRAG: the note it landed on leaves the drawing (the song still holds it) and
   * the carry layer takes over. A press on an empty cell lifts nothing - its Carried Note is new.
   */
  private liftCarry(press: RightPressGesture): void {
    const origin = press.origin;
    if (origin) {
      this.carryHidden = {
        column: origin.startColumn,
        trackIndex: press.trackIndex,
        number: origin.number,
        span: origin.span,
      };
      this.repaintColumnRange(origin.startColumn, origin.startColumn + origin.span);
    }
    this.syncStageCursor();
  }

  /**
   * WHERE THE GESTURE STANDS NOW, from the pointer and the canvas under it - called on every move,
   * and on every scroll or camera move while the pointer holds still.
   *
   * A CARRY keeps its grab offset on the columns and stands on a row the track can voice, snapping
   * past the ones it cannot. A note picked up off its row keeps its own number while the pointer
   * stays on that row, so sliding a Stranded Note sideways leaves it stranded; moving it up or down
   * is what gives it a voiced row's number. Each new number sounds.
   *
   * AN END DRAG keeps the note where it is and ends it on the column under the pointer, within the
   * room before the next note of its number. It sounds nothing - its pitch is not changing.
   */
  private syncCarry(): void {
    const press = this.rightPress;
    if (!press?.moved) return;
    const columns = this.state.columns;
    const cell = this.rightCellAt(press.x, press.y, true);
    const rows = this.carryRowsFor(press.trackIndex);
    const origin = press.origin;
    if (cell && rows && press.kind === 'end' && origin) {
      press.column = origin.startColumn;
      press.number = origin.number;
      press.row = rows.rowOf(origin.number);
      press.span = endDragSpan({
        startColumn: origin.startColumn,
        pointerColumn: cell.column,
        room: spanRoomAt({
          columns,
          startColumn: origin.startColumn,
          trackIndex: press.trackIndex,
          number: origin.number,
        }),
      });
    } else if (cell && rows) {
      const previousNumber = press.number;
      press.column = carryStartColumn({
        pointerColumn: cell.column,
        grabOffset: press.grabOffset,
        columnCount: columns.length,
      });
      if (origin && cell.row === press.pressRow) {
        press.row = press.pressRow;
        press.number = origin.number;
      } else {
        press.row = nearestVoicedRow(cell.row, rows.voiced);
        press.number = press.row === null ? null : (rows.numberAt.get(press.row) ?? null);
      }
      press.span =
        press.number === null
          ? 1
          : Math.min(
              origin?.span ?? 1,
              spanRoomAt({
                columns,
                startColumn: press.column,
                trackIndex: press.trackIndex,
                number: press.number,
                ignore: origin ? { column: origin.startColumn, number: origin.number } : null,
              })
            );
      if (press.number !== null && press.number !== previousNumber) {
        this.callbacks.rightPress.sound(press.trackIndex, press.number);
      }
    }
    this.drawCarry();
  }

  /**
   * THE CARRY LAYER DRAWN, from scratch: whatever a right press shows right now, or the end grip a
   * mouse hovering a resizable note is shown (see hoverGrip). All of it in the notes region's
   * coordinates, offset like the columns.
   *
   * A CARRY draws the landing spot as a faint crosshair, its tail and the current track's note; an
   * END DRAG draws the same with the grip on the end being pulled. Nothing frames the note itself -
   * the bands say where it goes.
   */
  private drawCarry(): void {
    const press = this.rightPress;
    const cache = this.cache;
    this.carryBack.clear();
    this.carryFront.clear();
    this.carrySprite.visible = false;
    const carrying =
      press?.moved && cache && press.number !== null && press.row !== null ? press : null;
    const grip =
      carrying?.kind === 'end'
        ? { column: carrying.column, span: carrying.span, row: carrying.row!, active: true }
        : carrying
          ? null
          : this.hoverGrip;
    if (!carrying && !grip) {
      this.carryLayer.visible = false;
      return;
    }
    this.mountCarryLayer();
    this.carryLayer.x = this.containerX();
    if (carrying && cache) this.drawCarriedNote(carrying, cache);
    if (grip) this.drawEndGrip(grip);
    this.carryLayer.visible = true;
  }

  /** The y of a display row's top in the notes region - the camera's in the Pro View. */
  private carryRowY(row: number): number {
    return row * this.carryRowHeight() - (this.state.proView ? this.cameraY : 0);
  }

  /** The Carried Note (or the note an End Drag is pulling): crosshair, tail, head - see drawCarry. */
  private drawCarriedNote(press: RightPressGesture, pictures: ComposerCache): void {
    const width = this.columnSize.width;
    const rowHeight = this.carryRowHeight();
    const pro = this.state.proView;
    const y = this.carryRowY(press.row ?? 0);
    const x = press.column * width;
    const accent = this.paintTailAccent;
    const cellX = press.kind === 'end' ? (press.column + press.span - 1) * width : x;
    //THE LANDING SPOT AS A CROSSHAIR: a faint band down the column it lands on and one across its
    //row, over the visible stage - the note alone, in the track's own colour, reads as one more note
    //on a busy canvas; the bands say where it goes.
    const stageLeft = (pro ? proStripWidth(rowHeight) : 0) - this.carryLayer.x;
    this.carryBack
      .rect(stageLeft, y, this.width - stageLeft - this.carryLayer.x, rowHeight)
      .fill({ color: accent, alpha: 0.1 });
    this.carryBack.rect(cellX, 0, width, this.height).fill({ color: accent, alpha: 0.1 });
    if (press.span > 1) {
      //the tails' own geometry (paintTails): a bar from just right of the head's middle
      const tailHeight = Math.max(2, rowHeight * 0.22);
      const tailX = x + width * 0.55;
      this.carryBack
        .rect(
          tailX,
          y + (rowHeight - tailHeight) / 2,
          (press.column + press.span) * width - tailX,
          tailHeight
        )
        .fill({ color: accent, alpha: 0.75 });
    }
    //the current track's own note picture, the block alone, as a note of this track alone draws:
    //the picture of the cell under the pointer would hold other tracks' marks too, and those stay
    //on the canvas. Null only while no picture can be baked, which no right drag outlives.
    const texture = pictures.notePicture(withBlock(NO_MARKS), 0);
    this.carrySprite.visible = Boolean(texture);
    if (texture) {
      this.carrySprite.texture = texture;
      this.carrySprite.scale.set(1);
      this.carrySprite.x = x;
      this.carrySprite.y = y;
      if (pro) this.carrySprite.height = rowHeight;
    }
  }

  /**
   * THE END GRIP (CONTEXT.md: End Drag): a small cap on the note's end with two grip lines in it,
   * standing where the note can be pulled longer or shorter - on the note's right edge for a
   * one-column note, at the tail's end for a longer one. Drawn faint while the mouse is anywhere on
   * a resizable note, so the handle is found, and full while it is on the handle itself or pulling
   * it. Pixel-snapped: it is a few px wide, and a half-pixel edge would blur it away.
   */
  private drawEndGrip(grip: { column: number; span: number; row: number; active: boolean }): void {
    const width = this.columnSize.width;
    const rowHeight = this.carryRowHeight();
    const strength = grip.active ? 1 : 0.55;
    const capWidth = Math.round(clamp(width * 0.18, 4, 7));
    const capHeight = Math.round(Math.max(6, rowHeight * 0.6));
    //a one-column note's cap is the icon's right end (inside its 2px margin - ComposerCache: margin
    //4, centred in the cell the grid line leaves); a longer note's caps its tail, which runs to the
    //column's very end, so nothing of the tail shows past it
    const inset = grip.span === 1 ? GRID_LINE_WIDTH + 2 : 0;
    const right = Math.round((grip.column + grip.span) * width - inset);
    const x = right - capWidth;
    const top = Math.round(this.carryRowY(grip.row) + (rowHeight - capHeight) / 2);
    this.carryFront
      .roundRect(x, top, capWidth, capHeight, Math.min(2, capWidth / 2))
      .fill({ color: this.paintTailAccent, alpha: strength })
      .stroke({ color: 0x000000, alpha: 0.35 * strength, width: 1 });
    const lineTop = top + Math.round(capHeight * 0.25);
    const lineBottom = top + capHeight - Math.round(capHeight * 0.25);
    for (const lineX of [
      x + Math.floor(capWidth / 3) + 0.5,
      x + Math.ceil((capWidth * 2) / 3) - 0.5,
    ]) {
      this.carryFront.moveTo(lineX, lineTop).lineTo(lineX, lineBottom);
    }
    this.carryFront.stroke({ color: 0x000000, alpha: 0.5 * strength, width: 1 });
  }

  /**
   * PUT THE CARRY LAYER ON THE STAGE, once: right over the playhead, so it is over everything the
   * notes region draws (the zone's dim included - it is what the hand is holding), and under the
   * ruler, the pitch strip and the timeline, which stay over it as chrome.
   */
  private mountCarryLayer(): void {
    const stage = this.notesApp?.stage;
    if (!stage || this.carryLayer.parent === stage) return;
    stage.addChildAt(this.carryLayer, stage.getChildIndex(this.playheadGraphics) + 1);
  }

  /**
   * Repaint the drawn columns in `[from, toExclusive)` from the live song - see liftCarry,
   * endRightPress.
   *
   * `provisional` is the release's version: the song has just been written and `this.state` has
   * not caught up (update() brings the new structureVersion a microtask later). So the span cache
   * keyed on it is dropped first - a tail the write just grew would otherwise be scanned for with
   * the old longest span and left undrawn - and the paint keys are cleared after, so update()
   * repaints these columns again from the state that describes them instead of trusting pixels
   * painted ahead of it.
   */
  private repaintColumnRange(from: number, toExclusive: number, provisional = false): void {
    const cacheData = this.cache?.cache;
    if (!cacheData || this.destroyed || !this.notesApp) return;
    if (this.contextLost || this.replacingLostRenderer || this.state.isRecordingAudio) return;
    if (provisional) this.maxSpanCache = null;
    const counterLimit = this.counterLimit();
    const pro = this.proGeometry();
    const end = Math.min(toExclusive, this.state.columns.length);
    for (let index = Math.max(0, from); index < end; index++) {
      //a column out of the window has no view to repaint, and is painted whole when it enters
      const view = this.columnSlots.holding(index);
      if (!view) continue;
      this.paintColumn(index, view, cacheData, this.columnSize, counterLimit, pro);
      if (provisional) view.paintKey.column = null;
    }
  }

  /** Whether, and how fast, a held note is pushing an edge band - the Ruler Scrub's own bands. */
  private carryEdge(press: RightPressGesture): RulerEdgeScroll | null {
    return rulerEdgeScrollAt({
      x: press.x,
      stripInset: this.state.proView ? proStripWidth(this.proRowHeightPx()) : 0,
      canvasWidth: this.width,
      bandWidth: CANVAS_SIDE_BUTTON_WIDTH * this.remScale,
      outerLeft: press.outerLeft,
      outerRight: press.outerRight,
    });
  }

  /**
   * THE FIRST PUSH INTO AN EDGE BAND STARTS THE CREEP: the gesture takes the scroll as a `carry`
   * drag from wherever the canvas is, and keeps it until the release - so the canvas holds still
   * where the creep left it when the pointer comes back out. A carry that never reaches a band
   * never touches the motion, and the wheel goes on scrolling under it as ever.
   */
  private engageCarryCreep(press: RightPressGesture): void {
    if (this.motion.kind === 'dragging') return;
    if (!this.carryEdge(press)) return;
    this.cancelWheelSettle();
    press.creepPosition = this.scrollPosition;
    press.creepAtMs = this.now();
    this.enterMotion({
      kind: 'dragging',
      surface: 'carry',
      position: this.snapManualPosition(this.scrollPosition),
    });
  }

  /**
   * THE CARRY'S EDGE CREEP, on the frame - advanceRulerCreep's twin, and for its reason: a pointer
   * held still in a band emits no events. The canvas walks, the selection rides the column under the
   * playhead as it does under a drag, and the held note is re-placed by applyScrollPosition.
   */
  private advanceCarryCreep(nowMs: number): void {
    const press = this.rightPress;
    const motion = this.motion;
    if (!press || motion.kind !== 'dragging' || motion.surface !== 'carry') return;
    if (press.creepPosition === null) return;
    //A FRAME THAT BEGAN BEFORE THE STAMP (engageCarryCreep's now(), in a handler that ran in this
    //frame) neither creeps nor moves the stamp back: the next frame then advances over the time
    //since the stamp, and never over time before the creep began. See onMotionFrame.
    const elapsedMs = nowMs - press.creepAtMs;
    if (!(elapsedMs > 0)) return;
    press.creepAtMs = nowMs;
    const edge = this.carryEdge(press);
    if (!edge) return;
    const last = Math.max(0, this.state.columns.length - 1);
    const from = clamp(press.creepPosition, 0, last);
    press.creepPosition = clamp(from + edge.direction * edge.speed * (elapsedMs / 1000), 0, last);
    this.writeCarryCreep(press.creepPosition);
  }

  /** A wheel turned while a carry's creep owns the scroll: the canvas moves under the held note. */
  private wheelCarryCreep(e: WheelEvent): void {
    const press = this.rightPress;
    if (!press || press.creepPosition === null) return;
    if (
      wheelIsProVerticalScroll({
        proView: this.state.proView,
        shiftKey: e.shiftKey,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
      })
    ) {
      return this.panProCameraBy(this.shiftedWheelDeltaPx(e));
    }
    if (e.deltaY === 0 || e.ctrlKey || e.metaKey) return;
    const step = this.state.smoothScroll
      ? this.wheelDeltaPx(e) / this.columnSize.width
      : Math.sign(e.deltaY);
    const last = Math.max(0, this.state.columns.length - 1);
    press.creepPosition = clamp(press.creepPosition + step, 0, last);
    this.writeCarryCreep(press.creepPosition);
  }

  /** Put a creep's position into the motion (snapped as every manual one is) and publish its column. */
  private writeCarryCreep(position: number): void {
    const motion = this.motion;
    if (motion.kind !== 'dragging' || motion.surface !== 'carry') return;
    const snapped = this.snapManualPosition(position);
    if (snapped === motion.position) return;
    motion.position = snapped;
    const column = Math.floor(snapped);
    if (column !== this.state.selected) this.callbacks.selectColumn(column, true);
  }

  /**
   * THE RELEASE: one call to Composer.svelte, then the gesture ends.
   *  - a press that never moved is a TOGGLE: the note it landed on is removed (from a tail too - the
   *    note owning it), an empty cell on a row the track voices gets a note, any other cell nothing;
   *  - a carry is a DROP where the note is drawn - wherever the pointer was let go;
   *  - an End Drag writes its Duration, if it changed.
   */
  private finishRightPress(): void {
    const press = this.rightPress;
    if (!press) return;
    const callbacks = this.callbacks.rightPress;
    const { trackIndex, origin } = press;
    if (!press.moved) {
      if (origin) {
        callbacks.toggle({
          trackIndex,
          kind: 'remove',
          column: origin.startColumn,
          number: origin.number,
        });
      } else {
        const number = this.carryRowsFor(trackIndex)?.numberAt.get(press.pressRow);
        if (number !== undefined) {
          callbacks.toggle({ trackIndex, kind: 'add', column: press.pressColumn, number });
        }
      }
    } else if (press.kind === 'carry') {
      if (press.number !== null) {
        callbacks.drop({
          trackIndex,
          origin: origin ? { column: origin.startColumn, number: origin.number } : null,
          column: press.column,
          number: press.number,
          span: press.span,
        });
      }
    } else if (origin && press.span !== origin.span) {
      callbacks.endDrag({
        trackIndex,
        startColumn: origin.startColumn,
        number: origin.number,
        span: press.span,
        button: press.buttonMask === 2 ? 2 : 0,
      });
    }
    this.endRightPress();
  }

  /**
   * THE GESTURE ENDS, written or abandoned: listeners off, the creep settled onto a whole column, the
   * lifted note back in the drawing and the layer cleared.
   *
   * THE TOUCHED COLUMNS ARE REPAINTED HERE, from the live song: the write (if any) has already
   * happened, synchronously, so the lifted note's old place and where it landed paint the new truth
   * on this very frame instead of flashing the old one until update() brings the change.
   */
  private endRightPress(): void {
    const press = this.rightPress;
    if (!press) return;
    this.rightPress = null;
    window.removeEventListener('pointermove', this.handleRightMove, true);
    window.removeEventListener('pointerup', this.handleRightUp, true);
    window.removeEventListener('pointercancel', this.cancelRightPress, true);
    window.removeEventListener('blur', this.cancelRightPress);
    window.removeEventListener('keydown', this.handleRightKey, true);
    this.contextMenuSwallowUntil = this.now() + CONTEXT_MENU_SWALLOW_MS;
    const motion = this.motion;
    if (motion.kind === 'dragging' && motion.surface === 'carry') {
      const target = clamp(Math.round(motion.position), 0, this.state.columns.length - 1);
      this.callbacks.selectColumn(target, true, true);
      this.easeTo(target);
    }
    const hidden = this.carryHidden;
    this.carryHidden = null;
    this.carryBack.clear();
    this.carryFront.clear();
    this.carryLayer.visible = false;
    if (this.destroyed) return;
    if (hidden) this.repaintColumnRange(hidden.column, hidden.column + hidden.span, true);
    if (press.moved) this.repaintColumnRange(press.column, press.column + press.span, true);
    this.syncStageCursor();
    this.requestRender();
  }

  /** A tap landed on the button: append a page, and drop the next taps for a moment. */
  private addPage(): void {
    this.addPageGuardUntil = this.now() + ADD_PAGE_TAP_GUARD_MS;
    this.setAddPageHover(false);
    this.callbacks.onAddPage();
  }

  /** Whether a stage drag pans the camera as well: the Pro View, unlocked, and nothing else. */
  private proPanning(): boolean {
    return this.state.proView && !this.state.viewLocked;
  }

  /**
   * THE PRO VIEW'S HIT TEST, from a pointer's CANVAS coordinates to a (column, Note Number) cell -
   * the two existing halves, joined by proTapTarget's rules about what counts as a miss.
   *
   * The x half is the Compressed View's own inverse of the container offset (columnAtCanvasX,
   * floored: the playhead marks the START of the column it stands in). The y half is the axis'
   * (numberAtY), taken in the NOTES REGION's own space - `globalY` is canvas space and the region
   * starts below the mini-timeline strip in this view, which is the one conversion this class makes
   * outside positionNotesRegion.
   */
  private proTapTargetAt(canvasX: number, canvasY: number): ProCellTarget | null {
    const rowHeight = this.proRowHeightPx();
    return proTapTarget({
      x: canvasX,
      stripWidth: proStripWidth(rowHeight),
      column: Math.floor(this.columnAtCanvasX(canvasX)),
      number: numberAtY({
        axis: this.proAxis(),
        y: canvasY - composerNotesRegionY(this.state.proView, this.timelineHeight),
        cameraY: this.cameraY,
        rowHeight,
      }),
      columnCount: this.state.columns.length,
    });
  }

  /**
   * WHERE A CELL IS ON SCREEN, in viewport coordinates - what the duration popover anchors to when
   * there is no element to anchor to (spec §7).
   *
   * Read off the canvas ELEMENT's own rect and not off the window, so it is right inside whatever
   * layout the composer is in; `autoDensity` keeps the canvas' CSS box the same px this class draws
   * in, so the two coordinate systems differ by the element's origin alone. Taken at the instant the
   * long press fires and never updated: the popover measures a keyboard key live (it can reflow),
   * while a cell is painted pixels - if the canvas scrolls out from under it, the popover is stale
   * rather than wrong, and the next thing that moves the selection dismisses it.
   */
  private proCellScreenRect(target: ProCellTarget): ScreenRect | null {
    const canvas = this.notesApp?.canvas;
    if (!canvas) return null;
    const rowHeight = this.proRowHeightPx();
    const bounds = canvas.getBoundingClientRect();
    return {
      x: bounds.left + this.containerX() + target.column * this.columnSize.width,
      y:
        bounds.top +
        composerNotesRegionY(this.state.proView, this.timelineHeight) +
        rowForNumber(this.proAxis(), target.number) * rowHeight -
        this.cameraY,
      width: this.columnSize.width,
      height: rowHeight,
    };
  }

  /**
   * ONE VISIBLE COLUMN'S WIDTH IN PX, for the surfaces OUTSIDE this canvas that have to measure a
   * gesture in columns (CONTEXT.md: Duration Hold - "one column per visible column-width of pointer
   * travel"). The composer keyboard's own hold is dragged in the canvas' columns rather than in
   * fractions of the key that was pressed, so Composer.svelte asks for this at the instant a hold
   * opens; it is `nearestEven(width / columnsPerCanvas)` and moves only with a resize or a
   * columnsPerCanvas change, so it is read fresh per hold rather than pushed on a channel.
   */
  visibleColumnWidth(): number {
    return this.columnSize.width;
  }

  /**
   * WHERE A CELL IS ON SCREEN, asked by (column, Note Number) instead of by a resolved tap - the
   * anchor for a duration popover opened from a PHYSICAL note key, which has no pointer and no
   * on-screen key to measure when the Pro View's keyboard sheet is down.
   *
   * The Pro View only: the Compressed View's rows are the Song Grid's and this class draws no cell
   * for a Note Number there, so a caller gets null and falls back to its own anchor.
   */
  proCellScreenRectAt(column: number, number: number): ScreenRect | null {
    if (!this.state.proView) return null;
    return this.proCellScreenRect({ column, number });
  }

  /**
   * Where a stage drag comes to rest - and where a FLICK becomes a COAST.
   *
   * THE FLICK TEST runs first, and only when every gate holds: the release must be a real
   * pointerup (`mayCoast` - a pointercancel or a blur interrupted the gesture, so its samples are
   * not a throw), smooth scrolling must be on, and the song neither playing nor recording -
   * transport and recording outrank momentum here for the same reason they outrank every manual
   * motion in syncScrollSchedule. What is left is coastFromRelease's question: were the trailing
   * samples fast enough, and is the landing anywhere other than where the settle below would go.
   * A qualifying release enters `coasting` via enterMotion (which drops any stale schedule) and
   * selects NOTHING here: the Coast publishes each floor as it crosses it and its arrival
   * publishes the landing, so entry has nothing new to say.
   *
   * EVERY OTHER RELEASE is the settle as it always was: the NEAREST column - eased to while smooth
   * scrolling is on, arrived at instantly while it is off (the gate lives in easeTo).
   *
   * Round rather than floor, unlike the `selectColumn` calls the drag itself makes. A floor-settle
   * always gives movement back, up to a full column on every single release, which reads as sticky;
   * round splits the give-back and caps it at half a column, which is what snapping to a grid does
   * everywhere else. While snapping, the drag has been writing that same rounded value all along,
   * so this release moves nothing at all.
   */
  private settleStageDrag(release?: {
    samples: Array<{ x: number; t: number }>;
    atMs: number;
    mayCoast: boolean;
  }): void {
    const motion = this.motion;
    if (motion.kind !== 'dragging' || motion.surface !== 'stage') return;
    if (
      release?.mayCoast &&
      this.state.smoothScroll &&
      !this.state.isPlaying &&
      !this.state.isRecordingAudio
    ) {
      const coast = this.coastFromRelease(motion.position, release);
      if (coast) return this.enterMotion(coast);
    }
    const target = clamp(Math.round(motion.position), 0, this.state.columns.length - 1);
    this.callbacks.selectColumn(target, true, true);
    this.easeTo(target);
  }

  /**
   * THE FLICK DECISION: the `coasting` motion a release earns, or null for "settle as always".
   * Everything about the Coast is fixed here, at birth - where it lands, how long it takes - so
   * the frames only evaluate a curve and the tests can state the destination as an equality.
   *
   * The SPEED is read from the samples still inside the trailing FLICK_WINDOW_MS at the release
   * instant, as one straight line from the oldest to the newest - fewer than two of them, or zero
   * time between them, is no measurable throw. It is measured in screen px/ms and capped at
   * FLICK_MAX_SPEED_PX_PER_MS before the grid enters at all; only then does the column width
   * convert it, with the drag's own sign: the position is anchor + (press.x − x) / width, so a
   * pointer moving LEFT throws the song FORWARD.
   *
   * The LANDING is release position + v/λ - the whole travel an exponential decay from speed v
   * has in it - rounded to a whole column and clamped to the song, so an edge flick lands ON the
   * edge with no overscroll. Two degenerate cases settle instead of coasting: a landing equal to
   * the round the settle would take anyway (the Coast would replace a 140ms ease with a slower
   * ride to the same place), and a landing within COAST_ARRIVAL_PX of where the canvas already is.
   *
   * `publishedColumn` starts at floor(release position) because the drag has already published
   * that floor - see handleStageSlide - so the Coast's first publish is its first real crossing.
   */
  private coastFromRelease(
    releasePosition: number,
    release: { samples: Array<{ x: number; t: number }>; atMs: number }
  ): Extract<Motion, { kind: 'coasting' }> | null {
    const windowStart = release.atMs - FLICK_WINDOW_MS;
    const fresh = release.samples.filter((sample) => sample.t >= windowStart);
    if (fresh.length < 2) return null;
    const first = fresh[0];
    const last = fresh[fresh.length - 1];
    const dtMs = last.t - first.t;
    if (dtMs <= 0) return null;
    const speedPx = (last.x - first.x) / dtMs;
    if (Math.abs(speedPx) < FLICK_MIN_SPEED_PX_PER_MS) return null;
    const cappedPx = Math.min(Math.abs(speedPx), FLICK_MAX_SPEED_PX_PER_MS);
    const speedColumns = (Math.sign(-speedPx) * cappedPx) / this.columnSize.width;
    const travel = speedColumns / COAST_DECAY_PER_MS;
    const lastColumn = this.state.columns.length - 1;
    const to = clamp(Math.round(releasePosition + travel), 0, lastColumn);
    if (to === clamp(Math.round(releasePosition), 0, lastColumn)) return null;
    if (Math.abs(to - releasePosition) * this.columnSize.width <= COAST_ARRIVAL_PX) return null;
    return {
      kind: 'coasting',
      from: releasePosition,
      to,
      startMs: release.atMs,
      durationMs: this.coastDurationMs(releasePosition, to),
      publishedColumn: Math.floor(releasePosition),
    };
  }

  /**
   * When a Coast from `from` to `to` counts as arrived: the instant its remainder decays to
   * COAST_ARRIVAL_PX. Positive whenever the distance is above the epsilon, which both callers
   * (coastFromRelease and the re-aim in syncScrollSchedule) have already tested.
   */
  private coastDurationMs(from: number, to: number): number {
    return (
      Math.log((Math.abs(to - from) * this.columnSize.width) / COAST_ARRIVAL_PX) /
      COAST_DECAY_PER_MS
    );
  }

  /**
   * A pointer going down on the mini-timeline. Unlike the stage, this enters the drag AT ONCE and
   * jumps to the pointer, because that is what the affordance does: pressing anywhere on the
   * timeline navigates there.
   *
   * IGNORED OUTRIGHT WHILE ANOTHER POINTER IS ALREADY SCRUBBING - see timelinePointer. Because a
   * running scrub makes testTimelineHitarea answer the WHOLE canvas (that is how a scrub keeps
   * receiving moves once the pointer wanders off the strip), a second pointerdown anywhere on the
   * canvas - the middle of the note grid included - was routed here and teleported the live scrub to
   * it: measured at a 93-column jump on a 100-column song from a press on the notes.
   */
  private handleTimelineDown = (e: FederatedPointerEvent) => {
    //only the notes stage takes a right press (CONTEXT.md: Carried Note)
    if (e.button === 2 || this.rightPress) return;
    if (this.timelinePointer !== null || this.state.isRecordingAudio) return;
    this.cancelWheelSettle();
    this.timelinePointer = e.pointerId;
    //the rectangle drawn on the timeline, so grabbing it and grabbing what is drawn agree
    const viewport = this.timelineViewport();
    //IN THE STRIP'S SPACE, which the rectangle's own x is stated in - `globalX` is canvas space and
    //the strip's inset is not undone for it anywhere else (see stripX)
    const pointerX = this.stripX(e.globalX);
    this.onSlider = pointerX > viewport.x && pointerX < viewport.x + viewport.width;
    // WHERE ON THE RECTANGLE the pointer landed, as an offset from the position that rectangle
    // stands for. That position is `relativeColumnWidth * scrollPosition` - the playhead's own
    // column - because the line sits at the canvas' horizontal middle, so `firstVisible +
    // columnsOnScreen / 2` collapses to the scroll position identically (see timelineViewport).
    // Taken from that identity rather than from the DRAWN centre, whose width is floored to whole
    // pixels: half a pixel of the strip is a sixteenth of a column on a 100-column song, which is
    // enough to make a grab that never moves ask for the column before the one it grabbed.
    // BOTH TERMS IN STRIP SPACE. This is the one expression in the class that mixes a strip
    // quantity with a pointer position, and they were the same space only while the strip ran the
    // canvas' full width - converting one and not the other is an 80px error here, about five
    // columns of a 100-column song, that no scene assertion can see.
    this.sliderOffset = this.timelineColumnWidth() * this.scrollPosition - pointerX;
    this.enterMotion({ kind: 'dragging', surface: 'timeline', position: this.scrollPosition });
    this.handleTimelineSlide(e);
  };

  /**
   * The end of a scrub. Called both by pixi's own pointerup and by the window listener, which is why
   * the event is optional - resetPointerDown has no pixi event to pass on for a pointercancel or a
   * blur, and those must settle the scrub regardless of which pointer they name.
   *
   * A release from a pointer that is not the one scrubbing is NOT this gesture ending: a second
   * finger going down and up over the canvas would otherwise settle the drag the first finger is
   * still holding, leaving that finger's remaining moves writing into a motion nobody is in.
   */
  private handleTimelineUp = (e?: FederatedPointerEvent) => {
    if (e && this.timelinePointer !== null && e.pointerId !== this.timelinePointer) return;
    this.timelinePointer = null;
    const motion = this.motion;
    if (motion.kind !== 'dragging' || motion.surface !== 'timeline') return;
    const target = clamp(Math.round(motion.position), 0, this.state.columns.length - 1);
    this.callbacks.selectColumn(target, true, true);
    this.easeTo(target);
  };

  /**
   * THE TIMELINE DRAG: absolute rather than an offset from an anchor, since the whole song spans
   * the strip. The position is `(x / stripWidth) * columns.length`, which is the expression the throttled
   * version already computed (`totalWidth / columnSize.width` cancels to `columns.length`) with its
   * floor replaced by snapManualPosition - so it is continuous while smooth scrolling is on and
   * quantised to whole columns while it is off. The timeline snaps with the notes stage rather than
   * on its own rule: the setting would otherwise mean "snap here, glide there".
   *
   * The four-event THROTTLE is gone with it. Its purpose was to rate-limit `selectColumn`, because
   * each call was a Svelte round-trip ending in a snap-repaint; a move now writes a number and
   * paints nothing, and `selectColumn` is limited by the floor changing instead - at most once per
   * column crossed, which is a tighter limit at speed and a more responsive one at a crawl.
   *
   * Grabbing the rectangle resolves to the position it stands for, so a press on what is already
   * on screen moves nothing at all: sliderOffset is the distance from that position to the pointer
   * and this adds it straight back. See handleTimelineDown for where the offset comes from.
   */
  private handleTimelineSlide = (e: FederatedPointerEvent) => {
    //...and only from the pointer that started the scrub - see timelinePointer
    if (this.timelinePointer !== null && e.pointerId !== this.timelinePointer) return;
    const motion = this.motion;
    if (motion.kind !== 'dragging' || motion.surface !== 'timeline') return;
    const lastColumn = this.state.columns.length - 1;
    const pointerX = this.stripX(e.globalX);
    const x = this.onSlider ? pointerX + this.sliderOffset : pointerX;
    const raw = clamp((x / this.stripWidth()) * this.state.columns.length, 0, lastColumn);
    const position = this.snapManualPosition(raw);
    motion.position = position;
    const column = Math.floor(position);
    if (column !== this.state.selected) this.callbacks.selectColumn(column, true);
  };

  // ── the Column Ruler's input (CONTEXT.md: Column Ruler, Ruler Scrub; spec 2026-08-27 §6) ───────
  //
  // THE PRO VIEW'S ONLY CLICK-TO-SELECT SURFACE, and that is the gap the whole feature was for: a
  // settled tap on the notes stage EDITS a cell there (composerInput.stageReleaseIntent resolves it
  // to 'cell-tap'), so before this band the only ways to change column in the Pro View were a stage
  // drag, a mini-timeline scrub or the keyboard. The three handlers below are what make a press on
  // the band reach the selection; the marks they are pressing are drawn by the section further up.
  //
  // GATED BY THE STAGE CHILD ALONE. None of these tests `state.proView`: the strip is added to the
  // stage only in that view (see init and the columnRulerStrip field), so in the Compressed View
  // there is no node to hit-test, no listener to fire, and these methods are unreachable rather than
  // merely inert. That is the same shape the Pro View's other input has - `proTapTargetAt` is
  // reached only from a branch stageReleaseIntent already decided.

  /**
   * The one column addressed by a ruler x, shared by hover, press, scrub and creep. `position` is
   * the scroll the x is resolved against and defaults to the canvas' own - see columnAtCanvasX for
   * the one caller that passes anything else.
   */
  private rulerColumnAt(globalX: number, position?: number): number {
    return clamp(
      Math.floor(this.columnAtCanvasX(globalX, position)),
      0,
      this.state.columns.length - 1
    );
  }

  /** A mouse hover previews the ruler's column resolution without selecting or sounding it. */
  private handleRulerHover = (e: FederatedPointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    const previous = this.rulerHoverX === null ? null : this.rulerColumnAt(this.rulerHoverX);
    const column = this.rulerColumnAt(e.globalX);
    this.rulerHoverX = e.globalX;
    if (column === previous) return;
    //A scrub already owns the same flag and repaints it from handleRulerSlide. Hover becomes the
    //fallback when that pointer releases, so it needs no second render while the press is down.
    if (!this.rulerPointer) this.syncRulerCursorMark();
  };

  /** Leaving the band removes mouse hover; an active scrub remains visible until release. */
  private handleRulerOut = (e: FederatedPointerEvent) => {
    if (e.pointerType !== 'mouse' || this.rulerHoverX === null) return;
    this.rulerHoverX = null;
    if (!this.rulerPointer) this.syncRulerCursorMark();
  };

  /**
   * A POINTER GOING DOWN ON THE BAND: select the column under it, SOUND it, hold the canvas still.
   *
   * LIKE THE MINI-TIMELINE AND UNLIKE THE NOTES STAGE, the press IS the gesture - there is no slop
   * wait, because a press on this band can only ever mean "that column": it cannot become an edit,
   * a pan or a pinch, and a press that never moves is a tap on the column it landed on. So the drag
   * motion is entered here, at the press, and the whole of what makes the canvas hold still is that
   * the FINGER never writes its `position` - only a push into one of the two edge bands does, on
   * the frame rather than on a move (see the Motion type's `ruler` paragraph and advanceRulerCreep).
   *
   * WITH AUDIO, and unconditionally - `selectColumn` is called with no `ignoreAudio` and with no
   * `column !== state.selected` guard, which is the one place this surface deliberately differs from
   * every other gesture in this class. Re-pressing the column already selected must sound it again
   * (spec §2): the band is an instrument you press to hear a column, so "you are already there" is
   * not a reason to stay silent. Composer.svelte's own gates still apply and are what make the
   * cross-cutting cases free - while the transport runs it returns before the preview, so a press is
   * a silent seek; a muted or soloed-out track's notes never reach a voice inside `playSound`.
   *
   * THE SNAP GOES THROUGH THE ONE QUANTISER. `snapManualPosition` is the identity at every position
   * this can be reached at while snapping (the invariant at Motion says the position is a whole
   * column at every instant in that mode), and it is applied anyway so that every manual position in
   * this class is written on the grid the mode asks for - handleStageDown's Catch applies it for the
   * same reason and gets the same nothing out of it.
   *
   * IGNORED OUTRIGHT WHILE ANOTHER POINTER ALREADY OWNS THE BAND - see rulerPointer's `id`. The
   * wheel's idle settle is cancelled for the reason handleTimelineDown cancels it: it would fire
   * mid-gesture and move a canvas this gesture is holding still.
   */
  private handleRulerDown = (e: FederatedPointerEvent) => {
    //only the notes stage takes a right press (CONTEXT.md: Carried Note)
    if (e.button === 2 || this.rightPress) return;
    if (this.rulerPointer || this.state.isRecordingAudio) return;
    this.cancelWheelSettle();
    const column = this.rulerColumnAt(e.globalX);
    //A mouse release stays a hover until pointerout; touch and pen have no persistent hover.
    this.rulerHoverX = e.pointerType === 'mouse' ? e.globalX : null;
    const position = this.snapManualPosition(this.scrollPosition);
    //where the window's edges are in canvas x: the canvas does not move under a scrub, so one
    //measurement at the press holds for the whole gesture
    const left = this.notesApp?.canvas.getBoundingClientRect().left ?? 0;
    this.rulerPointer = {
      id: e.pointerId,
      column,
      soundedAtMs: this.now(),
      //THE CREEP IS ARMED BY THE PRESS, wherever it landed: a press that goes straight down inside
      //an edge band starts walking on its very first frame, with no move needed to arm it. See
      //advanceRulerCreep, and rulerPointer for what these three fields are.
      lastX: e.globalX,
      creepPosition: position,
      creepAtMs: this.now(),
      outerLeft: -left,
      outerRight: window.innerWidth - left,
    };
    //THE MOTION IS ENTERED BEFORE THE SELECTION IS PUBLISHED, which is an ordering claim and not a
    //style: `selectColumn` is what suspends the schedule's authority over the canvas, and an update
    //carrying the new column that arrived while the motion was still `resting` would take
    //syncScrollSchedule's snap branch and slide the canvas onto it - the one thing this gesture
    //promises not to do. Svelte's round-trip is a microtask, so no hand can produce that ordering;
    //writing it the other way round would leave the promise resting on that fact.
    this.enterMotion({ kind: 'dragging', surface: 'ruler', position });
    this.callbacks.selectColumn(column);
    //counted for the visit's usage summary (composerUsage.ts), never sent per press
    composerUsage.rulerPressed();
    //the flag is under the finger from the press onwards, on this frame rather than after the
    //round-trip above comes back - see syncRulerCursorMark
    this.syncRulerCursorMark();
  };

  /**
   * THE SCRUB (CONTEXT.md: Ruler Scrub): the selection follows the finger over a canvas that does
   * not move.
   *
   * SELECTION TRACKS EVERY COLUMN AND THE SOUND IS SPARSE - spec §6's one sentence, and the two
   * halves are separate statements here on purpose. The crossing test is against the scrub's OWN
   * last column (rulerPointer.column) rather than against `state.selected`, for the reason that
   * field's block gives; every crossing publishes, in order, with no column skipped however fast the
   * pointer stream is. Only the `ignoreAudio` argument is throttled, so a sweep is a sparse run
   * through the song rather than a wall of voices - see RULER_SCRUB_AUDIO_MS.
   *
   * THE FINGER WRITES NOTHING INTO THE MOTION. That is the mechanism of "the canvas holds still",
   * and the omission is the code: `syncScrollSchedule` is already suspended for the length of any
   * drag, so a `position` the moves never touch is a canvas the moves never move. The one thing
   * that does write it is the frame, and only while the finger is inside an edge band - see
   * advanceRulerCreep, which reaches the selection through crossRulerColumn below exactly as this
   * does.
   *
   * IT REPAINTS ITSELF, which the drag handlers above deliberately do not. They write a position and
   * let the frame apply it; this one has no position to write, so outside the edge bands the frame
   * it would ride on paints nothing at all (motionPositionAt returns the same number every time).
   * The mark's other half - the selected-column overlay - travels back through Svelte and lands in
   * update(), which lifts its drag suppression for this surface alone; see the paragraph at that
   * branch for why the two are different repaints rather than one.
   */
  private handleRulerSlide = (e: FederatedPointerEvent) => {
    const pointer = this.rulerPointer;
    if (!pointer) return this.handleRulerHover(e);
    //...and only from the pointer that started the scrub - see rulerPointer's `id`
    if (e.pointerId !== pointer.id) return;
    const motion = this.motion;
    if (motion.kind !== 'dragging' || motion.surface !== 'ruler') return;
    //WHERE THE FINGER IS STANDING, recorded on every move whether or not it crossed anything: it is
    //the only x the creep's frames have to ask their zone question about - see rulerPointer.
    pointer.lastX = e.globalX;
    const column = this.rulerColumnAt(e.globalX);
    if (e.pointerType === 'mouse') {
      const inside =
        e.globalX >= 0 &&
        e.globalX <= this.width &&
        e.globalY >= this.columnRulerStrip.y &&
        e.globalY <= this.columnRulerStrip.y + COLUMN_RULER_HEIGHT;
      this.rulerHoverX = inside ? e.globalX : null;
    }
    if (!this.crossRulerColumn(pointer, column)) return;
    this.syncRulerCursorMark();
  };

  /**
   * ONE COLUMN CROSSING OF A RULER SCRUB, whatever moved the finger over it - the hand (a
   * pointermove) or the canvas creeping underneath a hand that is not moving at all
   * (advanceRulerCreep). Both reach the selection through here so that the crossing rule is written
   * once: the two paths differ in what changed the answer to "which column is under the finger",
   * never in what a change to that answer means.
   *
   * THE CROSSING TEST IS AGAINST THE SCRUB'S OWN LAST COLUMN and never `state.selected` - see
   * rulerPointer's `column` for the round-trip gap that makes those two different questions - and
   * only the `ignoreAudio` argument is throttled, so every column is selected in order however fast
   * the crossings arrive while the previews stay a sparse run through the song.
   *
   * @returns whether anything was published, which is what the callers repaint on.
   */
  private crossRulerColumn(pointer: RulerScrub, column: number): boolean {
    if (column === pointer.column) return false;
    pointer.column = column;
    const now = this.now();
    //THE WINDOW IS RE-OPENED BY THE CROSSING THAT USES IT and not by the clock: a scrub that dwells
    //for a second and then crosses one column sounds that column at once, because the last sound was
    //a second ago - the throttle is a minimum GAP between previews, never a cadence they wait for.
    const sounds = now - pointer.soundedAtMs >= RULER_SCRUB_AUDIO_MS;
    if (sounds) pointer.soundedAtMs = now;
    this.callbacks.selectColumn(column, !sounds);
    return true;
  }

  /**
   * THE EDGE CREEP: a scrub pushed into one of the two edge bands walks the canvas toward the song's
   * start or end, and the selection rides the columns passing under the held finger (CONTEXT.md:
   * Ruler Scrub; spec 2026-08-27 USER REVISION - the user reversed an earlier rejection of this).
   *
   * WHY IT REACHES THE SONG'S FAR END AT ALL. A Ruler Scrub selects the column under the finger over
   * a canvas that does not move, so the columns it can reach are the columns ON SCREEN - about
   * twenty of them - and a song is hundreds. Everything past the edge needed a release, a
   * mini-timeline scrub and another press. Pushing into the edge is how every timeline in every
   * editor extends its own reach, and the two bands here ARE the chevron buttons' footprints (see
   * CANVAS_SIDE_BUTTON_WIDTH), so the place you push to walk the song is the place that already
   * walks the song one column per tap.
   *
   * ON THE FRAME, WHICH IS THE WHOLE REASON THIS IS A METHOD AND NOT A LINE IN handleRulerSlide: a
   * finger held still against the edge emits no pointer events, and it is exactly the held finger
   * that has to keep moving the canvas. The frames are already running for the length of any drag
   * (the frame rule at Motion), so this costs the loop one zone test per frame and nothing else.
   *
   * dt IS THE TIME BETWEEN TWO FRAMES' OWN TIMES, not a count of frames, for motionPositionAt's
   * reasons: frames come unevenly and a backgrounded tab misses them. Integrating a speed is the one
   * thing in this class that cannot be re-derived from an absolute clock - the creep has no
   * destination to interpolate toward, only a rate - so it carries `creepAtMs` and advances over the
   * time elapsed since it, which is never negative: a frame that began before the press's stamp
   * waits for the next one (see onMotionFrame).
   *
   * THE ACCUMULATOR IS UNROUNDED AND THE MOTION IS SNAPPED. With smooth scrolling off the Motion
   * invariant says a dragging position is a whole column at every instant, so what is published to
   * the motion goes through snapManualPosition while `creepPosition` keeps the fraction - otherwise
   * a 2 columns/second creep would round to zero on every 16ms frame and never move at all.
   *
   * CLAMPED TO THE SONG, and the clamp is where the creep STOPS: at column 0 or the last column the
   * accumulator has nowhere to go, the position stops changing and the frame goes back to painting
   * nothing. Nothing here ends the gesture - the finger is still down, the release still recentres.
   */
  private advanceRulerCreep(nowMs: number): void {
    const pointer = this.rulerPointer;
    const motion = this.motion;
    if (!pointer || motion.kind !== 'dragging' || motion.surface !== 'ruler') return;
    //A FRAME THAT BEGAN BEFORE THE PRESS'S STAMP neither creeps nor moves the stamp back - see
    //advanceCarryCreep and onMotionFrame
    const elapsedMs = nowMs - pointer.creepAtMs;
    if (!(elapsedMs > 0)) return;
    pointer.creepAtMs = nowMs;
    const edge = rulerEdgeScrollAt({
      x: pointer.lastX,
      //the same inset ComposerCanvas.svelte holds the left chevron to, from the same function
      stripInset: this.state.proView ? proStripWidth(this.proRowHeightPx()) : 0,
      canvasWidth: this.width,
      bandWidth: CANVAS_SIDE_BUTTON_WIDTH * this.remScale,
      //...and on past the canvas, faster still, to the window's edge (user revision 2026-12-08)
      outerLeft: pointer.outerLeft,
      outerRight: pointer.outerRight,
    });
    if (!edge) return;
    const last = Math.max(0, this.state.columns.length - 1);
    //THE ACCUMULATOR IS ITS OWN AUTHORITY, deliberately never re-read from the motion: in snap
    //mode the motion holds a floored column, and seeding from it would discard the fraction the
    //2 col/s rate lives in (see the header). The clamp only re-bounds it to a song an edit may
    //have shortened; the one mid-gesture writer that can floor the motion underneath it (a
    //smoothScroll flip in syncScrollSchedule) is re-converged by the next snapManualPosition
    //write below, a transient of under one column.
    const from = clamp(pointer.creepPosition, 0, last);
    const next = clamp(from + edge.direction * edge.speed * (elapsedMs / 1000), 0, last);
    pointer.creepPosition = next;
    const snapped = this.snapManualPosition(next);
    if (snapped === motion.position) return;
    motion.position = snapped;
    //THE COLUMN AGAINST THE POSITION THIS FRAME IS ABOUT TO PAINT, not the one it is painting from -
    //see columnAtCanvasX. The repaint is the frame's own: onMotionFrame applies `snapped` right
    //after this returns, applyScrollPosition moves the flag, and the frame renders once after it,
    //so publishing here and painting there is one frame's worth of work rather than two.
    this.crossRulerColumn(pointer, this.rulerColumnAt(pointer.lastX, snapped));
  }

  /**
   * THE RELEASE, which is what moves the canvas (CONTEXT.md: Ruler Scrub) - the recentring ADR-0014
   * calls "the feature, not a side effect of it".
   *
   * `state.selected` AND NOT THE SCRUB'S OWN LANDED COLUMN, which are the same column at every
   * instant a hand can produce and come apart in exactly one case worth having: a scrub made WHILE
   * THE SONG PLAYS is a moving seek, and a finger that lands and then rests for a beat before
   * lifting leaves the transport advancing `selected` underneath it. Easing to the finger's column
   * there would drag the canvas backwards to a column the playhead has already left, and the next
   * transport tick would immediately correct it. `selected` is the authority at rest (see the Motion
   * type) and this is that rule applied to the one gesture whose target can go stale.
   *
   * NO `selectColumn` ON THE WAY OUT, unlike every other settle in this class. Those publish a
   * ROUNDED landing the gesture never selected while it ran (a drag selects floors, the timeline
   * selects floors, a wheel selects floors); a Ruler Scrub has already selected precisely the column
   * it is settling on, at the crossing, so a publish here would be a second call carrying the number
   * the composer already holds. What that costs is the `forceAnchor` those calls carry - and the
   * one thing forceAnchor buys, re-anchoring playback on a release that lands on its own last
   * published floor, this gesture has no case for: every crossing during playback already re-anchors
   * (`jumped` is true by construction), and a press that never crossed anything never took the
   * transport's ownership away.
   *
   * The event is optional for handleTimelineUp's reason: resetPointerDown has no pixi event to pass
   * on for a pointercancel or a blur, and those must end the scrub regardless of which pointer they
   * name. Clearing `rulerPointer` before the ease is what hands the flag from the finger to
   * `rulerSettling`'s `state.selected` - the same column, so the mark does not move on the lift -
   * and hands a mouse back its hover ghost - see columnRulerFlagX and columnRulerHoverX.
   */
  private handleRulerUp = (e?: FederatedPointerEvent) => {
    //a release from a pointer that never owned the band is not this gesture ending - see
    //rulerPointer's `id`
    if (e && this.rulerPointer && e.pointerId !== this.rulerPointer.id) return;
    this.rulerPointer = null;
    const motion = this.motion;
    if (motion.kind === 'dragging' && motion.surface === 'ruler') {
      this.easeTo(clamp(this.state.selected, 0, this.state.columns.length - 1));
      //THE PLAYHEAD RIDES THIS EASE HOME (CONTEXT.md: Playhead, Ruler Scrub). Set AFTER the call and
      //only if one actually began - `easeTo` settles outright in snap mode and when the canvas is
      //already there, and enterMotion clears the flag on its way in either way. See rulerSettling.
      if (this.motion.kind === 'easing') this.rulerSettling = true;
    }
    //Snap mode repaints during easeTo, but glide mode waits for its first frame. Apply the release
    //state now: touch drops the flag back to the anchor (or, in snap mode, hides it); a mouse still
    //over the band gets its hover ghost back.
    this.syncRulerCursorMark();
  };

  /**
   * THE FLAG, MOVED UNDER THE POINTER - called when hover, scrub or release changes its transient
   * position/visibility, and the one repaint in this class that a motion does not pay for. It asks
   * for a render (requestRender), which the frame makes once with whatever else landed in it.
   *
   * WHY IT CANNOT RIDE ON A FRAME. The frames are running (the scrub is a `dragging` motion, and the
   * frame rule at Motion follows from that), but for a finger anywhere but the two edge bands every
   * one of them reads the same unmoved `motion.position` and returns without painting - which is
   * exactly right, because the canvas is meant to hold still, and exactly why the flag has to ask
   * for its own render. (A creeping scrub is the one case where the frame IS painting, and
   * applyScrollPosition carries the flag along inside it - which is why advanceRulerCreep publishes
   * its crossing and calls nothing here.) syncColumnRulerTempo is the same shape for the same
   * reason: a change nothing else in the class would repaint.
   *
   * WHY IT CANNOT WAIT FOR update() EITHER. The selection round-trips through Svelte, so the earliest
   * an update can carry the new column is the next microtask - a visible lag on a mark that is
   * supposed to be pinned to a fingertip - and with `smoothScroll` ON there is no update that would
   * paint it at all: `overlayColumn` is NO_OVERLAY_COLUMN in that mode and the scroll position has
   * not moved, so update()'s repaint test is false however its drag suppression is written. The
   * suppression lift over there is about the OVERLAY (the snap mode's mark), which this cannot draw
   * because it does not know which column is losing it; the two repaints cover different marks and
   * both are needed.
   *
   * syncColumnRuler and not a bare `columnRulerFlag.x` write, which would be overwritten by the
   * next paint seam and would put a second statement of the flag's x in the class - see that method
   * for the two numbers every call writes.
   */
  private syncRulerCursorMark(): void {
    this.syncColumnRuler();
    this.requestRender();
  }

  // Called by ComposerCanvas.svelte's prev/next-breakpoint buttons and its own
  // composer_canvas shortcut listener.
  //
  // STEPS OVER THE FIXED BREAKPOINTS TOO (the first and last columns - see isFixedBreakpoint),
  // which is what they are for: stepping right from anywhere always has somewhere to land, and the
  // last one it lands on is the end of the song.
  handleBreakpoints = (direction: 1 | -1) => {
    const { selected, columns } = this.state;
    const breakpoints = withFixedBreakpoints(this.state.breakpoints, columns.length);
    const breakpoint =
      direction === 1 //1 = right, -1 = left
        ? breakpoints.filter((v) => v > selected).sort((a, b) => a - b)
        : breakpoints.filter((v) => v < selected).sort((a, b) => b - a);
    if (breakpoint.length === 0) return;
    if (columns.length >= breakpoint[0] && breakpoint[0] >= 0) {
      this.callbacks.selectColumn(breakpoint[0]);
    }
  };

  /**
   * WHAT COUNTS AS A GRAB ON THE NOTES STAGE: the whole canvas, and not the strip the columns
   * happen to occupy.
   *
   * The container is NARROWER than the canvas wherever the song runs out - the first column starts
   * AT the playhead, so at scroll position 0 the left half of the canvas is empty; at the last
   * column the right half is; and a song shorter than the screen, which is every song that has just
   * been started, is surrounded by empty canvas at every scroll position it has. Those margins are
   * part of the same surface as far as a finger is concerned, so they route to the same three
   * handlers rather than to a gesture of their own. Nothing downstream needs to know: the drag is a
   * DELTA from wherever the press landed (see handleStageSlide) and never reads the column under it,
   * and the click path was already clamped, so a release out there picks the nearest end column.
   *
   * The CANVAS bound is still enforced, and is why this is not simply `true`. pixi registers its
   * pointerup on globalThis rather than on the canvas element, so a release ANYWHERE on the page is
   * hit-tested against this container; without the bound, letting go of a button elsewhere in the
   * composer would reach handleStageUp as a click and both select and SOUND an end column.
   *
   * `x` and `y` arrive in the container's own space, so the canvas' left edge sits at `-container.x`.
   * That offset is read back off the container rather than recomputed from `scrollPosition`: it is
   * the exact value pixi inverted to produce `x`, and applyScrollPosition leaves the two disagreeing
   * for as long as an audio recording is running.
   *
   * THE `y` BOUND IS THE NOTES REGION and not the canvas, which is load-bearing now that the
   * mini-timeline shares the canvas: `this.height` stops exactly where the strip starts, so a
   * timeline scrub's release does not also reach handleStageUp - which calls selectColumn WITHOUT
   * `ignoreAudio` and would sound a column on every scrub.
   *
   * The reverse case needs nothing here. The timeline strip is a LATER child of the same stage, so
   * pixi hit-tests it first (it walks children in reverse and returns on the first hit), and its own
   * hitarea answers every point while its drag runs - so a timeline drag never reaches this
   * container at all. That makes the stage child ORDER load-bearing rather than cosmetic;
   * test/composerRenderer.test.ts's mount() states it.
   *
   * THE COLUMN RULER'S BAND IS THE SECOND CONTAINER THAT ORDERING NOW CARRIES (spec §6). It sits
   * between this one and the strip, so both halves above hold of it too: its band is above `y = 0`
   * in this container's space and is therefore already outside the bound, and while a Ruler Scrub
   * runs its hitarea answers every point - so a scrub can never also reach a column, whatever the
   * finger wanders over. Which is why the ruler needed no exclusion here in either direction.
   */
  private testStageHitarea = {
    contains: (x: number, y: number) => {
      //while the stage is being dragged the pointer must keep reaching this container even outside
      //the canvas, which is what puts it on the composed path pixi dispatches pointerup along
      if (this.stagePointer) return true;
      const canvasX = x + this.notesColumnsContainer.x;
      if (canvasX < 0 || canvasX > this.width || y < 0 || y > this.height) return false;
      return true;
    },
  };

  /**
   * WHAT COUNTS AS A GRAB ON THE MINI-TIMELINE. `x` and `y` arrive in the content container's own
   * space, which pixi produces by inverting the strip's world transform - so the strip's offset onto
   * the canvas is already undone here, in x as well as in y, and the bounds are the strip's own
   * `0..stripWidth()` by `0..timelineHeight`.
   *
   * THE x BOUND IS WHAT KEEPS THE BUTTONS FROM ALSO SCRUBBING. The three DOM buttons stand on
   * exactly `[0, TIMELINE_INSET_LEFT]` and `[width - TIMELINE_INSET_RIGHT, width]` in canvas space,
   * which is precisely what this rejects - so a press anywhere in those two bands reaches no handler
   * at all, whether it lands on a button (which swallows it in the DOM) or on 3.2px of bare canvas
   * beside one (which falls through and is declined here, and by the notes stage on `y >
   * this.height`). The right-hand button's `margin-left: auto` consumes the row's free space, while
   * the parent control row's gap and padding supply its fixed 3.2px clearances.
   */
  private testTimelineHitarea = {
    contains: (x: number, y: number) => {
      // DEFERRED WHILE A PRESS OWNS THE NOTES SURFACE, which is new with the merged canvas and is
      // load-bearing rather than defensive. This container is a LATER child of the same stage, so
      // pixi hit-tests it BEFORE the notes container and returns on the first hit; without this, a
      // stage drag whose pointer wanders down into the strip is claimed here and the drag freezes
      // until the pointer comes back up. `stagePointer` is the PRESS rather than the drag, so the
      // deferral covers the whole gesture including the pre-slop part.
      //
      // The two ownership tests below and above cannot both hold: handleTimelineDown is reachable
      // only if this hitarea answered, which needs `stagePointer === null`, and handleStageDown only
      // if this one declined, which a running timeline drag never does.
      //
      // WHAT NEITHER OF THEM DECIDES is which POINTER is being asked about - `contains` is handed a
      // point and nothing else. So both of these route a SECOND concurrent press exactly as if it
      // were the first one's continuation, and the guards that reject it live in the handlers (see
      // stagePointer's `id` and timelinePointer) rather than here.
      if (this.stagePointer) return false;
      //...AND WHILE A RULER SCRUB OWNS THE CANVAS, for the same reason and in the same direction:
      //the ruler's band is flush UNDER this one, so a scrub whose finger drifts a few px upward
      //crosses into the strip - and this container, being the LAST stage child, would claim the move
      //and freeze the scrub until the finger came back down. It also declines the second finger a
      //scrub cannot have (see rulerPointer's `id`), which is the same thing said about a different
      //pointer. A no-op in the Compressed View, where `rulerPointer` is never written at all.
      if (this.rulerPointer) return false;
      //same reason as the stage's, for the timeline's own drag
      const motion = this.motion;
      if (motion.kind === 'dragging' && motion.surface === 'timeline') return true;
      if (x < 0 || x > this.stripWidth() || y < 0 || y > this.timelineHeight) return false;
      return true;
    },
  };

  /**
   * WHAT COUNTS AS A PRESS ON THE COLUMN RULER (spec §6): the band's own y range over the FULL width
   * of the canvas.
   *
   * `x` and `y` arrive in the strip's own space, which pixi produces by inverting its world
   * transform - so the band's y offset onto the canvas is already undone here and the bounds are
   * `0..this.width` by `0..COLUMN_RULER_HEIGHT`, which is the band exactly. The x bound is the
   * CANVAS' and is compared against `this.width` rather than against a container's, because the
   * strip's own x is 0 (see the columnRulerStrip field) - band-local x and canvas x are the same
   * number here, which is also what lets handleRulerDown hand `globalX` straight to
   * columnAtCanvasX.
   *
   * NO TIMELINE_INSET_*, and that is the one place this parts company with the strip flush above it.
   * Those insets exist to decline the two bands where the three DOM timeline buttons stand, and
   * those buttons stand over the MINI-TIMELINE - a different 36.4px of canvas. Nothing floats over
   * this band, so every column of it is pressable including the first and the last, which is what
   * "the whole band is column-addressed at the same x-resolution as the notes below" means.
   *
   * DEFERRED WHILE A PRESS OWNS THE NOTES SURFACE, the deferral testTimelineHitarea documents,
   * inherited here for the same load-bearing reason: this container is a LATER stage child than the
   * notes columns, so pixi asks it FIRST, and without this a stage drag whose pointer wanders up
   * into the band is claimed here and the drag freezes until the pointer comes back down. It is also
   * what keeps the SECOND FINGER OF A DURATION HOLD on its documented path - with the popover open
   * under a finger on the canvas, a second finger anywhere (this band included) scrolls the song
   * (CONTEXT.md: Duration Hold), and that press has to reach handleStageDown's beginProHoldScroll
   * rather than starting a scrub against the hand already holding the gesture. A hold opened from a
   * KEY leaves no `stagePointer`, so a Ruler Scrub is free there and edits the span one column per
   * crossing - the "from any source" rule, which needs no code on either side.
   *
   * ANSWERS EVERYTHING ONCE A SCRUB IS RUNNING, which is the stage's own rule and what puts this
   * container on the composed path pixi dispatches the moves and the pointerup along: a scrub whose
   * finger leaves the band - or the canvas - keeps tracking columns and still settles on release.
   * The notes stage needs nothing to stay out of its way, because being asked SECOND is the whole of
   * that: this returns true for every point while the scrub lasts, so the columns never see it.
   */
  private testRulerHitarea = {
    contains: (x: number, y: number) => {
      if (this.stagePointer) return false;
      if (this.rulerPointer) return true;
      if (x < 0 || x > this.width || y < 0 || y > COLUMN_RULER_HEIGHT) return false;
      return true;
    },
  };

  /**
   * The window-level release: a pointerup anywhere, a pointercancel, and a blur - the last two
   * produce no pixi event at all, and the cancel is the one that would otherwise strand the canvas
   * in `dragging` for good (see init for what pixi does and does not listen to).
   *
   * IDEMPOTENT against the pixi handlers, which is what makes it safe to have both. pixi registers
   * its own pointerup on `globalThis` in the CAPTURE phase and this listener is on `window` in the
   * bubble phase, so handleStageUp/handleTimelineUp run first and have already left `dragging` by
   * the time this does anything; settleStageDrag and the timeline's own settle both return when the
   * motion is not theirs.
   *
   * THE ONE DECISION THIS LISTENER ADDS is whether the release may FLICK. A window `pointerup` is
   * a real release and passes `mayCoast: true`, the same as the pixi path; `pointercancel` and
   * `blur` interrupted the gesture, so their velocity is not a throw and they settle as before -
   * in practice the trailing-window rule would usually say no anyway, but the flag states it
   * rather than leaning on timing.
   */
  private resetPointerDown = (e: Event) => {
    // A SECOND POINTER'S RELEASE IS NOT THIS GESTURE ENDING - the same rule the pixi handlers now
    // apply, restated here because this listener is on `window` and therefore hears every pointer on
    // the page. Without it the id guards above buy nothing: the second finger's pointerup reaches
    // this instead and settles the drag the first finger is still holding.
    //
    // Only events that NAME a pointer are filtered. `blur` names none and must cancel whatever is
    // running, and a `pointerup`/`pointercancel` naming a pointer this class never recorded (a press
    // that started outside the canvas) is let through unchanged - there is nothing of ours for it to
    // settle, and the branches below already return when the motion is not a drag.
    const id = 'pointerId' in e ? (e as PointerEvent).pointerId : null;
    //...EXCEPT WHILE A PINCH IS RUNNING, where BOTH fingers are this gesture and either one leaving
    //ends it. The filter below would drop the second finger's release and leave the pinch holding a
    //pointer the page has forgotten - which the next press would then be measured against.
    if (this.proPinch) {
      if (id !== null && id !== this.proPinch.a.id && id !== this.proPinch.b.id) return;
      this.endProPinch();
      return;
    }
    //...and the same kind of exception WHILE A DURATION HOLD'S SECOND FINGER IS SCROLLING, where
    //two fingers are down and the owner test below would answer for neither of them:
    // - THAT finger's release ends its scroll, and only it;
    // - ANY OTHER named pointer's release is the hold's own finger leaving (handleStageUp has
    //   usually ended it already, and both calls here are idempotent), which must NOT settle the
    //   drag the remaining finger is still driving - the general teardown below would.
    //A `blur` names nobody, falls through, and ends everything, which is what it means.
    if (this.proHoldScroll && id !== null) {
      if (id === this.proHoldScroll.id) this.endProHoldScroll();
      else {
        this.stagePointer = null;
        this.cancelProLongPress();
        this.endProHold();
      }
      return;
    }
    //THE THREE SURFACES' OWNERS, AS ONE NUMBER, which they can be because they are mutually
    //exclusive by construction: each hitarea declines while either of the others holds a press, and
    //each handler declines a pointer that is not its own. So at most one of these three is set, and
    //the chain reads "whichever gesture is running, who owns it".
    const owner = this.stagePointer?.id ?? this.timelinePointer ?? this.rulerPointer?.id ?? null;
    if (id !== null && owner !== null && id !== owner) return;
    //captured before the nulls for the reason handleStageUp captures: the Flick decision reads
    //the press record's samples
    const stageRelease = this.stagePointer
      ? {
          samples: this.stagePointer.samples,
          atMs: this.now(),
          mayCoast: e.type === 'pointerup',
        }
      : undefined;
    this.stagePointer = null;
    this.timelinePointer = null;
    //Cancel/blur provides no subsequent pointerout, so a desktop hover cannot survive it. A normal
    //pointerup keeps hover when the mouse is still over the band; pointerout owns leaving it.
    if (e.type !== 'pointerup') this.rulerHoverX = null;
    //...and the Column Ruler's, which is the one whose loss is VISIBLE beyond the frozen canvas: the
    //flag is drawn from this record (columnRulerFlagX), so a scrub the page forgot would
    //leave the flag standing on the column the finger was over the last time anything painted
    this.rulerPointer = null;
    //a gesture nothing else ended must not leave a hold counting down onto a canvas no finger is on
    this.cancelProLongPress();
    //...nor a Duration Hold running against a hand the page has forgotten. The scroll record goes
    //with it, unsettled: the branch below settles the drag itself, once, for whichever finger had it
    this.proHoldScroll = null;
    this.endProHold();
    const motion = this.motion;
    if (motion.kind !== 'dragging') return;
    if (motion.surface === 'stage') return this.settleStageDrag(stageRelease);
    //a right drag's creep is ended by the right press's own listeners (endRightPress), which hear
    //this same release first - they are registered in the capture phase
    if (motion.surface === 'carry') return;
    //EXHAUSTIVE ON THE SURFACE, and stated as three branches rather than "stage or the other one":
    //a `ruler` drag routed to handleTimelineUp would be declined there (that method returns unless
    //the motion is the timeline's) and left `dragging` forever - which is the frozen canvas this
    //whole listener exists to prevent, arriving through the listener itself.
    if (motion.surface === 'ruler') return this.handleRulerUp();
    this.handleTimelineUp();
  };

  private handleThemeChange = () => {
    this.stageBackgroundColor = ThemeProvider.get('primary').rgb().rgbNumber();
    this.theme = {
      timeline: {
        hex: ThemeProvider.layer('primary', 0.1).hex(),
        hexNumber: ThemeProvider.layer('primary', 0.1).rgb().rgbNumber(),
        selected: ThemeProvider.get('composer_accent').negate().rgb().rgbNumber(),
        border: ThemeProvider.get('composer_accent').rgb().rgbNumber(),
      },
      sideButtons: {
        hex: ThemeProvider.get('primary').darken(0.08).hex(),
        rgb: colorToRGB(ThemeProvider.get('primary').darken(0.08)).join(','),
      },
      main: {
        background: ThemeProvider.get('primary').rgb().rgbNumber(),
        backgroundHex: ThemeProvider.get('primary').hexa(),
        backgroundOpacity: Math.max(ThemeProvider.get('primary').alpha(), 0.8),
      },
      tailAccent: ThemeProvider.get('accent').rgbNumber(),
      playhead: ThemeProvider.get('accent').rgbNumber(),
      selectedColumn: ThemeProvider.get('composer_accent').rgb().rgbNumber(),
      minimap: {
        current: ThemeProvider.get('composer_main_layer').rgbNumber(),
        visible: ThemeProvider.get('composer_secondary_layer').rgbNumber(),
      },
      pro: composerProTheme(),
    };
    this.recalculateCacheAndSizes();
    if (this.notesApp) this.notesApp.renderer.background.color = this.theme.main.background;
    this.applyNotesCanvasOpacity();
  };

  /**
   * TELL THE SCROLLBAR WHERE THE CAMERA IS (onProScroll). Called beside drawProArrows from both
   * seams that paint the camera, and a no-op unless one of the three numbers moved since the last
   * report - which is what keeps the steady playback tick from crossing into Svelte at all.
   */
  private notifyProScroll(): void {
    const scroll: ProScroll = {
      cameraY: this.cameraY,
      contentHeight: this.proAxis().rowCount * this.proRowHeightPx(),
      viewportHeight: this.height,
    };
    const last = this.reportedProScroll;
    if (
      last &&
      last.cameraY === scroll.cameraY &&
      last.contentHeight === scroll.contentHeight &&
      last.viewportHeight === scroll.viewportHeight
    ) {
      return;
    }
    this.reportedProScroll = scroll;
    this.callbacks.onProScroll?.(scroll);
  }

  private notifyGeometry() {
    this.callbacks.onGeometryChange({
      width: this.width,
      height: this.height,
      timelinePadding: TIMELINE_BAND_PADDING,
      timelineHeight: this.timelineHeight,
      timelineTop: composerTimelineStripY(this.state.proView, this.height),
      //THE RULER'S BAND, and 0/0 in the Compressed View - which is the shape `rowHeight` beside it
      //already uses for "this view does not have one", rather than a nullable the template would
      //have to unwrap. composerColumnRulerY answers only for the Pro View and takes no flag to say
      //so (see its own block), so the branch is here, on the one boolean the whole band stands
      //behind - and it is the SAME call positionColumnRuler places the container with, so the
      //report and the drawing cannot disagree about where the band is.
      rulerTop: this.state.proView ? composerColumnRulerY(this.timelineHeight) : 0,
      rulerHeight: this.state.proView ? COLUMN_RULER_HEIGHT : 0,
      rowHeight: this.state.proView ? this.proRowHeightPx() : 0,
      hasCache: this.cache !== null,
    });
  }

  // The entry point ComposerCanvas.svelte's $effect calls on every reactive-state change - the
  // props channel; theme reaches this class separately, through subscribeTheme.
  // Does not re-read columnsPerCanvas: a changed value arrives via a fresh ComposerRenderer
  // instance instead, because the parent wraps this component in
  // {#key settings.columnsPerCanvas.value}.
  //
  // FIVE OUTCOMES, cheapest last, and listed in the order the code tests them:
  //  - full repaint, when needsUnconditionalRepaint reports a change - or when there is no
  //    trustworthy baseline to compare against at all (see paintedState);
  //  - the column GRAPH moved and nothing else did: the same full-repaint path, narrowed to the
  //    columns whose own `version` counter differs from what their view last painted (phase 4).
  //    Both scenes are still walked - the timeline content is rebuilt whole, and every drawn
  //    column is still visited - so what this saves is the paint of the columns an edit did not
  //    reach, which for a one-note edit is the whole window but one;
  //  - the SCROLL POSITION moved - not `selected`, and the inline comment at that branch says why
  //    the two are different questions: applyScrollPosition, which shifts the scene already on
  //    screen. That is the playback tick with smooth scrolling off, and it is the reason this diff
  //    exists - during playback the structure does not change, so the diff has nothing to report
  //    and the tick costs O(window) rather than O(song). It is ALSO the jump that re-anchors a
  //    running glide, which is why it is tested before the motion branch rather than after: that
  //    update moves the position WHILE a motion runs, and applied here the scene agrees with it at
  //    once, whatever the next frame's motion step then finds;
  //  - a MOTION is running and this update did not move the position: the frame owns the offset,
  //    the window and the overlay from here, and this records the baseline and returns. That is
  //    the steady playback tick with smooth scrolling on, and every update that lands mid-gesture
  //    whose overlay did not move either;
  //  - neither: return without asking for a render. A state differing from the last painted one only in
  //    fields needsUnconditionalRepaint does not compare lands here; that method's closing
  //    paragraph says what each of those is doing on the state object.
  update(state: ComposerRendererState): void {
    const previous = this.paintedState;
    // FIRST, unconditionally, and before any early return: the pointer/wheel/hitarea handlers all
    // read this.state, and they must never see the state of a previous update.
    this.state = state;
    // ...and the idle prefill of note pictures follows it at once, for the same reason: a slice
    // reads the song this.state holds, and must never walk one the prefill was not started for. A
    // track switch, a roster or Basepoint change and an edit each start it again; a playback tick
    // moves none of what it compares and costs six comparisons.
    this.syncNotePrefill();
    // BEFORE any repaint decision: every path below reads `scrollPosition` for the container offset
    // and `overlayColumn` for the overlay, and these are what move them. R1's two mode-gated values
    // are written unconditionally rather than behind a change test, for the reason ColumnView.paint
    // writes properties the object already holds.
    this.overlayColumn = state.smoothScroll ? NO_OVERLAY_COLUMN : state.selected;
    this.playheadGraphics.visible = this.playheadIsVisible(state);
    // ...and WHICH mark that is, beside the question of whether it is on screen. Here rather than
    // further down for the same reason `visible` is: every early return below leaves the playhead
    // as this update found it, and a transport flip is exactly the update most likely to take one
    // (the position is often already where the transport wants it). Guarded on the flip inside, so
    // this costs a comparison on the playback ticks it also sees.
    this.syncPlayheadVariant(state);
    const previousScrollPosition = this.scrollPosition;
    //the LAST UPDATE, not the last paint - see the field for why the schedule needs the other one
    const previousUpdate = this.previousState;
    this.previousState = state;
    //A RIGHT DRAG THE COMPOSER CHANGED UNDER is abandoned, writing nothing (CONTEXT.md: Carried
    //Note): playback starting, a layer switch, the song locking, another song or view
    if (this.rightPress && rightPressCancelledBy(previousUpdate, state)) this.endRightPress();
    //...and a hover grip the song or the roster changed under is dropped; the next move asks again
    if (
      this.hoverGrip &&
      (state.structureVersion !== previousUpdate?.structureVersion ||
        state.currentLayer !== previousUpdate?.currentLayer ||
        state.instruments !== previousUpdate?.instruments ||
        state.isPlaying ||
        state.songLocked)
    ) {
      this.setHoverGrip(null);
    }
    //...and the Column Ruler's TEMPO flip, here for exactly the reason syncPlayheadVariant is:
    //every early return below leaves the band as this update found it. Guarded on the flip inside,
    //so this costs one comparison on the ticks it also sees.
    this.syncColumnRulerTempo(previousUpdate, state);
    if (state.isRecordingAudio) {
      this.timelineMinimapWasPlaying = state.isPlaying;
      this.timelineMinimapPending = true;
      this.cancelTimelineMinimapBuild();
      this.syncScrollSchedule(previousUpdate, state);
      if (!previousUpdate?.isRecordingAudio) {
        this.notesColumnsContainer.visible = false;
        this.timelineStrip.visible = false;
        this.playheadGraphics.visible = false;
        //...and the Pro View's layers with them: they frame the notes, and a zone overlay left
        //standing over a blanked canvas is a band of dimmed nothing. draw() turns them back on with
        //the columns (see the visibleTimeline gate there).
        this.setProLayersVisible(false);
        this.requestRender();
        this.paintedState = null;
      }
      return;
    }
    // Content invalidation is independent from the immediate Pixi repaint diff. This schedules a
    // latest-state static bitmap while stopped, or records that work as pending while playing.
    if (this.contextLost || this.replacingLostRenderer) {
      this.timelineMinimapWasPlaying = state.isPlaying;
      this.timelineMinimapPending = true;
      this.cancelTimelineMinimapBuild();
    } else {
      this.syncTimelineMinimapState(state);
    }
    this.syncScrollSchedule(previousUpdate, state);
    // THE PRO VIEW'S OWN DIFF, and it is asked BEFORE the early returns below because two of the
    // three things it does are not repaints: it retargets the camera (which the frames then ease)
    // and it recomputes the zone every later paint reads. What it RETURNS is the third - whether
    // what it noticed also needs the whole window repainted. A no-op in the Compressed View.
    const proInvalidated = state.proView ? this.syncProView(previousUpdate, state) : false;
    if (this.contextLost || this.replacingLostRenderer) {
      this.paintedState = null;
      return;
    }
    if (previous === null) return this.draw();
    const cacheData = this.cache?.cache;
    if (!cacheData) return this.draw();
    if (this.needsUnconditionalRepaint(previous, state) || proInvalidated) return this.draw();
    if (previous.structureVersion !== state.structureVersion) {
      // The overlay may have moved in the same batch - note entry is not gated on isPlaying - and a
      // skipped column that gained or lost it would keep the wrong sprite state, so the narrowed
      // repaint ends in the same fix-up applyScrollPosition uses.
      return this.draw(true);
    }
    // DID THIS UPDATE MOVE THE POSITION ITSELF? That is the question, and not whether a motion is
    // running - the two are independent, and syncScrollSchedule's discontinuity branch is where
    // they come apart: it re-anchors a glide on a new column AND leaves the frames running. Applied
    // here, the scene and the baseline below agree with this update at once, and the next frame
    // renders it whether or not its own motion step moves anything.
    //
    // The SCROLL POSITION rather than `selected`, which are the same test while both are snapped and
    // different in the one case that matters: playback STOPPING mid-glide moves the position from
    // wherever the playhead had reached to `selected`, without `selected` itself moving.
    //
    // THE OVERLAY IS THE SECOND HALF of the test, and not a redundant one. Usually the two move
    // together - in snap mode `overlayColumn` IS `state.selected` and rest() has just put the
    // position there as well, and in glide mode it is NO_OVERLAY_COLUMN and never moves - but a
    // SETTLE arrives at its target BEFORE the selectColumn it asked for comes back through Svelte.
    // While snapping that settle is instantaneous, so by the time this update lands the position is
    // already right and only the highlight is stale; with nothing here to catch it, control falls
    // to the motion branch (which is resting) and returns, leaving the highlight on the column the
    // gesture started from until something else moves the canvas. This is also what keeps the
    // overlay following a SNAP-MODE DRAG, whose frames move the position only once per column
    // crossed: `overlayColumn` is written here and in the constructor, and the constructor's write
    // happens before any frame or any later update - so an update is the only thing that can make
    // it stale once the renderer is live, and this is the only place that has to notice.
    // NOT WHILE A POINTER IS DOWN. During a drag `syncScrollSchedule` returns at its first
    // statement, so `scrollPosition` here is still the column the canvas is ON, while the motion
    // already holds the one the finger has reached. Painting from this method would put the mark on
    // the new column against a canvas still showing the old one - once per column crossed, which is
    // what read as the highlight flickering behind the drag.
    //
    // Waiting for the frame drops nothing FOR A DRAG's OWN MOVES: the drag calls selectColumn only
    // when `floor(position)` changes, so the mark and the position always move together and the
    // frame's position test covers both. It is not a general claim - a selectColumn from somewhere
    // else while a pointer is down (the next_column shortcut) moves the mark with the canvas still,
    // and that repaints on the next drag move rather than at once.
    //
    // ...EXCEPT ON THE RULER, WHICH IS THE OPPOSITE CASE (CONTEXT.md: Ruler Scrub; spec §10's first
    // risk). The suppression above is about a canvas that IS moving: the mark's new column is
    // painted against pixels the frame has not yet shifted, so the highlight leads the canvas by one
    // column for as long as the finger travels. A Ruler Scrub moves the selection over a canvas that
    // is deliberately STILL - no move ever writes `motion.position` for that surface - so there is
    // no frame coming to reconcile anything with, no stale pixels to paint against, and nothing else
    // that would ever repaint the mark: with the suppression left in place the overlay freezes on
    // the column the scrub started from and unfreezes at the release. The EDGE CREEP does write a
    // position, and it needs this branch no more than a stage drag would: it publishes its crossing
    // from inside the frame that is about to apply the same position, so by the time that publish
    // comes back through Svelte the pixels have already moved and this branch merely repaints the
    // mark onto a canvas that agrees with it. This is the one place the
    // existing machinery does not simply extend, and lifting it for `surface === 'ruler'` alone is
    // the whole of the extension - the stage's and the timeline's behaviour is byte-identical, since
    // neither can reach this branch any more than it could before.
    //
    // WHAT THIS PAINTS IS THE OVERLAY, and the cursor flag rides along inside applyScrollPosition.
    // The flag has already been moved by the crossing itself (syncRulerCursorMark, which is what
    // covers the glide mode where this branch has nothing to notice: `overlayColumn` is
    // NO_OVERLAY_COLUMN there and the scroll position has not moved either). The two repaints cover
    // two different marks; see that method for why neither can do the other's half.
    const draggingSurface = this.motion.kind === 'dragging' ? this.motion.surface : null;
    if (
      (draggingSurface === null || draggingSurface === 'ruler') &&
      (previousScrollPosition !== this.scrollPosition ||
        this.paintedOverlayColumn !== this.overlayColumn)
    ) {
      this.applyScrollPosition(this.scrollPosition);
      this.paintedState = state;
      return;
    }
    if (this.motion.kind !== 'resting') {
      // The frame is what paints from here, and the frame loop is already running. Recording the
      // baseline is still this call's job: the next update diffs against the last state that
      // reached the screen, and the frame that follows this one puts this one's columns there.
      this.paintedState = state;
    }
  }

  /**
   * Everything the painted output depends on EXCEPT `selected` and the column graph - the two
   * inputs the paths below know how to apply to less than the whole window.
   *
   * The fields listed here stay on the full repaint, as a decision rather than a gap - but for two
   * different reasons, so the bullets say which applies. The first six change the pixels of a
   * column whose own `version` counter did not move, so the per-column skip cannot see them; the
   * last two are cheap gates that a narrowed path would reach a different way:
   *  - `instruments` decides note textures (computeGridRowCellMarks), the dimming of stranded
   *    rows (computeGridStrandedMarks) and which tails draw at all, for every column. It no longer
   *    decides WHERE a note sits - placement is the Note Id's canonical row (ADR-0004) - but each
   *    of those three still changes the pixels of a column whose `version` counter did not move;
   *  - `currentLayer` is the block of every cell's marks plus the tail accent/dim, for every column;
   *  - `beatMarks` is the bar-group alternation, i.e. the background slot of every column;
   *  - `smoothScroll` decides whether the selected overlay exists at all and whether the playhead
   *    line is drawn (see the state field). Without it here, toggling the setting while the song is
   *    stopped on an exact column moves neither the scroll position nor any `version` counter, so
   *    update()'s tail returns and the canvas keeps showing the mode it is no longer in;
   *  - `breakpoints`, `selectedColumns` and `cutColumns` are arbitrary index SETS. Narrowing any
   *    of them would mean diffing two arrays into a symmetric difference to repaint one marker or
   *    one overlay sprite, which costs about what it saves;
   *  - `columns` (array identity) rules out a NoteColumn object being re-installed at an index a
   *    view already holds a paint key for - deleteColumns assigns a new array and a song swap hands
   *    over a different song's, while an undo re-splices the very column objects it removed (an
   *    Undo Step holds them by reference, ADR-0013) and repaints through the touch-all every walk
   *    ends in. Measured: moving this one onto the narrowed path instead leaves every test green,
   *    because the key's object half catches those cases anyway. It stays here as the cheap gate,
   *    so the argument does not have to run through counters that restart at 0;
   *  - `isRecordingAudio` hides the stage, which paints nothing and records no baseline.
   *
   * Each of the first six is pinned by test/composerRenderer.test.ts: moving any one of them onto
   * the narrowed path fails between three and five of its tests (measured one at a time:
   * `instruments` 5, `selectedColumns` 4, the other four 3 each).
   *
   * The comparisons are identity comparisons on purpose, and they are only sound because each of
   * `instruments`, `breakpoints`, `selectedColumns` and `cutColumns` is REPLACED rather than edited
   * in place by whoever owns it: the first two are `$state.raw` on the song, the third is
   * `$state.raw` in Composer.svelte, and the fourth a `$derived` there.
   *
   * `columns` is the one that does NOT work that way, and it is why `structureVersion` is compared
   * beside it - in update() rather than here, since a moved structure version is the one change
   * this class can narrow. Some of ComposedSong's mutators install a new array and some edit the
   * one that is there, so the identity moves on an edit sometimes and not others - a moved identity
   * forces a full repaint, which is the safe direction, but an unmoved one proves nothing. The
   * version moves on every graph edit and cannot see a song SWAP (a freshly loaded song sits at 0,
   * which the previous song may too). Neither alone is sufficient.
   *
   * Not compared, and why. `isPlaying` IS read now - syncScrollSchedule and handleWheel both take
   * it, and the playhead's variant is a function of it - but neither is a COLUMN's appearance: the
   * first changes the schedule, and the second is one Graphics with its own redraw-on-the-flip path
   * (syncPlayheadVariant) that repaints no column at all, so putting it here would buy a full
   * window repaint per play press and nothing else. See its field. `bpm` is the same shape of
   * thing. `previewHeight` decides the Pro View's canvas height in /theme's preview and reaches it
   * through the RESIZE path instead - ComposerCanvas.svelte calls recalculateCacheAndSizes when the
   * card's measurement moves, exactly as the window's own resize does. `inPreview`,
   * `columnsPerCanvas` and `proView` all decide geometry, and `inPreview` decides a great deal of it
   * (it scales both canvas dimensions in computeCanvasSize, so it moves every column's x, every
   * note's y and the size of both canvases) - but none of them reaches update() as a CHANGE:
   * Composer.svelte passes `inPreview` as a static prop, and a changed `columnsPerCanvas` or
   * `proView` arrives as a fresh ComposerRenderer instead, because the parent wraps the canvas in a
   * `{#key}` on both. Theme, canvas size and textures have no props channel
   * to compare at all; they reach the scene through recalculateCacheAndSizes, which drops the pool
   * and, with it, the baseline this diffs against.
   */
  private needsUnconditionalRepaint(
    previous: ComposerRendererState,
    next: ComposerRendererState
  ): boolean {
    return (
      previous.isRecordingAudio !== next.isRecordingAudio ||
      previous.columns !== next.columns ||
      previous.instruments !== next.instruments ||
      previous.songPitch !== next.songPitch ||
      previous.breakpoints !== next.breakpoints ||
      previous.selectedColumns !== next.selectedColumns ||
      previous.cutColumns !== next.cutColumns ||
      previous.currentLayer !== next.currentLayer ||
      previous.beatMarks !== next.beatMarks ||
      previous.smoothScroll !== next.smoothScroll ||
      //the add-page button's one input that nothing above already repaints for; a MIDI import's
      //lock flips it twice per import, so the full repaint is no cost worth a seam of its own
      previous.songLocked !== next.songLocked
    );
  }

  /** beatMarks is 3 or 4 in the shipped options; 0 would mean "off" and falls back to 12. */
  private counterLimit(): number {
    const beatMarks = this.state.beatMarks;
    return beatMarks === 0 ? 12 : 4 * beatMarks;
  }

  /**
   * The drawn window, clamped to the song. `last < first` means nothing is drawn (an empty song).
   *
   * Closed form of isColumnVisible's set, solved for `pos` from the two strict inequalities there:
   * the smallest integer strictly greater than the low bound, and the largest strictly less than
   * the high one. The two are pinned against each other in test/composerRenderer.test.ts rather
   * than assumed equal, over every shipped columnsPerCanvas option and over fractional scroll
   * positions - a column-counting form that is exact on integers is where the two stop agreeing
   * once the scroll glides.
   *
   * ANSWERED IN ONE OBJECT WRITTEN IN PLACE (drawnWindow), not a new one per call: it is asked on
   * every frame that moves the canvas, twice in the Pro View, and a frame of a steady glide builds
   * nothing. Every caller destructures it at once and keeps neither it nor a reference to it.
   */
  private visibleColumnRange(): { readonly first: number; readonly last: number } {
    const width = this.width;
    const columnWidth = this.columnSize.width;
    const playheadX = this.playheadX();
    const bleed = WINDOW_BLEED_COLUMNS * columnWidth;
    const position = this.scrollPosition;
    const low = position - (playheadX + bleed) / columnWidth - 1;
    const high = position + (width + bleed - playheadX) / columnWidth;
    const window = this.drawnWindow;
    window.first = Math.max(0, Math.floor(low) + 1);
    window.last = Math.min(this.state.columns.length - 1, Math.ceil(high) - 1);
    return window;
  }

  /**
   * THE WIDEST THE DRAWN WINDOW GETS, in columns, at the current canvas and column width: what the
   * pool is sized to (OrdinalSlots' room), so that no paint of it ever has to grow it. From
   * visibleColumnRange's closed form: the window holds the integers strictly between two bounds
   * `width / columnWidth + 2 * WINDOW_BLEED_COLUMNS + 1` apart, which are fewer than that span plus
   * one. A wider window still draws right - the pool grows by its own reseat - at the cost of one
   * frame that rebuilds the group.
   */
  private windowCapacity(): number {
    return Math.ceil(this.width / this.columnSize.width) + 2 * WINDOW_BLEED_COLUMNS + 1;
  }

  /**
   * THE DRAWN WINDOW, BROUGHT INTO THE POOL: every column from `first` to `last` drawn on its view,
   * in one paint of the pool, and every view the last paint drew outside them parked at its end.
   * The only place a paint of the pool is opened, so every path that moves or repaints the window
   * goes through the same begin/show/end and none can leave a view drawn that it did not mean to.
   *
   * WHICH OF THEM ARE PAINTED is `repaint`'s, and every column is SHOWN whichever it is - a view the
   * pool holds and that is not shown in a paint is parked at its end:
   *  - 'entering' paints only a column the pool does not hold a view for, and leaves every view
   *    that stays in the window as it is - applyScrollPosition's rule: what a column paints is a
   *    function of its index and its content, and a window shift moves neither;
   *  - 'changed' also leaves a held view that already shows its column (columnIsAlreadyPainted) -
   *    the narrowed repaint;
   *  - 'all' paints every column of the window.
   * A view is asked for AFTER begin, because a begin that had to grow the pool has taken every view
   * off the ring and holds none: the window is then painted whole whatever `repaint` says.
   */
  private paintWindow(
    first: number,
    last: number,
    cacheData: ComposerCacheData,
    repaint: 'entering' | 'changed' | 'all'
  ): void {
    const slots = this.columnSlots;
    const columns = this.state.columns;
    const sizes = this.columnSize;
    const counterLimit = this.counterLimit();
    //hoisted rather than derived per column: every column of one paint is painted at ONE camera
    const pro = this.proGeometry();
    slots.begin(first, last);
    for (let index = first; index <= last; index++) {
      if (repaint !== 'all') {
        const held = slots.holding(index);
        // The skip is HERE, before paintColumn, and never inside ColumnView.paint: paint() writing
        // every property it owns unconditionally is what makes a reused view safe (see that class),
        // and a "set it only if it changed" paint would invert exactly that.
        if (
          held !== undefined &&
          (repaint === 'entering' || this.columnIsAlreadyPainted(held, columns[index]))
        ) {
          slots.show(index);
          continue;
        }
      }
      this.paintColumn(index, slots.show(index), cacheData, sizes, counterLimit, pro);
    }
    slots.end();
  }

  /**
   * Destroy the pool's views outright. Used when the textures the views hold stop existing; the
   * pool's two half-containers stay in the notes group, empty, and the next paint makes a ring.
   */
  private dropColumnPool(): void {
    this.columnSlots.destroy();
    //...with the row bands in them, which repeat the hatch of the cache going away: the views the
    //pool makes next take the new cache's, as many as bandCapacity says
    this.columnViews.length = 0;
    //...and the note sprites they were grown to, on a texture of the cache going away
    this.noteCapacity = 0;
    this.noteGrowTexture = null;
    this.tailCapacity = 0;
    //...and the parameter object the last paint was handed, which still names the cache going away
    this.paintParams = null;
    // The pool and the paint baseline describe the same thing - "this window has been painted for
    // this state" - so they are invalidated together and cannot drift apart. Its callers today
    // either redraw immediately afterwards (recalculateCacheAndSizes) or are on their way out
    // (destroy); what runs in between on the first of those calls back into Svelte
    // (notifyGeometry) while the pool is empty and the baseline null.
    this.paintedState = null;
    //...and so does the overlay's painted counterpart, for the same reason: the pool it described
    //has stopped existing
    this.paintedOverlayColumn = null;
    //...and an empty cell a hidden page left, which no view shows any more
    this.notePicturesMissed = false;
  }

  private paintColumn(
    index: number,
    view: ColumnView,
    cacheData: ComposerCacheData,
    sizes: { width: number; height: number },
    counterLimit: number,
    //hoisted by the caller rather than derived here: every loop that paints columns paints them all
    //at ONE camera, and building the object per column would allocate one per painted column
    pro: ProPaintGeometry | null
  ): void {
    const state = this.state;
    const column = state.columns[index];
    //every caller hands `this.cache?.cache`, so the cache that owns `cacheData` is this one
    const pictures = this.cache;
    if (pictures === null) return;
    const tempoChangersCache = (index + 1) % 4 === 0 ? cacheData.columnsLarger : cacheData.columns;
    const standardCache = (index + 1) % 4 === 0 ? cacheData.standardLarger : cacheData.standard;
    const background =
      column.tempoChanger === 0
        ? standardCache[Number(index % (counterLimit * 2) >= counterLimit)]
        : tempoChangersCache[column.tempoChanger];
    //a note a right drag has lifted is drawn under the pointer, not here (CONTEXT.md: Carried Note)
    const hidden = this.carryHidden;
    const notes =
      hidden && hidden.column === index
        ? column.notes.filter(
            (note) => note.trackIndex !== hidden.trackIndex || note.id !== hidden.number
          )
        : column.notes;
    const isToolsSelected = state.selectedColumns.includes(index);
    const cutEdges = this.cutEdgesAt(index);
    //false everywhere while smooth scrolling is on - see the overlayColumn field
    const isSelected = index === this.overlayColumn;
    //isFixedBreakpoint rather than withFixedBreakpoints: this runs once per painted column, and
    //unioning the arrays here would allocate a Set per column per draw. Never in the Pro View,
    //whose breakpoints are drawn over the playhead by drawBreakpointFlags instead.
    const isBreakpoint =
      !state.proView &&
      (state.breakpoints.includes(index) || isFixedBreakpoint(index, state.columns.length));
    //ONE parameter object for every paint, written in place, where one per painted column was
    //garbage made for every column entering the window. paint() reads it and keeps none of it.
    let params = this.paintParams;
    if (!params) {
      params = {
        index,
        notes,
        currentLayer: state.currentLayer,
        instruments: state.instruments,
        songPitch: state.songPitch,
        sizes,
        cache: cacheData,
        pictures,
        background,
        isToolsSelected,
        cutEdges,
        isSelected,
        isBreakpoint,
        pro,
      };
      this.paintParams = params;
    } else {
      params.index = index;
      params.notes = notes;
      params.currentLayer = state.currentLayer;
      params.instruments = state.instruments;
      params.songPitch = state.songPitch;
      params.sizes = sizes;
      params.cache = cacheData;
      params.pictures = pictures;
      params.background = background;
      params.isToolsSelected = isToolsSelected;
      params.cutEdges = cutEdges;
      params.isSelected = isSelected;
      params.isBreakpoint = isBreakpoint;
      params.pro = pro;
    }
    const complete = view.paint(params);
    if (view.noteCapacity > this.noteCapacity) this.ensureNoteCapacity(view);
    this.paintTails(view, index, sizes, pro);
    // Recorded with the pixels, in one place, rather than by whoever asked for the paint - and
    // written into the view's own key, which a paint does not replace (see ColumnPaintKey). A
    // paint that had to leave a cell empty records no column, so that no narrowed repaint takes
    // the view for one that shows its column; showing the page repaints it (notePicturesMissed).
    view.paintKey.column = complete ? column : null;
    view.paintKey.version = column.version;
    if (!complete) this.notePicturesMissed = true;
  }

  /**
   * Whether the view at `index` is already showing this column, for the narrowed repaint - see
   * ColumnPaintKey for what the pair means and why it is a pair.
   *
   * WHAT MAKES THIS SOUND is that everything else a column's pixels depend on is held still by the
   * branch that reaches it. paintColumn + ColumnView.paint + paintTails read exactly: the column's
   * own notes and tempoChanger (this counter); the tails of every span STARTING up to maxSpan
   * columns to the left (also this counter - ComposedSong.#touchColumns bumps the whole range a
   * span covers, the union of old and new on a shrink, so a note that draws on column i always
   * bumps column i); the index (see ColumnView.paintKey); `overlayColumn` (the overlay
   * drawNotesStage moves through syncOverlayColumn after the loop); `currentLayer`, `instruments`,
   * `selectedColumns`, `breakpoints`, `beatMarks` and `smoothScroll` (all of them forced onto the
   * unconditional path - see needsUnconditionalRepaint); and the textures, the column geometry and
   * paintTailAccent, which
   * only recalculateCacheAndSizes moves - and it drops the pool AND nulls the baseline in the same
   * function, so a narrowed run cannot straddle a change to any of them.
   *
   * maxSpan() is the one input not in that list: it only bounds how far back a column that IS being
   * painted scans, so it cannot make a SKIPPED column wrong.
   *
   * THE PRO VIEW ADDS THREE INPUTS to a column's pixels - the axis, the camera and the Editable
   * Zone (a note's row, the culling window and the row bands) - and each is held still by the same
   * kind of argument. The axis is compared against `paintedAxis` in syncProView, which forces the
   * full path when it moved; the zone forces it there too, and cannot move without `instruments`,
   * `currentLayer` or `songPitch` moving with it (all three unconditional); and the camera is only
   * ever written by applyCameraY, which repaints every drawn column itself and never narrows.
   */
  private columnIsAlreadyPainted(view: ColumnView, column: NoteColumn): boolean {
    const key = view.paintKey;
    // `!==`, never `>`: see ColumnPaintKey, and NoteColumn.version's CONSUMER CONTRACT. A key
    // whose column is null equals no column.
    return key.column === column && key.version === column.version;
  }

  /**
   * Span tails render UNDER the note icons: a connector bar through covered columns (right-half
   * stub in the start column), accent for the current layer, dim otherwise.
   *
   * Backward scan, bounded by the song's longest span, and EXACT rather than approximate. A note
   * starting at `start` covers `index` iff `start <= index < start + span`; the pre-pool version
   * derived the same set by scanning columns 0..visibleEnd and clipping each span to the window,
   * which produced identical segments for a visible column (the clip collapses once
   * visibleStart <= index < visibleEnd) at a cost that GREW as playback advanced - at column 700 of
   * an 800-column song it read 720 columns and every note in them, to draw 39 columns.
   *
   * A column's tails therefore do not depend on the window position at all: shifting the window
   * changes nothing inside a column that stays visible, which is what lets the fast path repaint
   * only the column that entered.
   *
   * EVERY TAIL IS A SPRITE OF THE VIEW'S OWN (ColumnView.showTail), the `shown`th of the paint, and
   * the ones past the last shown are parked. They were rects in the view's tail Graphics, and pixi
   * rebuilds the notes group's instructions for any change to a batchable Graphics, so every column
   * that drew a tail, or was painted on a view that had held one, rebuilt the group as it entered:
   * in fast playback of the seeded song, three rebuilds in four (2026-12-13). A sprite is only
   * moved, sized, tinted and faded, and every view holds as many as the most a column has shown
   * (ensureTailCapacity). The tail Graphics is still opened and closed here: on pixi's Canvas
   * renderer the row bands are its shapes (see paintProRowBands), and `view.tails()` clears it only
   * when it held any, so elsewhere it is never touched.
   */
  private paintTails(
    view: ColumnView,
    index: number,
    sizes: { width: number; height: number },
    pro: ProPaintGeometry | null
  ): void {
    view.openTails();
    const { columns, instruments, currentLayer, songPitch } = this.state;
    //THE ROW BANDS FIRST, so that they draw under the tails and the notes: a mesh of the view's own
    //before this Graphics, or this Graphics' first shapes on pixi's Canvas renderer - see
    //paintProRowBands
    if (pro) this.paintProRowBands(view, index, sizes, pro);
    const rowHeight = pro ? pro.rowHeight : sizes.height / NOTES_PER_COLUMN;
    const tailHeight = Math.max(2, rowHeight * 0.22);
    const accentColor = this.paintTailAccent;
    const first = Math.max(0, index - this.maxSpan() + 1);
    const hidden = this.carryHidden;
    //how many tails this column has shown so far, in the order the Graphics drew them, which is the
    //order they overlap in
    let shown = 0;
    for (let start = first; start <= index; start++) {
      const notes = columns[start].notes;
      for (const note of notes) {
        if (note.span <= 1) continue;
        if (start + note.span <= index) continue;
        //the lifted note's tail goes with it (CONTEXT.md: Carried Note, End Drag)
        if (
          hidden &&
          hidden.column === start &&
          hidden.trackIndex === note.trackIndex &&
          hidden.number === note.id
        )
          continue;
        const instrument = instruments[note.trackIndex];
        const isCurrentLayer = note.trackIndex === currentLayer;
        if (!isCurrentLayer && !instrument?.visible) continue;
        let y: number;
        if (pro) {
          //the Pro View's own placement, which is the note sprite's: a tail must start under its
          //own head, so it is culled against the same camera window the head is
          //yForNumber's statement, without the object its call takes (see paintProNotes)
          const top = rowForNumber(pro.axis, note.id) * rowHeight - pro.cameraY;
          if (top <= -rowHeight - pro.topBleed || top >= sizes.height) continue;
          y = top + (rowHeight - tailHeight) / 2;
        } else {
          //same canonical placement as the note sprite above - a tail must start under its own head
          const row = gridRowForNumberCached(
            instrument?.name ?? '',
            effectiveTrackPitch(instrument, songPitch),
            note.id
          ).row;
          if (row === -1) continue;
          y = COMPOSER_NOTE_POSITIONS[row] * rowHeight + (rowHeight - tailHeight) / 2;
        }
        const x = index === start ? sizes.width * 0.55 : 0;
        view.showTail(
          shown,
          x,
          y,
          sizes.width - x,
          tailHeight,
          isCurrentLayer ? accentColor : 0x888888,
          isCurrentLayer ? 0.75 : 0.35
        );
        shown++;
      }
    }
    view.parkTails(shown);
    view.closeTails();
    if (view.tailCapacity > this.tailCapacity) this.ensureTailCapacity(view.tailCapacity);
  }

  /**
   * The longest span in the song. Recomputed when the graph moved (or when the song was swapped),
   * never during playback - see the maxSpanCache declaration for why the key is that pair.
   *
   * ComposedSong has no maintained maximum: `maxSpanAt` is a different quantity (the longest span a
   * note MAY take at a position), and normalizeSpans only clamps against the next same-(track, id)
   * note, so one note may legally span the whole song. That degenerate case costs one full-song
   * scan per structural edit here, not one per tick.
   */
  private maxSpan(): number {
    const { columns, structureVersion } = this.state;
    const cached = this.maxSpanCache;
    if (cached && cached.columns === columns && cached.structureVersion === structureVersion) {
      return cached.span;
    }
    let span = 1;
    for (const column of columns) {
      for (const note of column.notes) if (note.span > span) span = note.span;
    }
    this.maxSpanCache = { columns, structureVersion, span };
    return span;
  }

  /**
   * The full repaint: both scenes, from scratch. Reached on the first update, on every edit, and
   * from recalculateCacheAndSizes (which is a second entry point into drawing, bypassing update()
   * entirely - theme and resize have no state channel).
   *
   * `narrowed` is the phase-4 opt-in: when it is set, a drawn column whose view is already showing
   * it is skipped (columnIsAlreadyPainted), and the columns whose selection flag can have changed
   * get their overlay repainted afterwards. It DEFAULTS TO OFF so that recalculateCacheAndSizes'
   * call cannot enable it - that path has just dropped the pool, and every key with it, but the
   * default is what makes "only update() narrows" a property of the signature rather than of its
   * call sites. Everything else here runs identically either way: the container offset, the
   * pool's paint of the window (paintWindow), the whole timeline rebuild, the render and the
   * baseline record.
   *
   * The render it asks for is unconditional (requestRender: made in the next frame, with whatever
   * else lands in it), and drawTimelineStage has just written the outline's EXACT x -
   * syncTimelineViewport's per-frame gate does not apply, because this rebuilt the timeline's whole
   * content container.
   */
  private draw(narrowed: boolean = false): void {
    if (!this.notesApp || this.contextLost || this.replacingLostRenderer) return;
    const cacheData = this.cache?.cache;
    const state = this.state;
    const relativeColumnWidth = this.timelineColumnWidth();
    const viewport = this.timelineViewport();

    const painted = this.drawNotesStage(cacheData, this.containerX(), narrowed);
    const visibleTimeline = Boolean(cacheData) && !this.state.isRecordingAudio;
    this.timelineStrip.visible = visibleTimeline;
    //the same gate for the Pro View's layers: they exist to frame the columns, so they follow them
    this.setProLayersVisible(visibleTimeline);
    if (visibleTimeline) {
      this.drawTimelineStage(relativeColumnWidth, viewport.width, viewport.x);
    }
    this.requestRender();
    //the gate's baseline moves with the exact x drawTimelineStage just wrote, or the next frame
    //would compare against a position two repaints old and skip a write the outline needs
    this.writtenViewportX = Math.round(viewport.x);
    // The baseline is only the state of a run that ACTUALLY PAINTED the notes stage. Recording it
    // after a run that painted nothing (no cache yet, recording audio) would let the next update
    // diff against a moment that never reached the screen, and the pool would come back showing a
    // window it had never been asked to repaint.
    this.paintedState = painted ? state : null;
  }

  /** @returns whether the notes stage actually painted (see draw() for what that decides). */
  private drawNotesStage(
    cacheData: ComposerCacheData | undefined,
    xPosition: number,
    narrowed: boolean
  ): boolean {
    this.notesColumnsContainer.x = xPosition;
    const visible = Boolean(cacheData) && !this.state.isRecordingAudio;
    this.notesColumnsContainer.visible = visible;
    //the button follows the columns' own gate (and the song lock) - see addPageShown
    this.syncAddPage();
    if (!visible || !cacheData) {
      // The pool is left exactly as it is - hidden with the notes group, not parked and not
      // destroyed, so the stage costs nothing to bring back. What keeps that from showing a stale
      // window is draw()'s rule that a run reaching here records NO baseline: the next paintable
      // update has nothing to diff against and repaints every column of the window, whatever the
      // views happen to be holding.
      return false;
    }
    const { first, last } = this.visibleColumnRange();
    // Iterates the WINDOW, not the whole song. The pre-pool version walked every column of the
    // song and filtered with isColumnVisible inside the callback - a second O(song) pass per draw,
    // on top of the tail scan.
    this.paintWindow(first, last, cacheData, narrowed ? 'changed' : 'all');
    // The columns whose selection flag can have moved, in the same call applyScrollPosition uses -
    // needed only on the narrowed path, where a skipped column keeps the flag it last painted, and
    // harmless on the full one, where the loop has just painted every drawn column from the same
    // field and the comparison inside it holds.
    this.syncOverlayColumn(cacheData);
    if (this.state.proView) {
      // THE PRO VIEW'S OWN LAYERS, painted with the columns rather than beside them: the zone's
      // overlay/lines and the row-label strip are as much a function of (axis, camera, zone) as a
      // note's row is, and this is the one place all three are known to be current. `paintedAxis` is
      // recorded here for the same reason paintedState is recorded by draw() - it is the baseline
      // the next update's "did the axis move" question is asked against.
      this.paintedAxis = this.proAxis();
      this.drawProZone();
      this.drawProArrows();
      this.syncProStrip();
      this.notifyProScroll();
      //...and the Column Ruler, which is the one of the four that is a function of the HORIZONTAL
      //axis rather than the camera: it is here because this is where the container offset above has
      //just been written and the drawn window is known, which is exactly what the band's own key is
      //compared against. It is deliberately NOT in applyCameraY beside the other three - a camera
      //ease moves nothing the ruler draws.
      this.syncColumnRuler();
    }
    return true;
  }

  private paintSelectionOverlay(index: number, cacheData: ComposerCacheData): void {
    const view = this.columnSlots.holding(index);
    if (!view) return;
    view.paintSelection(
      cacheData,
      //matching paintColumn, which the narrowed repaint reaches other columns through
      index === this.overlayColumn,
      this.state.selectedColumns.includes(index),
      this.cutEdgesAt(index)
    );
  }

  /**
   * Whether column `index` is under the cut band, and if so which ends of its run it carries
   * (ColumnPaintParams.cutEdges). Three lookups in a list as long as the cut, per painted column -
   * the same cost `selectedColumns.includes` already pays beside it, and paid only while a cut
   * pends: the list is empty otherwise.
   */
  private cutEdgesAt(index: number): number | null {
    const cut = this.state.cutColumns;
    if (cut.length === 0 || !cut.includes(index)) return null;
    return cutEdgesOf(cut.includes(index - 1), cut.includes(index + 1));
  }

  /**
   * The mini-timeline's content, in the strip's own coordinates - `0..this.stripWidth()` by
   * `0..this.timelineHeight`, with the strip's offset onto the canvas carried by timelineStrip in
   * both axes (see positionTimelineStrip).
   *
   * INSET FROM BOTH ENDS OF THE CANVAS, by the footprint of the three DOM buttons that float over
   * it: TIMELINE_INSET_LEFT (80px) for the two breakpoint-step buttons at the left,
   * TIMELINE_INSET_RIGHT (41.6px) for the add/remove-breakpoint button at the right. The CANVAS
   * still spans the whole card; only what is drawn on the strip is held clear of them. Those insets
   * are fixed px whatever the viewport is, because the buttons are fixed rem - so the narrower the
   * canvas the larger a fraction of it they take: 7.7% of a 1588px canvas at a 1920px viewport,
   * 41% of a 296px one at 400px.
   *
   * AN OFFSET AND NOT A SCALE. Every "across the whole song" divisor below and in timelineViewport()
   * is stripWidth(), so there is no canvas-space-to-strip-space factor anywhere and the pointer
   * handlers invert the offset with a single subtraction (stripX). The pre-merge timeline canvas
   * did scale - its element was inset by a flex shrink and the browser stretched a full-width bitmap
   * into it - and reproducing that here would have meant reproducing a flex shrink in arithmetic.
   *
   * WHAT THE INSET BUYS: the buttons stand over dead canvas rather than over the strip, so the bar,
   * the selection band and every breakpoint line are drawn clear of them,
   * and the strip's whole span is pressable, first and last column included (testTimelineHitarea
   * rejects exactly the two inset bands, so a press on a button or on a seam between two of them
   * reaches no handler). What it costs: the whole song is compressed into 121.6px less width. The
   * viewport outline alone can overflow that strip and is masked; see initViewportClip.
   */
  private drawTimelineStage(
    relativeColumnWidth: number,
    timelineWidth: number,
    timelinePosition: number
  ) {
    // The static bitmap belongs to the renderer rather than to this rebuilt container. Detach it
    // before destroying the old background, then nest it under the new one in the same draw order.
    this.timelineMinimapSprite?.parent?.removeChild(this.timelineMinimapSprite);
    this.timelineBackground = null;
    for (const child of this.timelineContentContainer.removeChildren())
      child.destroy({ children: true });
    //the outline's clip is the strip's own shape, so it is re-cut wherever that shape is re-drawn
    this.syncViewportClip();
    // THE BAR ITSELF, drawn whether or not a cache exists yet - unlike everything below it.
    // `.timeline-scroll` carried `background-color` in the template, so the coloured bar was on
    // screen from the component's first paint, independent of pixi; this is all that is left to
    // paint it. Gated on cacheData the way the content is, it was missing for the whole of
    // recalculateCacheAndSizes' 50ms debounce after every mount - draw() runs before then, from the
    // first update() - and the band showed the Application's clear colour instead.
    const background = new Graphics();
    // THE WHOLE BAND AND NOT JUST THE STRIP. Everything else in this container is written in
    // strip-local coordinates - `0..stripWidth()`, inside the two DOM button footprints - but the
    // BAND is the canvas' full width, and drawing the background only where the minimap goes left
    // the two ends showing the stage's clear colour through the gaps around those buttons. Stated
    // as the inset in negative x rather than by moving the container, so every other coordinate in
    // this method (and the hitarea, and the viewport clip) keeps meaning what it meant. Both views:
    // the buttons are opaque and the same colour as the band, so the Compressed View gains this in
    // the few px of margin around them and nowhere else.
    background.rect(-this.timelineInsetLeft(), 0, this.width, this.timelineHeight);
    background.fill({ color: this.theme.timeline.hexNumber });
    this.timelineBackground = background;
    if (this.timelineMinimapSprite) background.addChild(this.timelineMinimapSprite);
    this.timelineContentContainer.addChild(background);

    if (this.state.selectedColumns.length) {
      const first = this.state.selectedColumns[0] || 0;
      const last = this.state.selectedColumns[this.state.selectedColumns.length - 1];
      const x = first * relativeColumnWidth;
      const xEnd = (last + 1) * relativeColumnWidth;
      const selectedRange = new Graphics();
      selectedRange.rect(x, 0, xEnd - x, this.timelineHeight);
      selectedRange.fill({ color: this.theme.timeline.selected, alpha: 0.6 });
      this.timelineContentContainer.addChild(selectedRange);
    }

    // THE CUT, where the selection is filled (CONTEXT.md: Cut; TIMELINE_CUT_FILL_ALPHA): its columns
    // are not selected - they are what the next paste moves. One band per run of adjacent columns, as
    // a column inserted inside the cut since it was made splits it. Only while a cut pends: the
    // child is absent otherwise, so this container is built as it always was.
    const cutRuns = columnRuns(this.state.cutColumns);
    if (cutRuns.length) {
      const cutRange = new Graphics();
      const bands = cutRuns.map(([first, last]) => {
        const width = Math.max(TIMELINE_CUT_MIN_WIDTH, (last + 1 - first) * relativeColumnWidth);
        return { x: Math.min(first * relativeColumnWidth, this.stripWidth() - width), width };
      });
      for (const { x, width } of bands) cutRange.rect(x, 0, width, this.timelineHeight);
      cutRange.fill({ color: this.theme.timeline.selected, alpha: TIMELINE_CUT_FILL_ALPHA });
      const bottom = this.timelineHeight - TIMELINE_CUT_INSET - TIMELINE_CUT_LINE_WIDTH;
      for (const { x, width } of bands) {
        for (let dash = x; dash < x + width; dash += TIMELINE_CUT_DASH_PERIOD) {
          const length = Math.min(TIMELINE_CUT_DASH, x + width - dash);
          cutRange.rect(dash, TIMELINE_CUT_INSET, length, TIMELINE_CUT_LINE_WIDTH);
          cutRange.rect(dash, bottom, length, TIMELINE_CUT_LINE_WIDTH);
        }
      }
      cutRange.fill({ color: this.theme.timeline.selected, alpha: 1 });
      this.timelineContentContainer.addChild(cutRange);
    }

    // The stored breakpoints AND the two fixed ones (first/last column - see isFixedBreakpoint):
    // the marker is what makes an unremovable breakpoint visible, and this whole container is
    // rebuilt on every draw() - including the structure-version draw a column add/remove lands on -
    // so the end one tracks the song's length without a signal of its own.
    const timelineBreakpoints = withFixedBreakpoints(
      this.state.breakpoints,
      this.state.columns.length
    );
    if (timelineBreakpoints.length) {
      const breakpointLines = new Graphics();
      const proView = this.state.proView;
      const breakpointWidth = Math.min(
        this.stripWidth(),
        proView
          ? TIMELINE_BREAKPOINT_MIN_WIDTH
          : Math.max(TIMELINE_BREAKPOINT_MIN_WIDTH, relativeColumnWidth)
      );
      const inset = proView ? TIMELINE_BREAKPOINT_INSET : 0;
      for (const breakpoint of timelineBreakpoints) {
        // One coordinate system for every timeline element: a breakpoint marks the leading edge of
        // its column. In Pro mode the narrow tick clears the viewport outline. At the end of
        // the strip the mark shifts left just enough to stay clear of the right-hand button.
        breakpointLines.rect(
          Math.min(breakpoint * relativeColumnWidth, this.stripWidth() - breakpointWidth),
          inset,
          breakpointWidth,
          this.timelineHeight - 2 * inset
        );
      }
      breakpointLines.fill({ color: this.paintBreakpointColor, alpha: 1 });
      this.timelineContentContainer.addChild(breakpointLines);
    }

    this.viewportGraphics.clear();
    this.viewportGraphics.roundRect(0, 0, timelineWidth, this.timelineHeight - 3, 6);
    //the playhead's mark inside the visible window: the viewport rectangle IS the canvas through
    //the strip's linear map, so the mark stands at the same per-view fraction the playhead does
    //(playheadXFraction - the middle in the Compressed View, a quarter across in the Pro View)
    const playheadMarkX = timelineWidth * this.playheadXFraction();
    this.viewportGraphics.moveTo(playheadMarkX, 0);
    this.viewportGraphics.lineTo(playheadMarkX, this.timelineHeight - 3);
    this.viewportGraphics.stroke({ width: 3, color: this.theme.timeline.border, alpha: 0.8 });
    this.viewportGraphics.x = timelinePosition;
    this.viewportGraphics.y = 1.5;
  }

  // The Application must be explicitly destroyed to avoid a WebGL/canvas leak on remount
  // (this component remounts via {#key settings.columnsPerCanvas.value}).
  destroy(): void {
    this.destroyed = true;
    this.contextRecoveryDispose?.();
    this.contextRecoveryDispose = null;
    //a camera ease has nothing left to move; the loop that would have run it goes below
    this.cameraEase = null;
    //a hold counting down into a destroyed renderer would resolve a cell on a canvas that is gone
    this.cancelProLongPress();
    //...and a Duration Hold this canvas opened cannot outlive the canvas: nothing would ever report
    //its release, so the popover would keep treating a finger that is gone as still down
    this.proHoldScroll = null;
    this.endProHold();
    //the labels are children of a stage container and go with the Application below; the
    //label-only Instruments are this class's own and are not, nor are the glyph textures
    this.proLabelInstruments.clear();
    for (const texture of this.proGlyphTextures.values()) texture?.destroy(true);
    this.proGlyphTextures.clear();
    // FIRST OF WHAT GOES WITH THE APPLICATION: a frame still pending would otherwise run into a
    // renderer whose pool, cache and Application are torn down below. Destroyed rather than stopped,
    // so that nothing can ask it for a frame again either.
    this.frameLoop.destroy();
    //...and the union goes with it, so "the frame loop runs iff this is not resting" holds through
    //teardown as well rather than only while the renderer is alive
    this.motion = { kind: 'resting' };
    //a right press's window listeners go with it - nothing is written for a canvas that is gone
    this.endRightPress();
    window.removeEventListener('contextmenu', this.swallowContextMenu, true);
    window.removeEventListener('resize', this.recalculateCacheAndSizes);
    window.removeEventListener('pointerup', this.resetPointerDown);
    window.removeEventListener('pointercancel', this.resetPointerDown);
    window.removeEventListener('blur', this.resetPointerDown);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    if (this.cacheRecalculateDebounce) clearTimeout(this.cacheRecalculateDebounce);
    this.cancelWheelSettle();
    this.wheelCanvas?.removeEventListener('wheel', this.handleWheel);
    this.themeDispose?.();
    // Before the Application goes, and not left to app.destroy({children: true}): a view the pool's
    // last reseat took off the ring waits in its spares outside the scene graph, where that cannot
    // reach it.
    this.dropColumnPool();
    this.destroyTimelineMinimap();
    this.cancelNotePrefill();
    this.notePrefill = null;
    this.cache?.destroy();
    this.cache = null;
    this.notesApp?.destroy(true, { children: true });
    this.notesApp = null;
    this.wheelCanvas = null;
  }
}
