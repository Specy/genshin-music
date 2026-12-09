import {describe, expect, it} from 'vite-plus/test'
import {joinShape, type JoinedShapeInput} from '../src/lib/components/utility/joinedShape'

// A 32px round button, its list 6px under it, 200 wide and 150 tall, its right edge 20px past the
// button's: what the Zen Keyboard's pitch select draws (at a scale of 1, jsdom's).
const below: JoinedShapeInput = {
    button: {left: 300, top: 10, right: 332, bottom: 42},
    buttonRadius: 16,
    panel: {left: 152, top: 48, right: 352, bottom: 198},
    up: false,
    border: 1,
    radius: 8,
}

// The same list above its button.
const above: JoinedShapeInput = {
    ...below,
    button: {left: 300, top: 300, right: 332, bottom: 332},
    panel: {left: 152, top: 144, right: 352, bottom: 294},
    up: true,
}

/** Where a box of the shape is in the window: the shape's box is placed from the panel's padding
 *  box, inside its 1px border. */
function inWindow(input: JoinedShapeInput, shape: NonNullable<ReturnType<typeof joinShape>>, box: {left: number; top: number}) {
    return {
        left: input.panel.left + 1 + shape.box.left + box.left,
        top: input.panel.top + 1 + shape.box.top + box.top,
    }
}

describe('joinShape: a button and its open panel as one shape', () => {
    it('is none where the panel does not span its button, or reaches into it', () => {
        expect(joinShape({...below, panel: {...below.panel, right: 320}})).toBeNull()
        expect(joinShape({...below, panel: {...below.panel, left: 310}})).toBeNull()
        expect(joinShape({...below, panel: {...below.panel, top: 20}})).toBeNull()
        expect(joinShape(below)).not.toBeNull()
    })

    it("draws the button's face where the button is", () => {
        for (const input of [below, above]) {
            const shape = joinShape(input)!
            expect(inWindow(input, shape, shape.face)).toEqual({left: input.button.left, top: input.button.top})
            expect(shape.face.width).toBe(32)
            expect(shape.face.height).toBe(32)
        }
    })

    it('casts its shadow from the panel, open all the way', () => {
        const shape = joinShape(below)!
        expect(inWindow(below, shape, shape.panel)).toEqual({left: 152, top: 48})
        expect(shape.panel.width).toBe(200)
        expect(shape.panel.height).toBe(150)
        expect(shape.hidden).toEqual({left: 0, top: 0, right: 0, bottom: 0})
    })

    it('is one closed outline, its glass clipped to the same one', () => {
        const shape = joinShape(below)!
        for (const path of [shape.edge, shape.clip]) {
            expect(path.startsWith('M ')).toBe(true)
            expect(path.endsWith(' Z')).toBe(true)
            expect(path.match(/M /g)).toHaveLength(1)
        }
    })

    it("keeps the panel's shadow off the shape: a panel above its button casts it down on the button", () => {
        for (const input of [below, above]) {
            const shape = joinShape(input)!
            // Round the panel, past where its shadow reaches, less the whole shape (evenodd).
            expect(shape.panel.clip.match(/M /g)).toHaveLength(2)
            expect(shape.panel.clip.startsWith('M -64 -64 H 264 V 214 H -64 Z M ')).toBe(true)
        }
    })

    it('grows out of its button: not yet open, the panel is the width of the button at its edge', () => {
        for (const input of [below, above]) {
            const shape = joinShape(input, 0)!
            const panel = inWindow(input, shape, shape.panel)
            expect(panel.left).toBe(input.button.left)
            expect(shape.panel.width).toBe(32)
            // At the panel's edge on the button's side, as thin as its two borders.
            expect(shape.panel.height).toBe(2)
            expect(panel.top).toBe(input.up ? input.panel.bottom - 2 : input.panel.top)
            // What is not open yet hides the rows: all but the strip at the button's side.
            expect(shape.hidden.left).toBe(148)
            expect(shape.hidden.right).toBe(20)
            expect(input.up ? shape.hidden.bottom : shape.hidden.top).toBe(0)
            expect(input.up ? shape.hidden.top : shape.hidden.bottom).toBe(148)
        }
    })

    it('rounds the corners beside the neck: the curve where there is room for it, the least corner past it', () => {
        const shape = joinShape(below)!
        // 20px beside the button on the right: the 3.2px least corner, then the 10px curve, then
        // the rest of the room to the panel's own 8px radius.
        expect(shape.cornerRight).toBe(8)
        // 148px on the left: the same.
        expect(shape.cornerLeft).toBe(8)
        const tight = joinShape({...below, panel: {...below.panel, right: 334}})!
        // 2px beside it: too little for a curve, the corner as round as the room.
        expect(tight.cornerRight).toBe(2)
    })

    it('curves out no further than it is given: the gap under a field, keeping off the field', () => {
        // 12px beside the button on the right: an 8.8px curve and the 3.2px least corner, or, the
        // curve held to 4px, the panel's own 8px corner after it.
        const roomy = {...below, panel: {...below.panel, right: 344}}
        expect(joinShape(roomy)!.cornerRight).toBeCloseTo(3.2)
        expect(joinShape({...roomy, flare: 4})!.cornerRight).toBe(8)
    })

    it("rounds the button's far corners each as given: square where a field goes on, round at its end", () => {
        const arcs = (input: JoinedShapeInput) => joinShape(input)!.edge.match(/ A /g)?.length
        // Every corner of the outline round: the button's two, the neck's two, the panel's four.
        expect(arcs(below)).toBe(8)
        expect(arcs({...below, buttonRadius: {left: 16, right: 16}})).toBe(8)
        expect(joinShape({...below, buttonRadius: {left: 16, right: 16}})!.edge).toBe(joinShape(below)!.edge)
        // Square on its left.
        expect(arcs({...below, buttonRadius: {left: 0, right: 8}})).toBe(7)
    })

    it('is cut off above a line its button has scrolled under: the glass starts there, the shadow under it', () => {
        const whole = joinShape(below)!
        // A sticky header's bottom at 30, across the button (10 to 42).
        const cut = joinShape({...below, cut: 30})!
        // The shape's box starts a pixel over the button (9): the line 21px into it.
        expect(cut.cut).toBe(21)
        expect(cut.glassTop).toBe(21)
        expect(whole.cut).toBeNull()
        expect(whole.glassTop).toBe(-24)
        // The outline is the same; the glass's clip is moved up with its box, which starts lower.
        expect(cut.edge).toBe(whole.edge)
        expect(cut.clip).not.toBe(whole.clip)
        expect(joinShape({...below, cut: 30 - 45})!.clip).toBe(whole.clip)
        // Above the shape, nothing is cut.
        expect(joinShape({...below, cut: 5})!.cut).toBeNull()
        // Below the panel's top (48), the shadow's clip starts at the line, not 64px above it.
        const lower = joinShape({...below, cut: 80})!
        expect(lower.panel.clip.startsWith('M -64 32 ')).toBe(true)
        expect(whole.panel.clip.startsWith('M -64 -64 ')).toBe(true)
    })
})
