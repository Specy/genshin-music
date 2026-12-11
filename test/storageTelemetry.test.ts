// What the songs' storage tells telemetry (plan docs/superpowers/plans/
// 2026-12-09-local-song-storage-implementation.md, task 2.8): the library's own events
// (LibraryEvent) as Usage Events (src/lib/telemetry/storageEvents.ts), and the states the shell
// shows (src/lib/stores/StorageStore.svelte.ts). Each event is checked through the Collector's own
// check (UsageEvent.safeParse), not only as it is handed to `emit`: a detail that is not a word is
// dropped by the client without a sound. Each fires once in its test, and none carries a song's
// name or id.
//
// The library's events come from real libraries on the v4 fixture (test/storageV4Fixture.ts), with
// failures injected by a Dexie middleware registered before the library opens, as
// test/storageMove.test.ts and test/storageDexie.test.ts do. The last test runs the App's own
// telemetry start on a device of its own (test/appDevice.ts) and hears the App's own library.
import {afterEach, describe, expect, it} from 'vite-plus/test'
import {UsageEvent, UsageEvents} from '@specy/specy-client/events'
import {APP_NAME} from './imports'
import {gamesMeta} from '$lib/games/registry'
import {storageNameOf} from '$lib/music/demoChoice'
import {openDexieLibrary, type DexieLibrary, type DexieLibraryOptions, type LibraryEvent} from '$core/Services/Database/dexieStorage'
import {StorageStatusCell} from '$core/Services/Database/songStorage'
import {EVENT_NAMES, type EventName} from '$lib/telemetry/catalog'
import {setSinks, type EventExtra, type TelemetrySink} from '$lib/telemetry'
import {collectorSink} from '$lib/telemetry/collectorSink'
import {errorWord, failureWord, sendStorageEvent, storageUsageEvents} from '$lib/telemetry/storageEvents'
import {StorageStore} from '$stores/StorageStore.svelte'
import {buildV4Database, freshV4Name, type V4Database, type V4Record} from './storageV4Fixture'
import {newDevice} from './appDevice'
import {unreadableRecords} from './unreadableRecord'

const KNOWN_GAMES = Object.values(gamesMeta).map(meta => meta.gameJson.storageId)

type Sent = {name: EventName, extra?: EventExtra}

// --- Libraries, closed after every test ----------------------------------------------------------

const made: {close(): void}[] = []

afterEach(() => {
    for (const each of made.splice(0)) each.close()
    setSinks([])
})

const noWait = async () => {}

/** What a test puts between the storage and a table's writes: `next()` is the real write. */
type Intercept = (table: string, request: any, next: () => Promise<any>) => Promise<any>

/** A library on `name` whose events are sent as Usage Events into `sent`, with `intercept` before every write. */
function library(name: string, sent: Sent[], intercept?: Intercept, options: Partial<DexieLibraryOptions> = {}): DexieLibrary {
    const target = openDexieLibrary(name, {
        game: APP_NAME,
        knownGames: KNOWN_GAMES,
        waitForOtherTabs: noWait,
        onEvent: event => sendStorageEvent(event, (eventName, extra) => sent.push({name: eventName, ...(extra && {extra})})),
        ...options,
    })
    made.push(target)
    if (intercept) {
        target.db.use({
            stack: 'dbcore',
            name: 'storageTelemetryTest',
            create: down => ({
                ...down,
                table(tableName: string) {
                    const table = down.table(tableName)
                    return {...table, mutate: request => intercept(tableName, request, () => table.mutate(request))}
                },
            }),
        })
    }
    return target
}

async function within<T>(promise: PromiseLike<T>, what: string, ms = 5000): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
        return await Promise.race([
            Promise.resolve(promise),
            new Promise<never>((_, reject) => {
                timer = setTimeout(() => reject(new Error(`${what}: not settled after ${ms} ms`)), ms)
            }),
        ])
    } finally {
        clearTimeout(timer)
    }
}

async function until(check: () => boolean, what: string, ms = 5000): Promise<void> {
    const end = Date.now() + ms
    while (!check()) {
        if (Date.now() > end) throw new Error(`${what}: not so after ${ms} ms`)
        await new Promise(resolve => setTimeout(resolve, 5))
    }
}

const sameKey = (a: unknown, b: unknown) => a !== null && a !== undefined && b !== null && b !== undefined
    && indexedDB.cmp(a, b) === 0

/** The record a write puts, as Dexie's DBCore hands it to `mutate`. */
const putOf = (request: any) => request.type === 'put' ? request.values?.[0] : undefined

/** The events named `name` among `sent`. */
const named = (sent: Sent[], name: EventName) => sent.filter(event => event.name === name)

/** Every event is one of the catalogue's, and the Collector keeps it. */
function expectKept(sent: Sent[]) {
    for (const event of sent) {
        expect(EVENT_NAMES as readonly string[]).toContain(event.name)
        expect(UsageEvent.safeParse({name: event.name, ...event.extra}).success, event.name).toBe(true)
    }
}

/** No song's name or id of the fixture is in any event. */
function expectNoSongs(sent: Sent[], built: V4Database) {
    const text = JSON.stringify(sent)
    for (const song of built.songs) {
        for (const value of [song.id, song.name]) {
            if (typeof value === 'string' && value.length > 3) expect(text, value).not.toContain(value)
        }
    }
}

/** An abort that carries a full disk only inside it, as a commit for want of space arrives (F19). */
function abortWithQuota(): Error {
    return Object.assign(new Error('QuotaExceededError The disk is full'), {
        name: 'AbortError',
        inner: new DOMException('The disk is full', 'QuotaExceededError'),
    })
}

// =================================================================================================

describe('each library event', () => {
    const events: LibraryEvent[] = [
        {type: 'started', songs: 120},
        {type: 'finished', songs: 119, seconds: 12.6, visits: 2},
        {type: 'failed', name: 'QuotaExceededError', copied: 40},
        {type: 'failed', name: 'Not A Word!', copied: 0},
        {type: 'skipped', songs: 3, unreadable: 2},
        {type: 'idsRepaired', generated: 3, repaired: 1},
        {type: 'integrity', damaged: 2, orphanNotes: 1},
        {type: 'invalidOrder', list: 'folders', records: 4},
        {type: 'restored', from: 'damaged'},
        {type: 'unreadable'},
    ]

    it('is sent as Usage Events the Collector keeps, with the numbers and words the catalogue says', () => {
        const sent = events.flatMap(event => storageUsageEvents(event))
        expectKept(sent)
        expect(sent).toEqual([
            {name: 'app.storage.move.started', extra: {value: 120}},
            {name: 'app.storage.move.finished', extra: {value: 119, value2: 13}},
            {name: 'app.storage.move.visits', extra: {value: 2}},
            {name: 'app.storage.move.failed', extra: {detail: 'quotaexceedederror', value: 40}},
            {name: 'app.storage.move.failed', extra: {detail: 'unknown', value: 0}},
            {name: 'app.storage.move.skipped', extra: {value: 3, value2: 2}},
            {name: 'app.storage.ids.repaired', extra: {value: 4, value2: 3, value3: 1}},
            {name: 'app.storage.integrity', extra: {value: 2, value2: 1}},
            {name: 'app.storage.order.invalid', extra: {detail: 'folders', value: 4}},
            {name: 'app.storage.restore', extra: {detail: 'damaged', value: 1}},
            {name: 'app.storage.song.unreadable', extra: {value: 1}},
        ])
    })

    it('an error\'s name is a word, or `unknown`; a full disk is `quotaexceedederror` whichever way it came', () => {
        expect(errorWord('DatabaseClosedError')).toBe('databaseclosederror')
        expect(errorWord('Not A Word!')).toBe('unknown')
        expect(errorWord(undefined)).toBe('unknown')
        expect(failureWord(new DOMException('full', 'QuotaExceededError'))).toBe('quotaexceedederror')
        expect(failureWord(abortWithQuota())).toBe('quotaexceedederror')
        expect(failureWord(Object.assign(new Error('bulk'), {name: 'BulkError', failures: [new TypeError('x'), new DOMException('full', 'QuotaExceededError')]})))
            .toBe('quotaexceedederror')
        expect(failureWord(Object.assign(new Error('aborted'), {name: 'AbortError'}))).toBe('aborterror')
        expect(failureWord('a string thrown')).toBe('unknown')
        expect(failureWord(null)).toBe('unknown')
    })
})

describe('from a library on the v4 fixture', () => {
    it('a move that skips a song: started, finished, visits, skipped and ids.repaired once each', async () => {
        const built = await buildV4Database(freshV4Name('telemetry-move'))
        const skipped = built.versions.recordedV3
        const failing = true
        const sent: Sent[] = []
        const target = library(built.name, sent, (table, request, next) =>
            failing && table === 'songDetails' && sameKey(putOf(request)?.stored?.fromV4, skipped._id)
                ? Promise.reject(new Error('this song cannot be copied'))
                : next())
        target.start()
        await within(target.settled(), 'the move and the start\'s pass')
        const record = (await target.move.record())!

        expect(named(sent, 'app.storage.move.started')).toEqual([{name: 'app.storage.move.started', extra: {value: built.songs.length}}])
        const finished = named(sent, 'app.storage.move.finished')
        expect(finished).toHaveLength(1)
        expect(finished[0].extra).toEqual({value: built.songs.length - 1, value2: expect.any(Number)})
        expect(Number.isInteger(finished[0].extra!.value2)).toBe(true)
        expect(named(sent, 'app.storage.move.visits')).toEqual([{name: 'app.storage.move.visits', extra: {value: 1}}])
        // the song failed three times: none of them unreadable
        expect(named(sent, 'app.storage.move.skipped')).toEqual([{name: 'app.storage.move.skipped', extra: {value: 1, value2: 0}}])
        expect(record.generatedIds).toBeGreaterThan(0)
        expect(record.repairedIds).toBeGreaterThan(0)
        expect(named(sent, 'app.storage.ids.repaired')).toEqual([{
            name: 'app.storage.ids.repaired',
            extra: {value: record.generatedIds + record.repairedIds, value2: record.generatedIds, value3: record.repairedIds},
        }])
        expect(named(sent, 'app.storage.move.failed')).toEqual([])

        expect(named(sent, 'app.storage.restore')).toEqual([])

        // the next page load tells none of it again
        target.close()
        const again: Sent[] = []
        const next = library(built.name, again)
        next.start()
        await within(next.settled(), 'the next start')
        expect(again).toEqual([])

        expectKept(sent)
        expectNoSongs(sent, built)
    })

    // Review of the cuts, F7: how often the browser loses a record is what decides whether the
    // handling of it earns its place.
    it('a record the browser can no longer read: move.skipped says so, and a song found unreadable is told once a page load, with nothing of it', async () => {
        const built = await buildV4Database(freshV4Name('telemetry-unreadable'))
        const skipped = built.versions.recordedV3
        const sent: Sent[] = []
        const target = library(built.name, sent)
        target.db.use(unreadableRecords('songs', [skipped._id]).middleware)
        target.start()
        await within(target.settled(), 'the move')
        expect(named(sent, 'app.storage.move.skipped')).toEqual([{name: 'app.storage.move.skipped', extra: {value: 1, value2: 1}}])
        const id = (await target.songs.allInfo()).find(info => sameKey(info.stored.fromV4, built.versions.composedV5._id))!.song.id
        target.close()

        const later: Sent[] = []
        const next = library(built.name, later)
        next.db.use(unreadableRecords('songNotes', [id]).middleware)
        for (let read = 0; read < 3; read++) await expect(next.songs.get(id)).rejects.toMatchObject({name: 'SongDamaged'})
        await next.songs.each(() => {})
        await within(next.settled(), 'the start')
        expect(named(later, 'app.storage.song.unreadable')).toEqual([{name: 'app.storage.song.unreadable', extra: {value: 1}}])

        // the next page load reads it again: told again, once
        next.close()
        const third: Sent[] = []
        const again = library(built.name, third)
        again.db.use(unreadableRecords('songNotes', [id]).middleware)
        await expect(again.songs.get(id)).rejects.toMatchObject({name: 'SongDamaged'})
        await expect(again.songs.get(id)).rejects.toMatchObject({name: 'SongDamaged'})
        await within(again.settled(), 'the third start')
        expect(named(third, 'app.storage.song.unreadable')).toHaveLength(1)
        const all = [...sent, ...later, ...third]
        expectKept(all)
        expectNoSongs(all, built)
        expect(JSON.stringify(all)).not.toContain(id)
    })

    it('a damaged song and a record with no valid place: integrity once at the next start, order.invalid once, a restore once', async () => {
        const built = await buildV4Database(freshV4Name('telemetry-integrity'))
        const first = library(built.name, [])
        first.start()
        await within(first.settled(), 'the move')
        const songs = await first.songs.allInfo()
        const damaged = songs.find(info => sameKey(info.stored.fromV4, built.versions.composedV5._id))!.song.id
        const misplaced = songs.find(info => sameKey(info.stored.fromV4, built.versions.recordedV4._id))!.song.id
        await first.db.call(db => db.songNotes.delete(damaged))
        await first.db.call(db => db.songDetails.update(misplaced, {order: NaN}))
        first.close()

        const sent: Sent[] = []
        const target = library(built.name, sent)
        target.start()
        await within(target.settled(), 'the start\'s pass')
        expect(sent).toEqual([{name: 'app.storage.integrity', extra: {value: 1, value2: 0}}])

        await target.songs.allInfo()
        await target.songs.allInfo()
        expect(named(sent, 'app.storage.order.invalid')).toEqual([{name: 'app.storage.order.invalid', extra: {detail: 'songs', value: 1}}])

        expect(await target.copy.restoreDamaged(damaged)).toMatchObject({restored: true})
        // the check run again by the restore tells nothing
        expect(named(sent, 'app.storage.integrity')).toHaveLength(1)
        expect(named(sent, 'app.storage.restore')).toEqual([{name: 'app.storage.restore', extra: {detail: 'damaged', value: 1}}])
        expectKept(sent)
        expectNoSongs(sent, built)
    })

    it('a full disk at a song\'s commit (F19): move.failed once with quotaexceedederror, and the shell\'s failed state with it too', async () => {
        const built = await buildV4Database(freshV4Name('telemetry-quota'))
        const full: V4Record = built.versions.composedV4
        let armed = true
        const sent: Sent[] = []
        const target = library(built.name, sent, (table, request, next) => {
            if (!armed || table !== 'meta' || !sameKey(putOf(request)?.cursor, full._id)) return next()
            return next().then(result => {
                request.trans._abort('QuotaExceededError')
                return result
            })
        })
        const shown: Sent[] = []
        new StorageStore(target.status, {send: (name, extra) => shown.push({name, ...(extra && {extra})})})
        const moved = target.move.moved()
        await within(until(() => target.status.state === 'failed', 'failed'), 'the move stopped')
        const record = (await target.move.record())!

        expect(named(sent, 'app.storage.move.failed')).toEqual([
            {name: 'app.storage.move.failed', extra: {detail: 'quotaexceedederror', value: record.copied}},
        ])
        expect(named(shown, 'app.storage.failed')).toEqual([{name: 'app.storage.failed', extra: {detail: 'quotaexceedederror'}}])

        armed = false
        expect(target.retry()).toBe(true)
        await within(moved, 'the move after Try again')
        expect(named(sent, 'app.storage.move.failed')).toHaveLength(1)
        expect(named(sent, 'app.storage.move.finished')).toHaveLength(1)
        expect(named(shown, 'app.storage.failed')).toHaveLength(1)
        expectKept([...sent, ...shown])
    })
})

describe('the states the shell shows', () => {
    function store() {
        const status = new StorageStatusCell('opening')
        const shown: Sent[] = []
        const target = new StorageStore(status, {send: (name, extra) => shown.push({name, ...(extra && {extra})})})
        return {status, shown, target}
    }

    it('waiting, blocked and newer: each once a page load, as it is first shown', () => {
        const {status, shown} = store()
        status.set('waiting')
        status.set('blocked')
        status.set('waiting')
        status.set('opening')
        status.set('blocked')
        status.set('newer')
        expect(shown).toEqual([
            {name: 'app.storage.waiting'},
            {name: 'app.storage.blocked'},
            {name: 'app.storage.newer'},
        ])
        expectKept(shown)
    })

    it('failed: with the name of the library\'s own failure, not `unknown`; once a page load', () => {
        const {status, shown, target} = store()
        status.set('failed', {failure: new DOMException('The open failed', 'UnknownError')})
        target.readFailed(new TypeError('a list'))
        status.set('opening')
        status.set('failed', {failure: new DOMException('again', 'InvalidStateError')})
        expect(shown).toEqual([{name: 'app.storage.failed', extra: {detail: 'unknownerror'}}])
        expectKept(shown)
    })

    it('failed: a full disk is `quotaexceedederror` whichever way it came, from the library or from a list\'s read', () => {
        const library = store()
        library.status.set('failed', {failure: abortWithQuota()})
        const list = store()
        list.status.set('ready')
        list.target.readFailed(abortWithQuota())
        for (const {shown} of [library, list]) {
            expect(shown).toEqual([{name: 'app.storage.failed', extra: {detail: 'quotaexceedederror'}}])
            expectKept(shown)
        }
    })
})

describe('at the Collector', () => {
    it('the storage\'s events arrive through emit and the Collector\'s client, a full disk\'s detail included, as a body it takes', async () => {
        const posts: unknown[] = []
        const {sink} = collectorSink({
            collector: 'https://collector.test',
            build: '5.0.0+test',
            screen: () => 'home',
            context: () => ({game: 'genshin'}),
            device: () => null,
            testing: {
                fetch: async (_url, init) => {
                    posts.push(JSON.parse(String(init.body)))
                    return {status: 200}
                },
                whenPageHides: () => {},
                whenPageShows: () => {},
            },
        })
        setSinks([sink])
        sendStorageEvent({type: 'failed', name: 'QuotaExceededError', copied: 7})
        sendStorageEvent({type: 'finished', songs: 9, seconds: 3.2, visits: 2})
        const status = new StorageStatusCell('opening')
        new StorageStore(status)
        status.set('waiting')
        status.set('failed', {failure: abortWithQuota()})
        sink.flush?.()

        expect(posts).toHaveLength(1)
        const body = UsageEvents.safeParse(posts[0])
        expect(body.success).toBe(true)
        const arrived = body.data!.events.map(event => ({name: event.name, detail: event.detail, value: event.value}))
        expect(arrived).toEqual([
            {name: 'app.storage.move.failed', detail: 'quotaexceedederror', value: 7},
            {name: 'app.storage.move.finished', detail: undefined, value: 9},
            {name: 'app.storage.move.visits', detail: undefined, value: 2},
            {name: 'app.storage.waiting', detail: undefined, value: undefined},
            {name: 'app.storage.failed', detail: 'quotaexceedederror', value: undefined},
        ])
    })
})

describe('the App', () => {
    it('hears its library from where telemetry starts: a move of the v4 stores arrives as Usage Events', async () => {
        const device = newDevice()
        try {
            const built = await buildV4Database(storageNameOf(APP_NAME))
            const {startTelemetry} = await device.load(() => import('$lib/telemetry/start'))
            const telemetry = await device.load(() => import('$lib/telemetry'))
            const {library: app} = await device.load(() => import('$core/Services/library'))
            const stop = startTelemetry()
            const sent: Sent[] = []
            const capture: TelemetrySink = {send: ({name, ...extra}) => sent.push({name, ...(Object.keys(extra).length > 0 && {extra})})}
            telemetry.setSinks([capture])
            try {
                app.start()
                await within(app.settled(), 'the App\'s move')
                expect(named(sent, 'app.storage.move.started')).toEqual([{name: 'app.storage.move.started', extra: {value: built.songs.length}}])
                expect(named(sent, 'app.storage.move.finished')).toHaveLength(1)
                expect(named(sent, 'app.storage.move.visits')).toHaveLength(1)
                expectKept(sent.filter(event => event.name.startsWith('app.storage.')))
            } finally {
                stop()
            }
        } finally {
            device.leave()
        }
    })
})
