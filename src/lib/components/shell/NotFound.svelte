<script lang="ts">
  import DefaultPage from './DefaultPage.svelte';
  import PageMetadata from './PageMetadata.svelte';
  import AppLink from '../AppLink.svelte';
  import { t } from '$i18n/binding.svelte';

  // The App's "page not found", for a route that does not exist and for a page whose part of the
  // App is off (the account page with the music switch off).
</script>

<DefaultPage>
  <PageMetadata text="404" description="oh no!" />
  <AppLink href="/" class="link" style="text-align:center">
    <div style="font-size:6rem">404</div>
    <div>{t('page404:page_not_found')}</div>
  </AppLink>
</DefaultPage>
