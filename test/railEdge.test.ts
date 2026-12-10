import {describe, expect, it} from 'vite-plus/test'
import {railEdge, type Box} from '../src/lib/components/menu/railEdge'

// THE RAIL'S EDGE DRAWING (railEdge): where the line and a tab land, from measured boxes. jsdom
// draws nothing, so how it looks is the browser's to show; what is checked here is that the line is
// on whole device pixels, reaches past the rail's edge, and turns with the portrait bar.

const box = (left: number, top: number, right: number, bottom: number): Box => ({left, top, right, bottom})
// The landscape rail at 3.6rem: its padding box from x 2 (past its 2px border) to 57.59375.
const column = box(2, 0, 57.59375, 360)
const item = {id: 'library', box: box(8.390625, 156.84375, 53.1875, 201.640625)}

/** The points a path goes through: each command's last two numbers (an arc's radii and flags come
 *  before its end point). */
function points(path: string): number[][] {
    return [...path.matchAll(/[MLA]([^MLAZ]*)/g)].map((command) => {
        const numbers = command[1].trim().split(/\s+/).map(Number)
        return numbers.slice(-2)
    })
}

describe('the rail edge drawing', () => {
    it('puts the line on the rail edge device pixel, a whole number of device pixels wide', () => {
        for (const ratio of [1, 1.25, 1.5, 2.25, 2.625]) {
            const {edge} = railEdge({frame: column, length: 360, row: false, ratio, gap: 0, tabs: []})
            // The rail's edge, rounded to the device grid, in the drawing's units.
            const at = Math.round(column.right * ratio) / ratio - column.left
            const width = Math.floor(2 * ratio) / ratio
            expect(edge.x).toBeCloseTo(at - width, 3)
            // Past the edge, so the drawing's own edge cuts it, wherever that is rounded to.
            expect(edge.x + edge.width).toBeGreaterThan(at + 1)
            expect(edge.height).toBe(360)
        }
    })

    it("draws a tab from past the edge round its item's far side, and none for an item not laid out", () => {
        const drawing = railEdge({
            frame: column,
            length: 360,
            row: false,
            ratio: 1,
            gap: 0,
            tabs: [item, {id: 'hidden', box: box(0, 0, 0, 0)}],
        })
        expect(drawing.tabs.map((tab) => tab.id)).toEqual(['library'])
        const [tab] = drawing.tabs
        const edgeX = 58 - column.left
        // The closed side is the item's left, on its device pixel; the fill is inside the line.
        const closed = Math.round(item.box.left) - column.left
        for (const [path, side] of [[tab.outline, closed], [tab.fill, closed + 2]] as const) {
            const xs = points(path).map(([x]) => x)
            expect(Math.max(...xs)).toBeGreaterThan(edgeX)
            expect(Math.min(...xs)).toBeCloseTo(side, 3)
        }
        expect(drawing.origin).toBe(`${edgeX}px 0px`)
    })

    it('turns with the portrait bar: the edge along its top, a tab down round its item', () => {
        const bar = box(0, 702.40625, 390, 760)
        const drawing = railEdge({
            frame: bar,
            length: 390,
            row: true,
            ratio: 2,
            gap: 0,
            tabs: [{id: 'songs', box: box(185.25, 709.796875, 230.046875, 754.59375)}],
        })
        const edgeY = Math.round(bar.top * 2) / 2 - bar.top
        expect(drawing.edge).toMatchObject({x: 0, width: 390})
        // The 2px line, 4 device pixels at 2x, ends 2 units in from the edge.
        expect(drawing.edge.y + drawing.edge.height).toBeCloseTo(edgeY + 2, 3)
        const [originX, originY] = drawing.origin.split(' ').map((value) => Number.parseFloat(value))
        expect(originX).toBe(0)
        expect(originY).toBeCloseTo(edgeY, 3)
        const ys = points(drawing.tabs[0].outline).map(([, y]) => y)
        expect(Math.min(...ys)).toBeLessThan(edgeY)
        expect(Math.max(...ys)).toBeCloseTo(Math.round(754.59375 * 2) / 2 - bar.top, 3)
    })
})
