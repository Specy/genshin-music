import { on } from 'svelte/events';
import { browserDevice } from '$lib/sync/browserDevice';
import { browserPage } from '$lib/sync/browserPage';
import {
  SIGNED_OUT_STATE,
  SyncEngine,
  type PageVisibility,
  type SyncState,
} from '$lib/sync/engine';
import { listenToLibrary } from '$lib/sync/hooks';
import {
  indexedDbSyncMemory,
  syncDatabaseName,
  type WatchedMemory,
} from '$lib/sync/indexedDbMemory';
import { missedWrites, signedOutMark } from '$lib/sync/outsideMemory';
import { watchFirstRead } from '$lib/sync/firstReadWatch';
import { UPLOAD_FORM } from '$lib/sync/serviceSong';
import { BUILD_NUMBER } from '$lib/telemetry/config';
import { sayOutOfDate } from '$lib/music/outOfDate';
import type { MusicService } from '$lib/sync/service';
import { broadcastTabs, sharedLock } from '$lib/sync/tabs';
import { heardSession, music, startMusic } from '$lib/music/switch.svelte';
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
      const words = folder.retried ? 'places:folder_not_taken_yet' : 'places:folder_not_taken';
      logger.warn(t('toast:folder_kept_here'), t(words, { name: folder.name }));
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

  /** The memory the last start gave up on, until another start. */
  private givenUp: WatchedMemory | null = null;

  /**
   * The start gives up on `memory`, which does not answer: it fails (startMusic), so that the App goes
   * on without sync rather than wait, and says so with "Try again" in the account's place. Once the
   * database answers after all, and `page` is shown, it is tried again by itself: a phone that was
   * only slow is then as if nothing had happened.
   */
  private giveUp(memory: WatchedMemory, page: PageVisibility): void {
    this.givenUp = memory;
    const again = () => {
      // Not once the App was closed, or the person tried again meanwhile.
      if (this.givenUp !== memory || !music.failed) return;
      logsStore.capture(syncLine('SyncStart', 'sync: the memory of sync answers after all.'), {
        source: 'sync',
        report: false,
      });
      startMusic().catch((error: unknown) => console.error('music: the start again', error));
    };
    void memory.giveUp().then(() => {
      if (page.visible()) return again();
      const stop = page.onChange(() => {
        if (page.visible()) {
          stop();
          again();
        }
        return Promise.resolve();
      });
    });
  }

  /**
   * Starts sync against `service` in this tab, for the App's database named `storageId`: the
   * game's, or the demo's apart from it (src/lib/music/demoChoice.ts).
   */
  /** `signInReturned`: the App opened at the return of a sign-in, which the engine asks about. */
  start = async (service: MusicService, storageId: string, signInReturned = false) => {
    this.stop();
    this.givenUp = null;
    const page = browserPage();
    const signedOut = signedOutMark(storageId);
    // Someone comes back from signing in: no tab takes the device for signed out from here on, until
    // one reads that it is.
    if (signInReturned) signedOut.set(false);
    music.signedOutBefore = signedOut.holds();
    // Not `${storageId}-sync`, the channel of the builds before 2026-12-15. A copy of the App still
    // on one of them, hidden and stopped by the browser, starts reads of the memory on each message
    // it gets and can never end them, which holds every other copy's (src/lib/sync/tabs.ts). On
    // another name, nothing this build says reaches it; such a copy hears of what this one changed
    // only once it is loaded again, on this build.
    const tabs = broadcastTabs(`${storageId}-tabs`, page);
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
      page,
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
      missed: missedWrites(storageId),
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
        // Nobody was signed in when a tab last read who is, asked now as another tab may have read
        // since: the songs are on this device alone, and the App need not wait to write them. With
        // someone signed in it waits on (docs/bugs-backlog.md).
        if (stalled && signedOut.holds()) this.giveUp(memory, page);
      },
    });
    const unsubscribe = engine.subscribe((state) => {
      this.state = state;
      if (engine.stateRead) signedOut.set(state.session.kind === 'signed-out');
      music.signedIn = state.session.kind === 'signed-in';
      heardSession(state.session);
      music.sessionRead = engine.stateRead;
      music.changedElsewhere = changedElsewhereOf(state, music.changedElsewhere);
      this.sayRefusedFolders(state);
      // Only to someone who syncs: the App asks who is signed in by itself, which for someone signed
      // out asks nothing they want. What they do ask for says it as it is asked (clientService.ts).
      if (state.activity.outOfDate && state.session.kind !== 'signed-out') sayOutOfDate();
      firstRead.heard();
    });
    const stopListening = listenToLibrary(engine);
    const stopHearing = hearTabs(tabs?.published ?? null);
    const stopOnline = on(window, 'online', () => void engine.nudge());
    this.engine = engine;
    this.stopAll = () => {
      firstRead.stop();
      unsubscribe();
      stopListening();
      stopHearing();
      stopOnline();
      engine.stop();
    };
    await engine.start(signInReturned);
    if (this.engine === engine) await this.retryOncePerBuild(engine, storageId);
  };

  /**
   * Once for each build, and each form of what sync sends (UPLOAD_FORM, ADR-0024), what the service
   * refused or this device could not read is tried again (SyncEngine.retryRefused): the build may send
   * a song as the service takes it, or read a newer App's. Where the device keeps no note of it, at
   * every start.
   */
  private async retryOncePerBuild(engine: SyncEngine, storageId: string): Promise<void> {
    const key = `${storageId}-sync-upload-form`;
    const form = `${UPLOAD_FORM} ${BUILD_NUMBER}`;
    let seen: string | null = null;
    try {
      seen = localStorage.getItem(key);
    } catch {
      // No storage here: sent again at every start, which is only a few calls.
    }
    if (seen === form) return;
    await engine.retryRefused();
    try {
      localStorage.setItem(key, form);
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
    if (activity.outOfDate) logger.warn(t('toast:not_synced'), t('music:app_out_of_date'));
    else if (activity.limited && activity.retryAt !== null)
      logger.warn(
        t('toast:not_synced'),
        t('places:limited', {
          wait: waitOf(Math.max(1, (activity.retryAt - Date.now()) / 1000), language()),
        })
      );
    else if (activity.retryAt !== null)
      logger.warn(t('toast:not_synced'), t('account:sync_no_answer'));
  };

  stop = () => {
    this.syncingByHand = false;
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

/** A line of sync for the error log: named for what it is, its stack saying where it was raised. */
function syncLine(name: 'SyncRefusal' | 'SyncStart', message: string): Error {
  const line = new Error(message);
  line.name = name;
  return line;
}
