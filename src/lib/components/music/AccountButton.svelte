<script lang="ts">
  /**
   * The account button on the rail of every plain page (SimpleMenu), above Discord: the person's
   * picture when signed in, a user icon when not. It opens the account page. Loaded once the switch
   * is on; until then SimpleMenu draws the same button with the user icon in its place, so keep the
   * two alike.
   */
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import MenuButton from '../menu/MenuButton.svelte';
  import RailIcon from '../menu/RailIcon.svelte';
  import ProfilePicture from './ProfilePicture.svelte';
  import { accountStore } from '$stores/AccountStore.svelte';
  import { music } from '$lib/music/switch.svelte';
  import { shownName } from '$lib/music/accountView';
  import { t } from '$i18n/binding.svelte';

  const account = $derived(accountStore.state);
  const own = $derived(accountStore.ownProfile);
  const signedIn = $derived(music.ready && account.kind !== 'signed-out');
</script>

<MenuButton
  class="account-button"
  onclick={() => goto(resolve('/[account=account]', { account: 'account' }))}
  ariaLabel={t('account:account')}
>
  {#if signedIn}
    <!-- 2rem and not the glyphs' 1.5rem: a picture's drawing stands inside its circle's rim
         (ProfilePicture), so a circle the glyphs' size draws a much smaller mark than they are. -->
    <ProfilePicture picture={own?.picture ?? null} name={shownName(account, own)} size="2rem" />
  {:else}
    <RailIcon glyph="account" />
  {/if}
</MenuButton>
