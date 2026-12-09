<svelte:options css="injected" />

<script lang="ts">
  /**
   * The tag on a Download's row in the person's own songs: a small round badge on the row's top
   * left corner, as the Song Library's "New" tag stands on its row's top edge, with only an icon so
   * that it is quieter than a word. A book while the Download is the version the Song Library
   * shows, an arrow up once its author published a newer version since (the interface study, the
   * addition A6), with the words in its tooltip; the row's "⋯" offers the new version
   * (DownloadMenuRows). It asks nothing: the panel asked once for all (OriginFilter). MusicPart
   * places it only while the music switch is on. The row is its positioned box (SavedSongRow).
   */
  import IconArrowUp from '~icons/fa6-solid/arrow-up';
  import IconBookOpen from '~icons/fa6-solid/book-open';
  import Tooltip from '../../utility/Tooltip.svelte';
  import { hasTooltip } from '../../utility/tooltip';
  import { downloadOf, newerVersionOf } from '$lib/music/library/ownDownloads.svelte';
  import { t } from '$i18n/binding.svelte';

  let { id }: { id: string | null } = $props();

  const source = $derived(downloadOf(id));
  const newer = $derived(newerVersionOf(id));
  const text = $derived(
    newer !== null ? t('library_song:newer_version') : t('library_song:from_library')
  );
</script>

{#if source !== null}
  <span
    class={['download-mark', newer !== null && 'download-mark-newer', hasTooltip(true)]}
    data-download-mark={id}
    data-newer-version={newer !== null ? id : undefined}
    role="img"
    aria-label={text}
  >
    {#if newer !== null}
      <IconArrowUp aria-hidden="true" />
    {:else}
      <IconBookOpen aria-hidden="true" />
    {/if}
    <Tooltip position="right">{text}</Tooltip>
  </span>
{/if}

<style>
  /* On the row's top left corner, its middle on the curve of the row's rounded corner
     (--control-radius, 0.5rem): what stands above the row keeps clear of the row above
     (SongFolderContent), and what stands beside it of the folder's edge, 0.4rem away at least.
     0.25rem of room around the icon. In its row's own colours, the row being its parent: its
     background, and its text for the icon, so it is as quiet as the row and as readable as its name
     on every row, the song open included (`.song-row-current`), in every theme. A light shadow
     lifts it off the folder. No z-index of its own: it is drawn over its row, which comes before it,
     and under a held folder header (SongFolder's `.folder-header-sticky`, z-index 1) as its row
     scrolls under it. */
  .download-mark {
    position: absolute;
    top: -0.375rem;
    left: -0.375rem;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 1.125rem;
    height: 1.125rem;
    border-radius: 999px;
    background-color: inherit;
    color: inherit;
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.3);
  }

  .download-mark > :global(svg) {
    width: 0.625rem;
    height: 0.625rem;
  }
</style>
