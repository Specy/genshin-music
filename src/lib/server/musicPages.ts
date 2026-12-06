/**
 * The Song Library's pages read the music service's public reads on the server (their loads, with
 * SvelteKit's fetch, at MUSIC_PAGES_ORIGIN); src/hooks.server.ts's handleFetch hands each such read
 * here. It goes to the music Worker's AppPages entrypoint through the service binding MUSIC
 * (wrangler.jsonc), never over the internet, with the visitor's address in `cf-connecting-ip`: the
 * service limits public reads for each visitor, and through a binding Cloudflare sets no address,
 * so without it every page the Worker renders would be counted as one caller. Nothing of the
 * visitor's request goes with it: no cookie, no Authorization, only the read's own address.
 *
 * On the development server with no service configured, the demo answers (../music/demoPages.ts)
 * when it is chosen; else the read says MUSIC_OFF, and the page is drawn as with the switch off.
 */
import type { RequestEvent } from '@sveltejs/kit';
import { workerEnv, type WorkerEnv } from './workerEnv';
import { MUSIC_SERVICE_ORIGIN } from '$lib/sync/config';
import { demoAskedOfServer, MUSIC_DEMO_COOKIE } from '$lib/music/demoChoice';
import { MUSIC_OFF, MUSIC_PAGES_ORIGIN, MUSIC_PUBLIC_PATH } from '$lib/music/publicReads';

/** The host the binding is called at: any host reaches the entrypoint. */
export const MUSIC_BINDING_ORIGIN = 'https://music.internal';

/** How long a read waits for the service before the page answers that it did not. */
export const MUSIC_READ_TIMEOUT_MS = 10_000;

/** The service binding to the music Worker's AppPages entrypoint. */
export interface MusicBinding {
  fetch(request: Request): Promise<Response>;
}

/** Whether a fetch of a load is one of the pages' public reads. */
export function isMusicPagesRead(url: URL, origin: string = MUSIC_PAGES_ORIGIN): boolean {
  return url.origin === new URL(origin).origin && url.pathname.startsWith(`${MUSIC_PUBLIC_PATH}/`);
}

/** The binding in the Worker's environment, if it has one. */
export function musicBinding(env: WorkerEnv | null): MusicBinding | null {
  const binding = env?.MUSIC;
  return binding !== undefined && typeof binding.fetch === 'function' ? binding : null;
}

/**
 * The request the binding is given for a read at `url`: only its path and query, at
 * MUSIC_BINDING_ORIGIN, with the visitor's address and a request ID, which the service logs.
 */
export function forwardedRead(
  url: URL,
  visitor: string | null,
  requestId: string,
  signal?: AbortSignal
): Request {
  const headers = new Headers({ 'x-request-id': requestId });
  if (visitor !== null && visitor !== '') headers.set('cf-connecting-ip', visitor);
  return new Request(`${MUSIC_BINDING_ORIGIN}${url.pathname}${url.search}`, {
    method: 'GET',
    headers,
    signal,
  });
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** No music service for this request: the page is drawn as with the switch off. */
export function musicOff(): Response {
  return json(503, { json: { defined: false, code: MUSIC_OFF, message: MUSIC_OFF } });
}

/** The service did not answer. */
export function noAnswer(): Response {
  return json(503, {
    json: { defined: false, code: 'NO_ANSWER', message: 'NO_ANSWER' },
  });
}

/**
 * The answer as the load's fetch is given it. SvelteKit's fetch on the server checks a read at
 * another origin as the browser would (CORS): the answer names the page's own origin as allowed, as
 * the service's public reads allow any App to read them. It carries no cookie.
 */
export function asLoadAnswer(answer: Response, pageOrigin: string): Response {
  const headers = new Headers(answer.headers);
  headers.delete('set-cookie');
  headers.set('access-control-allow-origin', pageOrigin);
  return new Response(answer.body, {
    status: answer.status,
    statusText: answer.statusText,
    headers,
  });
}

function visitorOf(event: RequestEvent): string | null {
  try {
    return event.getClientAddress();
  } catch {
    return null;
  }
}

/** What the development server answers a read with: the demo, when it is chosen for this page. */
export type DemoReads = (url: URL) => Promise<Response>;

export interface PagesReadPlace {
  /** The Worker's environment, null where there is none (./workerEnv.ts). */
  readonly env: WorkerEnv | null;
  readonly pageUrl: URL;
  readonly visitor: () => string | null;
  readonly cookie: (name: string) => string | undefined;
  /** The development server's demo, where no service is configured; null in a build for people. */
  readonly demo: DemoReads | null;
  readonly requestId?: () => string;
}

/** The answer to one of the pages' public reads, `request` as the load's fetch made it. */
export async function answerPagesRead(request: Request, place: PagesReadPlace): Promise<Response> {
  const url = new URL(request.url);
  let answer: Response;
  if (place.demo !== null) {
    answer = demoAskedOfServer(place.pageUrl, place.cookie(MUSIC_DEMO_COOKIE))
      ? await place.demo(url)
      : musicOff();
  } else {
    const binding = musicBinding(place.env);
    if (binding === null) answer = MUSIC_SERVICE_ORIGIN === '' ? musicOff() : noAnswer();
    else {
      const requestId = place.requestId?.() ?? crypto.randomUUID();
      try {
        answer = await binding.fetch(
          forwardedRead(url, place.visitor(), requestId, AbortSignal.timeout(MUSIC_READ_TIMEOUT_MS))
        );
      } catch (error) {
        console.error('music pages: the service did not answer', requestId, error);
        answer = noAnswer();
      }
    }
  }
  return asLoadAnswer(answer, place.pageUrl.origin);
}

/** answerPagesRead for a request SvelteKit is answering. */
export async function answerPagesReadOf(request: Request, event: RequestEvent): Promise<Response> {
  const demo =
    import.meta.env.DEV && MUSIC_SERVICE_ORIGIN === ''
      ? async (url: URL) => (await import('$lib/music/demoPages')).answerDemoRead(url)
      : null;
  return answerPagesRead(request, {
    env: workerEnv(),
    pageUrl: event.url,
    visitor: () => visitorOf(event),
    cookie: (name) => event.cookies.get(name),
    demo,
  });
}
