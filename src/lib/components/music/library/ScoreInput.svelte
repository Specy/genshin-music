<svelte:options css="injected" />

<script lang="ts">
  /**
   * Five buttons for one score of a Review (the interface study, 3.7): stars for the overall score,
   * smaller dots for Accuracy and Playability. Each press gives its score; the score set shows
   * filled up to it, and each button says which score it gives.
   */
  import IconStar from '~icons/fa6-solid/star';
  import IconStarEmpty from '~icons/fa6-regular/star';
  import IconCircle from '~icons/fa6-solid/circle';
  import IconCircleEmpty from '~icons/fa6-regular/circle';
  import { REVIEW_SCORES, type ReviewScore } from '$lib/music/contract';
  import { language, t } from '$i18n/binding.svelte';

  let {
    name,
    value,
    shape,
    disabled = false,
    onPick,
  }: {
    /** The score's name: Overall, Accuracy or Playability. */
    name: string;
    value: ReviewScore | null;
    shape: 'star' | 'dot';
    disabled?: boolean;
    onPick: (score: ReviewScore) => void;
  } = $props();

  const numbers = $derived(new Intl.NumberFormat(language()));
</script>

<div class={['score-input', `score-input-${shape}`]} role="group" aria-label={name}>
  {#each REVIEW_SCORES as score (score)}
    {@const filled = value !== null && score <= value}
    <button
      type="button"
      class={['score-button', { 'score-button-filled': filled }]}
      aria-label={t('library_song:score_of', { name, score: numbers.format(score) })}
      aria-pressed={value === score}
      {disabled}
      onclick={() => onPick(score)}
    >
      {#if shape === 'star'}
        {#if filled}<IconStar />{:else}<IconStarEmpty />{/if}
      {:else if filled}
        <IconCircle />
      {:else}
        <IconCircleEmpty />
      {/if}
    </button>
  {/each}
</div>

<style>
  .score-input {
    display: inline-flex;
    align-items: center;
  }

  .score-button {
    display: flex;
    justify-content: center;
    align-items: center;
    width: 2.1rem;
    height: 2.1rem;
    padding: 0;
    border: none;
    border-radius: 0.3rem;
    background-color: transparent;
    color: inherit;
    cursor: pointer;
  }

  .score-input-star .score-button {
    font-size: 1.35rem;
  }

  .score-input-dot .score-button {
    width: 1.8rem;
    height: 1.8rem;
    font-size: 0.85rem;
  }

  /* A theme's accent is the App's "chosen"; a filled score is a choice made. */
  .score-button-filled {
    color: var(--accent);
  }

  .score-button:disabled {
    cursor: default;
    opacity: 0.5;
  }

  .score-button:focus-visible {
    outline: solid 2px var(--accent);
    outline-offset: -2px;
  }

  @media (hover: hover) {
    .score-button:not(:disabled):hover {
      background-color: var(--primary-layer-15);
    }
  }
</style>
