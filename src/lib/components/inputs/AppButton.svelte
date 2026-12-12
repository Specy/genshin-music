<script module lang="ts">
  import type { Snippet } from 'svelte';
  import type { ClassValue } from 'svelte/elements';
  import type { TooltipPosition } from '../utility/tooltip';

  export interface AppButtonProps {
    style?: string;
    class?: ClassValue;
    onclick?: (e: MouseEvent) => void;
    children?: Snippet;
    //rendered before the label; its presence is what tightens the left padding
    //and adds the gap between the two (.app-button-with-icon in App.css)
    icon?: Snippet;
    toggled?: boolean;
    /**
     * normal: the App's button (App.css's bevel and radius).
     * transparent: no surface of its own (a close "X", a clear button, "Delete layer"): no bevel,
     * no hover brightening.
     * flat: the surface without the bevel, at the small radius buttons had before it - for the
     * places that keep the old look (a dropdown's rows, the VSRG Composer's "+").
     */
    variant?: 'normal' | 'transparent' | 'flat';
    disabled?: boolean;
    visible?: boolean;
    cssVar?: string;
    tooltip?: string;
    tooltipPosition?: TooltipPosition;
    ariaLabel?: string;
    /** Whether what the button opens is open, for a button that opens and closes something. */
    expanded?: boolean;
    /** `button` inside a form that it must not send; else the browser's own. */
    type?: 'button' | 'submit';
  }
</script>

<script lang="ts">
  import Tooltip from '../utility/Tooltip.svelte';
  import { hasTooltip } from '../utility/tooltip';

  // CSS (.app-button, .icon-app-button, .active, :disabled, etc.) lives in
  // global App.css.
  let {
    style = '',
    class: cls = '',
    cssVar,
    children,
    icon,
    toggled = false,
    variant = 'normal',
    onclick,
    disabled = false,
    visible = true,
    tooltip,
    ariaLabel,
    tooltipPosition,
    expanded,
    type,
  }: AppButtonProps = $props();

  const computedStyle = $derived(
    [
      cssVar ? `background-color:var(--${cssVar});color:var(--${cssVar}-text)` : '',
      style,
      !visible ? 'display:none' : '',
    ]
      .filter(Boolean)
      .join(';')
  );
</script>

<button
  class={[
    'app-button',
    icon && 'app-button-with-icon',
    // on the accent, a primary button: App.css gives it the brighter bevel
    cssVar === 'accent' && 'app-button-accent',
    variant === 'transparent' && 'app-button-transparent',
    variant === 'flat' && 'app-button-flat',
    cls,
    toggled && 'active',
    hasTooltip(tooltip),
  ]}
  style={computedStyle}
  aria-label={ariaLabel}
  aria-expanded={expanded}
  {type}
  {onclick}
  {disabled}
>
  {@render icon?.()}
  {@render children?.()}
  {#if tooltip}
    <Tooltip position={tooltipPosition}>
      {tooltip}
    </Tooltip>
  {/if}
</button>
