import { SvelteDate, SvelteSet } from 'svelte/reactivity';
import { GAME_IDENTITY } from '$game/identity';
import type { Consent } from './consent.svelte';

export const GOOGLE_ANALYTICS_CONSENT_KEY = `${GAME_IDENTITY.storageId}_google_analytics_consent`;
export const GOOGLE_ANALYTICS_CHOICE_MONTHS = 6;

type Choice = { allowed: boolean; expiresAt: number };
let status = $state<Consent>('unknown');
let ready = $state(false);
let choice: Choice | null = null;
const listeners = new SvelteSet<(allowed: boolean) => void>();

export const googleAnalyticsConsent = {
  get ready(): boolean {
    return ready;
  },
  get state(): Consent {
    return status;
  },
};

function apply(next: Choice | null): void {
  choice = next;
  status = next === null ? 'unknown' : next.allowed ? 'granted' : 'denied';
  for (const listener of listeners) listener(status === 'granted');
}

function read(): Choice | null {
  try {
    const raw = localStorage.getItem(GOOGLE_ANALYTICS_CONSENT_KEY);
    if (raw === null) return null;
    const saved: unknown = JSON.parse(raw);
    if (
      saved !== null &&
      typeof saved === 'object' &&
      'allowed' in saved &&
      typeof saved.allowed === 'boolean' &&
      'expiresAt' in saved &&
      typeof saved.expiresAt === 'number' &&
      Number.isFinite(saved.expiresAt) &&
      saved.expiresAt > Date.now()
    ) {
      return { allowed: saved.allowed, expiresAt: saved.expiresAt };
    }
  } catch {
    // A browser that blocks storage can still keep a choice for the current page.
  }
  return null;
}

export function setGoogleAnalyticsConsent(allowed: boolean): void {
  const expiry = new SvelteDate();
  expiry.setMonth(expiry.getMonth() + GOOGLE_ANALYTICS_CHOICE_MONTHS);
  const next = { allowed, expiresAt: expiry.getTime() };
  try {
    localStorage.setItem(GOOGLE_ANALYTICS_CONSENT_KEY, JSON.stringify(next));
  } catch {
    // The current page still follows the choice.
  }
  apply(next);
}

/** Watches the choice in this tab, including withdrawal in another tab and expiry. */
export function watchGoogleAnalyticsConsent(listener: (allowed: boolean) => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  function changed(allowed: boolean): void {
    clearTimeout(timer);
    if (choice !== null) {
      // Browsers cap setTimeout at about 24 days.
      timer = setTimeout(
        refresh,
        Math.min(Math.max(0, choice.expiresAt - Date.now()), 2_147_483_647)
      );
    }
    listener(allowed);
  }
  function refresh(): void {
    if (choice !== null && choice.expiresAt <= Date.now()) apply(null);
    else changed(status === 'granted');
  }
  function storageChanged(event: StorageEvent): void {
    if (event.key === null || event.key === GOOGLE_ANALYTICS_CONSENT_KEY) apply(read());
  }
  listeners.add(changed);
  const saved = read();
  apply(saved);
  ready = true;
  window.addEventListener('storage', storageChanged);
  window.addEventListener('pageshow', refresh);
  document.addEventListener('visibilitychange', refresh);
  return () => {
    clearTimeout(timer);
    listeners.delete(changed);
    window.removeEventListener('storage', storageChanged);
    window.removeEventListener('pageshow', refresh);
    document.removeEventListener('visibilitychange', refresh);
  };
}
