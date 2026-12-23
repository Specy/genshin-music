/**
 * The rules of the text people type for others to read, as the music App Service checks them: its
 * package's own (@specy/specy-client/music, text.ts), so that the App refuses first exactly what the
 * service would. The package gives each rule as a Zod schema (TypedText, OneLine, PlainText,
 * ShownLine, Description, OwnName) and the checks they are made of; the App asks a schema whether
 * it takes a text, and, when it does not, which of those checks refused it, for the person to be
 * told why in their language (TextFault).
 */
import {
  Description,
  handleReserved,
  OneLine,
  OwnName,
  PlainText,
  PUBLISHED_TITLE_MAX,
  PublishedTitle,
  readsAsAddress,
  readsAsOutside,
  refusedCharacter,
  reservedInHandle,
  reservedWordInName,
  ShownLine,
  TypedText,
} from '@specy/specy-client/music';

export {
  handleReserved,
  readsAsAddress,
  readsAsOutside,
  refusedCharacter,
  reservedInHandle,
  reservedWordInName,
};
export type { ReservedInHandle } from '@specy/specy-client/music';

/**
 * Why a schema of a typed text would refuse a text, the first reason in the order the schema reads
 * it: its length once trimmed (`empty`, `too-long`), then refusedCharacter (`character`),
 * readsAsAddress (`address`) and readsAsOutside (`outside`).
 */
export type TextFault = 'empty' | 'too-long' | 'character' | 'address' | 'outside';

function lengthFault(text: string, max: number): TextFault | null {
  if (text.length < 1) return 'empty';
  return text.length > max ? 'too-long' : null;
}

/** A typed text of one line, as it is, untrimmed (TypedText). */
export function typedTextFault(text: string, max: number): TextFault | null {
  if (TypedText(max).safeParse(text).success) return null;
  return lengthFault(text, max) ?? 'character';
}

/** A typed text of one line, trimmed (OneLine). */
export function oneLineFault(text: string, max: number): TextFault | null {
  if (OneLine(max).safeParse(text).success) return null;
  return lengthFault(text.trim(), max) ?? 'character';
}

/** Plain text that may hold line breaks, trimmed (PlainText). */
export function plainTextFault(text: string, max: number): TextFault | null {
  if (PlainText(max).safeParse(text).success) return null;
  return lengthFault(text.trim(), max) ?? 'character';
}

/** A line shown to others, holding no address (ShownLine). */
export function shownLineFault(text: string, max: number): TextFault | null {
  if (ShownLine(max).safeParse(text).success) return null;
  return oneLineFault(text, max) ?? 'address';
}

/** Why a Published Song's title alone is refused: it holds an @ (holdsHandleMark). */
export type TitleFault = 'handle-mark';

/**
 * A Published Song's title (PublishedTitle): a shown line that holds no @ (holdsHandleMark), which a
 * search reads as an author's handle.
 */
export function publishedTitleFault(text: string): TextFault | TitleFault | null {
  if (PublishedTitle.safeParse(text).success) return null;
  return shownLineFault(text, PUBLISHED_TITLE_MAX) ?? 'handle-mark';
}

/** A description, holding nothing from outside the App (Description). */
export function descriptionFault(text: string, max: number): TextFault | null {
  const length = lengthFault(text.trim(), max);
  if (length !== null) return length;
  if (Description(max).safeParse(text).success) return null;
  return plainTextFault(text, max) ?? 'outside';
}

/** Why a profile's own name alone is refused: it holds a reserved word (reservedWordInName). */
export type NameFault = 'claims';

/** A profile's own name, claiming no reserved word (OwnName). */
export function ownNameFault(name: string, max: number): TextFault | NameFault | null {
  if (OwnName(max).safeParse(name).success) return null;
  return shownLineFault(name, max) ?? 'claims';
}
