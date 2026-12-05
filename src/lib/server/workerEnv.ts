/**
 * The Worker's environment (src/cloudflare-workers.d.ts says what the App reads of it), or null
 * while pages are prerendered: a page prerendered may not look at it at all, and the adapter's
 * `cloudflare:workers` throws when it is read then. SvelteKit 3 no longer hands it to a request as
 * `event.platform.env`.
 */
import { env } from 'cloudflare:workers';
import { building } from '$app/env';

export type WorkerEnv = typeof env;

export function workerEnv(): WorkerEnv | null {
  return building ? null : env;
}
