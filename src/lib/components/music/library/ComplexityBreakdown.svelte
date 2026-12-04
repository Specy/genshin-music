<svelte:options css="injected" />

<script module lang="ts">
  import {
    PILLAR_LEVEL_EDGES,
    type ComplexityLevel,
    type ComplexityPillar,
  } from '@specy/song-format/complexity';

  const PILLAR_ORDER = [
    'pace',
    'chords',
    'jumps',
    'hands',
    'rhythm',
  ] as const satisfies readonly ComplexityPillar[];

  const EMPTY_DIAMONDS = [1, 2, 3, 4, 5] as const;

  /** Maps one pillar's 0..10 score onto 0 ("None") or the 1..5 diamond scale. */
  export function pillarLevel(score: number): 0 | ComplexityLevel {
    if (score < 0.4) return 0;
    if (score <= PILLAR_LEVEL_EDGES[0]) return 1;
    if (score <= PILLAR_LEVEL_EDGES[1]) return 2;
    if (score <= PILLAR_LEVEL_EDGES[2]) return 3;
    if (score <= PILLAR_LEVEL_EDGES[3]) return 4;
    return 5;
  }
</script>

<script lang="ts">
  /**
   * Explains why a song has the Complexity it has (CONTEXT.md), rendered on the Song page from
   * the song file the page already reads for its sheet: hand style (one hand, either, or two hands),
   * an optional notice with specific physical reasons when passages pass typical human reach/speed
   * limits, a one-line summary of the main drivers, and all five playability pillars using the
   * five-diamond ComplexityMark.
   */
  import type { ClassValue } from 'svelte/elements';
  import type { ComplexityBreakdown as Breakdown } from '@specy/song-format/complexity';
  import ComplexityMark, { COMPLEXITY_WORDS } from './ComplexityMark.svelte';
  import FactPill from './FactPill.svelte';
  import { t } from '$i18n/binding.svelte';

  let {
    breakdown,
    class: cls,
  }: {
    breakdown: Breakdown;
    class?: ClassValue;
  } = $props();

  const headingId = $props.id();

  const summary = $derived.by(() => {
    const names = breakdown.drivers.map((pillar) => t(`library_song:complexity_pillar.${pillar}`));
    const [first, second, third] = names;
    if (first === undefined) {
      return breakdown.beyondHuman
        ? t('library_song:complexity_summary_beyond_human')
        : t('library_song:complexity_summary_light');
    }
    if (second === undefined) return t('library_song:complexity_summary_one', { first });
    if (third === undefined) return t('library_song:complexity_summary_two', { first, second });
    return t('library_song:complexity_summary_three', { first, second, third });
  });

  const rows = $derived(
    PILLAR_ORDER.map((pillar) => {
      const value = breakdown.pillars[pillar];
      const level = pillarLevel(value);
      return {
        pillar,
        name: t(`library_song:complexity_pillar.${pillar}`),
        level,
        word:
          level === 0
            ? t('library_song:complexity_pillar_none')
            : t(`library:complexity_level.${COMPLEXITY_WORDS[level]}`),
        driver: breakdown.drivers.includes(pillar),
      };
    })
  );
</script>

<section class={['complexity-breakdown', 'glass', cls]} aria-labelledby={headingId}>
  <header class="complexity-header">
    <h2 id={headingId} class="complexity-heading">
      {t('library_song:complexity_heading')}
    </h2>
    <div class="complexity-badges">
      <FactPill>{t(`library_song:complexity_hands.${breakdown.handStyle}`)}</FactPill>
      {#if breakdown.beyondHuman}
        <span class="complexity-beyond">{t('library_song:complexity_beyond_human')}</span>
      {/if}
    </div>
  </header>

  <p class="complexity-summary">{summary}</p>

  {#if breakdown.beyondHuman && breakdown.beyondHumanReasons.length > 0}
    <ul class="complexity-reasons">
      {#each breakdown.beyondHumanReasons as reason (reason)}
        <li class="complexity-reason">{t(`library_song:complexity_beyond_reason.${reason}`)}</li>
      {/each}
    </ul>
  {/if}

  <ul class="complexity-pillars">
    {#each rows as row (row.pillar)}
      <li
        class={[
          'complexity-pillar',
          { 'complexity-pillar-driver': row.driver, 'complexity-pillar-quiet': row.level === 0 },
        ]}
      >
        <span class="complexity-pillar-name">{row.name}</span>
        <span class="complexity-pillar-level">
          {#if row.level === 0}
            <span class="complexity-empty-mark">
              <span class="complexity-empty-diamonds" aria-hidden="true">
                {#each EMPTY_DIAMONDS as dot (dot)}
                  <span class="complexity-empty-diamond"></span>
                {/each}
              </span>
              <span class="complexity-empty-word">{row.word}</span>
            </span>
          {:else}
            <ComplexityMark level={row.level} labelled tooltip={false} />
          {/if}
        </span>
      </li>
    {/each}
  </ul>
</section>

<style>
  .complexity-breakdown {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    min-width: 0;
    padding: 1.25rem 1.5rem;
    border-radius: var(--radius-panel);
  }

  .complexity-header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 0.75rem;
  }

  .complexity-heading {
    margin: 0;
    font-size: 1.375rem;
    font-weight: 700;
    line-height: 1.15;
  }

  .complexity-badges {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.375rem;
  }

  .complexity-beyond {
    display: inline-flex;
    align-items: center;
    padding: 0.25rem 0.625rem;
    border: 1px solid color-mix(in srgb, var(--orange) 65%, transparent);
    border-radius: 999px;
    background-color: color-mix(in srgb, var(--orange) 16%, transparent);
    color: var(--primary-text);
    font-size: 0.8125rem;
    font-weight: 600;
    line-height: 1.2;
  }

  .complexity-summary {
    margin: 0;
    color: var(--text-quiet);
    font-size: 0.9375rem;
    font-weight: 500;
    line-height: 1.35;
  }

  .complexity-reasons {
    display: flex;
    flex-wrap: wrap;
    gap: 0.375rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .complexity-reason {
    padding: 0.2rem 0.55rem;
    border: 1px solid color-mix(in srgb, var(--orange) 42%, transparent);
    border-radius: 999px;
    background-color: color-mix(in srgb, var(--orange) 10%, transparent);
    color: var(--text-quiet);
    font-size: 0.78125rem;
    font-weight: 500;
    line-height: 1.25;
  }

  .complexity-pillars {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 0.625rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .complexity-pillar {
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
    min-width: 0;
    padding: 0.6875rem 0.8125rem;
    border: 1px solid color-mix(in srgb, var(--secondary) 32%, transparent);
    border-radius: var(--radius-card);
    background-color: var(--inner-tile);
  }

  .complexity-pillar-driver {
    border-color: color-mix(in srgb, var(--icon-color) 65%, transparent);
  }

  .complexity-pillar-quiet {
    opacity: 0.72;
  }

  .complexity-pillar-name {
    font-size: 0.84375rem;
    font-weight: 600;
    line-height: 1.2;
    color: var(--primary-text);
  }

  .complexity-pillar-level {
    font-size: 0.8125rem;
    color: var(--text-quiet);
  }

  .complexity-empty-mark {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    white-space: nowrap;
  }

  .complexity-empty-diamonds {
    display: inline-flex;
    align-items: center;
    gap: 0.125rem;
  }

  .complexity-empty-diamond {
    width: 0.5rem;
    height: 0.5rem;
    clip-path: polygon(50% 0, 100% 50%, 50% 100%, 0 50%);
    background-color: color-mix(in srgb, currentColor 22%, transparent);
  }

  @media only screen and (max-width: 920px) {
    .complexity-breakdown {
      gap: 0.625rem;
      padding: 0.875rem 1rem;
      border-radius: 0.875rem;
    }

    .complexity-heading {
      font-size: 1.125rem;
    }

    .complexity-summary {
      font-size: 0.875rem;
    }

    .complexity-pillars {
      grid-template-columns: repeat(auto-fit, minmax(9.5rem, 1fr));
      gap: 0.5rem;
    }

    .complexity-pillar {
      padding: 0.5625rem 0.6875rem;
    }

    .complexity-pillar-name {
      font-size: 0.8125rem;
    }

    .complexity-pillar-level {
      font-size: 0.78125rem;
    }
  }
</style>
