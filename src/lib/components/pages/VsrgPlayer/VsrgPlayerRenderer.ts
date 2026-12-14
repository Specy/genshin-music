// This renderer owns the vsrg player canvas - one pixi Application with a single scrolling
// container of hit-object sprites (tap vs. held, plus the connecting "line" sprite between
// simultaneous notes on different keys), painted from sprite pools. The canvas renders only in a
// frame of its FrameLoop, at most once a frame; the loop runs every frame while a run plays, and
// hands out a single frame to whatever else changes the scene (see draw()).
//
// Unlike VsrgComposerRenderer (which is pushed props reactively via update() for everything it
// tracks), this renderer owns song/timestamp/accuracy/sizes/colors/cache/the run's notes/
// accuracyBounds as its own private fields, subscribing directly to subscribeCurrentVsrgSong
// itself. Only isPlaying/scrollSpeed/keyboardLayout/inputOffset are pushed reactively via update()
// (see VsrgPlayerRendererState below); the callbacks are wired once at construction instead and
// never change identity afterward.
import { Application, Container, Graphics, type RendererPreference } from 'pixi.js';
import { PIXI_RENDERER_PREFERENCE } from '$cmp/pixiRendererPreference';
import { observeWebGLContext, pixiResolution } from '$cmp/pixiContextRecovery';
import { OrdinalSlots, spriteKind } from '$cmp/pixiSpriteSlots';
import { makeScrollingRenderGroup, renewRenderGroup } from '$cmp/pixiRenderGroups';
import { subscribeTheme } from '$core/theme/ThemeProvider.svelte';
import type { Theme } from '$core/theme/ThemeProvider.svelte';
import { keyBinds } from '$stores/KeybindsStore.svelte';
import { subscribeCurrentVsrgSong, vsrgPlayerStore } from '$stores/VsrgPlayerStore.svelte';
import type {
  KeyboardKey,
  VsrgKeyboardPressType,
  VsrgPlayerHitType,
  VsrgPlayerSong,
} from '$stores/VsrgPlayerStore.svelte';
import { FrameLoop } from '$core/FrameLoop';
import { isNumberCloseTo } from '$core/utils/Utilities';
import { DEFAULT_DOM_RECT, PIXI_CENTER_X_END_Y } from '$core/legacyConfig';
import { VsrgSong } from '$core/Songs/VsrgSong.svelte';
import type { VsrgAccuracyBounds, VsrgHitObject } from '$core/Songs/VsrgSong.svelte';
import type { VsrgKeyboardLayout } from './VsrgPlayerKeyboard.svelte';
import { VsrgPlayerCache } from './VsrgPlayerCache';
import { vsrgPlayfield } from './vsrgPlayfield';
import { vsrgRunStartMs } from './runStart';
import { COMBO_BREAK_MIN } from '$lib/audio/VsrgEffectSounds';
import { HitObjectStatus, pressTarget, releaseTarget } from './pressTarget';

export type VsrgPlayerCanvasColors = {
  background_plain: [string, number];
  background: [string, number];
  background_10: [string, number];
  secondary: [string, number];
  lineColor: [string, number];
  lineColor_10: [string, number];
  accent: [string, number];
};

export type VsrgPlayerCanvasSizes = {
  el: DOMRect;
  rawWidth: number;
  rawHeight: number;
  width: number;
  height: number;
  keyWidth: number;
  hitObjectSize: number;
  scaling: number;
  verticalOffset: number;
};

// QUIRK: duplicated verbatim in the vsrg-player +page.svelte route too - the page must never
// statically import this module (it touches pixi.js, which would break prerendering), so it
// keeps its own copy of this default instead of importing it from here.
export const defaultVsrgPlayerSizes: VsrgPlayerCanvasSizes = {
  el: { ...DEFAULT_DOM_RECT },
  rawWidth: 0,
  rawHeight: 0,
  width: 0,
  height: 0,
  keyWidth: 0,
  hitObjectSize: 0,
  scaling: 0,
  verticalOffset: 0,
};

const HOLD_SCORE_INTERVAL_MS = 300;

export class RenderableHitObject {
  hitObject: VsrgHitObject;
  color: string = '#FFFFFF';
  status = HitObjectStatus.Idle;
  instrumentIndex: number = 0;
  /** Start of the next unpaid interval on the same clock as the press. */
  nextHoldScoreAt = 0;
  suspendedAt: number | null = null;
  /**
   * Set by the frame that finds the note has scrolled out of play, and never cleared. A note that
   * has gone counts for nothing - it is not drawn, judged, pressed, released or part of a chord -
   * even while it is still inside the window of notes in play (see VsrgPlayerRenderer.notes).
   */
  gone = false;
  /**
   * Its CHORD, the notes of the run at its very timestamp, as the range `chordStart` up to but not
   * including `chordEnd` of the run's notes: they sit together there, since the run's notes are in
   * order of time. It includes the note itself.
   */
  chordStart = 0;
  chordEnd = 0;
  /**
   * Its place among the run's taps, or among its holds when it is one: the ORDINAL its sprites are
   * kept under in their pools for as long as it is drawn (see OrdinalSlots). A hold's trail, start
   * cap and end cap share it.
   */
  ordinal = 0;
  /**
   * Its place among the run's notes that can ever draw a chord line, those whose chord has more
   * than one note, or -1 when its chord is itself alone.
   */
  lineOrdinal = -1;

  constructor(hitObject: VsrgHitObject) {
    this.hitObject = hitObject;
  }
}

/**
 * Every note of a run, built once when the song is picked: in order of time and, at one timestamp,
 * by track and then by place in the track, each with its chord range.
 *
 * Sorted here rather than trusted to be: a track's hit objects can be out of order (the composer
 * does not re-sort after a drag, see VsrgSong.moveHitObject), and a run reads its notes as a
 * window that only ever moves forward. A note timed before the chart's 0 is left out: a run's notes
 * start at 0.
 */
function runNotes(song: VsrgSong): RenderableHitObject[] {
  const notes: RenderableHitObject[] = [];
  const tracks = song.tracks;
  for (let t = 0; t < tracks.length; t++) {
    const track = tracks[t];
    const hitObjects = track.hitObjects;
    for (let i = 0; i < hitObjects.length; i++) {
      const hitObject = hitObjects[i];
      // also keeps out a timestamp that is not a number, which would break the sort
      if (!(hitObject.timestamp >= 0)) continue;
      const note = new RenderableHitObject(hitObject);
      note.instrumentIndex = t;
      note.color = track.color;
      notes.push(note);
    }
  }
  // the sort is stable, so the order pushed above - track, then place in the track - is kept at
  // each timestamp
  notes.sort((a, b) => a.hitObject.timestamp - b.hitObject.timestamp);
  let chordStart = 0;
  for (let i = 1; i <= notes.length; i++) {
    if (i < notes.length && notes[i].hitObject.timestamp === notes[chordStart].hitObject.timestamp)
      continue;
    for (let j = chordStart; j < i; j++) {
      notes[j].chordStart = chordStart;
      notes[j].chordEnd = i;
    }
    chordStart = i;
  }
  return notes;
}

/**
 * The run's notes by the pools their sprites come from, each list in order of time: the taps, the
 * holds, and the notes whose chord has more than one note, which are the ones that can draw a chord
 * line. Every note gets its place in its lists as its `ordinal` and `lineOrdinal`.
 */
interface RunKinds {
  taps: RenderableHitObject[];
  holds: RenderableHitObject[];
  chorded: RenderableHitObject[];
}

function runKinds(notes: RenderableHitObject[]): RunKinds {
  const kinds: RunKinds = { taps: [], holds: [], chorded: [] };
  for (const note of notes) {
    const list = note.hitObject.isHeld ? kinds.holds : kinds.taps;
    note.ordinal = list.length;
    list.push(note);
    if (note.chordEnd - note.chordStart > 1) {
      note.lineOrdinal = kinds.chorded.length;
      kinds.chorded.push(note);
    }
  }
  return kinds;
}

/**
 * The room for one kind of note. A note enters `reach` ms before its time and stays through
 * `linger` ms after its end. The widest window occurs when a note enters. Normally we reserve
 * the full span of ordinals so a note keeps its sprites, even when a later note expires first.
 */
function widestWindow(list: RenderableHitObject[], reach: number, linger: number): number {
  let widest = 0;
  let earliest = 0;
  let previousEnd = -Infinity;
  let orderedEnds = true;
  for (let n = 0; n < list.length; n++) {
    const note = list[n].hitObject;
    const comes = note.timestamp - reach;
    const end = note.timestamp + note.holdDuration;
    if (end < previousEnd) orderedEnds = false;
    previousEnd = end;
    for (; earliest < n; earliest++) {
      const hitObject = list[earliest].hitObject;
      if (hitObject.timestamp + hitObject.holdDuration + linger >= comes) break;
    }
    widest = Math.max(widest, n - earliest + 1);
  }
  // With ordered ends (including all taps) there are no holes in the window. Otherwise
  // a single long hold can keep thousands of expired holds or chord members behind it.
  // Count simultaneous notes by sweeping entrances against exits just once at song pick.
  if (orderedEnds || widest <= 32) return widest;
  const exits = list.map(({ hitObject }) => hitObject.timestamp + hitObject.holdDuration + linger);
  exits.sort((a, b) => a - b);
  let gone = 0;
  let peak = 0;
  for (let i = 0; i < list.length; i++) {
    const comes = list[i].hitObject.timestamp - reach;
    while (gone < exits.length && exits[gone] < comes) gone++;
    peak = Math.max(peak, i + 1 - gone);
  }
  // As in the VSRG Composer, keep stable slots for ordinary gaps. Only sparse windows
  // need the compact numbering in drawHitObjects.
  return widest > 2 * peak + 32 ? peak : widest;
}

/**
 * The first note of a kind, from `from` on, that has not gone: a note that has gone is never drawn
 * again, so the kind's pools are opened from there. It only moves forward, as `gone` is never
 * cleared.
 */
function earliestInPlay(list: RenderableHitObject[], from: number): number {
  let earliest = from;
  while (earliest < list.length && list[earliest].gone) earliest++;
  return earliest;
}

/** The room a pool is given for a window of `widest` ordinals: a quarter more, for a resize. */
function roomFor(widest: number): number {
  return Math.max(8, widest + Math.max(4, widest >> 2));
}

// The reactive input VsrgPlayerCanvas.svelte pushes into update() on every relevant change via its
// own $effect.
export interface VsrgPlayerRendererState {
  isPlaying: boolean;
  scrollSpeed: number;
  // QUIRK: accepted for prop-shape parity but never read anywhere in this class's body - a
  // genuine dead field, preserved as dead rather than wired up to something.
  keyboardLayout: VsrgKeyboardLayout;
  /**
   * How much earlier than they arrive presses are taken to have been made, in ms (the Timing offset
   * setting): positive for a person judged late when they press on time. It moves the JUDGING
   * only - what is drawn stays on the run's clock - and every judging read goes through judgeTime().
   */
  inputOffset: number;
}

export interface VsrgPlayerRendererCallbacks {
  /**
   * Where the run is, in ms, as it is heard (VsrgRunAudio, ADR-0026): what each frame draws at and
   * each press is judged against. The frame loop only decides when to look. A frame passes its own
   * time (on the performance.now() timeline), so that where it draws does not move with how late in
   * the frame it ran; a press passes nothing and is read at the press.
   */
  runPositionMs: (frameTimeMs?: number) => number;
  onSizeChange: (sizes: VsrgPlayerCanvasSizes) => void;
  onTick: (timestamp: number) => void;
  playHitObject: (hitObject: VsrgHitObject, instrumentIndex: number) => void;
  /** A press hit no note: none waiting in its lane was in reach. */
  onEmptyPress: () => void;
  /** A miss ended a combo of COMBO_BREAK_MIN or more. */
  onComboBreak: () => void;
  onTimestampChange: (timestamp: number) => void;
}

export class VsrgPlayerRenderer {
  private app: Application | null = null;
  private cache: VsrgPlayerCache | null = null;
  private themeDispose: (() => void) | null = null;
  private currentSongDispose: (() => void) | null = null;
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

  // Persistent scene container, created once per renderer instance and added to the stage once in
  // init(). It scrolls with the run; what it holds is the layers below, painted from their pools.
  // It is its own RENDER GROUP (init(), makeScrollingRenderGroup): a frame of a run moves it and
  // nothing else that a note is drawn with, and its sprites sit at the same place in its space
  // from frame to frame, so the move is a uniform on the GPU rather than every sprite's vertices
  // computed and uploaded again.
  private readonly hitObjectsContainer = new Container();
  /**
   * The hit objects' LAYERS, one per pool, added to hitObjectsContainer once in init(): that
   * addChild order is the z-order - lines, trails, end caps, start caps, taps.
   *
   * A pool per kind means the kind of sprite decides what is on top first, and the object's place
   * among the run's notes (in order of time, see runNotes) only second; drawing each object whole
   * in turn would put every part of a later object over an earlier one. The chord lines go under
   * everything either way. Where parts of two objects in one lane meet - one ending close to where
   * the next begins - the later object is on top when its part is of the same kind or a later one
   * in that order: a later hold's start cap covers an earlier hold's end cap (why end caps go under
   * start caps), and a later tap covers an earlier hold's end cap. When its part is of an earlier
   * kind, the earlier object's part is on top: a later hold's trail goes under an earlier hold's
   * end cap, and a later hold's start cap under an earlier tap it reaches.
   *
   * Within a pool, later is on top because a note's ORDINAL in its pool (RenderableHitObject's
   * `ordinal`, `lineOrdinal`) is its place in time among the notes of that kind, and a pool draws
   * in ordinal order (OrdinalSlots).
   */
  private readonly lineLayer = new Container();
  private readonly trailLayer = new Container();
  private readonly endCapLayer = new Container();
  private readonly startCapLayer = new Container();
  private readonly tapLayer = new Container();
  /**
   * Except in sparse windows (see widestWindow), each note keeps its sprites throughout play. A
   * frame in which no note comes, goes or changes writes nothing pixi has to act on, and one in
   * which a note comes or goes touches that note's sprites alone (OrdinalSlots). A tap hit or
   * missed, and a chord line whose chord has been hit down to one lane, are parked and nothing
   * else moves. The room each pool is given is how wide its window gets in the song picked
   * (reservePools).
   *
   * Their onCreate sets only what is the same for every occupant; drawHitObjects writes the rest on
   * every paint.
   */
  private readonly lineSlots = new OrdinalSlots(this.lineLayer, 8, spriteKind());
  private readonly trailSlots = new OrdinalSlots(
    this.trailLayer,
    8,
    spriteKind((sprite) => {
      sprite.anchor = PIXI_CENTER_X_END_Y;
    })
  );
  private readonly endCapSlots = new OrdinalSlots(
    this.endCapLayer,
    8,
    spriteKind((sprite) => {
      sprite.anchor = PIXI_CENTER_X_END_Y;
    })
  );
  private readonly startCapSlots = new OrdinalSlots(
    this.startCapLayer,
    8,
    spriteKind((sprite) => {
      // a hold's start cap is a diamond: the end cap's rounded square, turned
      sprite.anchor = 0.5;
      sprite.angle = 45;
    })
  );
  private readonly tapSlots = new OrdinalSlots(
    this.tapLayer,
    8,
    spriteKind((sprite) => {
      sprite.anchor = PIXI_CENTER_X_END_Y;
    })
  );
  // THE FIELD THE NOTES FALL THROUGH: the lines between the lanes and each lane's target ring,
  // under the notes. It changes only with the sizes, the theme and the song's key count, so it is
  // redrawn by generateCache() (which every one of those passes through), never per frame.
  private readonly fieldContainer = new Container();

  private state: VsrgPlayerRendererState;

  // ---- private fields, not pushed reactively via update() (see this class's own header note) ----
  private song: VsrgSong = new VsrgSong('');
  private timestamp = 0;
  // Overall hit tolerance: how far off a press may be and still register against a note, how
  // late a hold may be released, and how long a note survives before being scored a miss.
  // Kept in step with the song's WIDEST judgment window by generateAccuracyBounds(), because a
  // press that registers but falls outside every window has no rating to be given. It used to
  // be a fixed 150ms, which sat below the old `bad` window (168..186ms) at every difficulty —
  // so `bad` was truncated to 150 and difficulty had no effect at all on the outermost window.
  private accuracy = 150;
  private sizes: VsrgPlayerCanvasSizes = { ...defaultVsrgPlayerSizes };
  private colors: VsrgPlayerCanvasColors = {
    background_plain: ['#000000', 0],
    background: ['#000000', 0],
    background_10: ['#000000', 0],
    secondary: ['#000000', 0],
    lineColor: ['#000000', 0],
    lineColor_10: ['#000000', 0],
    accent: ['#000000', 0],
  };
  /**
   * THE RUN'S NOTES, every one of them, built once when the song is picked (runNotes) and in order
   * of time. The notes in play are the window `notes[head]` up to but not including `notes[tail]`,
   * less those inside it that have `gone`: a frame moves `tail` past the notes that have come into
   * view and `head` past the leading notes that have gone, and builds no list of its own. A run
   * can draw at the display's rate, and an array, closure or object made per frame is garbage
   * whose collection pauses land in the middle of the run.
   *
   * A picked song is a clone of its own (vsrgPlayerStore.playSong), so these are new objects every
   * run, and a retry starts from notes nobody has judged.
   */
  private notes: RenderableHitObject[] = [];
  /** At most one held note per lane. No scan through expired notes to find the next bonus. */
  private readonly holdsByLane: (RenderableHitObject | undefined)[] = [];
  /** The first note that has not gone: every note before it has. */
  private head = 0;
  /** One past the last note to have come into view. */
  private tail = 0;
  /** The run's notes by the pools their sprites come from (runKinds), built with `notes`. */
  private kinds: RunKinds = { taps: [], holds: [], chorded: [] };
  /**
   * The window of each kind, as ordinals: how many of its notes have come into view (moved with
   * `tail`), and the first that has not gone (moved by drawHitObjects). Every note of the kind that
   * can be drawn lies between the two, which is the range its pools are opened with.
   */
  private readonly entered = { taps: 0, holds: 0, chorded: 0 };
  private readonly earliest = { taps: 0, holds: 0, chorded: 0 };
  // Expired notes anywhere in the window, including those behind a longer hold.
  private readonly expired = { holds: 0, chorded: 0 };
  private accuracyBounds: VsrgAccuracyBounds = [0, 0, 0, 0, 0];
  /** The play column's colour as CSS (vsrgPlayfield), which the canvas is cleared to. */
  private playfield = '#000000';

  constructor(
    private readonly container: HTMLElement,
    initialState: VsrgPlayerRendererState,
    private readonly callbacks: VsrgPlayerRendererCallbacks
  ) {
    this.state = initialState;
    this.frameLoop = new FrameLoop(this.onFrame);
  }

  // Constructors cannot be async, so mounting collapses into this explicit async method;
  // VsrgPlayerCanvas.svelte's onMount awaits it before ever calling update().
  //
  // QUIRK (load-bearing - read before "fixing" the call order below): same reasoning as
  // VsrgComposerRenderer's own init() - the cache is generated for-real exactly once, after the
  // pixi Application exists. Do not add extra early cache-generating calls here: generateCache()'s
  // own `if (!app) return` guard makes an early call harmless, but a redundant later call would
  // regenerate and discard the just-generated cache.
  async init(): Promise<void> {
    this.themeDispose = subscribeTheme(this.handleThemeChange);
    vsrgPlayerStore.addKeyboardListener({
      callback: this.handleKeyboard,
      id: 'vsrg-player-canvas',
    });
    this.currentSongDispose = subscribeCurrentVsrgSong(this.onSongPick);
    window.addEventListener('resize', this.calculateSizes);
    this.calculateSizes();

    this.app = await this.createApplication(PIXI_RENDERER_PREFERENCE);
    this.container.appendChild(this.app.canvas);
    this.observeContext(this.app.canvas);
    makeScrollingRenderGroup(this.hitObjectsContainer);
    this.app.stage.addChild(this.fieldContainer);
    this.app.stage.addChild(this.hitObjectsContainer);
    this.hitObjectsContainer.addChild(
      this.lineLayer,
      this.trailLayer,
      this.endCapLayer,
      this.startCapLayer,
      this.tapLayer
    );

    // Started only while a run plays - see update(). A frame of a run that is not playing ticks
    // nothing, so this stops the loop waking the main thread on an idle page.
    if (this.state.isPlaying) this.frameLoop.start();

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
      // OPAQUE, in the play column's own colour (vsrgPlayfield): the wrapper under the canvas is
      // that colour too, so the picture is the one a transparent canvas over it showed, and an
      // opaque canvas is one the browser composites without blending it with what is under it.
      // pixi asks for a WebGL context without alpha when the background is opaque at init, so it
      // has to be opaque here, not only once the theme is set (generateCache follows the theme).
      background: this.playfield,
      backgroundAlpha: 1,
      autoDensity: false,
      antialias: true,
      // ON DEMAND, as in VsrgComposerRenderer. pixi's TickerPlugin defaults this to true and puts
      // `app.render` on a ticker, which re-rendered this full-size antialiased canvas on every
      // display frame for as long as the page was open, with or without a song. Every change to
      // the scene ends in draw(), which asks for a frame that renders once: a run's frame, a song
      // picked or stopped, and a rebuilt texture cache (size, theme, context restored or replaced).
      // A future path that changes the scene without reaching draw() will not show until something
      // else draws.
      autoStart: false,
      resolution: pixiResolution(),
      // A run is a game drawn at the display's rate for minutes on end: on a device with two GPUs
      // this asks for the faster one. A hint only, and only here: the VSRG Composer's canvas is an
      // editor that draws on demand most of the time it is open.
      powerPreference: 'high-performance',
      // NO POINTER EVENTS. Nothing on this canvas is interactive: a run is played on the keyboard
      // and on VsrgPlayerKeyboard's DOM keys above the canvas. pixi's event system still listened
      // on it and on the document, and hit tested the whole scene on every pointer move anywhere on
      // the page; with every feature off each of its listeners returns at once. They stay
      // attached, and that is deliberate: with pointer events, pixi prevents no default on this
      // canvas (only on mouse and touch events it made pointer data of itself), and the
      // `touch-action: none` it sets on the canvas, which keeps a finger on an exposed part of the
      // column from panning or zooming the page, is set whatever the features are. A CSS
      // `pointer-events: none` would have sent those touches to the wrapper instead, without it.
      // `eventMode` is not passed: pixi keeps its default for every Application of the page.
      eventFeatures: { move: false, globalMove: false, click: false, wheel: false },
    });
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
        this.calculateSizes();
      },
      onRecoveryTimeout: () => {
        void this.replaceUnrestoredRenderer();
      },
    });
  }

  /** Preserve playback state, try one fresh WebGL context, then use Canvas if that also fails. */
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
    oldApp.stage.removeChild(this.fieldContainer);
    oldApp.stage.removeChild(this.hitObjectsContainer);
    this.cache?.destroy();
    this.cache = null;
    // the pooled sprites hold textures of the cache just destroyed; calculateSizes() below
    // repaints them from a new one
    this.dropPools();

    this.app = replacement;
    // off every stage here: its group is made afresh, so the new renderer builds what it draws
    renewRenderGroup(this.hitObjectsContainer);
    replacement.stage.addChild(this.fieldContainer);
    replacement.stage.addChild(this.hitObjectsContainer);
    if (oldApp.canvas.parentNode) oldApp.canvas.replaceWith(replacement.canvas);
    else this.container.appendChild(replacement.canvas);
    if (preference === 'webgl') this.observeContext(replacement.canvas);
    oldApp.destroy(true, false);

    this.contextLost = false;
    this.replacingLostRenderer = false;
    this.calculateSizes();
  }

  private onSongPick = ({ type, song }: VsrgPlayerSong) => {
    vsrgPlayerStore.resetScore();
    const { scrollSpeed } = this.state;
    if (type === 'play' && song) {
      this.song = song;
      this.timestamp = vsrgRunStartMs(scrollSpeed);
      this.setNotes(runNotes(song));
      this.calculateSizes();
      this.generateAccuracyBounds();
      this.reservePools();
      this.callbacks.onTimestampChange(this.timestamp);
    }
    if (type === 'stop') {
      this.song = new VsrgSong('');
      this.timestamp = 0;
      this.setNotes([]);
      this.callbacks.onTimestampChange(this.timestamp);
      this.draw();
    }
  };

  /** A run's notes, with nothing yet in view: the window and the windows of each kind at 0. */
  private setNotes(notes: RenderableHitObject[]): void {
    this.notes = notes;
    this.holdsByLane.length = 0;
    this.kinds = runKinds(notes);
    this.head = 0;
    this.tail = 0;
    const { entered, earliest } = this;
    entered.taps = entered.holds = entered.chorded = 0;
    earliest.taps = earliest.holds = earliest.chorded = 0;
    this.expired.holds = this.expired.chorded = 0;
  }

  /**
   * Gives each pool room for the widest window of its kind in the song just picked, at the scroll
   * speed, column height, judging window and timing offset it is picked with, so that no pool grows
   * while the song plays unless one of those changes while it does (a resize). The pools were
   * dropped by the cache rebuilt with the song (calculateSizes), so this hands out nothing.
   */
  private reservePools(): void {
    const { scrollSpeed, inputOffset } = this.state;
    const reach = scrollSpeed + this.sizes.height;
    const linger = this.accuracy + (Number.isFinite(inputOffset) ? inputOffset : 0);
    const { taps, holds, chorded } = this.kinds;
    this.tapSlots.reserve(roomFor(widestWindow(taps, reach, linger)));
    const holdRoom = roomFor(widestWindow(holds, reach, linger));
    this.trailSlots.reserve(holdRoom);
    this.endCapSlots.reserve(holdRoom);
    this.startCapSlots.reserve(holdRoom);
    this.lineSlots.reserve(roomFor(widestWindow(chorded, reach, linger)));
  }

  // this.app?.destroy() below is REQUIRED: nothing else owns the pixi Application's lifecycle in
  // this synchronous class. Skipping it would leak a WebGL context/canvas on every unmount.
  destroy(): void {
    this.destroyed = true;
    this.contextRecoveryDispose?.();
    this.contextRecoveryDispose = null;
    // before the Application goes: a frame still pending would otherwise run against nothing
    this.frameLoop.destroy();
    // QUIRK: resets the shared vsrgPlayerStore's keyboard layout to the 4-key mapping
    // UNCONDITIONALLY, regardless of whether a 4-key or 6-key layout was active. Flagged, not fixed.
    vsrgPlayerStore.setLayout(keyBinds.getVsrgKeybinds(4));
    vsrgPlayerStore.removeKeyboardListener({ id: 'vsrg-player-canvas' });
    this.currentSongDispose?.();
    this.themeDispose?.();
    window.removeEventListener('resize', this.calculateSizes);
    this.cache?.destroy();
    this.dropPools();
    this.app?.destroy(true, { children: true });
    this.app = null;
  }

  // QUIRK: mutates rho.status directly below and never calls draw() itself, so a key-press
  // shows on the next frame of the run, whose validateHitObjects call ends in draw(). That frame
  // runs before the page next paints, so drawing here would show it no sooner: the loop runs
  // every frame while a press can be judged (a paused run judges nothing).
  private handleKeyboard = (key: KeyboardKey, type: VsrgKeyboardPressType) => {
    // A PAUSED RUN JUDGES NOTHING. The run's clock stands still while it is paused, so a
    // press would be judged against the frozen moment: a note sitting on its ring would score
    // Amazing with the run stopped. A key let go during the pause leaves a hold that was held as
    // it stood: pressing again after the countdown takes it up, and letting go at its end scores it.
    const held = this.holdsByLane[key.index];
    if (!this.state.isPlaying && !held) return;
    const { notes, head, tail, accuracy } = this;
    // The run's clock at the press itself, not at the last frame drawn: a press is judged as
    // finely as the audio clock reads, however far apart the frames are, so it passes no frame time
    // and the clock is read at "now". Which notes are in play is still as the last frame left it: a
    // press does not move the window.
    const timestamp = this.judgeTime(this.callbacks.runPositionMs());
    // The clock freezes at the actual pause, which can fall between display frames.
    if (!this.state.isPlaying && held && type === 'up') held.suspendedAt ??= timestamp;
    if (held && held.suspendedAt !== null && type === 'down') {
      held.nextHoldScoreAt += Math.max(0, timestamp - held.suspendedAt);
      held.suspendedAt = null;
    }
    if (!this.state.isPlaying) return;
    this.judgeThrough(timestamp, key);
    // which note it is for: see pressTarget.ts
    if (type === 'down') {
      const rho = pressTarget(notes, head, tail, key.index, timestamp, accuracy);
      if (rho === 'taken') return;
      if (rho === 'empty') {
        this.callbacks.onEmptyPress();
        return;
      }
      rho.status = rho.hitObject.isHeld ? HitObjectStatus.Pressed : HitObjectStatus.Hit;
      if (rho.hitObject.isHeld) {
        rho.nextHoldScoreAt = timestamp;
        this.holdsByLane[key.index] = rho;
      }
      this.callbacks.playHitObject(rho.hitObject, rho.instrumentIndex);
      vsrgPlayerStore.incrementScore(
        this.getHitRating(rho.hitObject, timestamp),
        timestamp - rho.hitObject.timestamp
      );
    }
    if (type === 'up') {
      const rho = releaseTarget(notes, head, tail, key.index);
      if (!rho) return;
      this.holdsByLane[key.index] = undefined;
      if (
        isNumberCloseTo(rho.hitObject.timestamp + rho.hitObject.holdDuration, timestamp, accuracy)
      ) {
        rho.status = HitObjectStatus.Hit;
      } else {
        rho.status = HitObjectStatus.Missed;
        this.miss();
      }
    }
  };

  /**
   * A hold earns its first bonus as soon as it has been held for a positive time, then
   * one for each further 300 ms interval started before release. Advance from the press,
   * carrying any fraction of an interval across frames. A late frame can span several.
   */
  private scoreHoldsUntil(judged: number): void {
    // A hold left down too long breaks the combo. Process that deadline in order
    // with the other lanes' bonuses, even after a gap of several frames.
    while (true) {
      let next: RenderableHitObject | undefined;
      let earliest = judged;
      let missed = false;
      for (let lane = 0; lane < this.holdsByLane.length; lane++) {
        const note = this.holdsByLane[lane];
        if (!note || note.suspendedAt !== null) continue;
        const { timestamp, holdDuration } = note.hitObject;
        const deadline = timestamp + holdDuration + this.accuracy;
        const due = Math.min(deadline, note.nextHoldScoreAt);
        if (due < earliest) {
          next = note;
          earliest = due;
          missed = due === deadline;
        }
      }
      if (!next) return;
      if (missed) {
        next.status = HitObjectStatus.Missed;
        this.holdsByLane[next.hitObject.index] = undefined;
        this.miss();
      } else {
        next.nextHoldScoreAt += HOLD_SCORE_INTERVAL_MS;
        vsrgPlayerStore.incrementScore('perfect');
      }
    }
  }

  /**
   * Settle the combo up to a frame or input. Idle notes' miss deadlines are in chart order,
   * so pay all earlier hold bonuses before each miss. Only a frame moves the visible window.
   */
  private judgeThrough(judged: number, input?: KeyboardKey): void {
    const cutoff = judged - this.accuracy;
    const keyboard = vsrgPlayerStore.keyboard;
    for (let i = this.head; i < this.tail; i++) {
      const note = this.notes[i];
      if (note.gone) continue;
      const { timestamp, index, holdDuration, isHeld } = note.hitObject;
      if (timestamp >= cutoff) break;
      if (note.status === HitObjectStatus.Idle && timestamp < cutoff) {
        const key = keyboard[index];
        // The store flips the key before notifying us. Judge the time preceding that change.
        const wasUp = key && (key === input ? key.isPressed : !key.isPressed);
        if (wasUp) {
          this.scoreHoldsUntil(timestamp + this.accuracy);
          note.status = HitObjectStatus.Missed;
          this.miss();
        }
      }
      // The exact end of the release window is still a valid release.
      if (input || timestamp + holdDuration >= cutoff) continue;
      note.gone = true;
      if (note.suspendedAt !== null) this.holdsByLane[index] = undefined;
      if (isHeld) this.expired.holds++;
      if (note.lineOrdinal !== -1) this.expired.chorded++;
    }
    this.scoreHoldsUntil(judged);
  }

  /** Scores a miss, and says so when it ended a combo long enough to be sounded. */
  private miss(): void {
    const broken = vsrgPlayerStore.score.combo;
    vsrgPlayerStore.incrementScore('miss');
    if (broken >= COMBO_BREAK_MIN) this.callbacks.onComboBreak();
  }

  // Bound to the resize listener and called directly at mount/song-pick.
  private calculateSizes = () => {
    const el = this.container;
    const width = el.clientWidth;
    const keyWidth = width / this.song.keys;
    const hitObjectSize = keyWidth * 0.6;
    const sizes: VsrgPlayerCanvasSizes = {
      width,
      height: el.clientHeight,
      rawWidth: width,
      rawHeight: el.clientHeight,
      el: el.getBoundingClientRect(),
      keyWidth,
      hitObjectSize,
      scaling: el.clientHeight / this.state.scrollSpeed,
      verticalOffset: 15,
    };
    if (this.app && !this.contextLost && !this.replacingLostRenderer) {
      this.app.renderer.resize(sizes.width, sizes.height);
      this.app.canvas.style.width = `${sizes.width}px`;
      this.app.canvas.style.height = `${sizes.height}px`;
    }
    // QUIRK: fires unconditionally, even during the brief window before this.app exists (this
    // method runs at construction time, on window resize, and on song-pick alike) - unlike
    // generateCache() below, this call is not gated behind an `if (this.app)` check.
    this.callbacks.onSizeChange(sizes);
    this.sizes = sizes;
    this.generateCache();
  };

  private generateCache = () => {
    const app = this.app;
    if (!app || this.contextLost || this.replacingLostRenderer) return;
    // the theme's play column colour; a replaced renderer was created with the current one already
    app.renderer.background.color = this.playfield;
    const newCache = new VsrgPlayerCache({
      app,
      colors: this.colors,
      sizes: this.sizes,
      trackColors: this.song.tracks.map((track) => track.color),
    });
    const oldCache = this.cache;
    this.cache = newCache;
    // Every pooled sprite borrows a texture of the cache being replaced, so the pools go with it
    // now rather than at the delayed destroy below: the frame draw() asks for repaints them from
    // the new cache, and until it runs there is no sprite to point at a texture about to be
    // destroyed.
    this.dropPools();
    this.drawField();
    this.draw();
    // QUIRK: the previous cache's textures are destroyed only after a 500ms delay ("not sure
    // why pixi reuses textures from the old cache" - old's own TODO, preserved). Destroying
    // immediately caused visible issues; don't remove or shorten this delay without checking that.
    setTimeout(() => {
      oldCache?.destroy();
    }, 500);
  };

  private generateAccuracyBounds = () => {
    this.accuracyBounds = this.song.getAccuracyBounds();
    //the last bound is the `bad` window - the widest rating a press can still earn
    this.accuracy = this.accuracyBounds[this.accuracyBounds.length - 1];
  };

  private getHitRating = (hitObject: VsrgHitObject, timestamp: number): VsrgPlayerHitType => {
    const { accuracyBounds } = this;
    const diff = Math.abs(timestamp - hitObject.timestamp);
    if (diff < accuracyBounds[0]) return 'amazing';
    if (diff < accuracyBounds[1]) return 'perfect';
    if (diff < accuracyBounds[2]) return 'great';
    if (diff < accuracyBounds[3]) return 'good';
    if (diff < accuracyBounds[4]) return 'bad';
    return 'miss';
  };

  private handleThemeChange = (theme: Theme) => {
    const bgPlain = theme.get('primary');
    const bgLine = theme.getText('primary');
    const bgLine10 = bgLine.darken(0.5).desaturate(1);
    const bg = bgPlain.darken(0.15);
    const bg10 = bg.darken(0.1);
    const secondary = theme.get('secondary');
    const accent = theme.get('accent');
    this.colors = {
      background_plain: [bgPlain.hex(), bgPlain.rgb().rgbNumber()],
      background: [bg.hex(), bg.rgb().rgbNumber()],
      background_10: [bg10.hex(), bg10.rgb().rgbNumber()],
      secondary: [secondary.hex(), secondary.rgb().rgbNumber()],
      lineColor: [bgLine.hex(), bgLine.rgb().rgbNumber()],
      lineColor_10: [bgLine10.hex(), bgLine10.rgb().rgbNumber()],
      accent: [accent.hex(), accent.rgb().rgbNumber()],
    };
    this.playfield = vsrgPlayfield(theme).toString();
    this.generateCache();
  };

  /**
   * THE FRAME, and the only place this canvas renders (see `autoStart` in createApplication): a
   * playing run's tick, then one render if anything asked for one since the last. Like
   * validateHitObjects and drawHitObjects after it, it makes no object, array or closure: see
   * `notes`.
   */
  private onFrame = (frameTimeMs: number) => {
    this.inFrame = true;
    // `finally` so that a frame that throws does not leave every later draw() thinking a render is
    // about to happen
    try {
      if (this.state.isPlaying) this.handleTick(frameTimeMs);
      if (this.needsDraw) {
        this.needsDraw = false;
        this.render();
      }
    } finally {
      this.inFrame = false;
    }
  };

  // The playback tick, run by onFrame on every frame while the run plays.
  private handleTick(frameTimeMs: number): void {
    const scrollSpeed = this.state.scrollSpeed;
    // Read off the audio clock at the frame's own time, never added up from the frames' own steps:
    // a late frame draws where the sound is, not where the frames would have got to.
    const timestamp = this.callbacks.runPositionMs(frameTimeMs);
    // a note comes into view, and into play, once its timestamp is within the column's reach
    const horizon = timestamp + scrollSpeed + this.sizes.height;
    const notes = this.notes;
    const entered = this.entered;
    let tail = this.tail;
    while (tail < notes.length && notes[tail].hitObject.timestamp <= horizon) {
      const note = notes[tail];
      if (note.hitObject.isHeld) entered.holds++;
      else entered.taps++;
      if (note.lineOrdinal !== -1) entered.chorded++;
      tail++;
    }
    this.tail = tail;

    this.validateHitObjects(timestamp);
    this.callbacks.onTick(timestamp);
  }

  /** The run's clock as the judging reads it: moved by the Timing offset (see `inputOffset`). */
  private judgeTime(timestamp: number): number {
    return timestamp - this.state.inputOffset;
  }

  /** Settle the score, advance past retired notes and draw the new window. */
  private validateHitObjects = (timestamp: number) => {
    this.judgeThrough(this.judgeTime(timestamp));
    const { notes, tail } = this;
    let head = this.head;
    while (head < tail && notes[head].gone) head++;
    this.head = head;
    this.timestamp = timestamp;
    this.callbacks.onTimestampChange(timestamp);
    this.draw();
  };

  // The entry point VsrgPlayerCanvas.svelte's $effect calls on every reactive-prop change.
  // Svelte props are this class's only state channel: a value pushed at the renderer through a
  // store event fired one flush before the prop landed, so the renderer re-read the previous one.
  // Diffing here cannot get out of step; see VsrgComposerRenderer.update() for the same fix.
  update(state: VsrgPlayerRendererState): void {
    const previous = this.state;
    this.state = state;
    // The frame loop runs only while the run plays. A frame of a run that is not playing ticks
    // nothing, so the frames this stops were doing nothing; a paused run's frame stays on screen
    // as drawn.
    if (previous.isPlaying !== state.isPlaying) {
      if (state.isPlaying) this.frameLoop.start();
      else this.frameLoop.stop();
    }
  }

  /**
   * The lanes and their target rings. THE RING IS WHERE A NOTE IS AT THE MOMENT TO PRESS: a note's
   * bottom edge reaches `height - verticalOffset` exactly at its timestamp (drawHitObjects), so the
   * ring is the note's own circle drawn at that spot, and pressing when the note covers it is
   * pressing on time. Its radius and stroke sit inside the note texture's stroke (circle of radius
   * r - 5, stroke 5, in VsrgPlayerCache), so a note on time hides it entirely and an early or late
   * press shows a sliver of it. A hold's start cap is centred on the same spot.
   */
  private drawField(): void {
    for (const child of this.fieldContainer.removeChildren()) child.destroy({ children: true });
    if (!this.app || this.contextLost || this.replacingLostRenderer) return;
    const { height, keyWidth, hitObjectSize, verticalOffset } = this.sizes;
    if (keyWidth <= 0 || hitObjectSize <= 0) return;
    const keys = this.song.keys;
    const field = new Graphics();
    // half-pixel x so a 1px line covers one row of pixels instead of blurring across two
    for (let i = 1; i < keys; i++) {
      const x = Math.round(i * keyWidth) + 0.5;
      field.moveTo(x, 0).lineTo(x, height);
    }
    field.stroke({ width: 1, color: this.colors.lineColor_10[1], alpha: 0.4 });
    const radius = hitObjectSize / 2;
    const centerY = height - verticalOffset - radius;
    for (let i = 0; i < keys; i++) {
      field
        .circle(i * keyWidth + keyWidth / 2, centerY, radius - 5)
        .stroke({ width: 3, color: this.colors.secondary[1] });
    }
    this.fieldContainer.addChild(field);
  }

  /**
   * Asks for the scene to be drawn: it renders once, in the next frame (onFrame), however many
   * changes asked before that frame. While the run plays that frame comes anyway; otherwise a
   * single one is requested. A draw asked for inside a frame, before its render, is that render.
   *
   * WHAT A DEFERRED DRAW MUST NOT BREAK. Everything that changes the scene writes its own state at
   * once and leaves only the painting to the frame, so the frame paints from whatever is current
   * when it runs: the cache, the sizes, the notes. A rebuilt cache drops the pools at once
   * (generateCache), so until the frame repaints them no sprite points at a texture of the cache
   * being replaced, whenever that cache's delayed destroy lands. The context guards are read in
   * render(), when the draw actually happens. A frame asked for while the page is hidden waits for
   * the page to be shown (FrameLoop), and destroy() cancels a frame still pending.
   */
  private draw(): void {
    this.needsDraw = true;
    if (!this.inFrame) this.frameLoop.requestFrame();
  }

  /**
   * Paints the scene and renders it, once per frame at most (onFrame). Nothing is constructed or
   * destroyed here but a pool's ring, made whole at its first use and when it grows.
   */
  private render(): void {
    if (!this.app || this.contextLost || this.replacingLostRenderer) return;
    const hasCache = this.cache !== null;
    this.hitObjectsContainer.visible = hasCache;
    if (hasCache) {
      this.drawHitObjects();
    } else {
      // dropped rather than cleared out of hitObjectsContainer: its children are the layers, which
      // outlive every cache
      this.dropPools();
    }
    this.app.render();
  }

  /** Destroy every pool outright. Used when the textures they hold stop existing. */
  private dropPools(): void {
    this.lineSlots.destroy();
    this.trailSlots.destroy();
    this.endCapSlots.destroy();
    this.startCapSlots.destroy();
    this.tapSlots.destroy();
  }

  private drawHitObjects(): void {
    const cache = this.cache;
    if (!cache) return;
    const sizes = this.sizes;
    const scale = sizes.scaling;
    const offset = sizes.verticalOffset;
    const halfWidth = sizes.hitObjectSize / 2;
    const timestamp = this.timestamp;
    const notes = this.notes;
    const tail = this.tail;
    const { kinds, entered, earliest } = this;

    this.hitObjectsContainer.x = 0;
    this.hitObjectsContainer.y = timestamp * scale + sizes.height - offset;

    earliest.taps = earliestInPlay(kinds.taps, earliest.taps);
    earliest.holds = earliestInPlay(kinds.holds, earliest.holds);
    earliest.chorded = earliestInPlay(kinds.chorded, earliest.chorded);
    // When the gaps alone would grow a ring, number its live notes in paint order.
    // The three parts of each hold always use the same ordinal. Taps expire in order.
    const compactLines = entered.chorded - earliest.chorded > this.lineSlots.size;
    const compactHolds = entered.holds - earliest.holds > this.trailSlots.size;
    const firstHold = compactHolds ? 0 : earliest.holds;
    const lastHold = entered.holds - 1 - (compactHolds ? this.expired.holds : 0);
    let holdIndex = 0;
    let lineIndex = 0;
    this.lineSlots.begin(
      compactLines ? 0 : earliest.chorded,
      entered.chorded - 1 - (compactLines ? this.expired.chorded : 0)
    );
    this.trailSlots.begin(firstHold, lastHold);
    this.endCapSlots.begin(firstHold, lastHold);
    this.startCapSlots.begin(firstHold, lastHold);
    this.tapSlots.begin(earliest.taps, entered.taps - 1);
    for (let i = this.head; i < tail; i++) {
      const renderableHitObject = notes[i];
      if (renderableHitObject.gone) continue;
      const hitObject = renderableHitObject.hitObject;
      const color = renderableHitObject.color;
      const status = renderableHitObject.status;
      if (
        (status === HitObjectStatus.Hit || status === HitObjectStatus.Missed) &&
        !hitObject.isHeld
      )
        continue;
      const x = hitObject.index * sizes.keyWidth + sizes.keyWidth / 2;
      const y = -(hitObject.timestamp * scale);

      // ITS CHORD'S LINE spans from the lowest to the highest lane among its own and those of the
      // notes in play at its timestamp that are neither hit nor missed, so one already hit or
      // missed still spans from its own lane to the rest of its chord. The chord's notes sit
      // together in `notes` (runNotes), so this reads a few neighbours rather than the window. A
      // span wider than its own lane needs another note in its chord, so the note has a
      // `lineOrdinal`.
      let min = hitObject.index;
      let max = hitObject.index;
      for (let j = renderableHitObject.chordStart; j < renderableHitObject.chordEnd; j++) {
        const member = notes[j];
        if (j >= tail || member.gone) continue;
        if (member.status === HitObjectStatus.Hit || member.status === HitObjectStatus.Missed)
          continue;
        const lane = member.hitObject.index;
        if (lane < min) min = lane;
        if (lane > max) max = lane;
      }
      if (min !== max) {
        const line = this.lineSlots.show(
          compactLines ? lineIndex++ : renderableHitObject.lineOrdinal
        );
        line.texture = cache.getLinesCache(color);
        line.x = min * sizes.keyWidth + sizes.keyWidth / 2;
        line.y = y - halfWidth;
        line.width = (max - min) * sizes.keyWidth;
      }

      if (hitObject.isHeld) {
        const ordinal = compactHolds ? holdIndex++ : renderableHitObject.ordinal;
        const trail = this.trailSlots.show(ordinal);
        trail.texture = cache.getHeldTrailCache(color);
        trail.width = cache.textures.sizes.trail;
        trail.height = hitObject.holdDuration * scale;
        trail.x = x;
        trail.y = y - halfWidth;

        const startCap = this.startCapSlots.show(ordinal);
        startCap.texture = cache.getHeldHitObjectCache(color);
        startCap.x = x;
        startCap.y = y - halfWidth;

        const endCap = this.endCapSlots.show(ordinal);
        endCap.texture = cache.getHeldHitObjectCache(color);
        endCap.x = x;
        endCap.y = y - hitObject.holdDuration * scale;
      } else {
        const tap = this.tapSlots.show(renderableHitObject.ordinal);
        tap.texture = cache.getHitObjectCache(color);
        tap.x = x;
        tap.y = y;
      }
    }
    this.lineSlots.end();
    this.trailSlots.end();
    this.endCapSlots.end();
    this.startCapSlots.end();
    this.tapSlots.end();
  }
}
