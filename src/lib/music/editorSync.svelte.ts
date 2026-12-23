/**
 * What runs of ./editorSession.svelte.ts while someone is signed in: an editor's song opened, saved
 * and followed through the sync engine, and what is said of it.
 */
import { untrack } from 'svelte';
import type { SerializedSong } from '$core/Songs/Song.svelte';
import { settingsService } from '$core/Services/SettingsService';
import { syncStore } from '$stores/SyncStore.svelte';
import { songsStore } from '$stores/SongsStore.svelte';
import { logger } from '$stores/LoggerStore.svelte';
import type { OpenedSong } from '$lib/sync/engine';
import type { OpenedVersion } from '$lib/sync/rules';
import { sameContent } from '$lib/sync/songFile';
import { t } from '$i18n/binding.svelte';
import { copyName } from './places';
import { UNKNOWN_MARK, type EditedSong, type EditorSession } from './editorSession.svelte';

/**
 * Sends the song `id` to the Account now if an edit of it waits, as the person pressing Save or the
 * editor letting go of it asks (ADR-0025): nothing is called when nothing waits.
 */
export function sendNow(id: string): void {
  syncStore.sendNow(id);
}

/** The stored song `id` with the version an editor opens it at; null with no song, or no sync. */
export async function openSong(id: string): Promise<OpenedSong | null> {
  const { engine } = syncStore;
  return engine === null ? null : engine.openSong(id);
}

/**
 * Saves `serialized`, the editor's `song` as it was when it was saved, from `opened`, and says
 * what became of it when it was not a plain save; the editor's song takes the name, folder and ID
 * it was written with, and a copy's memory of the Song Library, and `moved` hears that it goes on
 * with another song. Answers the version the editor holds from now on.
 */
export async function saveEdited(
  song: EditedSong,
  serialized: SerializedSong,
  opened: OpenedVersion,
  moved?: (from: string, to: string) => void
): Promise<OpenedVersion> {
  const { engine } = syncStore;
  if (engine === null) throw new Error('music: no sync to save through');
  const saved = await engine.saveEdited(serialized, opened, copyName);
  // As the App's own saves do, for the reminder to back up.
  settingsService.setLastStateEdit(Date.now());
  const next = saved.opened;
  // The editor holds what was written: the copy, when the save went to one, and the name and
  // folder given to the song meanwhile.
  song.id = next.id;
  song.name = next.name;
  song.folderId = next.folderId;
  // A copy forgets what its original was published as (songLibrary.ts): the next save does too.
  if (saved.kind === 'copied') song.library = saved.song.library;
  if (next.id !== opened.id) moved?.(opened.id, next.id);
  songsStore.showSaved(
    saved.kind === 'copied'
      ? saved.song
      : { ...serialized, id: next.id, name: next.name, folderId: next.folderId }
  );
  // The song's name as the editor shows it, which the person knows it by.
  const { name } = serialized;
  switch (saved.kind) {
    case 'saved':
      break;
    case 'kept-apart':
      logger.warn(t('toast:edited_elsewhere'), t('places:edit_kept_apart', { song_name: name }));
      break;
    case 'kept-local':
      logger.warn(t('toast:deleted_elsewhere'), t('places:edit_kept_local', { song_name: name }));
      break;
    case 'copied':
      if (saved.why === 'changed')
        logger.warn(
          t('toast:edits_copied'),
          t('places:edit_copied', { song_name: name, copy_name: saved.name })
        );
      else if (saved.why === 'deleted-elsewhere')
        logger.warn(
          t('toast:deleted_elsewhere'),
          t('places:edit_deleted_elsewhere', { song_name: name })
        );
      else if (saved.why === 'replaced')
        logger.warn(
          t('toast:edits_copied'),
          t('places:edit_kept_for_update', { copy_name: saved.name })
        );
      else logger.warn(t('toast:song_gone'), t('places:edit_gone', { song_name: name }));
      break;
  }
  return next;
}

/**
 * Gives `editor`'s song `id`, which it holds with no version, the version the device holds: when
 * `trust`, or when the device holds what the editor read (EditorSession.read), apart from a name
 * or folder given to it since; otherwise a version no write has, so that its next save is kept
 * apart from what the device holds, never written over it.
 */
export async function settle(editor: EditorSession, id: string, trust: boolean): Promise<void> {
  const { engine } = syncStore;
  if (engine === null) return;
  const before = editor.opened;
  const { read } = editor;
  const now = await engine.openSong(id, false);
  if (now === null || editor.parts.songId() !== id || editor.opened !== before) return;
  if (trust || (read !== null && read.id === id && sameContent(read, now.song))) {
    editor.hold(
      read === null ? now.opened : { ...now.opened, name: read.name, folderId: read.folderId }
    );
    return;
  }
  editor.hold({
    id,
    content: UNKNOWN_MARK,
    name: read?.name ?? now.opened.name,
    folderId: read?.folderId ?? now.opened.folderId,
    base: null,
  });
}

/**
 * Follows sync for `editor` until the answer is called: on every change, a song the editor holds
 * with no unsaved change, whose content was written since by anyone, is opened in its place and
 * said so; one held with no version is given one (settle).
 */
export function follow(editor: EditorSession): () => void {
  return $effect.root(() => {
    $effect(() => {
      void syncStore.state;
      untrack(() => void look(editor));
    });
  });
}

async function look(editor: EditorSession): Promise<void> {
  const { engine } = syncStore;
  const id = editor.parts.songId();
  if (engine === null || id === null) return;
  const before = editor.opened;
  if (before === null || before.id !== id) {
    await editor.settle(id);
    return;
  }
  if (!editor.parts.clean() || !(await engine.changedSince(before))) return;
  const newer = await engine.openSong(id);
  // Only while it is still the same song, opened at the same version, with no unsaved change.
  if (
    newer === null ||
    editor.parts.songId() !== id ||
    editor.opened !== before ||
    !editor.parts.clean()
  )
    return;
  editor.parts.reload(newer.song, newer.opened);
  logger.info(
    t('toast:newer_version_open'),
    t('places:edit_reloaded', { song_name: newer.song.name })
  );
}
