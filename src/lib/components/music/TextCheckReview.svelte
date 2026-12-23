<script lang="ts">
  import AppLink from '$cmp/AppLink.svelte';
  import { t } from '$i18n/binding.svelte';
  import { LEGAL_COPYRIGHT } from '$lib/legal';
</script>

<p class="text-check-review">
  {t('music:automated_text_refused')}
  <AppLink href={`${LEGAL_COPYRIGHT}#contest`} target="_blank" rel="noreferrer">
    {t('music:ask_human_review')}
  </AppLink>
</p>

<style>
  .text-check-review {
    margin: 0.4rem 0 0;
  }

  .text-check-review :global(a) {
    color: inherit;
    text-decoration: underline;
    text-underline-offset: 0.15em;
  }
</style>
