<script module lang="ts">
  import { game } from '$game';
  import { groupInstruments, sortInstrumentGroups } from './instrumentOrder';

  // Read from `game.instruments.list` directly (not `$core/legacyConfig`'s
  // `INSTRUMENTS` re-export, reserved for CORE files) per the two-tier rule.
  //
  // Only group *membership* is frozen in `<script module>` (computed once at
  // module load, shared across every instance): `$game` is a build-time-static
  // import, so which instrument lands in which prefix group never changes.
  // The display *order* deliberately does NOT live here - options show
  // `tInstrument(name)`, which is localized, so the alphabetical order differs
  // per language and is re-derived per instance below.
  const groupEntries = groupInstruments(game.instruments.list);
</script>

<script lang="ts">
  import type { ClassValue } from 'svelte/elements';
  import { capitalize } from '$core/utils/Utilities';
  import { language, tInstrument } from '$i18n/binding.svelte';
  import type { InstrumentName } from '$core/types';

  let {
    selected,
    onChange,
    style = '',
    class: cls = '',
    disabled = false,
  }: {
    selected: InstrumentName;
    onChange: (instrument: InstrumentName) => void;
    style?: string;
    class?: ClassValue;
    disabled?: boolean;
  } = $props();

  function handleChange(e: Event & { currentTarget: EventTarget & HTMLSelectElement }) {
    onChange(e.currentTarget.value);
    e.currentTarget.blur();
  }

  // The shared menu order (instrumentOrder.ts): alphabetical by what the user reads, so both
  // the collator and the labels come from the active language. `language()` (not raw
  // `i18n.language`) reads the i18n binding's reactive tick, so switching language re-sorts.
  const sortedGroups = $derived(sortInstrumentGroups(groupEntries, language(), tInstrument));

  // The look, the theme-coloured chevron included, is App.css's `.app-select`.
</script>

<select
  class={['app-select', cls]}
  style="width:100%;{style}"
  onchange={handleChange}
  value={selected}
  {disabled}
>
  {#if sortedGroups.length === 1}
    {#each sortedGroups[0][1] as ins (ins)}
      <option value={ins}>{tInstrument(ins)}</option>
    {/each}
  {:else}
    {#each sortedGroups as [prefix, ins] (prefix)}
      <optgroup label={capitalize(prefix)}>
        {#each ins as instrumentName (instrumentName)}
          <option value={instrumentName}>{tInstrument(instrumentName)}</option>
        {/each}
      </optgroup>
    {/each}
  {/if}
</select>

<style>
  /* This file's options render in its own template, so plain scoped CSS reaches them. */
  .app-select option:checked {
    color: var(--accent);
  }
</style>
