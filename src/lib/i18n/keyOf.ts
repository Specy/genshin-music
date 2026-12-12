/**
 * The i18n key a text shown to the person was rendered from, read back from the loaded strings: what
 * the App's error log keeps of an error toast or a song sync could not save, in place of the text
 * itself (specy-services' error reports plan, piece 10). The key says what failed in any language,
 * and the text carries the song's, folder's or file's name the key was filled with, which the
 * cleaning rules of Recent Errors would otherwise have to find.
 */
import { i18n } from '$i18n/i18n';

/** What a text with no key the App knows is kept as: nothing of the text itself. */
export const NO_KEY = '[text]';

/** The fewest characters of its own a string with `{{…}}` must have to be matched by its shape. */
const PATTERN_LITERAL_MIN = 4;

interface Shape {
  readonly key: string;
  readonly pattern: RegExp;
  /** The characters of its own, outside the `{{…}}`: the longer, the surer the match. */
  readonly literal: number;
}

interface Index {
  readonly exact: Map<string, string>;
  /** Longest literal first, so that the most specific shape wins. */
  readonly shapes: readonly Shape[];
}

const indexes = new Map<string, Index>();
let heard = false;

function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** A counted string's forms (`name+one`, `name+other`) are one key, `name`. */
function keyName(path: readonly string[]): string {
  return path.map((part) => part.replace(/\+[a-z]+$/, '')).join('.');
}

function indexOf(language: string): Index | null {
  const known = indexes.get(language);
  if (known !== undefined) return known;
  const data: unknown = i18n.getDataByLanguage(language);
  if (typeof data !== 'object' || data === null) return null;
  const exact = new Map<string, string>();
  const shapes: Shape[] = [];
  const walk = (value: unknown, namespace: string, path: string[]) => {
    if (typeof value === 'string') {
      const key = `${namespace}:${keyName(path)}`;
      if (!value.includes('{{')) {
        if (!exact.has(value)) exact.set(value, key);
        return;
      }
      const parts = value.split(/\{\{[^}]*\}\}/);
      const literal = parts.join('').length;
      if (literal < PATTERN_LITERAL_MIN) return;
      shapes.push({
        key,
        pattern: new RegExp(`^${parts.map(escaped).join('[\\s\\S]*?')}$`),
        literal,
      });
      return;
    }
    if (typeof value !== 'object' || value === null) return;
    for (const [name, inner] of Object.entries(value)) walk(inner, namespace, [...path, name]);
  };
  for (const [namespace, strings] of Object.entries(data)) walk(strings, namespace, []);
  shapes.sort((a, b) => b.literal - a.literal);
  const index = { exact, shapes };
  indexes.set(language, index);
  return index;
}

function forgetOnChange(): void {
  if (heard) return;
  heard = true;
  // A language's strings are added after it is chosen (setI18nLanguage): its index is made again.
  i18n.store.on('added', (language: string) => indexes.delete(language));
}

function lookUp(text: string): string | null {
  forgetOnChange();
  const languages = [...new Set([i18n.language, 'en'].filter((one) => typeof one === 'string'))];
  for (const language of languages) {
    const index = indexOf(language);
    if (index === null) continue;
    const exact = index.exact.get(text);
    if (exact !== undefined) return exact;
    const shape = index.shapes.find((one) => one.pattern.test(text));
    if (shape !== undefined) return shape.key;
  }
  return null;
}

/**
 * The key `text` was rendered from (`toast:song_not_imported`), in the language shown or English;
 * a text the App built of a key and more (`<text> | <error>`, or lines) by its first part; null
 * when no key renders to it.
 */
export function keyOf(text: string): string | null {
  try {
    const whole = lookUp(text);
    if (whole !== null) return whole;
    const first = text.split(/\n| \| /)[0];
    return first !== text ? lookUp(first) : null;
  } catch {
    return null;
  }
}

/**
 * What the error log keeps of a toast or a line shown to the person: the key of its heading and the
 * key of its text after it, each NO_KEY where none is known. Never the text.
 */
export function keysOf(heading: string, text?: string): string {
  const head = keyOf(heading) ?? NO_KEY;
  return text === undefined ? head : `${head}: ${keyOf(text) ?? NO_KEY}`;
}
