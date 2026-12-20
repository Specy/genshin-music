<script lang="ts">
  import { onMount } from 'svelte';
  import type { ClassValue } from 'svelte/elements';
  import { gameAsset } from '$lib/utils/appPathname';
  import { APP_NAME } from '$core/legacyConfig';
  import { isTWA } from '$core/utils/Utilities';
  import { game } from '$game';
  import { t } from '$i18n/binding.svelte';
  import Card from './layout/Card.svelte';
  import Row from './layout/Row.svelte';
  import Column from './layout/Column.svelte';
  import Header from './header/Header.svelte';
  import AppLink from './AppLink.svelte';

  const promotion = {
    id: '1',
    title: `Help fund ${game.meta.title}!`,
    description: `Donate to help us with the development of ${game.meta.title}!`,
    image: gameAsset('manifestData/main.webp'),
    url: '/donate',
  };

  interface PromotionCardProps {
    onclick?: (e: MouseEvent) => void;
    alwaysVisible?: boolean;
    style?: string;
    class?: ClassValue;
  }

  let {
    onclick,
    alwaysVisible = false,
    style = '',
    class: cls = '',
  }: PromotionCardProps = $props();

  let visible = $state(false);
  // The promotion asks for donations, which the app installed from the store (a TWA) must not
  // do: like DonateButton, it is never shown there, not even where `alwaysVisible` is set. Read
  // in onMount, not synchronously, because the page can be rendered on the server.
  let isTwa = $state(false);

  // Never on a person's very first visit, on purpose: `viewedPromotionsBefore` is set on the
  // first visit and the promotion shows from the second, so a newcomer meets the app first.
  onMount(() => {
    isTwa = isTWA();
    if (isTwa) return;
    const viewedPromotionsBefore = Boolean(
      localStorage.getItem(`${APP_NAME}_viewed_promotions_before`)
    );
    const promotionId = localStorage.getItem(`${APP_NAME}_viewed_promotion`) ?? '';
    if (promotionId !== promotion.id && viewedPromotionsBefore) {
      visible = true;
    }
    localStorage.setItem(`${APP_NAME}_viewed_promotions_before`, 'true');
  });

  function close() {
    visible = false;
    localStorage.setItem(`${APP_NAME}_viewed_promotion`, promotion.id);
  }
</script>

{#snippet faTimesIcon()}
  <svg
    stroke="currentColor"
    fill="currentColor"
    stroke-width="0"
    viewBox="0 0 352 512"
    height="1em"
    width="1em"
    xmlns="http://www.w3.org/2000/svg"
    ><path
      d="M242.72 256l100.07-100.07c12.28-12.28 12.28-32.19 0-44.48l-22.24-22.24c-12.28-12.28-32.19-12.28-44.48 0L176 189.28 75.93 89.21c-12.28-12.28-32.19-12.28-44.48 0L9.21 111.45c-12.28 12.28-12.28 32.19 0 44.48L109.28 256 9.21 356.07c-12.28 12.28-12.28 32.19 0 44.48l22.24 22.24c12.28 12.28 32.2 12.28 44.48 0L176 322.72l100.07 100.07c12.28 12.28 32.2 12.28 44.48 0l22.24-22.24c12.28-12.28 12.28-32.19 0-44.48L242.72 256z"
    /></svg
  >
{/snippet}

{#if !isTwa && (visible || alwaysVisible)}
  <!-- padding="0": the image is edge-to-edge, the text columns pad themselves -->
  <Card radius="var(--control-radius)" padding="0" {style} class={[cls, 'promotion-card']}>
    <img src={promotion.image} alt="" class="promotion-image" />

    <!-- The whole card is the one link: a press anywhere on it goes to the promotion. "Find out
         more" is drawn as the App's primary button, but is the link's own words, not a button in
         a link (which would be a control inside a control). The close X stays outside the link,
         over its corner, so that it is a control of its own. -->
    <AppLink href={promotion.url} {onclick} class="promotion-link">
      <Row justify="between" style="height:100%">
        <Column style="padding:0.8rem 1rem" gap="0.4rem">
          <Header type="h3">{promotion.title}</Header>
          <div style="max-width:40ch;opacity:0.9">
            {promotion.description}
          </div>
        </Column>
        <Column justify="end" padding="0.5rem" class="promotion-right-side">
          <span class="app-button app-button-accent promotion-more">
            {t('home:find_out_more')}
          </span>
        </Column>
      </Row>
    </AppLink>
    {#if !alwaysVisible}
      <button class="promotion-close" onclick={close} title={t('home:close_promotion')}>
        {@render faTimesIcon()}
      </button>
    {/if}
  </Card>
{/if}

<style>
  /* `.promotion-card`/`.promotion-right-side` are applied via Card/Column's
       own `class` prop (elements belonging to their compiled templates,
       not this file's) - both need :global(). `.promotion-image`/
       `.promotion-close` are native elements this file's own template
       renders directly, so plain scoped CSS already reaches them. */
  :global(.promotion-card) {
    position: relative;
    overflow: hidden;
  }

  /* The App's bevel (App.css's `--bevel`) round the card, drawn over the picture that fills it,
     which would cover an inset shadow on the card itself. Takes no pointer. */
  :global(.promotion-card)::after {
    content: '';
    position: absolute;
    inset: 0;
    z-index: 3;
    border-radius: inherit;
    box-shadow: var(--bevel);
    pointer-events: none;
  }

  /* AppLink renders the anchor itself, hence :global() on its class. */
  :global(.promotion-link) {
    position: relative;
    z-index: 2;
    display: block;
    height: 100%;
    color: inherit;
    text-decoration: none;
    border-radius: inherit;
  }

  :global(.promotion-link:focus-visible) {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }

  /* The App's primary button, as AppButton's `cssVar="accent"` draws it; it lights up with the
     card under the pointer, as the button did under it alone. */
  .promotion-more {
    display: inline-block;
    background-color: var(--accent);
    color: var(--accent-text);
    white-space: nowrap;
    transition: filter 0.2s;
  }

  @media (hover: hover) {
    :global(.promotion-link:hover) .promotion-more {
      filter: brightness(1.1);
    }

    :global(.promotion-card:hover) .promotion-image {
      transform: scale(1.02);
    }
  }

  .promotion-image {
    position: absolute;
    top: 0;
    left: 0;
    object-fit: cover;
    width: 100%;
    height: 100%;
    filter: blur(0.1rem);
    transition: transform 0.3s;
    mask: linear-gradient(to left, rgba(0, 0, 0, 0.8), rgba(0, 0, 0, 0.05) 60%);
  }

  .promotion-close {
    position: absolute;
    padding: 0.4rem;
    display: flex;
    justify-content: center;
    align-items: center;
    border: none;
    font-size: 1rem;
    color: var(--secondary-text);
    border-bottom-left-radius: 0.4rem;
    width: 3rem;
    cursor: pointer;
    z-index: 3;
    background-color: var(--secondary);
    top: 0;
    right: 0;
    transition: background-color 0.2s;
  }

  .promotion-close:hover {
    background-color: var(--secondary-layer-10);
  }

  :global(.promotion-right-side) {
    background: linear-gradient(to left, rgba(0, 0, 0, 0.7) 0%, rgba(0, 0, 0, 0.05));
  }
</style>
