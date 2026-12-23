// Which music App Service a local run of the App talks to (the owner's rule: local development uses
// the LOCAL music service unless told otherwise). Read by scripts/startApp.js (pnpm run dev:sky,
// pnpm run dev:genshin), scripts/buildApp.js (only when asked: a build for people takes its address
// from the deploy workflows' variables) and scripts/previewApp.js (pnpm run preview:sky,
// pnpm run preview:genshin), and by vite.config.ts for the development server's MUSIC binding.
//
// Chosen with --music=<choice> on the command (pnpm run dev:sky --music=beta) or the environment
// variable MUSIC_SERVICE; --music wins. The choices:
//   local  the music App Service of specy-services run on this machine (its `pnpm start`), at
//          http://nightchime-api.specy.localhost:8601, the default for dev:* and preview:*;
//   beta   Beta's, the music Worker's SERVICE_ORIGIN under env.beta in specy-services'
//          services/music/wrangler.jsonc. From a local address only public reading works: Beta
//          takes Contract calls only from the Beta Apps' own addresses, and its sign-in cookie
//          (SameSite=Strict) is never sent from another site. The App is told so
//          (PUBLIC_MUSIC_SIGN_IN=off) and says it in the place of signing in;
//   none   no service: the music switch is off, and the development server offers the demo
//          (?music-demo) as before.
// PUBLIC_MUSIC_SERVICE_ORIGIN set in the environment is used as it is, whatever the choice.

// `collector` is the Collector the run sends Usage Events to (src/lib/telemetry/config.ts): the local
// one, which specy-services' `pnpm start` runs beside the local music service; none against Beta's
// service, whose Collector takes only the Beta Apps' own addresses, nor with no service.
export const MUSIC_SERVICES = {
  local: {
    origin: 'http://nightchime-api.specy.localhost:8601',
    worker: 'specy-nightchime',
    remote: false,
    collector: 'http://collector.specy.localhost:8705',
  },
  beta: {
    origin: 'https://beta.nightchime-api.specy.app',
    worker: 'specy-nightchime-beta',
    remote: true,
    collector: '',
  },
  none: { origin: '', worker: null, remote: false, collector: '' },
};

/**
 * Where each App runs locally: the address the local music service accepts it at (specy-services,
 * packages/servers/src/servers.ts, the music App Service's APPS). The browser resolves
 * *.localhost itself, and the App and the service are then on one site, so that the browser sends
 * the service's sign-in cookie with the App's calls.
 */
export const LOCAL_APP_ADDRESSES = {
  sky: { host: 'sky-music.specy.localhost', port: 8602 },
  genshin: { host: 'genshin-music.specy.localhost', port: 8603 },
};

/** The choice on this command, or `fallback` when it names none; exits on one it does not know. */
export function musicChoice(argv = process.argv, env = process.env, fallback = 'local') {
  const flag = argv.find((arg) => arg.startsWith('--music='));
  const chosen = flag !== undefined ? flag.slice('--music='.length) : env.MUSIC_SERVICE || fallback;
  if (chosen !== null && !(chosen in MUSIC_SERVICES)) {
    console.error(`Unknown music service "${chosen}": choose local, beta or none.`);
    process.exit(1);
  }
  return chosen;
}

/**
 * The environment a command runs with for that choice: PUBLIC_MUSIC_SERVICE_ORIGIN, MUSIC_SERVICE,
 * and PUBLIC_MUSIC_SIGN_IN, off against Beta's service (src/lib/sync/config.ts, MUSIC_SIGN_IN_HERE).
 */
export function musicEnv(choice, env = process.env) {
  if (choice === null) return {};
  const origin = env.PUBLIC_MUSIC_SERVICE_ORIGIN ?? MUSIC_SERVICES[choice].origin;
  return {
    MUSIC_SERVICE: choice,
    PUBLIC_MUSIC_SERVICE_ORIGIN: origin,
    PUBLIC_MUSIC_SIGN_IN: origin === MUSIC_SERVICES.beta.origin ? 'off' : 'on',
  };
}

/**
 * The environment a command runs with for the Collector of that choice: PUBLIC_COLLECTOR_ORIGIN, the
 * one set in the environment where it is (even empty, which keeps the Collector off), else the
 * choice's `collector`. Nothing for no choice: a build for people takes it from the deploy
 * workflows' variables.
 */
export function collectorEnv(choice, env = process.env) {
  if (choice === null) return {};
  return {
    PUBLIC_COLLECTOR_ORIGIN: env.PUBLIC_COLLECTOR_ORIGIN ?? MUSIC_SERVICES[choice].collector,
  };
}

/** What a local run against Beta's service says as it starts. */
export const BETA_FROM_LOCAL_NOTE = [
  "Against Beta's music service from this local address, only public reading works: the Song",
  "Library's pages, its songs and their files. Beta takes no other call from a local address, and",
  'its sign-in cookie is never sent from another site, so signing in, sync and publishing do not',
  'work here; the App says so in the place of signing in. To sign in, use the local music service',
  "(--music=local, the default, with specy-services' pnpm start).",
].join('\n');
