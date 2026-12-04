import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test'

// The App's own instruments as a listen plays through them (src/lib/music/listen/appAudio.ts),
// with the audio engine stood in for: jsdom has no Web Audio, and what is under test is what a
// load, a pause and a stop do to the shared player, not sound.

const fake = vi.hoisted(() => {
    const state = {
        time: 10,
        holdDecodes: false,
        decodes: [] as ((loaded: boolean) => void)[],
        holdSyncs: false,
        syncs: [] as (() => void)[],
        players: [] as {destroyed: number, audioInstruments: unknown[]}[],
    }
    type Call = [string, ...unknown[]]
    class FakeGain {
        calls: Call[] = []
        connectedTo: unknown[] = []
        gain = {
            value: 1,
            setValueAtTime: (value: number, at: number) => { this.calls.push(['set', value, at]) },
            linearRampToValueAtTime: (value: number, at: number) => { this.calls.push(['ramp', value, at]) },
        }
        connect(node: unknown) { this.connectedTo.push(node) }
        disconnect() { this.calls.push(['disconnect']) }
    }
    const context = {
        get currentTime() { return state.time },
        createGain: () => new FakeGain(),
    }
    class FakeSource {
        stops: unknown[] = []
        private ended: (() => void) | null = null
        stop(at?: number) { this.stops.push(at) }
        addEventListener(_type: string, handler: () => void) { this.ended = handler }
        end() { this.ended?.() }
    }
    class Instrument {
        name: string
        audioContext = context
        volumeNode = new FakeGain()
        buffers = [{duration: 2}]
        supportsSustain = false
        sustainConfig = null
        instrumentData = {notes: []}
        isLoaded = true
        played: {at: number | undefined, through: unknown, source: FakeSource}[] = []
        cancelled: number[] = []
        releasedAll = 0
        constructor(name: string) { this.name = name }
        load() {
            if (!state.holdDecodes) return Promise.resolve(true)
            return new Promise<boolean>(resolve => state.decodes.push(resolve))
        }
        dispose() {}
        getButtonOfNumber() { return 0 }
        play(_number: number, _pitch: string, at?: number, through?: unknown) {
            const source = new FakeSource()
            this.played.push({at, through, source})
            return source
        }
        pressNote() { return null }
        cancelScheduledAfter(at: number) { this.cancelled.push(at) }
        releaseAllNotes() { this.releasedAll++ }
    }
    class AudioPlayer {
        audioInstruments: Instrument[] = []
        destroyed = 0
        constructor() { state.players.push(this) }
        syncInstruments(data: {name: string}[]) {
            const done = () => {
                this.audioInstruments = data.map(entry => new Instrument(entry.name))
                return this.audioInstruments
            }
            if (!state.holdSyncs) return Promise.resolve(done())
            return new Promise<Instrument[]>(resolve => state.syncs.push(() => resolve(done())))
        }
        destroy() { this.destroyed++ }
    }
    const AudioProvider = {
        getAudioContext: () => context,
        now: () => state.time,
        waitReverb: async () => {},
        ensureRunning: async () => context,
        onContextTeardown: () => () => {},
    }
    return {state, Instrument, AudioPlayer, AudioProvider}
})
vi.mock('../src/lib/providers/AudioProvider', () => ({AudioProvider: fake.AudioProvider}))
vi.mock('../src/lib/audio/AudioPlayer', () => ({AudioPlayer: fake.AudioPlayer}))
vi.mock('../src/lib/audio/Instrument.svelte', () => ({Instrument: fake.Instrument}))

import {appListenAudio} from '../src/lib/music/listen/appAudio'
import type {PlannedEvent, PlannedTrack} from '../src/lib/audio/OfflineSongRenderer'
import {INSTRUMENTS} from '../src/lib/core/legacyConfig'

const trackOf = (trackIndex: number, pitch: PlannedTrack['pitch'] = 'C'): PlannedTrack => ({
    trackIndex,
    instrument: INSTRUMENTS[trackIndex % INSTRUMENTS.length],
    settings: {},
    volume: 100,
    pan: 0,
    pitch,
    audible: true,
    destination: 'end',
})
const hitOn = (trackIndex: number): PlannedEvent => ({trackIndex, noteIndex: 0, id: 60, atS: 0, kind: 'play'})

const settle = async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve()
}
const always = () => true
/** The instruments of the player in use, as the stand-in made them. */
const instrumentsOf = (player: {audioInstruments: unknown[]} | undefined) =>
    (player?.audioInstruments ?? []) as InstanceType<typeof fake.Instrument>[]

beforeEach(() => {
    fake.state.time = 10
    fake.state.holdDecodes = false
    fake.state.decodes = []
    fake.state.holdSyncs = false
    fake.state.syncs = []
    fake.state.players = []
})

afterEach(() => {
    vi.useRealTimers()
})

describe('a load that is no longer wanted changes nothing', () => {
    it('stopped while its samples decode: no player is made', async () => {
        fake.state.holdDecodes = true
        const audio = appListenAudio()
        const loading = audio.load([trackOf(0)], always)
        await settle()
        expect(fake.state.decodes).toHaveLength(1)
        audio.release()
        for (const decode of fake.state.decodes) decode(true)
        expect(await loading).toBe(false)
        expect(fake.state.players).toEqual([])
    })

    it('stopped while it fills the player: the player is let go once that is done, and not made again', async () => {
        fake.state.holdSyncs = true
        const audio = appListenAudio()
        const loading = audio.load([trackOf(0)], always)
        await settle()
        expect(fake.state.syncs).toHaveLength(1)
        audio.release()
        fake.state.syncs[0]()
        expect(await loading).toBe(false)
        await vi.waitFor(() => expect(fake.state.players[0].destroyed).toBe(1))
        expect(fake.state.players).toHaveLength(1)
        audio.sound(hitOn(0), trackOf(0), 11)
        expect(instrumentsOf(fake.state.players[0]).flatMap(instrument => instrument.played)).toEqual([])
    })

    it('replaced by a later one while it fills the player: the later one\'s instruments are the ones played', async () => {
        fake.state.holdSyncs = true
        const audio = appListenAudio()
        let firstWanted = true
        const first = audio.load([trackOf(0)], () => firstWanted)
        await settle()
        firstWanted = false
        const second = audio.load([trackOf(0), trackOf(1)], always)
        await settle()
        // Whatever fills the player, the newest first, until nothing is left to fill it.
        while (fake.state.syncs.length > 0) {
            const newest = fake.state.syncs.pop()
            newest?.()
            await settle()
        }
        expect(await first).toBe(false)
        expect(await second).toBe(true)
        audio.sound(hitOn(1), trackOf(1), 11)
        expect(instrumentsOf(fake.state.players[0])[1]?.played).toHaveLength(1)
    })
})

describe('what sounds', () => {
    it('a pause fades the hits that ring, and takes back those still to come', async () => {
        const audio = appListenAudio()
        expect(await audio.load([trackOf(0)], always)).toBe(true)
        const [instrument] = instrumentsOf(fake.state.players[0])
        audio.sound(hitOn(0), trackOf(0), 9.5)
        audio.sound(hitOn(0), trackOf(0), 10.5)
        audio.sound(hitOn(0), trackOf(0), 9.8)
        const [ringing, coming, ended] = instrument.played
        // Each hit goes through a gain of its own, on to the instrument.
        expect(ringing.through).not.toBe(coming.through)
        expect(ringing.through).toMatchObject({connectedTo: [instrument.volumeNode]})
        ended.source.end()
        audio.silence()
        expect(ringing.through).toMatchObject({calls: [['set', 1, 10], ['ramp', 0, 10.05]]})
        expect(ringing.source.stops).toEqual([10.05])
        expect(coming.through).toMatchObject({calls: [['disconnect']]})
        expect(instrument.cancelled).toEqual([10])
        expect(instrument.releasedAll).toBe(1)
        // A hit that had ended is left alone, and nothing is faded twice.
        expect(ended.source.stops).toEqual([])
        audio.silence()
        expect(ringing.source.stops).toEqual([10.05])
    })

    it('a stop fades what rings, then lets the instruments go', async () => {
        const audio = appListenAudio()
        await audio.load([trackOf(0)], always)
        const [instrument] = instrumentsOf(fake.state.players[0])
        audio.sound(hitOn(0), trackOf(0), 9.5)
        audio.release()
        expect(instrument.played[0].source.stops).toEqual([10.05])
        expect(fake.state.players[0].destroyed).toBe(0)
        await vi.waitFor(() => expect(fake.state.players[0].destroyed).toBe(1))
    })

    it('a hit lasts as long as its sample, shorter at a higher Basepoint', async () => {
        const audio = appListenAudio()
        await audio.load([trackOf(0)], always)
        expect(audio.lengthS(hitOn(0), trackOf(0))).toBe(2)
        expect(audio.lengthS(hitOn(0), trackOf(0, 'D'))).toBeCloseTo(2 / 2 ** (2 / 12))
        expect(audio.lengthS(hitOn(5), trackOf(5))).toBe(0)
    })
})
