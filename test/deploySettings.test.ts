// What a production deploy needs set before it builds (scripts/deploySettings.js).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import { deployProblems } from '../scripts/deploySettings.js';

const SET = {
  MUSIC_SERVICE_ORIGIN: 'https://nightchime-api.specy.app',
  COLLECTOR_ORIGIN: 'https://collector.specy.app',
  MUSIC_TURNSTILE_SITE_KEY: '0x4AAA-key',
  WITHOUT_ACCOUNTS: 'false',
};

describe('a production deploy', () => {
  it('goes on with all three variables set, and names each one that is empty', () => {
    expect(deployProblems(SET)).toEqual([]);
    for (const name of ['MUSIC_SERVICE_ORIGIN', 'COLLECTOR_ORIGIN', 'MUSIC_TURNSTILE_SITE_KEY']) {
      expect(deployProblems({ ...SET, [name]: '' })).toEqual([`The repository variable ${name} is empty.`]);
    }
    expect(deployProblems({})).toHaveLength(3);
  });

  it('refuses an address that is not a bare https origin', () => {
    for (const address of ['https://nightchime-api.specy.app/', 'https://nightchime-api.specy.app/v1', 'http://nightchime-api.specy.app', 'nightchime-api.specy.app', ' https://nightchime-api.specy.app']) {
      expect(deployProblems({ ...SET, MUSIC_SERVICE_ORIGIN: address }), address).toEqual([expect.stringContaining('MUSIC_SERVICE_ORIGIN')]);
      expect(deployProblems({ ...SET, COLLECTOR_ORIGIN: address }), address).toEqual([expect.stringContaining('COLLECTOR_ORIGIN')]);
    }
  });

  it('goes out without Accounts only when that was asked for, and then only with no music service set', () => {
    expect(deployProblems({ WITHOUT_ACCOUNTS: 'true' })).toEqual([]);
    expect(deployProblems({ ...SET, WITHOUT_ACCOUNTS: 'true' })).toEqual([expect.stringContaining('without-accounts')]);
  });

  it('is checked by the workflow with the variables the build takes, before it builds', () => {
    const text = readFileSync(join(__dirname, '..', '.github', 'workflows', 'Deploy.yml'), 'utf8');
    const check = text.indexOf('run: node scripts/deploySettings.js');
    expect(check).toBeGreaterThan(0);
    expect(check).toBeLessThan(text.indexOf('run build:all'));
    for (const name of ['MUSIC_SERVICE_ORIGIN', 'COLLECTOR_ORIGIN', 'MUSIC_TURNSTILE_SITE_KEY']) {
      expect(text).toContain(`          ${name}: ${'$'}{{ vars.${name} }}`);
    }
    expect(text).toContain(`WITHOUT_ACCOUNTS: ${'$'}{{ inputs.without-accounts }}`);
  });
});
