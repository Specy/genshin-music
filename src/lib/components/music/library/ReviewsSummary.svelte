<svelte:options css="injected" />

<script lang="ts">
  /**
   * The Reviews of a Published Song, read (the interface study, 3.7; the owner's choice 10 and the
   * addition A5), the top of the page's Reviews panel: the average large with the count, the spread
   * of the overall scores as five thin bars, each a share of all the Reviews with its count beside
   * it, and Accuracy and Playability each as a bar once it has enough scores of its own.
   * Under REVIEW_AVERAGE_MIN Reviews the count shows, with "Not enough reviews yet". The count sits
   * at the end of the average's line, but beside it on a phone held upright. A phone leaves the
   * spread out, for everyone (the owner's call); held sideways, the panel is one row, its title left
   * to screen readers.
   */
  import { REVIEW_AVERAGE_MIN, type ReviewSpread, type ReviewSummary } from '$lib/music/contract';
  import { language, t } from '$i18n/binding.svelte';

  let { summary, spread }: { summary: ReviewSummary; spread: ReviewSpread | null } = $props();

  const numbers = $derived({
    average: new Intl.NumberFormat(language(), {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    }),
    whole: new Intl.NumberFormat(language()),
  });
  const enough = $derived(summary.count >= REVIEW_AVERAGE_MIN && summary.overall !== null);
  const count = $derived(
    t('library_song:reviews_count', {
      count: summary.count,
      number: numbers.whole.format(summary.count),
    })
  );
  /** The bars from five stars down to one, each as a share of all the Reviews. */
  const bars = $derived.by(() => {
    if (spread === null) return [];
    const all = Math.max(
      1,
      spread.reduce((sum, given) => sum + given, 0)
    );
    return [5, 4, 3, 2, 1].map((stars) => {
      const given = spread[stars - 1];
      return { stars, given, share: given / all };
    });
  });
  const scores = $derived(
    [
      { id: 'accuracy', name: t('library_song:accuracy'), value: summary.accuracy },
      { id: 'playability', name: t('library_song:playability'), value: summary.playability },
    ].flatMap((score) => (score.value === null ? [] : [{ ...score, value: score.value }]))
  );
</script>

<div class="reviews-summary">
  <h2 id="reviews-summary-title" class="reviews-title">{t('library_song:reviews')}</h2>
  {#if enough && summary.overall !== null}
    <div class="reviews-average">
      <span
        class="reviews-average-number"
        role="img"
        aria-label={t('library_song:average_stars', {
          average: numbers.average.format(summary.overall),
        })}
      >
        <span class="reviews-star">★</span>
        {numbers.average.format(summary.overall)}
      </span>
      <span class="reviews-count">{count}</span>
    </div>
    {#if bars.length > 0}
      <ul class="reviews-spread" aria-label={t('library_song:spread_label')}>
        {#each bars as bar (bar.stars)}
          <li
            class="reviews-spread-row"
            aria-label={t('library_song:spread_row', {
              stars: numbers.whole.format(bar.stars),
              number: numbers.whole.format(bar.given),
            })}
          >
            <span class="reviews-spread-stars" aria-hidden="true">
              {numbers.whole.format(bar.stars)}
            </span>
            <span class="reviews-bar reviews-bar-thin" aria-hidden="true">
              <span class="reviews-bar-fill" style="width:{bar.share * 100}%"></span>
            </span>
            <span class="reviews-spread-given" aria-hidden="true">
              {numbers.whole.format(bar.given)}
            </span>
          </li>
        {/each}
      </ul>
    {/if}
    {#each scores as score (score.id)}
      <div class="reviews-score">
        <span class="reviews-score-name">{score.name}</span>
        <span class="reviews-bar" aria-hidden="true">
          <span class="reviews-bar-fill" style="width:{(score.value / 5) * 100}%"></span>
        </span>
        <span class="reviews-score-value">{numbers.average.format(score.value)}</span>
      </div>
    {/each}
  {:else}
    <div class="reviews-few-line">
      <span class="reviews-count">{count}</span>
      <span class="reviews-few">{t('library:few_reviews')}</span>
    </div>
  {/if}
</div>

<style>
  .reviews-summary {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    min-width: 0;
    font-variant-numeric: lining-nums;
  }

  .reviews-title {
    margin: 0;
    font-size: 1.625rem;
    font-weight: 700;
    line-height: 1.2;
  }

  .reviews-average {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.25rem 0.75rem;
  }

  .reviews-average-number {
    display: inline-flex;
    align-items: baseline;
    gap: 0.375rem;
    font-size: 2.75rem;
    font-weight: 800;
    line-height: 1;
    white-space: nowrap;
  }

  .reviews-star {
    color: var(--icon-color);
    font-size: 0.6em;
  }

  .reviews-count {
    color: var(--text-quiet);
    font-size: 0.9375rem;
    font-weight: 600;
  }

  .reviews-average .reviews-count {
    margin-left: auto;
  }

  .reviews-few-line {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
  }

  .reviews-few {
    font-size: 1rem;
    font-weight: 600;
  }

  .reviews-spread {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    margin: -0.25rem 0 0;
    padding: 0;
    list-style: none;
  }

  .reviews-spread-row {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    color: var(--text-quiet);
    font-size: 0.78125rem;
    font-weight: 600;
    line-height: 1;
  }

  .reviews-spread-stars {
    width: 0.75rem;
    text-align: right;
    font-variant-numeric: tabular-nums;
  }

  .reviews-spread-given {
    min-width: 1.5rem;
    text-align: right;
    font-variant-numeric: tabular-nums;
  }

  .reviews-bar {
    position: relative;
    flex: 1;
    height: 0.5rem;
    border-radius: 0.25rem;
    background-color: color-mix(in srgb, var(--primary-text) 16%, transparent);
    overflow: hidden;
  }

  .reviews-bar-thin {
    height: 0.3125rem;
  }

  .reviews-bar-fill {
    position: absolute;
    inset: 0 auto 0 0;
    border-radius: 0.25rem;
    background-color: var(--accent);
  }

  .reviews-score {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    font-size: 1rem;
    font-weight: 700;
  }

  .reviews-score-name {
    min-width: 5.5rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .reviews-score-value {
    font-variant-numeric: tabular-nums;
  }

  /* A phone: the sizes of the page's phone panels. */
  @media only screen and (max-width: 920px) {
    .reviews-title {
      font-size: 1.25rem;
    }

    .reviews-average-number {
      font-size: 2.25rem;
    }

    .reviews-spread {
      display: none;
    }
  }

  /* A phone upright: the count right after the average. */
  @media only screen and (max-width: 920px) and (orientation: portrait) {
    .reviews-average .reviews-count {
      margin-left: 0;
    }
  }

  /* A phone held sideways: one row, the average with its count and the bars side by side. */
  @media only screen and (max-width: 920px) and (orientation: landscape) {
    .reviews-summary {
      flex: 1 1 auto;
      flex-direction: row;
      flex-wrap: wrap;
      align-self: flex-start;
      align-items: center;
      gap: 0.5rem 1rem;
      min-height: 2.75rem;
    }

    .reviews-title {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }

    /* It takes a share of the row's room, for its count to end it, the bars the larger share. */
    .reviews-average {
      flex: 1 1 auto;
      flex-wrap: nowrap;
      align-items: center;
      gap: 0.625rem;
    }

    .reviews-average-number {
      font-size: 1.625rem;
    }

    .reviews-count {
      font-size: 0.90625rem;
    }

    .reviews-few-line {
      flex-direction: row;
      flex-wrap: wrap;
      align-items: baseline;
      gap: 0.25rem 0.75rem;
    }

    .reviews-few {
      font-size: 0.9375rem;
    }

    .reviews-score {
      flex: 2 1 9rem;
      gap: 0.625rem;
      padding-left: 1rem;
      border-left: 1px solid color-mix(in srgb, var(--secondary) 80%, transparent);
      font-size: 0.9375rem;
    }

    .reviews-score-name {
      min-width: 0;
    }
  }
</style>
