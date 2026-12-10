<svelte:options css="injected" />

<script module lang="ts">
  import type { Game } from '$lib/music/contract';
  import { gamesMeta } from '$lib/games/registry';
  import type { LibraryView } from '$lib/music/library/view';
  import { COMPLEXITY_WORDS } from './ComplexityMark.svelte';
  import { language, t, tInstrument } from '$i18n/binding.svelte';

  /** The instruments a game's songs are made with, in its menu's order. */
  export function instrumentsOf(game: Game): readonly string[] {
    return gamesMeta[game].gameJson.instruments.list;
  }

  /** A chip of the filters chosen, shown while the panel is closed: pressed, it takes them away. */
  export interface ChosenChip {
    readonly id: string;
    readonly text: string;
    /** The view without this chip's filters. */
    readonly next: LibraryView;
  }

  /**
   * The filters chosen in `view`, a chip for each group that has any, each taking its group away,
   * as the Song Library and the page of one's own Published Songs show them under their search.
   */
  export function chosenChipsOf(view: LibraryView): ChosenChip[] {
    const list = new Intl.ListFormat(language(), { type: 'disjunction' });
    const chips: ChosenChip[] = [];
    // Set by a song's "Show all" of the songs made from it (the study, 3.8), never by the filters.
    if (view.madeFrom !== '')
      chips.push({
        id: 'made-from',
        text: t('library_song:made_from_filter'),
        next: { ...view, madeFrom: '' },
      });
    if (view.allGames)
      chips.push({ id: 'games', text: t('library:all_games'), next: { ...view, allGames: false } });
    if (view.kinds.length > 0)
      chips.push({
        id: 'kinds',
        text: list.format(view.kinds.map((kind) => t(`library:kind_${kind}`))),
        next: { ...view, kinds: [] },
      });
    if (view.playable)
      chips.push({
        id: 'playable',
        text: t('library:playable_on_one'),
        next: { ...view, playable: false },
      });
    if (view.complexity.length > 0)
      chips.push({
        id: 'complexity',
        text: list.format(
          view.complexity.map((level) => t(`library:complexity_level.${COMPLEXITY_WORDS[level]}`))
        ),
        next: { ...view, complexity: [] },
      });
    if (view.lengths.length > 0)
      chips.push({
        id: 'lengths',
        text: list.format(view.lengths.map((range) => t(`library:length_range.${range}`))),
        next: { ...view, lengths: [] },
      });
    if (view.instruments.length > 0)
      chips.push({
        id: 'instruments',
        text: list.format(view.instruments.map(tInstrument)),
        next: { ...view, instruments: [] },
      });
    if (view.categories.length > 0)
      chips.push({
        id: 'categories',
        text: list.format(view.categories.map((category) => t(`library:category.${category}`))),
        next: { ...view, categories: [] },
      });
    return chips;
  }
</script>

<script lang="ts">
  /**
   * The Song Library's filters, as a panel that floats under the row that opens it, over the
   * page's content rather than pushing it down; on a phone, a sheet at the bottom of the screen.
   * Its first line holds the order (Best or Newest), the game (this App's or all games), the kind
   * and the "Playable" chip, which keeps the songs one person can play whole on one instrument and
   * has no name beside it, so that it fits on that line; then a line of chips each for the
   * Complexity, the length in the Contract's four ranges,
   * the instruments and the categories, and a foot with what the page says of the songs that
   * match, "Clear all" and "Done". Each change is applied as soon as it is made. None chosen in a
   * group means all of it; chips are OR inside a group and AND across groups, as the Contract's
   * query is. With "all games" the other game's instruments are offered too, after its name;
   * without, those still chosen show after it, and any instrument chosen that neither game has
   * (from an address) shows last, so that whatever is chosen can be taken off here. On a phone
   * held sideways each line of chips scrolls sideways rather than wrap, and shows its first chip
   * chosen as the panel opens.
   *
   * It opens and closes in a short movement with a fade, and blurs what is under it all the while
   * it is shown; while it leaves, it takes no press and no focus.
   *
   * A page places it, while `open`, inside a positioned element that ends under the button that
   * opens it (`button`): "Done", Escape and a press outside the panel and the button ask it closed
   * (`onClose`), and the focus goes back to the button. `sort` false leaves the order out, for a
   * page whose list has one order; `top` is the page's own line over the groups.
   */
  import { tick, type Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import type { TransitionConfig } from 'svelte/transition';
  import Chip from '../../inputs/Chip.svelte';
  import MultipleOptionSlider from '../../MultipleOptionSlider.svelte';
  import ComplexityMark from './ComplexityMark.svelte';
  import {
    COMPLEXITY_LEVELS,
    GAMES,
    LENGTH_RANGES,
    LIBRARY_INSTRUMENTS_MAX,
    PUBLISHED_KINDS,
    SONG_CATEGORIES,
  } from '$lib/music/contract';
  import { APP_NAMES } from '$lib/music/messages';
  import {
    EMPTY_VIEW,
    filtersChosen,
    toggled,
    toggledInstrument,
    withoutFilters,
  } from '$lib/music/library/view';
  import { closesOnBack } from '$cmp/shell/closesOnBack.svelte';

  /** How many instruments show before "All instruments": a game has dozens. */
  const INSTRUMENTS_FOLDED = 10;
  /** The order and the game as the panel's pill of two, ringed in the accent. */
  const SEGMENTED =
    'height:1.875rem;border-width:2px;background-color:color-mix(in srgb,var(--background) 70%,transparent);font-size:0.875rem;font-weight:700;--slider-option-padding:0 0.875rem';

  /** The window where the panel is a sheet along the bottom: the style's own phone query. */
  const SHEET = 'only screen and (max-width: 920px)';
  /** How long the panel takes to open, and to close. */
  const MOVE_MS = 200;
  /** How long it fades with less motion asked for, where it does not move. */
  const FADE_MS = 120;
  /** Its easing, quick to start and slow to settle; played backwards as it leaves. */
  const easeOut = (t: number) => 1 - (1 - t) ** 3;

  let {
    view,
    game,
    onChange,
    onClose,
    button = null,
    matching,
    sort = true,
    id,
    top,
  }: {
    view: LibraryView;
    /** The App's own game. */
    game: Game;
    onChange: (view: LibraryView) => void;
    /** Asked by "Done", Escape and a press outside: the page closes the panel. */
    onClose: () => void;
    /** The button that opens the panel: a press on it is not outside, and it gets the focus back. */
    button?: HTMLElement | null;
    /** What the foot says of the songs that match; no line when left out. */
    matching?: string;
    /** Whether the panel offers the order of the songs. */
    sort?: boolean;
    id?: string;
    /** The page's own line, over the groups. */
    top?: Snippet;
  } = $props();

  // The accent as its CSS variable, which the first paint's copy of a custom theme (themeCopy.ts)
  // sets too: a colour worked out here would be the default theme's until the App starts.
  const accent = 'var(--accent)';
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
  /** Whether "Clear all" has anything to clear: a chip, the game or the order. */
  const clearable = $derived(filtersChosen(view) > 0 || (sort && view.order !== EMPTY_VIEW.order));
  let panel = $state<HTMLDivElement | null>(null);

  /**
   * Scrolls a line of chips that scrolls sideways to show its first chip chosen, once, as the panel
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

  /**
   * The panel's coming and going: out of the Filters button (the panel's top right) on a desktop,
   * up from the bottom as a sheet, with a fade either way; only the fade with less motion asked
   * for, and at once where the page cannot animate (the test DOM has no Web Animations). One
   * transition both ways, so that Filters pressed while the panel leaves turns it back from where
   * it is. The blur behind it is not part of the movement: it stays as it is.
   */
  function move(node: HTMLElement): TransitionConfig {
    if (typeof node.animate !== 'function') return { duration: 0 };
    if (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
      return { duration: FADE_MS, css: (t) => `opacity:${t}` };
    const sheet = globalThis.matchMedia?.(SHEET).matches ?? false;
    return {
      duration: MOVE_MS,
      easing: easeOut,
      css: (t, u) =>
        sheet
          ? `opacity:${t};transform:translateY(${2 * u}rem)`
          : `opacity:${t};transform:translateY(${-0.5 * u}rem) scale(${0.96 + 0.04 * t})`,
    };
  }

  /** Closes the panel and gives the focus back to the button that opened it. */
  function close() {
    onClose();
    button?.focus();
  }

  // Back and Escape close the panel, which the page draws only while it is open, as "Done" does;
  // a panel on its way out (inert while it leaves) is closed already, and leaves Escape to what is
  // under it.
  const surface = closesOnBack(
    'library.filters',
    () => true,
    () => close(),
    { hidden: () => panel?.inert === true }
  );

  /** Clears every chip, the game and the order; the search stays. Its button goes with them. */
  async function clearAll() {
    onChange({ ...withoutFilters(view), order: EMPTY_VIEW.order });
    await tick();
    if (panel !== null && !panel.contains(document.activeElement)) button?.focus();
  }

  function pressedOutside(event: MouseEvent) {
    const path = event.composedPath();
    // A panel on its way out (inert while it leaves) is closed already.
    if (
      panel === null ||
      panel.inert ||
      path.includes(panel) ||
      (button !== null && path.includes(button))
    )
      return;
    surface.closing('backdrop');
    onClose();
    // The press moved the focus to whatever it pressed; a press on nothing that takes it, or a
    // focus left in the panel, goes back to the button.
    const now = document.activeElement;
    if (now === null || now === document.body || panel.contains(now)) button?.focus();
  }
</script>

<svelte:document onclick={pressedOutside} />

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

<div
  class="library-filters"
  {id}
  role="group"
  aria-label={t('library:filters_label')}
  bind:this={panel}
  transition:move
>
  {@render top?.()}
  <div class="library-filter-line">
    {#if sort}
      <div class={['library-filter-short', 'library-filter-first']}>
        <span class="library-filter-name">{t('library:sort_by')}</span>
        <MultipleOptionSlider
          label={t('library:sort_label')}
          style={SEGMENTED}
          options={[
            { value: 'best', text: t('library:sort_best'), color: accent },
            { value: 'newest', text: t('library:sort_newest'), color: accent },
          ]}
          selected={view.order}
          onChange={(order) => onChange({ ...view, order })}
        />
      </div>
    {/if}
    <div class={['library-filter-short', { 'library-filter-first': !sort }]}>
      <span class="library-filter-name">{t('library:game')}</span>
      <MultipleOptionSlider
        label={t('library:game')}
        style={SEGMENTED}
        options={[
          { value: 'this', text: APP_NAMES[game], color: accent },
          { value: 'all', text: t('library:all_games'), color: accent },
        ]}
        selected={view.allGames ? 'all' : 'this'}
        onChange={(value) => onChange({ ...view, allGames: value === 'all' })}
      />
    </div>
    <div class="library-filter-short">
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
    <div class="library-filter-short">
      <Chip
        on={view.playable}
        title={t('library:playable_hint')}
        onclick={() => onChange({ ...view, playable: !view.playable })}
      >
        {t('library:playable')}
      </Chip>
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
          type="button"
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
  <div class="library-filters-foot">
    {#if matching !== undefined}
      <span class="library-tray-matching">{matching}</span>
    {/if}
    <div class="library-tray-buttons">
      {#if clearable}
        <button type="button" class="library-clear" onclick={() => void clearAll()}>
          {t('library:clear_all')}
        </button>
      {/if}
      <button type="button" class="library-tray-done" onclick={close}>
        {t('common:done')}
      </button>
    </div>
  </div>
</div>

<style>
  /* Floats under the positioned element the page places it in, over what follows. It grows out
     of its top right, where the Filters button is. Its fill takes the theme's primary for its
     colour only (--primary-rgb carries no alpha: a theme whose primary is see-through would
     otherwise multiply into the fill), a step darker, and is see-through by this panel's own
     measure. The two knobs: how much of that colour the fill is, and how much what is under it is
     blurred, from the first frame of the opening to the last of the closing, never animated. */
  .library-filters {
    --library-filters-fill: 88%;
    --library-filters-blur: 6px;
    position: absolute;
    z-index: 2;
    top: 100%;
    left: 0;
    right: 0;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    box-sizing: border-box;
    margin-top: 0.5rem;
    padding: 1rem 1.125rem 0.875rem;
    border: 1px solid var(--secondary);
    border-radius: 0.875rem;
    background-color: color-mix(
      in srgb,
      color-mix(in srgb, rgb(var(--primary-rgb)) 90%, black) var(--library-filters-fill),
      transparent
    );
    color: var(--primary-text);
    box-shadow: 0 1.625rem 3.375rem -1rem rgba(0, 0, 0, 0.85);
    transform-origin: top right;
    -webkit-backdrop-filter: blur(var(--library-filters-blur));
    backdrop-filter: blur(var(--library-filters-blur));
  }

  /* The order, the game and the kind share the first line where they fit; each other group is a
     line of its own, its name in a column as wide as the first name, so that every group's chips
     start in line. */
  .library-filter-line {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: 0.5rem 1.75rem;
  }

  .library-filter-short {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 0.875rem;
    min-width: 0;
  }

  .library-filter {
    display: grid;
    grid-template-columns: 6.75rem minmax(0, 1fr);
    align-items: start;
    gap: 0.5rem 0.875rem;
    min-width: 0;
  }

  .library-filter-name {
    font-size: 0.96875rem;
    font-weight: 700;
    color: var(--text-quiet);
    white-space: nowrap;
  }

  .library-filter .library-filter-name {
    padding-top: 0.3125rem;
    white-space: normal;
  }

  .library-filter-first .library-filter-name {
    flex: 0 0 6.75rem;
  }

  /* The pill's own buttons take the panel's size of a control's words. */
  .library-filters :global(.multiple-option-slider button) {
    font-size: 0.875rem;
    font-weight: 700;
  }

  .library-chips {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem 0.45rem;
    min-width: 0;
  }

  .library-filter-more {
    flex-shrink: 0;
    min-height: 1.875rem;
    padding: 0 0.375rem;
    border: none;
    border-radius: 0.375rem;
    background-color: transparent;
    color: inherit;
    font-size: 0.875rem;
    font-weight: 700;
    text-decoration: underline;
    text-underline-offset: 0.15em;
    white-space: nowrap;
    cursor: pointer;
  }

  .library-filter-game {
    flex-shrink: 0;
    margin-left: 0.3rem;
    color: var(--text-quiet);
    font-size: 0.875rem;
    font-weight: 700;
    white-space: nowrap;
  }

  /* The foot: the songs that match, then "Clear all" and "Done" on the right. */
  .library-filters-foot {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.625rem;
    margin-top: 0.25rem;
    padding-top: 0.75rem;
    border-top: 1px solid color-mix(in srgb, var(--secondary) 80%, transparent);
  }

  .library-tray-matching {
    flex: 1 1 12.5rem;
    color: var(--text-quiet);
    font-size: 0.96875rem;
    font-weight: 700;
    font-variant-numeric: lining-nums;
  }

  .library-tray-buttons {
    display: flex;
    align-items: center;
    gap: 0.625rem;
    margin-left: auto;
  }

  .library-clear,
  .library-tray-done {
    min-height: 2.75rem;
    padding: 0 1rem;
    border: none;
    border-radius: 0.625rem;
    background-color: var(--primary);
    color: var(--primary-text);
    font-size: 1rem;
    font-weight: 700;
    cursor: pointer;
  }

  .library-tray-done {
    padding: 0 1.5rem;
    background-color: var(--accent);
    color: var(--accent-text);
    font-weight: 800;
  }

  .library-clear:focus-visible,
  .library-tray-done:focus-visible,
  .library-filter-more:focus-visible {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  @media (hover: hover) {
    .library-clear:hover,
    .library-tray-done:hover {
      filter: brightness(1.1);
    }
  }

  /* A phone: a sheet along the bottom of the screen, clear of the rail, that scrolls inside. */
  @media only screen and (max-width: 920px) {
    .library-filters {
      position: fixed;
      z-index: 20;
      top: auto;
      left: calc(var(--page-rail, 0rem) + 0.5rem);
      right: 0.5rem;
      bottom: 0.5rem;
      max-height: calc(100dvh - 1rem);
      overflow-y: auto;
      overscroll-behavior: contain;
      margin-top: 0;
      padding: 0.875rem 0.875rem 0.75rem;
    }

    .library-filters-foot {
      position: sticky;
      bottom: -0.75rem;
      margin: 0.25rem -0.875rem -0.75rem;
      padding: 0.625rem 0.875rem 0.75rem;
      background-color: var(--primary-darken-10);
    }
  }

  /* Upright, the rail is the bar along the bottom: the sheet stands on it, and each group's name
     goes over its chips. */
  @media only screen and (max-width: 920px) and (orientation: portrait) {
    .library-filters {
      left: 0.5rem;
      bottom: calc(var(--menu-size) + 0.5rem);
      max-height: calc(100dvh - var(--menu-size) - 1.5rem);
    }

    .library-filter {
      grid-template-columns: minmax(0, 1fr);
      gap: 0.375rem;
    }

    .library-filter .library-filter-name {
      padding-top: 0;
    }

    .library-filter-first .library-filter-name {
      flex-basis: auto;
    }

    .library-filter-short {
      flex: 1 1 100%;
      flex-direction: column;
      align-items: flex-start;
      gap: 0.375rem;
    }
  }

  /* A phone held sideways: height runs out first, so each group keeps to one line, which scrolls
     sideways: under a finger with no bar, the chip cut at the edge says there is more; under a
     mouse in the accent's thin bar, which it drags. */
  @media screen and (max-height: 500px) {
    .library-filters {
      gap: 0.375rem;
    }

    .library-chips {
      flex-wrap: nowrap;
      overflow-x: auto;
      padding: 0.125rem 0.125rem 0.25rem;
      scrollbar-width: thin;
      scrollbar-color: var(--accent) transparent;
    }

    @media (pointer: coarse) {
      .library-chips {
        scrollbar-width: none;
      }

      .library-chips::-webkit-scrollbar {
        display: none;
      }
    }

    .library-chips :global(.chip:focus-visible) {
      outline-offset: -2px;
    }
  }
</style>
