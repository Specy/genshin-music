<script lang="ts">
  import RailIcon from '$cmp/menu/RailIcon.svelte';
  import RailFullscreenButton from '$lib/components/menu/RailFullscreenButton.svelte';
  import type { SerializedSong } from '$core/Songs/Song.svelte';
  import type { SheetVisualizerSettingsDataType } from '$core/BaseSettings';
  import type { SettingUpdate } from '$core/types/SettingsPropriety';
  import { songsStore } from '$stores/SongsStore.svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import type { ClassValue } from 'svelte/elements';
  import { clickOutside } from '$lib/utils/clickOutside';
  import { t } from '$i18n/binding.svelte';
  import MenuSidebar from '$cmp/menu/MenuSidebar.svelte';
  import MenuButton from '$cmp/menu/MenuButton.svelte';
  import MenuItem from '$cmp/menu/MenuItem.svelte';
  import MenuPanel from '$cmp/menu/MenuPanel.svelte';
  import MenuPanelWrapper from '$cmp/menu/MenuPanelWrapper.svelte';
  import SongMenu from '$cmp/SongMenu.svelte';
  import SettingsPane from '$cmp/settings/SettingsPane.svelte';
  import SheetVisualizerSongRow from './SheetVisualizerSongRow.svelte';
  import AppButton from '$cmp/inputs/AppButton.svelte';
  import FilePicker, { type FileElement } from '$cmp/inputs/FilePicker.svelte';
  import IconUpload from '~icons/fa6-solid/upload';
  import { fileService } from '$core/Services/FileService';
  import { logger } from '$stores/LoggerStore.svelte';
  import { composerImporter } from '$stores/ComposerImportRoute';
  import MusicPart from '$cmp/music/MusicPart.svelte';
  import LibraryPlaceholder from '$cmp/music/library/LibraryPlaceholder.svelte';
  import { music, musicComing } from '$lib/music/switch.svelte';
  import type { ComposedSong } from '$core/Songs/ComposedSong.svelte';
  import type { RecordedSong } from '$core/Songs/RecordedSong';
  import IconFileLines from '~icons/fa6-solid/file-lines';
  import { cameFromApp } from '$cmp/shell/cameFromApp.svelte';

  // wrapperEl is owned by the child MenuSidebar's own template, not this file's markup, so a
  // `use:clickOutside` directive can't attach to it (use: only attaches within the component that
  // renders the element) - calling the action function directly inside an effect below is the
  // documented escape hatch.
  let {
    currentSong,
    onSongLoaded,
    settings,
    onSettingsUpdate,
    class: cls = '',
    style = '',
    //the page is useless without a song, so it opens straight onto the song list; bound, so the
    //page's own "Select song" can open it there again
    open = $bindable(true),
    selectedPage = $bindable('Songs'),
  }: {
    currentSong: SerializedSong | null;
    onSongLoaded: (song: SerializedSong) => void;
    settings: SheetVisualizerSettingsDataType;
    onSettingsUpdate: (update: SettingUpdate) => void;
    class?: ClassValue;
    style?: string;
    open?: boolean;
    selectedPage?: string;
  } = $props();

  let wrapperEl: HTMLDivElement | undefined = $state();
  const fromApp = cameFromApp();

  /**
   * A song of the Song Library picked in the Library tab, as the Player's tab plays one: its sheet
   * is shown, and the menu closes on it, as it does for a song of the person's.
   */
  function viewPicked(song: RecordedSong | ComposedSong) {
    onSongLoaded(song.serialize() as SerializedSong);
    open = false;
  }

  /** What the Library tab's rows say, where the Player's say Play. */
  const viewSheet = $derived({
    icon: IconFileLines,
    label: t('sheet_visualizer:view_sheet'),
    name: (title: string) => t('sheet_visualizer:view_sheet_of', { song_name: title }),
  });

  function loadLibraryTab() {
    return import('$cmp/music/library/PlayerLibraryTab.svelte');
  }

  // The Library tab is there from the first frame in a build that can turn the switch on, its rows'
  // shapes until the switch is on, rather than coming into the rail once the start ends.
  const libraryComing = $derived(musicComing());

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

  // QUIRK: open is read only inside the onOutside closure below, not the effect body, so toggling
  // open does not retrigger this effect - only wrapperEl/selectedPage do. Reading it directly here
  // instead would retrigger a teardown/reattach of the listener on every open toggle.
  $effect(() => {
    if (!wrapperEl) return;
    const action = clickOutside(wrapperEl, {
      active: selectedPage !== '',
      ignoreFocusable: true,
      onOutside: () => {
        open = false;
      },
    });
    return () => action.destroy?.();
  });
</script>

<MenuSidebar
  bind:wrapperEl
  class={cls}
  {style}
  current={selectedPage}
  setCurrent={(c) => (selectedPage = c)}
  {open}
  setOpen={(o) => (open = o)}
>
  <!-- The rail's start slot (`.menu-pinned-start` in App.css): the X while the panel is open, else
       the back button, as SimpleMenu has it, where the page came from another of the App's. -->
  {#if open}
    <MenuButton
      ariaLabel={t('menu:close_menu')}
      class="menu-pinned-start"
      onclick={() => (open = false)}
    >
      <RailIcon glyph="close" />
    </MenuButton>
  {:else if fromApp.value}
    <MenuButton
      ariaLabel={t('menu:go_back')}
      class="menu-pinned-start"
      onclick={() => window.history.back()}
    >
      <RailIcon glyph="back" />
    </MenuButton>
  {/if}
  <RailFullscreenButton />
  <!-- The Song Library, as the Player has it, while the music switch is on or starting. -->
  {#if music.on || libraryComing}
    <MenuItem id="Library" ariaLabel={t('menu:open_library_menu')}>
      <RailIcon glyph="library" />
    </MenuItem>
  {/if}
  <MenuItem id="Songs" ariaLabel={t('menu:song_menu')}>
    <RailIcon glyph="songs" />
  </MenuItem>
  <MenuItem id="Settings" ariaLabel={t('menu:settings_menu')}>
    <RailIcon glyph="settings" />
  </MenuItem>
  <!-- Navigates to '/' (the home page) rather than opening the old home overlay - see
       HomeContent.svelte's header. -->
  <MenuButton
    onclick={() => goto(resolve('/'))}
    ariaLabel={t('menu:open_home_menu')}
    style="border:solid 0.1rem var(--secondary)"
  >
    <RailIcon glyph="home" />
  </MenuButton>

  {#snippet panel()}
    <MenuPanelWrapper surface="sheet-visualizer.menu">
      <MenuPanel id="Songs">
        <SongMenu
          songs={songsStore.songs}
          class="noprint"
          exclude={['vsrg']}
          SongComponent={SheetVisualizerSongRow}
          componentProps={{
            current: currentSong,
            // closes on its way out: this panel covers the sheet it just rendered, and the whole
            // point of picking a song here is to look at it
            onClick: (song: SerializedSong) => {
              onSongLoaded(song);
              open = false;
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
          {/snippet}
        </SongMenu>
      </MenuPanel>
      <MenuPanel id="Settings">
        <SettingsPane {settings} onUpdate={onSettingsUpdate} />
      </MenuPanel>
      <MenuPanel id="Library">
        {#if music.on}
          <MusicPart
            load={loadLibraryTab}
            props={{
              open: open && selectedPage === 'Library',
              play: viewPicked,
              picked: viewSheet,
              openedAs: 'sheet',
            }}
          />
        {:else if libraryComing}
          <LibraryPlaceholder rows={3} list />
        {/if}
      </MenuPanel>
    </MenuPanelWrapper>
  {/snippet}
</MenuSidebar>
