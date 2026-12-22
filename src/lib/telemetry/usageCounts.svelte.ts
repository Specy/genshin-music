/**
 * Whether this browser sends Usage Events (ADR-0022): the "Send usage counts" switch on /privacy
 * (src/routes/privacy/UsageCountsSwitch.svelte), on until the person turns it off. Off, no Usage
 * Event leaves the browser, those still waiting included; Error Reports go on.
 *
 * Only `off` is kept, in localStorage under the game's storage prefix, until the person turns the
 * counts on again. Where storage cannot be read, an `off` could not be seen either, so nothing is
 * counted. A choice that could not be saved holds while the page is open, and the switch says so.
 */
import { GAME_IDENTITY } from '$game/identity';
import { followStoredChoice } from './storedChoice';

export const USAGE_COUNTS_KEY = `${GAME_IDENTITY.storageId}_usage_counts`;

class UsageCounts {
  /** The choice now; reactive, for the switch. What sends asks `allowed()`. */
  on: boolean = $state(true);
  /** Whether the choice could not be kept, and ends with this page; reactive, for the switch. */
  unsaved: boolean = $state(false);
  // The choice that could not be kept: it holds here whatever storage says.
  #here: boolean | null = null;

  /**
   * Whether an event may be counted or sent now, as storage says at this moment: another tab's
   * choice holds before its storage event arrives. It reads nothing reactive, so that an effect
   * that emits does not run again when the choice changes.
   */
  allowed(): boolean {
    if (this.#here !== null) return this.#here;
    try {
      return localStorage.getItem(USAGE_COUNTS_KEY) !== 'off';
    } catch {
      return false;
    }
  }

  load(): boolean {
    this.on = this.allowed();
    return this.on;
  }

  set(next: boolean): void {
    this.#here = null;
    try {
      if (next) localStorage.removeItem(USAGE_COUNTS_KEY);
      else localStorage.setItem(USAGE_COUNTS_KEY, 'off');
    } catch {
      this.#here = next;
    }
    this.unsaved = this.#here !== null;
    this.on = next;
  }

  /** Follows the choice made in another tab; calls `changed` after each read. */
  watch(changed: (on: boolean) => void): () => void {
    return followStoredChoice(USAGE_COUNTS_KEY, () => changed(this.load()));
  }
}

export const usageCounts = new UsageCounts();
