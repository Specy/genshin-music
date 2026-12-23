import { Container, Sprite, type Texture } from 'pixi.js';

/**
 * WHERE A POOLED OBJECT THAT SHOWS NOTHING IS PUT: ten million pixels left of its parent's origin.
 * The canvases that pool here are a few thousand pixels wide at most, scroll only by moving their
 * render group, which never goes more than a few hundred pixels right of the canvas's edge, and
 * draw nothing wider than a long hold's trail, so a parked object lies wholly off the canvas and
 * pixi draws no pixel of it.
 *
 * PARKED, NOT HIDDEN, and that is the point of it. Flipping `visible` (or `renderable`) of a
 * container under a render group marks the group's structure as changed, and pixi then rebuilds
 * the group's whole instruction set on its next render: every batch broken and repacked for every
 * sprite in the group, not only the one that changed (RenderGroupSystem._buildInstructions,
 * Batcher.break). Moving a sprite is a transform change of that sprite alone: pixi recomputes its
 * transform and repacks its own vertices into the batch it is already in. A sprite parked here is
 * still in its batch and still drawn, as four vertices the GPU clips away, keeping its texture, so
 * that showing it again with the same texture asks nothing more of the batch either.
 *
 * Whoever paints an object out of a pool writes its `x` on every paint, so that the paint that
 * shows it again is the one that brings it back. A parked object also takes no pointer event:
 * `eventMode` 'none', which hit testing prunes exactly where it prunes a hidden object.
 */
export const PARKED_X = -1e7;

/** Takes `node` out of the picture and out of hit testing; see PARKED_X. */
export function park(node: Container): void {
  node.x = PARKED_X;
  node.eventMode = 'none';
}

/**
 * A POOL OF SPRITES BY DRAW SLOT - position N of what this scene draws - and not by the object that
 * happens to occupy it. What scrolls past in numbers belongs in {@link OrdinalSlots} instead, which
 * keeps an object on one sprite for as long as it is drawn.
 *
 * A draw paints slot 0, 1, 2... in the order it walks its objects, and parks the slots past the
 * last one it painted (PARKED_X): hiding them would rebuild the render group's instructions
 * whenever the count of what it draws changed. Within one pool, draw order is paint order. Across
 * pools it is the order of their layers, which the owner adds to its scene once, so an owner that
 * splits one kind of object over several pools has chosen how they stack.
 *
 * THE PAINT RULE IS ColumnView'S (ComposerRenderer): a slot can hold a different occupant from one
 * paint to the next, so every property that varies from occupant to occupant is written on every
 * paint, `x` included, which is also what brings a parked slot back. "Set it only if it changed" is
 * how a slot ends up showing the previous occupant's texture or place. pixi's setters return at
 * once on an unchanged value, so a paint that changes nothing hands pixi nothing to do.
 *
 * Slots grow on demand and are never shrunk. What DOES destroy them is the owner's texture cache
 * being replaced: every sprite here borrows a texture the cache owns, so the pool is dropped with
 * it rather than left holding textures that are about to be destroyed.
 */
export class SpriteSlots {
  private readonly sprites: Sprite[] = [];
  private painted = 0;
  /** How many slots are shown; the rest are parked, not removed. */
  private shown = 0;

  constructor(
    private readonly layer: Container,
    /** Runs once per sprite, when the pool grows - never per paint. Only for what never varies. */
    private readonly onCreate?: (sprite: Sprite) => void,
    /** What a shown sprite takes pointer events as; a parked one takes none (PARKED_X). */
    private readonly eventMode: 'passive' | 'static' = 'passive'
  ) {}

  begin(): void {
    this.painted = 0;
  }

  next(texture: Texture): Sprite {
    let sprite = this.sprites[this.painted];
    if (sprite === undefined) {
      sprite = new Sprite(texture);
      sprite.eventMode = this.eventMode;
      this.sprites.push(sprite);
      this.layer.addChild(sprite);
      this.onCreate?.(sprite);
    } else if (this.painted >= this.shown) {
      // parked: the caller's paint writes its place
      sprite.eventMode = this.eventMode;
    }
    this.painted++;
    sprite.texture = texture;
    return sprite;
  }

  end(): void {
    for (let i = this.painted; i < this.shown; i++) park(this.sprites[i]);
    this.shown = this.painted;
  }

  destroy(): void {
    for (const sprite of this.sprites) sprite.destroy();
    this.sprites.length = 0;
    this.painted = 0;
    this.shown = 0;
    this.layer.removeChildren();
  }
}

/** What an {@link OrdinalSlots} pool holds, and how it parks and shows one. */
export interface SlotKind<T> {
  /** A new object, as the pool grows. Set only what never varies here: the paint writes the rest. */
  create(): T;
  /** The display object the pool puts in its layer. */
  node(item: T): Container;
  /** Takes it out of the picture and out of hit testing (see PARKED_X). */
  park(item: T): void;
  /** Gives back what park took, except its place, which the caller's paint writes. */
  unpark(item: T): void;
  destroy(item: T): void;
}

/**
 * A POOL KEYED BY ORDINAL: the object numbered n - a run's nth tap, the nth line of a grid - keeps
 * one pooled object for as long as it is drawn, so that a frame in which nothing comes or goes
 * changes nothing pixi has to redo, and one in which an object comes or goes touches that object's
 * own sprite and no other. A pool by draw slot ({@link SpriteSlots}) moves every later object down
 * a slot when the first one leaves, so that every sprite on screen is written again, and hides the
 * slots it no longer needs, which rebuilds the render group's instructions (see PARKED_X).
 *
 * THE RING. A pool of capacity C holds up to 2C objects, and the ordinal n is drawn with the one at
 * place `n mod 2C`. Before each paint the caller says the lowest and the highest ordinal it may
 * draw in it (begin), and these must be less than C apart, so that no two of them share an object.
 * When they are not, the pool grows: every object is parked and handed out afresh, a frame that
 * costs what every frame of a pool by draw slot did. It is meant to be rare, and an owner that can
 * tell how wide its window gets sizes the pool for it (reserve).
 *
 * DRAW ORDER IS ORDINAL ORDER, as the draw-slot pool had it for an owner that painted in ordinal
 * order: of two objects of one pool, the higher ordinal is on top. The places below C sit in one
 * child container of the layer and the rest in the other, each container's children in the order
 * of their slots, `n mod C`. Ordinals less than C apart lie in at most two consecutive GENERATIONS,
 * `floor(n / C)`, one in each container, and the container of the highest ordinal's generation is
 * put on top whenever that generation changes parity. At that moment the container brought to the
 * top holds nothing drawn: everything drawn is less than C below the highest ordinal, so nothing is
 * left of the generation before the one now underneath. Moving one container over the other is a
 * change of structure (a rebuild of the group's instructions), once for every C ordinals the window
 * moves by, where the draw-slot pool made one whenever its count of drawn objects changed.
 *
 * THE PAINT RULE is still the draw-slot pool's: everything that varies is written on every paint of
 * every object drawn, `x` included. pixi's setters return at once on an unchanged value, and an
 * object now receives the same values frame after frame, so a steady paint hands pixi nothing.
 * After the paint, `end` parks every object that was drawn by the last paint and not by this one.
 * An owner whose objects are costly to paint and keep their picture while their ordinal stays (the
 * Composer's columns) may instead ask `holding` and leave an object it finds as it is: what it must
 * still do is `show` every ordinal it draws, or `end` parks it.
 *
 * THE WHOLE RING IS MADE AT ITS FIRST USE, parked, each container's children in slot order, and
 * kept until the pool is destroyed, which its owner does with the texture cache they borrow from.
 * Made one place at a time as ordinals first reached it, the ring added a child - a change of
 * structure, so a rebuild - for each of its first 2C ordinals, which is the first minute of a song
 * for a ring sized for a dense window. The two child containers outlive every object.
 */
export class OrdinalSlots<T> {
  private capacity: number;
  /** The object at each place of the ring, `n mod 2C`. */
  private items: (T | undefined)[] = [];
  /**
   * The ordinal each place shows, or -1 while it is parked. Int32, as `shownBy`: an integer read
   * out of a typed array of floats is a number V8 may box, on every read of every paint.
   */
  private owner = new Int32Array(0);
  /** The paint each place was last shown by: `paint`, which wraps as an Int32 does. */
  private shownBy = new Int32Array(0);
  private readonly halves: [Container, Container] = [new Container(), new Container()];
  /** Which of `halves` is on top: the layer's second child. The first generation's, to start. */
  private top = 0;
  /** Objects taken off the ring by a reseat, handed out again before any is made. */
  private readonly spare: T[] = [];
  private paint = 0;
  private low = 0;
  private high = -1;
  /** The range begin was given for the last paint: every object shown holds an ordinal in it. */
  private shownLow = 0;
  private shownHigh = -1;

  constructor(
    private readonly layer: Container,
    capacity: number,
    private readonly kind: SlotKind<T>
  ) {
    this.capacity = Math.max(1, Math.ceil(capacity));
    this.allocate();
    layer.addChild(this.halves[1], this.halves[0]);
  }

  /** How many ordinals apart the ones drawn in one paint may be before the pool grows. */
  get size(): number {
    return this.capacity;
  }

  /**
   * Makes room for exactly `capacity` ordinals, handing every object out afresh if that is not
   * the room there is: for an owner that knows how wide its window will get (a song just picked),
   * so that the pool does not grow while it plays.
   */
  reserve(capacity: number): void {
    const room = Math.max(1, Math.ceil(capacity));
    if (room !== this.capacity) this.reseat(room);
  }

  /**
   * Opens a paint that may draw the ordinals from `low` to `high`, both included (none when `high`
   * is below `low`). Every ordinal handed to `show` before `end` must be in that range.
   */
  begin(low: number, high: number): void {
    this.paint = (this.paint + 1) | 0;
    this.low = low;
    this.high = high;
    if (high < low) return;
    if (high - low >= this.capacity) this.reseat(Math.max(2 * this.capacity, high - low + 1));
    const top = Math.floor(high / this.capacity) % 2;
    if (top !== this.top) {
      this.layer.swapChildren(this.halves[0], this.halves[1]);
      this.top = top;
    }
  }

  /**
   * The object ordinal `n` is still drawn with, or undefined when it has none: for an owner that
   * repaints only what changed, which keeps an object it finds here as it is (and still hands `n`
   * to `show`, to keep it drawn) and paints one it does not. Every object the last paint showed
   * holds its ordinal until the next paint's `end`, so between paints this is what is on screen.
   *
   * ASKED AFTER `begin` IT ANSWERS FOR THE NEW PAINT, which is the order an owner asks in: a begin
   * that had to grow the pool has parked every object and taken it off the ring, so nothing is held
   * and everything is painted afresh. An ordinal sharing its place with one the last paint drew
   * (they are 2C apart) is not held either, and `show` hands that object over without parking it.
   */
  holding(n: number): T | undefined {
    if (n < 0) return undefined;
    const place = n % (2 * this.capacity);
    return this.owner[place] === n ? this.items[place] : undefined;
  }

  /** The object that draws ordinal `n` in this paint; the caller writes all of it, `x` included. */
  show(n: number): T {
    const place = n % (2 * this.capacity);
    const item = this.items[place] ?? this.make(place);
    const owner = this.owner[place];
    if (owner !== n) {
      if (owner === -1) this.kind.unpark(item);
      this.owner[place] = n;
    }
    this.shownBy[place] = this.paint;
    return item;
  }

  /** Parks every object that was shown by the last paint and not by this one. */
  end(): void {
    const ring = 2 * this.capacity;
    for (let n = this.shownLow; n <= this.shownHigh; n++) {
      const place = n % ring;
      const item = this.items[place];
      if (item !== undefined && this.owner[place] === n && this.shownBy[place] !== this.paint) {
        this.kind.park(item);
        this.owner[place] = -1;
      }
    }
    this.shownLow = this.low;
    this.shownHigh = this.high;
  }

  /** Destroys every object; the two child containers stay in the layer, empty. */
  destroy(): void {
    for (const item of this.items) if (item !== undefined) this.kind.destroy(item);
    for (const item of this.spare) this.kind.destroy(item);
    this.spare.length = 0;
    this.halves[0].removeChildren();
    this.halves[1].removeChildren();
    this.allocate();
  }

  private allocate(): void {
    const ring = 2 * this.capacity;
    this.items = new Array<T | undefined>(ring).fill(undefined);
    this.owner = new Int32Array(ring).fill(-1);
    this.shownBy = new Int32Array(ring);
    this.shownLow = 0;
    this.shownHigh = -1;
  }

  /** Parks every object, takes it off the ring into `spare`, and makes a ring of `capacity`. */
  private reseat(capacity: number): void {
    const items = this.items;
    for (let place = 0; place < items.length; place++) {
      const item = items[place];
      if (item === undefined) continue;
      if (this.owner[place] !== -1) this.kind.park(item);
      this.halves[place < this.capacity ? 0 : 1].removeChild(this.kind.node(item));
      this.spare.push(item);
    }
    this.capacity = capacity;
    this.allocate();
  }

  /**
   * Makes every place of the ring, parked, each container's children in the order of its slots,
   * and returns the object at `place`.
   */
  private make(place: number): T {
    const items = this.items;
    const wanted = this.spare.pop() ?? this.kind.create();
    for (let at = 0; at < items.length; at++) {
      const item = at === place ? wanted : (this.spare.pop() ?? this.kind.create());
      this.kind.park(item);
      this.halves[at < this.capacity ? 0 : 1].addChild(this.kind.node(item));
      items[at] = item;
      this.owner[at] = -1;
    }
    return wanted;
  }
}

/**
 * The {@link SlotKind} of a pool of plain sprites. `onCreate` runs once per sprite, for what is the
 * same for every occupant (an anchor, an angle, a handler); `eventMode` is what a shown sprite has.
 */
export function spriteKind(
  onCreate?: (sprite: Sprite) => void,
  eventMode: 'passive' | 'static' = 'passive'
): SlotKind<Sprite> {
  return {
    create() {
      const sprite = new Sprite();
      onCreate?.(sprite);
      return sprite;
    },
    node: (sprite) => sprite,
    park,
    unpark(sprite) {
      sprite.eventMode = eventMode;
    },
    destroy(sprite) {
      sprite.destroy();
    },
  };
}
