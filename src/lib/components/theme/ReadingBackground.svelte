<script lang="ts">
  // The reading pages' own background (DefaultPage, Home): a soft glow of the accent at the top
  // and the "Starsong" tiles of staff lines and notes, faint, behind the content. The page it sits
  // in has to be its containing block (`position: relative`) over the page's full scroll height,
  // so the pattern scrolls with the content and starts at the same point on every page.
  //
  // The tiles are a layer of their own, apart from the content's: drawing a stretch of them costs
  // far more than drawing the text and cards over it (their curves are drawn again for every
  // stretch), so on a fast scroll the content no longer waits for them, and a change to the
  // content (a button pressed, a card hovered) does not draw them again.
  //
  // A theme that sets its own background image for the page wins over the glow and the tiles. With
  // `image` (DefaultPage) that image is drawn instead, the way Home draws it (AppBackground under
  // HomePage's veil of the page's colour): covering the window and staying put while the page
  // scrolls. Without it (Home, which draws the image itself) nothing is drawn then.
  import { MediaQuery } from 'svelte/reactivity';
  import { ThemeProvider as theme, type BackgroundProps } from '$core/theme/ThemeProvider.svelte';
  import { motionSafeThemeImage } from '$core/theme/themeImages';
  import { REDUCED_MOTION_QUERY } from '$lib/utils/reducedMotion';
  import linesTile from '$lib/assets/images/background/tile-starsong-lines.svg';
  import notesAccentTile from '$lib/assets/images/background/tile-starsong-notes-accent.svg';
  import notesIconTile from '$lib/assets/images/background/tile-starsong-notes-icon.svg';
  import notesTextTile from '$lib/assets/images/background/tile-starsong-notes-text.svg';

  let { page = 'Main', image = false }: { page?: BackgroundProps; image?: boolean } = $props();

  // A tile's address as a quoted CSS url(): the small tiles are inlined as data: URIs, which an
  // unquoted url() does not take.
  const mask = (tile: string) => `url(${JSON.stringify(tile)})`;

  const themeImage = $derived(theme.getOther(`backgroundImage${page}`));
  // MediaQuery calls `matchMedia` as it is made. The test DOM has none, and the page tests that
  // mount this background stand none in; without it the answer is "no", as prefersReducedMotion()
  // gives it.
  const reducedMotion =
    typeof globalThis.matchMedia === 'function' ? new MediaQuery(REDUCED_MOTION_QUERY) : null;
  const drawnImage = $derived(motionSafeThemeImage(themeImage, reducedMotion?.current ?? false));
  // HomePage's veil, word for word: the image reads through the page's colour, faintly. From
  // --background, so that the first paint's copy of a theme (themeCopy.ts) colours it too.
  const veil = 'color-mix(in srgb, var(--background) 90%, transparent)';
</script>

{#if !themeImage}
  <div class="reading-background" aria-hidden="true">
    <div class="reading-background-glow"></div>
    <div class="reading-background-tiles">
      <!-- Every tile is one colour of the pattern, drawn as a mask over a colour of the theme so
           the pattern follows it: the lines and the notes' sparkles over the page's text colour,
           the notes over the icon colour and the accent. -->
      <div
        class="reading-background-tile"
        style:-webkit-mask-image={mask(linesTile)}
        style:mask-image={mask(linesTile)}
      ></div>
      <div
        class="reading-background-tile reading-background-notes-icon"
        style:-webkit-mask-image={mask(notesIconTile)}
        style:mask-image={mask(notesIconTile)}
      ></div>
      <div
        class="reading-background-tile reading-background-notes-accent"
        style:-webkit-mask-image={mask(notesAccentTile)}
        style:mask-image={mask(notesAccentTile)}
      ></div>
      <div
        class="reading-background-tile"
        style:-webkit-mask-image={mask(notesTextTile)}
        style:mask-image={mask(notesTextTile)}
      ></div>
    </div>
  </div>
{:else if image}
  <div
    class="reading-background-image"
    aria-hidden="true"
    style:background-image="linear-gradient({veil}, {veil}), url({JSON.stringify(drawnImage)})"
  ></div>
{/if}

<style>
  /* z-index -1: it paints under everything of the page that is in flow, without making the page a
     stacking context that would trap the rail and the page's popups under the shell's floating
     parts. In landscape it starts after the rail (`--page-rail`, set by DefaultPage), so the
     pattern is centred on the content area. */
  .reading-background {
    position: absolute;
    inset: 0;
    left: var(--page-rail, 0rem);
    z-index: -1;
    overflow: hidden;
    pointer-events: none;
  }

  .reading-background-glow {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    height: 35rem;
    background: radial-gradient(70% 100% at 50% 0%, rgba(var(--accent-rgb), 0.13), transparent);
  }

  /* Its own layer (see the header), which the compositor scrolls as it is. */
  .reading-background-tiles {
    position: absolute;
    inset: 0;
    will-change: transform;
  }

  /* The theme's image covers the whole window, under the rail too, as on Home. */
  .reading-background-image {
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    height: 100vh;
    z-index: -1;
    pointer-events: none;
    background-size: cover;
    background-position: center;
    background-repeat: no-repeat;
  }

  @media (orientation: portrait) {
    .reading-background {
      left: 0;
    }
  }

  /* One size and position for both tiles, so they stay aligned with each other; rem so the app's
     scale setting scales the pattern with everything else. */
  .reading-background-tile {
    position: absolute;
    inset: 0;
    opacity: 0.25;
    background-color: var(--background-text);
    -webkit-mask-repeat: repeat;
    mask-repeat: repeat;
    -webkit-mask-position: center top;
    mask-position: center top;
    -webkit-mask-size: 100rem 75rem;
    mask-size: 100rem 75rem;
  }

  .reading-background-notes-icon {
    background-color: var(--icon-color);
  }

  .reading-background-notes-accent {
    background-color: var(--accent);
  }

  @media print {
    .reading-background,
    .reading-background-image {
      display: none;
    }
  }
</style>
