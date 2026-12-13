<script lang="ts">
  // THE TEMPO CHANGER COLUMN, in one component because it now has TWO PLACES to be rendered from
  // and one of them is not inside the keyboard (CONTEXT.md: Pro View, Compressed View):
  //  - Compressed View: ComposerKeyboard renders it, exactly where it always did - as the sibling
  //    that follows `.composer-keyboard-wrapper`, under the keyboard's right-hand end;
  //  - Pro View: Composer.svelte renders it in its own always-visible bottom slot, because there
  //    the keyboard is a bottom SHEET that spends most of its life translated off-screen, and the
  //    tempo changers must not go down with it (spec §8).
  // The markup is here rather than duplicated at those two sites, so the two placements cannot
  // drift into two different button rows.
  //
  // `.tempo-changers-wrapper` is `position: absolute` against the viewport in both cases (no
  // positioned ancestor on this route), so WHERE it lands is App.css's decision and not the parent
  // component's - what the parent decides is whether it exists and what it is a sibling of, which
  // is what stacking against the Pro View's backdrop depends on.
  import { game } from '$game';
  import { ThemeProvider } from '$core/theme/ThemeProvider.svelte';
  import { t } from '$i18n/binding.svelte';
  import type { NoteColumn } from '$core/Songs/SongClasses';

  //
  // SHOWN WHILE THE SONG PLAYS TOO (user revision 2026-12-05): they used to hide on play. Their
  // outline follows the playing column, so they now read out the tempo being played.
  let {
    currentColumn,
    handleTempoChanger,
    songLocked = false,
  }: {
    currentColumn: NoteColumn;
    handleTempoChanger: (tempoChanger: (typeof game.composer.tempoChangers)[number]) => void;
    songLocked?: boolean;
  } = $props();
  // THE ONE THING THE BUTTONS READ OFF THE COLUMN, as a derived of its own: `currentColumn` is the
  // selected column, a different object on every column advance, and a button style that read it
  // directly would rebuild every button's colours (theme lookups included) on each one to draw the
  // same outline. The derived hands on only a changer that changed.
  const currentChanger = $derived(currentColumn.tempoChanger);
</script>

<div class="tempo-changers-wrapper">
  <div class="bottom-right-text">
    {t('composer:tempo')}
  </div>
  {#each game.composer.tempoChangers as tempoChanger (tempoChanger.id)}
    <button
      disabled={songLocked}
      onclick={() => handleTempoChanger(tempoChanger)}
      style="{tempoChanger.changer === 1
        ? `background-color:${ThemeProvider.get('primary').toString()};color:${ThemeProvider.getText('primary').toString()}`
        : `background-color:#${tempoChanger.color.toString(16)}`};outline:{currentChanger ===
      tempoChanger.id
        ? `3px ${ThemeProvider.get('composer_accent').toString()} solid`
        : 'unset'};outline-offset:-3px"
    >
      {tempoChanger.text}
    </button>
  {/each}
</div>

<style>
  /* THE BUTTONS' OWN RULES, moved out of App.css. THE WRAPPER'S STAY THERE, deliberately:
     `.composer-grid-pro .tempo-changers-wrapper` re-positions this column for the Pro View from
     App.css, beating the base rule by one class. Scoping the base here would
     add exactly one class back to it (`.tempo-changers-wrapper.svelte-<hash>`), the two would tie,
     and a tie is settled by which stylesheet the browser saw last - so the Pro View could end up
     with an absolutely-positioned tempo column over its canvas. The Pro rules cannot follow either:
     test/composerCanvasCss.test.ts reads them out of App.css as text. The `max-width: 600px`
     `gap` override on the wrapper stays with its base for the same reason.

     Nothing below has a `.composer-grid-pro` counterpart, so the buttons and the caption travel
     cleanly. */
  .bottom-right-text {
    text-align: center;
    width: 100%;
    color: var(--tempo-panel-text);
    font-size: 0.8rem;
  }

  .tempo-changers-wrapper button {
    flex: 1;
    border-radius: 0.2rem;
    border: none;
    font-size: 1rem;
    color: white;
    padding: 0.4rem 0;
    margin: 0;
    filter: brightness(1.1);
    cursor: pointer;
  }

  /* was grouped with `.layer-button:hover` in App.css; that class carried no markup anywhere and
     went with the rest of the dead `.layer-button*` rules. */
  .tempo-changers-wrapper button:hover {
    filter: brightness(1.1);
  }

  /* `:focus-visible`, NOT `:focus`, and not a hover guard either: a tap focuses a `<button>` and
     nothing here blurs it again, so plain `:focus` left the tapped changer at 1.3 - brighter than
     any hover, and stuck until something else took focus. `:focus-visible` matches the keyboard
     route and not the pointer one, which is exactly the split wanted: nothing is lost by dropping
     it on tap, because WHICH changer is selected is said by the outline set inline in the markup
     above, off `currentColumn.tempoChanger`. This lift is the keyboard's own where-am-I, and with
     `outline: none` on `*` in App.css it is the only one these buttons have. */
  .tempo-changers-wrapper button:focus-visible {
    filter: brightness(1.3);
  }

  @media only screen and (max-width: 1000px) {
    .tempo-changers-wrapper button {
      font-size: 0.7rem;
      padding: 0.5rem;
    }
  }

  @media only screen and (max-width: 600px) {
    .tempo-changers-wrapper button {
      font-size: 0.6rem;
    }
  }
</style>
