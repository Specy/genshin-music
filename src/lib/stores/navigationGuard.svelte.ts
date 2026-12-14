// See src/routes/+layout.svelte's beforeNavigate wiring for how canLeave() gates an in-app
// navigation. A plain class with zero $state - nothing here is read from a
// template/$derived/$effect, so there's no reactivity for runes to provide; the .svelte.ts
// extension matches this directory's naming convention for singleton store classes and doesn't
// imply rune usage.
//
// hasHandler exists because SvelteKit's beforeNavigate intercepts an already-started navigation
// and must decide synchronously whether to cancel it. Without this synchronous check,
// +layout.svelte would have to cancel+reissue every in-app navigation just to await canLeave()
// and find out it didn't need to.
import { withoutEntries } from '$cmp/shell/closesOnBack.svelte';

export type NavigationTarget = string | '__back__';

export type LeaveHandler = (target: NavigationTarget) => Promise<boolean>;

export class LeaveGuard {
  private handler: LeaveHandler | null = null;
  #unloadApproved = false;

  /**
   * Whether leaving was asked about and approved for a navigation that unloads the page (a newer
   * version of the App loaded at a change of page): a page's own question on unload is then not
   * asked a second time. Never set back: the page is going.
   */
  get unloadApproved(): boolean {
    return this.#unloadApproved;
  }

  approveUnload(): void {
    this.#unloadApproved = true;
  }

  get hasHandler(): boolean {
    return this.handler !== null;
  }

  async canLeave(target: NavigationTarget): Promise<boolean> {
    return this.handler === null ? true : this.handler(target);
  }

  register(handler: LeaveHandler): () => void {
    this.handler = handler;
    return () => {
      if (this.handler === handler) this.handler = null;
    };
  }
}

export const navigationGuard = new LeaveGuard();

export function registerLeaveHandler(handler: LeaveHandler): () => void {
  return navigationGuard.register(handler);
}

/**
 * The questions it asks get no entry in the history for Back to close them with
 * (closesOnBack.svelte.ts): they are asked in the middle of a navigation, Back's own among them.
 */
export function canLeave(target: NavigationTarget): Promise<boolean> {
  return withoutEntries(() => navigationGuard.canLeave(target));
}
