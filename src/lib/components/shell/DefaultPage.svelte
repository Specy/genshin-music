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
  import { onMount, type Snippet } from 'svelte';
  import type { ClassValue } from 'svelte/elements';
  import SimpleMenu from './SimpleMenu.svelte';
  import ReadingBackground from '../theme/ReadingBackground.svelte';
  import { browserHistoryStore } from '$stores/BrowserHistoryStore';
  import { openPage } from './pageOpening';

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
  } = $props();

  const hasMenu = $derived(Boolean(menu) || !excludeMenu);
  // padding:0 comes first so a caller's own `style` (appended after) can
  // still override it.
  const pageStyle = $derived(cropped ? style : `padding:0;${style}`);
  // Read at init, as HomePage's `animateEntry` is: while a page is created the flag still
  // describes the navigation before it, false for the session's first page.
  const arrivedInApp = browserHistoryStore.hasSettledFirstNavigation;

  onMount(() => browserHistoryStore.enterDimmedPage());
</script>

<div
  class={[
    'default-page',
    floatingBarRoom && 'default-page-floating-bar',
    scroll && 'default-page-scroll',
    cls,
  ]}
  style="--page-rail:{hasMenu ? 'var(--menu-size)' : '0rem'};{pageStyle}"
>
  <ReadingBackground image />
  {#if menu}
    {@render menu()}
  {:else if !excludeMenu}
    <SimpleMenu />
  {/if}
  <main
    class={[
      'default-content',
      !arrivedInApp && 'default-content-cold',
      cropped && 'default-content-column',
      cropped && narrow && 'default-content-narrow',
    ]}
    style={contentStyle}
    {@attach arrivedInApp && openPage}
  >
    {@render children?.()}
  </main>
</div>

<style>
  /* No travel: the column may hold sticky and fixed bars, and a transform on it, even for 0.3s,
     would make it their containing block. */
  .default-content-cold {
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
