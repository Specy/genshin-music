<script lang="ts">
  import NotFound from '$cmp/shell/NotFound.svelte';

  // The shell itself is never a page to read: opened at its own address, it is the App's "page not
  // found". At a library page's address (./+page.ts) the App draws that page instead.
</script>

<NotFound />
