<script lang="ts">
  import type { Snippet } from 'svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import { ThemeProvider as theme, type BackgroundProps } from '$core/theme/ThemeProvider.svelte';
  import { motionSafeThemeImage } from '$core/theme/themeImages';
  import { REDUCED_MOTION_QUERY } from '$lib/utils/reducedMotion';
  import { setPageBackground } from './pageBackground';

  let { page, children }: { page: BackgroundProps; children: Snippet } = $props();

  const reducedMotion = new MediaQuery(REDUCED_MOTION_QUERY);
  const backgroundImage = $derived(
    motionSafeThemeImage(theme.getOther(`backgroundImage${page}`), reducedMotion.current)
  );
  // THE answer to "does this page show a background image": the class below and what the page's
  // components read through the context (./pageBackground.ts) are this one derived
  const hasBackgroundImage = $derived(Boolean(backgroundImage));
  setPageBackground({
    get hasImage() {
      return hasBackgroundImage;
    },
  });
</script>

<div
  class="app bg-image"
  class:has-background-image={hasBackgroundImage}
  style="background-image:url({backgroundImage})"
>
  {@render children()}
</div>

<style>
  .bg-image {
    background-size: cover;
    background-position: center;
    background-repeat: no-repeat;
  }
</style>
