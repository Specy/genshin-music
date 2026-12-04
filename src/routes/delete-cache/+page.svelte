<script lang="ts">
  import { onMount } from 'svelte';
  import { appBase } from '$lib/utils/appPathname';
  import DefaultPage from '$cmp/shell/DefaultPage.svelte';
  import PageMetadata from '$cmp/shell/PageMetadata.svelte';
  import Header from '$cmp/header/Header.svelte';
  import Column from '$cmp/layout/Column.svelte';
  import AppButton from '$cmp/inputs/AppButton.svelte';
  import { clearClientCache } from '$core/utils/Utilities';
  import { logger } from '$stores/LoggerStore.svelte';
  import { setPageVisited } from '$stores/PageVisitStore.svelte';
  import { t } from '$i18n/binding.svelte';
  import { game } from '$game';

  // SvelteKit's <svelte:head> has no cross-navigation fallback the way Next's metadata cascade
  // did - a page that renders no <title> leaves the PREVIOUS page's title showing, not a root
  // default. PageMetadata below reproduces the root title explicitly for that reason, even
  // though old never had a metadata call for this specific route.
  onMount(() => {
    setPageVisited('deleteCache');
    run();
  });

  async function run() {
    try {
      if (await clearClientCache()) {
        logger.success(t('home:cache_cleared'));
        setTimeout(() => {
          window.location.href = appBase() || '/'; //important, "" causes a reload loop
        }, 1000);
      }
    } catch (e) {
      console.error(e);
      logger.error(t('home:error_clearing_cache'));
    }
  }

  function clearCache() {
    clearClientCache()
      .then(() => {
        // QUIRK: raw i18n key strings below, not wrapped in t(...) - unlike run()'s
        // t(...) calls above, this shows the literal text "home:cache_cleared" as the
        // toast, not a translation. Preserved inconsistency, not unified with run().
        logger.success('home:cache_cleared');
        setTimeout(() => {
          window.location.href = appBase() || '/';
        }, 1000);
      })
      .catch((e) => {
        console.error(e);
        logger.error('home:error_clearing_cache');
      });
  }
</script>

<DefaultPage>
  <PageMetadata text={game.meta.title} />
  <Column class="cache-column" gap="1rem">
    <Header>{t('cache:reset_cache')}</Header>
    <div class="cache-message">{t('cache:reset_cache_message')}</div>
    <AppButton onclick={clearCache}>{t('cache:clear_cache')}</AppButton>
  </Column>
</DefaultPage>

<style>
  /* PORTRAIT ONLY - the landscape layout is untouched.
     The one button on the page is the manual fallback for the automatic clear that runs on
     mount, so it has to be comfortably pressable with a thumb: the shared `.app-button` is
     32px tall, which is under every touch-target guideline. The paragraph above it gets the
     leading a narrow column wants.

     :global() with a page-unique class as the anchor, the same idiom the transfer page uses:
     "cache-column" is handed to Column's class prop and lands on Column's OWN root element
     (carrying that component's scoping hash, not this page's), and `.app-button` is defined
     in the global App.css and rendered from inside AppButton - neither one can be reached by
     a rule carrying this file's hash. The unique class name is what keeps it from leaking. */
  @media (orientation: portrait) {
    :global(.cache-column .app-button) {
      min-height: 2.75rem;
    }

    .cache-message {
      line-height: 1.5;
    }
  }
</style>
