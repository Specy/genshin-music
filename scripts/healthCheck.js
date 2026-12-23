// Asks each production server the Apps call for one answer, and fails when one does not give it
// (.github/workflows/healthCheck.yml, every 15 minutes). The requests and the answers are those of
// the check that ends each server's deploy (specy-services, packages/infra/src/rules/deploy.ts), so
// one that passes has read its configuration, and all but the Collector their database too. Plain
// Node with nothing to install; test/healthCheck.test.ts holds the paths to @specy/specy-client's.
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const PUBLIC_SONGS = `/public/songs/list?data=${encodeURIComponent(JSON.stringify({ json: { game: 'sky' } }))}`;

export const SERVERS = [
  { name: 'Accounts', origin: 'https://accounts.specy.app', path: '/sign-in', status: 200 },
  {
    name: 'Music service',
    origin: 'https://nightchime-api.specy.app',
    path: PUBLIC_SONGS,
    status: 200,
  },
  {
    // A preflight from no App's address, which the Collector refuses whether collection is on or off.
    name: 'Collector',
    origin: 'https://collector.specy.app',
    path: '/events',
    method: 'OPTIONS',
    status: 403,
    code: 'ORIGIN_NOT_ALLOWED',
  },
  { name: 'Feedback', origin: 'https://feedback.specy.app', path: '/health', status: 204 },
];

/** A server is asked again before it counts as down, so that one lost request wakes nobody. */
const TRIES = 3;
const GAP_MS = 20_000;
const ANSWER_MS = 15_000;

/** What is wrong with a server's answer to one request, or null. */
async function problemOf({ origin, path, method = 'GET', status, code }) {
  try {
    const response = await fetch(origin + path, {
      method,
      // A redirect is an answer, and not the one expected.
      redirect: 'manual',
      signal: AbortSignal.timeout(ANSWER_MS),
    });
    const body = await response.text();
    if (response.status !== status) return `answered ${response.status}, not ${status}`;
    if (code !== undefined && codeOf(body) !== code)
      return `answered ${status} without the code ${code}`;
    return null;
  } catch (error) {
    return `gave no answer (${error.cause?.code ?? error.name})`;
  }
}

function codeOf(body) {
  try {
    return JSON.parse(body)?.code;
  } catch {
    return undefined;
  }
}

/** The servers that gave a wrong answer, or none, every time they were asked, each with the last problem. */
export async function serversDown(servers = SERVERS, gapMs = GAP_MS) {
  const problems = await Promise.all(
    servers.map(async (server) => {
      let problem = await problemOf(server);
      for (let tries = 1; problem !== null && tries < TRIES; tries++) {
        await wait(gapMs);
        problem = await problemOf(server);
      }
      return { name: server.name, problem };
    })
  );
  return problems.filter(({ problem }) => problem !== null);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const down = await serversDown();
  for (const { name, problem } of down) console.log(`::error::${name} ${problem}.`);
  if (down.length === 0) console.log(`All ${SERVERS.length} servers answer as they should.`);
  else process.exitCode = 1;
}
