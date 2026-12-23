// A read-only survey of the library on this device, sent once as anonymous counts (plan:
// docs/superpowers/plans/2026-12-09-local-song-storage-implementation.md, task 1.9). The move of
// phase 2 cannot be undone, and its design rests on what real libraries hold: id-less songs, shared
// ids, keys that are not numbers, unreadable formats, songs whose game is not stamped, their sizes.
// This measures those on real devices before the move ships.
//
// - It never writes to the database: it reads the stores raw (./Database/rawReader.ts), because
//   the services' reads run the id migration, which writes (F17).
// - It sends counts and size bands and nothing else: no name, id, folder or note of a song.
// - It runs once per device, in idle time some seconds after start, one song per step, and gives
//   up quietly on any error. A run that fails is tried again at a later start, up to
//   SURVEY_TRIES_MAX starts in all, so a library that always fails cannot rerun forever.
// - It sends through `emit()`, so it follows the person's telemetry answer as every Usage Event
//   does: the Collector takes events from everyone who has not turned the usage counts off (they
//   carry the visit, not the person) and the device ID only goes with consent (ADR-0022,
//   $lib/telemetry/consent.svelte.ts). It needs nothing more than that. With the counts off, or in a
//   build with no Collector, there is nowhere to send it to: then it does not run, and waits for a
//   start that has one.
//
// It lives outside ./Database because it reads songs with `parseSong`, which knows the game.
import {APP_NAME} from "$core/legacyConfig"
import {storageNameOf} from "$lib/music/demoChoice"
//tier-1 registry: JSON metadata for every game, DOM-free (see its header)
import {gamesMeta} from "$lib/games/registry"
import {emit, eventWord, type EventExtra, type EventName} from "$lib/telemetry"
import {COLLECTOR_ORIGIN} from "$lib/telemetry/config"
import {usageCounts} from "$lib/telemetry/usageCounts.svelte"
import {ComposedSong} from "../Songs/ComposedSong.svelte"
import {RecordedSong} from "../Songs/RecordedSong"
import {VsrgSong} from "../Songs/VsrgSong.svelte"
import {join, NOTE_FIELDS, type NoteField, split, type WholeSong} from "./Database/songRecords"
import {openRawReader, type RawReaderOptions} from "./Database/rawReader"
import {songService} from "./SongService"

/** What the survey counts in one library. Sizes are JSON lengths: `JSON.stringify` of the record without `_id`, in characters. */
export type StorageSurveyCounts = {
    songs: number
    folders: number
    themes: number
    /** every song together */
    totalSize: number
    /** the largest song, 0 with none */
    largestSize: number
    /** `id` missing, undefined or null (what today's id migration gives an id to) */
    idMissing: number
    /** `id` present but not a non-empty string: a number, '', an object... */
    idInvalid: number
    /** distinct non-empty string ids that more than one song carries */
    idsShared: number
    /** the songs that carry one of those ids */
    songsWithSharedId: number
    /** records whose `_id` (the v4 store's key) is not a number, per store */
    oddKeys: {songs: number, folders: number, themes: number}
    /** songs that `join(split(song))` does not give back unchanged (`_id` and `_light` left out, as the move drops them) */
    splitUnequal: number
    /** songs with an own `_light` key */
    light: number
    /** songs `parse` throws on */
    unreadable: number
    /** songs holding a note field their own format does not read (see leftoverNoteFields) */
    leftover: number
    /** songs not in the oldest format whose `data.appName` is missing, undefined or null */
    appNameMissing: number
    /** songs whose `data.appName` is there but is no known game */
    appNameUnknown: number
    /** songs whose `data.appName` is a known game other than this library's */
    appNameOther: number
}

export type SurveyContext = {
    /** the game of the library, as songs name it in `data.appName` */
    game: string
    /** every game a song's `data.appName` may name */
    knownGames: readonly string[]
    /** reads a song as the App does; throws when it cannot. Given a copy (R5). */
    parse: (song: unknown) => unknown
}

export type SurveyOptions = RawReaderOptions & {
    /** Waited on before each step, so that the page keeps running between them. */
    pause?: () => Promise<void>
    /** Told how long each step took, in ms: a song's checks, and a song's parse, are one step each. */
    onStep?: (ms: number) => void
}

const pauseByDefault = () => new Promise<void>(resolve => setTimeout(resolve, 0))

function now(): number {
    return typeof performance === "undefined" ? Date.now() : performance.now()
}

function isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null
}

function hasOwn(value: Record<string, unknown>, key: string): boolean {
    return Object.prototype.hasOwnProperty.call(value, key)
}

/**
 * Surveys the database `name`, reading only. Answers undefined when there is no such database or it
 * has no `songs` store, and rejects on any failure to read; the connection is closed either way.
 * Each song is read in its own step, and parsed in another.
 */
export async function surveyDatabase(name: string, context: SurveyContext, options: SurveyOptions = {}): Promise<StorageSurveyCounts | undefined> {
    const pause = options.pause ?? pauseByDefault
    const step = <T>(work: () => T): T => {
        const start = now()
        try {
            return work()
        } finally {
            options.onStep?.(now() - start)
        }
    }
    const reader = await openRawReader(name, options)
    if (reader === undefined) return undefined
    try {
        if (!reader.has("songs")) return undefined
        const counts: StorageSurveyCounts = {
            songs: 0, folders: 0, themes: 0, totalSize: 0, largestSize: 0,
            idMissing: 0, idInvalid: 0, idsShared: 0, songsWithSharedId: 0,
            oddKeys: {songs: 0, folders: 0, themes: 0},
            splitUnequal: 0, light: 0, unreadable: 0, leftover: 0,
            appNameMissing: 0, appNameUnknown: 0, appNameOther: 0,
        }
        for (const store of ["folders", "themes"] as const) {
            if (!reader.has(store)) continue
            const keys = await reader.keys(store)
            counts[store] = keys.length
            counts.oddKeys[store] = keys.filter(key => typeof key !== "number").length
        }
        const known = new Set(context.knownGames)
        const songsById = new Map<string, number>()
        const keys = await reader.keys("songs")
        for (const key of keys) {
            await pause()
            const record = await reader.get("songs", key)
            // removed since the keys were read
            if (record === undefined) continue
            const song = step(() => {
                counts.songs++
                if (typeof key !== "number") counts.oddKeys.songs++
                const fields = isObject(record) ? record : {}
                const {_id, ...song} = fields
                const size = JSON.stringify(song)?.length ?? 0
                counts.totalSize += size
                counts.largestSize = Math.max(counts.largestSize, size)

                const id = song.id
                if (id === undefined || id === null) counts.idMissing++
                else if (typeof id !== "string" || id === "") counts.idInvalid++
                else songsById.set(id, (songsById.get(id) ?? 0) + 1)

                if (hasOwn(song, "_light")) counts.light++
                if (!joinsBackEqual(song)) counts.splitUnequal++
                if (leftoverNoteFields(song).length > 0) counts.leftover++

                const appName = appNameOf(song)
                if (appName.kind === "missing") counts.appNameMissing++
                else if (appName.kind === "named") {
                    if (!known.has(appName.name as string)) counts.appNameUnknown++
                    else if (appName.name !== context.game) counts.appNameOther++
                }
                return song
            })
            await pause()
            step(() => {
                try {
                    context.parse(isObject(record) ? {...song} : record)
                } catch {
                    counts.unreadable++
                }
            })
        }
        for (const carriers of songsById.values()) {
            if (carriers < 2) continue
            counts.idsShared++
            counts.songsWithSharedId += carriers
        }
        return counts
    } finally {
        reader.close()
    }
}

/**
 * Whether `join(split(song))` gives the song back: the same own keys, each with the very value it
 * had (split and join copy nothing deeply, so a value that changed would be a different object).
 * `_light` is left out first: split refuses it, and the move drops it before splitting.
 */
function joinsBackEqual(song: Record<string, unknown>): boolean {
    const {_light, ...whole} = song
    let back: Record<string, unknown>
    try {
        const parts = split(whole as unknown as WholeSong & {id: string})
        back = join(parts.song, parts.fields) as unknown as Record<string, unknown>
    } catch {
        return false
    }
    const keys = Object.keys(whole)
    if (Object.keys(back).length !== keys.length) return false
    return keys.every(key => hasOwn(back, key) && Object.is(back[key], whole[key]))
}

/**
 * A song's `data.appName`, as the `game` stamp's rule reads it. The oldest format (`songNotes` and
 * no `data`) is left out: it is Sky's by definition and never reads the stamp.
 */
function appNameOf(song: Record<string, unknown>): {kind: "oldest"} | {kind: "missing"} | {kind: "named", name: unknown} {
    if (song.data === undefined && song.songNotes !== undefined) return {kind: "oldest"}
    const appName = isObject(song.data) ? song.data.appName : undefined
    return appName === undefined || appName === null ? {kind: "missing"} : {kind: "named", name: appName}
}

/**
 * The note fields a song's own format reads, by the song classes' own knowledge of which versions
 * are per-track (`isNewFormat`), or null when this build cannot tell what the song is: getSongType's
 * rules, read without writing on the song.
 * - the oldest format (`songNotes`, no `data`): `songNotes` and `composedSong`;
 * - composed: v4 and v5 read `tracks` and `columnTempos`; v1 to v3 (no version is v1) read `columns`;
 * - recorded: v3 and v4 read `tracks`; v1 and v2 read `notes`;
 * - VSRG, every version: `tracks`.
 * A version newer than the class reads, and a song with no notes where its kind keeps them, is null.
 */
export function noteFieldsOfFormat(song: Record<string, unknown>): readonly NoteField[] | null {
    const data = song.data
    if (data === undefined) return song.songNotes !== undefined ? ["songNotes", "composedSong"] : null
    if (!isObject(data)) return null
    const version = song.version
    const readable = (latest: number) => typeof version !== "number" || version <= latest
    if (song.type === "vsrg") return readable(VsrgSong.LATEST_VERSION) ? ["tracks"] : null
    const versioned = song as {version?: number}
    if (song.type === "composed" || data.isComposedVersion === true) {
        if (!Array.isArray(song.columns) && !Array.isArray(song.tracks)) return null
        if (!readable(ComposedSong.LATEST_VERSION)) return null
        return ComposedSong.isNewFormat(versioned) ? ["tracks", "columnTempos"] : ["columns"]
    }
    if (song.type === "recorded" || data.isComposedVersion === false) {
        if (!Array.isArray(song.notes) && !Array.isArray(song.tracks)) return null
        if (!readable(RecordedSong.LATEST_VERSION)) return null
        return RecordedSong.isNewFormat(versioned) ? ["tracks"] : ["notes"]
    }
    return null
}

/**
 * The note fields (NOTE_FIELDS) a song holds as own keys although its own format does not read
 * them: what an older format left behind when the song was saved over in a newer one. None for a
 * song whose format this build cannot tell (noteFieldsOfFormat), which counts as unreadable instead.
 */
export function leftoverNoteFields(song: Record<string, unknown>): NoteField[] {
    const own = noteFieldsOfFormat(song)
    if (own === null) return []
    return NOTE_FIELDS.filter(field => hasOwn(song, field) && !own.includes(field))
}

// ─── Bands ──────────────────────────────────────────────────────────────────────────────────
// Each detail is a word the Collector keeps (EVENT_WORD_PATTERN: it starts with a letter), so no
// band is named by its digits alone. Each band holds the numbers up to its bound.

/** How many songs, folders or themes: none, then 1–10, 11–50, 51–100, 101–250, 251–500, over 500. */
export const COUNT_BANDS = [
    [0, "none"], [10, "upto10"], [50, "upto50"], [100, "upto100"], [250, "upto250"], [500, "upto500"],
] as const
export const COUNT_BAND_OVER = "over500"

/** How many odd records, where what matters is whether there are any: none, one, a few (2–9), many (10 or more). */
export const ODD_BANDS = [[0, "none"], [1, "one"], [9, "few"]] as const
export const ODD_BAND_OVER = "many"

/** A size in JSON characters, by steps of 1, 3, 10: none (0), up to 1,000, 3,000, 10,000 ... 100,000,000, then over. */
export const SIZE_BANDS = [
    [0, "none"], [1e3, "upto1k"], [3e3, "upto3k"], [1e4, "upto10k"], [3e4, "upto30k"], [1e5, "upto100k"],
    [3e5, "upto300k"], [1e6, "upto1m"], [3e6, "upto3m"], [1e7, "upto10m"], [3e7, "upto30m"], [1e8, "upto100m"],
] as const
export const SIZE_BAND_OVER = "over100m"

function band(bands: readonly (readonly [number, string])[], over: string, value: number): string {
    for (const [bound, word] of bands) if (value <= bound) return word
    return over
}

export const countBand = (count: number) => band(COUNT_BANDS, COUNT_BAND_OVER, count)
export const oddBand = (count: number) => band(ODD_BANDS, ODD_BAND_OVER, count)
export const sizeBand = (size: number) => band(SIZE_BANDS, SIZE_BAND_OVER, size)

/** Every word a survey event's detail can be, but a failure's error name. */
export const SURVEY_BAND_WORDS: readonly string[] = [
    ...COUNT_BANDS.map(([, word]) => word), COUNT_BAND_OVER,
    ...ODD_BANDS.map(([, word]) => word), ODD_BAND_OVER,
    ...SIZE_BANDS.map(([, word]) => word), SIZE_BAND_OVER,
]

export type SurveyEvent = {name: EventName, extra: EventExtra}

/** What the survey took, in whole ms: its steps together, the longest one, and start to end with the waits. */
export type SurveyCost = {workMs: number, longestStepMs: number, elapsedMs: number}

/** The events of one survey, as the catalogue documents them (telemetry/catalog/app.ts). */
export function surveyEvents(counts: StorageSurveyCounts, cost?: SurveyCost): SurveyEvent[] {
    const odd = (name: EventName, value: number, more: EventExtra = {}): SurveyEvent =>
        ({name, extra: {detail: oddBand(value), value, ...more}})
    const oddKeys = counts.oddKeys
    const events: SurveyEvent[] = [
        {name: "app.storage.survey.songs", extra: {detail: countBand(counts.songs), value: counts.songs}},
        {name: "app.storage.survey.folders", extra: {detail: countBand(counts.folders), value: counts.folders}},
        {name: "app.storage.survey.themes", extra: {detail: countBand(counts.themes), value: counts.themes}},
        {name: "app.storage.survey.size", extra: {detail: sizeBand(counts.totalSize)}},
        {name: "app.storage.survey.largest", extra: {detail: sizeBand(counts.largestSize)}},
        odd("app.storage.survey.id.missing", counts.idMissing),
        odd("app.storage.survey.id.invalid", counts.idInvalid),
        odd("app.storage.survey.id.shared", counts.idsShared, {value2: counts.songsWithSharedId}),
        {
            name: "app.storage.survey.key.odd",
            extra: {
                detail: oddBand(oddKeys.songs + oddKeys.folders + oddKeys.themes),
                value: oddKeys.songs,
                value2: oddKeys.folders,
                value3: oddKeys.themes,
            },
        },
        odd("app.storage.survey.split.unequal", counts.splitUnequal),
        odd("app.storage.survey.light", counts.light),
        odd("app.storage.survey.unreadable", counts.unreadable),
        odd("app.storage.survey.leftover", counts.leftover),
        odd("app.storage.survey.appname.missing", counts.appNameMissing),
        odd("app.storage.survey.appname.unknown", counts.appNameUnknown),
        odd("app.storage.survey.appname.other", counts.appNameOther),
    ]
    if (cost !== undefined) {
        events.push({
            name: "app.storage.survey.took",
            extra: {value: cost.workMs, value2: cost.longestStepMs, value3: cost.elapsedMs},
        })
    }
    return events
}

// ─── Once on this device ────────────────────────────────────────────────────────────────────

/** Starts that may try the survey before it is given up. */
export const SURVEY_TRIES_MAX = 3

/** The flag that stops a second run, under the surveyed database's name, so that each library has its own. */
export function surveyFlagKey(databaseName: string): string {
    return `${databaseName}_storage_survey`
}

type SurveyFlag = {state: "done"} | {state: "tried", tries: number}

function readFlag(raw: string | null): SurveyFlag | null {
    if (raw === null) return null
    try {
        const flag: unknown = JSON.parse(raw)
        if (isObject(flag) && flag.state === "done") return {state: "done"}
        if (isObject(flag) && flag.state === "tried" && typeof flag.tries === "number") return {state: "tried", tries: flag.tries}
    } catch {
        // an unreadable flag is a run that left it so: counted as one try
    }
    return {state: "tried", tries: 1}
}

export type SurveyStorage = Pick<Storage, "getItem" | "setItem">

export type RunSurveyOptions = SurveyOptions & {
    databaseName: string
    context: SurveyContext
    /** Where the flag is kept; null when the browser refuses storage, and then it never runs. */
    storage: SurveyStorage | null
    /** Whether there is a Collector to send to now, and the usage counts are on. */
    canSend: () => boolean
    send: (name: EventName, extra: EventExtra) => void
}

export type SurveyOutcome =
/** surveyed and sent; the flag says done */
    | "done"
    /** done before, or given up after SURVEY_TRIES_MAX tries; nothing was read */
    | "ran-before"
    /** no Collector to send to: nothing was read, and the flag is untouched */
    | "off"
    /** no storage for the flag: never run, since it could not be run only once */
    | "no-storage"
    /** no such database, or no songs store; counted as a try */
    | "missing"
    /** reading failed; counted as a try, and sent as `app.storage.survey.failed` */
    | "failed"
    /** stopped from outside (SurveyStopped from `pause`); counted as a try */
    | "stopped"

/** Thrown by a `pause` to stop the survey where it is: the page that ran it is going. */
export class SurveyStopped extends Error {
    constructor() {
        super("The storage survey was stopped")
        this.name = "SurveyStopped"
    }
}

/** Whether the survey still has to run, by the flag alone; false when storage refuses to answer. */
export function surveyDue(storage: SurveyStorage | null, databaseName: string): boolean {
    if (storage === null) return false
    try {
        const flag = readFlag(storage.getItem(surveyFlagKey(databaseName)))
        return flag === null || (flag.state === "tried" && flag.tries < SURVEY_TRIES_MAX)
    } catch {
        return false
    }
}

/**
 * Runs the survey unless its flag says it has run, and sends its events. The try is counted in the
 * flag before anything is read, so that a run the page never finishes (closed, or killed by the
 * library itself) still counts. Never throws.
 */
export async function runStorageSurveyOnce(options: RunSurveyOptions): Promise<SurveyOutcome> {
    const {storage, databaseName} = options
    const key = surveyFlagKey(databaseName)
    if (storage === null) return "no-storage"
    let flag: SurveyFlag | null
    try {
        flag = readFlag(storage.getItem(key))
    } catch {
        return "no-storage"
    }
    if (flag?.state === "done" || (flag?.state === "tried" && flag.tries >= SURVEY_TRIES_MAX)) return "ran-before"
    try {
        if (!options.canSend()) return "off"
    } catch {
        return "off"
    }
    const tries = (flag?.state === "tried" ? flag.tries : 0) + 1
    try {
        storage.setItem(key, JSON.stringify({state: "tried", tries} satisfies SurveyFlag))
    } catch {
        return "no-storage"
    }
    const started = now()
    let workMs = 0
    let longestStepMs = 0
    try {
        const counts = await surveyDatabase(databaseName, options.context, {
            ...options,
            onStep: ms => {
                workMs += ms
                longestStepMs = Math.max(longestStepMs, ms)
                options.onStep?.(ms)
            },
        })
        if (counts === undefined) return "missing"
        const cost = {workMs: Math.round(workMs), longestStepMs: Math.round(longestStepMs), elapsedMs: Math.round(now() - started)}
        for (const event of surveyEvents(counts, cost)) options.send(event.name, event.extra)
        storage.setItem(key, JSON.stringify({state: "done"} satisfies SurveyFlag))
        return "done"
    } catch (error) {
        if (error instanceof SurveyStopped) return "stopped"
        try {
            const name = isObject(error) && typeof error.name === "string" ? eventWord(error.name) : undefined
            options.send("app.storage.survey.failed", {detail: name ?? "unknown", value: tries})
        } catch {
            // the survey never breaks the App
        }
        return "failed"
    }
}

// ─── Bound to the build ─────────────────────────────────────────────────────────────────────

/** After start, so that the survey never competes with what the first screen loads. */
const START_DELAY_MS = 20_000
/** How long a step waits for the page to be idle before it runs anyway. */
const IDLE_TIMEOUT_MS = 2_000
/**
 * An idle period with this much room means the page is drawing no frames, so a step costs none. A
 * page that is animating (a song playing) only has the few milliseconds left over in each frame:
 * a step started there would drop that frame, and the next, for as long as the survey ran.
 */
const IDLE_ROOM_MS = 20
/** Between steps where the browser has no idle callback: sparse enough that a song playing stays smooth. */
const NO_IDLE_GAP_MS = 250

function storageOf(): SurveyStorage | null {
    try {
        return typeof localStorage === "undefined" ? null : localStorage
    } catch {
        return null
    }
}

/**
 * Resolves when the page is idle with room for a step, or after `timeoutMs` at the latest, so that
 * a page that never rests still lets one step through now and then. A browser with no idle
 * callback waits NO_IDLE_GAP_MS. `cancel` resolves it at once: a survey left waiting would keep its
 * connection open, and that blocks another tab's version change.
 */
function whenIdle(timeoutMs: number): {promise: Promise<void>, cancel: () => void} {
    let cancel = () => {}
    const promise = new Promise<void>(resolve => {
        if (typeof requestIdleCallback === "function") {
            const until = now() + timeoutMs
            let handle = 0
            const ask = () => {
                const left = until - now()
                if (left <= 0) return resolve()
                // Asked again from inside an idle callback, it is answered in a later idle period.
                handle = requestIdleCallback(deadline => {
                    if (deadline.didTimeout || deadline.timeRemaining() >= IDLE_ROOM_MS) resolve()
                    else ask()
                }, {timeout: left})
            }
            ask()
            cancel = () => {
                cancelIdleCallback(handle)
                resolve()
            }
        } else {
            const handle = setTimeout(resolve, NO_IDLE_GAP_MS)
            cancel = () => {
                clearTimeout(handle)
                resolve()
            }
        }
    })
    return {promise, cancel}
}

/**
 * Schedules the survey of this build's library, as the App's shell mounts: in idle time
 * START_DELAY_MS after it, unless its flag says it has run. Gives back what stops it.
 */
export function scheduleStorageSurvey(): () => void {
    try {
        const storage = storageOf()
        const databaseName = storageNameOf(APP_NAME)
        if (!surveyDue(storage, databaseName)) return () => {}
        let stopped = false
        let cancelIdle = () => {}
        const pause = async () => {
            if (stopped) throw new SurveyStopped()
            const idle = whenIdle(IDLE_TIMEOUT_MS)
            cancelIdle = idle.cancel
            await idle.promise
            if (stopped) throw new SurveyStopped()
        }
        const timer = setTimeout(() => {
            pause().then(() => runStorageSurveyOnce({
                databaseName,
                context: {
                    game: APP_NAME,
                    knownGames: Object.values(gamesMeta).map(meta => meta.gameJson.storageId),
                    parse: song => songService.parseSong(song),
                },
                storage,
                canSend: () => COLLECTOR_ORIGIN !== "" && usageCounts.allowed(),
                send: emit,
                pause,
            }), () => {})
        }, START_DELAY_MS)
        return () => {
            stopped = true
            clearTimeout(timer)
            cancelIdle()
        }
    } catch {
        return () => {}
    }
}
