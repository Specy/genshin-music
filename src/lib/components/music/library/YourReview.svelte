<svelte:options css="injected" />

<script lang="ts">
  /**
   * "Your review" on a song's page (the interface study, 3.7, and the addition A8). One press on a
   * star saves the overall score; Accuracy and Playability appear once it is set, each with a line
   * under its name that says what it is, which describes its buttons; each score is sent when
   * pressed, with a small spinner on its row, and put
   * back with the reason when refused; "Remove my review" asks first. What was saved, removed or
   * refused is said in a status line that stays in the card, for a screen reader; a Review that
   * could not be read says so, with "Try again". Signed out, the stars show and a press asks to
   * sign in, keeping the score for that sign-in, to be sent on its return: the stars stay as
   * pressed, with the line that says signing in sends them. Offline, they are disabled, saying so.
   * The page leaves the card out on the author's own song.
   */
  import IconSpinner from '~icons/fa6-solid/spinner';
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

  function pressSignedOut(score: ReviewScore) {
    pressed = { songId, score };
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

<section class="song-card your-review" aria-labelledby="your-review-title">
  <h2 id="your-review-title" class="song-card-title">{t('library_song:your_review')}</h2>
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
    <div class="your-review-row">
      <span class="your-review-name">
        <span class="your-review-label">{t('library_song:overall')}</span>
      </span>
      <ScoreInput
        name={t('library_song:overall')}
        shape="star"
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
            shape="dot"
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
        <AppButton cssVar="accent" onclick={() => onSignIn(score)}>{t('music:sign_in')}</AppButton>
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
  /* The score's name on the left, its five buttons on the right, under it where both do not fit. */
  .your-review-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.2rem 0.5rem;
    min-height: 2.4rem;
  }

  /* The score's name, with "optional" beside it and what it is under it, for the two that are:
     those have the room of the line under it, their buttons under them where the card is narrow. */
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
    font-size: 0.95rem;
  }

  .your-review-optional {
    font-size: 0.75rem;
    opacity: 0.7;
  }

  .your-review-help {
    font-size: 0.78rem;
    line-height: 1.25;
    opacity: 0.75;
  }

  .your-review-sending {
    display: inline-flex;
    align-items: center;
    font-size: 0.9rem;
  }

  .your-review-note {
    font-size: 0.85rem;
    opacity: 0.8;
  }

  .your-review-sign-in {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.6rem;
  }

  .your-review-end {
    display: flex;
    justify-content: flex-end;
    align-items: center;
    gap: 0.4rem;
  }

  .your-review-remove {
    padding: 0.3rem 0.5rem;
    border: none;
    border-radius: 0.3rem;
    background-color: transparent;
    color: inherit;
    font-size: 0.85rem;
    text-decoration: underline;
    text-underline-offset: 0.15em;
    cursor: pointer;
  }

  .your-review-remove:disabled {
    cursor: default;
    opacity: 0.6;
  }

  .your-review-remove:focus-visible {
    outline: solid 2px var(--accent);
  }

  .your-review-said {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>
