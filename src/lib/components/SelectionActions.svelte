<script lang="ts">
  /**
   * The rows of the "⋯" menu of a Songs Panel's Selection (SelectionStrip): move to a folder,
   * move to the account and keep only on this device (while signed in with the switch on), download,
   * delete. A row inside the menu, so that a press closes it before its action asks anything. Every
   * row is disabled while an action runs, and all of them while nothing is ticked.
   */
  import IconFolder from '~icons/fa6-solid/folder';
  import IconCloudArrowUp from '~icons/fa6-solid/cloud-arrow-up';
  import IconDownload from '~icons/fa6-solid/download';
  import IconTrash from '~icons/fa6-solid/trash';
  import FloatingDropdownRow from './utility/FloatingDropdownRow.svelte';
  import FloatingDropdownText from './utility/FloatingDropdownText.svelte';
  import FloatingDropdownIcon from './utility/FloatingDropdownIcon.svelte';
  import PlaceIcon from './music/PlaceIcon.svelte';
  import { floatingDropdown } from './utility/floatingDropdown';
  import { folderStore } from '$stores/FoldersStore.svelte';
  import { syncStore } from '$stores/SyncStore.svelte';
  import { music } from '$lib/music/switch.svelte';
  import { byPlace } from './songSelection';
  import {
    deleteSongs,
    downloadSongs,
    keepOnDevice,
    moveToAccount,
    moveToFolder,
    type TickedSong,
  } from './songSelectionActions';
  import { language, t } from '$i18n/binding.svelte';

  let {
    songs,
    busy,
    run,
  }: {
    /** The ticked songs that still exist. */
    songs: readonly TickedSong[];
    busy: boolean;
    run: (action: () => Promise<boolean>) => void;
  } = $props();

  const menu = floatingDropdown();
  const none = $derived(songs.length === 0);
  const off = $derived(busy || none);
  const places = $derived(
    byPlace(
      songs.map((song) => song.id),
      syncStore.state.songs
    )
  );
  const numbers = $derived(new Intl.NumberFormat(language()));

  function press(action: () => Promise<boolean>) {
    menu?.close();
    run(action);
  }

  function pickFolder(e: Event & { currentTarget: HTMLSelectElement }) {
    const value = e.currentTarget.value;
    // Back on its first line, which names the list, for the next time the menu opens.
    e.currentTarget.value = '';
    if (value === '') return;
    const folderId = value === '_None' ? null : value;
    press(() => moveToFolder(songs, folderId));
  }
</script>

<FloatingDropdownRow style="padding:0 0.4rem">
  <FloatingDropdownIcon><IconFolder /></FloatingDropdownIcon>
  <select
    class="dropdown-select"
    aria-label={t('menu:move_to_folder')}
    value=""
    disabled={off}
    onchange={pickFolder}
  >
    <option value="" disabled>{t('menu:move_to_folder')}</option>
    <option value="_None">{t('common:none')}</option>
    {#each folderStore.folders as folder (folder.id)}
      <option value={folder.id}>{folder.name}</option>
    {/each}
  </select>
</FloatingDropdownRow>
{#if music.on && music.signedIn}
  <FloatingDropdownRow
    class="music-menu-row"
    disabled={busy || places.device.length === 0}
    onclick={() => press(() => moveToAccount(songs))}
  >
    <FloatingDropdownIcon><IconCloudArrowUp /></FloatingDropdownIcon>
    <FloatingDropdownText
      text={t('places:move_many_to_account', { number: numbers.format(places.device.length) })}
    />
  </FloatingDropdownRow>
  <FloatingDropdownRow
    class="music-menu-row"
    disabled={busy || places.account.length === 0}
    onclick={() => press(() => keepOnDevice(songs))}
  >
    <FloatingDropdownIcon><PlaceIcon place="device" /></FloatingDropdownIcon>
    <FloatingDropdownText
      text={t('places:keep_many_on_device', { number: numbers.format(places.account.length) })}
    />
  </FloatingDropdownRow>
{/if}
<FloatingDropdownRow disabled={off} onclick={() => press(() => downloadSongs(songs))}>
  <FloatingDropdownIcon><IconDownload /></FloatingDropdownIcon>
  <FloatingDropdownText text={t('common:download')} />
</FloatingDropdownRow>
<FloatingDropdownRow disabled={off} onclick={() => press(() => deleteSongs(songs))}>
  <FloatingDropdownIcon><IconTrash style="color:#ed4557" /></FloatingDropdownIcon>
  <FloatingDropdownText text={t('common:delete')} />
</FloatingDropdownRow>
