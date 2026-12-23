import {describe, expect, it, vi} from 'vite-plus/test'

/**
 * OrdinalSlots, the pool that keeps an ordinal on one object for as long as it is drawn and draws
 * in ordinal order (src/lib/components/pixiSpriteSlots.ts). pixi is faked: a container's children
 * are an array, pixi draws them depth first in that order, and the fake counts what a paint hands
 * pixi to do - a new value written to a sprite (pixi's setters return at once on an unchanged one)
 * and a change of structure (a child added, removed or moved), which rebuilds a render group's
 * instructions.
 */

const work = vi.hoisted(() => ({changes: 0, structure: 0, made: 0}))

const pixi = vi.hoisted(() => {
    class FakeContainer {
        children: FakeContainer[] = []
        parent: FakeContainer | null = null
        eventMode = 'passive'
        visible = true
        destroyed = false
        private place = 0

        get x() {
            return this.place
        }

        set x(value: number) {
            if (value === this.place) return
            this.place = value
            work.changes++
        }

        addChild(...children: FakeContainer[]) {
            for (const child of children) this.addChildAt(child, this.children.length)
            return children[0]
        }

        addChildAt(child: FakeContainer, index: number) {
            if (child.parent) child.parent.removeChild(child)
            this.children.splice(index, 0, child)
            child.parent = this
            work.structure++
            return child
        }

        removeChild(child: FakeContainer) {
            const index = this.children.indexOf(child)
            if (index !== -1) {
                this.children.splice(index, 1)
                child.parent = null
                work.structure++
            }
            return child
        }

        removeChildren() {
            const children = this.children
            this.children = []
            for (const child of children) child.parent = null
            if (children.length > 0) work.structure++
            return children
        }

        swapChildren(child: FakeContainer, child2: FakeContainer) {
            const index = this.children.indexOf(child)
            const index2 = this.children.indexOf(child2)
            this.children[index] = child2
            this.children[index2] = child
            work.structure++
        }

        destroy() {
            this.destroyed = true
        }
    }

    class FakeSprite extends FakeContainer {
        constructor() {
            super()
            work.made++
        }
    }

    return {Container: FakeContainer, Sprite: FakeSprite}
})

vi.mock('pixi.js', () => pixi)

import {OrdinalSlots, PARKED_X, spriteKind} from '$cmp/pixiSpriteSlots'
//pixi's own types; what runs is the fake above
import {Container, type Sprite} from 'pixi.js'

function spritesUnder(node: Container): Container[] {
    const sprites: Container[] = []
    for (const child of node.children) {
        if (child instanceof pixi.Sprite) sprites.push(child)
        else sprites.push(...spritesUnder(child))
    }
    return sprites
}

/**
 * A pool on a fake layer, painted the way its owners paint it: each ordinal drawn gets its `x`
 * written - here the ordinal itself, so that what is on screen says which ordinal it is.
 */
function harness(capacity: number) {
    const layer = new Container()
    const pool = new OrdinalSlots(layer, capacity, spriteKind())
    const shownAs = new Map<number, unknown>()
    return {
        layer,
        pool,
        /** Paints `drawn` (ascending) in a paint opened for `low` to `high`. */
        paint(low: number, high: number, drawn: number[]) {
            pool.begin(low, high)
            shownAs.clear()
            for (const n of drawn) {
                const sprite: Sprite = pool.show(n)
                sprite.x = n
                shownAs.set(n, sprite)
            }
            pool.end()
        },
        /** The ordinals on screen, in the order pixi draws them. */
        onScreen(): number[] {
            return spritesUnder(layer).filter(sprite => sprite.x !== PARKED_X).map(sprite => sprite.x)
        },
        spriteOf(n: number) {
            return shownAs.get(n)
        },
    }
}

function range(from: number, to: number): number[] {
    const out: number[] = []
    for (let n = from; n <= to; n++) out.push(n)
    return out
}

describe('OrdinalSlots', () => {
    it('makes its whole ring, parked, at its first use', () => {
        const h = harness(4)
        work.changes = work.structure = work.made = 0
        h.paint(0, 0, [0])
        expect(work.made).toBe(8)
        expect(spritesUnder(h.layer).length).toBe(8)
        expect(h.onScreen()).toEqual([0])
        work.made = 0
        for (let low = 0; low < 30; low++) h.paint(low, low + 2, range(low, low + 2))
        expect(work.made).toBe(0)
    })

    it('keeps an ordinal on one sprite for as long as it is drawn, and a steady paint does nothing', () => {
        const h = harness(8)
        h.paint(0, 5, range(0, 5))
        const first = range(0, 5).map(n => h.spriteOf(n))
        work.changes = work.structure = work.made = 0
        for (let i = 0; i < 10; i++) h.paint(0, 5, range(0, 5))
        expect(work).toEqual({changes: 0, structure: 0, made: 0})
        expect(range(0, 5).map(n => h.spriteOf(n))).toEqual(first)
        expect(h.onScreen()).toEqual(range(0, 5))
    })

    it('touches only the sprite of an ordinal that comes or goes', () => {
        const h = harness(8)
        h.paint(0, 5, range(0, 5))
        const kept = range(1, 5).map(n => h.spriteOf(n))
        work.changes = work.structure = 0
        //0 leaves and 6 comes
        h.paint(1, 6, range(1, 6))
        expect(range(1, 5).map(n => h.spriteOf(n))).toEqual(kept)
        //6 placed (one write) and 0 parked (one write); the ring was made whole at its first use,
        //so nothing is added
        expect(work).toMatchObject({changes: 2, structure: 0})
        expect(h.onScreen()).toEqual(range(1, 6))
    })

    it('parks and shows again an ordinal that stops being drawn inside the window', () => {
        const h = harness(8)
        h.paint(0, 5, range(0, 5))
        const sprite = h.spriteOf(3)
        work.changes = work.structure = 0
        h.paint(0, 5, [0, 1, 2, 4, 5])
        expect(h.onScreen()).toEqual([0, 1, 2, 4, 5])
        expect(work).toEqual({changes: 1, structure: 0, made: work.made})
        h.paint(0, 5, range(0, 5))
        expect(h.spriteOf(3)).toBe(sprite)
        expect(h.onScreen()).toEqual(range(0, 5))
        expect(work.structure).toBe(0)
    })

    it('draws in ordinal order across the wrap, swapping its two containers once a generation', () => {
        const capacity = 4
        const h = harness(capacity)
        const swaps = vi.spyOn(h.layer, 'swapChildren')
        //a window three wide moving forward one ordinal a paint, through ten generations
        for (let low = 0; low < 40; low++) {
            h.paint(low, low + 2, range(low, low + 2))
            expect(h.onScreen()).toEqual(range(low, low + 2))
        }
        //the newest generation goes on top when it changes parity: once every four ordinals
        expect(swaps).toHaveBeenCalledTimes(Math.floor((39 + 2) / capacity))
        //and the pool never needed more than its ring
        expect(spritesUnder(h.layer).length).toBe(2 * capacity)
    })

    it('grows when the window is wider than its room, drawing the same picture', () => {
        const h = harness(4)
        h.paint(0, 3, range(0, 3))
        h.paint(0, 9, range(0, 9))
        expect(h.pool.size).toBeGreaterThanOrEqual(10)
        expect(h.onScreen()).toEqual(range(0, 9))
        const sprites = range(0, 9).map(n => h.spriteOf(n))
        work.changes = work.structure = 0
        h.paint(0, 9, range(0, 9))
        expect(work.changes).toBe(0)
        expect(work.structure).toBe(0)
        expect(range(0, 9).map(n => h.spriteOf(n))).toEqual(sprites)
    })

    it('paints exactly what a pool by draw slot would, whatever the window does', () => {
        //a deterministic walk: forward, backward, jumps, gaps and windows wider than the room
        let seed = 7
        const random = () => {
            seed = (seed * 1103515245 + 12345) % 2147483648
            return seed / 2147483648
        }
        const h = harness(6)
        let low = 0
        for (let step = 0; step < 2000; step++) {
            const move = random()
            if (move < 0.7) low += Math.floor(random() * 3)
            else if (move < 0.85) low = Math.max(0, low - Math.floor(random() * 10))
            else low += Math.floor(random() * 50)
            const width = 1 + Math.floor(random() * (move < 0.98 ? 8 : 30))
            const high = low + width - 1
            const drawn = range(low, high).filter(() => random() < 0.8)
            h.paint(low, high, drawn)
            expect(h.onScreen()).toEqual(drawn)
        }
    })

    it('says which object an ordinal is still drawn with, for an owner that repaints only what changed', () => {
        const h = harness(8)
        //before any paint, and for an ordinal it cannot hold
        expect(h.pool.holding(0)).toBeUndefined()
        expect(h.pool.holding(-1)).toBeUndefined()
        h.paint(0, 4, range(0, 4))
        for (const n of range(0, 4)) expect(h.pool.holding(n)).toBe(h.spriteOf(n))
        expect(h.pool.holding(5)).toBeUndefined()
        //16 shares its place with 0 (2C apart) and is not held by 0's sprite
        expect(h.pool.holding(16)).toBeUndefined()
        //a paint that keeps what it holds - writes nothing to it, shows it - and paints the rest
        work.changes = work.structure = 0
        h.pool.begin(2, 7)
        let kept = 0
        for (const n of range(2, 7)) {
            const held = h.pool.holding(n)
            if (held !== undefined) kept++
            const sprite = h.pool.show(n)
            if (held === undefined) sprite.x = n
            else expect(sprite).toBe(held)
        }
        h.pool.end()
        expect(kept).toBe(3)
        expect(h.onScreen()).toEqual(range(2, 7))
        //5, 6 and 7 placed, 0 and 1 parked: what a paint that wrote every ordinal would have changed
        expect(work).toMatchObject({changes: 5, structure: 0})
        //...and what end() parked is held no more
        expect(h.pool.holding(0)).toBeUndefined()
        expect(h.pool.holding(1)).toBeUndefined()
        expect(h.pool.holding(7)).toBe(h.pool.show(7))
    })

    it('holds nothing after a begin that grew it, so that an owner keeping what it holds paints every ordinal again', () => {
        const h = harness(4)
        h.paint(0, 3, range(0, 3))
        h.pool.begin(0, 9)
        for (const n of range(0, 9)) expect(h.pool.holding(n)).toBeUndefined()
        for (const n of range(0, 9)) h.pool.show(n).x = n
        h.pool.end()
        expect(h.onScreen()).toEqual(range(0, 9))
        for (const n of range(0, 9)) expect(h.pool.holding(n)).toBeDefined()
    })

    it('holds nothing after it is destroyed', () => {
        const h = harness(4)
        h.paint(0, 3, range(0, 3))
        h.pool.destroy()
        for (const n of range(0, 3)) expect(h.pool.holding(n)).toBeUndefined()
    })

    it('destroys its sprites and keeps its two containers', () => {
        const h = harness(4)
        h.paint(0, 3, range(0, 3))
        const halves = [...h.layer.children]
        const sprites = spritesUnder(h.layer)
        h.pool.destroy()
        expect(h.layer.children).toEqual(halves)
        expect(spritesUnder(h.layer)).toEqual([])
        for (const sprite of sprites) expect(sprite.destroyed).toBe(true)
        h.paint(0, 3, range(0, 3))
        expect(h.onScreen()).toEqual(range(0, 3))
    })
})
