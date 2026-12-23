<script lang="ts">
  import RailIcon from '$cmp/menu/RailIcon.svelte';
  import RailFullscreenButton from '$lib/components/menu/RailFullscreenButton.svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { folderStore } from '$stores/FoldersStore.svelte';
  import { songsStore } from '$stores/SongsStore.svelte';
  import { globalConfigStore } from '$stores/GlobalConfigStore.svelte';
  import { clickOutside } from '$lib/utils/clickOutside';
  import type { RecordedSong } from '$core/Songs/RecordedSong';
  import type { SerializedSong, SongType } from '$core/Songs/Song.svelte';
  import type {
    VsrgSong,
    VsrgTrackModifier,
    VsrgTrackModifierPatch,
  } from '$core/Songs/VsrgSong.svelte';
  import type { VsrgComposerSettingsDataType } from '$core/BaseSettings';
  import type { SettingUpdate } from '$core/types/SettingsPropriety';
  import { t } from '$i18n/binding.svelte';
  import MenuSidebar from '$cmp/menu/MenuSidebar.svelte';
  import MenuButton from '$cmp/menu/MenuButton.svelte';
  import MenuItem from '$cmp/menu/MenuItem.svelte';
  import MenuPanel from '$cmp/menu/MenuPanel.svelte';
  import MenuPanelWrapper from '$cmp/menu/MenuPanelWrapper.svelte';
  import SongMenu from '$cmp/SongMenu.svelte';
  import VsrgComposerSongRow from './VsrgComposerSongRow.svelte';
  import VsrgComposerAudioSongRow from './VsrgComposerAudioSongRow.svelte';
  import TrackModifier from './TrackModifier.svelte';
  import VsrgComposerHelp from './VsrgComposerHelp.svelte';
  import SettingsPane from '$cmp/settings/SettingsPane.svelte';
  import Row from '$cmp/layout/Row.svelte';
  import AppButton from '$cmp/inputs/AppButton.svelte';
  import IconPlus from '~icons/fa6-solid/plus';
  import SongActionButton from '$cmp/inputs/SongActionButton.svelte';
  import HelpTooltip from '$cmp/utility/HelpTooltip.svelte';
  import Separator from '$cmp/Separator.svelte';
  import AppLink from '$cmp/AppLink.svelte';
  import IconWandMagicSparkles from '~icons/fa6-solid/wand-magic-sparkles';
  import type { VsrgSongKeys } from '$core/types';

  let {
    data,
    functions,
  }: {
    data: {
      settings: VsrgComposerSettingsDataType;
      hasChanges: boolean;
      audioSong: RecordedSong | null;
      trackModifiers: VsrgTrackModifier[];
      // the id of the song open in the vsrg composer (null while it is unsaved), so its row in
      // the song list can show it is the one being edited
      currentSongId: string | null;
      // the same idea for the background-song picker below: the LIBRARY id of the song playing
      // under the chart (null when there is none). Not `audioSong.id` - `audioSong` is the
      // flattening the page keeps for playback, and a composed background's carries no id.
      audioSongId: string | null;
      /** The open chart's key count, for the keys the Help panel lists. */
      keyCount: VsrgSongKeys;
    };
    functions: {
      setAudioSong: (song: SerializedSong | null) => void;
      handleSettingChange: (data: SettingUpdate) => void;
      onSave: () => void;
      onSongOpen: (song: VsrgSong) => void;
      onCreateSong: () => void;
      onTrackModifierChange: (
        index: number,
        patch: VsrgTrackModifierPatch,
        recalculate: boolean
      ) => void;
      // the generation dialog belongs to the PAGE, not to this menu: `.side-menu` is fixed and
      // transformed (so it is the containing block for anything fixed inside it) and a
      // `.menu-panel` is display:none unless selected, either of which would clip or destroy a
      // dialog rendered here.
      onOpenGenerate: () => void;
    };
  } = $props();

  const excludedSongsForSongsList: SongType[] = ['composed', 'recorded'];
  const excludedSongsForAudioPicker: SongType[] = ['vsrg'];

  let isOpen = $state(false);
  let isVisible = $state(false);
  let selectedMenu = $state('Settings');
  let wrapperEl: HTMLDivElement | undefined = $state();

  // QUIRK: no isMobile() branch here (unlike ComposerMenu.svelte's click-outside callback) - a
  // real difference from old, not an inconsistency to unify.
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

{#snippet faTimesIconBare()}
  <svg
    stroke="currentColor"
    fill="currentColor"
    stroke-width="0"
    viewBox="0 0 352 512"
    height="1em"
    width="1em"
    xmlns="http://www.w3.org/2000/svg"
    ><path
      d="M242.72 256l100.07-100.07c12.28-12.28 12.28-32.19 0-44.48l-22.24-22.24c-12.28-12.28-32.19-12.28-44.48 0L176 189.28 75.93 89.21c-12.28-12.28-32.19-12.28-44.48 0L9.21 111.45c-12.28 12.28-12.28 32.19 0 44.48L109.28 256 9.21 356.07c-12.28 12.28-12.28 32.19 0 44.48l22.24 22.24c12.28 12.28 32.2 12.28 44.48 0L176 322.72l100.07 100.07c12.28 12.28 32.2 12.28 44.48 0l22.24-22.24c12.28-12.28 12.28-32.19 0-44.48L242.72 256z"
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
  setVisible={(v) => (isVisible = v)}
>
  {#snippet hamburger()}
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="hamburger vsrg-hamburger" onclick={() => (isVisible = !isVisible)}>
      {@render faBarsIcon()}
    </div>
  {/snippet}
  <!-- The rail's start slot (`.menu-pinned-start` in App.css) - everything below it is one group at
       the rail's other end, with the home button last. -->
  <MenuButton
    onclick={() => (isVisible = !isVisible)}
    class="close-menu menu-pinned-start"
    ariaLabel="Close menu"
  >
    <RailIcon glyph="close" />
  </MenuButton>
  <RailFullscreenButton />
  <MenuButton
    onclick={functions.onSave}
    class={data.hasChanges ? 'not-saved' : ''}
    ariaLabel={t('common:save')}
  >
    <RailIcon glyph="save" />
  </MenuButton>
  <MenuItem id="Help" ariaLabel={t('menu:help')}>
    <RailIcon glyph="help" />
  </MenuItem>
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
    <MenuPanelWrapper surface="vsrg-composer.menu">
      <MenuPanel id="Help">
        <VsrgComposerHelp keyCount={data.keyCount} />
      </MenuPanel>
      <MenuPanel id="Songs">
        <SongMenu
          songs={songsStore.songs}
          exclude={excludedSongsForSongsList}
          SongComponent={VsrgComposerSongRow}
          selectable
          componentProps={{
            folders: folderStore.folders,
            currentSongId: data.currentSongId,
            functions: {
              onClick: functions.onSongOpen,
              toggleMenu: (v) => (isVisible = v),
            },
          }}
        >
          {#snippet actions()}
            <!-- The panel's main action, so its primary (accent) button. -->
            <AppButton cssVar="accent" onclick={functions.onCreateSong}>
              {#snippet icon()}
                <IconPlus />
              {/snippet}
              {t('common:create_song')}
            </AppButton>
          {/snippet}
        </SongMenu>
      </MenuPanel>
      <MenuPanel id="Settings">
        <SettingsPane settings={data.settings} onUpdate={functions.handleSettingChange} />
        <div class="column vsrg-select-song-wrapper">
          <Row align="center">
            <h2 class="settings-group-title row-centered">
              {t('vsrg_composer:background_song')}
            </h2>
            <HelpTooltip
              buttonStyle="width:1.2rem;height:1.2rem;margin-left:0.5rem"
              position="middle"
            >
              {t('vsrg_composer:background_song_info')}
            </HelpTooltip>
          </Row>

          {#if data.audioSong === null}
            <span>
              {t('vsrg_composer:no_background_song_selected')}
            </span>
          {:else}
            <div class="column vsrg-composer-selected-song">
              <div
                class="row"
                style="border-bottom:2px solid var(--secondary);padding-bottom:0.4rem;margin-bottom:0.4rem"
              >
                <span class="song-name" style="cursor:default">
                  {data.audioSong.name}
                </span>
                <SongActionButton
                  onclick={() => functions.setAudioSong(null)}
                  ariaLabel={t('vsrg_composer:remove_background_song')}
                  tooltip={t('vsrg_composer:remove_background_song')}
                  style="background-color:var(--red-bg);margin:0"
                >
                  {@render faTimesIconBare()}
                </SongActionButton>
              </div>
              <Row justify="between" align="center">
                <span>
                  {t('common:pitch')}
                </span>
                <span>
                  {data.audioSong.pitch}
                </span>
              </Row>
              <Row justify="between" align="center">
                <span>
                  {t('common:bpm')}
                </span>
                <span>
                  {data.audioSong.bpm}
                </span>
              </Row>
              <span style="margin-top:0.4rem">
                {t('vsrg_composer:instrument_modifiers')}
              </span>
              <!-- QUIRK: the visible param below is consumed directly as the new
                                 hidden value (hidden: visible, not !visible) - confusing but
                                 correct, since TrackModifier already passes !data.hidden. Any
                                 rename here needs care not to flip the boolean. -->
              {#each data.trackModifiers as trackModifier, i (i)}
                <TrackModifier
                  data={trackModifier}
                  onChange={(patch) => functions.onTrackModifierChange(i, patch, false)}
                  onVisibilityChange={(visible) => {
                    functions.onTrackModifierChange(i, { hidden: visible }, true);
                  }}
                />
              {/each}
            </div>
          {/if}
          <!-- Outside the {#if} above so it renders DISABLED without a background song rather
               than vanishing: the button is what says generation exists at all. Closing the
               sidebar is not cosmetic - clickOutside is mounted with ignoreFocusable, so a click
               on a button inside the page-level dialog never counts as an outside click. -->
          <Row justify="end" style="margin-top:0.4rem">
            <AppButton
              disabled={data.audioSong === null}
              onclick={() => {
                functions.onOpenGenerate();
                isVisible = false;
              }}
            >
              {#snippet icon()}
                <IconWandMagicSparkles />
              {/snippet}
              {t('vsrg_composer:generate.open')}
            </AppButton>
          </Row>
          <SongMenu
            songs={songsStore.songs}
            exclude={excludedSongsForAudioPicker}
            style="margin-top:0.6rem"
            SongComponent={VsrgComposerAudioSongRow}
            places={false}
            componentProps={{
              currentSongId: data.audioSongId,
              onClick: functions.setAudioSong,
            }}
          />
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
  /* Intentionally duplicated in SettingsPane.svelte too: Svelte's scoped CSS doesn't share
       classes across files, so each consumer keeps its own copy rather than depending on
       another file's <style> block. */
  .settings-group-title {
    font-size: 1.3rem;
    margin: 0.5rem 0;
  }

  .vsrg-select-song-wrapper {
    margin-top: 0.5rem;
    border: dotted 4px var(--accent);
    padding: 0 0.4rem 0.5rem;
    border-radius: 0.4rem;
  }

  .vsrg-composer-selected-song {
    gap: 0.4rem;
    padding: 0.6rem;
    border-radius: 0.4rem;
    margin-top: 0.4rem;
    background-color: var(--primary);
    color: var(--primary-text);
  }

  /* Shrinks this page's own hamburger below the shared `.hamburger` size (App.css) on phones. It
     only ever had this phone-sized override, never a base rule. */
  @media only screen and (max-width: 1000px) {
    .vsrg-hamburger {
      width: 2.2rem;
      height: 2.2rem;
    }
  }
</style>
