<script module lang="ts">
  import type { Ink } from '../utility/inkFit';

  /** What each of the place glyphs draws, measured (inkFit.ts). */
  export const PLACE_GLYPH_INK = {
    cloud: [1.25, 0.875],
    mobile: [0.688, 1],
    desktop: [1.125, 1],
  } as const satisfies Record<string, Ink>;
</script>

<script lang="ts">
  /**
   * The icon of a place a song is kept in, one source for the Songs panel's filters and its rows'
   * marks so that the two never differ: a cloud for the Account; for this device a phone on a
   * mobile device and a screen elsewhere, by the App's own test of a mobile device (IS_MOBILE).
   * Its other attributes go to the icon.
   *
   * `side`, a CSS length, draws the glyph by its INK rather than its viewBox (inkFit.ts), so that a
   * narrow phone and a wide cloud read as one size where they stand in one column (PlaceMark).
   * Left out, the icon keeps its own size, as a menu row's slot (FloatingDropdownIcon) wants.
   */
  import type { SVGAttributes } from 'svelte/elements';
  import IconCloud from '~icons/fa6-solid/cloud';
  import IconDesktop from '~icons/fa6-solid/desktop';
  import IconMobileScreen from '~icons/fa6-solid/mobile-screen';
  import { globalConfigStore } from '$stores/GlobalConfigStore.svelte';
  import type { SongPlace } from '$lib/sync/memory';
  import { inkScale } from '../utility/inkFit';

  let {
    place,
    side,
    style,
    ...rest
  }: { place: SongPlace; side?: string } & SVGAttributes<SVGSVGElement> = $props();

  const glyph = $derived(
    place === 'account' ? 'cloud' : globalConfigStore.state.IS_MOBILE ? 'mobile' : 'desktop'
  );
  const sized = $derived(
    side === undefined
      ? style
      : `height:calc(${side} * ${inkScale(PLACE_GLYPH_INK[glyph]).toFixed(3)});width:auto;${style ?? ''}`
  );
</script>

{#if glyph === 'cloud'}
  <IconCloud {...rest} style={sized} />
{:else if glyph === 'mobile'}
  <IconMobileScreen {...rest} style={sized} />
{:else}
  <IconDesktop {...rest} style={sized} />
{/if}
