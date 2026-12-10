import { Sprite, type Container, type Texture } from 'pixi.js';

/**
 * THE POOLED UNIT IS A DRAW SLOT - position N of what this scene draws - and not the hit object,
 * snap point or note that happens to occupy it.
 *
 * ComposerRenderer's ColumnView pool (see its own header) is keyed on the COLUMN a view holds,
 * because painting a column there is expensive enough to be worth skipping when it has not moved,
 * and the price it pays for that key is an ordered insertion on every acquire whose only job is to
 * keep the scene graph in ascending column order. Nothing a pool of this class draws is expensive
 * to paint - a sprite is a handful of property writes and no allocation - so there is nothing to
 * skip, and slots keep the order for free: a draw paints slot 0, 1, 2... in the order it walks its
 * objects, and hides the slots past the last one it painted. Within one pool, draw order is paint
 * order. Across pools it is the order of their layers, which the owner adds to its scene once, so
 * an owner that splits one kind of object over several pools has chosen how they stack. No
 * per-frame allocation, and no bookkeeping that can disagree with what is on screen.
 *
 * THE PAINT RULE IS ColumnView'S, and it matters more here than there: a slot holds a DIFFERENT
 * occupant on nearly every frame of playback, so every property that varies from occupant to
 * occupant is written on every paint. "Set it only if it changed" is how a slot ends up showing
 * the previous occupant's texture, lane or trail length.
 *
 * Slots grow on demand and are never shrunk - the pool ends up as deep as the busiest window it
 * has ever drawn, which is bounded by the canvas, not by the song. What DOES destroy them is the
 * owner's texture cache being replaced: every sprite here borrows a texture the cache owns, so the
 * pool is dropped with it rather than left holding textures that are about to be destroyed.
 */
export class SpriteSlots {
  private readonly sprites: Sprite[] = [];
  private painted = 0;
  /** How many slots are currently visible; the rest are hidden, not removed. */
  private shown = 0;

  constructor(
    private readonly layer: Container,
    /** Runs once per sprite, when the pool grows - never per paint. Only for what never varies. */
    private readonly onCreate?: (sprite: Sprite) => void
  ) {}

  begin(): void {
    this.painted = 0;
  }

  next(texture: Texture): Sprite {
    let sprite = this.sprites[this.painted];
    if (sprite === undefined) {
      sprite = new Sprite(texture);
      this.sprites.push(sprite);
      this.layer.addChild(sprite);
      this.onCreate?.(sprite);
    }
    this.painted++;
    sprite.texture = texture;
    sprite.visible = true;
    return sprite;
  }

  end(): void {
    for (let i = this.painted; i < this.shown; i++) this.sprites[i].visible = false;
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
