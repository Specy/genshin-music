// What the package may depend on: zod and its own files. No Svelte, no DOM, no audio and nothing
// of the app's, so that a server can compile src/ on its own.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';

const ROOT = join(import.meta.dirname, '..');
const SRC = join(ROOT, 'src');

describe('the package', () => {
  it('imports only zod and its own files', () => {
    for (const name of readdirSync(SRC)) {
      const source = readFileSync(join(SRC, name), 'utf8');
      const specifiers = [...source.matchAll(/(?:import|export)\s[^'"]*?from\s+['"]([^'"]+)['"]/g)].map(
        (match) => match[1]
      );
      for (const specifier of specifiers) {
        expect(specifier === 'zod' || /^\.\/[\w.]+\.ts$/.test(specifier ?? ''), `${name}: ${specifier}`).toBe(true);
      }
      expect(source, name).not.toMatch(/\$game|APP_NAME|PUBLIC_GAME|import\.meta\.env/);
    }
  });

  it('depends on zod alone, at the version the servers use', () => {
    const manifest: unknown = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    expect(manifest).toHaveProperty('dependencies', { zod: '4.6.7' });
    expect(manifest).not.toHaveProperty('devDependencies');
    expect(manifest).not.toHaveProperty('peerDependencies');
  });
});
