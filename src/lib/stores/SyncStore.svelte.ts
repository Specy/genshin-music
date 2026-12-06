import { on } from 'svelte/events';
import { browserDevice } from '$lib/sync/browserDevice';
import { SIGNED_OUT_STATE, SyncEngine, type SyncState } from '$lib/sync/engine';
import { listenToLibrary } from '$lib/sync/hooks';
import { indexedDbSyncMemory, syncDatabaseName } from '$lib/sync/indexedDbMemory';
import type { MusicService } from '$lib/sync/service';
import { broadcastTabs, sharedLock } from '$lib/sync/tabs';
import { heardSession, music } from '$lib/music/switch.svelte';
import { hearTabs } from '$lib/music/library/publishedChanges.svelte';
import { changedElsewhereOf } from '$lib/music/songGuard';
import { asyncConfirm } from '$stores/AsyncPromptStore.svelte';
import { logger } from '$stores/LoggerStore.svelte';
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

  /** Says once each folder the Account would not keep, which stays on this device. */
  private sayRefusedFolders(state: SyncState): void {
    for (const id of this.saidFolders)
      if (!state.refusedFolders.some((folder) => folder.id === id)) this.saidFolders.delete(id);
    for (const folder of state.refusedFolders) {
      if (this.saidFolders.has(folder.id)) continue;
      this.saidFolders.add(folder.id);
      logger.warn(t('places:folder_not_taken', { name: folder.name }), 8000);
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
  start = async (service: MusicService, storageId: string) => {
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
    this.stopAll = () => {
      unsubscribe();
      stopListening();
      stopHearing();
      stopOnline();
      engine.stop();
    };
    await engine.start();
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
