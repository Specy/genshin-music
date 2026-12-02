<script lang="ts" generics="Props extends Record<string, unknown>">
  /**
   * As MusicOnly, for a part that takes props: shown only while the switch is on, and with
   * `signedIn` only while someone is signed in, and loaded the first time it shows, so that a page
   * or a row which places one imports no more than the switch, and a person signed out loads
   * nothing of what only a signed-in person has.
   */
  import type { Component } from 'svelte';
  import { music } from '$lib/music/switch.svelte';

  let {
    load,
    props,
    signedIn = false,
  }: {
    load: () => Promise<{ default: Component<Props> }>;
    props: Props;
    signedIn?: boolean;
  } = $props();
</script>

{#if music.on && (!signedIn || music.signedIn)}
  {#await load() then part}
    <part.default {...props} />
  {:catch}
    <!-- A part that did not load leaves its place empty: the App goes on as it is. -->
  {/await}
{/if}
