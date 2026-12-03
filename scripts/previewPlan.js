import fs from 'node:fs';
import path from 'node:path';

// How `npm run preview:<game>` serves a game's build (scripts/previewApp.js). A build for the root of
// its own domain (npm run build:<game>) is served by that game's Worker at the root. A build under
// its subpath (npm run build:<game>-no-root, /skyMusic or /genshinMusic) asks for its files under
// that path, which the game's Worker, serving build/<game> at the root, does not have: it is served
// by the single-domain Worker instead (npm run preview), which mounts each game built at its path.

/** What scripts/packageWorker.js writes beside each game's Worker: the base path it was built for. */
export function buildInfoPath(outDir) {
  return path.join('build', 'workers', outDir, 'build.json');
}

/** The game's build as packaged: its base path, or null when there is none. */
export function readBuildInfo(outDir) {
  try {
    const info = JSON.parse(fs.readFileSync(buildInfoPath(outDir), 'utf8'));
    return typeof info?.basePath === 'string' ? { basePath: info.basePath } : null;
  } catch {
    return null;
  }
}

/**
 * The preview of game `id` (its build in build/`outDir`) with the music service `music`: the
 * Wrangler environment to run, or why this command is not the one.
 */
export function previewPlan(id, outDir, music, built) {
  if (built === null)
    return {
      kind: 'refused',
      message: `There is no build of ${outDir} to preview: run npm run build:${id} first.`,
    };
  if (built.basePath !== '')
    return {
      kind: 'refused',
      message:
        `build/${outDir} was built under ${built.basePath} (npm run build:${id}-no-root), and asks for its files ` +
        `there. Preview it with npm run preview, which serves every game built under its subpath, at ` +
        `http://localhost:8787${built.basePath}; or build it for the root (npm run build:${id}) to preview it here.`,
    };
  return { kind: 'root', environment: music === 'beta' ? `${id}-local-beta` : id };
}
