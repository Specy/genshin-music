<script lang="ts">
  /**
   * A part of accounts, sync or the Song Library, shown only while the switch is on
   * (src/lib/music/switch.svelte.ts). The part is loaded the first time it shows, behind `load`,
   * so that a page which places one imports no more than the switch: with the switch off, nothing
   * of the part, nor of the stores it reads, is loaded.
   */
  import type { Component } from 'svelte';
  import { music } from '$lib/music/switch.svelte';

  let { load }: { load: () => Promise<{ default: Component }> } = $props();
</script>

{#if music.on}
  {#await load() then part}
    <part.default />
  {:catch}
    <!-- A part that did not load leaves its place empty: the App goes on as it is. -->
  {/await}
{/if}
