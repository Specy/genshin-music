/**
 * Draws the picture of a link preview from its card ($lib/music/library/previewCard.ts): a
 * Published Song's, an author's, a Share Link's. 1200 by 630, JPEG, as the App's other preview
 * pictures are ($lib/seo.ts). The music Apps' plan,
 * docs/superpowers/plans/2026-12-14-link-preview-images.md, says why each thing here is as it is.
 *
 * Drawn with Takumi, which this file alone imports, and only inside drawPreview: the Worker that
 * renders the library's pages carries its code, and never runs it for a page. Takumi draws the same
 * bytes in the Worker (its WebAssembly build) and in Node (its native one), so the samples
 * scripts/previewImages.js writes are the pictures the Worker answers.
 *
 * What a first drawing in a Worker instance costs is kept down in two ways, both measured (the
 * plan, "Where a first drawing's time goes"):
 * - the background is one picture drawn beforehand (./previewBackground.ts), laid under the text;
 * - a font is read only for the characters a card has: the App's own files by their ranges
 *   (./previewFonts.ts), and Google's Noto only for what those lack, and then only those characters.
 *
 * The words on a picture are English, from the English locale: a crawler sends no language.
 */
import { game } from '$game';
import { INSTRUMENTS_DATA } from '$core/legacyConfig';
import { i18n_en } from '$i18n/locales/en';
import type { ProfilePicture } from '$lib/music/contract';
import type {
  AuthorPreviewCard,
  CardFacts,
  CardPerson,
  PreviewCard,
  SharePreviewCard,
  SongPreviewCard,
} from '$lib/music/library/previewCard';
import { COMPLEXITY_WORDS } from '$lib/components/music/library/ComplexityMark.svelte';
import { render as renderComponent } from 'svelte/server';
import type { Component } from 'svelte';
import backgroundAddress from '$lib/assets/images/preview/card-background.png?url';
import { codePointRanges, OWN_FONT_FILES } from './previewFonts';
import { faded, PREVIEW_COLOURS, PREVIEW_HEIGHT, PREVIEW_WIDTH } from './previewLook';

/** Reads a static file of the App by its address, as an import with `?url` gives one. */
export type ReadStaticFile = (address: string) => Promise<ArrayBuffer>;

/** How long a fetch of a font or an emoji from outside may take before the picture is drawn without it. */
const OUTSIDE_FETCH_MS = 4000;

export interface DrawnPreview {
  readonly bytes: Uint8Array;
  /**
   * False when something the card needed from outside did not come (a font for its script, an
   * emoji's drawing): the picture is then drawn with what there was, and is not one to keep.
   */
  readonly whole: boolean;
}

/** ComplexityMark.svelte's scale, the same in every theme: green to red. */
const COMPLEXITY_COLOURS = {
  1: '#7fbf7f',
  2: '#b9b455',
  3: '#e39a55',
  4: '#ef7d5d',
  5: '#f46474',
} as const;

const SERIF = 'Vollkorn';
const SANS = '"Source Sans 3"';

// ---- the App's own files ----

const FONT_ADDRESSES: Record<string, string> = import.meta.glob('$lib/assets/font/*.woff2', {
  query: '?url',
  import: 'default',
  eager: true,
});

function fontAddress(file: string): string {
  const found = Object.entries(FONT_ADDRESSES).find(([path]) => path.endsWith(`/${file}`));
  if (found === undefined) throw new Error(`previewImage: no font file ${file}`);
  return found[1];
}

/** Each file read once for a Worker instance. A failed read is not kept, so the next drawing reads again. */
const kept = new Map<string, Promise<ArrayBuffer>>();

function readOnce(address: string, read: ReadStaticFile): Promise<ArrayBuffer> {
  let file = kept.get(address);
  if (file === undefined) {
    file = read(address);
    kept.set(address, file);
    file.catch(() => kept.delete(address));
  }
  return file;
}

/** The App's own fonts, each file loaded by Takumi only when the card has a character in its range. */
function ownFonts(read: ReadStaticFile) {
  return OWN_FONT_FILES.map(({ family, file, range }) => ({
    name: family,
    key: file,
    unicodeRange: codePointRanges(range),
    data: () => readOnce(fontAddress(file), read),
  }));
}

// ---- what the App's own fonts lack: Google's Noto, for those characters only ----

/** The Noto family for each script a title is likely in; the first whose script a character is of. */
const NOTO_BY_SCRIPT: readonly (readonly [RegExp, string])[] = [
  [/\p{Script=Hangul}/u, 'Noto Sans KR'],
  [/[\p{Script=Hiragana}\p{Script=Katakana}]/u, 'Noto Sans JP'],
  [/\p{Script=Han}/u, 'Noto Sans SC'],
  [/\p{Script=Arabic}/u, 'Noto Sans Arabic'],
  [/\p{Script=Hebrew}/u, 'Noto Sans Hebrew'],
  [/\p{Script=Thai}/u, 'Noto Sans Thai'],
  [/\p{Script=Devanagari}/u, 'Noto Sans Devanagari'],
];
const NOTO_REST = 'Noto Sans';
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;

/**
 * The Noto families to ask for `missing`, the characters no font of the App's draws. Han
 * characters are drawn in the Japanese font when the card has kana anywhere, else in the Simplified
 * Chinese one: the same characters have different shapes in each, and nothing else says which is
 * meant.
 */
export function notoFamiliesFor(missing: readonly string[], cardText: string): string[] {
  const families = new Set<string>();
  let rest = false;
  for (const grapheme of missing) {
    const found = NOTO_BY_SCRIPT.find(([script]) => script.test(grapheme));
    if (found === undefined) rest = true;
    else
      families.add(found[1] === 'Noto Sans SC' && KANA.test(cardText) ? 'Noto Sans JP' : found[1]);
  }
  if (rest || families.size === 0) families.add(NOTO_REST);
  return [...families];
}

// ---- the words ----

const WORDS = {
  library: i18n_en.library.title,
  sharedSong: i18n_en.shared_song.a_shared_song,
  complexity: i18n_en.library.complexity_level,
} as const;

/** An instrument's name in English: the locale's, else the game's own, else the name the file gives. */
function instrumentName(name: string): string {
  const named = (i18n_en.instruments as Readonly<Record<string, string>>)[name];
  return named ?? INSTRUMENTS_DATA[name]?.displayName ?? name;
}

/** Every piece of text a card draws, for choosing fonts by. */
function textOf(card: PreviewCard, shareFacts: CardFacts | null): string {
  switch (card.kind) {
    case 'song':
      return [
        card.title,
        card.artist,
        card.author.name,
        card.author.handle,
        ...card.instruments,
      ].join(' ');
    case 'author':
      return [card.author.name, card.author.handle, card.description].join(' ');
    case 'share':
      return [card.title, card.handle, ...(shareFacts?.instruments ?? [])].join(' ');
  }
}

// ---- profile pictures: the App's own drawings (ProfilePicture.svelte), rendered to SVG text ----

const DRAWINGS: Record<string, Component> = import.meta.glob(
  '$lib/components/music/pictures/*.svelte',
  { import: 'default', eager: true }
);

/** A profile picture's drawing as SVG text in `colour`, or null for a code with no drawing here. */
export function pictureSvg(picture: ProfilePicture, colour: string): string | null {
  const found = Object.entries(DRAWINGS).find(
    ([path]) => path.split('/').pop()?.replace('.svelte', '').toLowerCase() === picture
  );
  if (found === undefined) return null;
  const svg = /<svg[\s\S]*<\/svg>/.exec(renderComponent(found[1]).body)?.[0];
  return svg?.replace(/<!--[\s\S]*?-->/g, '').replaceAll('currentColor', colour) ?? null;
}

// ---- the three pictures ----

type TakumiHelpers = typeof import('takumi-js/helpers');
/** A node of the tree Takumi draws: a container, a piece of text or an image. */
type Node = ReturnType<TakumiHelpers['container'] | TakumiHelpers['text'] | TakumiHelpers['image']>;

interface Draw {
  readonly h: TakumiHelpers;
  /** Images a card's tree names by `src`. */
  readonly images: { src: string; data: Uint8Array }[];
}

const FULL = {
  position: 'absolute',
  top: 0,
  left: 0,
  width: PREVIEW_WIDTH,
  height: PREVIEW_HEIGHT,
};

/**
 * Text cut with an ellipsis after `lines` lines. One line is cut wherever it runs out, in the middle
 * of a word too (a handle is one word); more are cut after the last word that fits. Takumi clamps a
 * block, not a flex item, so each is a block of its own.
 */
function clamped({ h }: Draw, value: string, lines: number, style: Record<string, unknown>): Node {
  const cut =
    lines === 1
      ? { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }
      : { lineClamp: lines };
  return h.container({
    style: { display: 'block', minWidth: 0, maxWidth: '100%', ...cut, ...style },
    children: [h.text(value)],
  });
}

/** A profile's picture in its circle: its drawing, else the first letter of its name, as the App draws it. */
function pictureOf(
  draw: Draw,
  who: { name: string | null; handle: string | null; picture: ProfilePicture | null },
  size: number
): Node {
  const { h } = draw;
  const circle = {
    display: 'flex',
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    width: size,
    height: size,
    borderRadius: size,
    overflow: 'hidden',
    backgroundColor: PREVIEW_COLOURS.accent,
  };
  const svg = who.picture === null ? null : pictureSvg(who.picture, PREVIEW_COLOURS.onAccent);
  if (svg !== null) {
    const src = `picture-${who.picture}`;
    if (!draw.images.some((one) => one.src === src)) {
      draw.images.push({ src, data: new TextEncoder().encode(svg) });
    }
    return h.container({ style: circle, children: [h.image({ src, width: size, height: size })] });
  }
  const initial =
    Array.from((who.name ?? who.handle ?? '').trim())[0]?.toLocaleUpperCase('en') ?? '';
  return h.container({
    style: circle,
    children: [
      h.text(initial, {
        fontSize: size * 0.46,
        fontWeight: 700,
        fontFamily: SANS,
        color: PREVIEW_COLOURS.onAccent,
      }),
    ],
  });
}

/** The line at the top of every picture: the App's name, and where in it the link leads. */
function topLine({ h }: Draw, where: string): Node {
  return h.container({
    style: { display: 'flex', alignItems: 'baseline', gap: 12 },
    children: [
      h.text(game.meta.title, {
        fontSize: 22,
        fontWeight: 600,
        fontFamily: SERIF,
        color: PREVIEW_COLOURS.accent,
      }),
      h.text(where, { fontSize: 22, fontFamily: SANS, color: PREVIEW_COLOURS.dim }),
    ],
  });
}

/** The frame every picture has: the background, and its rows from the top line down. */
function frame(draw: Draw, where: string, rows: Node[]): Node {
  const { h } = draw;
  return h.container({
    style: {
      position: 'relative',
      display: 'flex',
      width: '100%',
      height: '100%',
      backgroundColor: PREVIEW_COLOURS.background,
      color: PREVIEW_COLOURS.text,
    },
    children: [
      h.container({
        style: {
          ...FULL,
          backgroundImage: 'url(background)',
          backgroundSize: `${PREVIEW_WIDTH}px ${PREVIEW_HEIGHT}px`,
        },
      }),
      h.container({
        style: {
          position: 'relative',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          width: '100%',
          height: '100%',
          padding: '40px 64px 56px',
        },
        children: [topLine(draw, where), ...rows],
      }),
    ],
  });
}

const PILL = {
  display: 'flex',
  alignItems: 'center',
  gap: 12,
  padding: '8px 20px',
  borderRadius: 999,
  backgroundColor: faded(PREVIEW_COLOURS.background, 0.72),
  border: `1px solid ${faded(PREVIEW_COLOURS.text, 0.14)}`,
};

function pill({ h }: Draw, children: Node[]): Node {
  return h.container({ style: PILL, children });
}

/** A fact in its pill; one with `maxWidth` is cut with an ellipsis past it. */
function fact(draw: Draw, label: string, maxWidth?: number): Node {
  const style = { fontSize: 26, fontFamily: SANS, color: PREVIEW_COLOURS.text };
  return pill(draw, [
    maxWidth === undefined
      ? draw.h.text(label, style)
      : clamped(draw, label, 1, { ...style, maxWidth }),
  ]);
}

/** A song's Complexity as the song cards show it: its word, then five diamonds, those up to its level in its colour. */
function complexity(draw: Draw, level: SongPreviewCard['complexity']): Node {
  const { h } = draw;
  return pill(draw, [
    h.text(WORDS.complexity[COMPLEXITY_WORDS[level]], {
      fontSize: 26,
      fontFamily: SANS,
      color: PREVIEW_COLOURS.text,
    }),
    h.container({
      style: { display: 'flex', alignItems: 'center', gap: 4 },
      children: ([1, 2, 3, 4, 5] as const).map((diamond) =>
        h.container({
          style: {
            width: 16,
            height: 16,
            clipPath: 'polygon(50% 0, 100% 50%, 50% 100%, 0 50%)',
            backgroundColor:
              diamond <= level ? COMPLEXITY_COLOURS[level] : faded(PREVIEW_COLOURS.text, 0.22),
          },
        })
      ),
    }),
  ]);
}

/** Who a picture names, small: their picture, their name and their handle; a hidden profile by its handle alone. */
function person(draw: Draw, who: CardPerson): Node {
  const { h } = draw;
  const handle = `@${who.handle}`;
  return h.container({
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 18,
      minWidth: 0,
      flexGrow: 1,
      flexShrink: 1,
      flexBasis: 0,
    },
    children: [
      pictureOf(draw, who, 72),
      h.container({
        style: {
          display: 'flex',
          flexDirection: 'column',
          minWidth: 0,
          flexGrow: 1,
          flexShrink: 1,
          flexBasis: 0,
        },
        children:
          who.name === null
            ? [clamped(draw, handle, 1, { fontSize: 32, fontWeight: 600, fontFamily: SANS })]
            : [
                clamped(draw, who.name, 1, { fontSize: 32, fontWeight: 600, fontFamily: SANS }),
                clamped(draw, handle, 1, {
                  fontSize: 26,
                  fontFamily: SANS,
                  color: PREVIEW_COLOURS.dim,
                }),
              ],
      }),
    ],
  });
}

/** The most room the instruments' names take: about two long names and the count of the rest. */
const INSTRUMENTS_WIDTH = 300;

const TITLE = {
  fontSize: 80,
  lineHeight: 1.12,
  fontWeight: 600,
  fontFamily: SERIF,
  color: PREVIEW_COLOURS.text,
};

/**
 * A length as a clock shows it, minutes and seconds ("2:34"), as the mini player writes one in
 * English. Written here, not taken from the listening parts, which only what is shown behind the
 * music switch may import (test/listenSwitchOff.test.ts).
 */
function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** A song's facts in their pills, at the end of a picture's last row: its instruments, its length, its Complexity. */
function factsRow(draw: Draw, facts: CardFacts): Node {
  const instruments =
    facts.instruments.map(instrumentName).join(', ') +
    (facts.moreInstruments > 0 ? ` +${facts.moreInstruments}` : '');
  return draw.h.container({
    style: { display: 'flex', gap: 12, flexShrink: 0 },
    children: [
      ...(instruments === '' ? [] : [fact(draw, instruments, INSTRUMENTS_WIDTH)]),
      fact(draw, clock(facts.lengthS)),
      complexity(draw, facts.complexity),
    ],
  });
}

const LAST_ROW = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 24,
};

function songPicture(draw: Draw, card: SongPreviewCard): Node {
  const { h } = draw;
  return frame(draw, WORDS.library, [
    h.container({
      style: { display: 'flex', flexDirection: 'column', gap: 12 },
      children: [
        clamped(draw, card.title, 2, TITLE),
        ...(card.artist === null
          ? []
          : [
              clamped(draw, card.artist, 1, {
                fontSize: 34,
                fontFamily: SANS,
                color: PREVIEW_COLOURS.dim,
              }),
            ]),
      ],
    }),
    h.container({ style: LAST_ROW, children: [person(draw, card.author), factsRow(draw, card)] }),
  ]);
}

function authorPicture(draw: Draw, card: AuthorPreviewCard): Node {
  const { h } = draw;
  const { author } = card;
  const handle = `@${author.handle}`;
  return frame(draw, WORDS.library, [
    h.container({
      style: { display: 'flex', alignItems: 'center', gap: 48 },
      children: [
        pictureOf(draw, author, 220),
        h.container({
          style: { display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0, flexShrink: 1 },
          children:
            author.name === null
              ? [clamped(draw, handle, 1, TITLE)]
              : [
                  clamped(draw, author.name, 2, TITLE),
                  clamped(draw, handle, 1, {
                    fontSize: 36,
                    fontFamily: SANS,
                    color: PREVIEW_COLOURS.dim,
                  }),
                ],
        }),
      ],
    }),
    // The row is there with no description too, so the name stands at the same height on every picture.
    h.container({
      style: { display: 'flex', minHeight: 76 },
      children:
        card.description === ''
          ? []
          : [
              clamped(draw, card.description, 2, {
                fontSize: 30,
                lineHeight: 1.25,
                fontFamily: SANS,
                color: PREVIEW_COLOURS.dim,
              }),
            ],
    }),
  ]);
}

/**
 * A Share Link's picture, laid out as a Published Song's: the title, then who shared it and, when
 * its file was read, the song's facts. The sharer is known by their handle alone, so their circle
 * holds its first letter.
 */
function sharePicture(draw: Draw, card: SharePreviewCard, facts: CardFacts | null): Node {
  const { h } = draw;
  const sharer =
    card.handle === null
      ? h.container({ style: { display: 'flex', flexGrow: 1 } })
      : h.container({
          style: {
            display: 'flex',
            alignItems: 'center',
            gap: 18,
            minWidth: 0,
            flexGrow: 1,
            flexShrink: 1,
            flexBasis: 0,
          },
          children: [
            pictureOf(draw, { name: null, handle: card.handle, picture: null }, 72),
            clamped(draw, i18n_en.shared_song.shared_by.replace('{{name}}', `@${card.handle}`), 1, {
              fontSize: 32,
              fontWeight: 600,
              fontFamily: SANS,
              flexGrow: 1,
              flexShrink: 1,
              flexBasis: 0,
            }),
          ],
        });
  return frame(draw, i18n_en.shared_song.eyebrow, [
    clamped(draw, card.title ?? WORDS.sharedSong, 2, TITLE),
    h.container({
      style: { ...LAST_ROW, minHeight: 72 },
      children: facts === null ? [sharer] : [sharer, factsRow(draw, facts)],
    }),
  ]);
}

function pictureOfCard(draw: Draw, card: PreviewCard, facts: CardFacts | null): Node {
  switch (card.kind) {
    case 'song':
      return songPicture(draw, card);
    case 'author':
      return authorPicture(draw, card);
    case 'share':
      return sharePicture(draw, card, facts);
  }
}

/** What a drawing may be given beside its card. */
export interface DrawPreviewOptions {
  /** Reaches Google's fonts and the emoji drawings. Asked for nothing when the card needs neither. */
  readonly fetch?: typeof globalThis.fetch;
  /**
   * A shared song's facts, worked out from its file (./previewShareFacts.ts): a Share Link's card
   * holds none. Left out or null, its picture shows the title and the sharer alone.
   */
  readonly shareFacts?: CardFacts | null;
}

/** Draws `card`. `read` gives the App's own files: its fonts, the background. */
export async function drawPreview(
  card: PreviewCard,
  read: ReadStaticFile,
  { fetch = globalThis.fetch, shareFacts = null }: DrawPreviewOptions = {}
): Promise<DrawnPreview> {
  const { render, defaultFallbacks } = await import('takumi-js');
  const h = await import('takumi-js/helpers');

  let whole = true;
  /** A fetch outside the App: what fails or does not come in time is left out of the picture, and said. */
  const outside: typeof globalThis.fetch = async (input, init) => {
    try {
      const answer = await fetch(input, init);
      if (!answer.ok) whole = false;
      return answer;
    } catch (error) {
      whole = false;
      throw error;
    }
  };
  const reach = { fetch: outside, timeout: OUTSIDE_FETCH_MS };
  const emoji = defaultFallbacks({ emoji: 'twemoji' });
  const cardText = textOf(card, shareFacts);

  const draw: Draw = {
    h,
    images: [{ src: 'background', data: new Uint8Array(await readOnce(backgroundAddress, read)) }],
  };
  const tree = pictureOfCard(draw, card, shareFacts);
  const bytes = await render(tree, {
    width: PREVIEW_WIDTH,
    height: PREVIEW_HEIGHT,
    format: 'jpeg',
    quality: 85,
    fonts: ownFonts(read),
    images: { sources: draw.images, throwOnError: false, ...reach },
    // What no font of the App's draws: emoji as Twemoji's drawings, the rest in Noto, asked for
    // with those characters alone.
    loadFallbacks: async (missing) => {
      const letters = missing.filter((one) => one.type === 'text').map((one) => one.grapheme);
      const drawings = (await emoji(missing.filter((one) => one.type === 'emoji'))) ?? [];
      if (letters.length === 0) return drawings;
      try {
        const fonts = await h.googleFonts({
          families: notoFamiliesFor(letters, cardText).flatMap((name) => [
            { name, weight: 400 },
            { name, weight: 600 },
          ]),
          text: letters.join(''),
          ...reach,
        });
        return [
          ...drawings,
          ...fonts.map((font) => ({ type: 'font' as const, font: { ...font, optional: true } })),
        ];
      } catch {
        whole = false;
        return drawings;
      }
    },
  });
  return { bytes, whole };
}
