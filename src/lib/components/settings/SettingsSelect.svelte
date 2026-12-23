<script lang="ts">
  import type { ClassValue } from 'svelte/elements';
  import type {
    SettingUpdate,
    SettingUpdateKey,
    SettingsSelect,
  } from '$core/types/SettingsPropriety';
  import AppSelect, { type AppSelectOption } from '../inputs/AppSelect.svelte';

  // Named `SettingsSelect` after the setting type it draws. Its options come from the row (their
  // words, a suffix, a preview); a pick hands back the option's own value, a number where the
  // options are numbers (a speed's 1.5), so nothing is read back out of text.
  let {
    value,
    onChange,
    data,
    objectKey,
    options,
    labelledby,
    previewInTrigger = false,
    layout = 'list',
    class: cls = '',
  }: {
    value: string | number;
    data: SettingsSelect;
    objectKey: SettingUpdateKey;
    options: readonly AppSelectOption<string | number>[];
    onChange: (data: SettingUpdate) => void;
    labelledby?: string;
    previewInTrigger?: boolean;
    /** `grid` for the pitch settings: the twelve pitches as keys, as PitchSelect draws them. */
    layout?: 'list' | 'grid';
    class?: ClassValue;
  } = $props();
</script>

<AppSelect
  {value}
  {options}
  {labelledby}
  {previewInTrigger}
  {layout}
  columns={4}
  class={cls}
  surface="settings.select"
  onChange={(picked) => onChange({ key: objectKey, data: { ...data, value: picked } })}
/>
