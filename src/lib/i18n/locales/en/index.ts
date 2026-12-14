import type { InstrumentName } from '$core/types';
import type { MIDIShortcutName } from '$core/utils/Utilities';
import type { NoteNameType } from '$core/legacyConfig';
import type { SettingsCategory } from '$core/types/SettingsPropriety';
//TODO please look at the /public/locales folder to see the available languages

export const i18n_en = {
  analytics: {
    description:
      'Google Analytics uses cookies to count page views and actions such as playing a song. You can change your choice on the Privacy page. Choose Continue to leave analytics off.',
    allow_and_continue: 'Allow and continue',
    continue: 'Continue',
  },
  feedback: {
    open: 'Feedback and help',
    bug: 'Report a bug',
    suggestion: 'Suggestion',
    feedback: 'Other feedback',
    help: 'Ask for help',
    category: 'Category',
    title: 'Title',
    description: 'Description',
    email: 'Email for replies (optional)',
    link: 'Link my account ({{name}}) to this message',
    attach: 'Attach files',
    limits: 'Up to {{max}} files, {{mb}} MB in total.',
    send: 'Send',
    sent: 'Message sent',
    reference: 'Keep this reference number if you contact us again.',
    invalid_file: 'Check the file name, format and contents. Empty files aren’t accepted.',
    invalid: 'Check the title, description and email address.',
    account_error:
      'We couldn’t verify your account. Check which account you’re using or send without linking it.',
    wait: 'Too many requests. Please wait a few minutes before trying again.',
    changed: 'This message has changed. Check the details before sending it again.',
    failed: 'We couldn’t confirm delivery. Try again with the same message.',
    recovery: 'Something went wrong. You can download your songs here or report a bug privately.',
    raw_logs: 'These logs can contain private details. Check them before sharing a copy.',
  },
  logs: {
    update_available:
      'There is a new version of the app available, do you want to reload to update? Make sure you close/refresh other tabs of the app',
    // Under toast:update_available, when a newer version of the app is out and changing page could
    // not load it by itself.
    update_reload: 'Reload to use the new version of the app.',
    // Under toast:update_available, when part of the page could not load because the app was
    // updated since the page was opened.
    update_part_not_loaded:
      'Part of this page could not load because the app was updated. Reload to use the new version.',
    error_with_the_app: 'There was an error with the app!',
    loading_instruments: 'Loading instruments...',
    loading_song: 'Loading song...',
    could_not_find_song: 'Could not find song',
    error_loading_instrument: 'There was an error loading the instrument',
    error_loading_song: 'There was an error loading the song',
    error_loading_theme: 'There was an error loading the theme',
    error_opening_file: 'There was an error opening this file',
    error_downloading_audio:
      'There was an error downloading the audio, maybe the song is too long?',
    song_downloaded: 'Song downloaded',
    rendering_song_audio: 'Rendering audio... {{percentage}}%',
    encoding_song_audio: 'Encoding audio file...',
    song_audio_exported: 'Audio exported',
    error_exporting_song_audio: 'There was an error exporting the audio',
    exporting_unsaved_song:
      'This song has never been saved, the audio will be exported from what is currently open',
    error_downloading_song: 'Error downloading song',
    error_downloading_songs: 'Error downloading songs',
    error_importing_file: `Error importing file "{{file_name}}"`,
    error_importing_file_generic: 'Error importing file',
    error_importing_invalid_format: `Error importing file, invalid format`,
    song_backup_downloaded: 'Song backup downloaded',
    // Shown after a download whose legacy sheet fields (the copy third-party sheet tools read,
    // ADR-0007 addendum) had to leave notes out. The downloaded file itself is complete.
    old_format_export_dropped_notes:
      '{{count}} note(s) could not be included for older sheet tools (they have no position on the default instrument). Your file still has every note.',
    no_songs_to_backup: 'There are no songs to backup',
    no_empty_name: 'Please write a non empty name',
    cloned_song: `Cloned song: "{{song_name}}"`,
    converting_recorded_to_composed_warning:
      'Converting recorded song to composed, audio might not be accurate',
    suggest_backup:
      "You haven't backed up your songs in a while, remember to download the backup sometimes!",
    storage_persisted: 'Persistent storage permission allowed', //persisted means that the browser won't delete the data
    storage_persisted_error: 'There was an error with setting up persistent storage',
    importing_files: 'Importing files...',
    could_not_load_song: 'Could not load song',

    song_added_to_folder: `Song "{{song_name}}" added to the {{folder_name}} folder`,
    error_importing_files: 'Error importing files',
    n_things_failed_to_import: '{{n}} things failed to import',
    imported_n_songs: `Imported {{n}} songs`,
    imported_n_folders: `Imported {{n}} folders`,
    imported_n_themes: `Imported {{n}} themes`,
    // number is a count, already written in the language of the page. "Already on this device" is
    // what made the import leave them out: importing a backup again adds only what is missing.
    'skipped_songs_already_here+one': 'Skipped {{number}} song already on this device',
    'skipped_songs_already_here+other': 'Skipped {{number}} songs already on this device',
    'skipped_folders_already_here+one': 'Skipped {{number}} folder already on this device',
    'skipped_folders_already_here+other': 'Skipped {{number}} folders already on this device',
    'skipped_themes_already_here+one': 'Skipped {{number}} theme already on this device',
    'skipped_themes_already_here+other': 'Skipped {{number}} themes already on this device',
    error_importing_song: `Error importing song "{{song_name}}"`,
    error_importing_folder: `Error importing folder "{{folder_name}}"`,
    error_importing_theme: `Error importing theme "{{theme_name}}"`,
    error_importing_unknown_file: `Error importing unknown file "{{file_name}}"`,
    unknown_file_type: 'Unknown file type',
    encrypted_sheet_not_supported: `This sheet is encrypted and can't be imported, export it again without encryption`,
    imported_theme: `Imported theme "{{theme_name}}"`,
    imported_folder: `Imported folder "{{folder_name}}"`,
    imported_song: `Imported {{song_type}} song "{{song_name}}"`,
    converted_song_stranded_notes:
      'Some notes might not play as they are not supported by some instruments',
    // Several MIDI, audio or video files were picked or dropped at once; the composer's importer
    // converts one file at a time, so only the first was opened in it.
    only_first_file_opened_in_composer: `Only "{{file_name}}" was opened in the composer. Open the other files one at a time.`,

    changing_language: 'Changing language...',
    error_changing_language: 'Error changing language',
  },
  question: {
    unsaved_song_save: `You have unsaved changes to the song: "{{song_name}}" do you want to save now? UNSAVED CHANGES WILL BE LOST`,
    enter_song_name: "Write the song's name",
    enter_folder_name: "Write the folder's name",
    ask_song_name_cancellable: 'Write the song name, press cancel to ignore',
    // Audio recordings are not stored anywhere, they are downloaded straight away: cancelling
    // here throws the take away, unlike the note recording prompt above which only skips saving.
    ask_audio_recording_name_cancellable:
      'Write the file name, press cancel to discard the recording',
    pick_audio_export_format: 'Which audio format do you want to export?',
    // The words shown in a question's empty text field, greyed out, until something is written:
    // they say what to write there. prompt_placeholder is for a question that names none.
    prompt_placeholder: 'Write here',
    folder_name_placeholder: 'Folder name',
    song_name_placeholder: 'Song name',
    theme_name_placeholder: 'Theme name',
    preset_name_placeholder: 'Preset name',
    file_name_placeholder: 'File name',
  },
  confirm: {
    delete_song: `Are you sure you want to delete the song "{{song_name}}"?`,
    // Asked before deleting the songs selected in a list of songs. number is how many.
    'delete_songs+one': 'Delete {{number}} song?',
    'delete_songs+other': 'Delete {{number}} songs?',

    confirm_import_opened_file: `You opened the files "{{files_names}}", do you want to import it?`,
  },
  common: {
    warning: 'Warning',
    error: 'Error',
    success: 'Success',
    cancel: 'Cancel',
    close: 'Close',
    // A button that reloads the page.
    reload: 'Reload',
    save: 'Save',
    delete: 'Delete',
    edit: 'Edit',
    create: 'Create',
    add: 'Add',
    remove: 'Remove',
    yes: 'Yes',
    no: 'No',
    ok: 'Ok',
    done: 'Done', //closes a panel whose edits already applied
    on: 'On',
    off: 'Off',
    help: 'Help',
    color: 'Color',
    change: 'Change',
    reverb: 'Reverb',
    undo: 'Undo',
    redo: 'Redo', //the opposite of undo: re-applies the change that was just undone
    confirm: 'Confirm',
    loading: 'Loading',
    privacy: 'Privacy',
    legal_links: 'Legal',
    terms_of_service: 'Terms of Service',
    copyright_and_legal: 'Copyright & Legal Takedown',
    donate: 'Donate',
    open: 'Open',
    play: 'Play',
    record: 'Record', //start recording
    stop: 'Stop',
    erase: 'Erase',
    copy: 'Copy',
    cut: 'Cut', //as in cut and paste: the notes are moved where they are pasted
    paste: 'Paste',
    pause: 'Pause',
    settings: 'Settings',
    search: 'Search',
    rename: 'Rename',
    create_song: 'Create song',
    select_song: 'Select song',
    edit_song: 'Edit song',
    none: 'None',
    instrument: 'Instrument',
    download: 'Download',
    download_midi: 'Download MIDI',
    pitch: 'Pitch', //audio pitch
    bpm: 'Tempo (BPM)',
    connect: 'Connect',
    import: 'Import',
    border: 'Border',
    line: 'Line',
    circle: 'Circle',
    reset: 'Reset',
    add_new_instrument: 'Add new instrument',
    new: 'New',
    //screen-reader names for the shared number stepper's two buttons, which show only a glyph
    increment: 'Increment',
    decrement: 'Decrement',
  },
  home: {
    app_description: 'An app where you can create, practice and play songs for {{APP_NAME}}',
    add_to_home_screen:
      'To have the webapp in fullscreen, please add the website to the home screen.',
    clear_cache_warning:
      'Clearing your browser cache / storage might delete your songs, make sure you make backups',
    persistent_storage_button:
      "Click the button below to make sure that your browser won't delete your songs if you lack storage",
    privacy_policy: 'We count how the app is used.',
    no_affiliation: 'This app is not affiliated with {{company_name}}, it is a fan made app.',
    composer_description:
      'Create or edit songs with a fully fledged music composer. Also with MIDI.',
    player_description:
      'Play, download, record and import songs. Learn a song with approaching circle mode and practice mode.',
    cache_cleared: 'Cache cleared',
    error_clearing_cache: 'Error clearing cache',
    close_home_menu: 'Close home menu',
    composer_name: 'Composer',
    // The page that plays the person's songs and lets them practice them (its modes are Play,
    // Practice and Approach); the code and its address still call it the Player. The name is what
    // the person does there, play songs and practice them, so translate it as that, not as a
    // music player.
    player_name: 'Play & Practice',
    vsrg_composer_name: 'VSRG Composer',
    donate_name: 'Donate',
    vsrg_player_name: 'VSRG Player',
    zen_keyboard_name: 'Zen Keyboard',
    sheet_visualizer_name: 'Sheet Visualizer',
    // Page <title> text (documentTitle adds " | <game title>"). Each names the game so a search for
    // that game finds the tool. {{APP_NAME}} is the active game's display name.
    player_title: 'Play & Practice - learn to play {{APP_NAME}} songs',
    vsrg_player_title: 'VSRG Player - play {{APP_NAME}} songs as a rhythm game',
    zen_keyboard_title: 'Zen Keyboard - play {{APP_NAME}} instruments freely',
    composer_title: 'Composer - write and edit {{APP_NAME}} songs',
    vsrg_composer_title: 'VSRG Composer - make rhythm game beatmaps for {{APP_NAME}} songs',
    sheet_visualizer_title: 'Sheet Visualizer - read and print {{APP_NAME}} sheets',
    donate_title: 'Donate - support the development of {{APP_NAME}} Music',
    changelog_title: "Changelog V{{version}} - what's new in {{APP_NAME}} Music",
    keybinds_title: 'Keybinds and MIDI - set up keyboard and MIDI input for {{APP_NAME}} Music',
    themes_title: 'Themes - customize the look of {{APP_NAME}} Music',
    backup_title: 'Backup - save and restore your {{APP_NAME}} songs',
    themes_name: 'Themes',
    blog_and_guides_name: 'Blog, Guides & Partners',
    keybinds_or_midi_name: 'Keybinds / MIDI',
    keybinds_name: 'Keybinds',
    partners_name: 'Partners',
    backup_name: 'Backup',
    changelog_name: 'Changelog',
    other_apps_name: 'Other Apps',
    scale: 'Scale',
    rights: '© 2026 Specy. {{company_name}} content belongs to {{company_name}}.',
    hide_on_open: 'Hide on open',
    beta: 'Beta',
    about_to_leave_warning: `You are about to leave the app to go to "{{to}}", do you want to continue?`,
    find_out_more: 'Find out more',
    close_promotion: 'Close promotion',
    install_app: 'Install App',
    open_in_landscape: 'Open in landscape',
    rotate_screen:
      'For a better experience, add the website to the home screen, and rotate your device',
    expand_screen: 'Please increase your window size',
    drop_files_here: 'Drop files here',
    new_changes_to_page: 'There are new changes to this page!',
    how_to_install: 'How to add to home screen', //how to install the app using the browser
    title_genshin: 'Genshin Music Nightly - Play and compose Genshin Impact lyre songs',
    title_sky: 'Sky Music Nightly - Play and compose Sky: Children of the Light songs',
    description_genshin:
      'Play Genshin Impact instruments in your browser. Learn songs, record your playing or compose your own music. Import MIDI files and export audio or sheets.',
    description_sky:
      'Play instruments from Sky: Children of the Light in your browser. Learn songs, record your playing or compose your own music. Import MIDI files and export audio or sheets.',
    // THE ABOUT TEXT at the bottom of the home page, one per game. It is MARKDOWN: keep the ##/###
    // headings, paragraph breaks and [text](/path) links (translate the text, never the /paths).
    // Only headings, paragraphs, lists, bold, italic, `code` and links are formatted.
    // Anything else appears as plain text. {{INSTRUMENTS}} becomes the list of
    // the game's instruments (their translated names), {{APP_NAME}} the game's short name.
    about_genshin: [
      '## About {{APP_NAME}} Music Nightly',
      '',
      '{{APP_NAME}} Music Nightly lets you play Genshin Impact instruments in your browser, including the Windsong Lyre, Floral Zither and Vintage Lyre. It’s free and works on computers, phones and tablets. Songs you record or compose are saved in your browser.',
      '',
      '### Playing and learning songs',
      '',
      'In [Play & Practice](/player), you can listen to existing songs and record your own. To learn a song, try the [practice mode](/blog/posts/how-to-use-player), which highlights the next notes and waits for you to press them. Approach mode uses circles to show you when to press a note so you can learn timing.',
      '',
      'Use the [Zen Keyboard](/zen-keyboard) for playing freely, it has a metronome too. It can also send your notes to a MIDI device. You can [connect a MIDI keyboard](/blog/posts/connect-midi-device) to play the instruments here and [customise its keys](/keybinds) if needed.',
      '',
      '### Composing and exporting',
      '',
      'In the [Composer](/composer), you [place notes on a grid](/blog/posts/how-to-use-composer) to write a song. Use multiple layers for different instruments and set the pitch, volume and reverb for each one. When the song is ready, you can export it as a sheet, MIDI, WAV or MP3.',
      '',
      'You can also [import a MIDI file](/composer) to adapt it to the game by [adjusting the notes to fit](/blog/posts/midi-transpose). The [Sheet Visualizer](/sheet-visualizer) shows songs as sheets of notes or as text. You can print a sheet or save it as a PDF.',
      '',
      '### Other tools',
      '',
      'In the [VSRG Composer](/vsrg-composer), you can [make a rhythm beatmap from a song](/blog/posts/how-to-create-a-beatmap). Play the beatmaps in the [VSRG Player](/vsrg-player).',
      '',
      'You can change the colors and background in [Themes](/theme). Use [Backup](/backup) to save your songs and themes together in one file.',
      '',
      '### Instruments',
      '',
      'Available instruments: {{INSTRUMENTS}}.',
      '',
      'Most instruments have 21 keys in three rows of seven, like in Genshin Impact. Some instruments are also sustained so you can keep pressing a note to play it for longer.',
      '',
      'On a computer. You can change the keybinds for the keyboard and the whole app on the [Keybinds](/keybinds) page. On a touch screen, tap the keys to play. The labels on notes can show note names, Do Re Mi, ABC, numbers or keyboard letters.',
      '',
      ' You can change the pitch of an instrument, from C to B, it shifts all the notes up or down. Each layer in the Composer can have its own pitch setting.',
    ].join('\n'),
    about_sky: [
      '## About {{APP_NAME}} Music Nightly',
      '',
      '{{APP_NAME}} Music Nightly lets you play instruments from Sky: Children of the Light in your browser. It’s free and works on computers, phones and tablets. Songs you record or compose are saved in your browser.',
      '',
      '### Playing and learning songs',
      '',
      'In [Play & Practice](/player), you can listen to existing songs and record your own. To learn a song, try the [practice mode](/blog/posts/how-to-use-player), which highlights the next notes and waits for you to press them. Approach mode uses circles to show you when to press a note so you can learn timing.',
      '',
      'Use the [Zen Keyboard](/zen-keyboard) for playing freely, it has a metronome too. It can also send your notes to a MIDI device. You can [connect a MIDI keyboard](/blog/posts/connect-midi-device) to play the instruments here and [customise its keys](/keybinds) if needed.',
      '',
      '### Composing and exporting',
      '',
      'In the [Composer](/composer), you [place notes on a grid](/blog/posts/how-to-use-composer) to write a song. Use multiple layers for different instruments and set the pitch, volume and reverb for each one. When the song is ready, you can export it as a sheet, MIDI, WAV or MP3.',
      '',
      'You can also [import a MIDI file](/composer) to adapt it to the game by [adjusting the notes to fit](/blog/posts/midi-transpose). The [Sheet Visualizer](/sheet-visualizer) shows songs as sheets of notes or as text. You can print a sheet or save it as a PDF.',
      '',
      '### Other tools',
      '',
      'In the [VSRG Composer](/vsrg-composer), you can [make a rhythm beatmap from a song](/blog/posts/how-to-create-a-beatmap). Play the beatmaps in the [VSRG Player](/vsrg-player).',
      '',
      'You can change the colors and background in [Themes](/theme). Use [Backup](/backup) to save your songs and themes together in one file.',
      '',
      '### Instruments',
      '',
      'Available instruments: {{INSTRUMENTS}}.',
      '',
      'Most instruments have 15 keys in three rows of five, like in Sky. Drums, bells and a few other instruments have fewer keys. Some instruments are also sustained so you can keep pressing a note to play it for longer. The Aurora has three vowel sounds to choose from.',
      '',
      'On a computer. You can change the keybinds for the keyboard and the whole app on the [Keybinds](/keybinds) page. On a touch screen, tap the keys to play. The labels on notes can show note names, Do Re Mi, ABC, numbers, keyboard letters or PlayStation and Switch buttons.',
      '',
      ' You can change the pitch of an instrument, from C to B, it shifts all the notes up or down. Each layer in the Composer can have its own pitch setting.',
    ].join('\n'),
  },
  menu: {
    close_menu: 'Close menu',
    fullscreen: 'Full screen',
    leave_fullscreen: 'Leave full screen',
    toggle_menu: 'Toggle menu',
    open_settings_menu: 'Open settings menu',
    open_home_menu: 'Open home menu',
    open_songs_menu: 'Open songs menu',
    open_library_menu: 'Open library menu',
    open_info_menu: 'Open info menu',
    settings: 'Settings',
    song_menu: 'Song menu',
    help: 'Help',
    settings_menu: 'Settings menu',
    song_name: 'Song name',
    go_back: 'Go back',
    play_song: 'Play song',
    invalid_song: 'Invalid song',
    download_song: 'Download song {{song_name}}',
    export_as_audio: 'Export as audio',
    audio_format_wav: 'WAV',
    audio_format_wav_description: 'Highest quality, large file',
    audio_format_mp3: 'MP3',
    audio_format_mp3_description: 'Good quality, smaller file',
    delete_song: 'Delete song {{song_name}}',
    change_app_theme: 'Change app theme',
    download_all_songs_backup: 'Download all songs (backup)',
    connect_midi_keyboard: 'Connect MIDI keyboard',
    import_song_sheet: 'Import song sheet',
    compose_song: 'Compose song',
    select_menu: 'Select a menu',
    create_folder: 'Create folder',
    hint_no_composed_songs: 'No songs here, compose one!',
    hint_no_recorded_songs: 'No songs here, record one!',
    hint_no_songs_in_folder: 'No songs here, add one!',
    folder_empty: 'The folder is empty',
    // In place of the song list until the songs have been read once (and while they cannot be).
    songs_loading: 'Loading your songs…',
    midi_download_warning:
      'If you use MIDI, the song will lose some accuracy, if you want to share the song with others, use the other format (button above). Do you still want to download?',
    confirm_delete_folder: `Are you sure you want to delete the folder "{{folder_name}}"?
            The songs won't be deleted`,
    filter_alphabetical: 'Alphabetical',
    'filter_date-created': 'Date created',
    // The name of the list in a song's "⋯" menu that picks the folder the song is in.
    song_folder: 'Folder',
    // The name of the list in a folder's "⋯" menu that picks how its songs are ordered.
    folder_sort: 'Sort songs',
    open_in_composer: 'Open in Composer',
    recorded: 'Recorded', //recorded songs
    composed: 'Composed', //composed songs
    vsrg: 'VSRG', //vsrg songs, leave as is
    midi: 'MIDI', //midi songs, leave as is
    song_library: 'Library',
    // Selecting several songs in a list of songs to act on them together. select is the first row
    // of a song's "⋯" menu, select_songs a row of a folder's "⋯" menu; both start the selection.
    select: 'Select',
    select_songs: 'Select songs',
    // The bar above the list while selecting. number is how many songs are selected.
    selected_count: '{{number}} selected',
    select_all: 'Select all',
    // Takes the place of select_all once every song listed is selected.
    select_none: 'Select none',
    // The name of the "⋯" button of that bar, for screen readers and as its tooltip.
    selection_actions: 'Actions for selected songs',
    // The button that closes the bar and goes back to the usual list.
    stop_selecting: 'Stop selecting',
    // For screen readers: the checkbox of a song, and the checkbox of a folder that selects all of
    // its songs.
    select_song: 'Select "{{song_name}}"',
    select_folder_songs: 'Select all songs in "{{folder_name}}"',
    // For screen readers, beside the number shown on a closed folder. number is a number of songs.
    folder_selected_count: 'Selected in this folder: {{number}}',
    // The first, unselectable entry of the list of folders in the bar's "⋯" menu.
    move_to_folder: 'Move to folder',
    // Said once the selected songs were moved, downloaded or deleted. number is a number of songs.
    songs_moved_to_folder: 'Songs moved: {{number}}',
    songs_downloaded: 'Songs downloaded: {{number}}',
    songs_deleted: 'Songs deleted: {{number}}',
  },
  settings: {
    toggle_metronome: 'Toggle metronome',
    change_keybinds: 'Change keybinds',
    more_options: 'More options',
    memory_persisted: 'Storage is persisted',
    memory_not_persisted: 'Storage is not persisted',
    memory_persisted_description: ` Your data is persisted in the browser, the browser should not automatically clear it.
                            Always make sure to download a backup sometimes, especially when you will not use the app
                            for a long time`,
    memory_not_persisted_description: `The browser didn't allow to store data persistently, it might happen that you will lose
                            data when cache is automatically cleared. To get persistent storage, add the app to the home
                            screen. If that still doesn't work, make sure you do a backup often`,
    props: {
      composer_bpm: 'Tempo (BPM)',
      composer_bpm_description:
        'Beats per minute, the speed of the song. Usually the BPM inside the app should be 4 times the BPM of the song you are trying to compose',
      composer_base_pitch: 'Base Pitch',
      composer_base_pitch_description: 'The main pitch of the song',
      composer_beat_marks: 'Beat marks',
      composer_beat_marks_description:
        'The number of beats per measure, 3/4 is 3 beats per measure, 4/4 is 4 beats per measure',
      composer_note_name_type: 'Note name type',
      composer_note_name_type_description: 'The type of text which will be written on the note',
      composer_columns_per_canvas: 'Number of visible columns',
      composer_columns_per_canvas_description:
        'How many columns are visible at a time, more columns might cause lag',
      composer_reverb: 'Base reverb (cave mode)',
      composer_reverb_description:
        'Makes it sound like you are in a cave, this is the default value applied to every instrument',
      composer_autosave: 'Autosave changes',
      composer_autosave_description:
        'Autosaves the changes to a song every 5 edits and when you change page/song',
      composer_use_keyboard_side_buttons: 'Put next/previous column buttons around keyboard',
      composer_use_keyboard_side_buttons_description:
        'Puts the buttons to select the next/previous column on the left/right of the keyboard',
      composer_smooth_scroll: 'Smooth scrolling',
      composer_smooth_scroll_description:
        'During playback the canvas glides continuously through each column instead of jumping to the next one, following the tempo changers',
      composer_sync_tabs: 'Autoplay in all tabs (pc only)',
      composer_sync_tabs_description:
        'Advanced feature, it syncs other browser tabs to all play at the same time',
      composer_pro_view: 'PRO composer',
      composer_pro_view_description:
        'Shows every semitone as its own row, with all the notes at their real pitch, and lets you add or remove them by tapping the canvas itself',
      sheet_visualizer_note_name_type: 'Note name type',
      sheet_visualizer_note_name_type_description:
        'Choose which labels appear inside notes; select No Text to hide them',
      sheet_visualizer_merge_empty_spaces: 'Merge empty spaces',
      sheet_visualizer_merge_empty_spaces_description:
        'Joins consecutive empty columns together, making the sheet shorter and easier to read',
      sheet_visualizer_different_color_rows: 'Different color rows',
      sheet_visualizer_different_color_rows_description:
        'Gives each row of the keyboard its own background color, to tell them apart at a glance',
      sheet_visualizer_per_row: 'Frames per row',
      sheet_visualizer_per_row_description:
        'How many frames of the sheet to fit on each row; more frames make each one smaller',
      sheet_visualizer_listen_speed: 'Listening speed',
      sheet_visualizer_listen_speed_description:
        'Plays the song slower or faster when you listen to it, so you can follow every frame',
      sheet_visualizer_playhead: 'Playhead',
      sheet_visualizer_playhead_description:
        "Follow the song's timing with a line that moves along the sheet while you listen",
      player_instrument: 'Instrument',
      player_instrument_description:
        'The main (first) instrument of the player, will also be saved in the song you record',
      player_pitch: 'Pitch',
      player_pitch_description:
        'The pitch of the player, will also be saved in the song you record',
      player_bpm: 'Tempo (BPM)',
      player_bpm_description:
        'Beats per minute, used by the metronome and will be used when converting the song with the composer',
      player_metronome_beats: 'Metronome beats',
      player_metronome_beats_description: 'After how many times a stronger beat is played',
      player_metronome_volume: 'Metronome volume',
      player_metronome_volume_description: 'The volume of the metronome',
      player_reverb: 'Reverb (cave mode)',

      player_number_of_visual_rows: 'Number of rows in visual sheet',
      player_number_of_visual_columns: 'Number of columns in visual sheet',
      player_loop_practice: 'Loop song selection in practice mode',
      player_hide_practice_notes: 'Hide notes in practice mode',
      player_loop_practice_description:
        'When you reach the end of the selected notes in the song in practice mode, it will loop back to the start',
      player_number_of_visual_columns_description:
        'The number of columns in the visual sheet, more columns might cause lag',
      player_number_of_visual_rows_description:
        'The number of rows in the visual sheet, more rows might cause lag',
      player_hide_practice_notes_description:
        'During the practice mode, hide the notes so you can test your memory, the visual sheet will still be visible',

      player_reverb_description: 'Makes it sound like you are in a cave',
      player_dont_sync_song_data: "Don't sync the song's instrument and pitch",
      player_dont_sync_song_data_description:
        'Songs play on your own instrument, pitch and reverb instead of the ones they were saved with, to hear how a song sounds on another instrument',
      // shown under the setting while it is on
      player_dont_sync_song_data_warning:
        "Songs play on the same keys with your instrument and pitch, so they may not sound as intended. Notes on keys your instrument doesn't have stay silent.",
      player_note_name_type: 'Note name type',
      player_note_name_type_description: 'The type of text which will be written on the note',
      player_keyboard_size: 'Keyboard size',
      player_keyboard_size_description: 'Scales the keyboard size',
      player_keyboard_y_position: 'Keyboard vertical position',
      player_keyboard_y_position_description: 'The vertical position of the keyboard',
      player_approach_speed: 'Approach Rate (AR)',
      player_approach_speed_description:
        'The time between when the notes appear and when they reach the end (in ms)',
      player_note_animation: 'Note animation',
      player_note_animation_description:
        'Toggle the animation of the notes (will reduce performance)',
      player_show_visual_sheet: 'Show visual sheet',
      player_show_visual_sheet_description:
        'Show the sheet above the keyboard (might reduce performance)',

      vsrg_composer_keys: 'Keys',
      vsrg_composer_keys_description:
        'How many keys the song has, reducing this value will delete the notes in the extra keys',
      vsrg_composer_bpm: 'Tempo (BPM)',
      vsrg_composer_bpm_description: 'Beats per minute, the speed of the song',
      vsrg_composer_pitch: 'Base pitch',
      vsrg_composer_pitch_description: 'The main pitch of the song',
      vsrg_composer_is_vertical: 'Vertical editor',
      vsrg_composer_is_vertical_description: 'If the editor is set horizontally or vertically',
      vsrg_scroll_snap: 'Snap the scroll to snap point',
      vsrg_scroll_snap_description: 'When scrolling, snap the timestamp to the closest snap point',
      vsrg_composer_autosave: 'Autosave changes',
      vsrg_composer_autosave_description:
        'Autosaves the changes to a song every 5 edits and when you change page/song',
      vsrg_composer_difficulty: 'Difficulty',
      vsrg_composer_difficulty_description:
        'Higher values means the notes need to be pressed more accurately',

      vsrg_player_approach_time: 'Approaching time',
      vsrg_player_approach_time_description:
        'The time between when the notes appear and when they reach the end (in ms)',
      vsrg_player_keyboard_layout: 'Keyboard layout',
      vsrg_player_keyboard_layout_description: 'The keyboard layout of the player',
      vsrg_player_offset: 'Audio Offset',
      vsrg_player_offset_description: 'An offset to the audio if it plays too early/late (in ms)',
      vsrg_player_scroll_speed: 'Scroll speed',
      vsrg_player_scroll_speed_description:
        'At higher speeds, notes fall faster, appear later, and are spaced farther apart',
      vsrg_player_miss_sounds: 'Miss sounds',
      vsrg_player_miss_sounds_description:
        'Play a thud when you tap a lane or press a key with no note to hit, and a falling tone when you lose a combo of 20 or more',
      vsrg_player_timing_offset: 'Timing offset',
      vsrg_player_timing_offset_description:
        'Increase this value if the game judges your presses late when you play on time. At 40 ms, your presses count 40 ms earlier. Use Set up timing to measure your offset.',
      vsrg_player_vertical_offset: 'Vertical position',
      vsrg_player_vertical_offset_description: 'The Vertical offset for the line layout',
      vsrg_player_horizontal_offset: 'Horizontal position',
      vsrg_player_horizontal_offset_description: 'The Horizontal offset for the line layout',

      zen_instrument: 'Instrument',
      zen_instrument_description: 'The main instrument of the keyboard',
      zen_pitch: 'Pitch',
      zen_pitch_description: 'The pitch of the keyboard',
      zen_metronome_beats: 'Metronome beats',
      zen_metronome_beats_description: 'After how many times a stronger beat is played',
      zen_metronome_volume: 'Metronome volume',
      zen_metronome_volume_description: 'The volume of the metronome',
      zen_metronome_bpm: 'Metronome tempo (BPM)',
      zen_metronome_bpm_description: 'The bpm of the metronome',
      zen_reverb: 'Reverb (cave mode)',
      zen_reverb_description: 'Makes it sound like you are in a cave',
      zen_note_name_type: 'Note name type',
      zen_note_name_type_description: 'The type of text which will be written on the note',
      zen_keyboard_size: 'Keyboard size',
      zen_keyboard_size_description: 'Scales the keyboard size',
      zen_keyboard_y_position: 'Vertical position',
      zen_keyboard_y_position_description: 'The vertical position of the keyboard',
      zen_keyboard_spacing: 'Keyboard spacing',
      zen_keyboard_spacing_description: 'The spacing between the notes',
    },
    category: {
      keyboard: 'Keyboard',
      metronome: 'Metronome',
      layout_settings: 'Layout settings',
      player_settings: 'Player settings',
      song_settings: 'Song settings',
      composer_settings: 'Composer settings',
      editor_settings: 'Editor settings',
      player_practice_settings: 'Practice settings',
      sheet_visualizer_settings: 'Sheet settings',
    } satisfies Record<SettingsCategory, string>,
    // THE LABELS ON A SETTINGS <select>'s OWN OPTIONS, keyed by the value the option carries -
    // which is why the keys here read like English prose and must NOT be renamed: they are the
    // stored setting values (NOTE_NAME_TYPES, from each game's config), not display strings.
    // Note name types are the only translated options so far; the other selects offer numbers or
    // pitch names, which need none (the VSRG player's 'circles'/'line' would want its own block).
    // An option with no entry here falls back to its own value, so a locale that skips this block
    // shows exactly what it showed before.
    note_name_types: {
      'Note name': 'Note name', //the note's musical name in the current pitch, e.g. C, D, E
      'Keyboard layout': 'Keyboard layout', //the letter of the QWERTY key that plays the note
      'Your Keyboard layout': 'Your Keyboard layout', //idem, but read from the user's own physical keyboard layout
      'Do Re Mi': 'Do Re Mi', //solfège syllables; usually kept as-is, or written the way the language spells them
      ABC: 'ABC', //letter note names
      'No Text': 'No Text', //nothing written on the note at all
      Playstation: 'Playstation', //the PlayStation controller button that plays the note (name of the console, keep as-is)
      Switch: 'Switch', //the Nintendo Switch controller button that plays the note (name of the console, keep as-is)
      '1 2 3': '1 2 3', //the note's number
      // A note name type with no label here is a compile error: every value a game can put in
      // this select must be translatable. Widen the type if a NON-note-name select ever wants
      // its options translated through this same block.
    } satisfies Record<NoteNameType, string>,
    // What a screen reader says for a key labelled with a controller button's symbol (the
    // PlayStation and Switch note name types). Buttons named by their letters (L1, ZR, A) are read
    // as those letters and need no entry.
    controller_buttons: {
      cross: 'Cross', //the PlayStation ✕ button
      circle: 'Circle', //the PlayStation ○ button
      square: 'Square', //the PlayStation □ button
      triangle: 'Triangle', //the PlayStation △ button
      dpad_up: 'D-pad up', //the directional pad, pressed up
      dpad_down: 'D-pad down',
      dpad_left: 'D-pad left',
      dpad_right: 'D-pad right',
      left_stick_left: 'Left stick left', //the left thumbstick, pushed to the left
      left_stick_right: 'Left stick right', //the left thumbstick, pushed to the right
      right_stick_left: 'Right stick left', //the right thumbstick, pushed to the left
    },
    select_language: 'Select language',
  },

  zen_keyboard: {
    loading_instrument: 'Loading instrument: {{instrument}}...',
  },
  vsrg_composer: {
    edit_chart: 'Edit chart',
    delete_track_question: 'Are you sure you want to remove this track? All notes will be deleted.',
    cannot_delete_last_track: 'Cannot delete last track',
    //under toast:background_song_gone, after an undo or redo brought back a background song that
    //has since been deleted from the library
    background_song_gone: 'It is no longer in your songs, so the chart is shown without it.',
    snap: 'Snap', //this means snapping to a point, like anchoring to it
    background_song: 'Background Song',
    use_as_background: 'Use as background',
    background_song_info: 'You can select one of your songs to be played on the background',
    no_background_song_selected: 'No background song selected',
    instrument_modifiers: 'Instrument modifiers',
    tap: 'Tap',
    hold: 'Hold',
    delete: 'Delete',
    track_name: 'Track name',
    remove_background_song: 'Remove background song',
    click_to_add_time: 'Click to add time',
    click_to_remove_time: 'Click to remove time',
    generate: {
      open: 'Generate beatmap',
      title: 'Generate beatmap',
      source_song: 'Source song',
      level: 'Chart level',
      level_easy: 'Easy',
      level_normal: 'Normal',
      level_hard: 'Hard',
      level_info:
        'The difficulty to aim at. The generator lays a chart, measures how hard it is and retunes until the two agree. It also chooses which part to perform, so changing the level re-ticks the parts below.',
      parts: 'Parts',
      parts_info:
        'The parts the chart plays. A part the chart covers completely is muted, and you perform it; anything else keeps playing in the background while the chart doubles it.',
      part_notes: '{{notes}} notes',
      part_proposed: 'Proposed: {{reasons}}',
      part_will_be_doubled: 'Will be doubled',
      reason_top_voice: 'highest voice',
      reason_varied: 'most varied',
      reason_present: 'plays throughout',
      reason_dense: 'most notes',
      lanes: 'Lanes',
      run: 'Generate',
      roll_again: 'Roll again',
      outcome: 'Result',
      rating: 'Rating: {{rating}}',
      converged: 'Inside the {{level}} range.',
      not_converged: 'Could not reach the {{level}} range, this is the closest it managed to get.',
      performed: 'Performed (muted)',
      doubled: 'Doubled (still playing)',
      nothing: 'None',
      //the generator's seed, worded for players rather than as the term: a roll draws a new one,
      //and the same song with the same settings and the same number gives back the same chart
      seed: 'Version number: {{seed}}',
      failed: 'Could not generate a chart from this song',
      generated_song_name: '{{song_name}} ({{level}})',
    },
  },
  vsrg_player: {
    play_chart: 'Play chart',
    amazing: 'Amazing',
    perfect: 'Perfect',
    great: 'Great',
    good: 'Good',
    bad: 'Bad',
    miss: 'Miss',
    max_combo: 'Max combo', //the highest combo a finished run reached, shown in place of the live one
    grade: 'Grade', //label above the letter (S+/S/A...) a finished run earned
    accuracy: 'Accuracy',
    retry: 'Retry',
    paused: 'Paused', //the title of the menu a paused run shows
    resume: 'Resume', //goes back into the paused run, after a 3-2-1
    restart: 'Restart', //starts the paused song again from the beginning
    quit: 'Back to songs', //pause button that leaves the run and opens the Songs panel
    early: 'Early', //under a judgment: the press came before the note's moment
    late: 'Late', //under a judgment: the press came after the note's moment
    new_best: 'New best', //the run beat this chart's personal best
    songs: 'Songs', //results button that opens the Songs panel
    timing_late: 'Your presses were typically {{ms}} ms late', //{{ms}} is the rounded median timing error, given as a positive number
    timing_early: 'Your presses were typically {{ms}} ms early', //{{ms}} is the rounded median timing error, given as a positive number
    adjust_timing: 'Adjust timing offset', //changes the Timing offset setting using the result above
    timing_adjusted: 'Timing offset adjusted for a {{ms}} ms difference', //{{ms}} is the measured difference used for the adjustment
    level: 'Rating {{level}}', //numeric chart rating from 1 to 10
    keys_count: '{{keys}} lanes', //chart lane count, used in the song row and level dialog
    lanes: 'Lanes', //accessible name for the lane count buttons
    full_combo: 'Full combo', //accessible name for FC, earned with no Miss judgments
    all_perfect: 'All perfect', //accessible name for AP, earned with only Perfect or Amazing judgments
    full_combo_short: 'FC', //badge for a full combo, as rhythm games print it
    all_perfect_short: 'AP', //badge for all perfect, as rhythm games print it
    choose_level: 'Choose a level to create and play a chart from this song.',
    making_chart: 'Making the chart',
    timing_helper: 'Set up timing',
    timing_helper_text: 'When a note covers the ring, tap the lane or press a key.',
    timing_helper_tap: 'Tap in time with the notes',
    timing_helper_left: 'Taps left: {{count}}', //counts the taps still needed, including any warm-up taps
    timing_helper_late: 'Your taps were typically {{ms}} ms late.',
    timing_helper_early: 'Your taps were typically {{ms}} ms early.',
    timing_helper_on_time: 'Your taps were on time overall.',
    timing_helper_apply: 'Set timing offset', //sets Timing offset to the measured result
    timing_helper_again: 'Try again',
  },
  transfer: {
    connecting_please_wait: 'Connecting please wait...',
    error_connecting: 'Error connecting, please visit the domain, there might be changelog.',
    import_data_from_other_domains_title: 'Import data from other domains',
    import_data_from_other_domains_description: `Here you can import data from other existing domains of the app, select the domain you want to import
                from and click import.
                You will be shown all the data from the other domain, and you can select to import it all at once or
                only what you need.`,
    select_a_website_to_import_data: 'Select a website to import data from',
    data: 'Data', //data to import
    import_all: 'Import all',
    no_data_to_import: 'No data to import',
  },
  theme: {
    error_importing_theme: 'There was an error importing this theme, is it the correct file?',
    choose_theme_name: 'How do you want to name the theme?',
    confirm_delete_theme: `Are you sure you want to delete the theme "{{theme_name}}"?`,
    import_theme: 'Import Theme',
    theme_prop: {
      background_image: 'Background image (URL)',
      composer_background_image: 'Composer Background image (URL)',
      theme_name: 'Theme name',
    },
    opaque_performance_warning:
      'GIF backgrounds and opaque (transparent) colors could reduce performance',
    your_themes: 'Your Themes',
    new_theme: 'New Theme',
    default_themes: 'Default Themes',
    edit_colors: 'Edit colors',
    show_all_settings: 'Show all colors and backgrounds',
    show_fewer_settings: 'Show fewer',
    preview: 'Preview',
    view_player: 'View player', //shows the player preview
    view_composer: 'View composer',
    colors: {
      background: 'Background',
      primary: 'Primary',
      secondary: 'Secondary',
      accent: 'Accent',
      composer_accent: 'Composer accent',
      composer_main_layer: 'Composer main layer',
      composer_secondary_layer: 'Composer secondary layer',
      icon_color: 'Icon color',
      menu_background: 'Menu background',
      note_background: 'Note background',
    },
  },
  sheet_visualizer: {
    view_sheet: 'View sheet',
    // The name of the button that shows a song's sheet, for screen readers; song_name is its name.
    view_sheet_of: 'View the sheet of "{{song_name}}"',
    // The picker of the song's layers (its tracks, such as each hand) the sheet shows: its name,
    // what it says while every layer is shown (also its first choice), and while some are, where
    // shown and total are numbers.
    layers: 'Layers',
    all_layers: 'All layers',
    layers_some: 'Layers: {{shown}} of {{total}}',
    merge_empty_spaces: 'Merge empty spaces',
    no_song_selected: 'No song selected',
    print_as_pdf: 'Print as PDF',
    // No "on the left": the sheet visualizer is one of the pages that renders in portrait now,
    // and there the shared menu is a bar along the BOTTOM of the screen, not a rail at the side
    // (App.css' "Portrait shell" block). Kept direction-free so one string is true either way.
    sheet_visualizer_instructions: `Select a song
                                        from the menu.
                    Remember that you can learn a song
                                        with the interactive
                                            practice tool in Play & Practice`,
    different_color_rows: 'Alternate row colors',
    per_row: 'Frames per row', //elements per row
    invalid_song_to_visualize: 'Invalid song, it is not composed or recorded',
    error_converting_to_visual_song_try_convert_in_recorded:
      'Error converting song to visual song, trying to convert to recorded song first...',
    error_converting_to_visual_song: 'Error converting song to visual song',
    // The Loop button of the small player at the bottom of the page: the song, or the section of it
    // picked, plays again from its start each time it ends.
    loop_description: 'Start again each time it ends',
    // Said on the sheet's panel in place of a sheet with no notes: when the layers picked in the
    // Layers picker (sheet_visualizer.layers, named here) have none, and when the song has none.
    empty_layers: 'No notes in the layers picked. Choose which layers to show in Layers.',
    empty_song: 'This song has no notes.',
  },
  player: {
    finish_recording: 'Finish recording',
    record_audio: 'Record audio',
    change_speed: 'Change speed',
    stop_song: 'Stop song',
    accuracy: 'Accuracy',
    score: 'Score',
    combo: 'Combo',
    practice_mode: 'Practice', //song practice
    practice_mode_description: `Practice song "{{song_name}}"`,
    approach_mode: 'Approach mode', //TODO find new name for this, it's the mode where circles "come towards" notes
    approach_mode_description: `Play in Approach mode the song "{{song_name}}"`,
    song_search_no_results: 'No results',
    song_search_description:
      'Here you can find songs to learn, they are provided by the sky-music library.',
    midi_or_audio_import_redirect_warning:
      'You cannot directly import this file format. MIDI, Video and Audio files need to be converted in the composer, do you want to open it?',

    loop: 'Loop',
    loop_tooltip: 'Loop the song',
    hide_practice_notes: 'Hide notes in practice mode',
    // Unused since the eye button became practice-mode-only (it is replaced by the play/pause
    // button in the other modes rather than shown disabled). Kept so it does not have to be
    // re-translated in nine locales if that slot ever shows a disabled eye again.
    hide_practice_notes_only_in_practice: 'Only affects practice mode',
    sheet_frame_options: 'Frame options',
    section_starts_here: 'Section starts here',
    section_ends_here: 'Section ends here',
    remove_section_start: 'Remove section start',
    remove_section_end: 'Remove section end',
    go_to_here: 'Go to here',
    expand_sheet: 'Expand sheet',
    collapse_sheet: 'Collapse sheet',
  },
  keybinds: {
    already_used_keybind: `This keybind is already used by the note "{{note_name}}"`,
    already_used_shortcut: `This shortcut is already used by the "{{shortcut_name}}" action`,
    midi_keybinds: 'MIDI keybinds',
    keyboard_keybinds: 'Keyboard keybinds',
    keyboard_keybinds_description: `You can remap the keyboard keys to whatever key on your keyboard, press the note you want to remap
                    then press the key you want to assign to it.`,
    composer_shortcuts: 'Composer shortcuts',
    player_shortcuts: 'Play & Practice shortcuts',
    vsrg_composer_shortcuts: 'Vsrg composer shortcuts',
    vsrg_player_shortcuts: 'Vsrg player shortcuts',
    vsrg_keybinds: 'Vsrg keybinds',
    connected_midi_devices: 'Connected MIDI devices',
    no_connected_devices: 'No connected devices',
    midi_layout_preset: 'MIDI layout preset',
    delete_midi_preset: 'Delete preset',
    create_midi_preset: 'Create new preset',
    midi_note_selection_description: `Click on the note to select it, then press your MIDI keyboard to assign that note to the key. You
                    can click it again to change it.`,
    midi_shortcuts: 'MIDI Shortcuts',
    confirm_delete_preset: `Are you sure you want to delete the preset "{{preset_name}}"?`,
    cannot_delete_builtin_preset: 'Cannot delete built-in preset',
    already_existing_preset: 'Preset with this name already exists',
    ask_preset_name: 'Write the name of the preset',
    key_already_used: 'Key already used',
    cannot_edit_builtin_preset: 'Cannot edit built-in preset, create a new one to edit it',

    midi_status: 'MIDI status',
    midi_access_denied:
      'MIDI access was denied, please allow it in the browser settings and reload the page',
    midi_access_unsupported: 'MIDI is not supported in this browser',
    midi_access_pending: 'Waiting for MIDI access...',
    midi_access_granted: 'MIDI available!',
    enable_midi: 'Click to enable MIDI',
    shortcuts: {
      toggle_play: 'Toggle play',
      next_column: 'Next column',
      previous_column: 'Previous column',
      add_column: 'Add column',
      remove_column: 'Remove column',
      change_layer: 'Change layer',
      undo: 'Undo',
      redo: 'Redo',
    } satisfies Record<MIDIShortcutName, string>,
  },
  error: {
    confirm_delete_all_songs: 'Are you sure you want to delete ALL SONGS?',
    settings_reset_notice: 'Settings have been reset',
    error_page_description: `If you unexpectedly see this page it means an error has occoured.
            Here you can download or delete your songs, if one caused an error, delete it.
            If you need help, join our discord server and send the log file below.`,
    reset_settings: 'Reset settings',
    delete_all_songs: 'Delete all songs',
    error_logs: 'Error logs',
    download_logs: 'Download logs',
    copy_logs: 'Copy logs',
    clear_logs: 'Clear logs',
    logs_copied: 'Logs copied to the clipboard',
    logs_copy_failed: 'Could not copy the logs, try downloading them instead',
    no_logs: 'No errors logged',
    error_code: 'Error code: {{code}}',
    report_instructions:
      'If something went wrong, download the logs and send them to us on Discord.',
    unexpected_title: 'Something went wrong',
    unexpected_description:
      'This page ran into an unexpected error. Your saved songs on this device are safe.',
    reload_page: 'Reload page',
    details_copied: 'Copied',
    need_help: 'Need help?',
  },
  donate: {
    title: 'Support {{APP_NAME}} Music',
    lede: 'Donations help cover hosting and development for {{APP_NAME}} Music.',
    promise_open_source: 'Open source',
    support_title: 'Donate',
    frequency_label: 'Donation frequency',
    once: 'Once',
    monthly: 'Monthly',
    once_hint: 'You choose how much to give on PayPal or Ko-fi.',
    donate_with_paypal: 'Donate with PayPal',
    or_kofi: 'Or donate with Ko-fi',
    monthly_hint: 'Choose a monthly amount on Ko-fi. Cancel at any time.',
    monthly_with_kofi: 'Donate monthly on Ko-fi',
    pays_title: 'What donations cover',
    pays_servers: 'Hosting for accounts, sync and the Song Library',
    pays_development: 'New instruments, features and fixes',
    help_title: 'Other ways to help',
    help_text: 'You can also help by telling a friend about the app.',
    copy_link: 'Copy link',
    link_copied: 'App link copied.',
    join_discord: 'Join us on Discord',
    star_github: 'Star on GitHub',
  },
  cache: {
    cache: 'Cache',
    reset_cache: 'Reset cache',
    reset_cache_message: `This page will clear the cache of the application. This will remove all cached data and reload the page.
                It will not delete your songs or data, only the cached assets. As soon as you visit this page, it will clear the
                cache automatically.
                You can also click the button below to clear the cache manually.`,
    clear_cache: 'Clear Cache',
  },
  changelog: {
    view_error_logs: 'View Error logs',
  },
  page404: {
    title: 'Page not found',
    page_not_found: 'This page could not be found. The link may be outdated or mistyped.',
    jump_to: 'Jump to:',
  },
  backup: {
    unnamed_item: 'Unnamed', //shown in place of a missing name when listing the items that failed to validate
    confirm_after_songs_validation_error:
      'There were errors validating some songs. Do you want to continue downloading?',
    confirm_after_folders_validation_error:
      'There were errors validating some folders. Do you want to continue downloading?',
    confirm_after_themes_validation_error:
      'There were errors validating some themes. Do you want to continue downloading?',
    confirm_delete_songs_step_1:
      "Write 'delete' if you want to delete all songs, press cancel to ignore", //do not translate 'delete'
    confirm_delete_songs_step_2: 'Are you REALLY sure you want to delete all songs?',
    confirm_delete_themes_step_1:
      "Write 'delete' if you want to delete all themes, press cancel to ignore", //do not translate 'delete'
    confirm_delete_themes_step_2: 'Are you REALLY sure you want to delete all themes?',
    deleted_all_songs_notice: 'Deleted all songs',
    deleted_all_themes_notice: 'Deleted all themes',
    error_validating_song: `Error validating song "{{song_name}}"`,
    error_validating_folder: `Error validating folder "{{folder_name}}"`,
    error_validating_theme: `Error validating_theme "{{theme_name}}"`,
    validating_songs: 'Validating songs',
    validating_folders: 'Validating folders',
    validating_themes: 'Validating themes',
    action_cancelled: 'Action cancelled',
    zipping_files: 'Zipping files',
    transfer_from_other_domain: 'Transfer from other domain',
    transfer_data_notice:
      'If you want to transfer your data from another domain of the app, click here',
    transfer: 'Transfer',
    backup_as: 'Backup as',
    backup_advice:
      'Download a backup regularly, especially after finishing a song. Clearing browsing data or running low on space can erase the songs, folders, and themes stored in this browser. Safari can also clear data for sites you haven’t visited in a while unless you’ve added them to your home screen. Installing the app reduces the risk of losing browser data.',
    backup_download_tooltip: 'Download all the data of the app, aka themes, songs, folders',
    backup_downloaded: 'Downloaded backup',
    backup_download_error: 'Error downloading backup',
    download_all_backup: 'Download all backup',
    download_all_backup_tooltip: 'Downloads a backup containing all songs and folders',
    no_items_to_backup: 'There is nothing to backup',
    download_songs_tooltip: 'Downloads a backup containing all songs and folders',
    downloaded_songs_notice: 'Downloaded songs backup',
    download_songs_backup: 'Download songs backup',
    download_themes_tooltip: 'Downloads a backup of all the custom themes',
    no_themes_to_backup: 'There are no themes to backup',
    downloaded_themes_notice: 'Downloaded themes backup',
    download_themes_backup: 'Download themes backup',
    import_backup: 'Import backup',
    import_backup_description: `If you have a backup, you can import it here. Songs, folders and themes that are already on this device are skipped, so importing a backup again adds only what is missing.`,
    error_reading_file: 'There was an error reading the file',
    import_backup_tooltip: 'Here you can import any backup you have',
    songs: 'songs',
    themes: 'themes',
    delete_data: 'Delete data',
    delete_data_description: `If you want, you can also delete all your data here, once deleted it can't be recovered.
            Don't worry you will be asked to confirm before anything is deleted.`,
    delete_songs_and_folders: 'Delete songs and folders',
    delete_songs_and_folders_tooltip: 'Here you can delete all your songs and folders',
    delete_themes_tooltip: 'Here you can delete all your themes',
    delete_themes: 'Delete themes',
    // THE COPY OF THE SONGS FROM BEFORE THE UPDATE, on this page and on the error page: the songs
    // as they were kept before the App changed how it keeps them, still on the device. "Damaged
    // songs" lost their notes. Restoring brings them back from the copy. date is a date written in the page's
    // language; number is a count, already written in it too.
    copy_title: 'Your songs from before the update',
    copy_text_dated:
      'On {{date}} the App changed how it keeps your songs. A copy of them as they were is still on this device.',
    copy_text:
      'The App changed how it keeps your songs. A copy of them as they were is still on this device.',
    download_copy: 'Download the copy',
    // Under the copy's text, when the update could not copy some songs (they are not among the
    // person's songs). number is a count, already written in the language of the page.
    'copy_skipped+one':
      'The update could not move {{number}} song. If it can still be read, it is in this copy.',
    'copy_skipped+other':
      'The update could not move {{number}} songs. Those that can still be read are in this copy.',
    copy_damaged_title: 'Damaged songs',
    restore_copy: 'Restore them',
    restoring_copy: 'Restoring…',
    'copy_restored+one': 'Restored {{number}} song',
    'copy_restored+other': 'Restored {{number}} songs',
    copy_restored_whole: '{{song_name}} was restored as it was before the update',
    // A damaged song in the person's account, fetched again from there (its newest version).
    copy_fetched_again: '{{song_name}} was fetched again from your account',
    // A damaged song in the person's account that could not be fetched now (offline, signed out,
    // too many requests): nothing was restored, and it is still listed as damaged.
    copy_not_fetched:
      '{{song_name}} is in your account and could not be fetched now. Try again when the App can reach your account.',
    'copy_not_restored+one': '{{number}} song could not be restored',
    'copy_not_restored+other': '{{number}} songs could not be restored',
  },
  composer: {
    // On the Save button's tooltip, while the song holds changes not saved on this device yet.
    unsaved_changes: 'Unsaved changes',
    normal_view: 'Normal composer',
    pro_view: 'PRO composer',
    add_new_page: 'Add new page',
    remove_column: 'Remove column',
    add_column: 'Add column',
    open_tools: 'Open tools',
    clone_song: 'Clone song',
    remove_breakpoint: 'Remove breakpoint',
    add_breakpoint: 'Add breakpoint',
    permanent_breakpoint: 'The start and the end of the song are always breakpoints',
    cant_remove_all_layers: "You can't remove all layers!",
    cant_add_more_than_n_layers: `You can't add more than {{max_layers}} layers!`,
    ask_song_name_for_composed_song_version:
      'Write the song name for the composed version, press cancel to ignore',
    export_audio: 'Export audio',
    create_new_song: 'Create new song',
    create_from_midi_or_audio: 'Create from MIDI/Audio',
    previous_breakpoint: 'Previous Breakpoint', //breakpoint is a sort of point to "jump", a sort of bookmark
    next_breakpoint: 'Next Breakpoint',
    tempo: 'Tempo', //this is musical tempo
    //the Pro View's View Lock (a canvas tool) and its keyboard sheet. The label is what the button
    //WILL DO when pressed, so it is the opposite of the state it is currently in.
    lock_view: 'Lock view',
    lock_view_description: 'Keep the canvas framed on the rows this layer can play',
    unlock_view: 'Unlock view',
    unlock_view_description: 'Let the canvas be dragged up and down freely',
    show_keyboard: 'Show keyboard',
    hide_keyboard: 'Hide keyboard',
    note_duration: 'Note duration', //in columns, shown in the long-press duration popover
    error_with_this_layer: 'There was an error with this layer',
    tools: {
      move_notes_up: 'Move notes up',
      move_notes_up_description: 'Push notes up by 1 position',
      move_notes_down: 'Move notes down',
      move_notes_down_description: 'Push notes down by 1 position',
      only_layer: 'Only layer', //this will be used as Only layer 1-.. etc
      clear_selection: 'Clear selection',
      all_layers: 'All layers',
      all_layers_description: 'Select all the layers in the highlighted columns',
      paste_in_layer_n: 'Paste in layer {{layer_number}}',
      insert_in_layer_n: 'Insert in layer {{layer_number}}',
      paste_all_layers: 'Paste all',
      insert_all_layers: 'Insert all',
      select_layer_description: 'Select only the notes of the current layer',
      delete_selected_columns: 'Delete selected columns',
      erase_all_selected_notes: 'Erase all selected notes',
      insert_copied_notes: 'Insert copied notes',
      paste_copied_notes: 'Paste copied notes',
      copy_notes: 'Copy all notes',
      //Cut's tooltip. A cut takes nothing out by itself: the notes leave their place only when
      //they are pasted somewhere else, so cut + paste MOVES them
      cut_notes: 'Cut notes: they move where you paste them',
      //what the paste and insert buttons say while cut notes are waiting to be pasted. Paste puts
      //them in new columns at the cursor, insert puts them in the columns that are already there
      paste_cut_notes: 'Move cut notes here, in new columns',
      insert_cut_notes: 'Move cut notes into the columns here',
    },
    midi_parser: {
      import_settings: 'Import settings',
      track_settings: 'Track settings',
      tempo_bpm: 'Tempo (BPM)',
      base_pitch: 'Base Pitch',
      of_which_are_accidentals: 'Of which are accidentals',
      of_which_out_of_range: 'Of which are outside of range',
      include_accidentals: 'Include accidentals',
      include_out_of_range_notes: 'Include out of range notes',
      include_out_of_range_notes_description:
        'Keep notes the selected instrument cannot play. Notes outside the addressable span are always excluded.',
      composer_locked_during_import: 'The composer is read-only while the MIDI importer is open.',
      global_note_offset: 'Global note offset',
      global_note_offset_description: `The index of each note will be pushed up/down by this amount, you can use it to make
                            the song fit into the app range. You can also change the offset of each layer.`,
      merged_notes: 'Merged repeats',
      suggest_offset: 'Suggest',
      suggested_offset:
        'Offset {{offset}}: {{accidentals}} accidentals, {{stranded}} notes the instrument cannot play',
      local_note_offset: 'Local track notes offset',
      local_note_offset_description: ' Changes the index of each note by this amount.',
      //placeholders: the two fields below are empty when the track uses no override
      no_offset: 'No offset',
      no_scaling: 'No scaling',
      max_octave_scaling: 'Max notes octave scaling',
      max_octave_scaling_description:
        ' Scale down/up the notes which are out of scale by theose octaves.',
      number_of_notes: 'Number of notes',

      open_midi_audio_file: 'Select MIDI/Audio/Video file',
      no_file_selected: 'select a file',
      //a badge on the importer's row of the track the composer's selected layer shows
      selected_layer: 'Selected',
      there_are_no_notes: 'There are no notes',
      error_is_file_midi: 'There was an error importing this file, is it a .mid file?',
      converting_audio_to_midi: 'Converting audio to midi (might take a while)..',
      detecting_notes: 'Detecting notes',
      loading_converter: 'Loading converter',
      audio_conversion_warning: `🔬 This feature is experimental, it might not work or get stuck. \nAudio and video conversion is less accurate than MIDI, if you can, it's better to use MIDI or compose manually. \nUse audio and videos that have only one instrument playing.`,
    },

    error_importing_file_invalid_format: `Error importing file, invalid format`,
    error_importing_file_invalid_format_audio_video: `Error importing file, invalid format, if it's a MIDI,Video or audio file, use the "Create from MIDI" button`,
    ask_download_of_current_song: `You are currently editing this song ("{{song_name}}"), do you want to save it before downloading?`,
  },
  instrument_settings: {
    no_instrument_selected: 'No instrument selected',
    layer_name: 'Layer name',
    use_song_pitch: 'Use song pitch',
    use_song_reverb: 'Use song reverb',
    note_icon: 'Note icon',
    solo: 'Solo',
    volume: 'Volume',
    pan: 'Pan',
    pan_center: 'Center',
    pan_left: 'Left {{amount}}%',
    pan_right: 'Right {{amount}}%',
    volume_high_warning: 'If you hear distortion, reduce the volume',
    // the layer settings panel's collapsible section titles
    section_sound: 'Sound',
    section_mix: 'Mix', //the audio-mixing sense: the layer's volume and stereo position
    section_display: 'Display', //how the layer's notes are drawn
    section_arrange: 'Arrange layer',
    // "Position: Up | Down" moves the layer in the list
    position: 'Position',
    position_up: 'Up',
    position_down: 'Down',
    // "Merge into: Above | Below" folds this layer into the layer above or below it
    merge_into: 'Merge into',
    merge_above: 'Above',
    merge_below: 'Below',
    delete_layer: 'Delete layer',
    // the row that picks one of an instrument's alternative recordings (e.g. Aurora's sung vowels)
    variant: 'Variant',
    // caption over the settings only one instrument has, e.g. "Aurora only"
    only_for: '{{instrument}} only',
  },

  tutorials: {
    composer: {
      li_1: 'Click the song name to load it',
      li_2: 'You can use different instruments and pitch for each layer',
      li_3: 'Tempo changers help you make faster parts of a song without having very high bpm',
      li_4: 'You can quickly create a song by importing a MIDI file and editing it, not all songs are convertable directly, you might need to edit it a bit.',
      li_5: 'You can also quickly create a song from audio / video, this is an experimental feature and not very accurate',
      li_6: 'You can add breakpoints to the timeline (the bar below the composer) to quickly jump between parts of a song',
    },
    player: {
      li_1: 'Click the song name to play it',
      li_2: 'You can import songs made by other users (does not accept audio files). Or you can download yours to share',
      li_3: 'To create your song, you can record the notes you play or create one in the composer',
      li_4: 'Start the practice mode',
      li_5: 'Start the approaching notes mode',
      li_6: 'You can connect a MIDI keyboard to play',
    },
    help: {
      question_mark_description: `Hover over the buttons to see a tooltip.
            When clicking this button (?),  it will show you more info.`,
      example_help: 'Example help',
      learn_how_to_use_player: 'Learn how to use Play & Practice',
      learn_how_to_use_composer: 'Learn how to use the composer',
      learn_how_to_use_vsrg_composer: 'Learn how to use the Vsrg composer',
      click_to_visit_blog: 'Click here to visit the tutorial',
      change_keybinds: 'Change keybinds',
      composer_shortcuts: 'Composer shortcuts',
      vsrg_composer_shortcuts: 'Vsrg composer shortcuts',
      player_shortcuts: 'Play & Practice shortcuts',
      community_and_support: 'Community and support',
      player_guide: 'Play & Practice guide',
      player_guide_description: 'Play a song, practice a section, or record what you play.',
      composer_guide: 'Composer guide',
      composer_guide_description: 'Write and edit songs in the Composer.',
      edit_shortcuts: 'Edit shortcuts',
    },
  },

  shortcuts: {
    holdable: 'Holdable',
    props: {
      //names
      toggle_play: 'Toggle play',
      previous_column: 'Previous column',
      next_column: 'Next column',
      remove_column: 'Remove column',
      add_column: 'Add column',
      previous_layer: 'Previous layer',
      next_layer: 'Next layer',
      next_breakpoint: 'Next breakpoint',
      previous_breakpoint: 'Previous breakpoint',
      toggle_keyboard: 'Toggle keyboard',
      undo: 'Undo',
      redo: 'Redo',
      toggle_record: 'Toggle record',
      stop: 'Stop',
      restart: 'Restart',
      pause: 'Pause / resume',
      toggle_menu: 'Toggle menu',
      close_menu: 'Close menu',
      move_up: 'Move up',
      move_down: 'Move down',
      move_left: 'Move left',
      move_right: 'Move right',
      deselect: 'Deselect',
      delete: 'Delete',
      next_track: 'Next track',
      previous_track: 'Previous track',
      set_tap_hand: 'Set tap hand',
      set_hold_hand: 'Set hold hand',
      set_delete_hand: 'Set delete hand',

      //descriptions
      toggle_play_description: 'Toggle play / pause',
      previous_column_description: 'Select the previous column',
      next_column_description: 'Select the next column',
      remove_column_description: 'Remove the selected column',
      add_column_description: 'Add a column after the selected column',
      previous_layer_description: 'Select the previous layer',
      next_layer_description: 'Select the next layer',
      next_breakpoint_description: 'Move to the next breakpoint',
      previous_breakpoint_description: 'Move to the previous breakpoint',
      toggle_keyboard_description: 'Raise or lower the keyboard in the pro view',
      undo_description: 'Undo the last change made to the song',
      redo_description: 'Redo the change that was just undone',
      toggle_record_description: 'Toggle keyboard recording',
      stop_description: 'Stop playing / recording / practicing',
      restart_description: 'Restart the song or practice',
      pause_description: 'Pause or resume the song. During the countdown, pause again',
      toggle_menu_description: 'Toggle the menu',
      close_menu_description: 'Close the menu',
      move_up_description: 'Move the selected note up',
      move_down_description: 'Move the selected note down',
      move_left_description: 'Move the selected note left',
      move_right_description: 'Move the selected note right',
      deselect_description: 'Deselect the selected note',
      delete_description: 'Delete the selected note',
      next_track_description: 'Select the next track',
      previous_track_description: 'Select the previous track',
      set_tap_hand_description: 'Set the click to create a tap note',
      set_hold_hand_description: 'Set the click to create a hold note',
      set_delete_hand_description: 'Set the click to delete a note',
      vsrg_add_hit_object: 'Add hit object (syncs to the registered keybinds)',
      //the composer's fixed wheel gestures (not rebindable - see COMPOSER_WHEEL_SHORTCUTS)
      pro_vertical_scroll_description: 'Scroll the pro view vertically',
      pro_zoom_description: 'Zoom the pro view rows (a trackpad pinch works too)',
    },
  },
  instruments: {
    Lyre: 'Lyre',
    'Vintage-Lyre': 'Vintage Lyre',
    Zither: 'Zither',
    'Old-Zither': 'Old Zither',
    DjemDjemDrum: 'DjemDjem Drum',
    DunDun: 'DunDun',
    NightwindHorn: 'Nightwind Horn',
    Vodyanitsa: 'Vodyanitsa',
    Piano: 'Piano',
    Contrabass: 'Contrabass',
    Cello: 'Cello',
    Violin: 'Violin',
    Ukulele: 'Ukulele',
    Guitar: 'Guitar',
    LightGuitar: 'Light Guitar',
    Harp: 'Harp',
    Horn: 'Horn',
    KrillHorn: 'Tuned Krill Horn', //the SFX_KrillHorn roar pitch-shifted across 8 tuned buttons
    Trumpet: 'Trumpet',
    Saxophone: 'Saxophone',
    Pipa: 'Pipa',
    WinterPiano: 'Winter Piano',
    Xylophone: 'Xylophone',
    Flute: 'Flute',
    TransverseFlute: 'Transverse Flute', //side-blown flute, as opposed to the end-blown Flute above
    Panflute: 'Panflute',
    Ocarina: 'Ocarina',
    MantaOcarina: 'Manta Ocarina',
    Harmonica: 'Harmonica',
    Aurora: 'Aurora', //leave as is
    Kalimba: 'Kalimba',
    ToyUkulele: 'Toy Ukulele',
    Drum: 'Drum',
    FortuneDrum: 'Fortune Drum', //from the Days of Fortune event; 4 sounds on a 2x2 pad
    Cymbals: 'Cymbals', //Season of Radiance; 4 sounds on a 2x2 pad like the Fortune Drum
    Bells: 'Bells',
    SmallBell: 'Small Bell',
    HandPan: 'HandPan',
    TriumphHandPan: 'Triumph HandPan', //Season of Performance; the Sanctuary Handpan reimagined, same 8 notes
    SFX_SineSynth: 'Sine Synth',
    SFX_BassSynth: 'Bass Synth',
    SFX_ChimeSynth: 'Chime Synth',
    'SFX_TR-909': 'TR-909', //leave as is
    SFX_Dance: 'Dance',
    SFX_BirdCall: 'Bird Call', // call is like "sound of a bird" or "sing"
    SFX_CrabCall: 'Crab Call',
    SFX_FishCall: 'Fish Call',
    SFX_SpiritMantaCall: 'Spirit Manta Call',
    SFX_JellyCall: 'Jelly Call',
    SFX_MantaCall: 'Manta Call',
    SFX_MothCall: 'Moth Call',
    GrandPiano: 'Grand Piano',
    LingeringEuphonia: 'Lingering Euphonia',
    LeapingSpiritPiano: 'Leaping Spirit Piano',
    HarmonicKey: 'Harmonic Keys',
  } satisfies Record<InstrumentName, string>,
  // Variant option labels by instrument, then option id (ADR-0017). Any locale may leave one out:
  // the option's English label from the instrument's config shows instead.
  instrument_variants: {
    // sung vowels: "Ah" as in "father", "Eh" as in "bed", "Oo" as in "food"
    Aurora: {
      ah: 'Ah',
      eh: 'Eh',
      oo: 'Oo',
    },
  },
  versions: {
    '6-0-0': {
      title: 'Accounts, Song Library and a new look',
      'change-1': 'Sign in to save songs in your account, synced on every device',
      'change-2':
        'Added Song Library where you can find, listen to and download songs other players published',
      'change-3': 'Publish your own songs, with an author page and profile',
      'change-4': 'See how hard a song is to play and what makes it difficult',
      'change-5': 'Share a song with a link',
      'change-6': 'Select several songs to move, download or delete',
      'change-7': 'New default theme, Midnight Gold',
      'change-8': 'A new look across the app, with a redrawn home page, menus and settings',
      'change-9': 'In the Sheet Visualizer you can now listen to the song',
      'change-10': 'Redesigned VSRG Player: play any song, with personal bests and timing setup',
      'change-11':
        'In the composer, pan layers, drag layers to reorder them, and place or move notes with right-click',
      'change-12':
        'In practice mode, notes are split between primary and secondary hand following the layers',
      'change-13': 'Back and Escape close menus and dialogs',
      'change-14': 'Importing a backup skips what is already on this device',
      'change-15': 'Updating the app no longer resets your settings',
      'change-16': 'Other bug fixes and improvements',
    },
    '5-0-0': {
      title: 'New app, sustained notes, smooth scrolling, new instruments',
      'change-1': 'Rewritten from scratch',
      'change-2': 'Sustained notes',
      'change-3': 'Smooth scrolling composer',
      'change-4': 'Sheet minimap in the composer timeline',
      'change-5': 'Used layers in a column are highlighted in the composer',
      'change-6': 'Slight redesigns throughout the app',
      'change-7': 'MIDI export is now more accurate and works properly when imported in other apps',
      'change-8':
        'New "Pro view" in the composer settings: Improved and more advanced composer for complex songs',
      'change-9': 'Undo and redo in the composer, with the Ctrl+Z and Ctrl+Y shortcuts',
      'change-10': 'Automatic VSRG beatmap generation from your songs',
      'change-11': 'Export songs as WAV or MP3 audio',
      'change-12':
        'Overhauled practice mode, and songs in the player can now be paused and resumed',
      'change-13':
        'Added eleven instruments to Sky: Cello, Violin, Saxophone, Harmonica, Transverse Flute, Small Bell, Fortune Drum, Cymbals, Krill Horn, Tuned Krill Horn and Triumph HandPan. The Aurora and the Light Guitar are now sustained.',
      'change-14': "Added the Nightwind Horn and Vodyanitsa's singing voice to Genshin",
      'change-15': 'Other bug fixes and improvements',
    },
    '3-7-0': {
      title: 'New instruments (Genshin)',
      'change-1': 'Added Harmonic Key (Genshin)',
      'change-2': 'Added Number Music Notion layout',
    },
    '3-6-4': {
      title: 'Chinese localization expansion',
      'change-1': 'Added Chinese (Hong Kong), Chinese (Taiwan), Japanese and Korean translation',
      // QUIRK: key typo'd "chance-2" instead of "change-2" - ChangelogRow.svelte looks up
      // versions:<v>.change-N by index, so this entry is never resolved and this line never
      // displays. Preserved as-is, not renamed.
      'chance-2': 'Improved Turkish translation',
    },
    '3-6-3': {
      title: 'New instruments (Genshin)',
      'change-1': 'Added Leaping Spirit Piano (Genshin)',
    },
    '3-6-2': {
      title: 'Translations and new instruments',
      'change-1': 'Added translations for changelog',
      'change-2': 'Added GrandPiano (Sky)',
      'change-3': 'Added Lingering Euphonia (Genshin)',
    },
    '3-6-1': {
      title: 'Improved timing',
      'change-1':
        'Improved timing in the whole app, songs might play slightly faster now as they are more accurately following the BPM. You might need to decrese the BPM, especially for songs that have it very high.',
    },
    '3-6-0': {
      title: 'Multi color rows and new instruments',
      'change-1':
        'In the sheet visualizer you can now select the rows to have different background colors',
      'change-2': 'Added Ukulele and Djem Djem Drum',
    },
    '3-5-0': {
      title: 'Loop, Visual sheets settings, Turkish translation',
      'change-1': 'Added looping of section for practice/playing/approaching mode',
      'change-2': 'The notes of the section to repeat can now be also be written as a number',
      'change-3':
        'Added ability to hide notes in practice mode, to help you test your memory of the song',
      'change-4': 'You can now select how many chunks to show in the visual sheet',
      'change-5': 'Added Turkish translation',
    },
    '3-4-1': {
      title: 'Indonesian, Portuguese translations',
      'change-1': 'Added Indonesian and Portuguese translation',
      'change-2': 'Bug fixes to MIDI connection',
      'change-3': 'Bug fixes on old iOS devices',
    },
    '3-4-0': {
      title: 'Translations',
      'change-1': 'Added chinese translation, we are looking for translators!',
      'change-2': 'Added button to install app to home screen',
      'change-3': 'Added custom keyboard layout as a note name type',
      'change-4':
        'Added "your keyboard layout" note name type, which uses your device\'s keyboard layout',
      'change-5': 'Bug fixes and improvements',
    },
    '3-3-0': {
      title: 'Audio/Video transcription, reverb',
      'change-1': 'Added tool in the composer to convert audio/video to a sheet',
      'change-2': 'Reverb now can be set for each instrument',
      'change-3': 'Added quick settings in the zen keyboard',
      'change-4': 'Added customisable presets in MIDI settings',
      'change-5': 'Improved MIDI connection',
      'change-6': 'Zen keyboard now emits MIDI notes events when pressed',
      'change-7': 'Changed Sky Music Nightly icon',
      'change-8': "Added app's blog",
      'change-9': 'Other bug fixes and improvements',
    },
    '3-2-0': {
      title: 'Shortcuts, Do Re Mi, performance, Layers',
      'change-1': 'All shortcuts and keyboard layout are now customizable',
      'change-2': 'Added Do Re Mi layout with note shifting',
      'change-3': 'Rewrote app in next.js, improving performance and navigation',
      'change-4': 'Improved theming in the composer',
      'change-5': 'Added opacity to the composer and custom layers colors',
      'change-6': 'Added new visual sheet format with more info',
      'change-7': 'Added song search',
      'change-8': 'Increased composer layers limit to 52',
      'change-9': 'Improved composer sliding controls',
      'change-10': '(Sky) Added new instruments: TR-909, BassSynth, SineSynth and ChimesSynth',
      'change-11': 'Changed the file formats so they can be double clicked to open',
      'change-12': 'Added export as zip file',
      'change-13': 'Added two new default themes',
      'change-14': 'Added lookahead settings to the composer to improve audio accuracy',
      'change-15': 'Other bug fixes and improvements',
    },
    '3-1-0': {
      title: 'Aurora, transparency and layouts',
      'change-1': 'Added aurora (Sky)',
      'change-2': 'Added switch/playstation layouts (Sky)',
      'change-3': 'Added backup warnings',
      'change-4': 'Added tranparency to themes',
      'change-5': 'Other bug fixes and improvements',
    },
    '3-0-1': {
      title: 'Performance and bug fixes',
      'change-1': 'Fixed an IOS bug preventing audio from playing',
      'change-2': 'Improved performance for users that have many songs',
      'change-3': 'Added tempo changer quick selection in the composer tools',
      'change-4': 'Other bug fixes and improvements',
    },
    '3-0': {
      title: 'VSRG mode, Zen keyboard, Calls and more!',
      'change-1': 'Added VSRG mode to compose and play vsrg songs',
      'change-2': 'Added Zen keyboard, where you can simply focus on playing by hand',
      'change-3': 'Added Visual sheet to the player',
      'change-4': 'Added app scaling',
      'change-5': 'Added alphabetical folder ordering',
      'change-6': 'Added backup page',
      'change-7': '(Genshin) added vintage lyre',
      'change-8': '(Sky) Added SFX of the calls and dance emote',
      'change-9': 'Changed metronome sounds',
      'change-10': 'Improved player performance',
      'change-11': 'Multi type export, you can now export/import songs, folders, themes etc',
      'change-12': 'Fixed bug that would remove a song from the folder when saved',
      'change-13': 'Fixed bug that would not play audio',
      'change-14': 'Fixed issues when opening/saving songs in the composer',
      'change-15': 'Fixed bug in pasting notes in the composer',
      'change-16': 'Exporting a song would not work in sky music and sky studio',
      'change-17': 'Other bug fixes and improvements',
    },
    '2-8': {
      title: 'More Composer layers and UI rework',
      'change-1': 'Increased instrument limit in the composer to 30',
      'change-2': 'Redesigned the tools in the composer',
      'change-3': 'Added UNDO to the composer tools',
      'change-4': 'Added paste/insert to certain layer',
      'change-5': 'Added tool to move notes up/down',
      'change-6': 'Added metronome in player',
      'change-7': 'Added multiple instruments in player',
      'change-8': 'Added more tooltips, also for mobile',
      'change-9': 'Bug fixes and improvements',
    },
    '2-7': {
      title: 'Song rename, MIDI export, folders',
      'change-1': 'Added option to rename songs',
      'change-2': 'Song names are not unique anymore',
      'change-3': 'Added folders and new song menu UI',
      'change-4': 'Added MIDI export of a song (DO NOT USE INSTEAD OF NORMAL FORMAT)',
      'change-5': 'Improved song playback in the player',
      'change-6': 'Fixed some bugs',
    },
    '2-6': {
      title: 'Light guitar & Tooltips',
      'change-1': 'Added tooltips',
      'change-2': 'Added help buttons',
      'change-3': "Added Light guitar (Sky, notes can't be held)",
      'change-4': 'Bug fixes for main page loading songs',
      'change-5': 'Added drag and drop in the composer',
      'change-6': 'Composer on pc now resizes with the page',
      'change-7': 'Fixed some bugs',
    },
    '2-5': {
      title: 'Composer improvements',
      'change-1':
        'Improved the rendering of the composer to be sherper and easier to see on mobile',
      'change-2': 'Improved performance in the composer',
      'change-3': 'Added 4th layer in the composer',
      'change-4': 'Added theming of more parts of the composer',
      'change-5': 'App rewrite in TypeScript',
      'change-6': 'Bug fixes',
    },
    '2-4': {
      title: 'Multi Slider and Themes',
      'change-1': 'Added app themes, fully customise the look of the app',
      'change-2':
        'Added start and end slider for selecting which part of the song to play/practice',
      'change-3': 'Bug fixes',
    },
    '2-3': {
      title: 'MIDI Keyboard and Performance',
      'change-1': 'Added MIDI Keyboard support on all pages with custom layouts and shortcuts',
      'change-2': 'Big performance improvements of main page',
      'change-3': 'Added note names to sheet visualizer and empty cells',
      'change-4': 'Added ABC format',
      'change-5': 'Added Panflute (Sky)',
      'change-6': 'UI improvements and bug fixes',
    },
    '2-2': {
      title: 'Sheet visualizer',
      'change-1': 'Added sheet visualizer',
      'change-2': 'Changed timeline behaviour when dragging the scroll bar',
      'change-3': 'Improved performance by 2 times in some places',
      'change-4': 'UI improvements and bug fixes',
    },
    '2-1-1': {
      title: 'Zither and icons',
      'change-1': 'Changed note icon and animation (Genshin)',
      'change-2': 'Added Help page',
      'change-3': 'Changed zither audio (Genshin)',
      'change-4': 'UI improvements',
    },
    '2-1': {
      title: 'Home menu and pages',
      'change-1': 'Restructured code',
      'change-2': 'Added opacity to some elements',
      'change-3': 'Changed margins and padding of some elements',
      'change-4': 'Added home page',
      'change-5': 'Added Partners page',
      'change-6': 'Added shortcuts for main page',
      'change-7': 'Fixed loading bug in composer and main page',
      'change-8': 'Added Donate page',
    },
    '2-0': {
      title: 'Approaching circles',
      'change-1':
        'Added Approaching cirlces mode, a new way to learn a song, or a way to challange yourself. You can find it in the main page, next to the practice button',
      'change-2': 'Rewrite of the main page to increase overall performance',
      'change-3': 'Added changelog page',
      'change-4': 'Added audio recording feature in main page and composer',
      'change-5': 'Added tabs autoplay (composer) on pc as a setting',
      'change-6': 'Added note animations when pressing the note',
      'change-7': 'Added possibility to change background image from URL',
      'change-8': 'Updated info page',
      'change-9': 'In the composer you can now press shift + note name to add a note',
      'change-10': 'In the composer you can press up/down keys to change layer',
      'change-11':
        'While in the composer on PC, you can now add new notes by simply pressing the PC keyboard while in "playing" mode',
    },
    '1-7': {
      title: 'Zither',
      'change-1': '(For genshin) Added Zither',
      'change-2': 'Added back "do re mi" format',
    },
    '1-6': {
      title: 'Performance tweaks',
      'change-1': 'Performance of composer improved by 2x',
      'change-2': 'Added note names for genshin (made it a setting)',
      'change-3': 'Fixed instrument volume bug',
      'change-4': 'Fixed keyboard layout issues',
      'change-5': 'Fixed other small bugs',
    },
    '1-5': {
      title: 'MIDI import',
      'change-1': 'Added to both Sky and Genshin music nightly the MIDI import feature',
      'change-2': 'Music track selection (select or deselect which tracks to include)',
      'change-3': 'Instrument track selection (select what instrument to give to each track)',
      'change-4':
        'Track info (get info on how successful your parsing was, accidentals and notes out of range)',
      'change-5': 'Change note offset (in case that the song is outside of the octaves available)',
    },
    '1-4': {
      title: 'Song library',
      'change-1': 'Added song library integration, directly import songs from the app (700+ songs)',
      'change-2': 'Bug fixes',
    },
    '1-3': {
      title: 'New audio files',
      'change-1': 'Changed audio files',
      'change-2': 'Added ocarina',
      'change-3': 'Removed support button in TWA',
      'change-4': 'Bug fixes',
    },
    '1-2': {
      title: 'Bug fixes and PWA',
      'change-1': "(For sky) Fixed bug where sheets couldn't be imported in sky studio",
      'change-2': 'Changed app install to more modern approach with description and images',
    },
    '1-1': {
      title: 'Sheets compatibility',
      'change-1':
        '(For sky) Added backwards compatibility for sheets, now sheets made in sky music nightly can be imported into sky music and sky studio (with some losses)',
      'change-2': 'Bug fixes',
      'change-3': 'General improvement in performance',
    },
    '1-0': {
      title: 'Release',
      'change-1': '3 Instruments composition',
      'change-2': 'Better performance than previous version',
      'change-3': 'Better practice tool',
      'change-4': 'Better interface',
      'change-5': 'Breakpoints for the composer',
      'change-6': 'New features for both composer and main page',
      'change-7': 'Feature rich customisability to make learning and composition easier',
    },
  },
  // Accounts, sync and the Song Library: what the app says for each answer of the music service
  // (src/lib/music/messages.ts). "Song Library" is the name of the public library of songs.
  music: {
    // Shown when the sign-in ended on its own (it expired), with a "Sign in" button beside it.
    signed_out: 'You are signed out.',
    // A button label. The app says "sign in", never "log in".
    sign_in: 'Sign in',
    signed_in: 'Signed in.',
    signed_in_as: 'Signed in as {{name}}',
    sign_in_failed: "Couldn't sign in. Try again.",
    sign_in_cancelled: 'Sign-in canceled.',
    sign_in_expired: 'Signing in took too long. Try again.',
    sign_in_unavailable: "Couldn't reach the sign-in service. Try again in a few minutes.",
    account_suspended: 'Your account is suspended. Your songs on this device stay here.',
    // A Closed Account: its deletion was asked for and is waiting out its days; signing in on the
    // accounts site offers to cancel it.
    account_closed:
      'Your account is waiting to be deleted. To keep it, sign in on the accounts site and cancel the deletion. Your songs on this device stay here.',
    account_removed: 'Your account was removed. Your songs on this device stay here.',
    // wait is how long the service asks the app to wait, already written in the language of the
    // page as a time from now, such as "in 30 seconds" or "in 2 hours".
    rate_limited: 'Too many requests. Try again {{wait}}.',
    no_answer: "Couldn't reach the service. Check your connection and try again.",
    // The service could not take what the app sent: a fault of the app, or of what was typed. Said
    // for songs, profiles and reports alike, so it names none of them.
    input_refused:
      "Couldn't send this. Check what you entered and try again. If it keeps happening, update the app.",
    // A song the person chose to keep in their account is too large to be kept there.
    file_too_large:
      '"{{song_name}}" is too large to keep in your account. It stays on this device.',
    file_too_large_to_publish: 'This song is too large to publish.',
    // used and allowed are numbers of songs kept in the account.
    allowance_full:
      'Account full ({{used}} of {{allowed}} songs). Delete a song from your account or keep one only on this device.',
    folder_limit_reached: 'Your account has reached its limit of {{max}} folders.',
    not_a_song: 'This song could not be read, so it cannot be published.',
    old_version: 'This song uses an older file format. Open the song, save it and try again.',
    newer_version: 'This song uses a newer file format. Update the app and try again.',
    // app is the name of the other app, "Sky Music" or "Genshin Music", which is not translated.
    wrong_game: 'This song is for {{app}}. Publish it from {{app}}.',
    // A chart is a song of the VSRG (rhythm game) modes.
    chart_not_accepted: 'Rhythm game charts cannot be published yet.',
    // Refused when it has fewer notes than notes, or lasts less than seconds: either one.
    empty_song:
      'This song is too short to publish. It needs at least {{notes}} notes and must last at least {{seconds}} seconds.',
    already_in_library: 'This song is already in the Song Library.',
    notes_hidden_by_owner:
      "You can't publish this song because a song with the same notes was hidden from the Song Library.",
    // A question: the page offers to publish without naming the original song.
    remix_not_found:
      'The original song is no longer in the Song Library. Publish without linking to it?',
    remix_of_itself: "A song can't be a remix of itself.",
    game_changed:
      'The published song is for {{app}}. Use {{app}} to publish the updated song, or update only the text here.',
    // The automatic check refused the words of a title, artist or description.
    text_refused: "This can't be published as written. Change the wording and try again.",
    // The automatic check refused the words of a profile name or description.
    profile_text_refused: "This profile text couldn't be published. Change it and try again.",
    automated_text_refused: 'An automatic check rejected this text.',
    ask_human_review: 'Ask for human review',
    // Under a field the app checks before sending: what in the text cannot be taken, and what to do.
    // A tab, an invisible character or a character that changes the direction of text.
    text_character: 'Remove any tabs or invisible characters, or retype the text.',
    // A title, an original artist or a name holding a web address or an email address.
    text_address: 'Remove any web or email addresses.',
    // A Published Song's title holding an @, which the Song Library's search reads as an author's handle.
    text_handle_mark: 'Remove the @. In the Song Library, @ is used to search for authors.',
    // A song's description holding a link, a picture, an HTML tag or a web address.
    text_outside: 'Remove any links, images, HTML tags or web addresses.',
    // A profile's name that reads as Specy's, an app's or their staff's, such as "Specy Team" or "Admin".
    text_claims:
      "Choose a name that doesn't look like an official name for the apps or their staff.",
    // The check of a text did not answer; it can stay so until the next day, so these promise no time.
    text_check_unavailable: "Couldn't check the song text. Try again later.",
    profile_check_unavailable: "Couldn't check your profile text. Try again later.",
    // wait is as in rate_limited: the limit counts the songs published in one day from the first.
    publishing_limit_reached: "You've reached your daily publishing limit. Publish again {{wait}}.",
    published_song_not_found: 'This song is no longer in the Song Library.',
    review_of_own_song: "You can't review your own song.",
    author_not_found: "This profile is missing or isn't public.",
    not_a_remix: "This song isn't a remix.",
    // A handle is the unique @name of a profile in the Song Library.
    handle_taken: 'This handle is taken.',
    handle_reserved: 'This handle is not available.',
    handle_rules:
      'Use {{min}} to {{max}} characters: lowercase letters (a–z), digits and underscores. Start with a letter.',
    // date is a date, already written in the language of the page.
    handle_changed_recently: 'You can change your handle again on {{date}}.',
  },
  // The account in the app: the account page, the account button on the rail, the account row at
  // the top of Settings, signing in and out, and the notices the music service sends. "Song
  // Library" is the name of the public library of songs. The app says "sign in", never "log in".
  account: {
    // A button and the page's name: the person's account.
    account: 'Account',
    page_title: 'Your account',
    page_description: 'Manage your {{app}} account, your profile and the songs in your account.',
    // Under the person's name, beside whether their profile is public: app is the name of this app,
    // "Sky Music" or "Genshin Music", which is not translated. No full stop: it is a short line.
    signed_in_to: 'Signed in to {{app}}',
    // app and other_app are "Sky Music" and "Genshin Music": each app has its own sign-in.
    signed_in_separately: '{{app}} and {{other_app}} have separate sign-ins.',
    // Opens the accounts site, where the email, password and name are changed.
    account_settings: 'Account settings',
    sign_out: 'Sign out',
    // Under the page's title when no one is signed in.
    signed_out_lead: "You're not signed in.",
    // What an account adds, one line each beside an icon, under the line above.
    perk_sync: 'Keep your songs on every device you sign in on',
    perk_publish: 'Publish your songs in the Song Library',
    perk_review: "Review other people's songs",
    works_without_account: 'The rest of {{app}} works without an account.',
    // The sign-in ended on its own (it expired); the songs of the account are still on the device.
    // The title, then the text under it, beside a clock icon.
    sign_in_ended_title: 'Your sign-in expired',
    sign_in_ended:
      "Your songs are still on this device. Sign in again to keep syncing them, or sign out to remove your account's songs from this device.",
    // The main button when the sign-in expired.
    sign_in_again: 'Sign in again',
    not_signed_in: 'Not signed in',
    keep_songs_everywhere: 'Sync songs across devices.',
    songs_title: 'Songs in your account',
    // used and allowed are numbers: how many songs the account holds, and how many it may hold.
    allowance: '{{used}} of {{allowed}}',
    // Worded with the count after the words, so that no language needs a plural for it.
    allowance_songs: 'Songs in your account: {{used}} of {{allowed}}',
    // Shown in place of the numbers before the service has said them.
    allowance_unknown: 'Not counted yet',
    // number is a number of songs.
    only_on_device: 'Songs only on this device: {{number}}',
    // A button beside the line above: it opens a list for choosing which of them to move.
    move_songs: 'Move to account',
    // When this device last synced with the account, on the account page and in the Settings
    // panels' account row. when is a time before now, already written in the language of the page,
    // such as "5 minutes ago" or "yesterday".
    synced: 'Synced {{when}}',
    // The same after a week or more; date is a day, such as "Dec 4, 2026".
    synced_on: 'Synced on {{date}}',
    synced_just_now: 'Synced just now',
    not_synced_yet: 'Not synced yet',
    // A button that syncs with the account at once instead of waiting.
    sync_now: 'Sync now',
    // Under toast:not_synced, when "Sync now" got no answer from the account.
    sync_no_answer: "Couldn't reach your account. Your changes stay on this device and sync later.",
    recently_deleted: 'Recently deleted',
    // number is a number of songs.
    recently_deleted_count: 'Recently deleted ({{number}})',
    recently_deleted_text:
      'Songs deleted from your account in the last 30 days. Restore a song to bring it back on every device.',
    nothing_deleted: 'No songs deleted from your account in the last 30 days.',
    // when is a time from now, already written in the language of the page, such as "in 12 days".
    removed_for_good: 'Permanently deleted {{when}}',
    restore: 'Restore',
    // The name of the Restore button for screen readers; song_name is the name of a song.
    restore_song: 'Restore "{{song_name}}"',
    restored: '"{{song_name}}" is back in your account.',
    // The song's 30 days ran out, or another device restored it, before Restore was pressed.
    restore_gone: '"{{song_name}}" is no longer in Recently deleted.',
    not_loaded: "Couldn't load this.",
    // In the place of a whole page of accounts or the Song Library that could not be loaded: when
    // the reason is something else than no connection, and when it is no connection.
    page_not_loaded: "Couldn't load this page.",
    page_offline: "You're offline. This page will load when you reconnect.",
    // Under it: goes back to the page before, or to the Home page when there is none in the app.
    go_back: 'Go back',
    // Beside it on a page of the app's own that could not be loaded: opens the app's Home page.
    go_home: 'Home',
    try_again: 'Try again',
    offline_title: "You're offline",
    offline_tag: 'Offline',
    page_service_unavailable:
      'The service did not respond right now. Try again in a moment. Your local songs still work on this device.',
    page_rate_limited: 'Too many requests right now. Wait a moment and try again.',
    page_load_failed: 'Something prevented this page from loading. Try again in a moment.',
    works_offline: 'Works offline:',
    local_tools: 'Local tools:',
    offline: "You're offline. Showing account info from your last connection.",
    notices_title: 'Notices',
    // A quiet line under the newest notices that shows the earlier ones in place; number is how many.
    earlier_notices: 'Earlier notices ({{number}})',
    // Shown while the app leaves for the accounts site to sign in.
    signing_in: 'Signing in…',
    // Shown instead of signing in when the app runs on a developer's computer against Beta's music
    // service, which takes from a local address only the public reads of the Song Library.
    sign_in_needs_local:
      'This app is running locally against Beta, which only allows browsing the Song Library from this address. Use the local music service to sign in.',
    // app is "Sky Music" or "Genshin Music". A question with the answers Cancel (common:cancel) and
    // Sign out (sign_out above).
    sign_out_question:
      'Sign out of {{app}} on this device?\n\nSongs in your account are removed from this device, but they stay in your account and come back when you sign in again.\nSongs that are only on this device are kept.',
    saving_changes: 'Saving changes to your account…',
    // songs is a list of song names, one per line.
    not_saved_question:
      "Couldn't save these songs to your account:\n\n{{songs}}\n\nKeep them on this device?",
    keep_on_device: 'Keep on this device',
    keep_on_device_text: 'They stay only on this device.',
    remove_them: 'Remove songs',
    remove_them_text: "You'll lose anything that hasn't synced.",
    signed_out: 'Signed out.',
    // Another account was signed in on this device while the person was deciding to sign out.
    sign_out_stopped: 'Sign-out canceled because the account changed.',
    // songs is a list of song names, such as "Lantern Rite and Paper Boats".
    changed_songs_kept: 'These songs changed during sign-out and stayed on this device: {{songs}}',
    unnamed_song: 'Unnamed song',
    // A notice from the Song Library's moderators. title is the name of the person's song, and
    // reason one of the sentences below.
    notice_song_hidden: 'Your song "{{title}}" was hidden from the Song Library. {{reason}}',
    notice_song_restored: '"{{title}}" is back in the Song Library. {{reason}}',
    notice_profile_hidden: 'Your profile was hidden from the Song Library. {{reason}}',
    notice_profile_restored: 'Your profile is back in the Song Library. {{reason}}',
    notice_legal_basis: 'Legal basis',
    notice_automated: 'This decision used an automated tool.',
    notice_manual: 'A person made this decision.',
    // The link under a moderation notice when a person made the decision: it opens the page to
    // contest it. When an automated tool decided, the link asks for a human review instead.
    notice_contest: 'Contest this decision',
    download_data_title: 'Download your data',
    download_music_data: 'Download my music account data',
    download_music_data_description:
      'Includes your music profile, synced and published songs, folders, and reviews from both Genshin Music and Sky Music.',
    download_platform_data: 'Open account settings',
    download_platform_data_description:
      'Go to your account settings to download your email address, sign-in details, and connected apps.',
    download_music_data_error: 'Couldn’t download your music account data. Try again.',
    // The account page's card for the Last Editor setting: whether a song the person downloads as
    // a file or shares by link names them as the last person who edited it. "Last editor" is the
    // person who last changed the song's notes.
    last_editor_title: 'Song files and share links',
    last_editor_switch: 'Credit me if I edited the song last',
    last_editor_description:
      'Turn this off to leave out that credit when you download a song as a file or share it with a link.',
    last_editor_error: 'Couldn’t save your choice. Try again.',
    // wait is as in rate_limited, such as "in 20 minutes".
    download_music_data_limited: "You've reached the hourly download limit. Try again {{wait}}.",
    // A session that expired while the page was open. The next control signs in again.
    download_music_data_signed_out:
      'Your sign-in expired. Sign in again to download your music account data.',
    song_hidden_reason: {
      broken: "It doesn't play properly.",
      misleading: "Its title or description doesn't match the song.",
      offensive: 'It has offensive content.',
      copied: "It copies another person's song.",
      copyright: 'We restricted it after a copyright notice.',
      legal: 'A legal restriction applies.',
      other: 'It breaks the rules of the Song Library.',
    },
    profile_hidden_reason: {
      'offensive-name': 'Its name is offensive.',
      'offensive-description': 'Its description is offensive.',
      impersonation: 'It pretends to be someone else.',
      'spam-links': 'Its links are spam.',
      copyright: 'We restricted it after a copyright notice.',
      legal: 'A legal restriction applies.',
      other: 'It breaks the rules of the Song Library.',
    },
    restored_reason: {
      reviewed: 'We reviewed it again and found it follows the rules.',
      changed: 'The updated version follows the rules.',
      mistake: 'It was hidden by mistake.',
    },
  },
  // Listening to a song of the Song Library without opening it in the Player: it plays through the
  // app's own instruments, with a small player at the bottom of the page.
  listen: {
    // A button that plays the song.
    listen: 'Listen',
    // The names of the button for screen readers; song_name is the name of a song.
    listen_to: 'Listen to "{{song_name}}"',
    pause_song: 'Pause "{{song_name}}"',
    // While the song and its instruments load.
    loading_song: 'Loading "{{song_name}}"…',
    // The small player at the bottom of the page, for screen readers.
    now_playing: 'Now playing',
    // The bar that shows, and changes, where the song is, for screen readers.
    position: 'Position in the song',
    // position and duration are times such as "1:05" and "3:20", for screen readers.
    position_of_duration: '{{position}} of {{duration}}',
    // Closes the small player, which stops the song.
    close_player: 'Stop and close',
    // The two handles on the small player's bar that mark the part of the song played (the
    // "section", as the Player calls it), for screen readers.
    section_start: 'Section start',
    section_end: 'Section end',
    cannot_play: "Couldn't play this song.",
    // Every part of the song is muted, or it has no notes.
    nothing_to_play: 'This song has no playable notes.',
    // The Listening Limit: a song of the Song Library could not be opened for the person. Each is a
    // question with "Sign in" as its main answer, and not_now beside it. A reader with no sign-in
    // who could not be checked, or did not pass the check:
    limit_sign_in: 'Sign in to keep listening to songs from the Song Library.',
    // With no sign-in, too many different songs in an hour or a day; time is a wait such as
    // "20 minutes" or "5 hours".
    limit_signed_out:
      "You've reached the listening limit. Sign in to keep listening, or try again in about {{time}}.",
    // Signed in, the different songs an account may open in a day; limit is how many, and time
    // when more may be opened, in the person's time zone, such as "09:00" or "Monday 09:00".
    limit_signed_in:
      "You've reached today's limit of {{limit}} different songs. You can open more at {{time}}. Songs you've already opened today still play.",
    // Signed in, a limit over an hour, which only the owner gives an account; time as above.
    limit_wait: "You've reached the listening limit. Try again in about {{time}}.",
    // The answer that closes the question.
    not_now: 'Not now',
  },
  // An author's profile in the Song Library, and the page where a person edits their own. A profile
  // is named by its name and its handle, the unique @name of a profile. A "Download" is taking a
  // song of the Song Library into one's own songs.
  profile: {
    // The page's name, in the address bar; and its description for search engines, where app is the
    // app's name, such as "Sky Music".
    page_title: 'Profile',
    page_description: "Explore an author's songs and links in the {{app}} Song Library.",
    // The description of one author's profile for search engines and link previews; author is
    // their name.
    author_description:
      'Listen to, play and download songs by {{author}} in the {{app}} Song Library.',
    edit_title: 'Edit your profile',
    edit_description:
      'Edit your name, handle, picture, description and links in the {{app}} Song Library.',
    // In the profile's menu: shares the address of the profile.
    share: 'Share',
    link_copied: 'Profile link copied.',
    link_not_copied: "Couldn't copy the profile link.",
    // The description is cut after four lines: these show all of it, and cut it again.
    show_more: 'Show more',
    show_less: 'Show less',
    // Under a profile that has no songs in the Song Library.
    no_songs: 'No songs yet.',
    // Shown to a person on their own profile before it is public.
    not_public: 'Publish a song or save your profile here to make it public.',
    set_up: 'Set up profile',
    // The buttons that open the author's pages on other sites. For screen readers: name is their name
    // there, and service the site's name, such as "YouTube".
    links_label: 'Links',
    link_label: '{{name}} on {{service}}',
    // The names of the sites a profile can link to. Write them as the sites write themselves in the
    // language; most keep their own name.
    service: {
      youtube: 'YouTube',
      bilibili: 'bilibili',
      discord: 'Discord',
      x: 'X',
      tiktok: 'TikTok',
      twitch: 'Twitch',
      weibo: 'Weibo',
      niconico: 'niconico',
      pixiv: 'pixiv',
      instagram: 'Instagram',
      soundcloud: 'SoundCloud',
    },
    // The card about one's own profile on the account page, and its state.
    your_profile: 'Your profile',
    state_public: 'Public in the Song Library',
    state_not_public: 'Not public yet',
    state_hidden: 'Hidden from the Song Library',
    // Opens one's own profile as others see it.
    view: 'View',
    // On the account page, beside "View": opens the page that edits one's own profile.
    edit_profile: 'Edit profile',
    // On the account page, beside "Edit profile": opens one's own profile as others see it.
    view_profile: 'View profile',
    // Beside Save, at the foot of the editing page, while the form holds changes not saved yet.
    unsaved_changes: 'Unsaved changes',
    // The editing page's parts. The name is what the profile shows; the handle is the unique @name.
    // The title of the editing page's first panel, which holds the name, the handle and the picture.
    name_and_picture: 'Name and picture',
    name: 'Name',
    // A button that clears the name set here, so that the profile shows the account's name again.
    use_account_name: 'Use account name',
    name_follows_account: 'Leave blank to use your account name.',
    handle: 'Handle',
    handle_made_for_you: 'Leave blank to get a handle when you save.',
    picture: 'Picture',
    // The choice of no picture: the profile shows the first letter of its name in a circle.
    picture_none: 'No picture',
    // The name of each picture a profile chooses from, for screen readers and its tooltip: what its
    // drawing shows, short. Each is a small round drawing of one thing in one colour.
    picture_name: {
      lyre: 'Classical lyre',
      harp: 'Folk harp',
      flute: 'Wooden flute',
      horn: 'Coiled horn',
      drum: 'Drum and sticks',
      bell: 'Bell',
      piano: 'Piano keys',
      violin: 'Violin and bow',
      star: 'Star',
      moon: 'Crescent moon',
      sun: 'Sun',
      cloud: 'Cloud',
      lantern: 'Paper lantern',
      bird: 'Songbird',
      candle: 'Candle',
      compass: 'Pocket compass',
      lute: 'Lute',
      boat: 'Paper boat',
    },
    description: 'Description',
    description_placeholder: 'Say who you are and what you play.',
    // The formatting controls for the description, for screen readers and tooltips.
    marks: 'Text formatting',
    mark: {
      bold: 'Bold',
      italic: 'Italic',
      heading: 'Heading',
      list: 'List',
      quote: 'Quote',
    },
    // Shows the description as others will see it.
    preview: 'Preview',
    // How many more characters the description can hold; the form is chosen by the count.
    'characters_left+one': '{{number}} character left',
    'characters_left+other': '{{number}} characters left',
    links: 'Links',
    // Beside "Links" on the editing page: how many links the profile has, of the most it can have;
    // number and max are numbers, such as "2 of 6".
    links_count: '{{number}} of {{max}}',
    // For screen readers: the list of sites, and the name typed for one; service is the site's name.
    link_service: 'Site',
    link_name: 'Your name on {{service}}',
    // What is typed for a link, shown in its empty box.
    link_kind: {
      handle: 'your name',
      number: 'your user ID',
      invite: 'invite code',
    },
    remove_link: 'Remove {{service}} link',
    add_link: 'Add link',
    // max is a number; the form is chosen by it.
    'links_max+one': 'Up to {{max}} link.',
    'links_max+other': 'Up to {{max}} links.',
    link_empty: 'Fill in this field or remove the link.',
    link_shape: 'Check what you entered. Enter only the part after the address shown.',
    // max is a number of characters.
    name_too_long: 'Use {{max}} characters or fewer.',
    description_too_long: 'Use {{max}} characters or fewer.',
    description_outside:
      'Remove links, images and web addresses from your description. Add your pages under Links.',
    // Said before the first save, when the profile is not public yet.
    becomes_public: 'Saving makes your profile and published songs visible in the Song Library.',
    saved: 'Profile saved.',
    offline: "You're offline. Reconnect to save your profile.",
    // An author's profile that could not be read with no connection.
    author_offline: "You're offline. Reconnect to view this profile.",
    not_found_title: 'Author not found',
    not_public_title: 'Profile not public',
    hidden_title: 'Profile hidden',
    load_failed_title: "Couldn't load this profile",
    // Asked before leaving for a link on a profile: service is the site's name, such as "YouTube",
    // and address the whole address the link goes to, shown on its own line.
    leave_for_link: 'Leave the app to open {{service}}?\n{{address}}',
    // Asked before leaving the editing page with changes that are not saved.
    leave_unsaved: 'Leave without saving your profile changes?',
    // Said to screen readers while a save is under way, when the fields cannot be changed.
    saving: 'Saving your profile… You can edit again when it finishes.',
  },
  // The Song Library read from elsewhere: the Player's Library tab, a quick search of the Song Library
  // whose songs play on the keyboard without being kept; and, with no connection, the lists and the
  // songs' pages the person saw earlier, kept on the device and marked as seen earlier.
  library_reading: {
    // The link beside the title of the Player's Library tab that opens the Song Library's own page.
    full_library: 'Open Song Library',
    // The title of a song in the Player's tab, for screen readers: pressing it plays the song on the
    // keyboard. song_name is the song's title.
    play_song: 'Play "{{song_name}}" without saving it',
    // Said when a title is pressed while the Player records notes: a song played would hide the
    // recording's Stop.
    recording: 'Stop the recording before you play a song.',
    // When something shown with no connection was seen, over the songs or on a song's page: when is written by the browser in the reader's language, such as
    // "5 minutes ago" or "yesterday"; date is a day, such as "2 Dec 2026".
    seen: 'Seen {{when}}',
    seen_on: 'Seen on {{date}}',
    // With no connection, when the list asked for was not kept: list says what is shown instead, such
    // as "All songs", or what was searched with the number of filters chosen.
    not_kept: "This list isn't available offline. Showing {{list}}.",
    // For screen readers: the links to each list kept.
    lists_label: 'Previously viewed lists',
    // A list kept with no search, and one kept with a search: search is what was typed.
    all_songs: 'All songs',
    searched: '“{{search}}”',
    // How many filters a list kept had; number is written, and the form is chosen by the count.
    'filters+one': '{{number}} filter',
    'filters+other': '{{number}} filters',
  },
  // The Song Library's page: songs other people published, searched, filtered, listened to and
  // downloaded into the person's own songs. A "Download" is taking such a song into one's own songs.
  library: {
    // The page's name: on Home, as the page's title and in its address bar.
    title: 'Song Library',
    // The page's title where there is room for one word only, as on a phone held sideways.
    title_short: 'Library',
    // The page's main button, which opens the page that publishes one of the person's songs; and
    // its shorter words on a phone.
    publish_song: 'Publish a song',
    publish_short: 'Publish',
    // The link beside "Publish a song", shown while someone is signed in: it opens the page of the
    // songs they published, with their figures. On a phone only its icon shows.
    your_published_songs: 'Your published songs',
    // The page's description for search engines; app is the app's name, such as "Sky Music".
    page_description: 'Find, listen to and download songs from the {{app}} community.',
    // Home's card for the page.
    home_text: 'Find, listen to and download songs from other players.',
    // The search box. It matches the title, the original artist and the person who published it.
    search_placeholder: 'Search titles, artists, authors',
    search_label: 'Search the Song Library',
    // The search box's shorter hint, on a phone.
    search_placeholder_short: 'Search songs',
    clear_search: 'Clear search',
    // Under the search box, while what is typed is too short to search: a word needs this many
    // characters, except in Chinese, Japanese and Korean, where one character is enough. count is
    // always 3, so the words can be written for that number.
    search_too_short: 'Type at least {{count}} characters to search.',
    // The order of the songs: the best first, or the newest first.
    sort_label: 'Sort songs',
    sort_best: 'Best',
    sort_newest: 'Newest',
    // The name of the order's choice in the filters.
    sort_by: 'Sort by',
    // The headings of the page's sections: the songs best rated, the newest songs, and, once a
    // search, a filter or an order is chosen, the one list of songs that match.
    best_rated: 'Best rated',
    newest: 'Newest',
    results: 'Results',
    // Beside the heading of the whole list of the best rated songs: shows the two sections again.
    best_and_newest: 'Best rated and newest',
    // The button that shows and hides the filters, and the filters it shows.
    filters: 'Filters',
    filters_label: 'Song filters',
    // Takes away every filter chosen.
    clear: 'Clear',
    clear_filters: 'Clear filters',
    // In the filters: takes away every filter, the game chosen and the order.
    clear_all: 'Clear all',
    // A chosen filter, shown as a small button that takes it away; filter is what it filters by,
    // such as "Lyre or Zither". For screen readers.
    remove_filter: 'Remove filter {{filter}}',
    game: 'Game',
    // The songs of every game the apps are made for, not only this app's.
    all_games: 'All games',
    kind: 'Song type',
    // A song written note by note in the composer, or played and recorded on the keyboard.
    kind_composed: 'Composed',
    kind_recorded: 'Recorded',
    // How hard a song is to learn and play, from 1 to 5, worked out from its notes.
    complexity: 'Complexity',
    complexity_level: {
      very_easy: 'Very easy',
      easy: 'Easy',
      medium: 'Medium',
      hard: 'Hard',
      very_hard: 'Very hard',
    },
    // level is one of the five words above.
    complexity_of: 'Complexity: {{level}}',
    // A filter that keeps the songs one person can play whole on one of the game's instruments.
    // In the Song Library it is one chip named by this word, with the hint under the pointer;
    // among a person's own songs it is a group of this name whose one chip is the second phrase.
    playable: 'Playable',
    playable_hint: 'Songs one person can play whole on one instrument',
    playable_one_instrument: 'On one instrument',
    // The same filter in one phrase, among the filters chosen; and a song's fact when one
    // instrument has a key for every one of its notes.
    playable_on_one: 'Playable on one instrument',
    // The same fact once the song's file is read; instrument is that instrument's name.
    playable_on: 'Playable on {{instrument}}',
    // A song's fact when no one instrument has a key for every one of its notes.
    playable_needs_more: 'Needs more than one instrument',
    // How long a song lasts.
    length: 'Length',
    length_range: {
      'under-1-min': 'Under 1 min',
      '1-to-3-min': '1–3 min',
      '3-to-5-min': '3–5 min',
      'over-5-min': 'Over 5 min',
    },
    // time is a length such as "2:31", for screen readers.
    length_of: 'Length: {{time}}',
    instruments: 'Instruments',
    // Shown on an instrument that cannot be chosen; max is a number.
    instruments_max: 'Choose up to {{max}} instruments.',
    // Shows every instrument; number is how many there are. And shows only the first few again.
    instruments_all: 'All instruments ({{number}})',
    instruments_fewer: 'Fewer instruments',
    // Before a song's instruments, for screen readers; names is a list such as "Lyre, Zither".
    instruments_of: 'Instruments: {{names}}',
    categories: 'Categories',
    category: {
      game: 'Game music',
      anime: 'Anime',
      vocaloid: 'Vocaloid',
      'film-tv': 'Film and TV',
      pop: 'Pop',
      'k-pop': 'K-pop',
      rock: 'Rock',
      'hip-hop': 'Hip-hop and R&B',
      rap: 'Rap',
      electronic: 'Electronic',
      classical: 'Classical',
      jazz: 'Jazz',
      folk: 'Folk',
      worship: 'Hymns and worship',
      holiday: 'Holidays',
      children: "Children's songs",
      meme: 'Memes',
      // Scales, études and other pieces for practising rather than for listening.
      exercise: 'Scales and exercises',
      original: 'Original music',
    },
    // A song made for the other app. app is that app's name, such as "Sky Music".
    other_game: 'Made for {{app}}. The app converts it when you play or download it.',
    // The average of a song's reviews, from 1 to 5 stars; number is how many reviews, written, and
    // the form is chosen by it (i18next's plural forms: +one, +few, +many, +other).
    'average_of+one': 'Average of {{number}} review',
    'average_of+other': 'Average of {{number}} reviews',
    // Before a song has enough reviews to show their average.
    few_reviews: 'Not enough reviews yet',
    // Shown quietly in a song's row where the average of its reviews would be, while it has too few
    // reviews to show one. It describes the song ("a new song").
    new_song: 'New',
    // The name of "New" above for screen readers: the song is new, and has too few reviews to show
    // their average.
    new_song_label: 'New. Not enough reviews yet.',
    // How many times a song was downloaded; number is written short, such as "1.2K", and the form
    // is chosen by the count, as above.
    'downloads+one': '{{number}} download',
    'downloads+other': '{{number}} downloads',
    // The button that downloads a song, for screen readers. song_name is the song's title.
    download_song: 'Download "{{song_name}}"',
    downloading: 'Downloading "{{song_name}}"…',
    downloaded: 'Downloaded "{{song_name}}".',
    // A song already downloaded: the tooltip of its button, and the button's name for screen
    // readers, which opens the song in Play & Practice.
    in_your_songs: 'In your songs',
    open_in_player: 'In your songs. Open "{{song_name}}" in Play & Practice',
    not_a_song: 'Couldn\'t open "{{song_name}}" as a song.',
    // After the title and the author in the small player at the foot of the page, which together
    // are a link to the song's own page.
    open_song_page: 'Open song',
    // In the small player at the foot of the page while the song listened to is being fetched; also
    // said to screen readers. Written whole, with its own closing punctuation.
    song_loading: 'Loading…',
    // The person who published a song, for screen readers; name is their name.
    songs_by: 'Songs by {{name}}',
    songs_label: 'Songs',
    show_more: 'Show more',
    // Beside the heading of a section of songs: shows all of the section's songs.
    see_all: 'See all',
    loading_more: 'Loading more songs…',
    // For screen readers, said each time the list changes; number is how many songs it shows,
    // written after the words, so that no language needs a plural for it.
    shown_count: 'Songs shown: {{number}}',
    // At the foot of the open filters: how many songs match them. The library says how many it has
    // shown, and whether it has more: number is written after the words, so that no language needs
    // a plural for it.
    matching: 'Matching songs: {{number}}',
    matching_more: 'Matching songs: {{number}} or more',
    // In the same place while the songs are being looked for.
    matching_loading: 'Finding matches…',
    // In the same place when the library gave no answer, so that the number is not known.
    matching_unknown: "Couldn't count matches.",
    // In the same place when, with no answer, songs seen earlier are shown under the filters; number
    // is how many, written after the words, so that no language needs a plural for it.
    matching_kept: 'Previously viewed songs shown: {{number}}',
    no_results: 'No songs match.',
    // After "No songs match." where the list shows.
    try_another_search: 'Try another search.',
    show_all_games: 'Show songs from all games',
    empty: 'No songs in the Song Library yet.',
    offline:
      'You are offline. The Song Library needs a connection. You can still play the songs on this device.',
    open_player: 'Open Play & Practice',
    no_answer: "Couldn't reach the Song Library.",
    try_again: 'Try again',
  },
  // A song's own page in the Song Library, and what the person's own songs show of the Song
  // Library. A "Download" is taking a song of the Song Library into one's own songs; a "Review" is
  // a score from 1 to 5 stars; a "Remix" is a song made from another song of the Song Library.
  library_song: {
    // The page's description for search engines; app is the app's name, such as "Sky Music".
    page_description: 'Listen to, play or download a song from the {{app}} Song Library.',
    // The description of one song's page for search engines and link previews, when the song has
    // none of its own; song_name is its title, author the name of the person who published it.
    song_description:
      'Listen to, play or download "{{song_name}}", published by {{author}} in the {{app}} Song Library.',
    // artist is the person or group who made the music the song plays.
    original_artist: 'Original artist: {{artist}}',
    // The person who published the song, for screen readers; name is their name.
    published_by: 'Published by {{name}}',
    // A song made for the other app; app is that app's name, such as "Sky Music".
    made_for: 'Made for {{app}}',
    // The count of a song's reviews; number is written, and the form is chosen by it (i18next's
    // plural forms: +one, +few, +many, +other).
    'reviews_count+one': '{{number}} review',
    'reviews_count+other': '{{number}} reviews',
    tempo: 'Tempo',
    // bpm is a number of beats per minute.
    tempo_value: '{{bpm}} BPM',
    notes: 'Notes',
    published: 'Published',
    // The last time the author published the song again.
    updated: 'Last updated',
    // The buttons of the page. Play opens the song in Play & Practice without adding it to the
    // person's songs; Practice and Approach are its two modes for learning a song.
    play: 'Play',
    play_song: 'Play "{{song_name}}" on the keyboard',
    practice: 'Practice',
    approach: 'Approach',
    practice_song: 'Practice "{{song_name}}" on the keyboard',
    approach_song: 'Play "{{song_name}}" in Approach mode',
    // The heading over the ways to open the song (Play, Practice, Approach, Edit a copy), on a Song
    // Library song's page and on a shared song's page, and the short line under each of them, which
    // says what happens. Keep the lines short: they sit in small tiles, on phones too.
    open_in: 'Open song',
    play_hint: 'Watch it played on the keyboard',
    practice_hint: 'Learn to play this song on the keyboard',
    approach_hint: 'Learn the timing of this song',
    edit_copy_hint: 'Edit your own copy in the Composer',
    // Said of Practice and Approach while the person does not have the song yet: one press
    // downloads it, then opens it in Play & Practice.
    adds_to_your_songs: 'Downloads the song first',
    // A quiet line under the buttons, shown while the person does not have the song yet.
    download_again: 'Download again',
    download_again_song: 'Download another copy of "{{song_name}}"',
    downloaded_again: 'Downloaded another copy of "{{song_name}}".',
    // Downloads the song and opens it in the composer, to make a new song from it.
    edit_copy: 'Edit a copy',
    edit_copy_song: 'Edit a copy of "{{song_name}}" in the Composer',
    // Asked when the person already has a copy of the song, which may hold their own changes; the
    // answers are the two below, each with its second line, and Cancel.
    edit_copy_question: 'You already have "{{song_name}}". Which copy do you want to edit?',
    edit_copy_open: 'Existing copy',
    edit_copy_open_text: 'Save edits to the copy you have.',
    edit_copy_new: 'New copy',
    edit_copy_new_text: 'Download the song again and edit the new copy.',
    // In place of "Edit a copy" on the page of the person's own published song: opens their song
    // itself in the composer, no copy made. The second is the short line under it.
    edit: 'Edit',
    edit_hint: 'Change your song in the Composer',
    edit_song: 'Edit "{{song_name}}" in the Composer',
    // The "⋯" menu of the page.
    share: 'Share',
    link_copied: 'Song link copied.',
    link_not_copied: "Couldn't copy the song link.",
    report: 'Report',
    // Opens the author's own song, the one they published.
    view_in_my_songs: 'View in my songs',
    // Before the title and the author of the song this one was made from.
    edited_from: 'Remix of',
    // The heading over the card of the song this one was made from.
    edited_from_heading: 'Original song',
    // The song's reviews.
    reviews: 'Reviews',
    // average is a number from 1 to 5, already written; for screen readers.
    average_stars: 'Average: {{average}} out of 5 stars',
    // The two optional scores of a review.
    accuracy: 'Accuracy',
    playability: 'Playability',
    accuracy_help: 'How closely the song matches the original music',
    playability_help: 'How comfortable the notes are to play on the instrument',
    // How many reviews gave each number of stars, as five small bars; for screen readers. stars
    // is a number from 1 to 5, and number how many reviews gave it, written after the words, so
    // that no language needs a plural for it.
    spread_label: 'Reviews by star count',
    spread_row: 'Reviews giving {{stars}} out of 5: {{number}}',
    // The person's own review of the song.
    your_review: 'Your review',
    overall: 'Overall',
    optional: 'optional',
    // The name of one star or dot, for screen readers; name is Overall, Accuracy or Playability,
    // and score a number from 1 to 5.
    score_of: '{{name}}: {{score}} out of 5',
    review_saved: 'Review saved.',
    review_removed: 'Review removed.',
    // Said with a "Try again" button.
    review_not_read: "Couldn't load your review.",
    // After a review was sent and no answer came, and reading it again failed too.
    review_not_known: "Couldn't confirm whether your review was saved. Try again.",
    // Stars chosen while signed out are not sent when the person signs in as the song's author.
    kept_score_own: "You can't review your own song. Your stars weren't submitted.",
    remove_review: 'Remove my review',
    // A question with the answers No and Yes; song_name is the song's title.
    remove_review_question: 'Remove your review of "{{song_name}}"?',
    sending: 'Sending…',
    sign_in_to_review: 'Sign in to review this song.',
    // Said under the line above, once a star was pressed.
    score_kept: 'Your stars will be submitted when you sign in.',
    offline: 'You are offline.',
    // Remixes: songs other people made from this one.
    made_from_this: 'Remixes',
    // number is how many such songs there are in all.
    show_all: 'Show all ({{number}})',
    // name is the name of the person who published the song.
    more_by: 'More by {{name}}',
    // The song's notes, drawn as the Sheet Visualizer draws them.
    sheet: 'Sheet',
    show_whole_sheet: 'Show full sheet',
    show_less_sheet: 'Show less',
    sheet_not_shown: "Couldn't display the sheet.",
    // The breakdown of why a song is hard to play by hand, shown on its page once its file is read.
    complexity_heading: 'Complexity breakdown',
    // Whether the song plays with one hand, either way, or requires both hands.
    complexity_hands: {
      'one-hand': 'One hand',
      either: 'One or two hands',
      'two-hands': 'Two hands',
    },
    // The fewest fingers per hand the song's chords need (1 to 4). Beginners play with one or two.
    // number is written, and the form is chosen by the count.
    'complexity_fingers+one': '{{number}} Finger per hand',
    'complexity_fingers+other': '{{number}} Fingers per hand',
    // Shown when a song exceeds typical human hand reach, finger count, or speed.
    complexity_beyond_human: 'Beyond typical hand limits',
    // Specific physical limits exceeded when complexity_beyond_human is shown.
    complexity_beyond_reason: {
      'too-many-keys': 'More than 8 buttons at once',
      'unreachable-span': 'Wider than two hands can reach',
      'extreme-speed': 'Faster than one hand can tap',
    },
    // One-line summary under the heading; first, second and third are names from complexity_pillar.
    complexity_summary_light: 'Easy to play by hand.',
    complexity_summary_beyond_human:
      'Some parts go beyond what most players can reach or play by hand.',
    complexity_summary_one: 'Main challenge is {{first}}.',
    complexity_summary_two: 'Main challenges are {{first}} and {{second}}.',
    complexity_summary_three: 'Main challenges are {{first}}, {{second}} and {{third}}.',
    // The five dimensions of playing a song by hand.
    complexity_pillar: {
      pace: 'Pace & bursts',
      chords: 'Chords & holds',
      jumps: 'Movement & jumps',
      hands: 'Two-hand coordination',
      rhythm: 'Rhythm & patterns',
    },
    // Shown on a playability pillar that contributes effectively zero demand (0 filled diamonds).
    complexity_pillar_none: 'None',
    // The page's states.
    not_found_title: 'Song not found',
    load_failed_title: "Couldn't load this song",
    not_found: 'This song is no longer in the Song Library.',
    copy_still_yours: 'You still have your downloaded copy.',
    back_to_library: 'Back to the Song Library',
    // A filter of the Song Library's page: only the songs made from one song.
    made_from_filter: 'Remixes of a song',
    // Reporting a song or a profile to the people who look after the Song Library. song_name is
    // the title of a song, name the name of a person.
    report_song_question: 'Why are you reporting "{{song_name}}"?',
    report_profile_question: 'Why are you reporting {{name}}?',
    song_reason: {
      broken: 'Broken or invalid song',
      misleading: 'Spam or misleading',
      offensive: 'Offensive',
      copied: 'Copied without credit',
      'not-made-from-original': 'Wrong original song',
      other: 'Something else',
    },
    song_reason_text: {
      broken: "The song is empty or won't play",
      misleading: 'The title or description misrepresents the song',
      offensive: 'The title, artist or description is offensive',
      copied: "It is someone else's song, published as their own",
      'not-made-from-original': "This song isn't a remix of the song it credits",
      other: 'Something not listed here',
    },
    profile_reason: {
      'offensive-name': 'Offensive name',
      'offensive-description': 'Offensive description',
      impersonation: 'Pretends to be someone else',
      'spam-links': 'Spam links',
      other: 'Something else',
    },
    // reason is one of the reasons above, as the person chose it.
    report_title: 'Report: {{reason}}',
    note_label: 'Note (optional)',
    note_placeholder: 'Add details about your report',
    // written and max are numbers: the characters written, and the most there may be.
    note_count: '{{written}} / {{max}}',
    send_report: 'Send report',
    report_sent: 'Report sent.',
    // In the "⋯" menu of a song downloaded from the Song Library, in the person's own songs.
    open_in_library: 'Open in the Song Library',
    // The line under a song's name in the person's own songs, after a small icon. by_author names
    // who published a song downloaded from the Song Library (name is their name, or their handle
    // when they have none); from_library is said in its place while that is not known.
    by_author: 'by {{name}}',
    from_library: 'From the Song Library',
    // The same line on a song the person published to the Song Library themselves.
    published_by_you: 'Published by you',
    // A small pill after by_author when the downloaded song was changed since: by the person, by
    // someone named (name as in by_author), by someone with no public name, or by someone the app
    // cannot tell. The same pills follow published_by_you; edited_by_you is also the whole line on
    // any other song the person changed last.
    edited_by_you: 'Edited by you',
    edited_by: 'Edited by {{name}}',
    edited_by_someone_else: 'Edited by someone else',
    edited: 'Edited',
    // The line on any other song when another person changed it last (name as in by_author).
    last_edited_by: 'Last edited by {{name}}',
    last_edited_by_someone_else: 'Last edited by someone else',
    // A button on that line, and a row of the song's "⋯" menu, once the author published a newer
    // version of the downloaded song: it downloads that version as a new song.
    download_new_version: 'Download new version',
    new_version_downloaded: 'Downloaded the new version of "{{song_name}}".',
    new_version_already: 'The new version of "{{song_name}}" is already in your songs.',
    // The Filters of the list of songs: filter_origin names the group of chips "Yours" and
    // "Downloads" (the songs the person made, and those downloaded from the Song Library).
    // filters_in_use names the Filters button for screen readers while some are on; number is how
    // many. filters_working_out is said while the Complexity and length of the person's songs are
    // worked out, which can take a moment; number is how many songs are left.
    filter_origin: 'Source',
    // The group of the Filters, after filter_origin, that keeps the songs by who changed them last:
    // the person, or other people.
    filter_last_edited: 'Last edited',
    filter_by_you: 'By you',
    filter_by_others: 'By others',
    filters_in_use: 'Active filters: {{number}}',
    filters_working_out: 'Checking song Complexity and length. Songs left: {{number}}',
  },
  // Publishing one of the person's songs in the Song Library, publishing it again, and taking it
  // down. What is published is a copy: the person's own song stays theirs. "Song Library" is the name
  // of the public library of songs. The app says "sign in", never "log in".
  publish: {
    // The page's name, in the address bar; and its description for search engines, where app is
    // the app's name, such as "Sky Music".
    page_title: 'Publish a song',
    page_description:
      'Publish a song you made in {{app}} so others can find and play it in the Song Library.',
    // In the "⋯" menu of a song in the person's songs, and for the song open in the composer.
    publish_to_library: 'Publish to the Song Library',
    publish_again: 'Publish update',
    rights_confirmation:
      'I have the right to publish this song and grant the license described in the Terms of Service.',
    // The page's heading; title is the song's name.
    title_first: 'Publish "{{title}}"',
    title_again: 'Publish an update to "{{title}}"',
    // The line under the heading of a first publishing.
    copy_line:
      'Publishing adds a copy to the Song Library. To share later edits, publish an update.',
    // When publishing an update; title is the song's title in the Song Library.
    replaces_line:
      'This updates "{{title}}" in the Song Library and keeps its reviews and download count.',
    // The page's two numbered panels: the song to publish, and what the Song Library shows with it.
    step_song: 'Song',
    step_details: 'Details',
    // Opened with no song: a search box over the person's songs, each with a Select button
    // (pick_song is its accessible name; name is the song's name).
    search_songs: 'Search your songs',
    pick: 'Select',
    pick_song: 'Select "{{name}}"',
    // In the place of the list when the person has no song the Song Library takes.
    no_songs_to_pick: 'You have no recorded or composed songs on this device.',
    // In the place of the list when each of the person's songs is one they published already, or a
    // Download they have not changed: the library has them all.
    all_songs_in_library:
      'All your songs on this device are already in the Song Library. To update one you published, choose Publish update in its menu.',
    // In the second panel, and in the bar at the bottom, before a song is picked.
    pick_first: 'Select a song first.',
    no_song_picked: 'No song selected',
    // A button that goes back to the list of songs, to pick another.
    change_song: 'Change song',
    // A song the Song Library's moderators hid.
    stays_hidden:
      'This song stays hidden after you publish an update. Only moderators can restore it.',
    // The fields of the form, by name; each is also shown inside its field until something is typed.
    title: 'Title',
    artist: 'Original artist',
    artist_placeholder: 'Who made the original music? (optional)',
    description: 'Description',
    description_placeholder: 'Description (optional)',
    // written and max are numbers: the characters written, and the most there may be.
    count: '{{written}} / {{max}}',
    // max is a number of categories.
    categories_max: 'Choose up to {{max}}.',
    // Beside the name of the categories: number is how many are chosen, max the most there may be;
    // both are written numbers, and the form is chosen by number (i18next's plural forms: +one,
    // +few, +many, +other).
    'categories_chosen+one': '{{number}} of {{max}} chosen',
    'categories_chosen+other': '{{number}} of {{max}} chosen',
    title_empty: 'Give the song a title.',
    // max is a number of characters.
    too_long: 'Use {{max}} characters or fewer.',
    // A switch, when publishing an update: on, the song is sent as it is now; off, only the text is.
    use_song_now: 'Include changes to the song',
    use_song_now_on: 'This updates the published song with your current version.',
    use_song_now_off: 'This updates only the published text.',
    // What the app worked out from the song (its game, kind, instruments, length, notes and
    // Complexity), and, when an update publishes only the text, what the Song Library has.
    facts_worked_out: 'Current song details',
    facts_published: 'Published song details',
    facts_unknown: "Couldn't read the song details.",
    // number is written, and the form is chosen by it (i18next's plural forms: +one, +few, +many,
    // +other).
    'notes+one': '{{number}} note',
    'notes+other': '{{number}} notes',
    // After the title of the song this one was edited from; name is the name of its author.
    by: 'by {{name}}',
    // In the place of that title, when it could not be read.
    credit_unknown: 'a song in the Song Library',
    credit_helps: 'Credit links your remix to the original song.',
    // title is the original song's title; a button that puts the credit back follows.
    credit_removed: 'Removed credit for "{{title}}".',
    credit_removed_unknown: 'Removed credit for the original song.',
    credit_put_back: 'Restore credit',
    // A button shown with the message that the original song is not in the library any more.
    publish_without_credit: 'Publish without credit',
    // When the Song Library already shows a song with the same notes: the person's own, or another
    // person's. A button that opens that song's page follows, and, for the person's own, "Publish
    // update".
    already_yours: "You've already published this song.",
    already_theirs: 'The Song Library already has a song with the same notes.',
    open_it: 'Open song',
    // A button: the update sends only the text, not the notes.
    text_only: 'Update text only',
    // The buttons of the form, and what they say while sending and offline.
    publish: 'Publish',
    sign_in_to_publish: 'Sign in to publish',
    sign_in_to_publish_again: 'Sign in to publish an update to this song.',
    sending: 'Publishing…',
    offline: 'You are offline.',
    // Asked before leaving the page with what was typed; the answers are No and Yes.
    leave_unsaved: 'Leave without publishing? What you typed will be lost.',
    // When publishing an update; title is the song's name. A button to publish it as a new song follows.
    gone: '"{{title}}" is no longer in the Song Library for this account. It may have been taken down or published from another account.',
    publish_as_new: 'Publish as new',
    // "Publish update" was chosen for one published song, and by the time the page opened the
    // person's own song remembered another one (or none): name is the person's song's name.
    remembers_another:
      'Your song "{{name}}" now links to a different song in the Song Library. You can publish an update to that one.',
    remembers_none:
      'Your song "{{name}}" no longer links to that song in the Song Library. You can publish it as a new song.',
    // The address names a song that is not on this device.
    song_missing: "This song isn't on this device.",
    // The address names a song whose notes are gone: it can be restored on the Backup page.
    song_damaged: 'This song is damaged. You can restore it from the Backup page.',
    // A line at the top of the song's page just after publishing, with a Share button.
    now_in_library: 'Your song is in the Song Library. Share it?',
    // The same line just after publishing a song again.
    published_again_line: 'Your song is updated. Share it?',
    // In the "⋯" menu of the page of the person's own song in the Song Library.
    take_down: 'Take down',
    // A question with the answers No and Yes; title is the song's title.
    take_down_question:
      'Take down "{{title}}"? The song and its reviews leave the Song Library immediately. You and anyone who downloaded it keep your copies.',
    taken_down: '"{{title}}" was taken down.',
    // Asked when taking a song down finds it is not in the Song Library under the account signed
    // in (taken down from another device, or published from another account); the answers are No
    // and Yes. title is the song's title.
    not_found_forget:
      '"{{title}}" is no longer listed under this account. Remove the link between your copy and the published song?',
  },
  // Where each of a person's songs is kept: in their account, or only on this device.
  places: {
    // The sync status marks in the Songs Panel, while signed in, and their accessible names.
    in_account: 'In your account',
    waiting: 'Waiting to sync',
    // A song whose changes are being sent to the account right now.
    sending: 'Syncing',
    // On the Composer's Save button, for a song whose saved changes wait to go to the account.
    // "Save" is the button's own name (common:save): pressing it sends them at once.
    waiting_save_now: 'Waiting to sync. Press Save to sync now.',
    // The same while the device is offline.
    waiting_offline: "Offline. Your changes sync when you're back online.",
    on_device: 'Only on this device',
    changed_elsewhere: 'Changed on another device. Choose which version to keep.',
    // A song the account did not take, for a reason other than being full.
    not_taken: "Couldn't save to your account. The song stays on this device.",
    // The same, said once the person tried to move the song. song_name is the name of a song.
    not_taken_song: 'Couldn\'t save "{{song_name}}" to your account. It stays on this device.',
    // The same, when the account takes only songs in a newer format than this version of the app
    // saves: reloading the app updates it. song_name is the name of a song.
    not_taken_app_outdated:
      'Couldn\'t save "{{song_name}}" to your account because this version of the app is out of date. Reload the app to update it. The song stays on this device.',
    // The same, for a song saved by a newer version of the app, for example on another device.
    not_taken_newer_song:
      'Couldn\'t save "{{song_name}}" to your account because a newer version of the app saved it. Reload the app to update it. The song stays on this device.',
    // The same, for a song the account could not read as a song. "Error logs" is the page that lists
    // the app's errors (error:error_logs).
    not_taken_unreadable:
      'Couldn\'t save "{{song_name}}" to your account because your account couldn\'t read it as a song. The song stays on this device, and the Error logs have the details.',
    // A folder the account would not keep, as it is named or as it already has as many as it can;
    // name is the folder's name.
    folder_not_taken:
      'Couldn\'t save the folder "{{name}}" to your account. It stays on this device.',
    // The line at the top of the list of songs. used and allowed are numbers of songs, written with
    // the count after the words, so that no language needs a plural for it.
    all_saved: 'Songs in your account: {{used}} of {{allowed}}. All changes saved.',
    // The same, before the account has said how many songs it holds.
    all_saved_uncounted: 'All changes saved.',
    // number is a number of songs.
    waiting_count: 'Songs waiting to sync: {{number}}',
    offline_waiting: 'Offline. Songs waiting to sync: {{number}}',
    offline_saved: 'Offline. All changes saved.',
    // Sync is held back by the service's limit on calls; wait is when it goes on, already written
    // in the language of the page as a time from now, such as "in 30 seconds" or "in 2 hours".
    limited: 'Sync paused after too many requests. It resumes {{wait}}.',
    // Songs deleted on this device, or kept only on it, that the account has not been told of yet.
    // number is a number of songs.
    leaving_count: 'Songs waiting for removal from your account: {{number}}',
    offline_leaving: 'Offline. Songs waiting for removal from your account: {{number}}',
    // Songs the account would not take, for a reason other than being full. number is a number of
    // songs.
    not_taken_count: 'Songs kept on this device after sync failed: {{number}}',
    // A link that opens the choice between the two versions of the first such song. number is a
    // number of songs.
    changed_count: 'Songs changed on another device: {{number}}',
    // Shown signed out, with a "Sign in" button beside it.
    signed_out_line: 'Songs are saved only on this device.',
    // The cross that hides the line above for good, for screen readers and as its tooltip.
    hide_line: "Don't show again",
    // The Filters of the list of songs, each a chip with an icon and one of these short words, that
    // may be pressed together; with none pressed, every song shows. filter_place names the group of
    // "Account" (the songs kept in the account) and "Device" (those only on this device), shown
    // while signed in; "Yours" (the songs the person made) and "Downloads" (those downloaded from
    // the Song Library) are the group by where a song came from. Keep each as short as the language
    // allows.
    filter_place: 'Saved in',
    chip_account: 'Account',
    chip_device: 'Device',
    chip_mine: 'Yours',
    chip_downloads: 'Downloads',
    // In the "⋯" menu of a song.
    move_to_account: 'Move to my account',
    keep_on_device: 'Keep only on this device',
    // A question with the answers No and Yes. song_name is the name of a song. Each other device
    // that has the song keeps it as it is, as a song of that device's own, and edits made on one
    // of them no longer reach the others.
    keep_on_device_question:
      'Keep "{{song_name}}" only on this device?\n\nThis removes it from your account and stops sync. Other devices with a copy keep it, only on that device.',
    // The same two rows in the "⋯" menu of the songs selected in a list, each with how many of
    // them it moves. number is a number of songs.
    move_many_to_account: 'Move {{number}} to my account',
    keep_many_on_device: 'Keep {{number}} only on this device',
    // The question for many songs, as keep_on_device_question for one. number is how many songs
    // move, with the songs that move together with them.
    keep_many_on_device_question:
      'Keep these songs only on this device? Songs: {{number}}.\n\nThis removes them from your account and stops sync. Other devices with copies keep them, only on that device.',
    // Said after many songs were moved back to this device. number is a number of songs.
    kept_many_on_device: 'Songs kept only on this device: {{number}}',
    waiting_device_count: 'Songs waiting for removal from your account: {{number}}',
    moved_to_account: 'Moved "{{song_name}}" to your account.',
    kept_on_device: '"{{song_name}}" is now only on this device.',
    // Said when a move could not reach the account yet; it goes on by itself later.
    move_waiting_account: '"{{song_name}}" will move to your account when sync resumes.',
    move_waiting_device: '"{{song_name}}" will be removed from your account when sync resumes.',
    // A song moves with the songs that belong to it (a chart with the song it is played over), and
    // the account has no room for all of them. needed and room are numbers of songs.
    move_no_room:
      'Not enough room in your account. Songs to move: {{needed}}. Space for: {{room}}.',
    // The person was asked whether to move a song, and before they answered, another account was
    // signed in on this device, or the song was changed: nothing was moved.
    account_changed: 'Move canceled because the account changed.',
    song_changed: '"{{song_name}}" changed before it could move. Try again.',
    // The person has to pick one of the two versions before the song can move.
    choose_first: '"{{song_name}}" changed on another device. Choose which version to keep first.',
    // Said after a message that a song was added, imported or copied. The song may still be on its
    // way to the account when this is said.
    added_to_account: 'Syncing to your account.',
    added_to_device: 'Saved only on this device.',
    // Songs added together, some kept in the account and some only on this device. account and
    // device are numbers of songs.
    added_mixed: 'Syncing to your account: {{account}}. Only on this device: {{device}}.',
    // message is the message that a song was added; place is one of the two sentences above, on a
    // line of its own.
    with_place: '{{message}}\n{{place}}',
    // On the backup page, while signed in.
    backup_line:
      'When you back up songs, the file includes songs kept only on this device and songs in your account. The songs in your account stay available if this browser’s data is cleared.',
    // In the App's question that asks a new song's name, while signed in: where to keep the song.
    // place_label names the two choices together, for screen readers.
    place_label: 'Where to save the song',
    place_account: 'In my account',
    place_device: 'On this device',
    // The list for choosing the songs to move to the account.
    choose_title: 'Move songs to your account',
    choose_text: 'Selected songs will sync to your account and stay on this device.',
    // The list's counter. chosen is how many songs are chosen, room how many more songs the account
    // has room for.
    chosen_count: 'Chosen: {{chosen}} of {{room}}',
    // The same, before the account has said how many songs it holds.
    chosen_uncounted: 'Chosen: {{chosen}}',
    // A button that moves the chosen songs to the account.
    move: 'Move',
    // Buttons beside the list's title: choose every song, or none. With less room in the account
    // than the songs listed, the first becomes select_fitting, which keeps the songs chosen and
    // adds the others, from the top of the list, while there is room.
    select_all: 'Select all',
    select_fitting: 'Select what fits',
    select_none: 'None',
    // number is a number of songs.
    moved_many: 'Songs moved to your account: {{number}}',
    songs_changed: 'Some songs changed before they could move. Try again.',
    // In the list, when the account's room shrank while it was open (another device saved songs).
    choose_over: 'Your account has less room now. Select fewer songs.',
    // Said after a move of many songs, on a line of its own under how many moved and how many wait.
    // number is a number of songs.
    not_moved_count: "Songs that couldn't move: {{number}}. Kept on this device.",
    // An error stopped a move of many songs.
    move_failed: "Couldn't move the songs. Try again.",
    // The person chose "In my account" for a new song, and before it was saved another account was
    // signed in on this device, or none.
    new_song_account_changed:
      'The account changed while you were naming the song, so the song was saved only on this device.',
    // The person chose "In my account" for a new song, and the account had no room for it when it
    // was saved. reason says why, with the numbers, on a line of its own.
    new_song_no_room: 'Your new song is saved only on this device.\n{{reason}}',
    // The choice between two versions of a song changed both on this device and on another one.
    // song_name is the name of a song.
    versions_title: '"{{song_name}}" changed on another device.',
    versions_text: 'Choose which version to keep.',
    // The titles of the two versions, side by side.
    version_device: 'On this device',
    version_account: 'In your account',
    // date is a date and a time, already written in the language of the page.
    version_changed: 'Changed: {{date}}',
    version_saved: 'Saved: {{date}}',
    // In place of the line above, for a version whose time of change is not known.
    version_time_unknown: 'Change date unknown',
    // A version's notes and tracks, each a small pill beside its length (a time such as 2:31).
    // number is a number, written; the form is chosen by that number (i18next's plural forms: +one,
    // +few, +many, +other, as each language has them), so that the words agree with it.
    'notes_count+one': '{{number}} note',
    'notes_count+other': '{{number}} notes',
    'tracks_count+one': '{{number}} track',
    'tracks_count+other': '{{number}} tracks',
    // The answers: "Keep this" sits in each of the two versions, side by side, and keeps that one;
    // "Keep both" sits under them.
    keep_this: 'Keep this',
    // "Keep this" on each version, as a screen reader and voice control name it: it begins with the
    // very words of keep_this, then says which version it keeps.
    keep_this_device: 'Keep this version from this device',
    keep_this_account: 'Keep this version from your account',
    keep_both: 'Keep both',
    keep_both_text: "Save this device's version as a separate song, only on this device.",
    // The name of the copy of this device's version, a separate song only on this device, made when
    // both are kept or when a save could not go over the song. song_name is the song's name.
    kept_both_name: '{{song_name}} (this device)',
    // A version's name, for its Listen button, for screen readers and in the player while it plays.
    // song_name is the song's name.
    version_name_device: '{{song_name}}, on this device',
    version_name_account: '{{song_name}}, in your account',
    // Shown in the choice when one of the versions changed while it was open.
    versions_changed:
      'A version changed while you were deciding. Review both versions and choose again.',
    // The versions were chosen in another tab, or the song was deleted, while the person was asked.
    versions_gone: '"{{song_name}}" no longer has two versions.',
    versions_account_changed: 'The account changed before your choice could be saved.',
    versions_failed: "Couldn't save your choice. Both versions are unchanged. Try again.",
    // The same, when the copy of this device's version was made before it went wrong. copy_name is
    // the copy's name.
    versions_failed_copied:
      'Saved this device\'s version as "{{copy_name}}". "{{song_name}}" still has two versions. Choose again.',
    // The same, when the song already holds the version in the account.
    versions_failed_replaced:
      '"{{song_name}}" now contains your account version. Sync couldn\'t finish saving your choice. Choose again.',
    // Said once the person chose. copy_name is the name of the copy, such as "Name (this device)".
    kept_device: 'Kept this device\'s version of "{{song_name}}".',
    kept_account: 'Kept your account\'s version of "{{song_name}}".',
    kept_both:
      'Kept both versions. "{{song_name}}" is in your account. "{{copy_name}}" is only on this device.',
    // Said by the Composer when it saves a song that another device changed while it was open.
    edit_kept_apart:
      '"{{song_name}}" changed on another device while you were editing. Your edits are saved here. Choose which version to keep.',
    // Said by the Composer when it saves a song that another device deleted while it was open.
    edit_kept_local:
      '"{{song_name}}" was deleted from your account on another device. Your edits are saved only on this device.',
    // Said by the Composer when it saves a song that was changed meanwhile (in another tab, or here
    // and on another device): the song stays as it is, and the save becomes a separate song, which
    // the Composer shows from then on. copy_name is that song's name.
    edit_copied:
      '"{{song_name}}" changed while you were editing. Your edits are now open as a separate song on this device, "{{copy_name}}".',
    // The same, when a newer version of the app, open in another tab, has taken over what this tab
    // keeps of sync, so that it can save over no song: the save becomes a new song, only on this
    // device, which the Composer shows from then on, until the app is reloaded. copy_name is that
    // song's name.
    edit_kept_for_update:
      'A newer version of the app is open in another tab. Your edits are now open as a separate song on this device, "{{copy_name}}". Reload this tab to update.',
    // The same, for a song deleted from the account on another device meanwhile.
    edit_deleted_elsewhere:
      '"{{song_name}}" was deleted from your account on another device. Your version is now open as a song only on this device.',
    // The same, for a song no longer on this device: deleted in another tab, or taken off this
    // device at a sign-out.
    edit_gone:
      '"{{song_name}}" is no longer on this device. Your version is now open as a new song only on this device.',
    // Said by the Composer when, with no unsaved changes, it opens the newer version of its song.
    edit_reloaded:
      '"{{song_name}}" changed in another tab or on another device. The newer version is now open.',
    // The person was asked whether to delete a song, and it was changed before they answered.
    not_removed_changed:
      '"{{song_name}}" changed before it could be deleted. Review it before trying again.',
    // The rhythm chart generator made a chart, and a new roll would have replaced it, but the chart
    // had been changed since (in another tab, or on another device). song_name is the chart's name.
    roll_kept_apart: '"{{song_name}}" has edits, so the new chart was saved separately.',
    // The person was asked whether to delete a folder (its songs are not deleted, only taken out of
    // it), and some of its songs were changed before they answered: those stay in it, and the
    // folder is not deleted. folder_name is the folder's name; songs is a list of the songs' names,
    // already joined in the language of the page.
    folder_not_removed:
      'Couldn\'t delete "{{folder_name}}" because these songs changed: {{songs}}. They stayed in the folder. Review them before trying again.',
  },
  // Reporting a song or a profile, in one dialog of two steps: the reason, then an optional note.
  report: {
    // Beside the buttons of each step. at and of are numbers, already written.
    step: 'Step {{at}} of {{of}}',
    // Goes on from the reason chosen to the note.
    continue: 'Continue',
    // Goes back from the note to the reasons, keeping the note.
    change_reason: 'Change reason',
    legal_takedown: 'Copyright or legal takedown?',
  },
  own_songs: {
    // The account card and the page with stats for the person's published songs.
    page_title: 'Your published songs',
    // The page's description for search engines; app is the app's name, such as "Sky Music".
    page_description:
      'See downloads, reviews and remixes for the songs you published to the {{app}} Song Library.',
    // The state of a published song: shown to everyone, or hidden by the people who look after the
    // Song Library.
    state_public: 'Public',
    state_hidden: 'Hidden',
    // reason is one of the sentences that say why a song was hidden, such as "It has offensive
    // content."
    hidden_because: 'Hidden. {{reason}}',
    // On the account page, the strip under a hidden song: this, in bold, then the sentence that says
    // why, such as "It has offensive content.", then hidden_until. The stats page says the sentence
    // that says why, then hidden_until.
    why_hidden: 'Reason:',
    hidden_until: 'Only you can see it until a moderator restores it.',
    // The name for screen readers of "Publish update" in that strip; title is the song's title.
    publish_again_named: 'Publish an update to "{{title}}"',
    no_reviews: 'No reviews yet',
    // number is how many more songs the page shows.
    'more_songs+one': '{{number}} more published song',
    'more_songs+other': '{{number}} more published songs',
    // For screen readers, beside a song's average review: average is a number such as "4.5", and
    // number how many reviews were given.
    'review_label+one': 'Average: {{average}} out of 5 stars, from {{number}} review',
    'review_label+other': 'Average: {{average}} out of 5 stars, from {{number}} reviews',
    // Beside the account card's heading, opens the stats page for the person's published songs.
    see_figures: 'View stats',
    // When the person has published no song. action is the name of the menu item, "Publish to the
    // Song Library", already translated.
    none: 'You haven\'t published a song yet. In Play & Practice or the Composer, open a song\'s "⋯" menu and choose "{{action}}".',
    // On the account card, when every song the person published is for the other game: app is this
    // app's name, such as "Sky Music".
    none_this_game: "You haven't published a song for {{app}} yet.",
    open_library: 'Open the Song Library',
    offline: "You're offline. Reconnect to see your song stats.",
    // Beside "Publish update" in the menu of a published song, when the person's own song that was
    // published is not on this device.
    not_on_device: 'Song not on this device',
    // Under the first cards of the page, beside "Show more": how many of the person's published songs
    // are shown. shown and number are numbers; the form is chosen by number.
    'shown_of+one': 'Showing {{shown}} of {{number}} song',
    'shown_of+other': 'Showing {{shown}} of {{number}} songs',
    // Shows the next cards.
    show_more: 'Show more',
    // The name, for screen readers, of the card of all the person's published songs together: its
    // chart and its totals.
    totals_title: 'All your published songs',
    // Under the page's title: how many days the charts show, such as "Charts show the last 30 days".
    'period+one': 'Charts show the last {{number}} day',
    'period+other': 'Charts show the last {{number}} days',
    // Above a chart, its number drawn big: the downloads of the days the charts show. days is how
    // many days that is, the same number as in the line under the page's title; the form is chosen
    // by number.
    'period_downloads+one': '{{number}} download in the last {{days}} days',
    'period_downloads+other': '{{number}} downloads in the last {{days}} days',
    // In the strip at the bottom of a card: every download since the song was published.
    'downloads_in_all+one': '{{number}} download in all',
    'downloads_in_all+other': '{{number}} downloads in all',
    // In the strip under the chart of all the songs: how many songs the person published.
    'songs_count+one': '{{number}} song',
    'songs_count+other': '{{number}} songs',
    // Beside a song's average review on its card, how many reviews gave it, such as "(7)".
    'reviews_short+one': '({{number}})',
    'reviews_short+other': '({{number}})',
    // For screen readers: the small chart on a song's card, a button that opens and closes the song's
    // details under it (its full chart, who downloaded it, its reviews). title is the song's title.
    details_of: 'Details for "{{title}}"',
    // Under a song's title; date is a date such as "Oct 2, 2026".
    published_on: 'Published {{date}}',
    // Beside Accuracy or Playability when no review gave that score (each is optional).
    not_rated: 'Not rated yet',
    // The orders the songs can be listed in, offered once the person has published several. Newest
    // is library:sort_newest.
    sort_label: 'Sort your songs',
    sort_downloads: 'Downloads',
    sort_rating: 'Rating',
    // Over the left end of a chart's top line: the most downloads of one day, which that line
    // stands for.
    'axis_most+one': '{{number}} a day',
    'axis_most+other': '{{number}} a day',
    // Under the totals, when the person has more published songs than the Song Library gives at
    // once: number is how many, the newest, the totals are of.
    'totals_newest+one': 'Totals include only your {{number}} most recent song.',
    'totals_newest+other': 'Totals include only your {{number}} most recent songs.',
    // A song's figures.
    downloads: 'Downloads',
    // Two small pills beside a song's number of downloads, "3 signed in" and "1,205 not signed in":
    // number is how many of those downloads were by people signed in to an account, and by people who
    // were not. Keep each part short: the line has little room.
    'signed_in_count+one': '{{number}} signed in',
    'signed_in_count+other': '{{number}} signed in',
    'not_signed_in_count+one': '{{number}} not signed in',
    'not_signed_in_count+other': '{{number}} not signed in',
    // The chart of downloads by day. day is a short date, such as "Nov 20", which can end with a full
    // stop of its own in some languages: no sentence ends with it. number is a number of downloads.
    'day_downloads+one': '{{day}}: {{number}} download',
    'day_downloads+other': '{{day}}: {{number}} downloads',
    no_downloads_these_days: 'No downloads for these dates.',
    // In place of the chart of a song with no downloads in its days: from and to are the first and
    // the last of those days, short dates such as "Nov 20".
    no_downloads_from_to: 'No downloads from {{from}} to {{to}}.',
    // Two sentences under the chart: the downloads of all its days, then the most in one day, and
    // which day that was.
    'chart_total+one': '{{number}} download over this period.',
    'chart_total+other': '{{number}} downloads over this period.',
    'chart_most+one': 'Peak day was {{day}} with {{number}} download.',
    'chart_most+other': 'Peak day was {{day}} with {{number}} downloads.',
    // The name of the table that says what the chart shows, read by screen readers and shown by
    // "Show as a table". title is the song's title, from and to are short dates.
    chart_caption: 'Daily downloads for "{{title}}" from {{from}} to {{to}}',
    // A button under the chart that shows the same as a table of the days, and hides it again.
    show_table: 'Show as a table',
    hide_table: 'Hide table',
    // The heads of that table's columns.
    day: 'Day',
    with_sign_in: 'Signed in',
    without_sign_in: 'Not signed in',
    in_all: 'Total',
    // Remixes: songs other people made from this one.
    remixes: 'Remixes',
    // In the strip at the bottom of a card, with no full stop.
    no_remixes: 'No remixes yet',
    // number is how many songs were made from this one.
    'remixes_count+one': '{{number}} remix',
    'remixes_count+other': '{{number}} remixes',
    // For screen readers: the number of remixes on a song's card, a link that opens the Song Library
    // showing only those songs. title is the song's title.
    show_remixes_of: 'View remixes of "{{title}}"',
  },
  share: {
    // In a song's "⋯" menu: opens the Share dialog, with a link anyone can open to play the song
    // and add it to their songs.
    share: 'Share',
    // In the "⋯" menu of a shared song, and in the Share dialog: ends the song's link for good.
    stop_sharing: 'Stop sharing',
    // The Share dialog's title. song_name is the song's name.
    title: 'Share "{{song_name}}"',
    // Under the title while the link is being made.
    making: 'Getting the link ready…',
    // Under the title, for a song shared from the person's account: whoever opens the link sees
    // the song as it is in the account, edits included.
    link_text:
      'Anyone with this link can play the song and add it to their songs. Changes you make to the song reach the link too.',
    // Under the title, for a song downloaded from the Song Library and not changed since: the link
    // opens the song's page in the Song Library.
    library_text: "This link opens the song's page in the Song Library.",
    // The label of the field that holds the link.
    address_label: 'Link',
    // The button beside the link, and what it says once it copied it.
    copy: 'Copy',
    copied: 'Copied',
    // Under the message that the account is full, in the Share dialog: opens the account page.
    open_account: 'Go to your account',
    // The song was moved to the account, but has not reached it yet (no connection, say).
    not_in_account_yet:
      '"{{song_name}}" is not in your account yet. Try again once it is saved there.',
    // Asked before sharing a song that is only on this device: sharing keeps it in the account.
    move_question: 'Move "{{song_name}}" to your account and share it?',
    // Asked when Share is pressed while signed out, with the buttons "Sign in", "Create account"
    // and "Cancel". Both buttons open the accounts site, which has both.
    sign_in_question:
      'Sign in to share "{{song_name}}".\n\nA shared song is kept in your account, so sharing needs one.',
    create_account: 'Create account',
    // After signing in to share a song, the song was no longer on this device.
    song_gone: 'The song you wanted to share is no longer on this device.',
    // A question with the answers No and Yes.
    stop_question:
      'Stop sharing "{{song_name}}"?\n\nIts link will stop working for everyone. Sharing it again makes a new link.',
    stopped: 'Stopped sharing "{{song_name}}".',
    // Added on a line of its own to the question before keeping a shared song only on this device,
    // or deleting it: the first for one song, the second for many.
    link_will_end: 'Its share link will stop working.',
    links_will_end: 'Share links of these songs will stop working.',
    // Said for many songs when only one of them has a share link.
    one_link_will_end: 'One of these songs has a share link, which will stop working.',
    // question is one of the questions above, warning one of the two sentences above.
    with_warning: '{{question}}\n\n{{warning}}',
  },
  shared_song: {
    // The page a share link opens: someone sent the person a song from their account. The page's
    // title when the song's own title can't be shown (it has not been checked, or was refused).
    a_shared_song: 'A shared song',
    // Small words above the song's title, saying what the page is.
    eyebrow: 'Shared song',
    // The page's description for search engines and link previews. app is the App the song was
    // made for, such as "Sky Music".
    page_description: 'A song shared on {{app}}. Play it, and add it to your songs.',
    // The same, once the song's instruments are known. instruments is a list such as
    // "Lyre, Zither".
    page_description_instruments:
      'A song for {{instruments}}, shared on {{app}}. Play it, and add it to your songs.',
    // Under the title: who shared the song, by their public name in the Song Library (a link to
    // their profile there).
    shared_by: 'Shared by {{name}}',
    // The button that keeps a copy of the song among the person's songs.
    add: 'Add to my songs',
    // The same button, read out by screen readers. song_name is the page's title.
    add_song: 'Add "{{song_name}}" to your songs, only on this device',
    // After adding. song_name is the song's own name.
    added: 'Added "{{song_name}}" to your songs.',
    not_added: "Couldn't add the song to your songs.",
    // Shown in place of "Add to my songs" once the person added the song from this link before:
    // opens their copy in the Player.
    open_copy: 'Open my copy',
    // Shown when the song changed after the person added it: adds the song as it is now, as
    // another song.
    add_new_version: 'Add the new version',
    // Read out by screen readers after Practice, Approach and Edit a copy while the person has no
    // copy of the song from this link: pressing one adds the song to their songs first.
    adds_first: 'Adds it to your songs first',
    // The line under "New copy", when the person edits a song they added from this link before:
    // the song is added again and the new copy opens in the Composer.
    edit_copy_new_text: 'Add the song again and edit the new copy.',
    // Under the buttons, when the person added the song from this link before.
    added_before: 'You added this song before.',
    changed_since: 'This song changed since you added it.',
    // The link opens a file that isn't a song this App can open.
    not_a_song: "This link doesn't open a song that can be played here.",
    // The song's file didn't load.
    not_loaded: "Couldn't load the song.",
    // The second line of each reason for reporting a shared song (the first lines are the Song
    // Library's own).
    reason_text: {
      broken: "The song is empty or won't play",
      misleading: 'The title misrepresents the song',
      offensive: 'The title or the song is offensive',
      copied: "It is someone else's song, shared as their own",
      other: 'Something not listed here',
    },
    // The page of a link that has stopped working: its title, and the line under it.
    gone_title: 'This link no longer works',
    gone_text: 'Whoever shared this song stopped sharing it, or it is no longer in their account.',
    // A button that searches the Song Library. words are the words of the song's title as the
    // link had them.
    search_library: 'Search the Song Library for "{{words}}"',
    // A link to the Song Library's page.
    open_library: 'Open the Song Library',
    load_failed_title: "Couldn't load this shared song",
  },
  // A toast's heading, on one line beside its icon: what happened, in a few words, with no full
  // stop. The toast's text under it, where there is one, says the rest. Keep them short: a heading
  // too long for the toast's width ends in "…".
  toast: {
    audio_not_exported: 'Audio not exported',
    audio_not_downloaded: 'Audio not downloaded',
    notes_wont_play: "Some notes won't play",
    converted_to_composed: 'Converted to a composed song',
    notes_left_out: 'Some notes left out',
    recording_on: 'Recording in progress',
    cant_open_song: "Can't open this song",
    review_not_sent: 'Review not sent',
    review_not_saved: 'Review not saved',
    review_not_removed: 'Review not removed',
    instrument_not_loaded: 'Instrument not loaded',
    too_many_layers: 'Too many layers',
    song_not_loaded: 'Song not loaded',
    background_song_gone: 'Background song not found',
    song_not_saved_yet: 'Song not saved yet',
    file_not_opened: 'File not opened',
    file_not_imported: 'File not imported',
    experimental: 'Experimental feature',
    suggested_offset: 'Suggested offset',
    song_not_imported: 'Song not imported',
    song_imported: 'Song imported',
    songs_imported: 'Songs imported',
    chart_not_generated: 'Chart not generated',
    built_in_preset: 'Built-in preset',
    preset_name_taken: 'Preset name already used',
    backup_reminder: 'Time for a backup',
    storage_persisted: 'Persistent storage on',
    storage_not_persisted: 'Persistent storage not set up',
    folder_imported: 'Folder imported',
    folder_not_imported: 'Folder not imported',
    theme_imported: 'Theme imported',
    theme_not_imported: 'Theme not imported',
    theme_downloaded: 'Theme downloaded',
    already_here: 'Already on this device',
    one_file_opened: 'Only one file opened',
    invalid_data: 'Invalid data',
    sign_in_unavailable: 'Sign-in unavailable',
    sign_out_canceled: 'Sign-out canceled',
    songs_stayed_here: 'Some songs stayed on this device',
    song_restored: 'Song restored',
    song_not_restored: 'Song not restored',
    song_gone: 'Song no longer on this device',
    edited_elsewhere: 'Edited on another device',
    not_synced: 'Not synced',
    deleted_elsewhere: 'Deleted on another device',
    edits_copied: 'Edits saved as a copy',
    newer_version_open: 'Newer version opened',
    account_changed: 'Account changed',
    saved_on_device: 'Saved only on this device',
    choose_version_first: 'Choose a version first',
    song_not_deleted: 'Song not deleted',
    folder_not_deleted: 'Folder not deleted',
    chart_saved_apart: 'Chart saved separately',
    cant_open_link: "Can't open this link",
    song_added: 'Song added',
    song_not_added: 'Song not added',
    song_duplicated: 'Song duplicated',
    nothing_to_choose: 'Nothing to choose',
    version_kept: 'Version kept',
    both_versions_kept: 'Both versions kept',
    choice_not_saved: 'Choice not saved',
    whats_new: "What's new",
    folder_kept_here: 'Folder kept on this device',
    logs_not_copied: 'Logs not copied',
    sheet_not_shown: "Can't show this sheet",
    cant_connect: "Couldn't connect",
    song_not_downloaded: 'Song not downloaded',
    already_downloaded: 'Already in your songs',
    songs_not_loaded: 'Songs not loaded',
    song_not_published: 'Song not published',
    song_no_longer_published: 'Song no longer published',
    song_taken_down: 'Song taken down',
    song_not_taken_down: 'Song not taken down',
    profile_not_saved: 'Profile not saved',
    search_failed: 'Search failed',
    app_updated: 'Updated to version {{version}}',
    update_available: 'Update available',
    important_update: 'Important update',
    no_room: 'No room in your account',
    songs_moved: 'Songs moved',
    songs_kept_here: 'Songs kept on this device',
    songs_waiting: 'Songs waiting to sync',
    songs_not_moved: 'Songs not moved',
    some_songs_not_moved: 'Some songs not moved',
    song_moved: 'Song moved',
    song_kept_here: 'Song kept on this device',
    song_not_moved: 'Song not moved',
    song_waiting: 'Waiting for sync',
    report_not_sent: 'Report not sent',
    cant_share: "Can't share this song",
    sharing_stopped: 'Sharing stopped',
    sharing_not_stopped: 'Sharing not stopped',
    // "Download my songs" and "Download the copy": the songs as they were kept before the update.
    songs_downloaded: 'Downloaded your songs',
    no_songs_to_download: 'There are no songs to download',
    songs_not_downloaded: "Couldn't download your songs",
    // The update of the songs could not copy some of them (storage:skipped_text says how many).
    songs_not_updated: 'Some songs could not be updated',
    // A song opened whose notes are gone (storage:damaged_text says where to restore it).
    song_damaged: 'This song is damaged',
    // A backup was downloaded without the damaged songs (storage:damaged_left_out_text says how many).
    songs_left_out: 'Some songs were left out',
  },
  // The message over the App when it cannot read the songs (StorageGate.svelte). `newer_*`: this
  // tab runs an older version of the App than the one that last opened the songs on this device,
  // and can only reach them by updating. `failed_*`: reading them failed for another reason.
  storage: {
    newer_title: 'This version is out of date',
    newer_text:
      'A newer version of the App has been opened on this device. Your songs are safe. Update to see them.',
    update: 'Update',
    updating: 'Updating…',
    // Under the Update button, when the newer version could not be downloaded.
    update_offline: 'The update could not be downloaded. Check your connection, then try again.',
    failed_title: "Couldn't load your songs",
    failed_text: 'They have not been deleted. Try again to load them.',
    try_again: 'Try again',
    // THE UPDATE OF THE SONGS: once, after an update of the App, the songs are moved to a new way
    // of keeping them. It can only start when no other tab or window of the App is open
    // (`waiting_*`), or when the ones still open let go (`blocked_*`). Both go on by themselves.
    waiting_title: "Close the App's other tabs",
    waiting_text:
      'Your songs are about to be updated, and that can only start when no other tab or window of the App is open. If you have unsaved work in one, save it first. This page continues by itself.',
    blocked_title: "Close the App's other tabs",
    blocked_text:
      'The update of your songs is waiting for them. This page continues by itself once they are closed.',
    moving_title: 'Updating your songs',
    // position and total are numbers, already written in the language of the page.
    moving_progress: 'Song {{position}} of {{total}}',
    moving_text: 'This is done once. If you close the App, it continues the next time you open it.',
    // The update of the songs stopped (`update_failed_*`), or stopped for lack of free space on
    // the device (`no_space_*`). Try again goes on; "Download my songs" saves them as a file.
    update_failed_title: 'The update of your songs could not finish',
    update_failed_text:
      'Your songs are safe on this device. Try again, or download them to keep a copy.',
    no_space_title: 'Not enough free space to update your songs',
    no_space_text: 'Free some space on this device, then try again. Your songs are safe.',
    download_songs: 'Download my songs',
    // Under toast:songs_not_updated, once per device: the update could not copy these songs, and
    // they are not among the person's songs. number is a count, already written in the language of
    // the page.
    'skipped_text+one':
      '{{number}} song could not be read and was left out. If it is in your account, it comes back from there.',
    'skipped_text+other':
      '{{number}} songs could not be read and were left out. Those in your account come back from there.',
    // Under toast:song_damaged: a song whose notes are gone, opened.
    damaged_text: 'You can restore it from the Backup page.',
    // Under toast:songs_left_out, after a backup of the songs was downloaded: the damaged songs
    // (their notes are gone) could not be put in it. number is a count, already written in the
    // language of the page. "the Backup page" is the page named home:backup_name.
    'damaged_left_out_text+one':
      '{{number}} damaged song is not in the backup. You can restore it from the Backup page.',
    'damaged_left_out_text+other':
      '{{number}} damaged songs are not in the backup. You can restore them from the Backup page.',
    // Under toast:songs_left_out, after "Download my songs" or "Download the copy": songs of the
    // copy from before the update that the browser can no longer read, so they are not in the file.
    // number is a count, already written in the language of the page.
    'unreadable_left_out_text+one': '{{number}} song could not be read and is not in the file.',
    'unreadable_left_out_text+other': '{{number}} songs could not be read and are not in the file.',
    // Under toast:songs_not_downloaded, after "Download my songs" or "Download the copy": the only
    // songs there were could not be read, and nothing else was there, so no file was made.
    'unreadable_only_text+one':
      '{{number}} song could not be read, and there was nothing else to download.',
    'unreadable_only_text+other':
      '{{number}} songs could not be read, and there was nothing else to download.',
  },
} as const;
