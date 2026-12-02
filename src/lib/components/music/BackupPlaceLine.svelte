<svelte:options css="injected" />

<script lang="ts">
  /** The Backup page's line, while signed in, about what a backup holds now (the interface study, 3.3). */
  import { t } from '$i18n/binding.svelte';
</script>

<div class="backup-place-line">{t('places:backup_line')}</div>

<style>
  .backup-place-line {
    padding: 0.5rem 0.7rem;
    border-left: 0.25rem solid var(--accent);
    border-radius: 0.3rem;
    background-color: var(--primary);
    color: var(--primary-text);
  }
</style>
