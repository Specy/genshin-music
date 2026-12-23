// This renderer owns the whole vsrg composer canvas - keys, scrollable tracks, timeline, and
// breakpoints - as one plain-TS class around a single pixi Application.
import type { ColorInstance } from 'color';
import { isMobile } from 'is-mobile';
import FontFaceObserver from 'fontfaceobserver';
import {
  Application,
  Container,
  Graphics,
  Sprite,
  Text,
  TextStyle,
  Rectangle,
  type FederatedPointerEvent,
  type RendererPreference,
  type TextStyleFontWeight,
  type Texture,
} from 'pixi.js';
import { PIXI_RENDERER_PREFERENCE } from '$cmp/pixiRendererPreference';
import { OrdinalSlots, park, spriteKind, SpriteSlots, type SlotKind } from '$cmp/pixiSpriteSlots';
import { makeScrollingRenderGroup, renewRenderGroup } from '$cmp/pixiRenderGroups';
import {
  observeWebGLContext,
  pixiResolution,
  skipRendersOnLostContext,
} from '$cmp/pixiContextRecovery';
import { subscribeTheme } from '$core/theme/ThemeProvider.svelte';
import type { Theme } from '$core/theme/ThemeProvider.svelte';
import { i18nVersion, t } from '$i18n/binding.svelte';
import { globalConfigStore } from '$stores/GlobalConfigStore.svelte';
import { vsrgComposerStore } from '$stores/VsrgComposerStore.svelte';
import type { VsrgComposerEvents } from '$stores/VsrgComposerStore.svelte';
import { FrameLoop } from '$core/FrameLoop';
import { clamp, ClickType, parseMouseClick } from '$core/utils/Utilities';
import { prefersReducedMotion } from '$lib/utils/reducedMotion';
import {
  DEFAULT_DOM_RECT,
  DEFAULT_VSRG_KEYS_MAP,
  PIXI_CENTER_X_END_Y,
  PIXI_HORIZONTAL_ALIGN,
  PIXI_VERTICAL_ALIGN,
} from '$core/legacyConfig';
import type { VsrgHitObject, VsrgTrack } from '$core/Songs/VsrgSong.svelte';
import type { RecordedSong } from '$core/Songs/RecordedSong';
import type { RecordedNote } from '$core/Songs/SongClasses';
import type { VsrgSongRenderState } from './vsrgSongRenderState';
import {
  heldTrailSize,
  hitObjectSize,
  RULER_BREAKPOINT_PX,
  BEAT_LINE_PX,
  PLAY_BAR_WIDTH_PX,
  RULER_TICK_PX,
  TIME_BUTTON_ICON_PX,
  SNAP_LINE_PX,
  selectionRingSize,
  SNAP_LINE_BOX_PX,
  VsrgCanvasCache,
} from './VsrgComposerCache';
import { canvasPaint, rgbHex, type CanvasPaint } from './canvasOpacity';
import { composerGridPalette } from '$cmp/pages/Composer/composerGridPalette';
import {
  coastFromRelease,
  DRAG_SLOP_PX,
  easeMotion,
  isMoving,
  motionPositionAt,
  nearestSnapPoint,
  pruneSamples,
  stepSnapPoint,
  wheelPx,
  type Motion,
  type ScrollSample,
} from './vsrgScroll';
import { clampScaling, ZOOM_REBAKE_MS, ZOOM_SETTLE_MS, zoomAnchoredTimestamp } from './vsrgZoom';
import { pinchSpan, pinchZoomFactor, wheelZoomFactor, type PinchPoint } from '$cmp/canvasZoom';
import {
  RULER_LABEL_FONT_PX,
  rulerBandSize,
  rulerLabelRoom,
  rulerLabelStep,
  rulerLabelsShowTenths,
  rulerLabelText,
  rulerMinLabelSpacing,
} from './vsrgRuler';

/**
 * Height in px of the bottom strip drawKeys() prints the key numbers into in VERTICAL mode. Its
 * counterpart in horizontal mode is a 60px-WIDE left strip, which is a separate look and is left
 * alone. Dropped from 60 to 40 (user, 2026-08-22) to hand the difference to the tracks; every site
 * that places the band, its separator line, its per-key hit areas or its numbers derives from here.
 */
const VERTICAL_KEYS_BAND_PX = 40;
/** The band's numbers print at this fraction of its height, leaving ~30% of it as headroom. */
const VERTICAL_KEYS_BAND_FONT_RATIO = 0.7;

export type VsrgCanvasSizes = {
  el: DOMRect;
  rawWidth: number;
  rawHeight: number;
  /**
   * The canvas below the top strip: its time axis is the lanes' (the ruler lies across it), and
   * the top strip spans `width`. What spans the lanes across the time axis reads `lanes*` instead.
   */
  width: number;
  height: number;
  /**
   * The time ruler's thickness across the time axis (vsrgRuler.rulerBandSize): a band under the top
   * strip in the horizontal layout, a gutter down the left edge in the vertical one.
   */
  rulerSize: number;
  /** Where the lanes start on the canvas: past the top strip, and past the ruler across the time axis. */
  lanesX: number;
  lanesY: number;
  /** The lanes' size: `width` by `height` less the ruler. Every lane, key and snap line spans these. */
  lanesWidth: number;
  lanesHeight: number;
  /** One snap interval in px at the zoom now: the width of every snap sprite's hit area. */
  snapPointWidth: number;
  keyHeight: number;
  keyWidth: number;
  /** The zoom now, in px per ms: the renderer's own `scaling` over 100. */
  scaling: number;
  timelineSize: number;
  /**
   * What the hit objects, held trails and selection rings are drawn at for the zoom now
   * (VsrgComposerCache's size functions); their textures are baked larger and scaled to these.
   */
  hitObjectSize: number;
  trailSize: number;
  ringSize: number;
};
export type VsrgCanvasColors = {
  background_plain: [string, number];
  background: [string, number];
  background_10: [string, number];
  secondary: [string, number];
  lineColor: [string, number];
  lineColor_10: [string, number];
  accent: [string, number];
  /** A snap line (the Composer grid's quiet line) and a beat's line (the secondary, muted). */
  snapLine: [string, number];
  beatLine: [string, number];
  /** The time ruler's labels: the text colour, muted. */
  rulerText: [string, number];
};

// The reactive input VsrgComposerCanvas.svelte pushes into update() on every relevant prop change
// via its own $effect.
//
// THERE IS NO `vsrg` FIELD, and that is the load-bearing part of this interface (2026-08-06
// reactive-model plan, phase 2 - ComposerRendererState dropped its `song` field in phase 1 for the
// same reason). The fields of VsrgSongRenderState stand in for it, read off the song by
// captureVsrgSongState() at the moment Svelte says something changed; that module's header has the
// reasoning and the per-field notes. Two consequences, both of which the previous shape got wrong:
//
//  - update() can DIFF them. While this carried the VsrgSong itself, `needsSizes` compared
//    `previous.vsrg.bpm !== next.vsrg.bpm` and `needsCache` compared `previous.vsrg.tracks[i].color`
//    against `next.vsrg.tracks[i].color`. That only ever worked because refreshVsrg() cloned the
//    song on every edit, so the two states held two different instances. With one stable instance
//    those are fields compared against themselves - permanently false, silently, with no error and
//    no failing test: bpm and key-count changes would stop recalculating `sizes`, and track colour
//    and track add/delete would stop rebuilding the texture cache (every hit object falling back to
//    VsrgCanvasCache's '#FF0000' error texture).
//  - the canvas's $effect READS each of them, so its dependency set is explicit and run-independent.
//    Reaching through a `vsrg` field made the dependencies implicit - they were registered only if a
//    given update() call happened to draw deep enough to reach them, and the draw early-returned on
//    a missing Application or cache (and now runs in a later frame, outside the effect altogether).
export interface VsrgComposerRendererState extends VsrgSongRenderState {
  isHorizontal: boolean;
  isPlaying: boolean;
  snapPoint: number;
  scrollSnap: boolean;
  snapPoints: number[];
  selectedHitObject: VsrgHitObject | null;
  // QUIRK: accepted for prop-shape parity but never read anywhere in this class - a genuine
  // dead field, preserved as dead rather than wired up to something.
  audioSong: RecordedSong | null;
  /** The page's zoom, 10 to 120: followed only when it is not what the renderer last told it. */
  scaling: number;
  renderableNotes: RecordedNote[];
  /**
   * Whether the page shows the theme's background image under the canvas, as the page's
   * AppBackground decided it (../../theme/pageBackground.ts): the same answer the stylesheet's
   * `has-background-image` gives the canvas's opacity. Without an image the canvas is opaque and
   * draws its colours mixed with the page's instead (./canvasOpacity.ts).
   */
  hasBackgroundImage: boolean;
}

/** A drawn size over the baked one; 0 for a canvas measured at nothing, never NaN. */
function sizeRatio(size: number, baked: number): number {
  return baked > 0 ? size / baked : 0;
}

/**
 * One drawn hit object: the tap sprite, the held note's trail and its two caps, and the selection
 * ring - all of them present for the whole life of the slot, with the half this occupant does not
 * use PARKED off the canvas (PARKED_X in pixiSpriteSlots.ts) rather than removed or hidden: hiding
 * a sprite rebuilds the scrolling render group's instructions, and a slot can change between a tap
 * and a hold, selected and not, from one frame to the next.
 *
 * CHILD ORDER IS DRAW ORDER (pixi renders a container's children in array order and `zIndex`
 * decides nothing unless the parent sets sortableChildren, which nothing here does), and it is the
 * order the pre-pool code produced: a tap drew its ring as the sibling BEFORE its sprite, while a
 * held note drew its ring as the last child of its own container, AFTER both caps. That is why
 * there are two ring slots rather than one moved between two depths - a slot pool's child order
 * has to be fixed for the pool to be free, and `isHeld` flips per frame. One of the two is always
 * parked, and the rings are drawn strictly larger than either hit object at every zoom
 * (VsrgComposerCache.selectionRingSize), so the pair is the same pixels either way.
 *
 * EVENT SHAPE, also reproduced rather than simplified: the container is the interactive one and
 * carries the only handler, so `event.target` is stable no matter which half is showing.
 *
 * EVERY CHILD SHOWN IS `passive`, rings included, and 'none' is the wrong mode for any of them. (A
 * parked child is 'none', which prunes it from hit testing where hiding it did, and so does a
 * parked view: see PARKED_X.) A passive sprite is still hit-tested (pixi only prunes a passive
 * container that ALSO has `interactiveChildren` off) and resolves the hit to its nearest
 * interactive ancestor, which is this container - so the whole footprint of a slot, ring annulus
 * and all, lands on the handler above. 'none' prunes the sprite outright, and since a base
 * Container has no `containsPoint` the hit then falls PAST this view to the snap-point layer, whose
 * hit areas tile the canvas edge to edge: because the rings are drawn larger than the hit object
 * and both are anchored at the object's timestamp, that annulus's leading half sits in the
 * PREVIOUS snap point's column, so a click on the selected note's own ring created a note one
 * column back (or, right-clicked, deleted whatever was there). The pre-pool code had a tap's ring
 * as a sibling of the scroll container, where passive meant "absorbed, and the container has no
 * handler"; there is no depth left here that absorbs without acting, so re-selecting the
 * already-selected note is the deliberate resting state.
 */
class HitObjectView {
  readonly container = new Container();
  /**
   * What this slot is showing, or null while it is parked. The pointer handler reads it off the
   * VIEW rather than closing over a hit object, which is what a pooled slot needs: a per-draw
   * closure would be an allocation per visible object per frame, and a closure captured once would
   * name the object the slot held when it was created.
   */
  hitObject: VsrgHitObject | null = null;
  trackIndex = 0;
  private readonly ringUnder = new Sprite();
  private readonly trail = new Sprite();
  private readonly startCap = new Sprite();
  private readonly endCap = new Sprite();
  private readonly tap = new Sprite();
  private readonly ringOver = new Sprite();

  constructor() {
    this.container.addChild(
      this.ringUnder,
      this.trail,
      this.startCap,
      this.endCap,
      this.tap,
      this.ringOver
    );
    this.container.eventMode = 'static';
    // The one presentation property that is the same for every occupant, so it is not part of the
    // paint: a held note's start cap is a diamond, i.e. the same rounded square rotated.
    this.startCap.angle = 45;
  }

  /**
   * Writes everything the shown half of this slot needs, and parks the rest. The parked half is
   * left carrying the previous occupant's values deliberately - it is off the canvas AND pruned from
   * hit testing while parked, and the paint that shows it writes it in the same call, its place
   * included.
   *
   * POSITIONAL, not an object of named values: it runs for every visible hit object on every frame
   * of playback, and an object built per call is garbage at that rate.
   */
  paint(
    hitObject: VsrgHitObject,
    trackIndex: number,
    cache: VsrgCanvasCache,
    color: string,
    isSelected: boolean,
    isHorizontal: boolean,
    sizes: VsrgCanvasSizes,
    x: number,
    y: number
  ): void {
    const scale = sizes.scaling;
    // the textures are baked at the zoom the cache was made at (VsrgComposerCache), so a view is
    // scaled to the zoom's own size, which a zoom step writes as numbers and bakes nothing for
    const objectScale = sizeRatio(sizes.hitObjectSize, cache.textures.sizes.hitObject);
    this.hitObject = hitObject;
    this.trackIndex = trackIndex;
    // where park() put it, if it did: the parts are placed in the container's own space
    this.container.x = 0;
    this.container.eventMode = 'static';
    const isHeld = hitObject.isHeld;
    if (isHeld) {
      park(this.tap);
      this.trail.eventMode = 'passive';
      this.startCap.eventMode = 'passive';
      this.endCap.eventMode = 'passive';
      const trail = this.trail;
      trail.texture = cache.getHeldTrailCache(color);
      if (isHorizontal) {
        trail.anchor = PIXI_HORIZONTAL_ALIGN;
        trail.height = sizes.trailSize;
        trail.width = hitObject.holdDuration * scale;
      } else {
        trail.anchor = PIXI_CENTER_X_END_Y;
        trail.width = sizes.trailSize;
        trail.height = hitObject.holdDuration * scale;
      }
      trail.x = x;
      trail.y = y;
      const capTexture = cache.getHeldHitObjectCache(color);
      this.startCap.texture = capTexture;
      this.startCap.anchor = 0.5;
      this.startCap.scale = objectScale;
      this.startCap.x = x;
      this.startCap.y = y;
      this.endCap.texture = capTexture;
      this.endCap.anchor = 0.5;
      this.endCap.scale = objectScale;
      this.endCap.x = isHorizontal ? (hitObject.timestamp + hitObject.holdDuration) * scale : x;
      this.endCap.y = isHorizontal ? y : y - hitObject.holdDuration * scale;
    } else {
      park(this.trail);
      park(this.startCap);
      park(this.endCap);
      this.tap.eventMode = 'passive';
      this.tap.texture = cache.getHitObjectCache(color);
      this.tap.anchor = 0.5;
      this.tap.scale = objectScale;
      this.tap.x = x;
      this.tap.y = y;
    }
    park(isHeld ? this.ringUnder : this.ringOver);
    const ring = isHeld ? this.ringOver : this.ringUnder;
    if (!isSelected) {
      park(ring);
      return;
    }
    ring.eventMode = 'passive';
    ring.texture = cache.getSelectionRingsCache(color);
    ring.anchor = 0.5;
    ring.scale = sizeRatio(sizes.ringSize, cache.textures.sizes.ring);
    ring.x = x;
    ring.y = y;
  }

  park(): void {
    park(this.container);
    this.hitObject = null;
  }

  destroy(): void {
    this.container.destroy({ children: true });
  }
}

/** The room between an end-of-song card's icon and its words. */
const TIME_BUTTON_ICON_GAP_PX = 6;

/**
 * The "click to add/remove time" button at the end of the song: a sprite and a label that only
 * exist within one screen of the song's end, kept rather than rebuilt for the same reason as
 * everything else here - a pixi Text is a canvas rasterization plus a GPU texture upload on every
 * construction, which is the single most expensive thing a frame can do by accident.
 */
class TimeButtonView {
  readonly container = new Container();
  private readonly sprite = new Sprite();
  private readonly icon = new Sprite();
  private readonly label: Text;

  constructor(style: TextStyle, onTap: () => void) {
    this.label = new Text({ text: '', style, anchor: 0.5 });
    this.icon.anchor = 0.5;
    this.container.addChild(this.sprite, this.icon, this.label);
    this.container.eventMode = 'static';
    this.container.on('pointertap', onTap);
  }

  paint(
    texture: Texture,
    icon: Texture,
    text: string,
    x: number,
    y: number,
    width: number,
    height: number
  ): void {
    this.container.eventMode = 'static';
    this.container.x = x;
    this.container.y = y;
    this.sprite.texture = texture;
    this.icon.texture = icon;
    // the string the renderer keeps (see its timeLabels): pixi's Text setter early-returns on an
    // unchanged string, so this rasterizes nothing until the language moves
    this.label.text = text;
    // the icon over its words, the pair centred in the card
    this.icon.x = width / 2;
    this.icon.y = height / 2 - TIME_BUTTON_ICON_PX / 2 - TIME_BUTTON_ICON_GAP_PX / 2;
    this.label.x = width / 2;
    this.label.y = height / 2 + TIME_BUTTON_ICON_PX / 2 + TIME_BUTTON_ICON_GAP_PX / 2;
  }

  /** Parked rather than hidden, as a hit object's view is (see HitObjectView). */
  park(): void {
    park(this.container);
  }

  destroy(): void {
    this.container.destroy({ children: true });
  }
}

/** How far a ruler label stands from its tick, in px. */
const RULER_LABEL_GAP_PX = 3;
/** A label beside its tick: left of it in the vertical gutter, right of it on the horizontal band. */
const RULER_LABEL_ANCHOR_HORIZONTAL = { x: 0, y: 0.5 };
const RULER_LABEL_ANCHOR_VERTICAL = { x: 1, y: 0.5 };
/** A breakpoint's mark points at the lanes from the band's edge by them. */
const RULER_BREAKPOINT_ANCHOR_HORIZONTAL = { x: 0.5, y: 1 };
const RULER_BREAKPOINT_ANCHOR_VERTICAL = { x: 1, y: 0.5 };
/** The time ruler's face: the system's monospace, whichever of these the device has. */
const RULER_FONT_FAMILY =
  "ui-monospace, 'SF Mono', 'Cascadia Mono', 'Roboto Mono', Menlo, Consolas, 'Liberation Mono', monospace";

/**
 * ONE LABEL OF THE TIME RULER and its tick, kept on one view by the label's ordinal (OrdinalSlots)
 * for as long as it is in the window. Its text is written only when the time it reads or its format
 * changes, never on a frame that only scrolls it: a Text write rasterizes, uploads a texture and
 * rebuilds the instructions of its render group (pixi's CanvasTextPipe.validateRenderable).
 */
class RulerLabelView {
  readonly container = new Container();
  private readonly tick = new Sprite();
  private readonly label: Text;
  /** What the text was written for; NaN until its first write. */
  private ms = Number.NaN;
  private tenths = false;

  constructor(style: TextStyle) {
    this.label = new Text({ text: '', style });
    this.container.addChild(this.tick, this.label);
    this.container.eventMode = 'none';
  }

  /** Positional, as HitObjectView.paint: it runs for every label in the window on every frame. */
  paint(
    ms: number,
    tenths: boolean,
    tick: Texture,
    tickThickness: number,
    isHorizontal: boolean,
    band: number,
    x: number,
    y: number
  ): void {
    this.container.x = x;
    this.container.y = y;
    this.tick.texture = tick;
    // the tick stands on the pixels of its snap line, at the band's edge by the lanes: a line
    // shows from its time towards later times, rightwards on the horizontal layout and upwards
    // on the vertical one
    this.tick.x = isHorizontal ? 0 : band - RULER_TICK_PX;
    this.tick.y = isHorizontal ? band - RULER_TICK_PX : -tickThickness;
    this.label.anchor = isHorizontal ? RULER_LABEL_ANCHOR_HORIZONTAL : RULER_LABEL_ANCHOR_VERTICAL;
    this.label.x = isHorizontal ? RULER_LABEL_GAP_PX : band - RULER_TICK_PX - RULER_LABEL_GAP_PX;
    this.label.y = isHorizontal ? band / 2 - 1 : 0;
    if (ms === this.ms && tenths === this.tenths) return;
    this.ms = ms;
    this.tenths = tenths;
    this.label.text = rulerLabelText(ms, tenths);
  }

  park(): void {
    park(this.container);
  }

  destroy(): void {
    this.container.destroy({ children: true });
  }
}

/**
 * First index of an ASCENDING array whose value is at or past `bound`, or `items.length` when none
 * is. Replaces the whole-array scans the pre-pool draws ran: a 3-minute background song is ~3000
 * notes and a 3-minute snap grid ~1400 entries, every one of them read on every frame to draw the
 * ten or so inside the window.
 */
function firstAtOrAfter<T>(items: readonly T[], bound: number, key: (item: T) => number): number {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (key(items[middle]) < bound) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** First index of an ASCENDING array whose value is past `bound`, or `items.length` when none is. */
function firstAfter<T>(items: readonly T[], bound: number, key: (item: T) => number): number {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (key(items[middle]) <= bound) low = middle + 1;
    else high = middle;
  }
  return low;
}

const snapPointValue = (snapPoint: number) => snapPoint;
const noteTime = (note: RecordedNote) => note.time;

/** How much of the theme's secondary colour a beat's line keeps, the rest being the canvas. */
const BEAT_LINE_SECONDARY = 0.5;
/**
 * How much of the text colour the time ruler's labels keep, the rest being the canvas: readable,
 * and quieter than the notes and the key numbers, which are in the text colour whole.
 */
const RULER_TEXT_LINE = 0.65;

const RESTING: Motion = { kind: 'resting' };

/** The commands the page sends this canvas through vsrgComposerStore (see that file's header). */
const COMMANDS: VsrgComposerEvents[] = ['timestampChange', 'revealTimestamp', 'settlePress'];

/**
 * A press on the canvas below the timeline strip, and what it has become. One pointer owns the
 * canvas's gesture at a time; other pointers' moves and ups are ignored until it lifts.
 */
interface CanvasPress {
  pointerId: number;
  /** Where it went down, in client px: the slop is measured from here, in both axes. */
  startX: number;
  startY: number;
  /** Where it is now, in client px: where a pinch it becomes half of starts from. */
  x: number;
  y: number;
  /** The pointer's place along the time axis at the last move applied (ScrollSample.px). */
  position: number;
  /** Travelled past DRAG_SLOP_PX: a drag, whose tap places nothing. */
  moved: boolean;
  /** Went down on a coasting or easing scroll and stopped it: its tap places nothing either. */
  caught: boolean;
  /**
   * Went down on the time ruler with the primary button: its tap brings the pressed time to the play
   * bar (endPress). Its drag pans as any other does.
   */
  onRuler: boolean;
  /** Still down. The record is kept after the up, until the next press, for its tap to be judged. */
  live: boolean;
  /** The trailing FLICK_WINDOW_MS of moves, for the release's speed (coastFromRelease). */
  samples: ScrollSample[];
}

/**
 * Two fingers zooming: the press's pointer and the one that went down while it was live. Each
 * finger's place is in client px, as it was at its last move.
 */
interface CanvasPinch {
  a: PinchPoint & { id: number };
  b: PinchPoint & { id: number };
  /** The fingers' distance at the last move, which the next one's zoom factor is measured against. */
  distance: number;
  /** The midpoint's offset from the play bar along the time axis at the last move (vsrgZoom). */
  offsetPx: number;
}

export interface VsrgComposerRendererCallbacks {
  onKeyDown: (key: number) => void;
  onKeyUp: (key: number) => void;
  onAddTime: () => void;
  onRemoveTime: () => void;
  onTimestampChange: (timestamp: number) => void;
  /**
   * The person moved the timeline (a drag, the wheel, the timeline bar, a breakpoint): called after
   * onTimestampChange, never for a playback tick, so that a run going can go on from there.
   */
  onSeek: (timestamp: number) => void;
  /**
   * Where playback is, in ms, as it is heard (VsrgRunAudio, ADR-0026). Each playback tick draws
   * there; the frame loop only decides when to look. A tick passes its frame's own time (on the
   * performance.now() timeline), so that where it draws does not move with how late in the frame
   * it ran.
   */
  runPositionMs: (frameTimeMs?: number) => number;
  onSnapPointSelect: (timestamp: number, key: number, clickType?: ClickType) => void;
  dragHitObject: (timestamp: number, key?: number) => void;
  releaseHitObject: () => void;
  selectHitObject: (hitObject: VsrgHitObject, trackIndex: number, clickType: ClickType) => void;
  /**
   * The person zoomed on the canvas: the new `scaling` (10 to 120), rounded to the slider's whole
   * steps, for the page's slider to follow.
   */
  onScalingChange: (scaling: number) => void;
}

export class VsrgComposerRenderer {
  private app: Application | null = null;
  private cache: VsrgCanvasCache | null = null;
  private themeDispose: (() => void) | null = null;
  private contextLost = false;
  private contextRecoveryDispose: (() => void) | null = null;
  private replacingLostRenderer = false;
  /** A renderer instance gets one fresh WebGL context before its terminal Canvas fallback. */
  private hasRestartedWebGL = false;
  private destroyed = false;
  private readonly frameLoop: FrameLoop;
  /** Something changed the scene since the last render: the next frame renders it (see draw()). */
  private needsDraw = false;
  /** Inside onFrame, before its render: a draw asked for now is the render about to happen. */
  private inFrame = false;
  private cumulativeScroll = 0;

  // Persistent scene containers, created once per renderer instance.
  // Ordering requirement: added to the stage in THIS exact order in init() - scrollable tracks,
  // then keys, then timeline. That's the visual stacking z-order; reordering the addChild calls
  // changes what draws on top of what. The time ruler is the keys scene's last child (rulerLayer).
  //
  // The scrollable tracks, and the timeline's notes layer below, are RENDER GROUPS (init(),
  // makeScrollingRenderGroup): they are what a frame of playback, a drag or a wheel move moves,
  // and what they hold is painted at the same place in their own space from frame to frame, so the
  // move is a uniform on the GPU rather than every pooled sprite's vertices computed and uploaded
  // again. The snap-point taps, the hit objects' drags and the end-of-song buttons under it are hit
  // tested through the group's transform as they were through the stage's.
  private readonly scrollableTrackContainer = new Container();
  private readonly keysContainer = new Container();
  private readonly timelineContainer = new Container();

  /**
   * The scenes' LAYERS, one per pool, added to their scene container once in init() and never
   * touched again. They exist so the pools can be slot-ordered independently while the flattened
   * draw order stays byte-for-byte the one the pre-pool rebuild produced - pixi renders a
   * container's children in array order depth-first, so [snap points][empty][hit objects] nested
   * is the same sequence as the flat list those three groups were appended to.
   *
   * Ordering requirement, exactly as for the scene containers above: the addChild order in init()
   * is the z-order.
   */
  private readonly snapPointsLayer = new Container();
  private readonly emptySnapPointLayer = new Container();
  private readonly hitObjectsLayer = new Container();
  /**
   * THE END-OF-SONG CARDS, in the KEYS scene although they scroll with the tracks: between the
   * lanes' lines, which used to be drawn across them, and the play bar, which still crosses them.
   * drawKeys keeps this layer through its rebuild and puts it back at that depth, and
   * drawScrollableTracks moves it by the tracks' own numbers. A card never reaches the keys' strip:
   * the song's end stops at the play bar.
   */
  private readonly timeButtonsLayer = new Container();
  private readonly timelineSquareLayer = new Container();
  private readonly timelineNotesLayer = new Container();
  private readonly timelineBreakpointsLayer = new Container();
  private readonly timelineMarkersLayer = new Container();

  /**
   * THE TIME RULER (its arithmetic is ./vsrgRuler.ts), the LAST CHILD OF THE KEYS SCENE, written in
   * canvas px (it stands at minus the keys' own offset). There because that is its place in the
   * z-order: over the lanes, so that a hit object reaching past its lane is covered by the band,
   * and under the top strip, which a vertical gutter's labels slide beneath. drawKeys clears the
   * keys scene and puts this back, without destroying it.
   *
   * IT TAKES THE PRESSES ON IT, and does nothing with them: interactive with the band as its hit area
   * and no handler, so that pixi's hit test stops here and no snap point's tap or hit object's
   * pick-up under it runs. The press is the wrapper's (handlePointerDown, endPress).
   *
   * Inside it, in z-order: the band's backing (static), the labels, ticks and breakpoint marks
   * (rulerScrollLayer), and the play bar's stretch over them (rulerPlayBarLayer).
   */
  private readonly rulerLayer = new Container();
  private readonly rulerBandLayer = new Container();
  /** The play bar's stretch over the band: static, and above the labels it crosses. */
  private readonly rulerPlayBarLayer = new Container();
  /**
   * A RENDER GROUP OF ITS OWN, moved by the same numbers as the tracks along the time axis, rather
   * than a layer inside the tracks' group: a Text write rebuilds the instructions of the group it is
   * in, so a label coming into the window would repack every snap line and hit object; here it
   * repacks the ruler's labels. A frame that only scrolls moves this group's matrix and writes no
   * text (RulerLabelView).
   */
  private readonly rulerScrollLayer = new Container();
  private readonly rulerLabelsLayer = new Container();
  private readonly rulerBreakpointsLayer = new Container();
  /** The band, in rulerLayer's (canvas) px; rewritten in place by drawRuler. */
  private readonly rulerHitArea = new Rectangle(0, 0, 0, 0);

  /**
   * THE SNAP POINTS AND THE TIMELINE'S NOTES ARE KEPT BY THEIR INDEX in the grid and in the
   * background song (OrdinalSlots): one stays on its sprite for as long as it is in the window, so
   * that playback moving the window past them writes only the sprites of those that come and go,
   * where a pool by draw slot moved every one of them to the next sprite whenever the first left.
   * Both arrays are ascending, so their index order is the order they were painted in.
   */
  private readonly snapPointSlots = new OrdinalSlots(
    this.snapPointsLayer,
    32,
    spriteKind((sprite) => {
      // ONE handler per sprite, bound when the pool grows rather than per draw. It reads the
      // sprite and the live sizes/orientation off `this` instead of the values the drawing loop
      // had in scope, which is the same answer: every one of them is a field the next draw would
      // have recomputed anyway. The hit area is the one shared rectangle each draw rewrites.
      sprite.hitArea = this.snapHitArea;
      sprite.on('pointertap', this.handleSnapPointClick);
    }, 'static')
  );
  private readonly emptySnapPointSlots = new SpriteSlots(this.emptySnapPointLayer);
  /**
   * THE HIT OBJECTS, A POOL PER TRACK (OrdinalSlots), each in its own container under
   * hitObjectsLayer in track order, so that a later track's notes draw over an earlier one's, as
   * one pool painted track 0's objects and then track 1's did. Within a track an object is kept on
   * one view by its place in the track's array, which is the order a track is painted in, for as
   * long as it is in the window: playback writes the views of the objects that come and go, and an
   * edit that moves objects to other places in the array (adding one sorts the track) hands them
   * other views once. Made as tracks first need one, and dropped with the rest (dropPools).
   */
  private readonly trackHitObjectSlots: OrdinalSlots<HitObjectView>[] = [];
  private readonly hitObjectKind: SlotKind<HitObjectView> = {
    create: () => {
      const view = new HitObjectView();
      view.container.on('pointerdown', (e: FederatedPointerEvent) => {
        if (view.hitObject === null) return;
        // a press that stops a moving scroll picks nothing up, and another pointer's gesture owns
        // the canvas until it lifts
        if (this.catchMotion(e.pointerId)) return;
        if (this.press?.live && this.press.pointerId !== e.pointerId) return;
        this.selectHitObject(view.hitObject, view.trackIndex, parseMouseClick(e.button));
      });
      return view;
    },
    node: (view) => view.container,
    park: (view) => view.park(),
    // the paint that shows it again brings it back (HitObjectView.paint)
    unpark: () => {},
    destroy: (view) => view.destroy(),
  };
  /** The places in a track's array that drawTrack found in the window; reused, never shrunk. */
  private readonly inWindow: number[] = [];
  private readonly timelineSquareSlots = new SpriteSlots(this.timelineSquareLayer);
  private readonly timelineNoteSlots = new OrdinalSlots(
    this.timelineNotesLayer,
    32,
    spriteKind((sprite) => {
      sprite.anchor = PIXI_VERTICAL_ALIGN;
    })
  );
  private readonly timelineBreakpointSlots = new SpriteSlots(this.timelineBreakpointsLayer);
  private readonly timelineMarkerSlots = new SpriteSlots(this.timelineMarkersLayer);
  private readonly rulerBandSlots = new SpriteSlots(this.rulerBandLayer);
  private readonly rulerPlayBarSlots = new SpriteSlots(this.rulerPlayBarLayer);
  /**
   * THE RULER'S LABELS BY THEIR ORDINAL along the ruler (a label's snap index over the label step),
   * not by their snap index, which would make the ring as wide as every snap line in the window.
   * After a step change an ordinal names another line, and the view rewrites its text for it.
   */
  private readonly rulerLabelSlots = new OrdinalSlots<RulerLabelView>(this.rulerLabelsLayer, 16, {
    create: () => {
      this.rulerLabelStyle ??= this.rulerTextStyle(this.canvasColors.rulerText[1]);
      return new RulerLabelView(this.rulerLabelStyle);
    },
    node: (view) => view.container,
    park: (view) => view.park(),
    // the paint that shows it writes its place
    unpark: () => {},
    destroy: (view) => view.destroy(),
  });
  private readonly rulerBreakpointSlots = new SpriteSlots(this.rulerBreakpointsLayer);
  /** What rulerLabelSlots was last sized for (drawRuler). */
  private reservedRulerLabelRoom = 0;
  /** The labels' one style, made with their first view and dropped with them (dropPools). */
  private rulerLabelStyle: TextStyle | null = null;
  private addTimeButton: TimeButtonView | null = null;
  private removeTimeButton: TimeButtonView | null = null;
  /** See currentTimeLabels(); a version of -1 is "never looked up". */
  private readonly timeLabels = { version: -1, add: '', remove: '' };
  /** Mutated in place by calculateSizes; pixi reads a hitArea at hit-test time, not at assignment. */
  private readonly timelineHitArea = new Rectangle(0, 0, 0, 0);
  /**
   * EVERY SNAP SPRITE'S HIT AREA, one snap interval long from its line towards later times: the
   * line is baked alone (VsrgComposerCache), so this, rewritten in place by each draw, is what makes
   * the whole interval take the tap at every zoom without a texture as wide as it.
   */
  private readonly snapHitArea = new Rectangle(0, 0, 0, 0);
  /** The scale the snap sprites were last placed at, for a tap to read its time off one. */
  private snapPaintScale = 0;

  private state: VsrgComposerRendererState;
  private sizes: VsrgCanvasSizes = {
    el: { ...DEFAULT_DOM_RECT },
    rawWidth: 0,
    rawHeight: 0,
    width: 0,
    height: 0,
    rulerSize: 0,
    lanesX: 0,
    lanesY: 0,
    lanesWidth: 0,
    lanesHeight: 0,
    snapPointWidth: 0,
    keyHeight: 0,
    keyWidth: 0,
    timelineSize: 0,
    scaling: 0,
    hitObjectSize: 0,
    trailSize: 0,
    ringSize: 0,
  };
  private canvasColors: VsrgCanvasColors = {
    background_plain: ['#000000', 0],
    background: ['#000000', 0],
    background_10: ['#000000', 0],
    secondary: ['#ffffff', 0xffffff],
    lineColor: ['#ffffff', 0xffffff],
    lineColor_10: ['#ffffff', 0xffffff],
    accent: ['#ffffff', 0xffffff],
    snapLine: ['#ffffff', 0xffffff],
    beatLine: ['#ffffff', 0xffffff],
    rulerText: ['#ffffff', 0xffffff],
  };
  private timestamp = 0;
  /**
   * THE ZOOM, 10 to 120, which this renderer owns: a gesture writes it at once and tells the page
   * (onScalingChange), and the `scaling` prop is followed only when it is not what was last told,
   * i.e. when the slider moved (update()). Not rounded; the page is told it rounded.
   */
  private scaling: number;
  /** What onScalingChange last told the page, or the prop last followed. */
  private publishedScaling: number;
  /** Two fingers zooming, while they are down (see CanvasPinch). */
  private pinch: CanvasPinch | null = null;
  /**
   * Pointers whose tap places nothing although they are not the press: a pinch's fingers and any
   * that went down during one. Each is forgotten at its own up, which reaches the wrapper after
   * pixi's pointertap (see the handlers' ORDER note).
   */
  private readonly spentPointers = new Set<number>();
  /**
   * Pointers that went down on a key of the keys strip, until their own up. Such a pointer plays
   * its key and nothing else: it starts no press and no pinch, so two fingers on two keys are a
   * chord, and a second finger landing on a key while another pans places its note without also
   * zooming. Pixi's pointerdown on the key runs before the wrapper's (the handlers' ORDER note).
   */
  private readonly keyPointers = new Set<number>();
  /** The Scroll snap settle after a zoom gesture rests (ZOOM_SETTLE_MS). */
  private zoomSettleTimer: ReturnType<typeof setTimeout> | null = null;
  /** The rebake after a zoom rests (ZOOM_REBAKE_MS), see scheduleRebake. */
  private rebakeTimer: ReturnType<typeof setTimeout> | null = null;
  /** Read once: the hit-object sizes depend on it, as the cache's bake does. */
  private readonly mobile = isMobile();
  /** What the scroll is doing (./vsrgScroll.ts). Changed through setMotion, which keeps the loop. */
  private motion: Motion = RESTING;
  /** The press that owns the pointer gestures, or the last one until the next (see CanvasPress). */
  private press: CanvasPress | null = null;
  /**
   * The pointer whose press caught a moving scroll in pixi's pointerdown on a hit object, which runs
   * before the wrapper's (handlePointerDown) and would otherwise leave it nothing to see.
   */
  private caughtPointerId: number | null = null;
  private draggedHitObject: VsrgHitObject | null = null;
  private isClickingTimeline = false;
  private isAppFontLoaded = false;
  private appFontFamily = 'serif';
  private appFontWeight = 'normal';
  /**
   * `globalConfigStore.get()` spreads a deep `$state` object into a fresh one on every call, and
   * the pre-pool draws called it three-plus-one-per-track times per frame for this one number.
   * Refreshed where it can actually move (the store's own load(), which runs long before this class
   * mounts, and any resize/cache rebuild after it).
   */
  private playBarOffset = globalConfigStore.get().PLAY_BAR_OFFSET;
  /**
   * Bumped by paintThemeColors, and part of the keys' paint signature below. The colours are read
   * out of the Theme into a fresh `canvasColors` object, so there is no identity to compare and
   * nothing cheaper than a counter to say "these are different colours now".
   */
  private themeVersion = 0;
  /** The theme as subscribeTheme last handed it, for paintThemeColors to read again. */
  private theme: Theme | null = null;
  /** How the canvas draws each colour now (paintThemeColors, ./canvasOpacity.ts). */
  private paint: CanvasPaint = canvasPaint(true, 0);
  /**
   * What drawKeys() last painted, or null for "nothing on screen can be trusted to be the keys".
   *
   * The keys are the one scene that does not move during playback - drawKeys reads the orientation,
   * the key count, the canvas geometry, the playbar offset, the theme and whether the app font has
   * loaded, and NONE of those change between two frames of a playing song - so rebuilding them per
   * frame was 4-6 canvas text rasterizations, 4-6 GPU texture uploads and two Graphics geometry
   * rebuilds per frame for glyphs and lines that never changed. This is the whole input list; a
   * new input added to drawKeys has to be added here too or the keys stop following it. (The lanes'
   * sizes and the ruler's it reads are worked out from the orientation, width, height and strip.)
   */
  private paintedKeys: {
    isHorizontal: boolean;
    keys: number;
    width: number;
    height: number;
    timelineSize: number;
    playBarOffset: number;
    appFontLoaded: boolean;
    theme: number;
  } | null = null;

  constructor(
    private readonly container: HTMLElement,
    initialState: VsrgComposerRendererState,
    private readonly callbacks: VsrgComposerRendererCallbacks
  ) {
    this.state = initialState;
    this.scaling = clampScaling(initialState.scaling);
    this.publishedScaling = initialState.scaling;
    this.frameLoop = new FrameLoop(this.onFrame);
  }

  // Constructors cannot be async, so mounting collapses into this explicit async method;
  // VsrgComposerCanvas.svelte's onMount awaits it before ever calling update().
  //
  // QUIRK (load-bearing - read before "fixing" the call order below): the cache is generated
  // for-real exactly once, after theme colors are known AND the pixi Application exists - hence
  // theme, then sizes, then the Application, then sizes+draw again. Do not add extra early
  // cache-generating calls here for the sake of matching some other sequence "more closely":
  // generateCache()'s own `if (!this.app) return` guard makes an early call a no-op, but a
  // redundant call placed AFTER the Application exists would regenerate and immediately discard
  // the just-generated cache.
  async init(): Promise<void> {
    this.themeDispose = subscribeTheme(this.handleThemeChange);
    this.calculateSizes();

    this.app = await this.createApplication(PIXI_RENDERER_PREFERENCE);
    this.container.appendChild(this.app.canvas);
    this.observeContext(this.app.canvas);

    makeScrollingRenderGroup(this.scrollableTrackContainer);
    makeScrollingRenderGroup(this.timelineNotesLayer);
    makeScrollingRenderGroup(this.rulerScrollLayer);
    this.app.stage.addChild(
      this.scrollableTrackContainer,
      this.keysContainer,
      this.timelineContainer
    );
    // z-order within each scene - see the layer declarations
    this.scrollableTrackContainer.addChild(
      this.snapPointsLayer,
      this.emptySnapPointLayer,
      this.hitObjectsLayer
    );
    this.timelineContainer.addChild(
      this.timelineSquareLayer,
      this.timelineNotesLayer,
      this.timelineBreakpointsLayer,
      this.timelineMarkersLayer
    );
    this.rulerScrollLayer.addChild(this.rulerLabelsLayer, this.rulerBreakpointsLayer);
    this.rulerLayer.addChild(this.rulerBandLayer, this.rulerScrollLayer, this.rulerPlayBarLayer);
    this.rulerLayer.eventMode = 'static';
    this.rulerLayer.hitArea = this.rulerHitArea;
    this.keysContainer.addChild(this.timeButtonsLayer, this.rulerLayer);
    this.scrollableTrackContainer.eventMode = 'static';
    this.timelineContainer.eventMode = 'static';
    this.timelineContainer.hitArea = this.timelineHitArea;
    this.timelineContainer.on('pointermove', this.handleTimelineEvent);
    this.timelineContainer.on('pointerdown', this.handleTimelineClick);
    this.timelineContainer.on('pointerup', this.handleTimelineRelease);
    this.timelineContainer.on('pointerupoutside', this.handleTimelineRelease);

    window.addEventListener('resize', this.calculateSizes);
    for (const command of COMMANDS) {
      vsrgComposerStore.addEventListener(command, {
        callback: this.handleEvent,
        id: 'vsrg-canvas',
      });
    }
    // Running only while playing or while the scroll glides - see syncFrameLoop. A paused editor at
    // rest, which is the whole time most of one is open, has no wake on every frame; its edits
    // each ask for a single frame instead (draw()).
    this.syncFrameLoop();
    window.addEventListener('blur', this.handleBlur);

    const fontStyles = getComputedStyle(document.documentElement);
    this.appFontFamily = fontStyles.getPropertyValue('--font-main').trim() || this.appFontFamily;
    this.appFontWeight =
      fontStyles.getPropertyValue('--font-weight-main').trim() || this.appFontWeight;
    const fontFace = this.appFontFamily
      .split(',')[0]
      .trim()
      .replace(/^['"]|['"]$/g, '');
    new FontFaceObserver(fontFace, { weight: this.appFontWeight })
      .load()
      .then(() => {
        this.isAppFontLoaded = true;
        // The keys re-derive their own rebuild from this (see paintedKeys), but the end-of-song
        // buttons hold a TextStyle built when they were first created, so the pool goes too. It is
        // a one-shot at startup, and dropping it is cheaper to reason about than a second
        // restyle path.
        this.dropPools();
        this.draw();
      })
      .catch(() => {
        // Deliberately silent - swallows a font-load failure rather than surfacing it.
      });

    // Re-run now that the Application genuinely exists (the earlier call above ran before it
    // did) - this is the real calculateSizes()/generateCache() pass; it also asks for the first
    // frame, which runs before the page next paints, so the canvas never shows unpainted.
    this.calculateSizes();
    this.draw();
  }

  private async createApplication(
    preference: RendererPreference | RendererPreference[]
  ): Promise<Application> {
    const app = new Application();
    await app.init({
      preference,
      width: this.sizes.rawWidth,
      height: this.sizes.rawHeight,
      background: this.canvasColors.background_plain[1],
      autoDensity: false,
      antialias: true,
      // ON DEMAND, like ComposerRenderer (2026-07-28 spec, which explicitly excluded this canvas).
      // pixi's TickerPlugin defaults this to true and starts a ticker with `app.render` on it, so
      // both VSRG canvases re-rendered on every rAF for as long as they were mounted, paused
      // included. Nothing here animates outside playback: every repaint is caused by a tick, a
      // pointer, a prop change or a cache rebuild, and all four end in draw(), which asks for a
      // frame that renders once however many of them landed in it. Any future path that mutates
      // the scene without reaching draw() goes silently stale.
      autoStart: false,
      resolution: pixiResolution(),
    });
    skipRendersOnLostContext(app.renderer);
    return app;
  }

  private observeContext(canvas: HTMLCanvasElement): void {
    this.contextRecoveryDispose?.();
    this.contextRecoveryDispose = observeWebGLContext(canvas, {
      onLost: () => {
        this.contextLost = true;
      },
      onRestored: () => {
        if (this.destroyed || this.replacingLostRenderer) return;
        this.contextLost = false;
        // The keys hold no cache texture, so nothing else in the recalculation below invalidates
        // them - but a restored context is the one moment their Text and Graphics can be showing
        // pixels that no longer exist on the GPU. Same reason generateCache drops the pools.
        this.paintedKeys = null;
        this.calculateSizes();
      },
      onRecoveryTimeout: () => {
        void this.replaceUnrestoredRenderer();
      },
    });
  }

  /** Preserve live editor state, try one fresh WebGL context, then use Canvas if that also fails. */
  private async replaceUnrestoredRenderer(): Promise<void> {
    const oldApp = this.app;
    if (this.destroyed || this.replacingLostRenderer || !this.contextLost || !oldApp) return;

    this.replacingLostRenderer = true;
    const preference: RendererPreference = this.hasRestartedWebGL ? 'canvas' : 'webgl';
    if (preference === 'webgl') this.hasRestartedWebGL = true;
    let replacement: Application;
    try {
      replacement = await this.createApplication(preference);
    } catch (error) {
      this.replacingLostRenderer = false;
      if (preference === 'webgl') {
        console.warn('Could not restart a lost Pixi WebGL renderer; using Canvas.', error);
        await this.replaceUnrestoredRenderer();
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
    oldApp.stage.removeChild(this.scrollableTrackContainer);
    oldApp.stage.removeChild(this.keysContainer);
    oldApp.stage.removeChild(this.timelineContainer);
    this.cache?.destroy();
    this.cache = null;
    // Everything drawn so far belongs to a renderer that is about to be destroyed; the pools go
    // with it (generateCache would drop them anyway) and the keys lose their paint baseline for
    // the same reason as on a context restore.
    this.dropPools();
    this.paintedKeys = null;

    this.app = replacement;
    // off every stage here (the notes layer with the timeline, the ruler's with the keys): their
    // groups are made afresh, so the new renderer builds what they draw
    renewRenderGroup(this.scrollableTrackContainer);
    renewRenderGroup(this.timelineNotesLayer);
    renewRenderGroup(this.rulerScrollLayer);
    replacement.stage.addChild(
      this.scrollableTrackContainer,
      this.keysContainer,
      this.timelineContainer
    );
    if (oldApp.canvas.parentNode) oldApp.canvas.replaceWith(replacement.canvas);
    else this.container.appendChild(replacement.canvas);
    if (preference === 'webgl') this.observeContext(replacement.canvas);
    oldApp.destroy(true, false);

    this.contextLost = false;
    this.replacingLostRenderer = false;
    this.calculateSizes();
  }

  // Bound to the resize listener and called directly here and from VsrgComposerStore events.
  private calculateSizes = () => {
    const wrapperSizes = this.container.getBoundingClientRect();
    this.playBarOffset = globalConfigStore.get().PLAY_BAR_OFFSET;
    const timelineSize = isMobile() ? 20 : 40;
    const height = wrapperSizes.height - timelineSize;
    this.sizes = {
      el: wrapperSizes,
      rawWidth: wrapperSizes.width,
      rawHeight: wrapperSizes.height,
      width: wrapperSizes.width,
      height,
      rulerSize: 0,
      lanesX: 0,
      lanesY: 0,
      lanesWidth: 0,
      lanesHeight: 0,
      keyHeight: 0,
      keyWidth: 0,
      snapPointWidth: 0,
      scaling: 0,
      timelineSize,
      hitObjectSize: 0,
      trailSize: 0,
      ringSize: 0,
    };
    this.applyLaneSizes();
    // pixi's renderer only applies width/height at Application init; this explicit resize on
    // every recalculation is what keeps the drawing buffer tracking the container (e.g. on
    // window resize).
    if (this.app && !this.contextLost && !this.replacingLostRenderer) {
      this.app.renderer.resize(this.sizes.rawWidth, this.sizes.rawHeight);
      this.app.canvas.style.width = `${this.sizes.width}px`;
      this.app.canvas.style.height = `${this.sizes.height + timelineSize}px`;
    }
    this.timelineHitArea.width = this.sizes.width;
    this.timelineHitArea.height = timelineSize;
    this.generateCache();
  };

  /**
   * The ruler's band and the lanes beside it, which follow the layout as well as the canvas, then
   * the zoom's sizes (applyZoomSizes), which read the lanes: written in place, numbers only. Run by
   * calculateSizes and on a change of layout, which the cache is then made again for (update()).
   */
  private applyLaneSizes(): void {
    const sizes = this.sizes;
    const { isHorizontal, keys } = this.state;
    const keysLength = DEFAULT_VSRG_KEYS_MAP[keys].length;
    const rulerSize = rulerBandSize(isHorizontal);
    sizes.rulerSize = rulerSize;
    sizes.lanesX = isHorizontal ? 0 : rulerSize;
    sizes.lanesY = sizes.timelineSize + (isHorizontal ? rulerSize : 0);
    sizes.lanesWidth = Math.max(0, isHorizontal ? sizes.width : sizes.width - rulerSize);
    sizes.lanesHeight = Math.max(0, isHorizontal ? sizes.height - rulerSize : sizes.height);
    sizes.keyHeight = sizes.lanesHeight / keysLength;
    sizes.keyWidth = sizes.lanesWidth / keysLength;
    this.applyZoomSizes();
  }

  /**
   * The sizes that follow the zoom and the snap grid, written in place: numbers only, as nothing the
   * cache bakes depends on them. Run on a zoom step, a bpm or snap change, and by calculateSizes.
   */
  private applyZoomSizes(): void {
    const { bpm, snapPoint } = this.state;
    const sizes = this.sizes;
    const scale = this.scaling / 100;
    sizes.scaling = scale;
    sizes.snapPointWidth = (60000 / bpm / snapPoint) * scale;
    sizes.hitObjectSize = hitObjectSize(sizes.keyHeight, scale, this.mobile);
    sizes.trailSize = heldTrailSize(sizes.keyHeight, scale, this.mobile);
    sizes.ringSize = selectionRingSize(sizes.keyHeight, scale, this.mobile);
  }

  /**
   * Zooms to `scaling` (clamped to 10..120), keeping the time `fromPx` from the play bar along the
   * time axis at `toPx` (vsrgZoom.zoomAnchoredTimestamp). While playing the run owns the timestamp,
   * so only the scale changes, which is the zoom about the play bar. Writes numbers and asks for a
   * draw: no texture is made and no pool is dropped.
   */
  private zoomTo(scaling: number, fromPx: number, toPx: number): void {
    const next = clampScaling(scaling);
    const scale = this.sizes.scaling;
    if (next === this.scaling && fromPx === toPx) return;
    this.scaling = next;
    this.applyZoomSizes();
    this.scheduleRebake();
    if (!this.state.isPlaying && (fromPx !== 0 || toPx !== 0)) {
      const timestamp = zoomAnchoredTimestamp(
        this.timestamp,
        fromPx,
        scale,
        toPx,
        this.sizes.scaling,
        this.state.duration
      );
      if (timestamp !== this.timestamp) return this.setTimestamp(timestamp);
    }
    this.draw();
  }

  /** Tells the page the zoom, in the slider's whole steps, when that changed (see `scaling`). */
  private publishScaling(): void {
    const rounded = Math.round(this.scaling);
    if (rounded === this.publishedScaling) return;
    this.publishedScaling = rounded;
    this.callbacks.onScalingChange(rounded);
  }

  /**
   * A zoom gesture's step, anchored where the pointer is (or at the play bar while playing), and
   * told to the page. Ends a coast or an ease, and restarts the wait for the Scroll snap settle.
   */
  private zoomByGesture(scaling: number, fromPx: number, toPx: number): void {
    this.stopMotion();
    this.cancelZoomSettle();
    this.zoomTo(scaling, fromPx, toPx);
    this.publishScaling();
  }

  /**
   * With Scroll snap on, ZOOM_SETTLE_MS after a zoom gesture rests, eases onto the nearest snap
   * point if the anchor left the canvas between two. Nothing while playing, or if a press, a pinch
   * or a motion has taken the scroll since.
   */
  /**
   * Bakes the hit objects at the zoom the canvas came to rest at. While the zoom moves they are the
   * last bake scaled, which thins or thickens their outlines with them; once it has been still for
   * ZOOM_REBAKE_MS the cache is made again at that zoom, unless the sizes are the ones baked.
   */
  private scheduleRebake(): void {
    if (this.rebakeTimer !== null) clearTimeout(this.rebakeTimer);
    this.rebakeTimer = setTimeout(() => {
      this.rebakeTimer = null;
      const cache = this.cache;
      if (this.destroyed || cache === null) return;
      // A new cache drops every pooled sprite, the one a press went down on included, and pixi
      // sends no tap to a sprite that is gone: wait for the pointer in hand to come up.
      if (this.press?.live || this.pinch !== null) return this.scheduleRebake();
      const sizes = this.sizes;
      if (
        sizes.hitObjectSize === cache.textures.sizes.hitObject &&
        sizes.trailSize === cache.textures.sizes.trail &&
        sizes.ringSize === cache.textures.sizes.ring
      )
        return;
      this.generateCache();
    }, ZOOM_REBAKE_MS);
  }

  private scheduleZoomSettle(): void {
    this.cancelZoomSettle();
    if (!this.state.scrollSnap || this.state.isPlaying) return;
    this.zoomSettleTimer = setTimeout(() => {
      this.zoomSettleTimer = null;
      const { scrollSnap, isPlaying, snapPoints } = this.state;
      if (this.destroyed || !scrollSnap || isPlaying) return;
      if (this.pinch !== null || this.press?.live || this.motion.kind !== 'resting') return;
      const target = nearestSnapPoint(snapPoints, this.timestamp);
      if (target !== this.timestamp) this.easeTo(target, performance.now());
    }, ZOOM_SETTLE_MS);
  }

  private cancelZoomSettle(): void {
    if (this.zoomSettleTimer === null) return;
    clearTimeout(this.zoomSettleTimer);
    this.zoomSettleTimer = null;
  }

  /**
   * A client point's offset from the play bar along the time axis, in px, positive towards later
   * times: rightwards in the horizontal layout, upwards in the vertical one (vsrgZoom). 0 while
   * playing, where every zoom is about the play bar.
   */
  private zoomOffsetPx(clientX: number, clientY: number): number {
    return this.state.isPlaying ? 0 : this.axisOffsetPx(clientX, clientY);
  }

  /**
   * A client point's offset from the play bar along the time axis, in px, positive towards later
   * times. The ruler lies across the time axis, so it moves neither end of it.
   */
  private axisOffsetPx(clientX: number, clientY: number): number {
    const { el, height } = this.sizes;
    return this.state.isHorizontal
      ? clientX - el.left - this.playBarOffset
      : height - (clientY - el.top) - this.playBarOffset;
  }

  // Unlike the sibling ComposerRenderer (which ignores its theme callback param and re-reads
  // ThemeProvider directly), this one genuinely uses the passed theme argument.
  //
  // NOTHING HERE IS DEBOUNCED, which is what keeps the pools out of ComposerRenderer's documented
  // theme trap (its paintTailAccent field): there, the theme lands synchronously while the repaint
  // waits 50ms, so an update arriving in between could paint one column in the new colour beside a
  // window still in the old one. This recolours by dropping the pools inside generateCache() and
  // repainting every slot from the new cache in the same call, and the keys follow through
  // `themeVersion`, so there is no moment where half the canvas is on the previous palette.
  private handleThemeChange = (theme: Theme) => {
    this.theme = theme;
    this.paintThemeColors();
    this.generateCache();
  };

  /**
   * The palette the canvas draws with, read out of the theme and passed through `paint`
   * (./canvasOpacity.ts): mixed with the page's colour under the canvas when the page has no
   * background image, as it is when it has one. Each colour is mixed as it was drawn before there
   * was a mix, the hex string rounded and the number cut (Color's rgbNumber), so that with an image
   * nothing at all changes. Run on a theme change and when the background image comes or goes.
   */
  private paintThemeColors(): void {
    const theme = this.theme;
    if (theme === null) return;
    const paint = canvasPaint(
      this.state.hasBackgroundImage,
      // `--html-background`, what is under the canvas when there is no image: the page's own
      // colour, which the theme's background made opaque paints on <body> (ThemeVars, App.css)
      theme.get('background').alpha(1).rgb().round().rgbNumber()
    );
    this.paint = paint;
    const entry = (color: ColorInstance): [string, number] => [
      rgbHex(paint(Number.parseInt(color.hex().slice(1), 16))),
      paint(color.rgb().rgbNumber()),
    ];
    const bgPlain = theme.get('primary');
    const bgLine = theme.getText('primary');
    const bgLine10 = bgLine.darken(0.5).desaturate(1);
    const bg = bgPlain.darken(0.15);
    const bg10 = bg.darken(0.1);
    const secondary = theme.get('secondary');
    const accent = theme.get('accent');
    // A snap line is the Composer's line between columns (composerGridPalette): a tone of the
    // canvas a few steps of seen lightness away, where the theme's text colour drew the brightest
    // lines on the canvas. A beat's line keeps the secondary colour it always had, half mixed into
    // the canvas so that it marks the beat without outshining the notes; the line the chart
    // starts on is drawn in the secondary colour whole (VsrgComposerCache's `first`).
    const grid = composerGridPalette(bg);
    this.canvasColors = {
      background_plain: entry(bgPlain),
      background: entry(bg),
      background_10: entry(bg10),
      secondary: entry(secondary),
      lineColor: entry(bgLine),
      lineColor_10: entry(bgLine10),
      accent: entry(accent),
      snapLine: entry(grid.line(bg)),
      beatLine: entry(bg.mix(secondary, BEAT_LINE_SECONDARY)),
      rulerText: entry(bg.mix(bgLine, RULER_TEXT_LINE)),
    };
    this.themeVersion++;
  }

  private generateCache = () => {
    if (!this.app || this.contextLost || this.replacingLostRenderer) return;
    this.playBarOffset = globalConfigStore.get().PLAY_BAR_OFFSET;
    const trackColors = this.state.trackColors;
    // QUIRK: sets the background from the DARKENED color's hex string, not the un-darkened
    // numeric the Application was created with in init() - an apparent old mismatch, not a
    // runtime error (pixi's ColorSource accepts either form just as readily). Flagged, not fixed.
    this.app.renderer.background.color = this.canvasColors.background[0];
    const newCache = new VsrgCanvasCache({
      app: this.app,
      sizes: this.sizes,
      colors: this.canvasColors,
      trackColors,
      paint: this.paint,
      isHorizontal: this.state.isHorizontal,
      playbarOffset: this.playBarOffset,
    });
    const oldCache = this.cache;
    this.cache = newCache;
    // Every pooled sprite BORROWS a texture the cache owns and is about to destroy below, so the
    // pool is dropped with the cache rather than repainted onto it - the same rule as
    // ComposerRenderer.dropColumnPool. The frame draw() asks for rebuilds it from whichever cache
    // is current when it runs, and until then there is no pooled sprite to point at a texture of
    // the old one, however late that frame is (a hidden page) against the destroy below.
    this.dropPools();
    this.draw();
    // QUIRK: the previous cache's textures are destroyed only after a 500ms delay ("not sure
    // why pixi is still using old textures" - old's own TODO, preserved). Destroying
    // immediately caused visible issues; don't remove or shorten this delay without checking that.
    setTimeout(() => {
      oldCache?.destroy();
    }, 500);
  };

  // The store carries an imperative COMMAND (seek to a breakpoint), not props: those arrive
  // through update() above, and keeping the two channels apart is what stopped the recalculations
  // from running on values that had not landed yet.
  //
  // It glides there (easeTo), or jumps while playing.
  private handleEvent = (event: VsrgComposerEvents, data?: unknown) => {
    if (event === 'settlePress') return this.endPress(null, true);
    const timestamp = data as number;
    if (event === 'revealTimestamp' && this.isInView(timestamp)) return;
    this.easeTo(timestamp, performance.now());
  };

  /** Whether `timestamp` is on the canvas now: between its start edge and its far edge. */
  private isInView(timestamp: number): boolean {
    const scale = this.sizes.scaling;
    if (!(scale > 0)) return true;
    const length = this.state.isHorizontal ? this.sizes.width : this.sizes.height;
    return (
      timestamp >= this.timestamp - this.playBarOffset / scale &&
      timestamp <= this.timestamp + (length - this.playBarOffset) / scale
    );
  }

  /**
   * THE FRAME, and the only place this canvas renders (see `autoStart` in createApplication): the
   * playback tick while playing, then one render if anything asked for one since the last. It makes
   * no object, array or closure of its own.
   *
   * The tick reads where the run is off the audio clock at the frame's own time, which carries the
   * tempo too, rather than adding up its own frames' steps. Paused, a coast or an ease is read off
   * the same frame time instead (stepMotion).
   */
  private onFrame = (frameTimeMs: number) => {
    this.inFrame = true;
    // `finally` so that a frame that throws does not leave every later draw() thinking a render is
    // about to happen
    try {
      if (this.state.isPlaying) this.moveTo(this.callbacks.runPositionMs(frameTimeMs));
      else this.stepMotion(frameTimeMs);
      if (this.needsDraw) {
        this.needsDraw = false;
        this.render();
      }
    } finally {
      this.inFrame = false;
    }
  };

  // Ends the canvas's press as a cancelled one (it may never see its pointerup) and the timeline's
  // own click flag - two independent blur handlers consolidated into one.
  private handleBlur = () => {
    this.endPress(null, true);
    this.spentPointers.clear();
    this.keyPointers.clear();
    this.isClickingTimeline = false;
  };

  // ---- wrapper-level wheel/pointer handlers: PUBLIC, called directly from
  // VsrgComposerCanvas.svelte's own onwheel/onpointerdown/onpointermove/onpointerup/onpointercancel
  // template bindings. Unlike the sibling ComposerRenderer (which self-attaches its own DOM
  // listeners), this class never attaches these to a DOM node itself - the caller wires them up.
  //
  // ORDER, which the tap rule leans on: pixi listens for pointerdown on its canvas and for
  // pointerup on window, both in the capture phase, so its pointerdown (a hit object's pick-up, the
  // keys, the timeline strip) runs BEFORE handlePointerDown, and its pointerup and the pointertap
  // it dispatches (a snap point's handleSnapPointClick) run BEFORE handlePointerUp. ----

  /**
   * With Ctrl or Cmd, a zoom about the pointer (a trackpad pinch arrives as a ctrl+wheel), which
   * never scrolls. Otherwise, Scroll snap off: the wheel's px, through the zoom, applied at once
   * (the OS and the trackpad supply any momentum). Scroll snap on: one snap point per 100 px,
   * eased, a notch during the ease stepping on from its target. Any wheel ends a coast.
   */
  handleWheel = (e: WheelEvent) => {
    const { isHorizontal, scrollSnap, duration, snapPoints } = this.state;
    if (e.ctrlKey || e.metaKey) {
      // deltaY alone: a pinch's and a vertical wheel's travel
      const px = wheelPx(e, isHorizontal ? this.sizes.width : this.sizes.height, false);
      const offset = this.zoomOffsetPx(e.clientX, e.clientY);
      this.zoomByGesture(this.scaling * wheelZoomFactor(px), offset, offset);
      this.scheduleZoomSettle();
      return;
    }
    if (this.motion.kind === 'coasting') this.stopMotion();
    const px = wheelPx(e, isHorizontal ? this.sizes.width : this.sizes.height, isHorizontal);
    if (scrollSnap) {
      this.cumulativeScroll += px;
      if (Math.abs(this.cumulativeScroll) < 100) return;
      const direction = this.cumulativeScroll < 0 ? -1 : 1;
      this.cumulativeScroll = 0;
      const from = this.motion.kind === 'easing' ? this.motion.to : this.timestamp;
      const target = stepSnapPoint(snapPoints, from, direction);
      if (target !== null) this.easeTo(target, e.timeStamp);
      return;
    }
    this.stopMotion();
    const scale = this.sizes.scaling;
    if (!(scale > 0)) return;
    const timestamp = clamp(this.timestamp + px / scale, 0, duration);
    const moved = timestamp - this.timestamp;
    this.setTimestamp(timestamp);
    if (this.draggedHitObject && moved !== 0) {
      this.callbacks.dragHitObject(this.draggedHitObject.timestamp + moved);
    }
  };

  /**
   * A press below the timeline strip becomes the canvas's press, on the lanes and on the time ruler
   * alike. A second pointer below the strip while it is live starts a pinch (beginPinch); any other
   * while it or a pinch is live is ignored.
   */
  handlePointerDown = (e: PointerEvent) => {
    const caught = this.catchMotion(e.pointerId);
    this.caughtPointerId = null;
    if (this.keyPointers.has(e.pointerId)) return;
    if (this.pinch !== null) {
      this.spentPointers.add(e.pointerId);
      return;
    }
    const press = this.press;
    if (press?.live) {
      if (press.pointerId !== e.pointerId) {
        if (e.clientY - this.sizes.el.top > this.sizes.timelineSize) this.beginPinch(press, e);
        return;
      }
      // the same pointer down again: its up never reached us, and this press replaces it (keeping
      // whatever this press's own pixi pointerdown has just picked up)
      press.live = false;
      if (this.motion.kind === 'dragging') this.setMotion(RESTING);
    }
    if (e.clientY - this.sizes.el.top <= this.sizes.timelineSize) {
      this.press = null;
      return;
    }
    const px = this.axisPx(e);
    this.press = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      x: e.clientX,
      y: e.clientY,
      position: px,
      moved: false,
      caught,
      onRuler: e.button === 0 && this.isOnRuler(e.clientX, e.clientY),
      live: true,
      samples: [{ px, t: e.timeStamp }],
    };
  };

  /**
   * The owning pointer's move: nothing until it has travelled DRAG_SLOP_PX, then a pan 1:1 (or the
   * picked-up hit object's drag). The first move past the slop applies the whole way from the press.
   */
  handlePointerMove = (e: PointerEvent) => {
    if (this.pinch !== null) return this.movePinch(e);
    const press = this.press;
    if (press === null || !press.live || e.pointerId !== press.pointerId) return;
    press.x = e.clientX;
    press.y = e.clientY;
    const px = this.axisPx(e);
    press.samples.push({ px, t: e.timeStamp });
    pruneSamples(press.samples, e.timeStamp);
    if (!press.moved) {
      if (
        Math.abs(e.clientX - press.startX) <= DRAG_SLOP_PX &&
        Math.abs(e.clientY - press.startY) <= DRAG_SLOP_PX
      )
        return;
      press.moved = true;
      if (this.draggedHitObject === null) {
        this.setMotion({ kind: 'dragging', pointerId: press.pointerId });
      }
    }
    const { sizes, draggedHitObject } = this;
    const { isHorizontal, duration } = this.state;
    const delta = (press.position - px) / sizes.scaling;
    press.position = px;
    if (draggedHitObject !== null) {
      const keyPosition = isHorizontal
        ? e.clientY - sizes.el.top - sizes.lanesY
        : e.clientX - sizes.el.left - sizes.lanesX;
      const hoveredPosition = Math.floor(
        keyPosition / (isHorizontal ? sizes.keyHeight : sizes.keyWidth)
      );
      this.callbacks.dragHitObject(
        Math.max(0, draggedHitObject.timestamp - delta),
        hoveredPosition
      );
      return;
    }
    this.setTimestamp(clamp(this.timestamp + delta, 0, duration));
  };

  handlePointerUp = (e: PointerEvent) => {
    this.endPress(e, false);
    this.spentPointers.delete(e.pointerId);
    this.keyPointers.delete(e.pointerId);
  };

  handlePointerCancel = (e: PointerEvent) => {
    this.endPress(e, true);
    this.spentPointers.delete(e.pointerId);
    this.keyPointers.delete(e.pointerId);
  };

  /**
   * A second finger went down while `press` is live: the two now zoom about their midpoint, and
   * moving both pans. Whatever the press was doing ends: a pan stops where it is, a hit object in
   * hand is released as a release would, and neither finger's tap places anything (notes are placed
   * on tap, so nothing has been written yet). The press stays live until the pinch ends, so that a
   * third finger starts nothing.
   */
  private beginPinch(press: CanvasPress, e: PointerEvent): void {
    this.cancelZoomSettle();
    press.moved = true;
    if (this.motion.kind === 'dragging') this.setMotion(RESTING);
    this.stopMotion();
    const draggedHitObject = this.draggedHitObject;
    this.draggedHitObject = null;
    if (draggedHitObject) this.callbacks.releaseHitObject();
    this.spentPointers.add(press.pointerId);
    this.spentPointers.add(e.pointerId);
    const a = { id: press.pointerId, x: press.x, y: press.y };
    const b = { id: e.pointerId, x: e.clientX, y: e.clientY };
    const span = pinchSpan(a, b);
    this.pinch = {
      a,
      b,
      distance: span.distance,
      offsetPx: this.zoomOffsetPx(span.centerX, span.centerY),
    };
  }

  /**
   * One finger of the pinch moved: zoom by how much the two have spread since the last move (so a
   * pinch reversing at an end of the range answers at once), keeping the time that was under their
   * midpoint under where the midpoint is now.
   */
  private movePinch(e: PointerEvent): void {
    const pinch = this.pinch;
    if (pinch === null) return;
    const finger =
      e.pointerId === pinch.a.id ? pinch.a : e.pointerId === pinch.b.id ? pinch.b : null;
    if (finger === null) return;
    finger.x = e.clientX;
    finger.y = e.clientY;
    const span = pinchSpan(pinch.a, pinch.b);
    const factor = pinchZoomFactor(pinch.distance, span.distance);
    const offsetPx = this.zoomOffsetPx(span.centerX, span.centerY);
    const fromPx = pinch.offsetPx;
    pinch.distance = span.distance;
    pinch.offsetPx = offsetPx;
    this.zoomByGesture(this.scaling * factor, fromPx, offsetPx);
  }

  /**
   * The pinch ends when either finger lifts, and the press with it: the finger left down does not
   * pick a pan up again, and nothing coasts. Then the Scroll snap settle's wait starts.
   */
  private endPinch(): void {
    this.pinch = null;
    if (this.press !== null) this.press.live = false;
    this.scheduleZoomSettle();
  }

  /**
   * The owning press lifts (or is cancelled: `e` null for a blur). A picked-up hit object is
   * released. A pan let go fast enough coasts, unless playing (the run goes on from here) or
   * cancelled; otherwise, with Scroll snap on, the scroll eases to the nearest snap point. A tap on
   * the time ruler brings the time under it to the play bar instead (rulerTapTime).
   */
  private endPress(e: PointerEvent | null, cancelled: boolean): void {
    const pinch = this.pinch;
    if (pinch !== null) {
      if (e === null || e.pointerId === pinch.a.id || e.pointerId === pinch.b.id) this.endPinch();
      return;
    }
    const press = this.press;
    if (press === null || !press.live) return;
    if (e !== null && e.pointerId !== press.pointerId) return;
    press.live = false;
    if (this.motion.kind === 'dragging') this.setMotion(RESTING);
    const draggedHitObject = this.draggedHitObject;
    this.draggedHitObject = null;
    if (draggedHitObject) this.callbacks.releaseHitObject();
    const { isPlaying, scrollSnap, snapPoints, duration } = this.state;
    const atMs = e?.timeStamp ?? performance.now();
    if (
      draggedHitObject === null &&
      press.moved &&
      !cancelled &&
      !isPlaying &&
      !prefersReducedMotion()
    ) {
      const coast = coastFromRelease(
        { position: this.timestamp, samples: press.samples, atMs },
        this.sizes.scaling,
        duration,
        scrollSnap ? this.snapTo : undefined
      );
      if (coast !== null) {
        this.setMotion(coast);
        return;
      }
    }
    if (
      e !== null &&
      press.onRuler &&
      !press.moved &&
      !press.caught &&
      !cancelled &&
      draggedHitObject === null
    ) {
      this.easeTo(this.rulerTapTime(e.clientX, e.clientY), atMs);
      return;
    }
    if (scrollSnap) {
      const target = nearestSnapPoint(snapPoints, this.timestamp);
      if (target !== this.timestamp) this.easeTo(target, atMs);
    }
  }

  /** Whether a client point is on the time ruler: past the top strip, on the band or the gutter. */
  private isOnRuler(clientX: number, clientY: number): boolean {
    const { el, timelineSize, rulerSize } = this.sizes;
    const y = clientY - el.top;
    if (y <= timelineSize) return false;
    return this.state.isHorizontal ? y <= timelineSize + rulerSize : clientX - el.left < rulerSize;
  }

  /**
   * The time a tap on the ruler at a client point brings to the play bar: the time under it, in the
   * song, on the nearest snap point with Scroll snap on.
   */
  private rulerTapTime(clientX: number, clientY: number): number {
    const { scrollSnap, snapPoints, duration } = this.state;
    const scale = this.sizes.scaling;
    if (!(scale > 0)) return this.timestamp;
    const time = clamp(this.timestamp + this.axisOffsetPx(clientX, clientY) / scale, 0, duration);
    return scrollSnap ? nearestSnapPoint(snapPoints, time) : time;
  }

  /** The nearest snap point, as a coast's landing is rounded to. */
  private snapTo = (ms: number) => nearestSnapPoint(this.state.snapPoints, ms);

  /** The pointer's place along the time axis in screen px, the way ScrollSample measures it. */
  private axisPx(e: PointerEvent): number {
    return this.state.isHorizontal ? e.clientX : -e.clientY;
  }

  /**
   * Whether the press `pointerId` is ending was a drag, caught a moving scroll or was part of a
   * pinch, so that the tap pixi dispatches for it places and deletes nothing.
   */
  private tapIsSpent(pointerId: number): boolean {
    if (this.spentPointers.has(pointerId)) return true;
    const press = this.press;
    return press !== null && press.pointerId === pointerId && (press.moved || press.caught);
  }

  /**
   * A press stops a coasting or easing scroll where it is, and does nothing else. Called by
   * whichever of the press's handlers runs first, so it remembers the pointer for the other.
   */
  private catchMotion(pointerId: number): boolean {
    if (this.caughtPointerId === pointerId) return true;
    if (!isMoving(this.motion)) return false;
    this.stopMotion();
    this.caughtPointerId = pointerId;
    return true;
  }

  private setMotion(motion: Motion): void {
    this.motion = motion;
    this.syncFrameLoop();
  }

  /** Ends a coast or an ease where the scroll is now. */
  private stopMotion(): void {
    if (isMoving(this.motion)) this.setMotion(RESTING);
  }

  /**
   * The frame loop runs on every frame while playing or while the scroll moves by itself, and
   * otherwise gives only the single frames draw() asks for. Called wherever either changes.
   */
  private syncFrameLoop(): void {
    if (this.destroyed) return;
    if (this.state.isPlaying || isMoving(this.motion)) this.frameLoop.start();
    else this.frameLoop.stop();
  }

  /**
   * Glides the scroll from where it is to `target` over SCROLL_EASE_MS. It jumps instead while
   * playing (the run is the clock then), while a pointer pans it, and with the OS asking for less
   * motion.
   */
  private easeTo(target: number, startMs: number): void {
    if (
      this.state.isPlaying ||
      this.motion.kind === 'dragging' ||
      target === this.timestamp ||
      prefersReducedMotion()
    ) {
      this.stopMotion();
      this.setTimestamp(target);
      return;
    }
    this.setMotion(easeMotion(this.timestamp, target, startMs));
  }

  /** A coast's or an ease's frame: the scroll goes where the clock puts it, as a person's move. */
  private stepMotion(frameTimeMs: number): void {
    const motion = this.motion;
    if (!isMoving(motion)) return;
    const position = motionPositionAt(motion, frameTimeMs);
    if (position === null) return;
    const arrived = frameTimeMs - motion.startMs >= motion.durationMs;
    this.setTimestamp(position);
    if (arrived) this.setMotion(RESTING);
  }

  // `draggedHitObject` is another retained reference to a hit object the SONG owns, alongside the
  // ones the page keeps (see its forgetRemovedHitObjects) - and one refreshVsrg() did not know
  // about, since it lives in this class rather than in the page. That silently fixed itself
  // when the clone went away (2026-08-06 reactive-model plan, phase 2), which is a behaviour change
  // worth stating: while the song was re-cloned on every edit, the first refresh of a drag left
  // this pointing at a pre-clone orphan whose timestamp never advanced, so handlePointerMove/handleWheel
  // kept computing `draggedHitObject.timestamp - delta` from a frozen base. It is now the same live
  // object the page is moving. endPress() still clears it, which is what keeps it from
  // outliving a deletion.
  selectHitObject = (hitObject: VsrgHitObject, trackIndex: number, clickType: ClickType) => {
    if (clickType !== ClickType.Right) this.draggedHitObject = hitObject;
    this.callbacks.selectHitObject(hitObject, trackIndex, clickType);
  };

  /** Moves the timeline to `timestamp` as the person does, a run going following (onSeek). */
  setTimestamp = (timestamp: number) => {
    this.moveTo(timestamp);
    this.callbacks.onSeek(timestamp);
  };

  /** Moves the timeline to `timestamp`, and draws it there (in this frame, or the next). */
  private moveTo(timestamp: number): void {
    this.timestamp = timestamp;
    this.callbacks.onTimestampChange(timestamp);
    this.draw();
  }

  // ---- timeline-internal pointer handlers ----

  private handleTimelineEvent = (e: FederatedPointerEvent, override = false) => {
    if (!this.isClickingTimeline && !override) return;
    const time = (e.globalX / this.sizes.width) * this.state.duration;
    this.setTimestamp(clamp(time, 0, this.state.duration));
  };

  private handleTimelineClick = (e: FederatedPointerEvent) => {
    this.stopMotion();
    this.isClickingTimeline = true;
    this.handleTimelineEvent(e, true);
  };

  private handleTimelineRelease = () => {
    this.isClickingTimeline = false;
  };

  private getTextStyle(): TextStyle {
    return new TextStyle({
      fontFamily: this.isAppFontLoaded ? this.appFontFamily : 'serif',
      // Pixi accepts CSS font weights at runtime, although its type lists only 100-step values.
      fontWeight: this.isAppFontLoaded ? (this.appFontWeight as TextStyleFontWeight) : 'normal',
      fontSize: this.isAppFontLoaded ? 25 : 30,
      fill: this.canvasColors.lineColor[1],
    });
  }

  // The entry point VsrgComposerCanvas.svelte's $effect calls on every reactive-state change - the
  // props channel; theme reaches this class separately, through subscribeTheme, and
  // vsrgComposerStore delivers a seek COMMAND (see handleEvent).
  //
  // The React original drove the expensive recalculations below from vsrgComposerStore events
  // emitted inside `this.setState(..., callback)` - the callback ran after React had committed
  // state and re-rendered children, so the renderer always saw fresh props. The Svelte port
  // kept the emits but not the callback: they fire synchronously, one flush BEFORE the new
  // props arrive here, so every recalculation read the previous values (a scale/snap change
  // applied one step late, an orientation switch built its texture cache for the old
  // orientation). Diffing here restores that ordering by construction rather than by timing -
  // there is no second channel left to get out of step.
  update(state: VsrgComposerRendererState): void {
    const previous = this.state;
    this.state = state;
    // Playback starting takes the clock from a coast or an ease, and a song shortened under one's
    // landing ends it where it is; then the loop follows (syncFrameLoop). The draw below still gets
    // its single frame.
    if (state.isPlaying && !previous.isPlaying) this.stopMotion();
    // another chart (a song's track array is its own): a glide aimed at the last one ends here
    if (state.tracks !== previous.tracks) this.stopMotion();
    const motion = this.motion;
    if (isMoving(motion) && state.duration < previous.duration && motion.to > state.duration) {
      this.stopMotion();
    }
    this.syncFrameLoop();
    // The palette is mixed or not by whether there is a background image (paintThemeColors), and
    // the textures are baked from the palette, so the cache follows it.
    const repaint = previous.hasBackgroundImage !== state.hasBackgroundImage;
    if (repaint) this.paintThemeColors();
    // A `scaling` that is not what this renderer last told the page is the slider: zoomed about the
    // play bar. One that is, is a gesture's own step coming back, already applied (see `scaling`).
    if (state.scaling !== this.publishedScaling) {
      this.publishedScaling = state.scaling;
      this.cancelZoomSettle();
      this.zoomTo(state.scaling, 0, 0);
    }
    // the snap interval, which only the snap sprites' hit area is as long as
    if (previous.bpm !== state.bpm || previous.snapPoint !== state.snapPoint) {
      this.applyZoomSizes();
    }
    // the ruler is a band in one layout and a gutter in the other, so the lanes beside it follow
    // the layout; the cache below is made again for it (needsCache)
    if (previous.isHorizontal !== state.isHorizontal) this.applyLaneSizes();
    // calculateSizes() ends in generateCache(), which ends in draw() - so each branch below is
    // a superset of the ones after it, and only the outermost one that applies has to run.
    if (this.needsSizes(previous, state)) return this.calculateSizes();
    if (repaint || this.needsCache(previous, state)) return this.generateCache();
    this.draw();
  }

  /**
   * The key count, which the lanes' sizes are derived from and the textures baked at; the
   * container's own size is handled by the resize listener. The zoom, the bpm and the snap point
   * are no longer here: they change only numbers (applyZoomSizes), and the cache bakes none of them.
   *
   * A value on the state object rather than a field reached through a shared song - see this file's
   * VsrgComposerRendererState header for what that distinction cost, and
   * test/vsrgComposerRenderer.test.ts for the gate that keeps it.
   */
  private needsSizes(
    previous: VsrgComposerRendererState,
    next: VsrgComposerRendererState
  ): boolean {
    return previous.keys !== next.keys;
  }

  /**
   * The cached textures are baked per orientation and per track color.
   *
   * Element-wise over the two `trackColors` arrays, which is what makes the comparison mean
   * anything: the track objects themselves are edited in place, and both states hold the SAME live
   * array, so a comparison reaching through them (`next.tracks[i].color !== previous.tracks[i].color`)
   * compares a value against itself for every edit made within one song.
   */
  private needsCache(
    previous: VsrgComposerRendererState,
    next: VsrgComposerRendererState
  ): boolean {
    if (previous.isHorizontal !== next.isHorizontal) return true;
    return (
      previous.trackColors.length !== next.trackColors.length ||
      next.trackColors.some((color, i) => color !== previous.trackColors[i])
    );
  }

  /**
   * Asks for the scene to be drawn: it renders once, in the next frame (onFrame), however many
   * changes asked before that frame - a playback tick, a drag or wheel move, a prop change - where
   * each used to render on its own. While playing that frame comes anyway; otherwise a single one
   * is requested. A draw asked for inside a frame, before its render, is that render.
   *
   * WHAT A DEFERRED DRAW MUST NOT BREAK. Everything that changes the scene writes its own state at
   * once and leaves only the painting to the frame, so the frame paints from whatever is current
   * when it runs. A rebuilt cache drops the pools at once (generateCache), so until the frame
   * repaints them nothing points at the textures of the cache being replaced, whenever its delayed
   * destroy lands. The context guards are read in render(), when the draw actually happens. A
   * frame asked for while the page is hidden waits for the page to be shown (FrameLoop), and
   * destroy() cancels a frame still pending.
   */
  private draw(): void {
    this.needsDraw = true;
    if (!this.inFrame) this.frameLoop.requestFrame();
  }

  /**
   * Paints the scene and renders it, once per frame at most (onFrame). Everything below repaints
   * from the pools - no display object is constructed or destroyed here unless a pool has to grow
   * - and it is the ONLY place that renders, which is what `autoStart: false` bought (see
   * createApplication).
   */
  private render(): void {
    if (!this.app || this.contextLost || this.replacingLostRenderer) return;
    if (!this.keysAreCurrent()) this.drawKeys();
    const hasCache = this.cache !== null;
    this.scrollableTrackContainer.visible = hasCache;
    this.timelineContainer.visible = hasCache;
    if (hasCache) {
      this.drawScrollableTracks();
      this.drawTimeline();
      this.drawRuler();
    } else {
      this.dropPools();
    }
    this.app.render();
  }

  /** Whether the keys on screen were painted for exactly this state - see the field. */
  private keysAreCurrent(): boolean {
    const painted = this.paintedKeys;
    return (
      painted !== null &&
      painted.isHorizontal === this.state.isHorizontal &&
      painted.keys === this.state.keys &&
      painted.width === this.sizes.width &&
      painted.height === this.sizes.height &&
      painted.timelineSize === this.sizes.timelineSize &&
      painted.playBarOffset === this.playBarOffset &&
      painted.appFontLoaded === this.isAppFontLoaded &&
      painted.theme === this.themeVersion
    );
  }

  /** Destroy every scene's pools, the ruler's too. Used when the textures they hold stop existing. */
  private dropPools(): void {
    this.snapPointSlots.destroy();
    this.emptySnapPointSlots.destroy();
    for (const slots of this.trackHitObjectSlots) slots.destroy();
    this.trackHitObjectSlots.length = 0;
    for (const child of this.hitObjectsLayer.removeChildren()) child.destroy({ children: true });
    this.timelineSquareSlots.destroy();
    this.timelineNoteSlots.destroy();
    this.timelineBreakpointSlots.destroy();
    this.timelineMarkerSlots.destroy();
    this.addTimeButton?.destroy();
    this.addTimeButton = null;
    this.removeTimeButton?.destroy();
    this.removeTimeButton = null;
    this.timeButtonsLayer.removeChildren();
    this.rulerBandSlots.destroy();
    this.rulerPlayBarSlots.destroy();
    this.rulerLabelSlots.destroy();
    this.rulerLabelStyle = null;
    this.rulerBreakpointSlots.destroy();
  }

  // Always drawn regardless of cache state - unlike the scrollable-track/timeline draws below,
  // this one doesn't read from the pixi texture cache at all. Rebuilt wholesale rather than
  // pooled, because the paint signature above means it runs on an orientation or key-count change
  // and not on a frame.
  private drawKeys(): void {
    this.paintedKeys = {
      isHorizontal: this.state.isHorizontal,
      keys: this.state.keys,
      width: this.sizes.width,
      height: this.sizes.height,
      timelineSize: this.sizes.timelineSize,
      playBarOffset: this.playBarOffset,
      appFontLoaded: this.isAppFontLoaded,
      theme: this.themeVersion,
    };
    // `context: true` so the two Graphics below release their GraphicsContext and its GPU geometry
    // as well; Container.destroy hands the same options to every child, and a Text ignores it. The
    // time ruler is kept, and put back on top at the end.
    for (const child of this.keysContainer.removeChildren()) {
      if (child !== this.rulerLayer && child !== this.timeButtonsLayer) {
        child.destroy({ children: true, context: true });
      }
    }
    const sizes = this.sizes;
    // drawn from the lanes' corner: the time ruler is beside them, the top strip above
    this.keysContainer.x = sizes.lanesX;
    this.keysContainer.y = sizes.lanesY;

    const { isHorizontal, keys: keyCount } = this.state;
    const keys = DEFAULT_VSRG_KEYS_MAP[keyCount];
    const colors = this.canvasColors;
    const lanesWidth = sizes.lanesWidth;
    const lanesHeight = sizes.lanesHeight;
    const keyHeight = lanesHeight / keys.length;
    const keyWidth = lanesWidth / keys.length;
    const PLAY_BAR_OFFSET = this.playBarOffset;

    const background = new Graphics();
    if (isHorizontal) {
      background.rect(0, 0, 60, lanesHeight).fill({ color: colors.background_plain[1] });
      for (let i = 0; i < keys.length - 1; i++) {
        background.moveTo(0, keyHeight * (i + 1));
        background.lineTo(lanesWidth, keyHeight * (i + 1));
      }
      background.stroke({ width: 2, color: colors.lineColor_10[1] });
      background.moveTo(59, 0);
      background.lineTo(59, lanesHeight);
      background.stroke({ width: 2, color: colors.secondary[1] });
    } else {
      background
        .rect(0, lanesHeight - VERTICAL_KEYS_BAND_PX, lanesWidth, VERTICAL_KEYS_BAND_PX)
        .fill({ color: colors.background_plain[1] });
      for (let i = 0; i < keys.length - 1; i++) {
        background.moveTo(keyWidth * (i + 1), 0);
        background.lineTo(keyWidth * (i + 1), lanesHeight);
      }
      background.stroke({ width: 2, color: colors.lineColor_10[1] });
      background.moveTo(0, lanesHeight - VERTICAL_KEYS_BAND_PX);
      background.lineTo(lanesWidth, lanesHeight - VERTICAL_KEYS_BAND_PX);
      background.stroke({ width: 2, color: colors.secondary[1] });
    }
    this.keysContainer.addChild(background);
    // the end-of-song cards: over the lanes' lines, under the play bar (see timeButtonsLayer)
    this.keysContainer.addChild(this.timeButtonsLayer);

    const playbar = new Graphics();
    if (isHorizontal) {
      playbar.moveTo(PLAY_BAR_OFFSET + 1, 0);
      playbar.lineTo(PLAY_BAR_OFFSET + 1, lanesHeight);
      playbar.stroke({ width: PLAY_BAR_WIDTH_PX, color: colors.accent[1] });
      for (let i = 0; i < keys.length; i++) {
        playbar
          .circle(PLAY_BAR_OFFSET + 1, keyHeight * (i + 0.5), 4)
          .fill({ color: colors.accent[1] });
      }
    } else {
      // the play bar's place on the canvas, less the keys' own offset
      const offset = sizes.height - PLAY_BAR_OFFSET - 1 - sizes.lanesY;
      playbar.moveTo(0, offset);
      playbar.lineTo(lanesWidth, offset);
      playbar.stroke({ width: PLAY_BAR_WIDTH_PX, color: colors.accent[1] });
      for (let i = 0; i < keys.length; i++) {
        playbar.circle(keyWidth * (i + 0.5) + 1, offset, 4).fill({ color: colors.accent[1] });
      }
    }
    this.keysContainer.addChild(playbar);

    const textStyle = this.getTextStyle();
    // getTextStyle() picks a size for a full key row; the vertical band is only
    // VERTICAL_KEYS_BAND_PX tall, so cap the glyphs to it (the font-loading fallback of 30px would
    // otherwise fill 40px edge to edge). Harmless when the size already fits.
    if (!isHorizontal) {
      textStyle.fontSize = Math.min(
        textStyle.fontSize,
        Math.round(VERTICAL_KEYS_BAND_PX * VERTICAL_KEYS_BAND_FONT_RATIO)
      );
    }
    keys.forEach((_key, index) => {
      const hitArea = new Rectangle(
        isHorizontal ? 0 : keyWidth * index,
        isHorizontal ? keyHeight * index : lanesHeight - VERTICAL_KEYS_BAND_PX,
        isHorizontal ? 60 : keyWidth,
        isHorizontal ? keyHeight : VERTICAL_KEYS_BAND_PX
      );
      const keyContainer = new Container();
      keyContainer.hitArea = hitArea;
      keyContainer.eventMode = 'static';
      keyContainer.on('pointerdown', (e: FederatedPointerEvent) => {
        // a key's pointer is the key's alone (see keyPointers)
        this.keyPointers.add(e.pointerId);
        this.callbacks.onKeyDown(index);
      });
      keyContainer.on('pointerup', () => this.callbacks.onKeyUp(index));
      keyContainer.on('pointerupoutside', () => this.callbacks.onKeyUp(index));
      keyContainer.addChild(
        new Text({
          text: `${index + 1}`,
          style: textStyle,
          anchor: 0.5,
          x: isHorizontal ? 30 : keyWidth * index + keyWidth / 2,
          y: isHorizontal
            ? keyHeight * index + keyHeight / 2
            : lanesHeight - VERTICAL_KEYS_BAND_PX / 2,
        })
      );
      this.keysContainer.addChild(keyContainer);
    });
    // in canvas px, over everything above (see rulerLayer)
    this.rulerLayer.x = -sizes.lanesX;
    this.rulerLayer.y = -sizes.lanesY;
    this.keysContainer.addChild(this.rulerLayer);
  }

  // Each snap-point sprite spans the whole cross axis, so only the axis it is POSITIONED along can
  // be read off the sprite (that gives the timestamp); the key has to come from where the pointer
  // actually landed. Vertically that used to read the key from `target.x`, which is 0 for every
  // vertical snap point (see the sprite.x assignment in drawScrollableTracks) - so every click in
  // vertical mode landed on key 0 no matter which column was under the cursor.
  //
  // A bound method rather than a closure built per draw: it is attached once per pooled sprite,
  // and every value it needs is a field the next draw would have recomputed from anyway.
  //
  // The time is read off the sprite's place at the scale it was placed at (a zoom step between the
  // draw and the tap does not move it until the next draw), then put on the grid's own value, so
  // that a tap lands on exactly that snap point's time at every zoom.
  private handleSnapPointClick = (event: FederatedPointerEvent) => {
    if (this.tapIsSpent(event.pointerId)) return;
    const scale = this.snapPaintScale;
    if (!this.cache || !(scale > 0)) return;
    const sizes = this.sizes;
    const target = event.target as Sprite;
    const { isHorizontal, snapPoints } = this.state;
    const placed = isHorizontal
      ? target.x / scale
      : (sizes.height - SNAP_LINE_BOX_PX - target.y) / scale;
    const timestamp = nearestSnapPoint(snapPoints, placed);
    const key = isHorizontal
      ? Math.floor((event.globalY - sizes.lanesY) / sizes.keyHeight)
      : Math.floor((event.globalX - sizes.lanesX) / sizes.keyWidth);
    this.callbacks.onSnapPointSelect(timestamp, key, parseMouseClick(event.button));
  };

  private drawScrollableTracks(): void {
    const cache = this.cache;
    if (!cache) return;
    const { isHorizontal, tracks, duration, snapPoint, snapPoints, selectedHitObject } = this.state;
    const sizes = this.sizes;
    const timestamp = this.timestamp;
    const scale = sizes.scaling;
    const PLAY_BAR_OFFSET = this.playBarOffset;

    // across the time axis the lanes start past the top strip and the time ruler (sizes.lanesX/Y);
    // everything below is placed from there, spanning lanesWidth by lanesHeight
    this.scrollableTrackContainer.x = isHorizontal
      ? -timestamp * scale + PLAY_BAR_OFFSET
      : sizes.lanesX;
    this.scrollableTrackContainer.y = isHorizontal
      ? sizes.lanesY
      : timestamp * scale - PLAY_BAR_OFFSET;
    // the end-of-song cards stand in the keys scene (timeButtonsLayer) and scroll with the tracks:
    // the tracks' place, less the keys' own
    this.timeButtonsLayer.x = this.scrollableTrackContainer.x - sizes.lanesX;
    this.timeButtonsLayer.y = this.scrollableTrackContainer.y - sizes.lanesY;

    // A snap sprite's line is at its time and its hit area runs one interval towards later times
    // (snapHitArea): in the vertical layout that is upwards, from the line at the bottom of its box.
    const snapPointSize = sizes.snapPointWidth;
    const hitArea = this.snapHitArea;
    hitArea.x = 0;
    hitArea.y = isHorizontal ? 0 : SNAP_LINE_BOX_PX - snapPointSize;
    hitArea.width = isHorizontal ? snapPointSize : sizes.lanesWidth;
    hitArea.height = isHorizontal ? sizes.lanesHeight : snapPointSize;
    this.snapPaintScale = scale;
    const lowerBound = timestamp - (PLAY_BAR_OFFSET + snapPointSize) / scale;
    const upperBound =
      timestamp + ((isHorizontal ? sizes.width : sizes.height) - PLAY_BAR_OFFSET) / scale;

    // WINDOWED rather than scanned-and-culled: the grid is ascending, so the first and the last
    // drawn index are searches instead of a walk over every entry before them.
    const smallTexture = cache.textures.snapPoints.small!;
    const largeTexture = cache.textures.snapPoints.large!;
    const firstTexture = cache.textures.snapPoints.first!;
    const firstSnapPoint = firstAtOrAfter(snapPoints, lowerBound, snapPointValue);
    const snapPointsEnd = firstAfter(snapPoints, upperBound, snapPointValue);
    this.snapPointSlots.begin(firstSnapPoint, snapPointsEnd - 1);
    for (let i = firstSnapPoint; i < snapPointsEnd; i++) {
      const sp = snapPoints[i];
      const sprite = this.snapPointSlots.show(i);
      sprite.texture = i === 0 ? firstTexture : i % snapPoint ? smallTexture : largeTexture;
      sprite.x = isHorizontal ? sp * scale : 0;
      sprite.y = isHorizontal ? 0 : sizes.height - sp * scale - SNAP_LINE_BOX_PX;
    }
    this.snapPointSlots.end();

    this.emptySnapPointSlots.begin();
    if (lowerBound < 0) {
      const sprite = this.emptySnapPointSlots.next(cache.textures.snapPoints.empty!);
      sprite.x = isHorizontal ? -PLAY_BAR_OFFSET : 0;
      sprite.y = isHorizontal ? 0 : sizes.height;
    }
    this.emptySnapPointSlots.end();

    // a pool per track, in track order (see trackHitObjectSlots); those of tracks deleted since
    // draw nothing
    for (let index = 0; index < tracks.length; index++) {
      this.drawTrack(tracks[index], index, cache, selectedHitObject);
    }
    for (let index = tracks.length; index < this.trackHitObjectSlots.length; index++) {
      const slots = this.trackHitObjectSlots[index];
      slots.begin(0, -1);
      slots.end();
    }

    if (timestamp >= duration - (isHorizontal ? sizes.width : sizes.height) / scale) {
      const buttons = cache.textures.buttons;
      const labels = this.currentTimeLabels();
      this.addTimeButton ??= this.createTimeButton(() => this.callbacks.onAddTime());
      this.addTimeButton.paint(
        buttons.time!,
        buttons.plus!,
        labels.add,
        isHorizontal ? duration * scale : 0,
        isHorizontal ? 0 : -(duration * scale - sizes.height + buttons.height),
        buttons.width,
        buttons.height
      );
      this.removeTimeButton ??= this.createTimeButton(() => this.callbacks.onRemoveTime());
      this.removeTimeButton.paint(
        buttons.time!,
        buttons.minus!,
        labels.remove,
        isHorizontal ? duration * scale : sizes.lanesWidth / 2,
        isHorizontal ? sizes.lanesHeight / 2 : -(duration * scale - sizes.height + buttons.height),
        buttons.width,
        buttons.height
      );
    } else {
      this.addTimeButton?.park();
      this.removeTimeButton?.park();
    }
  }

  /**
   * The two buttons' labels in the language now: looked up again only when the language or its
   * strings have moved since the last lookup (i18nVersion), never on a frame that merely draws
   * them, which every frame within a screen of the song's end does. The object is kept and
   * written in place.
   */
  private currentTimeLabels(): { add: string; remove: string } {
    const labels = this.timeLabels;
    const version = i18nVersion();
    if (labels.version !== version) {
      labels.version = version;
      labels.add = t('vsrg_composer:click_to_add_time');
      labels.remove = t('vsrg_composer:click_to_remove_time');
    }
    return labels;
  }

  private createTimeButton(onTap: () => void): TimeButtonView {
    const view = new TimeButtonView(this.getTextStyle(), onTap);
    this.timeButtonsLayer.addChild(view.container);
    return view;
  }

  private drawTrack(
    track: VsrgTrack,
    trackIndex: number,
    cache: VsrgCanvasCache,
    selectedHitObject: VsrgHitObject | null
  ): void {
    const { isHorizontal, keys } = this.state;
    const sizes = this.sizes;
    const timestamp = this.timestamp;
    const scale = sizes.scaling;
    const PLAY_BAR_OFFSET = this.playBarOffset;
    const positionSizeHorizontal = sizes.lanesHeight / keys;
    const positionSizeVertical = sizes.lanesWidth / keys;
    // the larger of the bake and the zoom's own size: between a zoom and its rebake they differ
    const objectSize = Math.max(cache.textures.sizes.hitObject, sizes.hitObjectSize);
    const lowerBound = timestamp - PLAY_BAR_OFFSET / scale - objectSize;
    const upperBound =
      timestamp +
      (isHorizontal ? sizes.width : sizes.height) / scale -
      PLAY_BAR_OFFSET +
      objectSize;

    // Scanned in full and culled inside the loop, unlike the snap points and the timeline's notes
    // above and below. `hitObjects` is NOT reliably ascending: VsrgSong.moveHitObject deliberately
    // does not re-sort after a drag (its own comment says so, and names what that already costs
    // tickPlayback), so a windowed search would make the object being dragged disappear from the
    // canvas. A plain `for` costs an index read per object and allocates nothing, which is what
    // this pass was actually about. It notes where the objects in the window are, so that their
    // pool can be opened for the range of them before they are painted.
    const hitObjects = track.hitObjects;
    const inWindow = this.inWindow;
    let count = 0;
    for (let i = 0; i < hitObjects.length; i++) {
      const hitObject = hitObjects[i];
      if (
        lowerBound > hitObject.timestamp + hitObject.holdDuration ||
        hitObject.timestamp > upperBound
      )
        continue;
      inWindow[count++] = i;
    }

    let slots = this.trackHitObjectSlots[trackIndex];
    if (slots === undefined) {
      const layer = new Container();
      this.hitObjectsLayer.addChild(layer);
      slots = new OrdinalSlots(layer, 16, this.hitObjectKind);
      this.trackHitObjectSlots[trackIndex] = slots;
    }
    // Kept by place in the track, unless the places in the window are far apart for how few
    // objects there are: an object dragged out of order sits far from the rest of the array, and a
    // ring as wide as the gap would make a view for every place in it. Then they are numbered by
    // their order in the window instead, which is still the order they are painted in, and each
    // keeps its view only while the window's objects stay the same.
    const first = count > 0 ? inWindow[0] : 0;
    const last = count > 0 ? inWindow[count - 1] : -1;
    const byWindow = last - first >= 2 * count + 32;
    slots.begin(byWindow ? 0 : first, byWindow ? count - 1 : last);
    for (let k = 0; k < count; k++) {
      const i = inWindow[k];
      const hitObject = hitObjects[i];
      const x = isHorizontal
        ? hitObject.timestamp * scale
        : positionSizeVertical * hitObject.index + positionSizeVertical / 2;
      const y = isHorizontal
        ? positionSizeHorizontal * hitObject.index + positionSizeHorizontal / 2
        : -(hitObject.timestamp * scale - sizes.height);
      slots
        .show(byWindow ? k : i)
        .paint(
          hitObject,
          trackIndex,
          cache,
          track.color,
          hitObject === selectedHitObject,
          isHorizontal,
          sizes,
          x,
          y
        );
    }
    slots.end();
  }

  private drawTimeline(): void {
    const cache = this.cache;
    if (!cache) return;
    const { duration, breakpoints, renderableNotes: notes } = this.state;
    const sizes = this.sizes;
    const timestamp = this.timestamp;
    const PLAY_BAR_OFFSET = this.playBarOffset;

    this.timelineContainer.x = 0;
    this.timelineContainer.y = 0;

    const lowerBound = timestamp - (PLAY_BAR_OFFSET + sizes.timelineSize) / sizes.scaling;
    const upperBound =
      timestamp + (sizes.width - PLAY_BAR_OFFSET + sizes.timelineSize) / sizes.scaling;
    const relativeTimestampPosition = timestamp / duration;

    this.timelineSquareSlots.begin();
    const square = this.timelineSquareSlots.next(cache.textures.timeline.square!);
    square.x = 0;
    square.y = 0;
    this.timelineSquareSlots.end();

    this.timelineNotesLayer.x = -timestamp * sizes.scaling + PLAY_BAR_OFFSET;
    this.timelineNotesLayer.y = 0;
    // WINDOWED: the background song's notes are time-ascending (a recorded song keeps them so, and
    // getRenderableNotes only filters), so the whole song no longer has to be read to draw the
    // handful of ticks under the timeline, and a tick's index is its place in the paint order.
    const noteTexture = cache.textures.timeline.note!;
    const firstNote = firstAtOrAfter(notes, lowerBound, noteTime);
    const notesEnd = firstAfter(notes, upperBound, noteTime);
    this.timelineNoteSlots.begin(firstNote, notesEnd - 1);
    for (let i = firstNote; i < notesEnd; i++) {
      const tick = this.timelineNoteSlots.show(i);
      tick.texture = noteTexture;
      tick.x = notes[i].time * sizes.scaling;
    }
    this.timelineNoteSlots.end();

    // No window: a breakpoint is placed as a FRACTION of the whole timeline strip, so every one of
    // them is on screen at every timestamp.
    const breakpointTexture = cache.textures.timeline.breakpoint!;
    this.timelineBreakpointSlots.begin();
    for (let i = 0; i < breakpoints.length; i++) {
      this.timelineBreakpointSlots.next(breakpointTexture).x =
        (breakpoints[i] / duration) * sizes.width;
    }
    this.timelineBreakpointSlots.end();

    this.timelineMarkerSlots.begin();
    const currentTime = this.timelineMarkerSlots.next(cache.textures.timeline.currentTime!);
    currentTime.x = PLAY_BAR_OFFSET + 1 - PLAY_BAR_WIDTH_PX / 2;
    currentTime.y = 0;
    const thumb = this.timelineMarkerSlots.next(cache.textures.timeline.thumb!);
    thumb.y = 0;
    thumb.x = relativeTimestampPosition * sizes.width;
    this.timelineMarkerSlots.end();
  }

  /**
   * THE TIME RULER (see rulerLayer): its band, a label on the snap lines vsrgRuler.rulerLabelStep
   * picks in the window and the breakpoints there. The labels and marks are
   * painted in the scrolling group's own space, at the same place from frame to frame, so a frame
   * that only scrolls moves the group and writes nothing in it.
   */
  private drawRuler(): void {
    const cache = this.cache;
    if (!cache) return;
    const { isHorizontal, snapPoint, snapPoints, bpm, breakpoints } = this.state;
    const sizes = this.sizes;
    const textures = cache.textures.ruler;
    const timestamp = this.timestamp;
    const scale = sizes.scaling;
    const PLAY_BAR_OFFSET = this.playBarOffset;
    const band = sizes.rulerSize;
    const length = isHorizontal ? sizes.width : sizes.height;

    const hitArea = this.rulerHitArea;
    hitArea.x = 0;
    hitArea.y = sizes.timelineSize;
    hitArea.width = isHorizontal ? sizes.width : band;
    hitArea.height = isHorizontal ? band : sizes.height;

    this.rulerBandSlots.begin();
    const backing = this.rulerBandSlots.next(textures.band!);
    backing.x = 0;
    backing.y = sizes.timelineSize;
    this.rulerBandSlots.end();

    // moved by the tracks' own numbers along the time axis (drawScrollableTracks), so a label and
    // its snap line are at one place
    const scroll = this.rulerScrollLayer;
    scroll.x = isHorizontal ? -timestamp * scale + PLAY_BAR_OFFSET : 0;
    scroll.y = isHorizontal ? sizes.timelineSize : timestamp * scale - PLAY_BAR_OFFSET;

    // Labels on every `step`th snap line, kept by their ordinal along the ruler (rulerLabelSlots).
    // The window is the snap sprites' own (drawScrollableTracks), widened at its start by what a
    // label reaches past its line: a horizontal label's width, a vertical one's half height.
    const minSpacing = rulerMinLabelSpacing(isHorizontal);
    const step = rulerLabelStep(sizes.snapPointWidth, snapPoint, minSpacing);
    const tenths = rulerLabelsShowTenths((step * 60000) / bpm / snapPoint);
    const margin = Math.max(sizes.snapPointWidth, isHorizontal ? minSpacing : RULER_LABEL_FONT_PX);
    const lowerBound = timestamp - (PLAY_BAR_OFFSET + margin) / scale;
    const upperBound = timestamp + (length - PLAY_BAR_OFFSET) / scale;
    const first = firstAtOrAfter(snapPoints, lowerBound, snapPointValue);
    const end = firstAfter(snapPoints, upperBound, snapPointValue);
    const low = Math.ceil(first / step);
    const high = end > 0 ? Math.floor((end - 1) / step) : -1;
    const labels = this.rulerLabelSlots;
    // sized when the canvas or the layout changes, not per paint: a pool that grew past it on its
    // own (OrdinalSlots.begin) would otherwise be shrunk again on the next frame
    const room = rulerLabelRoom(length, minSpacing);
    if (room !== this.reservedRulerLabelRoom) {
      this.reservedRulerLabelRoom = room;
      labels.reserve(room);
    }
    labels.begin(low, high);
    const tick = textures.tick!;
    const beatTick = textures.beatTick!;
    const firstTick = textures.firstTick!;
    for (let k = low; k <= high; k++) {
      const index = k * step;
      const ms = snapPoints[index];
      // the tick of the line it stands on, picked as drawScrollableTracks picks the line
      const onBeat = index % snapPoint === 0;
      labels
        .show(k)
        .paint(
          ms,
          tenths,
          index === 0 ? firstTick : onBeat ? beatTick : tick,
          onBeat ? BEAT_LINE_PX : SNAP_LINE_PX,
          isHorizontal,
          band,
          isHorizontal ? ms * scale : 0,
          isHorizontal ? 0 : sizes.height - ms * scale
        );
    }
    labels.end();

    // the song's breakpoints in the window, on the band's edge by the lanes
    const markTexture = textures.breakpoint!;
    const markReach = RULER_BREAKPOINT_PX / scale;
    const markLower = timestamp - PLAY_BAR_OFFSET / scale - markReach;
    const markUpper = upperBound + markReach;
    this.rulerBreakpointSlots.begin();
    for (let i = 0; i < breakpoints.length; i++) {
      const at = breakpoints[i];
      if (at < markLower || at > markUpper) continue;
      const mark = this.rulerBreakpointSlots.next(markTexture);
      mark.anchor = isHorizontal
        ? RULER_BREAKPOINT_ANCHOR_HORIZONTAL
        : RULER_BREAKPOINT_ANCHOR_VERTICAL;
      // The mark points at the MIDDLE of the snap line its breakpoint stands on: a line shows from
      // its time towards later times, as thick as its kind is (see the labels' ticks), so the
      // middle is half of that further on. A breakpoint on no line points at its own time.
      const index = firstAtOrAfter(snapPoints, at - 0.5, snapPointValue);
      const onLine = index < snapPoints.length && snapPoints[index] - at < 0.5;
      const middle = !onLine ? 0 : (index % snapPoint === 0 ? BEAT_LINE_PX : SNAP_LINE_PX) / 2;
      mark.x = isHorizontal ? at * scale + middle : band;
      mark.y = isHorizontal ? band : sizes.height - at * scale - middle;
    }
    this.rulerBreakpointSlots.end();

    // the play bar goes on over the band, on top of the labels, where drawKeys draws it on the
    // lanes: one line from the top strip's marker down (or across) to the far edge
    this.rulerPlayBarSlots.begin();
    const playBar = this.rulerPlayBarSlots.next(textures.playBar!);
    playBar.x = isHorizontal ? PLAY_BAR_OFFSET + 1 - PLAY_BAR_WIDTH_PX / 2 : 0;
    playBar.y = isHorizontal
      ? sizes.timelineSize
      : sizes.height - PLAY_BAR_OFFSET - 1 - PLAY_BAR_WIDTH_PX / 2;
    this.rulerPlayBarSlots.end();
  }

  /**
   * The time ruler's type: the Column Ruler's size in a MONOSPACE face (the owner's call), so that
   * every digit is as wide as the next and a label does not change width as its time does. It is
   * the system's own, so it waits for no font to load.
   */
  private rulerTextStyle(fill: number): TextStyle {
    return new TextStyle({
      fontFamily: RULER_FONT_FAMILY,
      fontSize: RULER_LABEL_FONT_PX,
      fill,
    });
  }

  // this.app?.destroy() below is REQUIRED: nothing else owns the pixi Application's lifecycle in
  // this synchronous class. Skipping it would leak a WebGL context/canvas on every unmount.
  destroy(): void {
    this.destroyed = true;
    this.motion = RESTING;
    this.press = null;
    this.pinch = null;
    this.cancelZoomSettle();
    if (this.rebakeTimer !== null) clearTimeout(this.rebakeTimer);
    this.rebakeTimer = null;
    this.contextRecoveryDispose?.();
    this.contextRecoveryDispose = null;
    window.removeEventListener('resize', this.calculateSizes);
    window.removeEventListener('blur', this.handleBlur);
    for (const command of COMMANDS) {
      vsrgComposerStore.removeEventListener(command, { id: 'vsrg-canvas' });
    }
    this.themeDispose?.();
    this.cache?.destroy();
    // with the cache: a frame still pending would otherwise paint from textures just destroyed
    this.frameLoop.destroy();
    // Before the Application goes: the pools are the only display objects this class owns that a
    // stage teardown would otherwise have to find for it.
    this.dropPools();
    this.app?.destroy(true, { children: true });
    this.app = null;
  }
}
