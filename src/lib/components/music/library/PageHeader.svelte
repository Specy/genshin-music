<svelte:options css="injected" />

<script lang="ts">
  /**
   * The top of a page under the Song Library or the account: "← Song Library" (or wherever `back`
   * goes) above the page's title and a line under it. Either may be left out: a song's page has
   * only the way back, its title being in its own card.
   *
   * The header is pulled up into the page's top padding: the link's words stand 1.5rem under the
   * window's top edge (1.0625rem on a phone), as far as from the card under them on a song's page,
   * and at the same place on every page that opens with it. Its pressable box reaches into the
   * padding.
   *
   * The title is an h2 by default because the route renders the document's h1 itself, off-screen
   * (PageHeading): `level={1}` is for a page whose route no longer does, so that it keeps one.
   */
  import type { Snippet } from 'svelte';
  import type { ClassValue } from 'svelte/elements';
  import IconArrowLeft from '~icons/lucide/arrow-left';
  import AppLink from '../../AppLink.svelte';

  let {
    back,
    title,
    level = 2,
    titleId,
    description,
    class: cls = '',
  }: {
    /** Where the link back goes, and the name of that page. */
    back?: { href: string; label: string };
    title?: string;
    level?: 1 | 2;
    titleId?: string;
    /** The line, or lines, under the title. */
    description?: Snippet;
    class?: ClassValue;
  } = $props();
</script>

<div class={['page-header', cls]}>
  {#if back !== undefined}
    <AppLink class="page-header-back" href={back.href}>
      <IconArrowLeft aria-hidden="true" />{back.label}
    </AppLink>
  {/if}
  {#if title !== undefined || description !== undefined}
    <div class="page-header-text">
      {#if title !== undefined}
        <svelte:element this={`h${level}`} id={titleId} class="page-header-title">
          {title}
        </svelte:element>
      {/if}
      {#if description !== undefined}
        <div class="page-header-description">{@render description()}</div>
      {/if}
    </div>
  {/if}
</div>

<style>
  /* The page's padding is 2.75rem and the words sit 0.75rem inside the link's 2.75rem box. */
  .page-header {
    display: flex;
    flex-direction: column;
    gap: 1.25rem;
    min-width: 0;
    margin-top: -2rem;
  }

  .page-header :global(.page-header-back) {
    display: inline-flex;
    align-self: flex-start;
    align-items: center;
    gap: 0.5rem;
    min-height: 2.75rem;
    color: var(--icon-color);
    font-size: 1rem;
    font-weight: 700;
    text-decoration: none;
  }

  .page-header :global(.page-header-back:focus-visible) {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
    border-radius: 0.25rem;
  }

  @media (hover: hover) {
    .page-header :global(.page-header-back:hover) {
      text-decoration: underline;
      text-underline-offset: 0.2em;
    }
  }

  .page-header-text {
    display: flex;
    flex-direction: column;
    gap: 0.375rem;
    min-width: 0;
  }

  .page-header-title {
    margin: 0;
    font-size: 2.625rem;
    font-weight: 700;
    line-height: 1.1;
    letter-spacing: -0.01em;
    overflow-wrap: anywhere;
  }

  .page-header-description {
    color: var(--text-quiet);
    font-size: 1.0625rem;
    font-weight: 500;
    line-height: 1.4;
  }

  /* A phone: smaller, so that the page's content starts on its first screen. */
  /* The padding is 0.875rem there, the words 0.8125rem inside the box. */
  @media only screen and (max-width: 920px) {
    .page-header {
      gap: 0.5rem;
      margin-top: -0.625rem;
    }

    .page-header :global(.page-header-back) {
      font-size: 0.9375rem;
    }

    .page-header-text {
      gap: 0.25rem;
    }

    .page-header-title {
      font-size: 1.75rem;
    }

    .page-header-description {
      font-size: 0.90625rem;
      line-height: 1.35;
    }
  }
</style>
