/**
 * WHAT A COLUMN ADVANCE COSTS THE COMPOSER, besides the held marks (test/composerHeldButtons.test.ts).
 * Every playback tick and every column a drag, a wheel or a coast crosses writes `song.selected`,
 * and everything that reads it re-runs. Each fix below keeps the old answer exactly - compared here
 * against a copy of the old code - and bounds what one advance costs:
 *  - the time readout reads two running sums instead of walking the song (songLengthPrefix);
 *  - the tools' range is widened off its two ends instead of spread whole (extendColumnRange);
 *  - the layer panel's "used here" marks keep their Set while the layers stay the same;
 *  - the keyboard's keys re-ask nothing that did not change (ComposerKeyboard's field deriveds);
 *  - the tempo changers rebuild no button style for an unchanged changer.
 */
import {readFileSync} from 'node:fs'
import {flushSync, mount, unmount, type ComponentProps} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'
import {ComposedSong, ComposerSettings, INSTRUMENTS, INSTRUMENTS_DATA, NoteColumn, TEMPO_CHANGERS} from './imports'
import {reactiveProps} from './signals.svelte'
import {Instrument} from '$lib/audio/Instrument.svelte'
import {numberToButton} from '$core/Songs/noteIds'
import {ThemeProvider} from '$core/theme/ThemeProvider.svelte'
import {calculateSongLength, songLengthAt, songLengthPrefix} from '$core/utils/Utilities'
import {extendColumnRange} from '../src/lib/components/pages/Composer/toolsRange'
import ComposerKeyboard from '../src/lib/components/pages/Composer/ComposerKeyboard.svelte'
import ComposerTempoChangers from '../src/lib/components/pages/Composer/ComposerTempoChangers.svelte'

const COMPOSER = readFileSync('src/lib/components/pages/Composer/Composer.svelte', 'utf8')

/** mulberry32: a small seeded generator, so a failure names a case that can be rebuilt. */
function random(seed: number): () => number {
    let state = seed >>> 0
    return () => {
        state = (state + 0x6d2b79f5) >>> 0
        let t = state
        t = Math.imul(t ^ (t >>> 15), t | 1)
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}

/** calculateSongLength as it was written before it was split in two, line for line. */
function oldSongLength(columns: NoteColumn[], bpm: number, end: number) {
    const msPerBeat = 60000 / bpm
    let totalLength = 0
    let currentLength = 0
    let increment = 0
    for (let i = 0; i < columns.length; i++) {
        increment = msPerBeat * TEMPO_CHANGERS[columns[i].tempoChanger].changer
        if (i < end) currentLength += increment
        totalLength += increment
    }
    return {total: totalLength, current: currentLength}
}

describe('the time readout', () => {
    it('reads the very numbers the whole-song walk added up, at every column', () => {
        const ids = TEMPO_CHANGERS.map(changer => changer.id)
        let compared = 0
        for (let seed = 1; seed <= 12; seed++) {
            const next = random(seed)
            const columns = Array.from({length: seed === 1 ? 0 : 50 + Math.floor(next() * 400)}, () => {
                const column = new NoteColumn()
                column.tempoChanger = ids[Math.floor(next() * ids.length)]
                return column
            })
            for (const bpm of [220, 110, 90, 137, 333.3, 41]) {
                const sums = songLengthPrefix(columns, bpm)
                const ends = [-3, -0.5, Number.NaN, 2.5, columns.length + 1, Infinity]
                for (let end = 0; end <= columns.length; end++) ends.push(end)
                for (const end of ends) {
                    const expected = oldSongLength(columns, bpm, end)
                    const label = `seed ${seed}, bpm ${bpm}, end ${end}`
                    //Object.is, not toBeCloseTo: the same additions in the same order, so the same bits
                    expect(Object.is(songLengthAt(sums, end).current, expected.current), label).toBe(true)
                    expect(Object.is(songLengthAt(sums, end).total, expected.total), label).toBe(true)
                    expect(calculateSongLength(columns, bpm, end)).toEqual(expected)
                    compared++
                }
            }
        }
        expect(compared).toBeGreaterThan(10000)
    })

    it('rebuilds the sums from the song and the tempo only, and reads the column out of them', () => {
        //the selection reaches the readout through the second derived alone, so an advance costs
        //one array read and the walk happens only when the song's content or the tempo moves
        expect(COMPOSER).toContain(
            'const songLengthSums = $derived(songLengthPrefix(song.columns, settings.bpm.value));'
        )
        expect(COMPOSER).toContain('const songLength = $derived(songLengthAt(songLengthSums, song.selected));')
        expect(COMPOSER).not.toContain('calculateSongLength(')
    })
})

/** The tools' range widening as selectColumn wrote it before, line for line. */
function oldRange(selectedColumns: number[], index: number): number[] {
    const min = Math.min(index, ...selectedColumns)
    const max = Math.max(index, ...selectedColumns)
    return new Array(max - min + 1).fill(0).map((_, i) => min + i)
}

describe('the tools\' range', () => {
    it('widens exactly as the spread did, from every run and every column', () => {
        const ranges: number[][] = [[]]
        for (let from = 0; from < 30; from += 3) {
            for (let length = 1; length < 12; length += 2) {
                ranges.push(Array.from({length}, (_, i) => from + i))
            }
        }
        for (const range of ranges) {
            for (let index = 0; index < 45; index++) {
                const widened = extendColumnRange(range, index)
                expect(widened, `[${range[0]}..${range.at(-1)}] + ${index}`).toEqual(oldRange(range, index))
                //the same array when the column is already inside it, a new one otherwise
                expect(widened === range).toBe(range.includes(index))
            }
        }
    })

    it('reads two elements of the range, however long it has grown', () => {
        //a song played with the tools open widens the range by one column per tick, so the spread
        //walked a range as long as the playback so far, on every tick
        const range = Array.from({length: 50000}, (_, i) => 1000 + i)
        let reads = 0
        const counted = new Proxy(range, {
            get(target, key, receiver) {
                if (typeof key === 'string' && /^\d+$/.test(key)) reads++
                return Reflect.get(target, key, receiver)
            },
        })
        expect(extendColumnRange(counted, 20000)).toBe(counted)
        expect(reads).toBeLessThanOrEqual(2)
        //the spread itself cannot even take a range that long in one call on some engines; this can
        const widened = extendColumnRange(range, 51000)
        expect(widened).toHaveLength(50001)
        expect(widened[50000]).toBe(51000)
    })

    it('is only ever written as one run of consecutive columns', () => {
        //the reading of the ends is right only while every write keeps that shape
        const instanceScript = COMPOSER.match(/<script lang="ts">([\s\S]*?)<\/script>/)?.[1] ?? ''
        const code = instanceScript.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
        const writes = [...code.matchAll(/\bselectedColumns = ([^;]+);/g)].map(match => match[1])
        expect(writes.length).toBeGreaterThan(5)
        for (const write of writes) {
            expect([
                '[]',
                '[song.selected]',
                'wasVisible ? [] : [song.selected]',
                'extendColumnRange(selectedColumns, index)',
            ]).toContain(write)
        }
        expect(code).not.toContain('...selectedColumns')
    })
})

describe('the layer panel\'s "used here" marks', () => {
    it('fill a memo from the selected column\'s notes, which keeps the Set while the layers stay', () => {
        //NumberSetMemo itself is pinned in test/composerHeldButtons.test.ts; what the page fills it
        //with is the old `new Set(notes.map(note => note.trackIndex))`, member for member
        expect(COMPOSER).toContain('const usedLayersMemo = new NumberSetMemo(NO_USED_LAYERS);')
        const from = COMPOSER.indexOf('const usedLayersInSelectedColumn = $derived.by(() => {')
        expect(from).toBeGreaterThan(-1)
        const body = COMPOSER.slice(from, COMPOSER.indexOf('\n  });', from))
        expect(body).toContain('const used = usedLayersMemo.start();')
        expect(body).toContain('for (const note of song.selectedColumn?.notes ?? []) used.add(note.trackIndex);')
        expect(body).toContain('return usedLayersMemo.finish();')
    })
})

const INSTRUMENT = INSTRUMENTS[0]
const NOTES = INSTRUMENTS_DATA[INSTRUMENT as keyof typeof INSTRUMENTS_DATA].notes

/** A Set that counts how often it is asked, which is how often a key re-read its held mark. */
class CountingSet extends Set<number> {
    asked = 0
    override has(value: number): boolean {
        this.asked++
        return super.has(value)
    }
}

describe('the keyboard over a run of column advances', () => {
    let targets: HTMLDivElement[] = []
    let mounted: ReturnType<typeof mount>[] = []

    beforeEach(() => {
        targets = []
        mounted = []
    })

    afterEach(() => {
        mounted.forEach(component => unmount(component))
        targets.forEach(target => target.remove())
    })

    /** A song whose columns hold: a note, a note on the other layer, nothing, nothing, a chord. */
    function makeSong() {
        const song = new ComposedSong('advances', [INSTRUMENT, INSTRUMENT])
        song.addNoteAt(0, 0, NOTES[3].sounding)
        song.addNoteAt(1, 1, NOTES[5].sounding)
        song.addNoteAt(4, 0, NOTES[3].sounding)
        song.addNoteAt(4, 1, NOTES[6].sounding)
        song.addNoteAt(5, 0, NOTES[3].sounding)
        song.addNoteAt(5, 1, NOTES[6].sounding)
        return song
    }

    function dataFor(
        song: ComposedSong,
        keyboard: Instrument,
        column: number,
        proView: boolean,
        heldButtons: ReadonlySet<number>
    ): ComponentProps<typeof ComposerKeyboard>['data'] {
        return {
            keyboard,
            instruments: song.instruments,
            currentLayer: 0,
            currentColumn: song.columns[column],
            pitch: 'C',
            songPitch: 'C',
            settings: ComposerSettings.data,
            isPlaying: true,
            noteNameType: ComposerSettings.data.noteNameType.value,
            heldButtons,
            proView,
            noteStatesCleared: false,
        }
    }

    const functions: ComponentProps<typeof ComposerKeyboard>['functions'] = {
        handleClick: () => {},
        handleNoteRelease: () => {},
        handleNoteLongPress: () => {},
        handleNoteDrag: () => {},
        registerNoteElement: () => {},
        selectColumnFromDirection: () => {},
        handleTempoChanger: () => {},
    }

    function mountWithProps(props: ComponentProps<typeof ComposerKeyboard>) {
        const target = document.createElement('div')
        document.body.append(target)
        targets.push(target)
        mounted.push(mount(ComposerKeyboard, {target, props}))
        flushSync()
        return target
    }

    function mountKeyboard(data: ComponentProps<typeof ComposerKeyboard>['data']) {
        const props = reactiveProps({data, functions})
        const target = mountWithProps(props)
        return {target, props}
    }

    for (const proView of [false, true]) {
        it(`updates the keys without leaving the edited column (${proView ? 'Pro' : 'Compressed'} View)`, () => {
            const song = makeSong()
            song.attachHistory()
            const keyboard = new Instrument(INSTRUMENT)
            const held = new Set<number>()
            const keys = new Map<number, HTMLElement>()
            const target = mountWithProps({
                // As in Composer.svelte, a song edit publishes fresh data with the same NoteColumn.
                get data() {
                    return {...dataFor(song, keyboard, song.selected, proView, held), isPlaying: false}
                },
                functions: {
                    ...functions,
                    registerNoteElement(note, element) {
                        if (element) keys.set(note.soundingNote, element)
                        else keys.delete(note.soundingNote)
                    },
                },
            })
            const lit = () => [...keys].flatMap(([number, key]) => key.querySelector('.layer-1') ? [number] : [])
            expect(lit()).toEqual([NOTES[3].sounding])

            song.removeNoteAt(0, 0, NOTES[3].sounding)
            flushSync()
            expect(lit()).toHaveLength(0)
            song.undo()
            flushSync()
            expect(lit()).toEqual([NOTES[3].sounding])
            song.redo()
            flushSync()
            expect(lit()).toHaveLength(0)
            song.addNoteAt(0, 0, NOTES[5].sounding)
            flushSync()
            expect(lit()).toEqual([NOTES[5].sounding])

            if (!proView) {
                song.setTempoChangerAt(0, TEMPO_CHANGERS[1])
                flushSync()
                const buttons = target.querySelectorAll<HTMLButtonElement>('.tempo-changers-wrapper button')
                expect(buttons[1].style.outline).toContain('3px')
                expect(buttons[0].style.outline).not.toContain('3px')
            }
        })

        it(`shows each column as a fresh keyboard would, and re-asks only what changed (${proView ? 'Pro' : 'Compressed'} View)`, () => {
            const song = makeSong()
            const keyboard = new Instrument(INSTRUMENT)
            let labels = 0
            const getNoteText = keyboard.getNoteText
            keyboard.getNoteText = (...args) => {
                labels++
                return getNoteText(...args)
            }
            const held = new CountingSet([numberToButton(INSTRUMENT, 'C', NOTES[3].sounding)])
            const live = mountKeyboard(dataFor(song, keyboard, 0, proView, held))
            expect(labels).toBeGreaterThan(0)
            labels = 0
            held.asked = 0
            for (const column of [1, 2, 3, 4, 5, 0]) {
                //the page's own shape: a NEW data object per advance, the column changed and every
                //other field carried across as the same value
                live.props.data = {...live.props.data, currentColumn: song.columns[column]}
                flushSync()
                const fresh = mountKeyboard(dataFor(song, new Instrument(INSTRUMENT), column, proView, held))
                expect(live.target.innerHTML, `column ${column}`).toBe(fresh.target.innerHTML)
                held.asked = 0
            }
            //no key's label or held mark was asked again: none of them changed
            expect(labels).toBe(0)
            //...and a changed held set still reaches every key
            live.props.data = {...live.props.data, heldButtons: new Set<number>()}
            flushSync()
            expect(live.target.querySelectorAll('[style*="var(--accent)"]')).toHaveLength(0)
        })
    }

    it('asks the held set nothing when an advance hands over the same one', () => {
        const song = makeSong()
        const held = new CountingSet()
        const live = mountKeyboard(dataFor(song, new Instrument(INSTRUMENT), 0, true, held))
        held.asked = 0
        for (const column of [1, 2, 3, 4, 5]) {
            live.props.data = {...live.props.data, currentColumn: song.columns[column]}
            flushSync()
        }
        expect(held.asked).toBe(0)
    })
})

describe('the tempo changers over a run of column advances', () => {
    let target: HTMLDivElement
    let component: ReturnType<typeof mount> | null = null

    beforeEach(() => {
        target = document.createElement('div')
        document.body.append(target)
    })

    afterEach(() => {
        if (component) unmount(component)
        component = null
        target.remove()
        vi.restoreAllMocks()
    })

    it('outlines the column\'s changer, and rebuilds no style while it stays the same', () => {
        const columns = Array.from({length: 4}, () => new NoteColumn())
        const other = TEMPO_CHANGERS[1]
        columns[3].tempoChanger = other.id
        const props = reactiveProps({currentColumn: columns[0], handleTempoChanger: () => {}})
        component = mount(ComposerTempoChangers, {target, props})
        flushSync()
        const outlined = () =>
            [...target.querySelectorAll('button')].findIndex(button => button.style.outline.includes('3px'))
        expect(outlined()).toBe(TEMPO_CHANGERS.findIndex(changer => changer.id === columns[0].tempoChanger))
        const themeReads = vi.spyOn(ThemeProvider, 'get')
        for (const column of [1, 2]) {
            props.currentColumn = columns[column]
            flushSync()
        }
        expect(themeReads).not.toHaveBeenCalled()
        props.currentColumn = columns[3]
        flushSync()
        expect(outlined()).toBe(TEMPO_CHANGERS.indexOf(other))
    })
})
