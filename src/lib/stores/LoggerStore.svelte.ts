import { AppError } from '$core/Errors';
import { keysOf } from '$i18n/keyOf';
import { REPORT_TOAST_MS } from '$lib/telemetry/errorReports';
import { logsStore } from './LogsStore.svelte';

/** What a toast tells of. Logger.svelte gives each its colour and icon. */
export type ToastType = 'success' | 'info' | 'warn' | 'error';
/** A button under a toast's text. Pressing it runs `onClick` and closes the toast. */
export type ToastAction = { text: string; onClick: () => void; main?: boolean };
export type ToastOptions = {
  /** In ms. Left out, worked out from the type and the text (toastDuration), as it should be. */
  duration?: number;
  actions?: ToastAction[];
};

export type ToastState = {
  id: number;
  /** What happened, in a few words: one line beside the icon (the `toast` strings). */
  heading: string;
  /** The rest, under the heading, where there is more to say. */
  text?: string;
  type: ToastType;
  /**
   * False once it leaves: it fades out over the 300 ms before it is removed, or, if it keeps its
   * place, fades and is removed when it gives the place up.
   */
  visible: boolean;
  /**
   * It left while the pointer was on the stack, and its place stays there, empty, so that no card
   * moves under the pointer (Logger.svelte): until the pointer leaves the stack, the last card
   * leaves, or another toast comes, which would otherwise be pushed down past it.
   */
  keepsPlace: boolean;
  /** When it was shown, or last repeated: an Error Report sent soon after is its error's. */
  timestamp: number;
  /** Its whole display time, in ms: what its progress line drains over. */
  duration: number;
  /** How many times it was asked for while showing: "×2" from the second. */
  count: number;
  /** Goes up on every repeat, which starts its progress line again from full. */
  run: number;
  actions: ToastAction[];
  /** Stopped for good: its error code was tapped, to be selected. It leaves when tapped. */
  held: boolean;
  /**
   * The code of the Error Report sent for the error an error toast tells of, which the person can
   * quote: the report sent just before it, or just after it (logsStore.recentCode, onCode).
   */
  code?: string;
};

export type PillAction = { text: string; onClick: () => void };
export type PillState = {
  visible: boolean;
  text: string;
  spinner: boolean;
  actions: PillAction[];
};
export type ShowPillOptions = { spinner?: boolean; actions?: PillAction[] };

/** Why toasts are paused: the pointer or the focus is on the stack, or the tab is hidden. */
export type ToastPause = 'pointer' | 'focus' | 'hidden';

/** How long a toast's fade out lasts, before it is removed: Logger.svelte's transition. */
const LEAVE_MS = 300;
/** Cards on screen at once, and on a window under SHORT_WINDOW px tall (a phone in landscape). */
const MAX_TOASTS = 3;
const MAX_TOASTS_SHORT = 2;
const SHORT_WINDOW = 500;

/**
 * A toast's display time, from its type and its length, so that no call site picks one: reading
 * time on top of a base, between a floor and a ceiling. A warning or an error stays longer, and a
 * toast with buttons long enough to reach them.
 */
export function toastDuration(text: string, type: ToastType, hasActions = false): number {
  const serious = type === 'warn' || type === 'error';
  const [base, min, max] = serious ? [3000, 7000, 15000] : [2000, 4000, 10000];
  const time = Math.min(max, Math.max(min, base + 55 * text.length));
  return hasActions ? Math.max(8000, time) : time;
}

function maxToasts(): number {
  return typeof window !== 'undefined' && window.innerHeight < SHORT_WINDOW
    ? MAX_TOASTS_SHORT
    : MAX_TOASTS;
}

class LoggerStore {
  toasts: ToastState[] = $state([]);
  /** True while any reason in `pauses` holds: every toast's timer and progress line stop. */
  paused = $state(false);
  /**
   * The latest toast's text, for the screen reader's live regions (Logger.svelte): `id` changes on
   * every toast and repeat, so the same text twice is still read twice.
   */
  announcement: { id: number; text: string; assertive: boolean } = $state({
    id: 0,
    text: '',
    assertive: false,
  });
  pillState: PillState = $state({ visible: false, text: '', spinner: false, actions: [] });
  private lastId = 0;
  private pauses = new Set<ToastPause>();
  /** Cards that have faded out but keep their place: removed once they give it up. */
  private faded = new Set<number>();
  /**
   * Each toast's clock: the time it has `left`, and while it runs, its timer and when that started.
   * A paused toast keeps only `left`.
   */
  private clocks = new Map<
    number,
    { left: number; handle: ReturnType<typeof setTimeout> | null; startedAt: number }
  >();

  constructor() {
    // A report sent just after an error toast (the toast first, then console.error) is its error's.
    logsStore.onCode((code) => {
      const now = Date.now();
      const toast = this.toasts.findLast((one) => one.type === 'error' && one.code === undefined);
      if (toast !== undefined && now - toast.timestamp <= REPORT_TOAST_MS) toast.code = code;
    });
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) this.pause('hidden');
        else this.resume('hidden');
      });
    }
  }

  private show = (
    heading: string,
    text: string | undefined,
    type: ToastType,
    options: ToastOptions = {}
  ) => {
    const actions = options.actions ?? [];
    const spoken = text === undefined ? heading : `${heading}. ${text}`;
    const duration = options.duration ?? toastDuration(spoken, type, actions.length > 0);
    const now = Date.now();
    const code = type === 'error' ? logsStore.recentCode(REPORT_TOAST_MS) : null;
    // The same news again while it shows counts on the card already up. A toast with buttons is
    // never merged: its buttons act on what it was raised for.
    const same =
      actions.length === 0
        ? this.toasts.find(
            (one) =>
              one.visible &&
              one.type === type &&
              one.heading === heading &&
              one.text === text &&
              one.actions.length === 0
          )
        : undefined;
    if (same !== undefined) {
      same.count += 1;
      same.run += 1;
      same.timestamp = now;
      same.duration = duration;
      same.held = false;
      if (code !== null) same.code = code;
      this.restart(same.id, duration);
      this.announce(same.id * 1000 + same.count, spoken, type);
      return;
    }
    this.release();
    const id = ++this.lastId;
    this.toasts.push({
      id,
      heading,
      ...(text !== undefined && { text }),
      type,
      visible: true,
      keepsPlace: false,
      timestamp: now,
      duration,
      count: 1,
      run: 0,
      actions,
      held: false,
      ...(code !== null && { code }),
    });
    this.restart(id, duration);
    this.announce(id * 1000 + 1, spoken, type);
    this.trim();
  };

  private announce = (id: number, text: string, type: ToastType) => {
    this.announcement = { id, text, assertive: type === 'error' };
  };

  /**
   * Over the cap, an older card leaves early: the oldest that is not an error, if any is not. The
   * card just shown never does.
   */
  private trim = () => {
    const shown = this.toasts.filter((one) => one.visible);
    const older = shown.slice(0, -1);
    const over = shown.length - maxToasts();
    for (let i = 0; i < over; i++) {
      const left = older.filter((one) => one.visible);
      const out = left.find((one) => one.type !== 'error') ?? left[0];
      if (out !== undefined) this.dismiss(out.id);
    }
  };

  /** Starts a toast's time again from `duration`, or keeps it waiting while toasts are paused. */
  private restart = (id: number, duration: number) => {
    this.halt(id);
    this.clocks.set(id, { left: duration, handle: null, startedAt: 0 });
    if (!this.paused) this.run(id);
  };

  private run = (id: number) => {
    const clock = this.clocks.get(id);
    if (clock === undefined || clock.handle !== null) return;
    clock.startedAt = Date.now();
    clock.handle = setTimeout(() => this.dismiss(id), clock.left);
  };

  /** Stops a running clock, keeping the time it had left. */
  private halt = (id: number) => {
    const clock = this.clocks.get(id);
    if (clock === undefined || clock.handle === null) return;
    clearTimeout(clock.handle);
    clock.handle = null;
    clock.left = Math.max(0, clock.left - (Date.now() - clock.startedAt));
  };

  /** A reason to pause every toast, until `resume` with the same reason. */
  pause = (reason: ToastPause) => {
    this.pauses.add(reason);
    if (this.paused) return;
    this.paused = true;
    for (const id of this.clocks.keys()) this.halt(id);
  };

  resume = (reason: ToastPause) => {
    this.pauses.delete(reason);
    if (reason === 'pointer') this.release();
    if (!this.paused || this.pauses.size > 0) return;
    this.paused = false;
    for (const toast of this.toasts) {
      if (toast.visible && !toast.held) this.run(toast.id);
    }
  };

  /** Stops one toast's time for good: the person is selecting its error code. */
  hold = (id: number) => {
    const toast = this.toasts.find((one) => one.id === id);
    if (toast === undefined || !toast.visible) return;
    toast.held = true;
    this.halt(id);
  };

  /**
   * Fades a toast out and removes it once the fade is over, or, with the pointer on the stack,
   * once it gives up its place.
   */
  dismiss = (id: number) => {
    const toast = this.toasts.find((one) => one.id === id);
    if (toast === undefined || !toast.visible) return;
    this.halt(id);
    this.clocks.delete(id);
    toast.visible = false;
    toast.keepsPlace = this.pauses.has('pointer');
    setTimeout(() => this.remove(id), LEAVE_MS);
    this.settle();
  };

  /**
   * Gives up the places kept for the cards that left while the pointer was on the stack: the cards
   * under them move up, and those already faded are removed.
   */
  private release = () => {
    for (const toast of this.toasts) if (toast.keepsPlace) toast.keepsPlace = false;
    for (const id of this.faded) this.remove(id);
    this.faded.clear();
  };

  /**
   * With no card left to point at or focus, ends those pauses, and gives up the kept places, with
   * no card left to hold still. A card removed from under the pointer or the focus sends no
   * pointerleave or focusout, which would leave every later toast paused for good.
   */
  private settle = () => {
    if (this.toasts.some((one) => one.visible)) return;
    this.pauses.delete('pointer');
    this.pauses.delete('focus');
    this.release();
    if (this.pauses.size === 0) this.paused = false;
  };

  private remove = (id: number) => {
    const index = this.toasts.findIndex((one) => one.id === id);
    if (index === -1) return;
    if (this.toasts[index].keepsPlace) this.faded.add(id);
    else this.toasts.splice(index, 1);
  };

  /** A button of a toast pressed: it runs, and the toast goes. */
  act = (id: number, action: ToastAction) => {
    this.dismiss(id);
    action.onClick();
  };

  /*
   * Each toast says what happened as its `heading`, in a few words on one line (a `toast` string,
   * or a short message that says it all), and, where there is more to say, the rest as its `text`
   * under it. A heading too long for the line ends in "…", so a message that may be long, or
   * names a song, goes in the text under a heading of its own.
   */
  success = (heading: string, text?: string, options?: ToastOptions) =>
    this.show(heading, text, 'success', options);
  /** Neutral news: an update's notes, a song reloaded with a newer edit. */
  info = (heading: string, text?: string, options?: ToastOptions) =>
    this.show(heading, text, 'info', options);
  warn = (heading: string, text?: string, options?: ToastOptions) =>
    this.show(heading, text, 'warn', options);
  /**
   * An error toast, kept on the Error logs page too and in the Recent Errors a message sends: by the
   * i18n keys of its heading and text ($i18n/keyOf), never the text, which can name a song, a folder
   * or a file. Its stack says which call raised it. Not sent as an Error Report: it was shown.
   */
  error = (heading: string, text?: string, options?: ToastOptions) => {
    this.show(heading, text, 'error', options);
    const shown = new Error(keysOf(heading, text));
    shown.name = 'Toast';
    logsStore.capture(shown, { kind: 'shown', source: 'toast', report: false });
  };
  logAppError = (error: Error) => {
    if (error instanceof AppError) {
      this.error(error.message);
    } else {
      console.error(error);
    }
  };
  clearToasts = () => {
    for (const { handle } of this.clocks.values()) if (handle !== null) clearTimeout(handle);
    this.clocks.clear();
    this.faded.clear();
    this.toasts.splice(0, this.toasts.length);
    this.settle();
  };

  setPillState = (state: Partial<PillState>) => {
    Object.assign(this.pillState, state);
  };
  showPill = (text?: string, options?: ShowPillOptions) => {
    this.setPillState({
      text,
      visible: true,
      // Spinner and actions are reset to their defaults when the options omit them: the store is
      // a singleton and pills are shown from many unrelated call sites, so a stale Cancel button
      // from one caller must never survive onto the next caller's pill.
      spinner: options?.spinner ?? false,
      actions: options?.actions ?? [],
    });
  };
  hidePill = () => {
    // Visibility only: the pill fades out, so its contents have to stay put until the transition
    // ends. Clearing them here would blank the pill mid-fade; showPill resets them on the way in.
    this.setPillState({ visible: false });
  };
}
export const logger = new LoggerStore();
