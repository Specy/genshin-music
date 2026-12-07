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
  import { t } from '$i18n/binding.svelte';
  import SavedSongRow from '$cmp/SavedSongRow.svelte';
  import SongActionButton from '$cmp/inputs/SongActionButton.svelte';
  import IconMusic from '~icons/fa6-solid/music';
  import IconCrosshairs from '~icons/fa6-solid/crosshairs';
  import IconCircle from '~icons/fa6-regular/circle';
  import { emit } from '$lib/telemetry';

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
      removeSong: (name: string, id: string) => void;
      renameSong: (newName: string, id: string) => void;
      toggleMenu: (override?: boolean) => void;
      downloadSong: (song: RecordedOrComposed | Midi) => void;
      exportSongAudio: (song: SongStorable) => void;
    };
  } = $props();

  async function playSong() {
    playerStore.play((await songService.fromStorableSong(data)) as RecordedOrComposed, 0);
    emit('player.song.opened', { detail: 'own' });
    functions.toggleMenu(false);
  }

  async function practiceSong() {
    const parsed = (await songService.fromStorableSong(data)) as RecordedOrComposed;
    //composed songs pass 0 (the pre-v4 vestigial `notes` field was always empty on them);
    //PlayerKeyboard falls back to the converted song's real length
    playerStore.practice(parsed, 0, parsed instanceof RecordedSong ? parsed.notes.length : 0);
    emit('player.song.opened', { detail: 'own' });
    functions.toggleMenu(false);
  }

  async function approachSong() {
    const parsed = (await songService.fromStorableSong(data)) as RecordedOrComposed;
    playerStore.approaching(parsed, 0, parsed instanceof RecordedSong ? parsed.notes.length : 0);
    emit('player.song.opened', { detail: 'own' });
    functions.toggleMenu(false);
  }

  async function downloadSheet() {
    const song = (await songService.fromStorableSong(data)) as RecordedOrComposed;
    functions.downloadSong(song);
  }

  async function downloadMidi() {
    const song = (await songService.fromStorableSong(data)) as RecordedOrComposed;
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
    rename={(name, id) => functions.renameSong(name, id)}
    download={downloadSheet}
    {downloadMidi}
    exportAudio={() => functions.exportSongAudio(data)}
    remove={(name, id) => functions.removeSong(name, id)}
  >
    {#snippet quickActions(open)}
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
