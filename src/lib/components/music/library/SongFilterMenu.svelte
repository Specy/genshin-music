<svelte:options css="injected" />

<script lang="ts">
  /**
   * The Songs panel's Filters: one button at the end of its search field, the Song Library's filter
   * icon with how many filters are on, gold while any is, which opens a panel of them over the list
   * (rather than pushing it down), as the Song Library's own Filters panel (LibraryFilters.svelte)
   * does, in its colours and with its chips. Signed in, where a song is kept (../SongFilters.svelte,
   * placed only then); while the panel lists any Download, where it came from; while it lists any
   * song last edited by the person or by another (songCredits.ts), who that was; and for every song
   * its Complexity and its length, in the Song Library's levels and ranges, worked out from the
   * song (songFacts.svelte.ts) only while one of them is chosen. Chips are OR inside a group and AND
   * across groups and with the search. "Done", Escape and a press outside close it, and the focus
   * goes back to the button. Placed by OriginFilter.svelte, the panel's part of the Song Library.
   *
   * Open, the button and the panel are ONE SHAPE (../../utility/joinedShape.ts, user 2026-12-09),
   * as the "…" menus are with their button: the button's end of the search field, its sides
   * curving out into the panel's top across the gap between them, one glass in one outline. The
   * button is not drawn while it is (it still takes its presses); a copy of its icon is drawn on
   * the shape where it is. The panel grows out of the button as it opens and goes back into it as
   * it closes.
   */
  import { tick } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import IconFilter from '~icons/lucide/funnel';
  import IconPenNib from '~icons/fa6-solid/pen-nib';
  import IconDownload from '~icons/fa6-solid/download';
  import Chip from '../../inputs/Chip.svelte';
  import Tooltip from '../../utility/Tooltip.svelte';
  import JoinedShape from '../../utility/JoinedShape.svelte';
  import {
    joinShape,
    lengthPx,
    rowsSeen,
    runShape,
    SHAPE_CLOSING_MS,
    SHAPE_OPENING_MS,
    shapeCloses,
    shapeOpens,
    type JoinedShape as Shape,
    type JoinedShapeInput,
  } from '../../utility/joinedShape';
  import { hasTooltip } from '../../utility/tooltip';
  import SongFilters from '../SongFilters.svelte';
  import ComplexityMark, { COMPLEXITY_WORDS } from './ComplexityMark.svelte';
  import { songsStore } from '$stores/SongsStore.svelte';
  import { music } from '$lib/music/switch.svelte';
  import { COMPLEXITY_LEVELS, LENGTH_RANGES } from '$lib/music/contract';
  import type { PlaceFilterChoice } from '$lib/music/songPlaces.svelte';
  import { toggled } from '$lib/music/library/view';
  import {
    editedFilter,
    originFilter,
    type EditedFilterChoice,
    type OriginFilterChoice,
  } from '$lib/music/library/ownDownloads.svelte';
  import {
    factsFilter,
    workOut,
    type FactsFilterChoice,
  } from '$lib/music/library/songFacts.svelte';
  import { language, t } from '$i18n/binding.svelte';
  import { closesOnBack } from '$cmp/shell/closesOnBack.svelte';

  let {
    place,
    origin,
    edited,
    facts,
    onPlace,
    onOrigin,
    onEdited,
    onFacts,
    shows,
    downloads,
    edits,
  }: {
    place: PlaceFilterChoice | null;
    origin: OriginFilterChoice | null;
    edited: EditedFilterChoice | null;
    facts: FactsFilterChoice | null;
    onPlace: (choice: PlaceFilterChoice | null) => void;
    onOrigin: (choice: OriginFilterChoice | null) => void;
    onEdited: (choice: EditedFilterChoice | null) => void;
    onFacts: (choice: FactsFilterChoice | null) => void;
    /** Whether the panel lists the song, whatever its search and filters. */
    shows: (id: string) => boolean;
    /** Whether the panel lists any Download: the filter by origin is offered then. */
    downloads: boolean;
    /**
     * Whether the panel lists any song last edited by the person or by another: the filter by who
     * last edited is offered then.
     */
    edits: boolean;
  } = $props();

  const ORIGINS: readonly OriginFilterChoice['value'][] = ['mine', 'downloads'];
  const EDITORS: readonly EditedFilterChoice['value'][] = ['you', 'others'];

  const id = $props.id();
  let open = $state(false);
  /** The panel in the page: open, or going back into its button as it closes. */
  let drawn = $state(false);
  let button = $state<HTMLButtonElement | null>(null);
  /** The button's place at the end of the search field, its rule against what is typed included. */
  let at = $state<HTMLSpanElement | null>(null);
  let panel = $state<HTMLDivElement | null>(null);
  /** What the panel holds, inside its edge: it scrolls, and is clipped to as much as is open. */
  let body = $state<HTMLDivElement | null>(null);
  /**
   * The button and the panel as one shape (joinedShape.ts): what it is drawn from (fit()), how far
   * open it is drawn (0 to 1), the shape so drawn and its last key, so that a measure that changes
   * nothing draws nothing again; the panel's two corners beside the neck; and what stops the shape
   * growing or shrinking while it does (runShape()).
   */
  let shapeAt: JoinedShapeInput | null = null;
  let progress = 1;
  let shape = $state<Shape | null>(null);
  let shapeKey = '';
  let corners = $state({ left: 12, right: 12 });
  let morph: (() => void) | null = null;
  /** The colour of the button's icon before it opened: the shape's copy of it fades from it. */
  let faceFrom = $state('');
  /** How many of the songs listed are still to be worked out for the filter by Complexity and length. */
  let left = $state(0);

  const complexity = $derived(facts?.complexity ?? []);
  const lengths = $derived(facts?.lengths ?? []);
  const playable = $derived(facts?.playable ?? false);
  const chosen = $derived(
    (music.signedIn && place !== null ? 1 : 0) +
      (origin !== null ? 1 : 0) +
      (edited !== null ? 1 : 0) +
      complexity.length +
      lengths.length +
      (playable ? 1 : 0)
  );
  const counts = $derived(new Intl.NumberFormat(language()));

  // The songs listed are worked out while a filter by Complexity or length is on, again as they
  // change; each song once, unless it changed.
  $effect(() => {
    if (facts === null) return;
    const listed = songsStore.songs.filter((song) => song.id !== null && shows(song.id));
    const stop = workOut(listed, (songs) => (left = songs));
    return () => {
      stop();
      left = 0;
    };
  });

  /** Whether the shape grows and shrinks: where motion is welcome. With less of it asked for, the
   *  panel comes and goes at once. */
  function moves(): boolean {
    return (
      typeof requestAnimationFrame === 'function' &&
      !globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    );
  }

  /** Opens the panel, growing out of the button; opened again while it closes, from as far open
   *  as it still is. */
  async function show() {
    if (open) return;
    morph?.();
    morph = null;
    if (!drawn) {
      progress = moves() ? 0 : 1;
      faceFrom = button === null ? '' : getComputedStyle(button).color;
    }
    open = true;
    drawn = true;
    await tick();
    if (!open) return;
    fit();
    if (!moves() || shapeAt === null) {
      draw(1);
      return;
    }
    morph = runShape(progress, 1, SHAPE_OPENING_MS * (1 - progress), shapeOpens, draw, () => {
      morph = null;
      draw(1);
    });
  }

  /** Closes the panel, going back into the button, and takes it out of the page once it has. */
  function hide() {
    if (!open) return;
    open = false;
    morph?.();
    morph = null;
    if (!moves() || shapeAt === null) {
      putAway();
      return;
    }
    morph = runShape(progress, 0, SHAPE_CLOSING_MS * progress, shapeCloses, draw, () => {
      morph = null;
      if (!open) putAway();
    });
  }

  function putAway() {
    drawn = false;
    shapeAt = null;
    shape = null;
    shapeKey = '';
  }

  /**
   * What the shape is drawn from, measured afresh: as the panel opens, and as the panel or the
   * search field change size. The button's end of the field, from its rule to the field's outer
   * edge, the field's border included, which the shape's outline goes over: its top corners as round
   * as the field's end, a tab standing out of the field. The neck curves out only across the gap
   * between the field and the panel, keeping off the field.
   */
  function fit() {
    const field = at?.parentElement;
    if (!at || !field || !panel) {
      shapeAt = null;
      draw(progress);
      return;
    }
    const fieldBox = field.getBoundingClientRect();
    const atBox = at.getBoundingClientRect();
    const panelBox = panel.getBoundingClientRect();
    const panelStyle = getComputedStyle(panel);
    // Both its top corners as round as the field's end: a tab (user, 2026-12-09).
    const round = lengthPx(getComputedStyle(field).borderTopRightRadius, fieldBox.height);
    const input: JoinedShapeInput = {
      button: {
        left: atBox.left,
        top: fieldBox.top,
        right: fieldBox.right,
        bottom: fieldBox.bottom,
      },
      buttonRadius: round,
      panel: {
        left: panelBox.left,
        top: panelBox.top,
        right: panelBox.right,
        bottom: panelBox.bottom,
      },
      up: false,
      border: parseFloat(panelStyle.borderTopWidth) || 0,
      radius: lengthPx(panelStyle.borderBottomLeftRadius, panelBox.height),
      flare: Math.max(0, panelBox.top - fieldBox.bottom),
    };
    const full = joinShape(input, 1);
    shapeAt = full === null ? null : input;
    if (full !== null && (full.cornerLeft !== corners.left || full.cornerRight !== corners.right))
      corners = { left: full.cornerLeft, right: full.cornerRight };
    draw(progress);
  }

  /** The shape drawn `to` open (0 to 1), what the panel holds clipped to it and coming in as it
   *  grows. */
  function draw(to: number) {
    progress = to;
    const next = shapeAt === null ? null : joinShape(shapeAt, to);
    const key = next === null ? '' : JSON.stringify(next);
    if (key !== shapeKey) {
      shapeKey = key;
      shape = next;
    }
    if (body === null) return;
    if (next === null || to >= 1) {
      body.style.removeProperty('clip-path');
      body.style.removeProperty('opacity');
      return;
    }
    // From the body's box, inside the panel's edge.
    const edge = shapeAt?.border ?? 0;
    const inset = [next.hidden.top, next.hidden.right, next.hidden.bottom, next.hidden.left]
      .map((side) => `${Math.max(0, side - edge)}px`)
      .join(' ');
    body.style.clipPath = `inset(${inset})`;
    body.style.opacity = String(rowsSeen(to));
  }

  // Drawn afresh as the panel, the field or the button change size: a filter chosen ("Clear all"
  // comes, and the button its count, which widens it inside a field that keeps its width), the
  // songs being worked out, the window turned.
  $effect(() => {
    const field = at?.parentElement;
    if (!drawn || panel === null || !at || !field || typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(() => fit());
    observer.observe(panel);
    observer.observe(field);
    observer.observe(at);
    return () => observer.disconnect();
  });

  $effect(() => () => morph?.());

  /**
   * The room under the panel's top, to the bottom of what would cut it off, which it keeps to
   * (scrolling inside past it), its shadow's drop short of it (the style's --song-filter-menu-drop):
   * a phone held sideways has little height, and the list under it is in a menu that scrolls on its
   * own, which cuts off whatever reaches past it: the window's bottom, or that menu's.
   */
  const fitRoom: Attachment<HTMLElement> = (node) => {
    const room = () => {
      let bottom = innerHeight;
      for (let around = node.parentElement; around !== null; around = around.parentElement) {
        const style = getComputedStyle(around);
        if (style.overflowY === 'visible') continue;
        // Inside its padding: the side menu's scroller fades its content out across it (App.css).
        bottom = Math.min(
          bottom,
          around.getBoundingClientRect().bottom - parseFloat(style.paddingBottom)
        );
        break;
      }
      const top = node.getBoundingClientRect().top;
      node.style.setProperty('--song-filter-menu-room', `${Math.max(0, bottom - top)}px`);
    };
    room();
    addEventListener('resize', room);
    return () => removeEventListener('resize', room);
  };

  function close() {
    hide();
    button?.focus();
  }

  // Back and Escape close the panel the person opened, as "Done" does.
  const surface = closesOnBack(
    'songs.filters',
    () => open,
    () => close()
  );

  /** Clears every filter; the search stays. "Clear all" goes with them, and the focus to the button. */
  async function clearAll() {
    onPlace(null);
    onOrigin(null);
    onEdited(null);
    onFacts(null);
    await tick();
    if (panel !== null && !panel.contains(document.activeElement)) button?.focus();
  }

  function pressedOutside(event: MouseEvent) {
    if (!open || panel === null) return;
    const path = event.composedPath();
    if (path.includes(panel) || (button !== null && path.includes(button))) return;
    surface.closing('backdrop');
    hide();
    const now = document.activeElement;
    if (now === null || now === document.body || panel.contains(now)) button?.focus();
  }
</script>

<svelte:document onclick={pressedOutside} />

<span class="song-filters-at" bind:this={at}>
  <button
    type="button"
    bind:this={button}
    class={[
      'song-filters-button',
      hasTooltip(true),
      {
        'song-filters-button-on': chosen > 0,
        'song-filters-button-open': open,
        'song-filters-button-shaped': shape !== null,
      },
    ]}
    aria-expanded={open}
    aria-controls={id}
    aria-label={chosen > 0
      ? t('library_song:filters_in_use', { number: counts.format(chosen) })
      : t('library:filters')}
    onclick={() => (open ? hide() : void show())}
  >
    <IconFilter aria-hidden="true" />
    {#if chosen > 0}
      <span class="song-filters-count">{counts.format(chosen)}</span>
    {/if}
    <Tooltip position="left">{t('library:filters')}</Tooltip>
  </button>
</span>

<!-- The button's icon as it is while open, copied onto the shape where the button is. -->
{#snippet face()}
  <span class="song-filters-face">
    <IconFilter aria-hidden="true" />
    {#if chosen > 0}
      <span class="song-filters-count">{counts.format(chosen)}</span>
    {/if}
  </span>
{/snippet}

{#if drawn}
  <div
    class={['song-filter-menu', shape !== null && 'song-filter-menu-shaped']}
    {id}
    role="group"
    aria-label={t('library:filters_label')}
    bind:this={panel}
    style:--song-filter-menu-r-left="{corners.left}px"
    style:--song-filter-menu-r-right="{corners.right}px"
    {@attach fitRoom}
  >
    {#if shape}
      <JoinedShape {shape} {face} {faceFrom} />
    {/if}
    <div class="song-filter-menu-body" bind:this={body}>
      {#if music.on && music.signedIn}
        <SongFilters {place} {onPlace} />
      {/if}
      {#if downloads || origin !== null}
        <div class="song-filter-group" role="group" aria-labelledby="{id}-origin">
          <span class="song-filter-name" id="{id}-origin">{t('library_song:filter_origin')}</span>
          <div class="song-filter-chips">
            {#each ORIGINS as value (value)}
              <Chip
                on={origin?.value === value}
                onclick={() => onOrigin(origin?.value === value ? null : originFilter(value))}
              >
                {#if value === 'mine'}
                  <IconPenNib aria-hidden="true" />
                {:else}
                  <IconDownload aria-hidden="true" />
                {/if}
                {t(value === 'mine' ? 'places:chip_mine' : 'places:chip_downloads')}
              </Chip>
            {/each}
          </div>
        </div>
      {/if}
      {#if edits || edited !== null}
        <div class="song-filter-group" role="group" aria-labelledby="{id}-edited">
          <span class="song-filter-name" id="{id}-edited">
            {t('library_song:filter_last_edited')}
          </span>
          <div class="song-filter-chips">
            {#each EDITORS as value (value)}
              <Chip
                on={edited?.value === value}
                onclick={() => onEdited(edited?.value === value ? null : editedFilter(value))}
              >
                {t(
                  value === 'you' ? 'library_song:filter_by_you' : 'library_song:filter_by_others'
                )}
              </Chip>
            {/each}
          </div>
        </div>
      {/if}
      <div class="song-filter-group" role="group" aria-labelledby="{id}-complexity">
        <span class="song-filter-name" id="{id}-complexity">{t('library:complexity')}</span>
        <div class="song-filter-chips">
          {#each COMPLEXITY_LEVELS as level (level)}
            <Chip
              on={complexity.includes(level)}
              onclick={() =>
                onFacts(
                  factsFilter(toggled(complexity, level, COMPLEXITY_LEVELS), lengths, playable)
                )}
            >
              <ComplexityMark {level} tooltip={false} />
              {t(`library:complexity_level.${COMPLEXITY_WORDS[level]}`)}
            </Chip>
          {/each}
        </div>
      </div>
      <div class="song-filter-group" role="group" aria-labelledby="{id}-length">
        <span class="song-filter-name" id="{id}-length">{t('library:length')}</span>
        <div class="song-filter-chips">
          {#each LENGTH_RANGES as range (range)}
            <Chip
              on={lengths.includes(range)}
              onclick={() =>
                onFacts(factsFilter(complexity, toggled(lengths, range, LENGTH_RANGES), playable))}
            >
              {t(`library:length_range.${range}`)}
            </Chip>
          {/each}
        </div>
      </div>
      <div class="song-filter-group" role="group" aria-labelledby="{id}-playable">
        <span class="song-filter-name" id="{id}-playable">{t('library:playable')}</span>
        <div class="song-filter-chips">
          <Chip on={playable} onclick={() => onFacts(factsFilter(complexity, lengths, !playable))}>
            {t('library:playable_one_instrument')}
          </Chip>
        </div>
      </div>
      <div class="song-filter-foot">
        <span class="song-filter-working" role="status">
          {#if facts !== null && left > 0}
            {t('library_song:filters_working_out', { number: counts.format(left) })}
          {/if}
        </span>
        <div class="song-filter-buttons">
          {#if chosen > 0}
            <button type="button" class="song-filter-clear" onclick={() => void clearAll()}>
              {t('library:clear_all')}
            </button>
          {/if}
          <button type="button" class="song-filter-done" onclick={close}>
            {t('common:done')}
          </button>
        </div>
      </div>
    </div>
  </div>
{/if}

<style>
  /* At the end of the search field, set off from what is typed by a full-height rule and flush
     with the field's top, bottom and right edges. */
  .song-filters-at {
    display: flex;
    flex-shrink: 0;
    align-self: stretch;
    align-items: stretch;
    padding-left: 0;
    border-left: solid 1px color-mix(in srgb, currentColor 25%, transparent);
  }

  /* Edge-to-edge part of the search field, in its colours until a filter is on; its reach past the
     field vertically keeps a comfortable finger target. */
  .song-filters-button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.3rem;
    box-sizing: border-box;
    min-width: 2.35rem;
    height: 100%;
    padding: 0 0.6rem;
    border: none;
    border-radius: 0 0.4rem 0.4rem 0;
    background-color: transparent;
    color: inherit;
    font-size: 1rem;
    cursor: pointer;
    transition:
      background-color 0.15s,
      color 0.15s,
      filter 0.15s;
  }

  .song-filters-button::before {
    content: '';
    position: absolute;
    inset: -0.25rem 0;
  }

  /* Open, shaded and ringed in the field's own text colour. */
  .song-filters-button-open {
    background-color: color-mix(in srgb, currentColor 14%, transparent);
    box-shadow: inset 0 0 0 0.125rem currentColor;
  }

  /* With a filter on: gold, as the Song Library's chosen chip, ringed as well, as the field may be
     drawn in a colour close to the gold (the panel's folders, under the default theme). */
  .song-filters-button-on {
    background-color: var(--icon-color);
    color: var(--icon-color-text);
    box-shadow: inset 0 0 0 0.125rem currentColor;
  }

  /* Drawn by its shape with the panel (fit()), its icon copied there: not seen itself, still
     taking its presses, which reach it through the shape. */
  .song-filters-button.song-filters-button-shaped {
    opacity: 0;
  }

  /* That copy, on the shape where the button is: its icon and count where the button's are (both
     centred in boxes with the same middle), in the accent, as an open "…" menu's button is. */
  .song-filters-face {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.3rem;
    width: 100%;
    height: 100%;
    color: var(--accent);
    font-size: 1rem;
  }

  .song-filters-face .song-filters-count {
    background-color: var(--accent);
    color: var(--accent-text);
  }

  .song-filters-count {
    min-width: 1.125rem;
    padding: 0 0.25rem;
    box-sizing: border-box;
    border-radius: 999px;
    background-color: var(--icon-color-text);
    color: var(--icon-color);
    font-size: 0.75rem;
    font-weight: 800;
    font-variant-numeric: lining-nums tabular-nums;
    line-height: 1.125rem;
    text-align: center;
  }

  .song-filters-button:focus-visible,
  .song-filter-clear:focus-visible,
  .song-filter-done:focus-visible {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  /* Under the search row (the positioned element it is placed in), over the list: a small popover
     with the Song Library's Filters panel's fill and blur (LibraryFilters.svelte), the theme's own
     colour a step darker and without the theme's alpha, a little see-through over a blur of what is
     under it. The two knobs: how much of that colour the fill is, and how much the blur is.
     Its shadow falls only below it, `--song-filter-menu-drop` deep: the menu around it scrolls, and
     cuts off whatever reaches past its sides, which leave no room, and past its bottom, which the
     panel's height keeps that far from (fitRoom). Pulled in by as much as it is blurred, it reaches
     past no side.
     Open, it is one shape with its button (fit(), JoinedShape), which draws its fill, blur, edge
     and shadow round both: its own are for where no shape is drawn. Its two corners beside the
     neck are the shape's. */
  .song-filter-menu {
    --song-filter-menu-fill: 88%;
    --song-filter-menu-blur: 6px;
    --song-filter-menu-drop: 0.75rem;
    --song-filter-menu-bg: color-mix(
      in srgb,
      color-mix(in srgb, rgb(var(--primary-rgb)) 90%, black) var(--song-filter-menu-fill),
      transparent
    );
    --song-filter-menu-radius: 0.75rem;
    --song-filter-menu-shadow: 0 var(--song-filter-menu-drop) 1rem -1rem rgba(0, 0, 0, 0.75);
    position: absolute;
    z-index: 3;
    top: 100%;
    left: 0;
    right: 0;
    box-sizing: border-box;
    margin-top: 0.375rem;
    border: 1px solid var(--secondary);
    border-radius: var(--song-filter-menu-radius);
    background-color: var(--song-filter-menu-bg);
    color: var(--primary-text);
    box-shadow: var(--song-filter-menu-shadow);
    font-size: 0.875rem;
    cursor: auto;
    -webkit-backdrop-filter: blur(var(--song-filter-menu-blur));
    backdrop-filter: blur(var(--song-filter-menu-blur));
  }

  .song-filter-menu-shaped {
    --shape-bg: var(--song-filter-menu-bg);
    --shape-blur: blur(var(--song-filter-menu-blur));
    --shape-edge: var(--secondary);
    --shape-shadow: var(--song-filter-menu-shadow);
    border-color: transparent;
    border-top-left-radius: var(--song-filter-menu-r-left);
    border-top-right-radius: var(--song-filter-menu-r-right);
    background: none;
    box-shadow: none;
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
  }

  /* What it holds, over the shape: it scrolls, inside the panel's edge and corners. */
  .song-filter-menu-body {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 0.55rem;
    box-sizing: border-box;
    max-height: calc(
      max(12rem, calc(var(--song-filter-menu-room, 100vh) - var(--song-filter-menu-drop))) - 2px
    );
    padding: 0.625rem 0.75rem 0.5rem;
    overflow-y: auto;
    overscroll-behavior: contain;
    border-radius: calc(var(--song-filter-menu-radius) - 1px);
  }

  .song-filter-menu-shaped .song-filter-menu-body {
    border-top-left-radius: max(0px, calc(var(--song-filter-menu-r-left) - 1px));
    border-top-right-radius: max(0px, calc(var(--song-filter-menu-r-right) - 1px));
  }

  /* Each group a line, its name small in a column, so that every group's chips start in line. */
  .song-filter-menu :global(.song-filter-group) {
    display: grid;
    grid-template-columns: 4.75rem minmax(0, 1fr);
    align-items: start;
    gap: 0.5rem 0.5rem;
    min-width: 0;
  }

  .song-filter-menu :global(.song-filter-name) {
    padding-top: 0.3125rem;
    color: var(--text-quiet);
    font-size: 0.75rem;
    font-weight: 700;
    line-height: 1.1;
  }

  /* The chips run 0.4rem apart from line to line, the room their reach takes. */
  .song-filter-menu :global(.song-filter-chips) {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem 0.375rem;
    min-width: 0;
  }

  /* Compact pills inside the menu popover. */
  .song-filter-menu :global(.song-filter-chips .chip) {
    gap: 0.35rem;
    min-height: 1.625rem;
    padding: 0 0.55rem;
    font-size: 0.8125rem;
  }

  .song-filter-menu :global(.song-filter-chips .chip::before) {
    inset: -0.2rem 0;
  }

  .song-filter-menu :global(.song-filter-chips .chip-text) {
    gap: 0.35rem;
  }

  /* The foot: the songs still being worked out, then "Clear all" and "Done" on the right, as far
     from the panel's right edge as from its bottom (user, 2026-12-12). It stays in sight at the
     bottom while the panel scrolls. */
  .song-filter-foot {
    position: sticky;
    bottom: -0.5rem;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    margin: -0.25rem -0.75rem -0.5rem;
    padding: 0.375rem 0.5rem 0.5rem 0.75rem;
    border-top: 1px solid color-mix(in srgb, var(--secondary) 80%, transparent);
    background-color: var(--song-filter-menu-bg);
    -webkit-backdrop-filter: blur(var(--song-filter-menu-blur));
    backdrop-filter: blur(var(--song-filter-menu-blur));
  }

  .song-filter-working {
    flex: 1 1 8rem;
    color: var(--text-quiet);
    font-size: 0.75rem;
    font-weight: 700;
    font-variant-numeric: lining-nums;
  }

  .song-filter-buttons {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin-left: auto;
  }

  /* 2.25rem drawn, pressed over 2.75rem. */
  .song-filter-clear,
  .song-filter-done {
    position: relative;
    min-height: 2.25rem;
    padding: 0 0.75rem;
    border: none;
    border-radius: 0.5rem;
    background-color: var(--primary);
    color: var(--primary-text);
    font-family: inherit;
    font-size: 0.875rem;
    font-weight: 700;
    cursor: pointer;
  }

  .song-filter-clear::before,
  .song-filter-done::before {
    content: '';
    position: absolute;
    inset: -0.25rem 0;
  }

  .song-filter-done {
    padding: 0 1rem;
    background-color: var(--accent);
    color: var(--accent-text);
    font-weight: 800;
  }

  @media (hover: hover) {
    .song-filters-button:not(.song-filters-button-on):hover {
      background-color: color-mix(in srgb, currentColor 14%, transparent);
    }

    .song-filters-button-on:hover,
    .song-filter-clear:hover,
    .song-filter-done:hover {
      filter: brightness(1.1);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .song-filters-button {
      transition: none;
    }
  }

  /* A phone held sideways: height runs out first, so each group keeps to one line, which scrolls
     sideways, as the Song Library's panel does: under a finger with no bar, the chip cut at the
     edge says there is more; under a mouse in the accent's thin bar, which it drags. */
  @media screen and (max-height: 500px) {
    .song-filter-menu :global(.song-filter-chips) {
      flex-wrap: nowrap;
      overflow-x: auto;
      margin: -0.2rem 0;
      padding: 0.2rem 0.125rem;
      scrollbar-width: thin;
      scrollbar-color: var(--accent) transparent;
    }

    @media (pointer: coarse) {
      .song-filter-menu :global(.song-filter-chips) {
        scrollbar-width: none;
      }

      .song-filter-menu :global(.song-filter-chips::-webkit-scrollbar) {
        display: none;
      }
    }

    .song-filter-menu :global(.song-filter-chips .chip:focus-visible) {
      outline-offset: -2px;
    }
  }
</style>
