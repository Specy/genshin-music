<svelte:options css="injected" />

<script module lang="ts">
  import type { Game } from '$lib/music/contract';
  import { gamesMeta } from '$lib/games/registry';

  /** The instruments a game's songs are made with, in its menu's order. */
  export function instrumentsOf(game: Game): readonly string[] {
    return gamesMeta[game].gameJson.instruments.list;
  }
</script>

<script lang="ts">
  /**
   * The Song Library's filters, in the page (the owner's choice 6): the game, the kind, the
   * Complexity, the length in the Contract's four ranges, the instruments, and the categories,
   * each applied as soon as it changes. None chosen in a group means all of it. The game is one
   * choice of two, the rest are chips. With "all games" the other game's instruments are offered
   * too, under its name.
   */
  import Chip from '../../inputs/Chip.svelte';
  import MultipleOptionSlider from '../../MultipleOptionSlider.svelte';
  import ComplexityMark, { COMPLEXITY_WORDS } from './ComplexityMark.svelte';
  import { ThemeProvider } from '$core/theme/ThemeProvider.svelte';
  import {
    COMPLEXITY_LEVELS,
    GAMES,
    LENGTH_RANGES,
    LIBRARY_INSTRUMENTS_MAX,
    PUBLISHED_KINDS,
    SONG_CATEGORIES,
  } from '$lib/music/contract';
  import { APP_NAMES } from '$lib/music/messages';
  import { toggled, toggledInstrument, type LibraryView } from '$lib/music/library/view';
  import { language, t, tInstrument } from '$i18n/binding.svelte';

  /** How many instruments show before "All instruments": a game has dozens. */
  const INSTRUMENTS_FOLDED = 10;

  let {
    view,
    game,
    onChange,
    id,
  }: {
    view: LibraryView;
    /** The App's own game. */
    game: Game;
    onChange: (view: LibraryView) => void;
    id?: string;
  } = $props();

  const accent = $derived(ThemeProvider.getValue('accent').toString());
  const other = $derived(GAMES.find((known) => known !== game) ?? game);
  const own = $derived(instrumentsOf(game));
  const others = $derived(instrumentsOf(other).filter((name) => !own.includes(name)));
  const instrumentsFull = $derived(view.instruments.length >= LIBRARY_INSTRUMENTS_MAX);
  /** Whether every instrument is offered, or only the first few and those chosen. */
  let allInstruments = $state(false);
  const hidden = $derived(own.length + (view.allGames ? others.length : 0) - INSTRUMENTS_FOLDED);
  /** The instruments offered of `names`: all of them, or the first few and those chosen. */
  function offered(names: readonly string[], from: number): readonly string[] {
    if (allInstruments || hidden <= 0) return names;
    return names.filter(
      (name, index) => index + from < INSTRUMENTS_FOLDED || view.instruments.includes(name)
    );
  }
</script>

{#snippet instrumentChips(names: readonly string[])}
  <div class="library-chips">
    {#each names as name (name)}
      {@const on = view.instruments.includes(name)}
      <Chip
        {on}
        disabled={!on && instrumentsFull}
        title={!on && instrumentsFull
          ? t('library:instruments_max', { max: LIBRARY_INSTRUMENTS_MAX })
          : undefined}
        onclick={() =>
          onChange({ ...view, instruments: toggledInstrument(view.instruments, name) })}
      >
        {tInstrument(name)}
      </Chip>
    {/each}
  </div>
{/snippet}

<div class="library-filters" {id} role="group" aria-label={t('library:filters_label')}>
  <div class="library-filter">
    <span class="library-filter-name">{t('library:game')}</span>
    <MultipleOptionSlider
      label={t('library:game')}
      style="min-height:1.9rem;--slider-option-padding:0.2rem 0.9rem"
      options={[
        { value: 'this', text: APP_NAMES[game], color: accent },
        { value: 'all', text: t('library:all_games'), color: accent },
      ]}
      selected={view.allGames ? 'all' : 'this'}
      onChange={(value) => onChange({ ...view, allGames: value === 'all' })}
    />
  </div>
  <div class="library-filter">
    <span class="library-filter-name">{t('library:kind')}</span>
    <div class="library-chips">
      {#each PUBLISHED_KINDS as kind (kind)}
        <Chip
          on={view.kinds.includes(kind)}
          onclick={() => onChange({ ...view, kinds: toggled(view.kinds, kind, PUBLISHED_KINDS) })}
        >
          {t(`library:kind_${kind}`)}
        </Chip>
      {/each}
    </div>
  </div>
  <div class="library-filter">
    <span class="library-filter-name">{t('library:complexity')}</span>
    <div class="library-chips">
      {#each COMPLEXITY_LEVELS as level (level)}
        <Chip
          on={view.complexity.includes(level)}
          onclick={() =>
            onChange({
              ...view,
              complexity: toggled(view.complexity, level, COMPLEXITY_LEVELS),
            })}
        >
          <ComplexityMark {level} tooltip={false} />
          {t(`library:complexity_level.${COMPLEXITY_WORDS[level]}`)}
        </Chip>
      {/each}
    </div>
  </div>
  <div class="library-filter">
    <span class="library-filter-name">{t('library:length')}</span>
    <div class="library-chips">
      {#each LENGTH_RANGES as range (range)}
        <Chip
          on={view.lengths.includes(range)}
          onclick={() =>
            onChange({ ...view, lengths: toggled(view.lengths, range, LENGTH_RANGES) })}
        >
          {t(`library:length_range.${range}`)}
        </Chip>
      {/each}
    </div>
  </div>
  <div class="library-filter">
    <span class="library-filter-name">{t('library:instruments')}</span>
    <div class="library-filter-groups">
      {@render instrumentChips(offered(own, 0))}
      {#if view.allGames && offered(others, own.length).length > 0}
        <span class="library-filter-game">{APP_NAMES[other]}</span>
        {@render instrumentChips(offered(others, own.length))}
      {/if}
      {#if hidden > 0}
        <div>
          <button
            class="library-filter-more"
            aria-expanded={allInstruments}
            onclick={() => (allInstruments = !allInstruments)}
          >
            {allInstruments
              ? t('library:instruments_fewer')
              : t('library:instruments_all', {
                  number: new Intl.NumberFormat(language()).format(
                    own.length + (view.allGames ? others.length : 0)
                  ),
                })}
          </button>
        </div>
      {/if}
    </div>
  </div>
  <div class="library-filter">
    <span class="library-filter-name">{t('library:categories')}</span>
    <div class="library-chips">
      {#each SONG_CATEGORIES as category (category)}
        <Chip
          on={view.categories.includes(category)}
          onclick={() =>
            onChange({
              ...view,
              categories: toggled(view.categories, category, SONG_CATEGORIES),
            })}
        >
          {t(`library:category.${category}`)}
        </Chip>
      {/each}
    </div>
  </div>
</div>

<style>
  .library-filters {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    padding: 0.7rem;
    border: solid 2px var(--secondary);
    border-radius: 0.5rem;
    background-color: var(--primary-darken-10);
    color: var(--primary-text);
  }

  .library-filter {
    display: grid;
    grid-template-columns: 7.5rem minmax(0, 1fr);
    align-items: start;
    gap: 0.6rem;
  }

  .library-filter-name {
    padding-top: 0.35rem;
    font-size: 0.9rem;
    opacity: 0.85;
    overflow-wrap: anywhere;
  }

  .library-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
  }

  .library-filter-groups {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }

  .library-filter-more {
    padding: 0.2rem 0.3rem;
    border: none;
    background-color: transparent;
    color: inherit;
    font-size: 0.85rem;
    text-decoration: underline;
    text-underline-offset: 0.15em;
    cursor: pointer;
  }

  .library-filter-more:focus-visible {
    outline: solid 2px var(--accent);
    outline-offset: 2px;
  }

  .library-filter-game {
    font-size: 0.85rem;
    opacity: 0.8;
  }

  /* A phone held upright: each group's name over its chips. */
  @media screen and (max-width: 560px) {
    .library-filter {
      grid-template-columns: minmax(0, 1fr);
      gap: 0.3rem;
    }

    .library-filter-name {
      padding-top: 0;
    }
  }
</style>
