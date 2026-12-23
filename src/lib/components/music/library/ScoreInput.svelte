<svelte:options css="injected" />

<script lang="ts">
  /**
   * Five stars for one score of a Review (the interface study, 3.7), the same for Overall, Accuracy
   * and Playability, each a finger's size. Each press gives its score; the score set shows as filled
   * stars up to it and outlined ones after it, both in the theme's gold, so that it shows by shape
   * and not by colour alone, and each button says which score it gives. `describedBy` names what
   * says what the score is, for each button.
   */
  import IconStar from '~icons/fa6-solid/star';
  import IconStarOutline from '~icons/fa6-regular/star';
  import { REVIEW_SCORES, type ReviewScore } from '$lib/music/contract';
  import { language, t } from '$i18n/binding.svelte';

  let {
    name,
    value,
    disabled = false,
    describedBy,
    onPick,
  }: {
    /** The score's name: Overall, Accuracy or Playability. */
    name: string;
    value: ReviewScore | null;
    disabled?: boolean;
    /** The id of the line that says what the score is. */
    describedBy?: string;
    onPick: (score: ReviewScore) => void;
  } = $props();

  const numbers = $derived(new Intl.NumberFormat(language()));
</script>

<div class="score-input" role="group" aria-label={name}>
  {#each REVIEW_SCORES as score (score)}
    {@const filled = value !== null && score <= value}
    <button
      type="button"
      class={['score-button', { 'score-button-filled': filled }]}
      aria-label={t('library_song:score_of', { name, score: numbers.format(score) })}
      aria-pressed={value === score}
      aria-describedby={describedBy}
      {disabled}
      onclick={() => onPick(score)}
    >
      {#if filled}<IconStar />{:else}<IconStarOutline />{/if}
    </button>
  {/each}
</div>

<style>
  .score-input {
    display: inline-flex;
    align-items: center;
  }

  /* 44 px each way, for a finger. */
  .score-button {
    display: flex;
    justify-content: center;
    align-items: center;
    width: 2.75rem;
    height: 2.75rem;
    padding: 0;
    border: none;
    border-radius: 0.5rem;
    background-color: transparent;
    font-size: 1.375rem;
    cursor: pointer;
  }

  /* A score not reached is the star's outline, faded; one reached the filled star. */
  .score-button {
    color: color-mix(in srgb, var(--icon-color) 75%, transparent);
  }

  .score-button-filled {
    color: var(--icon-color);
  }

  .score-button:disabled {
    cursor: default;
    opacity: 0.5;
  }

  .score-button:focus-visible {
    outline: 2px solid var(--icon-color);
    outline-offset: -2px;
  }

  @media (hover: hover) {
    .score-button:not(:disabled):hover {
      background-color: color-mix(in srgb, var(--primary-text) 10%, transparent);
    }
  }
</style>
