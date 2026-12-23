<script lang="ts">
  import type { SongStorable, SerializedSong } from '$core/Songs/Song.svelte';
  import { songService } from '$core/Services/SongService';
  import { logger } from '$stores/LoggerStore.svelte';
  import SavedSongRow from '$cmp/SavedSongRow.svelte';
  import IconMusic from '~icons/fa6-solid/music';
  import { t } from '$i18n/binding.svelte';

  let {
    data,
    currentSongId,
    onClick,
  }: {
    data: SongStorable;
    //the library id of the song currently loaded as the background, so its row shows as the chosen
    //one - never the flattening's id, which a composed background does not have (see the page's
    //`audioSongOriginal`).
    currentSongId: string | null;
    onClick: (song: SerializedSong) => void;
  } = $props();

  async function selectAsAudioSong() {
    const song = await songService.getOneSerializedFromStorable(data);
    if (!song) return logger.error(t('logs:could_not_find_song'));
    onClick(song);
  }
</script>

<SavedSongRow
  song={data}
  {currentSongId}
  surface="vsrg-composer.background-song-menu"
  onOpen={selectAsAudioSong}
  primaryAction={{
    icon: IconMusic,
    label: t('vsrg_composer:use_as_background'),
    showLabel: true,
  }}
/>
