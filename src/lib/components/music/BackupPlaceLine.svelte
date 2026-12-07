<svelte:options css="injected" />

<script lang="ts">
  /** The Backup page's line, while signed in, about what a backup holds now (the interface study, 3.3). */
  import { t } from '$i18n/binding.svelte';
</script>

<div class="backup-place-line">{t('places:backup_line')}</div>

<style>
  .backup-place-line {
    padding: 0.625rem 0.875rem;
    border: 1px solid color-mix(in srgb, var(--accent) 65%, transparent);
    border-radius: var(--radius-card);
    background-color: color-mix(in srgb, var(--accent) 12%, transparent);
    color: var(--primary-text);
  }
</style>
