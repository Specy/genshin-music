<script lang="ts">
  /**
   * The Song Library's pages (the library, a song's page, an author's page) share one mini player,
   * mounted here and not by each page, so that it stays on screen from page to page. Loaded only
   * while the music switch is on, as every music part is (MusicOnly): with it off nothing of it is
   * loaded. A part that cannot be loaded says nothing here: the page under it says so already.
   */
  import { music } from '$lib/music/switch.svelte';

  let { children } = $props();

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
