// SvelteKit auto-detects this exact path, bundles it separately with `lib: webworker` and emits
// it to `${base}/service-worker.js`. vite.config.ts's `serviceWorker: { register: false }` is
// deliberate: the app registers the worker itself ($lib/serviceWorkerRegistration.ts) so it can
// drive its own install/update prompt — see the SKIP_WAITING listener below.
//
// Import $game/identity, never a full GameDefinition: a GameDefinition transitively pulls in that
// game's .svelte glyph components, which cannot load in this DOM-free ServiceWorkerGlobalScope.
// Rationale at GameIdentity in $lib/games/types.ts.
//
// Second, independent reason, and the one that fails SILENTLY: Kit builds this file with
// `configFile: false`, so vite-plugin-svelte is absent and RUNES CANNOT BE COMPILED HERE. Reaching
// a `.svelte.ts` module - $core/Songs/Song.svelte.ts, ComposedSong.svelte.ts and
// VsrgSong.svelte.ts since the 2026-08-06 reactive-model plan, ThemeProvider.svelte.ts,
// Instrument.svelte.ts - emits `$state(…)`
// verbatim into the bundle. `$state` is a legal JS identifier, so the build stays green and the
// worker dies at module-eval with `ReferenceError: $state is not defined`, i.e. it simply never
// installs. Nothing enforces this; keep this file's import graph to erased `import type`s, virtual
// modules and npm packages.
//
// PUBLIC_SW_VERSION must come from $app/env/public (declared static and public in src/env.ts), not
// `import.meta.env`: Kit builds this file in a second, isolated Vite build that never loads the
// project's vite.config.ts, so its `envPrefix` does not apply there and
// `import.meta.env.PUBLIC_SW_VERSION` bakes in `undefined` - a cache name frozen across every
// deploy, which defeats the only thing the version exists for. $app/env/public is populated by
// Kit's own env handling, which that isolated build does run.
//
// `svelte-check` cannot see this file: it needs `lib: webworker` while the app project uses
// `lib: DOM` and there is no per-file override — hence tsconfig.json's "exclude", and the
// standalone type-check that covers it instead.
/// <reference lib="webworker" />
import { GAME_IDENTITY } from '$game/identity';
import { PUBLIC_SW_VERSION } from '$app/env/public';
import { assets, immutable, prerendered } from '$app/manifest';
import offlineLeftOut from 'virtual:offline-left-out';
import { offlineFilesOf } from '$lib/offlineFiles';
import { CacheFirst, NetworkFirst, NetworkOnly, Serwist } from 'serwist';
import type { ServiceWorkerUpdateStatus } from '$lib/serviceWorkerUpdate';
import { hasOtherAppWindows } from '$lib/serviceWorkerClients';
import { isMusicServiceAddress, MUSIC_SERVICE_ORIGIN } from '$lib/sync/config';
import {
  answersWithLibraryShell,
  answersWithOfflinePage,
  isLibraryRenderedPage,
  isSharedLinkPage,
  keepShell,
  keptShell,
  offlinePage,
} from '$lib/offlinePage';

declare const self: ServiceWorkerGlobalScope;

const APP_NAME = GAME_IDENTITY.storageId;
const CACHE = `${APP_NAME}-${PUBLIC_SW_VERSION}`;
const MAJOR_VERSION = 3;
const PRECACHE_CACHE = `${MAJOR_VERSION}-precache-${CACHE}`;
const RUNTIME_CACHE = `${MAJOR_VERSION}-runtime-${CACHE}`;
console.log(`CACHE NAME: "${CACHE}"`);

// The music App Service's answers are a person's own songs and sign-in: kept by no cache, so that
// none outlives a sign-out. Its address comes from $lib/sync/config, which imports nothing.
function forbiddenCachedItems(url: URL): boolean {
  return (
    isMusicServiceAddress(url) ||
    url.pathname.includes('service-worker') ||
    url.pathname.includes('manifestData') ||
    url.pathname.endsWith('.json')
  );
}

const serwist = new Serwist({
  precacheEntries: [],
  precacheOptions: { cacheName: PRECACHE_CACHE },
  skipWaiting: false,
  clientsClaim: true,
  runtimeCaching: [
    {
      // The Song Library's pages rendered on the server for each request: from the network only,
      // kept by no cache, so that an answer of before (a song since taken down) is never shown in the
      // place of what the App kept since; with no connection the catch handler answers with the
      // library's shell, which draws them from what the App kept ($lib/offlinePage).
      matcher: ({ request }) => isLibraryRenderedPage(request, workerPlace()),
      handler: new NetworkOnly(),
    },
    {
      // A Share Link's pages: from the network only, kept by no cache, so that a link ended since is
      // never opened from a copy; with no connection the offline page answers ($lib/offlinePage).
      matcher: ({ url }) => isSharedLinkPage(new URL(url), workerPlace()),
      handler: new NetworkOnly(),
    },
    {
      // Audio: instrument samples, from the cache once fetched. Ahead of the catch-all, which
      // matches everything and would otherwise answer first (the original worker had them the
      // other way round, so every sample went to the network on each load). The runtime cache is
      // per version and wiped on activate, so a sample changed in a new deploy is fetched again.
      matcher: ({ url }) => {
        try {
          if (forbiddenCachedItems(new URL(url))) return false;
          if (url.pathname.endsWith('.mp3') || url.pathname.endsWith('.wav')) return true;
        } catch (e) {
          console.error('Error caching', e);
        }
        return false;
      },
      handler: new CacheFirst({ cacheName: RUNTIME_CACHE }),
    },
    {
      // A page: see answerPage. After the Library's and the Share Links' pages, which stay
      // network-only.
      matcher: ({ request }) => request.mode === 'navigate',
      handler: ({ request, event }) => answerPage(request, event),
    },
    {
      // Catch-all: everything not explicitly forbidden.
      matcher: ({ url }) => {
        try {
          if (forbiddenCachedItems(new URL(url))) return false;
        } catch (e) {
          console.error('Error caching', e);
        }
        return true;
      },
      handler: new NetworkFirst({ cacheName: RUNTIME_CACHE }),
    },
  ],
});

function workerPlace() {
  return { scope: self.registration.scope, script: self.location.href };
}

/**
 * A page from the server, asked again even where the browser would answer from its own cache:
 * Back, Forward and a tab the browser brings back ask with `force-cache`, and fetching the request
 * as it comes, as the catch-all does, gave a page of the version before a deploy without asking the
 * server, whose code a deploy took away (a phone on Firefox kept opening one for four days). With no
 * connection: the page this version kept (when it was last opened, or kept for offline), whatever
 * its address's query; then the browser's own copy, of an older version maybe, as before; then the
 * catch handler, with the Library's shell or the offline page.
 */
async function answerPage(request: Request, event: ExtendableEvent): Promise<Response> {
  try {
    const response = await fetch(new Request(request, { cache: 'no-cache' }));
    if (response.ok && response.type === 'basic') {
      const kept = response.clone();
      event.waitUntil(caches.open(RUNTIME_CACHE).then((cache) => cache.put(request, kept)));
    }
    return response;
  } catch (failed) {
    const kept = await caches.match(request, { cacheName: RUNTIME_CACHE, ignoreSearch: true });
    if (kept) return kept;
    const browsers = await fetch(new Request(request, { cache: 'force-cache' })).catch(() => null);
    if (browsers?.ok) return browsers;
    throw failed;
  }
}

const KEPT_FOR_OFFLINE = '__kept-for-offline';
const KEEPING_AT_ONCE = 4;
let keeping: Promise<void> | null = null;

/**
 * Keeps this version's pages and the files they load for offline ($lib/offlineFiles), asked by a
 * page once it has loaded ($lib/serviceWorkerRegistration). Once a version: a mark in the cache says
 * it is done; stopped before (the browser ended the worker), the next ask goes on from what is kept.
 * A newer worker waiting stops it, its cache about to be deleted.
 */
function keepForOffline(): Promise<void> {
  keeping ??= keepEach().finally(() => {
    keeping = null;
  });
  return keeping;
}

async function keepEach(): Promise<void> {
  const scope = self.registration.scope;
  const cache = await caches.open(RUNTIME_CACHE);
  const mark = new URL(KEPT_FOR_OFFLINE, scope).href;
  if (await cache.match(mark)) return;
  const files = offlineFilesOf({ immutable, assets, prerendered }, offlineLeftOut);
  const superseded = () =>
    self.registration.installing !== null || self.registration.waiting !== null;
  let next = 0;
  let missed = 0;
  const keepNext = async (): Promise<void> => {
    while (next < files.length && !superseded()) {
      const file = files[next++];
      const url = new URL(file.path, scope).href;
      if (await cache.match(url)) continue;
      try {
        const response = await fetch(url, { cache: file.page ? 'no-cache' : 'default' });
        if (response.ok) await cache.put(url, response);
        else missed++;
      } catch {
        missed++;
      }
    }
  };
  await Promise.all(Array.from({ length: KEEPING_AT_ONCE }, keepNext));
  if (missed === 0 && !superseded()) await cache.put(mark, new Response(String(files.length)));
}

// The Song Library's shell, kept as the worker installs where the library is (a build with a music
// service), with every file it needs to start with no connection: the scripts and stylesheets its
// page names, and the code of the library's pages and of the music switch, which the build lists
// beside it (LIBRARY_SHELL_FILES). Its three pages are rendered on the server for each request and
// kept by no cache: with no connection the shell stands for each ($lib/offlinePage).
async function keepLibraryShell(): Promise<void> {
  if (MUSIC_SERVICE_ORIGIN === '') return;
  // Beside the pages the catch-all keeps; not in the precache, whose entries serwist clears to its
  // own list (empty) as it activates. Nothing here fails the worker's install.
  try {
    const cache = await caches.open(RUNTIME_CACHE);
    await keepShell(cache, (request) => fetch(request), self.registration.scope);
  } catch (error) {
    console.error('[ServiceWorker] the library shell was not kept', error);
  }
}

// Only once a route above has failed, from the network and from its cache: a page of the Song
// Library is answered with its shell, which the App draws the page in from what it kept; any other
// top-level navigation of the App with the page this worker carries, which says that the page could
// not be loaded with no connection ($lib/offlinePage). Anything else fails as it did, a network error.
serwist.setCatchHandler(async ({ request }) => {
  const place = workerPlace();
  const scope = place.scope;
  if (answersWithLibraryShell(request, place)) {
    const shell = await keptShell(
      (url) => caches.match(url, { cacheName: RUNTIME_CACHE }),
      place.scope
    ).catch(() => null);
    if (shell !== null) return shell;
  }
  if (!answersWithOfflinePage(request, place)) throw new Error(`No answer for ${request.url}`);
  return offlinePage({ scope, storageId: APP_NAME });
});

serwist.addEventListeners();

// Manual update prompt: registration first asks this worker whether the requesting client is
// stale and whether another tab is open. It posts SKIP_WAITING immediately for a fresh sole tab,
// or after the user accepts the prompt in every other case (see $lib/serviceWorkerRegistration.ts).
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    console.log('[ServiceWorker] skip waiting');
    self.skipWaiting();
  }
  if (event.data && event.data.type === 'GET_UPDATE_STATUS') {
    event.waitUntil(reportUpdateStatus(event));
  }
  if (event.data && event.data.type === 'KEEP_FOR_OFFLINE') {
    event.waitUntil(keepForOffline());
  }
});

// `hasOtherClients` is also what a tab will wait on before it changes the songs' database, which
// no other tab may hold open then: see $lib/serviceWorkerClients for which windows count.
async function reportUpdateStatus(event: ExtendableMessageEvent): Promise<void> {
  const responsePort = event.ports[0];
  if (!responsePort) return;

  const sourceClientId =
    event.source && 'id' in event.source && typeof event.source.id === 'string' && event.source.id
      ? event.source.id
      : null;
  const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const hasOtherClients = hasOtherAppWindows(self.registration.scope, clients, sourceClientId);
  const status: ServiceWorkerUpdateStatus = {
    currentClientIsStale: event.data.clientVersion !== PUBLIC_SW_VERSION,
    hasOtherClients,
  };
  responsePort.postMessage(status);
}

// On a MAJOR_VERSION cache-key change, skip waiting and refresh all open tabs.
// The refresh has to wait for activate: clients.claim() rejects with InvalidStateError on a worker
// that is still installing - which, inside waitUntil, fails the install and strands every user on
// the old worker - and WindowClient.navigate() only works on tabs this worker already controls.
let refreshClientsOnActivate = false;
self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      await keepLibraryShell();
      const cacheKeys = await caches.keys();
      if (!cacheKeys.length) return console.log('Fresh install');
      const appKeys = cacheKeys.filter((e) => e.includes(APP_NAME));
      if (!appKeys.length) return console.log('Fresh install');
      const majorVersionKeys = appKeys.filter((e) => e.startsWith(`${MAJOR_VERSION}`));
      if (majorVersionKeys.length === 0) {
        console.log('Major version change, skipping waiting and refreshing all tabs');
        refreshClientsOnActivate = true;
        await self.skipWaiting();
      }
    })()
  );
});

// Custom cache GC keyed on APP_NAME.
self.addEventListener('activate', (evt) => {
  console.log('[ServiceWorker] Activate');
  evt.waitUntil(
    caches.keys().then(async (keyList) => {
      await Promise.all(
        keyList.map((key) => {
          if (!APP_NAME) {
            console.error('APP_NAME is not defined');
            return Promise.resolve();
          }
          if (key.includes(APP_NAME)) {
            if (key.includes('precache'))
              return key !== PRECACHE_CACHE ? caches.delete(key) : Promise.resolve();
            if (key.includes('runtime'))
              return key !== RUNTIME_CACHE ? caches.delete(key) : Promise.resolve();
            return caches.delete(key);
          }
          if (key.includes('workbox')) return caches.delete(key);
          return Promise.resolve();
        })
      );
      console.log('[ServiceWorker] Finished removing old caches');
      if (!refreshClientsOnActivate) return;
      await self.clients.claim();
      const clients = await self.clients.matchAll({ type: 'window' });
      await Promise.all(clients.map((client) => client.navigate(client.url).catch(console.error)));
    })
  );
  self.clients.claim();
});
