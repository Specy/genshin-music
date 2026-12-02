<svelte:options css="injected" />

<script lang="ts">
  /**
   * The mark on a Download's row in the person's own songs when its author published a newer
   * version since (the interface study, the addition A6), with the words in its tooltip; the row's
   * "⋯" offers the new version (DownloadMenuRows). It asks nothing: the panel asked once for all
   * (OriginFilter). MusicPart places it only while the music switch is on.
   */
  import IconCircleArrowUp from '~icons/fa6-solid/circle-arrow-up';
  import Tooltip from '../../utility/Tooltip.svelte';
  import { hasTooltip } from '../../utility/tooltip';
  import { newerVersionOf } from '$lib/music/library/ownDownloads.svelte';
  import { t } from '$i18n/binding.svelte';

  let { id }: { id: string | null } = $props();

  const newer = $derived(newerVersionOf(id));
</script>

{#if newer !== null}
  <span
    class={['download-mark', hasTooltip(true)]}
    data-newer-version={id}
    role="img"
    aria-label={t('library_song:newer_version')}
  >
    <IconCircleArrowUp />
    <Tooltip position="left">{t('library_song:newer_version')}</Tooltip>
  </span>
{/if}

<style>
  .download-mark {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    align-self: center;
    margin: 0 0.4rem;
    color: var(--accent);
    font-size: 0.95rem;
  }
</style>
