import clc from 'cli-color';
import { execSync } from 'child_process';
import { prepareGameStatic } from './gameStatic.js';
import {
  BETA_FROM_LOCAL_NOTE,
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
// Phase 5 Task 1: src/service-worker.ts reads PUBLIC_SW_VERSION via `$env/static/public`,
// which is a hard build error if the name is absent from process.env at all — unlike
// scripts/buildApp.js (which this mirrors), a missing value here can't just "quietly
// interpolate as undefined" the way old's raw env read did, so dev mode needs a real value
// set too, not only production builds.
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
  const env = musicEnv(music);
  const { host, port } = LOCAL_APP_ADDRESSES[id];
  await prepareGameStatic(id, '');
  console.log(clc.yellow.bold(`Starting ${chosenApp} dev server`));
  console.log(
    env.PUBLIC_MUSIC_SERVICE_ORIGIN === ''
      ? clc.yellow('Music service: none (the switch is off; ?music-demo opens the demo)')
      : clc.yellow(`Music service: ${music}, ${env.PUBLIC_MUSIC_SERVICE_ORIGIN}`)
  );
  console.log(clc.yellow(`Open http://${host}:${port}`));
  if (music === 'local')
    console.log(clc.yellow("Start the local servers first: specy-services' pnpm start."));
  if (env.PUBLIC_MUSIC_SIGN_IN === 'off') console.log(clc.red.bold(BETA_FROM_LOCAL_NOTE));
  execSync(`npm run dev -- --host 127.0.0.1 --port ${port} --strictPort`, {
    stdio: 'inherit',
    env: { ...process.env, ...env, PUBLIC_GAME: id, PUBLIC_SW_VERSION: SW_VERSION },
  });
}

execute();
