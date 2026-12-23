<script lang="ts">
  import IconGaugeHigh from '~icons/fa6-solid/gauge-high';
  import { untrack } from 'svelte';
  import DialogFrame from '$cmp/shell/DialogFrame.svelte';
  import AppButton from '$cmp/inputs/AppButton.svelte';
  import type { SongStorable } from '$core/Songs/Song.svelte';
  import { CHART_LEVEL_BANDS, type ChartLevel } from '$core/Songs/vsrgRating';
  import type { VsrgSongKeys } from '$core/types';
  import { vsrgBestsStore, vsrgChartId } from '$stores/VsrgBestsStore.svelte';
  import { t } from '$i18n/binding.svelte';
  import { chartFactsOf } from './chartFacts.svelte';

  // A LIBRARY SONG IS PLAYED THROUGH A CHART MADE FROM IT (madeChart.ts): this asks the two things
  // the chart is made of that the person chooses, the level and the lane count. Pressing a level
  // plays it, as a level select does in the lane games: there is nothing else to confirm. Each
  // level shows the best grade of its chart at the lane count chosen, while the song is as it was.
  interface VsrgPlayerLevelDialogProps {
    song: SongStorable;
    keys: VsrgSongKeys;
    onKeysChange: (keys: VsrgSongKeys) => void;
    onPlay: (level: ChartLevel) => void;
    onClose: () => void;
  }

  let { song, keys, onKeysChange, onPlay, onClose }: VsrgPlayerLevelDialogProps = $props();

  const LEVELS = Object.keys(CHART_LEVEL_BANDS) as ChartLevel[];
  const KEY_COUNTS: VsrgSongKeys[] = [4, 6];
  const returnFocus = untrack(() =>
    typeof document === 'undefined' ? null : document.activeElement
  );

  const levelLabels = $derived({
    easy: t('vsrg_composer:generate.level_easy'),
    normal: t('vsrg_composer:generate.level_normal'),
    hard: t('vsrg_composer:generate.level_hard'),
  });

  const facts = $derived(chartFactsOf(song.id));
  function bestOf(level: ChartLevel) {
    if (facts?.kind !== 'song' || song.id === null) return null;
    return vsrgBestsStore.get(
      vsrgChartId({ kind: 'made', songId: song.id, level, keys }),
      facts.fingerprint
    );
  }
</script>

<DialogFrame
  surface="vsrg-player.choose-level"
  look={{ actions: 'end' }}
  head={{ title: song.name, text: t('vsrg_player:choose_level') }}
  close={{ onclose: onClose, button: true, backdrop: true }}
  modal={{ returnFocus }}
>
  {#snippet icon()}<IconGaugeHigh />{/snippet}
  <div class="vsrg-level-body">
    <div class="vsrg-level-keys" role="group" aria-label={t('vsrg_player:lanes')}>
      {#each KEY_COUNTS as count (count)}
        <AppButton toggled={keys === count} onclick={() => onKeysChange(count)}>
          {t('vsrg_player:keys_count', { keys: count })}
        </AppButton>
      {/each}
    </div>
    <div class="vsrg-level-choices">
      {#each LEVELS as level (level)}
        {@const best = bestOf(level)}
        <AppButton class="vsrg-level-choice" cssVar="accent" onclick={() => onPlay(level)}>
          <span class="vsrg-level-name">{levelLabels[level]}</span>
          {#if best !== null}
            <span class="vsrg-level-best">
              {best.grade}
              {#if best.allPerfect}
                {t('vsrg_player:all_perfect_short')}
              {:else if best.fullCombo}
                {t('vsrg_player:full_combo_short')}
              {/if}
            </span>
          {/if}
        </AppButton>
      {/each}
    </div>
  </div>
</DialogFrame>

<style>
  .vsrg-level-body {
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }

  .vsrg-level-keys {
    display: flex;
    gap: 0.5rem;
  }

  .vsrg-level-choices {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }

  .vsrg-level-choices :global(.vsrg-level-choice) {
    justify-content: space-between;
    width: 100%;
    min-height: 3rem;
    font-size: 1.1rem;
  }

  .vsrg-level-best {
    padding: 0.1rem 0.5rem;
    border-radius: 0.4rem;
    background-color: color-mix(in srgb, currentColor 15%, transparent);
    font-weight: bold;
  }
</style>
