<script lang="ts">
  import { onMount } from 'svelte';
  import { VSRG_SCORE_COLOR_MAP } from '$core/legacyConfig';
  import { vsrgPlayerStore } from '$stores/VsrgPlayerStore.svelte';
  import { vsrgAccuracy, vsrgGrade } from '$stores/vsrgGrade';
  import AppButton from '$cmp/inputs/AppButton.svelte';
  import IconArrowsRotate from '~icons/fa6-solid/arrows-rotate';
  import IconMusic from '~icons/fa6-solid/music';
  import { t } from '$i18n/binding.svelte';

  // Reading vsrgPlayerStore.score subscribes to a reset and the panel opening (see the field's
  // comment), so the panel's reads below are live without a subscription: it opens with the run's
  // final values. They read through the store each time, never through a copy of the object kept
  // here, which would subscribe to nothing. The live score in the corner changes with every
  // judgment, which publishes nothing reactive: it is written from the store's score listeners.

  interface VsrgPlayerScoreProps {
    //the route's existing restart path, handed down through VsrgPlayerRight. Nothing here resets
    //the score: it ends at VsrgPlayerRenderer.onSongPick, whose first act is resetScore(), so the
    //panel dismisses itself as a consequence of the song restarting rather than by being told to.
    onRetrySong: () => void;
    /** Leaves the song for the song list, as the pause menu's Quit does. */
    onSongs: () => void;
    /** The run beat the chart's personal best (VsrgBestsStore): not said of a first run. */
    newBest: boolean;
    /**
     * How far off the run's presses typically were (ms, positive: late), when that is far enough to
     * be worth moving the Timing offset for, and whether it has been moved by it; null otherwise.
     */
    timingNote: { shiftMs: number; applied: boolean } | null;
    onAdjustTiming: (shiftMs: number) => void;
  }

  let { onRetrySong, onSongs, newBest, timingNote, onAdjustTiming }: VsrgPlayerScoreProps =
    $props();

  //derived, never stored on the score object - see vsrgGrade.ts. Read only inside the open panel, so
  //during a run a judgment marks them stale and nothing works them out.
  const grade = $derived(vsrgGrade(vsrgPlayerStore.score));
  const accuracy = $derived((vsrgAccuracy(vsrgPlayerStore.score) * 100).toFixed(1));
  //derived so that the panel's block is looked at again only when it opens or closes, not on every
  //judgment, which changes the score's counter and nothing here
  const resultsOpen = $derived(vsrgPlayerStore.score.scoreVisible);

  let liveScore: HTMLDivElement | undefined;
  /** The number the corner shows, so that it is rewritten only when the score moves. */
  let liveShown = -1;

  function writeLiveScore() {
    const score = vsrgPlayerStore.score.score;
    if (score === liveShown || liveScore === undefined) return;
    liveShown = score;
    // eslint-disable-next-line svelte/no-dom-manipulating -- the markup renders nothing into it: its text is written only here
    liveScore.textContent = String(score);
  }

  onMount(() => {
    writeLiveScore();
    return vsrgPlayerStore.subscribeScore(writeLiveScore);
  });
</script>

{#snippet scoreElement(text: string, number: number, color: string, gridArea: string)}
  <div class="floating-score-element row" style="grid-area:{gridArea}">
    <span style="color:{color}">
      {text}
    </span>
    <span>
      {number}
    </span>
  </div>
{/snippet}

{#snippet retryIcon()}
  <IconArrowsRotate />
{/snippet}

{#snippet songsIcon()}
  <IconMusic />
{/snippet}

<div class="vsrg-player-score">
  <div class="column space-between">
    <div bind:this={liveScore}></div>
  </div>
</div>
{#if resultsOpen}
  <div class="vsrg-final-score box-shadow">
    <div class="vsrg-final-grade row" style="grid-area:g">
      <div class="vsrg-final-grade-letter">
        {grade}
      </div>
      <div class="column">
        <span class="vsrg-final-grade-label">
          {t('vsrg_player:grade')}
        </span>
        <span>
          {t('vsrg_player:accuracy')}: {accuracy}%
        </span>
      </div>
      {#if newBest}
        <span class="vsrg-new-best">{t('vsrg_player:new_best')}</span>
      {/if}
    </div>
    {@render scoreElement(
      t('vsrg_player:amazing'),
      vsrgPlayerStore.score.amazing,
      VSRG_SCORE_COLOR_MAP.amazing,
      'a'
    )}
    {@render scoreElement(
      t('vsrg_player:perfect'),
      vsrgPlayerStore.score.perfect,
      VSRG_SCORE_COLOR_MAP.perfect,
      'b'
    )}
    {@render scoreElement(
      t('vsrg_player:great'),
      vsrgPlayerStore.score.great,
      VSRG_SCORE_COLOR_MAP.great,
      'c'
    )}
    {@render scoreElement(
      t('vsrg_player:good'),
      vsrgPlayerStore.score.good,
      VSRG_SCORE_COLOR_MAP.good,
      'd'
    )}
    <!-- bad was tallied by the store and shown nowhere before the grade started counting it; a
         judgment that silently drags the letter down has to be visible next to the letter. -->
    {@render scoreElement(
      t('vsrg_player:bad'),
      vsrgPlayerStore.score.bad,
      VSRG_SCORE_COLOR_MAP.bad,
      'e'
    )}
    {@render scoreElement(
      t('vsrg_player:miss'),
      vsrgPlayerStore.score.miss,
      VSRG_SCORE_COLOR_MAP.miss,
      'f'
    )}
    <!-- the PEAK, not the live combo this row used to print: by the time the panel opens the live
         one is whatever survived the final note, which is 0 whenever the run ended on a miss. The
         running combo is already on screen while playing, in VsrgLatestScore. -->
    <div class="row space-between" style="width:100%;align-items:center;grid-area:h">
      <div style="font-size:1.2rem">
        {t('vsrg_player:max_combo')}: {vsrgPlayerStore.score.maxCombo}x
      </div>
      <div class="flex" style="font-size:1.2rem;align-items:center">
        {vsrgPlayerStore.score.score}
      </div>
    </div>
    <!-- cssVar, not the default fill: .app-button's own background IS --primary, which is this
         panel's background too, so a plain button would be an invisible rectangle on it. -->
    <!-- THE RUN'S TIMING, said once it is over: the lane games' "you hit late", with the fix one press
         away. Only for a run with enough presses to tell and a lean big enough to matter (the page
         decides both); the Timing offset can also be set from the settings' timing helper. -->
    {#if timingNote !== null}
      <div class="vsrg-timing-note" style="grid-area:t">
        {#if timingNote.applied}
          <span>{t('vsrg_player:timing_adjusted', { ms: Math.abs(timingNote.shiftMs) })}</span>
        {:else}
          <span>
            {timingNote.shiftMs > 0
              ? t('vsrg_player:timing_late', { ms: timingNote.shiftMs })
              : t('vsrg_player:timing_early', { ms: -timingNote.shiftMs })}
          </span>
          <AppButton cssVar="secondary" onclick={() => onAdjustTiming(timingNote.shiftMs)}>
            {t('vsrg_player:adjust_timing')}
          </AppButton>
        {/if}
      </div>
    {/if}
    <div class="row" style="justify-content:flex-end;gap:0.5rem;grid-area:r">
      <AppButton onclick={onSongs} icon={songsIcon} cssVar="secondary">
        {t('vsrg_player:songs')}
      </AppButton>
      <AppButton onclick={onRetrySong} icon={retryIcon} cssVar="accent">
        {t('vsrg_player:retry')}
      </AppButton>
    </div>
  </div>
{/if}

<style>
  /* QUIRK: animation: fadeIn 0.4s below references a keyframe that isn't defined anywhere
       globally (App.css/Theme.css have no @keyframes fadeIn) - any @keyframes fadeIn that exist
       are scoped inside other components' <style> blocks, not global, so this is a harmless no-op,
       not newly introduced here. The same undefined reference recurs elsewhere in this codebase's
       CSS; don't "fix" it here by inventing a keyframe, or drop it as unused without checking those
       other sites too. */
  /* NO CONTAINMENT, deliberately. The number changes on nearly every judgment, but the box is
     absolutely positioned, so a new number lays out only this box (and marks its ancestors for the
     cheap pass that places positioned boxes): nothing beside it moves. `contain: layout` adds
     nothing to that in Chromium, which needs size containment too before it stops at the box, and
     size containment would size the box as if it were empty, so a long score would run out past
     the window's edge instead of growing to the left. */
  .vsrg-player-score {
    position: absolute;
    top: 2.4rem;
    right: 0.5rem;
    min-width: 5rem;
    margin-top: 1rem;
    font-size: 1.4rem;
    color: var(--background-text);
  }

  :global(.has-background-image) .vsrg-player-score {
    text-shadow: 0 0 0.22em var(--background-caption-fill);
  }

  /* QUIRK: the horizontal centring is the FLEX STATIC POSITION of .vsrg-player-page
       (align-items:center), not the margin pair below, which does nothing for an absolutely
       positioned box with auto offsets. Reparent this panel and it jumps to the left edge with no
       rule here appearing to explain why. The row gap is tighter than the column gap because the
       grid grew from four rows to six and 2rem in both directions overflowed short viewports. */
  .vsrg-final-score {
    position: absolute;
    top: 20%;
    display: grid;
    grid-template-areas:
      'g g'
      'a b'
      'c d'
      'e f'
      'h h'
      't t'
      'r r';
    gap: 1rem 2rem;
    background-color: var(--primary);
    border-radius: 0.5rem;
    border: solid 2px var(--secondary);
    padding: 1rem;
    z-index: 10;
    margin-left: auto;
    margin-right: auto;
    animation: fadeIn 0.4s;
  }

  .vsrg-final-grade {
    align-items: center;
    gap: 0.8rem;
  }

  /* --accent/--accent-text rather than a colour picked here: the theme computes the text colour
     against the fill, so the letter stays readable in themes where --primary and --accent are
     close. */
  .vsrg-final-grade-letter {
    display: flex;
    align-items: center;
    justify-content: center;
    min-width: 3.6rem;
    height: 3.6rem;
    padding: 0 0.5rem;
    border-radius: 0.5rem;
    background-color: var(--accent);
    color: var(--accent-text);
    font-size: 2.2rem;
    font-weight: bold;
    line-height: 1;
  }

  .vsrg-new-best {
    margin-left: auto;
    align-self: flex-start;
    padding: 0.2rem 0.5rem;
    border-radius: 0.4rem;
    background-color: var(--accent);
    color: var(--accent-text);
    font-size: 0.9rem;
    font-weight: bold;
  }

  .vsrg-timing-note {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    max-width: 22rem;
    font-size: 0.95rem;
  }

  .vsrg-final-grade-label {
    font-size: 0.9rem;
    opacity: 0.8;
  }

  .floating-score-element {
    display: grid;
    align-items: center;
    gap: 1rem;
    grid-template-columns: 1fr min-content;
    font-size: 1.4rem;
  }
</style>
