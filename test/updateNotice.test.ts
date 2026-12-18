import { readFileSync } from 'node:fs';
import { expect, it } from 'vite-plus/test';

it('keeps startup free of the legacy GitHub update check', () => {
  for (const file of ['components/shell/AppInit.svelte', 'core/sharedConfig.ts']) {
    expect(readFileSync('src/lib/' + file, 'utf8')).not.toMatch(
      /needsUpdate|updates\.json|raw\.githubusercontent\.com/
    );
  }
});
