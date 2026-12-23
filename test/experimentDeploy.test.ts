// The experiment environment's build and deploy (scripts/experiment.js): what the build is given,
// and what keeps a deploy from going out without the site key or with another account's token.
import { describe, expect, it } from 'vite-plus/test';
import { EXPERIMENT, experimentBuildEnv, experimentProblem } from '../scripts/experiment.js';

describe('the experiment environment', () => {
  it('puts each App, the music service and the Collector on the experiment account\'s workers.dev subdomain', () => {
    expect(EXPERIMENT.musicOrigin).toBe('https://specy-nightchime-experiment.local-579.workers.dev');
    expect(EXPERIMENT.collectorOrigin).toBe('https://specy-collector-experiment.local-579.workers.dev');
    expect(EXPERIMENT.apps.map((a) => [a.environment, a.origin])).toEqual([
      ['sky-experiment', 'https://sky-music-experiment.local-579.workers.dev'],
      ['genshin-experiment', 'https://genshin-music-experiment.local-579.workers.dev'],
    ]);
  });

  it('builds against the experiment music service and Collector, with the site key, kept out of search engines', () => {
    expect(
      experimentBuildEnv({ PUBLIC_TURNSTILE_SITE_KEY: ' 0x4AAA-key ', PUBLIC_MUSIC_SERVICE_ORIGIN: 'https://x' })
    ).toEqual({
      PUBLIC_MUSIC_SERVICE_ORIGIN: 'https://specy-nightchime-experiment.local-579.workers.dev',
      PUBLIC_COLLECTOR_ORIGIN: 'https://specy-collector-experiment.local-579.workers.dev',
      PUBLIC_TURNSTILE_SITE_KEY: '0x4AAA-key',
      PUBLIC_IS_BETA: 'true',
      // Workers Free cannot draw a link preview's picture: the pages name the static one.
      PUBLIC_DRAWN_PREVIEWS: 'off',
    });
  });

  it('refuses a build without the site key, and a deploy without the experiment profile', () => {
    expect(experimentProblem({}, false)).toContain('PUBLIC_TURNSTILE_SITE_KEY');
    expect(experimentProblem({ PUBLIC_TURNSTILE_SITE_KEY: ' ' }, false)).toContain('PUBLIC_TURNSTILE_SITE_KEY');
    const key = { PUBLIC_TURNSTILE_SITE_KEY: '0x4AAA-key' };
    expect(experimentProblem(key, false)).toBeNull();
    expect(experimentProblem(key, true)).toContain('none, not "experiment"');
    expect(experimentProblem({ ...key, CLOUDFLARE_PROFILE: 'beta' }, true)).toContain('"beta", not "experiment"');
    expect(experimentProblem({ ...key, CLOUDFLARE_PROFILE: 'experiment' }, true)).toBeNull();
  });
});
