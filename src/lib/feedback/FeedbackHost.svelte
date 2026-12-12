<script lang="ts">
  import { t } from '$i18n/binding.svelte';
  import { feedbackDialog } from './dialog.svelte';
  import DialogFrame from '$cmp/shell/DialogFrame.svelte';
  import AppButton from '$cmp/inputs/AppButton.svelte';

  let attempt = $state(0);
  function close() {
    feedbackDialog.opener = null;
  }
</script>

{#if feedbackDialog.opener}
  {#key attempt}
    {#await import('./FeedbackDialog.svelte')}
      <div role="status">{t('common:loading')}</div>
    {:then dialog}
      <dialog.default opener={feedbackDialog.opener} bug={feedbackDialog.bug} {close} />
    {:catch}
      <DialogFrame
        surface="feedback.load"
        head={{ question: t('account:not_loaded') }}
        close={{ onclose: close, button: true }}
        modal={{ returnFocus: feedbackDialog.opener }}
      >
        {#snippet actions()}
          <AppButton onclick={() => attempt++}>{t('account:try_again')}</AppButton>
        {/snippet}
      </DialogFrame>
    {/await}
  {/key}
{/if}
