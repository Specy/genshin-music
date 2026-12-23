<script lang="ts">
  // The answer from its own module, so that a test mocking $lib/telemetry's emit still renders
  // this switch; setConsent (which also tells the sinks) is only read on a press.
  import { setConsent } from '$lib/telemetry';
  import { telemetryConsent } from '$lib/telemetry/consent.svelte';
  import { usageCounts } from '$lib/telemetry/usageCounts.svelte';
</script>

<!-- The person's answer about the device ID (ADR-0022, src/lib/telemetry/consent.svelte.ts), on the
     privacy page and nowhere else: on makes the ID and keeps it with the date, off deletes it at
     once. Off until the person turns it on, and off again by itself 13 months later (the answer goes
     back to `unknown`). With the usage counts off it is off and cannot be turned on: the ID goes
     with them and has no other use. -->
<input
  id="remember-device"
  type="checkbox"
  disabled={!usageCounts.on}
  checked={telemetryConsent.state === 'granted'}
  onchange={(event) => setConsent(event.currentTarget.checked ? 'granted' : 'denied')}
/>
