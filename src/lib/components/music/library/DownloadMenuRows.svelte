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
  import { downloadOf, newerVersionOf } from '$lib/music/library/ownDownloads.svelte';
  import { downloadingNewer, downloadNewerVersion } from '$lib/music/library/newerVersion.svelte';
  import { t } from '$i18n/binding.svelte';

  let { id }: { id: string | null } = $props();

  const menu = floatingDropdown();
  const source = $derived(downloadOf(id));
  const newer = $derived(newerVersionOf(id));

  function open(publishedId: string) {
    menu?.close();
    void gotoAfterSurfaceHistory(
      resolve('/[library=library]/song/[id]/[[slug]]', songRoute(publishedId))
    );
  }
</script>

{#if source !== null}
  {@const publishedId = source.id}
  <FloatingDropdownRow class="music-menu-row" onclick={() => open(publishedId)}>
    <FloatingDropdownIcon><IconBookOpen /></FloatingDropdownIcon>
    <FloatingDropdownText text={t('library_song:open_in_library')} />
  </FloatingDropdownRow>
  {#if newer !== null}
    <!-- The same action as the row's own button (SongCredits): a press takes no other until the
         Download it started has settled. -->
    <FloatingDropdownRow
      class="music-menu-row"
      disabled={downloadingNewer(publishedId)}
      onclick={() => void downloadNewerVersion(publishedId, () => menu?.close())}
    >
      <FloatingDropdownIcon><IconCircleArrowUp /></FloatingDropdownIcon>
      <FloatingDropdownText text={t('library_song:download_new_version')} />
    </FloatingDropdownRow>
  {/if}
{/if}
