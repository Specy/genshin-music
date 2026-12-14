import {describe, expect, it} from 'vite-plus/test'
import {
    INSTRUMENTS,
    INSTRUMENTS_DATA,
    RecordedNote,
    VsrgHitObject,
    VsrgSong,
    VsrgTrack,
    VsrgTrackModifier,
} from './imports'
import {buildRecordedSong} from './builders'
import {instanceCallables} from './reflect'
import {NO_PLACE} from '$core/Songs/VsrgSong.svelte'
import {nominalToNumber} from '$core/Songs/noteIds'
import {variantSettingOf} from '$lib/games/instrumentSettings'

/**
 * THE NO-DATA-LOSS GATE for the delta undo recorded inside VsrgSong (ADR-0030, the VSRG twin of
 * test/undoRedo.test.ts). One row per recorded mutator, driven through the same four beats:
 *
 *      do → undo (= pre) → redo (= post) → undo (= pre)
 *
 * compared through serialize() deep-equality - which, unlike ComposedSong's, writes every track's
 * hit objects in ARRAY order, so it sees the exact order copy-on-write exists to restore - and
 * through an IDENTITY fingerprint: the same track, hit-object and InstrumentData objects must come
 * back, not equal copies, because the page holds hit objects by reference (selectedHitObject) and
 * ADR-0013's by-reference rule is what promises it. The fourth beat catches a delta whose
 * by-reference payload redo consumed instead of re-installing.
 *
 * Structural, not anecdotal: the bottom of this file enumerates the class's callable surface and
 * fails when a mutator has no row here and is not declared as a reader, a non-recording writer,
 * the machinery itself or a TS-private step.
 *
 * The no-op table is the mirror image: a call that changed nothing must record NOTHING, because
 * UndoHistory clears the redo branch on a Step's first delta.
 *
 * Below the tables: folding (a drag, a held key, a take), the cross-track removals of a hold's
 * tail, groups, the memo, strand(), and the paths that must never carry a history.
 */

/** Note Number of a button on the game's default instrument, at the fixture's Basepoint of C. */
function idOf(button: number): number {
    return nominalToNumber(INSTRUMENTS[0], 'C', INSTRUMENTS_DATA[INSTRUMENTS[0]].notes[button].nominal)
}

/**
 * A semitone above the default instrument's first button, which no button of it sounds in either
 * game: a STRANDED note, which every rewrite must carry.
 */
const STRANDED_ID = idOf(0) + 1

/** By capability, never by game id: the instrument (if any) whose config declares a Variant. */
const VARIANT = INSTRUMENTS.find((name: string) => variantSettingOf(name) !== undefined)
const VARIANT_ID = VARIANT ? variantSettingOf(VARIANT)!.id : ''
const VARIANT_OTHER = VARIANT
    ? variantSettingOf(VARIANT)!.definition.options.find(option => option.id !== variantSettingOf(VARIANT)!.definition.default)!.id
    : ''

/** The background song the setAudioSong rows pick. It needs an id: a null one matches audioSongId. */
function backgroundSong() {
    const song = buildRecordedSong()
    song.id = 'background-2'
    return song
}

/** The hit object at (track, time, lane) of the fixture - a row's way to name one. */
function at(song: VsrgSong, track: number, timestamp: number, lane: number): VsrgHitObject {
    const hitObject = song.getHitObjectInTrack(track, timestamp, lane)
    if (hitObject === null) throw new Error(`no hit object at ${track}/${timestamp}/${lane}`)
    return hitObject
}

/**
 * The rich fixture the table runs against: three tracks (one overriding the Basepoint), taps and
 * holds with notes, a stranded note, a track whose array is OUT OF ORDER (moveHitObject leaves it
 * so on purpose), hit objects on the same lane in different tracks (what a hold's tail removes),
 * breakpoints, two track modifiers, a background song id, and non-default scalars.
 *
 * Built BEFORE attachHistory(): construction is the "no history, no recording" path, so nothing
 * here can leave a Step for beat one to mistake for the op under test.
 */
function makeSong(): VsrgSong {
    const song = new VsrgSong('vsrg undo table')
    song.set({bpm: 140, keys: 6, duration: 10000, difficulty: 7})
    song.addTrack(INSTRUMENTS[0])
    song.addTrack(INSTRUMENTS[1])
    song.addTrack(INSTRUMENTS[0])
    song.setTrackField(1, {pitch: 'D', alias: 'over', volume: 80})
    const tap = song.createHitObjectInTrack(0, 1000, 0)
    song.toggleNoteInHitObject(tap, idOf(0))
    song.toggleNoteInHitObject(tap, idOf(4))
    const hold = song.createHeldHitObject(0, 2000, 1)
    song.setHeldHitObjectTail(0, hold, 400)
    song.toggleNoteInHitObject(hold, idOf(2))
    song.createHitObjectInTrack(0, 2800, 1)
    const stranded = song.createHitObjectInTrack(0, 3000, 2)
    song.toggleNoteInHitObject(stranded, STRANDED_ID)
    //out of order: the object at the end of track 0's array now starts before every other one
    const moved = song.createHitObjectInTrack(0, 5000, 3)
    song.moveHitObject(moved, 500, 3)
    const covered = song.createHitObjectInTrack(1, 2500, 1)
    song.toggleNoteInHitObject(covered, idOf(1))
    song.toggleNoteInHitObject(song.createHitObjectInTrack(1, 4000, 0), idOf(3))
    song.setHeldHitObjectTail(1, song.createHeldHitObject(1, 6000, 2), 1000)
    song.createHitObjectInTrack(2, 1000, 0)
    song.createHitObjectInTrack(2, 1500, 2)
    song.toggleNoteInHitObject(song.createHitObjectInTrack(2, 7000, 4), idOf(5))
    song.setBreakpoint(0, true)
    song.setBreakpoint(4000, true)
    song.setBreakpoint(8000, true)
    song.trackModifiers = [
        new VsrgTrackModifier().set({alias: 'piano'}),
        new VsrgTrackModifier().set({alias: 'strings', muted: true}),
    ]
    song.audioSongId = 'background-1'
    return song
}

/**
 * Object identity as data: every track, hit object and instrument gets a number the first time it
 * is seen, so an object that comes back is the same number and a copy is a new one.
 */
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

/**
 * What serialize() cannot see: object identity, and `isHeld`, which a file does not store (it is
 * read back as `holdDuration > 0`) but which an armed hold note carries with no tail yet.
 */
function identities(song: VsrgSong) {
    return song.tracks.map(track => ({
        track: objectId(track),
        instrument: objectId(track.instrument),
        hitObjects: track.hitObjects.map(objectId),
        notes: track.hitObjects.map(hitObject => objectId(hitObject.notes)),
        held: track.hitObjects.map(hitObject => hitObject.isHeld),
    }))
}

/** The invariant a history walk can plausibly break: one hit object in two places. */
function assertInvariants(song: VsrgSong) {
    const seen = new Set<VsrgHitObject>()
    for (const track of song.tracks) {
        for (const hitObject of track.hitObjects) {
            expect(seen.has(hitObject)).toBe(false)
            seen.add(hitObject)
        }
    }
}

interface Row {
    /** a real method name on VsrgSong - cross-checked against the reflected surface below */
    name: string
    label?: string
    /** runs BEFORE the history is attached, so it can never be mistaken for the Step under test */
    setup?: (song: VsrgSong) => void
    run: (song: VsrgSong) => unknown
    /** the memo the Step must carry: the edit's time in ms, or NO_PLACE */
    memo: number
}

function rowName(row: {name: string, label?: string}): string {
    return row.label ? `${row.name} (${row.label})` : row.name
}

function roundTrip(row: Row) {
    const song = makeSong()
    row.setup?.(song)
    const history = song.attachHistory()
    const before = song.serialize()
    const idsBefore = identities(song)
    row.run(song)
    const after = song.serialize()
    const idsAfter = identities(song)
    //a row that changed nothing would satisfy every assertion below without testing anything
    expect({after, idsAfter}).not.toEqual({after: before, idsAfter: idsBefore})
    expect(history.canUndo).toBe(true)
    assertInvariants(song)

    expect(song.undo()).toEqual({timestamp: row.memo})
    expect(song.serialize()).toEqual(before)
    expect(identities(song)).toEqual(idsBefore)
    assertInvariants(song)

    expect(song.redo()).toEqual({timestamp: row.memo})
    expect(song.serialize()).toEqual(after)
    expect(identities(song)).toEqual(idsAfter)
    assertInvariants(song)

    expect(song.undo()).not.toBeNull()
    expect(song.serialize()).toEqual(before)
    expect(identities(song)).toEqual(idsBefore)

    //ONE public mutator = ONE Undo Step, nested mutators included
    expect(song.undo()).toBeNull()
}

/**
 * Seeds a landed Step and undoes it, so the history sits at "nothing to undo, one thing to redo":
 * a Step recorded by the call flips canUndo, and one stray delta kills the redo branch.
 */
function noOp(row: Omit<Row, 'memo'>) {
    const song = makeSong()
    row.setup?.(song)
    const history = song.attachHistory()
    song.createHitObjectInTrack(2, 9000, 5)
    song.undo()
    const before = song.serialize()
    const idsBefore = identities(song)
    row.run(song)
    expect(song.serialize()).toEqual(before)
    expect(identities(song)).toEqual(idsBefore)
    expect(history.canUndo).toBe(false)
    expect(history.canRedo).toBe(true)
}

const ROUND_TRIPS: Row[] = [
    // ---- hit objects -----------------------------------------------------------------------
    {name: 'createHitObjectInTrack', label: 'a new one', memo: 4500, run: song => song.createHitObjectInTrack(0, 4500, 4)},
    {
        //two families in one Step: the hit-object array and `duration`
        name: 'createHitObjectInTrack',
        label: 'past the end of the song',
        memo: 12000,
        run: song => song.createHitObjectInTrack(1, 12000, 0),
    },
    {name: 'createHeldHitObject', label: 'a new one', memo: 4500, run: song => song.createHeldHitObject(2, 4500, 4)},
    {name: 'createHeldHitObject', label: 'an existing tap becomes held', memo: 1000, run: song => song.createHeldHitObject(0, 1000, 0)},
    {
        //a sort that puts it in the middle of an array that was already out of order
        name: 'addHitObjectInTrack',
        memo: 2200,
        run: song => song.addHitObjectInTrack(0, new VsrgHitObject(5, 2200)),
    },
    {
        //the tail now covers a hit object in its own track AND one in another, both on its lane
        name: 'setHeldHitObjectTail',
        label: 'removes what it covers, in every track',
        memo: 2000,
        run: song => song.setHeldHitObjectTail(0, at(song, 0, 2000, 1), 1000),
    },
    {
        //a negative tail moves the head back, and covers the other track's object on that lane
        name: 'setHeldHitObjectTail',
        label: 'a negative tail',
        memo: 3000,
        run: song => song.setHeldHitObjectTail(0, at(song, 0, 3000, 2), -2000),
    },
    {name: 'moveHitObject', memo: 4000, run: song => song.moveHitObject(at(song, 1, 4000, 0), 4500, 5)},
    {name: 'extendHeldHitObject', label: 'a tap becomes a hold', memo: 1000, run: song => song.extendHeldHitObject(at(song, 0, 1000, 0), 750)},
    {name: 'extendHeldHitObject', label: 'a hold grows', memo: 6000, run: song => song.extendHeldHitObject(at(song, 1, 6000, 2), 2000)},
    {name: 'toggleNoteInHitObject', label: 'adds one', memo: 1000, run: song => song.toggleNoteInHitObject(at(song, 0, 1000, 0), idOf(6))},
    {name: 'toggleNoteInHitObject', label: 'removes one', memo: 1000, run: song => song.toggleNoteInHitObject(at(song, 0, 1000, 0), idOf(0))},
    {name: 'removeHitObjectInTrack', memo: 2000, run: song => song.removeHitObjectInTrack(0, at(song, 0, 2000, 1))},
    {
        //the out-of-order object at the END of its array: re-inserting by sort would misplace it
        name: 'removeHitObjectInTrack',
        label: 'the out-of-order one',
        memo: 500,
        run: song => song.removeHitObjectInTrack(0, at(song, 0, 500, 3)),
    },
    {name: 'removeHitObjectInTrackAtTimestamp', memo: 2800, run: song => song.removeHitObjectInTrackAtTimestamp(0, 2800, 1)},
    {name: 'removeHitObjectsBetween', label: 'every lane, every track', memo: 900, run: song => song.removeHitObjectsBetween(900, 3200)},
    {name: 'removeHitObjectsBetween', label: 'one lane, reversed range', memo: 1000, run: song => song.removeHitObjectsBetween(3000, 1000, 1)},
    // ---- tracks ----------------------------------------------------------------------------
    {name: 'addTrack', memo: NO_PLACE, run: song => song.addTrack(INSTRUMENTS[1])},
    {name: 'deleteTrack', label: 'the middle one', memo: NO_PLACE, run: song => song.deleteTrack(1)},
    {name: 'deleteTrack', label: 'the first one', memo: NO_PLACE, run: song => song.deleteTrack(0)},
    {
        //a DIFFERENT track object installed at the index: the old one comes back on undo
        name: 'setTrack',
        label: 'another track object',
        memo: NO_PLACE,
        run: song => song.setTrack(2, new VsrgTrack(INSTRUMENTS[1], 'replacement', [new VsrgHitObject(0, 300)])),
    },
    {
        //the in-place path the page uses today: only the Note Number rewrite is visible to it, so
        //that is what undo restores - the instrument the page mutated stays mutated. The row's
        //setup does the mutation BEFORE the history so the beats compare the rewrite alone.
        name: 'setTrack',
        label: 'the same track, rewritten for an override set in place',
        memo: NO_PLACE,
        setup: song => {
            song.tracks[0].instrument.set({pitch: 'G'})
        },
        run: song => song.setTrack(0, song.tracks[0], {name: INSTRUMENTS[0], pitch: ''}),
    },
    {name: 'setTrackField', label: 'a colour', memo: NO_PLACE, run: song => song.setTrackField(0, {color: '#123456'})},
    {name: 'setTrackField', label: 'an alias', memo: NO_PLACE, run: song => song.setTrackField(2, {alias: 'renamed'})},
    {name: 'setTrackField', label: 'a volume', memo: NO_PLACE, run: song => song.setTrackField(1, {volume: 30})},
    {
        //ADR-0007: a swap is a NOTE edit through nominal correspondence, and it is not injective
        name: 'setTrackField',
        label: 'an instrument swap rewrites the track',
        memo: NO_PLACE,
        run: song => song.setTrackField(0, {name: INSTRUMENTS[1]}),
    },
    {name: 'setTrackField', label: 'a Basepoint override moves the track', memo: NO_PLACE, run: song => song.setTrackField(0, {pitch: 'G'})},
    {name: 'setTrackField', label: 'the override cleared', memo: NO_PLACE, run: song => song.setTrackField(1, {pitch: ''})},
    {
        name: 'setTrackField',
        label: 'several fields at once',
        memo: NO_PLACE,
        run: song => song.setTrackField(2, {color: '#00ff00', alias: 'both', volume: 55, pitch: 'A'}),
    },
    ...(VARIANT ? [
        {
            name: 'setTrackField',
            label: 'a Variant change',
            memo: NO_PLACE,
            setup: (song: VsrgSong) => song.setTrackField(0, {name: VARIANT}),
            run: (song: VsrgSong) => song.setTrackField(0, {settings: {[VARIANT_ID]: VARIANT_OTHER}}),
        },
        {
            //ADR-0018: a swap starts the new instrument on its own defaults, in the same Step
            name: 'setTrackField',
            label: 'a swap resets the settings',
            memo: NO_PLACE,
            setup: (song: VsrgSong) => song.setTrackField(0, {name: VARIANT, settings: {[VARIANT_ID]: VARIANT_OTHER}}),
            run: (song: VsrgSong) => song.setTrackField(0, {name: INSTRUMENTS.find((name: string) => name !== VARIANT)!}),
        },
    ] satisfies Row[] : []),
    // ---- Basepoint ---------------------------------------------------------------------------
    {name: 'changeBasepoint', label: 'song scope', memo: NO_PLACE, run: song => song.changeBasepoint('song', 'E')},
    {name: 'changeBasepoint', label: 'one track', memo: NO_PLACE, run: song => song.changeBasepoint(2, 'F')},
    {name: 'changeBasepoint', label: 'an override cleared', memo: NO_PLACE, run: song => song.changeBasepoint(1, '')},
    {
        //the page's two-statement form: the note half alone, recorded on its own
        name: 'applyBasepointChange',
        label: 'song scope',
        memo: NO_PLACE,
        run: song => song.applyBasepointChange('song', 'C', 'D'),
    },
    {name: 'applyBasepointChange', label: 'one track', memo: NO_PLACE, run: song => song.applyBasepointChange(1, 'D', 'C')},
    // ---- breakpoints, modifiers, scalars -----------------------------------------------------
    {name: 'setBreakpoint', label: 'adds one', memo: 2000, run: song => song.setBreakpoint(2000, true)},
    {name: 'setBreakpoint', label: 'removes one', memo: 4000, run: song => song.setBreakpoint(4000, false)},
    {
        name: 'validateBreakpoints',
        setup: song => {
            song.breakpoints = [0, 4000, 8000, 99999]
        },
        memo: NO_PLACE,
        run: song => song.validateBreakpoints(),
    },
    {name: 'setTrackModifier', memo: NO_PLACE, run: song => song.setTrackModifier(1, {muted: false, hidden: true})},
    {name: 'changeKeys', memo: NO_PLACE, run: song => song.changeKeys(4)},
    {name: 'setDuration', label: 'grows', memo: NO_PLACE, run: song => song.setDuration(11000)},
    {
        //shorter than a breakpoint and a hit object: neither is touched, going or coming back
        name: 'setDuration',
        label: 'shrinks past a breakpoint',
        memo: NO_PLACE,
        run: song => song.setDuration(5000),
    },
    {name: 'setBpm', memo: NO_PLACE, run: song => song.setBpm(90)},
    {name: 'setDifficulty', memo: NO_PLACE, run: song => song.setDifficulty(3)},
    // ---- the background song -----------------------------------------------------------------
    {name: 'setAudioSong', label: 'picks one', memo: NO_PLACE, run: song => song.setAudioSong(backgroundSong())},
    {name: 'setAudioSong', label: 'clears it', memo: NO_PLACE, run: song => song.setAudioSong(null)},
    {
        name: 'setDurationFromNotes',
        memo: NO_PLACE,
        run: song => song.setDurationFromNotes([new RecordedNote(idOf(0), 15000, 0, 0)]),
    },
    {
        //three fields, one Step
        name: 'setBackgroundSong',
        label: 'a longer song',
        memo: NO_PLACE,
        run: song => song.setBackgroundSong(backgroundSong(), [new RecordedNote(idOf(0), 15000, 0, 0)]),
    },
    {name: 'setBackgroundSong', label: 'cleared', memo: NO_PLACE, run: song => song.setBackgroundSong(null)},
]

const NO_OPS: Omit<Row, 'memo'>[] = [
    {name: 'createHitObjectInTrack', label: 'one is already there', run: song => song.createHitObjectInTrack(0, 1000, 0)},
    {name: 'createHeldHitObject', label: 'already held', run: song => song.createHeldHitObject(0, 2000, 1)},
    {name: 'moveHitObject', label: 'already there', run: song => song.moveHitObject(at(song, 0, 1000, 0), 1000, 0)},
    {
        name: 'extendHeldHitObject',
        label: 'the tail it already has',
        run: song => song.extendHeldHitObject(at(song, 1, 6000, 2), 1000),
    },
    {
        name: 'setHeldHitObjectTail',
        label: 'the tail it already has, nothing covered',
        run: song => song.setHeldHitObjectTail(1, at(song, 1, 6000, 2), 1000),
    },
    {name: 'removeHitObjectInTrack', label: 'not in that track', run: song => song.removeHitObjectInTrack(1, at(song, 0, 1000, 0))},
    {name: 'removeHitObjectInTrackAtTimestamp', label: 'nothing there', run: song => song.removeHitObjectInTrackAtTimestamp(0, 9999, 0)},
    {name: 'removeHitObjectsBetween', label: 'nothing in range', run: song => song.removeHitObjectsBetween(8100, 8900)},
    {name: 'deleteTrack', label: 'no such track', run: song => song.deleteTrack(9)},
    {name: 'deleteTrack', label: 'a negative index', run: song => song.deleteTrack(-1)},
    {name: 'setTrack', label: 'no such track', run: song => song.setTrack(9, new VsrgTrack(INSTRUMENTS[0]))},
    {
        //publishes (it always has) and records nothing: there is nothing it can see
        name: 'setTrack',
        label: 'the same track, nothing about the instrument moved',
        run: song => song.setTrack(0, song.tracks[0]),
    },
    {
        name: 'setTrackField',
        label: 'what the track already has',
        run: song => song.setTrackField(1, {pitch: 'D', alias: 'over', volume: 80, color: song.tracks[1].color}),
    },
    {name: 'setTrackField', label: 'no such track', run: song => song.setTrackField(9, {color: '#123456'})},
    {name: 'changeBasepoint', label: 'the Basepoint it already has', run: song => song.changeBasepoint('song', 'C')},
    {name: 'changeBasepoint', label: 'no such track', run: song => song.changeBasepoint(9, 'D')},
    {name: 'applyBasepointChange', label: 'no interval', run: song => song.applyBasepointChange('song', 'D', 'D')},
    {name: 'setBreakpoint', label: 'already there', run: song => song.setBreakpoint(4000, true)},
    {name: 'setBreakpoint', label: 'past the end of the song', run: song => song.setBreakpoint(10000, true)},
    {name: 'validateBreakpoints', label: 'nothing to drop', run: song => song.validateBreakpoints()},
    {name: 'setTrackModifier', label: 'already that value', run: song => song.setTrackModifier(1, {muted: true})},
    {name: 'setTrackModifier', label: 'no such modifier', run: song => song.setTrackModifier(9, {muted: true})},
    {name: 'changeKeys', label: 'the keys it already has', run: song => song.changeKeys(6)},
    {name: 'setDuration', label: 'the duration it already has', run: song => song.setDuration(10000)},
    {name: 'setBpm', label: 'the bpm it already has', run: song => song.setBpm(140)},
    {name: 'setDifficulty', label: 'the difficulty it already has', run: song => song.setDifficulty(7)},
    {
        name: 'setAudioSong',
        label: 'the same song again',
        setup: song => song.setAudioSong(backgroundSong()),
        run: song => song.setAudioSong(backgroundSong()),
    },
    {
        name: 'setDurationFromNotes',
        label: 'the background song is shorter',
        run: song => song.setDurationFromNotes([new RecordedNote(idOf(0), 500, 0, 0)]),
    },
    {
        name: 'setBackgroundSong',
        label: 'the same song again, shorter than the chart',
        setup: song => song.setAudioSong(backgroundSong()),
        run: song => song.setBackgroundSong(backgroundSong(), [new RecordedNote(idOf(0), 500, 0, 0)]),
    },
]

/** Reads: a method that changes nothing has nothing to undo. Listed BY NAME, never by a prefix rule. */
const READ_ONLY: string[] = [
    'serialize',
    'clone',
    'toOtherGame',
    'countStrandedNotes',
    'getHighestHitObjectEnd',
    'getClosestBreakpoint',
    'getRenderableNotes',
    'containsHitObject',
    'getHitObjectsAt',
    'getHitObjectsBetween',
    'getHitObjectInTrack',
    'getAccuracyBounds',
]

/**
 * Writers that record NOTHING, deliberately, each for a reason stated at its declaration:
 * construction (initTracksForConstruction, and set(), which also stays for the fields that are not
 * steps: id, name, folderId, snapPoint) and playback bookkeeping no consumer observes.
 */
const NOT_RECORDED: string[] = ['initTracksForConstruction', 'set', 'startPlayback', 'tickPlayback']

/** The machinery itself; every row above exercises undo and redo. */
const MACHINERY: string[] = ['attachHistory', 'undo', 'redo', 'beginGroup', 'endGroup']

/** TS-`private` steps, reachable only through a public mutator. `#`-private members are invisible. */
const INTERNAL: string[] = ['nextTrackColor']

describe('every recorded VsrgSong mutator survives do → undo → redo → undo', () => {
    for (const row of ROUND_TRIPS) {
        it(rowName(row), () => roundTrip(row))
    }
})

describe('a VsrgSong call that changed nothing records nothing', () => {
    for (const row of NO_OPS) {
        it(rowName(row), () => noOp(row))
    }
})

describe('the VsrgSong round-trip table cannot be escaped', () => {
    it('covers every mutator on VsrgSong', () => {
        const surface = instanceCallables(new VsrgSong('surface'))
        const declared = new Set([...READ_ONLY, ...NOT_RECORDED, ...MACHINERY, ...INTERNAL])
        const covered = new Set(ROUND_TRIPS.map(row => row.name))
        //a NEW mutator lands here until it has a round-trip row (or is declared un-undoable above)
        expect(surface.filter(name => !declared.has(name) && !covered.has(name))).toEqual([])
        //a renamed or deleted method leaves a stale row or a stale exemption, which lands here
        const claimed = [...new Set([...declared, ...covered, ...NO_OPS.map(row => row.name)])]
        expect(claimed.filter(name => !surface.includes(name)).sort()).toEqual([])
        //a no-op path is never the ONLY coverage a mutator gets
        expect(NO_OPS.map(row => row.name).filter(name => !covered.has(name))).toEqual([])
    })

    it('gives every declared exemption one list', () => {
        const all = [...READ_ONLY, ...NOT_RECORDED, ...MACHINERY, ...INTERNAL]
        expect(all.length).toBe(new Set(all).size)
    })
})

describe('the fixture', () => {
    it('is the rich song the table claims it is', () => {
        const song = makeSong()
        expect(song.tracks.length).toBe(3)
        expect(song.tracks[1].instrument.pitch).toBe('D')
        //out of order on purpose: the last object of track 0 starts first
        const times = song.tracks[0].hitObjects.map(hitObject => hitObject.timestamp)
        expect(times).not.toEqual([...times].sort((a, b) => a - b))
        expect(song.countStrandedNotes()).toBeGreaterThan(0)
        expect(song.breakpoints).toEqual([0, 4000, 8000])
        assertInvariants(song)
    })

    it('attaches no history while it is being built', () => {
        const song = makeSong()
        expect(song.history).toBeNull()
        expect(song.undo()).toBeNull()
        expect(song.redo()).toBeNull()
    })
})

describe('folding: one gesture, one Step, one record per slot', () => {
    it('a drag of 100 moves is one Step with one record per field', () => {
        const song = makeSong()
        const history = song.attachHistory()
        const before = song.serialize()
        const hitObject = at(song, 1, 4000, 0)
        song.beginGroup()
        for (let i = 1; i <= 100; i++) song.moveHitObject(hitObject, 4000 + i * 10, i % 6)
        //timestamp and index, each folded into the first record of it
        expect(history.openStep?.deltas.length).toBe(2)
        song.endGroup()
        expect(hitObject.timestamp).toBe(5000)
        //the memo is where the object was picked up
        expect(song.undo()).toEqual({timestamp: 4000})
        expect(song.serialize()).toEqual(before)
        expect(song.undo()).toBeNull()
        //and redo lands the LAST position, not the first move
        song.redo()
        expect(hitObject.timestamp).toBe(5000)
        expect(hitObject.index).toBe(100 % 6)
    })

    it('a drag and its release clearing what it landed on are one Step', () => {
        const song = makeSong()
        song.attachHistory()
        const before = song.serialize()
        const hitObject = at(song, 0, 1000, 0)
        const landedOn = at(song, 2, 1500, 2)
        song.beginGroup()
        for (let i = 1; i <= 10; i++) song.moveHitObject(hitObject, 1000 + i * 50, 2)
        song.removeHitObjectInTrackAtTimestamp(2, 1500, 2)
        song.endGroup()
        expect(song.containsHitObject(landedOn)).toBe(false)
        song.undo()
        expect(song.serialize()).toEqual(before)
        expect(song.getHitObjectInTrack(2, 1500, 2)).toBe(landedOn)
        expect(song.undo()).toBeNull()
    })

    it('a held key undoes to the hit object as it was before the hold', () => {
        const song = makeSong()
        const history = song.attachHistory()
        const before = song.serialize()
        const tap = at(song, 0, 1000, 0)
        song.beginGroup()
        for (let frame = 1; frame <= 120; frame++) song.extendHeldHitObject(tap, frame * 16)
        expect(history.openStep?.deltas.length).toBe(2)
        song.endGroup()
        expect(tap.isHeld).toBe(true)
        song.undo()
        expect(tap.isHeld).toBe(false)
        expect(tap.holdDuration).toBe(0)
        expect(song.serialize()).toEqual(before)
    })

    it('a take - several notes placed and held while playing - is one Step', () => {
        const song = makeSong()
        const history = song.attachHistory()
        const before = song.serialize()
        song.beginGroup()
        for (let i = 0; i < 20; i++) {
            const hitObject = song.createHeldHitObject(i % 3, 8100 + i * 50, i % 6)
            for (let frame = 1; frame <= 5; frame++) song.extendHeldHitObject(hitObject, frame * 20)
        }
        //per track one array record, and per hit object its two hold fields: the take grows by
        //what it placed, not by how many frames or taps it took
        expect(history.openStep?.deltas.filter(delta => delta.kind === 'hitObjectsReplaced').length).toBe(3)
        song.endGroup()
        const after = song.serialize()
        song.undo()
        expect(song.serialize()).toEqual(before)
        expect(song.undo()).toBeNull()
        song.redo()
        expect(song.serialize()).toEqual(after)
    })

    it('a fold never reaches into a Step that has landed', () => {
        const song = makeSong()
        song.attachHistory()
        const hitObject = at(song, 1, 4000, 0)
        song.beginGroup()
        song.moveHitObject(hitObject, 4100, 0)
        song.endGroup()
        song.beginGroup()
        song.moveHitObject(hitObject, 4200, 0)
        song.endGroup()
        song.moveHitObject(hitObject, 4300, 0)
        song.undo()
        expect(hitObject.timestamp).toBe(4200)
        song.undo()
        expect(hitObject.timestamp).toBe(4100)
        song.undo()
        expect(hitObject.timestamp).toBe(4000)
    })

    it('a drag that ends where it began leaves no Step, and the song clean', () => {
        //a slot written back to what the Step found it at is no change: its record is taken back
        const song = makeSong()
        const history = song.attachHistory()
        const before = song.serialize()
        const hitObject = at(song, 1, 4000, 0)
        song.beginGroup()
        song.moveHitObject(hitObject, 4500, 1)
        expect(history.isDirty).toBe(true)
        song.moveHitObject(hitObject, 4000, 0)
        song.endGroup()
        expect(song.serialize()).toEqual(before)
        expect(history.canUndo).toBe(false)
        expect(history.isDirty).toBe(false)
        expect(song.undo()).toBeNull()
    })

    it('a slot that comes back and then moves again is recorded from where the Step found it', () => {
        const song = makeSong()
        song.attachHistory()
        const hitObject = at(song, 1, 4000, 0)
        song.beginGroup()
        song.moveHitObject(hitObject, 4500, 0)
        song.moveHitObject(hitObject, 4000, 0)
        song.moveHitObject(hitObject, 4800, 0)
        song.endGroup()
        expect(hitObject.timestamp).toBe(4800)
        song.undo()
        expect(hitObject.timestamp).toBe(4000)
        song.redo()
        expect(hitObject.timestamp).toBe(4800)
    })

    it('a slider drag in the track panel is one Step, the first instrument before and the last after', () => {
        const song = makeSong()
        song.attachHistory()
        const original = song.tracks[1].instrument
        song.beginGroup()
        for (let volume = 81; volume <= 120; volume++) song.setTrackField(1, {volume})
        song.endGroup()
        expect(song.tracks[1].instrument.volume).toBe(120)
        //the instrument it replaced is untouched, which is what lets the Step hold it
        expect(original.volume).toBe(80)
        song.undo()
        expect(song.tracks[1].instrument).toBe(original)
        expect(song.undo()).toBeNull()
    })
})

describe('groups', () => {
    it('a group that recorded nothing leaves no Step, and keeps the redo branch', () => {
        const song = makeSong()
        const history = song.attachHistory()
        song.setBpm(90)
        song.undo()
        song.beginGroup()
        song.moveHitObject(at(song, 0, 1000, 0), 1000, 0)
        song.setDuration(10000)
        song.endGroup()
        expect(history.canUndo).toBe(false)
        expect(history.canRedo).toBe(true)
    })

    it('do nothing at all with no history attached', () => {
        const song = makeSong()
        song.beginGroup()
        song.moveHitObject(at(song, 0, 1000, 0), 1200, 0)
        song.endGroup()
        expect(song.history).toBeNull()
        expect(song.undo()).toBeNull()
        expect(at(song, 0, 1200, 0)).toBeDefined()
    })

    it('a new edit clears the redo branch', () => {
        const song = makeSong()
        const history = song.attachHistory()
        song.setBpm(90)
        song.setDifficulty(2)
        song.undo()
        expect(history.canRedo).toBe(true)
        song.createHitObjectInTrack(0, 8500, 0)
        expect(history.canRedo).toBe(false)
        expect(song.redo()).toBeNull()
        song.undo()
        song.undo()
        expect(song.bpm).toBe(140)
        expect(song.difficulty).toBe(7)
    })
})

describe("a hold's tail and the hit objects it removes", () => {
    it('come back on undo as the very objects they were, in every track', () => {
        const song = makeSong()
        song.attachHistory()
        const hold = at(song, 0, 2000, 1)
        const sameTrack = at(song, 0, 2800, 1)
        const otherTrack = at(song, 1, 2500, 1)
        song.setHeldHitObjectTail(0, hold, 1000)
        expect(song.containsHitObject(sameTrack)).toBe(false)
        expect(song.containsHitObject(otherTrack)).toBe(false)
        song.undo()
        expect(song.getHitObjectInTrack(0, 2800, 1)).toBe(sameTrack)
        expect(song.getHitObjectInTrack(1, 2500, 1)).toBe(otherTrack)
        expect(hold.holdDuration).toBe(400)
        song.redo()
        expect(song.containsHitObject(otherTrack)).toBe(false)
        expect(hold.holdDuration).toBe(1000)
    })

    it('a removed hit object the page still holds is in the song again after undo', () => {
        //the page's selectedHitObject stays valid across an undo and a redo of its removal
        const song = makeSong()
        song.attachHistory()
        const selected = at(song, 0, 1000, 0)
        song.removeHitObjectInTrack(0, selected)
        expect(song.containsHitObject(selected)).toBe(false)
        song.undo()
        expect(song.containsHitObject(selected)).toBe(true)
        song.moveHitObject(selected, 1250, 0)
        expect(at(song, 0, 1250, 0)).toBe(selected)
    })
})

describe('what a Step restores is not re-validated', () => {
    it('an undone shrink brings the duration back without touching breakpoints or hit objects', () => {
        const song = makeSong()
        song.attachHistory()
        song.setDuration(3000)
        //the stale breakpoint stays, as it does today (VsrgSong.#installBreakpoints)
        expect(song.breakpoints).toEqual([0, 4000, 8000])
        song.undo()
        expect(song.duration).toBe(10000)
        expect(song.breakpoints).toEqual([0, 4000, 8000])
    })
})

describe('UndoHistory.strand()', () => {
    it('makes the song dirty with nothing to undo, until the next save', () => {
        const song = makeSong()
        const history = song.attachHistory()
        history.markSavepoint()
        expect(history.isDirty).toBe(false)
        history.strand()
        expect(history.isDirty).toBe(true)
        expect(history.canUndo).toBe(false)
        history.markSavepoint()
        expect(history.isDirty).toBe(false)
    })

    it('undoing back to where it was stranded does not make the song clean', () => {
        const song = makeSong()
        const history = song.attachHistory()
        history.strand()
        song.setBpm(90)
        song.undo()
        expect(history.isDirty).toBe(true)
    })
})

describe('a history is never copied', () => {
    it('a clone, a conversion and a reload have none', () => {
        const song = makeSong()
        song.attachHistory()
        song.setBpm(90)
        expect(song.clone().history).toBeNull()
        expect(song.clone().undo()).toBeNull()
        expect(VsrgSong.deserialize(song.serialize()).history).toBeNull()
        expect('history' in song.serialize()).toBe(false)
    })

    it('a clone edited records nothing into the original', () => {
        const song = makeSong()
        const history = song.attachHistory()
        const clone = song.clone()
        clone.setBpm(60)
        clone.createHitObjectInTrack(0, 8500, 0)
        expect(history.canUndo).toBe(false)
    })
})

describe('with no history attached, nothing changes', () => {
    it('the mutators still edit, and nothing records', () => {
        const song = makeSong()
        song.setBpm(90)
        song.setBackgroundSong(backgroundSong(), [new RecordedNote(idOf(0), 15000, 0, 0)])
        song.setTrackField(0, {volume: 10})
        expect(song.bpm).toBe(90)
        expect(song.duration).toBe(15000)
        expect(song.tracks[0].instrument.volume).toBe(10)
        expect(song.history).toBeNull()
        expect(song.undo()).toBeNull()
    })

    it('a track array is never edited in place, history or not', () => {
        //copy-on-write is the track's rule, not the history's: an array handed out stays as it was
        const song = makeSong()
        const array = song.tracks[0].hitObjects
        const copy = [...array]
        song.createHitObjectInTrack(0, 8500, 0)
        song.removeHitObjectInTrack(0, at(song, 0, 1000, 0))
        expect(array).toEqual(copy)
        expect(song.tracks[0].hitObjects).not.toBe(array)
    })
})
