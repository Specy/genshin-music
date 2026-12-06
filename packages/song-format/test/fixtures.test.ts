// Every song the app's golden fixtures hold in a current format is a song, and what the package
// works out about each one is pinned in fixture-facts.json. Pinned facts are ground truth: a change
// to one is a change to the facts, to Complexity or to Keyboard Fit, to review rather than to
// regenerate. Writing
// them is only for a fixture not pinned yet (UPDATE_FIXTURES=true, as in the app's golden.ts).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import { complexity, keyboardFit, readSong, songFacts } from '../src/index.ts';
import { currentFormatFixtures } from './helpers.ts';

const PINNED = join(import.meta.dirname, 'fixture-facts.json');
const UPDATE = process.env['UPDATE_FIXTURES'] === 'true';

const fixtures = currentFormatFixtures();

describe('songs in a current format from the app', () => {
  it('finds composed, recorded and vsrg songs of both games', () => {
    const kinds = new Set(fixtures.map(({ label, song }) => `${label.split('/')[0]}:${String(song['type'])}`));
    expect([...kinds].sort()).toEqual([
      'Genshin:composed',
      'Genshin:recorded',
      'Genshin:vsrg',
      'Sky:composed',
      'Sky:recorded',
      'Sky:vsrg',
    ]);
  });

  it.each(fixtures)('reads $label', ({ song }) => {
    const result = readSong(song);
    expect(result).toMatchObject({ ok: true });
  });

  it('pins the facts, the Complexity and the Keyboard Fit of each', () => {
    const facts: Record<string, unknown> = {};
    for (const { label, song } of fixtures) {
      const result = readSong(song);
      if (!result.ok) throw new Error(`${label}: ${result.code} ${result.message}`);
      facts[label] = {
        ...songFacts(result.song),
        complexity: complexity(result.song),
        // A chart is played on Lanes: it has no Keyboard Fit.
        ...(result.song.type !== 'vsrg' && { keyboardFit: keyboardFit(result.song) }),
      };
    }
    const pinned: Record<string, unknown> = existsSync(PINNED)
      ? JSON.parse(readFileSync(PINNED, 'utf8'))
      : {};
    if (UPDATE) {
      for (const [label, value] of Object.entries(facts)) {
        if (!(label in pinned)) pinned[label] = value;
      }
      writeFileSync(PINNED, JSON.stringify(pinned, null, 2) + '\n');
    }
    expect(facts).toEqual(pinned);
  });
});
