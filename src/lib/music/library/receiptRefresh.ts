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
 *   Library has stopped showing does not stay in a file for good.
 *
 * A receipt that comes back goes only where the song asked for it, and is written when it says
 * something else than the one there, or when it ends the reason it was asked for. One that says
 * the same and would be asked for again all the same (this build still does not trust its key, or
 * this device's clock runs ahead) is left unwritten: writing it would change the song, and send it
 * to the person's other devices, at every listing, for nothing. What was asked and is still wanted
 * after an answer is not asked for again for a while (RECEIPT_ASKED_AGAIN_MS).
 *
 * This runs behind a listing, so it never asks the person anything: a song changed on another
 * device, which waits for them to pick a version, is left as it is until they have.
 */
import { songService } from '$core/Services/SongService';
import {
  libraryWithReceipt,
  libraryWithoutGone,
  readLibraryReceipt,
  readSongLibrary,
  receiptSaysSame,
  sameSongLibrary,
  type LibraryReceipt,
  type PublishedSongSource,
  type ReceiptPlace,
  type SongLibrary,
} from '$core/Songs/songLibrary';
import { syncHooks } from '$lib/sync/hooks';
import { songsStore } from '$stores/SongsStore.svelte';
import { RECEIPTS_MAX } from '../contract';
import { trustedReceiptKeys } from '../receipts';
import type { MusicAppService } from '../service';
import { readPublishedSongs } from './publish.svelte';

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

/** A receipt to ask for: of which version of which Published Song, and where the song keeps it. */
export type ReceiptAsk = PublishedSongSource & { readonly place: ReceiptPlace };

/**
 * The receipts to ask for, for a song that remembers `library`: of the Published Songs `shown`
 * says the library shows now, by their versions.
 */
export function receiptsToAsk(
  library: SongLibrary | undefined,
  shown: ReadonlyMap<string, number>,
  trusted: ReadonlySet<string>,
  now: number
): ReceiptAsk[] {
  const asks: ReceiptAsk[] = [];
  const from = library?.downloadedFrom;
  if (from !== undefined && shown.has(from.id))
    asks.push({ id: from.id, version: from.version, place: 'taken' });
  const receipt = library?.receipt;
  if (receipt !== undefined && shown.has(receipt.song.id) && receiptIsOld(receipt, trusted, now))
    asks.push({ id: receipt.song.id, version: receipt.song.version, place: 'taken' });
  const as = library?.publishedAs;
  const current = as === undefined ? undefined : shown.get(as.id);
  if (as !== undefined && current !== undefined) {
    if (as.receipt === undefined) asks.push({ id: as.id, version: current, place: 'own' });
    else if (receiptIsOld(as.receipt, trusted, now))
      asks.push({ id: as.id, version: as.receipt.song.version, place: 'own' });
  }
  return asks;
}

/**
 * How long a version asked about is not asked about again, on this page, when the answer left it
 * still wanted: the library keeps nothing of that version, or what it answered was not worth
 * writing (worthWriting). Without this, each listing would ask again.
 */
export const RECEIPT_ASKED_AGAIN_MS = 60 * 60 * 1000;

const pairOf = (source: PublishedSongSource) => `${source.id}:${source.version}`;

/** When each version was last asked about and left still wanted, by this device's clock. */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- what was asked, never shown
const askedInVain = new Map<string, number>();

/** Forgets what was asked in vain: a page that opens again does, and a test between two cases. */
export function forgetReceiptAsks(): void {
  askedInVain.clear();
}

function askedLately(ask: PublishedSongSource, now: number): boolean {
  const at = askedInVain.get(pairOf(ask));
  return at !== undefined && now - at >= 0 && now - at < RECEIPT_ASKED_AGAIN_MS;
}

/** The receipt a song holds where `ask` would put one, when it is of that version. */
function heldFor(library: SongLibrary | undefined, ask: ReceiptAsk): LibraryReceipt | undefined {
  const held = ask.place === 'taken' ? library?.receipt : library?.publishedAs?.receipt;
  return held !== undefined && held.song.id === ask.id && held.song.version === ask.version
    ? held
    : undefined;
}

/**
 * Whether `fetched` is to be written where the song holds `held`: always when it says something
 * else, or there is none. One that says the same is written only when that ends the reason it was
 * asked for: the one held was kept its whole time and this one was not, or this build trusts this
 * one's key and not the other's.
 */
export function worthWriting(
  held: LibraryReceipt | undefined,
  fetched: LibraryReceipt,
  trusted: ReadonlySet<string>,
  now: number
): boolean {
  if (held === undefined || !receiptSaysSame(held, fetched)) return true;
  const keptLong = (receipt: LibraryReceipt) => now - receipt.signedAt > RECEIPT_KEPT_MS;
  return (
    (keptLong(held) && !keptLong(fetched)) || (!trusted.has(held.key) && trusted.has(fetched.key))
  );
}

/**
 * Asks the service for receipts, in as few calls as the Contract allows: those that came, well
 * formed, by version, and the versions it answered about, with a receipt or with none.
 */
async function fetchReceipts(
  service: MusicAppService,
  asks: readonly PublishedSongSource[]
): Promise<{ receipts: Map<string, LibraryReceipt>; answered: Set<string> }> {
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- this one read's, never shown
  const unique = new Map(asks.map((ask) => [pairOf(ask), { id: ask.id, version: ask.version }]));
  const pairs = [...unique.values()];
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- this one read's, never shown
  const receipts = new Map<string, LibraryReceipt>();
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- this one read's, never shown
  const answered = new Set<string>();
  for (let start = 0; start < pairs.length; start += RECEIPTS_MAX) {
    const part = pairs.slice(start, start + RECEIPTS_MAX);
    try {
      const answer = await service.public.songs.receipts({ songs: part });
      if (!answer.ok) continue;
      for (const pair of part) answered.add(pairOf(pair));
      for (const receipt of answer.value.receipts) {
        const read = readLibraryReceipt(receipt);
        // Only what was asked for: an answer names the version each receipt is of.
        if (read !== undefined && unique.has(pairOf(read.song)))
          receipts.set(pairOf(read.song), read);
      }
    } catch (error) {
      console.warn('library: the receipts were not read', error);
    }
  }
  return { receipts, answered };
}

/**
 * Writes what the person's song `id` remembers as `change` makes it, as a publishing does
 * (rememberOf), and asks the person nothing: false, writing nothing, for a song changed on another
 * device, which is written once they have picked one of its versions.
 */
async function remember(
  id: string,
  change: (library: SongLibrary | undefined) => SongLibrary | undefined
): Promise<boolean> {
  return syncHooks.remembering(id, () => songService.setSongLibrary(id, change));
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
    wanted.has(song.id) ? [{ id: song.id, library: readSongLibrary(song.library) }] : []
  );
  const isShown = (id: string) => !answered.has(id) || shown.has(id);
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- this one read's, never shown
  const known = new Map([...shown].filter(([id]) => answered.has(id)));
  const trusted = new Set((await trustedReceiptKeys()).map((key) => key.id));
  let wrote = false;
  try {
    const asking: { readonly id: string; readonly asks: readonly ReceiptAsk[] }[] = [];
    for (const song of songs) {
      const left = libraryWithoutGone(song.library, isShown);
      const taken =
        sameSongLibrary(left, song.library) ||
        (await remember(song.id, (library) => libraryWithoutGone(library, isShown)));
      if (!sameSongLibrary(left, song.library) && taken) wrote = true;
      // A song that could not be written keeps a receipt that no longer counts: nothing is asked
      // for it until it can be.
      if (!taken) continue;
      const asks = receiptsToAsk(left, known, trusted, now).filter((ask) => !askedLately(ask, now));
      if (asks.length > 0) asking.push({ id: song.id, asks });
    }
    if (asking.length === 0) return;
    const fetched = await fetchReceipts(
      service,
      asking.flatMap((song) => song.asks)
    );
    for (const song of asking) {
      // Each receipt goes where this song asked for it, and nowhere else.
      const withReceipts = (library: SongLibrary | undefined) =>
        song.asks.reduce((held, ask) => {
          const receipt = fetched.receipts.get(pairOf(ask));
          if (receipt === undefined) return held;
          if (!worthWriting(heldFor(held, ask), receipt, trusted, now)) return held;
          return libraryWithReceipt(held, receipt, ask.place);
        }, library);
      // The song's light part, as the listing above: what it remembers is there, so its notes
      // are not read, and a damaged song (its notes gone) is brought up to date as any other.
      const stored = await songService.getSongInfo(song.id);
      if (stored === null) continue;
      const library = readSongLibrary(stored.song.library);
      const next = withReceipts(library);
      const written = !sameSongLibrary(next, library) && (await remember(song.id, withReceipts));
      if (written) wrote = true;
      // Still wanted after an answer: not asked for again for a while.
      for (const ask of receiptsToAsk(written ? next : library, known, trusted, now))
        if (fetched.answered.has(pairOf(ask))) askedInVain.set(pairOf(ask), now);
    }
  } finally {
    if (wrote) {
      songsStore.sync();
      void readPublishedSongs();
    }
  }
}
