<svelte:options css="injected" />

<script module lang="ts">
  import type { Complexity } from '$lib/music/contract';

  /** The word of each level, as the library's translations name it. */
  export const COMPLEXITY_WORDS = {
    1: 'very_easy',
    2: 'easy',
    3: 'medium',
    4: 'hard',
    5: 'very_hard',
  } as const satisfies Readonly<Record<Complexity, string>>;
</script>

<script lang="ts">
  /**
   * A song's Complexity (CONTEXT.md) as five short bars filled to its level (the interface study,
   * 3.4; the owner's choice 16), on a fixed scale from green to red. The fill says the level on its
   * own, the colour only helps, and the word is in the tooltip and given to screen readers.
   */
  import { COMPLEXITY_LEVELS } from '$lib/music/contract';
  import Tooltip from '../../utility/Tooltip.svelte';
  import { hasTooltip } from '../../utility/tooltip';
  import { t } from '$i18n/binding.svelte';

  let {
    level,
    tooltip = true,
  }: {
    level: Complexity;
    /** Off where the word is written beside it already, as in a filter's chip. */
    tooltip?: boolean;
  } = $props();

  const word = $derived(t(`library:complexity_level.${COMPLEXITY_WORDS[level]}`));
</script>

<span
  class={['complexity-mark', `complexity-${level}`, hasTooltip(tooltip)]}
  role="img"
  aria-label={tooltip ? t('library:complexity_of', { level: word }) : undefined}
  aria-hidden={tooltip ? undefined : 'true'}
>
  {#each COMPLEXITY_LEVELS as bar (bar)}
    <span class={['complexity-bar', { 'complexity-bar-on': bar <= level }]}></span>
  {/each}
  {#if tooltip}
    <Tooltip style="right:0;white-space:nowrap"
      >{t('library:complexity_of', { level: word })}</Tooltip
    >
  {/if}
</span>

<style>
  /* A fixed scale for a meaning every theme shares (the study's 1.1): the App's own green, orange
     and red, and the halves between them. */
  .complexity-mark {
    --complexity-color: var(--green);
    display: inline-flex;
    align-items: flex-end;
    gap: 0.12rem;
    height: 0.95rem;
    padding: 0.1rem 0;
    border-radius: 0.15rem;
  }

  .complexity-2 {
    --complexity-color: color-mix(in srgb, var(--green), var(--orange));
  }

  .complexity-3 {
    --complexity-color: var(--orange);
  }

  .complexity-4 {
    --complexity-color: color-mix(in srgb, var(--orange), var(--red));
  }

  .complexity-5 {
    --complexity-color: var(--red);
  }

  .complexity-bar {
    width: 0.22rem;
    border-radius: 0.1rem;
    background-color: currentColor;
    opacity: 0.25;
  }

  .complexity-bar:nth-child(1) {
    height: 40%;
  }
  .complexity-bar:nth-child(2) {
    height: 55%;
  }
  .complexity-bar:nth-child(3) {
    height: 70%;
  }
  .complexity-bar:nth-child(4) {
    height: 85%;
  }
  .complexity-bar:nth-child(5) {
    height: 100%;
  }

  .complexity-bar-on {
    background-color: var(--complexity-color);
    opacity: 1;
  }
</style>
