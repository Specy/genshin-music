#!/usr/bin/env node
// The update of the songs' storage, run in a real browser: a library made by the build players
// have today must come out of the move from the v4 stores exactly as it went in (the local song
// storage refactor, docs/superpowers/plans/2026-12-09-local-song-storage-implementation.md, task
// 2.9). Everything else about the move is tested on fake-indexeddb in node; this is the one place
// where a real IndexedDB and a real service worker run it.
//
// What it does. It serves two production builds, one after the other, on the SAME origin: the
// build from before the refactor's phase 2 ("before") and the build with it ("after"). With the
// "before" build it makes a library through the App (the songs of test-songs/ and generated songs
// of about 300 KB, imported on the backup page, and two folders written into the v4 store as the
// App writes them), downloads a backup, and keeps the browser's profile. Each case then starts
// from a copy of that profile:
//   upgrade   the "after" build opens it and moves it. The backup downloaded afterwards equals the
//             one from before, song by song; every moved song equals its v4 record, in the v4
//             order; the v4 stores are record for record what they were. Then the "before" build
//             is served again: it says it is out of date and writes nothing, and its Update button
//             reaches the "after" build.
//   halfway   the page is closed partway through the move, then opened again: the move goes on
//             from where it was, and the result is the same.
//   two-tabs  a tab of the "before" build stays open on a song in the Composer. The "after" tab
//             shows "Close the App's other tabs" and changes nothing (also after a hard reload,
//             which leaves it with no service worker controller; and, for a build under a base
//             path, when opened at the base address with no trailing slash). The old tab's save
//             completes. When the old tab closes, the new one moves the library by itself, the
//             saved song included.
//   missing   reading the version of a database that does not exist leaves none behind.
//   odd-songs songs written raw into the v4 store, as older builds stored them: every stored
//             version of a recorded song, a composed song and a VSRG chart (test/fixtures), the
//             oldest format (test-songs/), and the odd ones: no id, an empty id, a number as id,
//             two songs sharing an id, a stray `_light`, an own `undefined`, a record that is no
//             song at all. Each is moved once, in order, with nothing changed but what the plan
//             names (the id rule, `folderId`, `type`); then an old composed song is opened in the
//             Composer and saved.
//   full-disk (Chromium) the site's storage is capped so that the move runs out of space partway:
//             the notice says there is not enough free space, nothing is skipped, and with the
//             cap lifted Try again finishes the move.
//   covers    (Chromium) a phone held upright: the covers are drawn over the screen that asks to
//             turn the device. Screenshots are kept in the work folder.
// Songs are compared by a digest of a canonical form (keys sorted), computed in the page, so a
// library of 30 MB never crosses to this process.
//
// How to run it:
//   1. Build both versions of one game. In a checkout of the commit before phase 2 and in this
//      one: pnpm run build:sky (the build lands in build/skyMusic). A build under a base path
//      (pnpm run build:genshin-no-root, in build/genshinMusic) works too, with --base.
//   2. Get Playwright outside this repo, as scripts/bench/saveCost.mjs's header says.
//   3. From this repo's root:
//        PLAYWRIGHT_MODULE=~/playwright-bench/node_modules/playwright/index.mjs \
//          node scripts/bench/upgradeFromV4.mjs --game sky \
//            --before ../before/build/skyMusic --after build/skyMusic
//
// Options:
//   --game <id>        the game, a folder of src/lib/games (default sky)
//   --before <folder>  the built App from before phase 2
//   --after <folder>   the built App with phase 2 (default build/<game>Music)
//   --base <path>      the base path both were built under, e.g. /genshinMusic (default: none)
//   --songs <n>        generated songs (default 100)
//   --columns <n>      columns of the smallest generated song; 11000 is about 300 KB stored
//   --cases <list>     comma separated: upgrade,halfway,two-tabs,missing,odd-songs,full-disk,covers
//                      (default: all)
//   --raw-songs <n>    more songs, written raw into the v4 store as copies of a generated one: a
//                      large library without a large import (default 0)
//   --no-backup        do not download and compare backups (a very large library's backup does
//                      not fit a page's memory)
//   --throttle <rate>  (Chromium) slow the page's processor while it moves the songs, 4 = four
//                      times slower (default 1, none)
//   --port <port>      the local port (default 8660). Keep it: the profile belongs to the origin.
//   --work <folder>    where profiles, downloads and screenshots go (default: a temporary folder)
//   --browser <name>   chromium (default) or firefox. In Firefox the hard reload of the two-tabs
//                      case is left out: only Chromium's own protocol can ask for one.
//   --executable <path>  the browser to launch, when Playwright's own is not installed
// Environment: PLAYWRIGHT_MODULE as for saveCost.mjs; BROWSER_PATH (or CHROMIUM_PATH) for --executable.
//
// It changes nothing in the repo, and stops its server when it ends. It exits 1 when a case fails.

import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
const ALL_CASES = ['upgrade', 'halfway', 'two-tabs', 'missing', 'odd-songs', 'full-disk', 'covers'];
/** The cases only Chromium's own protocol can run: left out, with a note, in another browser. */
const CHROMIUM_CASES = ['full-disk', 'covers'];

const SETTLE_MS = 4000; // a prerendered page's listeners attach well after `load`
const IMPORT_TIMEOUT_MS = 15 * 60_000;
const IMPORT_QUIET_MS = 8000;
const MOVE_TIMEOUT_MS = 10 * 60_000;
const COVER_TIMEOUT_MS = 60_000;
const SAVE_TIMEOUT_MS = 30_000;

const TEXT = {
  waiting: "Close the App's other tabs",
  moving: 'Updating your songs',
  newer: 'This version is out of date',
  failed: 'could not finish',
  noSpace: 'Not enough free space',
  readFailed: "Couldn't load your songs",
};

class BenchError extends Error {}

function readOptions() {
  const { values } = parseArgs({
    options: {
      game: { type: 'string', default: 'sky' },
      before: { type: 'string' },
      after: { type: 'string' },
      base: { type: 'string', default: '' },
      songs: { type: 'string', default: '100' },
      columns: { type: 'string', default: '11000' },
      cases: { type: 'string', default: ALL_CASES.join(',') },
      throttle: { type: 'string', default: '1' },
      'raw-songs': { type: 'string', default: '0' },
      'no-backup': { type: 'boolean', default: false },
      port: { type: 'string', default: '8660' },
      work: { type: 'string' },
      browser: { type: 'string', default: 'chromium' },
      executable: { type: 'string' },
    },
  });
  const game = readGame(values.game);
  if (!values.before) throw new BenchError('--before <folder>: the built App from before phase 2');
  const cases = values.cases.split(',').map((name) => name.trim());
  const unknown = cases.filter((name) => !ALL_CASES.includes(name));
  if (unknown.length > 0) throw new BenchError(`unknown case: ${unknown.join(', ')}`);
  const base = values.base.replace(/\/$/, '');
  const options = {
    game,
    base,
    before: path.resolve(values.before),
    after: path.resolve(values.after ?? path.join(REPO, 'build', `${game.id}Music`)),
    songs: Number(values.songs),
    rawSongs: Number(values['raw-songs']),
    backup: !values['no-backup'],
    throttle: Number(values.throttle),
    columns: Number(values.columns),
    cases,
    port: Number(values.port),
    work: path.resolve(values.work ?? fs.mkdtempSync(path.join(os.tmpdir(), 'upgrade-from-v4-'))),
    browser: values.browser,
    executable:
      values.executable ??
      process.env.BROWSER_PATH ??
      (values.browser === 'chromium' ? process.env.CHROMIUM_PATH : undefined),
  };
  for (const app of [options.before, options.after]) checkBuiltApp(app, game, base);
  fs.mkdirSync(options.work, { recursive: true });
  return options;
}

function readGame(id) {
  const file = path.join(REPO, 'src', 'lib', 'games', id, 'game.json');
  if (!fs.existsSync(file)) throw new BenchError(`no game "${id}": ${file} does not exist`);
  const game = JSON.parse(fs.readFileSync(file, 'utf8'));
  return {
    id: game.id,
    storageId: game.storageId,
    notesPerColumn: game.notes.perColumn,
    instrument: game.instruments.list[0],
  };
}

function checkBuiltApp(app, game, base) {
  const needed = ['index.html', 'backup.html', 'composer.html', '_app', 'service-worker.js'];
  const missing = needed.filter((entry) => !fs.existsSync(path.join(app, entry)));
  if (missing.length > 0) {
    throw new BenchError(`${app} is not a production build (missing ${missing.join(', ')})`);
  }
  // scripts/packageWorker.js writes the base path a build was made for beside its Worker.
  const info = path.join(path.dirname(app), 'workers', path.basename(app), 'build.json');
  const built = fs.existsSync(info) ? JSON.parse(fs.readFileSync(info, 'utf8')).basePath : '';
  if (built !== base) {
    throw new BenchError(`${app} was built under "${built}", not "${base}": pass --base ${built}`);
  }
  if (!fs.existsSync(path.join(app, 'assets', 'audio', game.id))) {
    throw new BenchError(`${app} is not a build of ${game.id}`);
  }
}

// ---------------------------------------------------------------------------------------------
// The songs: seeded, the same on every run (saveCost.mjs's generator)

function seeded(seed) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

/** A composed song in the old importable format, which the App converts as it imports. */
function composedSong(game, name, columnCount) {
  const random = seeded(columnCount);
  const columns = [];
  for (let i = 0; i < columnCount; i++) {
    const noteCount = Math.floor(random() * 5);
    const used = new Set();
    const notes = [];
    for (let k = 0; k < noteCount; k++) {
      const index = Math.floor(random() * game.notesPerColumn);
      if (used.has(index)) continue;
      used.add(index);
      let layers = '';
      for (let l = 0; l < 3; l++) layers += random() < 0.4 ? '1' : '0';
      if (!layers.includes('1')) layers = '1' + layers.slice(1);
      notes.push([index, layers]);
    }
    columns.push([i % 16 === 0 ? 1 : 0, notes]);
  }
  const breakpoints = [];
  for (let i = 0; i < columnCount; i += 64) breakpoints.push(i);
  return {
    data: { isComposed: true, isComposedVersion: true, appName: game.storageId },
    name,
    bpm: 220,
    pitch: 'C',
    breakpoints,
    instruments: Array(3).fill(game.instrument),
    columns,
  };
}

const BIG_PREFIX = 'upgrade big ';
const SMALL_NAME = 'upgrade small';

/**
 * One small song (the one the two-tabs case opens in the Composer) and `count` big ones, each of
 * its own length: a song's notes are seeded by its length, and the App's import skips a song
 * whose notes are already stored.
 */
function writeSongsFile(options) {
  const songs = [composedSong(options.game, SMALL_NAME, 300)];
  for (let i = 0; i < options.songs; i++) {
    songs.push(composedSong(options.game, BIG_PREFIX + i, options.columns + i * 7));
  }
  const names = songs.map((song) => song.name);
  // The backup page takes one file: the songs of test-songs/ (every format and kind the App has
  // written, some of another game) go in the same one, after the generated songs.
  const extra = testSongs();
  const file = path.join(options.work, `songs-${songs.length + extra.length}.json`);
  fs.writeFileSync(file, JSON.stringify([...songs, ...extra]));
  return { file, names, extra: extra.length };
}

function testSongs() {
  const dir = path.join(REPO, 'test-songs');
  const songs = [];
  for (const name of fs.readdirSync(dir).filter((entry) => entry.endsWith('.json'))) {
    const content = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
    songs.push(...(Array.isArray(content) ? content : [content]));
  }
  return songs;
}

// ---------------------------------------------------------------------------------------------
// Serving the builds on one origin. Not `serve -s`: each route has its own prerendered <route>.html.

const CONTENT_TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain',
  '.xml': 'application/xml',
};

const BLANK = '/__blank';

/**
 * One server whose build can be swapped (`use`). The build in use answers everything. A build
 * used before still answers its hashed files under /_app/immutable/, as a tab of that build that
 * is still open may ask for a chunk it has not loaded yet. `${base}/__blank` is a page of the
 * origin that is not the App, to read the database from without opening it through the App.
 */
function startServer(port, base) {
  let roots = [];
  const server = http.createServer((request, response) => {
    let pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    if (base) {
      if (pathname === base) pathname = '/';
      else if (pathname.startsWith(`${base}/`)) pathname = pathname.slice(base.length);
      else pathname = null;
    }
    if (pathname === BLANK) {
      response.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store' });
      response.end('<!doctype html><title>blank</title><p>blank</p>');
      return;
    }
    const immutable = pathname !== null && pathname.startsWith('/_app/immutable/');
    for (const [age, root] of roots.entries()) {
      if (pathname === null || (age > 0 && !immutable)) break;
      for (const candidate of [pathname, `${pathname}.html`, path.join(pathname, 'index.html')]) {
        const file = path.join(root, candidate);
        if (!file.startsWith(root + path.sep)) continue;
        if (!fs.existsSync(file) || !fs.statSync(file).isFile()) continue;
        response.writeHead(200, {
          'content-type': CONTENT_TYPES[path.extname(file)] ?? 'application/octet-stream',
          // Nothing but the hashed files may be answered from the browser's own cache: the next
          // load must reach the build that is in use now.
          'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-store',
        });
        fs.createReadStream(file).pipe(response);
        return;
      }
    }
    response.writeHead(404, { 'cache-control': 'no-store' });
    response.end('not found');
  });
  return new Promise((resolve, reject) => {
    server.once('error', (error) =>
      reject(new BenchError(`cannot serve on port ${port}: ${error.message}`))
    );
    server.listen(port, '127.0.0.1', () =>
      resolve({
        use(root) {
          roots = [root, ...roots.filter((other) => other !== root)];
        },
        close: () => new Promise((done) => server.close(done)),
      })
    );
  });
}

// ---------------------------------------------------------------------------------------------
// Playwright, from outside the repo

async function loadPlaywright() {
  try {
    return await import('playwright');
  } catch {
    // not installed here, which is expected: try PLAYWRIGHT_MODULE
  }
  const given = process.env.PLAYWRIGHT_MODULE;
  if (given) {
    let file = path.resolve(given.replace(/^~(?=\/)/, os.homedir()));
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.mjs');
    try {
      return await import(pathToFileURL(file).href);
    } catch (error) {
      throw new BenchError(`PLAYWRIGHT_MODULE=${given} could not be imported: ${error.message}`);
    }
  }
  throw new BenchError(
    'Playwright is not installed in this repo (and is not to be added to it): see the header of ' +
      'scripts/bench/saveCost.mjs, then set PLAYWRIGHT_MODULE'
  );
}

// ---------------------------------------------------------------------------------------------
// In the page: the database read raw, with no version, so that reading changes nothing. Every
// connection closes itself when another one asks for a version change, so that a read never holds
// up the App's own open.

/** The database's version, and the move's record if there is one. */
async function stateInPage(name) {
  const settle = (request) =>
    new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  const listed = (await indexedDB.databases()).find((database) => database.name === name);
  if (!listed) return { exists: false, version: null, move: null, pending: false };
  let db;
  try {
    db = await Promise.race([
      settle(indexedDB.open(name)),
      new Promise((_, reject) => setTimeout(() => reject(new Error('pending')), 5000)),
    ]);
  } catch (error) {
    // An open with no version that does not answer waits behind a version change (F12).
    return { exists: true, version: listed.version, move: null, pending: String(error.message) };
  }
  db.onversionchange = () => db.close();
  try {
    let move = null;
    if (db.objectStoreNames.contains('meta')) {
      move = (await settle(db.transaction('meta').objectStore('meta').get('moveFromV4'))) ?? null;
    }
    return { exists: true, version: db.version, move, pending: false };
  } finally {
    db.close();
  }
}

/**
 * Every store of the database, record by record: its key and a digest of its canonical form
 * (keys sorted, `undefined` kept apart from a missing key). For the v4 stores the digest is of the
 * record without `_id`; for a moved song, of its details and notes joined; for a moved folder or
 * theme, of the value in its envelope.
 */
async function dumpInPage(name) {
  const settle = (request) =>
    new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  const canonical = (value) => {
    if (value === undefined) return 'u';
    if (value === null) return 'n';
    if (typeof value === 'number') return `#${Object.is(value, -0) ? '-0' : String(value)}`;
    if (typeof value === 'string') return JSON.stringify(value);
    if (typeof value === 'boolean') return value ? 't' : 'f';
    if (value instanceof Date) return `D${value.getTime()}`;
    if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
    if (typeof value === 'object') {
      const keys = Object.keys(value).sort();
      return `{${keys.map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
    }
    return `?${typeof value}`;
  };
  const digest = async (value) => {
    const text = canonical(value);
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    const hex = [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, '0'));
    return { digest: hex.join(''), bytes: text.length };
  };
  // A song without what the move may change (its id, a missing `type`, a missing `folderId`, a
  // stray `_light`): what must be the same before and after for every song, odd ones included.
  const loose = async (song) => {
    const rest = { ...song };
    delete rest.id;
    delete rest.type;
    delete rest._light;
    if (rest.folderId === undefined) rest.folderId = null;
    return (await digest(rest)).digest;
  };
  const listed = (await indexedDB.databases()).find((database) => database.name === name);
  if (!listed) return { exists: false };
  const db = await settle(indexedDB.open(name));
  db.onversionchange = () => db.close();
  try {
    const has = (store) => db.objectStoreNames.contains(store);
    const keysOf = (store) => settle(db.transaction(store).objectStore(store).getAllKeys());
    const get = (store, key) => settle(db.transaction(store).objectStore(store).get(key));
    const out = { exists: true, version: db.version, stores: [...db.objectStoreNames], v4: {} };
    for (const store of ['songs', 'folders', 'themes', 'translation']) {
      if (!has(store)) continue;
      out.v4[store] = [];
      for (const key of await keysOf(store)) {
        const { _id, ...value } = await get(store, key);
        out.v4[store].push({
          key: canonical(_id),
          id: value.id,
          name: value.name,
          ...(store === 'songs'
            ? {
                loose: await loose(value),
                plain:
                  typeof value.id === 'string' &&
                  value.id !== '' &&
                  value.folderId !== undefined &&
                  Boolean(value.type) &&
                  !('_light' in value),
              }
            : {}),
          ...(await digest(value)),
        });
      }
    }
    if (has('songDetails')) {
      out.songs = [];
      for (const key of await keysOf('songDetails')) {
        const details = await get('songDetails', key);
        const notes = await get('songNotes', key);
        out.songs.push({
          id: details.id,
          order: details.order,
          game: details.game,
          name: details.song?.name,
          fromV4: canonical(details.stored?.fromV4),
          revision: details.stored?.revision,
          hasNotes: notes !== undefined,
          type: details.song?.type,
          loose: await loose({ ...details.song, ...(notes?.fields ?? {}) }),
          ...(await digest({ ...details.song, ...(notes?.fields ?? {}) })),
        });
      }
      out.songs.sort((a, b) => a.order - b.order);
      out.orphanNotes =
        (await keysOf('songNotes')).length - out.songs.filter((song) => song.hasNotes).length;
      for (const [store, field] of [
        ['folderRecords', 'folder'],
        ['themeRecords', 'theme'],
      ]) {
        out[store] = [];
        for (const key of await keysOf(store)) {
          const record = await get(store, key);
          out[store].push({
            id: record.id,
            order: record.order,
            fromV4: canonical(record.fromV4),
            name: record[field]?.name,
            ...(await digest(record[field])),
          });
        }
        out[store].sort((a, b) => a.order - b.order);
      }
      out.move = (await get('meta', 'moveFromV4')) ?? null;
    }
    return out;
  } finally {
    db.close();
  }
}

/** Two folders written into the v4 store as the App writes them, with three songs put in them. */
async function seedFoldersInPage({ name, names }) {
  const settle = (request) =>
    new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  const db = await settle(indexedDB.open(name));
  try {
    const tx = db.transaction(['songs', 'folders'], 'readwrite');
    const ids = ['upgrade-folder-a', 'upgrade-folder-b'];
    for (const [index, id] of ids.entries()) {
      tx.objectStore('folders').add({
        type: 'folder',
        id,
        name: `Upgrade folder ${index + 1}`,
        filterType: 'date-created',
      });
    }
    const songs = await settle(tx.objectStore('songs').getAll());
    let put = 0;
    for (const song of songs) {
      const at = names.indexOf(song.name);
      if (at === -1) continue;
      tx.objectStore('songs').put({ ...song, folderId: ids[at % ids.length] });
      put++;
    }
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    return put;
  } finally {
    db.close();
  }
}

/**
 * What installedVersion.ts does for a database that does not exist, where `databases()` cannot
 * say: an open with no version, whose upgrade is aborted. Answers whether a database was left.
 */
async function missingDatabaseInPage(name) {
  const answer = await new Promise((resolve, reject) => {
    const request = indexedDB.open(name);
    let missing = false;
    request.onupgradeneeded = () => {
      missing = true;
      request.transaction.abort();
    };
    request.onsuccess = () => {
      request.result.close();
      resolve('exists');
    };
    request.onerror = (event) => {
      event.preventDefault();
      if (missing) resolve('missing');
      else reject(request.error);
    };
  });
  const left = (await indexedDB.databases()).find((database) => database.name === name);
  return { answer, left: left ? { version: left.version } : null };
}

// ---------------------------------------------------------------------------------------------
// Driving the App

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const keys = Object.keys(value).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

class Run {
  constructor(browserType, options, server) {
    this.browserType = browserType;
    this.options = options;
    this.server = server;
    this.origin = `http://127.0.0.1:${options.port}`;
    this.results = [];
    this.notes = [];
  }

  address(route = '/') {
    return `${this.origin}${this.options.base}${route}`;
  }

  check(group, what, passed, detail = '') {
    this.results.push({ group, what, passed, detail });
    console.log(`  ${passed ? 'ok  ' : 'FAIL'} ${what}${detail ? `: ${detail}` : ''}`);
    return passed;
  }

  note(text) {
    this.notes.push(text);
    console.log(`  note: ${text}`);
  }

  /** A browser on the profile `dir`, with a returning visitor's flag and a record of what pages show. */
  async open(dir, phone = false) {
    const context = await this.browserType.launchPersistentContext(dir, {
      ...(this.options.executable ? { executablePath: this.options.executable } : {}),
      ...(phone
        ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
        : { viewport: { width: 1280, height: 720 } }),
      acceptDownloads: true,
    });
    await context.addInitScript(
      ({ key, texts }) => {
        try {
          localStorage.setItem(key, 'true');
        } catch {
          // storage refused: the welcome card shows, the run still works
        }
        // What the page has shown, read by the script afterwards: the covers and the progress.
        const seen = { progress: [], texts: {}, heap: 0 };
        window.__upgradeSeen = seen;
        setInterval(() => {
          const text = document.body?.innerText ?? '';
          const heap = performance.memory?.usedJSHeapSize ?? 0;
          if (heap > seen.heap) seen.heap = heap;
          const match = text.match(/Song (\d+) of (\d+)/);
          if (match && seen.progress.at(-1) !== match[1]) seen.progress.push(match[1]);
          for (const [state, words] of Object.entries(texts)) {
            if (text.includes(words)) seen.texts[state] = (seen.texts[state] ?? 0) + 1;
          }
        }, 40);
      },
      { key: `${this.options.game.storageId}_Visited`, texts: TEXT }
    );
    return context;
  }

  /** A page of the profile. `slow`: its processor is slowed by --throttle (Chromium), from before it loads. */
  async page(context, route, label, slow = false) {
    const page = await context.newPage();
    if (slow && this.options.throttle > 1 && this.options.browser === 'chromium') {
      const cdp = await context.newCDPSession(page);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: this.options.throttle });
    }
    page.errors = [];
    page.logs = [];
    page.on('console', (message) => {
      page.logs.push(message.text());
      if (message.type() === 'error') page.errors.push(message.text());
    });
    page.on('pageerror', (error) => page.errors.push(`${label}: ${error.message}`));
    await page.goto(route.startsWith('http') ? route : this.address(route), { waitUntil: 'load' });
    return page;
  }

  state(page) {
    return page.evaluate(stateInPage, this.options.game.storageId);
  }

  dump(page) {
    return page.evaluate(dumpInPage, this.options.game.storageId);
  }

  /** Whether the page has shown, at any time since it loaded, one of the notices of a failure. */
  async failureShown(page) {
    const seen = await page.evaluate(() => window.__upgradeSeen?.texts ?? {});
    return ['failed', 'noSpace', 'readFailed'].filter((state) => seen[state] > 0);
  }

  shows(page, words) {
    return page.evaluate((text) => (document.body?.innerText ?? '').includes(text), words);
  }

  async waitForText(page, words, ms = COVER_TIMEOUT_MS) {
    try {
      await page.waitForFunction((text) => (document.body?.innerText ?? '').includes(text), words, {
        timeout: ms,
        polling: 100,
      });
      return true;
    } catch {
      return false;
    }
  }

  /** Answers "no" to a question over the page (the "update available" one), so that it is not in the way. */
  async dismissQuestions(page) {
    const asked = await page.evaluate(() => {
      const button = document.querySelector(
        '.prompt-overlay:not(.prompt-overlay-hidden) .prompt-button'
      );
      if (!button) return false;
      button.click();
      return true;
    });
    if (asked) await page.waitForTimeout(500);
    return asked;
  }

  /** Waits until the move is done, as the database itself says. Answers the seconds it took to see. */
  async waitMoved(page, label) {
    const started = Date.now();
    for (;;) {
      const state = await this.state(page).catch(() => null);
      if (state?.move?.done === true) return (Date.now() - started) / 1000;
      if (await this.shows(page, TEXT.failed).catch(() => false)) {
        throw new BenchError(`${label}: the update failed. ${page.errors.slice(0, 3).join(' | ')}`);
      }
      if (Date.now() - started > MOVE_TIMEOUT_MS) {
        throw new BenchError(
          `${label}: the move was not done after ${MOVE_TIMEOUT_MS / 1000} s: ${JSON.stringify(state)}`
        );
      }
      await page.waitForTimeout(250);
    }
  }

  async downloadBackup(page, file) {
    if (!this.options.backup) return null;
    if (!page.url().endsWith('/backup')) {
      await page.goto(this.address('/backup'), { waitUntil: 'load' });
      await page.waitForTimeout(SETTLE_MS);
    }
    await this.dismissQuestions(page);
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 120_000 }),
      page.evaluate((label) => {
        const buttons = [...document.querySelectorAll('button')];
        const button = buttons.find((each) => each.innerText.trim() === label);
        if (!button) throw new Error(`no "${label}" button on ${location.pathname}`);
        button.click();
      }, 'Download songs backup'),
    ]);
    await download.saveAs(file);
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  }

  /** Which of the two builds the page is: the one whose folder holds the page's start script. */
  async buildOf(page) {
    // Every hashed script the page names, in its markup or in its inline start script. Some are
    // the same file in both builds (a chunk the change did not touch): only the others tell.
    const scripts = await page.evaluate(() => [
      ...new Set(document.documentElement.outerHTML.match(/_app\/immutable\/[\w./-]+\.js/g) ?? []),
    ]);
    let before = 0;
    let after = 0;
    for (const script of scripts) {
      const inBefore = fs.existsSync(path.join(this.options.before, script));
      const inAfter = fs.existsSync(path.join(this.options.after, script));
      if (inAfter && !inBefore) after++;
      if (inBefore && !inAfter) before++;
    }
    return after > 0 && before === 0 ? 'after' : before > 0 && after === 0 ? 'before' : 'unknown';
  }

  screenshot(page, name) {
    const file = path.join(this.options.work, `${this.options.game.id}-${name}.png`);
    return page.screenshot({ path: file, animations: 'disabled' }).then(
      () => file,
      () => null
    );
  }

  // --- the library, made with the "before" build --------------------------------------------

  async makeLibrary() {
    const { options } = this;
    console.log(`\nMaking the library with the "before" build (${options.songs} generated songs)`);
    this.server.use(options.before);
    const profile = path.join(options.work, `${options.game.id}-profile-0`);
    fs.rmSync(profile, { recursive: true, force: true });
    const generated = writeSongsFile(options);
    const context = await this.open(profile);
    try {
      const page = await this.page(context, '/backup', 'library');
      await page.waitForTimeout(SETTLE_MS);
      await page.setInputFiles('input[type=file]', generated.file);
      const started = Date.now();
      let count = 0;
      let lastChange = Date.now();
      for (;;) {
        await page.waitForTimeout(1000);
        const now = (await page.evaluate(dumpCountInPage, options.game.storageId)) ?? 0;
        if (now !== count) lastChange = Date.now();
        count = now;
        if (count >= generated.names.length && Date.now() - lastChange > IMPORT_QUIET_MS) break;
        if (Date.now() - started > IMPORT_TIMEOUT_MS) {
          throw new BenchError(
            `the import stored ${count} songs in ${IMPORT_TIMEOUT_MS / 1000} s. ${page.errors.slice(0, 3).join(' | ')}`
          );
        }
      }
      const inFolders = [SMALL_NAME, `${BIG_PREFIX}0`, `${BIG_PREFIX}1`];
      await page.evaluate(seedFoldersInPage, { name: options.game.storageId, names: inFolders });
      if (options.rawSongs > 0) {
        const added = await page.evaluate(seedRawSongsInPage, {
          name: options.game.storageId,
          from: `${BIG_PREFIX}0`,
          count: options.rawSongs,
        });
        console.log(`  ${added} more songs written raw into the v4 store`);
      }
      await page.goto(this.address('/backup'), { waitUntil: 'load' });
      await page.waitForTimeout(SETTLE_MS);
      const backup = await this.downloadBackup(
        page,
        path.join(options.work, `${options.game.id}-backup-before.json`)
      );
      const dump = await this.dump(page);
      const bytes = dump.v4.songs.map((song) => song.bytes).sort((a, b) => a - b);
      console.log(
        `  ${dump.v4.songs.length} songs and ${dump.v4.folders.length} folders stored at version ${dump.version}` +
          ` (imported in ${Math.round((Date.now() - started) / 1000)} s; median song ${Math.round(bytes[bytes.length >> 1] / 1000)} KB)`
      );
      if (dump.version !== 4)
        throw new BenchError(
          `the "before" build left the database at version ${dump.version}, not 4`
        );
      return { profile, backup, dump, generated };
    } finally {
      await context.close();
    }
  }

  copyProfile(library, name) {
    const dir = path.join(this.options.work, `${this.options.game.id}-profile-${name}`);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.cpSync(library.profile, dir, { recursive: true });
    return dir;
  }

  // --- what every case checks of a moved library ---------------------------------------------

  checkMoved(group, before, after) {
    const v4 = before.v4.songs;
    const moved = after.songs ?? [];
    this.check(
      group,
      'the database is at version 10',
      after.version === 10,
      `version ${after.version}`
    );
    this.check(
      group,
      'every v4 song was moved, once',
      moved.length === v4.length,
      `${moved.length} of ${v4.length}`
    );
    const wrongOrder = v4.findIndex((song, index) => moved[index]?.fromV4 !== song.key);
    this.check(
      group,
      'the songs are in the v4 order',
      wrongOrder === -1,
      wrongOrder === -1 ? '' : `first at place ${wrongOrder + 1}`
    );
    const orders = moved.every((song, index) => song.order === index + 1);
    this.check(group, 'their places are 1, 2, 3…', orders);
    const byKey = new Map(moved.map((song) => [song.fromV4, song]));
    const different = v4.filter((song) => byKey.get(song.key)?.digest !== song.digest);
    this.check(
      group,
      'every moved song equals its v4 record (details and notes joined)',
      different.length === 0,
      different.length === 0
        ? `${v4.length} songs`
        : `${different.length} differ: ${different
            .slice(0, 3)
            .map((song) => song.name)
            .join(', ')}`
    );
    const idsKept = v4.filter((song) => byKey.get(song.key)?.id !== song.id);
    this.check(
      group,
      'every song kept its id',
      idsKept.length === 0,
      idsKept.length === 0 ? '' : `${idsKept.length} changed`
    );
    this.check(
      group,
      'no song is without its notes',
      moved.every((song) => song.hasNotes) && after.orphanNotes === 0
    );
    const games = moved.filter((song) => song.game !== this.options.game.storageId);
    this.note(
      `${group}: ${games.length} moved songs carry another game's name than ${this.options.game.storageId}`
    );
    for (const [store, records] of [
      ['folders', after.folderRecords],
      ['themes', after.themeRecords],
    ]) {
      const old = before.v4[store] ?? [];
      const same =
        records.length === old.length &&
        old.every(
          (value, index) =>
            records[index].fromV4 === value.key && records[index].digest === value.digest
        );
      this.check(
        group,
        `the ${store} are the v4 ones, in order`,
        same,
        `${records.length} of ${old.length}`
      );
    }
    this.checkV4Untouched(group, before, after);
  }

  checkV4Untouched(group, before, after) {
    for (const store of ['songs', 'folders', 'themes', 'translation']) {
      const was = canonicalJson(before.v4[store] ?? []);
      const is = canonicalJson(after.v4[store] ?? []);
      this.check(
        group,
        `the v4 ${store} store is record for record what it was`,
        was === is,
        `${(after.v4[store] ?? []).length} records`
      );
    }
  }

  checkBackups(group, before, after) {
    if (before === null || after === null) {
      this.note(`${group}: the backups were not downloaded (--no-backup)`);
      return;
    }
    this.check(
      group,
      'the two backups hold as many items',
      before.length === after.length,
      `${before.length} and ${after.length}`
    );
    const different = before.filter(
      (item, index) => canonicalJson(item) !== canonicalJson(after[index])
    );
    this.check(
      group,
      'the backup after the update equals the one before, item by item, in order',
      different.length === 0,
      different.length === 0
        ? `${before.length} items`
        : `${different.length} differ: ${different
            .slice(0, 3)
            .map((item) => item.name)
            .join(', ')}`
    );
  }

  // --- the cases ------------------------------------------------------------------------------

  async upgrade(library) {
    const group = 'upgrade';
    console.log('\nCase: upgrade');
    const { options } = this;
    this.server.use(options.after);
    const context = await this.open(this.copyProfile(library, group));
    try {
      const started = Date.now();
      const page = await this.page(context, '/', group, true);
      await this.waitMoved(page, group);
      const wall = (Date.now() - started) / 1000;
      const seen = await page.evaluate(() => window.__upgradeSeen);
      await this.screenshot(page, 'upgrade-after-move');
      const after = await this.dump(page);
      const move = after.move;
      this.check(group, 'the page is the "after" build', (await this.buildOf(page)) === 'after');
      this.checkMoved(group, library.dump, after);
      this.check(
        group,
        'the move skipped nothing',
        move.skipped.length === 0 && move.copied === library.dump.v4.songs.length,
        `copied ${move.copied}, skipped ${move.skipped.length}`
      );
      this.check(
        group,
        'the cover showed the progress',
        seen.progress.length > 1,
        `${seen.progress.length} changes seen`
      );
      const seconds = (move.finishedAt - move.startedAt) / 1000;
      this.note(
        `${group}: the move of ${move.copied} songs took ${seconds.toFixed(1)} s by its own record ` +
          `(${wall.toFixed(1)} s from opening the page), over ${move.visits} page load(s)`
      );
      if (seen.heap > 0) {
        this.note(
          `${group}: the page's JavaScript memory peaked at ${Math.round(seen.heap / 1e6)} MB during the move`
        );
      }
      if (options.throttle > 1)
        this.note(`${group}: the processor was slowed ${options.throttle} times`);
      await page.waitForTimeout(SETTLE_MS);
      const backup = await this.downloadBackup(
        page,
        path.join(options.work, `${options.game.id}-backup-after.json`)
      );
      this.checkBackups(group, library.backup, backup);
      this.check(
        group,
        'the page showed no failure',
        (await this.failureShown(page)).length === 0,
        page.errors.slice(0, 2).join(' | ')
      );
      await page.close();

      // An older build after the update.
      console.log('  then the "before" build again');
      this.server.use(options.before);
      const old = await this.page(context, '/', 'older build');
      const says = await this.waitForText(old, TEXT.newer);
      this.check(
        group,
        'the "before" build says it is out of date',
        says,
        `it is the "${await this.buildOf(old)}" build`
      );
      await this.screenshot(old, 'upgrade-older-build');
      await old.waitForTimeout(2000);
      const untouched = await this.dump(old);
      const same = canonicalJson(untouched) === canonicalJson(after);
      this.check(
        group,
        'and wrote nothing: every store is what it was',
        same && untouched.version === 10
      );
      this.server.use(options.after);
      await old.evaluate(() => document.querySelector('.storage-gate-update')?.click());
      const gone = await old
        .waitForFunction((text) => !(document.body?.innerText ?? '').includes(text), TEXT.newer, {
          timeout: 60_000,
          polling: 250,
        })
        .then(
          () => true,
          () => false
        );
      await old.waitForLoadState('load').catch(() => {});
      await old.waitForTimeout(SETTLE_MS);
      this.check(
        group,
        'its Update button reaches the "after" build',
        gone && (await this.buildOf(old)) === 'after',
        `now the "${await this.buildOf(old)}" build`
      );
      const final = await this.dump(old);
      this.check(
        group,
        'which reads the same songs',
        canonicalJson(final.songs) === canonicalJson(after.songs)
      );
    } finally {
      await context.close();
    }
  }

  async halfway(library) {
    const group = 'halfway';
    console.log('\nCase: halfway');
    const { options } = this;
    this.server.use(options.after);
    const context = await this.open(this.copyProfile(library, group));
    try {
      const total = library.dump.v4.songs.length;
      const page = await this.page(context, '/', group, true);
      // Close as soon as the move is under way and well short of its end.
      let at = null;
      const started = Date.now();
      while (Date.now() - started < MOVE_TIMEOUT_MS) {
        const state = await this.state(page).catch(() => null);
        const position = state?.move?.position ?? 0;
        if (state?.move?.done || position >= Math.floor(total * 0.25)) {
          at = state.move;
          break;
        }
        await page.waitForTimeout(20);
      }
      await page.close();
      const blank = await this.page(context, BLANK, 'blank');
      const stopped = await this.state(blank);
      await blank.close();
      const partway =
        stopped.move &&
        !stopped.move.done &&
        stopped.move.position > 0 &&
        stopped.move.position < total;
      this.check(
        group,
        'the page closed partway through the move',
        Boolean(partway),
        `at ${stopped.move?.position} of ${total} (seen at ${at?.position})`
      );
      const again = await this.page(context, '/', group, true);
      await this.waitMoved(again, group);
      const after = await this.dump(again);
      this.check(
        group,
        'the move went on over a second page load',
        after.move.visits === 2,
        `${after.move.visits} page loads`
      );
      this.check(
        group,
        'and went on from where it was',
        after.move.copied === total && after.move.skipped.length === 0,
        `copied ${after.move.copied}`
      );
      this.checkMoved(group, library.dump, after);
      await again.waitForTimeout(SETTLE_MS);
      const backup = await this.downloadBackup(
        again,
        path.join(options.work, `${options.game.id}-backup-halfway.json`)
      );
      this.checkBackups(group, library.backup, backup);
    } finally {
      await context.close();
    }
  }

  async twoTabs(library) {
    const group = 'two-tabs';
    console.log('\nCase: two-tabs');
    const { options } = this;
    this.server.use(options.before);
    const context = await this.open(this.copyProfile(library, group));
    try {
      const small = library.dump.v4.songs.find((song) => song.name === SMALL_NAME);
      const old = await this.page(
        context,
        `/composer?songId=${encodeURIComponent(small.id)}`,
        'old tab'
      );
      await old.waitForSelector('.has-save-state', { timeout: 60_000 });
      await old.waitForTimeout(SETTLE_MS);
      this.check(
        group,
        'the old tab is the "before" build',
        (await this.buildOf(old)) === 'before'
      );
      const controlled = await old.evaluate(() => navigator.serviceWorker?.controller !== null);
      this.note(`${group}: the old tab ${controlled ? 'has' : 'has no'} service worker controller`);
      if (!controlled) {
        // The first visit of a profile is not controlled yet; a second load is.
        await old.reload({ waitUntil: 'load' });
        await old.waitForSelector('.has-save-state', { timeout: 60_000 });
        await old.waitForTimeout(SETTLE_MS);
      }

      this.server.use(options.after);
      // A build under a base path is opened at the base address itself, with no trailing slash (F21).
      const home = options.base ? `${this.origin}${options.base}` : this.address('/');
      const fresh = await this.page(context, home, 'new tab', true);
      const covered = await this.waitForText(fresh, TEXT.waiting);
      this.check(
        group,
        `the new tab (${home}) says to close the other tabs`,
        covered,
        `it is the "${await this.buildOf(fresh)}" build`
      );
      await this.screenshot(fresh, 'two-tabs-waiting');
      let state = await this.state(old);
      this.check(
        group,
        'and has asked for no version change',
        state.version === 4 && state.pending === false,
        `version ${state.version}, pending ${state.pending}`
      );

      // The same after a hard reload, which leaves the tab with no service worker controller.
      if (options.browser === 'chromium') {
        const cdp = await context.newCDPSession(fresh);
        // A mark on the document that is about to go: once it is gone, the page is the reloaded one.
        await fresh.evaluate(() => (window.__beforeHardReload = true));
        const loaded = fresh.waitForEvent('load');
        await cdp.send('Page.reload', { ignoreCache: true });
        await loaded;
        await fresh.waitForFunction(() => window.__beforeHardReload === undefined);
        const coveredAgain = await this.waitForText(fresh, TEXT.waiting);
        const uncontrolled = await fresh.evaluate(
          () => navigator.serviceWorker?.controller === null
        );
        this.check(
          group,
          'hard-reloaded, with no controller, it still says so',
          coveredAgain && uncontrolled,
          uncontrolled ? 'no controller' : 'the tab still had a controller'
        );
        state = await this.state(old);
        this.check(
          group,
          'and still no version change',
          state.version === 4 && state.pending === false,
          `version ${state.version}, pending ${state.pending}`
        );
      } else {
        this.note(
          `${group}: the hard reload was not run: only Chromium's protocol can ask for one`
        );
      }

      // The old tab's save completes while the new one waits.
      await old.bringToFront();
      for (const key of ['q', 'w', 'e', 'y', 'u', 'i'])
        await old.keyboard.press(key).catch(() => {});
      const saved = old.waitForEvent('console', {
        predicate: (message) => message.text().startsWith('song saved:'),
        timeout: SAVE_TIMEOUT_MS,
      });
      await old.evaluate(() => document.querySelector('.has-save-state').click());
      const didSave = await saved.then(
        () => true,
        () => false
      );
      this.check(
        group,
        "the old tab's save completes",
        didSave,
        old.errors.slice(0, 2).join(' | ')
      );
      const afterSave = await this.dump(old);
      const record = afterSave.v4.songs.find((song) => song.id === small.id);
      this.check(group, "the save changed the song's v4 record", record.digest !== small.digest);
      this.check(group, 'the database is still at version 4', afterSave.version === 4);

      await old.close();
      await this.waitMoved(fresh, group);
      const after = await this.dump(fresh);
      this.check(
        group,
        'with the old tab closed, the new tab moved the library by itself',
        after.move.done === true
      );
      this.checkMoved(group, afterSave, after);
      const seen = await fresh.evaluate(() => window.__upgradeSeen);
      this.note(
        `${group}: the new tab showed ${Object.keys(seen.texts).join(', ') || 'no cover'} after its reload`
      );
      this.check(
        group,
        'the new tab showed no failure',
        (await this.failureShown(fresh)).length === 0,
        fresh.errors.slice(0, 2).join(' | ')
      );
    } finally {
      await context.close();
    }
  }

  async oddSongs(library) {
    const group = 'odd-songs';
    console.log('\nCase: odd-songs');
    const { options } = this;
    this.server.use(options.after);
    const context = await this.open(this.copyProfile(library, group));
    try {
      // Written from a page of the origin that is not the App, so that no build reads them first:
      // the build from before gives ids as it lists, and hangs on some of these (plan F17).
      const blank = await this.page(context, BLANK, 'blank');
      const records = oddRecords(options);
      await blank.evaluate(seedOddSongsInPage, { name: options.game.storageId, records });
      const before = await this.dump(blank);
      await blank.close();
      const added = before.v4.songs.length - library.dump.v4.songs.length;
      this.check(
        group,
        'the odd songs are in the v4 store',
        added === records.length,
        `${added} of ${records.length}`
      );

      const page = await this.page(context, '/', group, true);
      await this.waitMoved(page, group);
      const after = await this.dump(page);
      const v4 = before.v4.songs;
      const moved = after.songs ?? [];
      this.check(
        group,
        'every v4 song was moved, once',
        moved.length === v4.length,
        `${moved.length} of ${v4.length}`
      );
      const wrongOrder = v4.findIndex((song, index) => moved[index]?.fromV4 !== song.key);
      this.check(
        group,
        'in the v4 order, at places 1, 2, 3…',
        wrongOrder === -1 && moved.every((song, index) => song.order === index + 1)
      );
      const byKey = new Map(moved.map((song) => [song.fromV4, song]));
      const changed = v4.filter((song) => byKey.get(song.key)?.loose !== song.loose);
      this.check(
        group,
        'nothing of any song changed but its id, a missing type and a missing folder',
        changed.length === 0,
        changed.length === 0
          ? `${v4.length} songs`
          : `${changed.length} differ: ${changed
              .slice(0, 4)
              .map((song) => song.name)
              .join(', ')}`
      );
      // A song keeps its id when it is a non-empty string and no earlier song had it.
      const usable = (song) => typeof song.id === 'string' && song.id !== '';
      const firstWithId = new Map();
      for (const song of v4) {
        if (usable(song) && !firstWithId.has(song.id)) firstWithId.set(song.id, song.key);
      }
      const keepsId = (song) => usable(song) && firstWithId.get(song.id) === song.key;
      const keepers = v4.filter((song) => song.plain && keepsId(song));
      const exact = keepers.filter((song) => byKey.get(song.key)?.digest !== song.digest);
      this.check(
        group,
        'a song with an id of its own, a type and a folder is exactly its v4 record',
        exact.length === 0,
        exact.length === 0
          ? `${keepers.length} songs`
          : `${exact.length} differ: ${exact
              .slice(0, 4)
              .map((song) => song.name)
              .join(', ')}`
      );
      const ids = moved.map((song) => song.id);
      this.check(
        group,
        'every moved song has an id, and no two share one',
        ids.every((id) => typeof id === 'string' && id !== '') && new Set(ids).size === ids.length
      );
      const wrongIds = v4.filter((song) => (byKey.get(song.key)?.id === song.id) !== keepsId(song));
      this.check(
        group,
        'a song keeps its id when it is its own, and gets a new one when it has none or another song had it first',
        wrongIds.length === 0,
        wrongIds.length === 0
          ? `${v4.filter(keepsId).length} kept, ${v4.length - v4.filter(keepsId).length} given one`
          : wrongIds.map((song) => song.name).join(', ')
      );
      this.check(
        group,
        'the move skipped nothing',
        after.move.skipped.length === 0 && after.move.copied === v4.length,
        `copied ${after.move.copied}, skipped ${after.move.skipped.length}; ids given ${after.move.generatedIds}, repaired ${after.move.repairedIds}`
      );
      this.check(
        group,
        'no song is without its notes',
        moved.every((song) => song.hasNotes) && after.orphanNotes === 0
      );
      this.checkV4Untouched(group, before, after);
      this.check(
        group,
        'the page showed no failure',
        (await this.failureShown(page)).length === 0,
        page.errors.slice(0, 2).join(' | ')
      );

      // An old composed song opens in the Composer and saves.
      const old = moved.find((song) => song.name === 'Odd composed-song');
      const composer = await this.page(
        context,
        `/composer?songId=${encodeURIComponent(old.id)}`,
        'composer'
      );
      const opened = await composer.waitForSelector('.has-save-state', { timeout: 60_000 }).then(
        () => true,
        () => false
      );
      await composer.waitForTimeout(SETTLE_MS);
      const saved = composer.waitForEvent('console', {
        predicate: (message) => message.text().startsWith('song saved:'),
        timeout: SAVE_TIMEOUT_MS,
      });
      if (opened) await composer.evaluate(() => document.querySelector('.has-save-state').click());
      const didSave =
        opened &&
        (await saved.then(
          () => true,
          () => false
        ));
      this.check(
        group,
        'a composed song of the oldest stored version opens in the Composer and saves',
        didSave,
        composer.errors.slice(0, 2).join(' | ')
      );
      const final = await this.dump(composer);
      const untouched = final.songs
        .filter((song) => song.id !== old.id)
        .every((song) => byKey.get(song.fromV4)?.digest === song.digest);
      const rewritten = final.songs.find((song) => song.id === old.id);
      this.check(
        group,
        'the save wrote that song and no other',
        untouched && rewritten?.revision === 1 && rewritten.hasNotes,
        `revision ${rewritten?.revision}`
      );
    } finally {
      await context.close();
    }
  }

  async fullDisk(library) {
    console.log('\nCase: full-disk');
    await this.fullDiskRun(library, null);
    // Partway: the cap must leave room for some songs and not for all. The browser counts the
    // space a site uses coarsely (and late), so the room is searched for: more when the move
    // could not begin, less when it finished.
    const bytes = library.dump.v4.songs.reduce((sum, song) => sum + song.bytes, 0);
    let low = 0;
    let high = null;
    let room = bytes * 0.25;
    for (let attempt = 1; attempt <= 7; attempt++) {
      const got = await this.fullDiskRun(library, Math.round(room));
      if (got === 'partway') return;
      if (got === 'start') low = room;
      else high = room;
      room = high === null ? room * 2 : (low + high) / 2;
    }
    this.note(
      'full-disk, partway: not reached in 7 tries: the browser counts the space used too coarsely for the cap to land between two songs'
    );
  }

  /**
   * One run with the site's storage capped, from before the App opens: at half of what the site
   * already uses (`room` null: no write can succeed, so the open or the move's first step fails),
   * or at what it uses plus `room` bytes (the move is meant to run out partway). Answers where the
   * move stopped: 'start', 'partway' or 'finished'. With `room` given, only a stop partway is
   * checked: the other two mean the cap missed, and the caller tries another.
   */
  async fullDiskRun(library, room) {
    const partway = room !== null;
    const group = partway ? 'full-disk, partway' : 'full-disk, from the start';
    const { options } = this;
    const total = library.dump.v4.songs.length;
    this.server.use(options.after);
    const context = await this.open(
      this.copyProfile(library, partway ? 'full-partway' : 'full-start')
    );
    try {
      // The cap lasts as long as the session that set it: this page stays open under the case.
      // On about:blank, not on the App's origin: a page of the origin counts as another tab of
      // the App, and the new tab would wait for it to close.
      const holder = await context.newPage();
      const cdp = await context.newCDPSession(holder);
      const { usage } = await cdp.send('Storage.getUsageAndQuota', { origin: this.origin });
      await cdp.send('Storage.overrideQuotaForOrigin', {
        origin: this.origin,
        quotaSize: partway ? usage + room : Math.max(1, Math.floor(usage / 2)),
      });
      const page = await this.page(context, '/', group, true);
      const outcome = await Promise.race([
        this.waitForText(page, TEXT.noSpace, 180_000).then((said) => (said ? 'stopped' : 'silent')),
        this.waitMoved(page, group).then(
          () => 'finished',
          () => 'silent'
        ),
      ]);
      const stopped = await this.state(page);
      const position = stopped.move?.position ?? 0;
      if (partway && (outcome === 'finished' || stopped.move?.done || position === 0)) {
        const where = outcome === 'finished' || stopped.move?.done ? 'finished' : 'start';
        console.log(
          `  (a cap with room for ${Math.round(room / 1e6)} MB: the move ${where === 'start' ? 'could not begin' : 'finished'}; trying another)`
        );
        return where;
      }
      await this.screenshot(page, partway ? 'full-disk-partway' : 'full-disk-start');
      const seen = await page.evaluate(() => window.__upgradeSeen?.texts ?? {});
      this.check(
        group,
        'the page says there is not enough free space',
        outcome === 'stopped',
        outcome === 'stopped'
          ? ''
          : `it showed ${JSON.stringify(seen)}; ${page.errors.slice(0, 2).join(' | ')}`
      );
      if (partway) {
        this.check(
          group,
          'the move stopped partway',
          !stopped.move?.done && position > 0 && position < total,
          `at ${position} of ${total}, with room for ${Math.round(room / 1e6)} MB`
        );
      } else {
        this.check(
          group,
          'nothing was moved',
          !stopped.move?.done && position === 0,
          `version ${stopped.version}, ${stopped.move ? `at ${position} of ${total}` : 'the move had not begun'}`
        );
      }
      this.check(group, 'no song was skipped for it', (stopped.move?.skipped ?? []).length === 0);
      const during = await this.dump(page);
      this.checkV4Untouched(group, library.dump, during);
      const songs = during.songs ?? [];
      this.check(
        group,
        'every song moved so far has both its records',
        songs.every((song) => song.hasNotes) && (during.orphanNotes ?? 0) === 0,
        `${songs.length} songs`
      );

      await cdp.send('Storage.overrideQuotaForOrigin', { origin: this.origin });
      await page.evaluate(() => document.querySelector('.storage-notice-retry')?.click());
      await this.waitMoved(page, group);
      const after = await this.dump(page);
      this.checkMoved(group, library.dump, after);
      this.check(
        group,
        'with space again, Try again finished the move, skipping nothing',
        after.move.skipped.length === 0 && after.move.copied === total,
        `copied ${after.move.copied}`
      );
      const gone = await page
        .waitForFunction((text) => !(document.body?.innerText ?? '').includes(text), TEXT.noSpace, {
          timeout: 15_000,
          polling: 250,
        })
        .then(
          () => true,
          () => false
        );
      this.check(group, 'and the notice went away', gone);
      return partway ? 'partway' : 'start';
    } finally {
      await context.close();
    }
  }

  async covers(library) {
    const group = 'covers';
    console.log('\nCase: covers');
    const { options } = this;
    this.server.use(options.before);
    const context = await this.open(this.copyProfile(library, group), true);
    try {
      const small = library.dump.v4.songs.find((song) => song.name === SMALL_NAME);
      const old = await this.page(
        context,
        `/composer?songId=${encodeURIComponent(small.id)}`,
        'old tab'
      );
      await old.waitForTimeout(SETTLE_MS * 2);
      if (!(await old.evaluate(() => navigator.serviceWorker?.controller !== null))) {
        await old.reload({ waitUntil: 'load' });
        await old.waitForTimeout(SETTLE_MS * 2);
      }
      this.server.use(options.after);
      // The Composer is a page that asks to turn the device.
      const fresh = await this.page(context, '/composer', 'new tab', true);
      const waiting = await this.waitForText(fresh, TEXT.waiting);
      const overWaiting = await fresh.evaluate(coverOverRotateInPage, TEXT.waiting);
      this.check(
        group,
        'held upright, the "close the other tabs" cover is drawn over the turn-your-device screen',
        waiting && overWaiting.rotate && overWaiting.onTop,
        JSON.stringify(overWaiting)
      );
      await this.screenshot(fresh, 'covers-waiting-upright');
      await old.close();
      const moving = await this.waitForText(fresh, TEXT.moving, 30_000);
      const overMoving = moving
        ? await fresh.evaluate(coverOverRotateInPage, TEXT.moving).catch(() => null)
        : null;
      await this.screenshot(fresh, 'covers-moving-upright');
      this.check(
        group,
        'and so is the "updating your songs" cover',
        Boolean(overMoving?.rotate && overMoving?.onTop),
        JSON.stringify(overMoving)
      );
      await this.waitMoved(fresh, group);
      await fresh.waitForTimeout(1500);
      const after = await fresh.evaluate(coverOverRotateInPage, TEXT.moving);
      this.check(
        group,
        'once the songs are moved the cover is gone and the turn-your-device screen is back',
        after.rotate && !after.found,
        JSON.stringify(after)
      );
      await this.screenshot(fresh, 'covers-after-upright');
    } finally {
      await context.close();
    }
  }

  async missing() {
    const group = 'missing';
    console.log('\nCase: missing');
    this.server.use(this.options.after);
    const profile = path.join(this.options.work, `${this.options.game.id}-profile-missing`);
    fs.rmSync(profile, { recursive: true, force: true });
    const context = await this.open(profile);
    try {
      const page = await this.page(context, BLANK, group);
      const { answer, left } = await page.evaluate(
        missingDatabaseInPage,
        'upgrade-no-such-database'
      );
      this.check(
        group,
        "the browser answers the open that installedVersion.ts makes as 'missing'",
        answer === 'missing',
        answer
      );
      this.check(
        group,
        'and none is left behind',
        left === null,
        left === null ? '' : `one at version ${left.version}`
      );
    } finally {
      await context.close();
    }
  }
}

/** `count` more songs in the v4 store: copies of the stored song named `from`, each with its own id and name. */
async function seedRawSongsInPage({ name, from, count }) {
  const settle = (request) =>
    new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  const db = await settle(indexedDB.open(name));
  try {
    const all = await settle(db.transaction('songs').objectStore('songs').getAll());
    const { _id, ...source } = all.find((song) => song.name === from);
    let added = 0;
    while (added < count) {
      const tx = db.transaction('songs', 'readwrite');
      for (let i = 0; i < 20 && added < count; i++, added++) {
        tx.objectStore('songs').add({
          ...source,
          id: `upgrade-raw-${added}`,
          name: `upgrade raw ${added}`,
          bpm: 100 + added,
        });
      }
      await new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    }
    return added;
  } finally {
    db.close();
  }
}

/** The records given, added to the v4 `songs` store as they are. */
async function seedOddSongsInPage({ name, records }) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open(name);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    const tx = db.transaction('songs', 'readwrite');
    for (const record of records) tx.objectStore('songs').add(record);
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

/**
 * Whether the turn-your-device screen is up, whether a cover with `words` is shown, and whether
 * the cover is what is drawn at the middle of its own heading (so, over that screen).
 */
function coverOverRotateInPage(words) {
  const rotate = document.querySelector('.rotate-screen');
  const rotateShown =
    rotate !== null &&
    getComputedStyle(rotate).display !== 'none' &&
    rotate.getBoundingClientRect().height > 0;
  const overlays = [...document.querySelectorAll('.prompt-overlay:not(.prompt-overlay-hidden)')];
  const cover = overlays.find((overlay) => overlay.innerText.includes(words));
  if (!cover) return { rotate: rotateShown, found: false, onTop: false };
  const heading =
    [...cover.querySelectorAll('*')].find(
      (node) => node.children.length === 0 && node.textContent.includes(words)
    ) ?? cover;
  const box = heading.getBoundingClientRect();
  const at = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  return {
    rotate: rotateShown,
    found: true,
    onTop: at !== null && cover.contains(at),
    inView: box.top >= 0 && box.bottom <= innerHeight,
  };
}

/**
 * Songs as older builds stored them, for the v4 store: every stored version test/fixtures holds of
 * each kind of song, the oldest format of test-songs/ (which has no id), and the shapes the move
 * has a rule for. Each has a name of its own.
 */
function oddRecords(options) {
  const fixtures = path.join(REPO, 'test', 'fixtures', options.game.storageId);
  const versions = [
    'composed-song',
    'composed-song-v4',
    'composed-song-v5',
    'recorded-song',
    'recorded-song-v3',
    'recorded-song-v4',
    'vsrg-song',
    'vsrg-song-v2',
    'vsrg-song-v3',
  ];
  const stored = (name) =>
    structuredClone(
      JSON.parse(fs.readFileSync(path.join(fixtures, `${name}.json`), 'utf8')).serialized
    );
  const records = versions.map((name) => ({
    ...stored(name),
    id: `odd-${name}`,
    name: `Odd ${name}`,
    folderId: null,
  }));
  for (const file of ['old-format-composed.json', 'old-format-recorded.json']) {
    const content = JSON.parse(fs.readFileSync(path.join(REPO, 'test-songs', file), 'utf8'));
    for (const [index, song] of (Array.isArray(content) ? content : [content]).entries()) {
      records.push({ ...song, name: `Odd ${file} ${index}` });
    }
  }
  const base = () => ({ ...stored('composed-song-v5'), folderId: null });
  const { id: _noId, type: _noType, folderId: _noFolder, ...bare } = base();
  records.push(
    { ...bare, name: 'Odd no id no type no folder' },
    { ...base(), id: '', name: 'Odd empty id' },
    { ...base(), id: 4242, name: 'Odd number id' },
    { ...base(), id: null, name: 'Odd null id' },
    { ...base(), id: 'odd-shared', name: 'Odd shared id, first' },
    { ...base(), id: 'odd-shared', name: 'Odd shared id, second' },
    { ...base(), id: 'odd-light', name: 'Odd stray light', _light: true },
    { ...base(), id: 'odd-undefined', name: 'Odd own undefined', leftover: undefined },
    {
      ...base(),
      id: 'odd-folder',
      name: 'Odd folder that is not there',
      folderId: 'no-such-folder',
    },
    {
      ...base(),
      id: 'odd-other-game',
      name: 'Odd unknown game',
      data: { ...base().data, appName: 'NotAGameOfThisApp' },
    },
    {
      ...stored('recorded-song-v4'),
      id: 'odd-leftover',
      name: 'Odd leftover columns',
      folderId: null,
      columns: [[0, [[1, '1']]]],
    },
    {
      id: 'odd-junk',
      name: 'Odd not a song',
      data: 'not a song',
      notes: 12,
      folderId: null,
      type: 'composed',
    }
  );
  return records;
}

/** How many songs are stored: the v4 store's count, read raw. */
async function dumpCountInPage(name) {
  const settle = (request) =>
    new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  if (!(await indexedDB.databases()).some((database) => database.name === name)) return 0;
  const db = await settle(indexedDB.open(name));
  try {
    if (!db.objectStoreNames.contains('songs')) return 0;
    return await settle(db.transaction('songs').objectStore('songs').count());
  } finally {
    db.close();
  }
}

async function main() {
  const options = readOptions();
  const browserType = (await loadPlaywright())[options.browser];
  if (!browserType) throw new BenchError(`no browser "${options.browser}": chromium or firefox`);
  const server = await startServer(options.port, options.base);
  const run = new Run(browserType, options, server);
  console.log(
    `Upgrade from v4: ${options.game.id} in ${options.browser}, base "${options.base}", in ${options.work}`
  );
  try {
    const needsLibrary = options.cases.some((name) => name !== 'missing');
    const library = needsLibrary ? await run.makeLibrary() : null;
    for (const name of options.cases) {
      try {
        if (name === 'upgrade') await run.upgrade(library);
        if (name === 'halfway') await run.halfway(library);
        if (name === 'two-tabs') await run.twoTabs(library);
        if (name === 'missing') await run.missing();
        if (CHROMIUM_CASES.includes(name) && options.browser !== 'chromium') {
          run.note(`${name}: not run: it needs Chromium's own protocol`);
          continue;
        }
        if (name === 'odd-songs') await run.oddSongs(library);
        if (name === 'full-disk') await run.fullDisk(library);
        if (name === 'covers') await run.covers(library);
      } catch (error) {
        run.check(name, 'the case ran to its end', false, error.message);
      }
    }
  } finally {
    await server.close();
  }
  const failed = run.results.filter((result) => !result.passed);
  fs.writeFileSync(
    path.join(options.work, `${options.game.id}-results.json`),
    JSON.stringify(
      { game: options.game.id, base: options.base, results: run.results, notes: run.notes },
      null,
      2
    )
  );
  console.log(`\n${run.results.length - failed.length} checks passed, ${failed.length} failed`);
  for (const result of failed)
    console.log(
      `  FAILED ${result.group}: ${result.what}${result.detail ? `: ${result.detail}` : ''}`
    );
  process.exitCode = failed.length > 0 ? 1 : 0;
}

main().catch((error) => {
  console.error(error instanceof BenchError ? `upgradeFromV4: ${error.message}` : error);
  process.exitCode = 1;
});
