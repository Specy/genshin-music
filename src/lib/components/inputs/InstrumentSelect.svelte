<script module lang="ts">
  import type { Component } from 'svelte';
  import IconPiano from '~icons/material-symbols/piano';
  import { game } from '$game';
  import { inkScale, type Ink } from '$cmp/utility/inkFit';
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

  // `material-symbols:piano` spans 3..21 on a 24x24 viewBox (18/24 = 0.75 on both sides).
  const FALLBACK_ICON: { icon: Component; ink: Ink } = { icon: IconPiano, ink: [0.75, 0.75] };

  /**
   * INK SIZING (inkFit.ts): every instrument icon's ink takes the area of a `side` square and
   * stays within `longest` on its long side, so narrow flutes, wide harmonicas, square pianos,
   * and the Material Symbols piano fallback all read as one size beside each other.
   *
   * - `list` (dropdown rows & closed select): fits cleanly inside `.app-select-icon`'s 1.15rem
   *   width and the 1.75rem row height without pushing any row taller.
   * - `round` (Zen Keyboard's 2rem circle): balanced beside the 18px metronome button.
   * - `square` (the Player's top-left 2rem square): as large as the Player's other icons.
   * - `mark` (the Composer's layer rows): the 1rem line of marks along a row's top.
   * - `behind` (the Composer's layer rows): large and dimmed behind the name, clear of a 3rem
   *   row's top and bottom edges.
   */
  const INK_SLOTS = {
    list: { side: 0.875, longest: 1.075 },
    round: { side: 0.925, longest: 1.125 },
    square: { side: 1.1, longest: 1.35 },
    mark: { side: 0.8, longest: 1 },
    behind: { side: 1.85, longest: 2.3 },
  };

  function iconEntry(name: string): { icon: Component; ink: Ink } {
    return game.instruments.icons[name] ?? FALLBACK_ICON;
  }

  /** The instrument's own icon from its data folder, or the shared piano fallback. */
  export function instrumentIcon(name: string): Component {
    return iconEntry(name).icon;
  }

  /** Inline size style sizing the instrument's icon by its measured ink (`inkFit.ts`). */
  export function instrumentIconStyle(name: string, slot: keyof typeof INK_SLOTS = 'list'): string {
    const { side, longest } = INK_SLOTS[slot];
    const height = side * inkScale(iconEntry(name).ink, longest / side);
    return `height:${height.toFixed(3)}rem;width:auto`;
  }
</script>

<script lang="ts">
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
    glyphStyle,
    variant,
    listMaxHeight,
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
    /** Inline size style for `glyph`, where icons are sized by their ink (`inkFit.ts`). */
    glyphStyle?: string;
    /** `round` / `square`: an icon button's circle or square (AppSelect's variants of those
     *  names), sized by their own CSS. */
    variant?: 'round' | 'square';
    /** The tallest its list may be (AppSelect's `listMaxHeight`). */
    listMaxHeight?: string;
    style?: string;
    class?: ClassValue;
    disabled?: boolean;
  } = $props();

  // The shared menu order (instrumentOrder.ts): alphabetical by what the user reads, so both
  // the collator and the labels come from the active language. `language()` (not raw
  // `i18n.language`) reads the i18n binding's reactive tick, so switching language re-sorts.
  const sortedGroups = $derived(sortInstrumentGroups(groupEntries, language(), tInstrument));

  const toOption = (name: InstrumentName) => ({
    value: name,
    label: tInstrument(name),
    icon: instrumentIcon(name),
    iconStyle: instrumentIconStyle(name, 'list'),
  });

  // One group is a plain list; several are headed groups, one per name prefix.
  const options = $derived<AppSelectItem<InstrumentName>[]>(
    sortedGroups.length === 1
      ? sortedGroups[0][1].map(toOption)
      : sortedGroups.map(([prefix, names]) => ({
          group: capitalize(prefix),
          options: names.map(toOption),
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
  {glyphStyle}
  {variant}
  {listMaxHeight}
  {disabled}
  style={variant !== undefined ? style : `width:100%;${style}`}
  class={cls}
/>
