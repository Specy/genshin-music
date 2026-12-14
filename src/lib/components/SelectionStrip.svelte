<script lang="ts">
  /**
   * The strip of a Songs Panel while it is selecting (CONTEXT.md, "Selection"), under its search
   * and held at the top of the panel as the list scrolls: a bar of its own, laid out as a song's
   * row is. The button that ends the Selection comes first, then how many songs are ticked, then
   * "Select all" (which reads "Select none" once every listed song is ticked), and last the "⋯"
   * menu of what can be done with them, where a row's own "⋯" is. An action that finished ends the
   * Selection too; one cancelled or failed keeps it, with its ticks.
   */
  import IconXmark from '~icons/fa6-solid/xmark';
  import SongActionButton from './inputs/SongActionButton.svelte';
  import FloatingDropdown from './utility/FloatingDropdown.svelte';
  import FaEllipsisH from './icons/FaEllipsisH.svelte';
  import SelectionActions from './SelectionActions.svelte';
  import type { SongSelection } from './songSelection.svelte';
  import type { TickedSong } from './songSelectionActions';
  import { ThemeProvider } from '$core/theme/ThemeProvider.svelte';
  import { language, t } from '$i18n/binding.svelte';

  let {
    selection,
    listed,
    songs,
  }: {
    selection: SongSelection;
    /** The IDs of the songs the panel lists now, in every folder, open or closed. */
    listed: readonly string[];
    /** The ticked songs that still exist. */
    songs: readonly TickedSong[];
  } = $props();

  let busy = $state(false);
  // The colour of a song row's own buttons, on the bar's colour, which is a row's.
  const buttonStyle = $derived(
    `background-color:${ThemeProvider.layer('primary', 0.15).toString()}`
  );
  const count = $derived(new Intl.NumberFormat(language()).format(songs.length));
  const allTicked = $derived(listed.length > 0 && listed.every((id) => selection.has(id)));

  function selectAll() {
    if (allTicked) selection.setMany([...selection.ticked], false);
    else selection.setMany(listed, true);
  }

  async function run(action: () => Promise<boolean>) {
    if (busy) return;
    busy = true;
    // The Selection the action was started from: closed meanwhile, and maybe another started
    // since, it is not the one to end once the action finishes.
    const started = selection.generation;
    try {
      if ((await action()) && selection.generation === started) selection.close();
    } finally {
      busy = false;
    }
  }
</script>

<div class="selection-strip">
  <div class="selection-strip-bar">
    <SongActionButton
      class="selection-strip-close"
      style="margin:0;{buttonStyle}"
      ariaLabel={t('menu:stop_selecting')}
      tooltip={t('menu:stop_selecting')}
      onclick={() => selection.close()}
    >
      <IconXmark />
    </SongActionButton>
    <span class="selection-strip-count" aria-live="polite">
      {t('menu:selected_count', { number: count })}
    </span>
    <button
      class="song-button selection-strip-all"
      style={buttonStyle}
      disabled={listed.length === 0}
      onclick={selectAll}
    >
      {allTicked ? t('menu:select_none') : t('menu:select_all')}
    </button>
    <FloatingDropdown
      surface="songs.selection-menu"
      Icon={FaEllipsisH}
      style={buttonStyle}
      tooltip={t('menu:selection_actions')}
    >
      <SelectionActions {songs} {busy} run={(action) => void run(action)} />
    </FloatingDropdown>
  </div>
</div>

<style>
  /* Held at the top of the panel's scrolling area while the list scrolls under it, on the panel's
     own surface made opaque, so that no row shows through it or around the bar's corners: the
     menu's colour over the page's, as the panel is, with no alpha of its own (a theme may give
     its menu colour one).
     It stops at the very top of the scrolling area, so no row is seen scrolling past above it (user,
     2026-12-09): a sticky box's offset counts from inside the scroller's padding, which is the side
     menu's top band (`--side-menu-pad-y`), so it is held that much above. While it is there the
     band no longer fades (App.css, `.panel-content-wrapper:has(.selection-strip)`). */
  .selection-strip {
    position: sticky;
    top: calc(var(--side-menu-pad-y, 0rem) * -1);
    z-index: 2;
    margin-top: 0.4rem;
    padding: 0.2rem 0 0.4rem;
    background-color: color-mix(
      in srgb,
      rgb(var(--menu-background-rgb)) 90%,
      rgb(var(--background-rgb))
    );
  }

  /* Without color-mix (Safari before 16.2) the strip would be drawn see-through over the rows
     scrolling under it: it takes the menu's colour. */
  @supports not (color: color-mix(in srgb, red, red)) {
    .selection-strip {
      background-color: rgb(var(--menu-background-rgb));
    }
  }

  /* The bar itself: a song row's colour, corners and padding, so that it reads as an element of
     its own over the list, with its buttons where a row's are. */
  .selection-strip-bar {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    padding: 0.4rem;
    border-radius: 0.4rem;
    background-color: rgb(var(--primary-rgb));
    color: var(--primary-text);
    box-shadow: 0 0.15rem 0.4rem rgba(0, 0, 0, 0.25);
  }

  .selection-strip-count {
    flex: 1;
    min-width: 0;
    margin-left: 0.2rem;
    font-size: 1rem;
    font-variant-numeric: lining-nums tabular-nums;
  }

  /* As tall as the buttons beside it, which are a song row's; as wide as its words. */
  .selection-strip-all {
    width: auto;
    margin: 0;
    padding: 0 0.7rem;
    font-family: inherit;
    white-space: nowrap;
  }

  .selection-strip-all:disabled {
    opacity: 0.5;
    cursor: default;
  }
</style>
