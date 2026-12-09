<script lang="ts">
  /**
   * The rows of a Download's "⋯" in the person's own songs (the interface study, 3.8 and the
   * addition A6): "Open in the Song Library", to the Published Song it came from, and, while the
   * author published a newer version, "Download the new version", as a new song beside this one.
   * MusicPart places them only while the music switch is on; for any other song they are absent.
   */
  import { resolve } from '$app/paths';
  import { gotoAfterSurfaceHistory } from '$cmp/shell/closesOnBack.svelte';
  import { songRoute } from '$lib/music/library/addresses';
  import IconBookOpen from '~icons/fa6-solid/book-open';
  import IconCircleArrowUp from '~icons/fa6-solid/circle-arrow-up';
  import FloatingDropdownRow from '../../utility/FloatingDropdownRow.svelte';
  import FloatingDropdownText from '../../utility/FloatingDropdownText.svelte';
  import FloatingDropdownIcon from '../../utility/FloatingDropdownIcon.svelte';
  import { floatingDropdown } from '../../utility/floatingDropdown';
  import { logger } from '$stores/LoggerStore.svelte';
  import { music } from '$lib/music/switch.svelte';
  import {
    downloadOf,
    newerVersionOf,
    readOwnDownloads,
  } from '$lib/music/library/ownDownloads.svelte';
  import { downloadAndSay, errorText } from '$lib/music/library/songActions';
  import { forgetPublicReads } from '$lib/music/publicReadCache';
  import { t } from '$i18n/binding.svelte';

  let { id }: { id: string | null } = $props();

  const menu = floatingDropdown();
  const source = $derived(downloadOf(id));
  const newer = $derived(newerVersionOf(id));
  /** A press takes no other until the Download it started has settled. */
  let busy = $state(false);

  function open(publishedId: string) {
    menu?.close();
    void gotoAfterSurfaceHistory(
      resolve('/[library=library]/song/[id]/[[slug]]', songRoute(publishedId))
    );
  }

  async function downloadNewer(publishedId: string) {
    const service = music.service;
    if (service === null || busy) return;
    busy = true;
    menu?.close();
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
      busy = false;
    }
  }
</script>

{#if source !== null}
  {@const publishedId = source.id}
  <FloatingDropdownRow class="music-menu-row" onclick={() => open(publishedId)}>
    <FloatingDropdownIcon><IconBookOpen /></FloatingDropdownIcon>
    <FloatingDropdownText text={t('library_song:open_in_library')} />
  </FloatingDropdownRow>
  {#if newer !== null}
    <FloatingDropdownRow
      class="music-menu-row"
      disabled={busy}
      onclick={() => void downloadNewer(publishedId)}
    >
      <FloatingDropdownIcon><IconCircleArrowUp /></FloatingDropdownIcon>
      <FloatingDropdownText text={t('library_song:download_new_version')} />
    </FloatingDropdownRow>
  {/if}
{/if}
