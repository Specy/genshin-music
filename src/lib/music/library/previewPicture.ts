/**
 * The picture a link to a page of the Song Library shows (the music Apps' plan,
 * docs/superpowers/plans/2026-12-14-link-preview-images.md): a Published Song's, an author's and a
 * Share Link's own, drawn from its card (./previewCard.ts) by the App's Worker
 * ($lib/server/previewAnswer.ts), which each page names in its `og:image` through PageMetadata. A
 * page with nothing to picture yet (not read, not found, gone) names the Song Library's picture,
 * as every one of these pages did before.
 *
 * The address is on the origin the page was asked at, with the App's base path, and not on the
 * canonical origin the other pictures are named on ($lib/seo.ts, absoluteUrl): the picture is
 * drawn by the Worker that rendered the page, so Beta's pages name Beta's and a build under a
 * base path its own.
 */
import { DRAWN_PREVIEWS } from '$lib/env';
import { SHARE_IMAGES } from '$lib/seo';
import { appBase } from '$lib/utils/appPathname';
import type { AuthorPage, LibrarySongPage, ShareLinkPage } from '../contract';
import {
  authorCard,
  PREVIEW_PATH,
  previewPath,
  shareCard,
  songCard,
  type PreviewCard,
} from './previewCard';

/** The size and the format of every picture a link shows that is the App's own, drawn or not. */
export const SHARE_PICTURE = { width: 1200, height: 630, type: 'image/jpeg' } as const;

const OWN_PICTURES: ReadonlySet<string> = new Set(Object.values(SHARE_IMAGES));

/**
 * Whether `image`, as a page gives one to PageMetadata, is a picture of the App's own, of
 * SHARE_PICTURE's size and format: one of the pages' (SHARE_IMAGES) or one drawn here. A blog
 * post's header is neither, and states no size.
 */
export function isSharePicture(image: string): boolean {
  return OWN_PICTURES.has(image) || image.includes(`${PREVIEW_PATH}/`);
}

function pictureOf(card: PreviewCard | null, id: string | null, origin: string): string {
  if (!DRAWN_PREVIEWS || card === null || id === null) return SHARE_IMAGES.library;
  return `${origin}${appBase()}${previewPath(card, id)}`;
}

/** The picture of a Published Song's page, asked at `origin`; the Song Library's while it has no song. */
export function songPicture(page: Pick<LibrarySongPage, 'song'> | null, origin: string): string {
  return pictureOf(page === null ? null : songCard(page), page?.song.id ?? null, origin);
}

/** The picture of an author's profile, asked at `origin`; the Song Library's while it has no author. */
export function authorPicture(author: AuthorPage['author'] | null, origin: string): string {
  return pictureOf(author === null ? null : authorCard({ author }), author?.id ?? null, origin);
}

/** The picture of a Share Link's page, asked at `origin`; the Song Library's while it has no link. */
export function sharePicture(link: ShareLinkPage | null, origin: string): string {
  return pictureOf(link === null ? null : shareCard(link), link?.id ?? null, origin);
}
