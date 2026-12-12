import fs from 'node:fs';
import path from 'node:path';
import {
  GREATEST_LOWER_BOUND,
  LEAST_UPPER_BOUND,
  TraceMap,
  originalPositionFor,
} from '@jridgewell/trace-mapping';

// Reading an Error Report's stack against the source maps of its build (scripts/readStack.js, which
// fetches them; scripts/buildMaps.js, which keeps them). A file under _app/immutable is named by a
// hash of its content, so a frame finds its map by that file's path alone.

const IMMUTABLE = '_app/immutable/';

/**
 * One frame of a stack, or null for a line that is none (the message, `at async Promise.all
 * (index 0)`, a frame with no line and column). Chromium writes `at name (address:line:column)` and
 * `at address:line:column`; WebKit and Firefox write `name@address:line:column`.
 */
export function parseFrame(text) {
  const chromium = /^(\s*)at (?:(.+) \(([^\s()]+):(\d+):(\d+)\)|([^\s()]+):(\d+):(\d+))\s*$/.exec(
    text
  );
  if (chromium !== null) {
    const named = chromium[3] !== undefined;
    return {
      indent: chromium[1],
      at: true,
      name: named ? chromium[2] : '',
      address: named ? chromium[3] : chromium[6],
      line: Number(named ? chromium[4] : chromium[7]),
      column: Number(named ? chromium[5] : chromium[8]),
    };
  }
  const other = /^(\s*)([^@]*)@([^\s@]+):(\d+):(\d+)\s*$/.exec(text);
  if (other !== null) {
    return {
      indent: other[1],
      at: false,
      name: other[2],
      address: other[3],
      line: Number(other[4]),
      column: Number(other[5]),
    };
  }
  return null;
}

/** The path of a frame's file under _app/immutable (`chunks/B4x9.js`), or null for any other file. */
export function immutablePath(address) {
  const bare = address.replace(/[?#].*$/, '');
  const at = bare.lastIndexOf(`/${IMMUTABLE}`);
  return at === -1 ? null : bare.slice(at + IMMUTABLE.length + 1);
}

/**
 * A map's `source` as a path from the repository's root. The build wrote it relative to a folder
 * under .svelte-kit whose depth follows the base path, as `../../../../../src/lib/...`, so the
 * climb is dropped and the path named from what it reaches: the App's files from `src/` (web
 * workers' maps name them as `output/src/...`), Kit's generated code from `.svelte-kit/`, and a
 * package's file from its package (`node_modules/svelte/src/...`), not from where pnpm keeps it.
 */
export function sourcePath(source) {
  const bare = source.replace(/^(\.\.\/)+/, '');
  const modules = bare.lastIndexOf('node_modules/');
  if (modules !== -1) return bare.slice(modules);
  if (bare.startsWith('generated/')) return `.svelte-kit/${bare}`;
  const src = bare.indexOf('/src/');
  return bare.startsWith('src/') || src === -1 ? bare : bare.slice(src + 1);
}

/**
 * Where `frame` was in the source, by `map` (a TraceMap): `{ source, line, column, name }`, the
 * column counted from 1 as a browser counts it, or null where the map has nothing there.
 */
export function originalOf(frame, map) {
  const at = { line: frame.line, column: frame.column - 1 };
  let found = originalPositionFor(map, { ...at, bias: GREATEST_LOWER_BOUND });
  if (found.source === null) found = originalPositionFor(map, { ...at, bias: LEAST_UPPER_BOUND });
  if (found.source === null || found.line === null || found.column === null) return null;
  return {
    source: sourcePath(found.source),
    line: found.line,
    column: found.column + 1,
    name: found.name,
  };
}

/**
 * Every map in `dir` and below, by the path of its file under _app/immutable, loaded as it is first
 * asked for. Maps of several builds can share the folder (the two beta workflows' artifacts of one
 * build): a file's name is a hash of its content, so one name is one map.
 */
export function mapsIn(dir) {
  const files = new Map();
  for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.map')) continue;
    const file = path.join(entry.parentPath, entry.name).split(path.sep).join('/');
    const at = file.lastIndexOf(`/${IMMUTABLE}`);
    if (at === -1) continue;
    // The browser's map of a file is the one nearest the top of its build's maps: the Worker's
    // build has a copy of a web worker's file, mapped from its own place, under worker/.
    const immutable = file.slice(at + IMMUTABLE.length + 1, -'.map'.length);
    const held = files.get(immutable);
    if (held === undefined || file.length < held.length) files.set(immutable, file);
  }
  const loaded = new Map();
  return {
    size: files.size,
    /** The TraceMap of the file at `immutable` (a path from immutablePath), or null. */
    find(immutable) {
      if (loaded.has(immutable)) return loaded.get(immutable);
      const file = files.get(immutable);
      const map = file === undefined ? null : new TraceMap(fs.readFileSync(file, 'utf8'));
      loaded.set(immutable, map);
      return map;
    },
  };
}

/**
 * The stack `text` with each frame that a map of `find` (from mapsIn) covers read back to the
 * source, as `name (src/lib/File.svelte:line:column)`, and every other line as it was.
 *
 * The name is the function's name in the source: what the map names at the frame's caller's place
 * in the code, the call to this frame's function, as the frame's own place is inside the function
 * and names what is there. The browser's name, which minifying may have shortened, where the
 * caller's place names nothing (the outermost frame, a caller in a file with no map).
 */
export function readStack(text, find) {
  const lines = text.split(/\r?\n/);
  const frames = lines.map((line) => {
    const frame = parseFrame(line);
    if (frame === null) return null;
    const immutable = immutablePath(frame.address);
    const map = immutable === null ? null : find(immutable);
    return { frame, original: map === null ? null : originalOf(frame, map) };
  });
  return lines
    .map((line, index) => {
      const read = frames[index];
      if (read === null || read.original === null) return line;
      const caller = frames.slice(index + 1).find((next) => next !== null);
      const name = caller?.original?.name ?? read.frame.name;
      const { source, line: sourceLine, column } = read.original;
      const where = `${source}:${sourceLine}:${column}`;
      return `${read.frame.indent}${read.frame.at ? 'at ' : ''}${name === '' ? where : `${name} (${where})`}`;
    })
    .join('\n');
}
