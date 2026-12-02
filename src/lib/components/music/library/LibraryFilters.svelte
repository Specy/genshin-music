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
   * The Song Library's filters, in the page (the owner's choice 6), as a compact tray: the game and
   * the kind share its first line; the Complexity, the length in the Contract's four ranges, the
   * instruments and the categories each have a line of chips, which on a phone held sideways
   * scrolls sideways rather than wrap, so that the first songs stay in view under the open tray.
   * Each is applied as soon as it changes. None chosen in a group means all of it. The game is one
   * choice of two, the rest are chips. With "all games" the other game's instruments are offered
   * too, after its name; without, those still chosen show after it, and any instrument chosen that
   * neither game has (from an address) shows last, so that whatever is chosen is in the tray and
   * can be taken off there. As the tray opens each line that scrolls sideways shows its first
   * chip chosen, the focus staying where it is. The page puts its own line at the foot (`foot`).
   */
  import { tick } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import type { Snippet } from 'svelte';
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
    foot,
  }: {
    view: LibraryView;
    /** The App's own game. */
    game: Game;
    onChange: (view: LibraryView) => void;
    id?: string;
    /** The tray's last line: what the page says of the songs that match, and how to close it. */
    foot?: Snippet;
  } = $props();

  const accent = $derived(ThemeProvider.getValue('accent').toString());
  const other = $derived(GAMES.find((known) => known !== game) ?? game);
  const own = $derived(instrumentsOf(game));
  const others = $derived(instrumentsOf(other).filter((name) => !own.includes(name)));
  /** The other game's instruments shown: all of them with "all games", else those still chosen. */
  const othersShown = $derived(
    view.allGames
      ? offered(others, own.length)
      : others.filter((name) => view.instruments.includes(name))
  );
  /** Instruments chosen that neither game has, as an address may name them. */
  const unknownChosen = $derived(
    view.instruments.filter((name) => !own.includes(name) && !others.includes(name))
  );
  const instrumentsFull = $derived(view.instruments.length >= LIBRARY_INSTRUMENTS_MAX);
  /** Whether every instrument is offered, or only the first few and those chosen. */
  let allInstruments = $state(false);
  const hidden = $derived(own.length + (view.allGames ? others.length : 0) - INSTRUMENTS_FOLDED);
  /**
   * Scrolls a line of chips that scrolls sideways to show its first chip chosen, once, as the tray
   * opens: the line alone moves, never the page, and the focus stays where it is.
   */
  const showFirstChosen: Attachment<HTMLElement> = (line) => {
    // Once the line holds its chips, with no dependency that would run it again.
    void tick().then(() => {
      if (!line.isConnected) return;
      const chosen = line.querySelector<HTMLElement>('.chip-on');
      if (chosen === null || line.scrollWidth <= line.clientWidth) return;
      const box = line.getBoundingClientRect();
      const chip = chosen.getBoundingClientRect();
      if (chip.left >= box.left && chip.right <= box.right) return;
      line.scrollLeft += chip.left - box.left - (box.width - chip.width) / 2;
    });
  };

  /** The instruments offered of `names`: all of them, or the first few and those chosen. */
  function offered(names: readonly string[], from: number): readonly string[] {
    if (allInstruments || hidden <= 0) return names;
    return names.filter(
      (name, index) => index + from < INSTRUMENTS_FOLDED || view.instruments.includes(name)
    );
  }
</script>

{#snippet instrumentChips(names: readonly string[])}
  {#each names as name (name)}
    {@const on = view.instruments.includes(name)}
    <Chip
      {on}
      disabled={!on && instrumentsFull}
      title={!on && instrumentsFull
        ? t('library:instruments_max', { max: LIBRARY_INSTRUMENTS_MAX })
        : undefined}
      onclick={() => onChange({ ...view, instruments: toggledInstrument(view.instruments, name) })}
    >
      {tInstrument(name)}
    </Chip>
  {/each}
{/snippet}

<div class="library-filters" {id} role="group" aria-label={t('library:filters_label')}>
  <div class={['library-filter', 'library-filter-short']}>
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
  <div class={['library-filter', 'library-filter-short']}>
    <span class="library-filter-name">{t('library:kind')}</span>
    <div class="library-chips" {@attach showFirstChosen}>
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
    <div class="library-chips" {@attach showFirstChosen}>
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
    <div class="library-chips" {@attach showFirstChosen}>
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
    <div class="library-chips" {@attach showFirstChosen}>
      {@render instrumentChips(offered(own, 0))}
      {#if othersShown.length > 0}
        <span class="library-filter-game">{APP_NAMES[other]}</span>
        {@render instrumentChips(othersShown)}
      {/if}
      {@render instrumentChips(unknownChosen)}
      {#if hidden > 0}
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
      {/if}
    </div>
  </div>
  <div class="library-filter">
    <span class="library-filter-name">{t('library:categories')}</span>
    <div class="library-chips" {@attach showFirstChosen}>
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
  {#if foot !== undefined}
    <div class="library-filters-foot">{@render foot()}</div>
  {/if}
</div>

<style>
  /* Lines that wrap: the game and the kind side by side where they fit, each other group a line
     of its own, its name in a column so that the chips of every group start in line. */
  .library-filters {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.45rem 1.4rem;
    padding: 0.55rem 0.7rem;
    border: solid 2px var(--secondary);
    border-radius: 0.5rem;
    background-color: var(--primary-darken-10);
    color: var(--primary-text);
  }

  .library-filter {
    display: grid;
    flex: 1 1 100%;
    grid-template-columns: minmax(7rem, max-content) minmax(0, 1fr);
    align-items: start;
    gap: 0.6rem;
    min-width: 0;
  }

  .library-filter-short {
    display: flex;
    flex: 0 1 auto;
    align-items: center;
  }

  /* In line with the first line of chips beside it, however many lines they wrap to. */
  .library-filter-name {
    padding-top: 0.3rem;
    font-size: 0.9rem;
    opacity: 0.85;
    white-space: nowrap;
  }

  .library-filter-short .library-filter-name {
    padding-top: 0;
  }

  .library-chips {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.35rem;
    min-width: 0;
  }

  .library-filter-more {
    flex-shrink: 0;
    padding: 0.2rem 0.3rem;
    border: none;
    background-color: transparent;
    color: inherit;
    font-size: 0.85rem;
    text-decoration: underline;
    text-underline-offset: 0.15em;
    white-space: nowrap;
    cursor: pointer;
  }

  /* The focus rings inside the chips and the buttons, so that a line that scrolls does not cut
     them; on a chip chosen, in its own text colour over the accent. */
  .library-filter-more:focus-visible {
    outline: solid 2px var(--accent);
    outline-offset: -2px;
    border-radius: 0.3rem;
  }

  .library-chips :global(.chip:focus-visible) {
    outline-offset: -2px;
  }

  .library-chips :global(.chip-on:focus-visible) {
    outline-color: var(--accent-text);
  }

  .library-filter-game {
    flex-shrink: 0;
    margin-left: 0.3rem;
    font-size: 0.85rem;
    opacity: 0.8;
    white-space: nowrap;
  }

  .library-filters-foot {
    flex: 1 1 100%;
    min-width: 0;
    padding-top: 0.4rem;
    border-top: solid 1px var(--primary-layer-15);
  }

  /* A phone held sideways: height runs out first, so each group keeps to one line, which scrolls
     sideways, in the accent's thin bar. */
  @media screen and (max-height: 500px) {
    .library-filters {
      gap: 0.35rem 1.4rem;
      padding: 0.45rem 0.6rem;
    }

    .library-chips {
      flex-wrap: nowrap;
      overflow-x: auto;
      padding-bottom: 0.15rem;
      scrollbar-width: thin;
      scrollbar-color: var(--accent) transparent;
    }

    .library-chips :global(.chip) {
      min-height: 1.75rem;
    }

    .library-filter {
      grid-template-columns: minmax(6rem, max-content) minmax(0, 1fr);
    }
  }

  /* A phone held upright: each group's name over its chips. */
  @media screen and (max-width: 560px) {
    .library-filter {
      grid-template-columns: minmax(0, 1fr);
      gap: 0.3rem;
    }

    .library-filter-name {
      white-space: normal;
    }

    .library-filter-short {
      flex: 1 1 100%;
      flex-wrap: wrap;
      gap: 0.3rem 0.6rem;
    }
  }
</style>
