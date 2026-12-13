import { untrack } from 'svelte';
import { VsrgSong } from '$core/Songs/VsrgSong.svelte';

export type KeyboardKey = {
  key: string;
  index: number;
  isPressed: boolean;
};
export type VsrgPlayerSongEventType = 'play' | 'stop';
export type VsrgPlayerSong = {
  song: VsrgSong | null;
  type: VsrgPlayerSongEventType;
};
export type VsrgKeyboardPressType = 'down' | 'up';
export type VsrcPlayerKeyboardCallback = {
  callback: (key: KeyboardKey, type: VsrgKeyboardPressType) => void;
  id: string;
};
export type VsrgPlayerHitType = 'amazing' | 'perfect' | 'great' | 'good' | 'bad' | 'miss';

/** Whether a press came before or after its note's moment; '' for one on the dot (an Amazing), a miss, or a hold's tick. */
export type VsrgHitTiming = 'early' | 'late' | '';

export type VsrgLatestScore = {
  timestamp: number;
  type: VsrgPlayerHitType | '';
  combo: number;
  timing: VsrgHitTiming;
};

/** How far off a run's presses were, in ms: positive is late. */
export type VsrgTimingSummary = { count: number; meanMs: number; medianMs: number };

/**
 * A run's score as the store keeps it. Readers get it as `VsrgPlayerScoreView`, which is the same
 * object typed read-only: see `VsrgPlayerStore.score` for why a write from outside the store would
 * reach no reader.
 */
export type VsrgPlayerScore = {
  scoreVisible: boolean;
  combo: number;
  //stored rather than derived like grade and accuracy (vsrgGrade.ts), because the peak depends on
  //the ORDER the judgments arrived in and the tallies are unordered counts - once a miss has zeroed
  //`combo`, nothing left on the score object can say how high it had climbed.
  maxCombo: number;
  score: number;
  amazing: number;
  perfect: number;
  great: number;
  good: number;
  bad: number;
  miss: number;
  lastScore: VsrgLatestScore;
};
export type VsrgPlayerScoreView = Readonly<Omit<VsrgPlayerScore, 'lastScore'>> & {
  readonly lastScore: Readonly<VsrgLatestScore>;
};
const baseScoreMap = {
  amazing: 300,
  perfect: 200,
  great: 100,
  good: 50,
  bad: 25,
  miss: 0,
};

function blankScore(): VsrgPlayerScore {
  return {
    scoreVisible: false,
    combo: 0,
    maxCombo: 0,
    score: 0,
    amazing: 0,
    perfect: 0,
    great: 0,
    good: 0,
    bad: 0,
    miss: 0,
    lastScore: { timestamp: 0, type: '', combo: 0, timing: '' },
  };
}

// In place, field by field, so that the score stays the one object it is for the store's life (see
// VsrgPlayerStore.score). A field left out here is carried into the next run in silence: the
// full-shape reset test in test/vsrgPlayerStore.test.ts is what catches that.
function clearScore(score: VsrgPlayerScore): void {
  score.scoreVisible = false;
  score.combo = 0;
  score.maxCombo = 0;
  score.score = 0;
  score.amazing = 0;
  score.perfect = 0;
  score.great = 0;
  score.good = 0;
  score.bad = 0;
  score.miss = 0;
  const lastScore = score.lastScore;
  lastScore.timestamp = 0;
  lastScore.type = '';
  lastScore.combo = 0;
  lastScore.timing = '';
}

class VsrgPlayerStore {
  /**
   * `$state.raw`, not `$state`, for the reason the 2026-08-06 reactive-model plan gives for the
   * composer's arrays: VsrgPlayerRenderer.validateHitObjects indexes this per renderable hit object
   * on every frame (`keyboard[ro.hitObject.index]`, then `key.isPressed`), and each of those reads
   * through a deep proxy is a Proxy trap. Raw makes them plain reads and keeps the whole-array
   * signal, which is what the keyboard's markup is built from.
   *
   * THE RULE THAT COMES WITH IT: the array is a LAYOUT, and only setLayout assigns it, a new array
   * of new keys, all of them up. A press is not a change of layout: pressKey/releaseKey write the
   * key's `isPressed` in place and publish nothing reactive, so that a press, which lands 10 to 20
   * times a second in a dense run, schedules no Svelte work; they tell the keyboard listeners
   * instead, with the key itself. The pressed look of a key is VsrgPlayerKeyboard's own listener
   * writing a class on that key's elements (its `pressLook`), and anything else that shows whether a
   * key is down has to listen the same way: a template or `$derived` reading `isPressed` through
   * this array is told of a layout, never of a press. The reads stay plain either way.
   */
  keyboard: KeyboardKey[] = $state.raw([]);
  currentSong: VsrgPlayerSong = $state({
    song: null,
    type: 'stop',
  });
  /**
   * THE SCORE IS A PLAIN OBJECT, AND A JUDGMENT PUBLISHES NOTHING REACTIVE. A judgment lands 10 to
   * 20 times a second in a dense stream, at the very moments the run must not hitch, and on a 240 Hz
   * display a frame has about 4 ms. A deep `$state` object would send every field a judgment writes
   * through a Proxy trap, and wrap any object installed on it (a new `lastScore`) in a Proxy of its
   * own; and even one signal written per judgment schedules a round of Svelte's work for it. So the
   * fields here are plain and written in place (the object and its `lastScore` are the same two
   * objects for the store's whole life), and every change is told two ways:
   *
   *  - EVERY CHANGE, a judgment included, reaches the listeners of `subscribeScore`, plain callbacks
   *    run once for every change in one synchronous stretch (several judgments in one frame), after
   *    it, with the values settled, as an effect would have been. A listener that needs to tell two
   *    identical judgments apart (two misses in a row: no field it shows differs) is told of both. The
   *    readouts that change with every judgment - the judgment's pop, the combo, the live score -
   *    listen there and write their elements themselves (VsrgLatestScore, VsrgPlayerScore).
   *  - WHAT IS NOT A JUDGMENT, a reset (a new run, a Retry) and the results panel opening, also
   *    writes `#changes`: reading `vsrgPlayerStore.score` in a template, `$derived` or `$effect`
   *    subscribes to those. What only the results panel shows is read only while it is open, and it
   *    opens with the run's final values.
   *
   * THE RULE THAT COMES WITH IT: only the store's own methods write the score, and every one of them
   * tells the listeners when it changes something. A field written from outside would reach no
   * reader, which is why the getter hands out `VsrgPlayerScoreView`, the same object typed
   * read-only. A reader must also read through the getter each time, not keep the object it
   * returned: a field read through a kept reference inside a template or `$derived` subscribes to
   * nothing.
   *
   * Outside a reactive context (VsrgPlayerRenderer.miss() reading the combo just before it scores a
   * miss, the page reading the tallies as a run ends) the getter is a plain read of the live values.
   */
  get score(): VsrgPlayerScoreView {
    void this.#changes;
    return this.#score;
  }
  #score: VsrgPlayerScore = blankScore();
  #changes = $state(0);
  /** See `score`. A plain array: listeners come and go with the readouts, never per judgment. */
  #scoreListeners: (() => void)[] = [];
  /** A change has been made that the listeners have not been told of yet. */
  #scoreTelling = false;
  /** Tells the listeners, once a stretch: one function for the store's life, queued as it is. */
  #tellScore = () => {
    this.#scoreTelling = false;
    for (const listener of this.#scoreListeners) listener();
  };
  #scoreChanged(): void {
    if (this.#scoreTelling) return;
    this.#scoreTelling = true;
    queueMicrotask(this.#tellScore);
  }
  /**
   * Calls `listener` after every stretch of changes to the score (see `score`), never at once.
   * Returns what unsubscribes it.
   */
  subscribeScore = (listener: () => void): (() => void) => {
    this.#scoreListeners.push(listener);
    return () => {
      const index = this.#scoreListeners.indexOf(listener);
      if (index !== -1) this.#scoreListeners.splice(index, 1);
    };
  };
  /**
   * How far off each judged press of the run was, in ms (positive: late), for the results panel's
   * "you press late on average". NOT on `score`: every reader of the score is told of every
   * judgment, and none of them needs a run's worth of numbers.
   */
  private timingErrors: number[] = [];
  // Deliberately a plain array, not $state: it is never read from a template/$derived/$effect -
  // it only exists to be pushed/filtered/iterated imperatively by the keyboard-listener trio.
  //
  // The general event bus that used to sit beside it carried exactly one event, which pushed a
  // settings value at VsrgPlayerRenderer one flush before the same value arrived as a prop - so
  // the renderer re-read the previous one. The renderer diffs its own props (see its update()),
  // and the bus is gone; so is that setting, a frame-rate cap (ADR-0028).
  private keyboardListeners: VsrcPlayerKeyboardCallback[] = [];

  //assigns rather than splicing the live array: under `$state.raw` an in-place edit publishes
  //nothing, so the keyboard would keep rendering the previous key count after a 4 <-> 6 key change
  setLayout = (layout: string[]) => {
    this.keyboard = layout.map((key, index) => ({ key, index, isPressed: false }));
  };
  /**
   * Every field back to its zero, the press errors with them: what a new run starts from. Its
   * callers are VsrgPlayerRenderer.onSongPick (which a Retry of the same song ends at too) and the
   * page's teardown. Published even when the score was already blank: a reader then finds nothing
   * that it shows has changed, which costs less than comparing first, and it happens once a run.
   */
  resetScore = () => {
    clearScore(this.#score);
    this.timingErrors = [];
    this.#changes++;
    this.#scoreChanged();
  };
  /**
   * `errorMs` is how far off the press was (positive: late), for a judgment a press earned; none
   * for a miss or a hold's periodic tick. Early and Late are shown for every judged press but an
   * Amazing, as the lane games show FAST/SLOW: the one rating that needs no correction.
   *
   * Writes the fields in place and tells the score's listeners (see `score`): a judgment makes no
   * object, keeps nothing but the press error, and writes no signal.
   */
  incrementScore = (type: VsrgPlayerHitType, errorMs?: number) => {
    const score = this.#score;
    const combo = type === 'miss' ? 0 : score.combo + 1;
    const judged = errorMs !== undefined && Number.isFinite(errorMs) && type !== 'miss';
    if (judged) this.timingErrors.push(errorMs);
    const timing: VsrgHitTiming =
      !judged || type === 'amazing' ? '' : errorMs < 0 ? 'early' : 'late';
    score[type] += 1;
    score.combo = combo;
    if (combo > score.maxCombo) score.maxCombo = combo;
    score.score += this.getScore(type) * combo;
    const lastScore = score.lastScore;
    lastScore.timestamp = Date.now();
    lastScore.type = type;
    lastScore.combo = combo;
    lastScore.timing = timing;
    this.#scoreChanged();
  };
  /** The run's judged presses so far: how many, and how far off they were (positive: late). */
  timingSummary = (): VsrgTimingSummary | null => {
    const errors = this.timingErrors;
    if (errors.length === 0) return null;
    const sorted = [...errors].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    const medianMs =
      sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
    const meanMs = errors.reduce((sum, error) => sum + error, 0) / errors.length;
    return { count: errors.length, meanMs, medianMs };
  };
  private getScore = (type: VsrgPlayerHitType) => {
    // QUIRK: the `?? 0` fallback is dead code - VsrgPlayerHitType and baseScoreMap's keys are
    // the same union, so baseScoreMap[type] can never be undefined. Preserved rather than
    // simplified.
    return baseScoreMap[type] ?? 0;
  };
  // The clone here is a SNAPSHOT for the player, not the clone-to-notify the 2026-08-06
  // reactive-model plan deleted: it gives the player its own copy so that editing the song in the
  // composer cannot rewrite what is being played. It also happens to be what makes retrying the
  // SAME song work, since subscribeCurrentVsrgSong detects changes by reference. Keep it.
  playSong = (song: VsrgSong) => {
    this.currentSong.type = 'play';
    this.currentSong.song = song.clone();
  };
  // Published only when it opens the panel: a second call changes nothing, so it must not reach the
  // readers again (the judgment pop would show the run's last judgment once more, see
  // VsrgLatestScore).
  showScore = () => {
    if (this.#score.scoreVisible) return;
    this.#score.scoreVisible = true;
    this.#changes++;
    this.#scoreChanged();
  };
  stopSong = () => {
    this.currentSong.type = 'stop';
    this.currentSong.song = null;
  };
  pressKey = (index: number) => {
    this.emitKeyboardEvent(this.setPressed(index, true), 'down');
  };
  releaseKey = (index: number) => {
    this.emitKeyboardEvent(this.setPressed(index, false), 'up');
  };
  // In place, publishing nothing reactive - see the `keyboard` field for why, and for how the press
  // reaches what shows it: the listeners are handed the key itself, written.
  //
  // An index that addresses no key throws here: both call sites (VsrgPlayerKeyboard's pointer
  // handlers and its findIndex-guarded key listeners) pass an index of the layout they just read,
  // so a bad one is a caller bug rather than an input.
  private setPressed = (index: number, isPressed: boolean): KeyboardKey => {
    const key = this.keyboard[index];
    key.isPressed = isPressed;
    return key;
  };
  addKeyboardListener = (listener: VsrcPlayerKeyboardCallback) => {
    this.keyboardListeners.push(listener);
  };
  removeKeyboardListener = (callback: Partial<VsrcPlayerKeyboardCallback>) => {
    const index = this.keyboardListeners.findIndex(
      (x) => x.id === callback.id || x.callback === callback.callback
    );
    if (index === -1) return;
    this.keyboardListeners.splice(index, 1);
  };
  emitKeyboardEvent = (key: KeyboardKey, type: VsrgKeyboardPressType) => {
    this.keyboardListeners.forEach((listener) => listener.callback(key, type));
  };
}

export const vsrgPlayerStore = new VsrgPlayerStore();

// The subscriber below uses $effect.root (spec §6.1's non-component subscribe-helper pattern - see
// ThemeProvider.svelte.ts's subscribeTheme for the full $effect.root mechanics, including why a plain
// "skip the first run" boolean flag is unsafe). It never calls `callback` at subscribe time: the
// caller reads the store's current value directly for its first render and uses this for updates
// only. The effect captures what it tracks at subscribe time and calls `callback` only when a LATER
// run observes something different. This is needed because $effect's mandatory first run is
// deferred, not synchronous, and can observe a mutation that landed before it executes - a naive
// "isFirstRun" boolean would take that for "just establishing deps" and swallow a real update.
//
// The score has no subscriber of this kind: `vsrgPlayerStore.subscribeScore` is told of every change,
// and reading `vsrgPlayerStore.score` in a template, `$derived` or `$effect` subscribes to a reset and
// the panel opening (see the field's comment). A subscriber in this form would have to tell a change
// from a re-run by comparing a copy of the score, which is work on every judgment.

// QUIRK: passes the live vsrgPlayerStore.currentSong object itself (not a copy). Kept as-is.
export function subscribeCurrentVsrgSong(callback: (data: VsrgPlayerSong) => void): () => void {
  // song is always reassigned wholesale (never mutated in place - playSong/stopSong both do
  // this.currentSong.song = ...), so reference equality is a correct and cheap change test.
  let lastSong = vsrgPlayerStore.currentSong.song;
  let lastType = vsrgPlayerStore.currentSong.type;
  return $effect.root(() => {
    $effect(() => {
      // touch both fields to track them, mirroring old's un-scoped `observe(currentSong, ...)`
      const song = vsrgPlayerStore.currentSong.song;
      const type = vsrgPlayerStore.currentSong.type;
      if (song === lastSong && type === lastType) return;
      lastSong = song;
      lastType = type;
      // untrack: this callback runs SYNCHRONOUSLY inside the effect and its call tree reads the
      // song - VsrgPlayerRenderer.onSongPick reaches song.keys, song.getAccuracyBounds()'s
      // `difficulty` and song.tracks. Those became signals in the 2026-08-06 reactive-model plan's
      // phase 2, so without this every one of them would silently join this effect's dependency
      // set, and an effect whose contract is "fires when the current song changes" would re-run on
      // any edit to the song it is holding. The two reads above stay tracked - they are the
      // dependencies this subscriber is actually for.
      untrack(() => callback(vsrgPlayerStore.currentSong));
    });
  });
}
