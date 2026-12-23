import {gzipSync} from 'node:zlib'
import {openClientService} from '../src/lib/music/clientService'
import {inMemoryDevice, type InMemoryDevice} from '../src/lib/sync/device'
import {SyncEngine, type SyncClock} from '../src/lib/sync/engine'
import {inMemorySyncMemory, type SyncMemory} from '../src/lib/sync/memory'
import type {MusicService} from '../src/lib/sync/service'
import {musicServiceStandIn} from '../src/lib/sync/standIn'
import {inMemoryTabs, inTabLock} from '../src/lib/sync/tabs'
import {buildComposedSong} from './builders'

// A music App Service newer than this build, for the tests of what an installed App makes of it: its
// answers go through the App's real client (openClientService), and sync's through the real engine.

export const PROFILE = {id: 'profile-one-abcdef', displayName: 'One'}

export const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {status, headers: {'content-type': 'application/json'}})

/** An error as the service's own Contract declares it, whether or not this build's does. */
export const declared = (code: string, data?: object, status = 409) =>
    json(status, {json: {defined: true, code, message: code, ...(data !== undefined && {data})}})

/** The App's service, over a server that answers every call with `answer`. */
export const serviceAnswering = (answer: () => Response) => openClientService('https://music.example', async () => answer())

/** The data download's answer: its records as an event stream. */
export const eventStream = (records: readonly unknown[]) =>
    new Response(
        [...records.map((record) => `event: message\ndata: ${JSON.stringify({json: record})}\n\n`), 'event: close\n\n'].join(''),
        {status: 200, headers: {'content-type': 'text/event-stream'}}
    )

/** A song's file as the download carries it. */
export const packed = (song: object) => ({
    encoding: 'gzip+base64',
    data: Buffer.from(gzipSync(JSON.stringify(song))).toString('base64'),
})

/** A page of changes as it goes over the wire, for a newer service to add to. */
export interface SentPage {
    readonly changes: readonly {readonly kind: string; readonly position: number; readonly id: string}[]
    readonly [field: string]: unknown
}

/** What the newer service does otherwise than the stand-in behind it. */
interface Newer {
    /** Each page of changes as it is sent. */
    rewrite: (page: SentPage) => SentPage
    /** The file of a song as it is sent, of the song the Account holds; null for the stand-in's. */
    file: ((song: object) => Uint8Array) | null
    /** The answer to a call instead of the stand-in's, by its path and what it is about; null for the stand-in's. */
    instead: (path: string, id: string | null) => Response | null
    /** How many changes a page holds. */
    limit: number
    /** Whether the next read from a place is told that the service forgot it, once. */
    forget: boolean
    /** The path of every call. */
    readonly calls: string[]
}

/**
 * Two devices of one Account. The first calls the stand-in of the service as it is; the second gets
 * what `newer` says in its place, and every page of its changes, through the App's real client.
 */
export async function twoDevices() {
    let now = 1_700_000_000_000
    const timers = new Set<{readonly at: number; readonly task: () => Promise<void>}>()
    const clock: SyncClock = {
        now: () => now,
        after(ms, task) {
            const timer = {at: now + ms, task}
            timers.add(timer)
            return () => { timers.delete(timer) }
        },
    }
    const standIn = musicServiceStandIn(clock)
    standIn.signInAs(PROFILE)
    const newer: Newer = {rewrite: (page) => page, file: null, instead: () => null, limit: 200, forget: false, calls: []}
    const real = openClientService('https://music.example', async (url, init) => {
        const path = new URL(url).pathname.replace('/rpc/', '')
        const {service} = standIn
        if (path !== 'changes/read') throw new Error(`no answer for ${path}`)
        newer.calls.push(path)
        const {json: input} = JSON.parse(String(init.body))
        const other = newer.instead(path, null)
        if (other !== null) return other
        if (newer.forget && input.after > 0) {
            newer.forget = false
            return declared('PLACE_FORGOTTEN')
        }
        const read = await service.changes.read({...input, limit: newer.limit})
        if (!read.ok) throw new Error(read.error.code)
        return json(200, {json: newer.rewrite({...read.value})})
    })
    const device = async (service: MusicService, kept?: {readonly library: InMemoryDevice; readonly memory: SyncMemory}) => {
        const library = kept?.library ?? inMemoryDevice()
        const memory = kept?.memory ?? inMemorySyncMemory()
        const engine = new SyncEngine({
            service, memory, device: library, lock: inTabLock(), songLock: inTabLock(), clock, tabs: inMemoryTabs().channel(),
        })
        await engine.start()
        return {
            library, memory, engine,
            async add(id: string, name = id, folderId: string | null = null) {
                await library.writeSong({...buildComposedSong().serialize(), id, name, folderId})
                await engine.songAdded(id, {place: 'account', account: PROFILE.id})
            },
            async edit(id: string, bpm: number) {
                const song = await library.song(id)
                if (song === null) throw new Error(`no song ${id}`)
                await library.writeSong({...song, bpm})
                await engine.songSaved(id)
            },
            async remove(id: string) {
                await library.removeSong(id)
                await engine.songRemoved(id)
            },
            async names() {
                return (await library.infos()).map((song) => song.name).sort()
            },
        }
    }
    /** A call as the stand-in answers it, or with what `newer` says instead, read by the real client. */
    const or = <I extends {readonly id: string}, A>(path: string, call: (input: I) => Promise<A>, instead: (service: MusicService, input: I) => Promise<A>) =>
        async (input: I): Promise<A> => {
            newer.calls.push(path)
            const other = newer.instead(path, input.id)
            return other === null ? call(input) : instead(serviceAnswering(() => other), input)
        }
    const {songs, folders} = standIn.service
    const newerService: MusicService = {
        ...standIn.service,
        changes: real.changes,
        songs: {
            put: or('songs/put', songs.put, (service, input) => service.songs.put(input)),
            get: or('songs/get', async (input) => {
                const got = await songs.get(input)
                const held = standIn.song(input.id)?.song
                if (!got.ok || newer.file === null || held === null || held === undefined) return got
                return {...got, value: {...got.value, file: new File([new Uint8Array(newer.file(held))], 'song')}}
            }, (service, input) => service.songs.get(input)),
            delete: or('songs/delete', songs.delete, (service, input) => service.songs.delete(input)),
            makeLocal: or('songs/makeLocal', songs.makeLocal, (service, input) => service.songs.makeLocal(input)),
        },
        folders: {
            put: or('folders/put', folders.put, (service, input) => service.folders.put(input)),
            remove: or('folders/remove', folders.remove, (service, input) => service.folders.remove(input)),
        },
    }
    const a = await device(standIn.service)
    const b = await device(newerService)
    return {
        standIn, a, b, newer,
        /** Another device of the Account, calling `service`. */
        device,
        /** The second device after an update of its App, on the same songs and memory (SyncStore). */
        async updated() {
            b.engine.stop()
            const next = await device(standIn.service, b)
            await next.engine.retryRefused()
            await next.engine.syncNow()
            return next
        },
        later: (ms: number) => { now += ms },
        /** Lets the time pass, and what the engines do by themselves with it. */
        async pass(ms: number) {
            const end = now + ms
            for (;;) {
                const due = [...timers].filter((timer) => timer.at <= end).sort((x, y) => x.at - y.at).at(0)
                if (due === undefined) break
                timers.delete(due)
                now = Math.max(now, due.at)
                await due.task()
            }
            now = end
        },
    }
}
