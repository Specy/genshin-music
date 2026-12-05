import {afterEach, describe, expect, it, vi} from 'vite-plus/test'
import {game} from '$game'
import {answeredOrigins, askForAppData, setupProtocol, transferSources} from '../src/lib/protocol/appProtocol'
import {songService} from '../src/lib/core/Services/SongService'
import {buildComposedSong} from './builders'

// Who an App answers through the window protocol (src/lib/protocol/appProtocol.ts). A production or
// Beta App answers nobody; the App at the old address, where people bring their songs from, answers
// this game's production and Beta Apps alone, to the asking address alone; nothing writes in.

const OLD_ADDRESS = 'https://specy.github.io'
const APPS = {
    genshin: ['https://genshin-music.specy.app', 'https://beta.genshin-music.specy.app'],
    sky: ['https://sky-music.specy.app', 'https://beta.sky-music.specy.app'],
}
const OWN_APPS = APPS[game.id]
const OTHER_APPS = Object.values(APPS).flat().filter(origin => !OWN_APPS.includes(origin))
const OLD_PAGE = {genshin: `${OLD_ADDRESS}/genshinMusic`, sky: `${OLD_ADDRESS}/skyMusic`}[game.id]
const DEVELOPMENT = 'http://localhost:3000'

let stop = () => {}
let nextId = 0

afterEach(() => {
    stop()
    stop = () => {}
    vi.useRealTimers()
    vi.restoreAllMocks()
})

async function appAt(origin: string, development = false) {
    stop = await setupProtocol({origin, development})
}

/** A message from `origin`. jsdom gives a frame no parent of its own, so the asking window is this one. */
function arrive(data: unknown, origin: string, source: Window = window) {
    window.dispatchEvent(new MessageEvent('message', {data, origin, source}))
}

function ask(eventName: string, origin: string, payload: unknown = undefined) {
    const id = ++nextId
    arrive({type: 'ask', eventName, id, payload}, origin)
    return id
}

/** Whatever this window is sent, recorded rather than delivered. */
function postedHere() {
    return vi.spyOn(window, 'postMessage').mockImplementation(() => {})
}

function listenersAdded() {
    return vi.spyOn(window, 'addEventListener')
}

const settle = () => new Promise(resolve => setTimeout(resolve, 50))

function newFrame(): Window {
    const frame = document.createElement('iframe')
    document.body.append(frame)
    const frameWindow = frame.contentWindow
    if (!frameWindow) throw new Error('jsdom gave the frame no window')
    return frameWindow
}

describe('an App at a production or Beta address', () => {
    it.each([...OWN_APPS, ...OTHER_APPS])('registers nothing and answers nobody at %s', async here => {
        for (const development of [false, true]) {
            const listening = listenersAdded()
            const posted = postedHere()
            await appAt(here, development)
            expect(listening.mock.calls.filter(([type]) => type === 'message')).toEqual([])
            for (const from of [...OWN_APPS, ...OTHER_APPS, OLD_ADDRESS, DEVELOPMENT]) {
                for (const eventName of ['getAppData', 'getAppVersion', 'ping']) ask(eventName, from)
            }
            await settle()
            expect(posted).not.toHaveBeenCalled()
            expect(answeredOrigins({origin: here, development})).toEqual([])
            stop()
            vi.restoreAllMocks()
        }
    })
})

describe('an App at the old address', () => {
    it.each(OWN_APPS)('gives its songs to %s, and to that address alone', async asker => {
        await songService.addSong({...buildComposedSong().serialize(), name: 'Old song', id: null, folderId: null})
        const posted = postedHere()
        await appAt(OLD_ADDRESS)
        const id = ask('getAppData', asker)
        await vi.waitFor(() => expect(posted).toHaveBeenCalledTimes(1))
        const [reply, to] = posted.mock.calls[0]
        expect(to).toBe(asker)
        expect(reply).toMatchObject({type: 'response', id, eventName: 'getAppData'})
        expect(reply.result).toEqual(expect.arrayContaining([expect.objectContaining({name: 'Old song'})]))

        const versionId = ask('getAppVersion', asker)
        await vi.waitFor(() => expect(posted).toHaveBeenCalledTimes(2))
        expect(posted.mock.calls[1]).toEqual([
            {type: 'response', id: versionId, eventName: 'getAppVersion', result: {version: expect.any(String), name: game.storageId}},
            asker,
        ])
    })

    it('answers nobody else', async () => {
        const posted = postedHere()
        await appAt(OLD_ADDRESS)
        for (const from of [...OTHER_APPS, OLD_ADDRESS, DEVELOPMENT, 'https://specy.app', 'https://example.com', 'null']) {
            for (const eventName of ['getAppData', 'getAppVersion', 'ping']) ask(eventName, from)
        }
        await settle()
        expect(posted).not.toHaveBeenCalled()
        expect(answeredOrigins({origin: OLD_ADDRESS, development: false})).toEqual(OWN_APPS)
    })

    it('answers this machine too, in development only, where the feature is tried', () => {
        expect(answeredOrigins({origin: OLD_ADDRESS, development: true})).toEqual([...OWN_APPS, DEVELOPMENT])
        expect(answeredOrigins({origin: DEVELOPMENT, development: true})).toEqual([...OWN_APPS, DEVELOPMENT])
        expect(answeredOrigins({origin: DEVELOPMENT, development: false})).toEqual([])
    })
})

describe('nothing writes into an App from outside', () => {
    it.each([OLD_ADDRESS, ...OWN_APPS])('an App at %s takes no import', async here => {
        const posted = postedHere()
        await appAt(here)
        for (const from of [...OWN_APPS, OLD_ADDRESS]) {
            ask('importData', from, {...buildComposedSong().serialize(), name: 'Planted', id: null, folderId: null})
        }
        await settle()
        expect(posted).not.toHaveBeenCalled()
        expect((await songService.getSongs()).map(song => song.name)).not.toContain('Planted')
    })
})

describe('the transfer page', () => {
    it('offers only the old address, and this machine in development', () => {
        expect(transferSources(false)).toEqual([OLD_PAGE])
        expect(transferSources(true)).toEqual([OLD_PAGE, DEVELOPMENT])
        for (const app of Object.values(APPS).flat()) {
            expect(transferSources(true).map(address => new URL(address).origin)).not.toContain(app)
        }
    })

    /** The old address's App in `frame`: answers what it is asked, after `before` has had its say. */
    function oldAppIn(frame: Window, before: (ask: {id: number; eventName: string}) => void = () => {}) {
        return vi.spyOn(frame, 'postMessage').mockImplementation((message: {type: string; id: number; eventName: string}) => {
            if (message.type !== 'ask') return
            before(message)
            const result = message.eventName === 'ping' ? 'pong' : [{type: 'theme', id: 'real'}]
            arrive({type: 'response', id: message.id, eventName: message.eventName, result}, OLD_ADDRESS, frame)
        })
    }

    it('takes an answer only from the frame it opened, at the address it chose', async () => {
        vi.useFakeTimers()
        const frame = newFrame()
        const impostor = newFrame()
        const posted = postedHere()
        const sentToFrame = oldAppIn(frame, ({id, eventName}) => {
            if (eventName !== 'getAppData') return
            const fake = {type: 'response', id, eventName, result: [{type: 'theme', id: 'fake'}]}
            arrive(fake, OLD_ADDRESS, impostor)
            arrive(fake, OLD_ADDRESS, window)
            arrive(fake, OWN_APPS[0], frame)
            arrive(fake, 'https://example.com', frame)
            // and the frame asks the page in turn: the page answers nothing
            arrive({type: 'ask', id, eventName: 'getAppData'}, OLD_ADDRESS, frame)
        })
        const asking = askForAppData(frame, OLD_PAGE)
        await vi.advanceTimersByTimeAsync(1000)
        expect(await asking).toEqual([{type: 'theme', id: 'real'}])
        expect(sentToFrame.mock.calls.map(([, to]) => to)).toEqual([OLD_ADDRESS, OLD_ADDRESS])
        expect(posted).not.toHaveBeenCalled()
    })

    it('gives up when only another window answers', async () => {
        vi.useFakeTimers()
        const frame = newFrame()
        const impostor = newFrame()
        vi.spyOn(frame, 'postMessage').mockImplementation((message: {type: string; id: number; eventName: string}) => {
            arrive({type: 'response', id: message.id, eventName: message.eventName, result: 'pong'}, OLD_ADDRESS, impostor)
        })
        const asking = askForAppData(frame, OLD_PAGE)
        const failed = expect(asking).rejects.toBe('timeout')
        // connect() pings once a second, timeout / 500 times
        await vi.advanceTimersByTimeAsync(13000)
        await failed
    })

    it('stops listening once it has its answer', async () => {
        vi.useFakeTimers()
        const frame = newFrame()
        oldAppIn(frame)
        const added = listenersAdded()
        const removed = vi.spyOn(window, 'removeEventListener')
        const asking = askForAppData(frame, OLD_PAGE)
        await vi.advanceTimersByTimeAsync(1000)
        await asking
        const listener = added.mock.calls.find(([type]) => type === 'message')?.[1]
        expect(listener).toBeDefined()
        expect(removed.mock.calls.some(([type, removedListener]) => type === 'message' && removedListener === listener)).toBe(true)
    })
})
