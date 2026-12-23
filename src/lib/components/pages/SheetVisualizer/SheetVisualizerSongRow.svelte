<script lang="ts">
  import type { SerializedSong, SongStorable } from '$core/Songs/Song.svelte';
  import { songService } from '$core/Services/SongService';
  import { logger } from '$stores/LoggerStore.svelte';
  import SavedSongRow from '$cmp/SavedSongRow.svelte';
  import IconFileLines from '~icons/fa6-solid/file-lines';
  import { t } from '$i18n/binding.svelte';

  let {
    data,
    current,
    onClick,
  }: {
    data: SongStorable;
    current: SerializedSong | null;
    onClick: (song: SerializedSong) => void;
  } = $props();

  async function handleClick() {
    logger.showPill(t('logs:loading_song'), { spinner: true });
    const song = await songService.getOneSerializedFromStorable(data);
    if (!song) return logger.error(t('logs:could_not_load_song'));
    onClick(song);
    setTimeout(() => logger.hidePill(), 300);
  }
</script>

<SavedSongRow
  song={data}
  currentSongId={current?.id}
  surface="sheet-visualizer.song-menu"
  onOpen={handleClick}
  primaryAction={{ icon: IconFileLines, label: t('sheet_visualizer:view_sheet') }}
/>
