<script lang="ts">
  /**
   * THE PLAYER'S SONGS PANEL ON A PAGE WITH NO PLAYER: the Song Library's pages (SimpleMenu's
   * `songs`), so that the person's songs on this device are a press away from wherever they read
   * the library. The same list as the Player's (PlayerMenu), with its folders, its selection, its
   * rows and their "..." menu, its import and its backup; a song's Play, Practice and Approach take
   * it to the Player in that mode (openInPlayer), the way back to playing it. Loaded only on those
   * pages, when the panel is first opened.
   */
  import { songsStore } from '$stores/SongsStore.svelte';
  import { folderStore } from '$stores/FoldersStore.svelte';
  import { asyncPrompt } from '$stores/AsyncPromptStore.svelte';
  import { logger } from '$stores/LoggerStore.svelte';
  import { composerImporter } from '$stores/ComposerImportRoute';
  import { openInPlayer } from '$stores/PlayerSongRoute';
  import { fileService } from '$core/Services/FileService';
  import { songService } from '$core/Services/SongService';
  import type { SongStorable } from '$core/Songs/Song.svelte';
  import { VsrgSong } from '$core/Songs/VsrgSong.svelte';
  import { exportSongAudio as exportAudio } from '$lib/audio/exportSongAudio';
  import { t } from '$i18n/binding.svelte';
  import SongMenu from '$cmp/SongMenu.svelte';
  import AppLink from '$cmp/AppLink.svelte';
  import AppButton from '$cmp/inputs/AppButton.svelte';
  import FilePicker, { type FileElement } from '$cmp/inputs/FilePicker.svelte';
  import IconUpload from '~icons/fa6-solid/upload';
  import IconDownload from '~icons/fa6-solid/download';
  import IconCompactDisc from '~icons/fa6-solid/compact-disc';
  import PlayerSongRow from './PlayerSongRow.svelte';
  import { downloadSongFile, downloadSongsBackup } from './playerSongFiles';

  /** A song to show: its folder opened, its row centred and lit ("View in my songs", songsPanelReveal). */
  let { revealSong = null }: { revealSong?: { readonly id: string } | null } = $props();

  async function createFolder() {
    const name = await asyncPrompt(t('question:enter_folder_name'), true, {
      placeholder: t('question:folder_name_placeholder'),
    });
    if (!name) return;
    folderStore.createFolder(name);
  }

  // One route for picked and dropped files alike (FileService.importFiles), as the Player's.
  async function importSong(files: FileElement<File>[]) {
    try {
      await fileService.importFiles(
        files.map((picked) => picked.file),
        composerImporter
      );
    } catch (e) {
      console.error(e);
      logger.error(t('logs:error_importing_file_generic'));
    }
  }

  /** The song rendered to an audio file, as the Player's own panel does it. */
  async function exportSongAudio(storable: SongStorable) {
    const parsed = await songService.fromStorableSong(storable);
    if (parsed instanceof VsrgSong) return;
    await exportAudio(parsed, parsed.name);
  }
</script>

<SongMenu
  songs={songsStore.songs}
  exclude={['vsrg']}
  onCreateFolder={createFolder}
  SongComponent={PlayerSongRow}
  selectable
  {revealSong}
  componentProps={{
    folders: folderStore.folders,
    currentSongId: null,
    functions: {
      downloadSong: (song) => void downloadSongFile(song),
      exportSongAudio,
      open: (id, mode) => void openInPlayer(id, mode),
    },
  }}
>
  {#snippet actions()}
    <FilePicker onPick={importSong} as="file" multiple={true}>
      <AppButton>
        {#snippet icon()}
          <IconUpload />
        {/snippet}
        {t('menu:import_song_sheet')}
      </AppButton>
    </FilePicker>
    <AppLink href="/composer">
      <AppButton cssVar="accent">
        {#snippet icon()}
          <IconCompactDisc />
        {/snippet}
        {t('menu:compose_song')}
      </AppButton>
    </AppLink>
  {/snippet}
</SongMenu>
<!-- The panel's foot (App.css's `.songs-panel-foot`), the backup on its right as in the Player's. -->
<div class="songs-panel-foot">
  <span></span>
  <AppButton onclick={downloadSongsBackup}>
    {#snippet icon()}
      <IconDownload />
    {/snippet}
    {t('menu:download_all_songs_backup')}
  </AppButton>
</div>
