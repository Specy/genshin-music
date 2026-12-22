<script lang="ts">
  import type { Folder } from '$core/Folder';
  import type { SerializedSong, SongStorable } from '$core/Songs/Song.svelte';
  import { libraryOfCopy } from '$core/Songs/songLibrary';
  import { songService } from '$core/Services/SongService';
  import { songsStore } from '$stores/SongsStore.svelte';
  import { logger } from '$stores/LoggerStore.svelte';
  import { sayWithPlace } from '$lib/music/songPlaces.svelte';
  import { t } from '$i18n/binding.svelte';
  import SavedSongRow from '$cmp/SavedSongRow.svelte';
  import { saySongNotSaved } from '$cmp/songNotSaved';
  import IconPencil from '~icons/fa6-solid/pencil';
  import { emit } from '$lib/telemetry';

  let {
    data,
    folders,
    currentSongId,
    songLocked = false,
    functions,
  }: {
    data: SongStorable;
    folders: Folder[];
    currentSongId: string | null;
    songLocked?: boolean;
    functions: {
      removeSong: (name: string, id: string) => void;
      renameSong: (newName: string, id: string) => void;
      toggleMenu: (override?: boolean) => void;
      loadSong: (song: SerializedSong) => void;
      downloadSong: (song: SerializedSong, as: 'midi' | 'song') => void;
      exportSongAudio: (song: SerializedSong) => void;
    };
  } = $props();

  const isCurrent = $derived(currentSongId !== null && data.id === currentSongId);
  const renameLocked = $derived(songLocked && isCurrent);

  async function openInComposer(event: MouseEvent) {
    // The panel hides after opening the song, so release focus before the lookup.
    if (event.currentTarget instanceof HTMLElement) event.currentTarget.blur();
    logger.showPill(t('logs:loading_song'), { spinner: true });
    const song = await songService.getOneSerializedFromStorable(data);
    logger.hidePill();
    if (!song) return logger.error(t('logs:could_not_find_song'));
    functions.loadSong(song);
    functions.toggleMenu(false);
  }

  async function editSong() {
    if (data?.type === 'recorded')
      logger.warn(
        t('toast:converted_to_composed'),
        t('logs:converting_recorded_to_composed_warning')
      );
    const song = await songService.getOneSerializedFromStorable(data);
    if (!song) return logger.error(t('logs:could_not_find_song'));
    functions.loadSong(song);
    functions.toggleMenu(false);
  }

  async function downloadSong() {
    const song = await songService.getOneSerializedFromStorable(data);
    if (!song) return logger.error(t('logs:could_not_find_song'));
    functions.downloadSong(song, 'song');
  }

  async function downloadMidi() {
    const song = await songService.getOneSerializedFromStorable(data);
    if (!song) return logger.error(t('logs:could_not_find_song'));
    functions.downloadSong(song, 'midi');
  }

  async function exportSongAudio() {
    const song = await songService.getOneSerializedFromStorable(data);
    if (!song) return logger.error(t('logs:could_not_find_song'));
    functions.exportSongAudio(song);
  }

  async function cloneSong() {
    const parsed = await songService.fromStorableSong(data);
    const clone = parsed.clone();
    clone.name = `${parsed.name} - (clone)`;
    // A copy is not the Published Song's source: it forgets what the original was published as.
    clone.library = libraryOfCopy(parsed.library);
    let id: string;
    try {
      id = await songsStore.addSong(clone);
    } catch (error) {
      return saySongNotSaved(clone.name, error);
    }
    emit('composer.song.duplicated');
    sayWithPlace(
      t('logs:cloned_song', { song_name: data.name }),
      (text) => logger.success(t('toast:song_duplicated'), text),
      [id]
    );
  }
</script>

{#if data.type === 'vsrg'}
  <div class="row">{t('menu:invalid_song')}</div>
{:else}
  <SavedSongRow
    song={data}
    {folders}
    {currentSongId}
    surface="composer.song-menu"
    onOpen={openInComposer}
    primaryAction={{ icon: IconPencil, label: t('menu:open_in_composer'), iconSize: '0.9rem' }}
    {renameLocked}
    rename={(name, id) => functions.renameSong(name, id)}
    edit={editSong}
    download={downloadSong}
    {downloadMidi}
    exportAudio={exportSongAudio}
    duplicate={cloneSong}
    remove={(name, id) => functions.removeSong(name, id)}
  />
{/if}
