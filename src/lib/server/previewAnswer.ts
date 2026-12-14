/**
 * The answer to a fetch of a link preview's picture, at
 * /library/preview/<song|author|share>/<id>/<hash>.jpg (the music Apps' plan,
 * docs/superpowers/plans/2026-12-14-link-preview-images.md, "The endpoint, step by step"). What it
 * reads, keeps and draws with is handed to it (PreviewPlace), so that every answer can be tried
 * without a Worker: the route gives it Cloudflare's cache, the R2 bucket, the music service's reads
 * and the drawing (src/routes/[library=library]/preview/[kind]/[id]/[hash]/+server.ts).
 *
 * A picture is kept in two places. Cloudflare's cache keeps the answer under its address, hash
 * included, for a week, apart in each location: a fetch it answers reads nothing else. R2 keeps
 * one picture for each song, author or Share Link, with the hash of the card it shows, for every
 * location: a new version is written over the old one, so the bucket holds no picture of an old
 * title, and the picture of what is no longer there is deleted by the first fetch that learns it.
 *
 * Nothing is drawn for an address whose hash is not the card's now, so an address made up draws
 * nothing; and a picture that is not whole (a font did not come, a shared song's file was not read)
 * is answered and kept nowhere, so the next fetch draws it again.
 */
import {
  readProfileIdParam,
  readShareLinkIdParam,
  readSongIdParam,
} from '$lib/music/library/addresses';
import {
  cardHash,
  previewPath,
  readCardHash,
  readPreviewKind,
  type CardFacts,
  type PreviewCard,
  type PreviewKind,
} from '$lib/music/library/previewCard';
import type { DrawnPreview } from './previewImage';

/** How long Cloudflare's cache, and a platform that asks, keeps a picture: a week. */
export const PREVIEW_KEPT_SECONDS = 7 * 24 * 60 * 60;

/** What the music service said of the song, author or Share Link a picture is of. */
export type CardRead =
  | { readonly kind: 'found'; readonly card: PreviewCard }
  /** Not there, hidden, or ended: it has no picture. */
  | { readonly kind: 'not-found' }
  /** No answer for now: the service's limit for the caller, no service, or none that answered. */
  | { readonly kind: 'failed' };

/** A shared song's facts, and whether its file was read: a file read that is no song has none, and that is whole. */
export interface ShareFactsRead {
  readonly facts: CardFacts | null;
  readonly read: boolean;
}

/** A picture as R2 keeps it: its bytes, and the hash of the card it shows. */
export interface StoredPreview {
  readonly hash: string | null;
  readonly bytes: ArrayBuffer;
}

/** The bucket, by the key of one song, author or Share Link. */
export interface PreviewBucket {
  get(key: string): Promise<StoredPreview | null>;
  put(key: string, bytes: Uint8Array, hash: string): Promise<void>;
  delete(key: string): Promise<void>;
}

/** Cloudflare's cache of answers, by address. */
export interface PreviewKept {
  match(address: string): Promise<Response | undefined>;
  put(address: string, answer: Response): Promise<void>;
}

/** Everything an answer reads, keeps and draws with. */
export interface PreviewPlace {
  /** Null where there is none: the development server, and a Worker at its workers.dev address. */
  readonly kept: PreviewKept | null;
  /** Null where no bucket is bound: every picture is then drawn. */
  readonly bucket: PreviewBucket | null;
  readCard(kind: PreviewKind, id: string): Promise<CardRead>;
  readShareFacts(id: string, version: number): Promise<ShareFactsRead>;
  draw(card: PreviewCard, shareFacts: CardFacts | null): Promise<DrawnPreview>;
  /** The address of a picture from its path (previewPath), with the App's base path. */
  addressOf(path: string): string;
  /** The picture a link shows when its own could not be made: the Song Library's. */
  readonly fallback: string;
  /** Work that goes on after the answer: a write to R2, to the cache. Its failure is nobody's to wait for. */
  later(work: Promise<unknown>): void;
  /** One line for each fetch that the cache did not answer. */
  log(line: Readonly<Record<string, unknown>>): void;
}

function notFound(): Response {
  return new Response('Not Found', { status: 404, headers: { 'cache-control': 'no-store' } });
}

/** A redirect nothing keeps: where it leads may change by the next fetch. */
function redirectTo(address: string): Response {
  return new Response(null, {
    status: 302,
    headers: { location: address, 'cache-control': 'no-store' },
  });
}

function picture(bytes: ArrayBuffer | Uint8Array, kept: boolean): Response {
  return new Response(bytes as BodyInit, {
    headers: {
      'content-type': 'image/jpeg',
      'cache-control': kept ? `public, max-age=${PREVIEW_KEPT_SECONDS}` : 'no-store',
    },
  });
}

/** The ID an address names, in the form its kind's IDs have, or null. */
function readId(kind: PreviewKind, value: string | undefined): string | null {
  switch (kind) {
    case 'song':
      return readSongIdParam(value);
    case 'author':
      return readProfileIdParam(value);
    case 'share':
      return readShareLinkIdParam(value);
  }
}

/** A failure of something an answer can do without, said and passed over. */
async function attempt<T>(what: string, work: () => Promise<T>, otherwise: T): Promise<T> {
  try {
    return await work();
  } catch (error) {
    console.warn(`preview: ${what}`, error);
    return otherwise;
  }
}

/**
 * The answer to a fetch of the picture `params` name, asked at `address` (no query). 404 for what
 * has no picture, a redirect to the address of the card as it is now for any other hash, a redirect
 * to the fallback when the picture could not be made, and else the picture.
 */
export async function answerPreview(
  params: { readonly kind?: string; readonly id?: string; readonly hash?: string },
  address: string,
  place: PreviewPlace
): Promise<Response> {
  const kind = readPreviewKind(params.kind);
  const id = kind === null ? null : readId(kind, params.id);
  const hash = readCardHash(params.hash);
  if (kind === null || id === null || hash === null) return notFound();

  const kept = await attempt(
    'the cache was not read',
    async () => place.kept?.match(address),
    undefined
  );
  if (kept !== undefined) return kept;

  const key = `${kind}/${id}.jpg`;
  const { bucket } = place;
  const read = await place.readCard(kind, id);
  if (read.kind === 'not-found') {
    if (bucket !== null)
      place.later(attempt('a picture was not deleted', () => bucket.delete(key), undefined));
    place.log({ kind, id, answer: 'not-found' });
    return notFound();
  }
  if (read.kind === 'failed') {
    place.log({ kind, id, answer: 'fallback', why: 'the service gave no answer' });
    return redirectTo(place.fallback);
  }

  const { card } = read;
  const current = cardHash(card);
  if (hash !== current) return redirectTo(place.addressOf(previewPath(card, id)));

  /** Answers the picture, and hands a copy to the cache when it is one to keep. */
  const answer = (bytes: ArrayBuffer | Uint8Array, keep: boolean): Response => {
    const response = picture(bytes, keep);
    if (keep && place.kept !== null) {
      const { kept: cache } = place;
      const copy = response.clone();
      place.later(attempt('the cache was not written', () => cache.put(address, copy), undefined));
    }
    return response;
  };

  const stored =
    bucket === null ? null : await attempt('the bucket was not read', () => bucket.get(key), null);
  if (stored !== null && stored.hash === current) {
    place.log({ kind, id, answer: 'stored', bytes: stored.bytes.byteLength });
    return answer(stored.bytes, true);
  }

  try {
    const share = card.kind === 'share' ? await place.readShareFacts(id, card.version) : null;
    const drawn = await place.draw(card, share?.facts ?? null);
    const whole = drawn.whole && (share === null || share.read);
    if (whole && bucket !== null)
      place.later(
        attempt('a picture was not stored', () => bucket.put(key, drawn.bytes, current), undefined)
      );
    place.log({ kind, id, answer: 'drawn', whole, bytes: drawn.bytes.length });
    return answer(drawn.bytes, whole);
  } catch (error) {
    console.error('preview: the picture was not drawn', error);
    place.log({ kind, id, answer: 'fallback', why: 'the picture was not drawn' });
    return redirectTo(place.fallback);
  }
}
