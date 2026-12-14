<script lang="ts">
  /**
   * When this device last synced with the Account, in words ("Synced 5 minutes ago"), kept current
   * while it is shown: on the account page and in the Settings panels' account row. Plain text, in
   * an element of the host's that styles it. Says nothing until sync has started, or knows a time
   * from an earlier start.
   */
  import { createSubscriber } from 'svelte/reactivity';
  import { syncStore } from '$stores/SyncStore.svelte';
  import { music } from '$lib/music/switch.svelte';
  import { syncedWords } from '$lib/music/accountView';
  import { language } from '$i18n/binding.svelte';

  /** The words change at most once a minute; a tick each 20 seconds keeps them under a minute late. */
  const TICK_MS = 20_000;

  /** Wakes what reads it every TICK_MS while it is shown. */
  const tick = createSubscriber((update) => {
    const timer = setInterval(update, TICK_MS);
    return () => clearInterval(timer);
  });

  const readAt = $derived(syncStore.state.readAt);
  // A new read shows "just now" at once, not at the next tick.
  const words = $derived.by(() => {
    tick();
    return syncedWords(readAt, Date.now(), language());
  });
</script>

{#if music.ready || readAt !== null}{words}{/if}
