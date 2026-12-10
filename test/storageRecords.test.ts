// songRecords.ts: the split of a song into its light part and its notes, and back (plan
// docs/superpowers/plans/2026-12-09-local-song-storage-implementation.md, task 1.1). Every song a
// library can hold must come back from join(split(song)) as it went in, key for key: the storage
// built on it writes the two parts apart, and a key lost here is a field lost from a player's song.
//
// That a light song cannot be passed where a whole one is written is a compile-time fact, so it is
// asserted where `pnpm run check` sees it: RecordTypeFacts in songRecords.ts. Files under test/ are
// not type-checked.
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {describe, expect, it} from 'vite-plus/test'
import {isNoteField, join, newId, NOTE_FIELDS, split} from '$core/Services/Database/songRecords'
import {buildV4Database, freshV4Name} from './storageV4Fixture'

const HERE = path.dirname(fileURLToPath(import.meta.url))

/** Every `serialized` song of every game's fixtures, named by file. */
function fixtureSongs(): [string, any][] {
    const songs: [string, any][] = []
    const root = path.join(HERE, 'fixtures')
    for (const game of fs.readdirSync(root).sort()) {
        for (const file of fs.readdirSync(path.join(root, game)).sort()) {
            if (!file.endsWith('.json')) continue
            const serialized = JSON.parse(fs.readFileSync(path.join(root, game, file), 'utf8')).serialized
            if (typeof serialized !== 'object' || serialized === null || Array.isArray(serialized)) continue
            if (typeof serialized.name !== 'string' || serialized.type === 'theme') continue
            songs.push([`${game}/${file}`, serialized])
        }
    }
    return songs
}

/** mulberry32: seeded, so every run makes the same songs. */
function seeded(seed: number): () => number {
    let state = seed >>> 0
    return () => {
        state = (state + 0x6d2b79f5) >>> 0
        let t = state
        t = Math.imul(t ^ (t >>> 15), t | 1)
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}

function generatedSong(random: () => number): Record<string, unknown> {
    const pick = <T>(values: readonly T[]): T => values[Math.floor(random() * values.length)]
    const value = (depth: number): unknown => {
        const kind = pick(['number', 'string', 'boolean', 'null', 'undefined', 'array', 'object', 'date'] as const)
        if (kind === 'number') return pick([0, -1, 1.5, random() * 1000, NaN, Infinity])
        if (kind === 'string') return pick(['', 'a', 'tracks', 'é ✓', String(random())])
        if (kind === 'boolean') return random() < 0.5
        if (kind === 'null') return null
        if (kind === 'undefined') return undefined
        if (kind === 'date') return new Date(Math.floor(random() * 2e12))
        if (depth > 2) return []
        if (kind === 'array') return Array.from({length: Math.floor(random() * 4)}, () => value(depth + 1))
        const object: Record<string, unknown> = {}
        for (let i = Math.floor(random() * 4); i > 0; i--) object[pick(['a', 'b', 'notes', 'id', '_light'])] = value(depth + 1)
        return object
    }
    const entries: [string, unknown][] = [
        ['id', pick([newId(), 'x', '42'])],
        ['name', pick(['Song', '', 'Ünïcode ♪'])],
        ['type', pick(['composed', 'recorded', 'vsrg', undefined])],
        ['folderId', pick([null, undefined, newId()])],
        ['data', pick([{isComposed: true, isComposedVersion: true, appName: 'Genshin'}, {appName: 'Sky'}, {}, undefined])],
        ['bpm', pick([220, undefined, '220'])],
        ['pitch', pick(['C', 'D#', undefined])],
        ['version', pick([1, 2, 3, 4, 5, 999, undefined])],
    ]
    if (random() < 0.3) entries.push(['library', pick([undefined, {publishedAs: {id: 'publishedAsSong0001'}}])])
    for (const field of NOTE_FIELDS) {
        if (random() < 0.5) entries.push([field, value(0)])
    }
    for (let i = Math.floor(random() * 5); i > 0; i--) {
        entries.push([pick(['extra', 'trackz', 'Notes', 'reverb', 'instruments', 'breakpoints', `field${i}`]), value(0)])
    }
    // Keys in a random order: nothing may rely on it.
    for (let i = entries.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1))
        ;[entries[i], entries[j]] = [entries[j], entries[i]]
    }
    return Object.fromEntries(entries)
}

const GENERATED = (() => {
    const random = seeded(20261210)
    return Array.from({length: 500}, () => generatedSong(random))
})()

function expectSplitOf(song: Record<string, unknown>) {
    const parts = split(song as any)
    expect(join(parts.song, parts.fields)).toStrictEqual(song)
    expect(Object.keys(parts.song).filter(isNoteField)).toEqual([])
    expect(Object.keys(parts.fields).every(isNoteField)).toBe(true)
    expect(Object.keys(parts.song).length + Object.keys(parts.fields).length).toBe(Object.keys(song).length)
}

describe('join(split(song)) is the song', () => {
    it.each(fixtureSongs())('fixture %s', (_file, song) => {
        expectSplitOf(song)
    })

    it('every song of the v4 fixture', async () => {
        const db = await buildV4Database(freshV4Name('records'), {sameNameLegacy: true})
        let checked = 0
        for (const {_id, ...song} of db.songs) {
            if ('_light' in song) continue
            expectSplitOf(song)
            checked++
        }
        expect(checked).toBe(db.songs.length - 1)
    })

    it('500 generated songs, odd values and keys included', () => {
        const withUndefined = GENERATED.filter(song => Object.values(song).includes(undefined))
        expect(withUndefined.length).toBeGreaterThan(100)
        for (const field of NOTE_FIELDS) {
            expect(GENERATED.some(song => field in song)).toBe(true)
            expect(GENERATED.some(song => !(field in song))).toBe(true)
        }
        for (const song of GENERATED) expectSplitOf(song)
    })

    it('a key whose value is undefined stays an own key, in either part', () => {
        const song = {id: 'a', name: 'x', library: undefined, tracks: undefined, columns: [[0, []]]}
        const parts = split(song as any)
        expect(Object.keys(parts.song)).toEqual(['id', 'name', 'library'])
        expect(Object.keys(parts.fields)).toEqual(['tracks', 'columns'])
        expect(join(parts.song, parts.fields)).toStrictEqual(song)
    })

    it('an own "__proto__" key stays a field and does not become the prototype', () => {
        const song = JSON.parse('{"id": "a", "name": "x", "__proto__": {"polluted": true}, "tracks": []}')
        expect(Object.keys(song)).toContain('__proto__')
        const parts = split(song)
        expect(Object.getPrototypeOf(parts.song)).toBe(Object.prototype)
        expect(Object.keys(parts.song)).toContain('__proto__')
        expect(join(parts.song, parts.fields)).toStrictEqual(song)
    })
})

describe('split', () => {
    it('puts the note fields, and only them, in `fields`', () => {
        const song = {
            id: 'a', name: 'x', bpm: 1,
            tracks: [1], columns: [2], notes: [3], columnTempos: [4], songNotes: [5], composedSong: [6],
        }
        const parts = split(song as any)
        expect(parts.song).toStrictEqual({id: 'a', name: 'x', bpm: 1})
        expect(parts.fields).toStrictEqual({
            tracks: [1], columns: [2], notes: [3], columnTempos: [4], songNotes: [5], composedSong: [6],
        })
    })

    it('gives empty `fields` for a song with no note field', () => {
        const parts = split({id: 'a', name: 'x', data: {}} as any)
        expect(parts.fields).toStrictEqual({})
        expect(parts.song).toStrictEqual({id: 'a', name: 'x', data: {}})
    })

    it('throws for a song carrying `_light`, whatever its value', () => {
        expect(() => split({id: 'a', name: 'x', _light: true} as any)).toThrow()
        expect(() => split({id: 'a', name: 'x', tracks: [], _light: undefined} as any)).toThrow()
    })

    it('copies nothing deeply: both parts hold the song\'s own values', () => {
        const [, fixture] = fixtureSongs().find(([, song]) => Array.isArray(song.tracks))!
        const song = structuredClone(fixture)
        const parts = split(song)
        expect(parts.fields.tracks).toBe(song.tracks)
        expect((parts.song as any).data).toBe(song.data)
        expect(parts.song).not.toBe(song)
        const joined = join(parts.song, parts.fields) as any
        expect(joined.tracks).toBe(song.tracks)
        expect(joined.data).toBe(song.data)
    })

    it('does not change the song it is given', () => {
        const song = structuredClone(GENERATED[0])
        const before = structuredClone(song)
        split(song as any)
        expect(song).toStrictEqual(before)
    })
})

describe('newId', () => {
    // DbInstance.generateId, which the zangodb build made its ids with, called it too; since task
    // 2.11 that handle is under test/zango/ and no App code makes ids any other way.
    it('makes ids in the shape every id the App made has', () => {
        const shape = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}$/
        const ids = new Set(Array.from({length: 1000}, () => newId()))
        expect(ids.size).toBe(1000)
        for (const id of ids) expect(id).toMatch(shape)
    })
})
