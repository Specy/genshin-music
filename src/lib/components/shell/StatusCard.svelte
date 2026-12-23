<svelte:options css="injected" />

<script lang="ts">
  /**
   * Shared single-card layout for error, offline, gone, and not-found states across the app and
   * the Song Library. Built on PanelCard so every state shares the reading pages' glass surface,
   * secondary hairline divider, beveled buttons, and theme tokens.
   */
  import type { Snippet } from 'svelte';
  import type { ClassValue } from 'svelte/elements';
  import IconArrowLeft from '~icons/lucide/arrow-left';
  import AppLink from '../AppLink.svelte';
  import PanelCard from '../layout/PanelCard.svelte';

  let {
    title,
    level,
    tag,
    tagTone = 'neutral',
    tagIcon,
    back,
    centered = false,
    role = 'status',
    class: cls = '',
    children,
    actions: actionButtons,
    detail,
    shortcuts,
    shortcutsLabel,
  }: {
    title: string;
    level?: 1 | 2 | 3;
    /** Quiet status code or state label in the card header (for example "404", "500", "Offline"). */
    tag?: string;
    tagTone?: 'neutral' | 'danger';
    tagIcon?: Snippet;
    /** Optional breadcrumb above the card, matching PageHeader. */
    back?: { href: string; label: string };
    /** True for full-page error screens inside DefaultPage; false for inline route states. */
    centered?: boolean;
    role?: 'status' | 'alert';
    class?: ClassValue;
    children: Snippet;
    actions?: Snippet;
    detail?: Snippet;
    shortcuts?: Snippet;
    shortcutsLabel?: string;
  } = $props();

  const headingLevel = $derived(level ?? (centered ? 1 : 2));
</script>

<div class={['status-card-wrap', { 'status-card-centered': centered }, cls]} {role}>
  {#if back !== undefined}
    <AppLink class="status-card-back" href={back.href}>
      <IconArrowLeft aria-hidden="true" />
      <span>{back.label}</span>
    </AppLink>
  {/if}
  <PanelCard {title} level={headingLevel} class="status-panel">
    {#snippet actions()}
      {#if tag !== undefined}
        <span class="status-card-tag">
          {#if tagIcon !== undefined}
            {@render tagIcon()}
          {/if}
          {#if tagTone === 'danger'}
            <span class="status-card-dot" aria-hidden="true"></span>
          {/if}
          <span>{tag}</span>
        </span>
      {/if}
    {/snippet}
    <div class="status-card-copy">
      {@render children()}
    </div>
    {#if actionButtons !== undefined}
      <div class="status-card-actions">
        {@render actionButtons()}
      </div>
    {/if}
    {#if detail !== undefined}
      <div class="status-card-detail">
        {@render detail()}
      </div>
    {/if}
    {#if shortcuts !== undefined}
      <div class="status-card-shortcuts">
        {#if shortcutsLabel !== undefined}
          <span class="status-card-shortcuts-label">{shortcutsLabel}</span>
        {/if}
        {@render shortcuts()}
      </div>
    {/if}
  </PanelCard>
</div>

<style>
  .status-card-wrap {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    min-width: 0;
    width: 100%;
  }

  .status-card-centered {
    max-width: 40rem;
    margin: clamp(1rem, 12vh, 5.5rem) auto 0;
  }

  .status-card-wrap :global(.status-card-back) {
    display: inline-flex;
    align-self: flex-start;
    align-items: center;
    gap: 0.45rem;
    min-height: 2.25rem;
    color: var(--icon-color);
    font-size: 0.96875rem;
    font-weight: 700;
    text-decoration: none;
  }

  .status-card-wrap :global(.status-card-back:focus-visible) {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
    border-radius: 0.25rem;
  }

  @media (hover: hover) {
    .status-card-wrap :global(.status-card-back:hover) {
      text-decoration: underline;
      text-underline-offset: 0.2em;
    }
  }

  .status-card-tag {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    padding: 0.22rem 0.62rem;
    border-radius: 999px;
    background-color: var(--inner-tile);
    border: 1px solid color-mix(in srgb, var(--secondary) 40%, transparent);
    color: var(--icon-color);
    font-family: var(--font-controls);
    font-size: 0.8125rem;
    font-weight: 700;
    line-height: 1.2;
    font-variant-numeric: lining-nums;
  }

  .status-card-dot {
    width: 0.45rem;
    height: 0.45rem;
    border-radius: 50%;
    background-color: var(--red);
    flex-shrink: 0;
  }

  .status-card-copy {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    font-size: 1.02rem;
    font-weight: 500;
    line-height: 1.5;
    color: var(--primary-text);
  }

  .status-card-copy :global(p) {
    margin: 0;
  }

  .status-card-copy :global(.status-path) {
    display: inline-block;
    align-self: flex-start;
    max-width: 100%;
    padding: 0.12rem 0.5rem;
    border-radius: 0.35rem;
    background-color: var(--inner-tile);
    color: var(--icon-color);
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 0.85em;
    overflow-wrap: anywhere;
  }

  .status-card-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.55rem;
  }

  .status-card-actions :global(.app-button),
  .status-card-actions :global(.status-action-link) {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.48rem;
    min-height: 2.65rem;
    padding: 0.45rem 1.15rem;
    border-radius: var(--control-radius);
    background-color: var(--inner-tile);
    box-shadow: var(--bevel);
    color: var(--primary-text);
    font-family: var(--font-main);
    font-size: 0.96rem;
    font-weight: 700;
    text-decoration: none;
    overflow-wrap: anywhere;
  }

  .status-card-actions :global(.app-button-accent),
  .status-card-actions :global(.status-action-link.app-button-accent) {
    background-color: var(--accent);
    box-shadow: var(--bevel-accent);
    color: var(--accent-text);
  }

  .status-card-actions :global(.status-action-link:focus-visible),
  .status-card-actions :global(.app-button:focus-visible) {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  @media (hover: hover) {
    .status-card-actions :global(.status-action-link:hover) {
      filter: brightness(1.08);
    }
  }

  .status-card-detail {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    padding: 0.55rem 0.8rem;
    border-radius: var(--radius-card);
    background-color: var(--inner-tile);
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 0.8125rem;
    color: var(--text-quiet);
  }

  .status-card-shortcuts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.45rem;
    padding-top: 0.95rem;
    border-top: 1px solid color-mix(in srgb, var(--secondary) 28%, transparent);
  }

  .status-card-shortcuts-label {
    margin-right: 0.25rem;
    color: var(--text-quiet);
    font-size: 0.875rem;
    font-weight: 600;
  }

  .status-card-shortcuts :global(.status-chip) {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    padding: 0.35rem 0.72rem;
    border-radius: 0.45rem;
    background-color: var(--inner-tile);
    box-shadow: var(--bevel);
    color: var(--primary-text);
    font-size: 0.875rem;
    font-weight: 700;
    text-decoration: none;
  }

  .status-card-shortcuts :global(.status-chip svg) {
    color: var(--icon-color);
    flex-shrink: 0;
  }

  .status-card-shortcuts :global(.status-chip:focus-visible) {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  @media (hover: hover) {
    .status-card-shortcuts :global(.status-chip:hover) {
      filter: brightness(1.1);
    }
  }

  @media only screen and (max-width: 920px) {
    .status-card-centered {
      margin-top: 0.5rem;
    }

    .status-card-actions :global(.app-button),
    .status-card-actions :global(.status-action-link) {
      flex: 1 1 auto;
    }
  }
</style>
