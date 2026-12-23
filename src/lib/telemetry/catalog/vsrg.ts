/**
 * The VSRG Composer and the VSRG Player. Each name's comment says when it fires and what its detail
 * and numbers hold.
 *
 * A chart's Rating is rateChart's 1-10, to a tenth (src/lib/core/Songs/vsrgRating.ts). Accuracy is
 * vsrgAccuracy's ratio as a percentage to a tenth (src/lib/stores/vsrgGrade.ts). Grade words:
 * s-plus, s, a, b, c, d, e, f.
 */
export const VSRG_EVENTS = [
  /** A run of a chart starts in the VSRG Player; detail = menu (picked from its songs) or retry, value = the chart's Rating, value2 = its lanes (4 or 6). */
  'vsrg.play.started',
  /** A run reaches its end and the score is shown; detail = the grade word, value = accuracy, value2 = the highest combo, value3 = the chart's Rating. */
  'vsrg.play.finished',
  /** A run is left before its end; detail = stop, retry, replaced (another chart picked) or page (the page left or closed), value = percent of the chart played, value2 = accuracy so far, value3 = the chart's Rating. */
  'vsrg.play.quit',
  /** The generation dialog makes a chart and opens it; detail = the Chart Level (easy, normal, hard), value = the chart's Rating, value2 = its lanes, value3 = 1 for a re-roll of the chart it made before, 0 for a first one. */
  'vsrg.chart.generated',
  /** A chart is saved in the VSRG Composer (its button, or asked or autosaved before another opens or the page is left); detail = new (its first save) or update, value = hit objects in it, value2 = its tracks. */
  'vsrg.composer.saved',
  /** A new chart is made from the VSRG Composer's menu. */
  'vsrg.composer.created',
  /** A chart is opened from the VSRG Composer's songs (not the one the generator opens). */
  'vsrg.composer.opened',
  /** A background song is chosen in the VSRG Composer's menu; detail = recorded or composed, or none when it is taken off. */
  'vsrg.background.chosen',
  /** A track is added in the VSRG Composer; value = its tracks after. */
  'vsrg.track.added',
  /** A track is deleted in the VSRG Composer, once confirmed; value = its tracks after. */
  'vsrg.track.deleted',
] as const;
