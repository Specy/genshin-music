import { on } from 'svelte/events';
import { browserDevice } from '$lib/sync/browserDevice';
import { SIGNED_OUT_STATE, SyncEngine, type SyncState } from '$lib/sync/engine';
import { listenToLibrary } from '$lib/sync/hooks';
import { indexedDbSyncMemory, syncDatabaseName } from '$lib/sync/indexedDbMemory';
import type { MusicService } from '$lib/sync/service';
import { broadcastTabs, sharedLock } from '$lib/sync/tabs';
import { music } from '$lib/music/switch.svelte';

/**
 * Sync as the interface reads it: the engine's state, and the engine whose calls the interface
 * makes. The switch (src/lib/music/switch.svelte.ts) starts it when it is on; until then `state`
 * stays signed out and `engine` null.
 */
class SyncStore {
  state: SyncState = $state.raw(SIGNED_OUT_STATE);
  engine: SyncEngine | null = null;
  private stopAll: (() => void) | null = null;

  /**
   * Starts sync against `service` in this tab, for the App's database named `storageId`: the
   * game's, or the demo's apart from it (src/lib/music/demoChoice.ts).
   */
  start = async (service: MusicService, storageId: string) => {
    this.stop();
    const engine = new SyncEngine({
      service,
      memory: indexedDbSyncMemory(syncDatabaseName(storageId)),
      device: browserDevice(),
      lock: sharedLock(`${storageId}-sync`),
      tabs: broadcastTabs(`${storageId}-sync`),
    });
    const unsubscribe = engine.subscribe((state) => {
      this.state = state;
      music.signedIn = state.session.kind === 'signed-in';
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
    music.signedIn = false;
  };
}

export const syncStore = new SyncStore();
