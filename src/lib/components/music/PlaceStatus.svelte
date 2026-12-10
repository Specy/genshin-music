<svelte:options css="injected" />

<script lang="ts">
  /**
   * The status line at the top of a Songs panel (the interface study, 3.3): in words what the
   * marks on the rows say one by one. Signed in: changes waiting (online, only once they have
   * waited a moment, so that a quick save does not make the line come and go and move the list),
   * the same when offline, and that all is saved only when offline (the panel does not count the
   * Allowance: the Account page does); songs changed on another device, as a link that opens the
   * choice of a version for the first of them, the first this panel lists when it lists one, which
   * it shows. Signed out, once the person has songs: the one line that they are on this device
   * only, with "Sign in", which a cross hides for good on this device.
   */
  import { tick } from 'svelte';
  import IconSignIn from '~icons/fa6-solid/right-to-bracket';
  import IconCodeCompare from '~icons/fa6-solid/code-compare';
  import IconXmark from '~icons/fa6-solid/xmark';
  import AppButton from '../inputs/AppButton.svelte';
  import IconButton from '../inputs/IconButton.svelte';
  import { APP_NAME } from '$core/legacyConfig';
  import { syncStore } from '$stores/SyncStore.svelte';
  import { songsStore } from '$stores/SongsStore.svelte';
  import { music } from '$lib/music/switch.svelte';
  import { signIn } from '$lib/music/account';
  import { statusLines, statusText, type StatusLine } from '$lib/music/places';
  import { pickFirst } from '$lib/music/songGuard';
  import { t } from '$i18n/binding.svelte';
  import { prefersReducedMotion } from '$lib/utils/reducedMotion';

  /**
   * `shows` says whether the panel lists a song, and `reveal` shows that song's row (SongMenu):
   * then the line moves to its mark. `part` splits the signed-out banner to the bottom of the menu
   * so it never shifts the search row and folders when it appears or is dismissed.
   */
  let {
    shows,
    reveal,
    part = 'all',
  }: {
    shows: (id: string) => boolean;
    reveal: (id: string) => void;
    part?: 'all' | 'top' | 'bottom';
  } = $props();

  /** How long songs on their way to or from the Account wait before the line says so. */
  const HOLD_MS = 2000;
  /** Remembers that the person hid the signed-out line, for good on this device. */
  const HIDDEN = `${APP_NAME}_music_signed_out_line_hidden`;

  let hidden = $state(localStorage.getItem(HIDDEN) === 'yes');
  let status: HTMLDivElement | undefined = $state();
  const all = $derived(
    music.ready
      ? statusLines(syncStore.state, songsStore.songs.length, hidden, shows).filter(
          (line) => line.kind !== 'saved' && !(line.kind === 'waiting' && !line.offline)
        )
      : []
  );
  /**
   * Songs on their way from the Account while online: a move or a delete that the service takes in
   * a moment would make the line come and go, moving the whole list under it, so it shows only once
   * it has lasted HOLD_MS.
   */
  const passing = (line: StatusLine) => line.kind === 'leaving' && !line.offline;
  const anyPassing = $derived(all.some(passing));
  let held = $state(false);
  $effect(() => {
    if (!anyPassing) {
      held = false;
      return;
    }
    const timer = setTimeout(() => (held = true), HOLD_MS);
    return () => clearTimeout(timer);
  });
  const lines = $derived(
    all.filter((line) => {
      if (!held && passing(line)) return false;
      if (part === 'top') return line.kind !== 'signed-out';
      if (part === 'bottom') return line.kind === 'signed-out';
      return true;
    })
  );

  /**
   * Moves to the mark of the song whose row was just shown, in the panel this line is at the top
   * of. The mark is a part loaded behind the switch too, so it may come a few frames after its row.
   */
  async function moveToMark(id: string) {
    const panel = status?.parentElement;
    await tick();
    for (let frame = 0; frame < 60; frame++) {
      const mark = panel?.querySelector(`[data-place-mark="${CSS.escape(id)}"]`);
      if (mark instanceof HTMLElement) {
        // without motion (the OS's reduce-motion setting) the panel jumps there instead
        mark.scrollIntoView({
          block: 'center',
          behavior: prefersReducedMotion() ? 'auto' : 'smooth',
        });
        mark.focus({ preventScroll: true });
        return;
      }
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
  }
</script>

{#if lines.length > 0}
  <div class={['place-status', { 'place-status-bottom': part === 'bottom' }]} bind:this={status}>
    {#each lines as line (line.kind)}
      {#if line.kind === 'changed'}
        {@const shown = line.shown}
        {@const first = shown ?? line.songs[0]}
        <button
          class="place-status-line place-status-changed"
          aria-haspopup="dialog"
          onclick={() => {
            if (shown !== null) {
              reveal(shown);
              void moveToMark(shown);
            }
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
          <AppButton
            cssVar="accent"
            style="min-width:auto;padding:0.25rem 0.65rem;border-radius:0.35rem;font-size:0.8rem;line-height:1.2"
            onclick={() => void signIn(undefined, { landOnAccount: true })}
          >
            {#snippet icon()}<IconSignIn aria-hidden="true" />{/snippet}
            {t('music:sign_in')}
          </AppButton>
          {#if line.kind === 'signed-out'}
            <IconButton
              size="1.5rem"
              ariaLabel={t('places:hide_line')}
              tooltip={t('places:hide_line')}
              tooltipPosition="left"
              variant="transparent"
              style="color:inherit;font-size:0.8rem"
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
          class={['place-status-line', { 'place-status-warning': line.kind !== 'offline-saved' }]}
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

  /* At the bottom of the Songs panel (SongMenu fills the panel), not under the last folder. */
  .place-status-bottom {
    margin-top: auto;
    padding-top: 0.45rem;
    margin-bottom: 0;
  }

  .place-status-line {
    overflow-wrap: anywhere;
    opacity: 0.85;
  }

  .place-status-warning {
    opacity: 1;
  }

  /* A link's look, a finger's height to press. */
  .place-status-changed {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    min-height: 2.75rem;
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

  .place-status-changed:focus-visible {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
    border-radius: 0.25rem;
  }

  .place-status-changed :global(.place-status-icon) {
    flex-shrink: 0;
    color: var(--orange);
  }

  /* Compact signed-out notice fitted below the song list so it takes little space. */
  .place-status-signed-out {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    padding: 0.3rem 0.3rem 0.3rem 0.6rem;
    border-radius: 0.4rem;
    border: solid 1px var(--secondary);
    font-size: 0.8rem;
    line-height: 1.25;
    font-weight: 600;
    opacity: 1;
  }

  .place-status-words {
    flex: 1;
  }
</style>
