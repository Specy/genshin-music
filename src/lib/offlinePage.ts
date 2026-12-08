/**
 * The page the service worker answers a navigation with once the network failed and no cache keeps
 * that page (src/service-worker.ts's catch handler): it says that the page could not be loaded with
 * no connection, offers "Try again", Home and, when the page before is the App's own, the way back,
 * and loads the address again by itself when the browser reports the connection back after it saw
 * it gone.
 *
 * It is a string the worker carries, its styles and its script inline, and it asks for no other
 * file: the App's own code may not be kept when it is needed (a version just activated, a cache
 * emptied), and a page that needs it would be a blank screen. It reads only what the App keeps in
 * localStorage as plain text, the language chosen; a theme is kept in the App's database and in its
 * code, so this page takes the App's default colours. The service worker imports this file, so it
 * imports nothing but $lib/sync/config.
 */
import { isMusicServiceAddress, MUSIC_SERVICE_ORIGIN } from '$lib/sync/config';

export interface OfflinePageWords {
  readonly title: string;
  readonly offline: string;
  readonly tryAgain: string;
  readonly home: string;
  readonly back: string;
}

/**
 * Its words in the App's twelve languages, the App's own (account:page_not_loaded, page_offline,
 * try_again, go_home and go_back), carried here because the worker loads no locale: a test checks
 * that they are the same as the App's.
 */
export const OFFLINE_PAGE_WORDS = {
  en: {
    title: "Couldn't load this page.",
    offline: "You're offline. This page will load when you reconnect.",
    tryAgain: 'Try again',
    home: 'Home',
    back: 'Go back',
  },
  es: {
    title: 'No se ha podido cargar esta página.',
    offline:
      'No se ha podido cargar esta página sin conexión. Se cargará sola cuando vuelvas a tenerla.',
    tryAgain: 'Reintentar',
    home: 'Inicio',
    back: 'Volver',
  },
  zh: {
    title: '无法加载此页面。',
    offline: '没有网络连接，无法加载此页面。恢复联网后会自动加载。',
    tryAgain: '重试',
    home: '主页',
    back: '返回',
  },
  'zh-HK': {
    title: '無法載入此頁面。',
    offline: '沒有網絡連線，無法載入此頁面。恢復連線後會自動載入。',
    tryAgain: '重試',
    home: '主頁',
    back: '返回',
  },
  'zh-TW': {
    title: '無法載入此頁面。',
    offline: '沒有網路連線，無法載入此頁面。恢復連線後會自動載入。',
    tryAgain: '重試',
    home: '首頁',
    back: '返回',
  },
  id: {
    title: 'Halaman ini tidak dapat dimuat.',
    offline:
      'Halaman ini tidak dapat dimuat tanpa koneksi. Halaman akan dimuat sendiri setelah Anda online kembali.',
    tryAgain: 'Coba lagi',
    home: 'Beranda',
    back: 'Kembali',
  },
  it: {
    title: 'Impossibile caricare questa pagina.',
    offline:
      'Impossibile caricare questa pagina senza connessione. Si caricherà da sola quando tornerai online.',
    tryAgain: 'Riprova',
    home: 'Home',
    back: 'Torna indietro',
  },
  pt: {
    title: 'Não foi possível carregar esta página.',
    offline:
      'Não foi possível carregar esta página sem conexão. Ela carrega sozinha quando você voltar a ficar online.',
    tryAgain: 'Tentar de novo',
    home: 'Início',
    back: 'Voltar',
  },
  ru: {
    title: 'Не удалось загрузить эту страницу.',
    offline:
      'Не удалось загрузить эту страницу без подключения к сети. Она загрузится сама, когда подключение появится.',
    tryAgain: 'Повторить',
    home: 'Главная',
    back: 'Назад',
  },
  tr: {
    title: 'Bu sayfa yüklenemedi.',
    offline:
      'Bu sayfa bağlantı olmadan yüklenemedi. Tekrar çevrimiçi olduğunuzda kendiliğinden yüklenir.',
    tryAgain: 'Tekrar dene',
    home: 'Ana sayfa',
    back: 'Geri dön',
  },
  ja: {
    title: 'このページを読み込めませんでした。',
    offline:
      '接続がないため、このページを読み込めませんでした。オンラインに戻ると自動で読み込まれます。',
    tryAgain: '再試行',
    home: 'ホーム',
    back: '戻る',
  },
  ko: {
    title: '이 페이지를 불러올 수 없습니다.',
    offline: '연결이 없어 이 페이지를 불러올 수 없습니다. 다시 온라인이 되면 자동으로 불러옵니다.',
    tryAgain: '다시 시도',
    home: '홈',
    back: '돌아가기',
  },
} as const satisfies Record<string, OfflinePageWords>;

/** Kit's file of the build's version, beside the App's pages: its client asks for it itself. */
const VERSION_FILE = '_app/version.json';

/** What the rule reads of a request: a Request has all of it. */
export interface PageRequest {
  readonly url: string;
  readonly method: string;
  readonly mode: string;
  readonly destination: string;
  readonly headers: { has(name: string): boolean };
}

/** Where the worker is: its scope, which is the App's start page, and its own script. */
export interface WorkerPlace {
  readonly scope: string;
  readonly script: string;
}

/**
 * Whether a request that failed, from the network and from the cache, is answered with this page:
 * only a top-level navigation of the App's own origin, by GET and with no Range, and never the
 * worker's own script, the version file or the music App Service's addresses. Anything else fails
 * as it did before: the browser's own failure.
 */
export function answersWithOfflinePage(
  request: PageRequest,
  place: WorkerPlace,
  musicOrigin: string = MUSIC_SERVICE_ORIGIN
): boolean {
  if (request.mode !== 'navigate' || request.destination !== 'document') return false;
  if (request.method !== 'GET' || request.headers.has('range')) return false;
  const url = new URL(request.url);
  const scope = new URL(place.scope);
  if (url.origin !== scope.origin) return false;
  if (url.pathname === new URL(place.script).pathname) return false;
  if (url.pathname === new URL(VERSION_FILE, scope).pathname) return false;
  return !isMusicServiceAddress(url, musicOrigin);
}

/** The Song Library's shell (src/routes/[library=library]/shell), from the worker's scope. */
export const LIBRARY_SHELL = 'library/shell';

/**
 * Whether a page that failed, from the network and from the cache, is answered with the Song
 * Library's shell instead of this page: a page of the library (its home, a song's page, an author's
 * profile, the publish form), which the App draws from what it kept with no answer from the service.
 * The library's three pages are rendered on the server for each request, so there is no file of
 * them to keep but the one of each address visited; the shell stands for the rest. Only where the
 * library is: a build with a music service.
 */
export function answersWithLibraryShell(
  request: PageRequest,
  place: WorkerPlace,
  musicOrigin: string = MUSIC_SERVICE_ORIGIN
): boolean {
  if (musicOrigin === '' || !answersWithOfflinePage(request, place, musicOrigin)) return false;
  const path = new URL(request.url).pathname;
  const library = new URL('library', place.scope).pathname;
  return (
    (path === library || path.startsWith(`${library}/`)) &&
    path !== new URL(LIBRARY_SHELL, place.scope).pathname
  );
}

/**
 * Whether a request is a top-level navigation to one of the Song Library's pages rendered on the
 * server for each request (its home, a song's page, an author's profile): the worker keeps none of
 * them, so that a page answered once is never shown again with no connection in the place of what
 * the App kept since (a song taken down, a page read again); with no connection the shell answers
 * them, and the App draws them from what it kept, marked as seen earlier.
 */
export function isLibraryRenderedPage(
  request: PageRequest,
  place: WorkerPlace,
  musicOrigin: string = MUSIC_SERVICE_ORIGIN
): boolean {
  if (!answersWithLibraryShell(request, place, musicOrigin)) return false;
  const path = new URL(request.url).pathname;
  const library = new URL('library', place.scope).pathname;
  return (
    path === library ||
    path === `${library}/` ||
    path.startsWith(`${library}/song/`) ||
    path.startsWith(`${library}/author/`)
  );
}

/**
 * Whether a request is for a Share Link's page (src/routes/[shared=shared]), of the App's own origin:
 * the worker keeps none of them, so that a link ended since (stopped, its song deleted, its Account
 * closed) is never opened again from a copy, nor its title shown after a rename the service refused.
 * With no connection such a page fails as any page the worker did not keep: the offline page answers.
 */
export function isSharedLinkPage(url: URL, place: WorkerPlace): boolean {
  const scope = new URL(place.scope);
  if (url.origin !== scope.origin) return false;
  const shared = new URL('shared', place.scope).pathname;
  return url.pathname === shared || url.pathname.startsWith(`${shared}/`);
}

/**
 * The list of the files the library's shell needs to start with no connection beyond those its page
 * names (src/routes/[library=library]/shell): the code of the library's pages and of the music
 * switch, which the App loads as it starts. Written beside the shell by scripts/buildApp.js
 * (scripts/libraryShellFiles.js) from the build's manifest; the worker keeps it with the files.
 */
export const LIBRARY_SHELL_FILES = 'library/shell-files.json';

/** The attribute of the shell's <html> (src/hooks.server.ts): the App started from the shell. */
export const LIBRARY_SHELL_MARK = 'data-library-shell';

/** Whether `url` is one of the App's built files, under its scope's _app/. */
function isAppFile(url: URL, scope: URL): boolean {
  return url.origin === scope.origin && url.pathname.startsWith(new URL('_app/', scope).pathname);
}

/**
 * The App's built files a page's HTML names: its scripts, stylesheets and the modules it imports,
 * each once, as addresses.
 */
export function filesNamedBy(html: string, scope: string): string[] {
  const at = new URL(scope);
  const found = new Set<string>();
  for (const match of html.matchAll(
    /(?:href|src)="([^"]+)"|import\(\s*["'`]([^"'`]+)["'`]\s*\)/g
  )) {
    const address = match[1] ?? match[2];
    if (address === undefined) continue;
    let url: URL;
    try {
      url = new URL(address, at);
    } catch {
      continue;
    }
    if (isAppFile(url, at)) found.add(url.href);
  }
  return [...found];
}

/** The files of LIBRARY_SHELL_FILES, as addresses under `scope`; none when it is not a list of them. */
export function listedFiles(value: unknown, scope: string): string[] {
  if (!Array.isArray(value)) return [];
  const at = new URL(scope);
  const listed: readonly unknown[] = value;
  const found = new Set<string>();
  for (const file of listed) {
    if (typeof file !== 'string') return [];
    let url: URL;
    try {
      url = new URL(file, at);
    } catch {
      return [];
    }
    if (!isAppFile(url, at)) return [];
    found.add(url.href);
  }
  return [...found];
}

/** What of a cache the worker keeps the shell in. */
export interface ShellCache {
  put(request: string, response: Response): Promise<void>;
  delete(request: string): Promise<boolean>;
}

/**
 * Keeps the library's shell in `cache` with every file it needs to start with no connection: those
 * its page names and those the build listed beside it (LIBRARY_SHELL_FILES). The shell is kept last,
 * and only once every file is: a shell with a file missing would start as a blank page. Throws when
 * it could not keep them all, the shell forgotten.
 */
export async function keepShell(
  cache: ShellCache,
  fetcher: (request: Request) => Promise<Response>,
  scope: string
): Promise<void> {
  const shellAddress = new URL(LIBRARY_SHELL, scope).href;
  const listAddress = new URL(LIBRARY_SHELL_FILES, scope).href;
  try {
    const [shell, list] = await Promise.all([
      fetcher(new Request(shellAddress, { cache: 'reload' })),
      fetcher(new Request(listAddress, { cache: 'reload' })).catch(() => null),
    ]);
    if (!shell.ok) throw new Error(`the shell answered ${shell.status}`);
    const named = filesNamedBy(await shell.clone().text(), scope);
    const listed = list !== null && list.ok ? listedFiles(await list.json(), scope) : [];
    const files = [...new Set([...named, ...listed])];
    const answers = await Promise.all(
      files.map(async (file) => {
        const answer = await fetcher(new Request(file));
        if (!answer.ok) throw new Error(`${file} answered ${answer.status}`);
        return { file, answer };
      })
    );
    await Promise.all(answers.map(({ file, answer }) => cache.put(file, answer)));
    await cache.put(listAddress, Response.json(files));
    await cache.put(shellAddress, shell);
  } catch (error) {
    await cache.delete(shellAddress).catch(() => false);
    throw error;
  }
}

/**
 * The shell kept, when it and every file it needs are kept (`match`, the worker's cache): with one
 * of them gone it would be a blank page, and null says to answer with the offline page instead.
 */
export async function keptShell(
  match: (address: string) => Promise<Response | undefined>,
  scope: string
): Promise<Response | null> {
  const shell = await match(new URL(LIBRARY_SHELL, scope).href);
  const list = await match(new URL(LIBRARY_SHELL_FILES, scope).href);
  if (shell === undefined || list === undefined) return null;
  const files = listedFiles(await list.json(), scope);
  if (files.length === 0) return null;
  for (const file of files) if ((await match(file)) === undefined) return null;
  return shell;
}

/** The App's default theme (ThemeSettings in $core/BaseSettings): background, buttons, edge, text. */
const COLOURS = {
  background: '#151b2b',
  primary: '#222b40',
  secondary: '#8e7c58',
  accent: '#d9b26a',
  text: '#eae8e6',
} as const;

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/** A value written into the inline script: JSON, with nothing in it that could close the script. */
function scriptValue(value: unknown): string {
  return JSON.stringify(value).replaceAll('<', '\\u003c');
}

/**
 * The page's script; Home and "Try again" are links, which work without it. Its language: the one
 * the person chose in the App (saved under `${storageId}_Lang`, as the App's language selector
 * saves it), else the browser's languages, each as it is and then its root, else English. It reloads by itself only on a change from offline
 * to online that it saw, once, and never while the page is being left for another. It offers the
 * way back only when the page that led here is the App's own, inside the worker's scope: the entry
 * before can be a page of another site.
 */
function script(storageId: string, scope: string): string {
  return `(function () {
  var all = ${scriptValue(OFFLINE_PAGE_WORDS)};
  var wanted = [];
  try {
    wanted.push(localStorage.getItem(${scriptValue(`${storageId}_Lang`)}));
  } catch (e) {}
  var browser = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language];
  for (var i = 0; i < browser.length; i++) wanted.push(browser[i]);
  var lang = 'en';
  for (var j = 0; j < wanted.length; j++) {
    var name = wanted[j];
    if (typeof name !== 'string' || name === '') continue;
    if (Object.prototype.hasOwnProperty.call(all, name)) { lang = name; break; }
    var root = name.split('-')[0].toLowerCase();
    if (Object.prototype.hasOwnProperty.call(all, root)) { lang = root; break; }
  }
  var words = all[lang];
  document.documentElement.lang = lang;
  document.title = words.title;
  var byId = function (id) { return document.getElementById(id); };
  byId('title').textContent = words.title;
  byId('retry').textContent = words.tryAgain;
  byId('home').textContent = words.home;
  var back = byId('back');
  back.textContent = words.back;
  var scope = new URL(${scriptValue(scope)});
  var fromApp = false;
  try {
    var from = new URL(document.referrer);
    fromApp = from.origin === scope.origin && from.pathname.indexOf(scope.pathname) === 0;
  } catch (e) {}
  var navigation = window.navigation;
  var hasEntry = navigation && typeof navigation.canGoBack === 'boolean' ? navigation.canGoBack : window.history.length > 1;
  back.hidden = !(fromApp && hasEntry);
  back.addEventListener('click', function () { window.history.back(); });
  // The link loads the same address; the script loads it again in place, keeping the entry.
  byId('retry').addEventListener('click', function (event) { event.preventDefault(); location.reload(); });
  var line = byId('line');
  var show = function () { line.textContent = navigator.onLine ? words.title : words.offline; };
  show();
  var sawOffline = !navigator.onLine;
  var leaving = false;
  window.addEventListener('beforeunload', function () { leaving = true; });
  window.addEventListener('offline', function () { sawOffline = true; show(); });
  window.addEventListener('online', function () {
    show();
    // Chromium also tells an online, with navigator.onLine still false, as the page is left.
    if (!navigator.onLine || !sawOffline || leaving) return;
    leaving = true;
    location.reload();
  });
})();`;
}

/** Where the page is answered: the worker's scope, for Home, and the App's storage id. */
export interface OfflinePagePlace {
  readonly scope: string;
  readonly storageId: string;
}

/** The page itself. */
export function offlinePageHtml(place: OfflinePagePlace): string {
  const en = OFFLINE_PAGE_WORDS.en;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<meta name="theme-color" content="${COLOURS.background}">
<link rel="icon" href="data:,">
<title>${escapeHtml(en.title)}</title>
<style>
html, body { margin: 0; background: ${COLOURS.background}; color: ${COLOURS.text}; }
body { box-sizing: border-box; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 1rem; font-family: Vollkorn, Georgia, 'Times New Roman', serif; font-weight: 700; line-height: 1.35; }
main { box-sizing: border-box; width: 100%; max-width: 40rem; padding: 0.8rem; border: solid 2px ${COLOURS.secondary}; border-radius: 0.5rem; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.6rem 1rem; }
h1 { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; border: 0; }
p { margin: 0; }
.buttons { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-left: auto; }
button, a { font: inherit; font-size: 0.95rem; background: ${COLOURS.primary}; color: ${COLOURS.text}; border: none; border-radius: 0.2rem; padding: 0.5rem 1rem; min-width: 5rem; box-sizing: border-box; cursor: pointer; text-align: center; text-decoration: none; }
button:focus-visible, a:focus-visible { outline: 2px solid ${COLOURS.accent}; outline-offset: 2px; }
[hidden] { display: none; }
</style>
</head>
<body>
<main>
<h1 id="title">${escapeHtml(en.title)}</h1>
<p id="line" role="status">${escapeHtml(en.offline)}</p>
<div class="buttons">
<button id="back" type="button" hidden>${escapeHtml(en.back)}</button>
<a id="home" href="${escapeHtml(place.scope)}">${escapeHtml(en.home)}</a>
<a id="retry" href="">${escapeHtml(en.tryAgain)}</a>
</div>
</main>
<script>${script(place.storageId, place.scope)}</script>
</body>
</html>`;
}

/**
 * The worker's answer. Status 503, the server unable to give the page now, which is what happened:
 * an error status, so that nothing keeps it as the page itself (the worker's cache keeps only what
 * the network answered with 200, and a catch handler's answer is never put in a cache); no-store,
 * so that neither an HTTP cache nor the back-forward cache keeps it either; and a policy under
 * which it can fetch nothing.
 */
export function offlinePage(place: OfflinePagePlace): Response {
  return new Response(offlinePageHtml(place), {
    status: 503,
    statusText: 'Service Unavailable',
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy':
        "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'",
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
