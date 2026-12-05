<script lang="ts">
  import { game } from '$game';
  import AppLink from '$cmp/AppLink.svelte';
  import { t } from '$i18n/binding.svelte';
  import { LEGAL_COPYRIGHT, LEGAL_PRIVACY, LEGAL_TERMS } from '$lib/legal';
</script>

<footer class="library-legal-footer">
  <p>{t('home:no_affiliation', { company_name: game.display.company.name })}</p>
  <nav aria-label={t('common:legal_links')}>
    <AppLink href={LEGAL_TERMS}>{t('common:terms_of_service')}</AppLink>
    <AppLink href={LEGAL_PRIVACY}>{t('common:privacy')}</AppLink>
    <AppLink href={LEGAL_COPYRIGHT}>{t('report:legal_takedown')}</AppLink>
  </nav>
</footer>

<style>
  .library-legal-footer {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    margin-top: 2rem;
    padding-block: 0.875rem;
    border-top: 1px solid color-mix(in srgb, currentColor 20%, transparent);
    color: var(--background-text);
    line-height: 1.4;
  }

  p {
    margin: 0;
  }

  nav {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 1rem;
  }

  nav :global(a) {
    padding-block: 0.4rem;
    color: inherit;
    text-decoration: underline;
    text-underline-offset: 0.15em;
  }
</style>
