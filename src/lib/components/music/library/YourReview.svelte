<svelte:options css="injected" />

<script lang="ts">
  /**
   * "Your review" on a song's page (the interface study, 3.7, and the addition A8). One press on a
   * star saves the overall score, and a press of the score already set takes it back (Overall's
   * removes the Review); Accuracy and Playability appear once it is set, picked with five
   * stars as it is, each with a line under its name that says what it is, which describes its stars;
   * each score is sent when pressed, with a small spinner on its row, and put back with the reason
   * when refused; "Remove my review" asks first. What was saved, removed or
   * refused is said in a status line that stays in the card, for a screen reader; a Review that
   * could not be read says so, with "Try again". Signed out, the stars show and a press asks to
   * sign in, keeping the score for that sign-in, to be sent on its return: the stars stay as
   * pressed, with the line that says signing in sends them. Offline, they are disabled, saying so.
   * The page leaves the card out on the author's own song.
   */
  import IconSpinner from '~icons/fa6-solid/spinner';
  import IconSignIn from '~icons/fa6-solid/right-to-bracket';
  import AppButton from '../../inputs/AppButton.svelte';
  import ScoreInput from './ScoreInput.svelte';
  import { asyncConfirm } from '$stores/AsyncPromptStore.svelte';
  import type { ReviewScore } from '$lib/music/contract';
  import type { ReviewDraft, ScoreRow } from '$lib/music/library/review.svelte';
  import { t } from '$i18n/binding.svelte';

  let {
    songId,
    title,
    draft,
    online,
    onSignIn,
  }: {
    songId: string;
    title: string;
    /** The person's Review while signed in; null while signed out. */
    draft: ReviewDraft | null;
    online: boolean;
    /** Signs in to send `score`, pressed while signed out. */
    onSignIn: (score: ReviewScore) => void;
  } = $props();

  /** The score pressed while signed out, kept for the sign-in started from here. */
  let pressed = $state<{ readonly songId: string; readonly score: ReviewScore } | null>(null);
  const kept = $derived(
    draft === null && pressed !== null && pressed.songId === songId ? pressed.score : null
  );

  const rows = $derived([
    {
      id: 'accuracy',
      name: t('library_song:accuracy'),
      help: t('library_song:accuracy_help'),
    },
    {
      id: 'playability',
      name: t('library_song:playability'),
      help: t('library_song:playability_help'),
    },
  ] as const satisfies readonly { id: ScoreRow; name: string; help: string }[]);

  /** A press of the score already pressed takes it back, as it does signed in. */
  function pressSignedOut(score: ReviewScore) {
    pressed = kept === score ? null : { songId, score };
  }

  async function remove() {
    if (draft === null || draft.sending !== null) return;
    const agreed = await asyncConfirm(
      t('library_song:remove_review_question', { song_name: title }),
      true,
      { safe: true }
    );
    if (agreed === true) await draft.remove();
  }
</script>

{#snippet spinner(row: ScoreRow | 'remove')}
  {#if draft?.sending === row}
    <span class="your-review-sending" role="status" aria-label={t('library_song:sending')}>
      <IconSpinner class="listen-spinner" />
    </span>
  {/if}
{/snippet}

<section class="your-review" aria-labelledby="your-review-title">
  <h3 id="your-review-title" class="your-review-title">{t('library_song:your_review')}</h3>
  {#if draft !== null && draft.failed && online}
    {@const review = draft}
    <div class="your-review-sign-in">
      <!-- Said to a screen reader by the status line below. -->
      <div aria-hidden="true">{review.said}</div>
      <AppButton disabled={review.reading} onclick={() => void review.load()}>
        {t('library:try_again')}
      </AppButton>
    </div>
  {:else}
    <div class={['your-review-row', 'your-review-overall']}>
      <span class="your-review-name">
        <span class="your-review-label">{t('library_song:overall')}</span>
      </span>
      <ScoreInput
        name={t('library_song:overall')}
        value={draft === null ? kept : draft.shown.overall}
        disabled={!online || (draft !== null && (!draft.read || draft.sending !== null))}
        onPick={(score) =>
          draft === null ? pressSignedOut(score) : void draft.press('overall', score)}
      />
      {@render spinner('overall')}
    </div>
    {#if draft !== null && draft.shown.overall !== null}
      {@const review = draft}
      {#each rows as row (row.id)}
        <div class="your-review-row">
          <span class={['your-review-name', 'your-review-name-long']}>
            <span class="your-review-label">
              {row.name}
              <span class="your-review-optional">{t('library_song:optional')}</span>
            </span>
            <span class="your-review-help" id={`your-review-help-${row.id}`}>{row.help}</span>
          </span>
          <ScoreInput
            name={row.name}
            value={review.shown[row.id]}
            describedBy={`your-review-help-${row.id}`}
            disabled={!online || review.sending !== null}
            onPick={(score) => void review.press(row.id, score)}
          />
          {@render spinner(row.id)}
        </div>
      {/each}
    {/if}
    {#if !online}
      <div class="your-review-note">{t('library_song:offline')}</div>
    {:else if draft === null && kept !== null}
      {@const score = kept}
      <div class="your-review-sign-in">
        <div>
          <div>{t('library_song:sign_in_to_review')}</div>
          <div class="your-review-note">{t('library_song:score_kept')}</div>
        </div>
        <AppButton cssVar="accent" onclick={() => onSignIn(score)}>
          {#snippet icon()}<IconSignIn aria-hidden="true" />{/snippet}
          {t('music:sign_in')}
        </AppButton>
      </div>
    {:else if draft !== null && draft.hasSaved}
      <div class="your-review-end">
        <button
          class="your-review-remove"
          disabled={draft.sending !== null}
          onclick={() => void remove()}
        >
          {t('library_song:remove_review')}
        </button>
        {@render spinner('remove')}
      </div>
    {/if}
  {/if}
  <!-- What was saved, removed or refused, said again for a screen reader; the toast shows it. -->
  <div class="your-review-said" role="status">{draft?.said ?? ''}</div>
</section>

<style>
  .your-review {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    min-width: 0;
    padding-top: 0.875rem;
    border-top: 1px solid color-mix(in srgb, var(--secondary) 80%, transparent);
  }

  .your-review-title {
    margin: 0;
    font-size: 1.1875rem;
    font-weight: 700;
    line-height: 1.2;
  }

  /* The score's name on the left, its five buttons on the right, under it where both do not fit. */
  .your-review-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.125rem 0.75rem;
    min-height: 2.75rem;
  }

  /* The stars reach the panel's edge with their own padding, as they are drawn. */
  .your-review-row :global(.score-input) {
    margin-right: -0.5rem;
  }

  /* The score's name, with "optional" beside it and what it is under it, for the two that are:
     those have the room of the line under it, their buttons under them where the panel is narrow. */
  .your-review-name {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    min-width: 0;
  }

  .your-review-name-long {
    flex-basis: 12rem;
  }

  .your-review-label {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0 0.45rem;
    font-size: 1rem;
    font-weight: 700;
  }

  .your-review-optional {
    color: var(--text-quiet);
    font-size: 0.8125rem;
    font-weight: 500;
  }

  .your-review-help {
    color: var(--text-quiet);
    font-size: 0.8125rem;
    font-weight: 500;
    line-height: 1.3;
  }

  .your-review-sending {
    display: inline-flex;
    align-items: center;
    font-size: 0.9rem;
  }

  .your-review-note {
    color: var(--text-quiet);
    font-size: 0.875rem;
    font-weight: 500;
  }

  .your-review-sign-in {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.625rem;
    font-size: 0.9375rem;
  }

  .your-review-end {
    display: flex;
    justify-content: flex-end;
    align-items: center;
    gap: 0.4rem;
  }

  .your-review-remove {
    min-height: 2.75rem;
    padding: 0 0.5rem;
    border: none;
    border-radius: 0.375rem;
    background-color: transparent;
    color: inherit;
    font: inherit;
    font-size: 0.875rem;
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 0.15em;
    cursor: pointer;
  }

  .your-review-remove:disabled {
    cursor: default;
    opacity: 0.6;
  }

  .your-review-remove:focus-visible {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  .your-review-said {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  @media only screen and (max-width: 920px) {
    .your-review-title {
      font-size: 1.125rem;
    }
  }

  /* A phone held sideways: the end of the panel's row, "Your review" beside the stars, and what
     comes once they are set (the two other scores, the lines under them) on lines of their own. */
  @media only screen and (max-width: 920px) and (orientation: landscape) {
    .your-review {
      flex: 1 1 20rem;
      flex-direction: row;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.25rem 0.75rem;
      padding: 0;
      border-top: none;
    }

    .your-review-title {
      font-size: 0.9375rem;
    }

    .your-review-overall {
      flex: 1 1 auto;
      justify-content: flex-end;
    }

    .your-review-overall .your-review-name {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }

    .your-review > :not(.your-review-title):not(.your-review-overall) {
      flex-basis: 100%;
    }
  }
</style>
