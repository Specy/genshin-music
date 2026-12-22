import {gzipSync} from 'node:zlib'
import {openClientService} from '../src/lib/music/clientService'
import {inMemoryDevice} from '../src/lib/sync/device'
import {SyncEngine, type SyncClock} from '../src/lib/sync/engine'
import {inMemorySyncMemory} from '../src/lib/sync/memory'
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
    /** The answer to a call instead of the stand-in's, by its path and the song it is about; null for the stand-in's. */
    instead: (path: string, id: string | null) => Response | null
    /** How many changes a page holds. */
    limit: number
    /** Whether the next read from a place is told that the service forgot it, once. */
    forget: boolean
    /** The path of every call. */
    readonly calls: string[]
}

/**
 * Two devices of one Account. The first calls the stand-in of the service as it is; the second reads
 * its changes, and sends and deletes its songs, through the App's real client, over a server that
 * answers as the stand-in does but for what `newer` says.
 */
export async function twoDevices() {
    let now = 1_700_000_000_000
    const clock: SyncClock = {now: () => now, after: () => () => {}}
    const standIn = musicServiceStandIn(clock)
    standIn.signInAs(PROFILE)
    const newer: Newer = {rewrite: (page) => page, instead: () => null, limit: 200, forget: false, calls: []}
    const real = openClientService('https://music.example', async (url, init) => {
        const path = new URL(url).pathname.replace('/rpc/', '')
        newer.calls.push(path)
        const {service} = standIn
        if (path === 'songs/put') {
            const file = init.body instanceof FormData ? [...init.body.values()].find((part) => part instanceof File) : undefined
            if (file === undefined) throw new Error('a put with no file')
            const id = file.name.replace('.json.gz', '')
            const put = newer.instead(path, id) ?? await service.songs.put({id, startedFrom: 0, file})
            return put instanceof Response ? put : json(200, {json: put.ok ? put.value : put.error})
        }
        const {json: input} = JSON.parse(String(init.body))
        const other = newer.instead(path, input.id ?? null)
        if (other !== null) return other
        if (path === 'songs/delete') {
            const deleted = await service.songs.delete(input)
            return json(200, {json: deleted.ok ? deleted.value : deleted.error, meta: [['date', 'keptUntil']]})
        }
        if (path !== 'changes/read') throw new Error(`no answer for ${path}`)
        if (newer.forget && input.after > 0) {
            newer.forget = false
            return declared('PLACE_FORGOTTEN')
        }
        const read = await service.changes.read({...input, limit: newer.limit})
        if (!read.ok) throw new Error(read.error.code)
        return json(200, {json: newer.rewrite({...read.value})})
    })
    const device = async (service: MusicService) => {
        const library = inMemoryDevice()
        const memory = inMemorySyncMemory()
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
            async names() {
                return (await library.infos()).map((song) => song.name).sort()
            },
        }
    }
    const a = await device(standIn.service)
    const b = await device({
        ...standIn.service,
        changes: real.changes,
        songs: {...standIn.service.songs, put: real.songs.put, delete: real.songs.delete},
    })
    return {
        standIn, a, b, newer,
        /** Another device of the Account, calling `service`. */
        device,
        later: (ms: number) => { now += ms },
    }
}
