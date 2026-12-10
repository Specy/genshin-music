// This renderer owns the vsrg player canvas - one pixi Application with a single scrolling
// container of hit-object sprites (tap vs. held, plus the connecting "line" sprite between
// simultaneous notes on different keys), painted from sprite pools. The canvas renders only from
// draw(), and its frame loop runs only while a run plays.
//
// Unlike VsrgComposerRenderer (which is pushed props reactively via update() for everything it
// tracks), this renderer owns song/timestamp/accuracy/sizes/colors/cache/renderableHitObjects/
// accuracyBounds as its own private fields, subscribing directly to subscribeCurrentVsrgSong
// itself. Only isPlaying/scrollSpeed/keyboardLayout/maxFps are pushed reactively via update() (see
// VsrgPlayerRendererState below); the callbacks are wired once at construction instead and never
// change identity afterward.
import { Application, Container, Graphics, type RendererPreference } from 'pixi.js';
import { PIXI_RENDERER_PREFERENCE } from '$cmp/pixiRendererPreference';
import { observeWebGLContext, pixiResolution } from '$cmp/pixiContextRecovery';
import { SpriteSlots } from '$cmp/pixiSpriteSlots';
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
import { ThrottledEventLoop } from '$core/ThrottledEventLoop';
import { isNumberCloseTo } from '$core/utils/Utilities';
import { DEFAULT_DOM_RECT, PIXI_CENTER_X_END_Y } from '$core/legacyConfig';
import { VsrgSong } from '$core/Songs/VsrgSong.svelte';
import type { VsrgAccuracyBounds, VsrgHitObject } from '$core/Songs/VsrgSong.svelte';
import type { VsrgKeyboardLayout } from './VsrgPlayerKeyboard.svelte';
import { VsrgPlayerCache } from './VsrgPlayerCache';
import { vsrgRunStartMs } from './runStart';
import { COMBO_BREAK_MIN } from '$lib/audio/VsrgEffectSounds';
import { HitObjectStatus, pressTarget, releaseTarget } from './pressTarget';

export type VsrgPlayerCanvasColors = {
  background_plain: [string, number];
  background_layer_10: [string, number];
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

export class RenderableHitObject {
  hitObject: VsrgHitObject;
  color: string = '#FFFFFF';
  status = HitObjectStatus.Idle;
  instrumentIndex: number = 0;
  // will be used to give score only every N ms
  heldScoreTimeout = 0;

  constructor(hitObject: VsrgHitObject) {
    this.hitObject = hitObject;
  }
}

// The reactive input VsrgPlayerCanvas.svelte pushes into update() on every relevant change via its
// own $effect.
export interface VsrgPlayerRendererState {
  isPlaying: boolean;
  scrollSpeed: number;
  // QUIRK: accepted for prop-shape parity but never read anywhere in this class's body - a
  // genuine dead field, preserved as dead rather than wired up to something.
  keyboardLayout: VsrgKeyboardLayout;
  maxFps: number;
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
   * each press is judged against. The frame loop only decides when to look.
   */
  runPositionMs: () => number;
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
  private throttledEventLoop: ThrottledEventLoop;

  // Persistent scene container, created once per renderer instance and added to the stage once in
  // init(). It scrolls with the run; what it holds is the layers below, painted from their pools.
  private readonly hitObjectsContainer = new Container();
  /**
   * The hit objects' LAYERS, one per pool, added to hitObjectsContainer once in init(): that
   * addChild order is the z-order - lines, trails, end caps, start caps, taps.
   *
   * A pool per kind means the kind of sprite decides what is on top first, and the object's place
   * in renderableHitObjects only second; drawing each object whole in turn would put every part of
   * a later object over an earlier one. The chord lines go under everything either way. Where parts
   * of two objects in one lane meet - one ending close to where the next begins - the later object
   * is on top when its part is of the same kind or a later one in that order: a later hold's start
   * cap covers an earlier hold's end cap (why end caps go under start caps), and a later tap
   * covers an earlier hold's end cap. When its part is of an earlier kind, the earlier object's
   * part is on top: a later hold's trail goes under an earlier hold's end cap, and a later hold's
   * start cap under an earlier tap it reaches.
   */
  private readonly lineLayer = new Container();
  private readonly trailLayer = new Container();
  private readonly endCapLayer = new Container();
  private readonly startCapLayer = new Container();
  private readonly tapLayer = new Container();
  // onCreate sets only what is the same for every occupant; drawHitObjects writes the rest on
  // every paint (see SpriteSlots).
  private readonly lineSlots = new SpriteSlots(this.lineLayer);
  private readonly trailSlots = new SpriteSlots(this.trailLayer, (sprite) => {
    sprite.anchor = PIXI_CENTER_X_END_Y;
  });
  private readonly endCapSlots = new SpriteSlots(this.endCapLayer, (sprite) => {
    sprite.anchor = PIXI_CENTER_X_END_Y;
  });
  private readonly startCapSlots = new SpriteSlots(this.startCapLayer, (sprite) => {
    // a hold's start cap is a diamond: the end cap's rounded square, turned
    sprite.anchor = 0.5;
    sprite.angle = 45;
  });
  private readonly tapSlots = new SpriteSlots(this.tapLayer, (sprite) => {
    sprite.anchor = PIXI_CENTER_X_END_Y;
  });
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
    background_layer_10: ['#000000', 0],
    background: ['#000000', 0],
    background_10: ['#000000', 0],
    secondary: ['#000000', 0],
    lineColor: ['#000000', 0],
    lineColor_10: ['#000000', 0],
    accent: ['#000000', 0],
  };
  private renderableHitObjects: RenderableHitObject[] = [];
  private accuracyBounds: VsrgAccuracyBounds = [0, 0, 0, 0, 0];

  constructor(
    private readonly container: HTMLElement,
    initialState: VsrgPlayerRendererState,
    private readonly callbacks: VsrgPlayerRendererCallbacks
  ) {
    this.state = initialState;
    // Read directly from initialState here, unlike VsrgComposerRenderer's hardcoded-48
    // placeholder - this class's constructor has the real maxFps available immediately.
    this.throttledEventLoop = new ThrottledEventLoop(() => {}, initialState.maxFps);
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
    this.app.stage.addChild(this.fieldContainer);
    this.app.stage.addChild(this.hitObjectsContainer);
    this.hitObjectsContainer.addChild(
      this.lineLayer,
      this.trailLayer,
      this.endCapLayer,
      this.startCapLayer,
      this.tapLayer
    );

    this.throttledEventLoop.setCallback(this.handleTick);
    this.throttledEventLoop.changeMaxFps(this.state.maxFps);
    // Started only while a run plays - see update(). handleTick returns at once otherwise, so this
    // changes nothing on screen and stops the loop waking the main thread on an idle page.
    if (this.state.isPlaying) this.throttledEventLoop.start();

    // Re-run now that the Application genuinely exists (the earlier call above ran before it
    // did) - this is the real calculateSizes()/generateCache() pass; it also paints the first frame.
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
      backgroundAlpha: 0,
      autoDensity: false,
      antialias: true,
      // ON DEMAND, as in VsrgComposerRenderer. pixi's TickerPlugin defaults this to true and puts
      // `app.render` on a ticker, which re-rendered this full-size antialiased canvas on every
      // display frame for as long as the page was open, with or without a song. Every change to
      // the scene ends in draw(), which renders once: a run's frame, a song picked or stopped, and
      // a rebuilt texture cache (size, theme, context restored or replaced). A future path that
      // changes the scene without reaching draw() will not show until something else draws.
      autoStart: false,
      resolution: pixiResolution(),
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
      this.renderableHitObjects = [];
      song.startPlayback(0);
      this.calculateSizes();
      this.generateAccuracyBounds();
      this.callbacks.onTimestampChange(this.timestamp);
    }
    if (type === 'stop') {
      this.song = new VsrgSong('');
      this.timestamp = 0;
      this.renderableHitObjects = [];
      this.callbacks.onTimestampChange(this.timestamp);
      this.draw();
    }
  };

  // this.app?.destroy() below is REQUIRED: nothing else owns the pixi Application's lifecycle in
  // this synchronous class. Skipping it would leak a WebGL context/canvas on every unmount.
  destroy(): void {
    this.destroyed = true;
    this.contextRecoveryDispose?.();
    this.contextRecoveryDispose = null;
    this.throttledEventLoop.stop();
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
  // never repaints immediately on keydown/keyup - it only becomes visible on the next
  // ThrottledEventLoop tick (whose validateHitObjects call ends in a real draw()). Flagged, not
  // fixed - don't add a draw() call here for "responsiveness" without checking the timing.
  private handleKeyboard = (key: KeyboardKey, type: VsrgKeyboardPressType) => {
    // A PAUSED RUN JUDGES NOTHING. The run's clock stands still while it is paused, so a
    // press would be judged against the frozen moment: a note sitting on its ring would score
    // Amazing with the run stopped. A key let go during the pause leaves a hold that was held as
    // it stood: pressing again after the countdown takes it up, and letting go at its end scores it.
    if (!this.state.isPlaying) return;
    const { renderableHitObjects, accuracy } = this;
    // The run's clock at the press itself, not at the last frame drawn: a press is judged as
    // finely as the audio clock reads, however far apart the frames are.
    const timestamp = this.judgeTime(this.callbacks.runPositionMs());
    // which note it is for: see pressTarget.ts
    if (type === 'down') {
      const target = pressTarget(renderableHitObjects, key.index, timestamp, accuracy);
      if (target.kind === 'taken') return;
      if (target.kind === 'empty') {
        this.callbacks.onEmptyPress();
        return;
      }
      const rho = target.note;
      rho.status = rho.hitObject.isHeld ? HitObjectStatus.Pressed : HitObjectStatus.Hit;
      this.callbacks.playHitObject(rho.hitObject, rho.instrumentIndex);
      vsrgPlayerStore.incrementScore(
        this.getHitRating(rho.hitObject, timestamp),
        timestamp - rho.hitObject.timestamp
      );
    }
    if (type === 'up') {
      const rho = releaseTarget(renderableHitObjects, key.index);
      if (!rho) return;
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
    const newCache = new VsrgPlayerCache({
      app,
      colors: this.colors,
      sizes: this.sizes,
      trackColors: this.song.tracks.map((track) => track.color),
    });
    const oldCache = this.cache;
    this.cache = newCache;
    // Every pooled sprite borrows a texture of the cache being replaced, so the pools go with it
    // now rather than at the delayed destroy below: draw() repaints them from the new cache, and
    // no sprite is left pointing at a texture that is about to be destroyed.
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
    const bgLayer10 = theme.layer('background', 0.18, 0.06);
    const bg = bgPlain.darken(0.15);
    const bg10 = bg.darken(0.1);
    const secondary = theme.get('secondary');
    const accent = theme.get('accent');
    this.colors = {
      background_plain: [bgPlain.hex(), bgPlain.rgb().rgbNumber()],
      background_layer_10: [bgLayer10.hex(), bgLayer10.rgb().rgbNumber()],
      background: [bg.hex(), bg.rgb().rgbNumber()],
      background_10: [bg10.hex(), bg10.rgb().rgbNumber()],
      secondary: [secondary.hex(), secondary.rgb().rgbNumber()],
      lineColor: [bgLine.hex(), bgLine.rgb().rgbNumber()],
      lineColor_10: [bgLine10.hex(), bgLine10.rgb().rgbNumber()],
      accent: [accent.hex(), accent.rgb().rgbNumber()],
    };
    this.generateCache();
  };

  // The ThrottledEventLoop-driven playback tick.
  private handleTick = () => {
    const { isPlaying, scrollSpeed } = this.state;
    if (!isPlaying) return;
    // Read off the audio clock, never added up from the frames' own steps: a late frame draws
    // where the sound is, not where the frames would have got to.
    const timestamp = this.callbacks.runPositionMs();
    const tracks = this.song.tickPlayback(timestamp + scrollSpeed + this.sizes.height);
    const toAdd = tracks
      .map((track, i) => {
        return track.map((hitObject) => {
          const renderable = new RenderableHitObject(hitObject);
          renderable.instrumentIndex = i;
          renderable.color = this.song.tracks[i].color;
          return renderable;
        });
      })
      .flat();

    this.validateHitObjects(timestamp, this.renderableHitObjects.concat(toAdd), this.timestamp);
    this.callbacks.onTick(timestamp);
  };

  /** The run's clock as the judging reads it: moved by the Timing offset (see `inputOffset`). */
  private judgeTime(timestamp: number): number {
    return timestamp - this.state.inputOffset;
  }

  private validateHitObjects = (
    timestamp: number,
    renderableHitObjects: RenderableHitObject[],
    previousTimestamp: number
  ) => {
    const { accuracy } = this;
    // the misses, the holds and what is kept are judged on the judging clock, as the presses are:
    // with a positive offset a note is still pressable a little after it is drawn past its ring,
    // and it must not be called a miss (or dropped) before the press that would hit it can land
    const judged = this.judgeTime(timestamp);
    // hoisted once, and a PLAIN array: `vsrgPlayerStore.keyboard` is `$state.raw` so that the
    // per-hit-object `keyboard[index]` / `key.isPressed` reads in the loop below - which run on
    // every frame - are plain property reads rather than Proxy traps. Reading it here registers
    // nothing: this runs from a ThrottledEventLoop callback, not a reactive context.
    const keyboard = vsrgPlayerStore.keyboard;
    for (let i = 0; i < renderableHitObjects.length; i++) {
      const ro = renderableHitObjects[i];
      const key = keyboard[ro.hitObject.index];
      if (!key) continue;
      const isIdle = ro.status === HitObjectStatus.Idle;
      if (!key.isPressed && isIdle && ro.hitObject.timestamp < judged - accuracy) {
        ro.status = HitObjectStatus.Missed;
        this.miss();
        continue;
      }
      if (key.isPressed && ro.status === HitObjectStatus.Pressed) {
        const pressedTooLong =
          ro.hitObject.timestamp + ro.hitObject.holdDuration < judged - accuracy;
        ro.heldScoreTimeout -= timestamp - previousTimestamp;
        if (pressedTooLong) {
          ro.status = HitObjectStatus.Missed;
          this.miss();
        } else {
          if (ro.heldScoreTimeout <= 0) {
            ro.heldScoreTimeout = 300;
            vsrgPlayerStore.incrementScore('perfect');
          }
        }
        continue;
      }
    }
    const filtered = renderableHitObjects.filter(
      (r) => r.hitObject.timestamp + r.hitObject.holdDuration > judged - accuracy
    );
    this.timestamp = timestamp;
    this.renderableHitObjects = filtered;
    this.callbacks.onTimestampChange(timestamp);
    this.draw();
  };

  // The entry point VsrgPlayerCanvas.svelte's $effect calls on every reactive-prop change.
  // Svelte props are this class's only state channel. maxFps used to arrive through a
  // vsrgPlayerStore 'fpsChange' event, which the React original emitted from
  // `setState(..., callback)` - after the new props had landed - but this port emitted
  // synchronously, one flush before them, so it re-read the PREVIOUS maxFps. Diffing here
  // cannot get out of step; see VsrgComposerRenderer.update() for the same fix.
  update(state: VsrgPlayerRendererState): void {
    const previous = this.state;
    this.state = state;
    if (previous.maxFps !== state.maxFps) this.throttledEventLoop.changeMaxFps(state.maxFps);
    // The frame loop runs only while the run plays. handleTick returned at once on `!isPlaying`,
    // so the frames this stops were doing nothing; a paused run's frame stays on screen as drawn.
    if (previous.isPlaying !== state.isPlaying) {
      if (state.isPlaying) this.throttledEventLoop.start();
      else this.throttledEventLoop.stop();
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
   * The frame, and the only place this canvas renders (see `autoStart` in createApplication).
   * Nothing is constructed or destroyed here unless a pool has to grow.
   */
  private draw(): void {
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
    const renderableHitObjects = this.renderableHitObjects;

    this.hitObjectsContainer.x = 0;
    this.hitObjectsContainer.y = timestamp * scale + sizes.height - offset;

    // CHORDS: the lowest and highest lane of the objects at each timestamp that are neither hit nor
    // missed, gathered in one pass so that each object below looks its chord up instead of
    // scanning every other object. An object's own lane is folded in where it is read, so one
    // already hit or missed still spans from its own lane to the chord's.
    const chords = new Map<number, { min: number; max: number }>();
    for (const { hitObject, status } of renderableHitObjects) {
      if (status === HitObjectStatus.Hit || status === HitObjectStatus.Missed) continue;
      const chord = chords.get(hitObject.timestamp);
      if (chord === undefined) {
        chords.set(hitObject.timestamp, { min: hitObject.index, max: hitObject.index });
      } else {
        chord.min = Math.min(chord.min, hitObject.index);
        chord.max = Math.max(chord.max, hitObject.index);
      }
    }

    this.lineSlots.begin();
    this.trailSlots.begin();
    this.endCapSlots.begin();
    this.startCapSlots.begin();
    this.tapSlots.begin();
    for (const renderableHitObject of renderableHitObjects) {
      const { hitObject, color, status } = renderableHitObject;
      if (
        (status === HitObjectStatus.Hit || status === HitObjectStatus.Missed) &&
        !hitObject.isHeld
      )
        continue;
      const x = hitObject.index * sizes.keyWidth + sizes.keyWidth / 2;
      const y = -(hitObject.timestamp * scale);

      const chord = chords.get(hitObject.timestamp);
      const min = chord === undefined ? hitObject.index : Math.min(hitObject.index, chord.min);
      const max = chord === undefined ? hitObject.index : Math.max(hitObject.index, chord.max);
      if (min !== max) {
        const line = this.lineSlots.next(cache.getLinesCache(color));
        line.x = min * sizes.keyWidth + sizes.keyWidth / 2;
        line.y = y - halfWidth;
        line.width = (max - min) * sizes.keyWidth;
      }

      if (hitObject.isHeld) {
        const trail = this.trailSlots.next(cache.getHeldTrailCache(color));
        trail.width = cache.textures.sizes.trail;
        trail.height = hitObject.holdDuration * scale;
        trail.x = x;
        trail.y = y - halfWidth;

        const startCap = this.startCapSlots.next(cache.getHeldHitObjectCache(color));
        startCap.x = x;
        startCap.y = y - halfWidth;

        const endCap = this.endCapSlots.next(cache.getHeldHitObjectCache(color));
        endCap.x = x;
        endCap.y = y - hitObject.holdDuration * scale;
      } else {
        const tap = this.tapSlots.next(cache.getHitObjectCache(color));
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
