<script lang="ts">
  /**
   * "Move songs to your account" on the account page (the interface study, 3.3): opens the list
   * for choosing songs, and moves the songs chosen (moveSongsToAccount). The page places it behind
   * MusicPart, so that it, and the moving behind it, load only while someone is signed in, and draws
   * it as its other buttons. A press while it is at work does nothing; it is disabled while the list
   * is open.
   */
  import IconCloudUpload from '~icons/lucide/cloud-upload';
  import AppButton from '../inputs/AppButton.svelte';
  import { moveList, moveSongsToAccount } from '$lib/music/moveSongs.svelte';
  import { t } from '$i18n/binding.svelte';
</script>

<AppButton
  class="move-songs-button"
  disabled={moveList.open !== null}
  onclick={() => void moveSongsToAccount()}
>
  {#snippet icon()}<IconCloudUpload />{/snippet}
  {t('account:move_songs')}
</AppButton>
