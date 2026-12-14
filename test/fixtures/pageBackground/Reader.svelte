<script lang="ts">
  import { getPageBackground } from '$cmp/theme/pageBackground';

  // What a component inside the page reads, written where a test can see it.
  const background = getPageBackground();
</script>

<span class="page-background-reader" data-has-image={String(background?.hasImage ?? null)}></span>
