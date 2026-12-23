<script lang="ts">
  import IconBookOpen from '~icons/fa6-solid/book-open';
  import IconCompactDisc from '~icons/fa6-solid/compact-disc';
  import IconMusicPlayer from '~icons/bi/music-player-fill';
  import { page } from '$app/state';
  import { appPathname } from '$lib/utils/appPathname';
  import { music } from '$lib/music/switch.svelte';
  import { LIBRARY_PATH } from '$lib/music/library/addresses';
  import { documentTitle } from '$lib/seo';
  import { hasPageBefore } from '$cmp/music/MusicNotLoaded.svelte';
  import DefaultPage from './DefaultPage.svelte';
  import PageMetadata from './PageMetadata.svelte';
  import StatusCard from './StatusCard.svelte';
  import AppButton from '../inputs/AppButton.svelte';
  import AppLink from '../AppLink.svelte';
  import { t } from '$i18n/binding.svelte';

  // The App's "page not found", for a route that does not exist and for a page whose part of the
  // App is off (for example an account page with the music switch off).
  const pageBefore = hasPageBefore();
  const pathname = $derived(appPathname(page.url.pathname));
  const showPath = $derived(pathname !== '' && pathname !== '/');
</script>

<DefaultPage>
  <PageMetadata
    text={documentTitle(`404 - ${t('page404:title')}`)}
    description={t('page404:page_not_found')}
  />
  <StatusCard
    centered
    level={1}
    title={t('page404:title')}
    tag="404"
    shortcutsLabel={t('page404:jump_to')}
  >
    <p>{t('page404:page_not_found')}</p>
    {#if showPath}
      <code class="status-path">{pathname}</code>
    {/if}

    {#snippet actions()}
      <AppLink class="status-action-link app-button-accent" href="/">
        {t('account:go_home')}
      </AppLink>
      {#if pageBefore}
        <AppButton onclick={() => window.history.back()}>
          {t('account:go_back')}
        </AppButton>
      {/if}
    {/snippet}

    {#snippet shortcuts()}
      <AppLink class="status-chip" href="/player">
        <IconMusicPlayer aria-hidden="true" />
        <span>{t('home:player_name')}</span>
      </AppLink>
      <AppLink class="status-chip" href="/composer">
        <IconCompactDisc aria-hidden="true" />
        <span>{t('home:composer_name')}</span>
      </AppLink>
      {#if music.on}
        <AppLink class="status-chip" href={LIBRARY_PATH}>
          <IconBookOpen aria-hidden="true" />
          <span>{t('library:title')}</span>
        </AppLink>
      {/if}
    {/snippet}
  </StatusCard>
</DefaultPage>
