<script lang="ts">
  /**
   * The feedback dialog, while a button has opened it. Bundled, not loaded on demand: it costs about
   * 8 KB gzipped on a page, and it is opened from the error screens, where a chunk to fetch is the
   * likeliest to fail (offline, or a deploy has replaced it); nor does a page wait on it, which
   * would put a loading line in the page's flow.
   */
  import { feedbackDialog } from './dialog.svelte';
  import FeedbackDialog from './FeedbackDialog.svelte';

  function close() {
    feedbackDialog.opener = null;
  }
</script>

{#if feedbackDialog.opener}
  <FeedbackDialog opener={feedbackDialog.opener} bug={feedbackDialog.bug} {close} />
{/if}
