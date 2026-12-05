import type { AnalyticsEvents } from './events';

export type AnalyticsConsent = 'granted' | 'denied' | 'unknown';

export interface AnalyticsSink {
  start(): void;
  stop?(): void;
  send<K extends keyof AnalyticsEvents>(name: K, params: AnalyticsEvents[K]): void;
}

let consent: AnalyticsConsent = 'unknown';
let sink: AnalyticsSink | null = null;
let activeSink: AnalyticsSink | null = null;

function updateActiveSink(): void {
  const next = consent === 'granted' ? sink : null;
  if (next === activeSink) return;

  const previous = activeSink;
  activeSink = null;
  try {
    previous?.stop?.();
  } catch {
    // Analytics failures must leave the app usable.
  }

  if (!next) return;
  try {
    next.start();
    activeSink = next;
  } catch {
    // Drop events until a sink starts successfully.
  }
}

export function setAnalyticsSink(next: AnalyticsSink | null): void {
  sink = next;
  updateActiveSink();
}

export function setAnalyticsConsent(next: AnalyticsConsent): void {
  consent = next;
  updateActiveSink();
}

export function track<K extends keyof AnalyticsEvents>(name: K, params: AnalyticsEvents[K]): void {
  try {
    activeSink?.send(name, params);
  } catch {
    // Analytics failures must leave the app usable.
  }
}
