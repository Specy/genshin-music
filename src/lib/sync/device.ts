/**
 * The songs and folders on this device, as the sync engine reads and writes them: an interface,
 * so that the engine runs against the app's database (./browserDevice.ts) or, in the tests, a
 * device held in memory.
 */
import type { SerializedSong } from '$core/Songs/Song.svelte';
import type { SerializedFolder } from '$core/Folder';
import {
  isNoteField,
  NOTE_FIELDS,
  type LightSong,
  type WholeSong,
} from '$core/Services/Database/songRecords';
import type { FolderSortOrder } from './service';

export interface DeviceFolder {
  readonly id: string;
  readonly name: string;
  readonly sortOrder: FolderSortOrder;
}

/**
 * Marks a DamagedSong. Symbol.for, not Symbol: a test may load the App's modules anew
 * (test/appDevice.ts), and a device made by one load is read by an engine of another.
 */
const DAMAGED: unique symbol = Symbol.for('specy.sync.damagedSong');

/**
 * What the device answers for a DAMAGED song: one whose details are stored and whose notes are not
 * (the storage's SongDamaged, Services/Database/songStorage.ts). It is on the device, so it is never
 * read as a song that is not there; and it cannot be read whole, so nothing is sent from it.
 */
export interface DamagedSong {
  readonly [DAMAGED]: true;
  /** The song's details as the device holds them: its name, folder and the rest without notes. */
  readonly light: LightSong;
  /** The storage's own error, for an editor that opens the song to say it is damaged. */
  readonly error: Error;
}

/** Marks a SkippedSong, with Symbol.for as DAMAGED is. */
const SKIPPED: unique symbol = Symbol.for('specy.sync.skippedSong');

/**
 * What the device answers for a song it does not hold YET: the update of the App's storage skipped
 * it (a record that failed to move), and it waits in the copy of the songs from before the update
 * until the person restores it (Services/Database/legacyCopy.ts restoreSkipped), under its own id
 * when that is free. It is "not here yet", never "gone": sync sends nothing from it, and writes
 * nothing over it while something of it waits to be sent.
 */
export interface SkippedSong {
  readonly [SKIPPED]: true;
  readonly id: string;
}

/** A song as the device answers it: whole, not there (null), damaged, or skipped by the update. */
export type DeviceSong = SerializedSong | DamagedSong | SkippedSong | null;

export function damagedSong(light: LightSong, error: Error): DamagedSong {
  return { [DAMAGED]: true, light, error };
}

export function skippedSong(id: string): SkippedSong {
  return { [SKIPPED]: true, id };
}

export function isDamaged(song: DeviceSong): song is DamagedSong {
  return song !== null && DAMAGED in song;
}

export function isSkipped(song: DeviceSong): song is SkippedSong {
  return song !== null && SKIPPED in song;
}

export interface DeviceLibrary {
  /**
   * The song whole, null when the device has no such song, a DamagedSong when its notes are gone
   * (never a rejection for that), or a SkippedSong when the device holds none under this ID but
   * the update of its storage skipped one that carries it.
   */
  song(id: string): Promise<DeviceSong>;
  /** Every song on the device without its notes, in the order they were added. */
  infos(): Promise<LightSong[]>;
  /** Writes a song under its own ID, whole, replacing what the device held under it. */
  writeSong(song: WholeSong): Promise<void>;
  /** Adds a copy of a song as a new song, under a new ID, which it answers. */
  copySong(song: WholeSong): Promise<string>;
  /**
   * Changes the song's light fields and leaves its notes as they are (SongStorage.patch): `change`
   * is synchronous, keeps the ID, writes no notes, and answers undefined to leave the song as it
   * is. False when the device has no such song.
   */
  patchSong(id: string, change: (song: LightSong) => LightSong | undefined): Promise<boolean>;
  removeSong(id: string): Promise<void>;
  folders(): Promise<SerializedFolder[]>;
  writeFolder(folder: DeviceFolder): Promise<void>;
  /** Removes a folder and takes its songs out of it, as the app does when a person removes one. */
  removeFolder(id: string): Promise<void>;
  /** Tells what shows the songs and folders that sync changed them. */
  refreshed(): void;
}

export type InMemoryDevice = DeviceLibrary & {
  readonly songsById: Map<string, SerializedSong>;
  readonly foldersById: Map<string, SerializedFolder>;
  /** Every whole song, for a test to look at: the engine reads them one by one (song). */
  songs(): Promise<SerializedSong[]>;
  /**
   * Makes the song `id` a damaged one, as the App's storage holds it when its notes record is gone:
   * its details stay, `song` answers a DamagedSong, and only a write of the whole song (writeSong)
   * or its removal ends it. For the tests.
   */
  damage(id: string): void;
  /** The songs made damaged and not written whole since. */
  readonly damaged: ReadonlySet<string>;
  /**
   * Makes the song `id` one the update skipped, as the App's storage holds it then: gone from the
   * device, `song` answers a SkippedSong, and `restoreSkipped` puts it back as it was. For the tests.
   */
  skip(id: string): void;
  /** Puts back a song `skip` took, as a restore does when its ID is free; false when it was not skipped. */
  restoreSkipped(id: string): boolean;
  /** The songs skipped and not restored or removed since. */
  readonly skipped: ReadonlyMap<string, SerializedSong>;
};

// The in-memory device refuses what the App's storage refuses (Services/Database/dexieStorage.ts),
// so that a test fails where the engine would write a light song back, or patch notes, on a real
// device.
function refuseLight(song: object, method: string) {
  if ('_light' in song)
    throw new TypeError(
      `${method}: a light song has no notes; change its light fields with patchSong`
    );
}

function isThenable(value: unknown): boolean {
  return (
    (typeof value === 'object' || typeof value === 'function') &&
    value !== null &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}

function lightOf(song: SerializedSong, id: string): LightSong {
  const light = Object.fromEntries(
    Object.entries(structuredClone(song)).filter(([key]) => !isNoteField(key))
  );
  return { ...light, id, _light: true } as LightSong;
}

/** A device held in memory, for the tests. */
export function inMemoryDevice(): InMemoryDevice {
  const songsById = new Map<string, SerializedSong>();
  const foldersById = new Map<string, SerializedFolder>();
  const damaged = new Set<string>();
  const skipped = new Map<string, SerializedSong>();
  let made = 0;
  return {
    songsById,
    foldersById,
    damaged,
    skipped,
    song: async (id) => {
      const song = songsById.get(id);
      if (song === undefined) return skipped.has(id) ? skippedSong(id) : null;
      if (damaged.has(id)) {
        const error = new Error(`The song ${id} has no notes stored`);
        error.name = 'SongDamaged';
        return damagedSong(lightOf(song, id), error);
      }
      return structuredClone(song);
    },
    infos: async () => [...songsById].map(([id, song]) => lightOf(song, id)),
    songs: async () =>
      [...songsById].filter(([id]) => !damaged.has(id)).map(([, song]) => structuredClone(song)),
    damage(id) {
      const song = songsById.get(id);
      if (song === undefined) throw new Error(`damage: no song ${id}`);
      for (const field of NOTE_FIELDS) delete (song as unknown as Record<string, unknown>)[field];
      damaged.add(id);
    },
    skip(id) {
      const song = songsById.get(id);
      if (song === undefined) throw new Error(`skip: no song ${id}`);
      skipped.set(id, song);
      songsById.delete(id);
      damaged.delete(id);
    },
    restoreSkipped(id) {
      const song = skipped.get(id);
      if (song === undefined || songsById.has(id)) return false;
      skipped.delete(id);
      songsById.set(id, song);
      return true;
    },
    async writeSong(song) {
      if (song.id === null) return;
      refuseLight(song, 'writeSong');
      songsById.set(song.id, structuredClone(song));
      damaged.delete(song.id);
    },
    async patchSong(id, change) {
      const stored = id === '' ? undefined : songsById.get(id);
      if (stored === undefined) return false;
      const answer: unknown = change(lightOf(stored, id));
      if (answer === undefined) return true;
      if (isThenable(answer)) throw new TypeError('patchSong: change must answer synchronously');
      if (typeof answer !== 'object' || answer === null)
        throw new TypeError('patchSong: change must answer a song');
      const changed = answer as Record<string, unknown>;
      if (changed.id !== id) throw new TypeError("patchSong: change must not change the song's id");
      const noteField = NOTE_FIELDS.find((field) => field in changed);
      if (noteField !== undefined)
        throw new TypeError(`patchSong: change must not write the notes (${noteField})`);
      if ('_id' in changed)
        throw new TypeError("patchSong: change must not write the record's key");
      const { _light, ...next } = changed;
      const notes = Object.entries(stored).filter(([key]) => isNoteField(key));
      songsById.set(
        id,
        structuredClone({ ...next, ...Object.fromEntries(notes) }) as SerializedSong
      );
      return true;
    },
    async copySong(song) {
      refuseLight(song, 'copySong');
      made += 1;
      const id = `copy-${made}`;
      songsById.set(id, { ...structuredClone(song), id });
      return id;
    },
    // As the App's removal by sync (fromCopyToo): a skipped song of this ID goes from the copy too.
    async removeSong(id) {
      songsById.delete(id);
      damaged.delete(id);
      skipped.delete(id);
    },
    folders: async () => [...foldersById.values()].map((folder) => ({ ...folder })),
    async writeFolder(folder) {
      foldersById.set(folder.id, {
        type: 'folder',
        id: folder.id,
        name: folder.name,
        filterType: folder.sortOrder,
      });
    },
    async removeFolder(id) {
      foldersById.delete(id);
      for (const song of songsById.values()) if (song.folderId === id) song.folderId = null;
    },
    refreshed() {},
  };
}
