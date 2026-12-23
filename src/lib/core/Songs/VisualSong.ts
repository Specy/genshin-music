// old: src/lib/Songs/VisualSong.ts (245 lines) - minimal-diff port, import-path swaps only.
// `$config` -> `$core/legacyConfig` (APP_NAME/NoteNameType); `$lib/Songs/*` -> relative imports
// (`./ComposedSong.svelte`, `./RecordedSong`, `./SongClasses`) - matches this directory's own
// sibling-file convention (RecordedSong.ts/ComposedSong.svelte.ts both import their Songs/ siblings
// relatively, not via the `$core/Songs/*` alias); `$lib/audio/Instrument` ->
// `$lib/audio/Instrument.svelte` (Phase-4a Task 2's ObservableNote/Instrument port).
//
// The `.svelte` segment in a specifier is this repo's convention for a MODULE that uses runes, not
// a component: './ComposedSong.svelte' resolves to ComposedSong.svelte.ts, './Song.svelte' to
// Song.svelte.ts, exactly as '$lib/audio/Instrument.svelte' resolves to Instrument.svelte.ts. Both
// Songs/ siblings gained it in the 2026-08-06 reactive-model plan (phase 1) when their scalars
// became `$state`; there is no file named ComposedSong.svelte or Song.svelte, so nothing is
// ambiguous. A file that gains a rune has to be renamed AND every importer's specifier updated -
// the svelte plugin compiles nothing else, and a missed one fails loudly at resolution.
//
// FLAGGED FOR REVIEWER: getNoteText's `APP_NAME === 'Genshin' ? toLowerCase : toUpperCase` casing
// branch is kept via legacyConfig's direct APP_NAME (core-tier file, same precedent as
// ComposedSong.svelte.ts's `APP_NAME === 'Genshin' ? 21 : 15`). `game.notes.visualNameCasing`
// ('lowercase'/'uppercase', $lib/games/types.ts:124, both genshin/index.ts:123 and sky/index.ts:119
// already cite this exact old line as its source) is the UI-tier twin of this branch but has NO
// consumer anywhere - this core-tier model cannot read `$game` directly (two-tier rule), so the
// branch is intentionally left on APP_NAME instead of being unified with the game-data field.
//
// Deliberate dual-`Chunk`: this file's `Chunk` (bottom, `{notes: RecordedNote[], delay: number}`)
// is a DIFFERENT class from `$core/Songs/RecordedSong`'s `Chunk` (structurally similar, but a
// distinct constructor/identity). SheetFrame (Task 2) imports THIS Chunk as its prop type while
// being fed RecordedSong chunks at runtime by PlayerPagesRenderer (duck-typed - both shapes are
// `{notes, delay}`) - preserved exactly as old wired it, not unified.
import {APP_NAME, type Pitch, SUSTAIN_VISUAL_THRESHOLD_MS, type NoteNameType} from "$core/legacyConfig"
import {ComposedSong} from "./ComposedSong.svelte"
import {RecordedSong} from "./RecordedSong"
import {type ColumnNote, type InstrumentData, NoteColumn, RecordedNote} from "./SongClasses"
import {displayButtonForNumber, effectiveTrackPitch} from "./noteIds"
import {Instrument} from '$lib/audio/Instrument.svelte'
import {Song} from "./Song.svelte"

const THRESHOLDS = {
    joined: 50,
    pause: 400,
}


const defaultInstrument = new Instrument()

function getNoteText(index: number, layout: NoteNameType) {
    const text = defaultInstrument.getNoteText(index, layout, "C")
    return APP_NAME === 'Genshin' ? text.toLowerCase() : text.toUpperCase()
}

export class VisualSong {
    chunks: TempoChunk[] = []
    bpm

    constructor(bpm: number) {
        this.bpm = bpm
    }

    /**
     * The sheet of `song`, of the layers (track indices) `layers` holds, or of all of them when it
     * is left out. The first layer drawn is the first hand: its notes take the first layer's
     * colour, and those of every layer after it the other's, as the song's own first layer does
     * when all are drawn.
     */
    static from(song: Song | ComposedSong, flattenEmptyChunks: boolean, layers?: ReadonlySet<number>) {
        song = song.clone()
        let firstLayer = 0
        if (layers !== undefined) {
            firstLayer = Math.min(...layers)
            if (song instanceof RecordedSong) song.notes = song.notes.filter(note => layers.has(note.trackIndex))
            else if (song instanceof ComposedSong) {
                for (const column of song.columns) column.notes = column.notes.filter(note => layers.has(note.trackIndex))
            }
        }
        const vs = new VisualSong(song.bpm)
        if (song instanceof RecordedSong) {
            const first = song.notes.shift()
            if (!first) return vs
            const stack = [first]
            let lastNoteTimestamp = first.time
            for (const note of song.notes) {
                const difference = note.time - (stack[0]?.time ?? 0)
                if (difference <= THRESHOLDS.joined) {
                    stack.push(note)
                } else {
                    const delay = note.time - lastNoteTimestamp
                    const chunk = new TempoChunk(0, [TempoChunkColumn.from(stack.splice(0, stack.length), song.instruments, song.pitch, firstLayer)])
                    vs.addChunk(chunk, delay, lastNoteTimestamp)
                    stack.push(note)
                }
                lastNoteTimestamp = note.time
            }
            const delay = song.notes[song.notes.length - 1].time - lastNoteTimestamp
            const chunk = new TempoChunk(0, [TempoChunkColumn.from(stack, song.instruments, song.pitch, firstLayer)])
            vs.addChunk(chunk, delay)
            //make sure there is at least one column even in empty chunks
            vs.chunks = vs.chunks.map(chunk => {
                if (chunk.columns.length === 0) {
                    chunk.columns.push(new TempoChunkColumn([]))
                }
                return chunk
            })
        } else if (song instanceof ComposedSong) {
            const columns = song.columns
            const first = columns[0]
            if (!first) return vs
            const stack: NoteColumn[] = []
            let lastTempoChanger = first.tempoChanger
            for (const column of columns) {
                if (lastTempoChanger === 0 && column.tempoChanger === 0) {
                    vs.addChunk(TempoChunk.from([column], song.instruments, song.pitch, undefined, firstLayer), 0)
                } else if (lastTempoChanger > column.tempoChanger) {
                    stack.push(column)
                    const chunk = TempoChunk.from(stack.splice(0, stack.length), song.instruments, song.pitch, undefined, firstLayer)
                    chunk.endingTempoChanger = column.tempoChanger
                    vs.addChunk(chunk, 0)

                } else if (lastTempoChanger < column.tempoChanger) {
                    if (lastTempoChanger === 0) {
                        stack.push(column)
                    } else {
                        vs.addChunk(TempoChunk.from(stack.splice(0, stack.length), song.instruments, song.pitch, undefined, firstLayer), 0)
                        stack.push(column)
                    }
                } else {
                    stack.push(column)
                }
                lastTempoChanger = column.tempoChanger
            }
            if (stack.length) vs.addChunk(TempoChunk.from(stack.splice(0, stack.length), song.instruments, song.pitch, undefined, firstLayer), 0)
            //until the padding is trimmed below, every column is in exactly one chunk, in order
            let columnIndex = 0
            for (const chunk of vs.chunks) {
                for (const column of chunk.columns) column.startMs = song.columnsDurationMs(0, columnIndex++)
            }
            //remove padding from start and end
            let lastChunkWithNotes = -1
            for (let i = 0; i < vs.chunks.length; i++) {
                const chunk = vs.chunks[i]
                if (chunk.columns.some(column => column.notes.length > 0)) {
                    if (lastChunkWithNotes === -1) {
                        vs.chunks.splice(0, i)
                        i = 0
                    }
                    lastChunkWithNotes = i
                }
            }
            vs.chunks.splice(lastChunkWithNotes + 1)

        } else {
            console.error("Song type not supported")
        }
        if (flattenEmptyChunks) {
            let counter = 0
            let finalChunks = [] as TempoChunk[]
            for (const chunk of vs.chunks) {
                if (chunk.columns.every(c => c.notes.length === 0)) {
                    counter++
                } else {
                    const lastChunk = finalChunks[finalChunks.length - 1]
                    if (lastChunk) {
                        lastChunk.emptyAhead = counter
                        counter = 0
                    }
                    finalChunks.push(chunk)
                }
            }
            vs.chunks = finalChunks
        }
        return vs
    }

    toText(type: NoteNameType) {
        const chunks = this.chunks.map(chunk => chunk.toText(type))
        const tokens: string[] = []
        let empties = 0
        for (const chunk of chunks) {
            if (chunk === "") {
                empties++
            } else {
                if (empties) {
                    const voids = Math.round((60000 / (empties * this.bpm)) / THRESHOLDS.pause)
                    if (voids <= 2) tokens.push(Array.from({length: voids}, () => `-`).join(" "))
                    else tokens.push(`\n\n`.repeat(Math.round(voids / 2)))
                    empties = 0
                }
                tokens.push(chunk)
            }
        }
        return tokens.join(" ").trim()
    }

    /**
     * `chunk`, then the empty frames its `delay` of silence after it is drawn as, one per
     * THRESHOLDS.pause. Given when that silence begins (`from`, in ms), each empty frame is given
     * its own time in it: the silence is shared out evenly between the chunk and the frames after
     * it, so a listen's mark (or its playhead, when the Playhead setting is on) goes through the rest at the pace
     * it lasts.
     */
    addChunk(chunk: TempoChunk, delay: number, from?: number) {
        const numberOfEmptyChunks = Math.floor(delay / THRESHOLDS.pause)
        const step = delay / (numberOfEmptyChunks + 1)
        const emptyChunks = Array.from({length: numberOfEmptyChunks}, (_, i) => {
            const rest = new TempoChunkColumn([])
            if (from !== undefined) rest.startMs = from + step * (i + 1)
            return new TempoChunk(0, [rest])
        })
        this.chunks.push(chunk, ...emptyChunks)
    }
}


class TempoChunkNote {
    /** BUTTON row (display concern): the note's own track instrument's button at that track's Basepoint — exactly the pre-v4 `note.index` — falling back to the grid row a Stranded Note draws on. */
    note: number
    /** Deliberately-held note (composed span > 1, recorded duration over the visual threshold) — grid display cue only; toText() ignores it (the shared text format is unchanged). */
    held: boolean
    /** From a layer after the first one drawn (track 1+ when all are): drawn in the other layer colour, since sheets split by hand put each hand on its own layer — grid display cue only, toText() ignores it. */
    otherLayer: boolean

    constructor(note: number, held: boolean = false, otherLayer: boolean = false) {
        this.note = note
        this.held = held
        this.otherLayer = otherLayer
    }

    /** `firstLayer`: the track the sheet draws first, whose notes are the first hand's. */
    static from(note: ColumnNote | RecordedNote, instruments: InstrumentData[], songPitch: Pitch, firstLayer = 0): TempoChunkNote | null {
        const instrument = instruments[note.trackIndex]
        const button = displayButtonForNumber(
            instrument?.name ?? '',
            effectiveTrackPitch(instrument, songPitch),
            note.id
        )
        if (button === -1) return null
        //discriminate on RecordedNote: ColumnNote is plain data now and has no instanceof
        const held = note instanceof RecordedNote
            ? note.duration >= SUSTAIN_VISUAL_THRESHOLD_MS
            : note.span > 1
        return new TempoChunkNote(button, held, note.trackIndex > firstLayer)
    }

    toText(type: NoteNameType) {
        return `${getNoteText(this.note, type)}`
    }

}

const TEMPO_CHANGERS = new Map<number, string>([
    [0, ""],
    [1, "*"],
    [2, "~"],
    [3, "^"],
])
const TEMPO_CHANGER_2 = new Map<number, string[]>([
    [0, ["", ""]],
    [1, ["(", ")"]],
    [2, ["[", "]"]],
    [3, ["{", "}"]],
])

export class TempoChunkColumn {
    notes: TempoChunkNote[]
    /**
     * When the column begins in the song, in ms (a recorded song's first note of it, a composed
     * song's column start, offset 0): what a listen's position is matched against to mark the
     * frame being heard. A rest has one too (a composed song's empty column; a recorded song's
     * pause frame, its share of the silence it stands for), so the mark (or the playhead,
     * the Playhead setting) goes through rests as they last. Null only for a frame that is no time in
     * the song.
     */
    startMs: number | null = null

    constructor(notes: TempoChunkNote[]) {
        this.notes = notes
    }

    static from(column: NoteColumn | RecordedNote[], instruments: InstrumentData[], songPitch: Pitch, firstLayer = 0) {
        const source = column instanceof NoteColumn ? column.notes : column
        //same id doubled on several tracks was ONE merged entry pre-v4 — dedupe by button
        //(a held contribution wins over a tap on the same button, and the first layer over a
        //later one: a button pressed by both hands at once is drawn as the main hand's)
        const seen = new Map<number, TempoChunkNote>()
        const notes: TempoChunkNote[] = []
        for (const note of source) {
            const chunkNote = TempoChunkNote.from(note, instruments, songPitch, firstLayer)
            if (chunkNote === null) continue
            const existing = seen.get(chunkNote.note)
            if (existing) {
                if (chunkNote.held) existing.held = true
                if (!chunkNote.otherLayer) existing.otherLayer = false
                continue
            }
            seen.set(chunkNote.note, chunkNote)
            notes.push(chunkNote)
        }
        const made = new TempoChunkColumn(notes)
        if (!(column instanceof NoteColumn)) made.startMs = column[0]?.time ?? null
        return made
    }

    toText(type: NoteNameType) {
        return this.notes.map(note => note.toText(type)).join("")
    }
}

export class TempoChunk {
    tempoChanger: number
    columns: TempoChunkColumn[]
    endingTempoChanger: number
    emptyAhead: undefined | number

    constructor(tempoChanger: number, columns: TempoChunkColumn[]) {
        this.tempoChanger = tempoChanger
        this.endingTempoChanger = tempoChanger
        this.columns = columns
    }

    static from(columns: NoteColumn[], instruments: InstrumentData[], songPitch: Pitch, tempoChanger?: number, firstLayer = 0) {
        tempoChanger = tempoChanger ?? columns[0]?.tempoChanger
        if (tempoChanger === undefined) console.warn("tempoChanger is undefined", columns, tempoChanger)
        return new TempoChunk(
            tempoChanger ?? 0,
            columns.map(column => TempoChunkColumn.from(column, instruments, songPitch, firstLayer))
        )
    }

    toText(type: NoteNameType) {
        const [start, end] = TEMPO_CHANGER_2.get(this.tempoChanger) ?? ["", ""]
        const notes = this.columns.map(column => column.toText(type)).join(" ").trim()
        if (!notes) return ""
        return `${start}${notes}${end}`
    }
}


/**
 * The frames a listen follows, in drawing order (the index of each frame's cell in the sheet's
 * grid, one cell per column of each chunk), with when each begins: every frame with a time, notes
 * or a rest, so the mark goes through a rest at its pace and the sheet shows the song's tempo
 * (with the Playhead setting on, the line does, and the mark skips rests: SheetFollow's
 * `marked`).
 */
export interface SheetTimeline {
    readonly frames: readonly number[]
    readonly starts: readonly number[]
    /** Which of `frames` are rests: frames with no notes. */
    readonly rests: ReadonlySet<number>
}

export function sheetTimeline(chunks: readonly TempoChunk[]): SheetTimeline {
    const frames: number[] = []
    const starts: number[] = []
    const rests = new Set<number>()
    let index = 0
    for (const chunk of chunks) {
        for (const column of chunk.columns) {
            if (column.startMs !== null) {
                frames.push(index)
                starts.push(column.startMs)
                if (column.notes.length === 0) rests.add(index)
            }
            index++
        }
    }
    return {frames, starts, rests}
}

/**
 * The frame being heard at `ms` into the song (the Player's rule for its sheet's current frame,
 * PlayerControlsStore's `sounded`): the last frame begun, kept until the next one begins; before
 * the first, the first. -1 when no frame has a time.
 */
export function frameAt(timeline: SheetTimeline, ms: number): number {
    const {frames, starts} = timeline
    if (frames.length === 0) return -1
    let low = 0
    let high = starts.length - 1
    while (low < high) {
        const middle = Math.ceil((low + high) / 2)
        if (starts[middle] <= ms) low = middle
        else high = middle - 1
    }
    return frames[low]
}

/**
 * When the next frame after `ms` begins, in ms into the song: the first start later than `ms`;
 * null once the last frame has begun (or no frame has a time). A follower waits until then to
 * read the clock again, rather than reading it on every frame the screen draws.
 */
export function nextFrameStart(timeline: SheetTimeline, ms: number): number | null {
    const {starts} = timeline
    let low = 0
    let high = starts.length
    while (low < high) {
        const middle = (low + high) >> 1
        if (starts[middle] <= ms) low = middle + 1
        else high = middle
    }
    return low < starts.length ? starts[low] : null
}


export class Chunk {
    notes: RecordedNote[] = []
    delay = 0

    constructor(notes: RecordedNote[] = [], delay: number = 0) {
        this.notes = notes
        this.delay = delay
    }
}
