<script lang="ts">
  import { feedbackEnabled } from '$lib/feedback/config';
  import { openFeedback } from '$lib/feedback/dialog.svelte';
  import { page } from '$app/state';
  import { appPathname } from '$lib/utils/appPathname';
  import { documentTitle } from '$lib/seo';
  import { hasPageBefore } from '$cmp/music/MusicNotLoaded.svelte';
  import DefaultPage from './DefaultPage.svelte';
  import PageMetadata from './PageMetadata.svelte';
  import StatusCard from './StatusCard.svelte';
  import AppButton from '../inputs/AppButton.svelte';
  import AppLink from '../AppLink.svelte';
  import { t } from '$i18n/binding.svelte';

  const DISCORD_URL = 'https://discord.gg/Arsf65YYHq';
  const pageBefore = hasPageBefore();

  const status = $derived(page.status || 500);
  const pathname = $derived(appPathname(page.url.pathname));
  const errorMessage = $derived(page.error?.message?.trim() || t('error:unexpected_title'));
  const detailLine = $derived(
    pathname ? `${status} ${pathname}: ${errorMessage}` : `${status}: ${errorMessage}`
  );

  let copied = $state(false);
  let copyTimer: ReturnType<typeof setTimeout> | null = null;

  async function copyDetails() {
    try {
      await navigator.clipboard.writeText(detailLine);
      copied = true;
      if (copyTimer !== null) clearTimeout(copyTimer);
      copyTimer = setTimeout(() => {
        copied = false;
        copyTimer = null;
      }, 2500);
    } catch (error) {
      console.error('error page: could not copy error details', error);
    }
  }
</script>

<DefaultPage>
  <PageMetadata
    text={documentTitle(`${status} - ${t('error:unexpected_title')}`)}
    description={t('error:unexpected_description')}
  />
  <StatusCard
    centered
    level={1}
    role="alert"
    title={t('error:unexpected_title')}
    tag={String(status)}
    tagTone="danger"
    shortcutsLabel={t('error:need_help')}
  >
    <p>{t('error:unexpected_description')}</p>

    {#snippet actions()}
      <AppButton cssVar="accent" onclick={() => window.location.reload()}>
        {t('error:reload_page')}
      </AppButton>
      {#if pageBefore}
        <AppButton onclick={() => window.history.back()}>
          {t('account:go_back')}
        </AppButton>
      {/if}
      <AppLink class="status-action-link" href="/">
        {t('account:go_home')}
      </AppLink>
    {/snippet}

    {#snippet detail()}
      <span class="unexpected-detail-text">{detailLine}</span>
      <button type="button" class="unexpected-copy-btn" onclick={copyDetails}>
        {copied ? t('error:details_copied') : t('common:copy')}
      </button>
    {/snippet}

    {#snippet shortcuts()}
      {#if feedbackEnabled}
        <AppButton onclick={(event) => openFeedback(event, true)}>{t('feedback:bug')}</AppButton>
      {/if}
      <AppLink class="status-chip" href="/error">
        {t('error:error_logs')}
      </AppLink>
      <AppLink class="status-chip" href="/backup">
        {t('home:backup_name')}
      </AppLink>
      <AppLink class="status-chip" href={DISCORD_URL} target="_blank" rel="noreferrer">
        Discord
      </AppLink>
    {/snippet}
  </StatusCard>
</DefaultPage>

<style>
  .unexpected-detail-text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }

  .unexpected-copy-btn {
    flex-shrink: 0;
    border: 1px solid color-mix(in srgb, var(--secondary) 45%, transparent);
    background-color: color-mix(in srgb, var(--primary) 80%, transparent);
    color: var(--primary-text);
    border-radius: 0.35rem;
    padding: 0.24rem 0.6rem;
    font-family: var(--font-controls);
    font-size: 0.78rem;
    font-weight: 700;
    cursor: pointer;
  }

  .unexpected-copy-btn:focus-visible {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  @media (hover: hover) {
    .unexpected-copy-btn:hover {
      filter: brightness(1.12);
    }
  }
</style>
