import { on } from 'svelte/events';
import { browserDevice } from '$lib/sync/browserDevice';
import { browserPage } from '$lib/sync/browserPage';
import { SIGNED_OUT_STATE, SyncEngine, type SyncState } from '$lib/sync/engine';
import { listenToLibrary } from '$lib/sync/hooks';
import { indexedDbSyncMemory, syncDatabaseName } from '$lib/sync/indexedDbMemory';
import { UPLOAD_FORM } from '$lib/sync/serviceSong';
import type { MusicService } from '$lib/sync/service';
import { broadcastTabs, sharedLock } from '$lib/sync/tabs';
import { heardSession, music } from '$lib/music/switch.svelte';
import { hearTabs } from '$lib/music/library/publishedChanges.svelte';
import { changedElsewhereOf } from '$lib/music/songGuard';
import { asyncConfirm } from '$stores/AsyncPromptStore.svelte';
import { logger } from '$stores/LoggerStore.svelte';
import { logsStore } from '$stores/LogsStore.svelte';
import { refusalDetail, songRefusalText } from '$lib/music/refusals';
import { t } from '$i18n/binding.svelte';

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
  /** Who waits for sync to start (whenStarted), told once an engine is made. */
  private readonly starting: ((engine: SyncEngine) => void)[] = [];

  /**
   * The engine, at once while sync runs, otherwise once it starts: sync starts only once the songs'
   * storage is ready (src/lib/music/start.ts, plan R16), and the account is there before it.
   */
  whenStarted = (): Promise<SyncEngine> => {
    const engine = this.engine;
    if (engine !== null) return Promise.resolve(engine);
    return new Promise((resolve) => this.starting.push(resolve));
  };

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
    this.stop();
    const tabs = broadcastTabs(`${storageId}-sync`);
    const engine: SyncEngine = new SyncEngine({
      service,
      memory: indexedDbSyncMemory(syncDatabaseName(storageId), {
        replaced: () => void this.replaced(engine),
      }),
      device: browserDevice(),
      lock: sharedLock(`${storageId}-sync`),
      songLock: sharedLock(`${storageId}-sync-songs`),
      tabs: tabs?.sync,
      // Hidden, the page sends what waits and stops its timed reads; shown again, it reads when
      // the last read is old (ADR-0025).
      page: browserPage(),
      // Each song sync could not save goes on the Error logs page, with its cause, whether or
      // not a toast said it: most are met by a pass that no one is watching.
      refused: (song, refusal) =>
        logsStore.addLog({
          message: `${songRefusalText(refusal, song.name, this.state.allowance)}\n${refusalDetail(song.id, refusal)}`,
          source: 'sync',
          report: false,
        }),
    });
    const unsubscribe = engine.subscribe((state) => {
      this.state = state;
      music.signedIn = state.session.kind === 'signed-in';
      heardSession(state.session);
      music.sessionRead = engine.stateRead;
      music.changedElsewhere = changedElsewhereOf(state, music.changedElsewhere);
      this.sayRefusedFolders(state);
    });
    const stopListening = listenToLibrary(engine);
    const stopHearing = hearTabs(tabs?.published ?? null);
    const stopOnline = on(window, 'online', () => void engine.nudge());
    this.engine = engine;
    for (const waiting of this.starting.splice(0)) waiting(engine);
    this.stopAll = () => {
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

  stop = () => {
    this.stopAll?.();
    this.stopAll = null;
    this.engine = null;
    this.state = SIGNED_OUT_STATE;
    music.signedIn = false;
    heardSession(SIGNED_OUT_STATE.session);
    music.sessionRead = false;
    music.changedElsewhere = new Set();
  };
}

export const syncStore = new SyncStore();
