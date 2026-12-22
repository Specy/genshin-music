// The catalogue of Usage Events ($lib/telemetry/catalog, ADR-0022): every name of the Collector's
// shape and bound, none in two domains, and every route of the App a screen word the Collector takes.
import { readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import {
  CLIENT_MARKS,
  EVENT_NAME_MAX,
  EVENT_WORD_PATTERN,
  EventWord,
} from '@specy/specy-client/events';
import { CATALOG, EVENT_NAMES } from '$lib/telemetry/catalog';
import { MARK_NAMES } from '$lib/telemetry/catalog/marks';
import { NOT_FOUND_SCREEN, OTHER_SCREEN, screenOf } from '$lib/telemetry/screen';

const everyName = Object.values(CATALOG).flat() as string[];

describe('the catalogue', () => {
  it.each(everyName)('names %s in the shape and bound of a Collector word', (name) => {
    expect(name).toMatch(EVENT_WORD_PATTERN);
    expect(name.length).toBeLessThanOrEqual(EVENT_NAME_MAX);
    expect(EventWord.safeParse(name).success).toBe(true);
  });

  it('gives no name to two events', () => {
    const repeated = everyName.filter((name, i) => everyName.indexOf(name) !== i);
    expect(repeated).toEqual([]);
  });

  it('hands the Collector the names of every domain', () => {
    expect([...EVENT_NAMES].sort()).toEqual([...everyName].sort());
  });

  it('has a file for every domain, empty ones included', () => {
    expect(Object.keys(CATALOG).sort()).toEqual(
      [
        'account',
        'app',
        'composer',
        'library',
        'midi',
        'money',
        'player',
        'settings',
        'ui',
        'vsrg',
        'zen',
      ].sort()
    );
  });
});

describe('the marks', () => {
  it.each([...MARK_NAMES])('names %s in the shape and bound of a Collector word', (name) => {
    expect(name).toMatch(EVENT_WORD_PATTERN);
    expect(name.length).toBeLessThanOrEqual(EVENT_NAME_MAX);
    expect(EventWord.safeParse(name).success).toBe(true);
  });

  it('share no name with an event, nor with the marks the Collector\'s client makes itself', () => {
    const taken: readonly string[] = [...everyName, ...CLIENT_MARKS];
    expect(MARK_NAMES.filter((name) => taken.includes(name))).toEqual([]);
    expect(new Set(MARK_NAMES).size).toBe(MARK_NAMES.length);
  });
});

/** Every route id of the App, from the folders under src/routes that hold a page. */
function routeIds(): string[] {
  const root = join('src', 'routes');
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /^\+page(\.server)?\.(svelte|ts)$/.test(entry.name))
    .map((entry) => '/' + relative(root, entry.parentPath).split(sep).join('/'))
    .map((id) => (id === '/' ? '/' : id.replace(/\/$/, '')))
    .filter((id, i, all) => all.indexOf(id) === i);
}

describe('screens', () => {
  it.each([
    ['/', 'home'],
    ['/composer', 'composer'],
    ['/vsrg-composer', 'vsrg-composer'],
    ['/[library=library]', 'library'],
    ['/[library=library]/song/[id]/[[slug]]', 'library.song'],
    ['/[library=library]/author/[id]/[[slug]]', 'library.author'],
    ['/[shared=shared]/[id]/[[slug]]', 'shared'],
    ['/[account=account]/published', 'account.published'],
    ['/blog', 'blog'],
    ['/blog/posts/how-to-use-player', 'blog.post'],
    ['/(group)/theme', 'theme'],
    [null, NOT_FOUND_SCREEN],
  ])('makes the route %s the screen %s', (routeId, screen) => {
    expect(screenOf(routeId)).toBe(screen);
  });

  it('makes every route of the App a screen word the Collector takes', () => {
    const ids = routeIds();
    expect(ids.length).toBeGreaterThan(10);
    for (const id of ids) {
      const screen = screenOf(id);
      expect(screen, id).not.toBe(OTHER_SCREEN);
      expect(EventWord.safeParse(screen).success, id).toBe(true);
    }
  });
});
