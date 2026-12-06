<script lang="ts">
  import Switch from '../inputs/Switch.svelte';
  import IconCircleInfo from '~icons/fa6-solid/circle-info';
  import { t } from '$i18n/binding.svelte';
  // The answer from its own module, so that a test mocking $lib/telemetry's emit still renders
  // every Settings panel; setConsent (which also tells the sinks) is only read on a press.
  import { setConsent } from '$lib/telemetry';
  import { telemetryConsent } from '$lib/telemetry/consent.svelte';
</script>

<!-- The person's answer about the device ID (ADR-0022, src/lib/telemetry/consent.svelte.ts): on
     makes the ID and keeps it with the date, off deletes it at once. Off until the person turns it
     on, and off again by itself 13 months later (the answer goes back to `unknown`). Google
     Analytics does not follow it (googleAnalyticsAllowed). Drawn as a row of SettingsPane's card,
     like SettingsRow's checkbox rows and their notes. -->
<div class="remember-device-row">
  <div class="remember-device-label">{t('settings:remember_device')}</div>
  <Switch
    checked={telemetryConsent.state === 'granted'}
    onchange={(on) => setConsent(on ? 'granted' : 'denied')}
  />
  <p class="remember-device-note">
    <IconCircleInfo class="remember-device-note-icon" aria-hidden="true" />
    <span>{t('settings:remember_device_note')}</span>
  </p>
</div>

<style>
  /* SettingsRow.svelte's row and note, for a row that is not one of a page's settings. */
  .remember-device-row {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    column-gap: 0.5rem;
    min-height: 2.125rem;
    padding: 0.25rem 0.25rem 0.25rem 0.625rem;
    color: var(--menu-card-text);
    font-weight: 700;
    line-height: 1.2;
  }

  .remember-device-label {
    flex: 1;
  }

  .remember-device-note {
    display: flex;
    align-items: flex-start;
    gap: 0.4rem;
    width: 100%;
    margin: 0;
    padding: 0.35rem 0.375rem 0.125rem 0;
    font-size: 0.8rem;
    font-weight: 500;
    line-height: 1.35;
    opacity: 0.75;
  }

  .remember-device-note :global(.remember-device-note-icon) {
    flex-shrink: 0;
    margin-top: 0.1rem;
  }
</style>
