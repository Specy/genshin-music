#!/usr/bin/env node
// What one Save in the Composer costs, measured in a production build in headless Chromium.
//
// Why: the songs' IndexedDB store has no index on `id`, so one save scans every stored song, three
// times (Composer's getSongById, updateEditedSong's getSongById, updateById). The cost grows with
// the number of songs stored, not with the song being saved. The local song storage refactor
// (docs/superpowers/plans/2026-12-09-local-song-storage-implementation.md) is meant to end that; this
// script measures it the same way before and after.
//
// What it does: it generates seeded composed songs (the same ones on every run) into a temporary
// folder, serves the built App, and runs two cases, each in a fresh browser with empty storage:
//   - 1 song stored: the measured song alone;
//   - 100 songs stored: 99 filler songs, then the measured song.
// The measured song is the same in both: 1,500 columns, 3 layers, about 41 KB as stored. For each
// case it imports the songs on /backup, waits until every one of them is stored, opens the measured
// song in /composer, clicks Save 3 times to warm up, then:
//   1. traces the main thread while the page sits idle (600 ms per save), then while Save is clicked
//      N times (default 20), 300 ms apart, each click waiting for the Composer's `song saved:` log;
//   2. clicks Save N times more under the sampling profiler and the sampling heap profiler, for the
//      functions that take the time and the memory allocated.
//
// How to run it, from a clean checkout:
//   1. pnpm install
//   2. Build one game: pnpm run build:genshin (or build:sky). The build lands in build/genshinMusic
//      (build/skyMusic), the folder this script reads by default.
//   3. Get Playwright, which is not a dependency of this repo, outside it:
//        mkdir -p ~/playwright-bench && cd ~/playwright-bench && npm init -y && npm i playwright
//        npx playwright install chromium
//   4. Run it from the repo's root:
//        PLAYWRIGHT_MODULE=~/playwright-bench/node_modules/playwright/index.mjs \
//          node scripts/bench/saveCost.mjs --game genshin
//
// Options:
//   --game <id>        the game, a folder of src/lib/games (default genshin)
//   --app <folder>     the built App (default build/<game>Music, where pnpm run build:<game> puts it)
//   --saves <n>        saves per pass (default 20)
//   --throttle <rate>  Chromium CPU throttling, 4 = four times slower (default 1, none)
//   --port <port>      the local port to serve the App on (default 8650)
//   --out <file>       also write every number to this JSON file
//   --chromium <path>  the Chromium to launch, when Playwright's own is not installed
// Environment:
//   PLAYWRIGHT_MODULE  Playwright's index.mjs (or its package folder), used when `import 'playwright'`
//                      does not resolve from this repo
//   CHROMIUM_PATH      the same as --chromium
//
// What the output means, per case:
//   CPU per save       main-thread busy time (every RunTask on the renderer's main thread) over the
//                      saves pass, minus the idle pass's busy rate times the same window, divided by
//                      the saves: what one save costs the main thread. The number to compare.
//   thread time        the same, from the time the thread actually ran (the trace's tdur): CPU per
//                      save counts a task's whole length, so it grows when other programs keep the
//                      machine busy; this one barely does. Far apart means the machine was busy:
//                      run again with it quiet.
//   wall per save      click to `song saved:` log, median and max
//   tasks over 50 ms   main-thread tasks long enough to drop frames, and the five longest
//   GC on main thread  minor and major collections over the saves pass, on the main thread
//   allocated per save bytes allocated, from the heap sampling (4 KB interval)
//   top self time      the functions with the most self time per save (names are minified: file:line
//                      points into the build's _app/immutable chunks)
//
// Numbers, CPU per save (headless Chromium, no throttle, the 41 KB song, Save clicked 20 times):
//   2026-12-09, before the storage refactor, Genshin, by the throwaway scripts this one replaces:
//     7 ms with 1 song stored, 515 ms with 77 songs stored (45 MB allocated per save). The 77 was
//     an import cut short: those scripts moved on as soon as the measured song was stored.
//   2026-12-10, before the storage refactor, Genshin (build of 97168dd6), this script:
//     1 song stored: 7.3 ms (thread time 7.0 ms), 1.9 MB allocated, wall median 10 ms;
//     100 songs stored: 113.8 ms (thread time 112.2 ms), 56 MB allocated, wall median 182 ms,
//     no task over 50 ms. An earlier run the same day: 5.8 ms and 109 ms. Sky's build: 7.8 ms
//     and 132 ms.
//   The 515 ms did not come back on 2026-12-10: this script on a build of 2026-12-09's code
//   (b75eeacf) gave 143 ms with 100 songs, and the throwaway scripts, rerun unchanged on today's
//   build, 89 ms with 91 songs. Their 2026-12-09 trace shows the main thread ran for only 54% of
//   its tasks' length, so the machine was busy that morning. Compare against the 2026-12-10 line.
//   2026-12-10, after phase 1 of the storage refactor (every caller on one storage interface, still
//   zangodb), Genshin, this script, one run: 1 song stored: 7.8 ms (thread time 7.3 ms), 2.0 MB;
//   100 songs stored: 75.5 ms (thread time 73.7 ms), 38 MB allocated, wall median 119 ms, no task
//   over 50 ms. A save scans the library twice now instead of three times.
//   2026-12-10, after phase 2 (each song stored as details and notes, through Dexie), Sky (the
//   builds at hand that day), this script, one run each on a machine busy with other work:
//     the phase 1 build: 1 song stored 6.0 ms (thread time 5.8 ms), 1.9 MB; 100 songs stored
//     74.4 ms (thread time 73.1 ms), 37.9 MB allocated, wall median 115 ms;
//     the phase 2 build: 1 song stored 3.4 ms (thread time 3.2 ms), 1.2 MB; 100 songs stored
//     5.6 ms (thread time 5.5 ms), 1.3 MB allocated, wall median 7 ms.
//   A save no longer reads the songs it does not save.
// These are one machine's numbers: compare runs made on the same machine, with it quiet.

import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const REPO = fileURLToPath(new URL('../../', import.meta.url));

const MEASURED_NAME = 'bench-save-cost';
const FILLER_PREFIX = 'bench-filler-';
const CASES = [
  { label: '1 song stored', fillers: 0 },
  { label: '100 songs stored', fillers: 99 },
];
const WARMUP_SAVES = 3;
const PAUSE_AFTER_SAVE_MS = 300;
const IDLE_MS_PER_SAVE = 600;
const SAVE_TIMEOUT_MS = 30_000;
const IMPORT_TIMEOUT_MS = 300_000;
const IMPORT_STALL_MS = 30_000;
const AFTER_BACKUP_LOAD_MS = 3000;
const AFTER_COMPOSER_READY_MS = 5000;
const TRACE_CATEGORIES =
  'devtools.timeline,disabled-by-default-devtools.timeline,v8,disabled-by-default-v8.gc,blink';

class BenchError extends Error {}

// ---------------------------------------------------------------------------------------------
// Arguments and the game

function readOptions() {
  const { values } = parseArgs({
    options: {
      game: { type: 'string', default: 'genshin' },
      app: { type: 'string' },
      saves: { type: 'string', default: '20' },
      throttle: { type: 'string', default: '1' },
      port: { type: 'string', default: '8650' },
      out: { type: 'string' },
      chromium: { type: 'string' },
    },
  });
  const saves = Number(values.saves);
  const throttle = Number(values.throttle);
  const port = Number(values.port);
  if (!Number.isInteger(saves) || saves < 1) throw new BenchError('--saves must be a whole number');
  if (!(throttle >= 1)) throw new BenchError('--throttle must be 1 or more');
  if (!Number.isInteger(port)) throw new BenchError('--port must be a port number');
  // The folder scripts/buildApp.js packages a game's build into (its GAMES map: <id>Music).
  const app = path.resolve(values.app ?? path.join(REPO, 'build', `${values.game}Music`));
  return {
    game: readGame(values.game),
    app,
    saves,
    throttle,
    port,
    out: values.out && path.resolve(values.out),
    chromium: values.chromium ?? process.env.CHROMIUM_PATH,
  };
}

/** What the songs and the page need from the game's own config, never branching on its id. */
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

function checkBuiltApp(app, game) {
  const needed = ['index.html', 'backup.html', 'composer.html', '_app', `assets/audio/${game.id}`];
  const missing = needed.filter((entry) => !fs.existsSync(path.join(app, entry)));
  if (missing.length > 0) {
    throw new BenchError(
      `${app} is not a production build of ${game.id} (missing ${missing.join(', ')}). ` +
        `Build it with: pnpm run build:${game.id}`
    );
  }
  // scripts/packageWorker.js writes the base path a build was made for beside its Worker; this
  // script serves the App at the root, so a build under a subpath (build:<game>-no-root) cannot run.
  const info = path.join(path.dirname(app), 'workers', path.basename(app), 'build.json');
  const basePath = fs.existsSync(info) ? JSON.parse(fs.readFileSync(info, 'utf8')).basePath : '';
  if (basePath) {
    throw new BenchError(
      `${app} was built under ${basePath}; build it at the root with: pnpm run build:${game.id}`
    );
  }
}

// ---------------------------------------------------------------------------------------------
// The songs: seeded, the same on every run (the 2026-12-09 generator; fillers now differ in length)

function seeded(seed) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

/** A composed song in the old importable format, which the App converts as it imports. */
function composedSong(game, name, columnCount, layerCount, notesPerColumn) {
  const random = seeded(columnCount);
  const columns = [];
  for (let i = 0; i < columnCount; i++) {
    const noteCount = Math.floor(random() * (notesPerColumn * 2 + 1));
    const used = new Set();
    const notes = [];
    for (let k = 0; k < noteCount; k++) {
      const index = Math.floor(random() * game.notesPerColumn);
      if (used.has(index)) continue;
      used.add(index);
      let layers = '';
      for (let l = 0; l < layerCount; l++) layers += random() < 0.4 ? '1' : '0';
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
    instruments: Array(layerCount).fill(game.instrument),
    columns,
  };
}

const MEASURED_COLUMNS = 1500;

function measuredSong(game) {
  return composedSong(game, MEASURED_NAME, MEASURED_COLUMNS, 3, 2);
}

/**
 * Songs of 200 to 2,000 columns, each of its own length: a song's notes are seeded by its length,
 * and the App's import skips a song whose notes are already stored, whatever its name.
 */
function fillerSongs(game, count) {
  const sizes = seeded(7);
  const taken = new Set([MEASURED_COLUMNS]);
  const songs = [];
  for (let i = 0; i < count; i++) {
    let columns = 200 + Math.floor(sizes() * 1800);
    while (taken.has(columns)) columns++;
    taken.add(columns);
    songs.push(composedSong(game, FILLER_PREFIX + i, columns, 3, 2));
  }
  return songs;
}

function writeSongsFile(dir, game, fillers) {
  const songs = [...fillerSongs(game, fillers), measuredSong(game)];
  const file = path.join(dir, `songs-${songs.length}.json`);
  fs.writeFileSync(file, JSON.stringify(songs));
  return { file, names: songs.map((song) => song.name) };
}

// ---------------------------------------------------------------------------------------------
// Serving the build. Not `serve -s`: each route has its own prerendered <route>.html.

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

function serve(root, port) {
  const server = http.createServer((request, response) => {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    for (const candidate of [pathname, `${pathname}.html`, path.join(pathname, 'index.html')]) {
      const file = path.join(root, candidate);
      if (!file.startsWith(root + path.sep)) continue;
      if (!fs.existsSync(file) || !fs.statSync(file).isFile()) continue;
      const type = CONTENT_TYPES[path.extname(file)] ?? 'application/octet-stream';
      response.writeHead(200, { 'content-type': type });
      fs.createReadStream(file).pipe(response);
      return;
    }
    response.writeHead(404);
    response.end('not found');
  });
  return new Promise((resolve, reject) => {
    server.once('error', (error) =>
      reject(new BenchError(`cannot serve on port ${port}: ${error.message}`))
    );
    server.listen(port, '127.0.0.1', () => resolve(server));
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
    'Playwright is not installed in this repo (and is not to be added to it). Install it elsewhere:\n' +
      '  mkdir -p ~/playwright-bench && cd ~/playwright-bench && npm init -y && npm i playwright\n' +
      '  npx playwright install chromium\n' +
      'then run this script with\n' +
      '  PLAYWRIGHT_MODULE=~/playwright-bench/node_modules/playwright/index.mjs'
  );
}

// ---------------------------------------------------------------------------------------------
// In the page: the songs in IndexedDB, read without knowing the App's database layout

/**
 * Of the names given, how many are stored (the most any one object store holds), and the id of
 * `measured`. A song's name is on its record, or, since the songs are stored as details and notes
 * (the refactor's phase 2), on the `song` of its details record.
 */
async function storedSongsInPage({ names, measured }) {
  const wanted = new Set(names);
  const request = (r) =>
    new Promise((resolve, reject) => {
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  let count = 0;
  let id = null;
  for (const { name } of await indexedDB.databases()) {
    const db = await request(indexedDB.open(name));
    try {
      for (const store of db.objectStoreNames) {
        const records = await request(db.transaction(store).objectStore(store).getAll());
        const found = new Set();
        for (const record of records) {
          const name = record?.name ?? record?.song?.name;
          if (!record || !wanted.has(name)) continue;
          found.add(name);
          if (name === measured && record.id) id = record.id;
        }
        count = Math.max(count, found.size);
      }
    } finally {
      db.close();
    }
  }
  return { count, id };
}

/** The measured song's stored size (every record with its id, in any store) and the songs stored. */
async function measuredRecordInPage(id) {
  const request = (r) =>
    new Promise((resolve, reject) => {
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  let bytes = 0;
  let version = null;
  let songCount = null;
  for (const { name } of await indexedDB.databases()) {
    const db = await request(indexedDB.open(name));
    try {
      for (const store of db.objectStoreNames) {
        const records = await request(db.transaction(store).objectStore(store).getAll());
        const own = records.filter((record) => record && record.id === id);
        if (own.length === 0) continue;
        bytes += own.reduce((sum, record) => sum + JSON.stringify(record).length, 0);
        version ??= own[0].version ?? own[0].song?.version ?? null;
        if (own.some((record) => record.name ?? record.song?.name)) songCount = records.length;
      }
    } finally {
      db.close();
    }
  }
  return { bytes, version, songCount };
}

// ---------------------------------------------------------------------------------------------
// Trace analysis

function isGcEvent(event) {
  return (
    event.ph === 'X' &&
    (event.name === 'MinorGC' || event.name === 'MajorGC' || event.name.startsWith('V8.GC'))
  );
}

/** Main-thread task time and GC of one trace (the 2026-12-09 analysis, unchanged). */
function analyseTrace(events, windowMs) {
  const thread = events.find((e) => e.name === 'thread_name' && e.args?.name === 'CrRendererMain');
  const onMain = (e) => thread !== undefined && e.pid === thread.pid && e.tid === thread.tid;
  const runTasks = events.filter((e) => onMain(e) && e.name === 'RunTask' && e.ph === 'X');
  const tasks = runTasks.map((e) => e.dur / 1000);
  // tdur: the time the thread ran, which is less than dur when the machine had it wait
  const threadMs = runTasks.reduce((sum, e) => sum + (e.tdur ?? e.dur), 0) / 1000;
  const gcMain = {};
  const gcOther = {};
  for (const event of events) {
    if (!isGcEvent(event)) continue;
    const into = onMain(event) ? gcMain : gcOther;
    const ms = event.dur / 1000;
    into[event.name] ??= { n: 0, ms: 0, max: 0 };
    into[event.name].n++;
    into[event.name].ms += ms;
    into[event.name].max = Math.max(into[event.name].max, ms);
  }
  const busy = tasks.reduce((sum, ms) => sum + ms, 0);
  const longest = [...tasks].sort((a, b) => b - a);
  return {
    busyMs: round(busy, 1),
    threadMs: round(threadMs, 1),
    tasksOver16: tasks.filter((ms) => ms > 16).length,
    tasksOver50: tasks.filter((ms) => ms > 50).length,
    top5: longest.slice(0, 5).map((ms) => round(ms, 1)),
    gcMain,
    gcOther,
    windowMs,
  };
}

function frameKey(callFrame) {
  const file = callFrame.url.split('/').pop();
  return `${callFrame.functionName || '(anon)'} ${file}:${callFrame.lineNumber}`;
}

/** Self time per function per save, from a CPU profile. */
function selfTimes(profile, saves) {
  const nodes = new Map(profile.nodes.map((node) => [node.id, node]));
  const self = new Map();
  for (let i = 0; i < profile.samples.length; i++) {
    const key = frameKey(nodes.get(profile.samples[i]).callFrame);
    const ms = (profile.timeDeltas[i + 1] ?? 0) / 1000;
    self.set(key, (self.get(key) ?? 0) + ms);
  }
  return [...self]
    .filter(([key]) => !key.startsWith('(idle)') && !key.startsWith('(program)'))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 25)
    .map(([key, ms]) => [key, round(ms / saves, 2)]);
}

/** Bytes allocated in total, and per function per save, from a sampling heap profile. */
function allocations(heap, saves) {
  let bytes = 0;
  const byFunction = new Map();
  const walk = (node) => {
    bytes += node.selfSize;
    const key = frameKey(node.callFrame);
    byFunction.set(key, (byFunction.get(key) ?? 0) + node.selfSize);
    node.children.forEach(walk);
  };
  walk(heap.head);
  const top = [...byFunction]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([key, size]) => [key, `${round(size / saves / 1024, 0)} KB`]);
  return { bytes, top };
}

function round(value, digits) {
  return Number(value.toFixed(digits));
}

// ---------------------------------------------------------------------------------------------
// One case

async function runCase(chromium, options, songs, label) {
  const { game, saves: N, throttle, port } = options;
  const base = `http://127.0.0.1:${port}`;
  const browser = await chromium.launch(
    options.chromium ? { executablePath: options.chromium } : {}
  );
  try {
    const context = await browser.newContext({
      serviceWorkers: 'block',
      viewport: { width: 1280, height: 720 },
    });
    // a returning visitor: no first-visit welcome card over the page (AppInit.svelte)
    await context.addInitScript((key) => {
      try {
        localStorage.setItem(key, 'true');
      } catch {
        // storage refused: the card shows, the run still works
      }
    }, `${game.storageId}_Visited`);
    const page = await context.newPage();

    let onSaved = null;
    const errors = [];
    page.on('console', (message) => {
      const text = message.text();
      if (text.startsWith('song saved:') && onSaved) {
        onSaved();
        onSaved = null;
      }
      // With the service worker blocked, its registration fails: expected, not worth reporting.
      if (message.type() === 'error' && !text.includes('service worker registration')) {
        errors.push(text);
      }
    });
    page.on('pageerror', (error) => errors.push(error.message));

    // Import, and wait until every song is stored: stopping early stores fewer songs than asked.
    await page.goto(`${base}/backup`, { waitUntil: 'load' });
    await page.waitForTimeout(AFTER_BACKUP_LOAD_MS);
    await page.setInputFiles('input[type=file]', songs.file);
    const expected = songs.names.length;
    const deadline = Date.now() + IMPORT_TIMEOUT_MS;
    let imported = { count: 0, id: null };
    let lastChange = Date.now();
    while (imported.count < expected || imported.id === null) {
      const stalled = imported.count > 0 && Date.now() - lastChange > IMPORT_STALL_MS;
      if (stalled || Date.now() > deadline) {
        throw new BenchError(
          `${label}: the import stored ${imported.count} of ${expected} songs` +
            `${imported.id === null ? ', not the measured one' : ''}` +
            `${stalled ? `, then nothing more for ${IMPORT_STALL_MS / 1000} s` : ` in ${IMPORT_TIMEOUT_MS / 1000} s`}.` +
            ' (The import skips a song whose notes are already stored.)' +
            ` Page errors: ${errors.slice(0, 3).join(' | ') || 'none'}`
        );
      }
      await page.waitForTimeout(1000);
      const now = await page.evaluate(storedSongsInPage, {
        names: songs.names,
        measured: MEASURED_NAME,
      });
      if (now.count !== imported.count) lastChange = Date.now();
      imported = now;
    }
    const { id } = imported;
    const record = await page.evaluate(measuredRecordInPage, id);

    await page.goto(`${base}/composer?songId=${encodeURIComponent(id)}`, { waitUntil: 'load' });
    await page.waitForSelector('.has-save-state', { timeout: 60_000 }).catch(() => {
      throw new BenchError(`${label}: the Composer's Save button (.has-save-state) never showed`);
    });
    await page.waitForTimeout(AFTER_COMPOSER_READY_MS);
    const cdp = await context.newCDPSession(page);
    if (throttle > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle });

    /** Clicks Save and resolves with the milliseconds until the Composer logged the save. */
    async function saveOnce() {
      const saved = new Promise((resolve) => (onSaved = resolve));
      const started = Date.now();
      await page.evaluate(() => document.querySelector('.has-save-state').click());
      let timer;
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new BenchError(
                `${label}: a save did not log "song saved:" within ${SAVE_TIMEOUT_MS / 1000} s.` +
                  ` Page errors: ${errors.slice(0, 3).join(' | ') || 'none'}`
              )
            ),
          SAVE_TIMEOUT_MS
        );
      });
      try {
        await Promise.race([saved, timeout]);
      } finally {
        clearTimeout(timer);
      }
      return Date.now() - started;
    }

    async function trace(during) {
      const events = [];
      const collect = (chunk) => events.push(...chunk.value);
      cdp.on('Tracing.dataCollected', collect);
      const complete = new Promise((resolve) => cdp.once('Tracing.tracingComplete', resolve));
      await cdp.send('Tracing.start', {
        categories: TRACE_CATEGORIES,
        transferMode: 'ReportEvents',
      });
      await during();
      await cdp.send('Tracing.end');
      await complete;
      cdp.off('Tracing.dataCollected', collect);
      return events;
    }

    for (let i = 0; i < WARMUP_SAVES; i++) {
      await saveOnce();
      await page.waitForTimeout(PAUSE_AFTER_SAVE_MS);
    }

    // Pass 1: main-thread tasks and GC, idle first, then the saves.
    const idleWindowMs = N * IDLE_MS_PER_SAVE;
    const idle = analyseTrace(await trace(() => page.waitForTimeout(idleWindowMs)), idleWindowMs);
    const wallMs = [];
    const saves = analyseTrace(
      await trace(async () => {
        for (let i = 0; i < N; i++) {
          wallMs.push(await saveOnce());
          await page.waitForTimeout(PAUSE_AFTER_SAVE_MS);
        }
      }),
      null
    );

    // Pass 2: who takes the time, and how much is allocated.
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.setSamplingInterval', { interval: 100 });
    await cdp.send('HeapProfiler.enable');
    await cdp.send('HeapProfiler.startSampling', {
      samplingInterval: 4096,
      includeObjectsCollectedByMajorGC: true,
      includeObjectsCollectedByMinorGC: true,
    });
    await cdp.send('Profiler.start');
    for (let i = 0; i < N; i++) {
      await saveOnce();
      await page.waitForTimeout(PAUSE_AFTER_SAVE_MS);
    }
    const { profile } = await cdp.send('Profiler.stop');
    const { profile: heap } = await cdp.send('HeapProfiler.stopSampling');
    const allocated = allocations(heap, N);

    // CPU per save, as on 2026-12-09: the saves' busy time less the idle rate over the same window
    // (the saves' wall time plus the pauses after them), per save.
    const idleRate = idle.busyMs / idleWindowMs;
    const savesWindowMs = wallMs.reduce((sum, ms) => sum + ms, 0) + N * PAUSE_AFTER_SAVE_MS;
    return {
      which: label,
      songCount: record.songCount,
      throttle,
      N,
      id,
      stored: { bytes: record.bytes, version: record.version },
      wallMs,
      idle,
      saves,
      idleBusyPerSec: round(idle.busyMs / (idleWindowMs / 1000), 1),
      perSaveBusyMs: round((saves.busyMs - idleRate * savesWindowMs) / N, 2),
      perSaveThreadMs: round(
        (saves.threadMs - (idle.threadMs / idleWindowMs) * savesWindowMs) / N,
        2
      ),
      allocPerSaveKB: round(allocated.bytes / N / 1024, 0),
      topSelfMsPerSave: selfTimes(profile, N),
      topAlloc: allocated.top,
      errors: errors.slice(0, 5),
    };
  } finally {
    await browser.close();
  }
}

// ---------------------------------------------------------------------------------------------
// The summary

function gcLine(gc, name) {
  const entry = gc[name] ?? { n: 0, ms: 0, max: 0 };
  return `${name === 'MinorGC' ? 'minor' : 'major'} ${entry.n}x ${entry.ms.toFixed(1)} ms (longest ${entry.max.toFixed(1)})`;
}

function summarise(result) {
  const walls = [...result.wallMs].sort((a, b) => a - b);
  const gc = result.saves.gcMain;
  const top = result.topSelfMsPerSave
    .slice(0, 6)
    .map(([key, ms]) => `${ms} ms ${key}`)
    .join('\n      ');
  return [
    `${result.which}: songs stored ${result.songCount}, measured song ${(result.stored.bytes / 1024).toFixed(0)} KB as stored, ${result.N} saves, CPU throttle x${result.throttle}`,
    `  CPU per save (main thread busy, idle subtracted): ${result.perSaveBusyMs.toFixed(1)} ms`,
    `  thread time per save (the same, counting only time the thread ran): ${result.perSaveThreadMs.toFixed(1)} ms`,
    `  wall per save: median ${walls[walls.length >> 1]} ms, max ${walls.at(-1)} ms`,
    `  tasks over 50 ms: ${result.saves.tasksOver50} (over 16 ms: ${result.saves.tasksOver16}; longest ${result.saves.top5.join(', ')} ms; idle's longest ${result.idle.top5[0] ?? 0} ms)`,
    `  GC on the main thread over ${result.N} saves: ${gcLine(gc, 'MinorGC')}, ${gcLine(gc, 'MajorGC')}`,
    `  allocated per save: ${(result.allocPerSaveKB / 1024).toFixed(1)} MB`,
    `  top self time per save:\n      ${top}`,
    ...(result.errors.length > 0 ? [`  page errors: ${result.errors.length} (see --out)`] : []),
  ].join('\n');
}

// ---------------------------------------------------------------------------------------------

async function main() {
  const options = readOptions();
  checkBuiltApp(options.app, options.game);
  const { chromium } = await loadPlaywright();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'save-cost-'));
  const server = await serve(options.app, options.port);
  try {
    console.log(
      `Save cost: ${options.game.id} build in ${options.app}, served at http://127.0.0.1:${options.port}`
    );
    const results = [];
    for (const { label, fillers } of CASES) {
      const songs = writeSongsFile(dir, options.game, fillers);
      console.log(`\nRunning "${label}"...`);
      const result = await runCase(chromium, options, songs, label);
      results.push(result);
      console.log(summarise(result));
    }
    console.log('\nEarlier numbers to compare with are at the top of scripts/bench/saveCost.mjs.');
    if (options.out) {
      const report = {
        date: new Date().toISOString(),
        game: options.game.id,
        app: options.app,
        throttle: options.throttle,
        saves: options.saves,
        cases: results,
      };
      fs.writeFileSync(options.out, JSON.stringify(report, null, 1));
      console.log(`Every number: ${options.out}`);
    }
  } finally {
    server.close();
    server.closeAllConnections();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

try {
  await main();
} catch (error) {
  if (error instanceof BenchError) console.error(`\nsaveCost: ${error.message}`);
  else console.error('\nsaveCost failed:', error);
  process.exit(1);
}
