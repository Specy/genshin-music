/**
 * The files the Player's Songs panel gives the person: one song as a sheet or as MIDI, and the
 * backup of all their songs. Shared by the Player's own panel (PlayerMenu) and the one on the pages
 * that have no Player (PlayerSongsPanel), so that the two download the same files.
 */
import type { Midi } from '@tonejs/midi';
import { APP_NAME } from '$core/legacyConfig';
import { _folderService } from '$core/Services/FolderService';
import { fileService } from '$core/Services/FileService';
import { settingsService } from '$core/Services/SettingsService';
import { songService } from '$core/Services/SongService';
import { ComposedSong } from '$core/Songs/ComposedSong.svelte';
import { RecordedSong } from '$core/Songs/RecordedSong';
import { serializeForDownload } from '$core/Songs/legacySheetExport';
import { t } from '$i18n/binding.svelte';
import { asyncConfirm } from '$stores/AsyncPromptStore.svelte';
import { logger } from '$stores/LoggerStore.svelte';
import { sayDamagedLeftOut } from '$stores/storageMessages';

/**
 * Downloads `song` as a sheet, or as MIDI once the person agrees to what MIDI leaves out; answers
 * which it downloaded, null when nothing was.
 */
export async function downloadSongFile(
  song: RecordedSong | ComposedSong | Midi
): Promise<'sheet' | 'midi' | null> {
  if (!(song instanceof RecordedSong) && !(song instanceof ComposedSong)) {
    const agrees = await asyncConfirm(t('menu:midi_download_warning'));
    if (!agrees) return null;
    fileService.downloadMidi(song);
    return 'midi';
  }
  // The current format, plus the legacy sheet fields where the game's config asks for them
  // (ADR-0007 addendum, see legacySheetExport.ts).
  const { file, droppedNotes } = serializeForDownload(song);
  fileService.downloadSong([file], `${song.name}.${APP_NAME.toLowerCase()}sheet`);
  logger.success(t('logs:song_downloaded'));
  if (droppedNotes > 0)
    logger.warn(
      t('toast:notes_left_out'),
      t('logs:old_format_export_dropped_notes', { count: droppedNotes })
    );
  return 'sheet';
}

/**
 * Downloads every song and folder of the person's as one backup file. Answers the ids of the songs
 * that could not be read and so are not in it (none when nothing was downloaded). The damaged songs
 * (their notes are gone) are left out, and the person is told how many, and where to restore them
 * (storage plan docs/superpowers/plans/2026-12-09-local-song-storage-implementation.md, task 1.4).
 */
export async function downloadSongsBackup(): Promise<readonly string[]> {
  try {
    // Backups are built like single-song downloads (legacySheetExport.ts), as they were pre-v4,
    // but keep what each song was published as: they are the person's own songs, to restore.
    const downloads: ReturnType<typeof serializeForDownload>[] = [];
    const { damaged } = await songService.eachSong((song) => {
      downloads.push(serializeForDownload(songService.parseSong(song)));
    });
    if (damaged.length > 0)
      console.warn('backup: songs that could not be read are left out', damaged);
    const toDownload = downloads.map((download) => download.file);
    const droppedNotes = downloads.reduce((total, download) => total + download.droppedNotes, 0);
    const date = new Date().toISOString().split('T')[0];
    const folders = await _folderService.getFolders();
    const files = [...folders, ...toDownload];
    if (files.length === 0) {
      logger.warn(t('logs:no_songs_to_backup'));
      sayDamagedLeftOut(damaged.length);
      return damaged;
    }
    fileService.downloadFiles(files, `${APP_NAME}_Backup_${date}.${APP_NAME.toLowerCase()}backup`);
    logger.success(t('logs:song_backup_downloaded'));
    sayDamagedLeftOut(damaged.length);
    if (droppedNotes > 0)
      logger.warn(
        t('toast:notes_left_out'),
        t('logs:old_format_export_dropped_notes', { count: droppedNotes })
      );
    settingsService.setLastBackupWarningTime(Date.now());
    return damaged;
  } catch (e) {
    console.error(e);
    logger.error(t('logs:error_downloading_songs'));
    return [];
  }
}
