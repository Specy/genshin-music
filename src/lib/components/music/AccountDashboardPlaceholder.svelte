<svelte:options css="injected" />

<script lang="ts">
  import PanelCard from '$cmp/layout/PanelCard.svelte';
  import BannerArt from '$cmp/theme/BannerArt.svelte';
  import { t } from '$i18n/binding.svelte';
  import { MUSIC_SERVICE_ORIGIN } from '$lib/sync/config';
  import './accountLayout.css';

  let { showDataActions = MUSIC_SERVICE_ORIGIN !== '' }: { showDataActions?: boolean } = $props();
</script>

{#snippet button(label: string, icon = true, settings = false)}
  <span class={['app-button', 'placeholder-button', { 'placeholder-settings': settings }]}>
    {#if icon}<span class="placeholder-block placeholder-icon"></span>{/if}
    <span class="placeholder-block placeholder-label">{label}</span>
  </span>
{/snippet}

<div class="account-page account-placeholder" aria-busy="true">
  <div class="account-identity glass" aria-hidden="true">
    <BannerArt fade="side" />
    <div class="account-who">
      <span class="account-picture">
        <span class="placeholder-block placeholder-picture"></span>
      </span>
      <div class="placeholder-name">
        <span class="placeholder-block"></span>
        <span class="placeholder-block placeholder-handle"></span>
      </div>
    </div>
    <div class="account-actions">
      {@render button(t('profile:view_profile'), false)}
      {@render button(t('profile:edit_profile'))}
      {@render button(t('account:account_settings'), true, true)}
      {@render button(t('account:sign_out'))}
    </div>
  </div>

  <div class="account-columns" aria-hidden="true">
    <PanelCard title={t('own_songs:page_title')} divided={false} class="placeholder-songs">
      {#snippet actions()}
        <div class="placeholder-song-actions">
          {@render button(t('own_songs:see_figures'))}
          {@render button(t('library:publish_song'))}
        </div>
      {/snippet}
      <div class="placeholder-songs-list">
        <div class="placeholder-block placeholder-song"></div>
        <div class="placeholder-block placeholder-song"></div>
      </div>
    </PanelCard>
    <PanelCard title={t('account:songs_title')} divided={false} class="account-storage">
      {#snippet actions()}
        <span class="placeholder-block placeholder-allowance"></span>
      {/snippet}
      <div class="placeholder-block placeholder-meter"></div>
      <span class="placeholder-block placeholder-label">{t('account:allowance_both_apps')}</span>
      <div class="placeholder-deleted">
        <span class="placeholder-block placeholder-label">{t('account:recently_deleted')}</span>
      </div>
    </PanelCard>
  </div>

  {#if showDataActions}
    <div aria-hidden="true">
      <PanelCard title={t('account:download_data_title')} titleId="account-data" divided={false}>
        <div class="account-data-actions">
          <div class="account-data-option">
            {@render button(t('account:download_music_data'))}
            <p class="placeholder-block placeholder-label">
              {t('account:download_music_data_description')}
            </p>
          </div>
          <div class="account-data-option">
            {@render button(t('account:download_platform_data'))}
            <p class="placeholder-block placeholder-label">
              {t('account:download_platform_data_description')}
            </p>
          </div>
        </div>
      </PanelCard>
    </div>
  {/if}
</div>

<style>
  .placeholder-block {
    display: block;
    border-radius: 0.375rem;
    background-color: var(--inner-tile);
    opacity: 0.65;
    animation: placeholder-pulse 1.4s ease-in-out infinite;
  }

  .placeholder-picture {
    width: var(--account-picture-size);
    height: var(--account-picture-size);
    border-radius: inherit;
  }

  .placeholder-name {
    display: grid;
    grid-template-rows: 1.75rem 0.875rem;
    gap: 0.5rem;
    width: min(10rem, 100%);
    min-width: 0;
  }

  .placeholder-handle {
    width: 65%;
  }

  .account-placeholder .placeholder-button {
    cursor: inherit;
    background-color: color-mix(in srgb, var(--inner-tile) 65%, transparent);
  }

  .placeholder-icon {
    flex: 0 0 1em;
    height: 1em;
  }

  .placeholder-label {
    min-width: 0;
    color: transparent;
    overflow-wrap: anywhere;
  }

  .account-placeholder .account-data-option .placeholder-label {
    color: transparent;
  }

  .placeholder-song-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.625rem;
  }

  .placeholder-songs-list {
    display: grid;
    gap: var(--account-song-list-gap);
  }

  .placeholder-song {
    height: var(--account-song-placeholder-height);
    border-radius: var(--radius-card);
  }

  .account-columns :global(.panel-card-title > span) {
    border-radius: 0.375rem;
    background-color: var(--inner-tile);
    color: transparent;
  }

  .placeholder-allowance {
    width: 3.25rem;
    height: var(--account-allowance-line-height);
  }

  .placeholder-meter {
    height: var(--account-meter-height);
  }

  .placeholder-deleted {
    display: flex;
    align-items: center;
    min-height: var(--account-deleted-height);
    padding-inline: 1rem;
    border: 1px solid color-mix(in srgb, currentColor 16%, transparent);
    border-radius: var(--radius-card);
  }

  @media screen and (min-width: 921px) {
    .account-columns :global(.placeholder-songs.panel-card .panel-card-title) {
      font-size: 1.625rem;
    }
  }

  @container (max-width: 30rem) {
    .placeholder-settings .placeholder-icon {
      display: none;
    }
  }

  @keyframes placeholder-pulse {
    50% {
      opacity: 0.35;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .placeholder-block {
      animation: none;
    }
  }
</style>
