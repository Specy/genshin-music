/**
 * The five actions of a Songs Panel's Selection (CONTEXT.md, "Selection"), the same on every page:
 * move to a folder, move to the account, keep only on this device, download, delete. Each answers
 * true once it finished, when the Selection ends, and false when the person cancelled it or it
 * failed outright, when the Selection stays with its ticks. Each one that finishes is counted as
 * `selection.action`, with the songs it acted on.
 *
 * Every song changed on another device waits for the person to pick a version first, as deleting a
 * folder does (pickAllFirst): a choice closed cancels the action. A download changes nothing, so
 * it does not wait, as the download of one song does not.
 */
import type { SongStorable } from '$core/Songs/Song.svelte';
import type { SerializedSong } from '$core/Songs/Song.svelte';
import { songService } from '$core/Services/SongService';
import { fileService } from '$core/Services/FileService';
import { serializeForDownload } from '$core/Songs/legacySheetExport';
import { APP_NAME } from '$core/legacyConfig';
import { songsStore } from '$stores/SongsStore.svelte';
import { syncStore } from '$stores/SyncStore.svelte';
import { logger } from '$stores/LoggerStore.svelte';
import { sayIfDamaged } from '$stores/storageMessages';
import { asyncConfirm } from '$stores/AsyncPromptStore.svelte';
import { pickAllFirst } from '$lib/music/songGuard';
import { moving, movedCount } from '$lib/music/places';
import { withLinkWarning } from '$lib/music/shareLinks';
import { musicText } from '$lib/music/messages';
import { music } from '$lib/music/switch.svelte';
import { language, t } from '$i18n/binding.svelte';
import { emit } from '$lib/telemetry';

/** A ticked song, as the panel lists it. */
export type TickedSong = Pick<SongStorable, 'name' | 'type'> & { readonly id: string };

function format(number: number): string {
  return new Intl.NumberFormat(language()).format(number);
}

/** Puts `songs` in the folder `folderId` (null: in none). */
export async function moveToFolder(
  songs: readonly TickedSong[],
  folderId: string | null
): Promise<boolean> {
  if (songs.length === 0) return false;
  if (!(await pickAllFirst(songs))) return false;
  await songsStore.addSongsToFolder(
    songs.map((song) => song.id),
    folderId
  );
  logger.success(t('menu:songs_moved_to_folder', { number: format(songs.length) }));
  emit('selection.action', { detail: 'folder', value: songs.length });
  return true;
}

/** The engine and the Account signed in now, or null after saying that nobody is. */
function signedInEngine() {
  const { engine, state } = syncStore;
  if (!music.on || engine === null || state.session.kind !== 'signed-in') {
    logger.error(musicText({ key: 'signed_out' }));
    return null;
  }
  return { engine, account: state.session.profile.id };
}

/** Marks `ids` as moving while `run` runs, so that their own menus wait for it. */
async function whileMoving<T>(ids: readonly string[], run: () => Promise<T>): Promise<T> {
  for (const id of ids) moving.add(id);
  try {
    return await run();
  } finally {
    for (const id of ids) moving.delete(id);
  }
}

/**
 * Moves the songs of `songs` that are only on this device to the Account, with what moves
 * together with them, when it has room for all of them; with no room, none moves and the person
 * is told the two numbers.
 */
export async function moveToAccount(songs: readonly TickedSong[]): Promise<boolean> {
  const local = songs.filter((song) => !syncStore.state.songs.has(song.id));
  if (local.length === 0) return false;
  if (!(await pickAllFirst(local))) return false;
  const signedIn = signedInEngine();
  if (signedIn === null) return false;
  const ids = local.map((song) => song.id);
  try {
    return await whileMoving(ids, async () => {
      const { sayMovedSongs } = await import('$lib/music/moveSongs.svelte');
      const outcome = await signedIn.engine.moveToAccount(ids, { account: signedIn.account });
      sayMovedSongs(outcome, 'account');
      if (outcome.kind === 'moved')
        emit('selection.action', { detail: 'account', value: movedCount(outcome) });
      return outcome.kind === 'moved';
    });
  } catch (error) {
    console.error('music: moving the selected songs failed', error);
    logger.error(t('toast:songs_not_moved'), t('places:move_failed'));
    return false;
  }
}

/**
 * Keeps the songs of `songs` that are in the Account only on this device, once the person said
 * so, in one question for all of them and what moves with them. The answer holds only for the
 * Account and the songs as they were when the person was asked: the engine checks both.
 */
export async function keepOnDevice(songs: readonly TickedSong[]): Promise<boolean> {
  const synced = songs.filter((song) => syncStore.state.songs.has(song.id));
  if (synced.length === 0) return false;
  if (!(await pickAllFirst(synced))) return false;
  const signedIn = signedInEngine();
  if (signedIn === null) return false;
  const { engine } = signedIn;
  const ids = synced.map((song) => song.id);
  try {
    return await whileMoving(ids, async () => {
      const { sayMovedSongs } = await import('$lib/music/moveSongs.svelte');
      const ask = await engine.askToDevice(ids);
      if (ask.kind !== 'ask') {
        sayMovedSongs(ask, 'device');
        return false;
      }
      // A song shared by its link stops being shared as it leaves the Account (decision 0047).
      const keep = await asyncConfirm(
        withLinkWarning(
          t('places:keep_many_on_device_question', { number: format(ask.songs.length) }),
          ask.songs
        ),
        true,
        { safe: true }
      );
      // Sync stopped or started again while the person was asked: the answer was for another.
      if (keep !== true || !music.on || syncStore.engine !== engine) return false;
      const outcome = await engine.moveToDevice(ids, ask.question);
      sayMovedSongs(outcome, 'device');
      if (outcome.kind === 'moved')
        emit('selection.action', { detail: 'device', value: movedCount(outcome) });
      return outcome.kind === 'moved';
    });
  } catch (error) {
    console.error('music: moving the selected songs failed', error);
    logger.error(t('toast:songs_not_moved'), t('places:move_failed'));
    return false;
  }
}

/**
 * Downloads `songs` in one sheet file, each as the download of one song makes it (with a chart's
 * audio song): named after the song when there is one, and after the App and the day otherwise.
 */
export async function downloadSongs(songs: readonly TickedSong[]): Promise<boolean> {
  if (songs.length === 0) return false;
  try {
    const files: SerializedSong[] = [];
    let droppedNotes = 0;
    for (const song of songs) {
      const serialized = await songService.getSongById(song.id);
      if (serialized === null) {
        logger.error(t('logs:could_not_find_song'));
        return false;
      }
      if (serialized.type === 'vsrg') {
        files.push(serialized);
        continue;
      }
      const download = serializeForDownload(songService.parseSong(serialized));
      files.push(download.file);
      droppedNotes += download.droppedNotes;
    }
    const extension = `${APP_NAME.toLowerCase()}sheet`;
    const date = new Date().toISOString().split('T')[0];
    const name =
      songs.length === 1
        ? `${songs[0].name}.${extension}`
        : `${APP_NAME}_Songs_${date}.${extension}`;
    await fileService.downloadSong(files, name);
    logger.success(t('menu:songs_downloaded', { number: format(songs.length) }));
    emit('selection.action', { detail: 'download', value: songs.length });
    if (droppedNotes > 0)
      logger.warn(
        t('toast:notes_left_out'),
        t('logs:old_format_export_dropped_notes', { count: droppedNotes })
      );
    return true;
  } catch (error) {
    console.error(error);
    // One of them damaged (its notes gone): said, with where to restore it, in place of the
    // generic error.
    if (!sayIfDamaged(error)) logger.error(t('logs:error_downloading_songs'));
    return false;
  }
}

/** Deletes `songs` once the person said so, in one question naming how many. */
export async function deleteSongs(songs: readonly TickedSong[]): Promise<boolean> {
  if (songs.length === 0) return false;
  if (!(await pickAllFirst(songs))) return false;
  const removed = await songsStore.removeManyAsked(
    songs,
    async () =>
      (await asyncConfirm(
        withLinkWarning(
          t('confirm:delete_songs', { count: songs.length, number: format(songs.length) }),
          songs.map((song) => song.id)
        )
      )) === true
  );
  if (removed === null) return false;
  if (removed > 0) logger.success(t('menu:songs_deleted', { number: format(removed) }));
  emit('selection.action', { detail: 'delete', value: removed });
  return true;
}
