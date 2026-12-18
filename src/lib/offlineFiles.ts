/**
 * What the service worker keeps in the background, so that the App's pages open with no
 * connection, even pages not opened since the version came: each page and the code, styles, fonts
 * and pictures they load, from SvelteKit's list of the build (`$app/manifest`). Kept per version,
 * in the cache the worker answers from when the network fails (src/service-worker.ts).
 *
 * Never kept this way:
 * - sound: the instruments are fetched as they are played, and kept from then on;
 * - the blog's posts and their pictures, which are read online;
 * - files that are no page of the App, such as the sitemap;
 * - the GIF, one animated theme background of 2 MB, kept once that theme shows it;
 * - WebAssembly: the one in the build draws link preview pictures on the server;
 * - the files the build names as left out (`leftOut`): the audio-to-MIDI importer's library, about
 *   1 MB, whose model is not kept either, so it could not run with no connection (vite.config.ts,
 *   `virtual:offline-left-out`).
 *
 * The service worker imports this file: it imports nothing.
 */

export interface OfflineFile {
  /** Relative to the App's base, as `$app/manifest` gives it: '' is the home page. */
  readonly path: string;
  /** A page: asked for at the server, never answered by the browser's own cache. */
  readonly page: boolean;
}

export interface BuildFiles {
  readonly immutable: readonly { readonly path: string }[];
  readonly assets: readonly { readonly path: string }[];
  readonly prerendered: readonly { readonly path: string }[];
}

const CODE = /\.(?:js|css|woff2?|ttf)$/i;
const PICTURE = /\.(?:png|jpe?g|webp|avif|svg|ico)$/i;
const BLOG_PAGES = 'blog/posts/';
const BLOG_PICTURES = 'assets/blog/';

/** A page's path: no file name with an extension at its end. */
function isPagePath(path: string): boolean {
  const last = path.slice(path.lastIndexOf('/') + 1);
  return !last.includes('.');
}

export function offlineFilesOf(build: BuildFiles, leftOut: readonly string[] = []): OfflineFile[] {
  const left = new Set(leftOut);
  const pages = build.prerendered
    .map((file) => file.path)
    .filter((path) => isPagePath(path) && !path.startsWith(BLOG_PAGES))
    .map((path) => ({ path, page: true }));
  const code = build.immutable
    .map((file) => file.path)
    .filter((path) => (CODE.test(path) || PICTURE.test(path)) && !left.has(path))
    .map((path) => ({ path, page: false }));
  const pictures = build.assets
    .map((file) => file.path)
    .filter((path) => PICTURE.test(path) && !path.startsWith(BLOG_PICTURES))
    .map((path) => ({ path, page: false }));
  return [...pages, ...code, ...pictures];
}

/**
 * Whether this page asks the service worker to keep the App for offline: not with the browser's
 * Data Saver on (Chromium's `saveData`; other browsers have no such setting to read), and not with
 * no connection.
 */
export function asksToKeepForOffline(device: {
  readonly onLine: boolean;
  readonly connection?: { readonly saveData?: boolean } | undefined;
}): boolean {
  if (!device.onLine) return false;
  return device.connection?.saveData !== true;
}
