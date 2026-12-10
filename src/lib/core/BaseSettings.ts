import {isMobile} from "is-mobile"
// same tier as legacyConfig, which reaches for the GameDefinition the same way - this file needs
// one per-game default (the sheet visualizer's note-name type) that legacyConfig does not re-export
import {game} from "$game"
import {
    APP_NAME,
    BASE_THEME_CONFIG,
    INSTRUMENTS,
    type MIDIPreset,
    NOTE_NAME_TYPES,
    type NoteNameType,
    type Pitch,
    PITCHES
} from "$core/legacyConfig"
// MIDIShortcutName relocated to $core/utils/Utilities in Task 5 (this file used to define it
// locally - deleted, see MIDISettings below) - re-imported/re-exported here alongside
// MIDIShortcut; reconcile like Utilities.ts's own note at its definition site.
import {MIDIShortcut} from "./utils/Utilities"
export type {MIDIShortcutName} from "./utils/Utilities"
import type {
    SettingsCheckbox,
    SettingsInstrument,
    SettingsNumber,
    SettingsSelect,
    SettingsSlider
} from "$core/types/SettingsPropriety"
// VsrgSongKeys/VsrgKeyboardLayout hoisted into $core/types.ts by this task (see Step 3 note in
// task-6-brief.md) - VsrgSong.ts (Task 7) and VsrgPlayerKeyboard (UI phase) don't exist yet in
// this tree, so both types are sourced from the single $core/types.ts home instead.
import type {VsrgSongKeys, VsrgKeyboardLayout} from "$core/types"

export type BaseSettings<T> = {
    data: T,
    other: {
        settingVersion: string
    }
}
export type ComposerSettingsDataType = {
    bpm: SettingsNumber
    beatMarks: SettingsSelect<number>
    noteNameType: SettingsSelect<NoteNameType>
    pitch: SettingsSelect<Pitch>
    columnsPerCanvas: SettingsSelect
    reverb: SettingsCheckbox
    autosave: SettingsCheckbox
    syncTabs: SettingsCheckbox
    useKeyboardSideButtons: SettingsCheckbox
    smoothScroll: SettingsCheckbox
    proView: SettingsCheckbox
}
export type ComposerSettingsType = BaseSettings<ComposerSettingsDataType>


export const ComposerSettings = {
    other: {
        settingVersion: APP_NAME + 74,
    },
    data: {
        bpm: {
            name: "composer_bpm",
            tooltip: "composer_bpm_description",
            type: "number",
            songSetting: true,
            increment: 5,
            threshold: [0, 10000],
            value: 220,
            category: "song_settings",
        },
        pitch: {
            name: "composer_base_pitch",
            tooltip: "composer_base_pitch_description",
            type: "select",
            songSetting: true,
            value: "C",
            category: "song_settings",
            options: [...PITCHES]
        },
        beatMarks: {
            name: "composer_beat_marks",
            tooltip: "composer_beat_marks_description",
            type: "select",
            songSetting: false,
            value: 3,
            category: "composer_settings",
            options: [
                3,
                4
            ]
        },
        noteNameType: {
            name: "composer_note_name_type",
            tooltip: "composer_note_name_type_description",
            type: "select",
            songSetting: false,
            category: "composer_settings",
            value: APP_NAME === "Genshin"
                ? isMobile()
                    ? "Do Re Mi"
                    : "Keyboard layout"
                : "Note name",
            options: NOTE_NAME_TYPES
        },
        columnsPerCanvas: {
            name: "composer_columns_per_canvas",
            tooltip: "composer_columns_per_canvas_description",
            type: "select",
            songSetting: false,
            category: "composer_settings",
            value: 35,
            options: [
                20,
                25,
                30,
                35,
                40,
                45,
                50
            ]
        },
        reverb: {
            name: "composer_reverb",
            tooltip: "composer_reverb_description",
            category: "song_settings",
            type: "checkbox",
            songSetting: true,
            value: false,
        },
        autosave: {
            name: "composer_autosave",
            tooltip: "composer_autosave_description",
            type: "checkbox",
            category: "composer_settings",
            songSetting: false,
            value: false,
        },
        useKeyboardSideButtons: {
            name: "composer_use_keyboard_side_buttons",
            tooltip: "composer_use_keyboard_side_buttons_description",
            type: "checkbox",
            category: "composer_settings",
            songSetting: false,
            value: false
        },
        smoothScroll: {
            name: "composer_smooth_scroll",
            tooltip: "composer_smooth_scroll_description",
            type: "checkbox",
            category: "composer_settings",
            songSetting: false,
            value: true
        },
        syncTabs: {
            name: "composer_sync_tabs",
            tooltip: "composer_sync_tabs_description",
            type: "checkbox",
            category: "composer_settings",
            songSetting: false,
            value: false
        },
        //CONTEXT.md: the Pro View / Compressed View toggle. A per-user choice and never a property
        //of the song (`songSetting: false`) — a song opens identically in either view, so this must
        //not travel in a file the way bpm and base pitch do.
        proView: {
            name: "composer_pro_view",
            tooltip: "composer_pro_view_description",
            type: "checkbox",
            category: "composer_settings",
            songSetting: false,
            value: false
        }
    }

} as const satisfies ComposerSettingsType

export type PlayerSettingsDataType = {
    instrument: SettingsInstrument
    pitch: SettingsSelect<Pitch>
    reverb: SettingsCheckbox
    dontSyncSongData: SettingsCheckbox
    noteNameType: SettingsSelect<NoteNameType>
    keyboardSize: SettingsSlider
    keyboardYPosition: SettingsSlider
    noteAnimation: SettingsCheckbox
    metronomeBeats: SettingsNumber
    bpm: SettingsNumber
    metronomeVolume: SettingsSlider
    showVisualSheet: SettingsCheckbox
    numberOfVisualRows: SettingsSelect<number>
    numberOfVisualColumns: SettingsSelect<number>
    loopPractice: SettingsCheckbox
    hidePracticeMode: SettingsCheckbox
    approachSpeed: SettingsNumber
}
export type PlayerSettingsType = BaseSettings<PlayerSettingsDataType>
export const PlayerSettings = {
    other: {
        settingVersion: APP_NAME + 92 //no bump needed for a new instrument or setting: stored blobs are reconciled per setting on load (ADR-0019)
    },
    data: {
        instrument: {
            name: "player_instrument",
            tooltip: "player_instrument_description",
            type: "instrument",
            songSetting: true,
            value: INSTRUMENTS[0],
            volume: 100,
            options: [...INSTRUMENTS],
            category: "song_settings",
        },
        pitch: {
            name: "player_pitch",
            tooltip: "player_pitch_description",
            type: "select",
            songSetting: true,
            value: "C",
            category: "song_settings",
            options: [...PITCHES]
        },
        bpm: {
            name: "player_bpm",
            tooltip: "player_bpm_description",
            type: "number",
            songSetting: true,
            increment: 5,
            threshold: [0, 10000],
            value: 220,
            category: "song_settings",
        },
        metronomeBeats: {
            name: "player_metronome_beats",
            tooltip: "player_metronome_beats_description",
            type: "number",
            songSetting: false,
            increment: 1,
            value: 4,
            threshold: [0, 16],
            category: "player_settings",
        },
        metronomeVolume: {
            name: "player_metronome_volume",
            tooltip: "player_metronome_volume_description",
            type: "slider",
            songSetting: false,
            value: 50,
            category: "player_settings",
            threshold: [0, 120]
        },
        reverb: {
            name: "player_reverb",
            tooltip: "player_reverb_description",
            type: "checkbox",
            songSetting: true,
            value: false,
            category: "song_settings",
        },
        //OFF by default: a loaded song sounds as it was saved. ON, the run plays the song on the
        //user's own instrument, Basepoint and reverb instead (songRetarget.ts, ADR-0007 addendum
        //2026-10-04) - on the same keys, so what was written is not what is heard, hence the note.
        //`songSetting: false`: it is the listener's choice and never travels in a song.
        dontSyncSongData: {
            name: "player_dont_sync_song_data",
            tooltip: "player_dont_sync_song_data_description",
            type: "checkbox",
            songSetting: false,
            value: false,
            category: "song_settings",
            notes: [
                {kind: "warning", text: "player_dont_sync_song_data_warning", when: true}
            ]
        },
        noteNameType: {
            name: "player_note_name_type",
            tooltip: "player_note_name_type_description",
            type: "select",
            songSetting: false,
            category: "player_settings",
            value: APP_NAME === "Genshin"
                ? isMobile()
                    ? "Do Re Mi"
                    : "Keyboard layout"
                : "Note name",

            options: NOTE_NAME_TYPES
        },
        keyboardSize: {
            name: "player_keyboard_size",
            tooltip: "player_keyboard_size_description",
            type: "slider",
            songSetting: false,
            value: 100,
            category: "player_settings",
            threshold: [80, 150]
        },
        keyboardYPosition: {
            name: "player_keyboard_y_position",
            tooltip: "player_keyboard_y_position_description",
            type: "slider",
            songSetting: false,
            value: -20,
            category: "player_settings",
            threshold: [-60, 180]
        },
        noteAnimation: {
            name: "player_note_animation",
            tooltip: "player_note_animation_description",
            type: "checkbox",
            category: "player_settings",
            songSetting: false,
            value: false
        },
        showVisualSheet: {
            name: "player_show_visual_sheet",
            tooltip: "player_show_visual_sheet_description",
            type: "checkbox",
            songSetting: false,
            value: true,
            category: "player_practice_settings",
        },
        approachSpeed: {
            name: "player_approach_speed",
            tooltip: "player_approach_speed_description",
            type: "number",
            increment: 50,
            songSetting: false,
            value: 1500,
            category: "player_practice_settings",
            threshold: [0, 5000]
        },
        numberOfVisualRows: {
            name: "player_number_of_visual_rows",
            tooltip: "player_number_of_visual_rows_description",
            type: "select",
            songSetting: false,
            value: 2,
            category: "player_practice_settings",
            options: [
                1,
                2,
                3,
                4,
                5
            ]
        },

        numberOfVisualColumns: {
            name: "player_number_of_visual_columns",
            tooltip: "player_number_of_visual_columns_description",
            type: "select",
            songSetting: false,
            value: 5,
            category: "player_practice_settings",
            options: [
                3,
                4,
                5,
                6,
                7,
                8,
            ]
        },
        loopPractice: {
            name: "player_loop_practice",
            tooltip: "player_loop_practice_description",
            type: "checkbox",
            songSetting: false,
            value: false,
            category: "player_practice_settings",
        },
        hidePracticeMode: {
            name: "player_hide_practice_notes",
            tooltip: "player_hide_practice_notes_description",
            type: "checkbox",
            songSetting: false,
            value: false,
            category: "player_practice_settings",
        }
    }
} as const satisfies PlayerSettingsType

export const MIDISettings = {
    settingVersion: APP_NAME + 7,
    enabled: false,
    selectedPreset: 'default',
    presets: {} as Record<string, MIDIPreset>,
    shortcuts: [
        new MIDIShortcut('toggle_play', -1),
        new MIDIShortcut('next_column', -1),
        new MIDIShortcut('previous_column', -1),
        new MIDIShortcut('add_column', -1),
        new MIDIShortcut('remove_column', -1),
        new MIDIShortcut('change_layer', -1),
        //ADR-0013. Added WITHOUT bumping settingVersion above: a version change throws the whole
        //blob away, taking every preset and every bound key with it, for what is only a longer
        //list. SettingsService.getMIDISettings backfills a stored blob with the rows it lacks
        //instead, which is what makes these reachable for users who already have one.
        new MIDIShortcut('undo', -1),
        new MIDIShortcut('redo', -1)
    ]
}
export type MidiSettingsType = typeof MIDISettings


/**
 * The App's default theme, Midnight Gold. The theme it replaced is still offered as "Classic"
 * (defaultThemes.ts), and a theme a person makes starts from this one (BaseTheme).
 */
export const ThemeSettings = {
    editable: false,
    id: null,
    type: 'theme',
    other: {
        backgroundImageMain: '',
        backgroundImageComposer: '',
        name: 'Midnight Gold',
    },
    data: {
        background: {
            name: 'background',
            css: 'background',
            value: '#151b2b',
            text: BASE_THEME_CONFIG.text.light
        },
        primary: {
            name: 'primary',
            css: 'primary',
            value: '#222b40',
            text: BASE_THEME_CONFIG.text.light
        },
        secondary: {
            name: 'secondary',
            css: 'secondary',
            value: '#8e7c58',
            // light, as ThemeProvider.set works it out for this value (a dark colour by `isDark`)
            text: BASE_THEME_CONFIG.text.light
        },
        accent: {
            name: 'accent',
            css: 'accent',
            value: '#d9b26a',
            text: BASE_THEME_CONFIG.text.dark
        },
        composer_accent: {
            name: 'composer_accent',
            css: 'composer-accent',
            value: '#3a9e98',
            text: BASE_THEME_CONFIG.text.dark
        },
        icon_color: {
            name: 'icon_color',
            css: 'icon-color',
            value: '#e8cf96',
            text: BASE_THEME_CONFIG.text.dark
        },
        menu_background: {
            name: 'menu_background',
            css: 'menu-background',
            value: '#efe6d4',
            text: BASE_THEME_CONFIG.text.dark
        },
        note_background: {
            name: 'note_background',
            css: 'note-background',
            // Sky's is halfway between its earlier #2a3550 and the primary, #222b40
            value: game.features.hasNoteFrame ? '#1f2940' : '#263048',
            text: BASE_THEME_CONFIG.text.light
        },
        composer_main_layer: {
            name: "composer_main_layer",
            css: "composer-main-layer",
            value: "#e8cf96",
            text: BASE_THEME_CONFIG.text.dark
        },
        composer_secondary_layer: {
            name: "composer_secondary_layer",
            css: "composer-secondary-layer",
            value: "#7fb0d9",
            text: BASE_THEME_CONFIG.text.dark
        }
    }
}


export type VsrgComposerSettingsDataType = {
    keys: SettingsSelect<VsrgSongKeys>
    bpm: SettingsNumber
    pitch: SettingsSelect<Pitch>
    isVertical: SettingsCheckbox
    autosave: SettingsCheckbox
    maxFps: SettingsSelect<number>
    difficulty: SettingsSelect<number>
    scrollSnap: SettingsCheckbox
}
export type VsrgComposerSettingsType = BaseSettings<VsrgComposerSettingsDataType>
export const VsrgComposerSettings = {
    other: {
        settingVersion: APP_NAME + 16
    },
    data: {
        keys: {
            name: "vsrg_composer_keys",
            tooltip: "vsrg_composer_keys_description",
            type: "select",
            songSetting: true,
            value: 6,
            category: "song_settings",
            options: [
                4,
                6,
            ]
        },
        bpm: {
            name: "vsrg_composer_bpm",
            tooltip: "vsrg_composer_bpm_description",
            type: "number",
            songSetting: true,
            increment: 5,
            threshold: [0, 10000],
            value: 220,
            category: "song_settings",
        },
        pitch: {
            name: "vsrg_composer_pitch",
            tooltip: "vsrg_composer_pitch_description",
            type: "select",
            songSetting: true,
            value: "C",
            category: "song_settings",
            options: [...PITCHES]
        },
        isVertical: {
            name: "vsrg_composer_is_vertical",
            tooltip: "vsrg_composer_is_vertical_description",
            type: "checkbox",
            songSetting: false,
            value: false,
            category: "editor_settings",
        },
        maxFps: {
            name: "vsrg_composer_max_fps",
            tooltip: "vsrg_composer_max_fps_description",
            type: "select",
            songSetting: false,
            value: 48,
            category: "editor_settings",
            options: [
                24,
                30,
                48,
                60,
                90,
                120
            ]
        },
        scrollSnap: {
            name: "vsrg_scroll_snap",
            tooltip: "vsrg_scroll_snap_description",
            type: "checkbox",
            category: "editor_settings",
            songSetting: false,
            value: false,
        },
        autosave: {
            name: "vsrg_composer_autosave",
            tooltip: "vsrg_composer_autosave_description",
            type: "checkbox",
            category: "editor_settings",
            songSetting: false,
            value: false,
        },
        difficulty: {
            name: "vsrg_composer_difficulty",
            tooltip: "vsrg_composer_difficulty_description",
            type: "select",
            songSetting: true,
            value: 5,
            category: "song_settings",
            options: new Array(10).fill(0).map((_, i) => i + 1)
        },
    }
} as const satisfies VsrgComposerSettingsType

export type VsrgPlayerSettingsDataType = {
    scrollSpeed: SettingsSelect<number>
    timingOffset: SettingsNumber
    missSounds: SettingsCheckbox
    maxFps: SettingsSelect<number>
    keyboardLayout: SettingsSelect<VsrgKeyboardLayout>
    offset: SettingsNumber
    horizontalOffset: SettingsSlider
    verticalOffset: SettingsSlider
}
export type VsrgPlayerSettingsType = BaseSettings<VsrgPlayerSettingsDataType>
export const VsrgPlayerSettings = {
    other: {
        settingVersion: APP_NAME + 8
    },
    data: {
        //how fast the notes fall, as the rhythm games say it: 1x is the old 2000ms "approaching time"
        //(VSRG_BASE_APPROACH_MS), 2x half of it. A new key rather than a retyped `approachTime`
        //(ADR-0019): a stored approach time is dropped and the speed starts at 1x, since a time in
        //ms is no speed and no option here would hold it
        scrollSpeed: {
            name: "vsrg_player_scroll_speed",
            tooltip: "vsrg_player_scroll_speed_description",
            type: "select",
            songSetting: false,
            value: 1,
            category: "player_settings",
            suffix: "×",
            options: [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4]
        },
        //how much earlier than they land the person's presses are taken to be, in ms: positive for
        //one judged late when they pressed on time (the delay of a touch screen, a habit). Set by
        //the timing helper and by the results' suggestion, or by hand
        timingOffset: {
            name: "vsrg_player_timing_offset",
            tooltip: "vsrg_player_timing_offset_description",
            type: "number",
            songSetting: false,
            increment: 5,
            threshold: [-300, 300],
            value: 0,
            category: "player_settings",
        },
        //a thud for a press that hits no note, and a falling tone when a long combo ends
        //(VsrgEffectSounds). A new key needs no settingVersion bump (ADR-0019)
        missSounds: {
            name: "vsrg_player_miss_sounds",
            tooltip: "vsrg_player_miss_sounds_description",
            type: "checkbox",
            songSetting: false,
            value: true,
            category: "player_settings",
        },
        maxFps: {
            name: "vsrg_player_max_fps",
            tooltip: "vsrg_player_max_fps_description",
            type: "select",
            songSetting: false,
            value: 48,
            category: "player_settings",
            options: [
                24,
                30,
                48,
                60,
                90,
                120
            ]
        },
        keyboardLayout: {
            name: "vsrg_player_keyboard_layout",
            tooltip: "vsrg_player_keyboard_layout_description",
            type: "select",
            songSetting: true,
            value: 'line',
            category: "player_settings",
            options: [
                'circles',
                'line'
            ]
        },
        offset: {
            name: "vsrg_player_offset",
            tooltip: "vsrg_player_offset_description",
            type: "number",
            songSetting: true,
            increment: 2,
            threshold: [-1000, 1000],
            value: 0,
            category: "player_settings",
        },
        verticalOffset: {
            name: "vsrg_player_vertical_offset",
            tooltip: "vsrg_player_vertical_offset_description",
            type: "slider",
            songSetting: false,
            value: -0,
            category: "layout_settings",
            threshold: [-40, 40]
        },
        horizontalOffset: {
            name: "vsrg_player_horizontal_offset",
            tooltip: "vsrg_player_horizontal_offset_description",
            type: "slider",
            songSetting: false,
            value: 0,
            category: "layout_settings",
            threshold: [-40, 40]
        },
    }
} as const satisfies VsrgPlayerSettingsType
export type ZenKeyboardSettingsDataType = {
    instrument: SettingsInstrument
    pitch: SettingsSelect<Pitch>
    reverb: SettingsCheckbox
    noteNameType: SettingsSelect<NoteNameType>
    keyboardSize: SettingsSlider
    keyboardYPosition: SettingsSlider
    keyboardSpacing: SettingsSlider
    metronomeBeats: SettingsNumber
    metronomeVolume: SettingsSlider
    metronomeBpm: SettingsNumber
}
export type ZenKeyboardSettingsType = BaseSettings<ZenKeyboardSettingsDataType>

export type SheetVisualizerSettingsDataType = {
    noteNameType: SettingsSelect<NoteNameType>
    mergeEmptySpaces: SettingsCheckbox
    multiColorRows: SettingsCheckbox
    framesPerRow: SettingsNumber
    listenSpeed: SettingsSelect<number>
    playhead: SettingsCheckbox
}
export type SheetVisualizerSettingsType = BaseSettings<SheetVisualizerSettingsDataType>

export const SheetVisualizerSettings = {
    other: {
        settingVersion: APP_NAME + 2
    },
    data: {
        noteNameType: {
            name: "sheet_visualizer_note_name_type",
            tooltip: "sheet_visualizer_note_name_type_description",
            type: "select",
            songSetting: false,
            category: "sheet_visualizer_settings",
            //No Text keeps the sheet unlabeled until the user chooses a name type.
            value: game.settings.defaultNoteNameType.sheetVisualizer,
            options: NOTE_NAME_TYPES
        },
        mergeEmptySpaces: {
            name: "sheet_visualizer_merge_empty_spaces",
            tooltip: "sheet_visualizer_merge_empty_spaces_description",
            type: "checkbox",
            songSetting: false,
            category: "sheet_visualizer_settings",
            value: false
        },
        multiColorRows: {
            name: "sheet_visualizer_different_color_rows",
            tooltip: "sheet_visualizer_different_color_rows_description",
            type: "checkbox",
            songSetting: false,
            category: "layout_settings",
            value: false
        },
        framesPerRow: {
            name: "sheet_visualizer_per_row",
            tooltip: "sheet_visualizer_per_row_description",
            type: "number",
            songSetting: false,
            category: "layout_settings",
            increment: 1,
            //the upper bound is a guard against a value that renders unreadably narrow frames; the
            //page ALSO refuses an increase once the frames it has measure under 50px, which is the
            //check the old +/- buttons carried and which no static threshold can express
            threshold: [1, 30],
            value: 7
        },
        //how fast Listen plays the sheet, as the Player's speeds go; also picked beside Listen. A new
        //key needs no settingVersion bump: stored blobs are reconciled per setting (ADR-0019)
        listenSpeed: {
            name: "sheet_visualizer_listen_speed",
            tooltip: "sheet_visualizer_listen_speed_description",
            type: "select",
            songSetting: false,
            category: "sheet_visualizer_settings",
            suffix: "×",
            value: 1,
            options: [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2]
        },
        //how a sheet follows a listen, here and on the Song Library's song page (SheetFollow,
        //sheetFollow.svelte.ts). Off: the frame being heard is marked, a rest's empty frame too, so
        //the mark steps through every frame at the song's pace, as the sheets followed a listen
        //before the playhead came (the owner, 2026-12-10). On: the playhead (SheetPlayhead.svelte)
        //moves along the frames at the song's pace and only a frame with notes is marked, the mark
        //staying on the last one heard through a rest (the owner, 2026-12-09). Off until the person
        //turns it on (the owner, 2026-12-10). A new key: no settingVersion bump (ADR-0019)
        playhead: {
            name: "sheet_visualizer_playhead",
            tooltip: "sheet_visualizer_playhead_description",
            type: "checkbox",
            songSetting: false,
            category: "sheet_visualizer_settings",
            value: false
        }
    }

} as const satisfies SheetVisualizerSettingsType

export const ZenKeyboardSettings = {
    other: {
        settingVersion: APP_NAME + 36 //no bump needed for a new instrument or setting: stored blobs are reconciled per setting on load (ADR-0019)
    },
    data: {
        instrument: {
            name: "zen_instrument",
            tooltip: "zen_instrument_description",
            type: "instrument",
            songSetting: false,
            value: INSTRUMENTS[0],
            volume: 100,
            options: [...INSTRUMENTS],
            category: "keyboard",
        },
        pitch: {
            name: "zen_pitch",
            tooltip: "zen_pitch_description",
            type: "select",
            songSetting: false,
            value: "C",
            category: "keyboard",
            options: [...PITCHES]
        },
        metronomeBeats: {
            name: "zen_metronome_beats",
            tooltip: "zen_metronome_beats_description",
            type: "number",
            songSetting: false,
            increment: 1,
            value: 4,
            threshold: [0, 16],
            category: "metronome",
        },
        metronomeVolume: {
            name: "zen_metronome_volume",
            tooltip: "zen_metronome_volume_description",
            type: "slider",
            songSetting: false,
            value: 50,
            category: "metronome",
            threshold: [0, 120]
        },
        metronomeBpm: {
            name: "zen_metronome_bpm",
            tooltip: "zen_metronome_bpm_description",
            type: "number",
            songSetting: false,
            value: 200,
            increment: 5,
            category: "metronome",
            threshold: [0, 10000]
        },
        reverb: {
            name: "zen_reverb",
            tooltip: "zen_reverb_description",
            type: "checkbox",
            songSetting: false,
            value: false,
            category: "keyboard",
        },
        noteNameType: {
            name: "zen_note_name_type",
            tooltip: "zen_note_name_type_description",
            type: "select",
            songSetting: false,
            category: "keyboard",
            value: APP_NAME === "Genshin"
                ? isMobile()
                    ? "Do Re Mi"
                    : "Keyboard layout"
                : "No Text",

            options: NOTE_NAME_TYPES
        },
        keyboardSize: {
            name: "zen_keyboard_size",
            tooltip: "zen_keyboard_size_description",
            type: "slider",
            songSetting: false,
            value: 100,
            category: "keyboard",
            threshold: [70, 170]
        },
        keyboardYPosition: {
            name: "zen_keyboard_y_position",
            tooltip: "zen_keyboard_y_position_description",
            type: "slider",
            songSetting: false,
            value: 0,
            category: "keyboard",
            threshold: [-100, 100]
        },
        keyboardSpacing: {
            name: "zen_keyboard_spacing",
            tooltip: "zen_keyboard_spacing_description",
            type: "slider",
            songSetting: false,
            value: 0.35,
            step: 0.01,
            category: "keyboard",
            threshold: [0.15, 1]
        }
    }
} as const satisfies ZenKeyboardSettingsType
