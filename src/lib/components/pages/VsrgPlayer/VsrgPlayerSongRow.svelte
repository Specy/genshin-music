<script module lang="ts">
  export type VsrgSongSelectType = 'play';
</script>

<script lang="ts">
  import type { Folder } from '$core/Folder';
  import type { SongStorable } from '$core/Songs/Song.svelte';
  import type { VsrgSong } from '$core/Songs/VsrgSong.svelte';
  import SavedSongRow from '$cmp/SavedSongRow.svelte';
  import IconPlay from '~icons/fa6-solid/play';
  import { songService } from '$core/Services/SongService';
  import { logger } from '$stores/LoggerStore.svelte';
  import { t } from '$i18n/binding.svelte';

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
      onSongSelect: (song: VsrgSong, type: VsrgSongSelectType) => void;
      setMenuVisible: (override: boolean) => void;
    };
  } = $props();

  async function openSong() {
    const song = await songService.fromStorableSong(data);
    if (!song) return logger.error(t('logs:could_not_find_song'));
    functions.onSongSelect(song as VsrgSong, 'play');
    functions.setMenuVisible(false);
  }
</script>

{#if data.type !== 'vsrg'}
  <div class="row">{t('menu:invalid_song')}</div>
{:else}
  <SavedSongRow
    song={data}
    {folders}
    {currentSongId}
    surface="vsrg-player.song-menu"
    onOpen={openSong}
    primaryAction={{ icon: IconPlay, label: t('vsrg_player:play_chart') }}
  />
{/if}
