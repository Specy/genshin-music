<svelte:options css="injected" />

<script lang="ts">
  /**
   * The account page's card of one's own profile (the interface study, 3.11): its picture, name and
   * @handle, whether it is public, and "View" and "Edit".
   */
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import Card from '../../layout/Card.svelte';
  import Header from '../../header/Header.svelte';
  import AppButton from '../../inputs/AppButton.svelte';
  import ProfilePicture from '../ProfilePicture.svelte';
  import type { OwnProfile } from '$lib/music/contract';
  import { t } from '$i18n/binding.svelte';

  let { profile }: { profile: OwnProfile | null } = $props();

  const name = $derived(profile === null ? null : (profile.name ?? profile.accountName));

  function view(id: string) {
    const path = resolve('/[library=library]/author', { library: 'library' });
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- the path is resolve()'s, with the profile's ID after it
    void goto(`${path}?id=${encodeURIComponent(id)}`);
  }
</script>

<Card background="none" border="secondary" gap="0.8rem">
  <Header type="h2">{t('profile:your_profile')}</Header>
  {#if profile === null}
    <div class="profile-card-muted">{t('account:not_loaded')}</div>
  {:else}
    {@const id = profile.id}
    <div class="profile-card-who">
      <ProfilePicture picture={profile.picture} name={name ?? profile.handle} size="3rem" />
      <div class="profile-card-text">
        {#if name !== null}
          <div class="profile-card-name">{name}</div>
        {/if}
        {#if profile.handle !== null}
          <div class={name === null ? 'profile-card-name' : 'profile-card-muted'}>
            @{profile.handle}
          </div>
        {/if}
        <div class="profile-card-state">
          {profile.hiddenFor !== null
            ? t('profile:state_hidden')
            : profile.public
              ? t('profile:state_public')
              : t('profile:state_not_public')}
        </div>
      </div>
    </div>
    <div class="profile-card-buttons">
      <AppButton onclick={() => view(id)}>{t('profile:view')}</AppButton>
      <AppButton
        onclick={() => void goto(resolve('/[account=account]/profile', { account: 'account' }))}
      >
        {t('common:edit')}
      </AppButton>
    </div>
  {/if}
</Card>

<style>
  .profile-card-who {
    display: flex;
    align-items: center;
    gap: 0.8rem;
    min-width: 0;
  }

  .profile-card-text {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .profile-card-name {
    font-size: 1.2rem;
    font-weight: bold;
    overflow-wrap: anywhere;
  }

  .profile-card-muted {
    opacity: 0.8;
    overflow-wrap: anywhere;
  }

  .profile-card-state {
    font-size: 0.9rem;
    opacity: 0.8;
  }

  .profile-card-buttons {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 0.5rem;
  }
</style>
