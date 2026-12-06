<script lang="ts">
  // The donate page: why the App asks, one donate card that makes the choice for the reader (once
  // or monthly, one main button; the amount is picked on PayPal or Ko-fi), what the money pays for,
  // and other ways to help for someone who will not pay. The links live in $lib/donation.ts.
  import { documentTitle } from '$lib/seo';
  import { onMount } from 'svelte';
  import { resolve } from '$app/paths';
  import DefaultPage from '$cmp/shell/DefaultPage.svelte';
  import PageMetadata from '$cmp/shell/PageMetadata.svelte';
  import PanelCard from '$cmp/layout/PanelCard.svelte';
  import Header from '$cmp/header/Header.svelte';
  import { setPageVisited } from '$stores/PageVisitStore.svelte';
  import { logger } from '$stores/LoggerStore.svelte';
  import { t } from '$i18n/binding.svelte';
  import { game } from '$game';
  import { gameAsset } from '$lib/utils/appPathname';
  import { DONATION } from '$lib/donation';
  import { emit } from '$lib/telemetry';
  import IconCode from '~icons/fa6-solid/code';
  import IconMug from '~icons/fa6-solid/mug-hot';
  import IconServer from '~icons/fa6-solid/server';
  import IconSparkles from '~icons/fa6-solid/wand-magic-sparkles';
  import IconLink from '~icons/fa6-solid/link';
  import IconPaypal from '~icons/fa6-brands/paypal';
  import IconDiscord from '~icons/fa6-brands/discord';
  import IconGithub from '~icons/fa6-brands/github';

  const APP_NAME = game.display.name;
  /** Every link on the page but Copy leaves the App, in a tab of its own. */
  const outside = { target: '_blank', rel: 'noreferrer' };

  let monthly = $state(false);

  const mainAddress = $derived(monthly ? DONATION.kofi : DONATION.paypalMe);

  onMount(() => {
    setPageVisited('donate');
  });

  /** A way to donate pressed, leaving for it (money.donate.started). */
  function donateWith(way: 'paypal' | 'kofi') {
    emit('money.donate.started', { detail: way, ...(monthly && { value: 1 }) });
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(new URL(resolve('/'), window.location.href).href);
      logger.success(t('donate:link_copied'));
    } catch (error) {
      console.error('donate: the link was not copied', error);
      logger.error(t('library_song:link_not_copied'));
    }
  }
</script>

<DefaultPage veil>
  <PageMetadata
    text={documentTitle(t('home:donate_title', { APP_NAME }))}
    description={`Help the development of ${game.id} with a donation.`}
  />
  <div class="donate">
    <section class="donate-hero">
      <img src={gameAsset('manifestData/main.webp')} alt="" class="donate-hero-image" />
      <div class="donate-hero-words">
        <Header>{t('donate:title', { APP_NAME })}</Header>
        <p class="donate-lede">{t('donate:lede', { APP_NAME })}</p>
        <ul class="donate-promises">
          <li><IconCode aria-hidden="true" />{t('donate:promise_open_source')}</li>
        </ul>
      </div>
    </section>

    <div class="donate-grid">
      <PanelCard title={t('donate:support_title')} class="donate-support">
        <fieldset class="donate-choice donate-frequency" aria-label={t('donate:frequency_label')}>
          <label class={{ chosen: !monthly }}>
            <input type="radio" name="frequency" bind:group={monthly} value={false} />
            {t('donate:once')}
          </label>
          <label class={{ chosen: monthly }}>
            <input type="radio" name="frequency" bind:group={monthly} value={true} />
            {t('donate:monthly')}
          </label>
        </fieldset>

        <p class="donate-hint">
          {monthly ? t('donate:monthly_hint') : t('donate:once_hint')}
        </p>

        <!-- eslint-disable svelte/no-navigation-without-resolve -- addresses outside the App -->
        <a
          href={mainAddress}
          {...outside}
          class="app-button app-button-accent donate-main"
          onclick={() => donateWith(monthly ? 'kofi' : 'paypal')}
        >
          {#if monthly}
            <IconMug aria-hidden="true" />{t('donate:monthly_with_kofi')}
          {:else}
            <IconPaypal aria-hidden="true" />{t('donate:donate_with_paypal')}
          {/if}
        </a>
        {#if !monthly}
          <a
            href={DONATION.kofi}
            {...outside}
            class="donate-other"
            onclick={() => donateWith('kofi')}
          >
            <IconMug aria-hidden="true" />{t('donate:or_kofi')}
          </a>
        {/if}
        <!-- eslint-enable svelte/no-navigation-without-resolve -->
      </PanelCard>

      <PanelCard title={t('donate:pays_title')} class="donate-pays">
        <ul class="donate-list">
          <li><IconServer aria-hidden="true" />{t('donate:pays_servers')}</li>
          <li><IconSparkles aria-hidden="true" />{t('donate:pays_development')}</li>
        </ul>
      </PanelCard>

      <PanelCard title={t('donate:help_title')} class="donate-help">
        <p class="donate-hint">{t('donate:help_text')}</p>
        <div class="donate-help-actions">
          <button class="app-button app-button-with-icon" onclick={copyLink}>
            <IconLink aria-hidden="true" />{t('donate:copy_link')}
          </button>
          <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- an address outside the App -->
          <a href={DONATION.discord} {...outside} class="app-button app-button-with-icon">
            <IconDiscord aria-hidden="true" />{t('donate:join_discord')}
          </a>
          <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- an address outside the App -->
          <a href={DONATION.repository} {...outside} class="app-button app-button-with-icon">
            <IconGithub aria-hidden="true" />{t('donate:star_github')}
          </a>
        </div>
      </PanelCard>
    </div>
  </div>
</DefaultPage>

<style>
  .donate {
    display: flex;
    flex-direction: column;
    gap: 1.5rem;
    width: 100%;
    max-width: 60rem;
  }

  /* The game's own picture behind the opening words, fading out towards them as the promotion
     card's does, so the words stay on the page's colour. */
  .donate-hero {
    position: relative;
    overflow: hidden;
    border-radius: var(--radius-panel);
  }

  .donate-hero-image {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
    mask: linear-gradient(to left, rgb(0 0 0 / 0.75), rgb(0 0 0 / 0) 70%);
    pointer-events: none;
  }

  .donate-hero-words {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    max-width: 36rem;
    padding: 1.5rem 0;
  }

  .donate-lede {
    margin: 0;
    font-family: var(--font-reading);
    font-size: 1.125rem;
    line-height: 1.5;
  }

  .donate-promises {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin: 0.25rem 0 0;
    padding: 0;
    list-style: none;
  }

  .donate-promises li {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.375rem 0.875rem;
    border-radius: 999px;
    background-color: var(--glass-fill);
    box-shadow: var(--bevel);
    color: var(--primary-text);
    font-family: var(--font-controls);
    font-weight: 600;
  }

  .donate-promises :global(svg) {
    color: var(--icon-color);
  }

  /* Two columns: the donate card on the left the height of the other two together. */
  .donate-grid {
    display: grid;
    grid-template-columns: 1.15fr 1fr;
    grid-template-areas:
      'support pays'
      'support help';
    gap: 1rem;
    align-items: start;
  }

  .donate-grid :global(.donate-support) {
    grid-area: support;
  }

  .donate-grid :global(.donate-pays) {
    grid-area: pays;
  }

  .donate-grid :global(.donate-help) {
    grid-area: help;
  }

  /* The two choices are radios drawn as a row of chips: the browser's own radio group gives the
     arrow keys and the announcement, the chosen one is ringed in gold as chosen chips are. */
  .donate-choice {
    display: grid;
    gap: 0.5rem;
    margin: 0;
    padding: 0;
    border: none;
  }

  .donate-frequency {
    grid-template-columns: 1fr 1fr;
  }

  .donate-choice label {
    position: relative;
    display: grid;
    place-items: center;
    min-height: 3rem;
    padding: 0.5rem 0.75rem;
    border: 1px solid color-mix(in srgb, var(--primary-text) 12%, transparent);
    border-radius: var(--radius-card);
    background-color: var(--inner-tile);
    color: var(--primary-text);
    font-family: var(--font-controls);
    font-size: 1.0625rem;
    font-weight: 700;
    font-variant-numeric: lining-nums;
    cursor: pointer;
    transition: border-color 120ms;
  }

  /* Guarded: a tapped chip would keep the hover ring (App.css, "HOVER IS FOR POINTERS ONLY"). */
  @media (hover: hover) {
    .donate-choice label:hover {
      border-color: color-mix(in srgb, var(--icon-color) 55%, transparent);
    }
  }

  .donate-choice label.chosen {
    border-color: var(--icon-color);
    box-shadow: inset 0 0 0 1px var(--icon-color);
  }

  .donate-choice input {
    position: absolute;
    opacity: 0;
    pointer-events: none;
  }

  .donate-choice label:has(input:focus-visible) {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  .donate-hint {
    margin: 0;
    color: var(--text-quiet);
    line-height: 1.4;
  }

  .donate-main {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.625rem;
    min-height: 3.25rem;
    padding: 0.75rem 1rem;
    background-color: var(--accent);
    color: var(--accent-text);
    font-size: 1.1875rem;
    text-align: center;
    text-decoration: none;
  }

  .donate-main :global(svg) {
    flex-shrink: 0;
    width: 1.25rem;
    height: 1.25rem;
  }

  .donate-other {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.5rem;
    align-self: center;
    padding: 0.25rem 0.5rem;
    color: inherit;
    font-weight: 600;
  }

  .donate-list {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .donate-list li {
    display: flex;
    align-items: flex-start;
    gap: 0.75rem;
    line-height: 1.35;
  }

  .donate-list :global(svg) {
    flex-shrink: 0;
    width: 1.125rem;
    height: 1.125rem;
    margin-top: 0.125rem;
    color: var(--icon-color);
  }

  .donate-help-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }

  /* One look for the button and the two links beside it: a <button> would otherwise take the
     browser's smaller control font. */
  .donate-help-actions .app-button {
    font-family: inherit;
    font-size: 1rem;
    text-decoration: none;
  }

  /* PORTRAIT: one column, the donate card first; the picture sits above the words instead of
     beside them, as there is no width for it to fade across. */
  @media (orientation: portrait) {
    .donate {
      gap: 1rem;
    }

    .donate-hero-image {
      mask: linear-gradient(to bottom, rgb(0 0 0 / 0.6), rgb(0 0 0 / 0) 85%);
    }

    .donate-hero-words {
      padding: 0.5rem 0 0;
    }

    .donate-lede {
      font-size: 1.0625rem;
    }

    .donate-grid {
      grid-template-columns: 1fr;
      grid-template-areas: 'support' 'pays' 'help';
    }

    .donate-help-actions > :global(*) {
      flex: 1 1 100%;
      justify-content: center;
    }
  }
</style>
