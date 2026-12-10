<script lang="ts">
  import type { Snippet } from 'svelte';
  import { t } from '$i18n/binding.svelte';
  import DecoratedCard from '$cmp/layout/DecoratedCard.svelte';
  import AppButton from '$cmp/inputs/AppButton.svelte';
  import Tooltip from '$cmp/utility/Tooltip.svelte';
  import { hasTooltip } from '$cmp/utility/tooltip';
  import IconPaste from '~icons/fa6-solid/paste';
  import IconEraser from '~icons/fa6-solid/eraser';
  import IconScissors from '~icons/fa6-solid/scissors';

  let {
    data,
    functions,
  }: {
    data: {
      isToolsVisible: boolean;
      hasCopiedColumns: boolean;
      /**
       * CONTEXT.md: Cut. Whether the clipboard is a cut the next paste MOVES rather than a copy -
       * Composer.svelte's `pendingCut`, so a cut made in another song is a copy here as it is there.
       * It decides which of Copy and Cut is lit and what Paste and Insert say they do.
       */
      cutPending: boolean;
      selectedColumns: number[];
      layer: number;
      /**
       * CONTEXT.md: Pro View. Nothing in this panel changes with it — it only picks up the
       * translucency modifier below, because there the canvas it floats over IS the window and
       * the rows under the panel are worth a glimpse. A PROP and not a descendant selector: see
       * that modifier's own note.
       */
      proView: boolean;
      songLocked: boolean;
    };
    functions: {
      copyColumns: (layer: number | 'all') => void;
      cutColumns: (layer: number | 'all') => void;
      eraseColumns: (layer: number | 'all') => void;
      moveNotesBy: (amount: number, layer: number | 'all') => void;
      pasteColumns: (insert: boolean, layer: number | 'all') => void;
      deleteColumns: () => void;
      resetSelection: () => void;
    };
  } = $props();

  type SelectionType = 'layer' | 'all';

  let selectionType: SelectionType = $state('all');

  const selectedTarget = $derived(selectionType === 'all' ? ('all' as const) : data.layer);

  // THE PRO VIEW'S MODIFIER RIDES ON THIS ELEMENT, and it has to: this card is a SIBLING of
  // `.composer-grid` (Composer.svelte renders it after that div, like `.song-info-pro`), so a
  // `.composer-grid-pro .tools-visible` rule could never match it. Only while the panel is open,
  // since `.tools-visible` is what it overrides.
  const visibleClasses = $derived(
    data.isToolsVisible
      ? `floating-tools tools-visible${data.proView ? ' tools-visible-pro' : ''}`
      : ''
  );
</script>

{#snippet toolButton(
  opts: {
    disabled: boolean;
    onClick: () => void;
    active?: boolean;
    tooltip?: string;
    tooltipPosition?: 'top' | 'bottom';
    area?: string;
  },
  content: Snippet
)}
  <button
    disabled={opts.disabled}
    onclick={opts.onClick}
    class={[
      'tools-button',
      'tools-button-row',
      opts.active && 'tools-button-highlighted',
      hasTooltip(opts.tooltip),
    ]}
    style="grid-area:{opts.area ?? ''}"
  >
    {@render content()}
    {#if opts.tooltip}
      <!-- the tooltip leaves its left edge to its static position, which a grid button puts at
           its start: this flex layer over the button centres it again whatever the button is -->
      <span class="tools-tooltip-anchor">
        <Tooltip position={opts.tooltipPosition ?? 'top'}>
          {opts.tooltip}
        </Tooltip>
      </span>
    {/if}
  </button>
{/snippet}

{#snippet copyContent()}
  <svg
    class="tools-icon"
    stroke="currentColor"
    fill="currentColor"
    stroke-width="0"
    viewBox="0 0 448 512"
    height="1em"
    width="1em"
    xmlns="http://www.w3.org/2000/svg"
    ><path
      d="M320 448v40c0 13.255-10.745 24-24 24H24c-13.255 0-24-10.745-24-24V120c0-13.255 10.745-24 24-24h72v296c0 30.879 25.121 56 56 56h168zm0-344V0H152c-13.255 0-24 10.745-24 24v368c0 13.255 10.745 24 24 24h272c13.255 0 24-10.745 24-24V128H344c-13.2 0-24-10.8-24-24zm120.971-31.029L375.029 7.029A24 24 0 0 0 358.059 0H352v96h96v-6.059a24 24 0 0 0-7.029-16.97z"
    /></svg
  >
  <span class="tools-label">{t('common:copy')}</span>
{/snippet}

{#snippet cutContent()}
  <IconScissors class="tools-icon" width="1em" height="1em" />
  <span class="tools-label">{t('common:cut')}</span>
{/snippet}

{#snippet pasteContent()}
  <IconPaste class="tools-icon" width="1em" height="1em" />
  <span class="tools-label">
    {selectionType === 'all'
      ? t('composer:tools.paste_all_layers')
      : t('composer:tools.paste_in_layer_n', { layer_number: data.layer + 1 })}
  </span>
{/snippet}

{#snippet insertContent()}
  <svg
    class="tools-icon"
    stroke="currentColor"
    fill="none"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    viewBox="0 0 24 24"
    height="1em"
    width="1em"
    xmlns="http://www.w3.org/2000/svg"
    style="stroke-width:3px"
  >
    <path d="M14 12l-10 0" />
    <path d="M14 12l-4 4" />
    <path d="M14 12l-4 -4" />
    <path d="M20 4l0 16" />
  </svg>
  <span class="tools-label">
    {selectionType === 'all'
      ? t('composer:tools.insert_all_layers')
      : t('composer:tools.insert_in_layer_n', { layer_number: data.layer + 1 })}
  </span>
{/snippet}

{#snippet eraseContent()}
  <IconEraser class="tools-icon" width="1em" height="1em" />
  <span class="tools-label">{t('common:erase')}</span>
{/snippet}

{#snippet deleteContent()}
  <svg
    class="tools-icon"
    stroke="currentColor"
    fill="currentColor"
    stroke-width="0"
    viewBox="0 0 448 512"
    height="1em"
    width="1em"
    xmlns="http://www.w3.org/2000/svg"
    style="color:var(--red)"
    ><path
      d="M432 32H312l-9.4-18.7A24 24 0 0 0 281.1 0H166.8a23.72 23.72 0 0 0-21.4 13.3L136 32H16A16 16 0 0 0 0 48v32a16 16 0 0 0 16 16h416a16 16 0 0 0 16-16V48a16 16 0 0 0-16-16zM53.2 467a48 48 0 0 0 47.9 45h245.8a48 48 0 0 0 47.9-45L416 128H32z"
    /></svg
  >
  <span class="tools-label">{t('common:delete')}</span>
{/snippet}

{#snippet moveUpContent()}
  <svg
    class="tools-icon"
    stroke="currentColor"
    fill="currentColor"
    stroke-width="0"
    viewBox="0 0 320 512"
    height="1em"
    width="1em"
    xmlns="http://www.w3.org/2000/svg"
    ><path
      d="M177 159.7l136 136c9.4 9.4 9.4 24.6 0 33.9l-22.6 22.6c-9.4 9.4-24.6 9.4-33.9 0L160 255.9l-96.4 96.4c-9.4 9.4-24.6 9.4-33.9 0L7 329.7c-9.4-9.4-9.4-24.6 0-33.9l136-136c9.4-9.5 24.6-9.5 34-.1z"
    /></svg
  >
  <span class="tools-label">{t('composer:tools.move_notes_up')}</span>
{/snippet}

{#snippet moveDownContent()}
  <svg
    class="tools-icon"
    stroke="currentColor"
    fill="currentColor"
    stroke-width="0"
    viewBox="0 0 320 512"
    height="1em"
    width="1em"
    xmlns="http://www.w3.org/2000/svg"
    ><path
      d="M143 352.3L7 216.3c-9.4-9.4-9.4-24.6 0-33.9l22.6-22.6c9.4-9.4 24.6-9.4 33.9 0l96.4 96.4 96.4-96.4c9.4-9.4 24.6-9.4 33.9 0l22.6 22.6c9.4 9.4 9.4 24.6 0 33.9l-136 136c-9.2 9.4-24.4 9.4-33.8 0z"
    /></svg
  >
  <span class="tools-label">{t('composer:tools.move_notes_down')}</span>
{/snippet}

<!-- QUIRK: this repeats the "floating-tools" token when the tools are visible — old built the same duplicate and browsers dedupe it, so keep it rather than tidying the expression. -->
<DecoratedCard
  class="floating-tools {visibleClasses}"
  size="1.2rem"
  isRelative={false}
  offset="0.1rem"
>
  <div class="floating-tools-content">
    <!-- WHAT THE SELECTION IS ADDRESSED TO comes FIRST, across the top: every button in the grid
         below acts on `selectedTarget`, so the scope is read before the action rather than beside
         it, and the rule under this row is the seam between "what" and "to what". -->
    <div class="tools-selection-row">
      <AppButton
        style="padding: 0.4rem 0.8rem;"
        class={hasTooltip(true)}
        toggled={selectionType === 'all'}
        onclick={() => (selectionType = 'all')}
      >
        <svg
          stroke="currentColor"
          fill="currentColor"
          stroke-width="0"
          viewBox="0 0 24 24"
          style="margin-right:0.2rem"
          height="16"
          width="16"
          xmlns="http://www.w3.org/2000/svg"
          ><path
            d="M3 5h2V3c-1.1 0-2 .9-2 2zm0 8h2v-2H3v2zm4 8h2v-2H7v2zM3 9h2V7H3v2zm10-6h-2v2h2V3zm6 0v2h2c0-1.1-.9-2-2-2zM5 21v-2H3c0 1.1.9 2 2 2zm-2-4h2v-2H3v2zM9 3H7v2h2V3zm2 18h2v-2h-2v2zm8-8h2v-2h-2v2zm0 8c1.1 0 2-.9 2-2h-2v2zm0-12h2V7h-2v2zm0 8h2v-2h-2v2zm-4 4h2v-2h-2v2zm0-16h2V3h-2v2zM7 17h10V7H7v10zm2-8h6v6H9V9z"
          /></svg
        >
        {t('composer:tools.all_layers')}

        <Tooltip style="left:0">
          {t('composer:tools.all_layers_description')}
        </Tooltip>
      </AppButton>
      <AppButton
        style="padding: 0.4rem 0.8rem;"
        class={hasTooltip(true)}
        toggled={selectionType === 'layer'}
        onclick={() => (selectionType = 'layer')}
      >
        <svg
          stroke="currentColor"
          fill="currentColor"
          stroke-width="0"
          viewBox="0 0 24 24"
          style="margin-right:0.2rem"
          height="16"
          width="16"
          xmlns="http://www.w3.org/2000/svg"
          ><path
            d="M23 15h-2v2h2v-2zm0-4h-2v2h2v-2zm0 8h-2v2c1 0 2-1 2-2zM15 3h-2v2h2V3zm8 4h-2v2h2V7zm-2-4v2h2c0-1-1-2-2-2zM3 21h8v-6H1v4c0 1.1.9 2 2 2zM3 7H1v2h2V7zm12 12h-2v2h2v-2zm4-16h-2v2h2V3zm0 16h-2v2h2v-2zM3 3C2 3 1 4 1 5h2V3zm0 8H1v2h2v-2zm8-8H9v2h2V3zM7 3H5v2h2V3z"
          /></svg
        >
        {t('composer:tools.only_layer')}
        <span style="min-width:0.6rem;margin-left:0.2rem">
          {data.layer + 1}
        </span>
        <Tooltip style="left:0">
          {t('composer:tools.select_layer_description')}
        </Tooltip>
      </AppButton>
      <AppButton
        style="padding: 0.4rem 0.8rem;"
        onclick={functions.resetSelection}
        disabled={data.selectedColumns.length <= 1 && !data.hasCopiedColumns}
        toggled={data.hasCopiedColumns}
      >
        {t('composer:tools.clear_selection')}
      </AppButton>
    </div>
    <div class="tools-buttons-grid">
      {@render toolButton(
        {
          disabled: data.hasCopiedColumns,
          onClick: () => functions.copyColumns(selectedTarget),
          //lit for the clipboard it filled: a copy, and not a cut, which lights Cut instead
          active: data.hasCopiedColumns && !data.cutPending,
          tooltip: t('composer:tools.copy_notes'),
          tooltipPosition: 'bottom',
          area: 'a',
        },
        copyContent
      )}
      {@render toolButton(
        {
          disabled: data.songLocked || !data.hasCopiedColumns,
          onClick: () => functions.pasteColumns(false, selectedTarget),
          tooltip: data.cutPending
            ? t('composer:tools.paste_cut_notes')
            : t('composer:tools.paste_copied_notes'),
          tooltipPosition: 'bottom',
          area: 'b',
        },
        pasteContent
      )}
      <!-- CUT MARKS AND THE PASTE MOVES (CONTEXT.md: Cut): disabled exactly where Erase is, the
           panel's other way to take notes out, and lit while its cut is the clipboard -->
      {@render toolButton(
        {
          disabled: data.songLocked || data.hasCopiedColumns,
          onClick: () => functions.cutColumns(selectedTarget),
          active: data.cutPending,
          tooltip: t('composer:tools.cut_notes'),
          area: 'h',
        },
        cutContent
      )}
      {@render toolButton(
        {
          disabled: data.songLocked || !data.hasCopiedColumns,
          onClick: () => functions.pasteColumns(true, selectedTarget),
          tooltip: data.cutPending
            ? t('composer:tools.insert_cut_notes')
            : t('composer:tools.insert_copied_notes'),
          area: 'c',
        },
        insertContent
      )}
      {@render toolButton(
        {
          disabled: data.songLocked || data.hasCopiedColumns,
          onClick: () => functions.eraseColumns(selectedTarget),
          tooltip: t('composer:tools.erase_all_selected_notes'),
          area: 'd',
        },
        eraseContent
      )}
      {@render toolButton(
        {
          disabled: data.songLocked || data.hasCopiedColumns || selectedTarget !== 'all',
          onClick: functions.deleteColumns,
          tooltip: t('composer:tools.delete_selected_columns'),
          area: 'f',
        },
        deleteContent
      )}
      {@render toolButton(
        {
          disabled: data.songLocked || data.hasCopiedColumns,
          tooltip: t('composer:tools.move_notes_up_description'),
          area: 'e',
          onClick: () => functions.moveNotesBy(1, selectedTarget),
        },
        moveUpContent
      )}
      {@render toolButton(
        {
          disabled: data.songLocked || data.hasCopiedColumns,
          tooltip: t('composer:tools.move_notes_down_description'),
          onClick: () => functions.moveNotesBy(-1, selectedTarget),
          area: 'g',
        },
        moveDownContent
      )}
    </div>
    <!-- UNDO IS NOT A TOOL any more (ADR-0013): it left this panel for the composer's own
         transport column, where it is reachable with the tools closed - which is where most of
         the edits it reverses are made. NO OK BUTTON EITHER (user, 2026-08-25): the toolbar
         toggle that opened the panel is what closes it, so the grid is the last thing here. -->
  </div>
</DecoratedCard>

<style>
  .floating-tools-content :global(.tools-icon) {
    font-size: 1.2rem;
  }

  /* EACH HALF IS FOUR TRACKS - space, icon, label, space - and every button SUBGRIDS its half, so
     the icons of one column share a track and sit on one vertical line whatever the length of their
     labels, while the two outer `1fr`s keep the icon + label pair centred in the button.
     THE TWO COLUMNS ARE TWO KINDS OF TOOL: the left one takes notes out of the selection (copy, cut,
     erase, delete), the right one puts them in or moves them (paste, insert, up, down). Copy was a
     tall tile across the first two rows until Cut took the second, and is a row like the rest. */
  .tools-buttons-grid {
    display: grid;
    grid-template-columns:
      minmax(0, 1fr) auto auto minmax(0, 1fr)
      minmax(0, 1fr) auto auto minmax(0, 1fr);
    grid-template-areas:
      'a a a a b b b b'
      'h h h h c c c c'
      'd d d d e e e e'
      'f f f f g g g g';
    flex: 1;
    gap: 0.6rem;
    padding: 0 0.4rem 0.4rem;
  }

  /* `justify-content: center` only shows where subgrid is unsupported: the tracks are then the
     button's own, and this centres them as the flexbox it replaces did. */
  .tools-button-row {
    display: grid;
    grid-template-columns: subgrid;
    align-items: center;
    justify-content: center;
  }

  .tools-button-row > :global(.tools-icon) {
    grid-column: 2;
  }

  .tools-button-row > .tools-label {
    grid-column: 3;
    text-align: start;
  }

  .tools-tooltip-anchor {
    position: absolute;
    inset: 0;
    display: flex;
    justify-content: center;
    pointer-events: none;
  }

  /* THE PANEL IS DecoratedCard'S OWN ROOT DIV, which is why this rule and the two state modifiers
     below are `:global` while everything else here is scoped: the class is handed to that component
     as a prop, so Svelte cannot see it on any element of this file and would prune the rule. Bare
     `:global(...)` and not `.something :global(...)` deliberately - the panel is this component's
     outermost element, and wrapping it in a scoped ancestor would only raise its specificity. */
  :global(.floating-tools) {
    position: fixed;
    bottom: -50vh;
    min-width: 36vw;
    min-height: min(52vh, 18rem);
    max-height: min(52vh, 18rem);
    display: flex;
    margin-right: auto;
    margin-left: auto;
    border-radius: 0.5rem;
    box-shadow: -2px -1px 27px 4px rgba(0, 0, 0, 0.25);
    background-color: rgba(var(--menu-background-rgb), 0.9);
    z-index: 10;
    opacity: 0;
    border: solid 2px var(--secondary);
    transition: all 0.4s;
    transform: scale(0.7);
    color: var(--menu-background-text);
  }

  /* NO PADDING ON THE PANEL: the scroll area fills it border to border, so its scrollbar runs down
     the panel's edge and the selection row's rule can cross the panel edge to edge. The inset lives
     on the two rows instead (`.tools-selection-row` in App.css, the grid below). The panel itself
     cannot clip - DecoratedCard's corner stars hang half outside it - so the scroll area rounds its
     own corners to the panel's inner radius, keeping the scrollbar inside the border. */
  .floating-tools-content {
    display: flex;
    flex-direction: column;
    flex: 1;
    gap: 0.3rem;
    overflow-y: auto;
    overflow-x: hidden;
    border-radius: calc(0.5rem - 2px);
  }

  /* The blur is the glass's, so off the default theme there is none (App.css's GLASS TOKENS).
     delayBackdrop (Utility.scss) runs without `forwards` and so ends on it. */
  :global(.tools-visible) {
    bottom: 1.4rem;
    transform: scale(1);
    opacity: 1;
    -webkit-backdrop-filter: var(--glass-filter, blur(3px));
    backdrop-filter: var(--glass-filter, blur(3px));
    animation: delayBackdrop calc(0.4s * 1.2);
  }

  /* PRO VIEW ONLY: there the canvas this panel floats over is the whole window rather than a card in
     the middle of the page, so the rows it covers are the ones being edited - the panel lets a little
     of them through instead of hiding them outright, and eases off the backdrop blur to match.
     A MODIFIER ON THE PANEL ITSELF and not `.composer-grid-pro .tools-visible`: ComposerTools is a
     SIBLING of `.composer-grid` (as `.song-info-pro` is), so no descendant selector can reach it -
     ComposerTools.svelte takes `proView` as a prop for exactly this. After `.tools-visible`, whose
     values it overrides at equal specificity. */
  :global(.tools-visible-pro) {
    opacity: 0.8;
    -webkit-backdrop-filter: var(--glass-filter, blur(2px));
    backdrop-filter: var(--glass-filter, blur(2px));
  }

  /* THE COMPOSER'S MOBILE BREAKPOINT, the same query App.css states it with - the panel's own half
     of that block. `.tools-button`'s padding override stays in App.css beside the base rule it
     belongs to (see the note on that rule there). */
  @media only screen and (max-width: 1000px) {
    /* 1rem taller than on desktop: on a landscape phone 52vh is the limit that binds, and it left
       the last row of tools cut in half. */
    :global(.floating-tools) {
      min-height: calc(min(52vh, 18rem) + 1rem);
      max-height: calc(min(52vh, 18rem) + 1rem);
    }

    :global(.tools-visible) {
      bottom: 0.2rem;
    }

    .floating-tools-content :global(.tools-icon) {
      font-size: 1.1rem;
    }

    .tools-buttons-grid {
      gap: 0.3rem;
      font-size: 0.8;
    }
  }

  /* Without motion (the OS's reduce-motion setting) the panel only fades: it neither grows nor
     rises. Opening, it is put in place at once and fades in there; closing, it fades out where it
     is, its blur with it, and only then leaves (`bottom` waits out the fade). A transition takes
     its timing from the state it goes to, so the wait is on the closed panel's rule alone. After
     the mobile block, whose `bottom` it moves the same way. */
  @media (prefers-reduced-motion: reduce) {
    :global(.floating-tools) {
      transform: scale(1);
      transition:
        opacity 0.4s,
        -webkit-backdrop-filter 0.4s,
        backdrop-filter 0.4s,
        bottom 0s 0.4s;
    }

    :global(.tools-visible) {
      transition: opacity 0.4s;
    }
  }
</style>
