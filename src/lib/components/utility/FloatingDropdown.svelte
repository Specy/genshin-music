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

  /** The part of the window a menu may cover, in pixels: the whole window, less the App's rail. */
  interface Room {
    left: number;
    top: number;
    right: number;
    bottom: number;
  }

  /**
   * The window less the App's rail (MenuSidebar's `.menu`): its right edge where it is a column at
   * the left (landscape), its top edge where it is a bar along the bottom (portrait). A rail slid
   * out of the window takes nothing.
   */
  function freeRoom(): Room {
    const room = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
    for (const rail of document.querySelectorAll('.menu-wrapper > .menu')) {
      const box = rail.getBoundingClientRect();
      const shown =
        box.width > 0 &&
        box.height > 0 &&
        box.right > 0 &&
        box.bottom > 0 &&
        box.left < room.right &&
        box.top < room.bottom;
      if (!shown) continue;
      if (box.height >= box.width) {
        if (box.left < room.right / 2) room.left = Math.max(room.left, box.right);
      } else if (box.top > room.bottom / 2) {
        room.bottom = Math.min(room.bottom, box.top);
      }
    }
    return room;
  }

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
  import AppButton from '../inputs/AppButton.svelte';
  import { provideFloatingDropdown } from './floatingDropdown';
  import { t } from '$i18n/binding.svelte';
  import { closesOnBack } from '$cmp/shell/closesOnBack.svelte';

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
    ignoreClickOutside = false,
    label,
  }: {
    children: Snippet;
    /** Words beside the icon: the toggle is then the App's button (AppButton), the icon at its
     *  start, on the accent while the menu is open, and the menu hangs under it by its right edge
     *  (offset aside). Without it, the toggle is the square icon button that becomes an X. */
    label?: Snippet;
    /** What the toggle says on hover, and its name; "More options" where none is given. */
    tooltip?: string;
    Icon: Component;
    class?: ClassValue;
    /** How far, in rem, the menu's right edge stands past its button's left edge. */
    offset?: number;
    style?: string;
    ignoreClickOutside?: boolean;
    onClose?: () => void;
  } = $props();

  let isActive = $state(false);
  // The open menu is drawn in the browser's top layer (a manual popover), over everything else on
  // the page: the rail and the panels too, whatever stacking context its button is inside (a glass
  // card's blur makes one). It is placed in the window's pixels (at): below its button, its right
  // edge `offset` past the button's start, and moved sideways to keep inside the room the rail
  // leaves (freeRoom); above its button (up) where it does not fit below and fits above; and where
  // it fits on neither side, on the side with more room, as tall as that room (bound), scrolling
  // inside. Measured as it opens and on every frame while open, so that it follows its button as
  // the page scrolls or a panel moves; it closes once its button has left the room.
  let at: { left: number; top: number | null; bottom: number | null } | null = $state(null);
  let up = $state(false);
  let bound: number | null = $state(null);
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
    hide();
    // Measured anew as it opens again.
    at = null;
    up = false;
    bound = null;
    releaseIfOpen(instance);
    onClose?.();
  }

  // Back closes the menu the person opened, as a press beside it does.
  closesOnBack(
    () => isActive,
    () => close()
  );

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

  /** Measures where the open menu goes (above). Called from events and frames, never from an effect. */
  function place() {
    const holder = ref?.parentElement;
    if (!isActive || ref === undefined || holder === null || holder === undefined) return;
    const button = holder.getBoundingClientRect();
    const room = freeRoom();
    // Its whole height, borders included, also while a bound holds it shorter.
    const height = ref.scrollHeight + (ref.offsetHeight - ref.clientHeight);
    const below = room.bottom - MENU_MARGIN - button.bottom;
    const above = button.top - room.top - MENU_MARGIN;
    if (height <= below) {
      up = false;
      bound = null;
    } else if (height <= above) {
      up = true;
      bound = null;
    } else {
      up = above > below;
      bound = Math.max(MENU_MIN, Math.floor(Math.max(above, below)));
    }
    // Leftward from its button; moved right where it would pass the rail or the window's left
    // edge, and left where it would pass the right one. The left edge wins on a menu wider than
    // the room.
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const width = ref.offsetWidth;
    const left = Math.max(
      room.left + MENU_MARGIN,
      Math.min(
        (label === undefined ? button.left + offset * rem : button.right) - width,
        room.right - MENU_MARGIN - width
      )
    );
    const top = up ? null : button.bottom;
    const bottom = up ? window.innerHeight - button.top : null;
    // Written only when it moved: this runs on every frame while the menu is open.
    if (at?.left !== left || at.top !== top || at.bottom !== bottom) at = { left, top, bottom };
  }

  /** Whether the menu's button is hidden, or out of the room the rail leaves (scrolled away). */
  function buttonGone(): boolean {
    const holder = ref?.parentElement;
    if (holder === null || holder === undefined) return true;
    const button = holder.getBoundingClientRect();
    const room = freeRoom();
    return (
      (button.width === 0 && button.height === 0) ||
      button.right <= room.left ||
      button.left >= room.right ||
      button.bottom <= room.top ||
      button.top >= room.bottom
    );
  }

  function hide() {
    try {
      if (ref?.matches(':popover-open')) ref.hidePopover();
    } catch {
      // A browser without popovers draws the menu where it is, under what stacks above it.
    }
  }

  // Follows its button while open: the page scrolls under it, a panel slides, the window turns.
  $effect(() => {
    if (!isActive) return;
    let frame = requestAnimationFrame(function follow() {
      if (buttonGone()) {
        close();
        return;
      }
      place();
      frame = requestAnimationFrame(follow);
    });
    return () => cancelAnimationFrame(frame);
  });

  function toggle() {
    if (isActive) {
      close();
      return;
    }
    isActive = true;
    openExclusively(instance);
    // Shown at once, so that it is measured before it is first drawn.
    flushSync();
    try {
      if (ref !== undefined && !ref.matches(':popover-open')) ref.showPopover();
    } catch {
      // No popovers in this browser: the menu is drawn in the page (hide()).
    }
    place();
  }
</script>

<div class={[cls, 'floating-dropdown', isActive && 'floating-dropdown-active']}>
  <!-- the `;` after {style} is load-bearing: callers pass declarations without a trailing one
       (e.g. the song rows' `background-color:...`), so without it the two run together into a
       single invalid declaration and the browser drops the accent background, leaving the X
       icon in --accent-text on the untouched default background. -->
  {#if label !== undefined}
    <AppButton
      style="margin:0;{style}"
      onclick={toggle}
      toggled={isActive}
      expanded={isActive}
      {tooltip}
    >
      {#snippet icon()}<Icon aria-hidden="true" />{/snippet}
      {@render label()}
    </AppButton>
  {:else}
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
  {/if}
  <div
    bind:this={ref}
    popover="manual"
    class={['floating-dropdown-children', bound !== null && 'floating-dropdown-bounded']}
    style:left={at === null ? undefined : `${at.left}px`}
    style:top={at === null ? undefined : at.top === null ? 'auto' : `${at.top}px`}
    style:bottom={at?.bottom == null ? undefined : `${at.bottom}px`}
    style:max-height={bound === null ? undefined : `${bound}px`}
    style:transform-origin={up ? 'bottom' : 'top'}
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
    /* In the top layer, placed in the window's pixels (place()); its own width whatever its
       place, so that it is measured the same wherever it goes. The popover's own inset, margin
       and overflow are taken back: a row's tooltip reaches out of it. */
    position: fixed;
    inset: auto;
    left: 0;
    top: 0;
    margin: 0;
    width: max-content;
    max-width: calc(100vw - 16px);
    overflow: visible;
    transform-origin: top;
    /* Its opening animation (fadeIn) scales it with nothing more. */
    --existing-transform: scale(1);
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
