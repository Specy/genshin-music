# Last Editor card wording, and what still needs translating (Codex, 2026-12-11)

Codex's report on the `library-receipt` branch, unedited. Its wording changes are in that worktree, not committed.

## 1. New English text

- `last_editor_title` — Song files and share links
- `last_editor_switch` — Credit me if I edited the song last
- `last_editor_description` — Turn this off to leave out that credit when you download a song as a file or share it with a link.
- `last_editor_error` — Couldn’t save your choice. Try again.

Alternatives I considered:

- **Title** — “Credit for song edits.” This could sound like a setting for songs saved in your account.
- **Switch** — “Include my name in song copies.” A private profile can be identified by ID alone, and “my name” could be read as the song’s author name.
- **Description** — “Downloaded and shared songs include your edit credit.” This leaves the effect of turning the switch off implicit.

I regenerated `static/locales/en.json`. `node scripts/checkTranslations.js` reported “Every translation is complete.” Both scripts finished successfully despite a Vite WebSocket permission message. I verified that the diff contains four replacement lines per file across the English source and the 12 locale JSON files, with every other byte preserved. `git diff --check` passed, and I removed `.codex-scratch/`.

## 2. Translations

Each language lists the title, switch label, description, and error in that order.

**Spanish (`es`)**

1. Archivos y enlaces de canciones
2. Indicar si fui la última persona en editar la canción
3. Desactiva esta opción para omitir ese dato al descargar una canción como archivo o compartirla por enlace.
4. No se pudo guardar tu elección. Inténtalo de nuevo.

**Indonesian (`id`)**

1. Berkas lagu dan tautan berbagi
2. Cantumkan jika saya yang terakhir menyunting lagu
3. Nonaktifkan pilihan ini agar informasi itu tidak disertakan saat Anda mengunduh lagu sebagai berkas atau membagikannya lewat tautan.
4. Pilihan Anda tidak dapat disimpan. Coba lagi.

**Italian (`it`)**

1. File dei brani e link di condivisione
2. Indica se l’ultima modifica al brano è mia
3. Disattiva l’opzione per omettere questa informazione quando scarichi un brano come file o lo condividi tramite link.
4. Non è stato possibile salvare la tua scelta. Riprova.

**Japanese (`ja`)**

1. 曲のファイルと共有リンク
2. 自分が最後に編集した曲に編集者情報を含める
3. オフにすると、ファイルとしてダウンロードしたりリンクで共有したりする曲に、自分の編集者情報が含まれなくなります。
4. 選択内容を保存できませんでした。もう一度お試しください。

**Korean (`ko`)**

1. 노래 파일과 공유 링크
2. 내가 마지막으로 편집한 노래에 내 정보 포함
3. 이 옵션을 끄면 파일로 다운로드하거나 링크로 공유하는 노래에 내가 마지막으로 편집했다는 정보가 포함되지 않습니다.
4. 선택한 내용을 저장하지 못했습니다. 다시 시도해 주세요.

**Portuguese (`pt`)**

1. Arquivos de músicas e links de compartilhamento
2. Indicar se fiz a última edição da música
3. Desative esta opção para omitir essa informação ao baixar uma música como arquivo ou compartilhá-la por link.
4. Não foi possível salvar sua escolha. Tente novamente.

**Russian (`ru`)**

1. Файлы мелодий и ссылки
2. Указывать, что последняя правка мелодии моя
3. Отключите эту настройку, чтобы не добавлять эти сведения, когда скачиваете мелодию как файл или делитесь ею по ссылке.
4. Не удалось сохранить ваш выбор. Попробуйте ещё раз.

**Turkish (`tr`)**

1. Şarkı dosyaları ve paylaşım bağlantıları
2. Şarkıyı son düzenleyen bensem belirt
3. Şarkıyı dosya olarak indirirken veya bağlantıyla paylaşırken bu bilginin eklenmemesi için ayarı kapatın.
4. Seçiminiz kaydedilemedi. Tekrar deneyin.

**Traditional Chinese, Hong Kong (`zh-HK`)**

1. 歌曲檔案與分享連結
2. 註明我是最後編輯歌曲的人
3. 關閉後，你下載為檔案或透過連結分享的歌曲不會註明是你最後編輯的。
4. 未能儲存你的選擇，請再試一次。

**Traditional Chinese, Taiwan (`zh-TW`)**

1. 歌曲檔案與分享連結
2. 註明我是最後編輯歌曲的人
3. 關閉後，你下載成檔案或透過連結分享的歌曲就不會註明是你最後編輯的。
4. 無法儲存你的選擇，請再試一次。

**Simplified Chinese (`zh`)**

1. 歌曲文件和分享链接
2. 注明我是最后编辑歌曲的人
3. 关闭后，你下载为文件或通过链接分享的歌曲就不会注明是你最后编辑的。
4. 无法保存你的选择，请重试。

## 3. What still needs translating

### Check 1. Missing keys

**0 in each of the 11 files** under `static/locales/`. The repository checker accounts for each language’s plural forms. It also reported zero empty values.

### Check 2. Whole or partial English values

Keys below are in `static/locales/<language>.json`. Each count is a count of keys, including keys with a mix of English and translated text. I excluded brand names, notation, abbreviations, literal input tokens, and established shared terms such as Italian `download` and Portuguese `downloads`. Braces in key paths list suffixes with a common prefix.

**Counts** — es 4, id 86, it 4, ja 22, ko 8, pt 20, ru 386, tr 24, zh-HK 11, zh-TW 10, zh 9.

Shared findings outside Russian:

- **es, id, it, ja, pt, tr** — `instruments.{Cymbals,KrillHorn,TriumphHandPan}`.
- **id, ja, pt, tr** — `composer.{hide_keyboard,show_keyboard,lock_view,lock_view_description,unlock_view,unlock_view_description}`, `instruments.NightwindHorn`, `settings.props.composer_pro_view_description`, `shortcuts.props.toggle_keyboard_description`.
- **id, ja, pt, tr, zh-HK** — `shortcuts.props.toggle_keyboard`.
- **id, pt** — `instruments.{SFX_BassSynth,SFX_ChimeSynth,SFX_Dance,SFX_SineSynth}`.
- **id, tr** — `instruments.Zither`, `settings.props.vsrg_player_max_fps`, `versions.{1-7.title,1-7.change-1,2-1-1.title,2-1-1.change-3}`.
- **id, ja, ko, zh-HK, zh-TW, zh** — `player.song_search_description` leaves “library” in English, and `vsrg_player.miss` leaves the judgment in English.
- **ja, ko, zh-HK, zh-TW, zh** — `vsrg_player.{amazing,bad,good,great,perfect}`.
- **zh-HK, zh-TW, zh** — `player.midi_or_audio_import_redirect_warning` leaves “composer” in English.
- **es, id, it, ja, pt, tr, zh-HK, zh-TW, zh** — `versions.5-0-0.change-13` retains English instrument names.
- **id, ja, ko, pt, tr** — `versions.5-0-0.change-14` retains “Nightwind Horn.”
- **id, pt, tr** — `versions.3-2-0.change-10` retains English synth names.
- **zh-HK, zh-TW** — `versions.5-0-0.change-8` uses “Pro view,” while the Composer label is localized.

Additional findings in `static/locales/id.json`:

- `common.undo`, `home.{changelog_name,changelog_title}`, `menu.song_library`, `tutorials.help.question_mark_description`, `vsrg_player.{all_perfect,full_combo}`.
- `instruments.{Bells,Cello,Contrabass,DjemDjemDrum,Drum,Flute,FortuneDrum,GrandPiano,Guitar,HarmonicKey,Harmonica,Harp,Horn,LeapingSpiritPiano,LightGuitar,LingeringEuphonia,Lyre,MantaOcarina,Old-Zither,Panflute,SFX_BirdCall,SFX_CrabCall,SFX_FishCall,SFX_JellyCall,SFX_MantaCall,SFX_MothCall,SFX_SpiritMantaCall,Saxophone,SmallBell,ToyUkulele,TransverseFlute,Trumpet,Vintage-Lyre,Violin,WinterPiano,Xylophone}`.
- `versions.{1-4.title,1-4.change-1,2-3.change-5,2-4.title,2-6.title,2-6.change-1,2-6.change-3,2-8.change-3,2-8.change-8,3-0.change-7,3-6-0.change-2,3-6-2.change-2,3-6-2.change-3,3-6-3.change-1,3-7-0.change-1}`.

Additional findings in `static/locales/tr.json`:

- `settings.props.vsrg_composer_max_fps` begins with “Max FPS,” and `versions.2-7.change-4` leaves “NORMAL FORMAT” in English.

Findings in `static/locales/ru.json`:

- **45 backup keys** — Every `backup.*` key except `unnamed_item`, `backup_advice`, and `import_backup_description`. `backup.delete_songs_and_folders_tooltip` also says “themes,” giving the wrong description for a deletion control.
- **58 Composer keys** — `composer.{add_breakpoint,add_column,add_new_page,ask_download_of_current_song,ask_song_name_for_composed_song_version,cant_add_more_than_n_layers,cant_remove_all_layers,clone_song,create_from_midi_or_audio,create_new_song,error_importing_file_invalid_format,error_importing_file_invalid_format_audio_video,error_with_this_layer,hide_keyboard,lock_view,lock_view_description,next_breakpoint,open_tools,previous_breakpoint,remove_breakpoint,remove_column,show_keyboard,tempo,unlock_view,unlock_view_description}`. Also `composer.midi_parser.{audio_conversion_warning,converting_audio_to_midi,detecting_notes,error_is_file_midi,global_note_offset,global_note_offset_description,include_accidentals,loading_converter,local_note_offset,local_note_offset_description,max_octave_scaling,max_octave_scaling_description,number_of_notes,open_midi_audio_file,there_are_no_notes}` and every `composer.tools.*` key except `cut_notes`, `paste_cut_notes`, and `insert_cut_notes`.
- **57 instrument keys** — Every `instruments.*` key except `Aurora`, `DunDun`, `SFX_TR-909`, and `Vodyanitsa`. Also `instrument_settings.{no_instrument_selected,note_icon,use_song_pitch,use_song_reverb,volume,volume_high_warning}`.
- **25 keybind keys** — `keybinds.{already_existing_preset,ask_preset_name,cannot_delete_builtin_preset,cannot_edit_builtin_preset,composer_shortcuts,confirm_delete_preset,key_already_used,keyboard_keybinds_description,midi_access_denied,midi_access_granted,midi_access_pending,midi_access_unsupported,midi_layout_preset,midi_note_selection_description,midi_shortcuts,midi_status,vsrg_composer_shortcuts,vsrg_keybinds,vsrg_player_shortcuts}` and `keybinds.shortcuts.{add_column,change_layer,next_column,previous_column,remove_column,toggle_play}`.
- **67 settings keys** — `settings.{memory_not_persisted_description,memory_persisted_description}`, `settings.category.{editor_settings,keyboard,layout_settings,player_settings}`, and `settings.props.composer_pro_view_description`. Under `settings.props`, both the label and `_description` for `composer_{autosave,beat_marks,columns_per_canvas,note_name_type,reverb,sync_tabs,use_keyboard_side_buttons}`. Also every `settings.props.zen_*` key except `zen_metronome_bpm`, and every `settings.props.vsrg_*` key except `vsrg_composer_bpm` and the `vsrg_player_{miss_sounds,scroll_speed,timing_offset}` labels and descriptions.
- **54 shortcut keys** — `shortcuts.holdable` and every `shortcuts.props.*` key except `undo`, `redo`, `pause`, their three `_description` keys, `pro_vertical_scroll_description`, and `pro_zoom_description`.
- **20 tutorial keys** — `tutorials.composer.li_1` through `li_6`, `tutorials.player.li_1` through `li_6`, and `tutorials.help.{change_keybinds,click_to_visit_blog,composer_shortcuts,example_help,learn_how_to_use_composer,learn_how_to_use_vsrg_composer,question_mark_description,vsrg_composer_shortcuts}`.
- **20 rhythm-game keys** — `vsrg_composer.{background_song,background_song_info,cannot_delete_last_track,click_to_add_time,click_to_remove_time,delete,delete_track_question,hold,instrument_modifiers,no_background_song_selected,remove_background_song,snap,tap,track_name}` and `vsrg_player.{amazing,bad,good,great,miss,perfect}`.
- **17 release-note keys** — `versions.{1-3.change-2,1-7.change-1,1-7.title,2-1-1.change-3,2-1-1.title,2-3.change-5,2-6.change-3,2-6.title,3-0.change-7,3-2-0.change-10,3-6-0.change-2,3-6-2.change-2,3-6-2.change-3,3-6-3.change-1,3-7-0.change-1,5-0-0.change-13,5-0-0.change-14}`.
- **23 other keys** — `cache.{clear_cache,reset_cache_message}`, `changelog.view_error_logs`, `error.{download_logs,error_logs,error_page_description}`, `places.not_taken_unreadable`, `player.song_search_description`, `sheet_visualizer.{error_converting_to_visual_song,error_converting_to_visual_song_try_convert_in_recorded,invalid_song_to_visualize,merge_empty_spaces,no_song_selected,per_row,print_as_pdf}`, `theme.{view_composer,view_player}`, and `transfer.{data,error_connecting,import_data_from_other_domains_description,import_data_from_other_domains_title,no_data_to_import,select_a_website_to_import_data}`.

Four other translation problems surfaced while reviewing the values. These are additional to the counts of English values above:

- `static/locales/id.json` and `static/locales/tr.json` — `backup.delete_songs_and_folders_tooltip` says it deletes themes. One finding in each language.
- `static/locales/ko.json` — `composer.error_importing_file_invalid_format_audio_video` reverses the condition. It tells users to use the MIDI import button if the file **isn’t** MIDI, audio, or video. One finding.
- `static/locales/ru.json` — `home.composer_description` ends mid-thought after “Also with MIDI.” One finding.

### Check 3. Stale keys

**0 in each of the 11 files** under `static/locales/`, using the expected plural forms for each language.

### Check 4. Placeholder mismatches

**0 in each of the 11 files** under `static/locales/`. I compared `{{…}}` names and occurrence counts, including locale-specific plural forms. Placeholders can appear in a different order.

### Check 5. Text outside the translation system

I found the following **27 source groups** that bypass locale selection. The same 27 groups apply to each of the 11 languages. Some groups contain several strings, such as a whole article or related import errors.

In the branch-changed files and the switch they render:

1. `src/lib/components/pages/Composer/Composer.svelte:3254` — English page and social-preview description.
2. `src/lib/components/pages/Player/Player.svelte:968` — English page and social-preview description.
3. `src/routes/vsrg-composer/+page.svelte:1044` — English page and social-preview description. The visible heading also uses `Untitled` for the initial chart and `Unnamed` as a fallback.
4. `src/lib/core/Services/FileService.ts:221` — Import errors append raw English messages beneath localized headings. Examples include the newer-format message in `src/lib/core/Songs/Song.svelte.ts:225`, the instrument-limit message in `src/lib/core/Songs/ComposedSong.svelte.ts:682`, and the invalid-song and old-format errors in `src/lib/core/Services/SongService.ts:233`.
5. `src/lib/components/inputs/Switch.svelte:17` — The shared switch used by the new account card announces “Switch to off” or “Switch to on” in English.

Elsewhere:

6. `src/lib/components/LibrarySearchedSong.svelte:110` — “Import song …” accessible label.
7. `src/lib/components/SongMenu.svelte:501` — “Composed” and “Recorded” filter titles.
8. `src/lib/components/pages/Composer/ComposerKeyboard.svelte:184` — “Loading...” and “Err.”
9. `src/lib/components/pages/Composer/MidiParser/TrackInfo.svelte:60` — MIDI instrument-family labels are rendered directly from the MIDI parser.
10. `src/lib/components/pages/Composer/ComposerMenu.svelte:312` — “Open home menu” accessible label.
11. `src/lib/components/pages/Composer/InstrumentControls.svelte:631` — “Settings,” “Hide,” and “Show” accessible labels.
12. `src/lib/components/pages/Player/PlayerMenu.svelte:328` — “No selection” panel title.
13. `src/lib/components/pages/VsrgComposer/VsrgComposerMenu.svelte:149` — “Close menu” accessible label.
14. `src/lib/components/pages/VsrgComposer/VsrgTrackSettings.svelte:158` — “Change color” accessible label.
15. `src/lib/components/pages/theme/ThemeInput.svelte:24` — “Create a new theme first” toast and “Write here” placeholder.
16. `src/lib/components/pages/theme/ThemePropriety.svelte:167` — “Text” label.
17. `src/routes/theme/+page.svelte:76` — English prompt for naming a theme copied from a default, plus English page descriptions at lines 163 and 345.
18. `src/lib/components/shell/AppInit.svelte:405` — MIDI connection and disconnection toasts and the rotation icon’s alt text.
19. `src/lib/components/shell/HomeContent.svelte:616` — “Decrease app scale” and “Increase app scale” accessible labels.
20. `src/lib/components/shell/HomeComposerCardArt.svelte:296` — “Solo” and “Tempo” are part of the visible homepage illustration.
21. `src/routes/changelog/+page.svelte:51` — “Go to github” tooltip and accessible label, plus the English “Changelog” prefix in the page description.
22. `src/routes/keybinds/+page.svelte:101` — English page description and a hardcoded “keys” label at line 226.
23. `src/routes/privacy/+page.svelte:28` — English page metadata and article, including the device and analytics control labels.
24. `src/routes/blog/+page.svelte:65`, `src/lib/components/blog/BaseBlogPost.svelte:90`, and `src/lib/components/blog/BlogImage.svelte:60` — English blog navigation, filter tooltip, landing-page copy, and image swipe hint. `src/lib/components/blog/BlogMetadataRenderers.svelte:16` also has hardcoded alt text.
25. `src/routes/blog/posts/<post>/+page.svelte` and `src/lib/components/blog/posts/<post>.ts` — English article bodies and metadata for `add-to-home-screen`, `connect-midi-device`, `easyplay-1s`, `how-to-create-a-beatmap`, `how-to-use-composer`, `how-to-use-player`, `how-to-use-vsrg-composer`, `midi-transpose`, and `video-audio-transpose`.
26. `src/routes/{backup,donate,error,sheet-visualizer,transfer,vsrg-player,zen-keyboard}/+page.svelte` — English page or social-preview descriptions.
27. `src/routes/partners/+page.svelte:7` — “Blog” is hardcoded in the fallback link for clients that miss the redirects.

## 4. What I did not check

I did not run the app in a browser to check wrapping, screen-reader output, or the download and share flows. The locale audit covered every key structurally, with targeted review for English remnants and clear meaning errors. It did not include a line-by-line language review of every translated value. The source audit covered the branch-changed files and the additional locations listed above. Other components, dependency and browser messages, and text embedded in images or videos may contain further gaps.

