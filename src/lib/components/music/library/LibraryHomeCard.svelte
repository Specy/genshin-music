<svelte:options css="injected" />

<script lang="ts">
  /**
   * Home's card for the Song Library (the owner's choice 1): wide and short, under the two big
   * cards, with the App's "New!" mark until the person has opened the library. Placed behind the
   * switch (MusicPart in HomeContent.svelte).
   */
  import IconBookOpen from '~icons/fa6-solid/book-open';
  import AppLink from '../../AppLink.svelte';
  import { hasVisitedPage } from '$stores/PageVisitStore.svelte';
  import { t } from '$i18n/binding.svelte';

  let { onNavigate }: { onNavigate?: () => void } = $props();

  const visited = $derived(hasVisitedPage('library'));
</script>

<AppLink
  class={['library-home-card', !visited && 'non-visited']}
  href="/library"
  style={visited ? undefined : `--new-text:"${t('common:new')}!"`}
  onclick={onNavigate}
>
  <IconBookOpen class="library-home-icon" />
  <span class="library-home-text">
    <span class="library-home-title">{t('library:title')}</span>
    <span class="library-home-description">{t('library:home_text')}</span>
  </span>
  <span class="library-home-open">{t('common:open').toUpperCase()}</span>
</AppLink>

<style>
  :global(.library-home-card) {
    display: flex;
    align-items: center;
    gap: 0.8rem;
    width: 100%;
    min-height: 3.6rem;
    margin-top: 1rem;
    padding: 0.5rem 0.8rem;
    border-radius: 0.5rem;
    background-color: var(--primary);
    color: var(--primary-text);
    text-decoration: none;
    transition: all 0.15s ease-out;
  }

  @media (hover: hover) {
    :global(.library-home-card:hover) {
      transform: scale(1.01);
      filter: brightness(1.1);
    }
  }

  :global(.library-home-card:active) {
    transform: scale(0.98);
  }

  :global(.library-home-card) :global(.library-home-icon) {
    flex-shrink: 0;
    font-size: 1.4rem;
  }

  .library-home-text {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
  }

  .library-home-title {
    font-size: 1.1rem;
  }

  .library-home-description {
    font-size: 0.8rem;
    opacity: 0.8;
  }

  .library-home-open {
    flex-shrink: 0;
    padding: 0.4rem 1.2rem;
    border-radius: 0.5rem;
    background-color: var(--accent);
    color: var(--accent-text);
    font-size: 0.8rem;
  }

  @media only screen and (max-width: 920px) {
    :global(.library-home-card) {
      margin-top: 0.8rem;
    }
  }

  @media screen and (orientation: portrait) {
    :global(.library-home-card) {
      margin-top: 0.5rem;
    }
  }
</style>
