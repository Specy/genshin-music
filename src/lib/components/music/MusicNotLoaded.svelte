<script lang="ts">
  /**
   * What MusicOnly and MusicPart show in the place of a part of accounts, sync or the Song Library
   * that could not be loaded, as with no connection on a first visit: the App's line for it, and
   * "Try again". Imported by both, so it imports nothing of those features.
   */
  import AppButton from '../inputs/AppButton.svelte';
  import { t } from '$i18n/binding.svelte';

  let {
    retry,
    retried,
    reload = () => window.location.reload(),
  }: {
    /** Loads the part again. */
    retry: () => void;
    /** Whether it failed again after a try: `retry` alone may not help any more. */
    retried: boolean;
    reload?: () => void;
  } = $props();
</script>

<div class="music-not-loaded" role="status">
  <span>{t('account:not_loaded')}</span>
  <AppButton
    onclick={() => {
      // Chromium keeps an import that failed as failed for as long as the page is open, without
      // asking the network again: once a try failed with a connection, only loading the page again
      // loads the part. Without one, trying in place is all there is.
      if (retried && navigator.onLine) reload();
      else retry();
    }}
  >
    {t('account:try_again')}
  </AppButton>
</div>

<style>
  .music-not-loaded {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.4rem 1rem;
  }
</style>
