// A COPY of specy-services, packages/specy-client/src/music/text.ts at the server's commit 9beb217
// (2 December 2026), its lists from choices.ts mirrored in ./contract.ts: the package is not published
// yet. To be deleted when the real client goes in, and its text.ts imported in its place. One change:
// the App has no Zod, so each schema of a typed text (TypedText, OneLine, PlainText, ShownLine,
// Description, OwnName) is written as a function that answers why it would refuse a text, or null.
/**
 * The rules every text a person types passes, in one place: each of the Contract's schemas of a typed
 * text is built here (the review of 1 December 2026, fault 9), so that the App, which validates with
 * the same schemas, and the App Service refuse the same texts before anything else reads them. The
 * automatic check of text comes after these, on the server.
 *
 * - No text holds a control character, a character that changes the direction of text, or one that
 *   shows nothing (refusedCharacter). A text of one line holds no line break; plain text may.
 * - A profile's own name holds none of the words a handle may not take, however it is cased, spaced
 *   or written with characters that pass for others, of any script the Apps are written in
 *   (claimsReservedWord, on a skeleton made with Unicode's confusables data), except the words that
 *   a handle may not be only because they read as a part of the Apps or of an address (ROUTE_WORDS). The service
 *   applies the same rules to the display name an Account has at the Platform before it shows it.
 * - A title, an artist and a name hold no address (readsAsAddress, ShownLine): a narrower rule than a
 *   description's, since real titles are written with dots (the third review, fault 6).
 * - A description holds no markdown image or link, no tag, no link definition however it is split,
 *   and nothing that reads as an address under any top-level domain, with its dots written any common
 *   way (readsAsOutside): the Apps show its emphasis, headings, lists and quotes and nothing from
 *   outside (the second review of 1 December 2026, fault 7).
 * - A handle is not one of those words, and does not hold Specy's, the Apps' or the owner's names
 *   (handleReserved). Its characters are HANDLE_PATTERN's.
 *
 * The lists are in choices.ts, placeholders for the owner.
 */
import {
  JOINING_WORDS,
  OFFICE_WORDS,
  OFFICE_WORDS_THAT_ARE_NAMES,
  RESERVED_HANDLE_STARTS,
  RESERVED_HANDLES,
  RESERVED_NAMES,
} from './contract';

/**
 * The zero-width joiner between two pictographs, which joins emoji into one (a family, a flag): the
 * one invisible character a typed text keeps.
 */
const EMOJI_JOINER =
  /(?<=\p{Extended_Pictographic}(?:\u{FE0F}|\p{Emoji_Modifier})?)\u{200D}(?=\p{Extended_Pictographic})/gu;

/**
 * What no typed text holds:
 * - control characters (Unicode's Cc), tabs and line breaks among them;
 * - format characters (Cf): those that change the direction of text (U+202A to U+202E, U+2066 to
 *   U+2069, and the marks U+200E, U+200F and U+061C) and the invisible ones (the zero-width space,
 *   joiners and non-joiner, the word joiner, the soft hyphen, the byte order mark, the tag characters);
 * - the line and paragraph separators (Zl, Zp), private use (Co) and lone surrogates (Cs);
 * - letters that draw nothing: the Hangul fillers and the blank braille pattern.
 * None of the twelve languages of the Apps needs one of them in a title, a name or a description.
 */
const REFUSED_CHARACTER =
  /[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Zl}\p{Zp}\u{115F}\u{1160}\u{3164}\u{FFA0}\u{2800}]/u;

/** Whether a typed text holds a character no typed text may; `lineBreaks` lets plain text keep its line breaks. */
export function refusedCharacter(text: string, lineBreaks: boolean): boolean {
  const kept = text.replace(EMOJI_JOINER, '');
  return REFUSED_CHARACTER.test(lineBreaks ? kept.replaceAll('\n', '') : kept);
}

/**
 * Why a schema of a typed text below would refuse a text, the first reason in the order the schema
 * reads it: its length once trimmed (`empty`, `too-long`), then refusedCharacter (`character`),
 * readsAsAddress (`address`), readsAsOutside (`outside`) and claimsReservedWord (`claims`).
 */
export type TextFault = 'empty' | 'too-long' | 'character' | 'address' | 'outside' | 'claims';

function lengthFault(text: string, max: number): TextFault | null {
  if (text.length < 1) return 'empty';
  return text.length > max ? 'too-long' : null;
}

/** A typed text of one line, as it is typed (a folder's name): from one character to `max`. */
export function typedTextFault(text: string, max: number): TextFault | null {
  return lengthFault(text, max) ?? (refusedCharacter(text, false) ? 'character' : null);
}

/** A typed text of one line, trimmed: from one character to `max`. */
export function oneLineFault(text: string, max: number): TextFault | null {
  return typedTextFault(text.trim(), max);
}

/** Plain text, trimmed, which may hold line breaks: from one character to `max`. */
export function plainTextFault(text: string, max: number): TextFault | null {
  const trimmed = text.trim();
  return lengthFault(trimmed, max) ?? (refusedCharacter(trimmed, true) ? 'character' : null);
}

/**
 * The common ways of writing the dot of an address between two letters or digits, besides the dot
 * itself and the forms NFKC makes one (full-width, one-dot leader): the middle dot and bullets, the
 * hyphenation point, the word separator dot and the sinological dot, the ideographic full stop and
 * its half-width form, a dot in brackets, `dot` in brackets, a dot with spaces around it, and a dot
 * with a space before it and none after (`discord .gg`), which no sentence has. Each is read as a
 * dot only between Latin letters or digits, so that the full stop that ends a sentence in Chinese or
 * Japanese is never one. (The third review of 1 December 2026, fault 6, for the last five.)
 */
const WRITTEN_DOT =
  /(?<=[a-z0-9])\s*(?:[\u{00B7}\u{2022}\u{2027}\u{2219}\u{22C5}\u{2E31}\u{30FB}\u{FF65}\u{A4F8}\u{A78F}\u{3002}]|[([{]\s*(?:\.|dot)\s*[)\]}])\s*(?=[a-z0-9])|(?<=[a-z0-9]) +\. *(?=[a-z0-9])/gu;

/**
 * Top-level domains that addresses passed around in chats and comments most often end in, none of
 * them a common word of the Apps' languages. A placeholder for the owner, like the lists of choices.ts.
 */
const KNOWN_DOMAINS =
  'com|net|org|io|gg|gl|gd|tv|co|cc|ly|app|dev|xyz|lol|link|site|club|info|biz|online|store|shop|vip|icu|click|zip|ru|cn|jp|kr|tw|hk|uk|vn|th|ph|sg';

/**
 * Top-level domains that are also common words, which a title written with dots may end a part in
 * (`Let.It.Be`, `Call.Me`): in a title, an artist or a name, a name under one of them reads as an
 * address only with a path after it (`example.me/x`). A placeholder for the owner.
 */
const WORD_DOMAINS = 'me|be|to|top|live|one|fun|pro|art|ai|im|fm|am|is|it|us|in|at|so|sh|id|la|ws';

/**
 * Hosts that shorten or carry links, under a domain that is a common word: an address even with no
 * path (`t.me`, `youtu.be`). A placeholder for the owner.
 */
const KNOWN_HOSTS =
  't\\.me|wa\\.me|fb\\.me|m\\.me|vk\\.me|line\\.me|youtu\\.be|amzn\\.to|is\\.gd|v\\.gd';

/** `dot` and `slash` written as words before a known top-level domain or after one (`discord dot gg slash x`). */
const SPELLED_DOT = new RegExp(
  `(?<=[a-z0-9])\\s+dot\\s+(?=(?:${KNOWN_DOMAINS})(?![a-z0-9]))`,
  'gu'
);

/**
 * A space in the place of the dot before a known top-level domain with a path after it
 * (`discord gg/freegems`), which no sentence has (the fourth review of 1 December 2026, fault 7).
 */
const SPACE_FOR_DOT = new RegExp(`(?<=[a-z0-9]) +(?=(?:${KNOWN_DOMAINS})/[^\\s/])`, 'gu');

/** A text as the rules about addresses read it: compatibility forms plain, lower case, its dots as dots. */
function withPlainDots(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(WRITTEN_DOT, '.')
    .replace(SPELLED_DOT, '.')
    .replace(SPACE_FOR_DOT, '.');
}

/**
 * An address under any top-level domain: one or more labels of letters, digits and hyphens, then a dot
 * and a top-level domain of two or more Latin letters (or an internationalised one, written `xn--`),
 * after the dots written another way are read as dots (WRITTEN_DOT). A word of two letters after a
 * dot with no space reads as one (`song.It`), and is refused too: a person can add the space.
 */
const ADDRESS =
  /(?:^|[^\p{L}\p{N}-])[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.(?:[a-z]{2,63}|xn--[a-z0-9-]+)(?![\p{L}\p{N}-])/u;

/** What reads as something from outside the App in a description (readsAsOutside). */
const OUTSIDE = [
  // A markdown image, inline or by reference.
  /!\[/,
  // A markdown link, inline or by reference.
  /\]\(|\]\[/,
  // A link's definition, its label on one line or several, its colon after spaces or a line break.
  /\[[^\]]*\]\s*:/,
  // A tag, a comment or an automatic link of HTML or markdown.
  /<\s*[a-z!?/]/,
  // An address with a scheme, or one a browser or an App would make a link of.
  /[a-z][a-z0-9+.-]*:\/\//,
  /(?:^|[^a-z0-9])www\./,
  /(?:^|[^a-z0-9])(?:mailto|javascript|data|vbscript|file|tel|sms):/,
  /[^\s@]+@[^\s@]+\.[a-z]{2,}/,
  ADDRESS,
  /(?:^|[^0-9.])\d{1,3}(?:\.\d{1,3}){3}(?![0-9])/,
] as const;

/**
 * Whether a description holds what would bring something from outside into the App: a markdown image
 * or link, a link definition, a tag, or anything that reads as an address (a scheme, www., an email
 * address, a name under any top-level domain, an IP address), however it is written in full-width or
 * other compatibility forms, and whatever way its dots are written (WRITTEN_DOT).
 */
export function readsAsOutside(text: string): boolean {
  const plain = withPlainDots(text);
  return OUTSIDE.some((pattern) => pattern.test(plain));
}

/** What reads as an address in a text of one line that others see (readsAsAddress). */
const ADDRESS_IN_A_LINE = [
  /[a-z][a-z0-9+.-]*:\/\//,
  /(?:^|[^a-z0-9])www\./,
  /(?:^|[^a-z0-9])(?:mailto|javascript|data|vbscript|file|tel|sms):/,
  /[^\s@]+@[^\s@]+\.[a-z]{2,}/,
  new RegExp(
    `(?:^|[^\\p{L}\\p{N}-])[\\p{L}\\p{N}-]+(?:\\.[\\p{L}\\p{N}-]+)*\\.(?:${KNOWN_DOMAINS})(?![\\p{L}\\p{N}-])`,
    'u'
  ),
  // A name under a top-level domain that is also a word, only with a path after it.
  new RegExp(
    `(?:^|[^\\p{L}\\p{N}-])[\\p{L}\\p{N}-]+(?:\\.[\\p{L}\\p{N}-]+)*\\.(?:${WORD_DOMAINS})/[^\\s/]`,
    'u'
  ),
  new RegExp(`(?:^|[^\\p{L}\\p{N}.-])(?:${KNOWN_HOSTS})(?![\\p{L}\\p{N}-])`, 'u'),
] as const;

/**
 * Whether a title, an artist or a name holds an address: one with a scheme, `www.`, an email address,
 * or a name under one of the top-level domains that addresses most often end in (KNOWN_DOMAINS), its
 * dots written any common way; under a top-level domain that is also a word (WORD_DOMAINS) only with a
 * path after it, or when it is one of the hosts that carry links (KNOWN_HOSTS). Narrower than a
 * description's rule on purpose: real titles and artists are written with dots (`Mr.Children`,
 * `will.i.am`, `Vol.2`, `Let.It.Be`), and a rule that took every word after a dot for a domain would
 * refuse them. So a bare name under a word's domain passes (`example.me`): the automatic check of
 * text and reports are what catch the rest (the third review of 1 December 2026, fault 6: a title
 * read `discord.gg/freegems`; the fourth, fault 7: `t.me/freegems`, `discord gg/freegems`).
 */
export function readsAsAddress(text: string): boolean {
  const plain = withPlainDots(text);
  return ADDRESS_IN_A_LINE.some((pattern) => pattern.test(plain));
}

/** A text of one line that others see, as a title is: trimmed, and holding no address. */
export function shownLineFault(text: string, max: number): TextFault | null {
  return oneLineFault(text, max) ?? (readsAsAddress(text.trim()) ? 'address' : null);
}

/** A description, of a song or a profile: plain text with nothing from outside the App. */
export function descriptionFault(text: string, max: number): TextFault | null {
  return plainTextFault(text, max) ?? (readsAsOutside(text.trim()) ? 'outside' : null);
}

// From here to the end of CONFUSABLES, written by scripts/confusables.ts: not to be edited by hand.
/**
 * Characters that pass for Latin letters or digits, each with the Latin letters or digits it is read
 * as (skeleton, below). SOURCE: Unicode's confusables data, the file confusables.txt of Unicode
 * Technical Standard #39, "Unicode Security Mechanisms", version 16.0.0 (2024-08-14),
 * https://www.unicode.org/Public/security/16.0.0/confusables.txt, taken from it by
 * scripts/confusables.ts, which says which entries it takes and how to run it again on a newer file.
 * 437 entries, each the character's code point in hexadecimal, a colon, and its reading.
 */
const CONFUSABLES_DATA = [
  '30:O 31:l 49:l 6D:rn 7C:l D7:x E6:ae 131:i 153:oe 17F:f 184:b 18D:g 196:l 1A6:R 1A7:2 1B7:3 1BC:5 1BD:s',
  '1C0:l 1C1:ll 21C:3 223:8 251:a 261:g 263:y 269:i 26A:i 26F:w 28B:u 28F:y 2A3:dz 2A6:ts 2AA:ls 2AB:lz 2DB:i',
  '37A:i 392:B 395:E 396:Z 397:H 399:l 39A:K 39C:M 39D:N 3A4:T 3A5:Y 3A7:X 3B1:a 3B3:y 3B9:i 3BD:v 3BF:o 3C1:p',
  '3C3:o 3C5:u 3DC:F 3E8:2 3F2:c 3F3:j 3F9:C 3FA:M 406:l 412:B 417:3 41A:K 41C:M 41D:H 422:T 42B:bl 42C:b',
  '42E:lO 430:a 431:6 433:r 435:e 43E:o 440:p 441:c 443:y 445:x 455:s 456:i 458:j 461:w 475:v 4AF:y 4BB:h 4BD:e',
  '4C0:l 4CF:i 4D5:ae 4E0:3 501:d 50C:G 51B:q 51D:w 54F:S 561:w 563:q 566:q 570:h 578:n 57C:n 57D:u 581:g 584:f',
  '585:o 5C0:l 5D5:l 5D8:v 5DF:l 5E1:o 5F0:ll 627:l 647:o 661:l 665:o 667:V 6BE:o 6C1:o 6D5:o 6F1:l 6F5:o 6F7:V',
  '7C0:O 7CA:l 966:o 9E6:O 9EA:8 9ED:9 A66:o A67:9 A6A:8 AE6:o B03:8 B20:O B66:O B68:9 BE6:o C02:o C66:o C82:o',
  'CE6:o D02:o D20:o D66:o D6D:9 D82:o E50:o ED0:o 101D:o 1040:o 10E7:y 10FF:o 1200:U 12D0:O 13A0:D 13A1:R',
  '13A2:T 13A9:Y 13AA:A 13AB:J 13AC:E 13B7:M 13BB:H 13BD:Y 13C0:G 13C2:h 13CE:4 13CF:b 13D2:R 13D4:W 13D5:S',
  '13DE:L 13E2:P 13E6:K 13E7:d 13EE:6 13F3:G 13F4:B 142F:V 144C:U 146D:P 146F:d 1472:b 148D:J 14AA:L 14BF:2',
  '1541:x 157C:H 157D:x 1587:R 15AF:b 15B4:F 15C5:A 15DE:D 15EA:D 15F0:M 15F7:B 166D:X 166E:x 16B7:X 16C1:l',
  '16D5:K 16D6:M 1D04:c 1D0F:o 1D11:o 1D1C:u 1D20:v 1D21:w 1D22:z 1D26:r 1D6B:ue 1D83:g 1D8C:y 1E9D:f 1EFF:y',
  '2016:ll 20B6:lt 212E:e 221E:oo 2223:l 2225:ll 2228:v 222A:U 22A4:T 22C1:v 22C3:U 22FF:E 2373:i 2374:p 237A:a',
  '23FD:l 2573:X 27D9:T 292B:x 292C:x 2A2F:x 2C85:r 2C8E:H 2C92:l 2C94:K 2C98:M 2C9A:N 2C9F:o 2CA3:p 2CA5:c',
  '2CA6:T 2CA8:Y 2CAC:X 2CCA:9 2CCC:3 2CD0:L 2CD2:6 2D38:V 2D39:E 2D4F:l 2D54:O 2D55:Q 2D5D:X 3007:O A4D0:B',
  'A4D1:P A4D2:d A4D3:D A4D4:T A4D6:G A4D7:K A4D9:J A4DA:C A4DC:Z A4DD:F A4DF:M A4E0:N A4E1:L A4E2:S A4E3:R',
  'A4E6:V A4E7:H A4EA:W A4EB:X A4EC:Y A4EE:A A4F0:E A4F2:l A4F3:O A4F4:U A644:2 A647:i A699:oo A6DF:V A6EF:2',
  'A728:T3 A731:s A733:aa A735:ao A737:au A739:av A73B:av A73D:ay A74F:oo A75A:2 A76A:3 A76E:9 A777:tf A799:f',
  'A79F:u A7AB:3 A7B2:J A7B3:X A7B4:B AB32:e AB35:f AB3D:o AB47:r AB48:r AB4E:u AB52:u AB5A:y AB63:uo AB75:i',
  'AB81:r AB83:w AB93:z ABA9:v ABAA:s ABAF:c FFE8:l 10282:B 10286:E 10287:F 1028A:l 10290:X 10292:O 10295:P',
  '10296:S 10297:T 102A0:A 102A1:B 102A2:C 102A5:F 102AB:O 102B0:M 102B1:T 102B2:Y 102B4:X 102CF:H 102F5:Z',
  '10301:B 10302:C 10309:l 10311:M 10315:T 10317:X 1031A:8 10320:l 10322:X 1041B:L 1042C:o 1043D:c 10448:s',
  '104B4:R 104D2:7 104EA:o 104F6:u 10513:N 10516:O 10518:K 1051C:C 1051D:V 10525:F 10526:L 10527:X 114D0:O',
  '11700:rn 11706:v 1170A:w 1170E:w 1170F:w 118A3:L 118A4:Y 118A6:E 118A9:Z 118AE:E 118AF:4 118B2:L 118B5:O',
  '118BB:5 118BC:T 118C0:v 118C1:s 118C2:F 118C3:i 118C4:z 118C6:7 118C8:o 118CA:3 118CC:9 118D5:6 118D6:9',
  '118D7:o 118D8:u 118DC:y 118E0:O 118E3:rn 118E5:Z 118E6:W 118E9:C 118EC:X 118EF:W 118F2:C 16F08:V 16F0A:T',
  '16F16:L 16F28:l 16F35:R 16F3A:S 16F3B:3 16F40:A 16F42:U 16F43:Y 1D206:3 1D20D:V 1D212:7 1D213:F 1D216:R',
  '1D22A:L 1E8C7:l 1E8CB:8 1F700:QE 1F707:AR 1F74C:C 1F75C:sss 1F768:T 1F76B:MB 1F76C:VB',
];
// The end of what scripts/confusables.ts writes.

/**
 * The common ways of writing a letter with a digit or a sign, which are not in Unicode's data since
 * they do not look alike but are read alike (`sp3cy`, `@dmin`); i read as l, the letter that
 * Unicode's data makes of a capital I, so that a name written in capitals and one in small letters
 * have one skeleton; and two letters written as two others, as Unicode's data writes m as rn, which
 * its data does not have: w as vv and d as cl (`ovvner`, `aclmin`).
 */
const LETTER_TRICKS: Readonly<Record<string, string>> = {
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  '8': 'b',
  '@': 'a',
  $: 's',
  '!': 'l',
  i: 'l',
  w: 'vv',
  d: 'cl',
};

/** The table as the skeleton reads it: each character with its reading. */
function entryOf(entry: string): readonly [string, string] {
  const colon = entry.indexOf(':');
  return [String.fromCodePoint(Number.parseInt(entry.slice(0, colon), 16)), entry.slice(colon + 1)];
}

/** The 26 characters from `first` on, read as a to z: a run of letters Unicode encodes in order. */
function lettersFrom(first: number): readonly (readonly [string, string])[] {
  return Array.from({ length: 26 }, (_, n) => [
    String.fromCodePoint(first + n),
    String.fromCodePoint(0x61 + n),
  ]);
}

/**
 * Letters that are read as Latin ones and that neither Unicode's confusables data nor NFKC makes
 * plain, since they pass for capitals drawn small or in a shape, not for another letter: the small
 * capitals of the phonetic alphabets (`ꜱᴘᴇᴄʏ ᴛᴇᴀᴍ`), which sites that make "fancy text" write names
 * in, and the letters in filled circles and squares and the regional indicators (`🆂🅿🅴🅲🆈`). Written
 * by hand (the fourth review of 1 December 2026, fault 4); an entry of Unicode's table comes first.
 */
const MORE_LOOKALIKES: readonly (readonly [string, string])[] = [
  // a to w in order; x has no small capital.
  ...Array.from('ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘꞯʀꜱᴛᴜᴠᴡ', (c, n): readonly [string, string] => [
    c,
    String.fromCodePoint(0x61 + n),
  ]),
  ['ʏ', 'y'],
  ['ᴢ', 'z'],
  // Negative circled, negative squared, and regional indicator letters A to Z.
  ...lettersFrom(0x1f150),
  ...lettersFrom(0x1f170),
  ...lettersFrom(0x1f1e6),
];

const CONFUSABLES: ReadonlyMap<string, string> = new Map([
  ...MORE_LOOKALIKES,
  ...CONFUSABLES_DATA.flatMap((line) => line.split(' ')).map(entryOf),
]);

/** Each character of a text through a table, those it does not name as they are. */
function through(text: string, table: (c: string) => string | undefined): string {
  return text.replace(/./gsu, (c) => table(c) ?? c);
}

/**
 * A text as it is compared with the reserved words, after Unicode's skeleton (UTS #39): every
 * character that passes for a Latin letter or digit read as it (CONFUSABLES, made by
 * scripts/confusables.ts from Unicode's confusables.txt: `ѕ` in Cyrillic as s, `ο` in Greek as o,
 * Cherokee `Ꮪ` as S, `m` as `rn`, `0` as O), compatibility forms made plain (NFKC: full-width forms,
 * letters in circles and mathematical letters become plain Latin ones), accents taken off, lower
 * case, and the common tricks with digits and signs read as letters (LETTER_TRICKS).
 *
 * The table is read several times. First on the text as it was typed (decomposed, NFD), before NFKC:
 * NFKC turns some characters into others that the table does not read, such as the Greek `ϲ`, which
 * it makes a final sigma, and reading the table only after it lost them (the third review of 1
 * December 2026, fault 4). Then after NFKC and the accents, before the case is lowered, since some
 * letters pass for a Latin one only as capitals; and again after, until nothing changes, so that a
 * capital whose small letter passes for one is read as it too. The tricks are read last, on all of
 * it: read beside the table's last reading, they missed the letters that reading had just made, and
 * a Cherokee `Ꭵ` came out as i where a typed i comes out as l (the fourth review, fault 4).
 */
function fold(text: string): string {
  return text.normalize('NFKC').normalize('NFD').replace(/\p{M}/gu, '').normalize('NFC');
}

function skeleton(text: string): string {
  let read = through(text.normalize('NFD'), (c) => CONFUSABLES.get(c));
  // Each reading makes plain Latin letters of what it reads, so a few are enough: four at most.
  for (let reading = 0; reading < 4; reading++) {
    const next = through(fold(read), (c) => CONFUSABLES.get(c)).toLowerCase();
    if (next === read) break;
    read = next;
  }
  return through(read, (c) => LETTER_TRICKS[c]);
}

/** The words a handle may not hold as one of its words: Specy's and the Apps' names, and every office word. */
const HANDLE_CLAIMS: ReadonlySet<string> = new Set(
  [...RESERVED_NAMES, ...OFFICE_WORDS].map(skeleton)
);
/** The same for a profile's own name, without the office words that are also people's names (`Dev Patel`). */
const NAME_CLAIMS: ReadonlySet<string> = new Set(
  [
    ...RESERVED_NAMES,
    ...OFFICE_WORDS.filter((word) => !OFFICE_WORDS_THAT_ARE_NAMES.some((name) => name === word)),
  ].map(skeleton)
);
/** Words that join an office word to another without changing what it claims (`TheAdmin`). */
const JOINING: ReadonlySet<string> = new Set(JOINING_WORDS.map(skeleton));
/** Specy's, the Apps' and the owner's names, which no name and no handle holds. */
const RESERVED: readonly string[] = RESERVED_NAMES.map(skeleton);
/** Every word a handle may not be. */
const HANDLE_WORDS: ReadonlySet<string> = new Set(RESERVED_HANDLES.map(skeleton));
const HANDLE_STARTS: readonly string[] = RESERVED_HANDLE_STARTS.map(skeleton);

/**
 * Whether one word is made only of office words written together, with or without the words that
 * join them: `modteam`, `officialsupport`, `theadmin` (the fourth review of 1 December 2026, fault
 * 5). A word that only holds one inside another word is not (`badminton`, `supporter`, `devi`).
 */
function madeOfClaims(word: string, claims: ReadonlySet<string>): boolean {
  // For each place in the word: whether the letters before it can be cut into such words, and
  // whether one of them claims an office.
  const cut: ('no' | 'joined' | 'claims')[] = Array.from({ length: word.length + 1 }, () => 'no');
  cut[0] = 'joined';
  for (let end = 1; end <= word.length; end++) {
    for (let start = 0; start < end && cut[end] !== 'claims'; start++) {
      const before = cut[start];
      if (before === undefined || before === 'no') continue;
      const piece = word.slice(start, end);
      if (claims.has(piece)) cut[end] = 'claims';
      else if (JOINING.has(piece)) cut[end] = before;
    }
  }
  return cut[word.length] === 'claims';
}

/**
 * Whether the words hold one of Specy's or the Apps' names: inside one word, anywhere, or across
 * several written apart when it starts where a word starts or ends where a word ends (`Spe Cy`,
 * `Sky Musicfan`). A name that only happens to run from the middle of one word to the middle of the
 * next is none (`Inspec Young`: the fourth review, fault 9).
 */
function holdsReservedName(words: readonly string[]): boolean {
  if (words.some((word) => RESERVED.some((name) => word.includes(name)))) return true;
  const joined = words.join('');
  const starts = new Set<number>();
  const ends = new Set<number>();
  let at = 0;
  for (const word of words) {
    starts.add(at);
    at += word.length;
    ends.add(at);
  }
  return RESERVED.some((name) => {
    for (let found = joined.indexOf(name); found !== -1; found = joined.indexOf(name, found + 1)) {
      if (starts.has(found) || ends.has(found + name.length)) return true;
    }
    return false;
  });
}

/**
 * Whether words claim to be Specy, an App, the owner or staff: one or several in a row written
 * together make a claiming word (`s p e c y`, `Sky Music`, `mod`), one is made of office words
 * (madeOfClaims), or they hold one of the reserved names (holdsReservedName).
 */
function holdsClaimingWord(words: readonly string[], claims: ReadonlySet<string>): boolean {
  for (let from = 0; from < words.length; from++) {
    let run = '';
    for (const word of words.slice(from)) {
      run += word;
      if (claims.has(run)) return true;
    }
  }
  return words.some((word) => madeOfClaims(word, claims)) || holdsReservedName(words);
}

/**
 * Whether a profile's own name claims to be Specy, an App, the owner or staff: it holds one of their
 * names, or a word that claims an office, however it is cased, spaced, joined to another or spelled
 * with lookalike characters (`Specy (Official Team)`, `s p e c y`, `ADMlN`, `ModTeam`).
 */
export function claimsReservedWord(name: string): boolean {
  return holdsClaimingWord(
    skeleton(name)
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word !== ''),
    NAME_CLAIMS
  );
}

/**
 * Whether a handle is one nobody may take: one of RESERVED_HANDLES once its underscores are taken out,
 * one that starts with one of RESERVED_HANDLE_STARTS, one that holds Specy's, an App's or the owner's
 * name anywhere, or one whose words, alone or in a row, make a word that claims an office
 * (`sky_music_team`, `mod_team`, `spec_y`), lookalike characters read as letters (`admln`).
 */
export function handleReserved(handle: string): boolean {
  const bare = skeleton(handle.replaceAll('_', ''));
  if (HANDLE_WORDS.has(bare) || HANDLE_STARTS.some((start) => bare.startsWith(start))) return true;
  return holdsClaimingWord(
    skeleton(handle)
      .split('_')
      .filter((word) => word !== ''),
    HANDLE_CLAIMS
  );
}

/**
 * A profile's own name: one line, holding no address and no word that claims to be Specy, an App, the
 * owner or staff.
 */
export function ownNameFault(name: string, max: number): TextFault | null {
  return shownLineFault(name, max) ?? (claimsReservedWord(name.trim()) ? 'claims' : null);
}
