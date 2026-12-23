/**
 * Why the device's memory of sync (./indexedDbMemory.ts) refuses every call from some moment on. Kept
 * in a file of their own, with nothing imported, so that what checks for them loads nothing more.
 */

/**
 * Thrown by the memory once a newer build of the App has taken its database over in another tab: this
 * tab no longer notes its writes of songs, so it writes none through sync, and the person is asked to
 * reload.
 */
export class MemoryReplaced extends Error {
  constructor() {
    super('the memory of sync was taken over by a newer version of the App');
    this.name = 'MemoryReplaced';
  }
}

/**
 * Thrown by the memory once a start of sync gave up on its database, which did not answer
 * (SyncStore): what waited for it fails with this, and the App's writes of songs are made as they
 * are with sync not running (./hooks.ts).
 */
export class MemoryGivenUp extends Error {
  constructor() {
    super('the memory of sync did not answer');
    this.name = 'MemoryGivenUp';
  }
}
