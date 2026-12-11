// The generator of test/storageFuzz.test.ts: from a seed, a v4 library (songs, folders, themes)
// shaped as past builds stored them, with the odd shapes a player's library can hold, and the
// helpers that write it into a v4 database and read it back. The test file's header says what it
// covers and what it could not make.
//
// Every song starts from a real song of one stored format (`Template`), then goes through
// mutations, each with a probability, alone and combined. Each song keeps a `trace`: its template
// and the mutations it went through, which a failure prints.
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {RECEIPT_VECTOR} from '@specy/song-format/receiptVector'
import {APP_NAME} from './imports'
import {gamesMeta} from '$lib/games/registry'
import {buildComposedSong, buildRecordedSong} from './builders'
import {readFixture} from './golden'
import {otherGameStorageId, UNKNOWN_APP_NAME, type V4Database, type V4Record} from './storageV4Fixture'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const TEST_SONGS_DIR = path.join(HERE, '..', 'test-songs')
const FIXTURES_DIR = path.join(HERE, 'fixtures')

export const KNOWN_GAMES = Object.values(gamesMeta).map(meta => meta.gameJson.storageId)
export const OTHER_GAME = otherGameStorageId()

type AnyRecord = Record<string, any>

// --- Seeded randomness ---------------------------------------------------------------------------

/** mulberry32, as test/storageDifferential.test.ts: the same seed gives the same choices. */
export function seeded(seed: number) {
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

export type Random = ReturnType<typeof seeded>

// --- The songs every library starts from ---------------------------------------------------------

/** A real song of one stored format: what it is (`kind`) and the song as a build stored it, without `_id`. */
export type Template = {kind: string, song: AnyRecord}

function withoutKey(record: V4Record): AnyRecord {
    const {_id, ...song} = structuredClone(record)
    return song
}

/** As storageV4Fixture.ts: an exported 2022 file is what that build stored plus its toOldFormat() extras. */
function withoutExportExtras(song: AnyRecord): AnyRecord {
    const {isComposed, pitchLevel, songNotes, bitsPerPage, isEncrypted, ...stored} = song
    return stored
}

function testSongFile(file: string): AnyRecord {
    const parsed = JSON.parse(fs.readFileSync(path.join(TEST_SONGS_DIR, file), 'utf8'))
    return Array.isArray(parsed) ? parsed[0] : parsed
}

/** The serialize() output of another game's committed fixture, as that game's build stored it. */
function otherGameFixture(game: string, name: string): AnyRecord | null {
    const file = path.join(FIXTURES_DIR, game, `${name}.json`)
    if (!fs.existsSync(file)) return null
    const serialized = JSON.parse(fs.readFileSync(file, 'utf8')).serialized
    if (typeof serialized !== 'object' || serialized === null) return null
    if (typeof serialized.data === 'object' && serialized.data !== null) serialized.data.appName = game
    return serialized
}

/**
 * Every stored format the generator starts from. `fixture` is test/storageV4Fixture.ts's database
 * (built once by the test file): its songs are the ones that fixture takes from test/fixtures and
 * test-songs/, each in the shape a build stored it.
 */
export function templates(fixture: V4Database): Template[] {
    const {versions, special} = fixture
    const list: Template[] = [
        {kind: 'composed v1 (no version; id, type, folderId written back)', song: withoutKey(versions.composedV1)},
        {kind: 'composed v2 (hex layer columns)', song: withoutKey(versions.composedV2)},
        {kind: 'composed v3 (columns)', song: withoutKey(versions.composedV3)},
        {kind: 'composed v4 (tracks, Note Ids)', song: withoutKey(versions.composedV4)},
        {kind: 'composed v5 (tracks, Note Numbers)', song: withoutKey(versions.composedV5)},
        {kind: 'recorded v1 (the legacy song: no id, type, folderId)', song: withoutKey(versions.recordedV1)},
        {kind: 'recorded v2 (notes)', song: withoutKey(versions.recordedV2)},
        {kind: 'recorded v3 (tracks, Note Ids)', song: withoutKey(versions.recordedV3)},
        {kind: 'recorded v4 (tracks, Note Numbers)', song: withoutKey(versions.recordedV4)},
        {kind: 'vsrg v1', song: withoutKey(versions.vsrgV1)},
        {kind: 'vsrg v2', song: withoutKey(versions.vsrgV2)},
        {kind: 'vsrg v3', song: withoutKey(versions.vsrgV3)},
        {kind: 'oldest format (songNotes + composedSong, no data)', song: withoutKey(versions.oldFormat)},
        {kind: 'composed v3 saved as v5 by zangodb update (leftover columns, instruments)', song: withoutKey(special.leftoverColumns)},
        {kind: 'vsrg v3 chart over another song (audioSongId)', song: withoutKey(special.chartWithAudio)},
        {kind: 'recorded v4 with a library note', song: withoutKey(special.withLibrary)},
        // The oldest recorded format: test-songs/old-format-recorded.json, `songNotes` only, its
        // `isComposed` the string "false", as the first builds stored and exported it.
        {kind: 'oldest format, recorded (songNotes only)', song: testSongFile('old-format-recorded.json')},
        {kind: 'composed v5 as the song class writes it today (builders)', song: buildComposedSong().serialize() as AnyRecord},
        {kind: 'recorded v4 as the song class writes it today (builders)', song: buildRecordedSong().serialize() as AnyRecord},
    ]
    if (OTHER_GAME !== null) {
        const other: [string, string][] = [
            ['composed-song', 'composed v3'], ['composed-song-v4', 'composed v4'], ['composed-song-v5', 'composed v5'],
            ['recorded-song', 'recorded v2'], ['recorded-song-v3', 'recorded v3'], ['recorded-song-v4', 'recorded v4'],
            ['vsrg-song', 'vsrg v1'], ['vsrg-song-v2', 'vsrg v2'], ['vsrg-song-v3', 'vsrg v3'],
        ]
        for (const [file, kind] of other) {
            const song = otherGameFixture(OTHER_GAME, file)
            if (song !== null) list.push({kind: `${kind} of ${OTHER_GAME}`, song})
        }
        // The other game's 2022 songs (composed v1 and recorded v1), as test-songs/ holds them.
        for (const file of fs.readdirSync(TEST_SONGS_DIR).filter(name => name.startsWith('new-format-')).sort()) {
            const song = testSongFile(file)
            if (song.data?.appName !== OTHER_GAME) continue
            list.push({kind: `${song.data.isComposedVersion ? 'composed' : 'recorded'} v1 of ${OTHER_GAME} (test-songs)`, song: withoutExportExtras(song)})
        }
    }
    return list
}

// --- The library ---------------------------------------------------------------------------------

/** A record to insert into a v4 store, with what it went through. `_id` only when it brings its own key. */
export type Generated = {record: AnyRecord, trace: string[]}

export type V4Library = {
    songs: Generated[]
    folders: Generated[]
    themes: Generated[]
}

/** An id in the App's shape (8-4-4-4 hex), from the seed. */
function hexId(random: Random): string {
    const hex = (count: number) => Array.from({length: count}, () => random.int(16).toString(16)).join('')
    return `${hex(8)}-${hex(4)}-${hex(4)}-${hex(4)}`
}

const UNICODE_NAMES = [
    'Ünïcödé sóng', '日本語の歌', '노래', 'песня', 'أغنية', 'שיר', '🎹🎶 song', 'é́', 'zero​width', 'nul\u0000inside',
    'tab\tand\nnewline', '  spaces  ', 'a.b', '$dollar', '__proto__', 'constructor', '\ud83d', 'Ω≈ç√∫',
]

/** Field names of an extra top-level field: plain ones, and names a storage could trip on. */
const EXTRA_FIELDS = [
    'extra', 'a.b', 'nested.path.x', '__proto__', 'constructor', 'toString', '0', '', ' ', 'game', 'order', 'stored',
    'derived', 'fields', 'song', 'ID', 'id ', '_id_', 'été', 'valueOf', 'then',
]

function oddValue(random: Random): unknown {
    return random.pick<() => unknown>([
        () => random.int(1000),
        () => 'text',
        () => '',
        () => undefined,
        () => null,
        () => NaN,
        () => Infinity,
        () => -0,
        () => true,
        () => ({nested: [1, 'two', {three: null}], deeper: {u: undefined}}),
        () => [1, [2, [3]], undefined],
        () => new Date(Date.UTC(2021, random.int(12), 1 + random.int(28))),
        () => 'x'.repeat(random.int(3000)),
    ])()
}

/**
 * Sets an own key, "__proto__" included (a plain assignment would set the prototype). An own
 * `constructor` gets a string: the test's toStrictEqual compares `constructor` by identity, so two
 * equal dates there would read as different types.
 */
function setOwn(target: AnyRecord, key: string, value: unknown) {
    const kept = key === 'constructor' ? 'not a function' : value
    Object.defineProperty(target, key, {value: kept, enumerable: true, writable: true, configurable: true})
}

const NOTE_ARRAY_FIELDS = ['tracks', 'columns', 'notes', 'columnTempos', 'songNotes', 'composedSong'] as const

/** The arrays that hold a song's notes, in its own shape: each note field, and each track's notes or hit objects. */
function noteArrays(song: AnyRecord): unknown[][] {
    const arrays: unknown[][] = []
    for (const field of NOTE_ARRAY_FIELDS) {
        const value = song[field]
        if (!Array.isArray(value)) continue
        if (field === 'tracks') {
            for (const track of value) {
                if (Array.isArray(track?.notes)) arrays.push(track.notes)
                if (Array.isArray(track?.hitObjects)) arrays.push(track.hitObjects)
            }
        } else {
            arrays.push(value)
        }
    }
    return arrays
}

/** Grows (clones of its own elements) or trims one of the song's note arrays, keeping its shape. */
function growOrTrim(random: Random, song: AnyRecord, trace: string[]) {
    const arrays = noteArrays(song)
    if (arrays.length === 0) return
    const array = random.pick(arrays)
    if (random.chance(0.5) && array.length > 0) {
        const add = 1 + random.int(Math.max(1, array.length * 3))
        for (let i = 0; i < add; i++) array.push(structuredClone(array[random.int(array.length)]))
        trace.push(`notes grown by ${add}`)
    } else {
        const keep = random.chance(0.3) ? 0 : random.int(array.length + 1)
        array.splice(keep)
        trace.push(`notes trimmed to ${keep}`)
    }
}

/** What `mutate` may use of the library made so far. */
type Context = {
    random: Random
    rate: number
    songs: Generated[]
    folderIds: unknown[]
    keys: Set<string>
    templates: Template[]
}

/** A key of its own, unique in its store: a string, a Date, an array, a negative or fractional number. */
function ownKey(context: Context): IDBValidKey {
    const {random, keys} = context
    for (;;) {
        const key: IDBValidKey = random.pick<() => IDBValidKey>([
            () => `key-${random.int(10_000)}`,
            () => new Date(Date.UTC(2020 + random.int(5), random.int(12), 1 + random.int(28), random.int(24))),
            () => [random.int(5), `k${random.int(50)}`],
            () => -1 - random.int(10_000),
            () => random.int(1000) + 0.5,
            () => '',
        ])()
        const hash = `${typeof key}:${key instanceof Date ? key.getTime() : JSON.stringify(key)}`
        if (keys.has(hash)) continue
        keys.add(hash)
        return key
    }
}

function mutateSong(context: Context, song: AnyRecord, trace: string[]) {
    const {random, rate, songs, folderIds, templates: pool} = context
    const maybe = (p = 1) => random.chance(rate * p)
    const others = songs.map(each => each.record)

    if (maybe(2)) growOrTrim(random, song, trace)
    if (maybe(0.5)) growOrTrim(random, song, trace)

    if (maybe()) {
        const choice = random.int(7)
        if (choice === 0) song.name = ''
        else if (choice === 1) song.name = 'Long '.repeat(500 + random.int(1500))
        else if (choice === 2) song.name = random.pick(UNICODE_NAMES)
        else if (choice === 3 && others.length > 0) song.name = random.pick(others).name
        else if (choice === 4) delete song.name
        else if (choice === 5) song.name = random.int(100)
        else song.name = undefined
        trace.push(`name ${'name' in song ? JSON.stringify(song.name)?.slice(0, 40) ?? 'undefined' : 'missing'}`)
    }

    if (maybe(1.5)) {
        const choice = random.int(8)
        if (choice === 0) delete song.id
        else if (choice === 1) song.id = null
        else if (choice === 2) song.id = ''
        else if (choice === 3) song.id = random.pick([4242, 0, -1, 1.5])
        else if ((choice === 4 || choice === 5) && others.length > 0) song.id = random.pick(others).id
        else if (choice === 6) song.id = undefined
        else song.id = hexId(random)
        trace.push(`id ${'id' in song ? JSON.stringify(song.id) ?? 'undefined' : 'missing'}`)
    }

    if (maybe()) {
        const choice = random.int(6)
        if (choice === 0) delete song.folderId
        else if (choice === 1) song.folderId = null
        else if (choice === 2 && folderIds.length > 0) song.folderId = random.pick(folderIds)
        else if (choice === 3) song.folderId = 'no-such-folder'
        else if (choice === 4) song.folderId = undefined
        else song.folderId = ''
        trace.push(`folderId ${'folderId' in song ? JSON.stringify(song.folderId) ?? 'undefined' : 'missing'}`)
    }

    if (maybe()) {
        const choice = random.int(5)
        if (choice === 0) delete song.type
        else if (choice === 1) song.type = null
        else if (choice === 2) song.type = ''
        else if (choice === 3) song.type = random.pick(['composed', 'recorded', 'vsrg', 'oldSky'])
        else song.type = 'banana'
        trace.push(`type ${'type' in song ? JSON.stringify(song.type) : 'missing'}`)
    }

    if (maybe()) {
        const choice = random.int(8)
        const data = typeof song.data === 'object' && song.data !== null && !Array.isArray(song.data) ? song.data : null
        if (choice === 0 && data) data.appName = APP_NAME
        else if (choice === 1 && data && OTHER_GAME !== null) data.appName = OTHER_GAME
        else if (choice === 2 && data) data.appName = UNKNOWN_APP_NAME
        else if (choice === 3 && data) delete data.appName
        else if (choice === 4) delete song.data
        else if (choice === 5) song.data = null
        else if (choice === 6) song.data = random.pick(['a string', [], 42])
        else if (data) data.isComposedVersion = random.pick([true, false, undefined, 'true'])
        trace.push(`data ${JSON.stringify(song.data)?.slice(0, 80) ?? 'missing'}`)
    }

    const extras = maybe() ? 1 + random.int(3) : 0
    for (let i = 0; i < extras; i++) {
        const field = random.pick(EXTRA_FIELDS)
        setOwn(song, field, oddValue(random))
        trace.push(`extra field ${JSON.stringify(field)}`)
    }

    if (maybe()) {
        const keys = Object.keys(song).filter(key => key !== 'id')
        const field = random.chance(0.4) || keys.length === 0 ? random.pick(['library', 'reverb', 'columnTempos', 'breakpoints', 'instruments', 'other']) : random.pick(keys)
        song[field] = undefined
        trace.push(`own undefined ${field}`)
    }

    if (maybe(0.5)) {
        song._light = random.pick([true, false, 'yes'])
        trace.push(`stray _light ${JSON.stringify(song._light)}`)
    }

    if (maybe()) {
        // note fields of another format, left beside the song's own (zangodb's update left them)
        const donor = random.pick(pool).song
        const fields = NOTE_ARRAY_FIELDS.filter(field => field in donor && !(field in song))
        if (fields.length > 0) {
            const field = random.pick(fields)
            song[field] = structuredClone(donor[field])
            trace.push(`leftover ${field}`)
        }
    }

    if (maybe()) {
        const field = random.pick(['bpm', 'bpm', 'version', 'pitch', 'reverb', 'difficulty', 'duration', 'keys', 'breakpoints'])
        const value = random.pick<unknown>([0, -1, -0, 1e308, -1e308, NaN, Infinity, -Infinity, 1.5, '120', 999, 2 ** 53 + 1, null])
        song[field] = value
        trace.push(`${field} ${String(value)}`)
    }

    if (maybe(0.7)) {
        // not readable at all: a field of the wrong kind
        const field = random.pick(['data', 'tracks', 'notes', 'columns', 'songNotes', 'instruments', 'breakpoints', 'name'])
        song[field] = random.pick<unknown>(['a string', 42, {}, [[['deep']]], true])
        trace.push(`unreadable ${field}`)
    }

    if (maybe(0.5)) {
        const choice = random.int(4)
        if (choice === 0) song.library = {downloadedFrom: {id: 'downloadedFromSong01', version: 3}, publishedAs: {id: 'publishedAsSong0001'}}
        else if (choice === 1) song.library = {publishedAs: {id: 'not valid'}}
        else if (choice === 2) song.library = 'nonsense'
        else song.library = {publishedAs: {id: 'publishedAsSong0002'}}
        trace.push(`library ${JSON.stringify(song.library)}`)
    }

    if (maybe(0.5) && others.length > 0) {
        song.audioSongId = random.pick(others).id ?? null
        trace.push(`audioSongId ${JSON.stringify(song.audioSongId)}`)
    }

    if (maybe(0.7)) {
        song._id = ownKey(context)
        trace.push(`own key ${song._id instanceof Date ? song._id.toISOString() : JSON.stringify(song._id)}`)
    }
}

/** A Last Editor as a save writes one (ADR 0027): a profile, as it is shown, and the notes it left. */
const EDITOR = {id: 'profile_0123456789', handle: 'bob.the-builder_1', name: 'Bob', notes: RECEIPT_VECTOR.notes}
/** A moment a save could have dated a song with. */
const THEN = 1_765_000_000_000

/**
 * What a song says of who it is by and who edited it (ADR 0027), as a build since writes it and
 * with the odd shapes a hand-edited file or another tool's export could give it: a Last Editor and
 * the two dates, a date alone (a change made while nobody was signed in), a Library Receipt, one
 * inside `publishedAs` too, and each of them malformed. Its choices come from `random`, a stream of
 * its own (generateLibrary): the libraries the seeds made before these fields are the same, with
 * these on top.
 */
function sayWho(random: Random, rate: number, song: AnyRecord, trace: string[]) {
    if (!random.chance(0.1 + rate * 0.5)) return
    const receipt = (): AnyRecord => structuredClone(RECEIPT_VECTOR)
    const choice = random.int(7)
    if (choice === 0) Object.assign(song, {editedBy: {...EDITOR}, createdAt: THEN, updatedAt: THEN + 86_400_000})
    else if (choice === 1) song.updatedAt = THEN + random.int(1000)
    else if (choice === 2) song.library = {receipt: receipt()}
    else if (choice === 3) song.library = {receipt: receipt(), publishedAs: {id: 'publishedAsSong0003', receipt: {...receipt(), song: {id: 'publishedAsSong0003', version: 2, title: 'Mine'}}}}
    else if (choice === 4) Object.assign(song, {editedBy: random.pick<unknown>(['nobody', 42, [], null, {id: 'no'}, {id: EDITOR.id}]), updatedAt: random.pick<unknown>([-1, '5', 1.5, NaN, {}, null])})
    else if (choice === 5) song.library = {receipt: random.pick<unknown>(['nonsense', {}, {...receipt(), signature: 7}, {...receipt(), song: 'gone'}])}
    else Object.assign(song, {createdAt: random.pick<unknown>([0, 2 ** 53 + 1, 'then', undefined]), editedBy: {...EDITOR, name: 7}})
    const said = {editedBy: song.editedBy, createdAt: song.createdAt, updatedAt: song.updatedAt, library: song.library}
    trace.push(`who ${JSON.stringify(said)?.slice(0, 120)}`)
}

function makeFolder(context: Context, index: number): Generated {
    const {random, rate} = context
    const trace: string[] = []
    const folder: AnyRecord = {type: 'folder', id: hexId(random), name: `Folder ${index + 1}`, filterType: random.pick(['date-created', 'alphabetical'])}
    if (index === 0 && random.chance(0.3)) Object.assign(folder, structuredClone(readFixture('folder').named), {id: hexId(random)})
    if (random.chance(rate * 2)) {
        const choice = random.int(6)
        if (choice === 0) delete folder.id
        else if (choice === 1) folder.id = null
        else if (choice === 2) folder.id = ''
        else if (choice === 3 && context.folderIds.length > 0) folder.id = random.pick(context.folderIds)
        else if (choice === 4) folder.id = 7
        else folder.id = undefined
        trace.push(`id ${'id' in folder ? JSON.stringify(folder.id) ?? 'undefined' : 'missing'}`)
    }
    if (random.chance(rate)) {
        const field = random.pick(EXTRA_FIELDS)
        setOwn(folder, field, oddValue(random))
        trace.push(`extra field ${JSON.stringify(field)}`)
    }
    if (random.chance(rate)) {
        folder.name = random.pick(['', ...UNICODE_NAMES, undefined])
        trace.push(`name ${JSON.stringify(folder.name)}`)
    }
    if (random.chance(rate * 0.7)) {
        folder._id = ownKey(context)
        trace.push('own key')
    }
    context.folderIds.push(folder.id)
    return {record: folder, trace}
}

function makeTheme(context: Context, themeTemplate: AnyRecord): Generated {
    const {random, rate} = context
    const trace: string[] = []
    const theme: AnyRecord = structuredClone(themeTemplate)
    theme.id = hexId(random)
    theme.other.name = `Theme ${random.int(1000)}`
    const shape = random.int(10)
    if (shape === 0) {
        // before 37d5e968 (2022-08-25): the id only under `other.id`, no `type`
        const id = theme.id
        delete theme.id
        delete theme.type
        theme.other.id = id
        trace.push('legacy shape (id under other.id)')
    } else if (shape === 1) {
        delete theme.other
        trace.push('no other')
    } else if (shape === 2) {
        delete theme.other
        delete theme.id
        trace.push('no other, no id')
    } else if (shape === 3) {
        const id = theme.id
        theme.id = random.pick([null, ''])
        theme.other.id = id
        trace.push(`id ${JSON.stringify(theme.id)}, other.id`)
    }
    if (random.chance(rate)) {
        setOwn(theme, random.pick(EXTRA_FIELDS), oddValue(random))
        trace.push('extra field')
    }
    if (random.chance(rate * 0.7)) {
        theme._id = ownKey(context)
        trace.push('own key')
    }
    return {record: theme, trace}
}

/** The v4 library of `seed`: 0 to about 40 songs, 0 to 5 folders, 0 to 3 themes. */
export function generateLibrary(seed: number, pool: Template[]): V4Library {
    const random = seeded(seed)
    // how odd this library is: most mutate a little, some a lot
    const rate = random.pick([0.02, 0.08, 0.15, 0.15, 0.3, 0.5])
    const songCount = random.chance(0.05) ? 0 : random.int(random.chance(0.2) ? 41 : 16)
    const folderCount = random.int(6)
    const themeCount = random.int(4)
    const context: Context = {random, rate, songs: [], folderIds: [], keys: new Set(), templates: pool}
    // sayWho's own stream, so that it takes no choice from the one above
    const who = seeded((seed ^ 0x51ed270b) >>> 0)
    const folders: Generated[] = []
    for (let i = 0; i < folderCount; i++) folders.push(makeFolder(context, i))
    const themeTemplate = readFixture('theme').serialized
    const themes: Generated[] = []
    for (let i = 0; i < themeCount; i++) themes.push(makeTheme(context, themeTemplate))
    for (let i = 0; i < songCount; i++) {
        const template = random.pick(pool)
        const song: AnyRecord = structuredClone(template.song)
        const trace = [template.kind]
        // as SongService.addSong stored it: an id of its own, in a folder or not
        if (!('id' in song) || song.id === null) {
            if (random.chance(0.85)) song.id = hexId(random)
        } else {
            song.id = hexId(random)
        }
        if ('folderId' in song || random.chance(0.5)) song.folderId = folders.length > 0 && random.chance(0.4) ? random.pick(context.folderIds) : null
        song.name = `Song ${i + 1}`
        mutateSong(context, song, trace)
        sayWho(who, rate, song, trace)
        context.songs.push({record: song, trace})
    }
    return {songs: context.songs, folders, themes}
}

/** A short description of a library, for a failure message. */
export function describeLibrary(library: V4Library): string {
    const line = (store: string, list: Generated[]) => list.map((each, index) => `    ${store}[${index}]: ${each.trace.join('; ') || 'plain'}`).join('\n')
    return [line('song', library.songs), line('folder', library.folders), line('theme', library.themes)].filter(Boolean).join('\n')
}
