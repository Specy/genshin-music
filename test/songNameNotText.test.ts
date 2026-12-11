// A stored song whose `name` is not text. Song.name is `$state`, so a name that is an object or an
// array becomes a reactive proxy when the song is read, `serialize()` hands that proxy out, and
// IndexedDB refuses the record (DataCloneError): the song opens and can never be saved again. Found
// by the storage fuzz (2026-12-11). The same holds for every `$state` field a stored record can
// fill with something that is not a plain value: `id` and `folderId`.
//
// What is asserted: whatever a stored record holds there, the song read from it serializes to
// something IndexedDB takes (structuredClone is the same algorithm), its name is text, and a song
// with an ordinary name, id and folder is read exactly as before.
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {describe, expect, it} from 'vite-plus/test'
import {songService} from './imports'
import {readFixture} from './golden'

const HERE = path.dirname(fileURLToPath(import.meta.url))

type AnySong = Record<string, any>

function oldest(file: string): AnySong {
    const content = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'test-songs', file), 'utf8'))
    return Array.isArray(content) ? content[0] : content
}

/** A stored song of each kind and of the oldest format, fresh each time: parseSong writes on its input. */
const KINDS: [string, () => AnySong][] = [
    ['a composed song', () => structuredClone(readFixture('composed-song-v5').serialized)],
    ['a recorded song', () => structuredClone(readFixture('recorded-song-v4').serialized)],
    ['a VSRG chart', () => structuredClone(readFixture('vsrg-song-v3').serialized)],
    ['a composed song of the oldest format', () => oldest('old-format-composed.json')],
    ['a recorded song of the oldest format', () => oldest('old-format-recorded.json')],
]

/** What a stored `name` can be, and the name the song read from it has. */
const NAMES: [string, unknown, string][] = [
    ['an object', {}, 'Untitled'],
    ['an object with fields', {first: 'A', second: ['b']}, 'Untitled'],
    ['an array', ['a', 'b'], 'Untitled'],
    ['a number', 42, '42'],
    ['not a number', Number.NaN, 'Untitled'],
    ['true', true, 'Untitled'],
    ['null', null, 'Untitled'],
    ['undefined', undefined, 'Untitled'],
]

function read(stored: AnySong) {
    return songService.parseSong({...stored} as never)
}

describe('a stored song whose name is not text', () => {
    for (const [kind, make] of KINDS) {
        for (const [what, name, expected] of NAMES) {
            it(`${kind} named ${what} is read with a name that is text, and can be stored again`, () => {
                const song = read({...make(), name})
                expect(typeof song.name).toBe('string')
                expect(song.name).toBe(expected)
                const serialized = song.serialize() as AnySong
                expect(typeof serialized.name).toBe('string')
                expect(serialized.name).toBe(expected)
                // IndexedDB stores by structured clone: what it refuses, this refuses.
                expect(() => structuredClone(serialized)).not.toThrow()
            })
        }
    }

    it('a missing name is "Untitled", as before', () => {
        for (const [, make] of KINDS) {
            const stored = make()
            delete stored.name
            expect(read(stored).name).toBe('Untitled')
        }
    })
})

describe('a stored song whose id or folder is not a plain value', () => {
    const NOT_PLAIN: [string, unknown][] = [
        ['an object', {}],
        ['an array', ['x']],
    ]
    for (const [kind, make] of KINDS.slice(0, 3)) {
        for (const [what, value] of NOT_PLAIN) {
            it(`${kind} whose folder is ${what} is in no folder, and can be stored again`, () => {
                const song = read({...make(), folderId: value})
                expect(song.folderId).toBeNull()
                expect(() => structuredClone(song.serialize())).not.toThrow()
            })

            it(`${kind} whose id is ${what} has no id, and can be stored again`, () => {
                const song = read({...make(), id: value})
                expect(song.id).toBeNull()
                expect(() => structuredClone(song.serialize())).not.toThrow()
            })
        }
    }
})

describe("a stored VSRG chart whose own fields hold an object", () => {
    const chart = () => structuredClone(readFixture('vsrg-song-v3').serialized) as AnySong
    // Each is `$state` on the chart, with the value a chart has when its record says nothing.
    const FIELDS: [string, unknown][] = [
        ['audioSongId', null],
        ['duration', 60000],
        ['keys', 4],
        ['difficulty', 5],
        ['snapPoint', 1],
    ]
    for (const [field, otherwise] of FIELDS) {
        for (const value of [{}, ['x']]) {
            it(`${field} as ${Array.isArray(value) ? 'an array' : 'an object'} is read as a chart with none, and can be stored again`, () => {
                const song = read({...chart(), [field]: value}) as unknown as AnySong
                expect(song[field]).toBe(otherwise)
                expect(() => structuredClone(song.serialize())).not.toThrow()
            })
        }

        it(`${field} keeps the value an ordinary record has`, () => {
            const stored = chart()
            const song = read(stored) as unknown as AnySong
            expect(song[field]).toBe(stored[field] ?? otherwise)
        })
    }
})

describe('a stored song with an ordinary name, id and folder', () => {
    for (const [kind, make] of KINDS.slice(0, 3)) {
        it(`${kind} keeps them as they are`, () => {
            const song = read({...make(), name: 'A song', id: 'song-id', folderId: 'folder-id'})
            expect(song.name).toBe('A song')
            expect(song.id).toBe('song-id')
            expect(song.folderId).toBe('folder-id')
            const serialized = song.serialize() as AnySong
            expect(serialized.name).toBe('A song')
            expect(serialized.id).toBe('song-id')
            expect(serialized.folderId).toBe('folder-id')
        })

        it(`${kind} with an empty name keeps it empty`, () => {
            expect(read({...make(), name: ''}).name).toBe('')
        })

        it(`${kind} with no folder is in none`, () => {
            const song = read({...make(), folderId: null})
            expect(song.folderId).toBeNull()
        })
    }
})
