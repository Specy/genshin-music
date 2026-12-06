import clc from 'cli-color';
import { execSync } from 'child_process';
import { prepareGameStatic } from './gameStatic.js';
import {
  BETA_FROM_LOCAL_NOTE,
  collectorEnv,
  LOCAL_APP_ADDRESSES,
  musicChoice,
  musicEnv,
} from './musicService.js';

const GAMES = {
  Sky: { id: 'sky' },
  Genshin: { id: 'genshin' },
};
const chosenApp = process.argv[2];
const date = new Date();
// src/service-worker.ts reads PUBLIC_SW_VERSION from `$app/env/public` (declared in src/env.ts),
// as scripts/buildApp.js sets it for a build. The development server would fall back to 'dev';
// a real per-run value here keeps the worker's caches apart between runs, as a deploy's are.
const SW_VERSION = `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}_${date.getHours()}-${date.getMinutes()}`;

if (!['Genshin', 'Sky'].includes(chosenApp)) {
  console.error('Please specify an app name [Sky/Genshin]');
  process.exit(1);
}

async function execute() {
  const { id } = GAMES[chosenApp];
  // The music App Service it talks to: the local one unless --music= or MUSIC_SERVICE says
  // otherwise (scripts/musicService.js). The App then runs at the local address the service
  // accepts it at, http://<game>-music.specy.localhost:<port>.
  const music = musicChoice();
  const env = { ...musicEnv(music), ...collectorEnv(music) };
  const { host, port } = LOCAL_APP_ADDRESSES[id];
  await prepareGameStatic(id, '');
  console.log(clc.yellow.bold(`Starting ${chosenApp} dev server`));
  console.log(
    env.PUBLIC_MUSIC_SERVICE_ORIGIN === ''
      ? clc.yellow('Music service: none (the switch is off; ?music-demo opens the demo)')
      : clc.yellow(`Music service: ${music}, ${env.PUBLIC_MUSIC_SERVICE_ORIGIN}`)
  );
  if (env.PUBLIC_COLLECTOR_ORIGIN)
    console.log(clc.yellow(`Usage events: ${env.PUBLIC_COLLECTOR_ORIGIN}`));
  console.log(clc.yellow(`Open http://${host}:${port}`));
  if (music === 'local')
    console.log(clc.yellow("Start the local servers first: specy-services' pnpm start."));
  if (env.PUBLIC_MUSIC_SIGN_IN === 'off') console.log(clc.red.bold(BETA_FROM_LOCAL_NOTE));
  execSync(`pnpm run dev --host 127.0.0.1 --port ${port} --strictPort`, {
    stdio: 'inherit',
    env: { ...process.env, ...env, PUBLIC_GAME: id, PUBLIC_SW_VERSION: SW_VERSION },
  });
}

execute();
