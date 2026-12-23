import { i18n } from '$i18n/i18n';
import { APP_NAME } from '$core/legacyConfig';
import { storageIsKept } from '$core/Services/Database/keepStorage';
import { logger } from '$stores/LoggerStore.svelte';

/** As often as the reminder to back up. */
export const REMINDER_EVERY_MS = 1000 * 60 * 60 * 24 * 7 * 3;

/** When it was last said, in ms; '0' while it was not. Absent, the browser never refused. */
const KEY = `${APP_NAME}_StorageNotKept`;

/**
 * Remembers that the browser refused to keep the storage. Nothing is said now: it refuses as a song
 * is saved, and a warning over "Song downloaded" or "Published" reads as if that had failed.
 */
export function rememberStorageNotKept(): void {
  try {
    if (localStorage.getItem(KEY) === null) localStorage.setItem(KEY, '0');
  } catch {
    // The device is full: the browser refuses again at a later save.
  }
}

/** Says at the App's start that the browser may delete the songs, at most every three weeks. */
export async function sayStorageNotKept(now: number = Date.now()): Promise<void> {
  const said = localStorage.getItem(KEY);
  if (said === null) return;
  if (await storageIsKept()) {
    localStorage.removeItem(KEY);
    return;
  }
  if (now - Number(said) < REMINDER_EVERY_MS) return;
  localStorage.setItem(KEY, String(now));
  logger.warn(
    i18n.t('toast:storage_not_persisted'),
    i18n.t('settings:memory_not_persisted_description')
  );
}
