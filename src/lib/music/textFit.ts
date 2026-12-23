/**
 * A text the App sends on its own made one the service takes, where the person is not there to
 * change it (a folder's or a song's name as sync sends it, a title suggested from a song's name, a
 * search, a report's note): the characters no typed text may hold taken out, under the rule of
 * ./text.ts, and a text too long cut by whole characters. What the person typed stays as it is.
 */
import { refusedCharacter } from './text';

const ZERO_WIDTH_JOINER = '\u{200D}';

/** The breaks and tabs no line may hold, which stood between words: each becomes a space. */
const BREAKS = /[\t\n\v\f\r\u{85}\u{2028}\u{2029}]/gu;

/**
 * `text` without the characters refusedCharacter refuses, a tab or a break between words made a
 * space; with `lineBreaks`, its line breaks stay. A zero-width joiner stays where it joins two
 * pictographs into one emoji, the one place a typed text keeps it.
 */
export function withoutRefusedCharacters(text: string, lineBreaks: boolean): string {
  const points = Array.from(
    text.replace(BREAKS, (found) => (lineBreaks && found === '\n' ? found : ' '))
  );
  const kept: string[] = [];
  for (const [at, point] of points.entries()) {
    if (point !== ZERO_WIDTH_JOINER) {
      if (!refusedCharacter(point, lineBreaks)) kept.push(point);
      continue;
    }
    // Judged with what comes before it as kept, a joiner before it read as none: two in a row join
    // nothing.
    if (kept.at(-1) === ZERO_WIDTH_JOINER) continue;
    const before = kept.slice(-2).filter((one) => one !== ZERO_WIDTH_JOINER);
    if (!refusedCharacter(before.join('') + point + (points[at + 1] ?? ''), lineBreaks))
      kept.push(point);
  }
  return kept.join('');
}

/** The characters of a text as a person sees them: graphemes, or code points where none are known. */
function charactersOf(text: string): string[] {
  if (typeof Intl.Segmenter !== 'function') return Array.from(text);
  return Array.from(
    new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text),
    ({ segment }) => segment
  );
}

/**
 * `text` at most `max` UTF-16 code units long, as the service counts a length: cut after the last
 * whole character that fits, never through one, so that half an emoji is never left.
 */
export function cutToLength(text: string, max: number): string {
  if (text.length <= max) return text;
  let cut = '';
  for (const character of charactersOf(text)) {
    if (cut.length + character.length > max) break;
    cut += character;
  }
  // Cut by code points where graphemes are not known, a joiner may end the text, joining nothing.
  while (cut.endsWith(ZERO_WIDTH_JOINER)) cut = cut.slice(0, -1);
  return cut;
}
