/**
 * TRACK COLOURS ON THE COMPOSER'S DOM SURFACES (ADR-0031): the dropdown in the layer's settings, the
 * Note icon mark in the layer list, and the marks on the keyboard under the canvas. The canvas is
 * tested on its own (composerRenderer, cellMarks); these are the three places a person picks a
 * colour and reads it back without the canvas.
 *
 * What every surface reads is the DRAWN colour (drawnTrackColor), never the stored one, and a key
 * whose marks are all colour 1 must render exactly as before Track Colours existed.
 */
import Color from 'color'
import {createRawSnippet, flushSync, mount, unmount, type ComponentProps} from 'svelte'
import {afterEach, beforeEach, describe, expect, it} from 'vite-plus/test'
import InstrumentSettingsPopup from '../src/lib/components/pages/Composer/InstrumentSettingsPopup.svelte'
import InstrumentControls from '../src/lib/components/pages/Composer/InstrumentControls.svelte'
import ComposerKeyboard from '../src/lib/components/pages/Composer/ComposerKeyboard.svelte'
import ThemeVars from '../src/lib/components/theme/ThemeVars.svelte'
import {ComposedSong, ComposerSettings, INSTRUMENTS, INSTRUMENTS_DATA, InstrumentData, ThemeProvider} from './imports'
import {reactiveProps} from './signals.svelte'
import {Instrument} from '$lib/audio/Instrument.svelte'
import {TRACK_COLOR_COUNT} from '$core/Songs/trackColor'
import {appSelects, closeSelect, openSelect, optionValues, pick, pickedValue, shownValue} from './appSelect'

type Mounted = ReturnType<typeof mount>

const INSTRUMENT = INSTRUMENTS[0]
const NOTES = INSTRUMENTS_DATA[INSTRUMENT as keyof typeof INSTRUMENTS_DATA].notes

let target: HTMLDivElement
let component: Mounted | null = null

beforeEach(() => {
    //jsdom has no layout, so it ships no scrollIntoView, and the layer list's selected row calls it
    Element.prototype.scrollIntoView ??= () => {}
    target = document.createElement('div')
    document.body.append(target)
})

afterEach(() => {
    if (component) unmount(component)
    component = null
    target.remove()
})

describe('the Track Colour picker in the layer settings', () => {
    let changes: InstrumentData[]

    function openPicker(instrument: InstrumentData, disabled = false) {
        changes = []
        component = mount(InstrumentSettingsPopup, {
            target,
            props: {
                instrument,
                currentLayer: 0,
                instruments: [instrument],
                onChange: (edited: InstrumentData) => changes.push(edited),
                onChangePosition: () => {},
                onMerge: () => {},
                onDelete: () => {},
                onClose: () => {},
                songPitch: 'C',
                songReverb: false,
                disabled,
            },
        })
        flushSync()
    }

    //the second select of the Display section, under the Note icon's: the one offering colours
    const picker = () => {
        const found = appSelects(target).find(select =>
            document.getElementById(select.getAttribute('aria-labelledby') ?? '')?.textContent === 'Note color')
        if (!found) throw new Error('no colour dropdown')
        return found
    }
    const listOf = (select: Element) => document.getElementById(select.getAttribute('aria-controls') ?? '')!

    it('is a dropdown labelled by its row, offering the six colours in number order, each named by its number', () => {
        openPicker(new InstrumentData({name: INSTRUMENT}))
        //labelled by the row's own label, as the Note icon select is
        const label = document.getElementById(picker().getAttribute('aria-labelledby') ?? '')
        expect(label?.textContent).toBe('Note color')
        expect(optionValues(picker())).toHaveLength(TRACK_COLOR_COUNT)
        expect(optionValues(picker())).toEqual(['1', '2', '3', '4', '5', '6'])
        openSelect(picker())
        const labels = [...listOf(picker()).querySelectorAll('[role="option"] .app-select-label')]
            .map(label => label.textContent?.trim())
        closeSelect(picker())
        expect(labels).toEqual(['Color 1', 'Color 2', 'Color 3', 'Color 4', 'Color 5', 'Color 6'])
    })

    it('draws each option\'s mark in its colour of the theme, with the track\'s own Note icon', () => {
        openPicker(new InstrumentData({name: INSTRUMENT, icon: 'line'}))
        openSelect(picker())
        const icons = [...listOf(picker()).querySelectorAll<SVGElement>('[role="option"] .app-select-icon svg')]
        closeSelect(picker())
        expect(icons).toHaveLength(TRACK_COLOR_COUNT)
        icons.forEach((icon, index) => {
            expect((icon.getAttribute('style') ?? '').replace(/\s+/g, ''))
                .toContain(`color:var(--track-color-${index + 1},var(--composer-secondary-layer))`)
        })
        //the same icon in all six: the track's own, whichever colour it is drawn in
        expect(new Set(icons.map(icon => icon.innerHTML)).size).toBe(1)
    })

    it('shows colour 1 as picked on a track that never picked one', () => {
        openPicker(new InstrumentData({name: INSTRUMENT}))
        expect(pickedValue(picker())).toBe('1')
        expect(shownValue(picker())).toBe('Color 1')
    })

    it('shows the DRAWN colour: a stored 9 shows colour 3 as picked', () => {
        openPicker(new InstrumentData({name: INSTRUMENT, color: 9}))
        expect(pickedValue(picker())).toBe('3')
        expect(shownValue(picker())).toBe('Color 3')
    })

    it('a pick hands onChange a fresh entry with the stored colour, the live one untouched', () => {
        const live = new InstrumentData({name: INSTRUMENT, icon: 'border'})
        openPicker(live)
        pick(picker(), '5')
        flushSync()
        expect(changes).toHaveLength(1)
        expect(changes[0].color).toBe(5)
        //the Note icon and everything else ride along unchanged
        expect(changes[0].icon).toBe('border')
        expect(changes[0]).not.toBe(live)
        expect(live.color).toBe(1)
    })

    it('honours disabled, as the Note icon select does', () => {
        openPicker(new InstrumentData({name: INSTRUMENT}), true)
        expect(picker().disabled).toBe(true)
    })
})

describe('the layer list\'s Note icon mark', () => {
    let props: ComponentProps<typeof InstrumentControls>

    function openList(instruments: InstrumentData[], selected: number) {
        props = reactiveProps({
            instruments,
            selected,
            usedLayers: new Set<number>(),
            onLayerSelect: () => {},
            onInstrumentChange: () => {},
            onInstrumentDelete: () => {},
            onInstrumentAdd: () => {},
            onChangePosition: () => {},
            songPitch: 'C',
            songReverb: false,
        })
        component = mount(InstrumentControls, {target, props})
        flushSync()
    }

    const markOf = (row: number) => {
        const svg = target.querySelectorAll('.instrument-button')[row]?.querySelector<SVGElement>('.layer-marks-note svg')
        if (!svg) throw new Error(`row ${row} has no note mark`)
        return svg
    }

    //the DOM hands a style attribute back in its own spacing ("color: var(...); display: block;"),
    //so the declarations are compared with every space taken out of both sides
    const styleOf = (row: number) => (markOf(row).getAttribute('style') ?? '').replace(/\s+/g, '')

    it('takes its track\'s drawn colour, colour 1 included, and keeps its size and placement', () => {
        openList([
            new InstrumentData({name: INSTRUMENT}),
            new InstrumentData({name: INSTRUMENT, icon: 'circle'}),
            new InstrumentData({name: INSTRUMENT, icon: 'border', color: 4}),
            new InstrumentData({name: INSTRUMENT, icon: 'line', color: 8}),
        ], 0)
        expect(styleOf(1)).toContain('color:var(--track-color-1,var(--composer-secondary-layer))')
        expect(styleOf(2)).toContain('color:var(--track-color-4,var(--composer-secondary-layer))')
        //stored 8 is drawn as 2
        expect(styleOf(3)).toContain('color:var(--track-color-2,var(--composer-secondary-layer))')
        //the border's QUIRK stroke and offsets are where they were
        expect(styleOf(2)).toContain('margin-right:-2px;margin-top:-2px;stroke-width:2px')
        expect(markOf(2).getAttribute('width')).toBe('12')
        expect(markOf(1).getAttribute('width')).toBe('8')
    })

    it('colours nothing else in the row', () => {
        openList([
            new InstrumentData({name: INSTRUMENT}),
            new InstrumentData({name: INSTRUMENT, color: 3, muted: true, visible: false}),
        ], 0)
        const row = target.querySelectorAll('.instrument-button')[1]
        //the hidden and muted marks keep the grey passive tone
        for (const svg of row.querySelectorAll<SVGElement>('.layer-marks-state svg')) {
            expect(svg.getAttribute('style')).not.toContain('--track-color')
        }
        expect(row.querySelector<HTMLElement>('.layer-instrument-icon')?.getAttribute('style') ?? '')
            .not.toContain('--track-color')
    })
})

describe('the marks on the keyboard under the canvas', () => {
    /**
     * A song whose four tracks all play the same number in column 0, the first one current, so
     * that one key carries the block and the other three tracks' marks. Mounted in the Pro View,
     * where a mark sits on the key that sounds the number, as test/composerKeyboardClear does.
     */
    function openKeyboard(tracks: {icon: InstrumentData['icon'], color: number}[]) {
        const song = new ComposedSong('coloured keyboard', [INSTRUMENT, ...tracks.map(() => INSTRUMENT)])
        tracks.forEach(({icon, color}, i) => song.instruments[i + 1].set({icon, color}))
        const number = NOTES[3].sounding
        for (let track = 0; track <= tracks.length; track++) song.addNoteAt(0, track, number)
        const props = reactiveProps({
            data: {
                keyboard: new Instrument(INSTRUMENT),
                instruments: song.instruments,
                currentLayer: 0,
                currentColumn: song.columns[0],
                pitch: 'C',
                songPitch: 'C',
                settings: ComposerSettings.data,
                isPlaying: false,
                noteNameType: ComposerSettings.data.noteNameType.value,
                heldButtons: new Set<number>(),
                proView: true,
                noteStatesCleared: false,
            },
            functions: {
                handleClick: () => {},
                handleNoteRelease: () => {},
                handleNoteLongPress: () => {},
                handleNoteDrag: () => {},
                registerNoteElement: () => {},
                selectColumnFromDirection: () => {},
                handleTempoChanger: () => {},
            },
        })
        component = mount(ComposerKeyboard, {target, props})
        flushSync()
        const marked = target.querySelectorAll<HTMLElement>('.layer-1')
        expect(marked).toHaveLength(1)
        return marked[0]
    }

    it('gives each mark its own track\'s colour, and the text over the line the line\'s', () => {
        const key = openKeyboard([
            {icon: 'border', color: 5},
            {icon: 'circle', color: 3},
            {icon: 'line', color: 2},
        ])
        expect([...key.classList]).toEqual(expect.arrayContaining(['layer-1', 'layer-2', 'layer-3', 'layer-4']))
        expect(key.style.getPropertyValue('--note-border-mark')).toContain('var(--track-color-5')
        expect(key.style.getPropertyValue('--note-ball-mark')).toContain('var(--track-color-3')
        expect(key.style.getPropertyValue('--note-line-mark')).toContain('var(--track-color-2')
        //the line is drawn over the ball, so the words across it take the line's text colour
        expect(key.style.getPropertyValue('--note-mark-text')).toContain('var(--track-color-2-text')
    })

    it('sets nothing for a mark in colour 1, and the text follows the line even then', () => {
        const key = openKeyboard([
            {icon: 'circle', color: 4},
            {icon: 'line', color: 1},
        ])
        expect(key.style.getPropertyValue('--note-ball-mark')).toContain('var(--track-color-4')
        expect(key.style.getPropertyValue('--note-line-mark')).toBe('')
        expect(key.style.getPropertyValue('--note-border-mark')).toBe('')
        //over a colour-1 line the words keep the colour they always had
        expect(key.style.getPropertyValue('--note-mark-text')).toBe('')
    })

    it('draws a key whose marks are all colour 1 exactly as before: the same classes, no style', () => {
        const key = openKeyboard([
            {icon: 'border', color: 1},
            {icon: 'circle', color: 1},
            {icon: 'line', color: 7},
        ])
        //stored 7 is drawn as 1, so it is colour 1 here too
        expect(key.getAttribute('style')).toBeNull()
        expect([...key.classList]).toEqual(expect.arrayContaining(['layer-1', 'layer-2', 'layer-3', 'layer-4']))
        //and the keys with no marks at all carry no style either
        for (const plain of target.querySelectorAll('.button-hitbox > div')) {
            expect(plain.getAttribute('style')).toBeNull()
        }
    })
})

describe('the readable text over each Track Colour', () => {
    let mounted: Mounted | null = null

    afterEach(() => {
        if (mounted) unmount(mounted)
        mounted = null
    })

    it('is published beside each colour, light on a dark one and dark on a light one', () => {
        const children = createRawSnippet(() => ({render: () => '<span>page</span>'}))
        mounted = mount(ThemeVars, {target, props: {children}})
        flushSync()
        const root = target.querySelector<HTMLElement>('.theme-vars-root')!
        for (let n = 1; n <= TRACK_COLOR_COUNT; n++) {
            const color = root.style.getPropertyValue(`--track-color-${n}`)
            const text = root.style.getPropertyValue(`--track-color-${n}-text`)
            expect(color).not.toBe('')
            expect(Color(text).hex()).toBe(ThemeProvider.getTextColorFromBackground(Color(color)).hex())
        }
    })
})
