/**
 * What an editor that holds a song open (the Composer, the VSRG Composer) asks of sync, so that a
 * save of it never writes over what anyone wrote meanwhile, and is never dropped (decision 0037 of
 * specy-services; the interface study, 6): it keeps the version it opened, and each save says which
 * version it was made from. With the switch off, or nobody signed in, an editor opens and saves as it
 * did before sync. What runs while someone is signed in (./editorSync.svelte.ts) is imported when it
 * is needed, and is there by then: the switch loads it before it is on (./start.ts). So no save waits
 * for code, which on a connection that does not answer never comes.
 */
import type { SerializedSong } from '$core/Songs/Song.svelte';
import type { SongLibrary } from '$core/Songs/songLibrary';
import type { OpenedSong } from '$lib/sync/engine';
import type { OpenedVersion } from '$lib/sync/rules';
import { keptIfGone } from './editorGone';
import { music } from './switch.svelte';
import { SaveTurns } from './saveTurns';

/** A song as an editor holds it, which a save writes, and which it holds anew after a save. */
export interface EditedSong {
  id: string | null;
  name: string;
  folderId: string | null;
  /** What it remembers of the Song Library: a copy remembers less than its original. */
  library: SongLibrary | undefined;
  serialize(): SerializedSong;
}

/**
 * A song's history of edits, as a save marks the position it wrote (UndoHistory's position and
 * markSavepoint): an edit made while the save is under way stays unsaved.
 */
export interface SavedHistory<P> {
  readonly position: P;
  markSavepoint(at: P): void;
}

/**
 * A save as an editor made it before sync, with the switch off or when EditorSession.save answers
 * false: `write` takes what it writes as it is called, and once it has ended `history` is marked
 * where it stood then, so that an edit made while the write was under way stays unsaved, as a save
 * through sync leaves it.
 */
export async function writtenAsBegun<P, T>(
  history: SavedHistory<P> | null,
  write: () => Promise<T>
): Promise<T> {
  const saving = history === null ? null : { position: history.position };
  const written = await write();
  if (history !== null && saving !== null) history.markSavepoint(saving.position);
  return written;
}

export interface EditorParts {
  /** The ID of the stored song the editor holds, or null for one never saved. */
  readonly songId: () => string | null;
  /** Whether the editor holds no unsaved change: a newer version may then take its place. */
  readonly clean: () => boolean;
  /** Puts `song`, a newer version of the one the editor holds, in its place, at `opened`. */
  readonly reload: (song: SerializedSong, opened: OpenedVersion) => void;
  /**
   * The editor goes on with the stored song `to` in place of `from`: a save went to a new song
   * (a copy, or a song kept as new because `from` is gone), which the page's address names from
   * then on.
   */
  readonly moved?: (from: string, to: string) => void;
  /**
   * Says in `serialized`, the song exactly as a save is about to write it, who last edited it and
   * when (./lastEditor.ts, stampSaved), and tells `song` the same. It may read and wait, and never
   * fails a save.
   */
  readonly stamp?: (song: EditedSong, serialized: SerializedSong) => Promise<void>;
}

/**
 * The address of a page that names the stored song `from` in its `songId` (the Composer's), once
 * the editor goes on with `to`: null when it names no such song, and stays as it is.
 */
export function addressNaming(address: URL, from: string, to: string): URL | null {
  if (address.searchParams.get('songId') !== from) return null;
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- an address handed back, never shown
  const next = new URL(address);
  next.searchParams.set('songId', to);
  return next;
}

/** Resolves once `ready` holds, read again as what it reads changes. */
function until(ready: () => boolean): Promise<void> {
  if (ready()) return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    const stop = $effect.root(() => {
      $effect(() => {
        if (done || !ready()) return;
        done = true;
        resolve();
        queueMicrotask(() => stop());
      });
    });
  });
}

/**
 * How long an open waits for sync to say who is signed in, on a device where nobody was when sync
 * last read it: the song is on the device alone then, and opens from it.
 */
export const OPEN_WAIT_MS = 4000;

/** Resolves once `ready` holds, or after `ms`. */
function within(ms: number, ready: () => boolean): Promise<void> {
  return Promise.race([until(ready), new Promise<void>((resolve) => setTimeout(resolve, ms))]);
}

/** A mark no write is given (SyncEngine's newMark has no "?"): any noted write is newer. */
export const UNKNOWN_MARK = '?';

/** The version of a song held with none known: its next save is kept apart from what is stored. */
export function unknownVersion(song: EditedSong): OpenedVersion {
  return {
    id: song.id ?? '',
    content: UNKNOWN_MARK,
    name: song.name,
    folderId: song.folderId,
    base: null,
  };
}

/** Whether sync has said who is signed in, or never will in this run. */
const sessionKnown = () => !music.on || music.failed || music.sessionRead;

/**
 * The song an editor holds, as sync knows it: made once in the editor's component, whose life its
 * following of sync shares. While the editor holds no unsaved change and a newer version of its song
 * comes, it is opened in its place, and said so.
 */
export class EditorSession {
  /** The version the editor holds its song at, or null while it holds none through sync. */
  opened: OpenedVersion | null = null;
  /**
   * The stored song as the editor read or last wrote it when it held it with no version (sync not
   * running yet, or nobody signed in): once sync runs, what the device holds is taken as the
   * version it holds only if it is this very song (editorSync.svelte.ts).
   */
  read: SerializedSong | null = null;
  readonly parts: EditorParts;
  /** The version being found for the song, while it is. */
  #settling: Promise<void> | null = null;
  /** The saves asked for, one at a time. */
  readonly #turns = new SaveTurns<EditedSong, boolean>();
  /** The stored song the editor shows, by ID, for letting go of it (#shows). */
  #shown: string | null = null;

  constructor(parts: EditorParts) {
    this.parts = parts;
    // The editor closes: its song goes to the Account now, if an edit of it waits. The editor saved
    // before it was let close (the Composer's prepareToLeave), so the last save is in what goes.
    $effect(() => () => this.#shows(null));
    $effect(() => {
      if (!music.on || !music.signedIn) return;
      let stopped = false;
      let stop = () => {};
      import('./editorSync.svelte').then(
        (part) => {
          if (!stopped) stop = part.follow(this);
        },
        (error: unknown) => console.error('music: the editor does not follow sync', error)
      );
      return () => {
        stopped = true;
        stop();
      };
    });
  }

  /**
   * Sends the stored song `id` to the Account now if an edit of it waits, as pressing Save asks
   * (ADR-0025). Nothing is called when nothing waits, the switch is off or nobody is signed in.
   */
  sendNow(id: string | null): void {
    if (id === null || !music.on || !music.signedIn) return;
    import('./editorSync.svelte').then(
      (part) => part.sendNow(id),
      (error: unknown) => console.error('music: sending the song', error)
    );
  }

  /**
   * The editor shows the stored song `id` now, or none: the song it showed before, if another, goes
   * to the Account now if an edit of it waits. The editor saved it before it went on (the Composer's
   * loadSong and createNewSong), so that save is in what goes.
   */
  #shows(id: string | null): void {
    const before = this.#shown;
    this.#shown = id;
    if (before !== id) this.sendNow(before);
  }

  /** Whether a save of the song `id` asks sync first (save): with the switch on, a stored song. */
  tracks(id: string | null): boolean {
    return music.on && id !== null;
  }

  /**
   * Reads the stored song `id` to open it, with the version it opens, which the editor holds once
   * it shows the song (hold); null when the device has no such song, or nobody is signed in, or
   * sync does not say in time on a device where nobody was (OPEN_WAIT_MS). The editor then opens the
   * device's own copy, and should someone be signed in after all, that copy is given its version
   * later, only while the device holds the very song the editor read (settle).
   */
  async open(id: string): Promise<OpenedSong | null> {
    if (!music.on) return null;
    await (music.signedOutBefore ? within(OPEN_WAIT_MS, sessionKnown) : until(sessionKnown));
    if (!music.on || !music.signedIn) return null;
    const part = await import('./editorSync.svelte');
    return part.openSong(id);
  }

  /**
   * The editor shows a song now, opened at `opened`: null for one not opened through sync, which
   * is `read` when it is a stored song as the editor read it.
   */
  hold(opened: OpenedVersion | null, read: SerializedSong | null = null): void {
    this.opened = opened;
    this.read = opened === null ? read : null;
    this.#settling = null;
    this.#shows(opened?.id ?? read?.id ?? null);
  }

  /**
   * The editor wrote `song` as a new song, or wrote it whole itself: its version is what the device
   * holds now, which sync gives it while someone is signed in.
   */
  added(song: EditedSong): void {
    this.opened = null;
    this.read = null;
    this.#settling = null;
    this.#shows(song.id);
    const { id } = song;
    if (!music.on || id === null) return;
    if (!music.signedIn) this.read = song.serialize();
    if (music.signedIn || !sessionKnown()) void this.settle(id, true);
  }

  /**
   * Gives the editor's song `id`, held with no version, the version the device holds, once sync
   * runs: at once when `trust` (the editor has just written it), and otherwise only when the device
   * holds what the editor read (editorSync.svelte.ts). A second ask joins the first.
   */
  settle(id: string, trust = false): Promise<void> {
    if (this.#settling !== null) return this.#settling;
    const settling = until(sessionKnown)
      .then(async () => {
        if (!music.on || !music.signedIn) return;
        const part = await import('./editorSync.svelte');
        await part.settle(this, id, trust);
      })
      .catch((error: unknown) => console.error('music: the version of an open song', error))
      .finally(() => {
        if (this.#settling === settling) this.#settling = null;
      });
    this.#settling = settling;
    return settling;
  }

  /**
   * Saves `song` through sync, from the version the editor holds it at, and answers true once it is
   * saved, kept apart or kept as a Local Song, each said, `history` marked at what was saved; false
   * when the editor saves as it did before sync: the switch off, or nobody signed in. With the switch
   * on, a song no longer stored (taken off at a sign-out, or every song deleted) is kept as a new
   * song only on this device, and said, whoever is signed in. A save waits until sync can say: who
   * is signed in, and the version of a song the editor opened before sync ran.
   *
   * One save at a time: a save asked for while one is under way begins once it has ended, and a
   * second ask before it began joins it. Each takes what it writes, where the history stands and
   * the version it is made from at the moment it begins writing, together, so that it writes the
   * newest content from the version the one before it left.
   */
  save<P>(song: EditedSong, history: SavedHistory<P> | null = null): Promise<boolean> {
    if (!music.on || song.id === null) return Promise.resolve(false);
    return this.#turns.ask(song, () => this.#saveNow(song, history));
  }

  async #saveNow<P>(song: EditedSong, history: SavedHistory<P> | null): Promise<boolean> {
    await until(sessionKnown);
    const asked = song.id;
    if (!music.on || asked === null) return false;
    if (music.signedIn && this.opened?.id !== asked) {
      await this.settle(asked);
      // Still none (its song gone before sync could give it one): a version no write has, so that
      // the save is kept apart from whatever the device holds, never written over it.
      if (music.signedIn && this.opened?.id !== asked && song.id === asked)
        this.opened = unknownVersion(song);
    }
    if (this.opened === null || this.opened.id !== asked)
      return this.#withoutVersion(song, history);
    let part: typeof import('./editorSync.svelte');
    try {
      part = await import('./editorSync.svelte');
    } catch (error) {
      // Saved as before sync rather than not at all.
      console.error('music: the editor saves without sync', error);
      return false;
    }
    // What is written, where the history stands and the version it is made from are taken
    // together, here: nothing is taken later, whatever is edited before the write ends. Only the
    // stamp waits, which says of these very notes who last edited them.
    const { opened } = this;
    const { id } = song;
    if (opened === null || id === null || opened.id !== id)
      return this.#withoutVersion(song, history);
    const serialized = song.serialize();
    const saving = history === null ? null : { position: history.position };
    await this.parts.stamp?.(song, serialized);
    const next = await part.saveEdited(song, serialized, opened, this.parts.moved);
    if (this.opened === opened) this.opened = next;
    if (history !== null && saving !== null) history.markSavepoint(saving.position);
    return true;
  }

  /**
   * A save of a song the editor holds with no version (nobody signed in, or its song gone before
   * sync could give it one): false, for the editor's own save as before sync, while the song is
   * stored; and while it is not, it is kept as a new song only on this device, and said.
   */
  async #withoutVersion<P>(song: EditedSong, history: SavedHistory<P> | null): Promise<boolean> {
    const from = song.id;
    if (from === null) return false;
    const saving = history === null ? null : { position: history.position };
    const serialized = song.serialize();
    await this.parts.stamp?.(song, serialized);
    const kept = await keptIfGone(song, serialized);
    if (kept === null) {
      if (!music.signedIn) this.read = serialized;
      return false;
    }
    this.added(song);
    this.parts.moved?.(from, kept);
    if (history !== null && saving !== null) history.markSavepoint(saving.position);
    return true;
  }
}
