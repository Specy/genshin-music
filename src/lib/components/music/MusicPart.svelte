<script module lang="ts">
  import type { Component } from 'svelte';

  /**
   * Each part loaded, by the loader that loaded it: placed again with the same loader, it renders
   * at once, in the same pass as what places it, rather than a frame later as an `{#await}` of an
   * import already done would. So a row drawn again (a folder opened again, a menu opened again)
   * has its mark from its first frame. A loader is the same function each time only where it is
   * named outside the markup, as the song rows name theirs.
   */
  const loaded = new WeakMap<object, Component<never>>();
</script>

<script lang="ts" generics="Props extends Record<string, unknown>">
  /**
   * As MusicOnly, for a part that takes props: shown only while the switch is on, and with
   * `signedIn` only while someone is signed in, and loaded the first time it shows, so that a page
   * or a row which places one imports no more than the switch, and a person signed out loads
   * nothing of what only a signed-in person has. A part loaded once renders at once the next time
   * it is placed (`loaded`, above). A part that cannot be loaded says so in its place with "Try
   * again", as MusicOnly's does.
   */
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
  /** The part, when its loader loaded it before. */
  const known = $derived(loaded.get(load) as Component<Props> | undefined);

  /** Loads the part, and keeps it for the next time it is placed. */
  async function loadAndKeep() {
    const part = await load();
    loaded.set(load, part.default as Component<never>);
    return part;
  }
</script>

{#if music.on && (!signedIn || music.signedIn)}
  {#if known !== undefined}
    {@const Part = known}
    <Part {...props} />
  {:else}
    {#key tries}
      {#await loadAndKeep() then part}
        <part.default {...props} />
      {:catch}
        <MusicNotLoaded retry={() => (tries += 1)} retried={tries > 0} />
      {/await}
    {/key}
  {/if}
{/if}
