/**
 * How the tabs of the app on one device keep out of each other's way: one lock, so that one tab at a
 * time talks to the service, and a channel on which a tab says that it changed something.
 */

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

export function broadcastTabs(name: string): TabChannel | undefined {
  if (typeof BroadcastChannel === 'undefined') return undefined;
  const channel = new BroadcastChannel(name);
  return {
    tell: () => channel.postMessage('changed'),
    listen(heard) {
      const onMessage = () => heard();
      channel.addEventListener('message', onMessage);
      return () => channel.removeEventListener('message', onMessage);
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
