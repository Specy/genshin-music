<script lang="ts">
  /**
   * The icon of a place a song is kept in, one source for the Songs panel's filters and its rows'
   * marks so that the two never differ: a cloud for the Account; for this device a phone on a
   * mobile device and a screen elsewhere, by the App's own test of a mobile device (IS_MOBILE).
   * Its other attributes go to the icon.
   */
  import type { SVGAttributes } from 'svelte/elements';
  import IconCloud from '~icons/fa6-solid/cloud';
  import IconDesktop from '~icons/fa6-solid/desktop';
  import IconMobileScreen from '~icons/fa6-solid/mobile-screen';
  import { globalConfigStore } from '$stores/GlobalConfigStore.svelte';
  import type { SongPlace } from '$lib/sync/memory';

  let { place, ...rest }: { place: SongPlace } & SVGAttributes<SVGSVGElement> = $props();
</script>

{#if place === 'account'}
  <IconCloud {...rest} />
{:else if globalConfigStore.state.IS_MOBILE}
  <IconMobileScreen {...rest} />
{:else}
  <IconDesktop {...rest} />
{/if}
