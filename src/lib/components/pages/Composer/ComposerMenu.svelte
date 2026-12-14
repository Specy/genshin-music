<script lang="ts">
  import RailIcon from '$cmp/menu/RailIcon.svelte';
  import RailFullscreenButton from '$lib/components/menu/RailFullscreenButton.svelte';
  import { onMount } from 'svelte';
  import { isMobile } from 'is-mobile';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { emit } from '$lib/telemetry';
  import { logger } from '$stores/LoggerStore.svelte';
  import { songsStore } from '$stores/SongsStore.svelte';
  import { folderStore } from '$stores/FoldersStore.svelte';
  import { globalConfigStore } from '$stores/GlobalConfigStore.svelte';
  import { asyncConfirm, asyncPrompt } from '$stores/AsyncPromptStore.svelte';
  import { withLinkWarning } from '$lib/music/shareLinks';
  import { composerImporter, openInComposerImporter } from '$stores/ComposerImportRoute';
  import { fileService } from '$core/Services/FileService';
  import { KeyboardProvider } from '$lib/providers/KeyboardProvider';
  import { clickOutside } from '$lib/utils/clickOutside';
  import { createMediaQuery } from '$lib/utils/mediaQuery.svelte';
  import { COMPOSER_DESKTOP_MEDIA_QUERY } from './composerCanvasGeometry';
  import type { SerializedSong, SongType } from '$core/Songs/Song.svelte';
  import type { ComposerSettingsDataType } from '$core/BaseSettings';
  import type { SettingUpdate, SettingVolumeUpdate } from '$core/types/SettingsPropriety';
  import { t } from '$i18n/binding.svelte';
  import MenuSidebar from '$cmp/menu/MenuSidebar.svelte';
  import MenuItem from '$cmp/menu/MenuItem.svelte';
  import MenuButton from '$cmp/menu/MenuButton.svelte';
  import MenuPanel from '$cmp/menu/MenuPanel.svelte';
  import MenuPanelWrapper from '$cmp/menu/MenuPanelWrapper.svelte';
  import SongMenu from '$cmp/SongMenu.svelte';
  import ComposerSongRow from './ComposerSongRow.svelte';
  import ComposerViewSelector from './ComposerViewSelector.svelte';
  import SettingsPane from '$cmp/settings/SettingsPane.svelte';
  import Separator from '$cmp/Separator.svelte';
  import LanguageSelector from '$cmp/i18n/LanguageSelector.svelte';
  import AppLink from '$cmp/AppLink.svelte';
  import AppButton from '$cmp/inputs/AppButton.svelte';
  import FilePicker, { type FileElement } from '$cmp/inputs/FilePicker.svelte';
  import IconUpload from '~icons/fa6-solid/upload';
  import IconPlus from '~icons/fa6-solid/plus';
  import HelpTooltip from '$cmp/utility/HelpTooltip.svelte';
  import DonateButton from '$cmp/DonateButton.svelte';
  import PublishOpenSong from '$cmp/music/library/PublishOpenSong.svelte';
  import SaveState from '$cmp/music/SaveState.svelte';
  import { saveStateOf } from '$lib/music/saveState.svelte';
  import { music } from '$lib/music/switch.svelte';

  let {
    data,
    functions,
    inPreview = false,
    onPanelOpenChange,
  }: {
    data: {
      settings: ComposerSettingsDataType;
      hasChanges: boolean;
      // the id of the song open in the composer (null while it is unsaved), so its row in the
      // song list can show it is the one being edited
      currentSongId: string | null;
      // its name, for what the Save button says of it
      currentSongName: string;
      songLocked: boolean;
    };
    functions: {
      loadSong: (song: SerializedSong) => void;
      renameSong: (newName: string, id: string) => void;
      downloadSong: (song: SerializedSong, as: 'song' | 'midi') => void;
      exportSongAudio: (song: SerializedSong) => void;
      exportCurrentSongAudio: () => void;
      createNewSong: () => void;
      changePage: (page: string) => void;
      updateThisSong: () => void;
      handleSettingChange: (data: SettingUpdate) => void;
      changeVolume: (data: SettingVolumeUpdate) => void;
      changeMidiVisibility: (visible: boolean) => void;
    };
    inPreview?: boolean;
    /**
     * WHETHER A CLICK OUTSIDE THIS MENU IS NOW A DISMISSAL - the predicate the clickOutside action
     * below runs on, published so the composer can decline to ALSO treat that click as an edit.
     * Reported rather than asked for, because the condition is made of this component's own state.
     */
    onPanelOpenChange?: (open: boolean) => void;
  } = $props();

  const excludedSongs: SongType[] = ['vsrg'];

  // WHERE THE SONG IS, ON ITS SAVE BUTTON (ADR-0025): while signed in, a badge with its mark, and the
  // words as its title and accessible name; pressing Save also sends an edit that waits to sync.
  // Signed out, only "Save".
  const saveState = $derived(
    music.on && music.signedIn
      ? saveStateOf(data.currentSongId, data.currentSongName, data.hasChanges)
      : null
  );
  const saveLabel = $derived(
    saveState === null || saveState.lines.length === 0
      ? t('common:save')
      : `${t('common:save')}: ${saveState.lines.join(' ')}`
  );

  // THE SIDEBAR IS A COLUMN OF THE PAGE ON DESKTOP, not something the user opens. Above
  // COMPOSER_MOBILE_MAX_WIDTH App.css pushes `.composer-grid` clear of the strip and hides the
  // hamburger, so the only thing left to open and close there is the sliding panel - the close
  // button shows only while that panel is open and closes it, as in the player. Below it nothing
  // changes: the strip still starts hidden behind the hamburger, which is what a phone has room for.
  //
  // `inPreview` opts /theme's composer preview out. That is a small box inside a scrolling page
  // rather than the composer route, and it keeps its own hamburger - the same exclusion
  // `.canvas-wrapper-in-preview` and composerCanvasCssSize already make.
  const desktopLayout = createMediaQuery(COMPOSER_DESKTOP_MEDIA_QUERY);
  const isSidebarPinned = $derived(desktopLayout.matches && !inPreview);

  let isOpen = $state(false);
  /** The strip's own state, consulted only while the sidebar is NOT pinned. */
  let isStripVisible = $state(false);
  const isVisible = $derived(isSidebarPinned || isStripVisible);
  let selectedMenu = $state('Settings');
  let wrapperEl: HTMLDivElement | undefined = $state();

  /**
   * WHEN AN OUTSIDE CLICK MEANS "PUT THIS AWAY" - the one expression, read both by the clickOutside
   * action below and by whoever this component reports it to. Not two spellings of "the menu is
   * open": a consumer that guessed the condition from `isOpen` alone would disagree with the menu
   * about which clicks are dismissals, and the composer suppresses note edits on exactly those.
   */
  const dismissesOutsideClicks = $derived(isOpen && isVisible);

  //REPORTED FROM THE PREDICATE and not from the writes that move it: `isOpen`, `isStripVisible` and
  //the media query behind `isSidebarPinned` all feed it from different places (setVisible, the
  //sidebar's setOpen, the panel's own buttons), so notifying at each write is a list that the next
  //new write site silently drops off.
  $effect(() => {
    onPanelOpenChange?.(dismissesOutsideClicks);
  });

  /**
   * EVERY "hide the menu" PATH GOES THROUGH HERE - the close button, Escape, click-outside, and the
   * song/MIDI actions that dismiss the menu once they have done their work.
   *
   * While the sidebar is pinned there is no hiding the strip, so the request lands on the sliding
   * panel instead: that is the thing actually covering the composer, and it is what every one of
   * those call sites wanted gone.
   */
  function setVisible(visible: boolean) {
    if (!isSidebarPinned) {
      isStripVisible = visible;
      return;
    }
    if (!visible) isOpen = false;
  }

  $effect(() => {
    if (!wrapperEl) return;
    const action = clickOutside(wrapperEl, {
      active: dismissesOutsideClicks,
      ignoreFocusable: true,
      onOutside: () => {
        // On mobile this closes only the panel (isVisible), leaving the hamburger
        // sidebar open; on desktop it closes the whole sidebar (isOpen). With the sidebar
        // pinned the mobile branch lands on the panel too - see setVisible - which is what
        // keeps a UA-mobile tablet wide enough for the desktop layout from being left with an
        // open panel it just asked to dismiss.
        if (isMobile()) {
          setVisible(false);
        } else {
          isOpen = false;
        }
      },
    });
    return () => action.destroy?.();
  });

  onMount(() => {
    // Hardcoded key, not routed through createShortcutListener - unlike this codebase's other
    // shortcut registrations, this one is not user-rebindable. Heard only with nothing open over
    // the page: an open panel (or dropdown, dialog) takes Escape first and closes (closesOnBack),
    // so the strip hides on the press after that.
    KeyboardProvider.register(
      'Escape',
      () => {
        setVisible(false);
      },
      { id: 'composer_menu' }
    );
    return () => KeyboardProvider.unregisterById('composer_menu');
  });

  function toggleMenu(override?: boolean) {
    setVisible(override !== undefined ? override : !isVisible);
  }

  async function removeSong(name: string, id: string) {
    // Removed only as the person was asked about it: with sync running, not once it changed since.
    const removed = await songsStore.removeAsked(
      id,
      name,
      // A song shared by its link stops being shared once deleted (decision 0047).
      async () =>
        (await asyncConfirm(
          withLinkWarning(t('confirm:delete_song', { song_name: name }), [id])
        )) === true
    );
    if (removed) emit('composer.song.deleted');
  }

  async function createFolder() {
    const name = await asyncPrompt(t('question:enter_folder_name'), true, {
      placeholder: t('question:folder_name_placeholder'),
    });
    if (!name) return;
    folderStore.createFolder(name);
  }

  // One route for picked and dropped files alike (FileService.importFiles). A MIDI, audio or video
  // file that is not one of our own exports opens the importer with the file already in it - the
  // composer claims that route while mounted (ComposerImportRoute) - so the menu gets out of the way.
  async function importFile(files: FileElement<File>[]) {
    try {
      await fileService.importFiles(
        files.map((picked) => picked.file),
        {
          ...composerImporter,
          open: (file) => {
            toggleMenu(false);
            return openInComposerImporter(file);
          },
        }
      );
    } catch (e) {
      console.error(e);
      logger.error(t('logs:error_importing_file_generic'));
    }
  }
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

<!-- `composer-menu-sidebar` is what App.css's desktop block hangs the pinned sidebar off: it pins
     the strip open, hides the hamburger, and shows the close button below only while the panel is
     open. Dropped in preview, so
     /theme's composer keeps the hamburger it has always had - the class going missing IS the
     exclusion here, where the shared `.menu`/`.hamburger` class names leave nothing else to
     select on. -->
<MenuSidebar
  bind:wrapperEl
  class={inPreview ? '' : 'composer-menu-sidebar'}
  style={inPreview ? 'position:absolute' : ''}
  current={selectedMenu}
  setCurrent={(c) => (selectedMenu = c)}
  open={isOpen}
  setOpen={(o) => (isOpen = o)}
  visible={isVisible}
  {setVisible}
>
  {#snippet hamburger()}
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="hamburger" onclick={() => setVisible(!isVisible)}>
      {@render faBarsIcon()}
    </div>
  {/snippet}
  <!-- The rail's start slot (`.menu-pinned-start` in App.css) - everything below it is one group at
       the rail's other end. The desktop block hides this button unless the panel is open (then
       toggleMenu lands on the panel - see setVisible), like the player's close button; while it is
       hidden the group is all there is. A class rather than an {#if} on isSidebarPinned, so the
       server-rendered desktop page does not flash the button before hydration. -->
  <MenuButton
    onclick={() => toggleMenu()}
    class={['close-menu', 'menu-pinned-start', isOpen && 'close-menu-panel-open']}
    ariaLabel={t('menu:close_menu')}
  >
    <RailIcon glyph="close" />
  </MenuButton>
  <RailFullscreenButton />
  <MenuButton
    onclick={functions.updateThisSong}
    class={[data.hasChanges && 'not-saved', 'has-save-state']}
    ariaLabel={saveLabel}
    title={saveState === null || saveState.lines.length === 0
      ? undefined
      : saveState.lines.join('\n')}
  >
    <RailIcon glyph="save" />
    {#if saveState?.view}
      <SaveState view={saveState.view} />
    {/if}
  </MenuButton>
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
    ariaLabel="Open home menu"
    style="border:solid 0.1rem var(--secondary)"
  >
    <RailIcon glyph="home" />
  </MenuButton>

  {#snippet panel()}
    <MenuPanelWrapper surface="composer.menu" style={inPreview ? 'position:absolute' : ''}>
      <MenuPanel id="Songs">
        <!-- functions.loadSong/.downloadSong/.renameSong are read inline here, not
                     destructured into a top-level const: that would only capture $props()'s
                     initial functions reference and go stale on later updates. -->
        <SongMenu
          songs={songsStore.songs}
          exclude={excludedSongs}
          SongComponent={ComposerSongRow}
          selectable
          onCreateFolder={createFolder}
          componentProps={{
            folders: folderStore.folders,
            currentSongId: data.currentSongId,
            songLocked: data.songLocked,
            functions: {
              loadSong: functions.loadSong,
              removeSong,
              toggleMenu,
              downloadSong: functions.downloadSong,
              exportSongAudio: functions.exportSongAudio,
              renameSong: functions.renameSong,
            },
          }}
        >
          {#snippet actions()}
            <FilePicker onPick={importFile} as="file" multiple={true}>
              <AppButton>
                {#snippet icon()}
                  <IconUpload />
                {/snippet}
                {t('menu:import_song_sheet')}
              </AppButton>
            </FilePicker>
            <AppButton
              onclick={() => {
                functions.changeMidiVisibility(true);
                toggleMenu();
              }}
            >
              {t('composer:create_from_midi_or_audio')}
            </AppButton>
            <!-- The panel's main action, so the one primary (accent) button in it. -->
            <AppButton cssVar="accent" onclick={functions.createNewSong}>
              {#snippet icon()}
                <IconPlus />
              {/snippet}
              {t('composer:create_new_song')}
            </AppButton>
          {/snippet}
        </SongMenu>
        <!-- The panel's foot (App.css's `.songs-panel-foot`): how the panel works on the left, what
             to do with the open song on the right. -->
        <div class="songs-panel-foot">
          <HelpTooltip above>
            <ul>
              <li>{t('tutorials:composer.li_1')}</li>
              <li>{t('tutorials:composer.li_2')}</li>
              <li>{t('tutorials:composer.li_3')}</li>
              <li>{t('tutorials:composer.li_4')}</li>
              <li>{t('tutorials:composer.li_5')}</li>
              <li>{t('tutorials:composer.li_6')}</li>
            </ul>
          </HelpTooltip>
          <div class="songs-panel-foot-actions">
            <!-- Closing the panel is still worth doing (the format dialog would otherwise open over
                 an open menu), but not behind a timer any more: the old recorder waited 300 ms so
                 the panel had finished sliding away before it started capturing the performance,
                 and an offline render has nothing to be disturbed by. -->
            <AppButton
              onclick={() => {
                isOpen = false;
                functions.exportCurrentSongAudio();
              }}
            >
              {t('composer:export_audio')}
            </AppButton>
            {#if music.on}
              <PublishOpenSong id={data.currentSongId} />
            {/if}
          </div>
        </div>
      </MenuPanel>
      <MenuPanel id="Settings">
        <SettingsPane
          settings={data.settings}
          onUpdate={functions.handleSettingChange}
          changeVolume={functions.changeVolume}
          songLocked={data.songLocked}
          hiddenSettings={['proView', 'syncTabs']}
        />
        <ComposerViewSelector
          setting={data.settings.proView}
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
          <AppLink href="/theme" onclick={(e) => e.preventDefault()}>
            <AppButton onclick={() => functions.changePage('theme')} style="width:fit-content">
              {t('menu:change_app_theme')}
            </AppButton>
          </AppLink>
          <LanguageSelector align="start" />
        </div>
        <DonateButton />
      </MenuPanel>
    </MenuPanelWrapper>
  {/snippet}
</MenuSidebar>
