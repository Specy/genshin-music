import clc from 'cli-color';
import { execSync } from 'child_process';
import { prepareGameStatic } from './gameStatic.js';
import { packageGame, startPackaging, writeSingleDomain } from './packageWorker.js';
import { collectorEnv, musicChoice, musicEnv } from './musicService.js';
import { writeLibraryShellFiles } from './libraryShellFiles.js';
import { appBuildNumber, moveMaps } from './buildMaps.js';

// `app` is the Collector's name of the App, which names its source maps (scripts/buildMaps.js).
const GAMES = {
  Sky: { id: 'sky', outDir: 'skyMusic', app: 'sky-music' },
  Genshin: { id: 'genshin', outDir: 'genshinMusic', app: 'genshin-music' },
};
const chosenApp = process.argv[2];
// Historical quirk, preserved: any third argument that is not a --flag (scripts pass "false")
// builds under a subpath.
const noRoot = process.argv.slice(3).some((arg) => !arg.startsWith('--'));
const date = new Date();
// scripts/commentOnlyCheck.js pins PUBLIC_SW_VERSION so two builds of identical
// source hash identically; every other caller leaves it unset and gets today's
// fresh timestamp, same as before this fallback existed. Also feeds Kit's
// BUILD_VERSION_NAME below, so the SW cache key and Kit's version.name are one value.
const SW_VERSION =
  process.env.PUBLIC_SW_VERSION ||
  `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}_${date.getHours()}-${date.getMinutes()}`;

if (!['Genshin', 'Sky', 'All'].includes(chosenApp)) {
  console.error('Please specify an app name [Sky / Genshin / All]');
  process.exit(1);
}

// The music App Service the build talks to. A build for people takes it from the environment, as
// the deploy workflows set PUBLIC_MUSIC_SERVICE_ORIGIN from the repository's variables, and has
// none without it; --music=local|beta|none (scripts/musicService.js) is for a local build, such as
// one to preview with pnpm run preview:*.
// The same for the Collector (PUBLIC_COLLECTOR_ORIGIN, src/lib/telemetry/config.ts).
const buildChoice = musicChoice(process.argv, {}, null);
const musicBuildEnv = { ...musicEnv(buildChoice), ...collectorEnv(buildChoice) };

async function execute() {
  const toBuild = chosenApp === 'All' ? ['Sky', 'Genshin'] : [chosenApp];
  try {
    startPackaging();
    for (const app of toBuild) {
      const { id, outDir, app: appName } = GAMES[app];
      // Historical quirk, preserved: NO third argv → base '' (production
      // build:all); ANY third argv (scripts pass "false") → subpath base.
      const basePath = noRoot ? `/${outDir}` : '';
      console.log(clc.bold.yellow(`Building ${app}...`));
      await prepareGameStatic(id, basePath);
      execSync('pnpm run build', {
        stdio: 'inherit',
        env: {
          ...process.env,
          ...musicBuildEnv,
          PUBLIC_GAME: id,
          PUBLIC_SW_VERSION: SW_VERSION,
          // Kit's `version.name` (vite.config.ts). It MUST change per deploy: Kit's client
          // compares the version baked into the bundle against `_app/version.json` whenever a
          // load fails, and hard-navigates instead of rendering the error page when they
          // differ - the recovery for a tab that was open across a deploy and imports a hashed
          // chunk that no longer exists. Same timestamp as the SW cache key, one build
          // identity. The `process.env` read (not just SW_VERSION) preserves the pin that
          // commentOnlyCheck.js/classAttrCheck.js set for their byte-identical comparisons.
          BUILD_VERSION_NAME: process.env.BUILD_VERSION_NAME || SW_VERSION,
          PUBLIC_BASE_PATH: basePath,
          // Hidden source maps of the browser's code (vite.config.ts), which moveMaps below takes
          // out of what is deployed. Only a build through this script writes them.
          BUILD_SOURCE_MAPS: 'hidden',
        },
      });
      // The adapter wrote the game to .svelte-kit/cloudflare (wrangler.jsonc's top level), where the
      // next game's build would overwrite it: its assets go to build/<game>, its Worker to
      // build/workers/<game>, as wrangler.jsonc's environments deploy them.
      // The files the library's shell needs with no connection, beside it (scripts/libraryShellFiles.js).
      writeLibraryShellFiles(basePath);
      packageGame(outDir, basePath);
      const build = appBuildNumber(SW_VERSION);
      const maps = moveMaps(outDir, { app: appName, build });
      console.log(
        clc.green(`${maps} source maps of ${appName} ${build} moved to build/maps/${outDir}`)
      );
      console.log(clc.green(`${app} build complete \n`));
    }
    // The Apps built under their base paths, as one Worker: the single-domain beta's with both, and
    // pnpm run preview's for one built alone (scripts/previewPlan.js).
    if (noRoot) writeSingleDomain(toBuild.map((app) => GAMES[app].outDir));
    console.log(clc.bold.green('Build complete \n'));
    process.exit(0);
  } catch (e) {
    console.log(clc.red('[Error]: There was an error building'));
    console.error(e);
    process.exit(1);
  }
}

execute();
