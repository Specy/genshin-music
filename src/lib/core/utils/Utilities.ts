import {type Pitch, PITCHES, TEMPO_CHANGERS} from "$core/legacyConfig"
import {NoteColumn, RecordedNote} from "../Songs/SongClasses";
import {Song} from "../Songs/Song.svelte";
import {ComposedSong} from "../Songs/ComposedSong.svelte";
import {RecordedSong} from "../Songs/RecordedSong";
import Color, { type ColorInstance } from "color";
import * as workerTimers from 'worker-timers';


class FileDownloader {
    // Everything goes through a Blob URL (never a data: URL - iOS Safari tends to open those in a
    // viewer instead of downloading them), and the anchor + URL are kept alive for a while after
    // the click: Safari starts the download asynchronously, so revoking the URL or removing the
    // anchor in the same tick can make it silently fail. 40s matches FileSaver.js.
    static download(file: string | Blob, name: string, as: string = "application/json") {
        const blob = typeof file === "string" ? new Blob([file], {type: as}) : file
        const url = URL.createObjectURL(blob)
        const a = document.createElement("a")
        a.style.display = 'none'
        a.className = 'ignore_click_outside'
        a.download = name
        a.href = url
        a.rel = 'noopener'
        document.body.appendChild(a)
        a.click()
        setTimeout(() => {
            a.remove()
            URL.revokeObjectURL(url)
        }, 40_000)
    }
}


export function isTWA() {
    return JSON.parse(sessionStorage?.getItem('isTwa') || 'null')
}


export function colorToRGB(color: ColorInstance) {
    return [color.red(), color.green(), color.blue()]
}

export type MIDINoteStatus = 'wrong' | 'right' | 'clicked'

// relocated verbatim from old BaseSettings.ts — Task 6 re-imports it from here (reconcile like InstrumentNoteIcon)
export type MIDIShortcutName =
    'toggle_play'
    | 'next_column'
    | 'previous_column'
    | 'add_column'
    | 'remove_column'
    | 'change_layer'
    // ADR-0013: the composer's history walk, on a controller key. A name added here needs three
    // more things or it is dead: a MIDIShortcut row in BaseSettings' MIDISettings.shortcuts (the
    // setup grid draws THAT array), a `keybinds:shortcuts.<name>` label (typed by
    // satisfies Record<MIDIShortcutName, string>) and a case in Composer.svelte's handleMidi switch.
    | 'undo'
    | 'redo'

class MIDINote {
    index: number
    midi: number
    status: MIDINoteStatus

    constructor(index: number = 0, midi: number = 0) {
        this.index = index
        this.midi = midi
        this.status = midi < 0 ? 'wrong' : 'right'
    }

    setMidi(midi: number) {
        this.midi = midi
        this.status = midi < 0 ? 'wrong' : 'right'
    }

    serialize() {
        return {
            index: this.index,
            midi: this.midi,
            status: this.status
        }
    }

    static deserialize(data: any) {
        return new MIDINote(data.index, data.midi)
    }
}

class MIDIShortcut<T extends MIDIShortcutName = MIDIShortcutName> {
    type: T
    midi: number
    status: 'wrong' | 'right' | 'clicked'

    constructor(type: T, midi: number) {
        this.type = type
        this.midi = midi
        this.status = midi < 0 ? 'wrong' : 'right'
    }

}

function groupArrayEvery<T>(array: T[], n: number) {
    let groups: T[][] = []
    for (let i = 0; i < array.length; i += n) {
        groups.push(array.slice(i, i + n))
    }
    return groups
}

function getNearestTo(num: number, lower: number, upper: number) {
    return Math.abs(num - lower) < Math.abs(num - upper) ? lower : upper
}

function isNumberBetween(num: number, min: number, max: number) {
    return num >= min && num <= max
}

function isNumberCloseTo(num: number, target: number, range: number) {
    return num >= target - range && num <= target + range
}

function capitalize(str: string) {
    return str.charAt(0).toUpperCase() + str.slice(1);
}

function blurEvent(e: any) {
    //@ts-ignore
    e?.target?.blur?.()
}


function isFocusable(el: HTMLElement | EventTarget | null | undefined) {
    const focusableElements = ['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON', 'A'];
    if (!el) return false
    //@ts-ignore
    return focusableElements.includes(el.tagName)
}

class Array2d {
    static from(height: number) {
        return new Array(height).fill(0).map(() => {
            return []
        })
    }
}

function insertionSort<T>(array: T[], compare: (a: T, b: T) => number) {
    let n = array.length;
    for (let i = 1; i < n; i++) {
        let current = array[i];
        let j = i - 1;
        while ((j > -1) && (compare(current, array[j]) < 0)) {
            array[j + 1] = array[j];
            j--;
        }
        array[j + 1] = current;
    }
    return array;
}

function isComposedOrRecorded(song: Song) {
    return song instanceof ComposedSong || song instanceof RecordedSong
}

function formatMs(ms: number) {
    const minutes = Math.floor(ms / 60000);
    const seconds = Number(((ms % 60000) / 1000).toFixed(0))
    return (
        seconds === 60
            ? (minutes + 1) + ":00"
            : minutes + ":" + (seconds < 10 ? "0" : "") + seconds
    )
}

function setIfInTWA() {
    if (isTWA()) return console.log('inTWA')
    const isInTwa = document.referrer.includes('android-app://')
    sessionStorage.setItem('isTwa', JSON.stringify(isInTwa))
}


//TODO improve this detection
function getSongType(song: any): 'oldSky' | 'none' | 'newComposed' | 'newRecorded' | 'vsrg' {
    try {
        if (song.data === undefined) {
            //oldSky format
            song.pitchLevel = song.pitchLevel || 0
            if (song.songNotes !== undefined) {
                return "oldSky"
            }
        } else {
            //current format
            if (song.type === 'vsrg') return 'vsrg'
            if (song.type === 'composed' || song.data.isComposedVersion === true) {
                //legacy (≤v3): columns; v4: per-track notes
                if (Array.isArray(song.columns) || Array.isArray(song.tracks)) {
                    return "newComposed"
                } else {
                    return "none"
                }
            }
            if (song.type === 'recorded' || song.data.isComposedVersion === false) {
                //legacy (≤v2): flat notes; v3: per-track notes
                if (Array.isArray(song.notes) || Array.isArray(song.tracks)) {
                    return "newRecorded"
                } else {
                    return "none"
                }
            }
        }
    } catch (e) {
        console.error(e)
        return "none"
    }
    return "none"
}

type Booleany = boolean | string | number | null | undefined

type ConditionalElement<T> = [condition: Booleany, trueClass: T, falseClass?: T] | T

export function cn(...args: ConditionalElement<string | undefined>[]) {
    return args.map(a => {
        if (Array.isArray(a)) return a[0] ? a[1] : (a[2] ?? "");
        if (!a) return "";
        return a;

    }).join(" ");
}

// old: React's `CSSProperties` (react removed from this tree) - `Partial<CSSStyleDeclaration>` is
// the framework-agnostic DOM-native stand-in for "a plain object of CSS property/value pairs" and
// is structurally compatible with every real call site (e.g. `{borderColor: 'var(--accent)'}`).
type CSSProps = Partial<CSSStyleDeclaration>

export function cs(...args: ConditionalElement<CSSProps | undefined>[]) {
    const parsed = args.map(a => {
        if (typeof a === "object" && !Array.isArray(a)) return a;
        if (!a) return {};
        return a[0] ? a[1] : (a[2] ?? {});
    });
    return Object.assign({}, ...parsed);
}

function groupByNotes(notes: RecordedNote[], threshold: number) {
    const result = []
    while (notes.length > 0) {
        const row = [notes.shift() as RecordedNote]
        let amount = 0
        for (let i = 0; i < notes.length; i++) {
            if (row[0].time > notes[i].time - threshold) amount++
        }
        result.push([...row, ...notes.splice(0, amount)])
    }
    return result
}

const pitchMap = new Map(PITCHES.map((pitch, i) => [pitch, i]))

function getPitchChanger(pitch: Pitch) {
    const index = pitchMap.get(pitch) ?? 0
    return Number(Math.pow(2, index / 12).toFixed(4))
}

/**
 * The song's length in ms and how much of it lies before column `end`, unrounded - what the
 * composer's time readout prints. One walk of the song per call; a caller asking again for every
 * column it moves to builds songLengthPrefix once per song content and asks songLengthAt instead.
 */
function calculateSongLength(columns: NoteColumn[], bpm: number, end: number) {
    return songLengthAt(songLengthPrefix(columns, bpm), end)
}

/**
 * calculateSongLength's running sums: prefix[i] is the length of the columns before `i`, so the last
 * entry is the whole song. Accumulated left to right from 0, one `msPerBeat * changer` per column,
 * which is the very sum calculateSongLength's single walk always made - so a value read out of it is
 * the same number to the last bit, not merely the same rounded readout. (An unknown tempo changer
 * still throws, as it always did here.)
 */
function songLengthPrefix(columns: NoteColumn[], bpm: number): number[] {
    const msPerBeat = 60000 / bpm
    const prefix = new Array<number>(columns.length + 1)
    let length = 0
    prefix[0] = length
    for (let i = 0; i < columns.length; i++) {
        length += msPerBeat * TEMPO_CHANGERS[columns[i].tempoChanger].changer
        prefix[i + 1] = length
    }
    return prefix
}

/**
 * calculateSongLength read out of songLengthPrefix, in constant time. "Before `end`" is every column
 * `i < end`, which is ceil(end) of them, none for an `end` at or below 0 (or NaN), and the whole
 * song for one past its last column.
 */
function songLengthAt(prefix: readonly number[], end: number) {
    const columns = prefix.length - 1
    const before = end > 0 ? Math.min(columns, Math.ceil(end)) : 0
    return {
        total: prefix[columns],
        current: prefix[before]
    }
}

// restored from old $lib/utils/Utilities.ts (P3 Task 7 — needsUpdate.ts's checkIfneedsUpdate is
// the consumer). worker-timers' setTimeout keeps firing in backgrounded/throttled tabs, unlike
// the native window.setTimeout the P2-era Utilities.ts deletion note didn't need to worry about.
function delay(ms: number) {
    return new Promise(resolve => {
        workerTimers.setTimeout(resolve, ms)
    })
}

// restored from old $lib/utils/Utilities.ts (P4a Task 3 — BaseNote.svelte is the consumer, via
// its onpointerdown/oncontextmenu handlers). Old signature took `React.MouseEvent`; retyped to
// the DOM `Event` (a supertype of PointerEvent/MouseEvent) so one helper still covers both
// handlers, matching how the old function was passed directly as `onContextMenu={preventDefault}`.
function preventDefault(e: Event) {
    e.preventDefault()
}

function nearestEven(num: number) {
    return 2 * Math.round(num / 2);
}

function clamp(num: number, min: number, max: number) {
    num = num <= max ? num : max
    return num >= min ? num : min
}

type Debouncer = (func: () => void) => void

// relocated verbatim from old $types/GeneralTypes.ts (P3 Task 2 restores it here —
// createDebouncer/debounce are its only consumers in this tree).
export type Timer = ReturnType<typeof setTimeout> | 0

function createDebouncer(delay: number): Debouncer {
    let timeoutId: Timer
    return function (callback: () => void) {
        clearTimeout(timeoutId)
        timeoutId = setTimeout(callback, delay)
    }
}

// relocated verbatim from old $types/GeneralTypes.ts (P4c Task 7 restores it here —
// VsrgComposerRenderer.ts is its first real consumer in this tree; GeneralTypes.ts itself is not
// ported). Old: `export enum ClickType {Left = 1, Right = 2, Unknown = -1}`.
export enum ClickType {
    Left = 1,
    Right = 2,
    Unknown = -1
}

// restored from old $lib/utils/Utilities.ts (P4c Task 7 — VsrgComposerRenderer.ts's snap-point/
// hit-object/timeline pointer handlers are the consumers, mapping a native PointerEvent's
// `button` field to a ClickType).
function parseMouseClick(event: number) {
    if (event === 0) return ClickType.Left
    if (event === 2) return ClickType.Right
    return ClickType.Unknown
}

// eslint (no-explicit-any / no-unsafe-function-type) forces typed params here; behavior is
// identical to the old `(fn: Function, ...)` / `(this: any, ...args: any[])` signature.
export const debounce = (fn: (...args: unknown[]) => void, ms = 300) => {
    let timeoutId: Timer
    return function (this: unknown, ...args: unknown[]) {
        clearTimeout(timeoutId);
        timeoutId = setTimeout(() => fn.apply(this, args), ms);
    };
};

function prettyPrintInstrumentName(name: string) {
    return name.replace("SFX_", "")
}

export async function clearClientCache() {
    if ('caches' in window) {
        await caches.keys().then(cacheNames => {
            cacheNames.forEach(cacheName => {
                caches.delete(cacheName);
            });
        });
        return true
    }
    return false
}

export type {
    Debouncer
}

// The three below ignore the extension's case: SONG.MID and TAKE.MP3 are what some systems and
// devices name files, and a router that lowercased the name while the importer did not used to
// send TAKE.MP3 to the importer only for it to be parsed there as MIDI.
export function isVideoFormat(fileName: string) {
    const name = fileName.toLowerCase()
    return name.endsWith(".mp4") || name.endsWith(".webm") || name.endsWith(".mov")
}

export function isMidiFormat(fileName: string) {
    const name = fileName.toLowerCase()
    return name.endsWith(".mid") || name.endsWith(".midi")
}

export function isAudioFormat(fileName: string) {
    const name = fileName.toLowerCase()
    return name.endsWith(".mp3") || name.endsWith(".wav") || name.endsWith(".ogg")
}

export {
    FileDownloader,
    getPitchChanger,
    getSongType,
    groupByNotes,
    delay,
    preventDefault,
    Array2d,
    MIDINote,
    MIDIShortcut,
    capitalize,
    clamp,
    createDebouncer,
    nearestEven,
    formatMs,
    calculateSongLength,
    songLengthPrefix,
    songLengthAt,
    setIfInTWA,
    blurEvent,
    insertionSort,
    isComposedOrRecorded,
    isFocusable,
    groupArrayEvery,
    isNumberBetween,
    isNumberCloseTo,
    getNearestTo,
    prettyPrintInstrumentName,
    parseMouseClick,
}
