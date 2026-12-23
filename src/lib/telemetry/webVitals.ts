/**
 * Web vitals, once per page load (ADR-0022): Largest Contentful Paint, Interaction to Next Paint and
 * Cumulative Layout Shift, read from the browser's PerformanceObserver (no library) and emitted as
 * the page first hides, when each has its final value: `perf.lcp` and `perf.inp` in ms, `perf.cls`
 * as the score times 1000, rounded (a score of 0.1, the edge of "good", is 100). A browser that
 * does not measure one (Safari has no LCP or layout shifts before 2025) sends nothing for it; a
 * page hidden before anyone interacted sends no INP.
 *
 * Measured as the web-vitals library does, simplified: LCP is the last candidate seen; CLS the
 * largest session window of shifts not caused by input (shifts less than 1 s apart, at most 5 s
 * long); INP the longest interaction, but one for every 50 interactions left out (an approximate
 * 98th percentile).
 */
import type { EventName } from './catalog';
import type { EventExtra } from './sink';

type Emit = (name: EventName, extra?: EventExtra) => void;

interface Shift {
  readonly value: number;
  readonly startTime: number;
  readonly hadRecentInput: boolean;
}

interface Interaction {
  readonly interactionId: number;
  readonly duration: number;
}

/** The largest session window of `shifts` (in the order they happened), those after input left out. */
export function clsOf(shifts: readonly Shift[]): number {
  let largest = 0;
  let session = 0;
  let first = 0;
  let last = 0;
  for (const shift of shifts) {
    if (shift.hadRecentInput) continue;
    if (session > 0 && shift.startTime - last < 1000 && shift.startTime - first < 5000) {
      session += shift.value;
    } else {
      session = shift.value;
      first = shift.startTime;
    }
    last = shift.startTime;
    largest = Math.max(largest, session);
  }
  return largest;
}

/** The INP of `events` (each interaction its longest event), or null with no interaction. */
export function inpOf(events: readonly Interaction[]): number | null {
  const longest = new Map<number, number>();
  for (const event of events) {
    if (!event.interactionId) continue;
    longest.set(
      event.interactionId,
      Math.max(longest.get(event.interactionId) ?? 0, event.duration)
    );
  }
  if (longest.size === 0) return null;
  const durations = [...longest.values()].sort((a, b) => b - a);
  return durations[Math.min(durations.length - 1, Math.floor(durations.length / 50))];
}

/** At most this many interactions are kept, which is enough for INP up to 500 of them. */
const INTERACTIONS_KEPT = 1000;

/**
 * Starts measuring; `report()` emits the three once, the first time it is called (as the page
 * first hides), and stops measuring. `stop()` stops without emitting.
 */
export function watchWebVitals(emit: Emit): { report(): void; stop(): void } {
  const observers: PerformanceObserver[] = [];
  let lcp: number | null = null;
  let clsSupported = false;
  const shifts: Shift[] = [];
  const interactions: Interaction[] = [];
  let done = false;

  function observe(type: string, take: (entries: PerformanceEntryList) => void, extra = {}): void {
    try {
      if (!PerformanceObserver.supportedEntryTypes?.includes(type)) return;
      const observer = new PerformanceObserver((list) => {
        try {
          take(list.getEntries());
        } catch {
          // Telemetry never breaks the App.
        }
      });
      observer.observe({ type, buffered: true, ...extra } as PerformanceObserverInit);
      observers.push(observer);
      if (type === 'layout-shift') clsSupported = true;
    } catch {
      // A browser that does not measure it sends nothing for it.
    }
  }

  if (typeof PerformanceObserver !== 'undefined') {
    observe('largest-contentful-paint', (entries) => {
      const last = entries.at(-1);
      if (last !== undefined) lcp = last.startTime;
    });
    observe('layout-shift', (entries) => {
      for (const entry of entries) shifts.push(entry as unknown as Shift);
    });
    const takeInteractions = (entries: PerformanceEntryList) => {
      for (const entry of entries) {
        const { interactionId, duration } = entry as unknown as Interaction;
        if (interactionId && interactions.length < INTERACTIONS_KEPT) {
          interactions.push({ interactionId, duration });
        }
      }
    };
    observe('event', takeInteractions, { durationThreshold: 40 });
    observe('first-input', takeInteractions);
  }

  function stop(): void {
    for (const observer of observers) {
      try {
        observer.disconnect();
      } catch {
        // Telemetry never breaks the App.
      }
    }
    observers.length = 0;
  }

  return {
    report() {
      if (done) return;
      done = true;
      try {
        for (const observer of observers) take(observer);
        if (lcp !== null) emit('perf.lcp', { value: Math.round(lcp) });
        const inp = inpOf(interactions);
        if (inp !== null) emit('perf.inp', { value: Math.round(inp) });
        if (clsSupported) emit('perf.cls', { value: Math.round(clsOf(shifts) * 1000) });
      } catch {
        // Telemetry never breaks the App.
      }
      stop();
    },
    stop() {
      done = true;
      stop();
    },
  };

  /** Hands the observer's entries not yet delivered to its callback, as the page hides. */
  function take(observer: PerformanceObserver): void {
    try {
      const pending = observer.takeRecords();
      if (pending.length === 0) return;
      for (const entry of pending) {
        if (entry.entryType === 'largest-contentful-paint') lcp = entry.startTime;
        else if (entry.entryType === 'layout-shift') shifts.push(entry as unknown as Shift);
        else {
          const { interactionId, duration } = entry as unknown as Interaction;
          if (interactionId && interactions.length < INTERACTIONS_KEPT) {
            interactions.push({ interactionId, duration });
          }
        }
      }
    } catch {
      // Telemetry never breaks the App.
    }
  }
}
