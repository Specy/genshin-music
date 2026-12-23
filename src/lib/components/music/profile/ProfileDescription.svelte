<svelte:options css="injected" />

<script lang="ts">
  /**
   * A profile's description as others see it (the interface study, 3.11): rendered by the App's
   * Markdown component held to emphasis, headings, lists and quotes (markdown.ts, `description`), and
   * cut after four lines with "Show more" when it is longer. `full` shows it whole, as the editing
   * page's preview does. Its size and weight are the page's; its line height is
   * `--profile-description-line` when the page sets one.
   */
  import Markdown from '../../utility/Markdown.svelte';
  import { t } from '$i18n/binding.svelte';

  let { source, full = false }: { source: string; full?: boolean } = $props();

  const id = $props.id();
  let open = $state(false);
  /** Whether the text is taller than its four lines, as last measured. */
  let longer = $state(false);

  /** Measures the cut text whenever its size or its text changes. */
  function measure(element: HTMLElement) {
    const check = () => {
      longer = element.scrollHeight > element.clientHeight + 1;
    };
    check();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(check);
    observer.observe(element);
    for (const child of element.children) observer.observe(child);
    return () => observer.disconnect();
  }
</script>

<div class="profile-description">
  {#key source}
    <div
      id="{id}-text"
      class={[
        'profile-description-text',
        { 'profile-description-cut': !full && !open, 'profile-description-faded': longer && !open },
      ]}
      {@attach measure}
    >
      <Markdown {source} marks="description" />
    </div>
  {/key}
  {#if !full && (longer || open)}
    <button
      class="profile-description-more"
      aria-expanded={open}
      aria-controls="{id}-text"
      onclick={() => (open = !open)}
    >
      {open ? t('profile:show_less') : t('profile:show_more')}
    </button>
  {/if}
</div>

<style>
  .profile-description {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.2rem;
    min-width: 0;
  }

  /* One line height for everything inside, a heading's too: given in rem, it is the same length in
     a heading's larger letters, so the four lines shown are four whole lines whatever they hold. */
  .profile-description-text {
    --line: var(--profile-description-line, 1.45rem);
    width: 100%;
    line-height: var(--line);
    overflow-wrap: anywhere;
    user-select: text;
  }

  .profile-description-cut {
    max-height: calc(4 * var(--line));
    overflow: hidden;
  }

  /* Faded only where it is cut: a text of four lines shows its last line whole. */
  .profile-description-faded {
    mask-image: linear-gradient(to bottom, black 70%, transparent);
  }

  /* One line for each line typed, with no more room between blocks than a line: the four lines
     shown are four lines of text. */
  /* A line break typed inside a paragraph, a heading, a list's item or a quote stays a break. */
  .profile-description-text :global(:is(p, h3, h4, h5, h6, ul, ol, li, blockquote)) {
    margin: 0;
    line-height: var(--line);
    white-space: pre-line;
  }

  .profile-description-text :global(:is(h3, h4, h5, h6)) {
    font-size: 1.05em;
  }

  .profile-description-text :global(:is(ul, ol)) {
    padding-left: 1.4em;
  }

  .profile-description-text :global(blockquote) {
    padding-left: 0.7em;
    border-left: 0.2rem solid var(--secondary);
    opacity: 0.9;
  }

  /* A link's look, in the gold of the pages' links, on a finger's height that reaches past the
     words without pushing the text around it apart. */
  .profile-description-more {
    min-height: 2.75rem;
    margin: -0.625rem 0 -0.5rem;
    padding: 0;
    border: none;
    border-radius: 0.25rem;
    background-color: transparent;
    color: var(--icon-color);
    font: inherit;
    font-size: 0.9375rem;
    font-weight: 700;
    cursor: pointer;
  }

  .profile-description-more:focus-visible {
    outline: 2px solid var(--icon-color);
    outline-offset: 2px;
  }

  @media (hover: hover) {
    .profile-description-more:hover {
      text-decoration: underline;
      text-underline-offset: 0.2em;
    }
  }
</style>
