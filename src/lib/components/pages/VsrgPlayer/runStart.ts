/**
 * Where a VSRG Player run starts on its clock: a count-in, then the time a note takes to fall the
 * column, before the chart's 0. Its own module so that the page, which anchors the run's clock
 * there (ADR-0026), and the renderer, which draws from there, agree without the page importing
 * pixi.
 */

/** How long the count-in runs before the first note starts to fall, in ms. */
export const VSRG_COUNT_IN_MS = 1500;

/** The run's first millisecond, for notes that take `approachMs` to fall the column. */
export function vsrgRunStartMs(approachMs: number): number {
  return -VSRG_COUNT_IN_MS - approachMs;
}
