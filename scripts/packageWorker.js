import fs from 'node:fs';
import path from 'node:path';

// What scripts/buildApp.js does after each game's `vite build`: adapter-cloudflare writes the game to
// .svelte-kit/cloudflare (wrangler.jsonc's top level), its assets there under the base path and its
// Worker as _worker.js beside them, which imports the server's code from .svelte-kit/output/server
// and the manifest from .svelte-kit/cloudflare-tmp. The next game's build writes the same places, so
// each game is moved out first:
//
// - its assets to build/<game>, as the static export put them before; with a base path (the
//   single-domain beta) only what is under it, and the headers file to build/ itself, which is the
//   assets' root there;
// - its Worker, with the server's code and the manifest it imports, to build/workers/<game>, in the
//   same places relative to each other, so that its imports stay as the adapter wrote them and
//   `wrangler deploy` bundles it from there.

const KIT = '.svelte-kit';
const ADAPTER_OUT = path.join(KIT, 'cloudflare');
const BUILD = 'build';
const WORKERS = path.join(BUILD, 'workers');
/** What the adapter writes beside the assets and must not be served as one. */
const NOT_ASSETS = ['_worker.js', '_routes.json', '_headers', '_redirects', '.assetsignore'];

function copy(from, to) {
  fs.rmSync(to, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.cpSync(from, to, { recursive: true });
}

/** Clears what a build under base paths writes to build/ itself, before the first game of a build. */
export function startPackaging() {
  for (const name of ['_headers', '.assetsignore', path.join('workers', 'single-domain.js')])
    fs.rmSync(path.join(BUILD, name), { force: true });
}

/**
 * Moves the game just built out of .svelte-kit, to build/<outDir> and build/workers/<outDir>, beside
 * which it writes the base path it was built for (scripts/previewPlan.js reads it).
 */
export function packageGame(outDir, basePath) {
  const assets = path.join(BUILD, outDir);
  if (basePath === '') {
    copy(ADAPTER_OUT, assets);
    fs.rmSync(path.join(assets, '_worker.js'), { force: true });
  } else {
    copy(path.join(ADAPTER_OUT, basePath), assets);
    // The headers' rules name the base path already (/skyMusic/_app/...): build/ is their root.
    const headers = path.join(ADAPTER_OUT, '_headers');
    if (fs.existsSync(headers)) {
      fs.mkdirSync(BUILD, { recursive: true });
      fs.appendFileSync(path.join(BUILD, '_headers'), `\n${fs.readFileSync(headers, 'utf8')}\n`);
    }
  }
  const worker = path.join(WORKERS, outDir);
  fs.rmSync(worker, { recursive: true, force: true });
  copy(path.join(ADAPTER_OUT, '_worker.js'), path.join(worker, 'cloudflare', '_worker.js'));
  copy(path.join(KIT, 'output', 'server'), path.join(worker, 'output', 'server'));
  copy(path.join(KIT, 'cloudflare-tmp'), path.join(worker, 'cloudflare-tmp'));
  fs.writeFileSync(path.join(worker, 'build.json'), `${JSON.stringify({ basePath })}\n`);
}

/**
 * The single-domain beta's Worker: each App's Worker for the requests under its base path, and the
 * assets for anything else (build/ holds no page of its own, so that is "not found"). Its assets'
 * root is build/, which holds the Workers and the source maps too (scripts/buildMaps.js): they are
 * not uploaded.
 */
export function writeSingleDomain(outDirs) {
  const imports = outDirs
    .map((outDir, index) => `import app${index} from './${outDir}/cloudflare/_worker.js';`)
    .join('\n');
  const apps = outDirs.map((outDir, index) => `  ['/${outDir}', app${index}],`).join('\n');
  fs.writeFileSync(
    path.join(WORKERS, 'single-domain.js'),
    `// Written by scripts/packageWorker.js: both Apps under their base paths, as one Worker.
${imports}

const apps = [
${apps}
];

export default {
  fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    for (const [base, app] of apps) {
      if (pathname === base || pathname.startsWith(\`\${base}/\`)) return app.fetch(request, env, ctx);
    }
    return env.ASSETS.fetch(request);
  },
};
`
  );
  fs.writeFileSync(
    path.join(BUILD, '.assetsignore'),
    [
      'workers',
      'maps',
      ...NOT_ASSETS,
      ...outDirs.flatMap((outDir) => NOT_ASSETS.map((name) => `${outDir}/${name}`)),
    ].join('\n') + '\n'
  );
}
