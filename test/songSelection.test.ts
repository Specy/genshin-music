import {describe, expect, it} from 'vite-plus/test'
import {byPlace, folderTick, listedWithTicked, stillTicked} from '../src/lib/components/songSelection'
import {SongSelection} from '../src/lib/components/songSelection.svelte'

// The Selection of a Songs Panel (CONTEXT.md, "Selection"; docs/superpowers/plans/2026-12-04-song-selection.md):
// its plain helpers, and the state the panel keeps it in.

const song = (id: string | null, name = id ?? 'unsaved') => ({id, name})

describe('folderTick', () => {
    it('is all, some or none of the listed songs', () => {
        const ticked = new Set(['a', 'b'])
        expect(folderTick(['a', 'b'], ticked)).toBe('all')
        expect(folderTick(['a', 'b', 'c'], ticked)).toBe('some')
        expect(folderTick(['c', 'd'], ticked)).toBe('none')
    })

    it('is none for a folder that lists no song, and leaves unsaved songs out', () => {
        expect(folderTick([], new Set(['a']))).toBe('none')
        expect(folderTick(['a', null], new Set(['a']))).toBe('all')
    })
})

describe('stillTicked', () => {
    it('keeps only the ticked songs that still exist, in the order they were ticked', () => {
        expect(stillTicked(['c', 'gone', 'a'], new Set(['a', 'b', 'c']))).toEqual(['c', 'a'])
        expect(stillTicked([], new Set(['a']))).toEqual([])
    })
})

describe('listedWithTicked', () => {
    const songs = [song('a'), song('b'), song('c'), song('d'), song(null)]

    it('lists the songs that pass, then the ticked ones that do not, in the panel order', () => {
        const passing = [songs[2], songs[0]]
        const listed = listedWithTicked(songs, passing, new Set(['d', 'b', 'a']))
        expect(listed.map(s => s.id)).toEqual(['c', 'a', 'b', 'd'])
    })

    it('lists only what passes when nothing outside it is ticked', () => {
        const passing = [songs[1]]
        expect(listedWithTicked(songs, passing, new Set(['b']))).toEqual(passing)
        expect(listedWithTicked(songs, passing, new Set())).toEqual(passing)
    })

    it('never lists a ticked song the panel does not list at all', () => {
        // `songs` is what the panel may list: an excluded kind is not in it.
        expect(listedWithTicked(songs, [], new Set(['excluded'])).map(s => s.id)).toEqual([])
    })
})

describe('byPlace', () => {
    it('splits the ticked songs into those only on this device and those in the account', () => {
        const inAccount = new Map([['b', {}], ['d', {}]])
        expect(byPlace(['a', 'b', 'c', 'd'], inAccount)).toEqual({device: ['a', 'c'], account: ['b', 'd']})
        expect(byPlace([], inAccount)).toEqual({device: [], account: []})
    })
})

describe('SongSelection', () => {
    it('starts with only the songs given ticked, and closes with none', () => {
        const selection = new SongSelection()
        expect(selection.active).toBe(false)
        selection.start(['a'], 'menu')
        expect(selection.active).toBe(true)
        expect([...selection.ticked]).toEqual(['a'])
        selection.setMany(['b', 'c'], true)
        selection.start(['d'], 'menu')
        expect([...selection.ticked]).toEqual(['d'])
        selection.close()
        expect(selection.active).toBe(false)
        expect(selection.ticked.size).toBe(0)
    })

    it('counts each Selection opened and closed, so an action can tell its own from a later one', () => {
        const selection = new SongSelection()
        selection.start(['a'], 'menu')
        const first = selection.generation
        selection.toggle('b')
        selection.setMany(['c'], true)
        expect(selection.generation).toBe(first)
        selection.close()
        expect(selection.generation).not.toBe(first)
        selection.start(['d'], 'menu')
        const second = selection.generation
        expect(second).not.toBe(first)
        selection.start(['e'], 'menu')
        expect(selection.generation).not.toBe(second)
    })

    it('toggles one song and sets many, and stays open with none ticked', () => {
        const selection = new SongSelection()
        selection.start(['a'], 'menu')
        selection.toggle('b')
        expect(selection.has('b')).toBe(true)
        selection.toggle('a')
        expect(selection.has('a')).toBe(false)
        selection.setMany(['a', 'c'], true)
        expect([...selection.ticked].sort()).toEqual(['a', 'b', 'c'])
        selection.setMany(['a', 'b', 'c'], false)
        expect(selection.ticked.size).toBe(0)
        expect(selection.active).toBe(true)
    })
})
