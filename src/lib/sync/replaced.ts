/**
 * Thrown by the device's memory of sync once a newer build of the App has taken its database over
 * in another tab (./indexedDbMemory.ts): this tab no longer notes its writes of songs, so it writes
 * none through sync, and the person is asked to reload. Kept in a file of its own, with nothing
 * imported, so that what checks for it loads nothing more.
 */
export class MemoryReplaced extends Error {
  constructor() {
    super('the memory of sync was taken over by a newer version of the App');
    this.name = 'MemoryReplaced';
  }
}
