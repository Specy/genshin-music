// The Dexie library (dexieStorage.ts) against the zangodb one (test/zango/zangoStorage.ts), on the same seeded
// random sequences of operations (plan docs/superpowers/plans/
// 2026-12-09-local-song-storage-implementation.md, task 2.2): songs, folders and themes added, put
// with each option, patched (and refused), removed, cleared, read. After every step, `get` and
// `info` of every id the sequence has used, `allInfo` (ids, order, songs), and every folder's and
// theme's `all()` and `get` must be the same on both, and so must what each operation answered
// (or that it was refused).
//
// WHAT IS LEFT OUT OF THE COMPARISON, on purpose (the plan says each differs):
// - The ids `add` makes: each library makes its own (newId is random). Every id is written as the
//   sequence's own name for it ("song-3") before comparing; an id the sequence chose (a `put` of a
//   song that is not stored) is the same on both.
// - `stored` and `derived`: zangodb keeps neither (it answers "nothing known yet"); Dexie keeps
//   `createdAt`, `writtenAt`, `revision` and `fromV4` (dexieStorage.test.ts checks them).
// - `game` of a song whose `appName` is not a known game: zangodb works it out on every read and
//   can only answer the library's game; Dexie keeps the game the record had (the contract's
//   `gameKeptOnResave`). For a song with a known appName both answer it, and that is compared.
// - Field names zangodb reads as paths (a `.`, a leading `$`, `__proto__`): zangodb refuses them,
//   Dexie stores them. The sequences never use one.
//
// How it runs: zangodb can only open the build's own database (zangoStorage.test.ts), and looks up
// the global `indexedDB` at every call, so each sequence gives it a new factory, which is an empty
// database. The Dexie library gets a new factory of its own too. Set DIFFERENTIAL_SEED to run one
// sequence; a failure names its seed and step.
import {afterEach, describe, expect, it} from 'vite-plus/test'
import {IDBFactory, IDBKeyRange as FakeIDBKeyRange} from 'fake-indexeddb'
import {APP_NAME} from './imports'
import {gamesMeta} from '$lib/games/registry'
import {storageNameOf} from '$lib/music/demoChoice'
import {openDexieLibrary, type DexieLibrary} from '$core/Services/Database/dexieStorage'
import type {Library, SongInfo} from '$core/Services/Database/songStorage'
import {openZangoLibrary} from './zango/zangoStorage'
import {readFixture} from './golden'
import {otherGameStorageId} from './storageV4Fixture'

const NAME = storageNameOf(APP_NAME)
const KNOWN_GAMES = Object.values(gamesMeta).map(meta => meta.gameJson.storageId)
const OTHER_GAME = otherGameStorageId()
const SEQUENCES = 200
const STEPS = 24

type AnyRecord = Record<string, any>

const sharedFactory = globalThis.indexedDB
const opened: DexieLibrary[] = []

afterEach(() => {
    globalThis.indexedDB = sharedFactory
    for (const library of opened.splice(0)) library.close()
})

/** mulberry32: the same seed gives the same sequence. */
function seeded(seed: number) {
    let state = seed >>> 0
    const next = () => {
        state = (state + 0x6d2b79f5) >>> 0
        let t = state
        t = Math.imul(t ^ (t >>> 15), t | 1)
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
    return {
        next,
        int: (below: number) => Math.floor(next() * below),
        chance: (p: number) => next() < p,
        pick: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)],
    }
}

type Random = ReturnType<typeof seeded>

// --- What the sequences write --------------------------------------------------------------------

const SONG_TEMPLATES = ['composed-song-v5', 'composed-song', 'recorded-song-v4', 'vsrg-song-v3'].map(name => readFixture(name).serialized)
const LIBRARIES = [
    {downloadedFrom: {id: 'downloadedFromSong01', version: 3}, publishedAs: {id: 'publishedAsSong0001'}},
    {publishedAs: {id: 'publishedAsSong0002'}},
    {publishedAs: {id: 'not valid'}},
]

/** A whole song with no id, of a random kind, with random light fields. */
function randomSong(random: Random): AnyRecord {
    const song: AnyRecord = structuredClone(random.pick(SONG_TEMPLATES))
    song.id = null
    song.name = `Song ${random.int(1000)}`
    song.folderId = random.pick([null, null, 'folder-a', 'folder-b'])
    const appName = random.int(5)
    if (appName === 1 && OTHER_GAME !== null) song.data.appName = OTHER_GAME
    if (appName === 2) song.data.appName = 'NotAGameOfThisApp'
    if (appName === 3) delete song.data.appName
    const library = random.int(5)
    if (library < LIBRARIES.length) song.library = structuredClone(LIBRARIES[library])
    if (library === 3) song.library = undefined
    if (random.chance(0.3)) song.extra = random.pick([1, 'text', undefined, {nested: [1, 2]}])
    // what zangodb's list reads fill in, in memory (and Dexie's the same way)
    if (random.chance(0.08)) delete song.folderId
    if (random.chance(0.05)) delete song.type
    return song
}

function randomFolder(random: Random): AnyRecord {
    const folder: AnyRecord = {type: 'folder', id: null, name: `Folder ${random.int(1000)}`, filterType: random.pick(['date-created', 'alphabetical'])}
    if (random.chance(0.3)) folder.extra = random.pick([1, undefined, 'text'])
    return folder
}

const THEME = readFixture('theme').serialized

function randomTheme(random: Random): AnyRecord {
    const theme: AnyRecord = structuredClone(THEME)
    theme.id = null
    theme.other.name = `Theme ${random.int(1000)}`
    if (random.chance(0.3)) theme.extra = random.pick([1, undefined, 'text'])
    return theme
}

// --- The two libraries, and the sequence's names for their ids ----------------------------------

type Side = {
    readonly label: string
    readonly library: Library
    /** The sequence's name for each id this side made, and back. */
    readonly toName: Map<string, string>
    readonly toId: Map<string, string>
}

function side(label: string, library: Library): Side {
    return {label, library, toName: new Map(), toId: new Map()}
}

function named(target: Side, id: unknown): unknown {
    return typeof id === 'string' ? target.toName.get(id) ?? id : id
}

function idOf(target: Side, name: unknown): unknown {
    return typeof name === 'string' ? target.toId.get(name) ?? name : name
}

function remember(target: Side, name: string, id: string) {
    target.toName.set(id, name)
    target.toId.set(name, id)
}

/** A value with its id written as the sequence's name for it. */
function withName<T extends AnyRecord | null>(target: Side, value: T): T {
    if (value === null) return value
    return {...value, id: named(target, value.id)}
}

function gameOf(info: SongInfo, name: unknown, names: Names): string {
    if (names.gameNotCompared.has(name)) return '(kept by Dexie through a patch)'
    const appName = (info.song.data as {appName?: unknown} | undefined)?.appName
    // see the header: only a known appName gives both libraries the same answer
    if (typeof appName === 'string' && KNOWN_GAMES.includes(appName)) return info.game
    expect(typeof info.game).toBe('string')
    return '(kept by Dexie only)'
}

type Outcome = {value: unknown} | {refused: true}

async function outcomeOf(call: () => Promise<unknown>): Promise<Outcome> {
    try {
        return {value: await call()}
    } catch {
        return {refused: true}
    }
}

type Names = {
    songs: Set<unknown>
    folders: Set<unknown>
    themes: Set<unknown>
    /**
     * Songs whose appName a patch changed: a patch keeps the record's `game` in Dexie (plan task
     * 2.2), where zangodb reads it again from the appName. Until the song is written whole again.
     */
    gameNotCompared: Set<unknown>
}

/** Everything that is compared after a step, read from one side. */
async function view(target: Side, names: Names) {
    const {library} = target
    const listed = (await library.songs.allInfo()).map(info => ({
        song: withName(target, info.song as AnyRecord),
        game: gameOf(info, named(target, info.song.id), names),
    }))
    const songs: unknown[] = []
    for (const name of names.songs) {
        const id = idOf(target, name) as string
        const got = await outcomeOf(() => library.songs.get(id))
        const info = await library.songs.info(id)
        songs.push({
            name,
            got: 'value' in got ? withName(target, got.value as AnyRecord | null) : got,
            info: info === null ? null : {song: withName(target, info.song as AnyRecord), game: gameOf(info, name, names)},
        })
    }
    const values = async (store: 'folders' | 'themes') => {
        const all = (await library[store].all()).map(value => withName(target, value as AnyRecord))
        const each: unknown[] = []
        for (const name of names[store]) each.push(withName(target, await library[store].get(idOf(target, name) as string) as AnyRecord | null))
        return {all, each}
    }
    return {listed, songs, folders: await values('folders'), themes: await values('themes')}
}

// --- The operations ------------------------------------------------------------------------------

type Step = {
    label: string
    run: (target: Side) => Promise<unknown>
    /** The songs it writes whole or removes: their game is compared again afterwards. */
    written?: unknown[] | 'all'
}

function pickName(random: Random, names: Set<unknown>, fresh: string): unknown {
    const known = [...names]
    const roll = random.int(10)
    if (roll === 0) return random.pick([null, undefined, ''])
    if (roll === 1 || known.length === 0) return fresh
    return random.pick(known)
}

/** The next operation of a sequence, the same for both sides; it remembers the names it uses. */
function nextStep(random: Random, names: Names, count: number): Step {
    const roll = random.int(100)
    // --- songs
    if (roll < 18) {
        const song = randomSong(random)
        const name = `song-${count}`
        names.songs.add(name)
        return {
            label: `add ${name}`,
            run: async target => {
                const id = await target.library.songs.add(structuredClone(song) as any)
                remember(target, name, id)
                return name
            },
            written: [name],
        }
    }
    if (roll < 40) {
        const name = pickName(random, names.songs, `put-${count}`)
        if (typeof name === 'string' && name !== '') names.songs.add(name)
        const song = randomSong(random)
        const options = random.pick([undefined, {}, {keepLibrary: true}, {onlyIfStored: true}, {keepLibrary: true, onlyIfStored: true}])
        return {
            label: `put ${String(name)} ${JSON.stringify(options)}`,
            written: [name],
            run: target => target.library.songs.put({...structuredClone(song), id: idOf(target, name)} as any, options),
        }
    }
    if (roll < 58) {
        const name = pickName(random, names.songs, `missing-${count}`)
        const kind = random.int(10)
        const newName = `Patched ${count}`
        const failure = new Error('change failed')
        const change = (light: AnyRecord): any => {
            switch (kind) {
                case 0: return undefined
                case 1: return {...light, name: newName, folderId: 'folder-a'}
                case 2: {
                    const {library: _, extra: __, ...rest} = light
                    return rest
                }
                case 3: return {...light, more: undefined, name: newName}
                case 4: throw failure
                case 5: return {...light, tracks: []}
                case 6: return {...light, id: 'another-id'}
                case 7: return Promise.resolve({...light, name: newName})
                case 8: return {...light, data: {...light.data, appName: OTHER_GAME ?? 'x'}}
                default: return {...light, name: newName}
            }
        }
        return {
            label: `patch ${String(name)} (${kind})`,
            run: async target => {
                try {
                    const patched = await target.library.songs.patch(idOf(target, name) as string, change as any)
                    if (kind === 8 && patched) names.gameNotCompared.add(name)
                    return patched
                } catch (error) {
                    // the change's own error is the answer, on both
                    if (kind === 4) return {changeError: error === failure}
                    throw error
                }
            },
        }
    }
    if (roll < 62) {
        // a light song written back as a whole one: refused by both, nothing written
        const name = pickName(random, names.songs, `missing-${count}`)
        return {
            label: `put the light song ${String(name)}`,
            run: async target => {
                const info = await target.library.songs.info(idOf(target, name) as string)
                if (info === null) return 'not stored'
                return target.library.songs.put({...info.song, name: 'Light'} as any)
            },
        }
    }
    if (roll < 70) {
        const name = pickName(random, names.songs, `missing-${count}`)
        const options = random.pick([undefined, {fromCopyToo: true}])
        return {label: `remove ${String(name)}`, written: [name], run: target => target.library.songs.remove(idOf(target, name) as string, options)}
    }
    if (roll < 72) {
        const options = random.pick([undefined, {copyToo: true}])
        return {label: 'clear the songs', written: 'all', run: target => target.library.songs.clear(options)}
    }
    if (roll < 74) {
        return {
            label: 'each',
            run: async target => {
                const visited: unknown[] = []
                const answer = await target.library.songs.each(song => {
                    visited.push(withName(target, song as AnyRecord))
                })
                return {answer, visited}
            },
        }
    }
    // --- folders and themes
    const store = random.chance(0.5) ? 'folders' : 'themes'
    const make = store === 'folders' ? randomFolder : randomTheme
    const which = random.int(100)
    if (which < 30) {
        const value = make(random)
        const name = `${store}-${count}`
        names[store].add(name)
        return {
            label: `add ${name}`,
            run: async target => {
                const id = await target.library[store].add(structuredClone(value) as any)
                remember(target, name, id)
                return name
            },
        }
    }
    if (which < 70) {
        const name = pickName(random, names[store], `${store}-put-${count}`)
        if (typeof name === 'string' && name !== '') names[store].add(name)
        const value = make(random)
        const keep = random.chance(0.5)
        return {
            label: `put ${String(name)}${keep ? ' (a rename)' : ''}`,
            run: async target => {
                const id = idOf(target, name)
                const stored = keep && typeof id === 'string' ? await target.library[store].get(id) : null
                const next = stored === null ? {...value, id} : store === 'folders'
                    ? {...stored, name: value.name}
                    : {...stored, other: {...(stored as AnyRecord).other, name: value.other.name}}
                return target.library[store].put(next as any)
            },
        }
    }
    if (which < 92) {
        const name = pickName(random, names[store], `${store}-missing-${count}`)
        const options = random.pick([undefined, {fromCopyToo: true}])
        return {label: `remove ${String(name)}`, run: target => target.library[store].remove(idOf(target, name) as string, options)}
    }
    const options = random.pick([undefined, {copyToo: true}])
    return {label: `clear the ${store}`, run: target => target.library[store].clear(options)}
}

// =================================================================================================

async function runSequence(seed: number) {
    const zangoFactory = new IDBFactory()
    globalThis.indexedDB = zangoFactory
    const zango = side('zangodb', openZangoLibrary(NAME, {game: APP_NAME, knownGames: KNOWN_GAMES}))
    const dexieLibrary = openDexieLibrary(NAME, {
        game: APP_NAME,
        knownGames: KNOWN_GAMES,
        indexedDB: new IDBFactory(),
        IDBKeyRange: FakeIDBKeyRange as unknown as typeof IDBKeyRange,
        waitForOtherTabs: async () => {},
    })
    opened.push(dexieLibrary)
    const dexie = side('dexie', dexieLibrary)
    const random = seeded(seed)
    const names: Names = {songs: new Set(), folders: new Set(), themes: new Set(), gameNotCompared: new Set()}
    const done: string[] = []
    for (let count = 0; count < STEPS; count++) {
        const step = nextStep(random, names, count)
        done.push(step.label)
        try {
            const [fromZango, fromDexie] = [await outcomeOf(() => step.run(zango)), await outcomeOf(() => step.run(dexie))]
            if (step.written === 'all') names.gameNotCompared.clear()
            for (const name of step.written === 'all' ? [] : step.written ?? []) names.gameNotCompared.delete(name)
            expect(fromDexie, 'what the step answered').toStrictEqual(fromZango)
            expect(await view(dexie, names)).toStrictEqual(await view(zango, names))
        } catch (error) {
            const steps = done.map((label, index) => `  ${index}: ${label}`).join('\n')
            throw new Error(`The two libraries differ: seed ${seed} (DIFFERENTIAL_SEED=${seed}), step ${count}\n${steps}\n${(error as Error).message}`, {cause: error})
        }
    }
    globalThis.indexedDB = sharedFactory
    dexieLibrary.close()
}

describe('the Dexie library and the zangodb library, on the same random sequences', () => {
    const only = Number(process.env.DIFFERENTIAL_SEED)
    const seeds = Number.isInteger(only) && only > 0 ? [only] : Array.from({length: SEQUENCES}, (_, index) => index + 1)

    it(`answer and hold the same after every step of ${seeds.length} sequence(s) of ${STEPS} steps`, async () => {
        for (const seed of seeds) await runSequence(seed)
    }, 120_000)
})
