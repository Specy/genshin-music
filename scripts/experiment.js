// The experiment environment (specy-services' README, "The experiment environment"): the whole
// system on the owner's separate experiment Cloudflare account, which has no domain, so that the
// setup and the deploy are tried for real before Beta. Every Worker there answers at its workers.dev
// address on the account's subdomain, and each App's Worker is env.<game>-experiment in
// wrangler.jsonc, bound to the experiment music Worker's AppPages entrypoint. The music Worker lists
// these App addresses in its APPS (specy-services, services/music/wrangler.jsonc, env.experiment):
// the two are on one site, local-579.workers.dev, so the browser sends the service's sign-in cookie
// with the App's calls. Read by scripts/deployExperiment.js (pnpm run build:experiment,
// pnpm run deploy:experiment).

const SUBDOMAIN = 'local-579';
const at = (worker) => `https://${worker}.${SUBDOMAIN}.workers.dev`;

export const EXPERIMENT = {
  subdomain: SUBDOMAIN,
  /** The experiment music Worker, its SERVICE_ORIGIN. */
  musicOrigin: at('specy-nightchime-experiment'),
  /** The experiment Collector, where the Apps send Usage Events (src/lib/telemetry/config.ts). */
  collectorOrigin: at('specy-collector-experiment'),
  apps: [
    { app: 'Sky', environment: 'sky-experiment', origin: at('sky-music-experiment') },
    { app: 'Genshin', environment: 'genshin-experiment', origin: at('genshin-music-experiment') },
  ],
};

/**
 * Why a build (or, with `deploying`, a deploy) for experiment may not go on with these environment
 * variables, or null. The music Apps' Turnstile site key is needed, since the experiment music
 * Worker checks a Reader Pass with Turnstile; and a deploy needs the experiment profile's token
 * loaded (specy-services' README, "Cloudflare tokens on your machine"), so that it never goes to
 * another account with `wrangler login`'s token or Beta's.
 */
export function experimentProblem(env, deploying) {
  if ((env.PUBLIC_TURNSTILE_SITE_KEY ?? '').trim() === '') {
    return (
      "Set PUBLIC_TURNSTILE_SITE_KEY to the music Apps' site key for experiment, which specy-services' " +
      '`pnpm infra:plan --env experiment` prints: "the site key of specy-nightchime-experiment, for the Apps\' pages".'
    );
  }
  if (deploying && env.CLOUDFLARE_PROFILE !== 'experiment') {
    const loaded = env.CLOUDFLARE_PROFILE ? `"${env.CLOUDFLARE_PROFILE}"` : 'none';
    return (
      `The Cloudflare profile loaded is ${loaded}, not "experiment": run it as ` +
      '`cf-exec experiment pnpm run deploy:experiment`, or from specy-services with `pnpm cf:run` while experiment is shared.'
    );
  }
  return null;
}

/**
 * What the build is given: the experiment music service and Collector, the site key,
 * PUBLIC_IS_BETA, which keeps the pages out of search engines as a beta's are, and
 * PUBLIC_DRAWN_PREVIEWS off, since a Worker on Workers Free cannot draw the picture of a link
 * preview in the CPU a request may use, so the pages name the static one (src/lib/env.ts).
 */
export function experimentBuildEnv(env) {
  return {
    PUBLIC_MUSIC_SERVICE_ORIGIN: EXPERIMENT.musicOrigin,
    PUBLIC_COLLECTOR_ORIGIN: EXPERIMENT.collectorOrigin,
    PUBLIC_TURNSTILE_SITE_KEY: (env.PUBLIC_TURNSTILE_SITE_KEY ?? '').trim(),
    PUBLIC_IS_BETA: 'true',
    PUBLIC_DRAWN_PREVIEWS: 'off',
  };
}
