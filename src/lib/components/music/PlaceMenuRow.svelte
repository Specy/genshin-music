<script lang="ts">
  /**
   * The row of a song's "⋯" menu that moves it, while signed in (the interface study, 3.3): "Move
   * to my account" for a song only on this device, and "Keep only on this device", which asks
   * first, for a song in the Account. A press closes the menu, and the row takes no other press
   * until the move it started has settled.
   */
  import IconCloudArrowUp from '~icons/fa6-solid/cloud-arrow-up';
  import PlaceIcon from './PlaceIcon.svelte';
  import FloatingDropdownRow from '../utility/FloatingDropdownRow.svelte';
  import FloatingDropdownText from '../utility/FloatingDropdownText.svelte';
  import FloatingDropdownIcon from '../utility/FloatingDropdownIcon.svelte';
  import { floatingDropdown } from '../utility/floatingDropdown';
  import { syncStore } from '$stores/SyncStore.svelte';
  import { keepOnDevice, moveToAccount, moving } from '$lib/music/places';
  import { guarded } from '$lib/music/songGuard';
  import { t } from '$i18n/binding.svelte';

  let { id, name }: { id: string | null; name: string } = $props();

  const menu = floatingDropdown();
  const signedIn = $derived(syncStore.state.session.kind === 'signed-in');
  const inAccount = $derived(id !== null && syncStore.state.songs.has(id));

  /** A song changed on another device is moved once the person has picked a version. */
  function press(song: string, move: (id: string, name: string) => Promise<void>) {
    menu?.close();
    guarded(song, name, () => void move(song, name));
  }
</script>

{#if signedIn && id !== null}
  {#if inAccount}
    <FloatingDropdownRow
      class="music-menu-row"
      disabled={moving.has(id)}
      onclick={() => press(id, keepOnDevice)}
    >
      <FloatingDropdownIcon><PlaceIcon place="device" /></FloatingDropdownIcon>
      <FloatingDropdownText text={t('places:keep_on_device')} />
    </FloatingDropdownRow>
  {:else}
    <FloatingDropdownRow
      class="music-menu-row"
      disabled={moving.has(id)}
      onclick={() => press(id, moveToAccount)}
    >
      <FloatingDropdownIcon><IconCloudArrowUp /></FloatingDropdownIcon>
      <FloatingDropdownText text={t('places:move_to_account')} />
    </FloatingDropdownRow>
  {/if}
{/if}
