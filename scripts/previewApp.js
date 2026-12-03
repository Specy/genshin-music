// Serves a game's build with its Worker in Wrangler's local runtime (wrangler dev), as Cloudflare
// will: the static assets, and the Song Library's pages rendered on the server, whose MUSIC binding
// reaches the local music Worker (specy-services' `pnpm start`) by default, or Beta's with
// --music=beta (scripts/musicService.js). It runs at the local address the local music service
// accepts the App at, http://<game>-music.specy.localhost:<port>. Build first with the same choice:
//   npm run build:sky -- --music=local && npm run preview:sky
import { execSync } from 'child_process';
import { BETA_FROM_LOCAL_NOTE, LOCAL_APP_ADDRESSES, musicChoice } from './musicService.js';

const GAMES = { Sky: 'sky', Genshin: 'genshin' };
const id = GAMES[process.argv[2]];
if (id === undefined) {
  console.error('Please specify an app name [Sky/Genshin]');
  process.exit(1);
}
const music = musicChoice();
const { host, port } = LOCAL_APP_ADDRESSES[id];
const environment = music === 'beta' ? `${id}-local-beta` : id;
console.log(`Open http://${host}:${port} (music service: ${music})`);
// The build was made with the same choice (npm run build:<game> -- --music=beta), which told the App.
if (music === 'beta') console.log(BETA_FROM_LOCAL_NOTE);
execSync(`npx wrangler dev --env ${environment} --ip 127.0.0.1 --port ${port}`, {
  stdio: 'inherit',
});
