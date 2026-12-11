// The locale cache's own database (src/lib/core/Services/Database/localeDatabase.ts; plan docs/
// superpowers/plans/2026-12-09-local-song-storage-implementation.md, item 21 and task 2.2): its get
// and put, the cache answering while the songs' library waits, moves or has failed, and the
// one-time copy of the v4 `translation` records into it once the move is done.
//
// How it runs, as test/storageDexie.test.ts: fake-indexeddb (test/setup.ts) is the global
// IndexedDB, every test uses names of its own (freshV4Name), and every library and locale database
// is closed after it; the fixture closes zangodb's connections itself (R6). Stored records are read
// with raw IndexedDB. Anything that could hang is raced against a timer.
import {afterEach, describe, expect, it, vi} from 'vite-plus/test'
import {APP_NAME} from './imports'
import {gamesMeta} from '$lib/games/registry'
import {openDexieLibrary, type DexieLibrary, type DexieLibraryOptions} from '$core/Services/Database/dexieStorage'
import {
    copyV4Locales,
    LocaleDatabase,
    localeDatabaseName,
    LOCALES_COPIED_KEY,
    type LocaleRecord,
} from '$core/Services/Database/localeDatabase'
import {InstalledVersionUnknown} from '$core/Services/Database/installedVersion'
import {I18nCache, I18N_VERSIONS, type SerializedLocale} from '$i18n/i18nCache'
import type {AppI18N} from '$i18n/i18n'
import {i18n_en} from '$i18n/locales/en'
import {buildV4Database, freshV4Name, V4_STORES, type V4Database} from './storageV4Fixture'

const KNOWN_GAMES = Object.values(gamesMeta).map(meta => meta.gameJson.storageId)
const ITALIAN: AppI18N = {...i18n_en, common: {...i18n_en.common, cancel: 'Annulla'}}

// --- Libraries and databases, closed after every test -------------------------------------------

const made: {close(): void}[] = []

afterEach(() => {
    for (const each of made.splice(0)) each.close()
})

function library(name: string, options: Partial<DexieLibraryOptions> = {}): DexieLibrary {
    const opened = openDexieLibrary(name, {game: APP_NAME, knownGames: KNOWN_GAMES, waitForOtherTabs: async () => {}, ...options})
    made.push(opened)
    return opened
}

function locales<R extends LocaleRecord = LocaleRecord>(name: string): LocaleDatabase<R> {
    const opened = new LocaleDatabase<R>(name)
    made.push(opened)
    return opened
}

const never = () => new Promise<never>(() => {})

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

/** Adds `records` to the v4 store `store` of `name`, as zangodb's insert would (the key generator gives `_id`). */
async function rawAdd(name: string, store: string, records: object[]): Promise<void> {
    const db = await rawOpen(name)
    try {
        const transaction = db.transaction([store], 'readwrite')
        for (const record of records) transaction.objectStore(store).add(record)
        await new Promise<void>((resolve, reject) => {
            transaction.oncomplete = () => resolve()
            transaction.onerror = () => reject(transaction.error)
        })
    } finally {
        db.close()
    }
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

async function until(check: () => boolean, what: string, ms = 5000): Promise<void> {
    const end = Date.now() + ms
    while (!check()) {
        if (Date.now() > end) throw new Error(`${what}: not so after ${ms} ms`)
        await new Promise(resolve => setTimeout(resolve, 5))
    }
}

function gate() {
    let open!: () => void
    const promise = new Promise<void>(resolve => open = resolve)
    return {promise, open}
}

const answering = (locale: AppI18N) => vi.fn(async (_address: string) => new Response(JSON.stringify(locale), {status: 200}))
const offline = () => vi.fn(async (_address: string): Promise<Response> => {
    throw new TypeError('Failed to fetch')
})

// =================================================================================================

describe('the locale database', () => {
    it('is a database of its own, `<name>_locales`, with one store `locales` keyed by id', async () => {
        const name = freshV4Name('locales-shape')
        const kept = locales(name)
        expect(kept.name).toBe(`${name}_locales`)
        expect(localeDatabaseName(name)).toBe(kept.name)
        await kept.put({id: 'it'})
        const db = await rawOpen(kept.name)
        try {
            expect([...db.objectStoreNames]).toEqual(['locales'])
            expect(db.transaction('locales').objectStore('locales').keyPath).toBe('id')
        } finally {
            db.close()
        }
        expect((await indexedDB.databases()).map(each => each.name)).not.toContain(name)
    })

    it('gets what it put, replaces on a second put, answers null for what it does not have', async () => {
        const kept = locales<SerializedLocale>(freshV4Name('locales-get-put'))
        expect(await kept.get('it')).toBeNull()
        expect(await kept.get('')).toBeNull()
        await kept.put({id: 'it', version: 1, locale: i18n_en})
        await kept.put({id: 'es', version: 2, locale: i18n_en})
        await kept.put({id: 'it', version: 3, locale: ITALIAN})
        expect(await kept.get('it')).toStrictEqual({id: 'it', version: 3, locale: ITALIAN})
        expect((await kept.get('es'))!.version).toBe(2)
        await expect(kept.put({id: ''} as any)).rejects.toThrow(TypeError)
    })

    it('putIfMissing keeps a record only when none is kept under its id', async () => {
        const kept = locales<LocaleRecord & {version: number}>(freshV4Name('locales-if-missing'))
        expect(await kept.putIfMissing({id: 'it', version: 1})).toBe(true)
        expect(await kept.putIfMissing({id: 'it', version: 2})).toBe(false)
        expect(await kept.get('it')).toStrictEqual({id: 'it', version: 1})
    })

    it('is what I18nCache keeps in: fetched once, then answered from it, also offline', async () => {
        const name = freshV4Name('locales-cache')
        const fetch = answering(ITALIAN)
        expect((await new I18nCache(() => locales<SerializedLocale>(name), fetch).getLocale('it'))?.common.cancel).toBe('Annulla')
        expect(fetch).toHaveBeenCalledTimes(1)
        expect(await locales<SerializedLocale>(name).get('it')).toStrictEqual({id: 'it', version: I18N_VERSIONS.it, locale: ITALIAN})
        const none = offline()
        expect((await new I18nCache(() => locales<SerializedLocale>(name), none).getLocale('it'))?.common.cancel).toBe('Annulla')
        expect(none).not.toHaveBeenCalled()
    })
})

describe('the locale cache waits for nothing the songs wait for', () => {
    /** A cache over the locale database of `name` answers fetched and kept locales, with the library as it is. */
    async function expectAnswers(name: string) {
        const fetched = new I18nCache(() => locales<SerializedLocale>(name), answering(ITALIAN))
        expect((await within(fetched.getLocale('it'), 'the locale fetched'))?.common.cancel).toBe('Annulla')
        const kept = new I18nCache(() => locales<SerializedLocale>(name), offline())
        expect((await within(kept.getLocale('it'), 'the locale kept'))?.common.cancel).toBe('Annulla')
    }

    it('answers while the library is `waiting`', async () => {
        const built = await buildV4Database(freshV4Name('locales-waiting'))
        const target = library(built.name, {waitForOtherTabs: onWaiting => {
            onWaiting()
            return never()
        }})
        const songs = target.songs.allInfo()
        await within(until(() => target.status.state === 'waiting', 'waiting'), 'the wait for other tabs')
        await expectAnswers(built.name)
        expect(target.status.state).toBe('waiting')
        void songs
    })

    it('answers while the library is `moving`', async () => {
        const built = await buildV4Database(freshV4Name('locales-moving'))
        const target = library(built.name, {beforeStep: tried => tried === 1 ? never() : undefined})
        target.start()
        await within(until(() => target.status.state === 'moving', 'moving'), 'the move')
        await expectAnswers(built.name)
        expect(target.status.state).toBe('moving')
    })

    it('answers while the library is `failed`', async () => {
        const built = await buildV4Database(freshV4Name('locales-failed'))
        const target = library(built.name, {
            installedVersion: async databaseName => {
                throw new InstalledVersionUnknown(databaseName, new Error('made to fail'))
            },
        })
        target.start()
        await within(until(() => target.status.state === 'failed', 'failed'), 'the failed open')
        await expectAnswers(built.name)
        expect(target.status.state).toBe('failed')
    })
})

describe('the one-time copy of the v4 locales (copyV4Locales)', () => {
    async function movedLibrary(label: string): Promise<{built: V4Database, target: DexieLibrary}> {
        const built = await buildV4Database(freshV4Name(label))
        const target = library(built.name)
        await within(target.songs.allInfo(), 'the move')
        return {built, target}
    }

    async function metaKeys(name: string): Promise<string[]> {
        return (await rawRead(name, ['meta'])).meta.map(record => record.key)
    }

    it('copies each v4 locale without `_id`, once: done is remembered and not gone through again', async () => {
        const {built, target} = await movedLibrary('locales-copy')
        const kept = locales(built.name)
        expect(await copyV4Locales(target.db, kept)).toBe(1)
        const {_id, ...expected} = built.special.translation
        expect(await kept.get('it')).toStrictEqual(expected)
        expect(await kept.get('it')).not.toHaveProperty('_id')
        expect(await metaKeys(built.name)).toContain(LOCALES_COPIED_KEY)

        // remembered: another locale database is not filled by a second call
        const other = locales(freshV4Name('locales-copy-other'))
        expect(await copyV4Locales(target.db, other)).toBeNull()
        expect(await other.get('it')).toBeNull()
        // and the v4 store was only read
        const read = await rawRead(built.name, V4_STORES)
        expect(read.translation).toStrictEqual(built.translation)
    })

    it('never copies over a locale the locale database already has, and leaves out a record with no id', async () => {
        const {built, target} = await movedLibrary('locales-copy-kept')
        await rawAdd(built.name, 'translation', [{version: 1, locale: {}}, {id: 'es', version: 35, locale: {common: {cancel: 'Cancelar'}}}])
        const kept = locales(built.name)
        const newer = {id: 'it', version: I18N_VERSIONS.it + 1, locale: {common: {cancel: 'Annulla!'}}}
        await kept.put(newer)
        expect(await copyV4Locales(target.db, kept)).toBe(1)
        expect(await kept.get('it')).toStrictEqual(newer)
        expect(await kept.get('es')).toStrictEqual({id: 'es', version: 35, locale: {common: {cancel: 'Cancelar'}}})
    })

    it('does nothing before the move is done, neither before its record exists nor while it moves', async () => {
        const built = await buildV4Database(freshV4Name('locales-copy-before'))
        const holds = new Map([[0, gate()], [1, gate()]])
        const target = library(built.name, {beforeStep: tried => holds.get(tried)?.promise})
        target.start()
        const kept = locales(built.name)
        await within(target.db.opened(), 'the open')
        expect(await copyV4Locales(target.db, kept)).toBeNull()
        holds.get(0)!.open()
        await within(until(() => target.status.state === 'moving', 'moving'), 'step A')
        expect(await copyV4Locales(target.db, kept)).toBeNull()
        expect(await kept.get('it')).toBeNull()
        expect(await metaKeys(built.name)).not.toContain(LOCALES_COPIED_KEY)
        holds.get(1)!.open()
        await within(target.songs.allInfo(), 'the move')
        expect(await copyV4Locales(target.db, kept)).toBe(1)
    })

    it('is not remembered when a locale could not be kept: the next call copies what is missing', async () => {
        const {built, target} = await movedLibrary('locales-copy-failed')
        const broken = new LocaleDatabase(built.name)
        broken.close()
        await expect(copyV4Locales(target.db, broken)).rejects.toThrow()
        expect(await metaKeys(built.name)).not.toContain(LOCALES_COPIED_KEY)
        const kept = locales(built.name)
        expect(await copyV4Locales(target.db, kept)).toBe(1)
    })

    it('is run by the library\'s start, after the move, when it is given the locale database', async () => {
        const built = await buildV4Database(freshV4Name('locales-copy-start'))
        const kept = locales(built.name)
        const target = library(built.name, {locales: kept})
        target.start()
        await within(target.settled(), 'the start\'s pass')
        expect((await kept.get('it'))!.version).toBe(built.special.translation.version)
        expect(await metaKeys(built.name)).toContain(LOCALES_COPIED_KEY)
        // without it, nothing is copied
        const other = await buildV4Database(freshV4Name('locales-copy-start-none'))
        const without = library(other.name)
        without.start()
        await within(without.settled(), 'the start\'s pass')
        expect(await metaKeys(other.name)).not.toContain(LOCALES_COPIED_KEY)
    })
})
