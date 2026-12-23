<script lang="ts">
  /**
   * A part of accounts, sync or the Song Library, shown only while the switch is on
   * (src/lib/music/switch.svelte.ts). The part is loaded the first time it shows, behind `load`,
   * so that a page which places one imports no more than the switch: with the switch off, nothing
   * of the part, nor of the stores it reads, is loaded. A part that cannot be loaded, as with no
   * connection, says so in its place with "Try again"; a part that is a whole page (`whole`), as a
   * page does (MusicNotLoaded). A whole page arrives after the route's placeholder, when the page's
   * own opening is over, so it opens as it arrives (pageOpening.ts).
   */
  import type { Component } from 'svelte';
  import { music } from '$lib/music/switch.svelte';
  import MusicNotLoaded from './MusicNotLoaded.svelte';
  import { openPage } from '../shell/pageOpening';

  let { load, whole = false }: { load: () => Promise<{ default: Component }>; whole?: boolean } =
    $props();
  /** Raised by "Try again": the part is loaded once more. */
  let tries = $state(0);
</script>

{#if music.on}
  {#key tries}
    {#await load() then part}
      {#if whole}
        <!-- No box of its own (display: contents): only what the opening is played on. -->
        <div class="music-only-page" {@attach openPage}><part.default /></div>
      {:else}
        <part.default />
      {/if}
    {:catch}
      <MusicNotLoaded retry={() => (tries += 1)} retried={tries > 0} {whole} />
    {/await}
  {/key}
{/if}

<style>
  .music-only-page {
    display: contents;
  }
</style>
