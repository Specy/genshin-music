<script lang="ts">
  import { logger } from '$stores/LoggerStore.svelte';

  let {
    name,
    onChange,
    disabled,
    value,
    onLeave,
  }: {
    name: string;
    value: string;
    disabled: boolean;
    onChange: (value: string) => void;
    onLeave?: () => void;
  } = $props();

  let clicking = $state(false);

  // QUIRK: checks disabled && clicking BEFORE clearing clicking below, not after - clicking is a
  // live $state binding, so clearing first would make this check always read the just-cleared
  // false and the warning would never fire. This order is required, not incidental.
  function handlePointerUp() {
    if (disabled && clicking) logger.warn('Create a new theme first');
    clicking = false;
  }
</script>

<div class="theme-row">
  <div>
    {name}
  </div>
  <input
    class="theme-input"
    placeholder="Write here"
    {disabled}
    {value}
    onpointerdown={() => (clicking = true)}
    onpointerup={handlePointerUp}
    onpointerleave={() => (clicking = false)}
    onblur={() => onLeave?.()}
    oninput={(e) => onChange(e.currentTarget.value)}
  />
</div>

<style>
  /* A tile of the editor's grid, as the colour tiles beside it are, with the label OVER the field:
     side by side, "Composer Background image (URL)" left a field a dozen characters wide. */
  .theme-row {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    min-width: 0;
    font-size: 1rem;
    border-radius: var(--control-radius);
    padding: 0.6rem 0.75rem 0.75rem;
    background-color: var(--inner-tile);
    color: var(--primary-text);
  }

  .theme-input {
    background-color: var(--primary);
    color: var(--primary-text);
    /* the App's text field (App.css's tokens): the buttons' bevel */
    border-radius: var(--control-radius-small);
    box-shadow: var(--bevel);
    padding: 0.5rem 0.75rem;
    border: none;
    cursor: text;
    box-sizing: border-box;
    width: 100%;
    min-width: 0;
  }

  .theme-input:disabled {
    filter: brightness(0.8);
    cursor: not-allowed;
  }

  .theme-input::placeholder {
    color: var(--primary-text);
  }

  /* PORTRAIT: a thumb-height field. */
  @media (orientation: portrait) {
    .theme-input {
      padding: 0.7rem 0.75rem;
    }
  }
</style>
