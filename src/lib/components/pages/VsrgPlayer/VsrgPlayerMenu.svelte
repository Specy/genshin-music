<script lang="ts">
  import RailIcon from '$cmp/menu/RailIcon.svelte';
  import RailFullscreenButton from '$lib/components/menu/RailFullscreenButton.svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { folderStore } from '$stores/FoldersStore.svelte';
  import { songsStore } from '$stores/SongsStore.svelte';
  import { vsrgPlayerStore } from '$stores/VsrgPlayerStore.svelte';
  import { globalConfigStore } from '$stores/GlobalConfigStore.svelte';
  import { clickOutside } from '$lib/utils/clickOutside';
  import type { VsrgSong } from '$core/Songs/VsrgSong.svelte';
  import type { SongStorable } from '$core/Songs/Song.svelte';
  import type { VsrgPlayerSettingsDataType } from '$core/BaseSettings';
  import type { SettingUpdate, SettingUpdateKey } from '$core/types/SettingsPropriety';
  import { t } from '$i18n/binding.svelte';
  import MenuSidebar from '$cmp/menu/MenuSidebar.svelte';
  import MenuItem from '$cmp/menu/MenuItem.svelte';
  import MenuButton from '$cmp/menu/MenuButton.svelte';
  import MenuPanel from '$cmp/menu/MenuPanel.svelte';
  import MenuPanelWrapper from '$cmp/menu/MenuPanelWrapper.svelte';
  import SongMenu from '$cmp/SongMenu.svelte';
  import VsrgPlayerSongRow, { type VsrgSongSelectType } from './VsrgPlayerSongRow.svelte';
  import SettingsPane from '$cmp/settings/SettingsPane.svelte';
  import Separator from '$cmp/Separator.svelte';
  import AppLink from '$cmp/AppLink.svelte';
  import AppButton from '$cmp/inputs/AppButton.svelte';
  import IconPlus from '~icons/fa6-solid/plus';
  import FilePicker, { type FileElement } from '$cmp/inputs/FilePicker.svelte';
  import IconUpload from '~icons/fa6-solid/upload';
  import { fileService } from '$core/Services/FileService';
  import { logger } from '$stores/LoggerStore.svelte';
  import { composerImporter } from '$stores/ComposerImportRoute';

  // No shortcut listener in this file - the vsrg-player page route registers restart/pause
  // shortcuts instead.
  let {
    settings,
    hiddenSettings = [],
    openerHidden = false,
    onSongSelect,
    onPickLevel,
    onOpenTimingHelper,
    onSettingsUpdate,
  }: {
    settings: VsrgPlayerSettingsDataType;
    /** Settings the page's current layout makes do nothing (the side buttons' ones, upright). */
    hiddenSettings?: readonly SettingUpdateKey[];
    /**
     * No menu button while a song is being played: the run has its own pause button, and its pause
     * menu is the way out of the song (Quit, which comes back here through openSongs).
     */
    openerHidden?: boolean;
    onSongSelect: (song: VsrgSong, type: VsrgSongSelectType) => void;
    /** A library song's Play: the page asks for the level of the chart it makes from it. */
    onPickLevel: (song: SongStorable) => void;
    /** The Settings panel's timing helper, drawn by the page (a dialog cannot sit in the panel). */
    onOpenTimingHelper: () => void;
    onSettingsUpdate: (update: SettingUpdate) => void;
  } = $props();

  /** The menu shown, open on its song list: where leaving a song from the pause menu lands. */
  export function openSongs() {
    selectedMenu = 'Songs';
    isOpen = true;
    isVisible = true;
  }

  /** The menu out of the way: a chart made from a library song is about to play. */
  export function hide() {
    isVisible = false;
  }

  // EVERY SONG IS LISTED, not only the charts: a composed or recorded song is played through a chart
  // made from it at the level chosen (madeChart.ts), so the list is the whole library. It used to
  // exclude both, which left the page empty for anyone who had not charted a song in the VSRG
  // Composer.
  //
  // While a chart made from a library song plays, that song is the current one: the made chart has
  // no ID of its own, and the song it is laid over is what the person picked.
  const currentSongId = $derived.by(() => {
    const song = vsrgPlayerStore.currentSong.song;
    return song?.id ?? song?.audioSongId ?? null;
  });

  // The same route as every other Import button and a drop on this page (FileService.importFiles):
  // a sheet or one of our own MIDI exports picked here still
  // belongs in the library, and a foreign MIDI is offered to the composer's importer.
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

  //the page is useless without a song, so it opens straight onto the song list
  let isOpen = $state(true);
  // QUIRK: two real, deliberate differences from the otherwise-identical VsrgComposerMenu.svelte:
  // isVisible starts true (this menu is visible by default; VsrgComposerMenu's starts hidden),
  // and the hamburger/close handlers below are UNCONDITIONAL sets (isVisible = true / = false),
  // not toggles like VsrgComposerMenu's onclick={() => isVisible = !isVisible}. Don't "unify"
  // these to match that sibling.
  let isVisible = $state(true);
  let selectedMenu = $state('Songs');
  let wrapperEl: HTMLDivElement | undefined = $state();

  $effect(() => {
    if (!wrapperEl) return;
    const action = clickOutside(wrapperEl, {
      active: isOpen && isVisible,
      ignoreFocusable: true,
      onOutside: () => {
        isVisible = false;
      },
    });
    return () => action.destroy?.();
  });
</script>

{#snippet faBarsIcon()}
  <svg
    stroke="currentColor"
    fill="currentColor"
    stroke-width="0"
    viewBox="0 0 448 512"
    height="1em"
    width="1em"
    xmlns="http://www.w3.org/2000/svg"
    ><path
      d="M16 132h416c8.837 0 16-7.163 16-16V76c0-8.837-7.163-16-16-16H16C7.163 60 0 67.163 0 76v40c0 8.837 7.163 16 16 16zm0 160h416c8.837 0 16-7.163 16-16v-40c0-8.837-7.163-16-16-16H16c-8.837 0-16 7.163-16 16v40c0 8.837 7.163 16 16 16zm0 160h416c8.837 0 16-7.163 16-16v-40c0-8.837-7.163-16-16-16H16c-8.837 0-16 7.163-16 16v40c0 8.837 7.163 16 16 16z"
    /></svg
  >
{/snippet}

<MenuSidebar
  bind:wrapperEl
  current={selectedMenu}
  setCurrent={(c) => (selectedMenu = c)}
  open={isOpen}
  setOpen={(o) => (isOpen = o)}
  visible={isVisible}
>
  {#snippet hamburger()}
    {#if !openerHidden}
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="hamburger-top vsrg-player-hamburger" onclick={() => (isVisible = true)}>
        {@render faBarsIcon()}
      </div>
    {/if}
  {/snippet}
  <!-- The rail's start slot (`.menu-pinned-start` in App.css) - everything below it is one group at
       the rail's other end, with the home button last. -->
  <MenuButton
    onclick={() => (isVisible = false)}
    class="menu-pinned-start"
    ariaLabel={t('menu:close_menu')}
  >
    <RailIcon glyph="close" />
  </MenuButton>
  <RailFullscreenButton />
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
    <MenuPanelWrapper surface="vsrg-player.menu">
      <MenuPanel id="Songs">
        <SongMenu
          songs={songsStore.songs}
          SongComponent={VsrgPlayerSongRow}
          selectable
          componentProps={{
            folders: folderStore.folders,
            currentSongId,
            functions: {
              setMenuVisible: (v) => (isVisible = v),
              onSongSelect,
              onPickLevel,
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
            <!-- The panel's main action, so its primary (accent) button. -->
            <AppLink href="/vsrg-composer">
              <AppButton cssVar="accent">
                {#snippet icon()}
                  <IconPlus />
                {/snippet}
                {t('common:create_song')}
              </AppButton>
            </AppLink>
          {/snippet}
        </SongMenu>
      </MenuPanel>
      <MenuPanel id="Settings">
        <SettingsPane {settings} {hiddenSettings} onUpdate={onSettingsUpdate} />
        <!-- beside the Timing offset it sets: the helper measures it rather than leaving a number in
             ms to be guessed -->
        <div class="row" style="justify-content:flex-end">
          <AppButton onclick={onOpenTimingHelper}>{t('vsrg_player:timing_helper')}</AppButton>
        </div>
        {#if !globalConfigStore.state.IS_MOBILE}
          <Separator background="var(--secondary)" height="0.1rem" verticalMargin="0.5rem" />
          <AppLink href="/keybinds" style="margin-left:auto">
            <AppButton>
              {t('settings:change_keybinds')}
            </AppButton>
          </AppLink>
        {/if}
      </MenuPanel>
    </MenuPanelWrapper>
  {/snippet}
</MenuSidebar>

<style>
  /* UPRIGHT, THE OPENER STAYS IN THE TOP LEFT CORNER. The portrait shell (App.css) moves
     `.menu-wrapper` to the bottom edge and shrinks it to the bar it holds, so the opener's
     `top: 0.5rem` would measure from there and land under the screen; `fixed` measures from the
     window again. `.hamburger-top` caps its size at 6vw for landscape phones, which is a 23px target
     on an upright one. And the bar comes up at the BOTTOM here instead of covering the opener the
     way the landscape rail does, so the opener goes while the bar is up, as it does there. */
  @media screen and (orientation: portrait) {
    .vsrg-player-hamburger {
      position: fixed;
      max-width: none;
      max-height: none;
    }

    :global(.menu-wrapper:has(> .menu-visible)) .vsrg-player-hamburger {
      display: none;
    }
  }
</style>
