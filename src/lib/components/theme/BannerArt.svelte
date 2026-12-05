<script lang="ts">
  // The background's two tiles drawn stronger inside a card, as decoration, fading out so the
  // card's text stays readable: the Song hero, the Author and Account header, the picked song on
  // Publish. The card must be `position: relative`; this covers it (or its top `height`), takes
  // its radius and never takes a click.
  //
  // `fade`: 'corner' keeps the art in the top end corner and fades it toward the opposite one
  // (the Song hero, Publish); 'side' keeps it at the end side and fades it toward the start (the
  // Author and Account header). `strength` scales both tiles' opacity, 1 being the design's.
  import type { ClassValue } from 'svelte/elements';
  import linesTile from '$lib/assets/images/background/tile-starsong-lines.svg';
  import notesTile from '$lib/assets/images/background/tile-starsong-notes.svg';

  let {
    fade = 'corner',
    strength = 1,
    height,
    class: cls = '',
  }: {
    fade?: 'corner' | 'side';
    strength?: number;
    /** A CSS length: only the card's top band holds the art. Unset, it covers the whole card. */
    height?: string;
    class?: ClassValue;
  } = $props();

  const lines = $derived((fade === 'corner' ? 0.55 : 0.6) * strength);
  const notes = $derived((fade === 'corner' ? 0.7 : 0.75) * strength);
</script>

<div
  class={['banner-art', `banner-art-${fade}`, cls]}
  aria-hidden="true"
  style:height
  style:bottom={height === undefined ? '0' : 'auto'}
>
  <div
    class="banner-art-tile banner-art-lines"
    style="-webkit-mask-image:url({linesTile});mask-image:url({linesTile});opacity:{lines}"
  ></div>
  <div
    class="banner-art-tile banner-art-notes"
    style="background-image:url({notesTile});opacity:{notes}"
  ></div>
</div>

<style>
  /* The fade is a mask on the wrapper, the lines' colour a mask on the tile itself: two elements,
     so the two masks multiply without mask-composite. */
  .banner-art {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    border-radius: inherit;
    overflow: hidden;
    pointer-events: none;
  }

  .banner-art-corner {
    -webkit-mask-image: radial-gradient(120% 110% at 100% 0%, #000 25%, transparent 72%);
    mask-image: radial-gradient(120% 110% at 100% 0%, #000 25%, transparent 72%);
    --banner-art-offset: 19.1875rem -32.5rem;
  }

  .banner-art-side {
    -webkit-mask-image: linear-gradient(to right, transparent 22%, #000 62%);
    mask-image: linear-gradient(to right, transparent 22%, #000 62%);
    --banner-art-offset: 32.9375rem -32.8125rem;
  }

  /* Right-to-left text puts the end on the left: the art follows it. */
  :global([dir='rtl']) .banner-art-corner {
    -webkit-mask-image: radial-gradient(120% 110% at 0% 0%, #000 25%, transparent 72%);
    mask-image: radial-gradient(120% 110% at 0% 0%, #000 25%, transparent 72%);
  }

  :global([dir='rtl']) .banner-art-side {
    -webkit-mask-image: linear-gradient(to left, transparent 22%, #000 62%);
    mask-image: linear-gradient(to left, transparent 22%, #000 62%);
  }

  .banner-art-tile {
    position: absolute;
    inset: 0;
  }

  .banner-art-lines {
    background-color: currentColor;
    -webkit-mask-repeat: repeat;
    mask-repeat: repeat;
    -webkit-mask-position: var(--banner-art-offset);
    mask-position: var(--banner-art-offset);
    -webkit-mask-size: 100rem 75rem;
    mask-size: 100rem 75rem;
  }

  .banner-art-notes {
    background-repeat: repeat;
    background-position: var(--banner-art-offset);
    background-size: 100rem 75rem;
  }
</style>
