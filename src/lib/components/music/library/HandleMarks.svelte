<script lang="ts" module>
  import { handleWordOf } from '$lib/music/contract';
  import { searchable } from '$lib/music/library/view';

  /** One piece of a typed search: a word that names a handle ("@specy"), or any other text. */
  interface Piece {
    readonly text: string;
    readonly handle: boolean;
  }

  /**
   * `text` in pieces, each word that the service reads as a handle (searchedWords, the Contract's
   * handleWordOf, after the same normalising) marked.
   */
  function piecesOf(text: string): Piece[] {
    return text
      .split(/(\s+)/u)
      .filter((piece) => piece !== '')
      .map((piece) => ({ text: piece, handle: handleWordOf(searchable(piece)) !== null }));
  }

  /** Whether a typed search has a word that keeps it to one author's songs ("@specy"). */
  export function searchesByHandle(text: string): boolean {
    return piecesOf(text).some((piece) => piece.handle);
  }
</script>

<script lang="ts">
  /**
   * A search field whose "@handle" words are drawn in the accent colour, in place in the text, so
   * that the person sees the search now keeps to that author's songs: the asm-editor's QueryMarks
   * (components/search/QueryMarks.svelte), for this App. The field is the host's own `<input>`,
   * given as `children`; this draws its text a second time under it, the handle words coloured,
   * and while it draws, the field's own text is transparent, so the caret and the selection stay
   * the field's own. It draws in the field's font, padding and spacing, read from the field itself,
   * and follows the field's sideways scroll. When the two measure differently, or while an input
   * method composes, it is hidden and the field draws its own text, unmarked: no marks rather than
   * misplaced ones. While text is selected the field draws its own text too, so that the selection
   * is the browser's own.
   */
  import type { Snippet } from 'svelte';

  let { text, children }: { text: string; children: Snippet } = $props();

  /** What sets where the text's glyphs fall, copied from the field as it computes them. */
  const COPIED = [
    'font-family',
    'font-size',
    'font-weight',
    'font-style',
    'font-stretch',
    'font-variant',
    'font-feature-settings',
    'font-variation-settings',
    'font-kerning',
    'font-optical-sizing',
    'font-size-adjust',
    'letter-spacing',
    'word-spacing',
    'text-indent',
    'text-transform',
    'text-rendering',
    'line-height',
    'tab-size',
    'direction',
    'padding-top',
    'padding-right',
    'padding-bottom',
    'padding-left',
    'border-top-width',
    'border-right-width',
    'border-bottom-width',
    'border-left-width',
  ];
  /** How far, in pixels, the field's text and the drawn one may differ in width. */
  const SLACK = 2;

  let input = $state<HTMLInputElement | null>(null);
  // Null once the layer is taken away (bind:this), as while text is selected.
  let layer = $state<HTMLElement | null>(null);
  let line = $state<HTMLElement | null>(null);
  let aligned = $state(true);
  let composing = $state(false);
  let selecting = $state(false);

  const pieces = $derived(piecesOf(text));
  const drawing = $derived(pieces.some((piece) => piece.handle) && !composing && !selecting);
  const drawn = $derived(drawing && aligned);

  function copyLook() {
    if (input === null || layer === null) return;
    const style = getComputedStyle(input);
    for (const property of COPIED)
      layer.style.setProperty(property, style.getPropertyValue(property));
  }

  /** Scrolled as the field is, and drawn only while the two texts are as wide. */
  function follow() {
    if (input === null || line === null) return;
    line.style.translate = `${-input.scrollLeft}px`;
    const style = getComputedStyle(input);
    const padding = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
    const width = line.getBoundingClientRect().width;
    // The field's scroll width is its text's only once the text overflows it.
    aligned =
      input.scrollWidth > input.clientWidth
        ? Math.abs(input.scrollWidth - padding - width) <= SLACK
        : width <= input.clientWidth - padding + SLACK;
  }

  function noteSelection() {
    if (input === null) return;
    selecting = document.activeElement === input && input.selectionStart !== input.selectionEnd;
  }

  /** The caret moved or the selection changed: drawn again, or left to the field. */
  function refresh() {
    noteSelection();
    follow();
  }

  /** Finds the host's field, and follows what it does that moves or hides its text. */
  function watchField(field: HTMLElement) {
    const found = field.querySelector('input');
    if (found === null) return;
    input = found;
    const listeners: [string, () => void][] = [
      // Typing replaced the selection; the text is drawn again once it is in the layer.
      ['input', noteSelection],
      ['scroll', follow],
      ['select', refresh],
      ['selectionchange', refresh],
      ['keyup', refresh],
      ['pointerup', refresh],
      ['focus', refresh],
      ['blur', refresh],
      ['compositionstart', () => (composing = true)],
      ['compositionend', () => (composing = false)],
    ];
    for (const [type, listener] of listeners) found.addEventListener(type, listener);
    // A field that grows or shrinks (a phone turned, a panel beside it) may scroll its text.
    const resized =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => {
            copyLook();
            follow();
          });
    resized?.observe(found);
    return () => {
      for (const [type, listener] of listeners) found.removeEventListener(type, listener);
      resized?.disconnect();
      input = null;
    };
  }

  $effect(() => {
    void pieces;
    if (layer === null || line === null) return;
    copyLook();
    follow();
  });

  // The field draws no text of its own while this draws it; its caret stays its own colour.
  $effect(() => {
    const field = input;
    if (field === null) return;
    if (drawn) field.style.setProperty('-webkit-text-fill-color', 'transparent');
    else field.style.removeProperty('-webkit-text-fill-color');
    return () => field.style.removeProperty('-webkit-text-fill-color');
  });
</script>

<span class="handle-marks-field" {@attach watchField}>
  {#if drawing}
    <!-- The field's text, which a screen reader has from the field itself. -->
    <span
      class={['handle-marks', { 'handle-marks-hidden': !aligned }]}
      aria-hidden="true"
      bind:this={layer}
    >
      <span class="handle-marks-view"
        ><span class="handle-marks-line" bind:this={line}
          >{#each pieces as piece, at (at)}{#if piece.handle}<span class="handle-mark"
                >{piece.text}</span
              >{:else}{piece.text}{/if}{/each}</span
        ></span
      >
    </span>
  {/if}
  {@render children()}
</span>

<style>
  /* The field's place: the field over the text drawn under it. */
  .handle-marks-field {
    position: relative;
    isolation: isolate;
    display: flex;
    flex: 1;
    align-items: center;
    min-width: 0;
    height: 100%;
  }

  /* The field's box, under it, its edges and padding the field's, its line centred as the field
     centres its own. */
  .handle-marks {
    position: absolute;
    z-index: -1;
    inset: 0;
    display: flex;
    align-items: center;
    border: 0 solid transparent;
    pointer-events: none;
    user-select: none;
  }

  .handle-marks-hidden {
    visibility: hidden;
  }

  /* The field's text box, which clips what is scrolled out of it. */
  .handle-marks-view {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    white-space: pre;
  }

  .handle-marks-line {
    display: block;
    width: max-content;
  }

  .handle-mark {
    color: var(--icon-color);
  }
</style>
