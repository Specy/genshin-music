<script module lang="ts">
  import type { LayerStatus } from '$core/Songs/Layer';

  /**
   * WHAT EVERY KEY READS UNSELECTED THROUGH while the lowered sheet is cleared (spec §4): ONE Map
   * for the life of the module, so `get(i) ?? 0` answers 0 on every key AND the derived below keeps
   * its value's identity across a column advance - which is what stops any key's `layer` prop from
   * changing and the keyboard from repainting. A fresh empty Map would show the same thing and
   * repaint every key to do it.
   *
   * NOT `null`, which is the derived's error branch and prints "Err" over the keyboard. A plain Map
   * and not a SvelteMap: it is never written and nothing may observe it change.
   */
  const NO_LAYER_STATUSES = new Map<number, LayerStatus>();

  /** Whether two status tables give every key the same status (a missing key reads 0 either way). */
  function sameStatuses(
    next: ReadonlyMap<number, LayerStatus>,
    previous: ReadonlyMap<number, LayerStatus>
  ): boolean {
    if (next.size !== previous.size) return false;
    for (const [button, status] of next) if (previous.get(button) !== status) return false;
    return true;
  }
</script>

<script lang="ts">
  import { game } from '$game';
  import { noteLabel } from '$cmp/NoteLabel.svelte';
  import type { NoteNameType, Pitch } from '$lib/games/types';
  import {
    computeButtonLayerStatuses,
    computeButtonLayerStatusesByGridRow,
  } from '$core/Songs/noteIds';
  import type { InstrumentData, NoteColumn } from '$core/Songs/SongClasses';
  import type { ComposerSettingsDataType } from '$core/BaseSettings';
  import type { Instrument, ObservableNote } from '$lib/audio/Instrument.svelte';
  import { t } from '$i18n/binding.svelte';
  import ShapeKeyboard from '$lib/games/shapes/ShapeKeyboard.svelte';
  import ComposerNote from './ComposerNote.svelte';
  import ComposerTempoChangers from './ComposerTempoChangers.svelte';

  let {
    data,
    functions,
  }: {
    data: {
      keyboard: Instrument;
      instruments: InstrumentData[];
      currentLayer: number;
      currentColumn: NoteColumn;
      pitch: Pitch;
      /**
       * The SONG's Basepoint, unresolved: what other tracks' effective Basepoints derive from
       * when the compressed view places their marks by Song-Grid row (`pitch` above is already
       * the displayed track's own resolution and cannot answer for the rest of the roster).
       */
      songPitch: Pitch;
      settings: ComposerSettingsDataType;
      isPlaying: boolean;
      noteNameType: NoteNameType;
      heldButtons: ReadonlySet<number>;
      /**
       * CONTEXT.md: Pro View. The keyboard's own markup does not change with it - it is the same
       * surface, flashing the same active notes, and it stays MOUNTED while lowered so it keeps
       * doing so WHILE THE SONG IS STOPPED, which is what makes browsing and editing with the sheet
       * down work. Under a lowered PLAYBACK it shows nothing instead: `noteStatesCleared` below is
       * that rule, and this flag is not it. What this one decides here is only whether the tempo
       * changers ride along: see the `{#if}` at the bottom of this file.
       */
      proView: boolean;
      /**
       * THE LOWERED SHEET'S PLAYBACK CLEAR (spec §4), decided in one place by Composer.svelte
       * (`proView && !keyboardSheetRaised && isPlaying` - see it there for the exclusions). While
       * it holds, every key here reads unselected and un-held, and stays so without this component
       * reading the column at all.
       */
      noteStatesCleared: boolean;
      /** The MIDI import session is read-only; note keys still audition. */
      songLocked?: boolean;
    };
    functions: {
      handleClick: (note: ObservableNote, pointerId: number) => void;
      handleNoteRelease: (note: ObservableNote, pointerId: number) => void;
      handleNoteLongPress: (note: ObservableNote, anchor: HTMLElement) => void;
      handleNoteDrag: (note: ObservableNote, deltaX: number) => void;
      /**
       * A key publishing its own element as it mounts (null as it goes). It is not a gesture at
       * all: it is what lets a hold started on the PHYSICAL keyboard - which has no element of its
       * own - anchor the duration popover to the key on screen that wears the same letter (see
       * Composer.svelte's physicalKeyAnchor).
       */
      registerNoteElement: (note: ObservableNote, element: HTMLElement | null) => void;
      selectColumnFromDirection: (direction: number) => void;
      handleTempoChanger: (tempoChanger: (typeof game.composer.tempoChangers)[number]) => void;
    };
  } = $props();

  // EVERY FIELD OF `data` IS READ THROUGH A DERIVED OF ITS OWN. `data` is an object literal in
  // Composer.svelte, so it is a new object on every column advance - the column changes and the
  // rest is copied across - and anything that read `data.x` directly would re-run with it: each
  // key's label (getNoteText, a keybind lookup), its held mark and its locked flag, and the
  // keyboard's own notes and shape, tens of times a second while the song plays. A derived of one
  // field re-runs too, but it hands on only a value that CHANGED, so what reads it stays put while
  // the field does. The values are the very ones `data` carries; only who re-runs differs.
  const keyboard = $derived(data.keyboard);
  const instruments = $derived(data.instruments);
  const currentLayer = $derived(data.currentLayer);
  const currentColumn = $derived(data.currentColumn);
  const pitch = $derived(data.pitch);
  const songPitch = $derived(data.songPitch);
  const settings = $derived(data.settings);
  const isPlaying = $derived(data.isPlaying);
  const noteNameType = $derived(data.noteNameType);
  const heldButtons = $derived(data.heldButtons);
  const proView = $derived(data.proView);
  const noteStatesCleared = $derived(data.noteStatesCleared);
  const songLocked = $derived(data.songLocked);

  /**
   * The previous answer of `layerStatuses`, handed back while a column shows the same statuses as
   * the one before (see the derived). Not `$state`: only the derived reads and writes it.
   */
  let lastLayerStatuses: Map<number, LayerStatus> = NO_LAYER_STATUSES;

  // Keyed by the Buttons of the keyboard actually on screen (`keyboard`), which is the
  // number the `button` snippet below hands back — never the note's own track button, which
  // for a sub-grid instrument is a different coordinate space and lit the wrong key.
  //
  // `pitch` is the DISPLAYED track's effective Basepoint (Composer.svelte resolves the
  // override there), which is the Basepoint every note's number has to be read at to answer
  // "which of THIS keyboard's keys sounds it" (ADR-0007).
  //
  // THE KEYBOARD MIRRORS ITS CANVAS (the register-shifted instruments made the two answers
  // differ): under the compressed canvas, another track's mark sits on the key sharing the
  // Song-Grid row the canvas draws that note on — sky's Guitar playing its bottom C marks
  // this Contrabass keyboard's FIRST key, exactly where the canvas shows the note — while
  // under the Pro View's absolute rows the aligned answer is the key that SOUNDS the number.
  // Both variants keep the current layer's own marks press-toggle-keyed; see their docs.
  //
  // THE SAME MAP COMES BACK WHILE THE STATUSES STAY THE SAME - an empty column after an empty
  // column, a chord repeated - so that no key re-asks for its status to show what it already shows.
  // A column with none is NO_LAYER_STATUSES, like the clear below.
  const layerStatuses = $derived.by(() => {
    //BEFORE the column is read, and reading nothing but the gate. The column changes on every
    //advance, so this derived does re-enter under the clear - what it must not do is hand back a
    //fresh Map, or every key repaints to show the same nothing (see NO_LAYER_STATUSES).
    if (noteStatesCleared) return NO_LAYER_STATUSES;
    try {
      const statuses = proView
        ? computeButtonLayerStatuses(
            currentColumn.notes,
            currentLayer,
            instruments,
            keyboard.name,
            pitch
          )
        : computeButtonLayerStatusesByGridRow(
            currentColumn.notes,
            currentLayer,
            instruments,
            keyboard.name,
            pitch,
            songPitch
          );
      lastLayerStatuses = sameStatuses(statuses, lastLayerStatuses)
        ? lastLayerStatuses
        : statuses.size === 0
          ? NO_LAYER_STATUSES
          : statuses;
      return lastLayerStatuses;
    } catch {
      return null;
    }
  });
</script>

{#snippet chevronLeftIcon()}
  <svg
    stroke="currentColor"
    fill="currentColor"
    stroke-width="0"
    viewBox="0 0 320 512"
    height="1em"
    width="1em"
    xmlns="http://www.w3.org/2000/svg"
    ><path
      d="M34.52 239.03L228.87 44.69c9.37-9.37 24.57-9.37 33.94 0l22.67 22.67c9.36 9.36 9.37 24.52.04 33.9L131.49 256l154.02 154.75c9.34 9.38 9.32 24.54-.04 33.9l-22.67 22.67c-9.37 9.37-24.57 9.37-33.94 0L34.52 272.97c-9.37-9.37-9.37-24.57 0-33.94z"
    /></svg
  >
{/snippet}

{#snippet chevronRightIcon()}
  <svg
    stroke="currentColor"
    fill="currentColor"
    stroke-width="0"
    viewBox="0 0 320 512"
    height="1em"
    width="1em"
    xmlns="http://www.w3.org/2000/svg"
    ><path
      d="M285.476 272.971L91.132 467.314c-9.373 9.373-24.569 9.373-33.941 0l-22.667-22.667c-9.357-9.357-9.375-24.522-.04-33.901L188.505 256 34.484 101.255c-9.335-9.379-9.317-24.544.04-33.901l22.667-22.667c9.373-9.373 24.569-9.373 33.941 0L285.475 239.03c9.373 9.372 9.373 24.568.001 33.941z"
    /></svg
  >
{/snippet}

{#if keyboard === undefined}
  <div class="composer-keyboard-wrapper" style="margin-bottom:4rem">
    <h1>{t('composer:error_with_this_layer')}</h1>
  </div>
{:else}
  <div class="composer-keyboard-wrapper">
    {#if settings.useKeyboardSideButtons.value}
      <button
        onpointerdown={() => functions.selectColumnFromDirection(-1)}
        class={[
          'keyboard-column-selection-buttons',
          !isPlaying && 'keyboard-column-selection-buttons-visible',
        ]}
        style="padding-right:0.5rem;justify-content:flex-end;visibility:{isPlaying
          ? 'hidden'
          : 'visible'}"
      >
        {@render chevronLeftIcon()}
      </button>
    {/if}
    {#if keyboard.notes.length === 0}
      <div class="keyboard">
        <div class="loading">Loading...</div>
      </div>
    {:else}
      <ShapeKeyboard
        shape={keyboard.shape}
        notes={keyboard.notes}
        class={noteNameType === '1 2 3' ? 'keyboard jianpu-mode' : 'keyboard'}
      >
        <!-- Payload (ADR-0005 §3): the note itself, plus its BUTTON — never a bare slot the
             surface would have to resolve back into a note. The note goes straight to
             ComposerNote and back out through the handlers; the Button only addresses this
             surface's two per-button side tables (see Composer.svelte's `heldButtons`). -->
        {#snippet button(note, i)}
          {#if layerStatuses === null}
            Err
          {:else}
            <ComposerNote
              layer={layerStatuses.get(i) ?? 0}
              data={note}
              noteText={noteLabel(keyboard.getNoteText(i, noteNameType, pitch), noteNameType)}
              instrument={keyboard.name}
              noteImage={note.icon}
              clickAction={functions.handleClick}
              releaseAction={functions.handleNoteRelease}
              longPressAction={functions.handleNoteLongPress}
              dragAction={functions.handleNoteDrag}
              registerElement={functions.registerNoteElement}
              held={heldButtons.has(i)}
              locked={songLocked}
            />
          {/if}
        {/snippet}
      </ShapeKeyboard>
    {/if}
    {#if settings.useKeyboardSideButtons.value}
      <button
        onpointerdown={() => functions.selectColumnFromDirection(1)}
        class={[
          'keyboard-column-selection-buttons',
          !isPlaying && 'keyboard-column-selection-buttons-visible',
        ]}
        style="padding-left:0.5rem;justify-content:flex-start;visibility:{isPlaying
          ? 'hidden'
          : 'visible'}"
      >
        {@render chevronRightIcon()}
      </button>
    {/if}
  </div>
  <!-- COMPRESSED VIEW ONLY, and the condition is where it is rendered FROM rather than a style:
       in the Pro View this keyboard is a bottom sheet that spends most of its life translated
       off-screen, so Composer.svelte renders the same component in its own always-visible slot
       instead (spec §8). Both placements are ComposerTempoChangers - see that file. -->
  {#if !proView}
    <ComposerTempoChangers
      {currentColumn}
      handleTempoChanger={functions.handleTempoChanger}
      {songLocked}
    />
  {/if}
{/if}

<style>
  .keyboard-column-selection-buttons {
    display: flex;
    background: transparent;
    border: none;
    align-items: center;
    justify-content: center;
    font-size: 2rem;
    color: var(--icon-color);
    filter: drop-shadow(0px 0px 6px rgb(0 0 0 / 0.4));
    border-radius: 0.4rem;
    cursor: pointer;
    width: 4rem;
  }
</style>
