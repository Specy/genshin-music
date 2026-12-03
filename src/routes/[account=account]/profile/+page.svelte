<script lang="ts">
  import { browser } from '$app/environment';
  import { game } from '$game';
  import { documentTitle } from '$lib/seo';
  import DefaultPage from '$cmp/shell/DefaultPage.svelte';
  import PageMetadata from '$cmp/shell/PageMetadata.svelte';
  import NotFound from '$cmp/shell/NotFound.svelte';
  import MusicOnly from '$cmp/music/MusicOnly.svelte';
  import PageHeader from '$cmp/music/library/PageHeader.svelte';
  import { music, musicExpected } from '$lib/music/switch.svelte';
  import { t } from '$i18n/binding.svelte';

  // Editing one's profile, /account/profile: there only where /account is (src/params/account.ts).
  // Until the start ends the page shows the shape of its cards, and with the switch off it is the
  // App's "page not found". The page itself is loaded behind the switch (MusicOnly), and so is the
  // shape shown until the start ends, which a load with the switch off never asks for. The way back
  // and the title are drawn here, so that they stand while the rest loads; the title is the page's
  // one h1. PageHeader imports nothing of the music parts.
  const starting = $derived(!music.on && !music.settled && browser && musicExpected());
</script>

{#if music.on || starting}
  <DefaultPage narrow>
    <PageMetadata
      text={documentTitle(t('profile:edit_title'))}
      description={t('profile:edit_description', { app: game.display.name })}
    />
    <div class="profile-page">
      <PageHeader
        level={1}
        back={{ href: '/account', label: t('account:page_title') }}
        title={t('profile:edit_title')}
      />
      {#if music.on}
        <MusicOnly whole load={() => import('$cmp/music/profile/ProfileEditor.svelte')} />
      {:else}
        {#await import('$cmp/music/AccountPlaceholder.svelte') then placeholder}
          <placeholder.default />
        {/await}
      {/if}
    </div>
  </DefaultPage>
{:else}
  <NotFound />
{/if}

<style>
  /* The column the editor's bar keeps to: it stays in view while this scrolls (StickyActionBar). */
  .profile-page {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 1.25rem;
  }

  @media only screen and (max-width: 920px) {
    .profile-page {
      gap: 0.75rem;
    }
  }
</style>
