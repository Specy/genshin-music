<script lang="ts">
  import IconPause from '~icons/fa6-solid/pause';
  import { untrack } from 'svelte';
  import DialogFrame from '$cmp/shell/DialogFrame.svelte';
  import AppButton from '$cmp/inputs/AppButton.svelte';
  import IconPlay from '~icons/fa6-solid/play';
  import IconArrowsRotate from '~icons/fa6-solid/arrows-rotate';
  import IconXmark from '~icons/fa6-solid/xmark';
  import { t } from '$i18n/binding.svelte';

  // THE PAUSE MENU, the rhythm games' usual three: go on (after a 3-2-1 the route counts), start
  // over, or leave the song. Mounted for as long as the run is paused and not counting down, so
  // its start is its opening (DialogFrame's `modal` note). It is the App's dialog frame on purpose:
  // that is what makes Escape and Back resume (its `close`), and keeps the lanes' keys from
  // reaching the game behind it while it is up, so nothing is pressed into a paused run. It is as
  // wide as its three answers in one row need in the language with the longest (Indonesian, about
  // 30.5rem; English about 23.5rem), clamped by the screen, under which they wrap.
  interface VsrgPlayerPauseMenuProps {
    onResume: () => void;
    onRestart: () => void;
    onQuit: () => void;
  }

  let { onResume, onRestart, onQuit }: VsrgPlayerPauseMenuProps = $props();

  let overlay: HTMLDivElement | undefined = $state();
  // what had the focus as it opened (the pause button, about to go): DialogFrame gives it back, or
  // keeps it from being lost on the page's body if that is gone
  const returnFocus = untrack(() =>
    typeof document === 'undefined' ? null : document.activeElement
  );
</script>

{#snippet resumeIcon()}
  <IconPlay />
{/snippet}
{#snippet restartIcon()}
  <IconArrowsRotate />
{/snippet}
{#snippet quitIcon()}
  <IconXmark />
{/snippet}

<DialogFrame
  surface="vsrg-player.pause"
  bind:overlay
  look={{ actions: 'end', minWidth: '32rem' }}
  head={{ title: t('vsrg_player:paused') }}
  close={{ onclose: onResume }}
  modal={{
    returnFocus,
    // Resume holds the focus, so Enter or Space right after pausing goes back to the song
    focus: () => overlay?.querySelector<HTMLElement>('.vsrg-pause-resume'),
  }}
>
  {#snippet icon()}<IconPause />{/snippet}
  {#snippet actions()}
    <AppButton icon={quitIcon} onclick={onQuit}>
      {t('vsrg_player:quit')}
    </AppButton>
    <AppButton icon={restartIcon} onclick={onRestart}>
      {t('vsrg_player:restart')}
    </AppButton>
    <AppButton class="vsrg-pause-resume" icon={resumeIcon} cssVar="accent" onclick={onResume}>
      {t('vsrg_player:resume')}
    </AppButton>
  {/snippet}
</DialogFrame>
