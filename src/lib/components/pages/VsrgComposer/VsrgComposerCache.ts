import Color from 'color';
import { Application, Graphics, Rectangle, Texture } from 'pixi.js';
import type { VsrgCanvasColors, VsrgCanvasSizes } from './VsrgComposerRenderer';
import { clamp } from '$core/utils/Utilities';
import { isMobile } from 'is-mobile';
import type { CanvasPaint } from './canvasOpacity';

/**
 * NO ZOOM STEP BAKES ANYTHING. A pinch sends a zoom step per frame, so the snap lines are baked
 * alone, without the snap interval they used to be boxed in (the renderer gives every snap sprite
 * one shared hit area that wide), and the hit objects, held trails and selection rings are baked at
 * the zoom the cache was made at (`bakeScale`) and each view is scaled to the size the functions
 * below give for the zoom it is drawn at. The renderer makes a new cache once the zoom has rested
 * (its rebake timer), so that a canvas at rest draws them at their own size, strokes included.
 */

/** How deep a baked snap line's box is along the time axis: the large line's visible half, 2 px. */
export const SNAP_LINE_BOX_PX = 2;

/**
 * How thick the play bar is drawn, along the time axis: on the lanes, over the time ruler and on
 * the top strip, one line through all three. Even, so that it is centred on the 2 px of a beat's
 * line it stands on.
 */
export const PLAY_BAR_WIDTH_PX = 4;
/**
 * How much of a snap line's stroke shows, along the time axis: a line is stroked on the edge of
 * its texture's frame, which cuts half of it away. A ruler tick is this thick too, so that it and
 * the line under it read as one line.
 */
export const SNAP_LINE_PX = 1;
export const BEAT_LINE_PX = 2;
/** The end-of-song cards' icon: its side, and how thick its bars are. */
export const TIME_BUTTON_ICON_PX = 28;
export const TIME_BUTTON_ICON_ARM_PX = 5;
/** How long a time ruler's tick is, across the time axis from the band's edge by the lanes. */
export const RULER_TICK_PX = 5;
/** A breakpoint's mark on the ruler: a triangle this wide along the time axis, pointing at the lanes. */
export const RULER_BREAKPOINT_PX = 9;

/** A tap hit object's (and a held one's caps') size at `scale` px per ms. */
export function hitObjectSize(keyHeight: number, scale: number, mobile: boolean): number {
  return clamp((keyHeight / 1.8) * scale, keyHeight / (mobile ? 2 : 3.5), 100);
}

/** A held trail's width across the time axis at `scale` px per ms. */
export function heldTrailSize(keyHeight: number, scale: number, mobile: boolean): number {
  return clamp((keyHeight / 2) * scale, keyHeight / (mobile ? 3 : 4), 100);
}

/** A selection ring's size at `scale` px per ms: larger than the hit object at every zoom. */
export function selectionRingSize(keyHeight: number, scale: number, mobile: boolean): number {
  return clamp((keyHeight / 1.5) * scale, keyHeight / (mobile ? 1.2 : 2), 150);
}

interface VsrgCacheProps {
  app: Application;
  colors: VsrgCanvasColors;
  sizes: VsrgCanvasSizes;
  trackColors: string[];
  /** How the canvas draws a colour (./canvasOpacity.ts): the palette in `colors` already is. */
  paint: CanvasPaint;
  isHorizontal: boolean;
  playbarOffset: number;
}

export type VsrgComposerCanvasCache = {
  snapPoints: {
    small: Texture | null;
    large: Texture | null;
    /** The line at time 0, where the chart starts: a beat's line in the full secondary colour. */
    first: Texture | null;
    empty: Texture | null;
  };
  buttons: {
    width: number;
    height: number;
    time: Texture | null;
    /** The cards' icons, TIME_BUTTON_ICON_PX square: a plus to add time, a minus to remove it. */
    plus: Texture | null;
    minus: Texture | null;
  };
  timeline: {
    currentTime: Texture | null;
    breakpoint: Texture | null;
    note: Texture | null;
    square: Texture | null;
    thumb: Texture | null;
  };
  /**
   * The time ruler's band, a tick for each kind of snap line (a tick continues the line under it:
   * its thickness and its colour), the play bar's stretch over the band, and a breakpoint's mark.
   */
  ruler: {
    band: Texture | null;
    tick: Texture | null;
    beatTick: Texture | null;
    firstTick: Texture | null;
    playBar: Texture | null;
    breakpoint: Texture | null;
  };
  /** The sizes the hit objects, trails and rings were baked at (see bakeScale). */
  sizes: {
    hitObject: number;
    trail: number;
    ring: number;
  };
  selectionRings: {
    [key: string]: Texture;
  };
  hitObjects: {
    [key: string]: Texture;
  };
  heldHitObjects: {
    [key: string]: Texture;
  };
  trails: {
    [key: string]: Texture;
  };
};

export class VsrgCanvasCache {
  textures: VsrgComposerCanvasCache;
  app: Application | null;
  playbarOffset: number;
  isMobile: boolean = false;
  colors: VsrgCanvasColors;
  sizes: VsrgCanvasSizes;
  trackColors: string[];
  isHorizontal: boolean;
  paint: CanvasPaint;

  /** The zoom (px per ms) the hit objects, trails and rings were baked at. */
  readonly bakeScale: number;

  constructor({
    app,
    colors,
    sizes,
    trackColors,
    paint,
    isHorizontal,
    playbarOffset,
  }: VsrgCacheProps) {
    this.bakeScale = sizes.scaling;
    this.textures = {
      hitObjects: {},
      heldHitObjects: {},
      selectionRings: {},
      trails: {},
      buttons: {
        width: 0,
        height: 0,
        time: null,
        plus: null,
        minus: null,
      },
      snapPoints: {
        small: null,
        large: null,
        first: null,
        empty: null,
      },
      timeline: {
        breakpoint: null,
        currentTime: null,
        note: null,
        square: null,
        thumb: null,
      },
      ruler: {
        band: null,
        tick: null,
        beatTick: null,
        firstTick: null,
        playBar: null,
        breakpoint: null,
      },
      sizes: {
        hitObject: 0,
        trail: 0,
        ring: 0,
      },
    };
    this.trackColors = trackColors;
    this.paint = paint;
    this.colors = colors;
    this.isHorizontal = isHorizontal;
    this.playbarOffset = playbarOffset;
    this.sizes = sizes;
    this.app = app;
    this.generate();
  }

  destroy = () => {
    this.textures.snapPoints.small?.destroy(true);
    this.textures.snapPoints.large?.destroy(true);
    this.textures.snapPoints.first?.destroy(true);
    this.textures.snapPoints.empty?.destroy(true);
    Object.values(this.textures.hitObjects).forEach((texture) => texture?.destroy(true));
    Object.values(this.textures.heldHitObjects).forEach((texture) => texture?.destroy(true));
    Object.values(this.textures.trails).forEach((texture) => texture?.destroy(true));
    Object.values(this.textures.selectionRings).forEach((texture) => texture?.destroy(true));
    Object.values(this.textures.timeline).forEach((texture) => texture?.destroy(true));
    Object.values(this.textures.ruler).forEach((texture) => texture?.destroy(true));
    this.textures.buttons.time?.destroy(true);
    this.textures.buttons.plus?.destroy(true);
    this.textures.buttons.minus?.destroy(true);
    this.app = null;
  };

  generate() {
    const { app } = this;
    if (!app) return;
    this.isMobile = isMobile();
    this.generateSnapPoints(app);
    this.generateTrackCache(app);
    this.generateTrails(app);
    this.generateSelectionRings(app);
    this.generateOthers(app);
    this.generateRuler(app);
  }

  getHitObjectCache(color: string) {
    return this.textures.hitObjects[color] || this.textures.hitObjects['#FF0000'];
  }

  getHeldTrailCache(color: string) {
    return this.textures.trails[color] || this.textures.trails['#FF0000'];
  }

  getHeldHitObjectCache(color: string) {
    return this.textures.heldHitObjects[color] || this.textures.heldHitObjects['#FF0000'];
  }

  getSelectionRingsCache(color: string) {
    return this.textures.selectionRings[color] || this.textures.selectionRings['#FF0000'];
  }

  generateOthers(app: Application) {
    const { sizes, colors, isHorizontal } = this;
    //timeline
    const square = new Graphics();
    square
      .rect(0, 0, this.sizes.width, this.sizes.timelineSize)
      .fill({ color: this.colors.background_plain[1] });
    square
      .moveTo(0, sizes.timelineSize)
      .lineTo(this.sizes.width, sizes.timelineSize)
      .stroke({ width: 3, color: this.colors.secondary[1], alpha: 1 });
    const squareTexture = app.renderer.generateTexture({
      target: square,
      resolution: 1,
      frame: new Rectangle(0, 0, this.sizes.width, this.sizes.timelineSize),
      textureSourceOptions: { scaleMode: 'linear' },
    });

    this.textures.timeline.square = squareTexture;
    // the end-of-song buttons stand in the lanes, which the time ruler's band is not part of
    const margin = isHorizontal ? sizes.lanesHeight / 16 : sizes.lanesWidth / 16;

    const thumbSize = clamp(sizes.timelineSize / 4, 8, 100);
    const thumb = new Graphics();

    // Top triangle group: two triangles sharing one fill
    thumb
      .moveTo(0, 0)
      .lineTo(thumbSize, 0)
      .lineTo(thumbSize / 2, thumbSize)
      .lineTo(0, 0);
    thumb
      .moveTo(0, 0)
      .lineTo(thumbSize, 0)
      .lineTo(thumbSize / 2, -thumbSize)
      .lineTo(0, 0);
    thumb.fill({ color: colors.accent[1] });

    // Vertical line through thumb, in BOTH orientations. It was briefly gated to horizontal mode
    // as a "stray stripe" cleanup, and the maintainer reversed that the same day: the timeline
    // itself stays horizontal in vertical mode, so the line is the thumb's position marker there
    // too, not a leftover of the horizontal playhead.
    thumb
      .moveTo(thumbSize / 2, 0)
      .lineTo(thumbSize / 2, sizes.timelineSize)
      .stroke({ width: 3, color: colors.accent[1], alpha: 1 });

    // Bottom triangle group: two degenerate/collapsed triangles + two real triangles
    thumb
      .moveTo(0, sizes.timelineSize)
      .lineTo(thumbSize, sizes.timelineSize)
      .lineTo(thumbSize / 2, sizes.timelineSize)
      .lineTo(0, sizes.timelineSize);
    thumb
      .moveTo(0, sizes.timelineSize)
      .lineTo(thumbSize, sizes.timelineSize)
      .lineTo(thumbSize / 2, sizes.timelineSize - thumbSize)
      .lineTo(0, sizes.timelineSize);
    thumb.fill({ color: colors.accent[1] });

    const noteSize = sizes.timelineSize / 2;
    const note = new Graphics();

    note
      .circle(sizes.timelineSize / 2 + 1, sizes.timelineSize / 2, noteSize / 2)
      .stroke({ width: this.isMobile ? 2 : 3, color: colors.secondary[1], alpha: 1 });
    const noteTexture = app.renderer.generateTexture({
      target: note,
      resolution: 1,
      frame: new Rectangle(0, 0, sizes.timelineSize, sizes.timelineSize),
      textureSourceOptions: { scaleMode: 'linear' },
    });
    this.textures.timeline.note = noteTexture;
    const currentTime = new Graphics();

    currentTime
      .moveTo(0, 0)
      .lineTo(0, sizes.timelineSize)
      .stroke({ width: 2 * PLAY_BAR_WIDTH_PX, color: colors.accent[1], alpha: 1 });
    const currentTimeTexture = app.renderer.generateTexture({
      target: currentTime,
      resolution: 1,
      frame: new Rectangle(0, 0, PLAY_BAR_WIDTH_PX, sizes.timelineSize),
      textureSourceOptions: { scaleMode: 'linear' },
    });
    this.textures.timeline.currentTime = currentTimeTexture;
    const thumbTexture = app.renderer.generateTexture({
      target: thumb,
      resolution: 2,
      frame: new Rectangle(0, 0, thumbSize, sizes.timelineSize),
      textureSourceOptions: { scaleMode: 'linear' },
    });

    this.textures.timeline.thumb = thumbTexture;

    const breakpoint = new Graphics();
    breakpoint
      .moveTo(0, 0)
      .lineTo(thumbSize, 0)
      .lineTo(thumbSize / 2, thumbSize)
      .lineTo(0, 0);
    breakpoint
      .moveTo(0, 0)
      .lineTo(thumbSize, 0)
      .lineTo(thumbSize / 2, -thumbSize)
      .lineTo(0, 0);
    breakpoint.fill({ color: colors.accent[1] });

    const breakpointTexture = app.renderer.generateTexture({
      target: breakpoint,
      resolution: 1,
      frame: new Rectangle(0, 0, thumbSize, thumbSize),
      textureSourceOptions: { scaleMode: 'linear' },
    });
    this.textures.timeline.breakpoint = breakpointTexture;
    //buttons
    // Their icons are drawn here as the Composer draws its add-page plus, from two bars with round
    // ends, in the colour of the cards' text.
    const arm = TIME_BUTTON_ICON_ARM_PX;
    const icon = (vertical: boolean) => {
      const graphics = new Graphics();
      const middle = (TIME_BUTTON_ICON_PX - arm) / 2;
      graphics.roundRect(0, middle, TIME_BUTTON_ICON_PX, arm, arm / 2);
      if (vertical) graphics.roundRect(middle, 0, arm, TIME_BUTTON_ICON_PX, arm / 2);
      graphics.fill({ color: colors.lineColor[1] });
      const texture = app.renderer.generateTexture({
        target: graphics,
        resolution: 2,
        frame: new Rectangle(0, 0, TIME_BUTTON_ICON_PX, TIME_BUTTON_ICON_PX),
        textureSourceOptions: { scaleMode: 'linear' },
      });
      graphics.destroy(true);
      return texture;
    };
    this.textures.buttons.plus = icon(true);
    this.textures.buttons.minus = icon(false);
    const time = new Graphics();

    if (isHorizontal) {
      time
        .roundRect(
          margin / 2,
          margin / 2,
          sizes.lanesWidth / 2 - margin,
          sizes.lanesHeight / 2 - margin,
          16
        )
        .fill({ color: colors.background_10[1] });
      const timeTexture = app.renderer.generateTexture({
        target: time,
        resolution: 1,
        frame: new Rectangle(0, 0, sizes.lanesWidth / 2, sizes.lanesHeight / 2),
        textureSourceOptions: { scaleMode: 'linear' },
      });
      this.textures.buttons.width = sizes.lanesWidth / 2;
      this.textures.buttons.height = sizes.lanesHeight / 2;
      this.textures.buttons.time = timeTexture;
    } else {
      time
        .roundRect(
          margin / 2,
          margin / 2,
          sizes.lanesWidth / 2 - margin,
          sizes.lanesHeight / 3 - margin,
          8
        )
        .fill({ color: colors.background_10[1] });
      const timeTexture = app.renderer.generateTexture({
        target: time,
        resolution: 1,
        frame: new Rectangle(0, 0, sizes.lanesWidth / 2, sizes.lanesHeight / 3),
        textureSourceOptions: { scaleMode: 'linear' },
      });
      this.textures.buttons.width = sizes.lanesWidth / 2;
      this.textures.buttons.height = sizes.lanesHeight / 3;
      this.textures.buttons.time = timeTexture;
    }
    square.destroy(true);
    thumb.destroy(true);
    note.destroy(true);
    currentTime.destroy(true);
    breakpoint.destroy(true);
    time.destroy(true);
  }

  /**
   * The time ruler's pieces. Quiet on purpose: the band is the chrome's tone (the top strip's and
   * the keys'), its edge by the lanes and the ticks are the grid's own muted lines, and only the
   * breakpoints take the accent, as the play bar does.
   */
  generateRuler(app: Application) {
    const { colors, sizes, isHorizontal } = this;
    const band = sizes.rulerSize;
    const length = isHorizontal ? sizes.width : sizes.height;
    const bake = (graphics: Graphics, width: number, height: number) => {
      const texture = app.renderer.generateTexture({
        target: graphics,
        resolution: 1,
        frame: new Rectangle(0, 0, width, height),
        textureSourceOptions: { scaleMode: 'linear' },
      });
      graphics.destroy(true);
      return texture;
    };
    const textures = this.textures.ruler;

    const backing = new Graphics();
    if (isHorizontal) {
      backing.rect(0, 0, length, band).fill({ color: colors.background_plain[1] });
      backing.rect(0, band - 1, length, 1).fill({ color: colors.snapLine[1] });
      textures.band = bake(backing, length, band);
    } else {
      backing.rect(0, 0, band, length).fill({ color: colors.background_plain[1] });
      backing.rect(band - 1, 0, 1, length).fill({ color: colors.snapLine[1] });
      textures.band = bake(backing, band, length);
    }

    // a tick is the last RULER_TICK_PX of the snap line under it, carried into the band
    const tick = (thickness: number, color: number) => {
      const width = isHorizontal ? thickness : RULER_TICK_PX;
      const height = isHorizontal ? RULER_TICK_PX : thickness;
      return bake(new Graphics().rect(0, 0, width, height).fill({ color }), width, height);
    };
    textures.tick = tick(SNAP_LINE_PX, colors.snapLine[1]);
    textures.beatTick = tick(BEAT_LINE_PX, colors.beatLine[1]);
    textures.firstTick = tick(BEAT_LINE_PX, colors.secondary[1]);

    const playBar = new Graphics();
    if (isHorizontal) {
      playBar.rect(0, 0, PLAY_BAR_WIDTH_PX, band).fill({ color: colors.accent[1] });
      textures.playBar = bake(playBar, PLAY_BAR_WIDTH_PX, band);
    } else {
      playBar.rect(0, 0, band, PLAY_BAR_WIDTH_PX).fill({ color: colors.accent[1] });
      textures.playBar = bake(playBar, band, PLAY_BAR_WIDTH_PX);
    }

    const mark = new Graphics();
    const markLength = RULER_BREAKPOINT_PX;
    const markDepth = Math.ceil(RULER_BREAKPOINT_PX * 0.7);
    if (isHorizontal) {
      mark
        .moveTo(0, 0)
        .lineTo(markLength, 0)
        .lineTo(markLength / 2, markDepth)
        .lineTo(0, 0)
        .fill({ color: colors.accent[1] });
      textures.breakpoint = bake(mark, markLength, markDepth);
    } else {
      mark
        .moveTo(0, 0)
        .lineTo(markDepth, markLength / 2)
        .lineTo(0, markLength)
        .lineTo(0, 0)
        .fill({ color: colors.accent[1] });
      textures.breakpoint = bake(mark, markDepth, markLength);
    }
  }

  generateTrails(app: Application) {
    const { sizes, trackColors } = this;
    const withError = [...trackColors, '#FF0000'];
    const hitObjectHeight = heldTrailSize(sizes.keyHeight, this.bakeScale, this.isMobile);
    const margin = hitObjectHeight / 2;
    withError.forEach((color) => {
      const trail = new Graphics();
      if (this.isHorizontal) {
        trail
          .rect(0, margin / 2, hitObjectHeight, hitObjectHeight - margin)
          .fill({ color: this.paint(Color(color).rgb().rgbNumber()) });
      } else {
        trail
          .rect(margin / 2, 0, hitObjectHeight - margin, hitObjectHeight)
          .fill({ color: this.paint(Color(color).rgb().rgbNumber()) });
      }
      const trailTexture = app.renderer.generateTexture({
        target: trail,
        resolution: 1,
        frame: new Rectangle(0, 0, hitObjectHeight, hitObjectHeight),
        textureSourceOptions: { scaleMode: 'linear' },
      });
      this.textures.trails[color] = trailTexture;
    });
    this.textures.sizes.trail = hitObjectHeight;
  }

  generateSelectionRings(app: Application) {
    const { sizes, trackColors } = this;
    const withError = [...trackColors, '#FF0000'];
    const hitObjectHeight = selectionRingSize(sizes.keyHeight, this.bakeScale, this.isMobile);
    withError.forEach((color) => {
      const ring = new Graphics();
      ring
        .circle(hitObjectHeight / 2, hitObjectHeight / 2, hitObjectHeight / 2 - 3)
        .stroke({ width: 3, color: this.paint(Color(color).rgb().rgbNumber()) });
      const ringTexture = app.renderer.generateTexture({
        target: ring,
        resolution: 1,
        frame: new Rectangle(0, 0, hitObjectHeight, hitObjectHeight),
        textureSourceOptions: { scaleMode: 'linear' },
      });
      this.textures.selectionRings[color] = ringTexture;
      ring.destroy(true);
    });
    this.textures.sizes.ring = hitObjectHeight;
  }

  generateTrackCache(app: Application) {
    const { colors, sizes, trackColors } = this;
    const hitObjectHeight = hitObjectSize(sizes.keyHeight, this.bakeScale, this.isMobile);
    const withError = [...trackColors, '#FF0000'];
    withError.forEach((color) => {
      const hitObject = new Graphics();
      const circleSize = hitObjectHeight / 2;
      hitObject
        .circle(circleSize, circleSize, circleSize - 5)
        .fill({ color: colors.background_10[1] })
        .stroke({ width: 5, color: this.paint(Color(color).rgb().rgbNumber()) });
      const texture = app.renderer.generateTexture({
        target: hitObject,
        resolution: 2,
        frame: new Rectangle(0, 0, hitObjectHeight, hitObjectHeight),
        textureSourceOptions: { scaleMode: 'linear' },
      });
      this.textures.hitObjects[color] = texture;
      hitObject.destroy(true);

      const heldHitObject = new Graphics();
      const diamondSize = hitObjectHeight * 0.7;
      const margin = (hitObjectHeight - diamondSize) / 2;
      heldHitObject.width = diamondSize;
      heldHitObject.height = diamondSize;
      heldHitObject
        .roundRect(margin, margin, diamondSize, diamondSize, 6)
        .fill({ color: colors.background_10[1] })
        .stroke({ width: 5, color: this.paint(Color(color).rgb().rgbNumber()) });
      const heldTexture = app.renderer.generateTexture({
        target: heldHitObject,
        resolution: 2,
        frame: new Rectangle(0, 0, hitObjectHeight, hitObjectHeight),
        textureSourceOptions: { scaleMode: 'linear' },
      });
      this.textures.heldHitObjects[color] = heldTexture;
      heldHitObject.destroy(true);
    });
    this.textures.sizes.hitObject = hitObjectHeight;
  }

  generateSnapPoints(app: Application) {
    const { colors, sizes, isHorizontal, playbarOffset } = this;
    // a snap line spans the lanes, and only them: the time ruler's band is its own, beside them
    const { lanesWidth, lanesHeight } = sizes;
    const small = new Graphics();
    const large = new Graphics();
    const first = new Graphics();
    const empty = new Graphics();
    if (isHorizontal) {
      small
        .moveTo(0, 0)
        .lineTo(0, lanesHeight)
        .stroke({ width: 2 * SNAP_LINE_PX, color: colors.snapLine[1] });
      const smallTexture = app.renderer.generateTexture({
        target: small,
        resolution: 1,
        frame: new Rectangle(0, 0, SNAP_LINE_BOX_PX, lanesHeight),
        textureSourceOptions: { scaleMode: 'linear' },
      });
      large
        .moveTo(0, 0)
        .lineTo(0, lanesHeight)
        .stroke({ width: 2 * BEAT_LINE_PX, color: colors.beatLine[1] });
      const largeTexture = app.renderer.generateTexture({
        target: large,
        resolution: 1,
        frame: new Rectangle(0, 0, SNAP_LINE_BOX_PX, lanesHeight),
        textureSourceOptions: { scaleMode: 'linear' },
      });
      first
        .moveTo(0, 0)
        .lineTo(0, lanesHeight)
        .stroke({ width: 2 * BEAT_LINE_PX, color: colors.secondary[1] });
      this.textures.snapPoints.first = app.renderer.generateTexture({
        target: first,
        resolution: 1,
        frame: new Rectangle(0, 0, SNAP_LINE_BOX_PX, lanesHeight),
        textureSourceOptions: { scaleMode: 'linear' },
      });
      const lines = 10;
      const lineSize = lanesHeight / lines;
      for (let i = 0; i < lines + 2; i++) {
        const size = lineSize * i - lineSize;
        const y1 = size;
        empty.moveTo(playbarOffset, y1);
        empty.lineTo(0, y1 + lineSize);
      }
      empty.stroke({ width: 2, color: colors.secondary[1] });
      const emptyTexture = app.renderer.generateTexture({
        target: empty,
        resolution: 1,
        frame: new Rectangle(0, 0, playbarOffset, lanesHeight),
        textureSourceOptions: { scaleMode: 'linear' },
      });
      this.textures.snapPoints.small = smallTexture;
      this.textures.snapPoints.large = largeTexture;
      this.textures.snapPoints.empty = emptyTexture;
    } else {
      small
        .moveTo(0, SNAP_LINE_BOX_PX)
        .lineTo(lanesWidth, SNAP_LINE_BOX_PX)
        .stroke({ width: 2 * SNAP_LINE_PX, color: colors.snapLine[1] });
      const smallTexture = app.renderer.generateTexture({
        target: small,
        resolution: 1,
        frame: new Rectangle(0, 0, lanesWidth, SNAP_LINE_BOX_PX),
        textureSourceOptions: { scaleMode: 'linear' },
      });

      large
        .moveTo(0, SNAP_LINE_BOX_PX)
        .lineTo(lanesWidth, SNAP_LINE_BOX_PX)
        .stroke({ width: 2 * BEAT_LINE_PX, color: colors.beatLine[1] });
      const largeTexture = app.renderer.generateTexture({
        target: large,
        resolution: 1,
        frame: new Rectangle(0, 0, lanesWidth, SNAP_LINE_BOX_PX),
        textureSourceOptions: { scaleMode: 'linear' },
      });
      first
        .moveTo(0, SNAP_LINE_BOX_PX)
        .lineTo(lanesWidth, SNAP_LINE_BOX_PX)
        .stroke({ width: 2 * BEAT_LINE_PX, color: colors.secondary[1] });
      this.textures.snapPoints.first = app.renderer.generateTexture({
        target: first,
        resolution: 1,
        frame: new Rectangle(0, 0, lanesWidth, SNAP_LINE_BOX_PX),
        textureSourceOptions: { scaleMode: 'linear' },
      });
      const lines = 20;
      const lineSize = lanesWidth / lines;
      for (let i = 0; i < lines + 2; i++) {
        const size = lineSize * i - lineSize;
        const y1 = size;
        empty.moveTo(y1, playbarOffset);
        empty.lineTo(y1 + lineSize, 0);
      }
      empty.stroke({ width: 2, color: colors.secondary[1] });
      const emptyTexture = app.renderer.generateTexture({
        target: empty,
        resolution: 1,
        frame: new Rectangle(0, 0, lanesWidth, playbarOffset),
        textureSourceOptions: { scaleMode: 'linear' },
      });
      this.textures.snapPoints.large = largeTexture;
      this.textures.snapPoints.empty = emptyTexture;
      this.textures.snapPoints.small = smallTexture;
    }
    small.destroy(true);
    large.destroy(true);
    first.destroy(true);
    empty.destroy(true);
  }
}
