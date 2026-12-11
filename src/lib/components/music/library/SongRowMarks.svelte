<svelte:options css="injected" />

<script lang="ts">
  /**
   * The tags on a row of the person's own songs: small round badges on the row's top left corner,
   * as the Song Library's "New" tag stands on its row's top edge, with only an icon so that they are
   * quieter than a word, and their words in their tooltips.
   *
   * - A song of the Song Library: a book, "In the Song Library", on a Download and on a song the
   *   person published alike (the user, 2026-12-10); on a Download, an arrow up in its place once its
   *   author published a newer version since (the interface study, the addition A6), the row's "⋯"
   *   offering the new version (DownloadMenuRows). A song the person published remembers no version
   *   of it, so has no arrow.
   * - A song the person published (it remembers being published as a Published Song): the generic
   *   profile glyph, the rail's account icon, over the book's right edge; the row's "⋯" offers
   *   "Publish update" (PublishMenuRow).
   *
   * Drawn only: what the song remembers is not changed for them. A song the person published is
   * never made to remember a Download (songLibrary.ts), which counts it among the Downloads.
   *
   * They ask nothing: the panel asked once for all (OriginFilter). MusicPart places them only while
   * the music switch is on. The row is their positioned box (SavedSongRow).
   */
  import IconArrowUp from '~icons/fa6-solid/arrow-up';
  import IconBookOpen from '~icons/fa6-solid/book-open';
  import IconUser from '~icons/fa6-solid/user';
  import Tooltip from '../../utility/Tooltip.svelte';
  import { hasTooltip } from '../../utility/tooltip';
  import { downloadOf, newerVersionOf } from '$lib/music/library/ownDownloads.svelte';
  import { publishedBySong } from '$lib/music/library/publish.svelte';
  import { t } from '$i18n/binding.svelte';

  let { id }: { id: string | null } = $props();

  const newer = $derived(newerVersionOf(id));
  const text = $derived(
    newer !== null ? t('library_song:newer_version') : t('library_song:in_library')
  );
  const published = $derived(id !== null && publishedBySong.has(id));
  const inLibrary = $derived(published || downloadOf(id) !== null);
</script>

{#if inLibrary}
  <span
    class={['song-row-mark', hasTooltip(true)]}
    data-library-mark={id}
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
{#if published}
  <span
    class={['song-row-mark', 'song-row-mark-second', hasTooltip(true)]}
    data-published-mark={id}
    role="img"
    aria-label={t('library_song:published_by_you')}
  >
    <IconUser aria-hidden="true" />
    <Tooltip position="right">{t('library_song:published_by_you')}</Tooltip>
  </span>
{/if}

<style>
  /* On the row's top left corner, its left edge on the row's (--song-row-mark-left): at -0.375rem
     it left the folder's edge, which cut it (the user, 2026-12-10). What stands above the row
     keeps clear of the row above (SongFolderContent).
     0.25rem of room around the icon. In its row's own colours, the row being its parent: its
     background, and its text for the icon, so it is as quiet as the row and as readable as its name
     on every row, the song open included (`.song-row-current`), in every theme. A light shadow
     lifts it off the folder. No z-index of its own: it is drawn over its row, which comes before it,
     and under a held folder header (SongFolder's `.folder-header-sticky`, z-index 1) as its row
     scrolls under it. */
  .song-row-mark {
    --song-row-mark-left: 0rem;
    position: absolute;
    top: -0.375rem;
    left: var(--song-row-mark-left);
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

  /* The person's tag, on the book's right, over its edge by a quarter of a tag (the user,
     2026-12-10): the two read as one pair. */
  .song-row-mark-second {
    left: calc(var(--song-row-mark-left) + 1.125rem - 0.3125rem);
  }

  .song-row-mark > :global(svg) {
    width: 0.625rem;
    height: 0.625rem;
  }
</style>
