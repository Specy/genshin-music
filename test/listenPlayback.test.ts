import {describe, expect, it} from 'vite-plus/test'
import {listenableSong, ListenPlayback, planListen, WHOLE_SONG, type ListenAudio, type ListenShape} from '../src/lib/music/listen/playback'
import type {PlannedEvent, PlannedTrack} from '../src/lib/audio/OfflineSongRenderer'
import {Instrument} from '../src/lib/audio/Instrument.svelte'
import {APP_NAME, ComposedSong, INSTRUMENTS, RecordedNote, RecordedSong, VsrgSong} from './imports'

// A listen (src/lib/music/listen/playback.ts) on stood-in audio: the clock is a number the test
// moves, and the transport's wake timer is fired by hand, as test/playerTransport.test.ts does,
// because jsdom has no AudioContext and the real timer runs in a Worker.

type Sound = {kind: PlannedEvent['kind'], id: number, at: number, durationMs?: number, skipMs?: number}

/** `hitS`: how long each hit rings once begun. */
function standIn(hitS = 0) {
    const clock = {t: 0}
    const sounds: Sound[] = []
    const counts = {silenced: 0, released: 0}
    const audio: ListenAudio = {
        now: () => clock.t,
        start: async () => {},
        load: async () => true,
        lengthS: event => event.kind === 'press' ? (event.durationMs ?? 0) / 1000 : hitS,
        sound(event: PlannedEvent, _track: PlannedTrack, at: number, skipMs?: number) {
            sounds.push({kind: event.kind, id: event.id, at: round(at), durationMs: event.durationMs, skipMs})
        },
        silence: () => { counts.silenced++ },
        retract: () => {},
        release: () => { counts.released++ },
        onTeardown: () => () => {},
    }
    let nextId = 1
    const pending = new Map<number, {handler: () => void, target: number}>()
    const timer = {
        setTimeout(handler: () => void, ms: number) {
            const id = nextId++
            pending.set(id, {handler, target: clock.t + ms / 1000})
            return id
        },
        clearTimeout(id: number) {
            pending.delete(id)
        },
    }
    /** Moves the clock to `t`, waking the transport at each time it asked for on the way. */
    function advanceTo(t: number) {
        for (;;) {
            const due = [...pending.entries()]
                .filter(([, sleep]) => sleep.target <= t + 1e-9)
                .sort((a, b) => a[1].target - b[1].target)[0]
            if (due === undefined) break
            pending.delete(due[0])
            clock.t = Math.max(clock.t, due[1].target)
            due[1].handler()
        }
        clock.t = t
    }
    return {clock, sounds, counts, audio, timer, advanceTo}
}

const round = (seconds: number) => Math.round(seconds * 1000) / 1000

/** Four notes: at 0, 0.5 and 1 s, then a silence to the last at 3 s. */
function songOf(notes: [time: number, duration: number][] = [[0, 0], [500, 0], [1000, 0], [3000, 0]], instrument = INSTRUMENTS[0]) {
    const song = new RecordedSong('Listen test', [], [instrument])
    song.pitch = 'C'
    song.notes = notes.map(([time, duration], index) => new RecordedNote(60 + index, time, duration, 0))
    return song
}

function playbackOf(song: RecordedSong = songOf(), hitS = 0) {
    const harness = standIn(hitS)
    let finished = 0
    const playback = new ListenPlayback(planListen(song), harness.audio, () => { finished++ }, harness.timer)
    return {...harness, playback, finished: () => finished}
}

describe('a listen', () => {
    it('plays every note at its time on the audio clock, then waits at its end, and plays from its start again', () => {
        const {playback, sounds, advanceTo, finished} = playbackOf()
        expect(playback.durationS).toBe(3)
        expect(playback.play()).toBe(true)
        advanceTo(5)
        // A tenth of a second after the press, and the song's own spacing after that.
        expect(sounds.map(sound => sound.at)).toEqual([0.1, 0.6, 1.1, 3.1])
        expect(finished()).toBe(1)
        expect(playback.playing).toBe(false)
        expect(playback.atEnd).toBe(true)
        expect(playback.position()).toBe(3)
        // Play at the end starts it again from the start.
        expect(playback.play()).toBe(true)
        expect(playback.position()).toBe(0)
        advanceTo(10)
        expect(sounds.slice(4).map(sound => sound.at)).toEqual([5.1, 5.6, 6.1, 8.1])
    })

    it('reads where it is off the audio clock, and stays there while paused', () => {
        const {playback, sounds, counts, advanceTo} = playbackOf()
        playback.play()
        advanceTo(0.6)
        expect(playback.position()).toBeCloseTo(0.5)
        playback.pause()
        // What was handed to the clock ahead is taken back.
        expect(counts.silenced).toBe(1)
        advanceTo(4)
        expect(playback.position()).toBeCloseTo(0.5)
        const before = sounds.length
        playback.play()
        advanceTo(10)
        // From 0.5 s on, a tenth of a second after the resume at 4 s.
        expect(sounds.slice(before).map(sound => sound.at)).toEqual([4.1, 4.6, 6.6])
    })

    it('a seek while it plays goes on from there, keeping the silence before the next note', () => {
        const {playback, sounds, counts, advanceTo} = playbackOf()
        playback.play()
        advanceTo(0.2)
        const before = sounds.length
        expect(playback.seek(2)).toBe(true)
        expect(counts.silenced).toBe(1)
        expect(playback.position()).toBe(2)
        advanceTo(5)
        // The note at 3 s sounds one second after 2 s is reached, which is a tenth after the seek.
        expect(sounds.slice(before).filter(sound => sound.id === 63).map(sound => sound.at)).toEqual([1.3])
    })

    it('playAt sounds the second asked for at the audio time asked for, for a caller keeping its own clock', () => {
        const {playback, sounds, advanceTo} = playbackOf()
        expect(playback.playAt(0.5, 2)).toBe(true)
        advanceTo(5)
        // 0.5 s of the song at 2 s of the clock: the notes at 0.5, 1 and 3 s.
        expect(sounds.map(sound => sound.at)).toEqual([2, 2.5, 4.5])
        expect(playback.position()).toBe(3)
    })

    it('playAt from before the song starts it where the clock reaches its first second', () => {
        const {playback, sounds, advanceTo} = playbackOf()
        // A count-in: the song's second -1.5 at 0.2 s of the clock puts its start at 1.7 s.
        expect(playback.playAt(-1.5, 0.2)).toBe(true)
        advanceTo(6)
        expect(sounds.map(sound => sound.at)).toEqual([1.7, 2.2, 2.7, 4.7])
    })

    it('a seek while paused only moves where it will start', () => {
        const {playback, sounds} = playbackOf()
        expect(playback.seek(1)).toBe(true)
        expect(playback.position()).toBe(1)
        expect(sounds).toEqual([])
        expect(playback.seek(99)).toBe(true)
        expect(playback.position()).toBe(3)
    })

    it('held notes that sound across the point it starts from come in there, part way into their sample', () => {
        const sustaining = INSTRUMENTS.find(name => new Instrument(name).supportsSustain)
        if (sustaining === undefined) throw new Error('no instrument sustains in this game')
        const {playback, sounds, advanceTo} = playbackOf(songOf([[0, 2000], [1500, 0]], sustaining))
        playback.seek(1)
        playback.play()
        advanceTo(0.01)
        // The first note was pressed at 0 for 2 s: 1 s of it is left, entered 1 s in, at once.
        expect(sounds.filter(sound => sound.id === 60)).toEqual([{kind: 'press', id: 60, at: 0.1, durationMs: 1000, skipMs: 1000}])
    })

    it('held notes are all that is left from a point inside the last one: they sound there, and it ends when they have', () => {
        const sustaining = INSTRUMENTS.find(name => new Instrument(name).supportsSustain)
        if (sustaining === undefined) throw new Error('no instrument sustains in this game')
        const {playback, sounds, advanceTo, finished} = playbackOf(songOf([[0, 0], [3000, 1000]], sustaining))
        expect(playback.durationS).toBe(4)
        expect(playback.play(3.5)).toBe(true)
        expect(playback.playing).toBe(true)
        // Half a second of the last note is left, entered half a second in, a tenth after the press.
        expect(sounds).toEqual([{kind: 'press', id: 61, at: 0.1, durationMs: 500, skipMs: 500}])
        advanceTo(0.55)
        expect(finished()).toBe(0)
        expect(playback.position()).toBeCloseTo(3.95)
        advanceTo(0.7)
        expect(finished()).toBe(1)
    })

    it('a play from the very end plays nothing', () => {
        const sustaining = INSTRUMENTS.find(name => new Instrument(name).supportsSustain)
        if (sustaining === undefined) throw new Error('no instrument sustains in this game')
        const {playback, sounds} = playbackOf(songOf([[0, 0], [3000, 1000]], sustaining))
        expect(playback.play(4)).toBe(false)
        expect(playback.playing).toBe(false)
        expect(sounds).toEqual([])
        const hits = playbackOf(songOf(), 0.5)
        expect(hits.playback.play(99)).toBe(false)
        expect(hits.sounds).toEqual([])
    })

    it('lasts until its last note has rung, not until it begins', () => {
        const {playback, advanceTo, finished} = playbackOf(songOf(), 0.5)
        expect(playback.durationS).toBe(3.5)
        playback.play()
        advanceTo(3.2)
        expect(finished()).toBe(0)
        expect(playback.position()).toBeCloseTo(3.1)
        advanceTo(3.7)
        expect(finished()).toBe(1)
    })

    it('a song whose every track is muted has nothing to play', () => {
        const song = songOf()
        song.instruments[0].muted = true
        expect(planListen(song).events).toEqual([])
        expect(planListen(songOf()).events).toHaveLength(4)
    })
})

function shapedOf(shape: Partial<ListenShape>, song: RecordedSong = songOf(), hitS = 0) {
    const harness = standIn(hitS)
    let finished = 0
    const playback = new ListenPlayback(planListen(song), harness.audio, () => { finished++ }, harness.timer, {...WHOLE_SONG, ...shape})
    return {...harness, playback, finished: () => finished}
}

describe('a listen played slower, faster, or in part', () => {
    it('at half speed, every note comes twice as far apart, and where it is is still the song\'s own time', () => {
        const {playback, sounds, advanceTo, finished} = shapedOf({speed: 0.5})
        playback.play()
        advanceTo(1.1)
        // One second of sound is half a second of the song.
        expect(playback.position()).toBeCloseTo(0.5)
        advanceTo(10)
        expect(sounds.map(sound => sound.at)).toEqual([0.1, 1.1, 2.1, 6.1])
        expect(finished()).toBe(1)
    })

    it('a held note is held as long as the speed makes it', () => {
        const sustaining = INSTRUMENTS.find(name => new Instrument(name).supportsSustain)
        if (sustaining === undefined) throw new Error('no instrument sustains in this game')
        const {playback, sounds, advanceTo} = shapedOf({speed: 2}, songOf([[0, 1000], [2000, 0]], sustaining))
        playback.play()
        advanceTo(5)
        expect(sounds.map(sound => sound.at)).toEqual([0.1, 1.1])
        expect(sounds[0]).toMatchObject({id: 60, durationMs: 500})
    })

    it('plays only its section, and waits at the section\'s end once it ends', () => {
        const {playback, sounds, advanceTo, finished} = shapedOf({fromS: 0.5, toS: 3})
        expect(playback.position()).toBe(0.5)
        playback.play()
        // From the section's start, a tenth after the press; the note at 3 s is after it.
        advanceTo(10)
        expect(sounds.map(sound => sound.id)).toEqual([61, 62])
        expect(sounds.map(sound => sound.at)).toEqual([0.1, 0.6])
        expect(finished()).toBe(1)
        expect(playback.position()).toBe(3)
    })

    it('ends its section where the next note would begin, and keeps a seek inside it', () => {
        const {playback, advanceTo, finished} = shapedOf({fromS: 0, toS: 1})
        playback.play()
        advanceTo(1.05)
        expect(finished()).toBe(0)
        expect(playback.position()).toBeLessThan(1)
        advanceTo(1.15)
        expect(finished()).toBe(1)
        expect(playback.seek(2.5)).toBe(true)
        expect(playback.position()).toBe(1)
        expect(playback.seek(-1)).toBe(true)
        expect(playback.position()).toBe(0)
    })

    it('a section that loops starts again from its start each time it ends', () => {
        const {playback, sounds, advanceTo, finished} = shapedOf({fromS: 0.5, toS: 3, loop: true})
        playback.play()
        advanceTo(6)
        expect(finished()).toBe(0)
        expect(playback.playing).toBe(true)
        // 0.5 to 3 s lasts 2.5 s: the section sounds again a tenth after each end.
        expect(sounds.filter(sound => sound.id === 61).map(sound => sound.at)).toEqual([0.1, 2.7, 5.3])
    })

    it('a new shape while it plays goes on from where it is at the new speed', () => {
        const {playback, sounds, advanceTo, counts} = shapedOf({})
        playback.play()
        advanceTo(0.6)
        const before = sounds.length
        playback.reshape({...WHOLE_SONG, speed: 0.5})
        expect(counts.silenced).toBe(1)
        expect(playback.playing).toBe(true)
        expect(playback.position()).toBeCloseTo(0.5)
        advanceTo(10)
        // The note at 1 s, half a second of the song on, comes a second after the tenth of margin.
        expect(sounds.slice(before).filter(sound => sound.id === 62).map(sound => sound.at)).toEqual([1.7])
    })

    it('a new section that no longer holds where it is plays from the section\'s start', () => {
        const {playback, sounds, advanceTo} = shapedOf({})
        playback.play()
        advanceTo(0.6)
        const before = sounds.length
        playback.reshape({...WHOLE_SONG, fromS: 1, toS: 3})
        expect(playback.position()).toBe(1)
        advanceTo(10)
        expect(sounds.slice(before).map(sound => sound.id)).toEqual([62])
        // Paused, a section that holds where it is leaves it there.
        const paused = shapedOf({})
        paused.playback.seek(2)
        paused.playback.reshape({...WHOLE_SONG, fromS: 1})
        expect(paused.playback.position()).toBe(2)
    })
})

describe('the songs a listen takes', () => {
    it('a recorded song, as the App stores it', () => {
        const song = listenableSong(songOf().serialize())
        expect(song).toBeInstanceOf(RecordedSong)
        expect(song?.notes.map(note => note.time)).toEqual([0, 500, 1000, 3000])
    })

    it('a composed song, from its first column with no silence before it', () => {
        const composed = new ComposedSong('Composed', [INSTRUMENTS[0]])
        composed.columns[0].addNote(0, 60)
        composed.columns[2].addNote(0, 62)
        const song = listenableSong(composed.serialize())
        expect(song).toBeInstanceOf(RecordedSong)
        expect(song?.notes[0].time).toBe(0)
        expect(song?.notes).toHaveLength(2)
    })

    it("the other game's song, converted to this App's instruments", () => {
        const serialized = songOf().serialize()
        const other = APP_NAME === 'Sky' ? 'Genshin' : 'Sky'
        const song = listenableSong({...serialized, data: {...serialized.data, appName: other}})
        expect(song).toBeInstanceOf(RecordedSong)
        for (const instrument of song?.instruments ?? []) expect(INSTRUMENTS).toContain(instrument.name)
    })

    it('not a chart, nor anything that is no song', () => {
        expect(listenableSong(new VsrgSong('Chart').serialize())).toBeNull()
        expect(listenableSong({name: 'nothing'})).toBeNull()
        expect(listenableSong(null)).toBeNull()
    })
})
