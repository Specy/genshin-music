<script lang="ts">
  /**
   * The account button on the rail of every plain page (SimpleMenu), above Discord: the person's
   * picture when signed in, a user icon when not. It opens the account page. Loaded once the switch
   * is on; until then SimpleMenu draws the same button with the user icon in its place, so keep the
   * two alike.
   */
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import IconUser from '~icons/fa6-solid/user';
  import MenuButton from '../menu/MenuButton.svelte';
  import ProfilePicture from './ProfilePicture.svelte';
  import { accountStore } from '$stores/AccountStore.svelte';
  import { music } from '$lib/music/switch.svelte';
  import { shownName } from '$lib/music/accountView';
  import { appPathname } from '$lib/utils/appPathname';
  import { t } from '$i18n/binding.svelte';

  const account = $derived(accountStore.state);
  const own = $derived(accountStore.ownProfile);
  const signedIn = $derived(music.ready && account.kind !== 'signed-out');
  // Inert on the account page itself, as the home button is on home.
  const here = $derived(appPathname(page.url.pathname) === '/account');
</script>

<MenuButton
  class="account-button"
  onclick={() => goto(resolve('/[account=account]', { account: 'account' }))}
  disabled={here}
  ariaLabel={t('account:account')}
>
  {#if signedIn}
    <ProfilePicture picture={own?.picture ?? null} name={shownName(account, own)} size="2rem" />
  {:else}
    <IconUser class="icon" />
  {/if}
</MenuButton>
