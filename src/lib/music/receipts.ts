/**
 * The Notes Fingerprint of a song and the check of a Library Receipt (ADR 0027), which need the
 * song format package: its reader, its fingerprint and WebCrypto. The package is loaded on its own
 * the first time one of them is asked for, so that it stays out of every page's first load, the
 * editors' included.
 *
 * A receipt is checked against the keys of the music App Service the App talks to: a key that
 * another service signs with (beta's, in production) verifies nothing here. The stand-in signs
 * with a pair of its own, which exists only in a development build, and says so here while it is
 * the service (trustReceiptKey).
 */
import type { ReceiptCheck, ReceiptKey, SongFile } from '@specy/song-format';
import type { SerializedSong } from '$core/Songs/Song.svelte';
import type { LibraryReceipt } from '$core/Songs/songLibrary';
import { MUSIC_SERVICE_ORIGIN } from '$lib/sync/config';
import { inCurrentFormat } from '$lib/sync/serviceSong';

type Format = typeof import('@specy/song-format');
let format: Promise<Format> | null = null;
/** Whether the package is here. */
let formatHere = false;
/** False once a load of the package has taken FORMAT_WAIT_MS: set as the load begins. */
let formatLate: Promise<false> | null = null;

function loadFormat(): Promise<Format> {
  if (format !== null) return format;
  const loading = import('@specy/song-format');
  format = loading;
  loading.then(
    () => {
      formatHere = true;
    },
    () => {
      format = null;
      formatLate = null;
    }
  );
  return loading;
}

/** How long a save waits for the package, from when it was first asked for. */
export const FORMAT_WAIT_MS = 3000;

/**
 * Whether the package is here, or comes in time for a save, which reads a song's notes before it
 * writes (lastEditor.ts). On a connection that does not answer, its load neither ends nor fails, and
 * the save goes on without it; the load goes on too, for a later save, and none waits for it again.
 */
export function formatInTime(): Promise<boolean> {
  if (formatHere) return Promise.resolve(true);
  const loading = loadFormat();
  formatLate ??= new Promise((resolve) => setTimeout(() => resolve(false), FORMAT_WAIT_MS));
  return Promise.race([
    loading.then(
      () => true,
      () => false
    ),
    formatLate,
  ]);
}

/**
 * The song as the format reads it for its notes: in the current format, whatever format the
 * device keeps it in, as plain data, and with nothing but the song itself: none of the device's
 * ID or folder, and none of the fields that say where it came from or who edited it, which a
 * stored song of any age may hold in a shape the format refuses and which change no note.
 */
async function readForNotes(song: SerializedSong): Promise<SongFile | null> {
  const { readSong } = await loadFormat();
  const copy: SerializedSong = { ...inCurrentFormat(song), id: null, folderId: null };
  delete copy.library;
  delete copy.editedBy;
  delete copy.createdAt;
  delete copy.updatedAt;
  const read = readSong(JSON.parse(JSON.stringify(copy)));
  return read.ok ? read.song : null;
}

/** The Notes Fingerprint of a song: null for what the format does not read as a song. */
export async function notesFingerprintOf(song: SerializedSong): Promise<string | null> {
  try {
    const read = await readForNotes(song);
    if (read === null) return null;
    return await (await loadFormat()).notesFingerprint(read);
  } catch (error) {
    console.warn('receipts: the notes were not fingerprinted', error);
    return null;
  }
}

/** The keys trusted beside the package's own: the stand-in's, while it is the service. */
const extraKeys: ReceiptKey[] = [];

/** Trusts one more key, for as long as the page lives: only the stand-in calls it, with its own. */
export function trustReceiptKey(key: ReceiptKey): void {
  const at = extraKeys.findIndex((known) => known.id === key.id);
  if (at === -1) extraKeys.push(key);
  else extraKeys[at] = key;
}

/** The keys a receipt is checked against: those of the music App Service the App talks to. */
export async function trustedReceiptKeys(): Promise<readonly ReceiptKey[]> {
  const { LIBRARY_RECEIPT_KEYS } = await loadFormat();
  return [
    ...LIBRARY_RECEIPT_KEYS.filter(
      (key) => MUSIC_SERVICE_ORIGIN !== '' && key.origin === MUSIC_SERVICE_ORIGIN
    ),
    ...extraKeys,
  ];
}

/**
 * What a receipt is to the song that holds it (the package's checkLibraryReceipt): null when the
 * song cannot be read, or the check could not be made.
 */
export async function checkReceipt(
  receipt: LibraryReceipt,
  song: SerializedSong
): Promise<ReceiptCheck | null> {
  try {
    const read = await readForNotes(song);
    if (read === null) return null;
    const { checkLibraryReceipt } = await loadFormat();
    return await checkLibraryReceipt(receipt, read, await trustedReceiptKeys());
  } catch (error) {
    console.warn('receipts: the receipt was not checked', error);
    return null;
  }
}
