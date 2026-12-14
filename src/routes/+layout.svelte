<script lang="ts">
  import { feedbackEnabled } from '$lib/feedback/config';
  import { feedbackDialog } from '$lib/feedback/dialog.svelte';
  import FeedbackHost from '$lib/feedback/FeedbackHost.svelte';
  import '$lib/css/App.css';
  import '$lib/css/Utility.scss';
  import { onMount } from 'svelte';
  import { afterNavigate, beforeNavigate, goto, onNavigate } from '$app/navigation';
  import { onlyShallow } from '$lib/utils/shallowNavigation';
  import { backToPagesOwnEntry } from '$lib/components/shell/closesOnBack.svelte';
  import { pageChanging } from '$lib/telemetry/surfaces';
  import { emit } from '$lib/telemetry';
  import { resolve } from '$app/paths';
  import ThemeVars from '$lib/components/theme/ThemeVars.svelte';
  import RootMetadata from '$lib/components/shell/RootMetadata.svelte';
  import Logger from '$lib/components/shell/Logger.svelte';
  import NavigationProgress from '$lib/components/shell/NavigationProgress.svelte';
  import AsyncPrompt from '$lib/components/shell/AsyncPrompt.svelte';
  import BodyDropper from '$lib/components/utility/BodyDropper.svelte';
  import AppInit from '$lib/components/shell/AppInit.svelte';
  import StorageGate from '$lib/components/shell/StorageGate.svelte';
  import Home from '$lib/components/shell/Home.svelte';
  import MusicOnly from '$lib/components/music/MusicOnly.svelte';
  import { heardNavigation } from '$lib/components/music/MusicNotLoaded.svelte';
  import { fileService } from '$core/Services/FileService';
  import { logger } from '$stores/LoggerStore.svelte';
  import { composerImporter } from '$stores/ComposerImportRoute';
  import { canLeave, navigationGuard, type NavigationTarget } from '$stores/navigationGuard.svelte';
  import { appPathname } from '$lib/utils/appPathname';
  import { t } from '$i18n/binding.svelte';
  import { markAppStarted } from '$lib/appStarted';
  import { loadNewVersion, newVersionWayOf, offerReload, watchCodeNotFound } from '$lib/newVersion';
  import { browser } from '$app/env';
  import { renderInRequestLanguage } from '$i18n/renderLanguage';

  // BodyDropper is a leaf primitive with no children slot of its own, so it and the rest of the
  // provider stack sit as siblings inside ThemeVars rather than nested further. Home here is the
  // DORMANT popup variant (never auto-opened since the '/' home page took over — see the revert
  // note in HomeContent.svelte); it stays mounted only so the popup path keeps compiling.
  let { children } = $props();

  // On the server, the page is rendered in the language the request chose ($i18n/renderLanguage.ts).
  if (!browser) renderInRequestLanguage();

  // The first page is drawn: what comes after it reads the music service from the browser
  // ($lib/appStarted.ts). Every component under the layout has mounted by now (telemetry's sinks
  // too, in AppInit): `timing.app.ready` is the time from the page starting to load to here.
  // Code loaded on demand that a newer version took away: a reload is offered (src/lib/newVersion.ts).
  onMount(() => watchCodeNotFound());

  onMount(() => {
    markAppStarted();
    emit('timing.app.ready', { value: Math.round(performance.now()) });
  });

  // Loaded on the entry of something that was open over the page (a reload with a menu open):
  // nothing is open now, so the history goes back to the page's own entry (closesOnBack).
  afterNavigate((navigation) => {
    if (navigation.type === 'enter') backToPagesOwnEntry();
    pageChanging(false);
  });

  // Whether the page before is the App's own, for the way back from a page that could not be
  // loaded (PageNotLoaded), heard before the outgoing page unmounts.
  onNavigate((navigation) => {
    if (onlyShallow(navigation)) return;
    // What closes as another page is gone to is counted as closed with its page (surfaces.ts).
    if (navigation.from?.url.pathname !== navigation.to?.url.pathname) pageChanging(true);
    heardNavigation(navigation.from);
  });

  // AppLink leave-guard, wired at the shell level. SvelteKit's beforeNavigate fires for a
  // navigation that has ALREADY started and must decide SYNCHRONOUSLY whether to cancel it -
  // nav.cancel() has no effect once any await in the callback has yielded control, so an
  // "await permission, then navigate" shape (the natural one) can't work directly. The pattern
  // below instead:
  //   1. bypassOnce lets a PREVIOUSLY-APPROVED navigation, which this handler is about to
  //      re-issue via goto(), through without re-asking. Consumed (reset to false) the moment
  //      it's read, so it only ever covers the one goto() call that set it.
  //   2. If no leave handler is registered, or the navigation would unload the document anyway
  //      (tab close / external link), there's nothing to guard - let it proceed.
  //   3. Otherwise nav.cancel() FIRST (still synchronous), THEN resolve the target and await
  //      canLeave(target). If approved, set bypassOnce and re-issue via goto(nav.to.url).
  //
  // QUIRK (disclosed, not fixed): cancelling a popstate nav makes SvelteKit itself counteract
  // the browser's already-moved history position before this callback ever runs canLeave(), so
  // by the time an approved nav re-issues via goto() above, history is already back where it
  // started - goto() therefore PUSHES a new entry rather than popping. Net effect after
  // confirming Back: the user lands on the correct URL, but the history stack gains a forward
  // entry instead of shrinking. A fix routing that case through history.back() instead would
  // race SvelteKit's own restore, so it isn't attempted.
  let bypassOnce = false;
  //
  // A newer version of the App out (src/lib/newVersion.ts): a change of page loads the page from
  // the server instead, which brings the new version, once the page left has let it go; or offers
  // a reload where loading anew would lose what the navigation carries.
  beforeNavigate(async (nav) => {
    // Only the history moving under the page drawn: nothing is left, so nothing is asked.
    if (onlyShallow(nav)) return;
    if (bypassOnce) {
      bypassOnce = false;
      return;
    }
    if (nav.willUnload) return;
    const url = nav.to?.url;
    if (!url) return;
    if (!navigationGuard.hasHandler) {
      const way = newVersionWayOf(nav);
      if (way === 'load') loadNewVersion(nav);
      else if (way === 'offer') offerReload('navigation');
      return;
    }
    nav.cancel();
    const target: NavigationTarget =
      nav.type === 'popstate' ? '__back__' : appPathname(url.pathname);
    const approved = await canLeave(target);
    if (approved) {
      const way = newVersionWayOf(nav);
      if (way === 'load') {
        // Asked already: the page's own question on unload (the Composer's) is not asked again.
        navigationGuard.approveUnload();
        window.location.assign(url.href);
        return;
      }
      if (way === 'offer') offerReload('navigation');
      bypassOnce = true;
      // `url` is nav.to.url, a URL object SvelteKit already resolved for this navigation
      // (not a hand-written route string) - the lint rule only recognizes resolve()'s own
      // return type or a few literal-safe shapes, none of which a URL instance matches, so
      // it flags this even though the value is already correctly base-prefixed.
      // eslint-disable-next-line svelte/no-navigation-without-resolve -- see comment above
      await goto(url);
    }
  });

  // The same route as both menus' Import buttons (FileService.importFiles): sheets and our own MIDI
  // exports into the library, anything only the MIDI importer can read to the composer - asking
  // first, unless the composer is the page and has claimed the route (ComposerImportRoute).
  async function handleDrop(files: File[]) {
    try {
      await fileService.importFiles(files, composerImporter);
    } catch (e) {
      console.error(e);
      logger.error(t('logs:error_importing_file_generic'));
    }
  }

  // QUIRK (load-bearing, read before touching this function): bypassOnce is set unconditionally
  // right before goto('/error') below so this specific navigation can NEVER be intercepted by
  // the leave-guard, regardless of whether a handler is registered. Without it, two things
  // break: (1) a registered handler could block the redirect outright, and (2) even an
  // eventually-approved navigation would race reset() below - beforeNavigate's own synchronous
  // nav.cancel() resolves this await goto(...) almost immediately (it doesn't wait for the
  // async canLeave() to settle), so reset() would fire before the leave-confirmation dialog has
  // even been answered, visually resetting the crashed subtree mid-prompt.
  // reset() is called only AFTER goto() resolves so the boundary re-renders with the
  // already-navigated /error route's children, not by retrying the page that just threw.
  async function handleShellError(error: unknown, reset: () => void) {
    console.error(error);
    logger.error(t('logs:error_with_the_app'));
    if (window.location.hostname === 'localhost') {
      console.error('Prevent localhost redirect');
      reset();
      return;
    }
    // See this function's header comment for why this bypass is required.
    bypassOnce = true;
    // resolve() (not a bare string) to satisfy svelte/no-navigation-without-resolve - same
    // requirement AppLink.svelte's internal hrefs already follow.
    await goto(resolve('/error'));
    reset();
  }
</script>

<ThemeVars>
  {#if feedbackDialog.opener === null}
    <BodyDropper showDropArea={true} onDrop={handleDrop} />
  {/if}
  {#if feedbackEnabled}
    <FeedbackHost />
  {/if}
  <Logger />
  <NavigationProgress />
  <AsyncPrompt />
  <AppInit />
  <StorageGate />
  <MusicOnly load={() => import('$lib/components/music/MusicShell.svelte')} />
  <Home />
  <svelte:boundary onerror={handleShellError}>
    {@render children()}
  </svelte:boundary>
</ThemeVars>
<!-- RootMetadata mounts as a SIBLING after ThemeVars closes (not nested inside it) so its
     <svelte:head> content lands after both ThemeVars' own dynamic theme-color and every page's
     per-route title/description in document order - the static theme-color here must not
     precede the dynamic one. See RootMetadata.svelte's own header for the full ordering proof. -->
<RootMetadata />
