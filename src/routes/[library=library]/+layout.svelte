<script lang="ts">
  /**
   * The Song Library's pages (the library, a song's page, an author's page) share one mini player,
   * mounted here and not by each page, so that it stays on screen from page to page. Loaded only
   * while the music switch is on, as every music part is (MusicOnly): with it off nothing of it is
   * loaded. A part that cannot be loaded says nothing here: the page under it says so already.
   */
  import { afterNavigate, beforeNavigate } from '$app/navigation';
  import { music } from '$lib/music/switch.svelte';

  let { children } = $props();

  // A SONG OPENED FROM THE LIBRARY'S PAGES (a card's title, on the library, a song's or an author's
  // page) glides up to its top from where the page was, rather than SvelteKit's jump there (the
  // owner, 2026-12-09): the song is seen from its start, and seen to be come to. Only for a link
  // followed to a song's page from one of these: a way back or forward keeps the place it
  // remembers, and reduced motion keeps the jump. The page is put back where it was at once, and
  // nothing is drawn between SvelteKit's reset and that. The song's page may not be that tall yet
  // (its outline while it loads, the song opened from another song's page): the document is held
  // at least as tall as the place it starts from until the glide is at the top, or it would start
  // only as far down as the outline lets it, which on a wide screen is none.
  let leftAt = 0;
  let releaseHeight = () => {};
  beforeNavigate(() => {
    leftAt = window.scrollY;
  });
  afterNavigate((navigation) => {
    if (navigation.type !== 'link' || leftAt <= 0) return;
    if (!navigation.from?.route.id?.startsWith('/[library=library]')) return;
    if (!navigation.to?.route.id?.startsWith('/[library=library]/song/')) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    releaseHeight();
    const root = document.documentElement;
    root.style.minHeight = `${leftAt + window.innerHeight}px`;
    const atTop = () => {
      if (window.scrollY <= 0) releaseHeight();
    };
    // a glide stopped short (the person scrolls) lets go of it too
    const fallback = setTimeout(() => releaseHeight(), 2000);
    releaseHeight = () => {
      root.style.removeProperty('min-height');
      window.removeEventListener('scroll', atTop);
      clearTimeout(fallback);
      releaseHeight = () => {};
    };
    window.addEventListener('scroll', atTop, { passive: true });
    window.scrollTo({ top: leftAt, behavior: 'instant' });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  function loadBar() {
    return import('$cmp/music/library/LibraryListenBar.svelte').catch((error: unknown) => {
      console.warn('library: the mini player was not loaded', error);
      return null;
    });
  }
</script>

{@render children()}
{#if music.on}
  {#await loadBar() then bar}
    {#if bar !== null}<bar.default />{/if}
  {/await}
{/if}
