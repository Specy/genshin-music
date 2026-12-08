<script lang="ts">
  // The reading pages' shell: the rail (or the page's own menu), the in-theme background
  // (ReadingBackground) and a centred content column. The column's metrics live with
  // `.default-page` in App.css, where the portrait shell restates them.
  //
  // A theme's own background image is drawn here too, by ReadingBackground in place of the pattern,
  // as Home draws it; AppBackground is not used, as it is the game pages' own box.
  //
  // The page opens (pageOpening.ts) when it is reached from another page of the App; on a cold load
  // its column only fades in, as it was drawn from the prerendered HTML before any script ran.
  import type { Snippet } from 'svelte';
  import { afterNavigate } from '$app/navigation';
  import { onlyShallow } from '$lib/utils/shallowNavigation';
  import type { ClassValue } from 'svelte/elements';
  import SimpleMenu from './SimpleMenu.svelte';
  import ReadingBackground from '../theme/ReadingBackground.svelte';
  import { browserHistoryStore } from '$stores/BrowserHistoryStore';
  import { openPage } from './pageOpening';
  import { fieldsInSight } from './fieldsInSight';

  let {
    excludeMenu = false,
    children,
    menu,
    class: cls = '',
    style = '',
    contentStyle = '',
    cropped = true,
    narrow = false,
    floatingBarRoom = false,
    scroll = false,
    showBack = false,
    songsMenu = false,
    veil = false,
  }: {
    excludeMenu?: boolean;
    children?: Snippet;
    menu?: Snippet;
    class?: ClassValue;
    style?: string;
    contentStyle?: string;
    /** false: no page padding and no column, the page lays itself out edge to edge. */
    cropped?: boolean;
    /** The narrower column (55rem instead of 67.5rem), for a form read top to bottom. */
    narrow?: boolean;
    /**
     * Room at the end of the page for a bar held over its bottom edge (a sticky action bar), so
     * the last of the content can scroll clear of it.
     */
    floatingBarRoom?: boolean;
    /** Always show the document's vertical scrollbar so the column never shifts as content loads. */
    scroll?: boolean;
    /**
     * The rail's back button, to the page before this one, as the home page has it: shown only
     * when that page is one of the App's (HomePage.svelte says why a page reached by Back or
     * opened cold shows none).
     */
    showBack?: boolean;
    /** The person's songs in a panel of the rail, taken to the Player from there (SimpleMenu's `songs`). */
    songsMenu?: boolean;
    /** A veil of the page's colour behind the content (App.css's `.reading-veil`), for a page of text. */
    veil?: boolean;
  } = $props();

  let fromApp = $state(false);
  afterNavigate((navigation) => {
    if (onlyShallow(navigation)) return;
    fromApp = navigation.from !== null && navigation.type !== 'popstate';
  });

  const hasMenu = $derived(Boolean(menu) || !excludeMenu);
  // padding:0 comes first so a caller's own `style` (appended after) can
  // still override it.
  const pageStyle = $derived(cropped ? style : `padding:0;${style}`);
  // Read at init, as HomePage's `animateEntry` is: while a page is created the flag still
  // describes the navigation before it, false for the session's first page.
  const arrivedInApp = browserHistoryStore.hasSettledFirstNavigation;

  /** How tall the on-screen keyboard is, in pixels, while a field of the page is typed in (fieldsInSight). */
  let keyboard = $state(0);
</script>

<div
  class={[
    'default-page',
    floatingBarRoom && 'default-page-floating-bar',
    scroll && 'default-page-scroll',
    cls,
  ]}
  style="--page-rail:{hasMenu ? 'var(--menu-size)' : '0rem'};{pageStyle}"
  {@attach fieldsInSight((height) => (keyboard = height))}
>
  <ReadingBackground image />
  {#if menu}
    {@render menu()}
  {:else if !excludeMenu}
    <SimpleMenu showBack={showBack && fromApp} songs={songsMenu} />
  {/if}
  <main
    class={[
      'default-content',
      !arrivedInApp && 'default-content-cold',
      cropped && 'default-content-column',
      cropped && narrow && 'default-content-narrow',
      veil && 'reading-veil',
    ]}
    style={contentStyle}
    {@attach arrivedInApp && openPage}
  >
    {@render children?.()}
  </main>
  {#if keyboard > 0}
    <!-- Room under the content as tall as the keyboard over it, for its last field to scroll up. -->
    <div class="default-page-keyboard" aria-hidden="true" style:height="{keyboard}px"></div>
  {/if}
</div>

<style>
  .default-page-keyboard {
    flex-shrink: 0;
  }

  /* A field scrolled up for typing (fieldsInSight) stops short of the screen's top, so that the
     label over it shows too. */
  .default-page :global(:is(input, textarea, [contenteditable])) {
    scroll-margin-top: 3rem;
  }

  /* Keep the reading veil at full opacity, including a blog post's veil inside the column.
     Other columns fade in place so their sticky and fixed bars keep their positioning. */
  .default-content-cold:not(:global(.reading-veil), :has(:global(.reading-veil))) {
    animation: default-content-fade 0.3s ease-out;
  }

  @keyframes default-content-fade {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }
</style>
