<script lang="ts">
  import { setUsageCounts } from '$lib/telemetry';
  import { usageCounts } from '$lib/telemetry/usageCounts.svelte';
  import { stopWebAnalytics } from '$lib/telemetry/webAnalytics';

  function choose(on: boolean) {
    setUsageCounts(on);
    if (!on) stopWebAnalytics();
  }
</script>

<!-- Whether this browser sends Usage Events and loads Cloudflare Web Analytics (ADR-0022, src/lib/telemetry/usageCounts.svelte.ts), on
     the privacy page and nowhere else: on until the person turns it off. The Music Privacy Policy
     on the Hub names this switch and this page. -->
<input
  id="usage-counts"
  type="checkbox"
  checked={usageCounts.on}
  onchange={(event) => choose(event.currentTarget.checked)}
/>
