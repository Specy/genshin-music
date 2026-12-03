<script module lang="ts">
  // App-wide "at most one dropdown open" rule: opening any instance closes the
  // one that was open before it. Without this each instance only knew its own
  // `isActive`, so the 3-dots menus of several song rows stayed open together
  // (clicking another row's toggle is a <button>, which `hasFocusable` below
  // deliberately exempts from click-outside, so nothing closed the first one).
  type OpenDropdown = { close: () => void };

  // Plain module variable, not `$state`: nothing renders from it, it only routes
  // one close call to one instance. Only a click ever writes it, so it stays null
  // through prerendering.
  let openDropdown: OpenDropdown | null = null;

  /** Pixels left free between a menu bounded by the screen and the screen's edge. */
  const MENU_MARGIN = 8;
  /** The least a bounded menu is tall, in pixels: a row or two, whatever the screen. */
  const MENU_MIN = 96;

  function openExclusively(instance: OpenDropdown) {
    // Claim the token BEFORE closing the previous instance: that instance's
    // close() calls releaseIfOpen on itself, which would otherwise clear the
    // token we just set and leave nothing registered as open.
    const previous = openDropdown;
    openDropdown = instance;
    if (previous && previous !== instance) previous.close();
  }

  function releaseIfOpen(instance: OpenDropdown) {
    if (openDropdown === instance) openDropdown = null;
  }
</script>

<script lang="ts">
  import { flushSync, type Component, type Snippet } from 'svelte';
  import type { ClassValue } from 'svelte/elements';
  import SongActionButton from '../inputs/SongActionButton.svelte';
  import { provideFloatingDropdown } from './floatingDropdown';
  import { t } from '$i18n/binding.svelte';

  // `.floating-dropdown*` CSS lives in this file's own style block at the
  // bottom. `.dropdown-select` - the dropdown some callers put inside a
  // dropdown row - stays in global App.css: five different components
  // render it.
  //
  // (Careful with comments in this file now that it carries a style block:
  // spelling a literal style or script tag name in brackets makes
  // svelte-check's tag scanner pair it with the real closing tag below and
  // report a phantom "script left open" error.)
  //
  // QUIRK: the toggle button below MUST use SongActionButton, not AppButton
  // - AppButton compiles fine (a compatible prop superset) but renders
  // `.app-button` instead of `.song-button`, which carries different
  // padding/min-width and makes the "..." toggle ~2.5x wider than the icon
  // buttons beside it.
  let {
    children,
    Icon,
    class: cls = '',
    style = '',
    onClose,
    tooltip,
    offset = 3,
    keepInside = false,
    ignoreClickOutside = false,
  }: {
    children: Snippet;
    /** What the toggle says on hover, and its name; "More options" where none is given. */
    tooltip?: string;
    Icon: Component;
    class?: ClassValue;
    offset?: number;
    /**
     * Moved sideways as it opens, where it would run off the screen's left or right edge, so that
     * it stays inside it: for a button that does not sit at the end of its line. Off, the menu
     * opens leftward from its button whatever room there is, as it always did.
     */
    keepInside?: boolean;
    style?: string;
    ignoreClickOutside?: boolean;
    onClose?: () => void;
  } = $props();

  let isActive = $state(false);
  // Where the menu opens: above its button (up) where it does not fit below and fits above; and
  // the most it may be tall, in pixels (bound), where it fits on neither side: it opens on the side
  // with more room then, as tall as that room, and scrolls inside. A menu that fits on a side has no
  // bound and looks as it always did. Measured as it opens, as its rows change and as the window
  // changes its size or turns (place).
  let overflows = $state(false);
  let bound: number | null = $state(null);
  // How far, in pixels, a menu that keeps inside the screen (keepInside) is moved sideways: 0 where
  // it fits as it opens.
  let shift = $state(0);
  let ref: HTMLDivElement | undefined = $state();

  // Own local click-outside handling below (hasFocusable + the $effect
  // further down), not the shared `clickOutside` action from
  // $lib/utils/clickOutside.ts - `ignoreClickOutside` here is checked inside
  // the click callback itself, not via the action's `active` gating.
  function hasFocusable(e: MouseEvent): boolean {
    const path = e.composedPath();
    return path.some((el) => {
      const element = el as HTMLElement;
      if (element.tagName === 'INPUT' || element.tagName === 'BUTTON') {
        return !(element.classList?.contains?.('include_click_outside') ?? false);
      }
      return element.classList?.contains?.('ignore_click_outside') ?? false;
    });
  }

  // Identity for the module-level single-open token; `close` is what another
  // instance calls when it supersedes this one. Note this ignores
  // `ignoreClickOutside`: being superseded is not a click-outside, and the
  // single-open rule wins even mid-rename - the caller's `onClose` still runs,
  // so its rename state is reset rather than stranded on a closed menu.
  const instance: OpenDropdown = { close };
  // A row inside may close the menu (./floatingDropdown.ts); none of the App's own rows does.
  provideFloatingDropdown({ close });

  function close() {
    if (!isActive) return;
    isActive = false;
    // Measured anew as it opens again.
    overflows = false;
    bound = null;
    shift = 0;
    releaseIfOpen(instance);
    onClose?.();
  }

  function handleClickOutside(e: MouseEvent) {
    if (ignoreClickOutside) return;
    const clickedOutside = !(ref?.contains(e.target as Node) ?? false);
    if (clickedOutside) {
      if (hasFocusable(e)) return;
      close();
    }
  }

  $effect(() => {
    if (!isActive) return;
    document.addEventListener('click', handleClickOutside);
    return () => {
      document.removeEventListener('click', handleClickOutside);
      // Also covers destroy-while-open: a token left pointing at a torn-down
      // instance would have the next `openExclusively` close a dead component.
      // No `onClose` here - whatever this component is inside is going away.
      releaseIfOpen(instance);
    };
  });

  /** Measures where the open menu goes (above). Called from events, never from an effect. */
  function place() {
    const holder = ref?.parentElement;
    if (!isActive || ref === undefined || holder === null || holder === undefined) return;
    if (keepInside) shift = sideways(holder, ref);
    // Where the menu starts below its button, before it is moved up: the button's place and the
    // menu's own offset in it, which no transform changes.
    const top = holder.getBoundingClientRect().top + ref.offsetTop;
    // Its whole height, borders included, also while a bound holds it shorter.
    const height = ref.scrollHeight + (ref.offsetHeight - ref.clientHeight);
    const screen = window.innerHeight;
    const overflowsBottom = top + height > screen;
    // Above, it ends 2rem over where it would start below: over its button.
    const overflowsTop = top - height - 2 * 16 < 0;
    if (!overflowsBottom || !overflowsTop) {
      // As it always did: below, or above where only above has room.
      overflows = overflowsBottom;
      bound = null;
      return;
    }
    const below = screen - top - MENU_MARGIN;
    const above = top - 2 * 16 - MENU_MARGIN;
    overflows = above > below;
    bound = Math.max(MENU_MIN, Math.floor(Math.max(above, below)));
  }

  /**
   * How far the menu must move to keep MENU_MARGIN from the screen's sides, from where it opens
   * unmoved: its right edge `offset` past its button's start. Rightward first, where it is wider
   * than the screen.
   */
  function sideways(holder: HTMLElement, menu: HTMLElement): number {
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const right = holder.getBoundingClientRect().left + menu.offsetLeft + offset * rem;
    const left = right - menu.offsetWidth;
    if (left < MENU_MARGIN) return MENU_MARGIN - left;
    const past = right - (window.innerWidth - MENU_MARGIN);
    return past > 0 ? -past : 0;
  }

  /** Measures the menu again whenever its size changes: as it opens, and as its rows load. */
  function watchSize(node: HTMLElement) {
    if (typeof ResizeObserver === 'undefined') return;
    const watching = new ResizeObserver(() => place());
    watching.observe(node);
    return () => watching.disconnect();
  }

  const transform = $derived(
    `translateX(calc(-100% + ${offset}rem${shift === 0 ? '' : ` ${shift > 0 ? '+' : '-'} ${Math.abs(shift)}px`})) ${overflows ? 'translateY(calc(-100% - 2rem))' : ''}`
  );

  function toggle() {
    if (isActive) {
      close();
      return;
    }
    isActive = true;
    openExclusively(instance);
    // Shown at once, so that it is measured before it is first drawn.
    flushSync();
    place();
  }
</script>

<svelte:window onresize={place} />

<div class={[cls, 'floating-dropdown', isActive && 'floating-dropdown-active']}>
  <!-- the `;` after {style} is load-bearing: callers pass declarations without a trailing one
       (e.g. the song rows' `background-color:...`), so without it the two run together into a
       single invalid declaration and the browser drops the accent background, leaving the X
       icon in --accent-text on the untouched default background. -->
  <SongActionButton
    style="margin:0;{style};{isActive
      ? 'background-color:var(--accent);color:var(--accent-text);'
      : ''}"
    onclick={toggle}
    ariaLabel={tooltip ?? t('settings:more_options')}
    expanded={isActive}
    {tooltip}
  >
    {#if isActive}
      <svg
        stroke="currentColor"
        fill="currentColor"
        stroke-width="0"
        viewBox="0 0 352 512"
        height="1em"
        width="1em"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path
          d="M242.72 256l100.07-100.07c12.28-12.28 12.28-32.19 0-44.48l-22.24-22.24c-12.28-12.28-32.19-12.28-44.48 0L176 189.28 75.93 89.21c-12.28-12.28-32.19-12.28-44.48 0L9.21 111.45c-12.28 12.28-12.28 32.19 0 44.48L109.28 256 9.21 356.07c-12.28 12.28-12.28 32.19 0 44.48l22.24 22.24c12.28 12.28 32.2 12.28 44.48 0L176 322.72l100.07 100.07c12.28 12.28 32.2 12.28 44.48 0l22.24-22.24c12.28-12.28 12.28-32.19 0-44.48L242.72 256z"
        />
      </svg>
    {:else}
      <Icon />
    {/if}
  </SongActionButton>
  <div
    bind:this={ref}
    {@attach watchSize}
    class={['floating-dropdown-children', bound !== null && 'floating-dropdown-bounded']}
    style="transform:{transform};--existing-transform:{transform};transform-origin:{overflows
      ? 'bottom'
      : 'top'}{bound === null ? '' : `;max-height:${bound}px`}"
  >
    {@render children()}
  </div>
</div>

<style>
  .floating-dropdown-children {
    flex-direction: column;
    box-shadow:
      0 20px 25px -5px rgb(0 0 0 / 0.2),
      0 8px 10px -6px rgb(0 0 0 / 0.2);
    display: none;
    position: absolute;
    transform: translateX(calc(-100% + 3rem));
    transform-origin: top;
    --existing-transform: translateX(calc(-100% + 3rem));
    z-index: 100;
    padding: 0.2rem;
    background-color: var(--primary);
    color: var(--primary-text);
    border: solid 1px var(--secondary);
    border-radius: 0.4rem;
  }

  /* Bounded by the screen (bound, above): the rows scroll inside, the menu's own colours kept. Only a
     real layout shows it: the pictures, at 800x360, are where it is checked. */
  .floating-dropdown-bounded {
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-width: thin;
    scrollbar-color: var(--accent) transparent;
  }

  /* Where the rows of accounts and the Song Library (class music-menu-row) sit among the App's
     own, a line sets them apart, before them and after them. Only those rows carry the class, so a
     menu without them looks as it always did. */
  .floating-dropdown-children > :global(:not(.music-menu-row) + .music-menu-row),
  .floating-dropdown-children > :global(.music-menu-row + :not(.music-menu-row)) {
    position: relative;
    margin-top: 0.45rem;
  }

  .floating-dropdown-children > :global(:not(.music-menu-row) + .music-menu-row)::before,
  .floating-dropdown-children > :global(.music-menu-row + :not(.music-menu-row))::before {
    content: '';
    position: absolute;
    top: -0.3rem;
    left: 0.4rem;
    right: 0.4rem;
    border-top: 1px solid var(--secondary);
    pointer-events: none;
  }

  .floating-dropdown {
    position: relative;
  }

  .floating-dropdown-active .floating-dropdown-children {
    display: flex;
    animation:
      fadeIn 0.2s,
      delayBackdrop 0.2s;
    animation-fill-mode: forwards;
  }
</style>
