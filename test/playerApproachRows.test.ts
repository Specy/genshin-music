import {flushSync, mount, unmount} from 'svelte'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

// The keyboard is mounted with its keys swapped for a probe that records the row of circles each
// key is handed (test/playerNoteProbe.svelte.ts): what is under test is which rows a tick replaces,
// and that is only visible from the receiving end.
vi.mock('../src/lib/components/pages/Player/PlayerNote.svelte', async () =>
    await import('./playerNoteProbe.svelte'))

// No case here is reached by a key press or a MIDI message.
vi.mock('$stores/KeybindsStore.svelte', async importOriginal => ({
    ...(await importOriginal<typeof import('../src/lib/stores/KeybindsStore.svelte')>()),
    createKeyboardListener: () => () => {},
    createShortcutListener: () => () => {},
}))

vi.mock('$lib/providers/MIDIProvider', () => ({
    MIDIProvider: {
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addInputsListener: vi.fn(),
        removeInputsListener: vi.fn(),
        isNoteRelease: vi.fn(() => false),
        getNotesOfMIDIevent: vi.fn(() => []),
    },
}))

vi.mock('$lib/telemetry', async importOriginal => ({
    ...(await importOriginal<typeof import('../src/lib/telemetry')>()),
    emit: vi.fn(),
    span: () => () => {},
}))

// jsdom has no AudioContext; approaching sounds nothing of its own, so the keyboard only subscribes
// to a context rebuild and never reads the clock.
vi.mock('$lib/providers/AudioProvider', () => ({
    AudioProvider: {
        onContextTeardown: vi.fn(() => () => {}),
        getAudioContext: vi.fn(() => ({currentTime: 0})),
    },
}))

vi.mock('worker-timers', () => ({
    setTimeout: (handler: () => void, ms: number) => globalThis.setTimeout(handler, ms),
    clearTimeout: (id: number) => globalThis.clearTimeout(id),
    setInterval: (handler: () => void, ms: number) => globalThis.setInterval(handler, ms),
    clearInterval: (id: number) => globalThis.clearInterval(id),
}))

import PlayerKeyboard from '../src/lib/components/pages/Player/PlayerKeyboard.svelte'
import {Instrument, type ObservableNote} from '../src/lib/audio/Instrument.svelte'
import type {ApproachingNote} from '../src/lib/core/Songs/SongClasses'
import {playerStore} from '../src/lib/stores/PlayerStore.svelte'
import {playerControlsStore} from '../src/lib/stores/PlayerControlsStore.svelte'
import {buildRecordedSong} from './builders'
import {INSTRUMENTS} from './imports'
import {rowsHanded} from './playerNoteProbe.svelte'

const tickMs = 50

describe('approach circles on the keys', () => {
    let target: HTMLDivElement
    let component: ReturnType<typeof mount> | null
    let onSongFinished: ReturnType<typeof vi.fn>

    beforeEach(() => {
        vi.useFakeTimers()
        rowsHanded.clear()
        playerStore.resetSong()
        playerControlsStore.clearPages()
        playerControlsStore.resetScore()
        playerControlsStore.setState({position: 0, current: 0, sounded: -1, size: 0, end: 0, runEnd: 0})
        target = document.createElement('div')
        document.body.append(target)
        const instrument = new Instrument(INSTRUMENTS[0])
        const data = {
            isLoading: false,
            instrument,
            songDisplayInstrument: instrument,
            songRetarget: null,
            pitch: 'C' as const,
            keyboardSize: 100,
            noteNameType: 'key' as const,
            hasSong: false,
            hasAnimation: false,
            approachRate: 1500,
            keyboardYPosition: 0,
            speedChanger: {name: 'x1' as const, value: 1},
            visualSheetSize: 4,
            hideNotesInPracticeMode: false,
        }
        onSongFinished = vi.fn()
        component = mount(PlayerKeyboard, {
            target,
            props: {
                data,
                functions: {
                    playSound: vi.fn(),
                    releaseSound: vi.fn(),
                    releaseAllSounds: vi.fn(),
                    commitSongNote: vi.fn(),
                    recordSoundedNote: vi.fn(),
                    cancelScheduledSounds: vi.fn(),
                    restartMetronome: vi.fn(),
                    // Player.svelte republishes this prop; the keyboard reads the same object from
                    // its timers, so mutating the harness copy models it
                    setHasSong: (hasSong: boolean) => {
                        data.hasSong = hasSong
                    },
                    onSongFinished,
                    instrumentsLoaded: () => Promise.resolve(),
                },
            },
        })
        flushSync()
    })

    afterEach(() => {
        if (component) unmount(component)
        component = null
        target.remove()
        playerStore.resetSong()
        playerControlsStore.clearPages()
        playerControlsStore.resetScore()
        vi.restoreAllMocks()
        vi.useRealTimers()
    })

    /** Starts an approach run over the whole golden song and waits out its 3-2-1 count-in. */
    async function startApproach() {
        const song = buildRecordedSong()
        playerStore.approaching(song, 0, song.notes.length)
        flushSync()
        for (let waited = 0; playerControlsStore.pagesState.pages.length === 0 && waited < 5000; waited += 10) {
            await vi.advanceTimersByTimeAsync(10)
        }
        expect(playerControlsStore.pagesState.pages.length).toBeGreaterThan(0)
    }

    /** The row each key holds now: the last one it was handed. */
    function currentRows() {
        const rows = new Map<ObservableNote, ApproachingNote[]>()
        rowsHanded.forEach((handed, note) => rows.set(note, handed[handed.length - 1]))
        return rows
    }

    it('hands a new row only to the keys whose circles a tick changed', async () => {
        await startApproach()
        let changedRows = 0
        //rows that held circles through a tick that changed another row: the case a whole-grid
        //replacement fails
        let keptRowsWithCircles = 0
        for (let ticks = 0; !onSongFinished.mock.calls.length && ticks < 200; ticks++) {
            const before = currentRows()
            await vi.advanceTimersByTimeAsync(tickMs)
            flushSync()
            const after = currentRows()
            const ids = (row: ApproachingNote[] = []) => row.map(circle => circle.id).join()
            const changedThisTick = [...before].filter(([note, row]) => ids(after.get(note)) !== ids(row))
            before.forEach((row, note) => {
                if (changedThisTick.some(([changed]) => changed === note)) return
                // the same circles in the same order: the very same array, so the key's `{#each}`
                // is never woken
                expect(after.get(note)).toBe(row)
                if (changedThisTick.length > 0 && row.length > 0) keptRowsWithCircles++
            })
            changedRows += changedThisTick.length
        }
        expect(onSongFinished).toHaveBeenCalled()
        expect(changedRows).toBeGreaterThan(0)
        expect(keptRowsWithCircles).toBeGreaterThan(0)
    })

    // The circles are keyed by id in each key's `{#each}`: two equal ids in one row would make
    // Svelte reuse one circle's element for the other, or throw on the duplicate key.
    it('gives every circle an id of its own, whatever Math.random answers', async () => {
        vi.spyOn(Math, 'random').mockReturnValue(0.5)
        await startApproach()
        await vi.advanceTimersByTimeAsync(10000)
        flushSync()
        expect(onSongFinished).toHaveBeenCalled()
        const circles = new Set<ApproachingNote>()
        rowsHanded.forEach(handed => handed.forEach(row => row.forEach(circle => circles.add(circle))))
        expect(circles.size).toBeGreaterThan(1)
        const ids = new Set([...circles].map(circle => circle.id))
        expect(ids.size).toBe(circles.size)
    })
})
