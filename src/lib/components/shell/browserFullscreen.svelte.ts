import isMobile from 'is-mobile';
import { runsInstalled } from '$lib/utils/runsInstalled';

/**
 * THE BROWSER'S FULLSCREEN, ON A PHONE (user, 2026-12-14). In a browser tab a phone gives the
 * browser's toolbar and the system's status bar a good part of the screen, and a page the App
 * draws in one piece (a canvas, a play column) never scrolls, so the toolbar never goes. The
 * browser's fullscreen takes both away, and only there will a phone lock the screen's orientation,
 * which is what lets the pages that want landscape turn themselves.
 *
 * Phones and tablets only: on a computer Escape leaves fullscreen, and the App's Escape closes the
 * topmost layer, so the two would fight (and a computer has its own F11). Not where the App runs
 * installed: it is fullscreen already (the manifest's `display`). Not on an iPhone: its Safari has
 * no fullscreen for a page (`fullscreenEnabled` is false there), so nothing is offered.
 *
 * Not to be confused with the Player sheet card's own fullscreen view (PlayerSheetCard), which
 * grows the card over the page and asks nothing of the browser.
 */

/** Who holds the orientation lock, so that one only lets go of its own. */
export type OrientationLockOwner = 'landscape-pages' | 'vsrg-run';

type LockableOrientation = ScreenOrientation & {
  // Left out of TypeScript's DOM types, as not every browser has it.
  lock?: (orientation: 'portrait' | 'landscape') => Promise<void>;
};

class BrowserFullscreen {
  /** Whether the page is fullscreen now, the browser's own word: its back gesture's exit included. */
  active = $state(false);
  #lockOwner: OrientationLockOwner | null = null;

  constructor() {
    if (typeof document === 'undefined') return;
    this.active = document.fullscreenElement != null;
    document.addEventListener('fullscreenchange', () => {
      this.active = document.fullscreenElement != null;
      // The browser lets go of the lock as fullscreen ends.
      if (!this.active) this.#lockOwner = null;
    });
  }

  /** Whether fullscreen can be offered here. Browser only: false on the server. */
  available(): boolean {
    if (typeof document === 'undefined') return false;
    if (document.fullscreenEnabled !== true) return false;
    if (!isMobile({ tablet: true, featureDetect: true })) return false;
    // A page in fullscreen may answer `display-mode: fullscreen` like an installed App: it is
    // only asked while the page is not.
    return document.fullscreenElement != null || !runsInstalled();
  }

  /**
   * Puts the page in fullscreen, and then, if asked, locks the screen to an orientation:
   * `current` keeps the one the phone is held in. CALL IT IN A TAP'S OWN HANDLER, before anything
   * is awaited: the browser grants fullscreen only to a tap. Never throws; where fullscreen is not
   * there or is refused it does nothing.
   */
  async enter(lock?: {
    orientation: 'portrait' | 'landscape' | 'current';
    owner: OrientationLockOwner;
  }): Promise<void> {
    if (!this.available()) return;
    if (document.fullscreenElement == null) {
      try {
        await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
      } catch (error) {
        console.warn('Fullscreen refused', error);
        return;
      }
    }
    if (lock !== undefined) await this.#lock(lock.orientation, lock.owner);
  }

  /** Leaves fullscreen, and with it any orientation lock. */
  exit(): void {
    if (typeof document === 'undefined' || document.fullscreenElement == null) return;
    document.exitFullscreen().catch((error) => console.warn('Fullscreen not left', error));
  }

  /** Lets go of the orientation lock if `owner` holds it; anyone else's stays. */
  release(owner: OrientationLockOwner): void {
    if (this.#lockOwner !== owner) return;
    this.#lockOwner = null;
    try {
      screen.orientation.unlock();
    } catch {
      // Nothing was locked after all.
    }
  }

  async #lock(
    orientation: 'portrait' | 'landscape' | 'current',
    owner: OrientationLockOwner
  ): Promise<void> {
    const screenOrientation = screen.orientation as LockableOrientation | undefined;
    if (typeof screenOrientation?.lock !== 'function') return;
    const wanted =
      orientation !== 'current'
        ? orientation
        : screenOrientation.type.startsWith('portrait')
          ? 'portrait'
          : 'landscape';
    try {
      await screenOrientation.lock(wanted);
      this.#lockOwner = owner;
    } catch (error) {
      // A phone that will not lock still has the page fullscreen, which is most of it.
      console.warn('Orientation lock refused', error);
    }
  }
}

export const browserFullscreen = new BrowserFullscreen();
