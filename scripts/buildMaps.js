import fs from 'node:fs';
import path from 'node:path';
import { buildNumber } from '../src/lib/telemetry/buildNumber.ts';

// The source maps of the browser's code, kept out of what is deployed. A build by scripts/buildApp.js
// writes a hidden map beside each file under _app/immutable (BUILD_SOURCE_MAPS in vite.config.ts:
// no comment in the code points at it, so no browser asks for one). Once the game is packaged,
// every map is moved from build/<game> to build/maps/<game>, at the same path, with two files beside
// them: BUILD, the build number exactly as the App reports it, and APP, the Collector's name of the
// App. The deploy workflows keep that folder as the artifact maps-<APP>-<BUILD>, which
// scripts/readStack.js fetches to read an Error Report's stack.

export const MAPS = path.join('build', 'maps');
const SHARED_CONFIG = new URL('../src/lib/core/sharedConfig.ts', import.meta.url);

/**
 * The App's version, APP_VERSION in src/lib/core/sharedConfig.ts, read from its text: that module
 * imports through the App's aliases, which Node does not know (test/readStack.test.ts pins the two
 * equal).
 */
export function appVersion(source = fs.readFileSync(SHARED_CONFIG, 'utf8')) {
  const match = /export const APP_VERSION = '([^']+)'/.exec(source);
  if (match === null) throw new Error('buildMaps: no APP_VERSION in src/lib/core/sharedConfig.ts');
  return match[1];
}

/** The build number the App reports when built with this PUBLIC_SW_VERSION (src/lib/telemetry/config.ts). */
export function appBuildNumber(stamp) {
  return buildNumber(appVersion(), stamp);
}

function mapsUnder(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.map'))
    .map((entry) => path.join(entry.parentPath, entry.name));
}

function moveAll(from, to) {
  const files = mapsUnder(from);
  for (const file of files) {
    const target = path.join(to, path.relative(from, file));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.renameSync(file, target);
  }
  return files.length;
}

/**
 * Moves the maps of the game just packaged (scripts/packageWorker.js) from build/`outDir` to
 * build/maps/`outDir`, and any under its Worker's folder to build/maps/`outDir`/worker, which the
 * build does not write (vite.config.ts) but must never be deployed if it ever did. `root` is the
 * folder that holds build/. Returns how many maps it moved.
 */
export function moveMaps(outDir, { app, build }, root = '.') {
  const maps = path.join(root, MAPS, outDir);
  fs.rmSync(maps, { recursive: true, force: true });
  fs.mkdirSync(maps, { recursive: true });
  const moved =
    moveAll(path.join(root, 'build', outDir), maps) +
    moveAll(path.join(root, 'build', 'workers', outDir), path.join(maps, 'worker'));
  // No line end: each file holds the word alone, as the workflows read it into a name.
  fs.writeFileSync(path.join(maps, 'BUILD'), build);
  fs.writeFileSync(path.join(maps, 'APP'), app);
  return moved;
}
