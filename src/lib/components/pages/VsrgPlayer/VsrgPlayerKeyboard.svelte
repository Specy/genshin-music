<script module lang="ts">
  export type VsrgKeyboardLayout = 'line' | 'circles';
</script>

<script lang="ts">
  import { onMount } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { KeyboardProvider } from '$lib/providers/KeyboardProvider';
  import { vsrgPlayerStore, type KeyboardKey } from '$stores/VsrgPlayerStore.svelte';
  import { suppressNativeTouch } from '$cmp/suppressNativeTouch';

  interface VsrgPlayerKeyboardProps {
    hitObjectSize: number;
    keyboardLayout: VsrgKeyboardLayout;
    offset: number;
    verticalOffset: number;
    horizontalOffset: number;
  }

  let {
    hitObjectSize,
    offset,
    keyboardLayout,
    verticalOffset,
    horizontalOffset,
  }: VsrgPlayerKeyboardProps = $props();

  // `vsrgPlayerStore.keyboard` is `$state.raw` (see the field's comment: the player's renderer
  // indexes it per hit object per frame), and it is a LAYOUT: setLayout assigns it, a press does
  // not. This derived and the `{@const}` in the snippets below read the keys and their letters
  // through it; whether a key is down is written by pressLook below.
  const layout = $derived(vsrgPlayerStore.keyboard);
  const perSide = $derived(Math.ceil(layout.length / 2));
  const left = $derived(layout.slice(0, perSide));
  // QUIRK: relies on layout.length always being even (VSRG only supports 4/6-key layouts) - this
  // simplified slice(perSide) would silently split off-by-one if an odd key count is ever
  // introduced.
  const right = $derived(layout.slice(perSide));

  // THE LETTERS ARE KEYBOARD HINTS: A, S, J and K say which key plays a lane, and mean nothing to a
  // thumb. Shown where a keyboard is likely (a mouse or trackpad pointer) and as soon as a lane's key
  // is pressed on one; hidden as soon as a lane is touched. A tablet with a keyboard gets them back
  // with its first key press.
  let showLetters = $state(false);

  // THE PRESSED LOOK IS WRITTEN, NOT RENDERED. A press writes its key in place and publishes
  // nothing reactive (see the store's `keyboard`), so that the 10 to 20 presses a second of a dense
  // run schedule no Svelte work; the store hands the key to this component's keyboard listener,
  // which sets or clears the class on every element of that key that shows it, at once. Each such
  // element registers here through pressLook as it is attached, and is set from its key as it is
  // attached again on a new layout, whose keys are all up. The markup still names the class from
  // the key (`data?.isPressed && ...`): Svelte writes it as an element is made or a layout comes,
  // from the same key, and it is how the stylesheet's pressed rules are known to be used.
  const looks: { element: HTMLElement; className: string }[][] = [];

  function pressLook(index: number, className: string): Attachment<HTMLElement> {
    return (element) => {
      element.classList.toggle(className, vsrgPlayerStore.keyboard[index]?.isPressed ?? false);
      const look = { element, className };
      const list = (looks[index] ??= []);
      list.push(look);
      return () => {
        const at = list.indexOf(look);
        if (at !== -1) list.splice(at, 1);
      };
    };
  }

  function showPress(key: KeyboardKey) {
    const list = looks[key.index];
    if (list === undefined) return;
    for (const look of list) look.element.classList.toggle(look.className, key.isPressed);
  }

  function press(event: PointerEvent, index: number) {
    if (event.pointerType === 'touch') showLetters = false;
    vsrgPlayerStore.pressKey(index);
  }

  // Registered ONCE here, not re-registered on layout change: the callbacks below read
  // vsrgPlayerStore.keyboard fresh from the store on every keypress rather than closing over a
  // captured layout array, so they can never go stale across a key-count change (4 vs 6 keys).
  onMount(() => {
    showLetters = window.matchMedia?.('(hover: hover) and (pointer: fine)').matches ?? false;
    KeyboardProvider.listen(
      ({ letter, event }) => {
        if (event.repeat) return;
        const index = vsrgPlayerStore.keyboard.findIndex((l) => l.key === letter);
        if (index < 0) return;
        showLetters = true;
        vsrgPlayerStore.pressKey(index);
      },
      { type: 'keydown', id: 'vsrg-player-keyboard' }
    );
    KeyboardProvider.listen(
      ({ letter, event }) => {
        if (event.repeat) return;
        const index = vsrgPlayerStore.keyboard.findIndex((l) => l.key === letter);
        //EDGE-TRIGGERED: only a key this surface saw pressed may be released. The renderer's
        //'up' branch scores a release against the earliest live hold object in that lane
        //without checking whether a press ever happened, so an unmatched key-up marks an
        //upcoming hold Missed. Reachable since KeyboardProvider started delivering key-up
        //while a text field has focus (needed so held notes elsewhere can be released):
        //typing in the song-rename box would otherwise score misses in the lane behind it.
        if (index >= 0 && vsrgPlayerStore.keyboard[index].isPressed) {
          vsrgPlayerStore.releaseKey(index);
        }
      },
      { type: 'keyup', id: 'vsrg-player-keyboard' }
    );
    vsrgPlayerStore.addKeyboardListener({ callback: showPress, id: 'vsrg-player-keyboard-look' });
    return () => {
      KeyboardProvider.unregisterById('vsrg-player-keyboard');
      vsrgPlayerStore.removeKeyboardListener({ id: 'vsrg-player-keyboard-look' });
    };
  });
</script>

<!-- pointercancel as well as up and leave: a touch the browser takes over (a system gesture) ends
     with that alone, and the key would stay down, holding every note of its lane. -->
{#snippet wingKey(index: number, size: number)}
  {@const data = vsrgPlayerStore.keyboard[index]}
  <button
    class="vsrg-player-key-hitbox-circle flex-centered"
    style="padding-bottom:{offset}px"
    {@attach suppressNativeTouch}
    onpointerdown={(event) => press(event, index)}
    onpointerup={() => vsrgPlayerStore.releaseKey(index)}
    onpointerleave={() => vsrgPlayerStore.releaseKey(index)}
    onpointercancel={() => vsrgPlayerStore.releaseKey(index)}
  >
    <div
      class={['vsrg-player-key-circle', data?.isPressed && 'vsrg-key-pressed']}
      style="width:{size}px;height:{size}px"
      {@attach pressLook(index, 'vsrg-key-pressed')}
    >
      {showLetters ? data?.key : ''}
    </div>
  </button>
{/snippet}

<!-- THE COLUMNS LAYOUT'S KEY IS ITS WHOLE LANE: a press anywhere in the column is that key (the
     user's call, 2026-12-08), as in the lane games where a thumb lands wherever the lane is. What
     is drawn of it sits at the foot: the key's letter over the lane's target ring (the renderer
     draws the ring, under the notes, so a note on time covers it; this button is above the canvas
     and only lays the letter on top), filled while the key is down, and the lane lit from below. -->
{#snippet laneKey(index: number, size: number)}
  {@const data = vsrgPlayerStore.keyboard[index]}
  <button
    class="vsrg-player-key-hitbox-circle vsrg-player-key-lane"
    style="padding-bottom:{offset}px"
    {@attach suppressNativeTouch}
    onpointerdown={(event) => press(event, index)}
    onpointerup={() => vsrgPlayerStore.releaseKey(index)}
    onpointerleave={() => vsrgPlayerStore.releaseKey(index)}
    onpointercancel={() => vsrgPlayerStore.releaseKey(index)}
  >
    <div
      class={['vsrg-lane-glow', data?.isPressed && 'vsrg-lane-glow-on']}
      {@attach pressLook(index, 'vsrg-lane-glow-on')}
    ></div>
    <div
      class={['vsrg-player-key-target', data?.isPressed && 'vsrg-key-pressed']}
      style="width:{size}px;height:{size}px"
      {@attach pressLook(index, 'vsrg-key-pressed')}
    >
      {showLetters ? data?.key : ''}
    </div>
  </button>
{/snippet}

{#snippet lineKey(index: number)}
  {@const data = vsrgPlayerStore.keyboard[index]}
  <!-- A plain colored strip, no text/icon/aria-label by design - not adding a label this
           control never had. -->
  <!-- svelte-ignore a11y_consider_explicit_label -->
  <button
    class="vsrg-player-key-hitbox-line"
    {@attach suppressNativeTouch}
    onpointerdown={(event) => press(event, index)}
    onpointerup={() => vsrgPlayerStore.releaseKey(index)}
    onpointerleave={() => vsrgPlayerStore.releaseKey(index)}
    onpointercancel={() => vsrgPlayerStore.releaseKey(index)}
  >
    <div
      class={['vsrg-lane-glow', data?.isPressed && 'vsrg-lane-glow-on']}
      {@attach pressLook(index, 'vsrg-lane-glow-on')}
    ></div>
    <div
      class={['vsrg-player-key-line', data?.isPressed && 'vsrg-key-pressed']}
      style="height:{offset}px"
      {@attach pressLook(index, 'vsrg-key-pressed')}
    ></div>
  </button>
{/snippet}

{#if keyboardLayout === 'line'}
  <div
    class="vsrg-player-keyboard-control-left"
    style="--vertical-offset:calc(-{perSide * 2}vw + {verticalOffset *
      0.1}rem);--horizontal-offset:{horizontalOffset * 0.1 + 1}rem"
  >
    {#each left as letter (`${letter.key}-${layout.length}`)}
      {@render wingKey(letter.index, hitObjectSize)}
    {/each}
  </div>
  <div
    class="vsrg-player-keyboard-control-right"
    style="--vertical-offset:calc(-{perSide * 2}vw + {verticalOffset *
      0.1}rem);--horizontal-offset:{horizontalOffset * 0.1 + 1}rem"
  >
    {#each right as letter (`${letter.key}-${layout.length}`)}
      {@render wingKey(letter.index, hitObjectSize)}
    {/each}
  </div>
{/if}
<div class="vsrg-player-keyboard-circles">
  {#each layout as letter (`${letter.key}-${layout.length}`)}
    {#if keyboardLayout === 'circles'}
      {@render laneKey(letter.index, hitObjectSize)}
    {:else}
      {@render lineKey(letter.index)}
    {/if}
  {/each}
</div>

<style>
  .vsrg-player-keyboard-circles {
    position: absolute;
    bottom: 0;
    display: flex;
    z-index: 2;
    width: 50vw;
    max-width: 35rem;
  }

  .vsrg-player-keyboard-control-left,
  .vsrg-player-keyboard-control-right {
    display: flex;
    flex-direction: column;
    position: absolute;
    bottom: var(--vertical-offset);
  }

  .vsrg-player-keyboard-control-left {
    left: var(--horizontal-offset);
    transform-origin: top left;
    transform: rotate(-35deg);
  }

  .vsrg-player-keyboard-control-right {
    flex-direction: column-reverse;
    right: var(--horizontal-offset);
    transform-origin: top right;
    transform: rotate(35deg);
  }

  .vsrg-player-keyboard-control-left .vsrg-player-key-circle,
  .vsrg-player-keyboard-control-right .vsrg-player-key-circle {
    width: 8vw !important;
    max-width: 5rem;
    height: 8vw !important;
    max-height: 5rem;
  }

  .vsrg-player-keyboard-control-left .vsrg-player-key-circle {
    transform: rotate(35deg);
  }

  .vsrg-player-keyboard-control-right .vsrg-player-key-circle {
    transform: rotate(-35deg);
  }

  /* A second, old .vsrg-player-keyboard-circles rule was empty (only a dead, commented-out
       declaration) - kept as a plain comment rather than an empty ruleset, since Svelte's compiler
       flags those. */

  .vsrg-player-key-hitbox-circle,
  .vsrg-player-key-hitbox-line {
    cursor: pointer;
    border: none;
    background: none;
    padding: 0;
    margin: 0;
    flex: 1;
  }

  .vsrg-player-key-hitbox-line {
    position: relative;
    height: 50vh;
    display: flex;
    align-items: flex-end;
  }

  /* the play column's full height (VsrgPlayerCanvas: 100vh, 100dvh upright), so the lane is a key
     from the ring at its foot to the top where the notes come in */
  .vsrg-player-key-lane {
    position: relative;
    height: 100vh;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    align-items: center;
  }

  /* No ring of its own: the renderer draws it under the notes. Filled while the key is down, with
     the fill clipped 5px in so it ends on the ring's line rather than past it (the ring is drawn at
     radius r - 5). Translucent so a note under it still shows. */
  .vsrg-player-key-target {
    position: relative;
    display: flex;
    justify-content: center;
    align-items: center;
    box-sizing: border-box;
    padding: 5px;
    background-clip: content-box;
    border-radius: 50%;
    font-size: 1.2rem;
    color: var(--background-text);
    opacity: 0.6;
    transition:
      background-color 0.12s,
      opacity 0.12s;
  }

  .vsrg-player-key-target.vsrg-key-pressed {
    background-color: color-mix(in srgb, var(--accent) 55%, transparent);
    color: var(--accent-text);
    opacity: 1;
    transition: none;
  }

  /* The lane lit from its foot while its key is down: on at once, out over a beat, the usual
     key-beam of the lane games. Under the letter (source order) and never a target of its own. */
  .vsrg-lane-glow {
    position: absolute;
    inset: 0;
    pointer-events: none;
    background: linear-gradient(
      to top,
      color-mix(in srgb, var(--accent) 32%, transparent),
      transparent 55%
    );
    opacity: 0;
    transition: opacity 0.15s;
  }

  .vsrg-lane-glow-on {
    opacity: 1;
    transition: none;
  }

  .vsrg-player-key-hitbox-line:nth-child(odd) {
    filter: brightness(0.8);
  }

  /* QUIRK: this rule is intentionally duplicated in VsrgKey.svelte's own style block too - each
       is a separately-scoped style block, so neither can reach the other's elements. It was once
       dropped from this file on the mistaken assumption that Svelte's scoped CSS could share a
       rule across files the way CSS Modules did; the result was a real, live regression (the
       default "line" keyboard layout's wing buttons lost every style below except the explicit
       !important overrides above, for every user - verified via getComputedStyle). Do not remove
       this rule as a "duplicate" without keeping VsrgKey.svelte's own copy in sync. */
  .vsrg-player-key-circle {
    display: flex;
    justify-content: center;
    align-items: center;
    font-size: 1.4rem;
    background-color: var(--background-layer-10);
    color: var(--background-text);
    width: 100%;
    height: 100%;
    border-radius: 50rem;
    margin: -0.15rem;
    border: solid 0.15rem var(--secondary);
  }

  .vsrg-player-key-line {
    width: 100%;
    height: 100%;
    background-color: var(--secondary);
  }

  .vsrg-key-pressed {
    background-color: var(--accent);
    color: var(--accent-text);
  }

  /* the play column's own width upright (VsrgPlayerCanvas), so each key stays under its column */
  @media screen and (orientation: portrait) {
    .vsrg-player-keyboard-circles {
      width: 100vw;
    }

    .vsrg-player-key-lane {
      height: 100dvh;
    }
  }
</style>
