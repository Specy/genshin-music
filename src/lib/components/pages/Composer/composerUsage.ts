/**
 * HOW ONE VISIT TO THE COMPOSER WAS USED, for usage telemetry (ADR-0022). The Composer's busy
 * inputs - a note added, an undo pressed, the ruler pressed, a MIDI note - are COUNTED here and
 * sent once, as the visit ends (`composer.session.*`, `composer.ruler.used`, `midi.input.used`;
 * src/lib/telemetry/catalog/composer.ts and midi.ts say what each number holds). Nothing here sends
 * per input, which is the catalogue's volume rule.
 *
 * A visit is the Composer page mounted, from `watch()` until what it gives back is called (the
 * unmount), or until the page closes (`pagehide`): a page restored from the back-forward cache
 * starts a new one. Its seconds count only while the page is visible.
 *
 * ONE MODULE INSTANCE (`composerUsage`), because the counts come from places that share nothing but
 * the page: Composer.svelte and the canvas' renderer (the ruler). Counting outside a visit does
 * nothing, so /theme's preview of the Composer, which never calls `watch()`, sends nothing.
 */
import { emit, flush, type EventExtra, type EventName } from '$lib/telemetry';

type Send = (name: EventName, extra?: EventExtra) => void;

/** How long the bpm must stay as it is before its change is sent: the stepper is pressed in runs. */
export const BPM_SETTLE_MS = 2000;

export class ComposerUsage {
  private open = false;
  private visibleSince: number | null = null;
  private visibleMs = 0;
  private notesAdded = 0;
  private undos = 0;
  private plays = 0;
  private playingSince: number | null = null;
  private playingMs = 0;
  private rulerPresses = 0;
  private midiNotes = 0;
  private midiShortcuts = 0;
  private pendingBpm: number | null = null;
  private bpmTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly send: Send = emit,
    private readonly now: () => number = () => performance.now()
  ) {}

  /** Starts a visit (ending one still open first); `visible`: whether the page is shown now. */
  start(visible: boolean): void {
    this.end();
    this.open = true;
    this.visibleMs = 0;
    this.visibleSince = visible ? this.now() : null;
    this.notesAdded = 0;
    this.undos = 0;
    this.plays = 0;
    this.playingSince = null;
    this.playingMs = 0;
    this.rulerPresses = 0;
    this.midiNotes = 0;
    this.midiShortcuts = 0;
  }

  /** The page was shown or hidden: only shown time counts as the visit's seconds. */
  setVisible(visible: boolean): void {
    if (!this.open) return;
    if (visible && this.visibleSince === null) this.visibleSince = this.now();
    if (!visible && this.visibleSince !== null) {
      this.visibleMs += this.now() - this.visibleSince;
      this.visibleSince = null;
    }
  }

  /** A note was added by hand: the keyboard, the canvas, a MIDI key or a sustain recording. */
  noteAdded(): void {
    if (this.open) this.notesAdded++;
  }

  undone(): void {
    if (this.open) this.undos++;
  }

  /** The song started playing; a second start while playing changes nothing. */
  playStarted(): void {
    if (!this.open || this.playingSince !== null) return;
    this.plays++;
    this.playingSince = this.now();
  }

  playStopped(): void {
    if (this.playingSince === null) return;
    this.playingMs += this.now() - this.playingSince;
    this.playingSince = null;
  }

  rulerPressed(): void {
    if (this.open) this.rulerPresses++;
  }

  /** A MIDI note-on reached the Composer. */
  midiNote(): void {
    if (this.open) this.midiNotes++;
  }

  /** A MIDI key bound to a shortcut was pressed in the Composer. */
  midiShortcut(): void {
    if (this.open) this.midiShortcuts++;
  }

  /** The bpm was set: sent once it has stayed for BPM_SETTLE_MS, or as the visit ends. */
  bpmChanged(bpm: number): void {
    if (!this.open) return;
    this.pendingBpm = bpm;
    if (this.bpmTimer !== null) clearTimeout(this.bpmTimer);
    this.bpmTimer = setTimeout(() => this.sendBpm(), BPM_SETTLE_MS);
  }

  private sendBpm(): void {
    if (this.bpmTimer !== null) clearTimeout(this.bpmTimer);
    this.bpmTimer = null;
    if (this.pendingBpm === null) return;
    this.send('composer.bpm.changed', { value: this.pendingBpm });
    this.pendingBpm = null;
  }

  /** Ends the visit and sends what it counted; does nothing when no visit is open. */
  end(): void {
    if (!this.open) return;
    this.sendBpm();
    this.setVisible(false);
    this.playStopped();
    this.open = false;
    this.send('composer.session.ended', {
      value: Math.round(this.visibleMs / 1000),
      value2: this.notesAdded,
      value3: this.undos,
    });
    if (this.plays > 0) {
      this.send('composer.session.played', {
        value: this.plays,
        value2: Math.round(this.playingMs / 1000),
      });
    }
    if (this.rulerPresses > 0) this.send('composer.ruler.used', { value: this.rulerPresses });
    if (this.midiNotes > 0 || this.midiShortcuts > 0) {
      this.send('midi.input.used', {
        detail: 'composer',
        value: this.midiNotes,
        value2: this.midiShortcuts,
      });
    }
  }

  /**
   * Starts a visit for the mounted Composer and follows the page: hidden time is not counted, and
   * the page closing ends the visit and sends it at once (the shell's own flush on `pagehide` may
   * have run before this listener). Gives back what ends it, for the unmount.
   */
  watch(): () => void {
    const shown = () => document.visibilityState !== 'hidden';
    this.start(shown());
    const onVisibility = () => this.setVisible(shown());
    const onPageHide = () => {
      this.end();
      flush();
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) this.start(shown());
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
      this.end();
    };
  }
}

export const composerUsage = new ComposerUsage();

/**
 * The instrument names that now stand where `before`'s stood, at each index whose name changed;
 * none when the roster's length changed meanwhile (a layer added, deleted or merged), which leaves
 * no index meaning the same layer it did.
 */
export function changedInstrumentNames(
  before: readonly string[] | null,
  after: readonly { readonly name: string }[]
): string[] {
  if (before === null || before.length !== after.length) return [];
  return after.filter((instrument, i) => instrument.name !== before[i]).map(({ name }) => name);
}

interface LayerSwitches {
  readonly solo: boolean;
  readonly muted: boolean;
  readonly visible: boolean;
}

/** The switches a layer edit flipped, each as its event and value (1 on, 0 off). */
export function layerSwitchEvents(
  before: LayerSwitches | undefined,
  after: LayerSwitches
): [EventName, number][] {
  if (before === undefined) return [];
  const flipped: [EventName, number][] = [];
  if (before.solo !== after.solo) flipped.push(['composer.layer.soloed', after.solo ? 1 : 0]);
  if (before.muted !== after.muted) flipped.push(['composer.layer.muted', after.muted ? 1 : 0]);
  if (before.visible !== after.visible) {
    flipped.push(['composer.layer.hidden', after.visible ? 0 : 1]);
  }
  return flipped;
}
