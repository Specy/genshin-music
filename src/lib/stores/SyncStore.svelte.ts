import { on } from 'svelte/events';
import { APP_NAME } from '$core/legacyConfig';
import { browserDevice } from '$lib/sync/browserDevice';
import { SIGNED_OUT_STATE, SyncEngine, type SyncState } from '$lib/sync/engine';
import { listenToLibrary } from '$lib/sync/hooks';
import { indexedDbSyncMemory, syncDatabaseName } from '$lib/sync/indexedDbMemory';
import type { MusicService } from '$lib/sync/service';
import { broadcastTabs, sharedLock } from '$lib/sync/tabs';

/**
 * Sync as the interface reads it: the engine's state, and the engine whose calls the interface
 * makes. Nothing starts it yet: the music App Service's client is wired in later, and until then
 * `state` stays signed out and `engine` null.
 */
class SyncStore {
  state: SyncState = $state.raw(SIGNED_OUT_STATE);
  engine: SyncEngine | null = null;
  private stopAll: (() => void) | null = null;

  /** Starts sync against `service` for this game, in this tab. */
  start = async (service: MusicService) => {
    this.stop();
    const engine = new SyncEngine({
      service,
      memory: indexedDbSyncMemory(syncDatabaseName(APP_NAME)),
      device: browserDevice(),
      lock: sharedLock(`${APP_NAME}-sync`),
      tabs: broadcastTabs(`${APP_NAME}-sync`),
    });
    const unsubscribe = engine.subscribe((state) => {
      this.state = state;
    });
    const stopListening = listenToLibrary(engine);
    const stopOnline = on(window, 'online', () => void engine.nudge());
    this.engine = engine;
    this.stopAll = () => {
      unsubscribe();
      stopListening();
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
  };
}

export const syncStore = new SyncStore();
