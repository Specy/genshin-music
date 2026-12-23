import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { unzipSync } from 'fflate';
import { mapsIn, readStack } from './stackFrames.js';

// Reads an Error Report's stack back to the source, by the source maps kept of its build
// (scripts/buildMaps.js, docs/superpowers/specs/2026-12-12-error-reports-device-stacks-trail-design.md):
//
//   node scripts/readStack.js --app genshin-music --build 5.0.0+2026-12-12_0-55 < stack.txt
//   node scripts/readStack.js --app sky-music --build 5.0.0+2026-12-12_0-55 stack.txt
//   node scripts/readStack.js --maps build/maps/genshinMusic < stack.txt     # a local build's maps
//
// --app and --build are the report's `app` and `build`. The maps are the deploy's workflow artifact
// maps-<app>-<build>, fetched once with `gh` into .cache/maps/<app>/<build>; a production build's
// older than an artifact is kept are on the release maps-<build>, as maps-<app>-<build>.zip. Every
// frame that a map covers is printed as `name (src/lib/File.svelte:line:column)`, every other line
// as it was.

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CACHE = path.join(ROOT, '.cache', 'maps');

function fail(message) {
  console.error(`readStack: ${message}`);
  process.exit(1);
}

function gh(args) {
  try {
    // From the repository's folder, which names the repository for `gh` ({owner}/{repo}, releases).
    return execFileSync('gh', args, {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    throw new Error(`gh ${args.slice(0, 2).join(' ')}: ${String(error.stderr ?? error).trim()}`, {
      cause: error,
    });
  }
}

/** Every artifact named `name` of this repository's workflow runs, unexpired: one per deploy that kept it. */
function artifactsNamed(name) {
  const found = JSON.parse(
    gh(['api', '-X', 'GET', 'repos/{owner}/{repo}/actions/artifacts', '-f', `name=${name}`])
  );
  return found.artifacts.filter((artifact) => !artifact.expired);
}

/**
 * Fills `into` with the maps of `app` at `build`: each artifact of that name (the two beta
 * workflows each keep one, built a moment apart), else the zip on the build's release.
 */
function fetchMaps(app, build, into) {
  const name = `maps-${app}-${build}`;
  const artifacts = artifactsNamed(name);
  for (const artifact of artifacts) {
    console.error(`readStack: fetching ${name} of run ${artifact.workflow_run.id}`);
    gh([
      'run',
      'download',
      String(artifact.workflow_run.id),
      '--name',
      name,
      '--dir',
      path.join(into, String(artifact.id)),
    ]);
  }
  if (artifacts.length > 0) return;
  const tag = `maps-${build}`;
  console.error(`readStack: no artifact ${name}; trying the release ${tag}`);
  const download = path.join(into, 'release-download');
  try {
    gh(['release', 'download', tag, '--pattern', `${name}.zip`, '--dir', download]);
  } catch (error) {
    throw new Error(
      `no artifact ${name}, and no ${name}.zip on a release ${tag} (${error.message})`,
      {
        cause: error,
      }
    );
  }
  const files = unzipSync(fs.readFileSync(path.join(download, `${name}.zip`)));
  const release = path.resolve(into, 'release');
  for (const [file, bytes] of Object.entries(files)) {
    if (file.endsWith('/')) continue;
    const target = path.resolve(release, file);
    if (!target.startsWith(release + path.sep))
      throw new Error(`${name}.zip names a file outside it: ${file}`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, bytes);
  }
  fs.rmSync(download, { recursive: true, force: true });
}

/** The folder of the maps of `app` at `build`, fetched the first time it is asked for. */
function cachedMaps(app, build) {
  if (!/^[a-z-]+$/.test(app) || !/^[A-Za-z0-9._+-]+$/.test(build))
    fail('--app is a name such as genshin-music, --build a number such as 5.0.0+2026-12-12_0-55');
  const dir = path.join(CACHE, app, build);
  if (fs.existsSync(dir)) return dir;
  // Fetched beside it and moved in place once whole, so that a fetch that fails leaves no folder
  // that the next run would take for the maps.
  const fetching = `${dir}.fetching`;
  fs.rmSync(fetching, { recursive: true, force: true });
  fs.mkdirSync(fetching, { recursive: true });
  try {
    fetchMaps(app, build, fetching);
  } catch (error) {
    fs.rmSync(fetching, { recursive: true, force: true });
    fail(error.message);
  }
  fs.renameSync(fetching, dir);
  return dir;
}

const { values, positionals } = parseArgs({
  options: { app: { type: 'string' }, build: { type: 'string' }, maps: { type: 'string' } },
  allowPositionals: true,
});
if (positionals.length > 1) fail('give at most one file of the stack');
if (values.maps === undefined && (values.app === undefined || values.build === undefined))
  fail('give --app and --build, or --maps <folder>');

const dir = values.maps ?? cachedMaps(values.app, values.build);
const maps = mapsIn(dir);
if (maps.size === 0) fail(`no source maps under ${dir}`);
const stack = fs.readFileSync(positionals[0] ?? 0, 'utf8');
process.stdout.write(`${readStack(stack, (file) => maps.find(file)).trimEnd()}\n`);
