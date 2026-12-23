// @vitest-environment node
import fs from 'node:fs'
import path from 'node:path'
import {describe, expect, it} from 'vite-plus/test'
import {drawPreview, notoFamiliesFor, pictureSvg, type ReadStaticFile} from '../src/lib/server/previewImage'
import {codePointRanges, OWN_FONT_FILES} from '../src/lib/server/previewFonts'
import {PREVIEW_HEIGHT, PREVIEW_WIDTH} from '../src/lib/server/previewLook'
import {PROFILE_PICTURES} from '@specy/specy-client/music'
import type {PreviewCard} from '../src/lib/music/library/previewCard'

// The drawing of a link preview's picture (src/lib/server/previewImage.ts), in Node, where Takumi
// draws the bytes the Worker answers.

const ROOT = path.resolve(import.meta.dirname, '..')

/** A static file by the address Vite gives it here: its path from the root. */
const readStatic: ReadStaticFile = async (address) => {
    const clean = decodeURIComponent(address.split('?')[0])
    const bytes = fs.readFileSync(clean.startsWith('/@fs/') ? clean.slice('/@fs'.length) : path.join(ROOT, clean))
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}

/** A fetch outside the App, which a card the App's own fonts cover must never make. */
const noFetch: typeof fetch = async (input) => {
    throw new Error(`fetched ${String(input)}`)
}

/** The width and height a JPEG's frame header states. */
function jpegSize(bytes: Uint8Array): {width: number; height: number} | null {
    let at = 2
    while (at + 9 < bytes.length) {
        if (bytes[at] !== 0xff) return null
        const marker = bytes[at + 1]
        if (marker >= 0xc0 && marker <= 0xc2) return {height: (bytes[at + 5] << 8) | bytes[at + 6], width: (bytes[at + 7] << 8) | bytes[at + 8]}
        at += 2 + ((bytes[at + 2] << 8) | bytes[at + 3])
    }
    return null
}

const song: PreviewCard = {
    kind: 'song',
    title: 'Moonlit Path',
    artist: 'The Night Orchestra',
    author: {name: 'Ana', handle: 'ana_plays', picture: 'lyre'},
    instruments: ['Lyre', 'Zither'],
    moreInstruments: 2,
    lengthS: 154,
    complexity: 3,
}

describe('the App\'s own fonts, as a picture is drawn with them', () => {
    it('are the files and the ranges App.css gives Vollkorn and Source Sans 3', () => {
        const css = fs.readFileSync(path.join(ROOT, 'src/lib/css/App.css'), 'utf8')
        const rules = [...css.matchAll(/@font-face\s*\{([\s\S]*?)\}/g)].map(([, rule]) => ({
            family: /font-family:\s*([^;]+);/.exec(rule)?.[1].trim().replace(/^['"]|['"]$/g, ''),
            file: /url\('([^']+)'\)/.exec(rule)?.[1].split('/').pop(),
            range: /unicode-range:\s*([^;]+);/.exec(rule)?.[1].split(/\s+/).join(' ').trim(),
        }))
        const own = rules.filter((rule) => rule.family === 'Vollkorn' || rule.family === 'Source Sans 3')
        expect(own.length).toBeGreaterThan(0)
        expect(OWN_FONT_FILES).toEqual(own)
    })

    it('are all there, each with ranges of code points', () => {
        for (const {file, range} of OWN_FONT_FILES) {
            expect(fs.existsSync(path.join(ROOT, 'src/lib/assets/font', file)), file).toBe(true)
            const ranges = codePointRanges(range)
            expect(ranges.length, file).toBeGreaterThan(0)
            for (const [low, high] of ranges) expect(low <= high && Number.isInteger(low) && Number.isInteger(high), `${file} ${range}`).toBe(true)
        }
        expect(codePointRanges('U+0301, U+0400-045F')).toEqual([[0x301, 0x301], [0x400, 0x45f]])
    })
})

describe('a profile picture', () => {
    it('of every code the Contract has is drawn from the App\'s own drawing, in the colour asked for', () => {
        for (const picture of PROFILE_PICTURES) {
            const svg = pictureSvg(picture, '#123456')
            expect(svg, picture).toMatch(/^<svg[\s\S]*<\/svg>$/)
            expect(svg, picture).not.toContain('currentColor')
            expect(svg, picture).not.toContain('<!--')
            expect(svg, picture).toContain('#123456')
        }
    })
})

describe('the Noto fonts asked of Google', () => {
    it('are those of the scripts the App\'s own fonts lack, and plain Noto Sans for anything else', () => {
        expect(notoFamiliesFor(['月', '光'], '月光')).toEqual(['Noto Sans SC'])
        expect(notoFamiliesFor(['봄', '날'], '봄날')).toEqual(['Noto Sans KR'])
        expect(notoFamiliesFor(['ق', 'م'], 'قمر')).toEqual(['Noto Sans Arabic'])
        expect(notoFamiliesFor(['ⴰ'], 'ⴰ')).toEqual(['Noto Sans'])
        expect(notoFamiliesFor(['月', 'ⴰ'], '月ⴰ')).toEqual(['Noto Sans SC', 'Noto Sans'])
    })

    it('draw Han characters in the Japanese font when the card has kana anywhere, even kana the App\'s fonts were not asked for', () => {
        expect(notoFamiliesFor(['千', '本', '桜', 'ミ'], '千本桜 ミク')).toEqual(['Noto Sans JP'])
        expect(notoFamiliesFor(['千', '本', '桜'], '千本桜 by さくら')).toEqual(['Noto Sans JP'])
    })
})

describe('a picture', () => {
    it('is a JPEG of 1200 by 630, whole, drawn with nothing fetched from outside when the App\'s own fonts cover its card', async () => {
        const {bytes, whole} = await drawPreview(song, readStatic, {fetch: noFetch})
        expect(whole).toBe(true)
        expect([bytes[0], bytes[1]]).toEqual([0xff, 0xd8])
        expect(jpegSize(bytes)).toEqual({width: PREVIEW_WIDTH, height: PREVIEW_HEIGHT})
        expect(bytes.length).toBeGreaterThan(20_000)
        expect(bytes.length).toBeLessThan(200_000)
    })

    it('is the same bytes for the same card, and other bytes for another', async () => {
        const first = await drawPreview(song, readStatic, {fetch: noFetch})
        const again = await drawPreview({...song}, readStatic, {fetch: noFetch})
        const other = await drawPreview({...song, title: 'Moonlit Paths'}, readStatic, {fetch: noFetch})
        expect(Buffer.from(again.bytes).equals(Buffer.from(first.bytes))).toBe(true)
        expect(Buffer.from(other.bytes).equals(Buffer.from(first.bytes))).toBe(false)
    })

    it('is drawn for an author and for a Share Link too, with as little as each may hold', async () => {
        const cards: PreviewCard[] = [
            {kind: 'author', author: {name: 'Ana', handle: 'ana_plays', picture: 'moon'}, description: 'Slow songs.'},
            {kind: 'author', author: {name: null, handle: 'ana_plays', picture: null}, description: ''},
            {kind: 'share', title: 'Paper Boats', handle: 'ana_plays', version: 1},
            {kind: 'share', title: null, handle: null, version: 1},
        ]
        for (const card of cards) {
            const {bytes, whole} = await drawPreview(card, readStatic, {fetch: noFetch})
            expect(whole, JSON.stringify(card)).toBe(true)
            expect(jpegSize(bytes), JSON.stringify(card)).toEqual({width: PREVIEW_WIDTH, height: PREVIEW_HEIGHT})
        }
    })

    it('of a Share Link shows its song\'s facts when it is given them, as a Published Song\'s does, and none otherwise', async () => {
        const card: PreviewCard = {kind: 'share', title: 'Paper Boats', handle: 'ana_plays', version: 1}
        const shareFacts = {instruments: ['Lyre', 'Zither'], moreInstruments: 2, lengthS: 154, complexity: 3} as const
        const bare = await drawPreview(card, readStatic, {fetch: noFetch})
        const none = await drawPreview(card, readStatic, {fetch: noFetch, shareFacts: null})
        const full = await drawPreview(card, readStatic, {fetch: noFetch, shareFacts})
        expect(full.whole).toBe(true)
        expect(jpegSize(full.bytes)).toEqual({width: PREVIEW_WIDTH, height: PREVIEW_HEIGHT})
        expect(Buffer.from(none.bytes).equals(Buffer.from(bare.bytes))).toBe(true)
        expect(Buffer.from(full.bytes).equals(Buffer.from(bare.bytes))).toBe(false)
    })

    it('is still drawn, and said not to be whole, when the font for its script cannot be fetched', async () => {
        const {bytes, whole} = await drawPreview({...song, title: '月光小夜曲'}, readStatic, {fetch: noFetch})
        expect(whole).toBe(false)
        expect(jpegSize(bytes)).toEqual({width: PREVIEW_WIDTH, height: PREVIEW_HEIGHT})
    })
})
