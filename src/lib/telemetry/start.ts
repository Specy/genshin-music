/**
 * Starts telemetry as the App's shell mounts (src/lib/components/shell/AppInit.svelte): reads the
 * person's answer, adds the sinks and follows the screens. Only the shell imports this file; the
 * rest of the App emits through ./index.ts, which imports nothing of what is wired here.
 */
import { game } from '$game';
import { APP_VERSION } from '$core/sharedConfig';
import { emit, flush, setSinks, type TelemetrySink } from './index';
import { collectorSink } from './collectorSink';
import { BUILD_NUMBER, COLLECTOR_ORIGIN } from './config';
import { telemetryConsent } from './consent.svelte';
import { readContext } from './context';
import { devSink } from './devSink';
import { googleAnalytics } from './googleAnalytics';
import { currentScreen, ScreenFollower, setCurrentScreen } from './screen';
import { watchWebVitals } from './webVitals';
import { appStartKind, followRestores } from '$lib/appStart';
import { hearLibraryEvents } from '$core/Services/library';
import { sendStorageEvent } from './storageEvents';

const screens = new ScreenFollower(emit, undefined, setCurrentScreen);

/** After a navigation that is not a shallow one: emits the screens' `screen.leave` and `screen.view`. */
export function screenNavigated(routeId: string | null, path: string): void {
  try {
    screens.navigated(routeId, path, document.visibilityState !== 'hidden');
  } catch {
    // Telemetry never breaks the App.
  }
}

/** Starts telemetry in the browser; gives back what stops it. */
export function startTelemetry(): () => void {
  telemetryConsent.load();
  // Measured from now; emitted once, as the page first hides (./webVitals.ts).
  const vitals = watchWebVitals(emit);

  // As the page hides, the screen's leave is emitted and every sink flushed: this listener flushes
  // by itself, so that it does not matter whether the Collector's client hears the hiding first.
  const onHidden = () => {
    if (document.visibilityState !== 'hidden') return;
    screens.hidden();
    vitals.report();
    flush();
  };
  const onPageHide = () => {
    screens.hidden();
    vitals.report();
    flush();
  };
  document.addEventListener('visibilitychange', onHidden);
  window.addEventListener('pagehide', onPageHide);

  const sinks: TelemetrySink[] = [];
  let reporter: Parameters<typeof setSinks>[1] = null;
  if (COLLECTOR_ORIGIN !== '') {
    const collector = collectorSink({
      collector: COLLECTOR_ORIGIN,
      build: BUILD_NUMBER,
      screen: currentScreen,
      context: readContext,
      device: () => telemetryConsent.device(),
    });
    sinks.push(collector.sink);
    reporter = collector.reporter;
  }
  sinks.push(googleAnalytics({ ...game.meta.analytics, version: APP_VERSION }));
  if (import.meta.env.DEV) sinks.push(devSink());
  setSinks(sinks, reporter);
  emit('app.started', { detail: appStartKind() });
  // What the songs' storage tells (the move, the integrity check, the restores, the old copy), as
  // Usage Events (./storageEvents.ts). Set here, before the shell starts the library.
  hearLibraryEvents((event) => sendStorageEvent(event));
  // A page the browser brings back from its back-forward cache starts again without the shell mounting.
  const stopRestores = followRestores();

  // As the page shows again, the screen's `screen.view` goes AFTER the Collector's client heard the
  // showing, which starts a new visit after 30 minutes hidden: this listener is added after the
  // client's, so that the view is the new visit's first event and not the old one's last.
  const onShown = () => {
    if (document.visibilityState === 'visible') screens.shown();
  };
  document.addEventListener('visibilitychange', onShown);

  return () => {
    hearLibraryEvents(() => {});
    stopRestores();
    document.removeEventListener('visibilitychange', onHidden);
    document.removeEventListener('visibilitychange', onShown);
    window.removeEventListener('pagehide', onPageHide);
    screens.reset();
    vitals.stop();
    setSinks([]);
  };
}
