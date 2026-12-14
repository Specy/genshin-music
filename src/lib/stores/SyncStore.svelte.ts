import { on } from 'svelte/events';
import { browserDevice } from '$lib/sync/browserDevice';
import { browserPage } from '$lib/sync/browserPage';
import { SIGNED_OUT_STATE, SyncEngine, type SyncState } from '$lib/sync/engine';
import { listenToLibrary } from '$lib/sync/hooks';
import { indexedDbSyncMemory, syncDatabaseName } from '$lib/sync/indexedDbMemory';
import { watchFirstRead } from '$lib/sync/firstReadWatch';
import { UPLOAD_FORM } from '$lib/sync/serviceSong';
import type { MusicService } from '$lib/sync/service';
import { broadcastTabs, sharedLock } from '$lib/sync/tabs';
import { heardSession, music } from '$lib/music/switch.svelte';
import { hearTabs } from '$lib/music/library/publishedChanges.svelte';
import { changedElsewhereOf } from '$lib/music/songGuard';
import { asyncConfirm } from '$stores/AsyncPromptStore.svelte';
import { mark } from '$lib/telemetry';
import { logger } from '$stores/LoggerStore.svelte';
import { logsStore } from '$stores/LogsStore.svelte';
import { refusalCause, songRefusalText } from '$lib/music/refusals';
import { keyOf, NO_KEY } from '$i18n/keyOf';
import { waitOf } from '$lib/music/messages';
import { language, t } from '$i18n/binding.svelte';
import { library } from '$core/Services/library';
import type { StorageState, StorageStatus } from '$core/Services/Database/songStorage';

/**
 * Sync as the interface reads it: the engine's state, and the engine whose calls the interface
 * makes. The switch (src/lib/music/switch.svelte.ts) starts it when it is on; until then `state`
 * stays signed out and `engine` null.
 */
class SyncStore {
  state: SyncState = $state.raw(SIGNED_OUT_STATE);
  engine: SyncEngine | null = null;
  private stopAll: (() => void) | null = null;
  /** Whether the person is being asked to reload (replaced). */
  private asking = false;
  /** The folders set aside that this tab has said, while they stay set aside. */
  private readonly saidFolders = new Set<string>();
  /**
   * Who waits for sync to start (whenStarted): told the engine once one is made, and null once sync
   * can no longer start (stop, or storage `failed` or `newer` before it was ready).
   */
  private readonly starting: ((engine: SyncEngine | null) => void)[] = [];
  /** Whether a run of the switch will start sync once storage is ready (expect), until a stop. */
  private expected = false;
  /**
   * Whether storage has been ready since the run expected sync: the run then starts it (start.ts),
   * whatever storage does in the moment before, so that a failure then is no answer to a wait.
   */
  private readyInRun = false;
  /** The songs' storage, whose state says whether sync can still start. */
  private readonly storage: StorageStatus;

  constructor(storage: StorageStatus = library.status) {
    this.storage = storage;
    // For as long as the page, as the one store is. Heard before the run's own wait for `ready`
    // (libraryReady), which goes on a moment later.
    storage.watch((state) => {
      if (state === 'ready' && this.expected) this.readyInRun = true;
      if (!this.canStart()) this.tell(null);
    });
  }

  /** Whether sync can still start in this run: expected, and storage not past it. */
  private canStart(): boolean {
    if (!this.expected) return false;
    return this.readyInRun || canStartLater(this.storage.state);
  }

  /**
   * The engine, at once while sync runs, otherwise once it starts: sync starts only once the songs'
   * storage is ready (src/lib/music/start.ts, plan R16), and the account is there before it. Null,
   * at once or as soon as it is so, when sync cannot start: no run of the switch expects it (none,
   * or stopped), or storage has failed (until Try again) or a newer build changed it before it was
   * ready in this run. Each wait is asked again from scratch:
   * one answered null never answers again.
   */
  whenStarted = (): Promise<SyncEngine | null> => {
    const engine = this.engine;
    if (engine !== null) return Promise.resolve(engine);
    if (!this.canStart()) return Promise.resolve(null);
    return new Promise((resolve) => this.starting.push(resolve));
  };

  /** A run of the switch has started, which starts sync once storage is ready (whenStarted waits). */
  expect = () => {
    this.expected = true;
    this.readyInRun = this.storage.state === 'ready';
  };

  /** Answers every wait for sync to start with `engine`, once. */
  private tell(engine: SyncEngine | null): void {
    for (const waiting of this.starting.splice(0)) waiting(engine);
  }

  /** Says once each folder the Account would not keep, which stays on this device. */
  private sayRefusedFolders(state: SyncState): void {
    for (const id of this.saidFolders)
      if (!state.refusedFolders.some((folder) => folder.id === id)) this.saidFolders.delete(id);
    for (const folder of state.refusedFolders) {
      if (this.saidFolders.has(folder.id)) continue;
      this.saidFolders.add(folder.id);
      logger.warn(t('toast:folder_kept_here'), t('places:folder_not_taken', { name: folder.name }));
    }
  }

  /**
   * A newer build of the App took the memory of sync over in another tab, or a call was refused
   * since: this tab writes no song through sync from then on, and the person is asked to reload,
   * in the App's words for a new version. Sync stays the one the App's writes of songs go through,
   * so that none goes round it; it reads and sends nothing more.
   */
  private replaced = async (engine: SyncEngine) => {
    engine.stop();
    if (this.asking) return;
    this.asking = true;
    try {
      if (await asyncConfirm(t('logs:update_available'), false)) window.location.reload();
    } finally {
      this.asking = false;
    }
  };

  /**
   * Starts sync against `service` in this tab, for the App's database named `storageId`: the
   * game's, or the demo's apart from it (src/lib/music/demoChoice.ts).
   */
  /** `signInReturned`: the App opened at the return of a sign-in, which the engine asks about. */
  start = async (service: MusicService, storageId: string, signInReturned = false) => {
    this.halt();
    this.expected = true;
    const tabs = broadcastTabs(`${storageId}-sync`);
    const lockNames = [`${storageId}-sync`, `${storageId}-sync-songs`] as const;
    const memory = indexedDbSyncMemory(syncDatabaseName(storageId), {
      replaced: () => void this.replaced(engine),
    });
    const engine: SyncEngine = new SyncEngine({
      service,
      memory,
      device: browserDevice(),
      lock: sharedLock(lockNames[0]),
      songLock: sharedLock(lockNames[1]),
      tabs: tabs?.sync,
      // Hidden, the page sends what waits and stops its timed reads; shown again, it reads when
      // the last read is old (ADR-0025).
      page: browserPage(),
      // Each song sync could not save goes on the Error logs page, with its cause, whether or
      // not a toast said it: most are met by a pass that no one is watching. By the key of the
      // words the person would read and the refusal's code: never the song's name or ID.
      refused: (song, refusal) =>
        logsStore.capture(
          syncLine(
            'SyncRefusal',
            `${keyOf(songRefusalText(refusal, song.name, this.state.allowance)) ?? NO_KEY} ${refusalCause(refusal)}`
          ),
          { source: 'sync', report: false }
        ),
    });
    // A start that does not read the device's memory says what it waits on, on the Error logs
    // page: the stall leaves "Loading…" and waiting editors, and no other word of it
    // (src/lib/sync/firstReadWatch.ts). Sent as an Error Report too; the line that says the read
    // came after all is not.
    const firstRead = watchFirstRead({
      read: () => engine.stateRead,
      waiting: () => memory.waiting(),
      lockNames,
      say: (message, stalled) => {
        // The mark first: the report made of the line carries it in its trail.
        if (stalled) mark('sync.start.slow');
        logsStore.capture(syncLine('SyncStart', message), { source: 'sync', report: stalled });
      },
    });
    const unsubscribe = engine.subscribe((state) => {
      this.state = state;
      music.signedIn = state.session.kind === 'signed-in';
      heardSession(state.session);
      music.sessionRead = engine.stateRead;
      music.changedElsewhere = changedElsewhereOf(state, music.changedElsewhere);
      this.sayRefusedFolders(state);
      firstRead.heard();
    });
    const stopListening = listenToLibrary(engine);
    const stopHearing = hearTabs(tabs?.published ?? null);
    const stopOnline = on(window, 'online', () => void engine.nudge());
    this.engine = engine;
    this.tell(engine);
    this.stopAll = () => {
      firstRead.stop();
      unsubscribe();
      stopListening();
      stopHearing();
      stopOnline();
      engine.stop();
    };
    await engine.start(signInReturned);
    if (this.engine === engine) await this.retryOncePerUploadForm(engine, storageId);
  };

  /**
   * Once for each form of what sync sends (UPLOAD_FORM), the songs the service did not read as a
   * song are sent again: songs refused before this build sent them in the current format, or
   * before a new format (ADR-0024), go up by themselves. Where the device keeps no note of it, at
   * every start.
   */
  private async retryOncePerUploadForm(engine: SyncEngine, storageId: string): Promise<void> {
    const key = `${storageId}-sync-upload-form`;
    let seen: string | null = null;
    try {
      seen = localStorage.getItem(key);
    } catch {
      // No storage here: sent again at every start, which is only a few calls.
    }
    if (seen === UPLOAD_FORM) return;
    await engine.retryUnreadSongs();
    try {
      localStorage.setItem(key, UPLOAD_FORM);
    } catch {
      // As above.
    }
  }

  /**
   * Sends now what waits to go to the Account, of the song `id` alone when given, as pressing Save
   * or closing a song asks (ADR-0025). Nothing is called when nothing waits, or sync is not running.
   */
  sendNow = (id?: string): void => {
    this.engine?.sendNow(id).catch((error: unknown) => console.error('sync', error));
  };

  /** Whether a press of "Sync now" is under way in this tab, from the press until its pass ends. */
  syncingByHand = $state(false);

  /**
   * "Sync now": reads the Account and sends every edit that waits, even within the wait after no
   * answer (SyncEngine.syncByHand). Synced, the time the line shows moves to now and nothing more
   * is said; a toast says why it was not.
   */
  syncByHand = async (): Promise<void> => {
    const engine = this.engine;
    if (engine === null || this.syncingByHand) return;
    this.syncingByHand = true;
    try {
      await engine.syncByHand();
    } catch (error) {
      console.error('sync', error);
    } finally {
      if (this.engine === engine) this.syncingByHand = false;
    }
    if (this.engine !== engine) return;
    const { activity, session } = engine.state;
    if (session.kind !== 'signed-in') return;
    if (activity.limited && activity.retryAt !== null)
      logger.warn(
        t('toast:not_synced'),
        t('places:limited', {
          wait: waitOf(Math.max(1, (activity.retryAt - Date.now()) / 1000), language()),
        })
      );
    else if (activity.retryAt !== null)
      logger.warn(t('toast:not_synced'), t('account:sync_no_answer'));
  };

  /** Stops sync: what waits for it to start is answered null, and waits again only for a new run. */
  stop = () => {
    this.expected = false;
    this.readyInRun = false;
    this.halt();
    this.tell(null);
  };

  /** Stops the engine that runs, if any, and says nobody is signed in. */
  private halt(): void {
    this.syncingByHand = false;
    this.stopAll?.();
    this.stopAll = null;
    this.engine = null;
    this.state = SIGNED_OUT_STATE;
    music.signedIn = false;
    heardSession(SIGNED_OUT_STATE.session);
    music.sessionRead = false;
    music.changedElsewhere = new Set();
  }
}

/** Whether sync can still start with storage in `state`: not once it has failed, or is newer. */
function canStartLater(state: StorageState): boolean {
  return state !== 'failed' && state !== 'newer';
}

export const syncStore = new SyncStore();

/** A line of sync for the error log: named for what it is, its stack saying where it was raised. */
function syncLine(name: 'SyncRefusal' | 'SyncStart', message: string): Error {
  const line = new Error(message);
  line.name = name;
  return line;
}
