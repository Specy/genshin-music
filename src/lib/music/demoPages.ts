/**
 * The development server's stand-in for the music service's AppPages entrypoint
 * (specy-services, services/music/src/app-pages.ts), so that the Song Library's pages are rendered
 * on the server with the demo (`?music-demo`) as they are with a service: the same public reads, on
 * the same wire (../publicReads.ts), answered from the demo's stand-in seeded as the browser's is
 * (./demoService.ts, openServerDemo), so that a song has the same ID on both sides. As AppPages does,
 * it answers only the public reads, and 404 to a song's file. src/hooks.server.ts imports it behind
 * import.meta.env.DEV, which a production build drops.
 */
import {
  COMPLEXITY_LEVELS,
  GAMES,
  LENGTH_RANGES,
  LIBRARY_ORDERS,
  PUBLISHED_KINDS,
  SONG_CATEGORIES,
  type AuthorPageInput,
  type LibraryQuery,
  type LibrarySongInput,
} from './contract';
import { encodeRpc, isRecord, MUSIC_PUBLIC_PATH } from './publicReads';
import type { MusicAppService } from './service';
import { openServerDemo } from './demoService';

let opened: Promise<MusicAppService> | null = null;

function answer(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

const STATUS_OF: Readonly<Record<string, number>> = {
  PUBLISHED_SONG_NOT_FOUND: 404,
  AUTHOR_NOT_FOUND: 404,
  RATE_LIMITED: 429,
  CURSOR_NOT_VALID: 400,
  INPUT_REFUSED: 400,
};

/** A call's answer on the wire: its value, or its error with the status the service gives it. */
function fromAnswer(
  got:
    | { readonly ok: true; readonly value: unknown }
    | { readonly ok: false; readonly error: { readonly code: string } }
): Response {
  if (got.ok) return answer(200, encodeRpc(got.value));
  const status = STATUS_OF[got.error.code] ?? 503;
  return answer(status, {
    json: { defined: true, code: got.error.code, status, message: got.error.code },
  });
}

function inputOf(address: URL): unknown {
  try {
    const data: unknown = JSON.parse(address.searchParams.get('data') ?? '');
    return isRecord(data) ? data['json'] : null;
  } catch {
    return null;
  }
}

function known<T>(list: readonly T[], value: unknown): T[] | undefined {
  return Array.isArray(value) ? list.filter((one) => value.includes(one)) : undefined;
}

function songInput(json: unknown): LibrarySongInput | null {
  return isRecord(json) && typeof json['id'] === 'string' ? { id: json['id'] } : null;
}

function authorInput(json: unknown): AuthorPageInput | null {
  if (!isRecord(json) || typeof json['id'] !== 'string') return null;
  const order = LIBRARY_ORDERS.find((one) => one === json['order']);
  return {
    id: json['id'],
    ...(order !== undefined && { order }),
    ...(typeof json['cursor'] === 'string' && { cursor: json['cursor'] }),
    ...(typeof json['limit'] === 'number' && { limit: json['limit'] }),
  };
}

function listInput(json: unknown): LibraryQuery | null {
  if (!isRecord(json)) return null;
  const game = GAMES.find((one) => one === json['game']);
  if (game === undefined) return null;
  const order = LIBRARY_ORDERS.find((one) => one === json['order']);
  const instruments = Array.isArray(json['instruments'])
    ? json['instruments'].filter((one): one is string => typeof one === 'string')
    : undefined;
  return {
    game,
    ...(order !== undefined && { order }),
    ...(json['otherGames'] === true && { otherGames: true }),
    ...(typeof json['search'] === 'string' && { search: json['search'] }),
    ...(typeof json['cursor'] === 'string' && { cursor: json['cursor'] }),
    ...(typeof json['limit'] === 'number' && { limit: json['limit'] }),
    ...(typeof json['madeFrom'] === 'string' && { madeFrom: json['madeFrom'] }),
    kinds: known(PUBLISHED_KINDS, json['kinds']),
    complexity: known(COMPLEXITY_LEVELS, json['complexity']),
    lengths: known(LENGTH_RANGES, json['lengths']),
    instruments,
    categories: known(SONG_CATEGORIES, json['categories']),
  };
}

const notFound = () => answer(404, { code: 'NOT_FOUND' });
const refused = () =>
  answer(400, {
    json: { defined: false, code: 'BAD_REQUEST', status: 400, message: 'BAD_REQUEST' },
  });

/** The answer to one read the server's page asked for, as AppPages gives it. */
export async function answerDemoRead(address: URL): Promise<Response> {
  if (!address.pathname.startsWith(`${MUSIC_PUBLIC_PATH}/`)) return notFound();
  const service = await (opened ??= openServerDemo());
  const json = inputOf(address);
  switch (address.pathname.slice(MUSIC_PUBLIC_PATH.length + 1)) {
    case 'songs/get': {
      const input = songInput(json);
      return input === null ? refused() : fromAnswer(await service.public.songs.get(input));
    }
    case 'songs/list': {
      const input = listInput(json);
      return input === null ? refused() : fromAnswer(await service.public.songs.list(input));
    }
    case 'authors/get': {
      const input = authorInput(json);
      return input === null ? refused() : fromAnswer(await service.public.authors.get(input));
    }
    default:
      // A song's file among them: a page rendered on the server never reads one.
      return notFound();
  }
}
