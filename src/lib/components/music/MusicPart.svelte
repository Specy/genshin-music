<script lang="ts" generics="Props extends Record<string, unknown>">
  /**
   * As MusicOnly, for a part that takes props: shown only while the switch is on, and with
   * `signedIn` only while someone is signed in, and loaded the first time it shows, so that a page
   * or a row which places one imports no more than the switch, and a person signed out loads
   * nothing of what only a signed-in person has. A part that cannot be loaded says so in its place
   * with "Try again", as MusicOnly's does.
   */
  import type { Component } from 'svelte';
  import { music } from '$lib/music/switch.svelte';
  import MusicNotLoaded from './MusicNotLoaded.svelte';

  let {
    load,
    props,
    signedIn = false,
  }: {
    load: () => Promise<{ default: Component<Props> }>;
    props: Props;
    signedIn?: boolean;
  } = $props();
  /** Raised by "Try again": the part is loaded once more. */
  let tries = $state(0);
</script>

{#if music.on && (!signedIn || music.signedIn)}
  {#key tries}
    {#await load() then part}
      <part.default {...props} />
    {:catch}
      <MusicNotLoaded retry={() => (tries += 1)} retried={tries > 0} />
    {/await}
  {/key}
{/if}
