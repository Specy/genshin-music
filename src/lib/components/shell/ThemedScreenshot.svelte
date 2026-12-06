<script lang="ts" module>
  /**
   * A THEMED SCREENSHOT: a screenshot of the App rebuilt from one mask per theme colour, so it is
   * drawn in whatever theme is on, custom ones included. Each layer is a fill of one theme
   * variable, cut by its mask; the layers are stacked bottom first. All the masks are one image
   * (`atlas`), tiles stacked top to bottom, and a layer picks its tile with `mask-position`.
   *
   * The masks are made by a script that shoots the scene once per theme variable (that one white,
   * every other black) and turns each shot into how much that colour paints every pixel.
   */
  export type ThemedShotLayer =
    /** A colour (a `var(--…)` or a fixed one), over the whole picture or cut by tile `tile`. */
    | { color: string; tile?: number; y?: number; image?: undefined }
    /** Where the theme's background image goes. */
    | { image: true; color?: undefined };

  export type ThemedShot = {
    /** The mask image, relative to the App's base. */
    atlas: string;
    /** The picture's size in the screenshot's pixels (the shot below `cropTop`). */
    width: number;
    height: number;
    /** How many rows of the full screenshot were cut off its top, and its full height. */
    cropTop: number;
    sourceHeight: number;
    /** `mask-size`'s height: all the tiles, as a percentage of one. */
    maskHeight: number;
    layers: ThemedShotLayer[];
  };
</script>

<script lang="ts">
  import { gameAsset } from '$lib/utils/appPathname';

  let {
    shot,
    backgroundImage = '',
  }: {
    shot: ThemedShot;
    /** The theme's background image for the page this picture shows, or '' for none. */
    backgroundImage?: string;
  } = $props();

  const stageStyle = $derived(
    [
      `--themed-shot-ratio:${shot.width / shot.height}`,
      `--themed-shot-atlas:url(${JSON.stringify(gameAsset(shot.atlas))})`,
      `--themed-shot-mask-height:${shot.maskHeight}%`,
      // The theme's image covers the whole screen in the App, so here it covers the full
      // screenshot, of which this picture is the bottom part.
      `--themed-shot-image-top:${(-shot.cropTop / shot.height) * 100}%`,
      `--themed-shot-image-height:${(shot.sourceHeight / shot.height) * 100}%`,
    ].join(';')
  );
</script>

<!-- Like the screenshot it replaces: as large as it takes to cover the box, its bottom on the
     box's bottom and centred across. -->
<div class="themed-shot" aria-hidden="true">
  <div class="themed-shot-stage" style={stageStyle}>
    {#each shot.layers as layer, i (i)}
      {#if layer.image}
        {#if backgroundImage}
          <div
            class="themed-shot-image"
            style:background-image={`url(${JSON.stringify(backgroundImage)})`}
          ></div>
        {/if}
      {:else if layer.tile === undefined}
        <div class="themed-shot-layer" style:background-color={layer.color}></div>
      {:else}
        <div
          class="themed-shot-layer themed-shot-masked"
          style:background-color={layer.color}
          style:--themed-shot-y={`${layer.y}%`}
        ></div>
      {/if}
    {/each}
  </div>
</div>

<style>
  .themed-shot {
    position: absolute;
    inset: 0;
    overflow: hidden;
    border-radius: inherit;
    container-type: size;
  }

  .themed-shot-stage {
    position: absolute;
    bottom: 0;
    left: 50%;
    width: max(100cqw, 100cqh * var(--themed-shot-ratio));
    aspect-ratio: var(--themed-shot-ratio);
    transform: translateX(-50%);
  }

  .themed-shot-layer,
  .themed-shot-image {
    position: absolute;
    inset: 0;
  }

  .themed-shot-image {
    top: var(--themed-shot-image-top);
    height: var(--themed-shot-image-height);
    bottom: auto;
    background-size: cover;
    background-position: center;
    background-repeat: no-repeat;
  }

  .themed-shot-masked {
    -webkit-mask-image: var(--themed-shot-atlas);
    mask-image: var(--themed-shot-atlas);
    -webkit-mask-size: 100% var(--themed-shot-mask-height);
    mask-size: 100% var(--themed-shot-mask-height);
    -webkit-mask-position: 0 var(--themed-shot-y);
    mask-position: 0 var(--themed-shot-y);
    -webkit-mask-repeat: no-repeat;
    mask-repeat: no-repeat;
  }
</style>
