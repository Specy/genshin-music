import { createDebouncer } from '$core/utils/Utilities';
import { songService } from '$core/Services/SongService';
import {
  extractStorable,
  type SerializedSong,
  Song,
  type SongStorable,
} from '$core/Songs/Song.svelte';
import { syncHooks } from '$lib/sync/hooks';
import type { ChosenPlace } from '$lib/sync/engine';
import { sayNotKept } from '$lib/music/songPlaces.svelte';

class SongsStore {
  songs: SongStorable[] = $state([]);
  debouncer = createDebouncer(10);

  sync = async () => {
    //debounces syncing to prevent multiple syncs in a short period of time
    this.debouncer(async () => {
      const songs = await songService.getStorableSongs();
      this.songs.splice(0, this.songs.length, ...songs);
    });
  };
  _DANGEROUS_CLEAR_ALL_SONGS = async () => {
    await songService._clearAll();
    this.sync();
  };
  removeSong = async (id: string) => {
    await songService.removeSong(id);
    syncHooks.songRemoved(id);
    this.sync();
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
    await songService.renameSong(id, name);
    syncHooks.songSaved(id);
    this.sync();
  };
  updateSong = async (song: Song) => {
    /*TODO this method causes syncing frequently with the composer auto save, it might be useful
        to only fetch from db every few times, maybe with a parameter, as to reduce the amount of db calls for syncing.
        while also possible to store the song in the current memory, but could cause issues of the song being out of sync with the db
        */
    const serialized = song.serialize();
    await songService.updateSong(song.id!, serialized);
    if (song.id !== null) syncHooks.songSaved(song.id);
    const index = this.songs.findIndex((s) => s.id === song.id);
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
  addSongToFolder = async (song: SerializedSong, folderId: string | null) => {
    song.folderId = folderId;
    await songService.updateSong(song.id!, song);
    if (song.id !== null) syncHooks.songSaved(song.id);
    this.sync();
  };
  clearSongsInFolder = async (folderId: string) => {
    const storedSongs = this.songs.filter((song) => song.folderId === folderId);
    const songs = await songService.getManySerializedFromStorable(storedSongs);
    for (const song of songs) {
      if (song != null) {
        song.folderId = null;
        await songService.updateSong(song.id!, song);
        if (song.id !== null) syncHooks.songSaved(song.id);
      }
    }
    this.sync();
  };
}

export const songsStore = new SongsStore();
