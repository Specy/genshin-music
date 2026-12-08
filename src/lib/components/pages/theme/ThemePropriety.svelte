<script lang="ts">
  import LibColorPicker from 'svelte-awesome-color-picker';
  import { fade } from 'svelte/transition';
  import { untrack } from 'svelte';
  import Color from 'color';
  import { game } from '$game';
  import { ThemeProvider as theme, type ThemeKeys } from '$core/theme/ThemeProvider.svelte';
  import AppButton from '$cmp/inputs/AppButton.svelte';
  import { t } from '$i18n/binding.svelte';
  import { closesOnBack } from '$cmp/shell/closesOnBack.svelte';
  import IconRotateLeft from '~icons/fa6-solid/rotate-left';
  import IconCheck from '~icons/fa6-solid/check';
  import IconXmark from '~icons/fa6-solid/xmark';

  let {
    name,
    value,
    onChange,
    onPreview,
    isModified,
    setSelectedProp,
    isSelected,
    handlePropReset,
    canReset,
  }: {
    name: ThemeKeys;
    value: string;
    isSelected: boolean;
    isModified: boolean;
    canReset: boolean;
    setSelectedProp: (name: ThemeKeys | '') => void;
    /** Commits the picked colour; `original` is the colour the picker opened on. */
    onChange: (name: ThemeKeys, value: string, original: string) => void;
    /** Puts a colour on the theme for a look, unsaved: while picking, and back on a cancel. */
    onPreview: (name: ThemeKeys, value: string) => void;
    handlePropReset: (name: ThemeKeys) => void;
  } = $props();

  let color = $derived(Color(value));

  /**
   * THE LIVE LOOK: every colour picked goes on the theme as it is picked (onPreview, unsaved), so
   * the whole app - the preview below included - shows it. `original` is the colour the picker
   * opened on: whatever closes the picker without confirming (cancel, Back, another colour opened,
   * the panel folded) puts it back, which is why this is an effect on `isSelected` and not the
   * cancel button's job alone.
   */
  let original: string | null = null;

  $effect(() => {
    const selected = isSelected;
    untrack(() => {
      if (selected) {
        original ??= value;
      } else if (original !== null) {
        const back = original;
        original = null;
        onPreview(name, back);
      }
    });
  });

  function handleChange(hex: string) {
    color = Color(hex);
    onPreview(name, color.alpha() === 1 ? color.hex() : color.hexa());
  }

  function sendEvent() {
    const parsed = color.alpha() === 1 ? color.hex() : color.hexa();
    const from = original ?? value;
    // Confirmed: nothing to put back when the picker closes.
    original = null;
    onChange(name, parsed, from);
    setSelectedProp('');
  }

  // Closing is enough: the effect above puts the opening colour back.
  function cancel() {
    setSelectedProp('');
  }

  // Back closes the colour picker the person opened, as its cancel button does.
  closesOnBack(
    'theme.color-picker',
    () => isSelected,
    () => cancel()
  );

  // Wider than inputs/ColorPicker.svelte's own HEX_DIGITS (which deliberately excludes the
  // 8-digit form) - this picker handles alpha, so 8-digit (RRGGBBAA) hex must be accepted here.
  const HEX_DIGITS = /^[0-9a-fA-F]{3}$|^[0-9a-fA-F]{6}$|^[0-9a-fA-F]{8}$/;

  function handleHexInput(e: Event & { currentTarget: EventTarget & HTMLInputElement }) {
    const digits = e.currentTarget.value;
    if (HEX_DIGITS.test(digits)) handleChange('#' + digits);
  }

  /**
   * THE PICKER'S PLACE: centred under its swatch, and pushed sideways only as far as it takes to
   * stay inside the panel and the window - a tile in the grid's last column would otherwise hang it
   * past the panel's edge. The caret on its top edge moves back by the same amount, so it still
   * points at the swatch.
   */
  let anchor = $state<HTMLSpanElement>();
  let picker = $state<HTMLDivElement>();
  let pickerShift = $state(0);
  const PICKER_MARGIN = 8;

  function placePicker() {
    if (!anchor || !picker) return;
    const a = anchor.getBoundingClientRect();
    const panel = anchor.closest('.panel-card')?.getBoundingClientRect();
    const minLeft = Math.max(PICKER_MARGIN, (panel?.left ?? 0) + PICKER_MARGIN);
    const maxRight = Math.min(
      window.innerWidth - PICKER_MARGIN,
      (panel?.right ?? window.innerWidth) - PICKER_MARGIN
    );
    const width = picker.offsetWidth;
    const left = a.left + a.width / 2 - width / 2;
    if (width >= maxRight - minLeft) pickerShift = minLeft - left;
    else if (left < minLeft) pickerShift = minLeft - left;
    else if (left + width > maxRight) pickerShift = maxRight - (left + width);
    else pickerShift = 0;
  }

  $effect(() => {
    if (picker) placePicker();
  });

  const textColor = $derived(
    color.isDark() ? game.themes.baseConfig.text.light : game.themes.baseConfig.text.dark
  );
</script>

<!-- While its picker is open the whole tile takes the colour being picked (and the text that reads
     on it), as the theme does; the picker opens BELOW the swatch. -->
<div
  class={['theme-row', { 'theme-row-selected': isSelected }]}
  style={isSelected ? `background-color:${color.toString()};color:${textColor}` : undefined}
>
  <div class="theme-row-label">
    {t(`theme:colors.${name}`)}
  </div>
  <div class="color-input-wrapper">
    {#if canReset && isModified}
      <AppButton
        onclick={() => handlePropReset(name)}
        toggled={isModified}
        class="theme-reset"
        ariaLabel={t('common:reset')}
        tooltip={t('common:reset')}
      >
        <IconRotateLeft aria-hidden="true" />
      </AppButton>
    {/if}
    <span class="color-swatch-anchor" bind:this={anchor}>
      <button
        class="color-preview"
        aria-expanded={isSelected}
        aria-label={t(`theme:colors.${name}`)}
        onclick={() => (isSelected ? cancel() : setSelectedProp(name))}
        style="background-color:{isSelected
          ? color.toString()
          : theme.get(name).toString()};color:{isSelected
          ? textColor
          : theme.getText(name).toString()}"
      >
        Text
      </button>
      {#if isSelected}
        <!-- QUIRK: named color-picker-wrapper, not the more natural color-picker - the
           svelte-awesome-color-picker library's own root element carries the literal class
           "color-picker" internally, so a same-named wrapper class here would collide with
           the vendor's class and pick up its styles unintentionally. Don't rename this back. -->
        <div
          class="color-picker-wrapper"
          out:fade={{ duration: 100 }}
          bind:this={picker}
          style="--picker-shift:{pickerShift}px"
        >
          <LibColorPicker
            hex={color.hexa()}
            isAlpha={true}
            isDialog={false}
            isTextInput={false}
            sliderDirection="vertical"
            onInput={(c) => {
              if (c.hex) handleChange(c.hex);
            }}
          />
          <div class="color-picker-row">
            <label class="color-picker-input">
              <span class="color-picker-chip" style="background-color:{color.toString()}"></span>
              <span aria-hidden="true">#</span>
              <input
                value={(color.alpha() === 1 ? color.hex() : color.hexa()).replace('#', '')}
                oninput={handleHexInput}
                aria-label="Hex"
                spellcheck="false"
              />
            </label>
            <AppButton
              class="color-picker-action"
              onclick={cancel}
              ariaLabel={t('common:cancel')}
              tooltip={t('common:cancel')}
            >
              <IconXmark aria-hidden="true" />
            </AppButton>
            <AppButton
              class="color-picker-action"
              cssVar="accent"
              onclick={sendEvent}
              ariaLabel={t('common:confirm')}
              tooltip={t('common:confirm')}
            >
              <IconCheck aria-hidden="true" />
            </AppButton>
          </div>
        </div>
      {/if}
    </span>
  </div>
</div>

<svelte:window onresize={placePicker} />

<style>
  /* A tile of the editor's grid, as Keybinds' shortcut rows are: dark on the panel's glass. */
  .theme-row {
    display: flex;
    min-width: 0;
    gap: 0.5rem;
    justify-content: space-between;
    align-items: center;
    font-size: 1rem;
    min-height: 3rem;
    border-radius: var(--control-radius);
    padding: 0.4rem 0.4rem 0.4rem 1rem;
    background-color: var(--inner-tile);
    color: var(--primary-text);
  }

  /* Coloured inline while picking; the swatch's own edge then reads on that colour. */
  .theme-row-selected {
    transition:
      background-color 0.1s,
      color 0.1s;
  }

  .color-preview {
    border: solid 2px;
    border-radius: var(--control-radius-small);
    overflow: hidden;
    width: 4.5rem;
    height: 2.25rem;
    padding: 0;
    margin: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    font: inherit;
    font-size: 1rem;
    cursor: pointer;
  }

  .color-input-wrapper {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    gap: 0.4rem;
    position: relative;
  }

  /* Under the wrapper so it outranks AppButton's own padding and size. */
  .color-input-wrapper :global(.theme-reset) {
    display: grid;
    place-items: center;
    padding: 0;
    margin: 0;
    /* App.css gives every .app-button a 5rem floor, sized for a word */
    min-width: unset;
    width: 2.25rem;
    height: 2.25rem;
  }

  :global(.theme-reset.active) {
    background-color: var(--accent);
    color: var(--accent-text);
  }

  /* THE PICKER: a floating card under the swatch, in the app's colours - the panel's primary with
     the floating pill's edge and shadow - rather than the vendor's white box. The vendor component
     is themed through its own custom properties; its wrapper's padding, margin and border are
     dropped so the card's own padding is the only one. */
  .color-picker-wrapper {
    --picker-width: 12rem;
    --picker-height: 10rem;
    --picker-radius: var(--control-radius-small);
    --picker-indicator-size: 0.75rem;
    --slider-width: 0.875rem;
    --cp-bg-color: transparent;
    --cp-border-color: transparent;
    --cp-text-color: var(--primary-text);
    position: absolute;
    top: calc(100% + 0.625rem);
    left: 50%;
    translate: calc(-50% + var(--picker-shift, 0px)) 0;
    z-index: 3;
    display: flex;
    flex-direction: column;
    gap: 0.625rem;
    padding: 0.75rem;
    border: 1px solid color-mix(in srgb, var(--primary-text) 20%, transparent);
    border-radius: var(--control-radius);
    background-color: var(--primary);
    color: var(--primary-text);
    box-shadow: 0 0.75rem 1.5rem -0.5rem rgba(0, 0, 0, 0.75);
    animation: show 0.15s;
  }

  /* The caret, pointing up at the swatch wherever the card was pushed to. */
  .color-picker-wrapper::before {
    content: '';
    position: absolute;
    top: -0.375rem;
    left: calc(50% - var(--picker-shift, 0px));
    width: 0.625rem;
    height: 0.625rem;
    border-top: 1px solid color-mix(in srgb, var(--primary-text) 20%, transparent);
    border-left: 1px solid color-mix(in srgb, var(--primary-text) 20%, transparent);
    background-color: var(--primary);
    transform: translateX(-50%) rotate(45deg);
  }

  /* Holds the swatch and the picker centred under it. */
  .color-swatch-anchor {
    position: relative;
    display: flex;
  }

  .color-picker-wrapper :global(.color-picker > div) {
    display: flex;
    gap: 0.5rem;
    margin: 0;
    padding: 0;
    border: none;
    border-radius: 0;
  }

  .color-picker-wrapper :global(.color-picker .h),
  .color-picker-wrapper :global(.color-picker .a) {
    margin: 0;
  }

  /* A DRAG ON THE PICKER MUST NOT SCROLL THE PAGE. The library follows a finger with touchstart and
     touchmove handlers that call preventDefault, but Svelte 5 adds those two events as PASSIVE
     listeners, so the call does nothing and the page pans under the drag. touch-action is the
     browser's own answer, given before the touch starts: the colour area and the hue/alpha sliders
     take every touch themselves. ColorPicker.svelte carries the same rule. */
  .color-picker-wrapper :global(.picker),
  .color-picker-wrapper :global(.slider) {
    touch-action: none;
  }

  .color-picker-row {
    display: flex;
    gap: 0.4rem;
    height: 2.25rem;
  }

  /* The App's text field: a dark well, the picked colour as a chip at its start. */
  .color-picker-input {
    display: flex;
    flex: 1;
    min-width: 0;
    align-items: center;
    gap: 0.4rem;
    padding: 0 0.5rem;
    border-radius: var(--control-radius-small);
    background-color: var(--inner-tile);
    font-variant-numeric: tabular-nums;
    cursor: text;
  }

  .color-picker-chip {
    flex-shrink: 0;
    width: 1.125rem;
    height: 1.125rem;
    border-radius: 0.25rem;
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--primary-text) 35%, transparent);
  }

  .color-picker-input input {
    width: 100%;
    min-width: 0;
    padding: 0;
    margin: 0;
    border: none;
    outline: none;
    background-color: transparent;
    color: inherit;
    font: inherit;
    text-transform: uppercase;
  }

  .color-picker-input:focus-within {
    outline: 2px solid var(--icon-color);
    outline-offset: 1px;
  }

  .color-picker-row :global(.color-picker-action) {
    display: grid;
    place-items: center;
    flex-shrink: 0;
    min-width: unset;
    width: 2.25rem;
    height: 2.25rem;
    padding: 0;
    margin: 0;
  }

  @keyframes show {
    from {
      opacity: 0;
      transform: translateY(-0.25rem);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }

  /* PORTRAIT. The tile survives a phone as-is - the swatch is already a 4.5x2.25rem target - so
     only the picker's own controls, sized for a mouse, grow. */
  @media (orientation: portrait) {
    /* placePicker keeps it inside the panel; this keeps it no wider than a narrow phone. */
    .color-picker-wrapper {
      max-width: calc(100vw - 3rem);
    }

    .color-picker-row {
      height: 2.6rem;
    }

    .color-picker-row :global(.color-picker-action) {
      width: 2.6rem;
      height: 2.6rem;
    }
  }
</style>
