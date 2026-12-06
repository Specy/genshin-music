/**
 * Screens, surfaces, web vitals and timings: the events the telemetry module and the shared shell
 * emit by themselves, for every page alike. Each name's comment says when it fires and what its
 * detail and numbers hold.
 */
export const UI_EVENTS = [
  /** A screen is shown, after a navigation to another path; detail = the screen, value = 1 when it is shown again after the page was hidden. */
  'screen.view',
  /** A screen is left, by a navigation or by the page hiding; detail = the screen, value = ms it was visible, value2 = 1 when the page hid. */
  'screen.leave',
  /** A dialog, menu, dropdown, popover, panel or tool opens over a page; detail = the surface's name. */
  'surface.open',
  /** That surface closes; detail = how (back, button, escape, backdrop, replaced), value = ms it was open. */
  'surface.close',
  /** A tab inside a page or surface is chosen (library tabs, settings sections); detail = the tab's name. */
  'surface.tab',
  /** Largest Contentful Paint, once per visit; value = ms. */
  'perf.lcp',
  /** Interaction to Next Paint, once per visit as the page hides; value = ms. */
  'perf.inp',
  /** Cumulative Layout Shift, once per visit as the page hides; value = the score times 1000. */
  'perf.cls',
  /** From the page starting to load to the App being usable; value = ms. */
  'timing.app.ready',
  /** From the App starting to the audio context running; value = ms. */
  'timing.audio.ready',
  /** An instrument's samples are loaded; detail = the instrument, value = ms. */
  'timing.instrument.load',
  /** A song is opened and ready to play or edit; value = ms. */
  'timing.song.load',
  /** A MIDI file is read into a song by the importer; value = ms. */
  'timing.midi.import',
  /** An audio export is rendered; detail = the format, value = ms. */
  'timing.export.render',
  /** One sync round with the music service; value = ms. */
  'timing.sync.round',
  /** One page of the Song Library is read; value = ms. */
  'timing.library.page',
] as const;
