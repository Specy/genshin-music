/**
 * What an editor's save does, with the switch on, for a song that is no longer stored and that the
 * editor holds with no version from sync (./editorSession.svelte.ts): taken off this device at a
 * sign-out, or every song deleted, before sync could follow the editor. The save is kept as a new
 * song only on this device, and the person is told, never dropped. Loaded with the editors, as every
 * save of a stored song made while nobody is signed in asks it whether the song is still there.
 */
import type { SerializedSong } from '$core/Songs/Song.svelte';
import { serializedCopy } from '$core/Songs/songLibrary';
import { songService } from '$core/Services/SongService';
import { songsStore } from '$stores/SongsStore.svelte';
import { logger } from '$stores/LoggerStore.svelte';
import { syncHooks } from '$lib/sync/hooks';
import { t } from '$i18n/binding.svelte';
import type { EditedSong } from './editorSession.svelte';

/**
 * Keeps `serialized`, the editor's `song` as it was when it was saved, as a new song while the
 * stored song of its ID is gone, and answers that song's ID; null, keeping nothing, while it is
 * stored. The editor's song takes the new ID, and forgets what it was published as, as a copy does.
 */
export async function keptIfGone(
  song: EditedSong,
  serialized: SerializedSong
): Promise<string | null> {
  const { id } = song;
  if (id === null || (await songService.getSongById(id)) !== null) return null;
  const kept = serializedCopy({ ...serialized, id: null });
  const added = await songService.addSong(kept);
  // A song that arrives with no question: sync's rule for one puts it where it goes.
  void syncHooks.songAdded(added);
  songsStore.sync();
  song.id = added;
  song.library = kept.library;
  logger.warn(t('toast:song_gone'), t('places:edit_gone', { song_name: serialized.name }));
  return added;
}
