// The Player's and the Zen Keyboard's usage summaries (src/lib/components/pages/Player/
// playerTelemetry.ts, ADR-0022): what a person did with a loaded song, and with the keyboard when no
// song was, counted in memory and sent as one event when the stretch ends.
//
// What silently breaks without it:
// - one event per run instead of per song: a restart, a seek or a mode change bumps the store's
//   key exactly like a new song does, and only the song's identity tells them apart.
// - paused or hidden time counted as played, so a tab left open on a paused song reads as hours of
//   practice.
// - a stretch lost as the page hides: the hide has to send what ran so far and start the next one,
//   or a phone that never "leaves" the Player sends nothing at all.
import {describe, expect, it, vi} from 'vite-plus/test'
import {
    KeyTally,
    PLAYING_GAP_CAP_MS,
    PlayerSession,
    noteNamesWord,
    sendKeysPlayed,
} from '$cmp/pages/Player/playerTelemetry'

function clock() {
    let now = 0
    return {
        now: () => now,
        advance: (ms: number) => {
            now += ms
        },
    }
}

function session() {
    const time = clock()
    const send = vi.fn()
    return {time, send, player: new PlayerSession(send, time.now)}
}

describe('PlayerSession', () => {
    it('sends one stretch per song, however many runs it had', () => {
        const {time, send, player} = session()
        const song = {}
        player.observe(song, 'play', false)
        time.advance(10_000)
        //a restart and a seek publish the same song again
        player.observe(song, 'play', false)
        player.observe(song, 'play', false)
        time.advance(5_000)
        player.observe(null, 'stop', false)
        expect(send).toHaveBeenCalledTimes(1)
        expect(send).toHaveBeenCalledWith('player.session.ended', {
            detail: 'play',
            value: 15,
            value2: 0,
            value3: 0,
        })
    })

    it('ends the stretch when another song replaces it', () => {
        const {time, send, player} = session()
        player.observe({}, 'practice', false)
        time.advance(4_000)
        player.observe({}, 'play', false)
        expect(send).toHaveBeenCalledWith('player.session.ended', expect.objectContaining({detail: 'practice', value: 4}))
        time.advance(2_000)
        player.leave()
        expect(send).toHaveBeenLastCalledWith('player.session.ended', expect.objectContaining({detail: 'play', value: 2}))
    })

    it('names the mode the stretch ran longest in', () => {
        const {time, send, player} = session()
        const song = {}
        player.observe(song, 'play', false)
        time.advance(3_000)
        player.observe(song, 'approaching', false)
        time.advance(8_000)
        player.observe(song, 'practice', false)
        time.advance(2_000)
        player.leave()
        expect(send).toHaveBeenCalledWith('player.session.ended', expect.objectContaining({detail: 'approaching', value: 13}))
    })

    it('does not count paused time', () => {
        const {time, send, player} = session()
        const song = {}
        player.observe(song, 'play', false)
        time.advance(5_000)
        player.observe(song, 'play', true)
        time.advance(60_000)
        player.observe(song, 'play', false)
        time.advance(5_000)
        player.leave()
        expect(send).toHaveBeenCalledWith('player.session.ended', expect.objectContaining({value: 10}))
    })

    it('counts finished runs and keys pressed during the stretch', () => {
        const {time, send, player} = session()
        player.observe({}, 'practice', false)
        player.press('Lyre')
        player.press('Lyre')
        player.finished()
        player.press('Lyre')
        player.finished()
        time.advance(20_000)
        player.leave()
        expect(send).toHaveBeenCalledWith('player.session.ended', {
            detail: 'practice',
            value: 20,
            value2: 2,
            value3: 3,
        })
    })

    it('does not send a stretch that ran under a second', () => {
        const {time, send, player} = session()
        player.observe({}, 'play', false)
        time.advance(400)
        player.observe({}, 'play', false)
        expect(send).not.toHaveBeenCalled()
    })

    it('sends the stretch as the page hides, not counting hidden time, and starts the next as it shows', () => {
        const {time, send, player} = session()
        const song = {}
        player.observe(song, 'play', false)
        time.advance(6_000)
        player.hidden()
        expect(send).toHaveBeenCalledTimes(1)
        expect(send).toHaveBeenLastCalledWith('player.session.ended', expect.objectContaining({value: 6}))
        time.advance(3_600_000)
        player.shown()
        time.advance(3_000)
        player.observe(song, 'play', false)
        player.observe(null, 'stop', false)
        expect(send).toHaveBeenCalledTimes(2)
        expect(send).toHaveBeenLastCalledWith('player.session.ended', expect.objectContaining({value: 3}))
    })

    it('hides once, however many times it is told', () => {
        const {time, send, player} = session()
        player.observe({}, 'play', false)
        time.advance(6_000)
        player.hidden()
        player.hidden()
        player.leave()
        expect(send).toHaveBeenCalledTimes(1)
    })

    it('sums the keys pressed with no song loaded as free play, as the page hides or is left', () => {
        const {time, send, player} = session()
        player.press('Vintage-Lyre')
        time.advance(1_000)
        player.press('Vintage-Lyre')
        time.advance(1_000)
        player.press('Vintage-Lyre')
        player.hidden()
        expect(send).toHaveBeenCalledWith('player.freeplay.ended', {detail: 'vintage-lyre', value: 2, value2: 3})
        player.shown()
        player.leave()
        expect(send).toHaveBeenCalledTimes(1)
    })

    it('counts keys pressed while a song runs in the song, not in free play', () => {
        const {time, send, player} = session()
        player.observe({}, 'play', false)
        player.press('Lyre')
        time.advance(2_000)
        player.leave()
        expect(send).toHaveBeenCalledTimes(1)
        expect(send).toHaveBeenCalledWith('player.session.ended', expect.objectContaining({value3: 1}))
    })
})

describe('KeyTally', () => {
    it('counts the time between presses, each gap up to the cap', () => {
        const time = clock()
        const tally = new KeyTally(time.now)
        tally.press('Lyre')
        time.advance(4_000)
        tally.press('Lyre')
        time.advance(PLAYING_GAP_CAP_MS * 6)
        tally.press('Zither')
        expect(tally.take()).toEqual({presses: 3, seconds: 4 + PLAYING_GAP_CAP_MS / 1000, instrument: 'Zither'})
    })

    it('starts again after a take, and has nothing to give with no press', () => {
        const time = clock()
        const tally = new KeyTally(time.now)
        expect(tally.take()).toBeNull()
        tally.press()
        tally.take()
        expect(tally.take()).toBeNull()
    })

    it('sends nothing for no press, and leaves the detail out for a name that is no event word', () => {
        const send = vi.fn()
        const tally = new KeyTally(clock().now)
        sendKeysPlayed('zen.session.ended', tally, send)
        expect(send).not.toHaveBeenCalled()
        tally.press('Not a word!')
        sendKeysPlayed('zen.session.ended', tally, send)
        expect(send).toHaveBeenCalledWith('zen.session.ended', {value: 0, value2: 1})
    })
})

describe('noteNamesWord', () => {
    it.each([
        ['Keyboard layout', 'keyboard-layout'],
        ['Do Re Mi', 'do-re-mi'],
        ['1 2 3', 'numbers'],
        ['No Text', 'no-text'],
    ])('makes %s the word %s', (type, word) => {
        expect(noteNamesWord(type)).toBe(word)
    })

    it('has no word for a value no game has', () => {
        expect(noteNamesWord('toString')).toBeUndefined()
        expect(noteNamesWord('Klingon')).toBeUndefined()
    })
})
