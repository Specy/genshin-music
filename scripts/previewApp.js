// Serves a game's build with its Worker in Wrangler's local runtime (wrangler dev), as Cloudflare
// will: the static assets, and the Song Library's pages rendered on the server, whose MUSIC binding
// reaches the local music Worker (specy-services' `pnpm start`) by default, or Beta's with
// --music=beta (scripts/musicService.js). It runs at the local address the local music service
// accepts the App at, http://<game>-music.specy.localhost:<port>. Build first with the same choice:
//   pnpm run build:sky --music=local && pnpm run preview:sky
import { execSync } from 'child_process';
import { BETA_FROM_LOCAL_NOTE, LOCAL_APP_ADDRESSES, musicChoice } from './musicService.js';
import { previewPlan, readBuildInfo } from './previewPlan.js';

const GAMES = {
  Sky: { id: 'sky', outDir: 'skyMusic' },
  Genshin: { id: 'genshin', outDir: 'genshinMusic' },
};
const game = GAMES[process.argv[2]];
if (game === undefined) {
  console.error('Please specify an app name [Sky/Genshin]');
  process.exit(1);
}
const { id, outDir } = game;
const music = musicChoice();
const { host, port } = LOCAL_APP_ADDRESSES[id];
// A build under its subpath is not served at the root (scripts/previewPlan.js).
const plan = previewPlan(id, outDir, music, readBuildInfo(outDir));
if (plan.kind === 'refused') {
  console.error(plan.message);
  process.exit(1);
}
const { environment } = plan;
console.log(`Open http://${host}:${port} (music service: ${music})`);
// The build was made with the same choice (pnpm run build:<game> --music=beta), which told the App.
if (music === 'beta') console.log(BETA_FROM_LOCAL_NOTE);
execSync(`pnpm exec wrangler dev --env ${environment} --ip 127.0.0.1 --port ${port}`, {
  stdio: 'inherit',
});
