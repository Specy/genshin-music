// Builds both Apps for the experiment environment and deploys each to its experiment Worker
// (scripts/experiment.js; specy-services' README, "The experiment environment"). Run by the owner,
// after specy-services' servers are deployed to experiment, with the experiment profile's token:
//
//   PUBLIC_TURNSTILE_SITE_KEY=<the key infra:plan prints> cf-exec experiment pnpm run deploy:experiment
//   PUBLIC_TURNSTILE_SITE_KEY=<the key> pnpm run build:experiment      # the build alone, no token
//
// It builds as `pnpm run build:all` does (scripts/buildApp.js), then runs
// `wrangler deploy --env sky-experiment` and `--env genshin-experiment`.
import clc from 'cli-color';
import { execSync } from 'child_process';
import { EXPERIMENT, experimentBuildEnv, experimentProblem } from './experiment.js';

const buildOnly = process.argv.includes('--build-only');
const problem = experimentProblem(process.env, !buildOnly);
if (problem !== null) {
  console.error(clc.red(problem));
  process.exit(2);
}

const env = { ...process.env, ...experimentBuildEnv(process.env) };
console.log(
  clc.bold.yellow(`Building both Apps for experiment, against ${EXPERIMENT.musicOrigin}`)
);
execSync('node ./scripts/buildApp.js All', { stdio: 'inherit', env });
if (buildOnly) process.exit(0);

for (const { app, environment, origin } of EXPERIMENT.apps) {
  console.log(clc.bold.yellow(`Deploying ${app} to ${origin}`));
  execSync(`pnpm exec wrangler deploy --env ${environment}`, { stdio: 'inherit', env });
}
console.log(clc.bold.green('Both Apps are deployed to experiment.'));
