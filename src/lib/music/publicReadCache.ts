/**
 * The public reads a Song Library page makes as it opens (a song, an author's page, a list of the
 * library), kept in memory for PUBLIC_READ_KEEP_MS, so that a page opened again within it, by Back or
 * a link, asks the music service's Worker nothing; reads asked together, as two parts of a page do,
 * go as one. Public reads carry no credentials, so what is kept is the same for whoever is signed
 * in. What the service answers is already up to about a minute old at the edge: a page shows what
 * it shows at most this much later. The person's own changes show at once in the tab that made
 * them: every change of theirs that the public reads show (publishing, taking down, a Review, the
 * profile, a synced song deleted or restored) forgets everything kept there; publishing and taking
 * down forget it in the other tabs too (./library/publishedChanges.svelte.ts), while a Review or
 * the profile reaches them within PUBLIC_READ_KEEP_MS. A file read refused as of a version no
 * longer there forgets everything kept, and so does a page after the first refused because the
 * order moved on under its cursor. Nothing says the edge forgets its answers on such a change, so
 * for PUBLIC_EDGE_MS after everything was forgotten nothing read is kept once it is answered: an
 * answer the edge kept from before the change is not held for PUBLIC_READ_KEEP_MS more.
 *
 * Kept: only answers, never a refusal or no answer; only first pages, never one asked for with a
 * cursor, which goes on from a first page read at its own time. Each taker gets its own copy. Never
 * kept: files, versions (what asks for them wants them as they are now) and Share Links, which end
 * at once (decision 0047).
 */
import type { MusicAppService } from './service';

/** How long a public read is kept. */
export const PUBLIC_READ_KEEP_MS = 2 * 60_000;

/** About how long the edge keeps a public answer, which may be from before a change made since. */
export const PUBLIC_EDGE_MS = 60_000;

/** The most reads kept at once; the oldest goes first. */
const KEPT_MOST = 100;

interface Kept {
  readonly at: number;
  readonly answer: Promise<{ readonly ok: boolean }>;
}

export interface PublicReadPlace {
  readonly now: () => number;
}

/** The reads kept by the last service opened with them, forgotten by forgetPublicReads. */
let latest: (() => void) | null = null;

/** Forgets every public read kept: what asks next wants the song as it is now (a newer version). */
export function forgetPublicReads(): void {
  latest?.();
}

/** `service`, with its public reads of pages kept (see above). */
export function withPublicReadCache(
  service: MusicAppService,
  place: PublicReadPlace = { now: () => Date.now() }
): MusicAppService {
  const kept = new Map<string, Kept>();
  /** Raised as everything kept is forgotten: a read asked before is not kept when it comes. */
  let generation = 0;
  /** Until when a read is not kept once answered, the edge's answer may be from before. */
  let keepFrom = 0;
  const forget = () => {
    generation += 1;
    kept.clear();
    keepFrom = place.now() + PUBLIC_EDGE_MS;
  };
  latest = forget;

  function read<I, R extends { readonly ok: boolean }>(
    procedure: string,
    ask: (input: I) => Promise<R>
  ): (input: I) => Promise<R> {
    return (input) => {
      // A cursor refused: the order moved on under it, and the first page it came from, which the
      // page reads again, is out of date.
      if (hasCursor(input))
        return ask(input).then((got) => {
          if (refusedAs(got, 'CURSOR_NOT_VALID')) forget();
          return got;
        });
      const key = `${procedure}:${JSON.stringify(input)}`;
      const now = place.now();
      const found = kept.get(key);
      if (found !== undefined && now - found.at >= 0 && now - found.at < PUBLIC_READ_KEEP_MS)
        return found.answer.then(copy) as Promise<R>;
      kept.delete(key);
      const asked = generation;
      // Still shared with a read asked with it while it is on its way.
      const keep = now >= keepFrom;
      const answer = ask(input);
      kept.set(key, { at: now, answer });
      while (kept.size > KEPT_MOST) {
        const oldest = kept.keys().next();
        if (oldest.done === true) break;
        kept.delete(oldest.value);
      }
      const drop = () => {
        if (kept.get(key)?.answer === answer) kept.delete(key);
      };
      answer.then((got) => {
        if (!got.ok || asked !== generation || !keep) drop();
      }, drop);
      return answer.then(copy);
    };
  }

  /** A change of the person's that the public reads show: everything kept is forgotten once it is made. */
  function change<A extends unknown[], R>(
    make: (...args: A) => Promise<R>
  ): (...args: A) => Promise<R> {
    return (...args) => make(...args).finally(forget);
  }

  return {
    ...service,
    library: {
      ...service.library,
      publish: change(service.library.publish),
      publishAgain: change(service.library.publishAgain),
      takeDown: change(service.library.takeDown),
    },
    reviews: {
      ...service.reviews,
      put: change(service.reviews.put),
      remove: change(service.reviews.remove),
    },
    profile: { ...service.profile, update: change(service.profile.update) },
    songs: {
      ...service.songs,
      delete: change(service.songs.delete),
      makeLocal: change(service.songs.makeLocal),
    },
    deletedSongs: { ...service.deletedSongs, restore: change(service.deletedSongs.restore) },
    public: {
      ...service.public,
      songs: {
        ...service.public.songs,
        list: read('songs.list', service.public.songs.list),
        get: read('songs.get', service.public.songs.get),
        // A version no longer there: what was kept of the song is out of date.
        file: async (input) => {
          const got = await service.public.songs.file(input);
          if (!got.ok && got.error.code === 'PUBLISHED_SONG_NOT_FOUND') forget();
          return got;
        },
      },
      authors: { ...service.public.authors, get: read('authors.get', service.public.authors.get) },
    },
  };
}

function refusedAs(answer: { readonly ok: boolean }, code: string): boolean {
  if (answer.ok || !('error' in answer)) return false;
  const { error } = answer as { readonly error: unknown };
  return typeof error === 'object' && error !== null && 'code' in error && error.code === code;
}

function hasCursor(input: unknown): boolean {
  return (
    typeof input === 'object' &&
    input !== null &&
    'cursor' in input &&
    (input as { cursor?: unknown }).cursor != null
  );
}

/** A taker's own copy of an answer, which no other taker's change reaches. */
function copy<T>(answer: T): T {
  return structuredClone(answer);
}
