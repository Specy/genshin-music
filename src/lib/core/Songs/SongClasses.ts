import {APP_NAME, INSTRUMENTS, type Pitch, TEMPO_CHANGERS, type TempoChanger} from "$core/legacyConfig"
import type {InstrumentName} from "$core/types"
import {declaredSettings, normalizeStoredSettings, resolveInstrumentSettings, type InstrumentSettingValues} from "$lib/games/instrumentSettings"
import {normalizePan} from "$lib/audio/panning"
import {DEFAULT_TRACK_COLOR, normalizeTrackColor} from "./trackColor"
// InstrumentNoteIcon used to live in Songs/ComposedSong.svelte.ts (old SongClasses.ts imported it
// FROM there). Task 5 relocated the canonical definition here instead (needed for
// InstrumentData/SerializedInstrumentData before ComposedSong was ported). Task 7's
// ComposedSong.svelte.ts now imports it from here, reversing the old direction for good - this is
// the single source; do not duplicate the declaration.
export type InstrumentNoteIcon = 'line' | 'circle' | 'border'

// ---------------------------------------------------------------------------
// Serialized shapes.
// V3-and-earlier COMPOSED columns and V2-and-earlier RECORDED notes stored a
// layout index + NoteLayer bitmask; they survive only as deserialization inputs
// (format spec 2026-08-03, ADR-0002). The current formats are per-track: every
// note belongs to exactly one track and stores an absolute Note Number, i.e. the
// pitch it sounds, Basepoint included (ADR-0007). The TUPLE SHAPES below are
// unchanged from the id-storing generation before it — only `version` and the
// meaning of the number moved, which is why a reader that ignores `version`
// misreads one as the other.
// ---------------------------------------------------------------------------

/** Legacy (composed ≤v3): [index, hex-or-bin layer bitmask]. */
export type SerializedColumnNoteV3 = [index: number, layer: string]
/** Legacy (composed ≤v3): [tempoChanger, notes]. */
export type SerializedColumnV3 = [tempoChanger: number, notes: SerializedColumnNoteV3[]]

/** Composed v5: [column, number] or [column, number, span] (span omitted when 1). */
export type SerializedTrackNote = [column: number, id: number, span?: number]
export type SerializedComposedTrack = {
    instrument: SerializedInstrumentData
    notes: SerializedTrackNote[]
}

/** Legacy (recorded ≤v2): [index, timeMs, hex layer bitmask]. */
export type SerializedRecordedNoteV2 = [index: number, time: number, layer: string]

/** Recorded v4: [number, timeMs] or [number, timeMs, durationMs] (duration omitted when 0). */
export type SerializedRecordedTrackNote = [id: number, time: number, duration?: number]
export type SerializedRecordedTrack = {
    instrument: SerializedInstrumentData
    notes: SerializedRecordedTrackNote[]
}

// ---------------------------------------------------------------------------
// Composed-song column model (in-memory). Column-major for editing/rendering:
// each column holds track-tagged notes; serialization groups them per track.
// ---------------------------------------------------------------------------

/**
 * Plain data on purpose (2026-08-06 reactive-model plan, phase 0): a note had no logic
 * left beyond clone(), and staying a class would have cost a `$state` proxy exemption
 * nothing else needs.
 *
 * The standing invariant: the accessors hand back the note, they do not copy it.
 * findNote/notesOfTrack/addNote and ComposedSong.getSpanCovering all return the live object still
 * sitting in `column.notes`, and normalizeSpans/moveNotesBy/pasteColumns/toOtherGame plus
 * RecordedSong.toComposedSong's span pass all mutate through those references — a defensive copy in
 * an accessor would turn them into silent no-ops. Where a copy IS wanted it is written as a spread
 * at the call site (NoteColumn.clone, ComposedSong.pasteColumns), so it reads as a decision.
 */
export type ColumnNote = {
    trackIndex: number
    id: number
    /** Duration in columns, ≥1. 1 = the pre-sustain behavior. */
    span: number
}

export class NoteColumn {
    notes: ColumnNote[]
    tempoChanger: number //TODO put the keys of the tempo changers here
    /**
     * Plain monotonic render counter - deliberately NOT a `$state` (2026-08-06 reactive-model
     * plan, phase 1 step 2). The Svelte signal on ComposedSong tells the UI that *something*
     * changed; this tells the RENDERER *what* changed, so it can repaint one column instead of
     * the whole window. Two consumers, two mechanisms: a signal per column would mean thousands
     * of sources and a proxy per column for a value no template ever reads.
     *
     * ComposedSong's mutators are what bump it, through the two marking passes there:
     * #touchColumns marks the range a changed note's span COVERS, not just the column that owns the
     * note - a tail is drawn on every column it crosses - and #touchAllColumns marks the whole song
     * for the bulk/structural passes, where indexes shift or any span may be retouched.
     *
     * ITS ONE CONSUMER is ComposerRenderer's narrowed repaint (phase 4): a pooled column view
     * records the column it painted and that column's counter, and a structural edit repaints only
     * the drawn columns whose pair no longer matches. Which is where the two rules below bite.
     *
     * CONSUMER CONTRACT, RULE 1: the counter alone identifies nothing. "Monotonic" is true only PER
     * INSTANCE - clone() deliberately does not copy it (see below), and two unrelated columns
     * routinely sit at the same number - while addColumns/removeColumns/pasteColumns splice the live
     * array IN PLACE, moving column objects to new INDEXES without the array's identity moving. So a
     * consumer keyed by index must hold the column OBJECT beside the number and compare both. See
     * ComposerRenderer's ColumnPaintKey, which states the same pair from the other side.
     *
     * RULE 2: compare the number with `!==`, never `>`. clone() drops the counter, so a pasted
     * column is observable at 1 - the paste's own #touchAllColumns bumps it on the way in - as is a
     * freshly inserted one, both BELOW live columns edited more often, so `>`
     * is the comparison that never repaints exactly the columns whose contents are newest. Holding
     * the object as rule 1 requires happens to make the two forms coincide - a given instance's
     * counter only increments - which is why this is written as a rule rather than left implicit:
     * it is what keeps a consumer correct if it ever stops holding the object.
     */
    version: number = 0

    constructor() {
        this.notes = []
        this.tempoChanger = 0
    }

    clone() {
        const clone = new NoteColumn()
        clone.tempoChanger = this.tempoChanger
        clone.notes = this.notes.map(note => ({...note}))
        //deliberately NOT copied: a clone is a different painted object, and a pasted (or
        //otherwise installed) column must not arrive carrying a version that makes it look painted
        return clone
    }

    addNote(note: ColumnNote): ColumnNote
    addNote(trackIndex: number, id: number, span?: number): ColumnNote
    addNote(trackIndexOrNote: number | ColumnNote, id: number = 0, span: number = 1) {
        //ColumnNote is plain data, so the overloads discriminate on the primitive form
        //rather than `instanceof`. The object branch stores (and returns) the CALLER's
        //object by reference — RecordedSong.toComposedSong keys a Map by note identity
        //across the whole conversion, so a copy here would silently drop every duration.
        if (typeof trackIndexOrNote !== 'number') {
            this.notes.push(trackIndexOrNote)
            return trackIndexOrNote
        }
        const note: ColumnNote = {trackIndex: trackIndexOrNote, id, span}
        this.notes.push(note)
        return note
    }

    findNote(trackIndex: number, id: number): ColumnNote | null {
        return this.notes.find(n => n.trackIndex === trackIndex && n.id === id) ?? null
    }

    notesOfTrack(trackIndex: number): ColumnNote[] {
        return this.notes.filter(n => n.trackIndex === trackIndex)
    }

    removeNote(trackIndex: number, id: number) {
        const index = this.notes.findIndex(n => n.trackIndex === trackIndex && n.id === id)
        if (index !== -1) this.notes.splice(index, 1)
    }

    removeAtIndex(index: number) {
        this.notes.splice(index, 1)
    }

    setTempoChanger(changer: TempoChanger) {
        this.tempoChanger = changer.id
    }

    getTempoChanger() {
        return TEMPO_CHANGERS[this.tempoChanger]
    }
}

const instrumentNoteMap = new Map<InstrumentNoteIcon, 1 | 2 | 3>([['border', 1], ['circle', 2], ['line', 3]])

export interface SerializedInstrumentData {
    name: InstrumentName
    volume: number
    /** Stereo position in [-1, 1]. Omitted for centered tracks, including older songs. */
    pan?: number
    pitch: Pitch | ""
    visible: boolean
    icon: InstrumentNoteIcon
    alias: string
    muted: boolean
    solo: boolean
    reverbOverride: boolean | null
    /**
     * The Track Colour (ADR-0031), as stored. Left out when it is colour 1, which is every Track
     * nobody picked a colour for, so a song without colours serializes byte-identically to before
     * and an older app that reads one with them ignores the field.
     */
    color?: number
    /**
     * Instrument Settings (ADR-0018), written only for an instrument that declares any - and then
     * every declared value, defaults included. Absent for every other instrument, which is why
     * files that never used settings serialize byte-identically to before.
     */
    settings?: InstrumentSettingValues
}

/**
 * Must stay free of `$state` (2026-08-06 reactive-model plan): the whole roster is covered by
 * ComposedSong's single `instruments` signal, and both the constructor and set() below are
 * `Object.assign(this, data)` with an INSTANCE as the source (clone() is `new InstrumentData(this)`).
 * `$state` fields are non-enumerable prototype accessors, so a single reactive field here would
 * make clone() silently return an object with default values for it - no error, no type error,
 * just every instrument edit appearing to reset the layer.
 */
export class InstrumentData {
    name: InstrumentName = INSTRUMENTS[0]
    volume: number = APP_NAME === 'Genshin' ? 90 : 100
    pan: number = 0
    pitch: Pitch | "" = ""
    visible: boolean = true
    icon: InstrumentNoteIcon = 'circle'
    reverbOverride: boolean | null = null
    alias = ''
    muted = false
    solo = false
    /**
     * The Track Colour in its STORED form (trackColor.ts): 1 to TRACK_COLOR_STORED_MAX, kept as it
     * was read, so a number past this version's palette survives being opened and saved here. Every
     * surface that draws it asks drawnTrackColor. It belongs to the Track, as `icon` does, so an
     * instrument swap, a clone, a reorder and a merge into this Track all keep it.
     */
    color: number = DEFAULT_TRACK_COLOR
    /**
     * Instrument Settings by setting id (ADR-0018). In memory a missing id means "the declared
     * default" - every read goes through resolveInstrumentSettings. Always this instance's own
     * object: the constructor (and so clone()) and set() copy it, because Object.assign would share
     * it, and a popup edit or an undo delta would then write through into another entry's map.
     */
    settings: InstrumentSettingValues = {}

    constructor(data: Partial<InstrumentData> = {}) {
        Object.assign(this, data)
        this.pan = normalizePan(data.pan)
        //Object.assign copies whatever the caller held, so a value from outside the class is
        //checked here as it is in set(): a missing one is colour 1, an invalid one too
        this.color = normalizeTrackColor(data.color)
        this.settings = {...(data.settings ?? {})}
    }

    serialize(): SerializedInstrumentData {
        const serialized: SerializedInstrumentData = {
            name: this.name,
            volume: this.volume,
            pitch: this.pitch,
            visible: this.visible,
            icon: this.icon,
            alias: this.alias,
            muted: this.muted,
            solo: this.solo,
            reverbOverride: this.reverbOverride
        }
        const pan = normalizePan(this.pan)
        if (pan !== 0) serialized.pan = pan
        //left out at colour 1, as `pan` is when centred: written, it would change the bytes of every
        //song saved from now on without changing what any of them looks like
        const color = normalizeTrackColor(this.color)
        if (color !== DEFAULT_TRACK_COLOR) serialized.color = color
        //every declared value, defaults included (ADR-0018): a song records what it sounded like,
        //so changing an instrument's declared default later re-voices no saved song. The key is
        //left out entirely - not written as undefined - for an instrument that declares nothing
        if (declaredSettings(this.name)) serialized.settings = resolveInstrumentSettings(this.name, this.settings)
        return serialized
    }

    static deserialize(data: SerializedInstrumentData): InstrumentData {
        //non-objects arrive here too: composed v1/v2 rosters are bare name strings mapped through
        //this method (Song.deserializeTo) and re-applied by hand afterwards. A string's `.name` is
        //undefined, so they land on the defaults exactly as they always did - the settings lookup
        //below just must not throw on one. Single parameter on purpose: callers pass it to .map
        const source: Partial<SerializedInstrumentData> = typeof data === 'object' && data !== null ? data : {}
        const name = source.name ?? INSTRUMENTS[0]
        return new InstrumentData().set({
            name,
            volume: source.volume ?? 100,
            pan: normalizePan(source.pan),
            //"" (FOLLOW the song's Basepoint), never "C": `pitch` is a per-track OVERRIDE, and only
            //the empty string means "no override" (noteIds.effectiveTrackPitch). A defaulted "C"
            //made a file that omits the field claim a hard Basepoint of C, which since ADR-0007
            //also mis-migrates its notes (+0 instead of +songPitch) and then freezes the track out
            //of song-level Basepoint changes. It was never a legacy meaning either: before the
            //2022 commit that filled these defaults in, a missing pitch left the class default "".
            pitch: source.pitch ?? "",
            visible: source.visible ?? true,
            icon: source.icon ?? 'circle',
            alias: source.alias ?? "",
            muted: source.muted ?? false,
            //no version bump came with this field: files written before it load with no solos, and
            //an older app reading a file that has it ignores it and plays every unmuted track
            solo: source.solo ?? false,
            reverbOverride: source.reverbOverride ?? null,
            //no version bump either: a file without it (every song written before Track Colours)
            //reads as colour 1, and a number past this version's palette is kept as it was stored
            color: normalizeTrackColor(source.color),
            //checked against what `name` declares in the running game: unknown ids and invalid values
            //drop out, which is how they fall back to the default. No version bump either: a file
            //without the field (every song saved before settings existed) plays the defaults
            settings: normalizeStoredSettings(name, source.settings)
        })
    }

    set(data: Partial<InstrumentData>) {
        Object.assign(this, data)
        if ('pan' in data) this.pan = normalizePan(data.pan)
        if ('color' in data) this.color = normalizeTrackColor(data.color)
        //an explicit `settings: undefined` means none (= all defaults), never a missing map
        if ('settings' in data) this.settings = {...(data.settings ?? {})}
        return this
    }

    /**
     * This track swapped to another instrument: a copy carrying `name` and that instrument's
     * default settings. A setting belongs to the instrument that declared it (ADR-0018), so every
     * place that changes a track's instrument goes through here - even to the same name from
     * another game, whose declarations were never this one's.
     */
    withInstrument(name: InstrumentName) {
        return this.clone().set({name, settings: {}})
    }

    /** 1 border, 2 circle, 3 line (the numbers CellMarks keys its marks by); 0 for an icon this version does not know. */
    toNoteIcon(): 0 | 1 | 2 | 3 {
        return instrumentNoteMap.get(this.icon) || 0
    }

    clone() {
        return new InstrumentData(this)
    }
}

/**
 * Whether track `index` sounds, DERIVED from the roster every time and never written onto anyone:
 * Solo picks the set, the track's own Mute still silences it inside that set, and stacking falls
 * out of it (soloing a track cannot un-solo another). Every playback seam asks this - composer
 * previews and committed audio, and the player - so a saved solo state sounds the same everywhere.
 *
 * A track with no roster entry stays audible while no solo exists, which is the lenient gate the
 * player has always had (`insData?.muted`); once a solo set exists it is silent, because a track
 * the roster does not list cannot be in it.
 */
export function isTrackAudible(instruments: readonly InstrumentData[], index: number): boolean {
    const data = instruments[index]
    if (data?.muted) return false
    return !instruments.some(instrument => instrument.solo) || !!data?.solo
}

interface ApproachingNoteProps {
    time: number
    index: number
    clicked?: boolean
    id?: number
    duration?: number
    absoluteIndex?: number
}

/** Player practice-mode runtime object; `index` is a BUTTON on the player's instrument, resolved from the song note's id at queue-build time. Never serialized. */
export class ApproachingNote {
    time: number
    index: number
    clicked: boolean
    id: number
    /** Song note's sustain duration in ms (0 = tap) — display cue only. */
    duration: number
    /**
     * The source note's `RecordedNote.absoluteIndex` (ADR-0010), carried so a resolved circle can
     * say WHICH song note it was and move the sheet cursor past it. Optional because the field is
     * meaningless outside a player run; -1 then, and the cursor is left alone.
     *
     * It has to be copied twice: the queue's circle is not the object that resolves — `tick()`
     * builds a fresh ApproachingNote when a note enters the grid, and it is that one which is
     * clicked or expires.
     */
    absoluteIndex: number

    constructor({time, index, clicked = false, id = 0, duration = 0, absoluteIndex = -1}: ApproachingNoteProps) {
        this.time = time
        this.index = index
        this.clicked = clicked
        this.id = id
        this.duration = duration
        this.absoluteIndex = absoluteIndex
    }
}

export class RecordedNote {
    /** Note Number (absolute MIDI number, Basepoint included) — not a button, not a nominal. */
    id: number
    time: number
    /** Sustain duration in ms; 0 = one-shot (the pre-sustain behavior). */
    duration: number
    trackIndex: number
    /**
     * TWO DISPLAY COORDINATES, TWO DIFFERENT SPACES. Both are runtime only (never
     * serialized) and both are filled in one pass at player queue-build by
     * `resolvePlayerNoteButtons` (noteIds.ts); they agree ONLY when the note's own track
     * instrument is also the one the on-screen keyboard is drawn from.
     *
     * `displayButton` — the note's row on a surface whose rows are its OWN TRACK
     * instrument's Buttons, at that TRACK's effective Basepoint (displayButtonForNumber: that
     * instrument's button, else the grid row the number draws on when it is stranded there).
     * Its consumer is the player's sheet frames (PlayerPagesRenderer -> SheetFrame), which
     * ADR-0004 leaves deliberately own-button. Nothing that indexes the keyboard may read it.
     */
    displayButton: number = -1
    /**
     * `keyboardButton` — the SAME note's key on the keyboard ACTUALLY ON SCREEN: the Button of
     * the display instrument that sounds this number at the Basepoint that keyboard sounds at,
     * -1 when it has none. This is the only coordinate the keyboard/practice/approach paths may use, because
     * `playerStore.keyboard` holds exactly that instrument's notes; a -1 note is skipped by
     * all of them (it still sounds, and still draws in the sheet through the field above).
     *
     * Kept separate rather than re-pointing `displayButton`: the sheet needs the own-track
     * answer, the keyboard needs this one, and collapsing them is what lit, queued and
     * cleared keys that play unrelated notes on every multi-instrument song.
     */
    keyboardButton: number = -1
    /**
     * `absoluteIndex` — this note's position in the RUN's `song.notes`, stamped once at run setup
     * beside the two coordinates above and, like them, runtime only (never serialized, -1 outside a
     * player run). It is the space `playerControlsStore.current` counts in, so it is what makes the
     * sheet's chunk cursor derivable (ADR-0010) rather than stepped: it is taken BEFORE any mode
     * filter drops unplayable notes, and it rides the note through every clone/filter/dedupe on the
     * way into a Chunk, so a chunk built from a filtered list still knows which song notes it spans.
     */
    absoluteIndex: number = -1

    constructor(id?: number, time?: number, duration?: number, trackIndex?: number) {
        this.id = id || 0
        this.time = time || 0
        this.duration = duration || 0
        this.trackIndex = trackIndex || 0
    }

    /** The MIDI number this note exports as: its stored Note Number, which is the pitch it sounds. */
    toMidi() {
        return this.id
    }

    serialize(): SerializedRecordedTrackNote {
        return this.duration > 0 ? [this.id, this.time, this.duration] : [this.id, this.time]
    }

    clone() {
        const clone = new RecordedNote(this.id, this.time, this.duration, this.trackIndex)
        clone.displayButton = this.displayButton
        //both resolved coordinates travel with the note: the player clones its notes AFTER
        //resolving them (playSong's sheet pages, practiceSong's chunks), and a chunk note that
        //lost its keyboardButton would stop matching the key that clears it
        clone.keyboardButton = this.keyboardButton
        //...and so does the run position: the note is cloned twice on the way to a sheet frame
        //(the mode's chunk build, then setPages), and a chunk whose notes lost it could no longer
        //say which part of the song it draws
        clone.absoluteIndex = this.absoluteIndex
        return clone
    }
}

export class Recording {
    startTimestamp: number
    notes: RecordedNote[]
    /**
     * When false (recording on a non-sustaining instrument — user decision 2026-08-04)
     * notes never receive durations: releases, retrigger-closes and closeAllOpenNotes
     * are no-ops, so every note serializes as a plain tap.
     */
    captureDurations = true

    constructor() {
        this.startTimestamp = Date.now()
        this.notes = []
    }

    start = () => {
        this.startTimestamp = Date.now() - 100
        console.log("Started new recording")
    }
    /**
     * A re-press of a still-open number closes the previous press first (exact
     * press↔release pairing, mirroring the audio engine's one-voice-per-button
     * retrigger) — at most one note per number is ever open, so releases are unambiguous
     * even with concurrent keyboard/pointer/MIDI input on the same button.
     *
     * What arrives here is what the PRESS entered (`ObservableNote.numberAt(pitch)`, ADR-0007),
     * so a recording saved at the Basepoint it was played at reads back as the same pitches.
     */
    addNote = (number: number) => {
        if (this.notes.length === 0) this.start()
        if (this.captureDurations) this.releaseNote(number)
        const currentTime = Date.now()
        const note: RecordedNote = new RecordedNote(number, currentTime - this.startTimestamp)
        this.notes.push(note)
    }
    /**
     * Close the still-open note of this id, stamping its press→release duration
     * (floored to 1ms so a closed instant tap is distinguishable from an open note).
     * Captured on EVERY instrument, sustaining or not (spec 2026-08-03) —
     * re-instrumenting a recording onto a sustaining instrument then just works.
     */
    releaseNote = (number: number) => {
        if (!this.captureDurations) return
        for (let i = this.notes.length - 1; i >= 0; i--) {
            const note = this.notes[i]
            if (note.id !== number || note.duration !== 0) continue
            note.duration = Math.max(1, Date.now() - this.startTimestamp - note.time)
            return
        }
    }
    /**
     * Close every still-open note at the current time — a physical release will never
     * arrive for them (recording stopped, or the window lost focus mid-hold; audio
     * playback itself continues in the background, but held KEYS can't be trusted
     * past a blur since their key-up is delivered elsewhere).
     */
    closeAllOpenNotes = () => {
        if (!this.captureDurations) return
        const now = Date.now()
        this.notes.forEach(note => {
            if (note.duration !== 0) return
            note.duration = Math.max(1, now - this.startTimestamp - note.time)
        })
    }
}

export type SongData = {
    isComposed: boolean
    isComposedVersion: boolean,
    appName: string
}
export type ParsedMidiNote = {
    id: number
    isAccidental: boolean
    outOfRangeBound: 1 | -1 | 0
}

export class MidiNote {
    time: number
    data: ParsedMidiNote
    layer: number
    /** Real note length from the MIDI file, in ms (0 when unknown) — becomes a column span at import. */
    durationMs: number

    constructor(time: number, layer: number, data?: ParsedMidiNote, durationMs: number = 0) {
        this.time = time
        this.data = data || {
            id: -1,
            isAccidental: false,
            outOfRangeBound: 0
        }
        this.layer = layer
        this.durationMs = durationMs
    }

}
