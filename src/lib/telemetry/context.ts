import type { EventContext } from '@specy/specy-client/events';
import { game } from '$game';
import { i18n } from '$i18n/i18n';
import { MIDIProvider } from '$lib/providers/MIDIProvider';
import { music } from '$lib/music/switch.svelte';
import { isTWA } from '$core/utils/Utilities';
import { plan } from './config';

function matches(query: string): boolean {
  try {
    return globalThis.matchMedia?.(query).matches ?? false;
  } catch {
    return false;
  }
}

/** Whether the App runs installed: as a PWA (standalone or fullscreen), from the iOS home screen, or in the Android app (TWA). */
export function runsInstalled(): boolean {
  return (
    matches('(display-mode: standalone)') ||
    matches('(display-mode: fullscreen)') ||
    (globalThis.navigator as (Navigator & { standalone?: boolean }) | undefined)?.standalone ===
      true ||
    inTWA()
  );
}

function inTWA(): boolean {
  try {
    return isTWA() === true;
  } catch {
    return false;
  }
}

/**
 * What is true of the visit now, which the Collector's client reads as it sends each batch
 * (EventContext): every field a word from a small set or yes/no, read from configuration and
 * stores, never by asking which game this is. A field the Contract would refuse makes the client
 * drop the whole context, so each is shaped to fit (the language lower-cased: `zh-hk`).
 */
export function readContext(): EventContext {
  const language = typeof i18n.language === 'string' ? i18n.language.toLowerCase() : '';
  return {
    game: game.id,
    ...(language !== '' && { language }),
    layout: matches('(orientation: portrait)') ? 'portrait' : 'landscape',
    pointer: matches('(pointer: coarse)') ? 'coarse' : 'fine',
    midi: MIDIProvider.inputs.length > 0,
    installed: runsInstalled(),
    // The switch's own answer, which sync keeps (src/lib/music/switch.svelte.ts): whether, never who.
    signedIn: music.signedIn,
    plan: plan(),
  };
}
