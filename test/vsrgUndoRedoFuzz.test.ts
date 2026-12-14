import {describe, expect, it} from 'vite-plus/test'
import {INSTRUMENTS, INSTRUMENTS_DATA, PITCHES, RecordedNote, VsrgHitObject, VsrgSong, VsrgTrack} from './imports'
import {buildRecordedSong} from './builders'
import {nominalToNumber} from '$core/Songs/noteIds'
import type {Pitch} from '$core/legacyConfig'

/**
 * RANDOMIZED HISTORY WALKS over the delta undo recorded inside VsrgSong (ADR-0030), the twin of
 * test/undoRedoFuzz.test.ts. The table in test/vsrgUndoRedo.test.ts proves each mutator inverts
 * ALONE; this file is about SEQUENCES - a hit-object array a later Step replaced again, a field
 * folded inside a group while the same object was removed and put back, a track deleted under hit
 * objects another Step edited, an instrument replaced while its notes moved.
 *
 * The method: build a song, apply random edits (some grouped into one Step the way the page will
 * group a drag, a held key or a take, some no-ops), remember the song's fingerprint at every
 * history POSITION, and walk undo/redo at random, demanding the fingerprint of every position
 * visited. An edit made partway down the history kills the redo branch, and the shadow drops it
 * the same way.
 *
 * The fingerprint is serialize() (which writes hit objects in array order) plus object IDENTITY of
 * every track, instrument, hit object and `notes` array, and each hit object's `isHeld`: undo must
 * put back the very objects, which is what the by-reference rule promises the page.
 *
 * Seeded, one seed per `it`, so a failure names its run and re-running reproduces it.
 */

function mulberry32(seed: number): () => number {
    let state = seed >>> 0
    return () => {
        state = (state + 0x6d2b79f5) | 0
        let t = Math.imul(state ^ (state >>> 15), 1 | state)
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}

class Rng {
    #next: () => number

    constructor(seed: number) {
        this.#next = mulberry32(seed)
    }

    /** Inclusive at both ends. */
    int(min: number, max: number): number {
        if (max <= min) return min
        return min + Math.floor(this.#next() * (max - min + 1))
    }

    chance(probability: number): boolean {
        return this.#next() < probability
    }

    pick<T>(items: readonly T[]): T {
        return items[this.int(0, items.length - 1)]
    }
}

function noteOf(button: number): number {
    const notes = INSTRUMENTS_DATA[INSTRUMENTS[0]].notes
    return nominalToNumber(INSTRUMENTS[0], 'C', notes[button % notes.length].nominal)
}

const objectIds = new WeakMap<object, number>()
let nextObjectId = 0
function objectId(object: object): number {
    let id = objectIds.get(object)
    if (id === undefined) {
        id = nextObjectId++
        objectIds.set(object, id)
    }
    return id
}

function fingerprint(song: VsrgSong): string {
    return JSON.stringify({
        song: song.serialize(),
        live: song.tracks.map(track => ({
            track: objectId(track),
            instrument: objectId(track.instrument),
            hitObjects: track.hitObjects.map(hitObject => [objectId(hitObject), objectId(hitObject.notes), hitObject.isHeld]),
        })),
        modifiers: objectId(song.trackModifiers),
        breakpoints: objectId(song.breakpoints),
    })
}

/** A time on a 250 ms grid, sometimes past the song's end so a placement grows it. */
function time(rng: Rng, song: VsrgSong): number {
    return rng.int(0, Math.floor((song.duration + 2000) / 250)) * 250
}

function anyHitObject(rng: Rng, song: VsrgSong): {track: number, hitObject: VsrgHitObject} | null {
    const tracks = song.tracks.map((track, index) => ({track, index})).filter(({track}) => track.hitObjects.length > 0)
    if (tracks.length === 0) return null
    const {track, index} = rng.pick(tracks)
    return {track: index, hitObject: rng.pick(track.hitObjects)}
}

function makeSong(rng: Rng): VsrgSong {
    const song = new VsrgSong('fuzz')
    song.set({bpm: 120, keys: 6, duration: 8000})
    song.addTrack(INSTRUMENTS[0])
    song.addTrack(INSTRUMENTS[1])
    song.setTrackField(1, {pitch: 'D'})
    for (let i = 0; i < 20; i++) {
        const hitObject = song.createHitObjectInTrack(rng.int(0, 1), rng.int(0, 31) * 250, rng.int(0, 5))
        song.toggleNoteInHitObject(hitObject, noteOf(rng.int(0, 20)))
    }
    song.setBreakpoint(2000, true)
    song.setAudioSong(Object.assign(buildRecordedSong(), {id: 'fuzz-background'}))
    return song
}

type Op = (rng: Rng, song: VsrgSong) => void

/** Every recorded mutator, by weight of how often the page makes the edit. */
const OPS: [weight: number, op: Op][] = [
    [6, (rng, song) => void song.createHitObjectInTrack(rng.int(0, song.tracks.length - 1), time(rng, song), rng.int(0, 5))],
    [3, (rng, song) => void song.createHeldHitObject(rng.int(0, song.tracks.length - 1), time(rng, song), rng.int(0, 5))],
    [2, (rng, song) => song.addHitObjectInTrack(rng.int(0, song.tracks.length - 1), new VsrgHitObject(rng.int(0, 5), time(rng, song)))],
    [4, (rng, song) => {
        const picked = anyHitObject(rng, song)
        if (picked) song.removeHitObjectInTrack(picked.track, picked.hitObject)
    }],
    [2, (rng, song) => {
        const picked = anyHitObject(rng, song)
        if (picked) song.removeHitObjectInTrackAtTimestamp(picked.track, picked.hitObject.timestamp, picked.hitObject.index)
    }],
    [2, (rng, song) => song.removeHitObjectsBetween(time(rng, song), time(rng, song), rng.chance(0.5) ? rng.int(0, 5) : undefined)],
    [3, (rng, song) => {
        //a drag: many moves and the release's clearing of what it landed on, one group
        const picked = anyHitObject(rng, song)
        if (!picked) return
        song.beginGroup()
        const moves = rng.int(1, 12)
        for (let i = 0; i < moves; i++) song.moveHitObject(picked.hitObject, time(rng, song), rng.int(0, 5))
        const {timestamp, holdDuration, index} = picked.hitObject
        song.getHitObjectsBetween(timestamp, timestamp + holdDuration, index).forEach((track, i) => track.forEach(other => {
            if (other !== picked.hitObject) song.removeHitObjectInTrackAtTimestamp(i, other.timestamp, other.index)
        }))
        song.endGroup()
    }],
    [2, (rng, song) => {
        //a lone move, outside any group
        const picked = anyHitObject(rng, song)
        if (picked) song.moveHitObject(picked.hitObject, time(rng, song), rng.int(0, 5))
    }],
    [3, (rng, song) => {
        //a held key, frame by frame
        const picked = anyHitObject(rng, song)
        if (!picked) return
        song.beginGroup()
        const frames = rng.int(1, 30)
        for (let frame = 1; frame <= frames; frame++) song.extendHeldHitObject(picked.hitObject, frame * 16)
        song.endGroup()
    }],
    [2, (rng, song) => {
        //a take: placements and holds across tracks while playing
        song.beginGroup()
        const taps = rng.int(1, 8)
        for (let i = 0; i < taps; i++) {
            const hitObject = song.createHeldHitObject(rng.int(0, song.tracks.length - 1), time(rng, song), rng.int(0, 5))
            if (rng.chance(0.5)) song.extendHeldHitObject(hitObject, rng.int(1, 20) * 25)
        }
        song.endGroup()
    }],
    [3, (rng, song) => {
        const picked = anyHitObject(rng, song)
        if (picked) song.setHeldHitObjectTail(picked.track, picked.hitObject, rng.int(-8, 8) * 250)
    }],
    [3, (rng, song) => {
        const picked = anyHitObject(rng, song)
        if (picked) song.toggleNoteInHitObject(picked.hitObject, noteOf(rng.int(0, 20)))
    }],
    [1, (rng, song) => void song.addTrack(rng.pick(INSTRUMENTS))],
    [1, (rng, song) => {
        if (song.tracks.length > 1) song.deleteTrack(rng.int(0, song.tracks.length - 1))
    }],
    [1, (rng, song) => {
        const index = rng.int(0, song.tracks.length - 1)
        const track = new VsrgTrack(rng.pick(INSTRUMENTS), 'swapped', [new VsrgHitObject(rng.int(0, 5), time(rng, song))])
        song.setTrack(index, track)
    }],
    [3, (rng, song) => {
        const index = rng.int(0, song.tracks.length - 1)
        const which = rng.int(0, 4)
        if (which === 0) song.setTrackField(index, {color: rng.pick(['#ff0000', '#00ff00', '#0000ff'])})
        if (which === 1) song.setTrackField(index, {name: rng.pick(INSTRUMENTS)})
        if (which === 2) song.setTrackField(index, {pitch: rng.chance(0.3) ? '' : rng.pick(PITCHES) as Pitch})
        if (which === 3) song.setTrackField(index, {alias: rng.pick(['', 'a', 'b'])})
        if (which === 4) {
            //a slider drag
            song.beginGroup()
            const steps = rng.int(1, 10)
            for (let i = 0; i < steps; i++) song.setTrackField(index, {volume: rng.int(0, 125)})
            song.endGroup()
        }
    }],
    [2, (rng, song) => song.changeBasepoint('song', rng.pick(PITCHES) as Pitch)],
    [1, (rng, song) => song.changeBasepoint(rng.int(0, song.tracks.length - 1), rng.pick(PITCHES) as Pitch)],
    [1, (rng, song) => song.applyBasepointChange(rng.chance(0.5) ? 'song' : 0, rng.pick(PITCHES) as Pitch, rng.pick(PITCHES) as Pitch)],
    [2, (rng, song) => song.setBreakpoint(time(rng, song), rng.chance(0.6))],
    [1, (_rng, song) => song.validateBreakpoints()],
    [1, (rng, song) => song.setTrackModifier(rng.int(0, 2), {muted: rng.chance(0.5), hidden: rng.chance(0.5)})],
    [1, (rng, song) => song.changeKeys(rng.chance(0.5) ? 4 : 6)],
    [2, (rng, song) => song.setDuration(song.duration + rng.pick([-1000, 1000]))],
    [1, (rng, song) => song.setBpm(rng.int(60, 200))],
    [1, (rng, song) => song.setDifficulty(rng.int(1, 10))],
    [1, (rng, song) => {
        const background = rng.chance(0.3)
            ? null
            : Object.assign(buildRecordedSong(), {id: `background-${rng.int(0, 3)}`})
        const notes = [new RecordedNote(noteOf(0), rng.int(0, 16) * 1000, 0, 0)]
        const which = rng.int(0, 2)
        if (which === 0) song.setBackgroundSong(background, notes)
        if (which === 1) song.setAudioSong(background)
        if (which === 2) song.setDurationFromNotes(notes)
    }],
]

const TOTAL_WEIGHT = OPS.reduce((sum, [weight]) => sum + weight, 0)

function randomOp(rng: Rng): Op {
    let roll = rng.int(0, TOTAL_WEIGHT - 1)
    for (const [weight, op] of OPS) {
        if (roll < weight) return op
        roll -= weight
    }
    return OPS[0][1]
}

/**
 * One walk. `positions[k]` is the fingerprint with k Steps on the undo stack; `depth` is where the
 * history stands. An edit that landed a Step (told by the history's top Step changing) truncates
 * the shadow at `depth`, as the cleared redo branch does; one that landed none must have changed
 * nothing.
 */
function walk(seed: number, edits: number) {
    const rng = new Rng(seed)
    const song = makeSong(rng)
    const history = song.attachHistory()
    const positions = [fingerprint(song)]
    let depth = 0
    let steps = 0
    for (let i = 0; i < edits; i++) {
        const roll = rng.int(0, 9)
        if (roll < 6) {
            const top = history.lastStep
            randomOp(rng)(rng, song)
            const now = fingerprint(song)
            if (history.lastStep !== top && history.lastStep !== null) {
                positions.length = depth + 1
                positions.push(now)
                depth++
                steps++
            } else {
                expect(now).toBe(positions[depth])
            }
        } else if (roll < 8) {
            const memo = song.undo()
            if (depth === 0) {
                expect(memo).toBeNull()
                continue
            }
            expect(memo).not.toBeNull()
            depth--
            expect(fingerprint(song)).toBe(positions[depth])
        } else {
            const memo = song.redo()
            if (depth === positions.length - 1) {
                expect(memo).toBeNull()
                continue
            }
            expect(memo).not.toBeNull()
            depth++
            expect(fingerprint(song)).toBe(positions[depth])
        }
    }
    //and the whole way down and back up, every position once more
    while (depth > 0) {
        song.undo()
        depth--
        expect(fingerprint(song)).toBe(positions[depth])
    }
    expect(song.undo()).toBeNull()
    while (depth < positions.length - 1) {
        song.redo()
        depth++
        expect(fingerprint(song)).toBe(positions[depth])
    }
    expect(song.redo()).toBeNull()
    return steps
}

describe('random VsrgSong edit, undo and redo walks restore every position they visit', () => {
    for (let seed = 1; seed <= 24; seed++) {
        it(`seed ${seed}`, () => {
            //the walk must have done something worth checking
            expect(walk(seed, 160)).toBeGreaterThan(10)
        })
    }
})
