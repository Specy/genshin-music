<script lang="ts">
  /**
   * "Sync now" (SyncStore.syncByHand): reads the Account and sends every change that waits, without
   * waiting for sync's own timing. Its icon turns while the sync runs, when it is disabled; it is
   * disabled too while the service's limit on calls holds sync back. `compact`: the icon alone, with
   * the words as its tooltip, for the Settings panels' account row.
   */
  import type { ClassValue } from 'svelte/elements';
  import IconRefresh from '~icons/lucide/refresh-cw';
  import AppButton from '../inputs/AppButton.svelte';
  import { syncStore } from '$stores/SyncStore.svelte';
  import { t } from '$i18n/binding.svelte';

  let { compact = false, class: cls }: { compact?: boolean; class?: ClassValue } = $props();

  const syncing = $derived(syncStore.syncingByHand);
  const limited = $derived(
    syncStore.state.activity.limited && syncStore.state.activity.retryAt !== null
  );
</script>

{#if compact}
  <AppButton
    class={['sync-now-button', 'sync-now-compact', { 'sync-now-running': syncing }, cls]}
    disabled={syncing || limited}
    ariaLabel={t('account:sync_now')}
    tooltip={t('account:sync_now')}
    onclick={() => void syncStore.syncByHand()}
  >
    <IconRefresh class="sync-now-icon" aria-hidden="true" />
  </AppButton>
{:else}
  <AppButton
    class={['sync-now-button', { 'sync-now-running': syncing }, cls]}
    disabled={syncing || limited}
    onclick={() => void syncStore.syncByHand()}
  >
    {#snippet icon()}<IconRefresh class="sync-now-icon" aria-hidden="true" />{/snippet}
    {t('account:sync_now')}
  </AppButton>
{/if}

<style>
  /* The icon alone, a square as tall as the App's button beside it (2.25rem: its 0.5rem padding
     round a 1rem line), without the 80px least width of a labelled button (App.css). */
  :global(.sync-now-compact) {
    flex-shrink: 0;
    width: 2.25rem;
    min-width: 0;
    height: 2.25rem;
    padding: 0;
    justify-content: center;
  }

  :global(.sync-now-running .sync-now-icon) {
    animation: sync-now-spin 1s linear infinite;
  }

  @keyframes sync-now-spin {
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    :global(.sync-now-running .sync-now-icon) {
      animation: none;
    }
  }
</style>
