/**
 * Screens, surfaces, web vitals and timings: the events the telemetry module and the shared shell
 * emit by themselves, for every page alike. Each name's comment says when it fires and what its
 * detail and numbers hold.
 *
 * Surfaces (../surfaces.ts) are named by the code that draws them, `<screen-or-area>.<thing>`
 * (`composer.layer-settings`, `player.song-menu`, `library.filters`), through closesOnBack. How one
 * closed is `surface.close`'s value2 (CLOSE_CODES there; a number is never reused):
 *   1 back      Back took it off (the button, a phone's back gesture)
 *   2 button    the App's own close: its close button, a choice in it, "Done", the code
 *   3 escape    the Escape key
 *   4 backdrop  a press beside it
 *   5 replaced  something else opened as it closed, by the same press
 *   6 page      it closed with its page, as another page was gone to
 */
export const UI_EVENTS = [
  /** A screen is shown, after a navigation to another path; detail = the screen, value = 1 when it is shown again after the page was hidden. */
  'screen.view',
  /** A screen is left, by a navigation or by the page hiding; detail = the screen, value = ms it was visible, value2 = 1 when the page hid. */
  'screen.leave',
  /** A dialog, menu, dropdown, popover, panel or tool opens over a page, with a history entry or not; detail = the surface's name. */
  'surface.open',
  /** That surface closes; detail = the surface's name, value = ms it was open, value2 = how it closed (the codes above). */
  'surface.close',
  /** A tab is chosen: a page menu's panel as it opens on it or switches to it, the Song Library's "See all" lists, an author's order, the theme preview; detail = `<surface-or-area>.<tab>` (`player.menu.songs`, `library.all-best`). */
  'surface.tab',
  /** Largest Contentful Paint, once per visit as the page first hides; value = ms. */
  'perf.lcp',
  /** Interaction to Next Paint, once per visit as the page hides; value = ms. */
  'perf.inp',
  /** Cumulative Layout Shift, once per visit as the page hides; value = the score times 1000, rounded (0.1 is 100). */
  'perf.cls',
  /** From the page starting to load to the root layout mounted (every component under it mounted); value = ms. */
  'timing.app.ready',
  /** From the page starting to load to the audio context first running, usually at the person's first press; value = ms. */
  'timing.audio.ready',
  /** An instrument's samples are fetched and decoded for live playing (not from the pool, not offline); detail = the instrument's name lower-cased (`vintage-lyre`), value = ms. */
  'timing.instrument.load',
  /** A song is given to the Player or the Composer until its instruments are loaded (a question's wait not counted, previews not timed); detail = player or composer, value = ms. */
  'timing.song.load',
  /** A file picked in the Composer's importer until its song is in the preview; detail = midi, audio or video, value = ms. */
  'timing.midi.import',
  /** An audio export from its render's start to the file handed over (not when cancelled); detail = wav or mp3, value = ms. */
  'timing.export.render',
  /** One sync round with the music service that ended well; value = ms. */
  'timing.sync.round',
  /** One page of the Song Library (or an author's songs) read well; value = ms. */
  'timing.library.page',
] as const;
