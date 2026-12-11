// The integrity check (src/lib/core/Services/Database/integrity.ts; plan: docs/superpowers/plans/
// 2026-12-09-local-song-storage-implementation.md, task 2.5), through the Dexie library that runs it:
// each case, a healthy library read by its keys only, a song another tab adds never reported, and a
// check that writes nothing (R2).
//
// How it runs, as test/storageDexie.test.ts: fake-indexeddb (test/setup.ts) is the global IndexedDB,
// every test opens its libraries under names of its own (freshV4Name), and every library is closed
// after it. The fixture closes zangodb's connections itself (R6). Records are damaged, and read, with
// raw IndexedDB, never through the storage. Reads and writes are counted with a Dexie middleware
// registered before the library opens. Anything that could hang is raced against a timer. A notes
// record the browser can no longer read (F23) is made with test/unreadableRecord.ts.
import {afterEach, describe, expect, it, vi} from 'vite-plus/test'
import {APP_NAME} from './imports'
import {gamesMeta} from '$lib/games/registry'
import {openDexieLibrary, type DexieLibrary, type DexieLibraryOptions, type LibraryEvent} from '$core/Services/Database/dexieStorage'
import type {IntegrityReport} from '$core/Services/Database/integrity'
import {SongDamaged} from '$core/Services/Database/songStorage'
import {UNREADABLE_KEY} from '$core/Services/Database/integrity'
import {isUnreadable} from '$core/Services/Database/appDatabase'
import {unreadableRecords} from './unreadableRecord'
import {readFixture} from './golden'
import {buildV4Database, freshV4Name, V4_STORES, type V4Database, type V4Record} from './storageV4Fixture'

const KNOWN_GAMES = Object.values(gamesMeta).map(meta => meta.gameJson.storageId)
const ALL_STORES = [...V4_STORES, 'songDetails', 'songNotes', 'folderRecords', 'themeRecords', 'meta'] as const

// --- Libraries, closed after every test ----------------------------------------------------------

const made: {close(): void}[] = []

afterEach(() => {
    for (const each of made.splice(0)) each.close()
})

const noWait = async () => {}

function library(name: string, options: Partial<DexieLibraryOptions> = {}): DexieLibrary {
    const opened = openDexieLibrary(name, {game: APP_NAME, knownGames: KNOWN_GAMES, waitForOtherTabs: noWait, ...options})
    made.push(opened)
    return opened
}

/**
 * Counts, before the library opens, every write, and every read of a record (a `get`, a `getMany`,
 * a query or a cursor that asks for values) and every read of keys only, per table.
 */
function instrument(target: DexieLibrary) {
    const records = new Map<string, number>()
    const keys = new Map<string, number>()
    let writes = 0
    const add = (map: Map<string, number>, table: string) => map.set(table, (map.get(table) ?? 0) + 1)
    target.db.use({
        stack: 'dbcore',
        name: 'storageIntegrityTest',
        create: down => ({
            ...down,
            table(tableName: string) {
                const table = down.table(tableName)
                return {
                    ...table,
                    get: request => (add(records, tableName), table.get(request)),
                    getMany: request => (add(records, tableName), table.getMany(request)),
                    query: request => (add(request.values ? records : keys, tableName), table.query(request)),
                    openCursor: request => (add(request.values ? records : keys, tableName), table.openCursor(request)),
                    mutate: request => (writes++, table.mutate(request)),
                }
            },
        }),
    })
    return {
        records: (table: string) => records.get(table) ?? 0,
        keys: (table: string) => keys.get(table) ?? 0,
        writes: () => writes,
        reset: () => {
            records.clear()
            keys.clear()
            writes = 0
        },
    }
}

// --- Raw IndexedDB, never through Dexie ---------------------------------------------------------

function rawOpen(name: string): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(name)
        request.onupgradeneeded = () => request.transaction!.abort()
        request.onsuccess = () => resolve(request.result)
        request.onerror = event => {
            event.preventDefault()
            reject(new Error(`rawOpen: ${name} does not exist or cannot be opened (${request.error?.name})`))
        }
    })
}

/** Every record of the given stores, each store in key order. */
async function rawRead(name: string, stores: readonly string[]): Promise<Record<string, any[]>> {
    const db = await rawOpen(name)
    try {
        const read: Record<string, any[]> = {}
        const transaction = db.transaction([...stores], 'readonly')
        await Promise.all(stores.map(store => new Promise<void>((resolve, reject) => {
            const request = transaction.objectStore(store).getAll()
            request.onsuccess = () => {
                read[store] = request.result
                resolve()
            }
            request.onerror = () => reject(request.error)
        })))
        return read
    } finally {
        db.close()
    }
}

/** Deletes the record `key` of `store` behind the library's back: the damage the check is there to find. */
async function rawDelete(name: string, store: string, key: IDBValidKey): Promise<void> {
    const db = await rawOpen(name)
    try {
        await new Promise<void>((resolve, reject) => {
            const transaction = db.transaction(store, 'readwrite')
            transaction.objectStore(store).delete(key)
            transaction.oncomplete = () => resolve()
            transaction.onabort = () => reject(transaction.error)
        })
    } finally {
        db.close()
    }
}

function inKeyOrder(records: V4Record[]): V4Record[] {
    return [...records].sort((a, b) => indexedDB.cmp(a._id, b._id))
}

async function expectV4RecordsUntouched(built: V4Database): Promise<void> {
    const read = await rawRead(built.name, V4_STORES)
    for (const store of V4_STORES) expect(read[store], store).toStrictEqual(inKeyOrder(built[store]))
}

// --- Time limits ---------------------------------------------------------------------------------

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

function gate() {
    let open!: () => void
    const promise = new Promise<void>(resolve => open = resolve)
    return {promise, open}
}

function composedV5(name: string): Record<string, any> {
    return {...structuredClone(readFixture('composed-song-v5').serialized), id: null, name, folderId: null}
}

/** A library on a new v4 fixture, moved, counted from the start, with what it told. */
async function moved(label: string) {
    const built = await buildV4Database(freshV4Name(label))
    const events: LibraryEvent[] = []
    const target = library(built.name, {onEvent: event => events.push(event)})
    const counted = instrument(target)
    target.start()
    await within(target.settled(), 'the move and the start\'s pass')
    return {built, target, counted, events}
}

/** The id of the song moved from `v4`. */
async function idOf(target: DexieLibrary, v4: V4Record): Promise<string> {
    const found = (await target.songs.allInfo()).find(info => info.stored.fromV4 !== null && indexedDB.cmp(info.stored.fromV4, v4._id) === 0)
    if (!found) throw new Error(`no song was moved from ${String(v4._id)}`)
    return found.song.id
}

const clean = (report: IntegrityReport | null) => ({damaged: report?.damaged, orphanNotes: report?.orphanNotes})

// =================================================================================================

describe('the integrity check', () => {
    it('runs once the move is done, in the start\'s pass, and keeps its answer; a healthy library tells nothing', async () => {
        const built = await buildV4Database(freshV4Name('integrity-start'))
        const events: LibraryEvent[] = []
        const held = gate()
        const reached = gate()
        const target = library(built.name, {
            onEvent: event => events.push(event),
            beforeStep: async tried => {
                if (tried !== 3) return
                reached.open()
                await held.promise
            },
        })
        const heard: IntegrityReport[] = []
        target.integrity.watch(report => heard.push(report))
        target.start()
        await within(reached.promise, 'the move\'s fourth step')
        expect(target.integrity.last).toBeNull()
        held.open()
        await within(target.settled(), 'the start\'s pass')
        expect(clean(target.integrity.last)).toEqual({damaged: [], orphanNotes: 0})
        expect(target.integrity.last!.checkedAt).toBeGreaterThan(0)
        expect(heard).toEqual([target.integrity.last])
        expect(events.some(event => event.type === 'integrity')).toBe(false)
    })

    it('a healthy library: the check reads both stores\' keys and no song, and writes nothing', async () => {
        const {built, target, counted} = await moved('integrity-healthy')
        const before = await rawRead(built.name, ALL_STORES)
        counted.reset()
        const report = await within(target.integrity.check(), 'the check')
        expect(clean(report)).toEqual({damaged: [], orphanNotes: 0})
        for (const table of ['songDetails', 'songNotes']) {
            expect(counted.records(table), table).toBe(0)
            expect(counted.keys(table), table).toBe(1)
        }
        expect(counted.writes()).toBe(0)
        expect(await rawRead(built.name, ALL_STORES)).toStrictEqual(before)
    })

    it('details with no notes: the song is reported damaged, by id, and `get` still refuses it', async () => {
        const {built, target} = await moved('integrity-damaged')
        const id = await idOf(target, built.versions.composedV5)
        await rawDelete(built.name, 'songNotes', id)
        const report = await within(target.integrity.check(), 'the check')
        expect(clean(report)).toEqual({damaged: [id], orphanNotes: 0})
        expect(target.integrity.last).toBe(report)
        await expect(target.songs.get(id)).rejects.toBeInstanceOf(SongDamaged)
        // reporting is all: the details are still there, and nothing was written
        expect((await target.songs.info(id))?.song.id).toBe(id)
        await expectV4RecordsUntouched(built)
    })

    it('notes with no details: counted, and neither read nor written', async () => {
        const {built, target, counted} = await moved('integrity-orphan')
        const ids = [await idOf(target, built.versions.recordedV4), await idOf(target, built.special.dateKey)]
        for (const id of ids) await rawDelete(built.name, 'songDetails', id)
        const before = await rawRead(built.name, ['songNotes'])
        counted.reset()
        const report = await within(target.integrity.check(), 'the check')
        expect(clean(report)).toEqual({damaged: [], orphanNotes: 2})
        expect(counted.records('songNotes')).toBe(0)
        expect(counted.writes()).toBe(0)
        expect(await rawRead(built.name, ['songNotes'])).toStrictEqual(before)
    })

    it('both at once, at the next start: told once, with both counts, and a check run again tells nothing more', async () => {
        const first = await moved('integrity-both')
        const damagedId = await idOf(first.target, first.built.versions.composedV5)
        const orphanId = await idOf(first.target, first.built.versions.recordedV2)
        first.target.close()
        await rawDelete(first.built.name, 'songNotes', damagedId)
        await rawDelete(first.built.name, 'songDetails', orphanId)

        const events: LibraryEvent[] = []
        const next = library(first.built.name, {onEvent: event => events.push(event)})
        next.start()
        await within(next.settled(), 'the start\'s pass')
        expect(clean(next.integrity.last)).toEqual({damaged: [damagedId], orphanNotes: 1})
        expect(events.filter(event => event.type === 'integrity')).toEqual([{type: 'integrity', damaged: 1, orphanNotes: 1}])
        await within(next.integrity.check(), 'the check again')
        expect(events.filter(event => event.type === 'integrity')).toHaveLength(1)
        await expectV4RecordsUntouched(first.built)
    })

    it('several damaged songs are listed in key order; a song with notes and details is never listed', async () => {
        const {built, target} = await moved('integrity-several')
        const ids = await Promise.all([built.versions.vsrgV3, built.versions.composedV1, built.special.withLibrary].map(v4 => idOf(target, v4)))
        for (const id of ids) await rawDelete(built.name, 'songNotes', id)
        const report = await within(target.integrity.check(), 'the check')
        expect(report.damaged).toEqual([...ids].sort((a, b) => indexedDB.cmp(a, b)))
        expect(report.orphanNotes).toBe(0)
    })

    it('a song added by another tab between two checks, or while they run, is never reported', async () => {
        const {built, target} = await moved('integrity-tabs')
        // the other tab: a second AppDatabase on the same database
        const other = library(built.name)
        await within(other.songs.allInfo(), 'the other tab\'s start')
        expect(clean(await target.integrity.check())).toEqual({damaged: [], orphanNotes: 0})
        await other.songs.add(composedV5('Between two checks') as any)
        expect(clean(await target.integrity.check())).toEqual({damaged: [], orphanNotes: 0})

        const reports: IntegrityReport[] = []
        const adds: Promise<string>[] = []
        for (let index = 0; index < 20; index++) {
            adds.push(other.songs.add(composedV5(`While checking ${index}`) as any))
            reports.push(await target.integrity.check())
        }
        await within(Promise.all(adds), 'the adds')
        reports.push(await target.integrity.check())
        for (const report of reports) expect(clean(report)).toEqual({damaged: [], orphanNotes: 0})
        expect((await target.songs.allInfo()).length).toBe(built.songs.length + 21)
    })

    it('runs no check before the move is done: check() waits for it', async () => {
        const built = await buildV4Database(freshV4Name('integrity-wait'))
        const held = gate()
        const target = library(built.name, {beforeStep: tried => tried === 2 ? held.promise : undefined})
        let answered = false
        const checking = target.integrity.check().then(report => {
            answered = true
            return report
        })
        await new Promise(resolve => setTimeout(resolve, 50))
        expect(answered).toBe(false)
        held.open()
        expect(clean(await within(checking, 'the check'))).toEqual({damaged: [], orphanNotes: 0})
    })
})

describe('a song whose notes the browser can no longer read (F23)', () => {
    /**
     * A moved library, then a later page load on the same database in which the notes record of one
     * song cannot be read (its file is gone), started and settled. The check at its start compares
     * keys, and the key is still there (F24).
     */
    async function unreadableNotes(label: string) {
        const first = await moved(label)
        const id = await idOf(first.target, first.built.versions.composedV5)
        const other = await idOf(first.target, first.built.versions.composedV4)
        const name = (await first.target.songs.info(id))!.song.name
        first.target.close()
        const lost = unreadableRecords('songNotes', [id])
        const later = library(first.built.name)
        later.db.use(lost.middleware)
        later.start()
        await within(later.settled(), 'the later start')
        return {built: first.built, later, id, other, name, lost}
    }

    it('is damaged: `get` says so, a backup visits every other song and names it, and the start\'s check alone cannot see it', async () => {
        const {built, later, id, other, lost} = await unreadableNotes('unreadable-notes-read')
        expect(clean(later.integrity.last)).toEqual({damaged: [], orphanNotes: 0})
        const error = await later.songs.get(id).then(() => null, (thrown: unknown) => thrown)
        expect(error).toBeInstanceOf(SongDamaged)
        expect((error as SongDamaged).id).toBe(id)
        expect(isUnreadable((error as Error).cause)).toBe(true)
        // every other record is read as before
        expect((await later.songs.get(other))?.id).toBe(other)

        const visited: string[] = []
        const {damaged} = await within(later.songs.each(song => {
            visited.push(song.id!)
        }), 'the backup')
        expect(damaged).toEqual([id])
        expect(visited).toHaveLength(built.songs.length - 1)
        expect(visited).not.toContain(id)
        // nothing was written: the record is as it was, and so is everything else
        expect(lost.failed()).toBe(2)
        await expectV4RecordsUntouched(built)
    })

    it('once a read found it, is among the damaged songs of every answer for the page load: `last`, its watchers, a check run again and the copy\'s summary', async () => {
        const {later, id, name} = await unreadableNotes('unreadable-notes-listed')
        const heard: IntegrityReport[] = []
        later.integrity.watch(report => heard.push(report))
        await expect(later.songs.get(id)).rejects.toBeInstanceOf(SongDamaged)
        expect(clean(later.integrity.last)).toEqual({damaged: [id], orphanNotes: 0})
        expect(heard.map(clean)).toEqual([{damaged: [id], orphanNotes: 0}])
        // read again, it is not told again
        await expect(later.songs.get(id)).rejects.toBeInstanceOf(SongDamaged)
        expect(heard).toHaveLength(1)

        const report = await within(later.integrity.check(), 'the check again')
        expect(report.damaged).toEqual([id])
        expect(later.integrity.last).toBe(report)
        const summary = await within(later.copy.summary(), 'the summary')
        expect(summary.damaged).toEqual([{id, name}])
        expect(later.integrity.last!.damaged).toEqual([id])
    })

    it('leaves the answers once it reads whole again, is written whole, or is removed', async () => {
        const {later, id, lost} = await unreadableNotes('unreadable-notes-dropped')
        await expect(later.songs.get(id)).rejects.toBeInstanceOf(SongDamaged)
        expect(later.integrity.last!.damaged).toEqual([id])

        // its file is back: read whole
        lost.lose(false)
        const song = await later.songs.get(id)
        expect(song?.id).toBe(id)
        expect(later.integrity.last!.damaged).toEqual([])

        // lost again, then written over: a put makes it whole (F24)
        lost.lose(true)
        await expect(later.songs.get(id)).rejects.toBeInstanceOf(SongDamaged)
        expect(later.integrity.last!.damaged).toEqual([id])
        expect(await later.songs.put({...song!, id} as any)).toBe(true)
        expect(later.integrity.last!.damaged).toEqual([])
        expect((await later.songs.get(id))?.id).toBe(id)

        // lost and found again, then removed
        lost.lose(true)
        await expect(later.songs.get(id)).rejects.toBeInstanceOf(SongDamaged)
        expect(later.integrity.last!.damaged).toEqual([id])
        await later.songs.remove(id)
        expect(later.integrity.last!.damaged).toEqual([])
        expect(await later.songs.get(id)).toBeNull()
    })

    // Review of the cuts, F4: the damaged song's message sends the person to the Backup page, often
    // in a page load of its own, where nothing had read the song yet.
    describe('kept on the device for later page loads', () => {
        const kept = async (name: string) => (await rawRead(name, ['meta'])).meta.find(record => record.key === UNREADABLE_KEY) ?? null

        it('a later page load lists it from its start, before anything reads it, and so does its copy\'s summary', async () => {
            const {built, later, id, name} = await unreadableNotes('unreadable-kept')
            await expect(later.songs.get(id)).rejects.toBeInstanceOf(SongDamaged)
            await within(later.settled(), 'the write of what was found')
            expect(await kept(built.name)).toEqual({key: UNREADABLE_KEY, ids: [id]})
            later.close()

            const lost = unreadableRecords('songNotes', [id])
            const third = library(built.name)
            third.db.use(lost.middleware)
            third.start()
            await within(third.settled(), 'the third start')
            expect(third.integrity.last!.damaged).toEqual([id])
            expect(lost.failed()).toBe(0)
            expect((await third.copy.summary()).damaged).toEqual([{id, name}])
        })

        // Review of the cuts, finding 8: each page load read the kept ids once, so a Backup page open
        // in one tab missed a song another tab found damaged, and kept listing one another tab restored.
        it('the copy\'s summary reads the kept ids again and checks each: a song another tab found is listed, one it restored is not, and the kept ids follow', async () => {
            const first = await moved('unreadable-two-tabs')
            const id = await idOf(first.target, first.built.versions.composedV5)
            const name = (await first.target.songs.info(id))!.song.name
            first.target.close()
            // Two tabs of the same database; the file of the notes is gone for both.
            const lost = unreadableRecords('songNotes', [id])
            const [one, two] = [library(first.built.name), library(first.built.name)]
            for (const tab of [one, two]) {
                tab.db.use(lost.middleware)
                tab.start()
                await within(tab.settled(), 'a tab\'s start')
            }
            expect((await two.copy.summary()).damaged).toEqual([])

            // Tab one finds it; tab two's Backup page is asked afterwards.
            await expect(one.songs.get(id)).rejects.toBeInstanceOf(SongDamaged)
            await within(one.settled(), 'the write of what was found')
            expect(await kept(first.built.name)).toEqual({key: UNREADABLE_KEY, ids: [id]})
            expect((await two.copy.summary()).damaged, 'found by the other tab').toEqual([{id, name}])
            expect(two.integrity.last!.damaged).toEqual([id])

            // Tab one restores it from the copy; tab two must not list it any more.
            expect(await one.copy.restoreDamaged(id)).toMatchObject({restored: true, id})
            await within(one.settled(), 'the write of what was restored')
            expect((await two.copy.summary()).damaged, 'restored by the other tab').toEqual([])
            expect(two.integrity.last!.damaged).toEqual([])

            // Found again, then restored by a tab that never heard of it: the kept id goes too.
            lost.lose(true)
            await expect(two.songs.get(id)).rejects.toBeInstanceOf(SongDamaged)
            await within(two.settled(), 'the write')
            lost.lose(false)
            expect((await one.copy.summary()).damaged).toEqual([])
            await within(one.settled(), 'the write')
            expect(await kept(first.built.name)).toBeNull()
        })

        it('the read that found it does not wait for the write, nor fail with it', async () => {
            const {later, id} = await unreadableNotes('unreadable-kept-failing')
            const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
            later.db.use({
                stack: 'dbcore',
                name: 'failing meta',
                create: down => ({
                    ...down,
                    table(name: string) {
                        const table = down.table(name)
                        return name !== 'meta' ? table : {...table, mutate: () => Promise.reject(new Error('the disk is full'))}
                    },
                }),
            })
            // a later page load would need a reopen to use it: close and let the next call reopen
            later.close()
            await expect(later.songs.get(id)).rejects.toBeInstanceOf(SongDamaged)
            expect(later.integrity.last!.damaged).toEqual([id])
            await within(later.settled(), 'the failed write')
            expect(errors).toHaveBeenCalled()
        })

        it('is taken out when the song reads whole, is written whole, is restored, is removed, or every song is', async () => {
            const {built, later, id, lost} = await unreadableNotes('unreadable-kept-out')
            const found = async () => {
                lost.lose(true)
                await expect(later.songs.get(id)).rejects.toBeInstanceOf(SongDamaged)
                await within(later.settled(), 'the write')
                expect(await kept(built.name)).toEqual({key: UNREADABLE_KEY, ids: [id]})
            }
            const out = async (what: string) => {
                await within(later.settled(), 'the write')
                expect(await kept(built.name), what).toBeNull()
            }

            await found()
            lost.lose(false)
            const song = await later.songs.get(id)
            await out('read whole')

            await found()
            await later.songs.put({...song!, id} as any)
            await out('written whole')

            await found()
            expect(await later.copy.restoreDamaged(id)).toMatchObject({restored: true, id})
            await out('restored')

            await found()
            await later.songs.remove(id)
            await out('removed')

            const other = (await later.songs.allInfo())[0].song.id
            const otherLost = unreadableRecords('songNotes', [other])
            later.close()
            later.db.use(otherLost.middleware)
            await expect(later.songs.get(other)).rejects.toBeInstanceOf(SongDamaged)
            await within(later.settled(), 'the write')
            expect(await kept(built.name)).toEqual({key: UNREADABLE_KEY, ids: [other]})
            await later.songs.clear()
            await out('every song removed')
        })
    })
})
