/**
 * How the tabs of the app on one device keep out of each other's way: one lock, so that one tab at a
 * time talks to the service, and one channel on which a tab says that it changed something: what
 * sync remembers, or an Account's Published Songs. A hidden page hears the channel only once it is
 * shown again (keptWhileHidden).
 */
import type { PageVisibility } from './engine';

export interface SyncLock {
  /** Runs `task` once no other holder of the lock is running one. */
  run<T>(task: () => Promise<T>): Promise<T>;
}

/** A lock within one tab: what stands for the shared lock where the browser has none. */
export function inTabLock(): SyncLock {
  let last: Promise<unknown> = Promise.resolve();
  return {
    run<T>(task: () => Promise<T>): Promise<T> {
      const result = last.then(task, task);
      last = result.catch(() => undefined);
      return result;
    },
  };
}

/** A lock every tab of the app shares, by the browser's Web Locks, held until the task ends. */
export function sharedLock(name: string): SyncLock {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  if (locks === undefined) return inTabLock();
  return { run: (task) => locks.request(name, task) };
}

export interface TabChannel {
  /** Tells the other tabs that this one changed what sync remembers. */
  tell(): void;
  /** Calls `heard` when another tab tells; the answer stops listening. */
  listen(heard: () => void): () => void;
}

/** What a tab tells the others of an Account: that its Published Songs changed. */
export interface AccountTabSignal {
  tell(account: string): void;
  /** Calls `heard` with the Account another tab tells of; the answer stops listening. */
  listen(heard: (account: string) => void): () => void;
}

/** The Account a message on the channel tells of, or null for any other message. */
function publishedOf(message: unknown): string | null {
  if (typeof message !== 'object' || message === null || !('published' in message)) return null;
  return typeof message.published === 'string' ? message.published : null;
}

/**
 * What a page hears from the other tabs, kept back while the page is hidden: `heard` is called at
 * once on a page that is shown, and on a hidden one only when it is shown again, once for each
 * different thing it was told meanwhile. A hidden page must start nothing on a message. Chrome on
 * Android stops a hidden page (freezes it) and still runs its handler for each message; a read of
 * IndexedDB started there gets no answer and is never let go, and the next write to that store,
 * with every read after it, then waits in every other copy of the App until the stopped page is
 * closed (docs/bugs-backlog.md, "The Composer waits forever when the account start stalls").
 */
function keptWhileHidden<T>(page: PageVisibility, heard: (told: T) => void) {
  const kept = new Set<T>();
  const stop = page.onChange(() => {
    if (page.visible()) {
      const told = [...kept];
      kept.clear();
      for (const each of told) heard(each);
    }
    return Promise.resolve();
  });
  return {
    hear(told: T) {
      if (page.visible()) heard(told);
      else kept.add(told);
    },
    stop,
  };
}

/**
 * The App's one channel between its tabs, named `name`: sync's, and the signal that an Account's
 * Published Songs changed, each hearing only its own messages, and only while `page` is shown:
 * what a hidden page is told, it hears once it is shown again (keptWhileHidden).
 */
export function broadcastTabs(
  name: string,
  page: PageVisibility
): { readonly sync: TabChannel; readonly published: AccountTabSignal } | undefined {
  if (typeof BroadcastChannel === 'undefined') return undefined;
  const channel = new BroadcastChannel(name);
  /** Calls `heard` with what `read` makes of each message, null for another's; the answer stops it. */
  const listen = <T>(read: (message: unknown) => T | null, heard: (told: T) => void) => {
    const kept = keptWhileHidden(page, heard);
    const onMessage = (event: MessageEvent) => {
      const told = read(event.data);
      if (told !== null) kept.hear(told);
    };
    channel.addEventListener('message', onMessage);
    return () => {
      channel.removeEventListener('message', onMessage);
      kept.stop();
    };
  };
  return {
    sync: {
      tell: () => channel.postMessage('changed'),
      listen: (heard) =>
        listen(
          (message) => (message === 'changed' ? message : null),
          () => heard()
        ),
    },
    published: {
      tell: (account) => channel.postMessage({ published: account }),
      listen: (heard) => listen(publishedOf, heard),
    },
  };
}

/** Channels for tabs held in memory, for the tests: each one hears what the others tell. */
export function inMemoryTabs(): { channel(): TabChannel } {
  const listeners = new Set<{ readonly from: object; readonly heard: () => void }>();
  return {
    channel() {
      const self = {};
      return {
        tell() {
          for (const listener of listeners) if (listener.from !== self) listener.heard();
        },
        listen(heard) {
          const listener = { from: self, heard };
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      };
    },
  };
}
