/**
 * THE TOOLS' SELECTED RANGE GROWING TO TAKE IN `index` - Composer.svelte's selectColumn, while the
 * tools panel is open with nothing copied, on every column it selects: a playback tick, a drag, a
 * click. The range becomes every column from the lower of its first column and `index` to the
 * higher of its last column and `index`, which is what `Math.min(index, ...range)` and
 * `Math.max(index, ...range)` said before.
 *
 * THE RANGE IS ALWAYS EMPTY OR ONE ASCENDING RUN OF CONSECUTIVE COLUMNS: its every write in the page
 * is `[]`, `[song.selected]` or this function's answer, each of which is one. So its least and
 * greatest members are its first and last, read in constant time where the spreads walked the whole
 * range - on every advance, a cost that grew with the range while the song played with the tools
 * open (and a spread of a long enough range overflows the call stack).
 *
 * THE SAME ARRAY COMES BACK WHEN `index` IS ALREADY IN IT: the range is `$state.raw` and handed to
 * the canvas and the tools, so a fresh array with the same columns would make both re-read it to
 * show the same thing. Neither writes it, and every write in the page replaces it whole.
 */
export function extendColumnRange(range: number[], index: number): number[] {
  const first = range.length > 0 ? range[0] : index;
  const last = range.length > 0 ? range[range.length - 1] : index;
  const min = Math.min(index, first);
  const max = Math.max(index, last);
  if (range.length > 0 && min === first && max === last) return range;
  const columns = new Array<number>(max - min + 1);
  for (let i = 0; i < columns.length; i++) columns[i] = min + i;
  return columns;
}
