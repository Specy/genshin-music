import { t } from '$i18n/binding.svelte';
import { logger } from '$stores/LoggerStore.svelte';

/**
 * Says that the song named `name` was not written to the device, `error` being why: most often
 * a full disk, which a browser tells of only as it commits the write (core/Services/Database/
 * Collection.ts). The song as it was stored stays, and what the person changed is on the screen
 * alone, so whoever calls this keeps it there.
 */
export function saySongNotSaved(name: string, error: unknown): void {
  logger.error(t('toast:song_not_saved'), t('logs:song_not_saved', { song_name: name }));
  console.error(error);
}
