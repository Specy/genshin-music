<script lang="ts">
  import type { VsrgSong } from '$core/Songs/VsrgSong.svelte';
  import IconButton from '$cmp/inputs/IconButton.svelte';
  import IconPause from '~icons/fa6-solid/pause';
  import VsrgPlayerScore from './VsrgPlayerScore.svelte';
  import VsrgPlayerPauseMenu from './VsrgPlayerPauseMenu.svelte';
  import { t } from '$i18n/binding.svelte';

  interface VsrgPlayerRightProps {
    song: VsrgSong | null;
    /** A run is going: started and not yet at its score. */
    running: boolean;
    /** The run is paused: the pause menu is up, or the 3-2-1 back into it is counting. */
    paused: boolean;
    /** The 3-2-1 back into the run is counting. */
    resuming: boolean;
    onPause: () => void;
    onResume: () => void;
    onRestart: () => void;
    /** Leaves the song for the song list: the pause menu's Quit and the results' Songs. */
    onQuit: () => void;
    /** The finished run beat the chart's personal best. */
    newBest: boolean;
    /** What the results say of the run's timing (VsrgPlayerScore). */
    timingNote: { shiftMs: number; applied: boolean } | null;
    onAdjustTiming: (shiftMs: number) => void;
  }

  let {
    song,
    running,
    paused,
    resuming,
    onPause,
    onResume,
    onRestart,
    onQuit,
    newBest,
    timingNote,
    onAdjustTiming,
  }: VsrgPlayerRightProps = $props();
</script>

<!-- This guard gates the pause button, the pause menu AND VsrgPlayerScore - the score overlay also
     disappears whenever no song is loaded. Don't hoist VsrgPlayerScore out of this guard.
     ONE BUTTON WHILE PLAYING, the rhythm games' pause: stop and restart moved into the menu it opens
     (VsrgPlayerPauseMenu), where a stray thumb cannot reach them mid-song. Once the run is over its
     score panel offers Retry, and the menu is back for another song. -->
{#if song}
  {#if running && !paused}
    <div class="vsrg-player-right">
      <IconButton onclick={onPause} ariaLabel={t('common:pause')}>
        <IconPause />
      </IconButton>
    </div>
  {/if}
  <VsrgPlayerScore
    onRetrySong={onRestart}
    onSongs={onQuit}
    {newBest}
    {timingNote}
    {onAdjustTiming}
  />
  {#if paused && !resuming}
    <VsrgPlayerPauseMenu {onResume} {onRestart} {onQuit} />
  {/if}
{/if}

<style>
  /* z-index over the lanes: in the columns layout every lane is a key from top to bottom
     (VsrgPlayerKeyboard, z-index 2), and upright the column runs under this corner. */
  .vsrg-player-right {
    position: absolute;
    z-index: 3;
    padding: 0.5rem;
    right: 0;
    top: 0;
    display: flex;
    flex-direction: column;
  }
</style>
