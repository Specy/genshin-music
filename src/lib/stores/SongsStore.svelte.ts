import { createDebouncer } from '$core/utils/Utilities';
import { songService } from '$core/Services/SongService';
import {
  extractStorable,
  type SerializedSong,
  Song,
  type SongStorable,
} from '$core/Songs/Song.svelte';
import { syncHooks } from '$lib/sync/hooks';
import type { ChosenPlace, SongSeen } from '$lib/sync/engine';
import { sayNotKept, sayNotRemoved } from '$lib/music/songPlaces.svelte';

class SongsStore {
  songs: SongStorable[] = $state([]);
  /** True once the initial read of stored songs has finished in the browser. */
  loaded = $state(false);
  debouncer = createDebouncer(10);

  sync = async () => {
    //debounces syncing to prevent multiple syncs in a short period of time
    this.debouncer(async () => {
      const songs = await songService.getStorableSongs();
      this.songs.splice(0, this.songs.length, ...songs);
      this.loaded = true;
    });
  };
  _DANGEROUS_CLEAR_ALL_SONGS = async () => {
    // While sync runs, as one step with its writes of songs (syncHooks.clearing).
    await syncHooks.clearing(() => songService._clearAll());
    this.sync();
  };
  /**
   * Removes the song `id`, named `name`, once `ask` answers yes, and answers whether it did. While
   * sync runs, only if the song was not written since the person was asked, nor changed on another
   * device: otherwise it stays, and the person is told.
   */
  removeAsked = async (id: string, name: string, ask: () => Promise<boolean>) => {
    const seen = await syncHooks.seen(id);
    if (!(await ask())) return false;
    const removed = await syncHooks.removing(id, seen, () => songService.removeSong(id));
    if (removed === 'changed') sayNotRemoved(name);
    this.sync();
    return removed === 'removed';
  };
  /**
   * `place` is where a prompt asked the song to go (askSongName), said again when sync could not
   * keep it there; with none, sync's rule for no prompt applies.
   */
  addSong = async (song: Song, place?: ChosenPlace) => {
    const result = await songService.addSong(song.serialize());
    const added = syncHooks.songAdded(result, place);
    if (place !== undefined) sayNotKept(added);
    this.sync();
    return result;
  };
  renameSong = async (id: string, name: string) => {
    await syncHooks.written(id, () => songService.renameSong(id, name), 'details');
    this.sync();
  };
  updateSong = async (song: Song) => {
    /*TODO this method causes syncing frequently with the composer auto save, it might be useful
        to only fetch from db every few times, maybe with a parameter, as to reduce the amount of db calls for syncing.
        while also possible to store the song in the current memory, but could cause issues of the song being out of sync with the db
        */
    const serialized = song.serialize();
    const { id } = song;
    // What the song remembers of the Song Library stays as it is stored (updateEditedSong).
    if (id !== null)
      await syncHooks.written(id, () => songService.updateEditedSong(id, serialized), 'content');
    else await songService.updateSong(song.id!, serialized);
    this.showSaved(serialized);
  };
  /** The song `id` as it is now, for a change the person is about to be asked about. */
  seen = (id: string) => syncHooks.seen(id);
  /**
   * Writes `song` over the stored song of its ID only while that song is as it was `seen`
   * (this.seen): `written` false, writing nothing, when it was written since or changed on another
   * device; `seen`, the song as it is once written. With sync not running, or nothing seen, it is
   * updateSong.
   */
  replaceSong = async (song: Song, seen: SongSeen | null) => {
    const { id } = song;
    if (id === null) return { written: false, seen: null };
    const serialized = song.serialize();
    const done = await syncHooks.replacing(id, seen, () => songService.updateSong(id, serialized));
    if (done.written) this.showSaved(serialized);
    return done;
  };
  /** Shows a song just saved in its row, or reads every song again for one it has no row for. */
  showSaved = (serialized: SerializedSong) => {
    const index = this.songs.findIndex((s) => s.id === serialized.id);
    if (index !== -1) {
      this.songs[index] = extractStorable(serialized);
    } else {
      this.sync();
    }
  };
  getSongById = async (id: string | null) => {
    if (id === null) return null;
    return await songService.getSongById(id);
  };
  /**
   * Puts the song in the folder `folderId` (null: in none). Only its folder is written, on the song
   * as it is stored when it is written, so that a version written meanwhile is not written over.
   */
  addSongToFolder = async (song: SerializedSong, folderId: string | null) => {
    song.folderId = folderId;
    const { id } = song;
    if (id !== null)
      await syncHooks.written(id, () => songService.setSongFolder(id, folderId), 'details');
    this.sync();
  };
  /** Takes every song still in the folder `folderId` out of it, writing only their folder. */
  clearSongsInFolder = async (folderId: string) => {
    const storedSongs = this.songs.filter((song) => song.folderId === folderId);
    for (const { id } of storedSongs) {
      if (id === null) continue;
      await syncHooks.written(
        id,
        () => songService.setSongFolder(id, null, (now) => now.folderId === folderId),
        'details'
      );
    }
    this.sync();
  };
}

export const songsStore = new SongsStore();
