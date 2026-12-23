<script lang="ts">
  import RailIcon from '$cmp/menu/RailIcon.svelte';
  import RailFullscreenButton from '$lib/components/menu/RailFullscreenButton.svelte';
  import { onMount, untrack } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import type { Midi } from '@tonejs/midi';
  import { emit } from '$lib/telemetry';
  import { playerStore } from '$stores/PlayerStore.svelte';
  import { logger } from '$stores/LoggerStore.svelte';
  import { songsStore } from '$stores/SongsStore.svelte';
  import { folderStore } from '$stores/FoldersStore.svelte';
  import { globalConfigStore } from '$stores/GlobalConfigStore.svelte';
  import { createShortcutListener } from '$stores/KeybindsStore.svelte';
  import { asyncPrompt } from '$stores/AsyncPromptStore.svelte';
  import { composerImporter } from '$stores/ComposerImportRoute';
  import { fileService } from '$core/Services/FileService';
  import { storageIsKept } from '$core/Services/Database/keepStorage';
  import type { SongStorable, SongType } from '$core/Songs/Song.svelte';
  import type {
    SettingInstrumentSettingsUpdate,
    SettingUpdate,
    SettingVolumeUpdate,
  } from '$core/types/SettingsPropriety';
  import type { PlayerSettingsDataType } from '$core/BaseSettings';
  import { clickOutside } from '$lib/utils/clickOutside';
  import { t } from '$i18n/binding.svelte';
  import MenuSidebar from '$cmp/menu/MenuSidebar.svelte';
  import MenuItem from '$cmp/menu/MenuItem.svelte';
  import MenuButton from '$cmp/menu/MenuButton.svelte';
  import MenuPanel from '$cmp/menu/MenuPanel.svelte';
  import MenuPanelWrapper from '$cmp/menu/MenuPanelWrapper.svelte';
  import SongMenu from '$cmp/SongMenu.svelte';
  import PlayerSongRow, { type RecordedOrComposed } from './PlayerSongRow.svelte';
  import { downloadSongFile, downloadSongsBackup } from './playerSongFiles';
  import SettingsPane from '$cmp/settings/SettingsPane.svelte';
  import Separator from '$cmp/Separator.svelte';
  import LanguageSelector from '$cmp/i18n/LanguageSelector.svelte';
  import AppLink from '$cmp/AppLink.svelte';
  import AppButton from '$cmp/inputs/AppButton.svelte';
  import FilePicker, { type FileElement } from '$cmp/inputs/FilePicker.svelte';
  import IconUpload from '~icons/fa6-solid/upload';
  import IconDownload from '~icons/fa6-solid/download';
  //the composer's own icon, and the same one the Home menu's composer card wears
  //(Home.svelte's `faCompactDiscIcon`) - this button goes to the same place, so it says so
  //with the same glyph
  import IconCompactDisc from '~icons/fa6-solid/compact-disc';
  import HelpTooltip from '$cmp/utility/HelpTooltip.svelte';
  import Tooltip from '$cmp/utility/Tooltip.svelte';
  import { hasTooltip } from '$cmp/utility/tooltip';
  import HelpTab from '$cmp/pages/HelpTab/HelpTab.svelte';
  import DonateButton from '$cmp/DonateButton.svelte';
  import MusicPart from '$cmp/music/MusicPart.svelte';
  import LibraryPlaceholder from '$cmp/music/library/LibraryPlaceholder.svelte';
  import { music, musicComing } from '$lib/music/switch.svelte';

  type MenuFunctions = {
    removeSong: (name: string, id: string) => void;
    renameSong: (newName: string, id: string) => void;
    handleSettingChange: (override: SettingUpdate) => void;
    changeVolume: (override: SettingVolumeUpdate) => void;
    changeInstrumentSettings: (update: SettingInstrumentSettingsUpdate) => void;
    exportSongAudio: (song: SongStorable) => void;
  };

  let {
    functions,
    data,
    inPreview = false,
    recording = false,
    revealSong = null,
  }: {
    functions: MenuFunctions;
    data: { settings: PlayerSettingsDataType };
    inPreview?: boolean;
    /** Whether notes are being recorded: the Song Library's tab plays nothing over a recording. */
    recording?: boolean;
    /** Song to reveal in the Songs panel without playing it. */
    revealSong?: { readonly id: string } | null;
  } = $props();

  const excludedSongs: SongType[] = ['vsrg'];

  // functions.xxx is read inline at each call site (not destructured into local consts at setup
  // time): a top-level destructure of a $props() field only captures its initial value, so it
  // would go stale if the parent later passes new functions. Same reasoning in PlayerSongRow.svelte.

  let isOpen = $state(untrack(() => revealSong !== null));
  let selectedMenu = $state('Songs');
  let activeReveal = $state.raw<{ readonly id: string } | null>(untrack(() => revealSong));
  let lastReveal = untrack(() => revealSong);

  $effect(() => {
    if (revealSong === lastReveal) return;
    lastReveal = revealSong;
    activeReveal = revealSong;
    if (revealSong !== null) {
      selectedMenu = 'Songs';
      isOpen = true;
    }
  });

  // Closing the menu or switching away from Songs cancels any reveal still waiting on song load.
  $effect(() => {
    if (!isOpen || selectedMenu !== 'Songs') activeReveal = null;
  });
  const libraryComing = $derived(musicComing());
  const libraryAvailable = $derived(music.on || libraryComing);
  let isPersistentStorage = $state(false);
  let wrapperEl: HTMLDivElement | undefined = $state();

  $effect(() => {
    if (!libraryAvailable && selectedMenu === 'Library') selectedMenu = 'Songs';
  });

  $effect(() => {
    if (!wrapperEl) return;
    const action = clickOutside(wrapperEl, {
      active: isOpen,
      ignoreFocusable: true,
      onOutside: () => {
        isOpen = false;
      },
    });
    return () => action.destroy?.();
  });

  onMount(() => {
    // Only read here: the storage is asked for on a save or the welcome card (keepStorage.ts).
    void storageIsKept().then((kept) => (isPersistentStorage = kept));
    return createShortcutListener('player', 'player_menu', ({ shortcut }) => {
      const { name } = shortcut;
      if (name === 'close_menu') isOpen = false;
      if (name === 'toggle_menu') isOpen = !isOpen;
    });
  });

  /** Plays a song picked from the Song Library tab. */
  function playFromLibrary(song: RecordedOrComposed, start: number) {
    emit('player.song.opened', { detail: 'library-tab' });
    playerStore.play(song, start);
  }

  function toggleMenu(override?: boolean | null) {
    if (typeof override !== 'boolean') override = null;
    isOpen = override !== null ? override : !isOpen;
  }

  // One route for picked and dropped files alike (FileService.importFiles): a MIDI, audio or video
  // file that is not one of our own exports is offered to the composer's importer, asking first.
  async function importSong(files: FileElement<File>[]) {
    try {
      await fileService.importFiles(
        files.map((picked) => picked.file),
        composerImporter
      );
    } catch (e) {
      console.error(e);
      logger.error(t('logs:error_importing_file_generic'));
    }
  }

  async function downloadSong(song: RecordedOrComposed | Midi) {
    if ((await downloadSongFile(song)) === 'sheet') emit('player.song.downloaded');
  }

  async function createFolder() {
    const name = await asyncPrompt(t('question:enter_folder_name'), true, {
      placeholder: t('question:folder_name_placeholder'),
    });
    if (!name) return;
    folderStore.createFolder(name);
  }
</script>

{#snippet faCrosshairsListIcon()}
  <svg
    style="margin-right:0.2rem"
    stroke="currentColor"
    fill="currentColor"
    stroke-width="0"
    viewBox="0 0 512 512"
    height="1em"
    width="1em"
    xmlns="http://www.w3.org/2000/svg"
    ><path
      d="M500 224h-30.364C455.724 130.325 381.675 56.276 288 42.364V12c0-6.627-5.373-12-12-12h-40c-6.627 0-12 5.373-12 12v30.364C130.325 56.276 56.276 130.325 42.364 224H12c-6.627 0-12 5.373-12 12v40c0 6.627 5.373 12 12 12h30.364C56.276 381.675 130.325 455.724 224 469.636V500c0 6.627 5.373 12 12 12h40c6.627 0 12-5.373 12-12v-30.364C381.675 455.724 455.724 381.675 469.636 288H500c6.627 0 12-5.373 12-12v-40c0-6.627-5.373-12-12-12zM288 404.634V364c0-6.627-5.373-12-12-12h-40c-6.627 0-12 5.373-12 12v40.634C165.826 392.232 119.783 346.243 107.366 288H148c6.627 0 12-5.373 12-12v-40c0-6.627-5.373-12-12-12h-40.634C119.768 165.826 165.757 119.783 224 107.366V148c0 6.627 5.373 12 12 12h40c6.627 0 12-5.373 12-12v-40.634C346.174 119.768 392.217 165.757 404.634 224H364c-6.627 0-12 5.373-12 12v40c0 6.627 5.373 12 12 12h40.634C392.232 346.174 346.243 392.217 288 404.634zM288 256c0 17.673-14.327 32-32 32s-32-14.327-32-32c0-17.673 14.327-32 32-32s32 14.327 32 32z"
    /></svg
  >
{/snippet}

{#snippet faRegCircleListIcon()}
  <svg
    style="margin-right:0.2rem"
    stroke="currentColor"
    fill="currentColor"
    stroke-width="0"
    viewBox="0 0 512 512"
    height="1em"
    width="1em"
    xmlns="http://www.w3.org/2000/svg"
    ><path
      d="M256 8C119 8 8 119 8 256s111 248 248 248 248-111 248-248S393 8 256 8zm0 448c-110.5 0-200-89.5-200-200S145.5 56 256 56s200 89.5 200 200-89.5 200-200 200z"
    /></svg
  >
{/snippet}

<MenuSidebar
  bind:wrapperEl
  style={inPreview ? 'position:absolute' : ''}
  opacity="0.9"
  current={selectedMenu}
  setCurrent={(c) => (selectedMenu = c)}
  open={isOpen}
  setOpen={(o) => (isOpen = o)}
  visible={true}
>
  <!-- The rail's start slot (`.menu-pinned-start` in App.css) - everything below it is one group at
       the rail's other end, with the home button last. -->
  {#if isOpen}
    <MenuButton
      onclick={toggleMenu}
      class="close-menu menu-pinned-start"
      ariaLabel={t('menu:close_menu')}
    >
      <RailIcon glyph="close" />
    </MenuButton>
  {/if}
  <RailFullscreenButton />
  <MenuItem id="Help" ariaLabel={t('menu:open_info_menu')}>
    <RailIcon glyph="help" />
  </MenuItem>
  {#if libraryAvailable}
    <MenuItem id="Library" ariaLabel={t('menu:open_library_menu')}>
      <RailIcon glyph="library" />
    </MenuItem>
  {/if}
  <MenuItem id="Songs" ariaLabel={t('menu:open_songs_menu')}>
    <RailIcon glyph="songs" />
  </MenuItem>
  <MenuItem id="Settings" ariaLabel={t('menu:open_settings_menu')}>
    <RailIcon glyph="settings" />
  </MenuItem>
  <!-- Navigates to '/' (the home page) rather than opening the old home overlay - see
       HomeContent.svelte's header. Inert in /theme's preview, which is a picture of the page and
       not a way off the theme editor. -->
  <MenuButton
    onclick={() => goto(resolve('/'))}
    disabled={inPreview}
    ariaLabel={t('menu:open_home_menu')}
    style="border:solid 0.1rem var(--secondary)"
  >
    <RailIcon glyph="home" />
  </MenuButton>

  {#snippet panel()}
    <MenuPanelWrapper surface="player.menu" style={inPreview ? 'position:absolute' : ''}>
      <MenuPanel title="No selection" id="No selection">
        {t('menu:select_menu')}
      </MenuPanel>
      <MenuPanel id="Songs">
        <SongMenu
          songs={songsStore.songs}
          exclude={excludedSongs}
          onCreateFolder={createFolder}
          SongComponent={PlayerSongRow}
          selectable
          revealSong={activeReveal}
          componentProps={{
            folders: folderStore.folders,
            currentSongId: playerStore.song?.id ?? null,
            functions: {
              removeSong: functions.removeSong,
              toggleMenu,
              downloadSong,
              renameSong: functions.renameSong,
              exportSongAudio: functions.exportSongAudio,
            },
          }}
        >
          {#snippet actions()}
            <FilePicker onPick={importSong} as="file" multiple={true}>
              <AppButton>
                {#snippet icon()}
                  <IconUpload />
                {/snippet}
                {t('menu:import_song_sheet')}
              </AppButton>
            </FilePicker>
            <!-- The panel's main action, so the one primary (accent) button in it. -->
            <AppLink href="/composer">
              <AppButton cssVar="accent">
                {#snippet icon()}
                  <IconCompactDisc />
                {/snippet}
                {t('menu:compose_song')}
              </AppButton>
            </AppLink>
          {/snippet}
        </SongMenu>
        <!-- The panel's foot (App.css's `.songs-panel-foot`): how the panel works on the left, the
             backup on the right. -->
        <div class="songs-panel-foot">
          <HelpTooltip above>
            <ul>
              <li>{t('tutorials:player.li_1')}</li>
              <li>{t('tutorials:player.li_2')}</li>
              <li>{t('tutorials:player.li_3')}</li>
              <li>{@render faCrosshairsListIcon()}: {t('tutorials:player.li_4')}</li>
              <li>{@render faRegCircleListIcon()}: {t('tutorials:player.li_5')}</li>
              {#if globalConfigStore.state.IS_MIDI_AVAILABLE}
                <li>{t('tutorials:player.li_6')}</li>
              {/if}
            </ul>
          </HelpTooltip>
          <AppButton onclick={downloadSongsBackup}>
            {#snippet icon()}
              <IconDownload />
            {/snippet}
            {t('menu:download_all_songs_backup')}
          </AppButton>
        </div>
      </MenuPanel>

      <MenuPanel id="Settings">
        <SettingsPane
          settings={data.settings}
          changeVolume={functions.changeVolume}
          changeInstrumentSettings={functions.changeInstrumentSettings}
          onUpdate={functions.handleSettingChange}
        />
        <Separator background="var(--secondary)" height="0.1rem" verticalMargin="0.5rem" />
        <div class="settings-row-wrap">
          {#if globalConfigStore.state.IS_MIDI_AVAILABLE}
            <AppLink href="/keybinds">
              <AppButton style="width:fit-content">
                {t('menu:connect_midi_keyboard')}
              </AppButton>
            </AppLink>
          {/if}
          <AppLink href="/theme">
            <AppButton style="width:fit-content">
              {t('menu:change_app_theme')}
            </AppButton>
          </AppLink>
          <LanguageSelector align="start" />
        </div>
        {#if !isPersistentStorage}
          <div
            style="margin-top:0.4rem;margin-bottom:0.6rem; text-align:center"
            class={hasTooltip(true)}
          >
            {t('settings:memory_not_persisted')}
            <Tooltip position="top">
              {t('settings:memory_not_persisted_description')}
            </Tooltip>
          </div>
        {/if}
        <DonateButton />
      </MenuPanel>

      {#if libraryAvailable}
        <MenuPanel id="Library">
          {#if music.on}
            <MusicPart
              load={() => import('$cmp/music/library/PlayerLibraryTab.svelte')}
              props={{
                open: isOpen && selectedMenu === 'Library',
                play: playFromLibrary,
                recording,
              }}
            />
          {:else}
            <LibraryPlaceholder rows={3} list />
          {/if}
          <DonateButton style="margin-top:auto" />
        </MenuPanel>
      {/if}
      <MenuPanel id="Help">
        <HelpTab />
      </MenuPanel>
    </MenuPanelWrapper>
  {/snippet}
</MenuSidebar>
