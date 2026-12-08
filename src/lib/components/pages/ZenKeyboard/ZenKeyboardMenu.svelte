<script lang="ts">
  import RailIcon from '$cmp/menu/RailIcon.svelte';
  import { game } from '$game';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { PITCHES } from '$core/sharedConfig';
  import { clickOutside } from '$lib/utils/clickOutside';
  import { language, t, tInstrument } from '$i18n/binding.svelte';
  import { sortedInstruments } from '$cmp/inputs/instrumentOrder';
  import MenuSidebar from '$cmp/menu/MenuSidebar.svelte';
  import MenuButton from '$cmp/menu/MenuButton.svelte';
  import MenuItem from '$cmp/menu/MenuItem.svelte';
  import MenuPanel from '$cmp/menu/MenuPanel.svelte';
  import MenuPanelWrapper from '$cmp/menu/MenuPanelWrapper.svelte';
  import SettingsPane from '$cmp/settings/SettingsPane.svelte';
  import IconButton from '$cmp/inputs/IconButton.svelte';
  import FloatingSelection from '$cmp/utility/FloatingSelection.svelte';
  import type { ZenKeyboardSettingsDataType } from '$core/BaseSettings';
  import type {
    SettingInstrumentSettingsUpdate,
    SettingUpdate,
    SettingVolumeUpdate,
  } from '$core/types/SettingsPropriety';

  let {
    settings,
    isMetronomePlaying,
    handleSettingChange,
    onVolumeChange,
    onInstrumentSettingsChange,
    setIsMetronomePlaying,
  }: {
    settings: ZenKeyboardSettingsDataType;
    isMetronomePlaying: boolean;
    handleSettingChange: (setting: SettingUpdate) => void;
    onVolumeChange: (data: SettingVolumeUpdate) => void;
    onInstrumentSettingsChange: (update: SettingInstrumentSettingsUpdate) => void;
    setIsMetronomePlaying: (val: boolean) => void;
  } = $props();

  const pitchesLabels = PITCHES.map((p) => ({ value: p, label: p }));

  let selectedPage = $state('Settings');
  let isOpen = $state(true);
  let isVisible = $state(false);
  let wrapperEl: HTMLDivElement | undefined = $state();

  // The same order as every other instrument menu (instrumentOrder.ts): alphabetical by the
  // localized name, re-sorted when the language changes.
  const instrumentLabels = $derived(
    sortedInstruments(game.instruments.list, language(), tInstrument).map((i) => ({
      // keyed by the instrument, never the label: two instruments may share one translation
      key: i,
      value: i,
      label: tInstrument(i),
    }))
  );

  $effect(() => {
    if (!wrapperEl) return;
    const action = clickOutside(wrapperEl, {
      active: selectedPage !== '',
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

{#snippet giMetronomeIcon()}
  <svg
    stroke="currentColor"
    fill="currentColor"
    stroke-width="0"
    viewBox="0 0 512 512"
    height="18"
    width="18"
    xmlns="http://www.w3.org/2000/svg"
    ><path
      d="M256 81c-7.7 0-15.5.33-23 .95V119h46V81.95c-7.5-.62-15.3-.95-23-.95zm-41 3.07c-4.8.76-9.5 1.65-13.9 2.69-14.7 3.46-26.3 8.71-32.8 14.04l-22.4 140.3L215 341V137h-23v-18h23V84.07zm82 0V119h23v18h-23v238.4c30.6 2.8 54.5 19.5 73.7 40.5 11 12.2 20.6 25.8 29.6 39.4l-56.6-354.5c-6.5-5.33-18.1-10.58-32.8-14.04-4.4-1.04-9.1-1.93-13.9-2.69zM39.34 90.79L24.66 101.2l20.89 29.6 15.14-9.9-21.35-30.11zm54.81 29.71l-56.04 36.7L82.56 183l17.54-11.5-5.95-51zM233 137v46h46v-46h-46zm-124.8 50.8l-15.3 10 48.9 69.2-30.1 188.3c9-13.6 18.6-27.2 29.6-39.4 19.2-21 43.1-37.7 73.7-40.5v-2.8l-73.2-105.7 4.1-26-37.7-53.1zM233 201v46h46v-46h-46zm0 64v46h46v-46h-46zm0 64v38l5.5 8H279v-46h-46zm206 23v23h-33.2l2.9 18H439v23h18v-64h-18zm-215 41c-29 0-50.3 14.1-69.3 35.1-15.5 17-28.9 38.4-42.1 58.9h286.8c-13.2-20.5-26.6-41.9-42.1-58.9-19-21-40.3-35.1-69.3-35.1h-37l12.4 17.9-14.8 10.2-19.5-28.1H224z"
    /></svg
  >
{/snippet}

{#snippet ioMdMusicalNoteIcon()}
  <svg
    stroke="currentColor"
    fill="currentColor"
    stroke-width="0"
    viewBox="0 0 512 512"
    height="18"
    width="18"
    xmlns="http://www.w3.org/2000/svg"
    ><path
      d="M256 64v225.1c-12.6-7.3-27.1-11.7-42.7-11.7-47.1 0-85.3 38.2-85.3 85.3s38.2 85.3 85.3 85.3 85.3-38.2 85.3-85.3V149.3H384V64H256z"
    /></svg
  >
{/snippet}

{#snippet mdPianoIcon()}
  <svg
    stroke="currentColor"
    fill="currentColor"
    stroke-width="0"
    viewBox="0 0 24 24"
    height="18"
    width="18"
    xmlns="http://www.w3.org/2000/svg"
    ><path fill="none" d="M0 0h24v24H0z" /><path
      d="M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-5 11.5h.25V19h-4.5v-4.5H10c.55 0 1-.45 1-1V5h2v8.5c0 .55.45 1 1 1zM5 5h2v8.5c0 .55.45 1 1 1h.25V19H5V5zm14 14h-3.25v-4.5H16c.55 0 1-.45 1-1V5h2v14z"
    /></svg
  >
{/snippet}

<IconButton
  toggled={isMetronomePlaying}
  onclick={() => setIsMetronomePlaying(!isMetronomePlaying)}
  class="metronome-button"
  style="position:absolute;top:0.5rem;right:5.1rem;border-radius:1rem;border:solid 0.1rem var(--secondary)"
  ariaLabel={t('settings:toggle_metronome')}
>
  {@render giMetronomeIcon()}
</IconButton>
<div style="position:absolute;top:0.5rem;right:2.8rem">
  <FloatingSelection
    surface="zen-keyboard.pitch"
    value={settings.pitch.value}
    items={pitchesLabels}
    Icon={ioMdMusicalNoteIcon}
    label={t('common:pitch')}
    onChange={(pitch) =>
      handleSettingChange({
        key: 'pitch',
        data: { ...settings.pitch, value: pitch },
      })}
  />
</div>
<div style="position:absolute;top:0.5rem;right:0.5rem">
  <FloatingSelection
    surface="zen-keyboard.instrument"
    value={settings.instrument.value}
    items={instrumentLabels}
    Icon={mdPianoIcon}
    label={t('common:instrument')}
    onChange={(instrument) =>
      handleSettingChange({
        key: 'instrument',
        data: { ...settings.instrument, value: instrument },
      })}
  />
</div>
<MenuSidebar
  bind:wrapperEl
  current={selectedPage}
  setCurrent={(c) => (selectedPage = c)}
  open={isOpen}
  setOpen={(o) => (isOpen = o)}
  visible={isVisible}
  setVisible={(v) => (isVisible = v)}
>
  {#snippet hamburger()}
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="hamburger-top" onclick={() => (isVisible = !isVisible)}>
      {@render faBarsIcon()}
    </div>
  {/snippet}
  <!-- The rail's start slot (`.menu-pinned-start` in App.css) - everything below it is one group at
       the rail's other end, with the home button last. -->
  <MenuButton
    ariaLabel={t('menu:toggle_menu')}
    class="menu-pinned-start"
    onclick={() => (isVisible = !isVisible)}
  >
    <RailIcon glyph="close" />
  </MenuButton>
  <MenuItem id="Settings" ariaLabel={t('menu:open_settings_menu')}>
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
    <MenuPanelWrapper surface="zen-keyboard.menu">
      <MenuPanel id="Settings">
        <SettingsPane
          {settings}
          onUpdate={handleSettingChange}
          changeVolume={onVolumeChange}
          changeInstrumentSettings={onInstrumentSettingsChange}
        />
      </MenuPanel>
    </MenuPanelWrapper>
  {/snippet}
</MenuSidebar>
