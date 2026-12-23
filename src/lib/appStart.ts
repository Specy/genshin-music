/**
 * How the App started, as `app.started`'s detail names it ($lib/telemetry/catalog/app.ts):
 *
 * - `warm`: the page was served by the App's service worker (its files came from the device, as on
 *   any visit after the first, a reload included), or the browser brought the page back from its
 *   back-forward cache, where nothing started again;
 * - `cold`: anything else: a first visit, a browser without a service worker, or the worker not
 *   installed yet, when every file came from the network.
 *
 * The telemetry's start ($lib/telemetry/start.ts) is what emits `app.started`; it is to pass
 * `appStartKind()` as the detail, and `followRestores` emits the start of a page brought back.
 */
import { emit } from '$lib/telemetry';

export type AppStartKind = 'cold' | 'warm';

/** How the page now showing started: warm when a service worker controls it. */
export function appStartKind(
  serviceWorker: Pick<ServiceWorkerContainer, 'controller'> | undefined = typeof navigator ===
  'undefined'
    ? undefined
    : navigator.serviceWorker
): AppStartKind {
  return serviceWorker?.controller ? 'warm' : 'cold';
}

/**
 * Emits `app.started` (warm) each time the browser brings the page back from its back-forward
 * cache, where the App's shell does not mount again; gives back what stops it.
 */
export function followRestores(
  target: Pick<Window, 'addEventListener' | 'removeEventListener'> = window
): () => void {
  const onShow = (event: PageTransitionEvent) => {
    if (event.persisted) emit('app.started', { detail: 'warm' });
  };
  target.addEventListener('pageshow', onShow);
  return () => target.removeEventListener('pageshow', onShow);
}
