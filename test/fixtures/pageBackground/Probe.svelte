<script lang="ts">
  import type { BackgroundProps } from '$core/theme/ThemeProvider.svelte';
  import AppBackground from '$cmp/theme/AppBackground.svelte';
  import Reader from './Reader.svelte';

  // A page as the VSRG pages are: its AppBackground around a component that reads the answer.
  let { page }: { page: BackgroundProps } = $props();
</script>

<AppBackground {page}>
  <Reader />
</AppBackground>
