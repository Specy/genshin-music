<script lang="ts">
  import { game } from '$game';
  import AppLink from '$cmp/AppLink.svelte';
  import MiniPlayerRoom from '$cmp/music/MiniPlayerRoom.svelte';
  import { t } from '$i18n/binding.svelte';
  import { LEGAL_COPYRIGHT, LEGAL_MUSIC_PRIVACY, LEGAL_MUSIC_TERMS } from '$lib/legal';
</script>

<footer class="library-legal-footer">
  <p>{t('home:no_affiliation', { company_name: game.display.company.name })}</p>
  <p class="terms-apply">{t('library:terms_apply')}</p>
  <nav aria-label={t('common:legal_links')}>
    <AppLink href={LEGAL_MUSIC_TERMS}>{t('common:terms_of_service')}</AppLink>
    <AppLink href={LEGAL_MUSIC_PRIVACY}>{t('common:privacy')}</AppLink>
    <AppLink href={LEGAL_COPYRIGHT}>{t('report:legal_takedown')}</AppLink>
  </nav>
</footer>
<MiniPlayerRoom />

<style>
  .library-legal-footer {
    display: flex;
    flex-shrink: 0;
    flex-direction: column;
    gap: 0.5rem;
    margin-block-start: auto;
    /* At least 5rem between the page's content and the footer's line, on every page that has it. */
    padding-block-start: 5rem;
    color: var(--background-text);
    line-height: 1.4;
    text-align: center;
  }

  p {
    position: relative;
    margin: 0;
    padding-block-start: 0.875rem;
  }

  /* The line over the footer, fading out towards both ends. */
  p::before {
    content: '';
    position: absolute;
    inset-block-start: 0;
    inset-inline: 0;
    height: 1px;
    background: linear-gradient(
      to right,
      transparent,
      color-mix(in srgb, currentColor 25%, transparent) 25%,
      color-mix(in srgb, currentColor 25%, transparent) 75%,
      transparent
    );
  }

  /* The second line of words sits under the first, with no line of its own over it. */
  .terms-apply {
    padding-block-start: 0;
  }

  .terms-apply::before {
    content: none;
  }

  nav {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0.25rem 1rem;
  }

  nav :global(a) {
    padding-block: 0.4rem;
    color: inherit;
    text-decoration: underline;
    text-underline-offset: 0.15em;
  }
</style>
