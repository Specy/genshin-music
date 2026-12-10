/**
 * What the songs' storage tells, as Usage Events (plan
 * docs/superpowers/plans/2026-12-09-local-song-storage-implementation.md, task 2.8): the library's
 * own events (LibraryEvent: the move out of the old stores, the integrity check, the restores, the
 * removal from the old copy), heard through `hearLibraryEvents` in ./start.ts, and the word an
 * error's name becomes in a detail, which $stores/StorageStore.svelte.ts uses for its states too.
 *
 * Counts and fixed words only: never a song's name, id or notes. Nothing under
 * $core/Services/Database imports telemetry; this file only reads its event's type.
 */
import type { LibraryEvent } from '$core/Services/Database/dexieStorage';
import type { EventName } from './catalog';
import { emit, eventWord } from './index';
import type { EventExtra } from './sink';

/** One Usage Event to send. */
export type StorageUsageEvent = { readonly name: EventName; readonly extra?: EventExtra };

const QUOTA = 'QuotaExceededError';

function nameOf(value: unknown): unknown {
  return typeof value === 'object' && value !== null
    ? (value as { name?: unknown }).name
    : undefined;
}

/** Whether `failure` is a full disk, however it came: itself, as the `inner` of an abort (F19), or among a bulk write's failures. */
function isQuota(failure: unknown): boolean {
  if (nameOf(failure) === QUOTA) return true;
  if (typeof failure !== 'object' || failure === null) return false;
  const { inner, failures } = failure as { inner?: unknown; failures?: unknown };
  if (nameOf(inner) === QUOTA) return true;
  return Array.isArray(failures) && failures.some((each) => nameOf(each) === QUOTA);
}

/**
 * The detail for an error's name: the name as a word (the Collector's EventWord, or the event is
 * dropped without a sound), `unknown` when it has none that is one.
 */
export function errorWord(name: unknown): string {
  return (typeof name === 'string' ? eventWord(name) : undefined) ?? 'unknown';
}

/**
 * The detail for what made the storage fail (any value can be thrown): `quotaexceedederror` for a
 * full disk, whichever way it arrived (F19); otherwise errorWord of its name.
 */
export function failureWord(failure: unknown): string {
  return isQuota(failure) ? errorWord(QUOTA) : errorWord(nameOf(failure));
}

/** The Usage Events a library event is sent as; none for one that is only logged (a step of the copy that failed). */
export function storageUsageEvents(event: LibraryEvent): StorageUsageEvent[] {
  switch (event.type) {
    case 'started':
      return [{ name: 'app.storage.move.started', extra: { value: event.songs } }];
    case 'finished':
      return [
        {
          name: 'app.storage.move.finished',
          extra: { value: event.songs, value2: Math.round(Math.max(0, event.seconds)) },
        },
        { name: 'app.storage.move.visits', extra: { value: event.visits } },
      ];
    case 'failed':
      return [
        {
          name: 'app.storage.move.failed',
          extra: { detail: failureWord({ name: event.name }), value: event.copied },
        },
      ];
    case 'skipped':
      return [{ name: 'app.storage.move.skipped', extra: { value: event.songs } }];
    case 'idsRepaired':
      return [
        {
          name: 'app.storage.ids.repaired',
          extra: {
            value: event.generated + event.repaired,
            value2: event.generated,
            value3: event.repaired,
          },
        },
      ];
    case 'integrity':
      return [
        {
          name: 'app.storage.integrity',
          extra: { value: event.damaged, value2: event.orphanNotes },
        },
      ];
    case 'invalidOrder':
      return [
        { name: 'app.storage.order.invalid', extra: { detail: event.list, value: event.records } },
      ];
    case 'restored':
      return [{ name: 'app.storage.restore', extra: { detail: event.from, value: 1 } }];
    case 'copyUnremoved':
      return [
        {
          name: 'app.storage.copy.unremoved',
          extra: { value: event.records, value2: event.stores },
        },
      ];
    case 'copyFailed':
      // Logged where it happens; what is left after a start's retry is copy.unremoved.
      return [];
  }
}

/** Sends a library event's Usage Events (./start.ts hands this to hearLibraryEvents). */
export function sendStorageEvent(
  event: LibraryEvent,
  send: (name: EventName, extra?: EventExtra) => void = emit
): void {
  for (const { name, extra } of storageUsageEvents(event)) send(name, extra);
}
