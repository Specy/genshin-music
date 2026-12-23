<svelte:options css="injected" />

<script lang="ts">
  /**
   * A see-through card with a header: its title (with the step's number in a gold badge, as on
   * Publish, or a quiet count after it, as "0 of 6"), the page's own controls on the right
   * (`actions`), and the body under a line in the secondary colour. `divided={false}` drops the
   * line and runs the header into the body, as the account's panels do. A section named by its
   * title.
   */
  import type { Snippet } from 'svelte';
  import type { ClassValue } from 'svelte/elements';

  let {
    title,
    level = 2,
    titleId,
    badge,
    count,
    actions,
    divided = true,
    blur = true,
    class: cls = '',
    children,
  }: {
    title: string;
    level?: 1 | 2 | 3;
    titleId?: string;
    /** The number of the step the panel is, as on Publish. */
    badge?: number;
    /** Said quietly after the title, as "3" or "0 of 6". */
    count?: string;
    /** On the right of the title: the page's buttons, or a figure. */
    actions?: Snippet;
    /** False: no line under the header, and the header in the body's padding. */
    divided?: boolean;
    /** False in a long page of them: the see-through fill without the blur behind it. */
    blur?: boolean;
    class?: ClassValue;
    children: Snippet;
  } = $props();

  const uid = $props.id();
  const headingId = $derived(titleId ?? `${uid}-title`);
</script>

<section
  class={[
    'panel-card',
    blur ? 'glass' : 'glass-plain',
    { 'panel-card-divided': divided, 'panel-card-badged': badge !== undefined },
    cls,
  ]}
  aria-labelledby={headingId}
>
  <div class="panel-card-head">
    <svelte:element this={`h${level}`} id={headingId} class="panel-card-title">
      {#if badge !== undefined}
        <span class="panel-card-badge" aria-hidden="true">{badge}</span>
      {/if}
      <span>
        {title}
        {#if count !== undefined}
          <span class="panel-card-count">{count}</span>
        {/if}
      </span>
    </svelte:element>
    {#if actions !== undefined}
      <div class="panel-card-actions">{@render actions()}</div>
    {/if}
  </div>
  <div class="panel-card-body">{@render children()}</div>
</section>

<style>
  /* The padding a page may change, as for a body that is a banner from edge to edge:
     --panel-card-body-padding. */
  .panel-card {
    --panel-card-head-y: 1rem;
    --panel-card-head-x: 1.5rem;
    --panel-card-body-pad: var(--panel-card-body-padding, 1.25rem 1.5rem 1.375rem);
    --panel-card-whole-pad: 1.25rem 1.375rem 1.375rem;
    display: flex;
    flex-direction: column;
    min-width: 0;
    border-radius: var(--radius-panel);
  }

  @media only screen and (max-width: 920px) {
    .panel-card {
      --panel-card-head-y: 0.625rem;
      --panel-card-head-x: 1rem;
      --panel-card-body-pad: var(--panel-card-body-padding, 0.75rem 1rem 0.875rem);
      --panel-card-whole-pad: 1rem;
      border-radius: 0.875rem;
    }
  }

  .panel-card-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 0.75rem;
  }

  .panel-card-title {
    display: flex;
    align-items: center;
    gap: 0.625rem;
    min-width: 0;
    margin: 0;
    font-size: 1.375rem;
    font-weight: 700;
    line-height: 1.2;
  }

  .panel-card-badge {
    display: grid;
    flex: 0 0 auto;
    place-items: center;
    width: 1.75rem;
    height: 1.75rem;
    border-radius: 50%;
    background-color: var(--icon-color);
    color: var(--icon-color-text);
    font-size: 0.9375rem;
    font-weight: 800;
    font-variant-numeric: lining-nums;
  }

  .panel-card-count {
    color: var(--text-quiet);
    font-size: 0.96875rem;
    font-weight: 600;
    font-variant-numeric: lining-nums;
  }

  .panel-card-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }

  .panel-card-body {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    min-width: 0;
  }

  .panel-card-divided .panel-card-head {
    padding: var(--panel-card-head-y) var(--panel-card-head-x);
  }

  .panel-card-divided.panel-card-badged .panel-card-head {
    padding-left: var(--panel-card-head-y);
  }

  .panel-card-divided .panel-card-body {
    padding: var(--panel-card-body-pad);
    border-top: 1px solid color-mix(in srgb, var(--secondary) 80%, transparent);
  }

  /* Undivided: one padding round both, the header the body's first line. */
  .panel-card:not(.panel-card-divided) {
    gap: 0.875rem;
    padding: var(--panel-card-whole-pad);
  }
</style>
