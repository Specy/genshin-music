/**
 * Keeping the Library Receipts in the person's songs true to the Song Library (ADR 0027), where the
 * Songs panel already asks which version of each Published Song the library shows.
 *
 * A receipt counts only while its song is in the Song Library. So once an answer about a Published
 * Song came:
 * - **gone**: a receipt of a song the answer leaves out is taken out of the person's song, which
 *   keeps the song and version it names (libraryWithoutGone). The names and the signature are then
 *   no longer shown offline, and no file exported afterwards carries them. An answer that did not
 *   come changes nothing: only the Song Library can sign, so nothing is thrown away on a doubt.
 * - **to fetch**: a Download with no receipt whose song is shown; a song published with no receipt
 *   (one from before receipts, or one the service said was already the person's); a receipt signed
 *   with a key this build does not trust; a receipt handed out long ago, so that a name the Song
 *   Library has stopped showing does not stay in a file for good. Every receipt that comes back is
 *   written in place of what was there.
 *
 * The song is written as a publishing writes what it remembers (rememberOf): no change of its
 * content, and it reaches the person's other devices as any change does.
 */
import { songService } from '$core/Services/SongService';
import {
  libraryWithReceipt,
  libraryWithoutGone,
  readLibraryReceipt,
  readSongLibrary,
  sameSongLibrary,
  type LibraryReceipt,
  type PublishedSongSource,
  type SongLibrary,
} from '$core/Songs/songLibrary';
import { RECEIPTS_MAX } from '../contract';
import { trustedReceiptKeys } from '../receipts';
import type { MusicAppService } from '../service';
import { rememberOf } from './publish.svelte';

const DAY_MS = 24 * 60 * 60 * 1000;
/** How long a receipt is kept before another is asked for: a name may have changed since. */
export const RECEIPT_KEPT_MS = 30 * DAY_MS;
/**
 * How long a receipt signed with a key this build does not trust is kept before another is asked
 * for. Not at once: a build that does not know the service's key yet would ask at every listing.
 */
export const UNTRUSTED_RECEIPT_KEPT_MS = DAY_MS;

/** Whether another receipt is to be asked for in the place of this one. */
export function receiptIsOld(
  receipt: LibraryReceipt,
  trusted: ReadonlySet<string>,
  now: number
): boolean {
  const age = now - receipt.signedAt;
  return age > RECEIPT_KEPT_MS || (!trusted.has(receipt.key) && age > UNTRUSTED_RECEIPT_KEPT_MS);
}

/**
 * The receipts to ask for, for a song that remembers `library`: of the Published Songs `shown`
 * says the library shows now, by their versions.
 */
export function receiptsToAsk(
  library: SongLibrary | undefined,
  shown: ReadonlyMap<string, number>,
  trusted: ReadonlySet<string>,
  now: number
): PublishedSongSource[] {
  const asks: PublishedSongSource[] = [];
  const from = library?.downloadedFrom;
  if (from !== undefined && shown.has(from.id)) asks.push({ id: from.id, version: from.version });
  const receipt = library?.receipt;
  if (receipt !== undefined && shown.has(receipt.song.id) && receiptIsOld(receipt, trusted, now))
    asks.push({ id: receipt.song.id, version: receipt.song.version });
  const as = library?.publishedAs;
  const current = as === undefined ? undefined : shown.get(as.id);
  if (as !== undefined && current !== undefined) {
    if (as.receipt === undefined) asks.push({ id: as.id, version: current });
    else if (receiptIsOld(as.receipt, trusted, now))
      asks.push({ id: as.id, version: as.receipt.song.version });
  }
  return asks;
}

/** Asks the service for receipts, as few calls as the Contract allows: those that came, well formed. */
async function fetchReceipts(
  service: MusicAppService,
  asks: readonly PublishedSongSource[]
): Promise<LibraryReceipt[]> {
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- this one read's, never shown
  const unique = new Map(asks.map((ask) => [`${ask.id}:${ask.version}`, ask]));
  const pairs = [...unique.values()];
  const receipts: LibraryReceipt[] = [];
  for (let start = 0; start < pairs.length; start += RECEIPTS_MAX) {
    try {
      const answer = await service.public.songs.receipts({
        songs: pairs.slice(start, start + RECEIPTS_MAX),
      });
      if (!answer.ok) continue;
      for (const receipt of answer.value.receipts) {
        const read = readLibraryReceipt(receipt);
        if (read !== undefined) receipts.push(read);
      }
    } catch (error) {
      console.warn('library: the receipts were not read', error);
    }
  }
  return receipts;
}

/**
 * Brings the receipts of the person's songs `songIds` up to what the service answered about the
 * Published Songs `answered`: `shown` holds the version of each of those the library shows now, so
 * one that was answered and is not in it is gone. A Published Song that was not answered about is
 * left as it is.
 */
export async function refreshReceipts(
  service: MusicAppService,
  songIds: readonly string[],
  shown: ReadonlyMap<string, number>,
  answered: ReadonlySet<string>,
  now: number = Date.now()
): Promise<void> {
  const wanted = new Set(songIds);
  const songs = (await songService.getSongInfos()).flatMap(({ song }) =>
    wanted.has(song.id)
      ? [{ id: song.id, name: song.name, library: readSongLibrary(song.library) }]
      : []
  );
  const isShown = (id: string) => !answered.has(id) || shown.has(id);
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- this one read's, never shown
  const known = new Map([...shown].filter(([id]) => answered.has(id)));
  const trusted = new Set((await trustedReceiptKeys()).map((key) => key.id));

  const asks: PublishedSongSource[] = [];
  const asking: { readonly id: string; readonly name: string }[] = [];
  for (const song of songs) {
    const left = libraryWithoutGone(song.library, isShown);
    if (!sameSongLibrary(left, song.library))
      await rememberOf(song.id, song.name, (library) => libraryWithoutGone(library, isShown));
    const wants = receiptsToAsk(left, known, trusted, now);
    if (wants.length === 0) continue;
    asks.push(...wants);
    asking.push({ id: song.id, name: song.name });
  }
  if (asks.length === 0) return;
  const receipts = await fetchReceipts(service, asks);
  if (receipts.length === 0) return;
  const withReceipts = (library: SongLibrary | undefined) =>
    receipts.reduce((held, receipt) => libraryWithReceipt(held, receipt), library);
  for (const song of asking) {
    const stored = await songService.getSongById(song.id);
    if (stored === null) continue;
    const library = readSongLibrary(stored.library);
    if (sameSongLibrary(withReceipts(library), library)) continue;
    await rememberOf(song.id, song.name, withReceipts);
  }
}
