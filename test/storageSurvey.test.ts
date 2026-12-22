// The storage survey (src/lib/core/Services/storageSurvey.ts, plan: docs/superpowers/plans/
// 2026-12-09-local-song-storage-implementation.md, task 1.9): on the v4 fixture of task 0.2 it
// counts what the move of phase 2 relies on, each count worked out here from what the fixture says
// it stored, and it changes nothing: not a record, not the version, and no connection is left open.
// Then the run-once part: its flag, its bounded tries, nothing read or sent with no Collector, and
// every event it sends kept by the Collector's own check.
import {afterEach, describe, expect, it} from 'vite-plus/test'
import {UsageEvent, UsageEvents} from '@specy/specy-client/events'
import {APP_NAME, songService} from './imports'
import {gamesMeta} from '$lib/games/registry'
import {emit, setSinks} from '$lib/telemetry'
import {EVENT_NAMES} from '$lib/telemetry/catalog'
import {collectorSink} from '$lib/telemetry/collectorSink'
import {RawReaderClosed} from '$core/Services/Database/rawReader'
import {
    countBand,
    leftoverNoteFields,
    noteFieldsOfFormat,
    oddBand,
    runStorageSurveyOnce,
    sizeBand,
    SURVEY_BAND_WORDS,
    SURVEY_TRIES_MAX,
    surveyDatabase,
    surveyEvents,
    surveyFlagKey,
    type RunSurveyOptions,
    type StorageSurveyCounts,
    type SurveyContext,
} from '$core/Services/storageSurvey'
import {
    buildLargeV4Database,
    buildV4Database,
    freshV4Name,
    V4_NATIVE_VERSION,
    V4_STORES,
    type V4Database,
    type V4Record,
} from './storageV4Fixture'

const KNOWN_GAMES = Object.values(gamesMeta).map(meta => meta.gameJson.storageId)

const CONTEXT: SurveyContext = {
    game: APP_NAME,
    knownGames: KNOWN_GAMES,
    parse: song => songService.parseSong(song),
}

afterEach(() => {
    setSinks([])
})

function withoutKey(record: V4Record): Record<string, unknown> {
    const {_id, ...song} = record
    return song
}

/** What a reader of the fixture expects, worked out from the records it says it stored, one rule per count. */
function expectedCounts(db: V4Database): StorageSurveyCounts {
    const songs = db.songs.map(withoutKey)
    const sizes = songs.map(song => JSON.stringify(song).length)
    const ids = new Map<string, number>()
    for (const song of songs) {
        if (typeof song.id === 'string' && song.id !== '') ids.set(song.id, (ids.get(song.id) ?? 0) + 1)
    }
    const shared = [...ids.values()].filter(carriers => carriers > 1)
    const oddKeys = (records: V4Record[]) => records.filter(record => typeof record._id !== 'number').length
    const appName = (song: any) => song.data?.appName
    const oldest = (song: any) => song.data === undefined && song.songNotes !== undefined
    const unreadable = songs.filter(song => {
        try {
            songService.parseSong({...song})
            return false
        } catch {
            return true
        }
    })
    return {
        songs: songs.length,
        folders: db.folders.length,
        themes: db.themes.length,
        totalSize: sizes.reduce((sum, size) => sum + size, 0),
        largestSize: Math.max(0, ...sizes),
        idMissing: songs.filter(song => song.id === undefined || song.id === null).length,
        idInvalid: songs.filter(song => song.id !== undefined && song.id !== null
            && (typeof song.id !== 'string' || song.id === '')).length,
        idsShared: shared.length,
        songsWithSharedId: shared.reduce((sum, carriers) => sum + carriers, 0),
        oddKeys: {songs: oddKeys(db.songs), folders: oddKeys(db.folders), themes: oddKeys(db.themes)},
        // split and join copy nothing and lose no key, and every fixture song is plain data
        splitUnequal: 0,
        light: songs.filter(song => Object.hasOwn(song, '_light')).length,
        unreadable: unreadable.length,
        // per-track notes beside a legacy field: what a save in a newer format leaves (the
        // classifier itself, with every format, is tested on its own below)
        leftover: songs.filter(song => Object.hasOwn(song, 'tracks')
            && (Object.hasOwn(song, 'columns') || Object.hasOwn(song, 'notes'))).length,
        appNameMissing: songs.filter(song => !oldest(song) && (appName(song) === undefined || appName(song) === null)).length,
        appNameUnknown: songs.filter(song => !oldest(song) && appName(song) != null && !KNOWN_GAMES.includes(appName(song))).length,
        appNameOther: songs.filter(song => KNOWN_GAMES.includes(appName(song)) && appName(song) !== APP_NAME).length,
    }
}

/** Every store's keys and records, read raw, for comparing before and after. */
async function readRaw(name: string): Promise<{version: number, stores: string[], records: Record<string, [IDBValidKey[], unknown[]]>}> {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(name)
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
    })
    try {
        const stores = [...db.objectStoreNames].sort()
        const records: Record<string, [IDBValidKey[], unknown[]]> = {}
        for (const store of stores) {
            records[store] = await new Promise((resolve, reject) => {
                const objects = db.transaction(store, 'readonly').objectStore(store)
                const keys = objects.getAllKeys()
                const values = objects.getAll()
                values.onsuccess = () => resolve([keys.result, values.result])
                values.onerror = () => reject(values.error)
            })
        }
        return {version: db.version, stores, records}
    } finally {
        db.close()
    }
}

type OpenEvents = {events: string[], version: number | null}

/** Opens `name` at `version` with raw IndexedDB and says what fired; resolves on blocked too, so a block cannot hang. */
function openRaw(name: string, version: number): Promise<OpenEvents> {
    return new Promise((resolve, reject) => {
        const events: string[] = []
        const request = indexedDB.open(name, version)
        request.onblocked = () => {
            events.push('blocked')
            resolve({events, version: null})
        }
        request.onupgradeneeded = () => events.push('upgradeneeded')
        request.onsuccess = () => {
            events.push('success')
            const db = request.result
            db.close()
            resolve({events, version: db.version})
        }
        request.onerror = () => reject(request.error)
    })
}

async function listedNames(): Promise<(string | undefined)[]> {
    return (await indexedDB.databases()).map(database => database.name)
}

function memoryStorage(): Storage & {map: Map<string, string>} {
    const map = new Map<string, string>()
    return {
        map,
        get length() {
            return map.size
        },
        clear: () => map.clear(),
        key: index => [...map.keys()][index] ?? null,
        getItem: key => map.get(key) ?? null,
        setItem: (key, value) => void map.set(key, String(value)),
        removeItem: key => void map.delete(key),
    }
}

type Sent = {name: string, extra: Record<string, unknown>}

function runOptions(databaseName: string, more: Partial<RunSurveyOptions> = {}): RunSurveyOptions & {sent: Sent[], storage: ReturnType<typeof memoryStorage>} {
    const sent: Sent[] = []
    const storage = memoryStorage()
    return {
        databaseName,
        context: CONTEXT,
        storage,
        canSend: () => true,
        send: (name, extra) => void sent.push({name, extra: {...extra}}),
        sent,
        ...more,
    } as RunSurveyOptions & {sent: Sent[], storage: ReturnType<typeof memoryStorage>}
}

/** An IndexedDB whose every open fails, as a browser with storage broken does. */
function failingFactory(): IDBFactory {
    return {
        databases: () => Promise.resolve([{name: 'broken', version: 4}]),
        open: () => {
            throw new DOMException('IndexedDB is broken here', 'UnknownError')
        },
        cmp: indexedDB.cmp.bind(indexedDB),
        deleteDatabase: () => {
            throw new Error('never')
        },
    } as unknown as IDBFactory
}

describe('surveyDatabase on the v4 fixture', () => {
    it('counts each thing as the fixture stored it', async () => {
        const name = freshV4Name('survey')
        const db = await buildV4Database(name, {sameNameLegacy: true})
        const counts = await surveyDatabase(name, CONTEXT)
        expect(counts).toEqual(expectedCounts(db))
    })

    it('finds the odd records the fixture names among the ones it counts', async () => {
        const name = freshV4Name('survey-named')
        const db = await buildV4Database(name, {sameNameLegacy: true})
        const counts = (await surveyDatabase(name, CONTEXT))!
        const special = db.special
        // at least the named ones: a fixture that grows may add more of each
        expect(counts.idMissing).toBeGreaterThanOrEqual([special.legacy, db.versions.oldFormat, ...special.sameNameLegacy!].length)
        expect(counts.idInvalid).toBeGreaterThanOrEqual([special.numberId, special.emptyId].length)
        expect(counts.idsShared).toBeGreaterThanOrEqual(1)
        expect(counts.songsWithSharedId).toBeGreaterThanOrEqual(special.sharedId.length)
        expect(counts.oddKeys.songs).toBeGreaterThanOrEqual([special.stringKey, special.dateKey].length)
        expect(counts.light).toBeGreaterThanOrEqual(1)
        expect(counts.unreadable).toBeGreaterThanOrEqual(1)
        expect(counts.appNameMissing).toBeGreaterThanOrEqual(1)
        expect(counts.appNameUnknown).toBeGreaterThanOrEqual(1)
        expect(counts.appNameOther).toBe(special.otherGame === null ? 0 : 1)
        expect(leftoverNoteFields(special.leftoverColumns).sort()).toEqual(['columns'])
        const withLeftovers = db.songs.filter(song => leftoverNoteFields(song).length > 0)
        expect(withLeftovers).toEqual([special.leftoverColumns])
    })

    it('without sameNameLegacy, has two id-less songs fewer', async () => {
        const name = freshV4Name('survey-plain')
        const db = await buildV4Database(name)
        const counts = await surveyDatabase(name, CONTEXT)
        expect(counts).toEqual(expectedCounts(db))
        const withPair = expectedCounts(await buildV4Database(freshV4Name('survey-pair'), {sameNameLegacy: true}))
        expect(withPair.idMissing - counts!.idMissing).toBe(2)
    })

    it('changes nothing: every store, key and record, and the version, are as they were', async () => {
        const name = freshV4Name('survey-unchanged')
        await buildV4Database(name, {sameNameLegacy: true})
        const before = await readRaw(name)
        await surveyDatabase(name, CONTEXT)
        const after = await readRaw(name)
        expect(after).toStrictEqual(before)
        expect(after.version).toBe(V4_NATIVE_VERSION)
        expect(after.stores).toEqual([...V4_STORES].sort())
    })

    it('gives parse a copy: what parse writes never reaches the counts or the store', async () => {
        const name = freshV4Name('survey-copy')
        const db = await buildV4Database(name)
        const given: unknown[] = []
        const counts = await surveyDatabase(name, {
            ...CONTEXT,
            parse: song => {
                given.push(song)
                ;(song as Record<string, unknown>).id = 'written-by-parse'
                return songService.parseSong(song)
            },
        })
        expect(given).toHaveLength(db.songs.length)
        expect(given.every(song => !Object.hasOwn(song as object, '_id'))).toBe(true)
        expect({...counts, unreadable: 0}).toEqual({...expectedCounts(db), unreadable: 0})
    })

    it('leaves no connection open: a version change straight after is not blocked', async () => {
        const name = freshV4Name('survey-closed')
        await buildV4Database(name)
        await surveyDatabase(name, CONTEXT)
        const opened = await openRaw(name, V4_NATIVE_VERSION + 1)
        expect(opened.events).toEqual(['upgradeneeded', 'success'])
    })

    it('gives way to another tab\'s version change in the middle, and stops', async () => {
        const name = freshV4Name('survey-versionchange')
        await buildV4Database(name)
        let pauses = 0
        let upgrade: Promise<OpenEvents> | null = null
        const surveyed = surveyDatabase(name, CONTEXT, {
            pause: async () => {
                pauses++
                if (pauses === 3) upgrade = openRaw(name, V4_NATIVE_VERSION + 1)
                await new Promise(resolve => setTimeout(resolve, 0))
            },
        })
        await expect(surveyed).rejects.toBeInstanceOf(RawReaderClosed)
        expect(upgrade).not.toBeNull()
        expect((await upgrade!).events).toEqual(['upgradeneeded', 'success'])
    })

    it('answers zeros for an empty library', async () => {
        const name = freshV4Name('survey-empty')
        await buildLargeV4Database(name, 0, 0)
        expect(await surveyDatabase(name, CONTEXT)).toEqual({
            songs: 0, folders: 0, themes: 0, totalSize: 0, largestSize: 0,
            idMissing: 0, idInvalid: 0, idsShared: 0, songsWithSharedId: 0,
            oddKeys: {songs: 0, folders: 0, themes: 0},
            splitUnequal: 0, light: 0, unreadable: 0, leftover: 0,
            appNameMissing: 0, appNameUnknown: 0, appNameOther: 0,
        })
    })

    it('answers undefined for a database that does not exist, and creates none', async () => {
        const name = freshV4Name('survey-missing')
        expect(await surveyDatabase(name, CONTEXT)).toBeUndefined()
        expect(await listedNames()).not.toContain(name)
    })

    it('answers undefined, and creates none, where the browser cannot list databases', async () => {
        const name = freshV4Name('survey-missing-unlisted')
        const own = Object.getOwnPropertyDescriptor(indexedDB, 'databases')
        Object.defineProperty(indexedDB, 'databases', {value: undefined, configurable: true, writable: true})
        try {
            expect(await surveyDatabase(name, CONTEXT)).toBeUndefined()
        } finally {
            if (own) Object.defineProperty(indexedDB, 'databases', own)
            else delete (indexedDB as {databases?: unknown}).databases
        }
        expect(await listedNames()).not.toContain(name)
    })

    it('pauses before every read and every parse, and measures each as one step', async () => {
        const name = freshV4Name('survey-steps')
        const db = await buildV4Database(name)
        let pauses = 0
        const steps: number[] = []
        await surveyDatabase(name, CONTEXT, {
            pause: async () => void pauses++,
            onStep: ms => steps.push(ms),
        })
        expect(pauses).toBe(db.songs.length * 2)
        expect(steps).toHaveLength(db.songs.length * 2)
    })
})

describe('what counts as leftover note fields', () => {
    const data = {appName: APP_NAME, isComposed: true, isComposedVersion: true}
    it.each([
        ['composed v5 with columns', {type: 'composed', version: 5, data, tracks: [], columnTempos: [], columns: []}, ['columns']],
        ['composed v5 alone', {type: 'composed', version: 5, data, tracks: [], columnTempos: []}, []],
        ['composed v3 with its columns', {type: 'composed', version: 3, data, columns: []}, []],
        ['composed with no version and tracks', {type: 'composed', data, columns: [], tracks: []}, ['tracks']],
        ['recorded v4 with notes', {type: 'recorded', version: 4, data: {...data, isComposedVersion: false}, tracks: [], notes: []}, ['notes']],
        ['recorded v2 with its notes', {type: 'recorded', version: 2, data: {...data, isComposedVersion: false}, notes: []}, []],
        ['vsrg v1 with columns', {type: 'vsrg', version: 1, data, tracks: [], columns: []}, ['columns']],
        ['the oldest format with both its fields', {songNotes: [], composedSong: []}, []],
        ['the oldest format with tracks', {songNotes: [], tracks: []}, ['tracks']],
        ['a version newer than the App reads', {type: 'composed', version: 999, data, tracks: [], columns: []}, []],
        ['a song with no notes at all', {type: 'composed', version: 5, data}, []],
    ])('%s', (_label, song, leftover) => {
        expect(leftoverNoteFields(song as Record<string, unknown>)).toEqual(leftover)
    })

    it('reads no format for a version newer than the App reads', () => {
        expect(noteFieldsOfFormat({type: 'composed', version: 999, data, tracks: []})).toBeNull()
        expect(noteFieldsOfFormat({type: 'recorded', version: 5, data: {...data, isComposedVersion: false}, tracks: []})).toBeNull()
        expect(noteFieldsOfFormat({type: 'vsrg', version: 4, data, tracks: []})).toBeNull()
    })
})

describe('bands', () => {
    it.each([
        [0, 'none'], [1, 'upto10'], [10, 'upto10'], [11, 'upto50'], [50, 'upto50'], [51, 'upto100'],
        [100, 'upto100'], [101, 'upto250'], [250, 'upto250'], [251, 'upto500'], [500, 'upto500'], [501, 'over500'],
    ])('counts %i songs as %s', (count, word) => {
        expect(countBand(count)).toBe(word)
    })

    it.each([[0, 'none'], [1, 'one'], [2, 'few'], [9, 'few'], [10, 'many'], [5000, 'many']])('counts %i odd records as %s', (count, word) => {
        expect(oddBand(count)).toBe(word)
    })

    it.each([
        [0, 'none'], [1, 'upto1k'], [1000, 'upto1k'], [1001, 'upto3k'], [3000, 'upto3k'], [3001, 'upto10k'],
        [100_000, 'upto100k'], [100_001, 'upto300k'], [306_000, 'upto1m'], [1e8, 'upto100m'], [1e8 + 1, 'over100m'],
    ])('measures %i characters as %s', (size, word) => {
        expect(sizeBand(size)).toBe(word)
    })

    it('names every band with a word the Collector keeps', () => {
        for (const word of SURVEY_BAND_WORDS) expect(UsageEvent.safeParse({name: 'app.storage.survey.songs', detail: word}).success, word).toBe(true)
    })
})

describe('the events', () => {
    it('are each in the catalogue, and kept by the Collector\'s own check', async () => {
        const name = freshV4Name('survey-events')
        await buildV4Database(name, {sameNameLegacy: true})
        const counts = (await surveyDatabase(name, CONTEXT))!
        const events = surveyEvents(counts, {workMs: 12, longestStepMs: 3, elapsedMs: 40})
        expect(new Set(events.map(event => event.name)).size).toBe(events.length)
        for (const event of events) {
            expect(EVENT_NAMES as readonly string[]).toContain(event.name)
            expect(UsageEvent.safeParse({name: event.name, ...event.extra}).success, event.name).toBe(true)
        }
        expect(EVENT_NAMES as readonly string[]).toContain('app.storage.survey.failed')
    })

    it('carry counts and bands only: every detail is a band word', async () => {
        const name = freshV4Name('survey-details')
        await buildV4Database(name, {sameNameLegacy: true})
        const counts = (await surveyDatabase(name, CONTEXT))!
        for (const event of surveyEvents(counts)) {
            const {detail, ...numbers} = event.extra
            if (detail !== undefined) expect(SURVEY_BAND_WORDS).toContain(detail)
            for (const value of Object.values(numbers)) expect(typeof value).toBe('number')
        }
    })

    it('arrive at the Collector, through emit and the Collector\'s client, as a body it takes', async () => {
        const posts: unknown[] = []
        const {sink} = collectorSink({
            collector: 'https://collector.test',
            build: '5.0.0+test',
            screen: () => 'home',
            context: () => ({game: 'genshin'}),
            device: () => null,
            counting: () => true,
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
        const name = freshV4Name('survey-collector')
        await buildV4Database(name, {sameNameLegacy: true})
        const options = runOptions(name, {send: emit})
        expect(await runStorageSurveyOnce(options)).toBe('done')
        sink.flush?.()
        expect(posts).toHaveLength(1)
        const body = UsageEvents.safeParse(posts[0])
        expect(body.success).toBe(true)
        const counts = (await surveyDatabase(name, CONTEXT))!
        const expected = surveyEvents(counts, {workMs: 0, longestStepMs: 0, elapsedMs: 0}).map(event => event.name)
        expect(body.data!.events.map(event => event.name)).toEqual(expected)
    })
})

describe('runStorageSurveyOnce', () => {
    it('surveys, sends the counts, and sets its flag; the second start reads and sends nothing', async () => {
        const name = freshV4Name('run-once')
        const db = await buildV4Database(name, {sameNameLegacy: true})
        const options = runOptions(name)
        expect(await runStorageSurveyOnce(options)).toBe('done')
        const songs = options.sent.find(event => event.name === 'app.storage.survey.songs')
        expect(songs?.extra).toEqual({detail: countBand(db.songs.length), value: db.songs.length})
        expect(options.sent.at(-1)?.name).toBe('app.storage.survey.took')
        expect(JSON.parse(options.storage.getItem(surveyFlagKey(name))!)).toEqual({state: 'done'})

        const sentBefore = options.sent.length
        let opened = 0
        const factory = new Proxy(indexedDB, {
            get(target, key) {
                if (key === 'open' || key === 'databases') opened++
                const value = Reflect.get(target, key)
                return typeof value === 'function' ? value.bind(target) : value
            },
        })
        expect(await runStorageSurveyOnce({...options, factory})).toBe('ran-before')
        expect(options.sent.length).toBe(sentBefore)
        expect(opened).toBe(0)
    })

    it('with no Collector to send to, reads nothing, sends nothing and leaves the flag for a later start', async () => {
        const name = freshV4Name('run-off')
        await buildV4Database(name)
        let opened = 0
        const factory = new Proxy(indexedDB, {
            get(target, key) {
                if (key === 'open' || key === 'databases') opened++
                const value = Reflect.get(target, key)
                return typeof value === 'function' ? value.bind(target) : value
            },
        })
        const options = runOptions(name, {canSend: () => false, factory})
        expect(await runStorageSurveyOnce(options)).toBe('off')
        expect(options.sent).toEqual([])
        expect(opened).toBe(0)
        expect(options.storage.getItem(surveyFlagKey(name))).toBeNull()
        // the start that has one runs it
        expect(await runStorageSurveyOnce({...options, canSend: () => true, factory: undefined})).toBe('done')
    })

    it('counts a failed run as a try, says so, and gives up after the last try', async () => {
        const options = runOptions('broken', {factory: failingFactory()})
        for (let attempt = 1; attempt <= SURVEY_TRIES_MAX; attempt++) {
            expect(await runStorageSurveyOnce(options)).toBe('failed')
        }
        expect(await runStorageSurveyOnce(options)).toBe('ran-before')
        expect(options.sent).toEqual(Array.from({length: SURVEY_TRIES_MAX}, (_, i) => ({
            name: 'app.storage.survey.failed',
            extra: {detail: 'unknownerror', value: i + 1},
        })))
        for (const event of options.sent) expect(UsageEvent.safeParse({name: event.name, ...event.extra}).success).toBe(true)
    })

    it('counts a try before it reads, so that a run the page never finishes still counts', async () => {
        const name = freshV4Name('run-unfinished')
        await buildV4Database(name)
        const options = runOptions(name)
        let flagWhileReading: string | null = null
        await runStorageSurveyOnce({
            ...options,
            pause: async () => {
                flagWhileReading ??= options.storage.getItem(surveyFlagKey(name))
            },
        })
        expect(JSON.parse(flagWhileReading!)).toEqual({state: 'tried', tries: 1})
    })

    it('sends nothing for a database that does not exist, and creates none', async () => {
        const name = freshV4Name('run-missing')
        const options = runOptions(name)
        expect(await runStorageSurveyOnce(options)).toBe('missing')
        expect(options.sent).toEqual([])
        expect(await listedNames()).not.toContain(name)
    })

    it('never runs where the browser refuses storage, since it could not run only once', async () => {
        const name = freshV4Name('run-no-storage')
        await buildV4Database(name)
        const refusing = {
            getItem: () => {
                throw new DOMException('refused', 'SecurityError')
            },
            setItem: () => {
                throw new DOMException('refused', 'SecurityError')
            },
        }
        const options = runOptions(name, {storage: refusing})
        expect(await runStorageSurveyOnce(options)).toBe('no-storage')
        expect(await runStorageSurveyOnce({...options, storage: null})).toBe('no-storage')
        expect(options.sent).toEqual([])
    })
})
