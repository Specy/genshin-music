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
   * A song's Complexity (CONTEXT.md) as five small diamonds, those up to its level filled with its
   * level's colour and the rest faint. Never bars: the owner turned them down, as reading like a
   * volume. The count says the level on its own, the colour only helps. `labelled` writes the
   * level's word beside it, after the diamonds or, with `wordFirst`, before them: a song card's
   * strip ends on the diamonds, so that they stand at the same place on every card whatever the
   * word's length. Otherwise the word is in the tooltip.
   * Either way a screen reader hears "Complexity: …", unless `tooltip` is off where the words
   * around it say it already (a filter's chip, a fact pill).
   */
  import { COMPLEXITY_LEVELS } from '$lib/music/contract';
  import Tooltip from '../../utility/Tooltip.svelte';
  import { hasTooltip } from '../../utility/tooltip';
  import { t } from '$i18n/binding.svelte';

  let {
    level,
    tooltip = true,
    labelled = false,
    wordFirst = false,
  }: {
    level: Complexity;
    /**
     * Off where the words around it say the Complexity already, as in a filter's chip: then it
     * names nothing for a screen reader, and has no tooltip. Labelled, it never has the tooltip,
     * whose words it shows.
     */
    tooltip?: boolean;
    /** Writes the level's word after the diamonds. */
    labelled?: boolean;
    /** Labelled, writes the word before the diamonds instead. */
    wordFirst?: boolean;
  } = $props();

  const word = $derived(t(`library:complexity_level.${COMPLEXITY_WORDS[level]}`));
</script>

<span
  class={['complexity-mark', `complexity-${level}`, hasTooltip(tooltip && !labelled)]}
  role={tooltip ? 'img' : undefined}
  aria-label={tooltip ? t('library:complexity_of', { level: word }) : undefined}
  aria-hidden={tooltip || labelled ? undefined : 'true'}
>
  {#if labelled && wordFirst}
    <span class="complexity-word">{word}</span>
  {/if}
  <span class="complexity-diamonds" aria-hidden={labelled && !tooltip ? 'true' : undefined}>
    {#each COMPLEXITY_LEVELS as diamond (diamond)}
      <span class={['complexity-diamond', { 'complexity-diamond-on': diamond <= level }]}></span>
    {/each}
  </span>
  {#if labelled && !wordFirst}
    <span class="complexity-word">{word}</span>
  {/if}
  {#if tooltip && !labelled}
    <Tooltip style="right:0;white-space:nowrap"
      >{t('library:complexity_of', { level: word })}</Tooltip
    >
  {/if}
</span>

<style>
  /* A fixed scale, the same in every theme, for a meaning every theme shares: green to red. */
  .complexity-mark {
    --complexity-color: #7fbf7f;
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    gap: 0.45rem;
    white-space: nowrap;
  }

  .complexity-2 {
    --complexity-color: #b9b455;
  }

  .complexity-3 {
    --complexity-color: #e39a55;
  }

  .complexity-4 {
    --complexity-color: #ef7d5d;
  }

  .complexity-5 {
    --complexity-color: #f46474;
  }

  .complexity-diamonds {
    display: inline-flex;
    align-items: center;
    gap: 0.125rem;
  }

  /* A square cut to a diamond: no transform, so its box is the space it takes. */
  .complexity-diamond {
    width: 0.5rem;
    height: 0.5rem;
    clip-path: polygon(50% 0, 100% 50%, 50% 100%, 0 50%);
    background-color: color-mix(in srgb, currentColor 22%, transparent);
  }

  .complexity-diamond-on {
    background-color: var(--complexity-color);
  }
</style>
