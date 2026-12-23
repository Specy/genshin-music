import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CURRENT_VERSIONS, SONG_KINDS } from '../src/index.ts';

/** The app's golden fixtures, which hold songs serialized by the app in every format it has had. */
const FIXTURES = join(import.meta.dirname, '..', '..', '..', 'test', 'fixtures');

export type FixtureSong = { label: string; song: Record<string, unknown> };

function isCurrentSong(value: Record<string, unknown>): boolean {
  return SONG_KINDS.some((kind) => value['type'] === kind && value['version'] === CURRENT_VERSIONS[kind]);
}

function collect(value: unknown, label: string, found: FixtureSong[]): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => collect(item, `${label}[${index}]`, found));
    return;
  }
  if (typeof value !== 'object' || value === null) return;
  const record = Object.fromEntries(Object.entries(value));
  if (isCurrentSong(record)) {
    found.push({ label, song: record });
    return;
  }
  for (const [key, inner] of Object.entries(record)) collect(inner, `${label}.${key}`, found);
}

/** Every song in a current format anywhere in the app's fixtures, labelled by file and path. */
export function currentFormatFixtures(): FixtureSong[] {
  const found: FixtureSong[] = [];
  for (const game of readdirSync(FIXTURES).sort()) {
    for (const name of readdirSync(join(FIXTURES, game)).sort()) {
      if (!name.endsWith('.json')) continue;
      collect(JSON.parse(readFileSync(join(FIXTURES, game, name), 'utf8')), `${game}/${name}`, found);
    }
  }
  return found;
}

/** One fixture's song, as a fresh copy a test may change. */
export function fixtureSong(game: 'Genshin' | 'Sky', file: string, key: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(readFileSync(join(FIXTURES, game, `${file}.json`), 'utf8'));
  if (typeof parsed !== 'object' || parsed === null || !(key in parsed)) {
    throw new Error(`${game}/${file}.json has no "${key}"`);
  }
  const song: unknown = Object.fromEntries(Object.entries(parsed))[key];
  if (typeof song !== 'object' || song === null) throw new Error(`${game}/${file}.json "${key}" is not a song`);
  return structuredClone(Object.fromEntries(Object.entries(song)));
}
