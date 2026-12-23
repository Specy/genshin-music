<script module lang="ts">
  import type { Component } from 'svelte';
  import NoteLabel, { type NoteLabelValue } from '$cmp/NoteLabel.svelte';

  /** One choice of an AppSelect. */
  export interface AppSelectOption<T> {
    value: T;
    /** What the person reads, in the list and on the select while it is the one picked. */
    label: string;
    /** Drawn before the label, on the select too while picked: an icon, or text such as a flag. */
    icon?: Component | string;
    /** The icon's size, where icons beside each other must be sized by their ink (inkFit.ts). */
    iconStyle?: string;
    /** Labels drawn on three of the App's round notes after the label: what picking it shows. */
    preview?: readonly NoteLabelValue[];
    disabled?: boolean;
    /** In a grid, a whole row of it (the "use the song's pitch" choice above the twelve pitches). */
    wide?: boolean;
    /** A small square of this colour before the label: what it is drawn in (a sheet's layer). */
    swatch?: string;
    /** Quieter words after the label, at the row's end (a layer's instrument). */
    detail?: string;
  }

  /** Options under a heading of their own, a group for screen readers. */
  export interface AppSelectGroup<T> {
    group: string;
    options: readonly AppSelectOption<T>[];
  }

  export type AppSelectItem<T> = AppSelectOption<T> | AppSelectGroup<T>;

  /** Pixels left free between a list and the edge of the room it may cover (anchoredLayers.ts). */
  const MARGIN = 8;
  /** The least a list shortened to fit is tall, in pixels: a row or two, whatever the screen. */
  const MIN_BOUND = 96;
  /** Between a list and its select, in pixels, where the list floats instead of joining it. */
  const GAP = 6;
  /** A side of a list the room's edge moved within this many pixels of its select's side is lined
   *  up with it: a hair apart, the two edges read as a step. */
  const ALIGN = 2;
  /** The list's padding, in pixels (its CSS): the options' words start this much less inset. */
  const LIST_PAD = 4;
  /** Between a menu's row's list and the menu's scroll thumb beside it (anchorBox()), in pixels. */
  const THUMB_GAP = 3;
  /** How long the list takes to unroll, in ms. */
  const OPENING_MS = 110;
  /** How long a round select's list takes to fold back into it as it closes (fold()), in ms. */
  const CLOSING_MS = 130;
  /** How many options Page Up and Page Down move. */
  const PAGE = 8;
  /** How long the letters typed to find an option are read as one word, in ms. */
  const TYPED_WORD_MS = 650;
</script>

<script lang="ts" generics="T">
  import { flushSync, untrack } from 'svelte';
  import type { ClassValue } from 'svelte/elements';
  import IconChevronDown from '~icons/lucide/chevron-down';
  import IconChecked from '~icons/lucide/square-check';
  import IconUnchecked from '~icons/lucide/square';
  import { closesOnBack, type SurfaceName } from '$cmp/shell/closesOnBack.svelte';
  import {
    anchorPin,
    freeRoom,
    glassBlurs,
    inClosedPanel,
    openOver,
    released,
    topCover,
    type AnchoredLayer,
    type TopCover,
  } from '$cmp/utility/anchoredLayers';
  import JoinedShape from '$cmp/utility/JoinedShape.svelte';
  import ScrollThumb from '$cmp/utility/ScrollThumb.svelte';
  import { edgeFades } from '$cmp/utility/edgeFade';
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
    type ShapeShade,
  } from '$cmp/utility/joinedShape';

  // THE APP'S SELECT, in place of the browser's <select>: the closed select keeps the App's
  // control look, and its list is the App's too, drawn in the browser's top layer (a manual
  // popover) and placed in the window's pixels where it fits.
  //
  // - Attached: the open list grows out of its select, exactly as wide as it (long options wrap),
  //   below it where it fits, above where only that fits, else on the side with more room, shorter
  //   and scrolling. Where `fitContent` lets it grow wider than a narrow select (the Player's
  //   speed), it is centred on the select, kept inside the room, and still joined: the select and
  //   it are drawn as one shape (fitShape()), the select's sides curving out into its edge. It
  //   floats as a card of its own only where it could not stay joined: its select runs past the
  //   screen's edge or the rail (freeRoom).
  // - The picked option is a nudge of the accent and bold words; no check mark takes width.
  // - Glass from the first frame where the App's glass blurs. It opens by unrolling from its
  //   select (a clip that grows away from it) while only the options inside slide in: the blurred
  //   surface never moves, scales or fades.
  // - WAI-ARIA's select-only combobox: the focus stays on the select, which points at the option
  //   the keys are on (aria-activedescendant). Back and Escape close it (closesOnBack); a press
  //   beside it closes it; one list or menu is open at a time, but for the menu it sits in.
  // - SEVERAL PICKED AT ONCE where it is given `picks` (the Sheet Visualizer's layers): each option
  //   a tick box, a press or Enter or Space ticks or unticks one and the list stays open, and the
  //   select says `summary` in the place of an option's label. `value` and `onChange` go unread.
  let {
    value,
    options,
    onChange,
    picks,
    onPicks,
    summary = '',
    glyph,
    glyphStyle,
    surface,
    label,
    labelledby,
    id,
    disabled = false,
    variant = 'field',
    layout = 'list',
    columns = 4,
    previewInTrigger = false,
    fitContent = false,
    listMaxHeight,
    align = 'center',
    placeholder = '',
    style = '',
    class: cls = '',
  }: {
    value?: T;
    options: readonly AppSelectItem<T>[];
    /** Called with a newly picked value; picking the one already picked calls nothing. */
    onChange?: (value: T) => void;
    /** The values picked, where several may be: see SEVERAL PICKED AT ONCE above. */
    picks?: readonly T[];
    /** Called with the values picked once one is ticked or unticked, in the options' order. */
    onPicks?: (values: T[]) => void;
    /** What the select says where several may be picked ("Layers: 2 of 3"). */
    summary?: string;
    /** The select's own icon, before what it says, where no option picked gives one (Layers). */
    glyph?: Component;
    /** The glyph's size, where icons must be sized by their ink (inkFit.ts). */
    glyphStyle?: string;
    /** Its name in the counts of what opens over the pages (closesOnBack), read once. */
    surface: SurfaceName;
    /** Its name where nothing on the page names it; else `labelledby`, or a <label> around it. */
    label?: string;
    /** The id of what names it on the page. */
    labelledby?: string;
    id?: string;
    disabled?: boolean;
    /**
     * `field`, the App's control; `row`, a line of a FloatingDropdown menu, no surface of its own;
     * `compact`, the Player's speed: centred, no chevron; `bare`, inside a field drawn around it;
     * `round`, an icon button's circle (the Zen Keyboard's), its `glyph` alone where it has one,
     * else the picked option's label, its list always a card of its own under it; `square`, the
     * same as the App's square icon buttons are drawn (the Player's).
     */
    variant?: 'field' | 'row' | 'compact' | 'bare' | 'round' | 'square';
    /** `grid`: the options as keys, `columns` to a row at most, as wide as the select (pitches). */
    layout?: 'list' | 'grid';
    columns?: number;
    /** Draws the picked option's preview on the select too. */
    previewInTrigger?: boolean;
    /** Lets the list grow wider than its select where its options need it; it floats then. */
    fitContent?: boolean;
    /** The tallest its list may be (a CSS length in px or rem), the room allowing: else as tall as
     *  its options, or the room where they are taller. */
    listMaxHeight?: string;
    /**
     * Where a list wider than its select lines up with it: centred on it (`center`), or its side
     * at the select's start (`start`, its left in a left-to-right page) or end (`end`) running
     * straight on from the select's (user, 2026-12-10), the room's edge allowing.
     */
    align?: 'center' | 'start' | 'end';
    /** Shown on the select while its value is none of the options. */
    placeholder?: string;
    style?: string;
    class?: ClassValue;
  } = $props();

  const uid = $props.id();

  interface Entry {
    option: AppSelectOption<T>;
    index: number;
  }
  interface Section {
    heading: string | null;
    entries: Entry[];
  }

  // The options as they are drawn: loose ones, and groups under their headings; numbered through.
  const sections = $derived.by(() => {
    const drawn: Section[] = [];
    let loose: Section | null = null;
    let index = 0;
    for (const item of options) {
      if ('group' in item) {
        loose = null;
        drawn.push({
          heading: item.group,
          entries: item.options.map((option) => ({ option, index: index++ })),
        });
      } else {
        if (loose === null) {
          loose = { heading: null, entries: [] };
          drawn.push(loose);
        }
        loose.entries.push({ option: item, index: index++ });
      }
    }
    return drawn;
  });
  const entries = $derived(sections.flatMap((section) => section.entries));
  const grouped = $derived(sections.some((section) => section.heading !== null));
  const multiple = $derived(picks !== undefined);
  const isPick = (candidate: T) =>
    picks !== undefined
      ? picks.some((one) => Object.is(one, candidate))
      : Object.is(candidate, value);
  /** The option picked, or the first of those picked where several may be. */
  const pickedIndex = $derived(entries.findIndex((entry) => isPick(entry.option.value)));
  const picked = $derived(multiple ? undefined : entries[pickedIndex]?.option);
  /** An icon button's select, round or square: one behaviour, drawn as either (its CSS). */
  const iconButton = $derived(variant === 'round' || variant === 'square');
  /** An icon button's select with a glyph shows the glyph alone, its value read out not drawn. */
  const glyphOnly = $derived(iconButton && glyph !== undefined);
  /** Where several may be picked, the rows of a list are one column (app-select-option-stacked). */
  const stacked = $derived(multiple && layout === 'list' && entries.length > 1);
  const optionId = (index: number) => `${uid}-option-${index}`;

  let open = $state(false);
  /** Hidden under one of the App's dialogs opened over it (anchoredLayers.ts), still open. */
  let covered = $state(false);
  /** The option the keys or the mouse are on, -1 for none. */
  let active = $state(-1);
  let glass = $state(false);
  /** The side of its select the list opened on, and whether it is joined to it there. */
  let side = $state<'down' | 'up'>('down');
  /**
   * What covers its select's top as it scrolls (topCover(), found as it opens): a sticky header,
   * the top of the panel it scrolls in. Opening down, the list goes UNDER it with its select, cut
   * off where it ends, and closes once all of it is under it: it scrolls past it as the page does.
   * Opening up, towards it, the list stays over it, and closes once its select is under it (user,
   * 2026-12-10), as a "…" menu does (FloatingDropdown).
   */
  let coverTop: (() => TopCover) | null = null;
  /** How far down a list not drawn as one shape is cut off (cutPlain()), in pixels from its box's
   *  top; 0, not at all. */
  let plainCut = $state(0);
  /** What the header it goes under draws below its edge, drawn over the list there (ShapeShade). */
  let shade = $state<ShapeShade | null>(null);
  let glassLayer = $state<HTMLDivElement>();
  let frameLayer = $state<HTMLDivElement>();
  /** A menu's row's outline over the row, the list open (the collar, its CSS's). */
  let collar = $state<HTMLDivElement>();
  /** The collar's height, the row's and its outline's, in pixels; as written (`--row-h`). */
  let collarHeight = 0;
  let joined = $state(true);
  let fadeTop = $state(false);
  let fadeBottom = $state(false);
  /** The scroll thumb (ScrollThumb), measured again as the list scrolls (updateFade()). */
  let thumb = $state<ScrollThumb>();

  let trigger = $state<HTMLButtonElement>();
  let triggerIcon = $state<HTMLSpanElement>();
  let valueText = $state<HTMLSpanElement>();
  let pop = $state<HTMLDivElement>();
  /** The list's box as it opens and closes (unroll(), fold()): its surface, edge, options and
   *  thumb, without its shape with its select (fitShape()), which is drawn afresh as it grows. */
  let body = $state<HTMLDivElement>();
  let list = $state<HTMLDivElement>();
  let rail = $state<HTMLDivElement>();
  /** A list folding away as it closes (fold()), a round select's or one drawn as one shape with
   *  its select: still drawn, and taking no presses, until it has. */
  let closing = $state(false);
  let folding: Animation[] = [];
  /**
   * Whether the options are drawn: from the first sign the list is about to open (the pointer over
   * the select, a finger on it, the focus on it), so that the press itself only shows and places a
   * list already drawn. They stay drawn after.
   */
  let prepared = $state(false);
  /** The opening's animation while it runs: the per-frame placing waits until it is over. */
  let opening: Animation | null = null;

  // Back, Escape: what closes what is open over the page, this list among it.
  const counted = closesOnBack(
    untrack(() => surface),
    () => open,
    () => close()
  );

  // This list as the one-open rule sees it: whatever it holds is above it, not instead of it.
  const layer: AnchoredLayer = {
    close: () => close(),
    holds: (node) => pop?.contains(node) ?? false,
    element: () => pop,
    // Shown again by the per-frame placing below, once the dialog's closing has been drawn.
    setCovered: (hidden) => {
      covered = hidden;
      if (hidden) hidePop();
    },
  };

  /** Where the list was last put, so that a frame that moves nothing writes nothing (place()); its
   *  place in the window is the pin's, which follows a scroll under its select on its own. */
  let placed: { width: number; bound: number | null } | null = null;
  const pin = anchorPin(`--app-select-${uid}`);
  /** The width the options need, measured as the list opens (fitContent). */
  let naturalWidth = 0;
  /**
   * A select and its open list drawn as ONE SHAPE (joinedShape.ts): a round select's, and one whose
   * list is joined to it and wider: what it is drawn from, how far open it is drawn (0 to 1), the
   * shape so drawn and its last key, so that a frame that changes nothing writes nothing; and the
   * list's corners on the select's side it gives, written as they change.
   */
  let shapeAt: JoinedShapeInput | null = null;
  let shapeProgress = 1;
  let shape = $state<Shape | null>(null);
  let shapeKey = '';
  let shapeCornersKey = '';
  /** Stops the shape growing out of its select, or back into it, while that runs (runShape()). */
  let morph: (() => void) | null = null;
  /** The colour the select's face had before it opened: the shape's copy of it fades from it. */
  let faceFrom = $state('');
  /** The list's corners floating and joined, in pixels, measured as it opens; and the select's own
   *  four, read as it opens, before its open look squares the two on its list's side. */
  let floatingRadius = 8;
  let joinedRadius = 7;
  let triggerRadii = { tl: 7, tr: 7, br: 7, bl: 7 };
  /** `listMaxHeight` in pixels, measured as it opens: Infinity where it has none. */
  let tallest = Infinity;
  /** The letters typed to find an option, and when the last one was. */
  let typed = '';
  let typedAt = 0;
  /** When a key last opened, closed or picked: the click the same key makes is passed over. */
  let keyAt = -Infinity;
  /** Space acts on its keyup, so that the click it makes there is not a second press. */
  let spacePending = false;

  function enabled(index: number): boolean {
    const entry = entries[index];
    return entry !== undefined && !entry.option.disabled;
  }

  function firstEnabled(): number {
    return entries.findIndex((entry) => !entry.option.disabled);
  }

  function lastEnabled(): number {
    for (let index = entries.length - 1; index >= 0; index--) if (enabled(index)) return index;
    return -1;
  }

  function prepare() {
    if (!prepared && !disabled) prepared = true;
  }

  function show(at?: number) {
    if (open || disabled || !trigger || !pop || !list) return;
    // Opened again while it folds away: it opens from where it is, its shape from as far open as
    // it still is. Else its shape starts at its select (growShape()), the select's face as it is.
    const refolding = closing && shape !== null;
    stopFolding();
    if (!refolding) {
      shapeProgress = shapeMoves() ? 0 : 1;
      const closed = getComputedStyle(trigger);
      if (iconButton) faceFrom = closed.color;
      const radius = (value: string) => lengthPx(value, trigger?.offsetHeight ?? 0);
      triggerRadii = {
        tl: radius(closed.borderTopLeftRadius),
        tr: radius(closed.borderTopRightRadius),
        br: radius(closed.borderBottomRightRadius),
        bl: radius(closed.borderBottomLeftRadius),
      };
    }
    openOver(layer, trigger);
    pin.tie(pop, variant === 'row' ? (trigger.parentElement ?? trigger) : trigger);
    coverTop = topCover(variant === 'row' ? (trigger.parentElement ?? trigger) : trigger);
    glass = glassBlurs(trigger);
    prepared = true;
    open = true;
    // The options are drawn now, to be measured.
    flushSync();
    revealPop();
    measure();
    place();
    // Measured again once the fonts its options are drawn in have loaded: the first time a list is
    // drawn, a font it needs (the words of another script) may only start loading then, and the
    // options grow wider when it is in.
    if (fitContent || iconButton) {
      document.fonts?.ready.then(() => {
        if (!open || covered) return;
        measure();
        placed = null;
        place();
      });
    }
    flushSync();
    // Opened with the picked option in view, in the middle of a list shortened to fit.
    const pickedRow = pickedIndex >= 0 ? document.getElementById(optionId(pickedIndex)) : null;
    if (pickedRow && list.scrollHeight > list.clientHeight + 1) {
      list.scrollTop = pickedRow.offsetTop - (list.clientHeight - pickedRow.offsetHeight) / 2;
    } else list.scrollTop = 0;
    const start =
      at !== undefined && at >= 0 ? at : pickedIndex >= 0 ? pickedIndex : firstEnabled();
    setActive(start);
    updateFade();
    if (shape !== null) growShape();
    else unroll();
  }

  function hidePop() {
    try {
      if (pop?.matches(':popover-open')) pop.hidePopover();
    } catch {
      // Already closed.
    }
  }

  /** In the top layer, on top of what is there now, and placed afresh. */
  function revealPop() {
    try {
      if (pop !== undefined && !pop.matches(':popover-open')) pop.showPopover();
    } catch {
      // No popovers in this browser: the list is drawn in the page, fixed above it.
    }
    pin.reset();
  }

  /** Closes the list: folded away where it folds (below), or `atOnce`, hidden on the spot. */
  function close(atOnce = false) {
    if (!open) return;
    open = false;
    covered = false;
    active = -1;
    released(layer);
    // A round select's list, and one drawn as one shape with its select, folds back into it
    // (fold()), and is hidden once it has.
    if (!atOnce && (iconButton || shape !== null) && fold()) return;
    putAway();
  }

  /** Out of the top layer, and its shape gone: the end of a closing. */
  function putAway() {
    stopFolding();
    hidePop();
    placed = null;
    fitShape(null);
    coverTop = null;
    cutPlain(-Infinity, null);
  }

  function stopFolding() {
    closing = false;
    morph?.();
    morph = null;
    const running = folding;
    folding = [];
    for (const animation of running) animation.cancel();
  }

  function choose(index: number, by: 'pointer' | 'key') {
    if (!enabled(index)) return;
    const chosen = entries[index].option.value;
    if (multiple) {
      // Ticked or unticked, the list open on it and the keys where they were.
      setActive(index);
      onPicks?.(
        entries
          .filter((entry) => (entry.index === index ? !isPick(chosen) : isPick(entry.option.value)))
          .map((entry) => entry.option.value)
      );
      return;
    }
    close();
    if (!Object.is(chosen, value)) onChange?.(chosen);
    // A pick by pointer gives the page its keys back at once (the Player's and the Composer's
    // play notes), as the App's selects always did; one by key leaves the focus with the keys.
    if (by === 'pointer') trigger?.blur();
  }

  function setActive(index: number) {
    active = index;
    if (index < 0 || !list) return;
    const row = document.getElementById(optionId(index));
    if (!row) return;
    const top = row.offsetTop - LIST_PAD;
    const bottom = row.offsetTop + row.offsetHeight + LIST_PAD;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight)
      list.scrollTop = bottom - list.clientHeight;
  }

  /** Moves the keys `step` options on, past disabled ones; a page step stops at the ends. */
  function move(step: number) {
    const from = active >= 0 ? active : pickedIndex;
    if (from < 0) {
      setActive(firstEnabled());
      return;
    }
    let next = from + step;
    if (next < 0 || next >= entries.length) {
      if (Math.abs(step) <= 1 || layout === 'grid') return;
      next = Math.max(0, Math.min(entries.length - 1, next));
    }
    const direction = step > 0 ? 1 : -1;
    while (next >= 0 && next < entries.length && !enabled(next)) next += direction;
    if (enabled(next)) setActive(next);
  }

  /**
   * In a grid, Up and Down go to the key in the next row up or down nearest across to the one the
   * keys are on: by where the keys are drawn, as rows hold fewer keys in a narrow select and a
   * wide option (the song's pitch) takes a row to itself.
   */
  function moveInGrid(direction: 1 | -1) {
    const from = active >= 0 ? active : pickedIndex;
    const current = from >= 0 ? document.getElementById(optionId(from)) : null;
    if (!current) {
      setActive(firstEnabled());
      return;
    }
    const at = current.getBoundingClientRect();
    // From a wide option, reading order: the next row's first key.
    const middle = entries[from]?.option.wide ? at.left : at.left + at.width / 2;
    let best = -1;
    let bestRow = Infinity;
    let bestAcross = Infinity;
    for (const entry of entries) {
      if (!enabled(entry.index)) continue;
      const box = document.getElementById(optionId(entry.index))?.getBoundingClientRect();
      if (!box) continue;
      // How far past the current key's row this key's row is: below for Down, above for Up.
      const row = direction > 0 ? box.top - at.bottom : at.top - box.bottom;
      if (row < -1) continue;
      const across = Math.abs(box.left + box.width / 2 - middle);
      const nearerRow = row < bestRow - 1;
      const sameRow = Math.abs(row - bestRow) <= 1;
      if (nearerRow || (sameRow && across < bestAcross)) {
        best = entry.index;
        bestRow = row;
        bestAcross = across;
      }
    }
    if (best >= 0) setActive(best);
  }

  /** Finds the option whose words start with what was typed; one letter again and again cycles. */
  function typeahead(letter: string) {
    const now = performance.now();
    if (now - typedAt > TYPED_WORD_MS) typed = '';
    typedAt = now;
    typed += letter.toLocaleLowerCase();
    const sameLetter = typed.length > 1 && [...typed].every((char) => char === typed[0]);
    const word = sameLetter ? typed[0] : typed;
    const from = active < 0 ? 0 : word.length === 1 ? active + 1 : active;
    for (let step = 0; step < entries.length; step++) {
      const index = (from + step) % entries.length;
      if (enabled(index) && entries[index].option.label.toLocaleLowerCase().startsWith(word)) {
        setActive(index);
        return;
      }
    }
  }

  function typing(): boolean {
    return typed !== '' && performance.now() - typedAt < TYPED_WORD_MS;
  }

  function onTriggerClick() {
    if (performance.now() - keyAt < 80) return;
    if (open) close();
    else show();
  }

  function onKeyDown(event: KeyboardEvent) {
    const key = event.key;
    // The keys the select takes are the page's no more: they would play notes there.
    const take = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    if (key === ' ') {
      take();
      if (typing()) {
        if (open) typeahead(' ');
        return;
      }
      spacePending = true;
      return;
    }
    if (!open) {
      if (key === 'ArrowDown' || key === 'ArrowUp' || key === 'Enter') {
        take();
        keyAt = performance.now();
        show();
      } else if (key === 'Home' || key === 'End') {
        take();
        show(key === 'Home' ? firstEnabled() : lastEnabled());
      }
      // Letters stay the page's while the list is closed: the Player and the Composer play them.
      return;
    }
    const grid = layout === 'grid';
    switch (key) {
      case 'ArrowDown':
        take();
        if (grid) moveInGrid(1);
        else move(1);
        return;
      case 'ArrowUp':
        take();
        if (event.altKey) {
          keyAt = performance.now();
          if (multiple) close();
          else choose(active, 'key');
        } else if (grid) moveInGrid(-1);
        else move(-1);
        return;
      case 'ArrowRight':
      case 'ArrowLeft':
        if (!grid) return;
        take();
        move(key === 'ArrowRight' ? 1 : -1);
        return;
      case 'Home':
        take();
        setActive(firstEnabled());
        return;
      case 'End':
        take();
        setActive(lastEnabled());
        return;
      case 'PageDown':
        take();
        if (grid) moveInGrid(1);
        else move(PAGE);
        return;
      case 'PageUp':
        take();
        if (grid) moveInGrid(-1);
        else move(-PAGE);
        return;
      case 'Enter':
        take();
        keyAt = performance.now();
        choose(active, 'key');
        return;
      case 'Tab':
        // Picks, and the focus moves on as Tab moves it; where several may be, only closes.
        if (enabled(active) && !multiple) choose(active, 'key');
        else close();
        return;
    }
    if (key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      take();
      typeahead(key);
    }
  }

  function onKeyUp(event: KeyboardEvent) {
    if (event.key !== ' ' || !spacePending) return;
    event.preventDefault();
    event.stopPropagation();
    spacePending = false;
    keyAt = performance.now();
    if (open) choose(active, 'key');
    else show();
  }

  function onListClick(event: MouseEvent) {
    const row = (event.target as Element).closest<HTMLElement>('[role="option"]');
    if (row) choose(Number(row.dataset.index), 'pointer');
  }

  function onListPointerMove(event: PointerEvent) {
    // A finger lights nothing up: on a touch screen a row stays painted after the tap otherwise.
    if (event.pointerType !== 'mouse') return;
    const row = (event.target as Element).closest<HTMLElement>('[role="option"]');
    if (!row) return;
    const index = Number(row.dataset.index);
    if (index !== active && enabled(index)) active = index;
  }

  /** A press in the list leaves the focus on the select, where the keys are read. */
  function keepFocus(event: Event) {
    event.preventDefault();
  }

  /** The faded edges and the scroll thumb, for where the list is scrolled to (and whether it can be). */
  function updateFade() {
    if (!list) return;
    // A list of groups shows its pinned heading at the top instead of a fade there.
    const fades = edgeFades(list, { top: !grouped, bottom: true });
    fadeTop = fades.top;
    fadeBottom = fades.bottom;
    thumb?.update();
  }

  /**
   * What the list hangs from: the select, or for a menu's row (`row`) the whole row it is in, the
   * row's icon included, so that the list is as wide as the menu's rows and starts where they do.
   */
  function anchorBox(): DOMRect | null {
    if (!trigger) return null;
    const from = variant === 'row' ? (trigger.parentElement ?? trigger) : trigger;
    const box = from.getBoundingClientRect();
    if (variant !== 'row') return box;
    // Short of the thumb of the menu it scrolls in, where it has one over the rows' right edge:
    // the list is drawn over the menu, and as wide as the row it covered the thumb (user,
    // 2026-12-10).
    const thumbLeft = thumbBeside(from);
    if (thumbLeft === null || thumbLeft - THUMB_GAP >= box.right) return box;
    return new DOMRect(
      box.left,
      box.top,
      Math.max(0, thumbLeft - THUMB_GAP - box.left),
      box.height
    );
  }

  /**
   * The left edge of the scroll thumb (ScrollThumb) over what `from` scrolls in, where it scrolls
   * and has one: its rail is drawn beside the list it scrolls, in the box that holds both (a "…"
   * menu's rows). Only the nearest thing that scrolls.
   */
  function thumbBeside(from: HTMLElement): number | null {
    for (let at = from.parentElement; at !== null; at = at.parentElement) {
      const overflow = getComputedStyle(at).overflowY;
      if (overflow !== 'auto' && overflow !== 'scroll') continue;
      const thumb = at.parentElement?.querySelector(':scope > .scroll-thumb-rail > .scroll-thumb');
      return thumb ? thumb.getBoundingClientRect().left : null;
    }
    return null;
  }

  /** Measured once as the list opens: what does not change while it is open. */
  function measure() {
    if (!trigger || !pop || !list) return;
    // The options' words start where the select's do: under its icon where both have one. Where
    // several may be picked, each option starts with its tick box, which goes under the icon.
    const anchor =
      (picked?.icon !== undefined || multiple) && triggerIcon ? triggerIcon : valueText;
    const box = anchorBox();
    if (anchor && box && variant !== 'compact' && !iconButton) {
      const from = anchor.getBoundingClientRect().left - box.left;
      list.style.setProperty('--inset', `${Math.max(LIST_PAD, from - LIST_PAD)}px`);
    } else list.style.removeProperty('--inset');
    naturalWidth = 0;
    // Its tokens in pixels, for the shape (fitShape()): the corners of a floating list (its CSS's
    // `.floating`) and of a joined one (the select's control radius).
    const triggerStyle = getComputedStyle(trigger);
    floatingRadius = lengthPx('0.5rem');
    joinedRadius = lengthPx(triggerStyle.getPropertyValue('--control-radius-small')) || 7;
    tallest = listMaxHeight === undefined ? Infinity : lengthPx(listMaxHeight) || Infinity;
    // An icon button's select is far narrower than any list: its list takes its options' width,
    // to the fraction of a pixel (offsetWidth rounds it down, and an option a fraction wider than
    // its list wraps: "中文（香港）" on two lines).
    if (fitContent || iconButton) {
      pop.style.width = 'max-content';
      naturalWidth = pop.getBoundingClientRect().width;
    }
  }

  /** Where the list goes, measured as it opens and on every frame while it is open. */
  function place() {
    const box = anchorBox();
    if (!open || !box || !pop || !list) return;
    const room = freeRoom();
    const roomWidth = Math.max(0, room.right - room.left - 2 * MARGIN);
    const scale = window.devicePixelRatio || 1;
    const snap = (pixels: number) => Math.round(pixels * scale) / scale;
    // The select as the browser draws it: its sides on whole screen pixels, each rounded on its
    // own, which can move its middle off the middle of its box. The list is placed against that.
    const drawnLeft = snap(box.left);
    const drawnRight = snap(box.right);
    const drawnWidth = drawnRight - drawnLeft;
    // As wide as the select as drawn, or as its options (fitContent), up to whole screen pixels so
    // that rounding takes nothing from them.
    const width = Math.min(
      Math.max(drawnWidth, Math.ceil(naturalWidth * scale) / scale),
      roomWidth
    );
    // Centred on the select where it is wider, or lined up with its start or end (align), and moved
    // back inside the room where that would pass its edge; a side that move leaves within ALIGN of
    // the select's own lined up with it.
    const rtl = align !== 'center' && getComputedStyle(trigger ?? pop).direction === 'rtl';
    const leftSide = align === (rtl ? 'end' : 'start');
    const rightSide = align === (rtl ? 'start' : 'end');
    const centred = leftSide
      ? drawnLeft
      : rightSide
        ? drawnRight - width
        : (drawnLeft + drawnRight - width) / 2;
    let wanted = Math.max(room.left + MARGIN, Math.min(centred, room.right - MARGIN - width));
    if (wanted !== centred) {
      if (Math.abs(wanted - drawnLeft) < ALIGN) wanted = drawnLeft;
      else if (Math.abs(wanted + width - drawnRight) < ALIGN) wanted = drawnRight - width;
    }
    const left = snap(wanted);
    // Joined wherever it spans the select; where it is wider, the two are drawn as one shape
    // (fitShape()), the select's sides curving out into its edge. A bare select has no surface of
    // its own for a wider list to hang from (a part of a field): that one joins only as wide as it,
    // and floats wider. An icon button's (round or square) is far narrower than its list: its list
    // floats, a gap from it, and the two are one shape all the same.
    const reachLeft = drawnLeft - left;
    const reachRight = left + width - drawnRight;
    const isJoined =
      !iconButton &&
      reachLeft > -1 &&
      reachRight > -1 &&
      (variant !== 'bare' || Math.abs(width - drawnWidth) < 1);
    const gap = isJoined ? 0 : GAP;
    // A floating list has a border all round (its CSS); a joined one has none.
    const borders = isJoined ? 0 : 2;
    if (placed?.width !== width) pop.style.width = `${width}px`;
    // As tall as its options, or `listMaxHeight` where they are taller: held to it as to the room.
    const height = Math.min(list.scrollHeight + borders, tallest);
    const below = room.bottom - MARGIN - gap - box.bottom;
    const above = box.top - gap - room.top - MARGIN;
    let opensDown: boolean;
    let bound: number | null = null;
    if (height <= below) opensDown = true;
    else if (height <= above) opensDown = false;
    else {
      opensDown = below >= above;
      bound = Math.max(MIN_BOUND, Math.floor(Math.max(above, below))) - borders;
    }
    if (bound === null && height < list.scrollHeight + borders)
      bound = Math.floor(height) - borders;
    const top = opensDown ? snap(box.bottom + gap) : null;
    const bottom = opensDown ? null : snap(window.innerHeight - box.top + gap);
    // Written only when it moved: this runs on every frame while the list is open, and a write
    // that changes nothing would still have the glass's blur drawn again.
    pin.put(pop, box, { left, top, bottom });
    if (placed?.bound !== bound) {
      list.style.maxHeight = bound === null ? '' : `${bound}px`;
      updateFade();
    }
    placed = { width, bound };
    side = opensDown ? 'down' : 'up';
    joined = isJoined;
    // A menu's row's outline over the row (the collar): as tall as the row, and its line.
    if (variant === 'row' && Math.abs(box.height + 1 - collarHeight) > 0.01) {
      collarHeight = box.height + 1;
      pop.style.setProperty('--row-h', `${box.height}px`);
    }
    // Opening down, cut off where it goes under what covers its select (coverTop).
    const cover = opensDown && coverTop !== null ? coverTop() : null;
    // One shape with its select: an icon button's list, and a joined one wider than its select (a
    // menu's row hangs its list from the whole row, as wide as it).
    const shaped = iconButton || (isJoined && variant !== 'row' && width - drawnWidth > 1);
    if (!shaped) {
      fitShape(null);
      // Its box inside the popover's border; above it (less than 0), what covers the select.
      cutPlain(cover === null || top === null ? -Infinity : cover.top - (top + borders / 2), cover);
      return;
    }
    cutPlain(-Infinity, null);
    const edgeY = top ?? window.innerHeight - (bottom ?? 0);
    // Its height as drawn, what it holds or the bound it is held to: the shape is drawn round it.
    const tall = pop.getBoundingClientRect().height;
    fitShape({
      button: box,
      // Its far side's corners: its top's where the list is below it; a circle's, half its size.
      buttonRadius:
        variant === 'round'
          ? Math.min(box.width, box.height) / 2
          : opensDown
            ? { left: triggerRadii.tl, right: triggerRadii.tr }
            : { left: triggerRadii.bl, right: triggerRadii.br },
      panel: {
        left,
        right: left + width,
        top: opensDown ? edgeY : edgeY - tall,
        bottom: opensDown ? edgeY + tall : edgeY,
      },
      up: !opensDown,
      border: borders / 2,
      radius: isJoined ? joinedRadius : floatingRadius,
      cut: cover?.top,
    });
    const next = cover !== null && shape?.cut != null ? cover.shade : null;
    if (JSON.stringify(next) !== JSON.stringify(shade)) shade = next;
  }

  /**
   * A list not drawn as one shape, cut off `cut` pixels down from its box's top where it goes under
   * what covers its select (cover), or not at all (0 or less): each of its layers on its own, as a
   * clip round the glass would cut its blur off from the page; its corners there square. And the
   * shade of what it goes under drawn over it there. A menu's row's outline over the row (the
   * collar), above the list's box, is cut where what covers the row starts, that far above it.
   */
  function cutPlain(cut: number, cover: TopCover | null) {
    const at = Math.max(0, cut);
    const next = at > 0 ? (cover?.shade ?? null) : null;
    if (JSON.stringify(next) !== JSON.stringify(shade)) shade = next;
    if (collar) {
      const into = Math.min(collarHeight, Math.max(0, cut + collarHeight));
      const clip = into > 0 ? `inset(${Math.round(into * 100) / 100}px 0px 0px)` : '';
      if (collar.style.clipPath !== clip) collar.style.clipPath = clip;
    }
    if (at === plainCut) return;
    plainCut = at;
    const parts = [glassLayer, frameLayer, list, rail];
    if (at === 0) {
      for (const part of parts) part?.style.removeProperty('clip-path');
      return;
    }
    glassLayer?.style.setProperty(
      'clip-path',
      `inset(${24 + at}px 24px 24px round 0px 0px calc(var(--r-br) - var(--edge)) calc(var(--r-bl) - var(--edge)))`
    );
    frameLayer?.style.setProperty('clip-path', `inset(calc(${at}px + var(--edge)) -64px -64px)`);
    list?.style.setProperty('clip-path', `inset(${at}px 0px 0px)`);
    rail?.style.setProperty('clip-path', `inset(${at}px 0px 0px)`);
  }

  /** The list's two corners on its select's side, written over its CSS's; none, its CSS's again. */
  function writeCorners(corners: { up: boolean; cornerLeft: number; cornerRight: number } | null) {
    if (!pop) return;
    const radii =
      corners === null
        ? {}
        : corners.up
          ? { bl: corners.cornerLeft, br: corners.cornerRight }
          : { tl: corners.cornerLeft, tr: corners.cornerRight };
    for (const corner of ['tl', 'tr', 'br', 'bl'] as const) {
      const radius = radii[corner as keyof typeof radii];
      if (radius === undefined) pop.style.removeProperty(`--r-${corner}`);
      else pop.style.setProperty(`--r-${corner}`, `${Math.round(radius * 100) / 100}px`);
    }
  }

  /**
   * A select's ONE SHAPE with its list (joinedShape.ts), or none (null): the select, the neck and
   * the list are one glass in one outline, and the select is drawn on it (its face copied there)
   * while the select itself is not seen. Its corners on the select's side are the list's.
   */
  function fitShape(at: JoinedShapeInput | null) {
    const full = at === null ? null : joinShape(at, 1);
    shapeAt = full === null ? null : at;
    const cornersKey = full === null ? '' : `${at?.up} ${full.cornerLeft} ${full.cornerRight}`;
    if (cornersKey !== shapeCornersKey) {
      shapeCornersKey = cornersKey;
      writeCorners(full === null ? null : { up: at?.up ?? false, ...full });
    }
    drawShape(shapeProgress);
  }

  /** The shape drawn `progress` open (0 to 1), and the options shown as far as it is open, coming
   *  in as it grows. */
  function drawShape(progress: number) {
    shapeProgress = progress;
    const drawn = shapeAt === null ? null : joinShape(shapeAt, progress);
    const key = drawn === null ? '' : JSON.stringify(drawn);
    if (key !== shapeKey) {
      shapeKey = key;
      shape = drawn;
    }
    if (!body || !list || !rail) return;
    // Its options cut off with it where it goes under what covers its select (inside its border).
    const cut =
      drawn === null || shapeAt === null || shapeAt.cut === undefined
        ? 0
        : Math.max(0, shapeAt.cut - shapeAt.panel.top - shapeAt.border);
    if (drawn === null || (progress >= 1 && cut === 0)) {
      body.style.removeProperty('clip-path');
      list.style.removeProperty('opacity');
      rail.style.removeProperty('opacity');
      return;
    }
    const { top, right, bottom, left } = drawn.hidden;
    body.style.clipPath = `inset(${Math.max(top, cut)}px ${right}px ${bottom}px ${left}px)`;
    if (progress >= 1) {
      list.style.removeProperty('opacity');
      rail.style.removeProperty('opacity');
      return;
    }
    const seen = String(rowsSeen(progress));
    list.style.opacity = seen;
    rail.style.opacity = seen;
  }

  /** Whether the shape grows and shrinks: where things can be animated and motion is welcome. */
  function shapeMoves(): boolean {
    return (
      typeof body?.animate === 'function' &&
      !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    );
  }

  /**
   * A shape's opening (user, 2026-12-09): the list grows out of the select, from the select's width
   * at the list's edge to all of it, while its options come in as far as it has grown; the select's
   * half of the shape never moves. Drawn afresh on each frame (runShape()), its
   * outline being one path: a transform would squash the select's half with the list's.
   */
  function growShape() {
    morph?.();
    morph = null;
    if (!shapeMoves()) {
      drawShape(1);
      return;
    }
    const from = shapeProgress;
    morph = runShape(from, 1, SHAPE_OPENING_MS * (1 - from), shapeOpens, drawShape, () => {
      morph = null;
      drawShape(1);
    });
  }

  /**
   * Whether the select is hidden, or out of the room the rail leaves (scrolled away), or under what
   * covers its top (coverTop). Opening down, the list goes under that with its select, and is open
   * until all of it is under it or above the room: it scrolls on past the select.
   */
  function gone(): boolean {
    if (!trigger) return true;
    const box = trigger.getBoundingClientRect();
    const room = freeRoom();
    const above = Math.max(room.top, coverTop?.().top ?? -Infinity);
    // Opening down, the list's bottom; never above its select's (a list not drawn has no box).
    const lowest =
      side === 'down'
        ? Math.max(box.bottom, pop?.getBoundingClientRect().bottom ?? box.bottom)
        : box.bottom;
    return (
      (box.width === 0 && box.height === 0) ||
      box.right <= room.left ||
      box.left >= room.right ||
      lowest <= above ||
      box.top >= room.bottom
    );
  }

  /**
   * The opening: the list grows out of its select, from 90% of its height to all of it, its edge
   * on the select's side staying where it is, while its options and its thumb fade in. Transform
   * and opacity alone, which the compositor runs on its own whatever the page's thread is doing.
   * Nothing clips the glass as it grows: a clip growing over a blur is drawn with the blur for the
   * whole list, ahead of the glass. And the list is scaled, never faded: a fade on something the
   * glass is inside would cut its blur off from the page until it ended. What grows is the list's
   * box (body), not the popover. (A list drawn as one shape with its select grows as that shape
   * does instead: growShape().)
   */
  function unroll() {
    if (!body?.animate || !list || !rail) return;
    const appear = [{ opacity: 0 }, { opacity: 1 }];
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      list.animate(appear, { duration: 90 });
      rail.animate(appear, { duration: 90 });
      collar?.animate(appear, { duration: 90 });
      return;
    }
    const timing = { duration: OPENING_MS, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' };
    body.style.transformOrigin = side === 'down' ? 'top' : 'bottom';
    opening = body.animate([{ transform: 'scaleY(0.9)' }, { transform: 'none' }], timing);
    list.animate(appear, timing);
    rail.animate(appear, timing);
    collar?.animate(appear, timing);
  }

  /**
   * A closing, the opening the other way (user, 2026-12-09): a list drawn as one shape with its
   * select goes back into the select the way it came out, and the select is drawn in its own look
   * again once it has (putAway()). A round select's list that is not (hidden under a dialog as it
   * opened) shrinks back towards it and fades out, the select in its open look until it has gone.
   * The list's box fades as one, so its blur goes as it starts to fade (a faded box is its own
   * backdrop), which a list this nearly opaque hides in the time it takes. The select is closed
   * from the first frame for what reads it (aria-expanded). False where nothing can be animated:
   * then it is hidden at once.
   */
  function fold(): boolean {
    if (!body?.animate) return false;
    opening?.cancel();
    opening = null;
    // Drawn as one shape with its select, the list goes back into the select the way it came out,
    // and the select is drawn again in its own look once it has.
    if (shape !== null) {
      if (!shapeMoves()) return false;
      closing = true;
      morph?.();
      const from = shapeProgress;
      morph = runShape(from, 0, SHAPE_CLOSING_MS * from, shapeCloses, drawShape, () => {
        morph = null;
        if (!open) putAway();
      });
      return true;
    }
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    closing = true;
    body.style.transformOrigin = side === 'down' ? 'top' : 'bottom';
    const folded = reduced ? { opacity: 0 } : { opacity: 0, transform: 'scaleY(0.9)' };
    const animation = body.animate([{ opacity: 1, transform: 'none' }, folded], {
      duration: reduced ? 90 : CLOSING_MS,
      easing: 'cubic-bezier(0.4, 0, 1, 1)',
      fill: 'forwards',
    });
    folding = [animation];
    // Cancelled where it opens again first (show()), which this then leaves alone.
    animation.onfinish = () => {
      if (!open) putAway();
    };
    return true;
  }

  // Follows its select while open: the page scrolls under it, a panel slides, the window turns.
  $effect(() => {
    if (!open) return;
    let hidden = false;
    let frame = requestAnimationFrame(function follow() {
      frame = requestAnimationFrame(follow);
      // Its side panel closing: gone at once, its opening or a dialog over it notwithstanding.
      if (trigger && inClosedPanel(trigger)) {
        cancelAnimationFrame(frame);
        close(true);
        return;
      }
      // Not while a dialog is over it: it is hidden, and its select under the dialog stays put.
      if (covered) {
        hidden = true;
        return;
      }
      // Not while it opens: nothing moves in those few frames, and reading where things are would
      // only make the page lay itself out again in the middle of the opening.
      if (opening?.playState === 'running' || morph !== null) return;
      if (gone()) {
        cancelAnimationFrame(frame);
        close();
        return;
      }
      if (hidden) {
        hidden = false;
        revealPop();
      }
      place();
    });
    return () => cancelAnimationFrame(frame);
  });

  // A press beside the list and its select closes it, keeping the value.
  $effect(() => {
    if (!open) return;
    const onPress = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && (trigger?.contains(target) || pop?.contains(target))) return;
      counted.closing('backdrop');
      close();
    };
    document.addEventListener('pointerdown', onPress, true);
    return () => document.removeEventListener('pointerdown', onPress, true);
  });

  // Made unusable while open: it closes.
  $effect(() => {
    if (disabled) untrack(close);
  });

  // Gone while open: not noted as open any more.
  $effect(() => () => released(layer));
</script>

{#snippet icon(option: Pick<AppSelectOption<unknown>, 'icon' | 'iconStyle'>)}
  {#if typeof option.icon === 'string'}
    {option.icon}
  {:else if option.icon !== undefined}
    <option.icon style={option.iconStyle} />
  {/if}
{/snippet}

{#snippet notes(labels: readonly NoteLabelValue[])}
  <span class="app-select-notes">
    {#each labels as label, index (index)}
      <span class="app-select-note"
        >{#if typeof label === 'string'}<span class="app-select-note-text">{label}</span
          >{:else}<NoteLabel {label} />{/if}</span
      >
    {/each}
  </span>
{/snippet}

{#snippet row(entry: Entry)}
  <div
    id={optionId(entry.index)}
    class={[
      'app-select-option',
      entry.index === active && 'active',
      entry.option.wide && 'wide',
      // where several may be picked, the rows stack as one column: nearly square where they meet,
      // the column's own corners rounded (the first's top, the last's bottom)
      stacked && 'app-select-option-stacked',
      stacked && entry.index === 0 && 'app-select-option-first',
      stacked && entry.index === entries.length - 1 && 'app-select-option-last',
    ]}
    role="option"
    tabindex="-1"
    aria-selected={multiple ? isPick(entry.option.value) : entry.index === pickedIndex}
    aria-disabled={entry.option.disabled ? true : undefined}
    data-index={entry.index}
    data-value={String(entry.option.value)}
  >
    {#if multiple}
      <span class="app-select-tick" aria-hidden="true"
        >{#if isPick(entry.option.value)}<IconChecked />{:else}<IconUnchecked />{/if}</span
      >
    {/if}
    {#if entry.option.swatch !== undefined}
      <span
        class="app-select-swatch"
        style:background-color={entry.option.swatch}
        aria-hidden="true"
      ></span>
    {/if}
    {#if entry.option.icon !== undefined}
      <span class="app-select-icon" aria-hidden="true">{@render icon(entry.option)}</span>
    {/if}
    <span class="app-select-label">{entry.option.label}</span>
    {#if entry.option.detail !== undefined}
      <span class="app-select-detail">{entry.option.detail}</span>
    {/if}
    {#if entry.option.preview}
      {@render notes(entry.option.preview)}
    {/if}
  </div>
{/snippet}

<!-- A round select's face as its shape draws it over the select (fitShape()): the select's own box
     and what it shows, in its open look, a copy that takes no presses or focus. -->
<!-- The select's face as it is while open, copied onto its shape with its list (fitShape()): the
     select's own classes and style, so that what it shows falls where the select's does. -->
{#snippet shapeFace()}
  <button
    type="button"
    tabindex="-1"
    class={['app-select', `app-select-${variant}`, 'app-select-face', cls]}
    {style}
  >
    {#if picked?.icon !== undefined && !glyphOnly}
      <span class="app-select-icon">{@render icon(picked)}</span>
    {:else if glyph !== undefined}
      {@const Glyph = glyph}
      <span class="app-select-icon app-select-glyph"><Glyph style={glyphStyle} /></span>
    {/if}
    {#if !glyphOnly}
      <span class="app-select-value">{multiple ? summary : (picked?.label ?? placeholder)}</span>
    {/if}
    {#if previewInTrigger && picked?.preview}
      <span class="app-select-trigger-preview">{@render notes(picked.preview)}</span>
    {/if}
    {#if variant !== 'compact' && !iconButton}
      <span class="app-select-chevron"><IconChevronDown /></span>
    {/if}
  </button>
{/snippet}

<button
  bind:this={trigger}
  type="button"
  id={id ?? uid}
  class={[
    'app-select',
    `app-select-${variant}`,
    open && joined && variant !== 'row' && `joined-${side}`,
    open && joined && variant === 'row' && `row-open-${side}`,
    // Held in its open look while its list folds away (fold()), its value read out as closed.
    (open || closing) && iconButton && 'app-select-icon-button-open',
    // Drawn by its shape with its list while that is (fitShape()): not seen, still pressed.
    shape !== null && !covered && 'app-select-shaped',
    cls,
  ]}
  {style}
  role="combobox"
  aria-haspopup="listbox"
  aria-expanded={open}
  aria-controls="{uid}-list"
  aria-activedescendant={open && active >= 0 ? optionId(active) : undefined}
  aria-label={label}
  aria-labelledby={labelledby}
  {disabled}
  onclick={onTriggerClick}
  onpointerenter={prepare}
  onpointerdown={prepare}
  onfocus={prepare}
  onkeydown={onKeyDown}
  onkeyup={onKeyUp}
>
  {#if picked?.icon !== undefined && !glyphOnly}
    <span bind:this={triggerIcon} class="app-select-icon" aria-hidden="true"
      >{@render icon(picked)}</span
    >
  {:else if glyph !== undefined}
    {@const Glyph = glyph}
    <span bind:this={triggerIcon} class="app-select-icon app-select-glyph" aria-hidden="true"
      ><Glyph style={glyphStyle} /></span
    >
  {/if}
  <!-- Under a round select's glyph, still there for screen readers: the value the select holds. -->
  <span bind:this={valueText} class={['app-select-value', glyphOnly && 'app-select-value-unseen']}
    >{multiple ? summary : (picked?.label ?? placeholder)}</span
  >
  {#if previewInTrigger && picked?.preview}
    <span class="app-select-trigger-preview" aria-hidden="true"
      >{@render notes(picked.preview)}</span
    >
  {/if}
  {#if variant !== 'compact' && !iconButton}
    <span class="app-select-chevron" aria-hidden="true"><IconChevronDown /></span>
  {/if}
</button>
<div
  bind:this={pop}
  role="presentation"
  popover="manual"
  class={[
    'app-select-pop',
    'ignore_click_outside',
    `app-select-pop-${variant}`,
    (open || closing) && !covered && 'shown',
    closing && 'closing',
    side,
    joined ? 'joined' : 'floating',
    shape !== null && 'shaped',
    glass && 'app-select-pop-glass',
  ]}
  onpointerdown={keepFocus}
  onmousedown={keepFocus}
>
  {#if variant === 'row'}
    <!-- A menu's row's outline over the row, the list open: outside the list's box, which grows
         as it opens, so that it stays where the row is. -->
    <div bind:this={collar} class="app-select-collar" aria-hidden="true"></div>
  {/if}
  {#if shape}
    <!-- The select and its list as one shape (fitShape()), under the options, reaching out of the
         list's box over the select, whose face it copies there. -->
    <JoinedShape {shape} face={shapeFace} {faceFrom} {shade} />
  {/if}
  <!-- The list's box, which grows as it opens (unroll()) and a round select's shrinks back as it
       closes (fold()). Where a shape is drawn (fitShape()), its own surface and edge are the
       shape's, and it is clipped to as much of it as is open. -->
  <div bind:this={body} class="app-select-body">
    <!-- the surface (glass where the App's glass blurs) and, over it, the edge: border, shadow, bevel -->
    <div bind:this={glassLayer} class="app-select-glass" aria-hidden="true"></div>
    <div bind:this={frameLayer} class="app-select-frame" aria-hidden="true"></div>
    <!-- The keys are the select's (onKeyDown), which keeps the focus and points at the option they
         are on: the list takes presses only. -->
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <div
      bind:this={list}
      id="{uid}-list"
      class={[
        'app-select-list',
        layout === 'grid' && 'grid',
        sections[0]?.heading != null && 'headed',
        fadeTop && 'fade-top',
        fadeBottom && 'fade-bottom',
      ]}
      style:--columns={columns}
      role="listbox"
      tabindex="-1"
      aria-multiselectable={multiple || undefined}
      aria-label={label}
      aria-labelledby={labelledby ?? (label === undefined ? (id ?? uid) : undefined)}
      onscroll={updateFade}
      onclick={onListClick}
      onpointermove={onListPointerMove}
    >
      {#if open || prepared}
        {#each sections as section, s (s)}
          {#if section.heading === null}
            {#each section.entries as entry (entry.index)}
              {@render row(entry)}
            {/each}
          {:else}
            <div class="app-select-group" role="group" aria-labelledby="{uid}-group-{s}">
              <div class="app-select-heading" id="{uid}-group-{s}">{section.heading}</div>
              {#each section.entries as entry (entry.index)}
                {@render row(entry)}
              {/each}
            </div>
          {/if}
        {/each}
      {/if}
    </div>
    <!-- The scroll thumb, over the list's edge so that it takes none of its width; the focus stays
         on the select as it is dragged. -->
    <ScrollThumb bind:this={thumb} bind:rail scroller={list} />
    {#if shade !== null && shape === null && plainCut > 0}
      <!-- Over its options where it goes under a header (cutPlain()): the header's fade. -->
      <div
        class="app-select-shade"
        aria-hidden="true"
        style:top="{plainCut}px"
        style:height="{shade.height}px"
        style:background-image={shade.image}
        style:opacity={shade.opacity}
      ></div>
    {/if}
  </div>
</div>

<style>
  /* THE SELECT. The App's control look (App.css's CONTROLS' LOOK tokens): the primary surface, the
     smaller radius, the bevel, the controls' sans. A caller sizes it (width); its font size is the
     button's, as the select's was. */
  .app-select {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    min-width: 0;
    min-height: 1.625rem;
    padding: 0 0.3rem 0 0.625rem;
    border: none;
    border-radius: var(--control-radius-small);
    background-color: var(--primary);
    color: var(--primary-text);
    font-family: var(--font-controls);
    font-weight: 500;
    text-align: left;
    box-shadow: var(--bevel);
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }

  .app-select-value {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .app-select-chevron {
    flex: none;
    display: grid;
    place-items: center;
    width: 1rem;
    opacity: 0.75;
    /* The turn only, which the compositor runs on its own: a colour fading in would repaint the
       select on every frame of the opening, and with it the blurred panel a select often sits in
       (the Settings panel), whose blur is the dearest thing on those frames. */
    transition: rotate 0.16s ease;
  }

  .app-select-chevron :global(svg) {
    width: 1rem;
    height: 1rem;
  }

  /* Open, the list's colour (THE LIST below), floored as the list's is, so that the two read as one
     under a see-through theme too. */
  .app-select[aria-expanded='true'] {
    background-color: var(--floating-primary-layer-10);
  }

  .app-select[aria-expanded='true'] .app-select-chevron {
    rotate: 180deg;
    color: var(--accent);
    opacity: 1;
  }

  /* Pointer-only: on touch a latched hover would keep the raised surface after the tap. Not while
     open: it is then its list's colour, the top of one shape with it (in a see-through theme the
     raised surface is see-through where the list is not). In :where(), so that the variants'
     own hover rules (a menu row's) still outrank this one as before. */
  @media (hover: hover) {
    .app-select:not(:disabled):where(:not([aria-expanded='true'])):hover {
      background-color: var(--primary-layer-10);
    }

    .app-select:not(:disabled):hover .app-select-chevron {
      opacity: 1;
    }
  }

  .app-select:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }

  .app-select:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  /* Joined to its open list: the edge they share is square, the bevel's line there dropped. */
  .app-select.joined-down {
    border-bottom-left-radius: 0;
    border-bottom-right-radius: 0;
    box-shadow: inset 0 1px 0 var(--bevel-light);
  }

  .app-select.joined-up {
    border-top-left-radius: 0;
    border-top-right-radius: 0;
    box-shadow: inset 0 -1px 0 var(--bevel-dark);
  }

  /* A line of a FloatingDropdown menu: the row's surface, height and words (FloatingDropdownText's
     size), its words starting where the other rows' do, right after the row's icon. The row is
     what lights up under the mouse, as the menu's other rows do; the list hangs from the whole
     row (anchorBox()). */
  .app-select-row,
  .app-select-row[aria-expanded='true'] {
    flex: 1;
    align-self: stretch;
    padding: 0 0.25rem 0 0;
    background-color: transparent;
    box-shadow: none;
    border-radius: 0;
    font-family: inherit;
    font-weight: inherit;
    font-size: 0.8rem;
  }

  @media (hover: hover) {
    .app-select-row:not(:disabled):hover {
      background-color: transparent;
    }
  }

  /* The Player's speed, beside its Loop: centred, bold, the button's radius, no chevron. */
  .app-select-compact {
    justify-content: center;
    padding: 0;
    border-radius: var(--control-radius);
    font-weight: 700;
    text-align: center;
    font-variant-numeric: tabular-nums;
  }

  .app-select-compact .app-select-value {
    flex: none;
  }

  /* An icon button's circle and edge, as the metronome's beside it in the Zen Keyboard: its glyph
     alone, or the picked label (a pitch) short and bold. Open, it is the top of one shape with its
     list (fitShape()), which draws it: the list's surface and 1px edge, its label or icon in the
     accent. */
  .app-select-round {
    justify-content: center;
    width: 2rem;
    height: 2rem;
    min-width: 2rem;
    min-height: 2rem;
    padding: 0;
    border: 0.1rem solid var(--secondary);
    border-radius: 50%;
    font-size: 0.8rem;
    font-weight: 700;
    text-align: center;
    /* Its glyph's colour (the accent while open) changes softly as it is drawn again once its
       shape has gone (fold()); its surface and edge at once. */
    transition: color 130ms ease;
  }

  /* The round one as the App's square icon buttons are drawn (the Player's, beside it): their
     corners and their surface, the base's, with its bevel. 2rem square where the page gives it no
     size of its own; open, the top of one shape with its list as the round one is. */
  .app-select-square {
    justify-content: center;
    width: 2rem;
    height: 2rem;
    min-width: 2rem;
    min-height: 2rem;
    padding: 0;
    border-radius: var(--control-radius);
    font-size: 0.8rem;
    font-weight: 700;
    text-align: center;
    transition: color 130ms ease;
  }

  .app-select-round .app-select-value,
  .app-select-square .app-select-value {
    flex: none;
  }

  .app-select-round .app-select-glyph,
  .app-select-square .app-select-glyph {
    width: auto;
  }

  .app-select-round .app-select-glyph :global(svg),
  .app-select-square .app-select-glyph :global(svg) {
    width: 1.125rem;
    height: 1.125rem;
  }

  /* Open where no shape draws it (its list floating free of it, or hidden under a dialog), the
     floating list's surface and edge. Over the hover's raised surface too, which this outweighs. */
  .app-select.app-select-round.app-select-icon-button-open:not(:disabled),
  .app-select.app-select-square.app-select-icon-button-open:not(:disabled) {
    background-color: var(--floating-primary);
    color: var(--accent);
    box-shadow: none;
  }

  .app-select.app-select-round.app-select-icon-button-open:not(:disabled) {
    border-width: 1px;
  }

  /* Drawn by its shape with its list (fitShape()), its face copied there: not seen itself, still
     taking its presses, which reach it through the shape. */
  .app-select.app-select-shaped {
    opacity: 0;
  }

  /* That copy, on the shape where the select is (JoinedShape): the select's own box and what it
     shows, open, on nothing of its own: its surface and edge are the shape's. */
  .app-select.app-select-face {
    width: 100%;
    height: 100%;
    min-width: 0;
    min-height: 0;
    background-color: transparent;
    box-shadow: none;
    cursor: default;
    transition: none;
  }

  .app-select-face .app-select-chevron {
    rotate: 180deg;
    color: var(--accent);
    opacity: 1;
    transition: none;
  }

  /* A round one's glyph or label in the accent, its edge as wide as the shape's, so nothing moves. */
  .app-select.app-select-round.app-select-face {
    border-width: 1px;
    border-color: transparent;
    color: var(--accent);
  }

  .app-select.app-select-square.app-select-face {
    color: var(--accent);
  }

  .app-select-value-unseen {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  /* Inside a field drawn around it: the field's surface and words. */
  .app-select-bare {
    align-self: stretch;
    padding: 0 0.25rem;
    background-color: transparent;
    box-shadow: none;
    border-radius: 0;
    color: inherit;
    font: inherit;
  }

  .app-select-bare[aria-expanded='true'] {
    background-color: transparent;
  }

  /* THE LIST: the primary surface a step up, as the open select is, so the two read as one, at no
     less than the floating surfaces' opacity and blurring what is under it where it is still
     see-through (ThemeVars' FLOATING SURFACES). The popover draws nothing of its own: its surface
     is the glass layer, which reaches past the list's edges, and its edge the frame. Its edge's
     width and its corners are tokens here, read by both layers and by the list. */
  .app-select-pop {
    --pop-solid: var(--floating-primary-layer-10);
    --pop-blur: var(--floating-primary-layer-10-blur);
    --pop-bg: var(--pop-solid);
    --edge: 0px;
    --r-tl: var(--control-radius-small);
    --r-tr: var(--control-radius-small);
    --r-br: var(--control-radius-small);
    --r-bl: var(--control-radius-small);
    display: none;
    position: fixed;
    /* Tied to its select (anchorPin), it stays drawn where the select has scrolled out of sight,
       as it was before the tie: place() closes it once the select leaves the window. */
    position-visibility: always;
    inset: auto;
    left: 0;
    top: 0;
    z-index: 100;
    width: max-content;
    height: auto;
    margin: 0;
    padding: 0;
    overflow: visible;
    /* Transparent, the frame's border drawn over it: it keeps the list the size place() counts. */
    border: var(--edge) solid transparent;
    background: none;
    color: var(--primary-text);
    font-family: var(--font-controls);
    font-weight: 500;
    font-size: 0.85rem;
    line-height: 1.25;
    text-align: left;
  }

  .app-select-pop.shown {
    display: block;
  }

  /* Folding away (fold()): the presses go to what is under it. */
  .app-select-pop.closing {
    pointer-events: none;
  }

  /* IN A SIDE PANEL THAT CLOSES, gone from the moment it starts to (inClosedPanel(), user,
     2026-12-10), where a press beside it had it fold away while the panel faded out under it; the
     per-frame following closes it at once on the next frame. */
  :global(.side-menu:not(.side-menu-open)) .app-select-pop {
    display: none;
  }

  /* The list's box, the popover's own (unroll(), fold()): its layers are placed against it. */
  .app-select-body {
    position: relative;
  }

  /* The edge it shares with its select is square; where it is wider than the select, its shape
     with the select (fitShape()) writes its corners past the select's sides over these. */
  .app-select-pop.joined.down {
    --r-tl: 0px;
    --r-tr: 0px;
  }

  .app-select-pop.joined.up {
    --r-br: 0px;
    --r-bl: 0px;
  }

  /* Where it could not stay joined: a card of its own, as FloatingDropdown's menus are. */
  .app-select-pop.floating {
    --pop-solid: var(--floating-primary);
    --pop-blur: var(--floating-primary-blur);
    --edge: 1px;
    --r-tl: 0.5rem;
    --r-tr: 0.5rem;
    --r-br: 0.5rem;
    --r-bl: 0.5rem;
  }

  /* THE SURFACE, reaching 24px past every edge of the list and clipped back to it.
     A blur reads only what is under its own box, and at that box's edges it has nothing beyond to
     blend with: what ran under the list's edge stayed sharp there. Reaching past them, the list's
     edges are blurred from what really lies around them. */
  .app-select-glass {
    position: absolute;
    inset: -24px;
    clip-path: inset(
      24px round calc(var(--r-tl) - var(--edge)) calc(var(--r-tr) - var(--edge))
        calc(var(--r-br) - var(--edge)) calc(var(--r-bl) - var(--edge))
    );
    background-color: var(--pop-bg);
    -webkit-backdrop-filter: var(--pop-blur);
    backdrop-filter: var(--pop-blur);
    pointer-events: none;
  }

  /* GLASS from the first frame, where the App's glass blurs (glassBlurs()): a fill a little
     see-through over a blur of what lies under it. As the list opens (unroll()) it grows with it,
     its own clip unchanged, and nothing it is inside fades or is clipped: either would cut its blur
     off from the page until it ended. */
  /* Its own class, not App.css's `.glass` utility: named that, the list took the utility's shadow
     (a light line along its top, square past its round corners) and a second blur over its box. */
  .app-select-pop.app-select-pop-glass {
    --pop-bg: color-mix(in oklab, var(--pop-solid) 94%, transparent);
    --pop-blur: blur(12px) saturate(1.2);
  }

  /* Without color-mix (Safari before 16.2) the glass's colour is no colour and the list would be
     drawn see-through: it is drawn solid. */
  @supports not (color: color-mix(in srgb, red, red)) {
    .app-select-pop.app-select-pop-glass {
      --pop-bg: var(--pop-solid);
    }
  }

  /* ONE SHAPE with its select (fitShape(), JoinedShape): the shape draws the list's surface, edge
     and shadow round the select and the list both, in place of its own layers. */
  .app-select-pop.shaped {
    --shape-bg: var(--pop-bg);
    --shape-blur: var(--pop-blur);
    --shape-edge: var(--secondary);
    --shape-shadow: 0 20px 25px -5px rgb(0 0 0 / 0.28), 0 8px 10px -6px rgb(0 0 0 / 0.28);
  }

  /* Joined, a joined list's own shadow (THE EDGE below), and no outline: it has no border. */
  .app-select-pop.shaped.joined {
    --shape-shadow: 0 16px 22px -8px rgb(0 0 0 / 0.4);
  }

  .app-select-pop.shaped.joined.up {
    --shape-shadow: 0 -12px 22px -8px rgb(0 0 0 / 0.4);
  }

  .app-select-pop.shaped .app-select-glass,
  .app-select-pop.shaped .app-select-frame {
    display: none;
  }

  /* THE EDGE, over the surface: a floating list's border, the shadow, the bevel's line. */
  .app-select-frame {
    position: absolute;
    inset: calc(-1 * var(--edge));
    border: var(--edge) solid var(--secondary);
    border-radius: var(--r-tl) var(--r-tr) var(--r-br) var(--r-bl);
    box-shadow:
      0 16px 22px -8px rgb(0 0 0 / 0.4),
      inset 0 -1px 0 var(--bevel-dark);
    pointer-events: none;
  }

  .app-select-pop.joined.up .app-select-frame {
    box-shadow:
      0 -12px 22px -8px rgb(0 0 0 / 0.4),
      inset 0 1px 0 var(--bevel-light);
  }

  .app-select-pop.floating .app-select-frame {
    box-shadow:
      0 20px 25px -5px rgb(0 0 0 / 0.28),
      0 8px 10px -6px rgb(0 0 0 / 0.28);
  }

  /* The fade of a header the list goes under (cutPlain()), over its options and their headings. */
  .app-select-shade {
    position: absolute;
    left: 0;
    right: 0;
    z-index: 2;
    background-size: 100% 100%;
    background-repeat: no-repeat;
    pointer-events: none;
  }

  /* Above both layers, its scrolled rows kept inside the list's corners. */
  .app-select-list {
    /* Its padding at the top, which a pinned heading covers (.app-select-heading). */
    --list-pad-top: 4px;
    position: relative;
    padding: 4px;
    padding-top: var(--list-pad-top);
    overflow-y: auto;
    overscroll-behavior: contain;
    /* The browser's scrollbar hidden: where one takes width (Windows, Linux) a list that scrolls
       lost 10px of its words to it. The App's thumb (ScrollThumb) is drawn over the list. */
    scrollbar-width: none;
    outline: none;
    border-radius: calc(var(--r-tl) - var(--edge)) calc(var(--r-tr) - var(--edge))
      calc(var(--r-br) - var(--edge)) calc(var(--r-bl) - var(--edge));
  }

  .app-select-list::-webkit-scrollbar {
    display: none;
  }

  .app-select-pop.joined.down .app-select-list {
    --list-pad-top: 0.2rem;
    border-top: 1px solid color-mix(in oklab, var(--primary-text) 12%, transparent);
  }

  .app-select-pop.joined.up .app-select-list {
    padding-bottom: 0.2rem;
    border-bottom: 1px solid color-mix(in oklab, var(--primary-text) 12%, transparent);
  }

  /* Wider than its select, one shape with it (fitShape()): no line where the two meet, which past
     the select's sides read as the top of a card of its own. */
  .app-select-pop.joined.shaped .app-select-list {
    border-color: transparent;
  }

  /* Where more options are hidden by a list shortened to fit, its edge fades: as strongly as there
     is more of it past that edge (edgeFades(), --fade-top and --fade-bottom, 0 to 1). */
  .app-select-list {
    --fade-top-alpha: rgb(0 0 0 / calc(1 - var(--fade-top, 1)));
    --fade-bottom-alpha: rgb(0 0 0 / calc(1 - var(--fade-bottom, 1)));
  }

  .app-select-list.fade-top {
    -webkit-mask-image: linear-gradient(to bottom, var(--fade-top-alpha) 0, #000 2.25rem);
    mask-image: linear-gradient(to bottom, var(--fade-top-alpha) 0, #000 2.25rem);
  }

  .app-select-list.fade-bottom {
    -webkit-mask-image: linear-gradient(to top, var(--fade-bottom-alpha) 0, #000 2.25rem);
    mask-image: linear-gradient(to top, var(--fade-bottom-alpha) 0, #000 2.25rem);
  }

  .app-select-list.fade-top.fade-bottom {
    -webkit-mask-image: linear-gradient(
      to bottom,
      var(--fade-top-alpha) 0,
      #000 2.25rem,
      #000 calc(100% - 2.25rem),
      var(--fade-bottom-alpha) 100%
    );
    mask-image: linear-gradient(
      to bottom,
      var(--fade-top-alpha) 0,
      #000 2.25rem,
      #000 calc(100% - 2.25rem),
      var(--fade-bottom-alpha) 100%
    );
  }

  /* --inset (measure()) starts the options' words where the select's start. Short rows, the Zen
     Keyboard's instrument picker's, on every screen, a touch one's included (user, 2026-12-10): a
     list of them was taller than a phone's short screen let it be, and read as spaced out. */
  .app-select-option {
    display: flex;
    align-items: center;
    gap: 0.45rem;
    min-height: 1.75rem;
    padding: 0.2rem 0.45rem 0.2rem var(--inset, 6px);
    border-radius: 0.3rem;
    cursor: pointer;
    user-select: none;
    -webkit-tap-highlight-color: transparent;
  }

  /* A menu's row's list, in the menu's words. */
  .app-select-pop-row {
    font-family: var(--font-main);
    font-weight: var(--font-weight-main);
    font-size: 0.8rem;
  }

  /* OUTLINED, open, a menu's row and its list (user, 2026-12-10): one line round the two, so that
     they read as one, apart from the menu's other rows. The list's frame draws its part, on its
     three sides away from the row, 1px outside its box; the collar the row's, on the row's three
     sides away from the list, from the popover, outside the list's box, which grows as it opens:
     the row's part stays where the row is, and the two parts meet where the list's edge is. The
     row's height is place()'s (`--row-h`). */
  .app-select-collar {
    display: none;
  }

  .app-select-pop-row.joined .app-select-collar {
    display: block;
    position: absolute;
    left: -1px;
    right: -1px;
    box-sizing: border-box;
    height: calc(var(--row-h, 0px) + 1px);
    border: 1px solid var(--secondary);
    pointer-events: none;
  }

  .app-select-pop-row.joined.down .app-select-collar {
    bottom: 100%;
    border-bottom: none;
    border-radius: calc(var(--control-radius-small) + 1px) calc(var(--control-radius-small) + 1px) 0
      0;
  }

  .app-select-pop-row.joined.up .app-select-collar {
    top: 100%;
    border-top: none;
    border-radius: 0 0 calc(var(--control-radius-small) + 1px)
      calc(var(--control-radius-small) + 1px);
  }

  /* No line between the row and its list, and the row square where the list goes on from it
     (user, 2026-12-10): the two one piece. The row is the menu's (FloatingDropdownRow), around the
     select. */
  .app-select-pop-row.joined.down .app-select-list {
    border-top: none;
  }

  .app-select-pop-row.joined.up .app-select-list {
    border-bottom: none;
  }

  :global(:has(> .app-select-row.row-open-down)) {
    border-bottom-left-radius: 0;
    border-bottom-right-radius: 0;
  }

  :global(:has(> .app-select-row.row-open-up)) {
    border-top-left-radius: 0;
    border-top-right-radius: 0;
  }

  .app-select-pop-row.joined .app-select-frame {
    inset: -1px;
    border: 1px solid var(--secondary);
    border-radius: calc(var(--r-tl) + 1px) calc(var(--r-tr) + 1px) calc(var(--r-br) + 1px)
      calc(var(--r-bl) + 1px);
  }

  .app-select-pop-row.joined.down .app-select-frame {
    top: 0;
    border-top: none;
    border-radius: 0 0 calc(var(--r-br) + 1px) calc(var(--r-bl) + 1px);
  }

  .app-select-pop-row.joined.up .app-select-frame {
    bottom: 0;
    border-bottom: none;
    border-radius: calc(var(--r-tl) + 1px) calc(var(--r-tr) + 1px) 0 0;
  }

  /* Short rows (user, 2026-12-09): a speed is one short number, and the list of them was taller
     than the phone's screen let it be. */
  .app-select-pop-compact .app-select-option {
    justify-content: center;
    min-height: 1.6rem;
    padding-block: 0.15rem;
    padding-inline: 0.4rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }

  .app-select-label {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .app-select-pop-compact .app-select-label {
    flex: none;
  }

  /* The column the rows of a list stack in where several may be picked: a 0.2rem gap and 0.1rem
     corners where two rows meet, the column's outer corners as round as a row's own. */
  .app-select-option-stacked {
    border-radius: 0.1rem;
  }

  /* Rounded to whole pixels: 0.2rem is 3.2px, and a fraction put each row a little further off the
     pixel grid than the one above it, so the gaps were drawn 3px, 4px, 3px. Whole, every row is as
     far off it as the first and the gaps are drawn alike. */
  .app-select-option-stacked + .app-select-option-stacked {
    margin-top: round(0.2rem, 1px);
  }

  .app-select-option-first {
    border-top-left-radius: 0.3rem;
    border-top-right-radius: 0.3rem;
  }

  .app-select-option-last {
    border-bottom-left-radius: 0.3rem;
    border-bottom-right-radius: 0.3rem;
  }

  /* Where several may be picked, each option's tick box, ticked in the accent. */
  .app-select-tick {
    display: grid;
    flex-shrink: 0;
    place-items: center;
    font-size: 1.05em;
    opacity: 0.75;
  }

  .app-select-option[aria-selected='true'] .app-select-tick {
    color: var(--accent);
    opacity: 1;
  }

  /* What an option is drawn in, as a small square with the corners of the sheet's notes. */
  .app-select-swatch {
    flex-shrink: 0;
    width: 0.8em;
    height: 0.8em;
    border-radius: 0.2em;
  }

  .app-select-detail {
    flex-shrink: 0;
    max-width: 45%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: normal;
    opacity: 0.7;
  }

  /* The picked option: a nudge of the accent and heavier words. No check mark, so that no row
     gives up width to one. */
  .app-select-option[aria-selected='true'] {
    background-color: color-mix(in oklab, var(--accent) 17%, transparent);
  }

  .app-select-option[aria-selected='true'] .app-select-label {
    font-weight: 700;
    color: color-mix(in oklab, var(--accent) 70%, var(--primary-text));
  }

  /* Where the keys or the mouse are (onListPointerMove: a finger lights nothing). */
  .app-select-option.active {
    background-color: color-mix(in oklab, var(--primary-text) 10%, transparent);
  }

  .app-select-option.active[aria-selected='true'] {
    background-color: color-mix(in oklab, var(--accent) 28%, transparent);
  }

  .app-select-option:active:not([aria-disabled='true']) {
    background-color: color-mix(in oklab, var(--primary-text) 14%, transparent);
  }

  /* Without color-mix (Safari before 16.2): the picked option keeps its nudge of the accent, from
     the accent's channels. */
  @supports not (color: color-mix(in srgb, red, red)) {
    .app-select-option[aria-selected='true'] {
      background-color: rgba(var(--accent-rgb), 0.17);
    }

    .app-select-option[aria-selected='true'] .app-select-label {
      color: var(--accent);
    }

    .app-select-option.active[aria-selected='true'] {
      background-color: rgba(var(--accent-rgb), 0.28);
    }
  }

  .app-select-option[aria-disabled='true'] {
    opacity: 0.45;
    cursor: default;
  }

  .app-select-icon {
    flex: none;
    display: grid;
    place-items: center;
    width: 1.15rem;
    line-height: 1;
  }

  /* A preview of what picking the option shows: three of the App's round notes, labelled. */
  .app-select-notes {
    flex: none;
    display: inline-flex;
    gap: 3px;
  }

  .app-select-note {
    display: grid;
    place-items: center;
    width: 1.4rem;
    height: 1.4rem;
    border-radius: 50%;
    border: 1.5px solid color-mix(in oklab, var(--primary-text) 28%, transparent);
    background-color: var(--primary-darken-20);
    color: var(--primary-text);
    font-size: 0.6rem;
    font-weight: 700;
    line-height: 1;
    letter-spacing: -0.02em;
  }

  /* The label, cut to the height of its capitals, from their tops to the baseline, so the circle
     centres the capitals and figures the labels are mostly made of. Centred as a line of the
     font's own height, they sat high by up to a pixel, and more on Windows, whose reading of the
     font's metrics puts less of the line under the baseline. A lowercase label (do, re) keeps the
     baseline its neighbours sit on. */
  .app-select-note-text {
    display: block;
    text-box: trim-both cap alphabetic;
    white-space: nowrap;
  }

  .app-select-trigger-preview {
    flex: none;
    display: inline-flex;
  }

  .app-select-trigger-preview .app-select-note {
    width: 1.25rem;
    height: 1.25rem;
    font-size: 0.56rem;
  }

  /* A group's heading: in the accent, pinned to the very top of the list while its options scroll
     under it (over the list's top padding too, or a sliver of the row scrolled past would show
     above it), and opaque, the list's colour with no see-through of its own even where the theme's
     has some, or they would show through it (user, 2026-12-09: the Sky Music theme's did). */
  .app-select-heading {
    --heading-bg: var(--pop-solid);
    position: sticky;
    top: calc(-1 * var(--list-pad-top));
    z-index: 1;
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin: 0 -4px;
    padding: 0.6rem 0.6rem 0.4rem calc(var(--inset, 6px) + 4px);
    background-color: var(--heading-bg);
    color: var(--accent);
    font-size: 0.7rem;
    font-weight: 700;
    line-height: 1;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }

  /* Its alpha written, 1: left out, it is the colour's own. Where a colour cannot be made from
     another (an older browser), it keeps the list's colour as it is. */
  @supports (color: rgb(from red r g b / 1)) {
    .app-select-heading {
      --heading-bg: rgb(from var(--pop-solid) r g b / 1);
    }
  }

  /* A list whose first row is a heading starts with it, at the very top: no padding over it, so
     that it is pinned already and does not move up before it holds (user, 2026-12-09). */
  .app-select-list.headed,
  .app-select-pop.joined.down .app-select-list.headed {
    --list-pad-top: 0px;
  }

  /* HELD, THE OPTIONS FADE UNDER IT, as under a song folder's held header (SongFolder.svelte): a
     short, light fade into its colour below its bottom edge, with a faint shadow, so that the
     options are seen to go behind it rather than be cut off by it (user, 2026-12-09). Only while it is held: its group's
     place in the list is a view timeline, held being the group's top above the list's
     (`exit-crossing`), and it comes in over the first 0.75rem of that. Where a browser has no
     scroll-driven animations, it is not drawn. */
  @supports (animation-timeline: view()) {
    .app-select-group {
      view-timeline-name: --select-group;
      view-timeline-axis: block;
      view-timeline-inset: 0;
    }

    .app-select-heading::after {
      content: '';
      position: absolute;
      top: 100%;
      left: 0;
      right: 0;
      height: 0.375rem;
      /* Its colour, the options fading into it, and over that a faint shadow: the heading is the
         list's own colour, so the fade alone was seen only on words going under it. */
      background:
        linear-gradient(rgb(0 0 0 / 0.2), transparent),
        linear-gradient(color-mix(in srgb, var(--heading-bg) 70%, transparent), transparent);
      pointer-events: none;
      animation: select-heading-held linear both;
      animation-timeline: --select-group;
      animation-range: exit-crossing 0% exit-crossing 0.75rem;
    }
  }

  @keyframes select-heading-held {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }

  .app-select-group + .app-select-group {
    margin-top: 0.4rem;
  }

  /* A grid of keys, as wide as the select: the pitches. `--columns` to a row at most, fewer where
     the select is too narrow for keys 2.1rem wide. A wide option takes a row of its own. */
  .app-select-list.grid {
    display: grid;
    grid-template-columns: repeat(
      auto-fill,
      minmax(max(2.1rem, calc((100% - (var(--columns) - 1) * 4px) / var(--columns))), 1fr)
    );
    gap: 4px;
  }

  .app-select-list.grid .app-select-option {
    justify-content: center;
    min-height: 2.3rem;
    padding: 0 0.25rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    text-align: center;
  }

  .app-select-list.grid .app-select-label {
    flex: none;
  }

  /* Under an icon button's select, which gives it no width to fill: `columns` keys to a row. */
  .app-select-pop-round .app-select-list.grid,
  .app-select-pop-square .app-select-list.grid {
    width: calc(var(--columns) * 2.6rem + (var(--columns) - 1) * 4px + 8px);
    max-width: 100%;
  }

  .app-select-list.grid .app-select-option.wide {
    grid-column: 1 / -1;
    font-weight: 600;
  }
</style>
