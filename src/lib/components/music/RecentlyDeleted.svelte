<svelte:options css="injected" />

<script lang="ts">
  /**
   * The Synced Songs deleted in the last 30 days, each with the days it is still kept and Restore:
   * the place where a deletion is undone [0037]. Rows look like the App's song rows.
   */
  import AppButton from '../inputs/AppButton.svelte';
  import { daysLeft, inDays } from '$lib/music/accountView';
  import { restoreSong } from '$lib/music/account';
  import type { DeletedSong } from '$lib/sync/service';
  import { language, t } from '$i18n/binding.svelte';

  let {
    songs,
    offline,
    onChanged,
  }: {
    songs: readonly DeletedSong[];
    offline: boolean;
    /** The list is out of date: a song came back, or was no longer there to bring back. */
    onChanged: () => void;
  } = $props();

  let restoring = $state<string | null>(null);
  const now = Date.now();

  async function restore(song: DeletedSong) {
    restoring = song.id;
    try {
      if ((await restoreSong(song)) !== 'failed') onChanged();
    } finally {
      restoring = null;
    }
  }
</script>

<div class="recently-deleted">
  <div class="recently-deleted-text">{t('account:recently_deleted_text')}</div>
  {#if songs.length === 0}
    <div class="recently-deleted-text">{t('account:nothing_deleted')}</div>
  {:else}
    {#each songs as song (song.id)}
      {@const name = song.name || t('account:unnamed_song')}
      <div class="deleted-row">
        <div class="deleted-row-text">
          <div class="deleted-row-name">{name}</div>
          <div class="deleted-row-left">
            {t('account:removed_for_good', {
              when: inDays(daysLeft(song.keptUntil, now), language()),
            })}
          </div>
        </div>
        <AppButton
          disabled={offline || restoring !== null}
          ariaLabel={t('account:restore_song', { song_name: name })}
          onclick={() => void restore(song)}
        >
          {t('account:restore')}
        </AppButton>
      </div>
    {/each}
  {/if}
</div>

<style>
  .recently-deleted {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }

  .recently-deleted-text {
    font-size: 0.9rem;
    opacity: 0.85;
  }

  .deleted-row {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    padding: 0.4rem 0.4rem 0.4rem 0.6rem;
    border-radius: 0.3rem;
    background-color: var(--primary);
    color: var(--primary-text);
  }

  .deleted-row-text {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
  }

  .deleted-row-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .deleted-row-left {
    font-size: 0.8rem;
    opacity: 0.8;
  }

  .deleted-row :global(.app-button) {
    flex-shrink: 0;
    background-color: var(--primary-layer-15);
  }
</style>
