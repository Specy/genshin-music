<script lang="ts">
  /**
   * The status line at the top of a Songs panel (the interface study, 3.3): in words what the
   * marks on the rows say one by one. Signed in: all saved, with the Allowance; changes waiting, the
   * same when offline; songs changed on another device, as a link that opens the choice of a version
   * for the first of them, the first this panel lists when it lists one, which it shows. Signed out,
   * once the person has songs: the one line that they are on this device only, with "Sign in", which
   * a cross hides for good on this device.
   */
  import IconCodeCompare from '~icons/fa6-solid/code-compare';
  import IconXmark from '~icons/fa6-solid/xmark';
  import AppButton from '../inputs/AppButton.svelte';
  import IconButton from '../inputs/IconButton.svelte';
  import { APP_NAME } from '$core/legacyConfig';
  import { syncStore } from '$stores/SyncStore.svelte';
  import { songsStore } from '$stores/SongsStore.svelte';
  import { music } from '$lib/music/switch.svelte';
  import { signIn } from '$lib/music/account';
  import { statusLines, statusText } from '$lib/music/places';
  import { pickFirst } from '$lib/music/songGuard';
  import { t } from '$i18n/binding.svelte';

  /** `shows` says whether the panel lists a song, and `reveal` shows that song's row. */
  let { shows, reveal }: { shows: (id: string) => boolean; reveal: (id: string) => void } =
    $props();

  /** Remembers that the person hid the signed-out line, for good on this device. */
  const HIDDEN = `${APP_NAME}_music_signed_out_line_hidden`;

  let hidden = $state(localStorage.getItem(HIDDEN) === 'yes');
  const lines = $derived(
    music.ready ? statusLines(syncStore.state, songsStore.songs.length, hidden, shows) : []
  );
</script>

{#if lines.length > 0}
  <div class="place-status">
    {#each lines as line (line.kind)}
      {#if line.kind === 'changed'}
        {@const shown = line.shown}
        {@const first = shown ?? line.songs[0]}
        <button
          class="place-status-line place-status-changed"
          aria-haspopup="dialog"
          onclick={() => {
            if (shown !== null) reveal(shown);
            const name = songsStore.songs.find((song) => song.id === first)?.name ?? '';
            void pickFirst(first, name);
          }}
        >
          <IconCodeCompare class="place-status-icon" />
          <span>{statusText(line)}</span>
        </button>
      {:else if line.kind === 'signed-out' || line.kind === 'ended'}
        <div class="place-status-line place-status-signed-out">
          <span class="place-status-words">{statusText(line)}</span>
          <AppButton cssVar="accent" style="padding:0.3rem 0.7rem" onclick={() => void signIn()}>
            {t('music:sign_in')}
          </AppButton>
          {#if line.kind === 'signed-out'}
            <IconButton
              size="1.8rem"
              ariaLabel={t('places:hide_line')}
              tooltip={t('places:hide_line')}
              tooltipPosition="left"
              style="background-color:transparent;color:inherit"
              onclick={() => {
                localStorage.setItem(HIDDEN, 'yes');
                hidden = true;
              }}
            >
              <IconXmark />
            </IconButton>
          {/if}
        </div>
      {:else}
        <div
          class={[
            'place-status-line',
            { 'place-status-warning': line.kind !== 'saved' && line.kind !== 'offline-saved' },
          ]}
        >
          {statusText(line)}
        </div>
      {/if}
    {/each}
  </div>
{/if}

<style>
  .place-status {
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
    margin-bottom: 0.5rem;
    font-size: 0.9rem;
    color: var(--menu-background-text);
  }

  .place-status-line {
    overflow-wrap: anywhere;
    opacity: 0.85;
  }

  .place-status-warning {
    opacity: 1;
  }

  .place-status-changed {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    padding: 0;
    border: none;
    background-color: transparent;
    color: inherit;
    font-family: inherit;
    font-size: inherit;
    text-align: start;
    text-decoration: underline;
    text-underline-offset: 0.15rem;
    opacity: 1;
    cursor: pointer;
  }

  .place-status-changed :global(.place-status-icon) {
    flex-shrink: 0;
    color: var(--orange);
  }

  .place-status-signed-out {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.3rem 0.3rem 0.3rem 0.6rem;
    border-radius: 0.4rem;
    border: solid 1px var(--secondary);
    opacity: 1;
  }

  .place-status-words {
    flex: 1;
  }
</style>
