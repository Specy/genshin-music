<script lang="ts">
  let {
    checked,
    onchange,
    styleOuter = '',
  }: {
    checked: boolean;
    onchange: (change: boolean) => void;
    styleOuter?: string;
  } = $props();
</script>

<button
  class={['switch-wrapper', checked && 'switch-wrapper-on']}
  onclick={() => onchange(!checked)}
  style={styleOuter}
  aria-label={checked ? 'Switch to off' : 'Switch to on'}
>
  <div class="switch-inner"></div>
</button>

<style>
  /* A 2.5rem x 1.375rem pill with a 1rem knob, 0.1875rem in from every edge. Off, the track is the
     primary surface's colour washed toward its own text (a grey on the default theme) with the knob
     on the left; on, the track takes the accent and the knob rides to the right. The track is sunk
     into the surface it sits on (a shadow along its top edge), the knob raised out of it. */
  .switch-wrapper {
    --switch-knob: 1rem;
    --switch-inset: 0.1875rem;
    flex-shrink: 0;
    box-sizing: border-box;
    width: 2.5rem;
    height: 1.375rem;
    padding: var(--switch-inset);
    border: 0;
    border-radius: 10rem;
    background-color: color-mix(in srgb, var(--primary) 70%, var(--primary-text));
    box-shadow: var(--bevel-sunken);
    cursor: pointer;
    transition: background-color 0.2s;
  }

  .switch-wrapper-on {
    background-color: var(--accent);
  }

  .switch-inner {
    width: var(--switch-knob);
    height: var(--switch-knob);
    border-radius: 50%;
    background-color: color-mix(in srgb, var(--primary-text) 45%, white);
    box-shadow: 0 1px 2px rgb(0 0 0 / 0.35);
    transition: transform 0.2s cubic-bezier(0, 0, 0.14, 0.88);
  }

  /* Without color-mix (Safari before 16.2) the track and the knob would be drawn with no fill: the
     track takes the primary a layer towards its text, the knob white. */
  @supports not (color: color-mix(in srgb, red, red)) {
    .switch-wrapper:not(.switch-wrapper-on) {
      background-color: var(--primary-layer-20);
    }

    .switch-inner {
      background-color: white;
    }
  }

  .switch-wrapper-on .switch-inner {
    transform: translateX(calc(2.5rem - 2 * var(--switch-inset) - var(--switch-knob)));
  }

  .switch-wrapper:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  @media (prefers-reduced-motion: reduce) {
    .switch-inner {
      transition: none;
    }
  }
</style>
