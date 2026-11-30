// The song format package (packages/song-format) holds no hand-written copy of what a game allows:
// scripts/generateGames.ts there writes it from src/lib/games. This fails when the two drift apart -
// a game or an instrument changed and the generation was not run again - and pins the few format
// constants the package restates from the app. To bring the package in line:
//   npm run generate --workspace=packages/song-format
import {describe, expect, it} from 'vitest'
import {
    CHUNK_WINDOW_MS,
    GAME_IDS,
    GAMES,
    JUDGMENT_DIFFICULTY,
    LIMITS,
    NOTE_ICONS,
    PITCHES,
    VSRG_KEYS,
} from '@specy/song-format'
import {gamesMeta} from '$lib/games/registry'
import {PITCHES as APP_PITCHES} from '$core/sharedConfig'
import {BASE_LAYER_LIMIT} from '$core/legacyConfig'
import {SIMULTANEOUS_NOTE_THRESHOLD_MS} from '$core/Songs/duplicateNotes'
import {MAX_VSRG_DIFFICULTY, MIN_VSRG_DIFFICULTY} from '$core/Songs/VsrgSong.svelte'
import {defaultInstrumentMap} from '$core/Songs/ComposedSong.svelte'
import {addressableSpan} from '$core/Songs/noteIds'
import {ComposerSettings, VsrgComposerSettings} from '$core/BaseSettings'

/** What the package needs of each game, read from the app's registry rather than its JSON. */
function rulesFromRegistry() {
    return Object.fromEntries(Object.entries(gamesMeta).map(([id, meta]) => [id, {
        storageId: meta.gameJson.storageId,
        instruments: Object.fromEntries(Object.entries(meta.instruments).map(([name, instrument]) => [
            name,
            instrument.settings === undefined ? {} : {
                settings: Object.fromEntries(Object.entries(instrument.settings).map(([settingId, setting]) => [
                    settingId,
                    {kind: setting.kind, options: setting.options.map(option => option.id)},
                ])),
            },
        ])),
        tempoChangers: meta.gameJson.composer.tempoChangers.map(changer => changer.changer),
    }]))
}

describe('the song format package and the app configuration', () => {
    it('know the same games', () => {
        expect([...GAME_IDS]).toEqual(Object.keys(gamesMeta).sort())
    })

    it('agree on every game, instrument, Instrument Setting and tempo changer', () => {
        expect(GAMES).toEqual(rulesFromRegistry())
    })

    it('agree that a composed column stores a tempo changer by its position', () => {
        for (const meta of Object.values(gamesMeta)) {
            meta.gameJson.composer.tempoChangers.forEach((changer, index) => expect(changer.id).toBe(index))
        }
    })

    it('give every name the package checks room inside its bound', () => {
        for (const meta of Object.values(gamesMeta)) {
            for (const [name, instrument] of Object.entries(meta.instruments)) {
                expect(name.length).toBeLessThanOrEqual(LIMITS.keyLength)
                for (const [settingId, setting] of Object.entries(instrument.settings ?? {})) {
                    expect(settingId.length).toBeLessThanOrEqual(LIMITS.keyLength)
                    for (const option of setting.options) expect(option.id.length).toBeLessThanOrEqual(LIMITS.keyLength)
                }
            }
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

    it('the Note Number bounds, around everything the game can voice', () => {
        const span = addressableSpan()
        expect(span.min).toBeGreaterThanOrEqual(LIMITS.minNoteNumber)
        expect(span.max).toBeLessThanOrEqual(LIMITS.maxNoteNumber)
    })
})
