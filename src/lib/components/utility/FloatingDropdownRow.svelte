<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { ClassValue } from 'svelte/elements';
  import AppButton from '../inputs/AppButton.svelte';

  // A row that does something when pressed is a button, named by the words it shows. A row with no
  // `onclick`, such as one holding an icon and a list, is no control: a plain wrapper drawn as the
  // others, and the control inside carries its own name.
  let {
    children,
    onclick,
    style = '',
    disabled = false,
    class: cls,
  }: {
    children: Snippet;
    onclick?: () => void;
    style?: string;
    disabled?: boolean;
    class?: ClassValue;
  } = $props();
</script>

{#if onclick}
  <!-- flat: a menu's rows are not buttons standing on a surface but lines of the menu, so they
       never carry the bevel (App.css's `.app-button-flat`), in whatever menu they are used -->
  <AppButton
    variant="flat"
    class={['row', 'row-centered', cls]}
    style="padding:0.4rem;min-width:unset;{style}"
    {onclick}
    {disabled}
  >
    {@render children()}
  </AppButton>
{:else}
  <div
    class={['app-button', 'app-button-flat', 'dropdown-control-row', 'row', 'row-centered', cls]}
    style="padding:0.4rem;min-width:unset;{style}"
  >
    {@render children()}
  </div>
{/if}

<style>
  /* The embedded select opens against this row, so the anchor must stay full-size while pressed. */
  .app-button.dropdown-control-row:active {
    transform: none;
  }
</style>
