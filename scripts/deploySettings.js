// What stops a production deploy (.github/workflows/Deploy.yml) from shipping an App that is only
// half configured. Each of the three is empty in a build whose variable is not set, and the App then
// goes without that part and says nothing: no Accounts, sync or Song Library, no Usage Events or
// Error Reports, or a stand-in for the check a reader with no sign-in passes.
import { pathToFileURL } from 'node:url';

/**
 * Why a production deploy may not go on with these environment variables, one line for each, none
 * when it may. `WITHOUT_ACCOUNTS` is the workflow's own input, for a build with no music service on
 * purpose: only then may the variables be empty, and MUSIC_SERVICE_ORIGIN has to be.
 */
export function deployProblems(env) {
  const without = env.WITHOUT_ACCOUNTS === 'true';
  const problems = [];
  for (const name of ['MUSIC_SERVICE_ORIGIN', 'COLLECTOR_ORIGIN', 'MUSIC_TURNSTILE_SITE_KEY']) {
    const value = env[name] ?? '';
    if (value === '') {
      if (!without) problems.push(`The repository variable ${name} is empty.`);
    } else if (without && name === 'MUSIC_SERVICE_ORIGIN') {
      problems.push(
        `without-accounts was ticked, but the repository variable ${name} is set: the build would have Accounts.`
      );
    } else if (name.endsWith('_ORIGIN') && !isOrigin(value)) {
      problems.push(
        `The repository variable ${name} has to be an https address with nothing after the host, not even a slash.`
      );
    }
  }
  return problems;
}

/** The Apps compare these addresses and put paths after them as they are. */
function isOrigin(value) {
  return value.startsWith('https://') && URL.canParse(value) && new URL(value).origin === value;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const problems = deployProblems(process.env);
  for (const problem of problems) console.log(`::error::${problem}`);
  if (problems.length > 0) process.exitCode = 1;
}
