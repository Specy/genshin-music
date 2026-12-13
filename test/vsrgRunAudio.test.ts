// Guards for a VSRG run's sound on the audio clock (src/lib/audio/VsrgRunAudio.ts, ADR-0026).
//
// The background song goes through stood-in listen audio and the chart's sounds through a stub,
// both recording the audio-clock time each note is handed; the clock is a number the test moves,
// heard 20 ms behind what is scheduled, and the transports' wake timer is fired by hand, as
// test/listenPlayback.test.ts and test/playerTransport.test.ts do.
import {describe, expect, it} from 'vite-plus/test'
import type {ListenAudio} from '../src/lib/music/listen/playback'
import type {PlannedEvent, PlannedTrack} from '../src/lib/audio/OfflineSongRenderer'
import {unmutedLayers, VsrgRunAudio} from '../src/lib/audio/VsrgRunAudio'
import {INSTRUMENTS, RecordedNote, RecordedSong, VsrgHitObject} from './imports'

const LATENCY_S = 0.02
const round = (seconds: number) => Math.round(seconds * 1000) / 1000

type Sound = {track: number, id: number, at: number, holdMs?: number}

function harness() {
    const time = {t: 0}
    const song: Sound[] = []
    const chart: Sound[] = []
    const counts = {silenced: 0, released: 0, retracted: 0, chartSilenced: 0}
    /** Takes back from `sounds` what starts at or after `from` and has not started, as an instrument does. */
    const takeBack = (sounds: Sound[], from: number) => {
        const kept = sounds.filter(sound => sound.at <= time.t || sound.at < from)
        sounds.splice(0, sounds.length, ...kept)
    }
    const audio: ListenAudio = {
        now: () => time.t,
        start: async () => {},
        load: async () => true,
        lengthS: () => 0,
        sound(event: PlannedEvent, _track: PlannedTrack, at: number) {
            song.push({track: event.trackIndex, id: event.id, at: round(at)})
        },
        silence: () => { counts.silenced++ },
        retract: from => takeBack(song, from),
        release: () => { counts.released++ },
        onTeardown: () => () => {},
    }
    let nextId = 1
    const pending = new Map<number, {handler: () => void, target: number}>()
    const timer = {
        setTimeout(handler: () => void, ms: number) {
            const id = nextId++
            pending.set(id, {handler, target: time.t + ms / 1000})
            return id
        },
        clearTimeout(id: number) {
            pending.delete(id)
        },
    }
    function advanceTo(t: number) {
        for (;;) {
            const due = [...pending.entries()]
                .filter(([, sleep]) => sleep.target <= t + 1e-9)
                .sort((a, b) => a[1].target - b[1].target)[0]
            if (due === undefined) break
            pending.delete(due[0])
            time.t = Math.max(time.t, due[1].target)
            due[1].handler()
        }
        time.t = t
    }
    const tracks: {hitObjects: VsrgHitObject[]}[] = [{hitObjects: []}]
    /** The moment each read of the heard time was asked at: a frame's own time, or undefined for now. */
    const heardAt: (number | undefined)[] = []
    const run = new VsrgRunAudio({
        audio,
        source: {
            now: () => time.t,
            heardNow: (atMs?: number) => {
                heardAt.push(atMs)
                return time.t - LATENCY_S
            },
        },
        timer,
        chart: {
            tracks: () => tracks,
            sound: (track, id, at, holdMs) => { chart.push({track, id, at: round(at), holdMs}) },
            retract: from => {
                counts.retracted++
                takeBack(chart, from)
            },
            silence: () => { counts.chartSilenced++ },
        },
    })
    return {time, song, chart, counts, run, tracks, advanceTo, heardAt}
}

/** Notes at 0, 0.5, 1 and 3 s on track 0, and one at 0.5 s on track 1. */
function songOf() {
    const song = new RecordedSong('Run test', [], [INSTRUMENTS[0], INSTRUMENTS[0]])
    song.pitch = 'C'
    song.notes = [
        new RecordedNote(60, 0, 0, 0),
        new RecordedNote(61, 500, 0, 0),
        new RecordedNote(70, 500, 0, 1),
        new RecordedNote(62, 1000, 0, 0),
        new RecordedNote(63, 3000, 0, 0),
    ]
    return song
}

function hitObject(timestamp: number, notes: number[], holdMs = 0) {
    const object = new VsrgHitObject(0, timestamp)
    object.notes = notes
    object.isHeld = holdMs > 0
    object.holdDuration = holdMs
    return object
}

describe('a VSRG run on the audio clock', () => {
    it('plays its background song from a count-in, the song starting where the clock reaches its 0', async () => {
        const h = harness()
        await h.run.setBackground(songOf())
        h.run.start(-1000)
        h.advanceTo(5)
        // The run's -1000 at 0.1 s puts the song's 0 at 1.1 s.
        expect(h.song.map(sound => sound.at)).toEqual([1.1, 1.6, 1.6, 2.1, 4.1])
    })

    it('is drawn where it is heard, behind what is scheduled by the output latency', async () => {
        const h = harness()
        h.run.start(0)
        h.time.t = 0.62
        expect(h.run.positionMs()).toBeCloseTo(500, 6)
    })

    it('reads the heard time at the moment it is asked for, a frame\'s own time or now', () => {
        const h = harness()
        h.run.start(0)
        h.time.t = 0.62
        h.heardAt.length = 0
        h.run.positionMs(5012.5)
        h.run.positionMs()
        expect(h.heardAt).toEqual([5012.5, undefined])
    })

    it('plays the song earlier than the chart by its offset', async () => {
        const h = harness()
        await h.run.setBackground(songOf())
        h.run.setOffset(200)
        h.run.start(0)
        h.advanceTo(5)
        // The song's 0.2 s at the run's 0: its first note, before that, is not played.
        expect(h.song.map(sound => sound.at)).toEqual([0.4, 0.4, 0.9, 2.9])
    })

    it('takes back what it committed at a pause, and goes on from where it was heard', async () => {
        const h = harness()
        await h.run.setBackground(songOf())
        h.run.start(0)
        h.advanceTo(0.72)
        const at = h.run.pause()
        expect(at).toBeCloseTo(600, 6)
        expect(h.counts.silenced).toBe(1)
        // once as the run started (clearing any before it), once at the pause
        expect(h.counts.chartSilenced).toBe(2)
        h.advanceTo(3)
        expect(h.run.positionMs()).toBeCloseTo(600, 6)
        const before = h.song.length
        h.run.start(h.run.positionMs())
        h.advanceTo(10)
        // From 0.6 s of the song, a tenth of a second after the resume at 3 s.
        expect(h.song.slice(before).map(sound => sound.at)).toEqual([3.5, 5.5])
    })

    it('carries out the seeks of one task once, from the last, playing nothing it skipped', async () => {
        const h = harness()
        await h.run.setBackground(songOf())
        h.run.start(0)
        h.advanceTo(0.05)
        const before = h.song.length
        const silenced = h.counts.silenced
        h.run.seek(800)
        h.run.seek(2000)
        expect(h.run.positionMs()).toBe(2000)
        await Promise.resolve()
        expect(h.counts.silenced).toBe(silenced + 1)
        h.advanceTo(5)
        // Only the note at 3 s: one second after 2 s, which is reached a tenth after the seek.
        expect(h.song.slice(before).map(sound => sound.at)).toEqual([1.15])
    })

    it('leaves out the tracks the chart mutes', async () => {
        const h = harness()
        await h.run.setBackground(songOf())
        h.run.setLayers(unmutedLayers([{muted: true}], 2))
        h.run.start(0)
        h.advanceTo(5)
        expect(h.song.map(sound => sound.track)).toEqual([1])
    })

    it('goes through the chart and its song faster at a higher speed, its holds held shorter', async () => {
        const h = harness()
        await h.run.setBackground(songOf())
        h.tracks[0].hitObjects = [hitObject(1000, [5], 400)]
        h.run.setSpeed(2)
        h.run.start(0)
        h.advanceTo(5)
        expect(h.song.map(sound => sound.at)).toEqual([0.1, 0.35, 0.35, 0.6, 1.6])
        expect(h.chart).toEqual([{track: 0, id: 5, at: 0.6, holdMs: 200}])
    })

    it('commits the chart again when it changes, and does not sound again a hit object tapped in', () => {
        const h = harness()
        const first = hitObject(500, [1])
        h.tracks[0].hitObjects = [first]
        h.run.start(0)
        h.advanceTo(0.2)
        expect(h.chart.map(sound => sound.at)).toEqual([0.6])
        const tapped = hitObject(800, [2])
        const added = hitObject(900, [3])
        h.tracks[0].hitObjects = [first, tapped, added]
        h.run.markSounded(tapped)
        h.run.chartChanged()
        expect(h.counts.retracted).toBe(1)
        h.advanceTo(3)
        // The first once (taken back and committed again), the one added, and never the tapped one.
        expect(h.chart.map(sound => [sound.id, sound.at])).toEqual([[1, 0.6], [3, 1]])
    })

    it('leaves a note due before a change takes effect to sound once, never dropping it', () => {
        const h = harness()
        // at 0.6, 0.615 and 0.7 s of the audio clock
        h.tracks[0].hitObjects = [hitObject(500, [1]), hitObject(515, [2]), hitObject(600, [3])]
        h.run.start(0)
        h.advanceTo(0.6)
        // The chart changes 15 ms before its second note: the change takes effect 20 ms ahead.
        h.run.chartChanged()
        h.advanceTo(3)
        expect(h.chart.map(sound => [sound.id, sound.at])).toEqual([[1, 0.6], [2, 0.615], [3, 0.7]])
    })

    it('changes speed a moment ahead, each note sounding once, those before it as they were', async () => {
        const h = harness()
        await h.run.setBackground(songOf())
        h.tracks[0].hitObjects = [hitObject(500, [1]), hitObject(600, [2])]
        h.run.start(0)
        h.advanceTo(0.59)
        h.run.setSpeed(2)
        h.advanceTo(5)
        // From 0.61 s on, where the run is at 510 ms, at twice the pace: the song's 1 s at 0.855 and
        // its 3 s at 1.855, the chart's 600 ms at 0.655. What was due at 0.6 sounded there, once.
        expect(h.song.map(sound => sound.at)).toEqual([0.1, 0.6, 0.6, 0.855, 1.855])
        expect(h.chart.map(sound => [sound.id, sound.at])).toEqual([[1, 0.6], [2, 0.655]])
        // Drawn as it is heard, without a jump: the old pace up to the moment, the new one after it.
        h.time.t = 0.62
        expect(h.run.positionMs()).toBeCloseTo(500, 6)
        h.time.t = 0.68
        expect(h.run.positionMs()).toBeCloseTo(610, 6)
    })

    it('lets the last notes ring out at its end, taking back only what was still to come', async () => {
        const h = harness()
        await h.run.setBackground(songOf())
        h.tracks[0].hitObjects = [hitObject(1000, [1], 400), hitObject(2500, [2])]
        h.run.start(0)
        h.advanceTo(1.15)
        h.run.finish(1050)
        h.advanceTo(5)
        // Nothing faded or let go (the run's start cleared the chart once), and nothing to come played.
        expect(h.counts.silenced).toBe(0)
        expect(h.counts.chartSilenced).toBe(1)
        expect(h.song.map(sound => sound.at)).toEqual([0.1, 0.6, 0.6, 1.1])
        expect(h.chart.map(sound => [sound.id, sound.at])).toEqual([[1, 1.1]])
        expect(h.run.running).toBe(false)
        expect(h.run.positionMs()).toBe(1050)
    })

    it('gives an early hit its note\'s own time on the audio clock, and a late one none', () => {
        const h = harness()
        expect(h.run.aheadAudioTime(500)).toBeNull()
        h.run.start(0)
        h.time.t = 0.45
        // The note at 500 ms sounds at 0.6 s: a press now, before it, is committed there.
        expect(h.run.aheadAudioTime(500)).toBeCloseTo(0.6, 9)
        h.time.t = 0.61
        // Its time has passed: the press sounds at once.
        expect(h.run.aheadAudioTime(500)).toBeNull()
        h.run.pause()
        expect(h.run.aheadAudioTime(2000)).toBeNull()
    })

    it('lets its instruments go once', () => {
        const h = harness()
        h.run.dispose()
        h.run.dispose()
        expect(h.counts.released).toBe(1)
    })
})

describe('the background tracks heard', () => {
    it('are all of them, said as null, when none is muted', () => {
        expect(unmutedLayers([], 3)).toBeNull()
        expect(unmutedLayers([{muted: false}, {}], 2)).toBeNull()
    })

    it('are those not muted, by index', () => {
        expect(unmutedLayers([{muted: false}, {muted: true}, {}], 3)).toEqual([0, 2])
    })
})
