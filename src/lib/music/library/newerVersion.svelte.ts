/**
 * Downloading the newer version of a Published Song one of the person's songs was Downloaded from
 * (the interface study, the addition A6), as a new song beside that one: one action for the row's
 * "Download new version" button (SongCredits.svelte) and the same row of its "⋯" menu
 * (DownloadMenuRows.svelte). Loaded only while the music switch is on.
 */
import { SvelteSet } from 'svelte/reactivity';
import { logger } from '$stores/LoggerStore.svelte';
import { t } from '$i18n/binding.svelte';
import { music } from '../switch.svelte';
import { forgetPublicReads } from '../publicReadCache';
import { readOwnDownloads } from './ownDownloads.svelte';
import { downloadAndSay, errorText } from './songActions';

/** The Published Songs whose newer version is being downloaded now: each takes no other press. */
const downloading = new SvelteSet<string>();

/** Whether the newer version of the Published Song `publishedId` is being downloaded now. */
export function downloadingNewer(publishedId: string): boolean {
  return downloading.has(publishedId);
}

/**
 * Downloads the version the Song Library shows now of the Published Song `publishedId`, and reads
 * the person's Downloads again once it is in. Nothing while the music switch has no service, or
 * while a press already started it; `started` is told when it does start, as a menu closes then.
 */
export async function downloadNewerVersion(
  publishedId: string,
  started?: () => void
): Promise<void> {
  const service = music.service;
  if (service === null || downloading.has(publishedId)) return;
  downloading.add(publishedId);
  started?.();
  try {
    // The newer version, not the song as it was kept from an earlier read.
    forgetPublicReads();
    const got = await service.public.songs.get({ id: publishedId });
    if (!got.ok) {
      logger.error(t('toast:song_not_downloaded'), errorText(got.error));
      return;
    }
    await downloadAndSay(service, got.value.song, 'new-version');
    await readOwnDownloads();
  } catch (error) {
    console.error('library: the new version was not downloaded', error);
    logger.error(t('library:no_answer'));
  } finally {
    downloading.delete(publishedId);
  }
}
