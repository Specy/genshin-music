/**
 * The choice between the two versions of a song changed on another device (the interface study,
 * 3.3; decision 0037 of specy-services): what the dialog (VersionChoice.svelte) shows, and the
 * person's pick, which the engine acts on only for the versions they were shown. Loaded only while
 * someone is signed in, through ./songGuard.ts, which every change to a marked song asks first,
 * and the mark and the status line, which open it.
 */
import { untrack } from 'svelte';
import { songService } from '$core/Services/SongService';
import { ComposedSong } from '$core/Songs/ComposedSong.svelte';
import { RecordedSong } from '$core/Songs/RecordedSong';
import { VsrgSong } from '$core/Songs/VsrgSong.svelte';
import type { SerializedSong } from '$core/Songs/Song.svelte';
import { syncStore } from '$stores/SyncStore.svelte';
import { logger } from '$stores/LoggerStore.svelte';
import { PickFailed, type HeldVersions, type SyncEngine } from '$lib/sync/engine';
import type { ConflictChoice } from '$lib/sync/rules';
import type { ProfileId } from '$lib/sync/service';
import { sameSong } from '$lib/sync/songFile';
import { t } from '$i18n/binding.svelte';
import { emit } from '$lib/telemetry';
import { dialogTurn } from './noticeDialogs.svelte';
import { copyName } from './places';
import { music } from './switch.svelte';

/**
 * How a choice ended: the person picked and the change they asked for may go on; they closed it;
 * or there was no longer anything to pick (picked in another tab, the song gone, signed out).
 */
export type ChoiceEnd = 'picked' | 'closed' | 'gone';

/** What tells two versions apart without listening, worked out on the device. */
export interface VersionSummary {
  /** How long it lasts, in seconds. */
  readonly lengthS: number;
  readonly notes: number;
  readonly tracks: number;
  /** Whether it can be listened to: a rhythm game chart is not. */
  readonly listenable: boolean;
}

/** A version's length, notes and tracks, or null for a song the App cannot read. */
export function summarize(song: SerializedSong): VersionSummary | null {
  let parsed: ReturnType<typeof songService.parseSong>;
  try {
    parsed = songService.parseSong(song);
  } catch {
    return null;
  }
  if (parsed instanceof VsrgSong) {
    const { tracks } = parsed;
    return {
      lengthS: parsed.duration / 1000,
      notes: tracks.reduce((sum, track) => sum + track.hitObjects.length, 0),
      tracks: tracks.length,
      listenable: false,
    };
  }
  // 0, not the default: the default puts 100 ms of silence before the first note.
  const recorded: RecordedSong = parsed instanceof ComposedSong ? parsed.toRecordedSong(0) : parsed;
  const endMs = recorded.notes.reduce((end, note) => Math.max(end, note.time + note.duration), 0);
  return {
    lengthS: endMs / 1000,
    notes: recorded.notes.length,
    tracks: recorded.instruments.length,
    listenable: true,
  };
}

/** The two versions as the dialog shows them. */
export interface ShownVersions {
  readonly versions: HeldVersions;
  readonly device: VersionSummary | null;
  readonly held: VersionSummary | null;
}

/** The choice open now, for one song. What it shows follows sync while it is open. */
export class OpenChoice {
  readonly id: string;
  shown: ShownVersions;
  /** Whether a pick is being made: the answers wait. */
  busy = $state(false);
  /** One of the two versions changed while the choice was open: it says so, showing them anew. */
  changed = $state(false);
  /** What had focus as it opened, which has it again once it closes. */
  readonly returnFocus: Element | null;
  readonly #engine: SyncEngine;
  readonly #resolve: (end: ChoiceEnd) => void;
  #reads = 0;
  #stop = () => {};
  /** Lets the App's own dialogs take their turn again (noticeDialogs.svelte.ts), once it closes. */
  readonly #release: () => void;

  constructor(
    id: string,
    first: ShownVersions,
    engine: SyncEngine,
    resolve: (end: ChoiceEnd) => void,
    release: () => void
  ) {
    this.id = id;
    this.shown = $state.raw(first);
    this.returnFocus = typeof document === 'undefined' ? null : document.activeElement;
    this.#engine = engine;
    this.#resolve = resolve;
    this.#release = release;
  }

  /** The song's name, as this device's version has it. */
  get name(): string {
    return this.shown.versions.device.song.name;
  }

  /**
   * Whether the choice still belongs to who is signed in: the same sync, and the Account the song is
   * synced for. Once it does not (signed out, another Account), it closes, and the change waiting on
   * it does not go on.
   */
  #current(): boolean {
    return stillFor(this.#engine, this.shown.versions.account);
  }

  /** Follows sync until it closes: the versions are read again on every change. */
  follow(): void {
    this.#stop = $effect.root(() => {
      $effect(() => {
        void syncStore.state;
        if (!this.#current()) {
          untrack(() => this.close('gone'));
          return;
        }
        untrack(() => void this.#read());
      });
    });
  }

  async #read(): Promise<void> {
    // A pick under way answers for itself: what it changes is not read as a change of its own.
    if (this.busy) return;
    const read = ++this.#reads;
    const versions = await this.#engine.versions(this.id);
    if (versionChoice.open !== this || read !== this.#reads || this.busy) return;
    if (!this.#current()) {
      this.close('gone');
      return;
    }
    if (versions === null) {
      logger.warn(
        t('toast:nothing_to_choose'),
        t('places:versions_gone', { song_name: this.name })
      );
      this.close('gone');
      return;
    }
    const before = this.shown.versions;
    if (sameVersions(before, versions)) return;
    this.changed = true;
    this.shown = shownOf(versions);
  }

  /** The person's pick, for the versions shown; the choice stays open when they changed since. */
  async pick(choice: ConflictChoice): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    // A read begun before the pick says nothing once it ends.
    this.#reads += 1;
    const { versions } = this.shown;
    try {
      const outcome = await this.#engine.resolveConflict(this.id, choice, copyName, {
        account: versions.account,
        song: versions.device.song,
        held: versions.held.version,
        edit: versions.edit,
      });
      if (versionChoice.open !== this) return;
      if (!this.#current()) {
        this.close('gone');
        return;
      }
      switch (outcome.kind) {
        case 'changed':
          this.changed = true;
          this.busy = false;
          await this.#read();
          return;
        case 'not-marked':
          logger.warn(
            t('toast:nothing_to_choose'),
            t('places:versions_gone', { song_name: this.name })
          );
          this.close('gone');
          return;
        case 'account-changed':
          logger.error(t('toast:account_changed'), t('places:versions_account_changed'));
          this.close('gone');
          return;
        case 'resolved':
          break;
      }
      emit('sync.conflict.resolved', { detail: choice });
      const name = this.name;
      if (choice === 'device')
        logger.success(t('toast:version_kept'), t('places:kept_device', { song_name: name }));
      else if (choice === 'account')
        logger.success(
          t('toast:version_kept'),
          t('places:kept_account', { song_name: versions.held.song.name })
        );
      else
        logger.success(
          t('toast:both_versions_kept'),
          t('places:kept_both', {
            song_name: versions.held.song.name,
            copy_name: copyName(name),
          })
        );
      // The change the person asked for goes on only for the song they meant: still on this
      // device, not marked again since, and for who is signed in still. The pick is done and said
      // whatever this finds: a failure here only keeps the change from going on.
      let still = false;
      try {
        still =
          (await this.#engine.onDevice(this.id)) &&
          (await this.#engine.versions(this.id)) === null &&
          this.#current();
      } catch (error) {
        console.error('music: after the pick of a version', error);
      }
      this.close(still ? 'picked' : 'gone');
    } catch (error) {
      console.error('music: the pick of a version failed', error);
      // What was done before the failure is said: a copy made, or the song replaced.
      if (error instanceof PickFailed && error.copy !== null)
        logger.error(
          t('toast:choice_not_saved'),
          t('places:versions_failed_copied', { song_name: this.name, copy_name: error.copy })
        );
      else if (error instanceof PickFailed && error.replaced)
        logger.error(
          t('toast:choice_not_saved'),
          t('places:versions_failed_replaced', { song_name: this.name })
        );
      else logger.error(t('toast:choice_not_saved'), t('places:versions_failed'));
    } finally {
      this.busy = false;
    }
  }

  close(end: ChoiceEnd): void {
    this.#stop();
    if (versionChoice.open === this) versionChoice.open = null;
    this.#release();
    this.#resolve(end);
  }
}

/** Whether `engine` is sync's still, with `account` signed in. */
function stillFor(engine: SyncEngine, account: ProfileId): boolean {
  const { session } = syncStore.state;
  return (
    music.on &&
    syncStore.engine === engine &&
    session.kind === 'signed-in' &&
    session.profile.id === account
  );
}

function sameVersions(a: HeldVersions, b: HeldVersions): boolean {
  return (
    a.account === b.account &&
    a.edit === b.edit &&
    a.held.version === b.held.version &&
    sameSong(a.device.song, b.device.song)
  );
}

function shownOf(versions: HeldVersions): ShownVersions {
  return {
    versions,
    device: summarize(versions.device.song),
    held: summarize(versions.held.song),
  };
}

class VersionChoice {
  /** The choice open now, or null. */
  open: OpenChoice | null = $state.raw(null);
}

export const versionChoice = new VersionChoice();

/** The choices being opened, by song: a second ask for one joins the first. */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping of the asks, never shown
const opening = new Map<string, Promise<ChoiceEnd>>();

/**
 * Opens the choice between the two versions of the song `id` (`name` names it until they are read)
 * and answers how it ended: 'picked' only once the person picked, and the song they meant is still
 * on this device and not marked again. A song with nothing to pick is said so, and 'gone'.
 */
export function chooseVersion(id: string, name: string): Promise<ChoiceEnd> {
  const already = opening.get(id);
  if (already !== undefined) return already;
  const choosing = openChoice(id, name).finally(() => opening.delete(id));
  opening.set(id, choosing);
  return choosing;
}

async function openChoice(id: string, name: string): Promise<ChoiceEnd> {
  const { engine } = syncStore;
  if (!music.on || engine === null) return 'gone';
  const versions = await engine.versions(id);
  if (versions !== null && !stillFor(engine, versions.account)) return 'gone';
  if (versions === null) {
    logger.warn(t('toast:nothing_to_choose'), t('places:versions_gone', { song_name: name }));
    return 'gone';
  }
  versionChoice.open?.close('closed');
  // Behind a report or the list for moving songs open now: it opens once they close, and the
  // versions are read again as it opens (OpenChoice.follow).
  const release = await dialogTurn(() => !stillFor(engine, versions.account));
  if (release === null) return 'gone';
  return new Promise<ChoiceEnd>((resolve) => {
    const open = new OpenChoice(id, shownOf(versions), engine, resolve, release);
    versionChoice.open = open;
    emit('sync.conflict.shown');
    open.follow();
  });
}
