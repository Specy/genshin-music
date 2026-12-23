// The song format package (packages/song-format) holds no hand-written copy of the games it knows:
// scripts/generateGames.ts there writes them from src/lib/games. This fails when the two drift apart -
// a game was added or changed and the generation was not run again - and pins the few format
// constants the package restates from the app. To bring the package in line:
//   pnpm --filter @specy/song-format run generate
import {describe, expect, it} from 'vite-plus/test'
import {
    CHUNK_WINDOW_MS,
    GAME_IDS,
    GAMES,
    JUDGMENT_DIFFICULTY,
    LIMITS,
    NOTE_ICONS,
    NOTES_FINGERPRINT_PATTERN,
    PITCHES,
    PROFILE_HANDLE_PATTERN,
    PROFILE_ID_PATTERN,
    PUBLISHED_SONG_ID_PATTERN,
    RECEIPT_KEY_PATTERN,
    RECEIPT_SIGNATURE_PATTERN,
    RECEIPT_TEXT_REFUSED,
    VSRG_KEYS,
} from '@specy/song-format'
import {gamesMeta} from '$lib/games/registry'
import {shapes as genshinShapes} from '$lib/games/genshin/shapes'
import {shapes as skyShapes} from '$lib/games/sky/shapes'
import {PITCHES as APP_PITCHES} from '$core/sharedConfig'
import {BASE_LAYER_LIMIT} from '$core/legacyConfig'
import {SIMULTANEOUS_NOTE_THRESHOLD_MS} from '$core/Songs/duplicateNotes'
import {MAX_VSRG_DIFFICULTY, MIN_VSRG_DIFFICULTY} from '$core/Songs/VsrgSong.svelte'
import {defaultInstrumentMap} from '$core/Songs/ComposedSong.svelte'
import {addressableSpan} from '$core/Songs/noteIds'
import {TRACK_COLOR_STORED_MAX} from '$core/Songs/trackColor'
import {ComposerSettings, VsrgComposerSettings} from '$core/BaseSettings'
import * as appLibrary from '$core/Songs/songLibrary'
import {PUBLISHED_SONG_ID_PATTERN as APP_PUBLISHED_SONG_ID_PATTERN, PUBLISHED_SONG_VERSION_MAX} from '$core/Songs/songLibrary'

const SHAPES_BY_GAME = {
    genshin: genshinShapes,
    sky: skyShapes,
} as const

/** What the package needs of each game, read from the app's registry rather than its JSON. */
function rulesFromRegistry() {
    return Object.fromEntries(GAME_IDS.map(id => {
        const meta = gamesMeta[id]
        const gameShapes = SHAPES_BY_GAME[id]
        const shapes = Object.fromEntries(
            Object.entries(gameShapes).map(([shapeId, shape]) => [
                shapeId,
                shape.columns !== undefined
                    ? {capacity: shape.capacity, columns: shape.columns}
                    : {capacity: shape.capacity},
            ])
        )
        const instruments = Object.fromEntries(
            Object.entries(meta.instruments)
                .sort(([a], [b]) => a.localeCompare(b))
                .map(([name, inst]) => [
                    name,
                    {
                        shape: inst.shape,
                        sustain: inst.sustain !== undefined && inst.sustain.loopMode !== 'one-shot',
                        nominals: inst.notes.map(note => note.nominal),
                        soundings: inst.notes.map(note => note.sounding),
                        assigned: inst.notes.flatMap((note, button) => (note.pitched ? [] : [button])),
                    },
                ])
        )
        const defaultName = meta.gameJson.instruments.list[0]
        return [id, {
            storageId: meta.gameJson.storageId,
            tempoChangers: meta.gameJson.composer.tempoChangers.map(changer => changer.changer),
            defaultInstrument: defaultName,
            canonicalShape: meta.instruments[defaultName].shape,
            gridColumns: meta.gameJson.notes.perRow,
            canonicalNoteIds: meta.gameJson.notes.canonicalNoteIds,
            shapes,
            instruments,
        }]
    }))
}

describe('the song format package and the app configuration', () => {
    it('know the same games', () => {
        expect([...GAME_IDS]).toEqual(Object.keys(gamesMeta).sort())
    })

    it('agree on every game and tempo changer', () => {
        expect(GAMES).toEqual(rulesFromRegistry())
    })

    it('agree that a composed column stores a tempo changer by its position', () => {
        for (const meta of Object.values(gamesMeta)) {
            meta.gameJson.composer.tempoChangers.forEach((changer, index) => expect(changer.id).toBe(index))
        }
    })
})

describe('the format constants the package restates', () => {
    it('Basepoints', () => {
        expect([...PITCHES]).toEqual([...APP_PITCHES])
    })

    it('note icons', () => {
        expect([...NOTE_ICONS].sort()).toEqual([...defaultInstrumentMap].sort())
    })

    it('the track cap', () => {
        expect(LIMITS.tracks).toBe(BASE_LAYER_LIMIT)
    })

    it('the highest Track Colour a file may store, which the app restates to keep the schemas out of its bundle', () => {
        expect(TRACK_COLOR_STORED_MAX).toBe(LIMITS.maxTrackColor)
    })

    it('the tempo cap of the composer and the chart composer', () => {
        expect(LIMITS.maxBpm).toBe(ComposerSettings.data.bpm.threshold[1])
        expect(LIMITS.maxBpm).toBe(VsrgComposerSettings.data.bpm.threshold[1])
    })

    it('the number of keys a chart may have', () => {
        expect([...VSRG_KEYS]).toEqual(VsrgComposerSettings.data.keys.options)
    })

    it('Judgment Difficulty', () => {
        expect(JUDGMENT_DIFFICULTY).toEqual({min: MIN_VSRG_DIFFICULTY, max: MAX_VSRG_DIFFICULTY})
    })

    it("the window a Chunk's notes sound together in", () => {
        expect(CHUNK_WINDOW_MS).toBe(SIMULTANEOUS_NOTE_THRESHOLD_MS)
    })

    it("a Published Song's ID and version, which the app restates to keep the schemas out of its bundle", () => {
        expect(APP_PUBLISHED_SONG_ID_PATTERN.source).toBe(PUBLISHED_SONG_ID_PATTERN.source)
        expect(APP_PUBLISHED_SONG_ID_PATTERN.flags).toBe(PUBLISHED_SONG_ID_PATTERN.flags)
        expect(PUBLISHED_SONG_VERSION_MAX).toBe(LIMITS.publishedSongVersion)
    })

    it('the shapes inside a Library Receipt and a Last Editor, which the app restates for the same reason', () => {
        const pairs: [RegExp, RegExp][] = [
            [appLibrary.PROFILE_ID_PATTERN, PROFILE_ID_PATTERN],
            [appLibrary.PROFILE_HANDLE_PATTERN, PROFILE_HANDLE_PATTERN],
            [appLibrary.NOTES_FINGERPRINT_PATTERN, NOTES_FINGERPRINT_PATTERN],
            [appLibrary.RECEIPT_KEY_PATTERN, RECEIPT_KEY_PATTERN],
            [appLibrary.RECEIPT_SIGNATURE_PATTERN, RECEIPT_SIGNATURE_PATTERN],
            [appLibrary.RECEIPT_TEXT_REFUSED, RECEIPT_TEXT_REFUSED],
        ]
        for (const [app, format] of pairs) {
            expect(app.source).toBe(format.source)
            expect(app.flags).toBe(format.flags)
        }
        expect(appLibrary.RECEIPT_TEXT_MAX).toBe(LIMITS.receiptTextLength)
    })

    it('the Note Number bounds, around everything the game can voice', () => {
        const span = addressableSpan()
        expect(span.min).toBeGreaterThanOrEqual(LIMITS.minNoteNumber)
        expect(span.max).toBeLessThanOrEqual(LIMITS.maxNoteNumber)
    })
})
