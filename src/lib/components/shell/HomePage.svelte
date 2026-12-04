<script lang="ts">
  // The live home screen: the '/' route's whole body. Home.svelte is the same content in the old
  // floating-popup wrapper, kept dormant - see HomeContent.svelte's header for the revert steps.
  import { onMount } from 'svelte';
  import { afterNavigate } from '$app/navigation';
  import { onlyShallow } from '$lib/utils/shallowNavigation';
  import { browserHistoryStore } from '$stores/BrowserHistoryStore';
  import { game } from '$game';
  import { t } from '$i18n/binding.svelte';
  import PageMetadata from './PageMetadata.svelte';
  import { jsonLdScriptTag, softwareApplicationLd } from '$lib/seo';
  import SimpleMenu from './SimpleMenu.svelte';
  import HomeContent from './HomeContent.svelte';
  import HomeAbout from './HomeAbout.svelte';
  import ReadingBackground from '../theme/ReadingBackground.svelte';

  // THE BACK BUTTON ONLY EXISTS WHEN THERE IS SOMETHING TO GO BACK TO. As a page, '/' is also
  // where a direct link, a bookmark and an installed PWA all land (manifest start_url is '.'), and
  // on those there is no in-app page behind this one - a back button would either dead-end or walk
  // the user out of the app. afterNavigate runs once on mount with the navigation that produced the
  // current page: `from` is null exactly for that first entry (type 'enter'), and non-null for
  // every client-side navigation that came from another route of this app.
  //
  // POPSTATE IS EXCLUDED, and `from !== null` alone is NOT enough. Arriving by Back means the
  // entry we land on was pushed earlier, and it can perfectly well be the document's FIRST one:
  // land on '/' directly, open /changelog, press Back, and `from` is /changelog even though
  // nothing of this app sits behind '/'. Measured before this guard existed: the button appeared
  // and clicking it left the app entirely (about:blank in a fresh context; whatever preceded the
  // app in a real tab). SvelteKit gives no way to tell that first entry apart from a deeper one -
  // history.state's index is seeded from Date.now() at document load, so its value says nothing
  // on its own - so only a forward navigation, which always pushes an app page behind this one,
  // earns the button. A user who arrived by Back still has the browser's own Back to go on with.
  let arrivedInApp = $state(false);
  afterNavigate((navigation) => {
    if (onlyShallow(navigation)) return;
    arrivedInApp = navigation.from !== null && navigation.type !== 'popstate';
  });

  // ARRIVING FROM ANOTHER PAGE ANIMATES; LANDING HERE COLD DOES NOT. A cold load already has its
  // own arrival - the browser's - and fading the first paint of the app on top of that reads as
  // slowness, so the animation is reserved for the in-app hop where '/' replaces a page that was
  // already on screen.
  //
  // READ AT INIT, NOT IN afterNavigate, and that ordering IS the mechanism: every afterNavigate
  // callback runs only once the new page's components exist, so the flag still describes the
  // PREVIOUS navigation while this component is initialising - false on the initial load, true on
  // every navigation after it. Deciding in afterNavigate instead would mean rendering the page at
  // its natural opacity first and only then asking it to animate in from nothing.
  //
  // A plain const, not $state: which navigation created this instance cannot change during its
  // life, and SvelteKit builds a fresh HomePage for every arrival at '/'.
  // When arriving from a page that already painted the dimmed reading background (DefaultPage),
  // keep the background overlay steady at full opacity and animate only the content inside it, so
  // a bright theme wallpaper never flashes through an opacity-0 backdrop.
  const animateEntry = browserHistoryStore.hasSettledFirstNavigation;
  const animateBackground = animateEntry && !browserHistoryStore.previousPageHadDimmedBackground;

  onMount(() => browserHistoryStore.enterDimmedPage());

  const metadataKeys = {
    genshin: { title: 'home:title_genshin', description: 'home:description_genshin' },
    sky: { title: 'home:title_sky', description: 'home:description_sky' },
  } as const;
  const title = $derived(t(metadataKeys[game.id].title));
  const description = $derived(t(metadataKeys[game.id].description));
</script>

<PageMetadata text={title} {description}>
  <!-- The page's schema.org description. {@html} is the only way to emit a <script> from a
       component: <svelte:element this="script"> renders nothing in Svelte, and a literal
       script tag here is taken as the component's own instance script. Safe because the
       payload combines app metadata with the translated description. serializeJsonLd escapes
       < > and &, so nothing interpolated can close the tag - jsonLdScriptTag ($lib/seo) assembles it.
       test/i18n.test.ts allowlists this one call site and asserts it interpolates no t(). -->
  <!-- eslint-disable-next-line svelte/no-at-html-tags -->
  {@html jsonLdScriptTag({ ...softwareApplicationLd(), description })}
</PageMetadata>

<!-- THE SAME RAIL EVERY OTHER PAGE HAS, so the shell never disappears under the user: the home
     button at its end (a no-op here, and deliberately still there - it is the anchor the rail is
     recognised by), the back button in its start slot, which on every other page holds the button
     that closes the panel. It is `position: fixed` in its own right, hence a sibling of the page
     body rather than a child of the scroller below. -->
<SimpleMenu showBack={arrivedInApp} />

<!-- Only the page body animates, never the rail above it: SimpleMenu is the shell every route
     shares, and the whole point of it being a sibling here is that it does NOT come and go with
     the page under it. Fading it in on arrival would make the one fixed thing on screen blink.
     Not the other pages' staggered opening (pageOpening.ts) either: Home keeps its own. -->
<div class="home-page column" class:animate-entry={animateBackground}>
  <!-- THE FIRST SCREEN is exactly what the page showed before the about text existed: at least the
       visible height, its bottom bar at the bottom. The about text starts after it, below the fold
       wherever the screen is - so when HomeAbout hides itself after hydration, nothing on screen
       moves - and it is part of this same scroller. It lives here and not in HomeContent because
       the dormant popup (Home.svelte) shares HomeContent and has no use for it. -->
  <!-- The background covers this body, not the scroller: a scroller's own box is only as tall as
       the window, its content's is the whole scroll height. -->
  <div class="home-page-body column">
    <ReadingBackground />
    <div class="home-page-content column" class:animate-entry={animateEntry && !animateBackground}>
      <div class="home-first-screen column">
        <HomeContent alwaysShowTitle />
      </div>
      <HomeAbout />
    </div>
  </div>
</div>

<style>
  /* THE PAGE SCROLLS ITSELF, the way the popup did. `height: 100%` alone would NOT cap it: `.app`
     (AppBackground) is a stretched flex item of an auto-height shell, so it grows to whatever this
     page's content wants and 100% grows with it - content taller than the window ends up scrolling
     the document instead (measured: an 852x393 window gave a 686px-tall `.app`). `100dvh` is the
     cap that makes this element the scroller, and dvh rather than vh so a phone's collapsing
     browser toolbar takes room from the scroll area instead of hiding the bottom bar under it. */
  /* The rail is fixed over the page, so the page keeps its own width and pays for the rail in
     padding - `--menu-size` exactly, since `.menu` is border-box and that variable IS its outer
     width. `.default-page` does the same for every other route (`--page-rail`); this page
     is not a `.default-page` (it owns the whole window and scrolls itself) so it states its own. */
  /* `isolation` so ReadingBackground's z-index -1 lands above this page's own background colour
     and not under it. The rail is a sibling of this element, so isolating it traps nothing. */
  /* The veil of the page's own colour, 90% of it (the popup's fade over the page it covered): it lets
     AppBackground's image read through. Drawn from --background, not worked out in the script, so
     that the first paint's copy of a custom theme (themeCopy.ts) colours it before the App starts. */
  .home-page {
    background-color: color-mix(in srgb, var(--background) 90%, transparent);
    position: relative;
    isolation: isolate;
    width: 100%;
    height: 100%;
    max-height: 100dvh;
    padding-left: var(--menu-size);
    overflow-y: scroll;
    overflow-x: hidden;
    color: var(--background-text);
  }

  .home-page-body {
    position: relative;
    flex-shrink: 0;
  }

  .home-page-content {
    flex-shrink: 0;
    width: 100%;
  }

  /* THE IN-APP ARRIVAL, gated in the script - see `animateEntry` for why a cold load is excluded.
     Drops in from 0.5rem above rather than rising from below, so the motion agrees with the page
     arriving over the one it replaced instead of scrolling up into view.

     Concrete lengths in the keyframes, never a var(): Chrome composites transform/opacity
     animations and reads a var()-valued keyframe as its FALLBACK at the animation's edges, which
     snaps the first and last frame somewhere else entirely. `.home-page` is `position: relative`
     and holds no fixed descendants, so the transform is free to make it a containing block for
     the quarter-second it runs. */
  .home-page.animate-entry,
  .home-page-content.animate-entry {
    animation: home-page-enter 0.25s ease-out;
  }

  @keyframes home-page-enter {
    from {
      opacity: 0;
      transform: translateY(-0.5rem);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }

  /* Keep the fade, drop the travel - the same split the App.css press and hold-ring rules make.
     The opacity half is what signals "this is a new page"; the 0.5rem is the decorative half, and
     it is the half that costs a motion-sensitive user something. Swapping animation-name rather
     than setting `animation: none` so the page still cannot flash in at full opacity. */
  @media (prefers-reduced-motion: reduce) {
    .home-page.animate-entry,
    .home-page-content.animate-entry {
      animation-name: home-page-enter-fade;
    }
  }

  @keyframes home-page-enter-fade {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }

  /* `100dvh` and not 100%: the same reason `.home-page` caps itself with dvh above, this height has
     no definite ancestor to be a percentage of. Never shrunk below its content either, or a short
     window would push the cards over the about text instead of scrolling. */
  .home-first-screen {
    flex-shrink: 0;
    min-height: 100dvh;
  }

  /* The bottom bar sits at the bottom of a SHORT page and directly under the content of a tall one.
     `.home` (the popup shell, in Home.svelte) got this from `justify-content: space-between`, which
     as a page would also push the cards away from the title on a tall portrait screen. */
  .home-page :global(.home-bottom) {
    margin-top: auto;
    padding-top: 0.6rem;
  }

  /* HomeContent's own mobile block pads `.home-padded` 3.6rem on its LEFT, which is how the popup
     cleared both its own close button and the rail behind it. The page clears the rail with its own
     padding-left above, so that inner 3.6rem would only be doubling it - and on a phone the card
     width it eats is worth more than the asymmetry, which reads as a mistake once the content is
     the whole window. Same 920px breakpoint as that block; this wins on specificity, not order -
     `.home-page :global(...)` carries one class more than HomeContent's own scoped selector. */
  @media (max-width: 920px) {
    .home-page :global(.home-padded) {
      padding: 0.8rem 0.8rem 0.4rem;
    }
  }

  /* PORTRAIT IS A REAL ORIENTATION FOR THIS PAGE, which it never was for the popup: it floated over
     game pages that only work in landscape, so its two-up card grid, its row of middle-size pages
     and its three-column bottom bar all assumed a window wider than it is tall. As a page, '/' is
     also where a phone in portrait lands from a bookmark or the installed app, so everything wide
     stacks. Keyed on orientation and NOT on width: a landscape phone is the app's own primary
     window, and there the two-up grid is what fits - stacking by width made an 852x393 window
     scroll for content that used to fit in it. */
  @media (orientation: portrait) {
    /* The rail is the bottom bar here, so the reserve moves with it - the same swap App.css's
       PORTRAIT SHELL block makes for `.default-page`. Padding of the scroller and not a margin on
       the content, so the last row of cards can still scroll up past the bar. */
    .home-page {
      padding-left: 0;
      padding-bottom: var(--menu-size);
    }

    /* The rail covers the bottom of the window here, so the first screen ends at its top edge. */
    .home-first-screen {
      min-height: calc(100dvh - var(--menu-size));
    }

    .home-page :global(.home-content) {
      grid-template-columns: 1fr;
    }

    .home-page :global(.middle-size-pages-wrapper) {
      flex-direction: column;
    }

    .home-page :global(.middle-size-page) {
      max-width: unset;
    }

    .home-page :global(.home-bottom) {
      flex-wrap: wrap;
      justify-content: center;
      gap: 0.5rem 1rem;
      padding: 0.6rem 0.4rem 0.4rem;
    }

    /* Its own row under the two control groups, rather than a squeezed column between them. */
    .home-page :global(.home-rights) {
      order: 3;
      width: 100%;
      padding: 0;
    }
  }
</style>
