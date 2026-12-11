// What a browser answers when a large IndexedDB value can no longer be read (plan
// docs/superpowers/plans/2026-12-11-local-song-storage-cuts.md, facts F22 to F25). Chromium keeps a
// value that stays large after its compression in a file of its own, beside the database. This
// writes three such values into a v4-shaped store and three into a notes store, closes the browser,
// deletes the file of one value of each, opens the same profile again, and prints what every kind
// of read, a removal and a write over it then answer, with raw IndexedDB and with Dexie.
//
//   PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs BROWSER_PATH=/path/to/chrome \
//     node scripts/bench/unreadableValue.mjs <an empty folder for the profile>
//
// Chromium only: where Firefox and WebKit keep a large value, and what they answer when it is
// gone, is not measured.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const EXE = process.env.BROWSER_PATH ?? process.env.CHROMIUM_PATH;
const DEXIE = fileURLToPath(new URL('../../node_modules/dexie/dist/dexie.min.js', import.meta.url));
const dir = process.argv[2];
if (!dir)
  throw new Error(
    'usage: node scripts/bench/unreadableValue.mjs <an empty folder for the profile>'
  );
const ORIGIN = 'http://probe.test/';

async function open() {
  const context = await chromium.launchPersistentContext(dir, {
    ...(EXE ? { executablePath: EXE } : {}),
    headless: true,
  });
  await context.route('http://probe.test/**', (route) =>
    route.fulfill({ body: '<!doctype html><title>probe</title>', contentType: 'text/html' })
  );
  const page = context.pages()[0] ?? (await context.newPage());
  await page.goto(ORIGIN);
  return { context, page };
}

function walk(root) {
  const out = [];
  if (!fs.existsSync(root)) return out;
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else out.push({ file: full, size: fs.statSync(full).size });
  }
  return out;
}

// --- 1. write ---
{
  const { context, page } = await open();
  await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('probe', 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('songs', { keyPath: '_id', autoIncrement: true });
        request.result.createObjectStore('details', { keyPath: 'id' });
        request.result.createObjectStore('notes', { keyPath: 'id' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const put = (store, value) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite');
        tx.objectStore(store).put(value);
        tx.oncomplete = () => resolve();
        tx.onerror = tx.onabort = () => reject(tx.error);
      });
    // text no compression shrinks, so that the size stored is the size written
    const noise = (length) => {
      let text = '';
      const bytes = new Uint8Array(16384);
      while (text.length < length) {
        crypto.getRandomValues(bytes);
        text += btoa(String.fromCharCode(...bytes));
      }
      return text.slice(0, length);
    };
    // one transaction each, in this order, so that the files are numbered in it
    for (let i = 1; i <= 3; i++)
      await put('songs', { id: `s${i}`, name: `Song ${i}`, notes: `v4-${i}-` + noise(400_000) });
    for (let i = 1; i <= 3; i++)
      await put('details', { id: `s${i}`, song: { id: `s${i}`, name: `Song ${i}` } });
    for (let i = 1; i <= 3; i++)
      await put('notes', { id: `s${i}`, fields: { notes: `new-${i}-` + noise(400_000) } });
    db.close();
  });
  await context.close();
}

// --- 2. what is on disk ---
const idbRoot = path.join(dir, 'Default', 'IndexedDB');
const files = walk(idbRoot);
const blobs = files
  .filter((each) => each.file.includes('.blob'))
  .sort((a, b) => a.file.localeCompare(b.file, undefined, { numeric: true }));
console.log(
  'FILES',
  JSON.stringify(
    files.map((each) => [path.relative(idbRoot, each.file), each.size]),
    null,
    1
  )
);

// --- 3. remove the second and the fifth large value's file (songs #2, notes s2) ---
if (blobs.length >= 6) {
  for (const index of [1, 4]) {
    console.log('DELETING', path.relative(idbRoot, blobs[index].file));
    fs.unlinkSync(blobs[index].file);
  }
} else {
  console.log('NOT ENOUGH BLOB FILES', blobs.length);
}

// --- 4. read ---
{
  const { context, page } = await open();
  await page.addScriptTag({ path: DEXIE });
  const result = await page.evaluate(async () => {
    const say = (error) =>
      error === null || error === undefined ? null : `${error.name}: ${error.message}`;
    const out = {};
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('probe');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    /** One request in its own transaction: its result or its error, and how the transaction ended. */
    const one = (store, mode, make, prevent = false) =>
      new Promise((resolve) => {
        const tx = db.transaction(store, mode);
        const answer = {};
        const request = make(tx.objectStore(store));
        request.onsuccess = () => {
          const value = request.result;
          answer.ok = Array.isArray(value)
            ? value.map((each) => (each && typeof each === 'object' ? (each._id ?? each.id) : each))
            : value && typeof value === 'object'
              ? { key: value._id ?? value.id, size: JSON.stringify(value).length }
              : value;
        };
        request.onerror = (event) => {
          answer.error = say(request.error);
          if (prevent) event.preventDefault();
        };
        tx.oncomplete = () => resolve({ ...answer, tx: 'complete' });
        tx.onabort = () => resolve({ ...answer, tx: `abort (${say(tx.error)})` });
      });
    out['songs getAllKeys'] = await one('songs', 'readonly', (store) => store.getAllKeys());
    out['songs count'] = await one('songs', 'readonly', (store) => store.count());
    out['songs get(1)'] = await one('songs', 'readonly', (store) => store.get(1));
    out['songs get(2)'] = await one('songs', 'readonly', (store) => store.get(2));
    out['songs get(2), error prevented'] = await one(
      'songs',
      'readonly',
      (store) => store.get(2),
      true
    );
    out['songs get(3)'] = await one('songs', 'readonly', (store) => store.get(3));
    out['songs getAll'] = await one('songs', 'readonly', (store) => store.getAll());
    out['songs getAll(above 1, limit 1)'] = await one('songs', 'readonly', (store) =>
      store.getAll(IDBKeyRange.lowerBound(1, true), 1)
    );
    out['songs getAllKeys(above 1, limit 1)'] = await one('songs', 'readonly', (store) =>
      store.getAllKeys(IDBKeyRange.lowerBound(1, true), 1)
    );
    // a cursor over the values: what it gives at the unreadable record, and whether it goes on
    out['songs openCursor'] = await new Promise((resolve) => {
      const tx = db.transaction('songs', 'readonly');
      const seen = [];
      const request = tx.objectStore('songs').openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        seen.push(cursor.key);
        cursor.continue();
      };
      request.onerror = (event) => {
        seen.push(`error: ${say(request.error)}`);
        event.preventDefault();
      };
      tx.oncomplete = () => resolve({ seen, tx: 'complete' });
      tx.onabort = () => resolve({ seen, tx: `abort (${say(tx.error)})` });
    });
    out['songs openKeyCursor'] = await new Promise((resolve) => {
      const tx = db.transaction('songs', 'readonly');
      const seen = [];
      const request = tx.objectStore('songs').openKeyCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        seen.push(cursor.key);
        cursor.continue();
      };
      request.onerror = () => seen.push(`error: ${say(request.error)}`);
      tx.oncomplete = () => resolve({ seen, tx: 'complete' });
      tx.onabort = () => resolve({ seen, tx: `abort (${say(tx.error)})` });
    });
    out['notes get(s2)'] = await one('notes', 'readonly', (store) => store.get('s2'));
    out['notes getAllKeys'] = await one('notes', 'readonly', (store) => store.getAllKeys());
    db.close();

    // Dexie, as the App uses it
    // Dexie is the page's global, from the script tag added above
    const dexie = new globalThis.Dexie('probe');
    dexie.version(1).stores({ songs: '++_id', details: 'id', notes: 'id' });
    await dexie.open();
    const tried = async (work) => {
      try {
        const value = await work();
        return {
          ok:
            value && typeof value === 'object' && !Array.isArray(value)
              ? { key: value._id ?? value.id }
              : value,
        };
      } catch (error) {
        return { error: say(error), inner: say(error?.inner) };
      }
    };
    out['dexie songs above(1).first()'] = await tried(() =>
      dexie.songs.where(':id').above(1).first()
    );
    out['dexie songs above(1).limit(1).primaryKeys()'] = await tried(() =>
      dexie.songs.where(':id').above(1).limit(1).primaryKeys()
    );
    out['dexie songs get(2)'] = await tried(() => dexie.songs.get(2));
    out['dexie notes get(s2)'] = await tried(() => dexie.notes.get('s2'));
    // inside one read-write transaction: the failed read caught, then a write after it
    out['dexie rw tx: get(2) caught, then a put'] = await tried(() =>
      dexie.transaction('rw', dexie.songs, dexie.details, async () => {
        let caught = null;
        try {
          await dexie.songs.get(2);
        } catch (error) {
          caught = say(error);
        }
        await dexie.details.put({ id: 'after', song: { id: 'after' } });
        return `caught [${caught}], the put after it went through`;
      })
    );
    out['dexie details get(after)'] = await tried(() => dexie.details.get('after'));
    // the whole song as the storage reads it: details, then notes, in one transaction
    out['dexie r tx: details then notes of s2'] = await tried(() =>
      dexie.transaction('r', dexie.details, dexie.notes, async () => {
        const details = await dexie.details.get('s2');
        const notes = await dexie.notes.get('s2');
        return [details?.id, notes === undefined ? 'no notes record' : 'notes read'];
      })
    );
    // removing and writing over the unreadable ones
    out['dexie songs delete(2)'] = await tried(async () => {
      await dexie.songs.delete(2);
      return await dexie.songs.toCollection().primaryKeys();
    });
    out['dexie notes put over s2, then get'] = await tried(async () => {
      await dexie.notes.put({ id: 's2', fields: { notes: 'healed' } });
      return (await dexie.notes.get('s2'))?.fields.notes;
    });
    dexie.close();
    return out;
  });
  console.log('RESULT', JSON.stringify(result, null, 1));
  await context.close();
}
