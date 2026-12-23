<script lang="ts">
  import SettingsRow from './SettingsRow.svelte';
  import AccountRow from '../music/AccountRow.svelte';
  import { music } from '$lib/music/switch.svelte';
  import { t } from '$i18n/binding.svelte';
  import { PITCHES } from '$core/sharedConfig';
  import type { Pitch } from '$lib/games/types';
  import type {
    SettingInstrumentSettingsUpdate,
    SettingUpdate,
    SettingUpdateKey,
    SettingVolumeUpdate,
    SettingsCategory,
    SettingsPropriety,
  } from '$core/types/SettingsPropriety';

  let {
    settings,
    changeVolume,
    changeInstrumentSettings,
    onUpdate,
    songLocked = false,
    hiddenSettings = [],
  }: {
    settings: Record<string, SettingsPropriety>;
    changeVolume?: (data: SettingVolumeUpdate) => void;
    /** A free-play keyboard's Variant pick (its own channel, like volume). */
    changeInstrumentSettings?: (data: SettingInstrumentSettingsUpdate) => void;
    onUpdate: (data: SettingUpdate) => void;
    /** Disable only settings serialized into the open song during a MIDI import session. */
    songLocked?: boolean;
    /**
     * Settings left out: rendered by a dedicated control elsewhere in the same panel, or doing
     * nothing in the page's current layout.
     */
    hiddenSettings?: readonly SettingUpdateKey[];
  } = $props();

  type Group = {
    category: SettingsCategory;
    settings: Record<string, SettingsPropriety>;
  };

  // A plain object, not a Map: this is a scratch structure, fully consumed
  // within one $derived.by pass, never held as persistent state - avoids
  // eslint's svelte/prefer-svelte-reactivity nudge toward SvelteMap.
  // Object.values() below preserves first-seen insertion order only
  // because SettingsCategory's members are non-numeric string literals -
  // integer-like keys would sort numerically first and break this.
  const groups = $derived.by(() => {
    const byCategory: Partial<Record<SettingsCategory, Group>> = {};
    for (const [key, setting] of Object.entries(settings)) {
      if (hiddenSettings.includes(key as SettingUpdateKey)) continue;
      byCategory[setting.category] ??= { category: setting.category, settings: {} };
      byCategory[setting.category]!.settings[key] = setting;
    }
    return Object.values(byCategory);
  });

  // The panel's own pitch setting, which the Note name type's previews are labelled at.
  const previewPitch = $derived.by((): Pitch => {
    const pitch = settings.pitch;
    const value = pitch?.type === 'select' ? pitch.value : undefined;
    return PITCHES.find((known) => known === value) ?? 'C';
  });
</script>

<!-- At the top of every Settings panel: the pages it is in have no room on their rail for the
     account button. The device-ID switch is not here: it lives on the privacy page alone. -->
<div class="settings-pane">
  {#if music.on}
    <AccountRow />
  {/if}
  {#each groups as group (group.category)}
    <div class="column">
      <h2 class="settings-group-title">
        {t(`settings:category.${group.category}`)}
      </h2>
      <div class="settings-group-card">
        {#each Object.entries(group.settings) as [key, setting] (key)}
          <fieldset class="settings-row-fieldset" disabled={songLocked && setting.songSetting}>
            <SettingsRow
              objKey={key as SettingUpdateKey}
              data={setting}
              {changeVolume}
              {changeInstrumentSettings}
              {previewPitch}
              update={onUpdate}
            />
          </fieldset>
        {/each}
      </div>
    </div>
  {/each}
</div>

<style>
  /* Each section: its title over one card holding its rows, with hairlines between the rows and
     none under the last. The card is a step brighter than the panel's paper (ThemeVars.svelte's
     PAPER'S TONES), so the rows read as one group without a band of colour each. */
  /* One block in the panel, so the panel's own gap between blocks does not open between the
     sections: they are spaced by their titles' margins. */
  .settings-pane {
    display: flex;
    flex-direction: column;
  }

  .settings-group-title {
    font-size: 1.3rem;
    line-height: 1.2;
    margin: 1rem 0 0.35rem;
  }

  .settings-group-card {
    border: 1px solid var(--menu-card-border);
    border-radius: 0.625rem;
    background-color: var(--menu-card);
    color: var(--menu-card-text);
  }

  .settings-row-fieldset {
    min-inline-size: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }

  .settings-row-fieldset + .settings-row-fieldset {
    border-top: 1px solid var(--menu-hairline);
  }

  .settings-row-fieldset:disabled {
    opacity: 0.55;
  }
</style>
