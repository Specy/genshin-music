/**
 * What one of the person's songs says of who it is by and who edited it, as a row of the Songs
 * panel shows it under the song's name and as the panel's filter by who last edited keeps it: the
 * Published Song a Download was taken from and its author, whether the person published the song,
 * and who changed its notes last (ADR 0027). One rule, with no state: everything it needs is
 * passed in, read by the panel once for all its rows (library/ownDownloads.svelte.ts).
 *
 * Who edited a song, in this order:
 *
 * 1. The last change of its notes was made on this device while nobody was signed in: its
 *    `updatedAt` is one this device remembers (editorIdentity.ts, signedOutEdits). That is the
 *    person, as they are the one at the device.
 * 2. The song names a Last Editor: the person when it is them, another person otherwise. On a
 *    Download with a Library Receipt, only once the Notes Fingerprint the Last Editor left differs
 *    from the receipt's: a file from the Song Library never names an editor, so one whose notes are
 *    the version's is no edit, and this needs no reading of the notes.
 * 3. A Download with a receipt whose notes are no longer the version's (the unedited check,
 *    library/unedited.svelte.ts): someone changed it, not known who. The check is not used for a
 *    Download with no receipt: it answers "edited" whenever the version's file is not kept on the
 *    device, which would call an untouched Download edited.
 * 4. Otherwise nobody.
 *
 * "The person" is the profile signed in now; while nobody is signed in, any profile this device
 * remembers having signed in.
 */
import type { LastEditor } from '$core/Songs/songHistory';
import type { PublishedSongSource, SongLibrary } from '$core/Songs/songLibrary';

/** What a song says of itself that the rule reads, as the panel read it from the stored song. */
export interface CreditedSong {
  /** What the song remembers of the Song Library, as readSongLibrary reads it. */
  readonly library: SongLibrary | undefined;
  readonly editedBy: LastEditor | undefined;
  readonly updatedAt: number | undefined;
}

/** Who "you" are on this device, as the rule counts edits as the person's own. */
export interface EditorsHere {
  /** The profile signed in now, or null while nobody is. */
  readonly signedIn: string | null;
  /** The profiles this device remembers having signed in: counted only while nobody is signed in. */
  readonly remembered: ReadonlySet<string>;
  /** The moments of the note-changing saves this device made while nobody was signed in. */
  readonly signedOutEdits: ReadonlySet<number>;
}

/** A person as the row names them: their handle and name as the song holds them, each when it does. */
export interface CreditedPerson {
  readonly handle?: string;
  readonly name?: string;
}

/** Who changed a song's notes last, as far as the song and this device tell. */
export type EditedBy =
  | { readonly kind: 'you' }
  | ({ readonly kind: 'other' } & CreditedPerson)
  | { readonly kind: 'unknown' };

/** The Published Song a Download was taken from, and its author when its receipt names them. */
export interface DownloadedFrom extends PublishedSongSource {
  readonly author: { readonly handle: string; readonly name: string | null } | null;
}

export interface SongCredits {
  /** The Published Song a Download was taken from; null for a song that is no Download. */
  readonly from: DownloadedFrom | null;
  /** Whether the song remembers being published by the person (`publishedAs`). */
  readonly publishedByYou: boolean;
  /** Who changed its notes last; null when nobody did that the song or the device knows of. */
  readonly edited: EditedBy | null;
}

/** What a song with nothing to say answers. */
export const NO_CREDITS: SongCredits = { from: null, publishedByYou: false, edited: null };

/** Whether the profile `id` is the person, by `here`. */
function isYou(id: string, here: EditorsHere): boolean {
  return here.signedIn !== null ? id === here.signedIn : here.remembered.has(id);
}

/**
 * What the song says of who it is by and who edited it. `unedited` is the unedited check's answer
 * for the song (true, false, or undefined while it is not known), read only for a Download with a
 * receipt.
 */
export function songCredits(
  song: CreditedSong,
  here: EditorsHere,
  unedited: boolean | undefined
): SongCredits {
  const receipt = song.library?.receipt;
  const source = receipt?.song ?? song.library?.downloadedFrom;
  const from: DownloadedFrom | null =
    source === undefined
      ? null
      : {
          id: source.id,
          version: source.version,
          author:
            receipt === undefined
              ? null
              : { handle: receipt.author.handle, name: receipt.author.name },
        };
  return {
    from,
    publishedByYou: song.library?.publishedAs !== undefined,
    edited: editedOf(song, here, unedited),
  };
}

function editedOf(
  song: CreditedSong,
  here: EditorsHere,
  unedited: boolean | undefined
): EditedBy | null {
  if (song.updatedAt !== undefined && here.signedOutEdits.has(song.updatedAt))
    return { kind: 'you' };
  const receipt = song.library?.receipt;
  const editor = song.editedBy;
  if (editor !== undefined && (receipt === undefined || editor.notes !== receipt.notes)) {
    if (isYou(editor.id, here)) return { kind: 'you' };
    return {
      kind: 'other',
      ...(editor.handle !== undefined && { handle: editor.handle }),
      ...(editor.name !== undefined && { name: editor.name }),
    };
  }
  if (receipt !== undefined && unedited === false) return { kind: 'unknown' };
  return null;
}

/** What the line under a row's name says first, by its glyph; none for a song with nothing to say. */
export type CreditsLine = 'published' | 'library' | 'edited';

/**
 * The line a row shows for a song: "Published by you" for a song the person published (a Download
 * of their own Published Song included, never "by" themselves), its author for any other Download,
 * who edited it for any other song the person or another person changed last, and none otherwise.
 */
export function creditsLine(credits: SongCredits): CreditsLine | null {
  if (credits.publishedByYou) return 'published';
  if (credits.from !== null) return 'library';
  if (credits.edited !== null && credits.edited.kind !== 'unknown') return 'edited';
  return null;
}

/** How the row names a person: their name, or their handle where they have none; null for neither. */
export function shownName(person: {
  readonly handle?: string;
  readonly name?: string | null;
}): string | null {
  return person.name ?? person.handle ?? null;
}
