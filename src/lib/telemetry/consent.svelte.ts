/**
 * The person's answer about telemetry, and the device ID it allows (ADR-0022). It is given with the
 * "Remember this device" switch, at the bottom of every Settings panel and on /privacy
 * (src/lib/components/settings/RememberDeviceRow.svelte): on is `granted`, off is `denied`, and a
 * switch never turned on, or turned off by the date, is `unknown`. Nothing pops up to ask.
 *
 * - `granted`: a device ID is made and kept on the device with the date of agreement, so that the
 *   Collector can see a visit come back. 13 months after the agreement it is deleted and the answer
 *   goes back to `unknown`, so that the person is asked again (the longest the French regulator,
 *   CNIL, accepts for an audience-measurement identifier).
 * - `denied`: the device ID is deleted at once; the answer is kept, with its date, for the same 13
 *   months, so that the person is not asked again before then.
 * - `unknown`: not asked yet, or asked too long ago. Nothing is kept.
 *
 * What everyone sends, whatever the answer, is the visit: an ID held in memory only, by the
 * Collector's client. Google Analytics, while it lasts, runs whatever the answer
 * (googleAnalyticsAllowed in googleAnalytics.ts).
 *
 * Kept in localStorage under the game's storage prefix, as every other preference. Every read and
 * write is guarded: a browser that refuses storage keeps the answer for the page only.
 */
import { GAME_IDENTITY } from '$game/identity';
import { answerExpiresAt } from './answerExpiry';

export { ANSWER_KEPT_MONTHS, answerExpiresAt } from './answerExpiry';

export type Consent = 'granted' | 'denied' | 'unknown';

export const CONSENT_KEY = `${GAME_IDENTITY.storageId}_telemetry_consent`;

type Stored =
  | { readonly state: 'granted'; readonly device: string; readonly at: number }
  | { readonly state: 'denied'; readonly at: number };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function parse(raw: string | null): Stored | null {
  if (raw === null) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return null;
    const { state, device, at } = value as Record<string, unknown>;
    if (typeof at !== 'number' || !Number.isFinite(at)) return null;
    if (state === 'denied') return { state, at };
    if (state === 'granted' && typeof device === 'string' && UUID.test(device))
      return { state, device, at };
    return null;
  } catch {
    return null;
  }
}

function newDeviceId(): string | null {
  try {
    const id = globalThis.crypto?.randomUUID?.();
    return typeof id === 'string' && UUID.test(id) ? id : null;
  } catch {
    return null;
  }
}

function storageOf(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

class TelemetryConsent {
  /** The answer now; reactive, for the question that asks it. */
  state: Consent = $state('unknown');
  #stored: Stored | null = null;

  /**
   * Reads the answer kept on the device, deleting one older than ANSWER_KEPT_MONTHS (and a
   * malformed one): then the answer is `unknown` and the question shows again.
   */
  load(now: number = Date.now()): Consent {
    const storage = storageOf();
    let stored: Stored | null;
    try {
      stored = parse(storage?.getItem(CONSENT_KEY) ?? null);
      if (stored === null || now >= answerExpiresAt(stored.at)) {
        storage?.removeItem(CONSENT_KEY);
        stored = null;
      }
    } catch {
      stored = null;
    }
    this.#stored = stored;
    this.state = stored?.state ?? 'unknown';
    return this.state;
  }

  /**
   * Keeps the person's answer. `granted` makes the device ID (a grant already kept keeps its ID
   * and its date); `denied` and `unknown` delete it at once.
   */
  set(next: Consent, now: number = Date.now()): void {
    let stored: Stored | null = null;
    if (next === 'granted') {
      if (this.#stored?.state === 'granted') stored = this.#stored;
      else {
        const device = newDeviceId();
        stored = device === null ? null : { state: 'granted', device, at: now };
      }
    } else if (next === 'denied') stored = { state: 'denied', at: now };
    this.#stored = stored;
    this.state = next;
    try {
      const storage = storageOf();
      if (stored === null) storage?.removeItem(CONSENT_KEY);
      else storage?.setItem(CONSENT_KEY, JSON.stringify(stored));
    } catch {
      // Kept for this page only.
    }
  }

  /**
   * The device ID, only while the answer is `granted` and younger than ANSWER_KEPT_MONTHS: read as
   * each batch is sent, so that a page left open past the date stops sending it and asks again.
   */
  device(now: number = Date.now()): string | null {
    const stored = this.#stored;
    if (stored?.state !== 'granted') return null;
    if (now < answerExpiresAt(stored.at)) return stored.device;
    this.load(now);
    return null;
  }
}

export const telemetryConsent = new TelemetryConsent();
