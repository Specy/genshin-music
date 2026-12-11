<script module lang="ts">
  import type { ComposedSong } from '$core/Songs/ComposedSong.svelte';
  import { RecordedSong } from '$core/Songs/RecordedSong';

  export type RecordedOrComposed = RecordedSong | ComposedSong;
</script>

<script lang="ts">
  import type { Midi } from '@tonejs/midi';
  import type { Folder } from '$core/Folder';
  import type { SongStorable } from '$core/Songs/Song.svelte';
  import { songService } from '$core/Services/SongService';
  import { playerStore } from '$stores/PlayerStore.svelte';
  import { readStoredSong } from '$stores/storageMessages';
  import { t } from '$i18n/binding.svelte';
  import SavedSongRow from '$cmp/SavedSongRow.svelte';
  import SongActionButton from '$cmp/inputs/SongActionButton.svelte';
  import IconMusic from '~icons/fa6-solid/music';
  import IconCrosshairs from '~icons/fa6-solid/crosshairs';
  import IconCircle from '~icons/fa6-regular/circle';
  import IconPenToSquare from '~icons/fa6-solid/pen-to-square';
  import { emit } from '$lib/telemetry';
  import type { HandedMode } from '$stores/PlayerSongRoute';

  /**
   * A row of the Player's Songs panel: Play, Practice and Approach, and the "..." menu. On a page
   * with no Player (PlayerSongsPanel) the three take the song to the Player in their mode
   * (`functions.open`), an Edit button before them takes it to the Composer, and what the row is
   * not given falls back to SavedSongRow's own.
   */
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
      removeSong?: (name: string, id: string) => void;
      renameSong?: (newName: string, id: string) => void;
      toggleMenu?: (override?: boolean) => void;
      downloadSong: (song: RecordedOrComposed | Midi) => void;
      exportSongAudio: (song: SongStorable) => void;
      /** Takes the song `id` to the Player in `mode`, from a page that has none. */
      open?: (id: string, mode: HandedMode) => void;
    };
  } = $props();

  /** Hands the song to the Player in `mode` where this page is not it; answers whether it did. */
  function handOver(mode: HandedMode): boolean {
    if (functions.open === undefined || data.id === null) return false;
    functions.open(data.id, mode);
    return true;
  }

  /**
   * The row's song, read whole and parsed; null, said, when it is damaged (its notes gone), which is
   * never opened.
   */
  async function parsedSong(): Promise<RecordedOrComposed | null> {
    return (await readStoredSong(() =>
      songService.fromStorableSong(data)
    )) as RecordedOrComposed | null;
  }

  async function playSong() {
    if (handOver('play')) return;
    const song = await parsedSong();
    if (song === null) return;
    playerStore.play(song, 0);
    emit('player.song.opened', { detail: 'own' });
    functions.toggleMenu?.(false);
  }

  async function practiceSong() {
    if (handOver('practice')) return;
    const parsed = await parsedSong();
    if (parsed === null) return;
    //composed songs pass 0 (the pre-v4 vestigial `notes` field was always empty on them);
    //PlayerKeyboard falls back to the converted song's real length
    playerStore.practice(parsed, 0, parsed instanceof RecordedSong ? parsed.notes.length : 0);
    emit('player.song.opened', { detail: 'own' });
    functions.toggleMenu?.(false);
  }

  async function approachSong() {
    if (handOver('approaching')) return;
    const parsed = await parsedSong();
    if (parsed === null) return;
    playerStore.approaching(parsed, 0, parsed instanceof RecordedSong ? parsed.notes.length : 0);
    emit('player.song.opened', { detail: 'own' });
    functions.toggleMenu?.(false);
  }

  async function downloadSheet() {
    const song = await parsedSong();
    if (song === null) return;
    functions.downloadSong(song);
  }

  async function downloadMidi() {
    const song = await parsedSong();
    if (song === null) return;
    functions.downloadSong(song.toMidi());
  }
</script>

{#if data.type === 'vsrg'}
  <div class="row">{t('menu:invalid_song')}</div>
{:else}
  <SavedSongRow
    song={data}
    {folders}
    {currentSongId}
    surface="player.song-menu"
    onOpen={playSong}
    openTooltip={t('menu:play_song')}
    rename={functions.renameSong}
    download={downloadSheet}
    {downloadMidi}
    exportAudio={() => functions.exportSongAudio(data)}
    remove={functions.removeSong}
  >
    {#snippet quickActions(open, editInComposer)}
      {#if functions.open !== undefined}
        <SongActionButton
          class="song-edit-button"
          onclick={editInComposer}
          tooltip={t('common:edit_song')}
          ariaLabel={t('common:edit_song')}
        >
          <IconPenToSquare />
        </SongActionButton>
      {/if}
      <div class="song-action-group">
        <SongActionButton
          onclick={open}
          tooltip={t('menu:play_song')}
          ariaLabel={t('menu:play_song')}
        >
          <IconMusic style="transform:scale(0.95)" />
        </SongActionButton>

        <SongActionButton
          onclick={practiceSong}
          ariaLabel={t('player:practice_mode_description', { song_name: data.name })}
          tooltip={t('player:practice_mode')}
        >
          <IconCrosshairs />
        </SongActionButton>

        <SongActionButton
          onclick={approachSong}
          tooltip={t('player:approach_mode')}
          ariaLabel={t('player:approach_mode_description', { song_name: data.name })}
        >
          <IconCircle />
        </SongActionButton>
      </div>
    {/snippet}
  </SavedSongRow>
{/if}
