/**
 * The picture of a link preview, for a Published Song's page, an author's profile and a Share
 * Link's page: /library/preview/<song|author|share>/<id>/<hash>.jpg, which each page names in its
 * `og:image`. $lib/server/previewAnswer.ts decides the answer; this gives it the Worker's own
 * things: Cloudflare's cache, the R2 bucket (PREVIEWS, wrangler.jsonc), the music service's public
 * reads through its binding, as the pages read them, and the drawing.
 *
 * Under the library, which a build with no music service has none of (src/params/library.ts), and
 * apart from the pages' own `[[slug]]`, so that no title makes this address.
 */
import type { RequestHandler } from './$types';
import { game } from '$game';
import { DRAWN_PREVIEWS } from '$lib/env';
import { SHARE_IMAGES } from '$lib/seo';
import { appBase } from '$lib/utils/appPathname';
import { musicGameOf } from '$lib/music/accountView';
import { authorInput, musicPublicContract, pagesReader, readPublic } from '$lib/music/publicReads';
import { authorQueryOf, EMPTY_VIEW } from '$lib/music/library/view';
import { authorCard, shareCard, songCard } from '$lib/music/library/previewCard';
import {
  answerPreview,
  type CardRead,
  type PreviewBucket,
  type PreviewKept,
} from '$lib/server/previewAnswer';
import { drawPreview, type ReadStaticFile } from '$lib/server/previewImage';
import { factsOfSongFile } from '$lib/server/previewShareFacts';
import { afterAnswer, workerEnv } from '$lib/server/workerEnv';

export const prerender = false;

/** A read that gave no value, as an answer takes it. */
function without(kind: 'not-found' | 'limited' | 'unavailable' | 'off'): CardRead {
  return kind === 'not-found' ? { kind: 'not-found' } : { kind: 'failed' };
}

/** Cloudflare's cache, where the Worker has one: not on the development server, and without effect at a workers.dev address. */
function keptAnswers(): PreviewKept | null {
  const cache = (globalThis as { caches?: { default?: Cache } }).caches?.default;
  if (cache === undefined) return null;
  return {
    match: (address) => cache.match(new Request(address)),
    put: (address, answer) => cache.put(new Request(address), answer),
  };
}

/** The bucket, each picture under the App's own game: a song for the other game is drawn by either App, each with its name. */
function bucketOf(): PreviewBucket | null {
  const bucket = workerEnv()?.PREVIEWS;
  if (bucket === undefined) return null;
  const keyOf = (key: string) => `${game.id}/${key}`;
  return {
    async get(key) {
      const stored = await bucket.get(keyOf(key));
      if (stored === null) return null;
      return { hash: stored.customMetadata?.hash ?? null, bytes: await stored.arrayBuffer() };
    },
    async put(key, bytes, hash) {
      await bucket.put(keyOf(key), bytes, {
        customMetadata: { hash },
        httpMetadata: { contentType: 'image/jpeg' },
      });
    },
    delete: (key) => bucket.delete(keyOf(key)),
  };
}

export const GET: RequestHandler = ({ params, url, fetch }) => {
  // A build whose pages name no drawn picture (src/lib/env.ts) draws none.
  if (!DRAWN_PREVIEWS)
    return new Response('Not Found', { status: 404, headers: { 'cache-control': 'no-store' } });
  const reader = pagesReader(fetch);
  // The App's own files: through the Worker's binding to its assets, else (the development server,
  // whose files Vite serves) through SvelteKit's fetch.
  const readStatic: ReadStaticFile = async (address) => {
    const assets = workerEnv()?.ASSETS;
    if (assets !== undefined) {
      const answer = await assets.fetch(new Request(new URL(address, url.origin)));
      if (answer.ok) return answer.arrayBuffer();
    }
    const answer = await fetch(address);
    if (!answer.ok) throw new Error(`preview: ${address} was not read (${answer.status})`);
    return answer.arrayBuffer();
  };

  return answerPreview(params, `${url.origin}${url.pathname}`, {
    kept: keptAnswers(),
    bucket: bucketOf(),
    // Each read is the one its page makes, at the same address, so that the service's kept answer
    // serves both (src/lib/music/library/serverPages.ts).
    async readCard(kind, id) {
      switch (kind) {
        case 'song': {
          const read = await readPublic(reader.songs.get({ id }), musicPublicContract.songs.get);
          return read.kind === 'found'
            ? { kind: 'found', card: songCard(read.value) }
            : without(read.kind);
        }
        case 'author': {
          const read = await readPublic(
            reader.authors.get(authorInput(authorQueryOf(id, EMPTY_VIEW, musicGameOf(game.id)))),
            musicPublicContract.authors.get
          );
          return read.kind === 'found'
            ? { kind: 'found', card: authorCard(read.value) }
            : without(read.kind);
        }
        case 'share': {
          const read = await readPublic(reader.shares.get({ id }), musicPublicContract.shares.get);
          return read.kind === 'found'
            ? { kind: 'found', card: shareCard(read.value) }
            : without(read.kind);
        }
      }
    },
    // The song's file at the link's version, which needs no Reader Pass and counts toward no
    // Listening Limit. A version the song has moved on from is not there: the picture then shows no
    // facts and is kept nowhere, and the page's next render names the new version's address.
    async readShareFacts(id, version) {
      const read = await readPublic(
        reader.shares.file({ id, version }),
        musicPublicContract.shares.file
      );
      if (read.kind !== 'found') return { facts: null, read: false };
      try {
        const file = new Uint8Array(await read.value.file.arrayBuffer());
        return { facts: await factsOfSongFile(file), read: true };
      } catch (error) {
        console.warn('preview: the facts of a shared song were not worked out', error);
        return { facts: null, read: false };
      }
    },
    draw: (card, shareFacts) => drawPreview(card, readStatic, { shareFacts }),
    addressOf: (path) => `${appBase()}${path}`,
    fallback: SHARE_IMAGES.library,
    later: afterAnswer,
    log: (line) => console.log('preview picture', line),
  });
};
