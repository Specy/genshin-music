// The scheduled check of the production servers (scripts/healthCheck.js), against a small server on
// this machine that stands in for them.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { EVENTS_PATH } from '@specy/specy-client/events';
import { MUSIC_PUBLIC_PATH } from '@specy/specy-client/music';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import { SERVERS, serversDown } from '../scripts/healthCheck.js';

type Answer = { status: number; body?: string; headers?: Record<string, string> };

const GOOD: Record<string, Answer> = {
  'GET /sign-in': { status: 200, body: '<html>' },
  [`GET ${MUSIC_PUBLIC_PATH}/songs/list`]: { status: 200, body: '{"json":[]}' },
  [`OPTIONS ${EVENTS_PATH}`]: { status: 403, body: '{"code":"ORIGIN_NOT_ALLOWED"}' },
  'GET /health': { status: 204 },
};

let server: Server | undefined;
afterEach(() => server?.close());

/** The servers of the check, all at one stand-in that answers by method and path, and what it was asked. */
async function standIn(answers: (asked: string, times: number) => Answer | undefined) {
  const asked: string[] = [];
  const listening = createServer((request, response) => {
    const key = `${request.method} ${request.url?.split('?')[0]}`;
    asked.push(key);
    const answer = answers(key, asked.filter((other) => other === key).length) ?? { status: 404 };
    response.writeHead(answer.status, answer.headers).end(answer.body);
  });
  server = listening;
  await new Promise<void>((resolve) => listening.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(listening.address() as AddressInfo).port}`;
  return { servers: SERVERS.map((one) => ({ ...one, origin })), asked };
}

describe('the health check of the production servers', () => {
  it('asks only the servers the Apps call, over https', () => {
    expect(SERVERS.map(({ origin }) => origin)).toEqual([
      'https://accounts.specy.app',
      'https://nightchime-api.specy.app',
      'https://collector.specy.app',
      'https://feedback.specy.app',
    ]);
  });

  it('finds nothing down when each gives the answer its deploy waits for, and asks each once', async () => {
    const { servers, asked } = await standIn((key) => GOOD[key]);
    expect(await serversDown(servers, 0)).toEqual([]);
    expect(asked.sort()).toEqual(Object.keys(GOOD).sort());
  });

  it('names each server that keeps giving a wrong answer, a redirect among them', async () => {
    const bad: Record<string, Answer> = {
      ...GOOD,
      'GET /sign-in': { status: 500 },
      [`OPTIONS ${EVENTS_PATH}`]: { status: 403, body: 'Forbidden' },
      'GET /health': { status: 302, headers: { location: '/sign-in' } },
    };
    const { servers, asked } = await standIn((key) => bad[key]);
    expect(await serversDown(servers, 0)).toEqual([
      { name: 'Accounts', problem: 'answered 500, not 200' },
      { name: 'Collector', problem: 'answered 403 without the code ORIGIN_NOT_ALLOWED' },
      { name: 'Feedback', problem: 'answered 302, not 204' },
    ]);
    expect(asked.filter((key) => key === 'GET /health')).toHaveLength(3);
  });

  it('lets one lost answer pass, and says when nothing answers at all', async () => {
    const { servers } = await standIn((key, times) => (times === 1 ? { status: 503 } : GOOD[key]));
    expect(await serversDown(servers, 0)).toEqual([]);
    const closed = [{ ...SERVERS[0], origin: 'http://127.0.0.1:1' }];
    const [down] = await serversDown(closed, 0);
    expect(down.problem).toContain('gave no answer');
  });
});
