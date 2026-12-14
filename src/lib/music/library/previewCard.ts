/**
 * What the picture of a link preview shows, for a Published Song's page, an author's profile and a
 * Share Link's page, and the address that picture is fetched at (the music Apps' plan,
 * docs/superpowers/plans/2026-12-14-link-preview-images.md).
 *
 * A card holds exactly what is drawn and nothing else: a song's Downloads and Reviews are not on
 * its picture, so they are not in its card. The address carries a hash of the card. A page builds
 * the card from what it read and names the address in its `og:image`; the endpoint that draws the
 * picture builds the card again from its own read and answers only the address whose hash is the
 * card's now. So a change to anything drawn (a title, the author's name) gives the picture a new
 * address, which every platform fetches, and an address made up for a card that does not exist
 * draws nothing. The hash is no secret: it is compared, never trusted.
 *
 * A Share Link's read gives its song's title and its sharer and nothing of the song's notes, so its
 * card holds the song's version in their place: the endpoint works the song's facts out from its
 * file when it draws ($lib/server/previewShareFacts.ts), and a page never reads a file to name its
 * picture. A new version is a new address, whatever of the song changed.
 *
 * The cards hold data, not words: the level of a song's Complexity, not "Hard". The drawing
 * ($lib/server/previewImage.ts) writes the words, in English. A change to how a card is drawn
 * raises CARD_DESIGN, which is in every hash, so every picture is drawn again.
 */
import type {
  AuthorPage,
  Complexity,
  LibrarySongPage,
  ProfilePicture,
  ShareLinkPage,
} from '../contract';
import { LIBRARY_PATH } from './addresses';
import { shortDescription } from './structuredData';

/** Raised whenever a picture would come out different for the same card. */
export const CARD_DESIGN = 1;

/** How many of a song's instruments its picture names; the rest are counted. */
export const CARD_INSTRUMENTS = 2;

/** The three pictures, as the address names them. */
export const PREVIEW_KINDS = ['song', 'author', 'share'] as const;
export type PreviewKind = (typeof PREVIEW_KINDS)[number];

/** Who a picture names: a profile as the public library gives it. A hidden profile has no name and no picture. */
export interface CardPerson {
  readonly name: string | null;
  readonly handle: string;
  readonly picture: ProfilePicture | null;
}

/** What a picture shows of a song's notes: a Published Song's from the library's read, a shared song's from its file. */
export interface CardFacts {
  /** The first CARD_INSTRUMENTS of its instruments, each once, by the names its file gives. */
  readonly instruments: readonly string[];
  /** How many more instruments it has. */
  readonly moreInstruments: number;
  /** Its length in whole seconds, as the picture's clock shows it. */
  readonly lengthS: number;
  readonly complexity: Complexity;
}

/** A Published Song's picture. */
export interface SongPreviewCard extends CardFacts {
  readonly kind: 'song';
  readonly title: string;
  readonly artist: string | null;
  readonly author: CardPerson;
}

/** An author's picture. */
export interface AuthorPreviewCard {
  readonly kind: 'author';
  readonly author: CardPerson;
  /** Their description as one plain line, cut as a search result cuts it; '' for none. */
  readonly description: string;
}

/** A Share Link's picture. Its song's facts are no part of it: see CardFacts and the note above. */
export interface SharePreviewCard {
  readonly kind: 'share';
  /** Null until the service has let the title through its check: the picture then names no song. */
  readonly title: string | null;
  /** The sharer's handle, once their profile is public. */
  readonly handle: string | null;
  /** The song's version, which stands in the hash for everything the picture shows of its notes. */
  readonly version: number;
}

export type PreviewCard = SongPreviewCard | AuthorPreviewCard | SharePreviewCard;

function personOf(author: {
  readonly displayName: string | null;
  readonly handle: string;
  readonly picture: ProfilePicture | null;
}): CardPerson {
  return { name: author.displayName, handle: author.handle, picture: author.picture };
}

/** The facts a picture shows, from a song's instruments, length and Complexity. */
export function cardFacts(facts: {
  readonly instruments: readonly string[];
  readonly lengthMs: number;
  readonly complexity: Complexity;
}): CardFacts {
  const instruments = [...new Set(facts.instruments)];
  return {
    instruments: instruments.slice(0, CARD_INSTRUMENTS),
    moreInstruments: Math.max(0, instruments.length - CARD_INSTRUMENTS),
    lengthS: Math.max(0, Math.floor(facts.lengthMs / 1000)),
    complexity: facts.complexity,
  };
}

/** The card of a Published Song's page. */
export function songCard({ song }: Pick<LibrarySongPage, 'song'>): SongPreviewCard {
  return {
    kind: 'song',
    title: song.title,
    artist: song.artist,
    author: personOf(song.author),
    ...cardFacts(song.facts),
  };
}

/** The card of an author's profile. */
export function authorCard({ author }: Pick<AuthorPage, 'author'>): AuthorPreviewCard {
  return {
    kind: 'author',
    author: personOf(author),
    description: shortDescription(author.description),
  };
}

/** The card of a Share Link's page. */
export function shareCard(
  link: Pick<ShareLinkPage, 'title' | 'author' | 'version'>
): SharePreviewCard {
  return {
    kind: 'share',
    title: link.title,
    handle: link.author?.handle ?? null,
    version: link.version,
  };
}

/**
 * What a card's hash is made of: the design and every field drawn, in an order written out here, so
 * that the order a card's fields happen to be in never changes its hash.
 */
function drawn(card: PreviewCard): readonly unknown[] {
  const person = (who: CardPerson) => [who.name, who.handle, who.picture];
  switch (card.kind) {
    case 'song':
      return [
        card.title,
        card.artist,
        ...person(card.author),
        card.instruments,
        card.moreInstruments,
        card.lengthS,
        card.complexity,
      ];
    case 'author':
      return [...person(card.author), card.description];
    case 'share':
      return [card.title, card.handle, card.version];
  }
}

/** A hash's form in an address: what cardHash writes. */
export const CARD_HASH_PATTERN = /^[0-9a-z]{11}$/;

/**
 * A card's hash: 53 bits of its drawn fields (cyrb53), as eleven characters. Synchronous, so that a
 * page can name its picture as it renders. It tells versions of one card apart, among which two
 * falling together would only show the older picture; it guards nothing.
 */
export function cardHash(card: PreviewCard): string {
  const text = JSON.stringify([CARD_DESIGN, card.kind, ...drawn(card)]);
  let high = 0xdeadbeef;
  let low = 0x41c6ce57;
  for (let index = 0; index < text.length; index++) {
    const unit = text.charCodeAt(index);
    high = Math.imul(high ^ unit, 2654435761);
    low = Math.imul(low ^ unit, 1597334677);
  }
  high = Math.imul(high ^ (high >>> 16), 2246822507) ^ Math.imul(low ^ (low >>> 13), 3266489909);
  low = Math.imul(low ^ (low >>> 16), 2246822507) ^ Math.imul(high ^ (high >>> 13), 3266489909);
  const bits = 4294967296 * (2097151 & low) + (high >>> 0);
  return bits.toString(36).padStart(11, '0');
}

/** Where the pictures are, before the kind: under the library, which a build with no music service has none of. */
export const PREVIEW_PATH = `${LIBRARY_PATH}/preview`;

/**
 * The address of a card's picture: the App's own path, without the base path, as addresses.ts
 * writes them. `id` is the song's, the profile's or the Share Link's.
 */
export function previewPath(card: PreviewCard, id: string): string {
  return `${PREVIEW_PATH}/${card.kind}/${id}/${cardHash(card)}.jpg`;
}

/** The kind an address names, or null. */
export function readPreviewKind(value: string | undefined | null): PreviewKind | null {
  return PREVIEW_KINDS.find((kind) => kind === value) ?? null;
}

/** The hash an address names (its last part, `<hash>.jpg` or the hash alone), or null for another form. */
export function readCardHash(value: string | undefined | null): string | null {
  const hash = value?.replace(/\.jpg$/, '') ?? '';
  return CARD_HASH_PATTERN.test(hash) ? hash : null;
}
