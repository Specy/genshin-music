<script module lang="ts">
  export type VsrgSongSelectType = 'play';
</script>

<script lang="ts">
  import type { Folder } from '$core/Folder';
  import type { SongStorable } from '$core/Songs/Song.svelte';
  import type { VsrgSong } from '$core/Songs/VsrgSong.svelte';
  import { CHART_LEVEL_BANDS, type ChartLevel } from '$core/Songs/vsrgRating';
  import SavedSongRow from '$cmp/SavedSongRow.svelte';
  import IconPlay from '~icons/fa6-solid/play';
  import { songService } from '$core/Services/SongService';
  import { readStoredSong } from '$stores/storageMessages';
  import { vsrgBestsStore, vsrgChartId, type VsrgBest } from '$stores/VsrgBestsStore.svelte';
  import { t } from '$i18n/binding.svelte';
  import {
    chartFactsOf,
    formatChartLength,
    formatChartLevel,
    wantChartFacts,
  } from './chartFacts.svelte';

  let {
    data,
    folders,
    currentSongId,
    functions,
  }: {
    data: SongStorable;
    folders: Folder[];
    currentSongId: string | null;
    functions: {
      onSongSelect: (song: VsrgSong, type: VsrgSongSelectType) => void;
      setMenuVisible: (override: boolean) => void;
      /** A library song is played through a chart made from it: this asks for the level. */
      onPickLevel: (song: SongStorable) => void;
    };
  } = $props();

  const LEVELS = Object.keys(CHART_LEVEL_BANDS) as ChartLevel[];
  const isChart = $derived(data.type === 'vsrg');
  const isLibrarySong = $derived(data.type === 'composed' || data.type === 'recorded');

  // worked out as the row is drawn, which is as its folder opens (chartFacts.svelte.ts)
  $effect(() => {
    wantChartFacts(data);
  });
  const facts = $derived(chartFactsOf(data.id));

  /** A saved chart's best, while the chart is as it was when it was earned. */
  const chartBest = $derived.by(() => {
    if (facts?.kind !== 'chart' || data.id === null) return null;
    return vsrgBestsStore.get(vsrgChartId({ kind: 'saved', songId: data.id }), facts.fingerprint);
  });

  /** A library song's bests, one per level played, the better of its two lane counts. */
  const madeBests = $derived.by(() => {
    if (facts?.kind !== 'song' || data.id === null) return [];
    const songId = data.id;
    const found: { level: ChartLevel; best: VsrgBest }[] = [];
    for (const level of LEVELS) {
      const ofKeys = [4, 6]
        .map((keys) =>
          vsrgBestsStore.get(vsrgChartId({ kind: 'made', songId, level, keys }), facts.fingerprint)
        )
        .filter((best): best is VsrgBest => best !== null)
        .sort((a, b) => b.accuracy - a.accuracy);
      if (ofKeys.length > 0) found.push({ level, best: ofKeys[0] });
    }
    return found;
  });

  const levelLabels = $derived({
    easy: t('vsrg_composer:generate.level_easy'),
    normal: t('vsrg_composer:generate.level_normal'),
    hard: t('vsrg_composer:generate.level_hard'),
  });

  async function openSong() {
    if (isLibrarySong) {
      functions.onPickLevel(data);
      return;
    }
    // A damaged song (its notes gone) is said, and not opened.
    const song = await readStoredSong(() => songService.fromStorableSong(data));
    if (!song) return;
    functions.onSongSelect(song as VsrgSong, 'play');
    functions.setMenuVisible(false);
  }
</script>

<!-- A best as the lane games show one: the grade's letter, and FC or AP when a run of the chart had
     no miss, or nothing under Perfect. Words in the label for a screen reader. -->
{#snippet bestMark(best: VsrgBest, prefix?: string)}
  <span
    class="song-credits-pill vsrg-row-best"
    aria-label={[
      prefix,
      `${t('vsrg_player:grade')} ${best.grade}`,
      best.allPerfect
        ? t('vsrg_player:all_perfect')
        : best.fullCombo
          ? t('vsrg_player:full_combo')
          : undefined,
    ]
      .filter(Boolean)
      .join(', ')}
  >
    {#if prefix}<span class="vsrg-row-best-level" aria-hidden="true">{prefix}</span>{/if}
    <span class="vsrg-row-best-grade" aria-hidden="true">{best.grade}</span>
    {#if best.allPerfect}
      <span class="vsrg-row-best-mark" aria-hidden="true">{t('vsrg_player:all_perfect_short')}</span
      >
    {:else if best.fullCombo}
      <span class="vsrg-row-best-mark" aria-hidden="true">{t('vsrg_player:full_combo_short')}</span>
    {/if}
  </span>
{/snippet}

{#snippet chartDetails()}
  {#if facts?.kind === 'chart'}
    <span class="song-credits-pill vsrg-row-chip"
      >{t('vsrg_player:level', { level: formatChartLevel(facts.rating) })}</span
    >
    <span class="song-credits-pill vsrg-row-chip"
      >{t('vsrg_player:keys_count', { keys: facts.keys })}</span
    >
    <span class="song-credits-pill vsrg-row-chip">{formatChartLength(facts.lengthMs)}</span>
    {#if chartBest !== null}
      {@render bestMark(chartBest)}
    {/if}
  {/if}
{/snippet}

{#snippet songDetails()}
  {#each madeBests as { level, best } (level)}
    {@render bestMark(best, levelLabels[level])}
  {/each}
{/snippet}

{#if isChart}
  <SavedSongRow
    song={data}
    {folders}
    {currentSongId}
    surface="vsrg-player.song-menu"
    onOpen={openSong}
    primaryAction={{ icon: IconPlay, label: t('vsrg_player:play_chart') }}
    details={facts?.kind === 'chart' ? chartDetails : undefined}
  />
{:else if isLibrarySong}
  <SavedSongRow
    song={data}
    {folders}
    {currentSongId}
    surface="vsrg-player.song-menu"
    onOpen={openSong}
    primaryAction={{ icon: IconPlay, label: t('common:play') }}
    details={madeBests.length > 0 ? songDetails : undefined}
  />
{:else}
  <div class="row">{t('menu:invalid_song')}</div>
{/if}

<style>
  /* Pills of the card's bottom strip (SongCredits draws their shape, and takes their room and
     colour from these variables): words alone, so as much room on both sides; the facts muted as
     the credits' words are, the best in the row's own text colour with its grade bold. */
  .vsrg-row-chip,
  .vsrg-row-best {
    --song-credits-pill-pad: 0 0.5rem;
    white-space: nowrap;
  }

  .vsrg-row-chip {
    --song-credits-pill-color: var(--text-quiet);
  }

  .vsrg-row-best-level {
    color: var(--text-quiet);
  }

  .vsrg-row-best-grade {
    font-weight: bold;
  }

  .vsrg-row-best-mark {
    padding: 0 0.25rem;
    border-radius: 0.3rem;
    background-color: var(--accent);
    color: var(--accent-text);
    font-size: 0.7rem;
    font-weight: bold;
  }
</style>
