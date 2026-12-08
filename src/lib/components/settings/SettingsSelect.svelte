<script lang="ts">
  import type { Snippet } from 'svelte';
  import type {
    SettingUpdate,
    SettingUpdateKey,
    SettingsSelect,
  } from '$core/types/SettingsPropriety';

  // Named `SettingsSelect` to avoid colliding with the generic
  // `inputs/Select.svelte` sibling component.
  //
  // No separate `type` prop: `data.options[0]`'s typeof (below) tells this
  // whether to read the changed value back as a number, since `data` already carries it. Number(),
  // not parseInt: a speed's options are fractions (1.5), and parseInt would read 1.
  //
  // The look, chevron included, is App.css's `.app-select`, like every other select's.
  let {
    value,
    onChange,
    data,
    objectKey,
    children,
  }: {
    value: string | number;
    data: SettingsSelect;
    objectKey: SettingUpdateKey;
    children: Snippet;
    onChange: (data: SettingUpdate) => void;
  } = $props();

  function handleChange(e: Event & { currentTarget: EventTarget & HTMLSelectElement }) {
    onChange({
      key: objectKey,
      data: {
        ...data,
        value:
          typeof data.options[0] === 'number'
            ? Number(e.currentTarget.value)
            : e.currentTarget.value,
      },
    });
    e.currentTarget.blur();
  }
</script>

<select {value} onchange={handleChange} class="app-select">
  {@render children()}
</select>
