<svelte:options css="injected" />

<script lang="ts">
  /**
   * The Reviews of a Published Song, read (the interface study, 3.7; the owner's choice 10 and the
   * addition A5): the average large with the count, the spread of the overall scores as five thin
   * bars, each a share of all the Reviews with its count beside it, and Accuracy and Playability
   * each as a short bar once it has enough scores of its own.
   * Under REVIEW_AVERAGE_MIN Reviews the count shows, with "Not enough reviews yet".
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

<section class="song-card reviews-summary" aria-labelledby="reviews-summary-title">
  <h2 id="reviews-summary-title" class="song-card-title">{t('library_song:reviews')}</h2>
  {#if enough && summary.overall !== null}
    <div class="reviews-head">
      <div class="reviews-average">
        <span
          class="reviews-average-number"
          role="img"
          aria-label={t('library_song:average_stars', {
            average: numbers.average.format(summary.overall),
          })}
        >
          ★ {numbers.average.format(summary.overall)}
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
    </div>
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
    <div class="reviews-count">{count}</div>
    <div class="reviews-few">{t('library:few_reviews')}</div>
  {/if}
</section>

<style>
  .reviews-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1.2rem;
  }

  .reviews-average {
    display: flex;
    flex-direction: column;
  }

  .reviews-average-number {
    font-size: 1.9rem;
    font-weight: bold;
    line-height: 1.1;
    white-space: nowrap;
  }

  .reviews-count {
    font-size: 0.9rem;
    opacity: 0.85;
  }

  .reviews-few {
    font-size: 0.9rem;
  }

  .reviews-spread {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 0.15rem;
    min-width: 7rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .reviews-spread-row {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    font-size: 0.7rem;
    line-height: 1;
  }

  .reviews-spread-stars {
    width: 0.7rem;
    text-align: right;
    font-variant-numeric: tabular-nums;
    opacity: 0.8;
  }

  .reviews-spread-given {
    min-width: 1.4rem;
    text-align: right;
    font-variant-numeric: tabular-nums;
    opacity: 0.8;
  }

  .reviews-bar {
    position: relative;
    flex: 1;
    height: 0.5rem;
    border-radius: 1rem;
    background-color: var(--primary-layer-20);
    overflow: hidden;
  }

  .reviews-bar-thin {
    height: 0.3rem;
  }

  .reviews-bar-fill {
    position: absolute;
    inset: 0 auto 0 0;
    border-radius: 1rem;
    background-color: var(--accent);
  }

  .reviews-score {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    font-size: 0.9rem;
  }

  .reviews-score-name {
    width: 6.5rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .reviews-score .reviews-bar {
    max-width: 8rem;
  }

  .reviews-score-value {
    font-variant-numeric: tabular-nums;
  }
</style>
