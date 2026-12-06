<script lang="ts">
  import AppLink from '$cmp/AppLink.svelte';
  import { t } from '$i18n/binding.svelte';
  import {
    googleAnalyticsConsent,
    setGoogleAnalyticsConsent,
  } from '$lib/telemetry/googleAnalyticsConsent.svelte';
</script>

{#if googleAnalyticsConsent.ready && googleAnalyticsConsent.state === 'unknown'}
  <section class="analytics-banner" aria-labelledby="analytics-heading">
    <h2 id="analytics-heading">Google Analytics</h2>
    <p>
      {t('analytics:prompt')}
      <AppLink href="/privacy#google-analytics">{t('common:privacy')}</AppLink>
    </p>
    <div class="analytics-actions">
      <button type="button" onclick={() => setGoogleAnalyticsConsent(false)}
        >{t('analytics:decline')}</button
      >
      <button type="button" onclick={() => setGoogleAnalyticsConsent(true)}
        >{t('analytics:allow')}</button
      >
    </div>
  </section>
{/if}

<style>
  .analytics-banner {
    position: fixed;
    z-index: 1100;
    inset-inline-end: max(1rem, env(safe-area-inset-right));
    inset-block-end: max(1rem, env(safe-area-inset-bottom));
    width: min(25rem, calc(100% - 2rem));
    max-height: calc(100dvh - 2rem);
    overflow: auto;
    padding: 1rem;
    color: var(--primary-text);
    background-color: var(--primary);
    border: 1px solid var(--secondary);
    border-radius: 0.75rem;
    box-shadow: 0 0.5rem 1.5rem #0005;
  }

  h2 {
    margin: 0 0 0.5rem;
    font-size: 1rem;
  }

  p {
    margin: 0 0 0.75rem;
    line-height: 1.45;
  }

  p :global(a) {
    color: inherit;
    text-decoration: underline;
  }

  .analytics-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }

  button {
    flex: 1 1 7rem;
    min-height: 2.75rem;
    padding: 0.4rem 0.75rem;
    color: inherit;
    background-color: var(--primary);
    border: 1px solid currentColor;
    border-radius: 0.4rem;
    cursor: pointer;
  }

  button:hover,
  button:focus-visible {
    background-color: var(--primary-layer-15);
  }
</style>
