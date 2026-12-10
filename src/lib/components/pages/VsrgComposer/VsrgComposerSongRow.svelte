<script lang="ts">
  import type { Folder } from '$core/Folder';
  import type { SongStorable } from '$core/Songs/Song.svelte';
  import type { VsrgSong } from '$core/Songs/VsrgSong.svelte';
  import SavedSongRow from '$cmp/SavedSongRow.svelte';
  import IconPencil from '~icons/fa6-solid/pencil';
  import { songService } from '$core/Services/SongService';
  import { readStoredSong } from '$stores/storageMessages';
  import { t } from '$i18n/binding.svelte';
  import { mustPickFirst, pickFirst } from '$lib/music/songGuard';

  let {
    data,
    folders,
    currentSongId,
    functions,
  }: {
    data: SongStorable;
    folders: Folder[];
    currentSongId: string | null;
    functions: {
      onClick: (song: VsrgSong) => void;
      toggleMenu: (override: boolean) => void;
    };
  } = $props();

  async function openSong() {
    if (data.id !== null && mustPickFirst(data.id) && !(await pickFirst(data.id, data.name)))
      return;
    // A damaged song (its notes gone) is said, and not opened.
    const song = await readStoredSong(() => songService.fromStorableSong(data));
    if (!song) return;
    functions.onClick(song as VsrgSong);
    functions.toggleMenu(false);
  }
</script>

{#if data.type !== 'vsrg'}
  <div class="row">{t('menu:invalid_song')}</div>
{:else}
  <SavedSongRow
    song={data}
    {folders}
    {currentSongId}
    surface="vsrg-composer.song-menu"
    onOpen={openSong}
    primaryAction={{ icon: IconPencil, label: t('vsrg_composer:edit_chart'), iconSize: '0.9rem' }}
  />
{/if}
