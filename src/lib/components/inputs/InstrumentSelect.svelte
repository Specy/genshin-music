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
  import type { Component } from 'svelte';
  import type { ClassValue } from 'svelte/elements';
  import { capitalize } from '$core/utils/Utilities';
  import { language, tInstrument } from '$i18n/binding.svelte';
  import type { InstrumentName } from '$core/types';
  import type { SurfaceName } from '$cmp/shell/closesOnBack.svelte';
  import AppSelect, { type AppSelectItem } from './AppSelect.svelte';

  let {
    selected,
    onChange,
    surface,
    label,
    labelledby,
    glyph,
    variant,
    style = '',
    class: cls = '',
    disabled = false,
  }: {
    selected: InstrumentName;
    onChange: (instrument: InstrumentName) => void;
    surface: SurfaceName;
    label?: string;
    labelledby?: string;
    /** An icon before the instrument, where nothing beside the select says what it picks. */
    glyph?: Component;
    /** `round`: an icon button's circle (AppSelect's round variant), sized by its own CSS. */
    variant?: 'round';
    style?: string;
    class?: ClassValue;
    disabled?: boolean;
  } = $props();

  // The shared menu order (instrumentOrder.ts): alphabetical by what the user reads, so both
  // the collator and the labels come from the active language. `language()` (not raw
  // `i18n.language`) reads the i18n binding's reactive tick, so switching language re-sorts.
  const sortedGroups = $derived(sortInstrumentGroups(groupEntries, language(), tInstrument));

  // One group is a plain list; several are headed groups, one per name prefix.
  const options = $derived<AppSelectItem<InstrumentName>[]>(
    sortedGroups.length === 1
      ? sortedGroups[0][1].map((name) => ({ value: name, label: tInstrument(name) }))
      : sortedGroups.map(([prefix, names]) => ({
          group: capitalize(prefix),
          options: names.map((name) => ({ value: name, label: tInstrument(name) })),
        }))
  );
</script>

<AppSelect
  value={selected}
  {options}
  {onChange}
  {surface}
  {label}
  {labelledby}
  {glyph}
  {variant}
  {disabled}
  style={variant === 'round' ? style : `width:100%;${style}`}
  class={cls}
/>
