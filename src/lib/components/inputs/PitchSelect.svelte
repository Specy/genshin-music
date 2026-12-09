<script lang="ts">
  import type { ClassValue } from 'svelte/elements';
  import { PITCHES } from '$core/sharedConfig';
  import type { Pitch } from '$lib/games/types';
  import type { SurfaceName } from '$cmp/shell/closesOnBack.svelte';
  import AppSelect, { type AppSelectOption } from './AppSelect.svelte';

  // The twelve pitches as keys in a grid no wider than the select (AppSelect's grid layout). Where
  // a layer may take the song's pitch instead, that choice (the value '') is a row above them,
  // named by `unsetLabel`. PITCHES is shared music theory ($core/sharedConfig), not game data.
  let {
    selected,
    onChange,
    surface,
    unsetLabel,
    label,
    labelledby,
    variant,
    style = '',
    class: cls = '',
    disabled = false,
  }: {
    /** A pitch, or '' for the song's own where `unsetLabel` offers it. */
    selected: Pitch | '';
    onChange: (pitch: Pitch) => void;
    surface: SurfaceName;
    unsetLabel?: string;
    label?: string;
    /** `round`: an icon button's circle (AppSelect's round variant), sized by its own CSS. */
    variant?: 'round';
    labelledby?: string;
    style?: string;
    class?: ClassValue;
    disabled?: boolean;
  } = $props();

  const options = $derived<AppSelectOption<Pitch | ''>[]>([
    ...(unsetLabel === undefined ? [] : [{ value: '' as const, label: unsetLabel, wide: true }]),
    ...PITCHES.map((pitch) => ({ value: pitch, label: pitch })),
  ]);
</script>

<!-- '' passes through as it always did: the layer's "use the song's pitch". -->
<AppSelect
  value={selected}
  {options}
  onChange={(pitch) => onChange(pitch as Pitch)}
  {surface}
  {label}
  {labelledby}
  {variant}
  {disabled}
  layout="grid"
  columns={4}
  style={variant === 'round' ? style : `width:100%;${style}`}
  class={cls}
/>
