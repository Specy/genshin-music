import type { EventContext } from '@specy/specy-client/events';
import { game } from '$game';
import { i18n } from '$i18n/i18n';
import { MIDIProvider } from '$lib/providers/MIDIProvider';
import { music } from '$lib/music/switch.svelte';
import { matchesMedia as matches, runsInstalled } from '$lib/utils/runsInstalled';
import { plan } from './config';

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
