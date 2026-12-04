import fs from 'node:fs';
import path from 'node:path';

// The files the Song Library's shell needs to start with no connection (src/service-worker.ts keeps
// them as it installs, src/lib/offlinePage.ts, LIBRARY_SHELL_FILES), beyond those its own page names:
// the code of the library's pages, which the App loads as it goes to one, and of the music switch,
// which it loads as it starts. Read from the client build's manifest after each game's build
// (scripts/buildApp.js), and written beside the shell, only in a build that has one (a build with a
// music service).

const KIT = '.svelte-kit';
const MANIFEST = path.join(KIT, 'output', 'client', '.vite', 'manifest.json');
// Where SvelteKit writes the client's generated code for a build (since SvelteKit 3, under
// generated/build), which is also how the manifest names it.
const GENERATED = `${KIT}/generated/build/client-optimized`;
const NODES = path.join(KIT, 'generated', 'build', 'client-optimized', 'nodes');
const NODE_KEY = `${GENERATED}/nodes/`;
// SvelteKit's client, by the end of its name: the manifest names it by where the package is
// installed, which under pnpm is a folder of node_modules/.pnpm named after its version.
const KIT_CLIENT = 'node_modules/@sveltejs/kit/src/runtime/client/entry.js';

/** What the App's start needs, its static imports alone: SvelteKit's client, and the root layout and error page. */
function start(manifest) {
  const client = Object.keys(manifest).filter((key) => key.endsWith(KIT_CLIENT));
  return [...client, `${GENERATED}/app.js`, `${NODE_KEY}0.js`, `${NODE_KEY}1.js`];
}
/** What the library's pages load as they show, with everything they import, at once or later. */
const MUSIC = [
  'src/lib/music/start.ts',
  'src/lib/music/clientService.ts',
  'src/lib/components/music/MusicShell.svelte',
];

/** Each file of `keys` in `manifest`, with its stylesheets and imports; with `dynamic`, also what it imports later. */
function closure(manifest, keys, dynamic, into) {
  const seen = new Set();
  const waiting = [...keys];
  while (waiting.length > 0) {
    const key = waiting.pop();
    if (seen.has(key)) continue;
    seen.add(key);
    const chunk = manifest[key];
    if (chunk === undefined) continue;
    into.add(chunk.file);
    for (const css of chunk.css ?? []) into.add(css);
    waiting.push(...(chunk.imports ?? []));
    if (dynamic) waiting.push(...(chunk.dynamicImports ?? []));
  }
  return into;
}

/**
 * The files, as the manifest names them (_app/immutable/...), from `manifest` and the generated
 * nodes (`nodeSources`: each node's file name and its text), the library's being those of
 * src/routes/[library=library].
 */
export function libraryShellFiles(manifest, nodeSources) {
  const library = nodeSources
    .filter(({ source }) => source.includes('src/routes/[library=library]/'))
    .map(({ name }) => `${NODE_KEY}${name}`);
  const files = new Set();
  closure(manifest, start(manifest), false, files);
  closure(manifest, [...library, ...MUSIC], true, files);
  return [...files].filter((file) => file.startsWith('_app/')).sort();
}

/** Writes the list beside the shell of the game just built, when the build has one. */
export function writeLibraryShellFiles(basePath, adapterOut = path.join(KIT, 'cloudflare')) {
  const library = path.join(adapterOut, basePath, 'library');
  if (!fs.existsSync(path.join(library, 'shell.html'))) return null;
  const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
  const nodeSources = fs
    .readdirSync(NODES)
    .filter((name) => name.endsWith('.js'))
    .map((name) => ({ name, source: fs.readFileSync(path.join(NODES, name), 'utf8') }));
  const files = libraryShellFiles(manifest, nodeSources);
  fs.writeFileSync(path.join(library, 'shell-files.json'), `${JSON.stringify(files)}\n`);
  return files;
}
