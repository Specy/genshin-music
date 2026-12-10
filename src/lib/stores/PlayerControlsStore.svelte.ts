import { Chunk, RecordedSong } from '$core/Songs/RecordedSong';
import { chunkIndexAt } from '$core/Songs/sectionChunks';
import type { ApproachingScore } from '$core/types';
import { clamp } from '$core/utils/Utilities';

interface PlayerControlsState {
  position: number;
  current: number;
  /**
   * THE NOTE THE EAR IS ON - the last one this run has actually sounded - or -1 when it has
   * sounded nothing yet. It is what the frame highlight follows, and it is a second number rather
   * than a reading of `current` because the two answer different questions at the same instant.
   *
   * `current` is the CONSUMPTION cursor: the note the run will take NEXT. So the moment a frame's
   * last note sounds, `current` already names the first note of the frame after it - and a
   * listener, who is at that instant hearing the frame that just sounded, would watch the
   * highlight leave it before a single one of its notes had been heard through. The ear's frame is
   * the one holding the note that sounded, and that is this.
   *
   * ONLY PLAY WRITES IT. Practice and approaching sound nothing of their own - their notes are the
   * user's to press - and their highlight belongs on the frame being ASKED for, which is exactly
   * what `current` names. They leave this at -1 and the cursor falls back, so the fallback is the
   * rule for every mode with no ear to follow rather than a default nobody meant.
   */
  sounded: number;
  size: number;
  end: number;
  /**
   * The RUN's exclusive end - the Section's `end` for an ordinary run, its own range for a seek,
   * which is why the dispatch publishes it even when it leaves `position`/`end` alone. A finished
   * run leaves `current` ON it, so the slider's progress line can reach the end; the frame lookup
   * below is what keeps the highlight one note inside it. 0 means "no run has bounded this yet".
   */
  runEnd: number;
}

interface PagesState {
  /**
   * The WHOLE song's frames, paged (ADR-0010) - not the Section's. `position`/`end` bound what
   * runs, never what the sheet holds, so nothing here may assume page 0 is where the run starts.
   */
  pages: Chunk[][];
}

class PlayerControlsStore {
  state: PlayerControlsState = $state({
    position: 0,
    current: 0,
    sounded: -1,
    size: 0,
    end: 0,
    runEnd: 0,
  });
  //raw: the pages are only ever replaced whole (`setPagesState`), and their chunks are class
  //instances a deep proxy never wrapped anyway; deep state only put the arrays holding them behind
  //a proxy that every frame lookup then had to read through
  pagesState: PagesState = $state.raw({
    pages: [],
  });
  score: ApproachingScore = $state({
    correct: 1,
    wrong: 1,
    score: 0,
    combo: 0,
  });

  /**
   * The pages laid end to end, and the index in that list where each page starts. Derived from the
   * pages ALONE, so it is rebuilt only when the sheet is, and `flat` keeps its identity while the
   * cursor moves note by note: nothing that reads the frames is woken by `current` or `sounded`.
   */
  readonly #layout = $derived.by(() => {
    const flat: Chunk[] = [];
    const pageStarts: number[] = [];
    for (const page of this.pagesState.pages) {
      pageStarts.push(flat.length);
      for (const chunk of page) flat.push(chunk);
    }
    return { flat, pageStarts };
  });

  /**
   * The last frame the run touches - the last one starting before `runEnd` - or -1 when no run has
   * bounded the sheet or no frame starts inside it. Its own derived because it moves only with the
   * sheet and the run's end, never with the cursor it caps (see `#globalChunkIndex`).
   */
  readonly #lastInRun = $derived.by(() => {
    const { runEnd } = this.state;
    if (runEnd <= 0) return -1;
    const { flat } = this.#layout;
    let lastInRun = -1;
    for (let i = 0; i < flat.length; i++) if (flat[i].firstNoteIndex < runEnd) lastInRun = i;
    return lastInRun;
  });

  /**
   * WHERE THE HIGHLIGHT IS, DERIVED - one lookup of an absolute `song.notes` position against the
   * chunk spans, so the slider, the frames and anything asking "which chunk is this" cannot
   * disagree. The modes only ever move that position; there is no chunk stepping to keep in sync
   * with it any more, and no assumption that chunk 0 is the run's first note.
   *
   * WHICH POSITION IS THE EAR'S QUESTION (see `sounded`): the note last heard while a play run is
   * sounding, and `current` - the note about to be consumed - before that run's first note and in
   * every mode that sounds nothing of its own. A frame therefore holds the highlight until the
   * NEXT frame is heard to begin, rather than surrendering it the instant its own last note goes
   * out.
   *
   * This is the frame's index across pages (-1 when there are no pages); `#pageIndex` and
   * `#chunkIndex` below split it into a page and the same frame's index WITHIN that page, which is
   * what the page renderer compares its each-index to. All three are numbers, so a frame comparing
   * its own index against one of them is woken only when the frame under the highlight changes,
   * not on every note inside it.
   *
   * The run's bound is applied to the resulting FRAME, never to the note index: a finished run
   * parks `current` on `runEnd` so the slider's progress line reaches the end, and an unbounded
   * answer would then be the first frame AFTER the run - dimmed and never played. Clamping the
   * note index (`min(current, runEnd - 1)`) is not enough, because `chunkIndexAt` reaches FORWARD
   * over span gaps and practice/approaching cut their frames from playable notes only: a Section
   * whose tail notes have no key leaves `runEnd - 1` inside a gap, and the forward reach jumps it
   * into the frame past the run anyway. So the cap is the last frame the run touches - the last
   * one starting before `runEnd` (`#lastInRun`). `chunkIndexAt` stays a pure span lookup; the
   * run's bound is applied here, at the one call site that has it.
   */
  readonly #globalChunkIndex = $derived.by(() => {
    const { current, sounded } = this.state;
    const index = chunkIndexAt(this.#layout.flat, sounded >= 0 ? sounded : current);
    const lastInRun = this.#lastInRun;
    return lastInRun >= 0 ? Math.min(index, lastInRun) : index;
  });

  /**
   * The page holding the highlighted frame: the first page whose frames reach past that frame's
   * global index. Searched over the page starts rather than divided by a page size: nothing guarantees a
   * caller's pages are all the same length, and the last one never is. A page with no frames ends
   * where it starts, so the search steps over it.
   */
  readonly #pageIndex = $derived.by(() => {
    const index = this.#globalChunkIndex;
    if (index < 0) return 0;
    const { flat, pageStarts } = this.#layout;
    let low = 0;
    let high = pageStarts.length - 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      const pageEnd = middle + 1 < pageStarts.length ? pageStarts[middle + 1] : flat.length;
      if (pageEnd > index) high = middle;
      else low = middle + 1;
    }
    return low;
  });

  readonly #chunkIndex = $derived(
    this.#globalChunkIndex < 0
      ? 0
      : this.#globalChunkIndex - this.#layout.pageStarts[this.#pageIndex]
  );

  /** The three cursor numbers in one object, for a reader that wants them together. */
  cursor: { pageIndex: number; chunkIndex: number; globalChunkIndex: number } = $derived({
    pageIndex: this.#pageIndex,
    chunkIndex: this.#chunkIndex,
    globalChunkIndex: this.#globalChunkIndex,
  });

  /** The current frame's index inside `currentPage` (page-relative). */
  get currentChunkIndex(): number {
    return this.#chunkIndex;
  }

  /** The current frame's index across ALL pages - the whole-song frame list's own index. */
  get currentGlobalChunkIndex(): number {
    return this.#globalChunkIndex;
  }

  get currentPageIndex(): number {
    return this.#pageIndex;
  }

  get currentPage(): Chunk[] {
    return this.pagesState.pages[this.#pageIndex] ?? [];
  }

  get currentChunk(): Chunk | undefined {
    return this.currentPage[this.#chunkIndex];
  }

  /**
   * Every Sheet Frame in whole-song order, independent of page breaks. The same array for as long
   * as the pages are the same, so treat it as read-only.
   */
  get frames(): Chunk[] {
    return this.#layout.flat;
  }

  /**
   * The inclusive Sheet Frame indexes touched by the Section. Both the Sheet Card and the right
   * selector consume this one answer so their brackets/thumbs cannot round note bounds into
   * different frames. A Section inside a mode-filtered gap parks both bounds on the same forward
   * frame, matching the cursor's `chunkIndexAt` rule.
   */
  get sectionFrames(): { first: number; last: number } {
    const frames = this.frames;
    const { position, end } = this.state;
    let first = -1;
    let last = -1;
    frames.forEach((chunk, index) => {
      if (chunk.lastNoteIndex < position || chunk.firstNoteIndex >= end) return;
      if (first < 0) first = index;
      last = index;
    });
    if (first >= 0) return { first, last };
    const fallback = chunkIndexAt(frames, position);
    return { first: fallback, last: fallback };
  }

  /**
   * The cursor as a boundary between Sheet Frames: 0 is before frame one and `frames.length` is
   * after the last frame. It stays fixed while notes inside one frame resolve, then advances once
   * to the next frame. Finishing a run advances past its last selected frame even when the
   * Section cuts through the middle of that frame.
   *
   * MEASURED AGAINST `current` AND NOT THE EAR, which is what keeps it whole while the highlight
   * lags behind it (see `sounded`): this counts what the run has CONSUMED, so a frame whose last
   * note has just sounded is already behind the line even though the highlight is still on it -
   * the `current > lastNoteIndex` test below is what turns the ear's frame back into the
   * consumption cursor's boundary, and the pair answers the same number it always did.
   */
  get currentFrameBoundary(): number {
    const index = this.currentGlobalChunkIndex;
    if (index < 0) return 0;
    const chunk = this.frames[index];
    if (
      (this.state.runEnd > 0 && this.current >= this.state.runEnd) ||
      (chunk && this.current > chunk.lastNoteIndex)
    )
      return index + 1;
    return index;
  }

  get position(): number {
    return this.state.position;
  }

  get current(): number {
    return this.state.current;
  }

  get size(): number {
    return this.state.size;
  }

  get end(): number {
    return this.state.end;
  }

  setSong = (song: RecordedSong) => {
    this.setState({
      size: song.notes.length,
      position: 0,
      current: 0,
      sounded: -1,
    });
    this.setPages([]);
  };
  resetScore = () => {
    this.setScoreState({
      correct: 1,
      wrong: 1,
      score: 0,
      combo: 0,
    });
  };
  increaseScore = (correct: boolean, debuff?: number) => {
    const { score } = this;
    if (correct) {
      this.setScoreState({
        correct: score.correct + 1,
        combo: score.combo + 1,
        score: score.score + score.combo * (debuff ?? 1),
      });
    } else {
      this.setScoreState({
        wrong: score.wrong + 1,
        combo: 0,
      });
    }
  };
  setPages = (pages: Chunk[][]) => {
    //deep clone: the caller keeps chunking the same list for its own queue and splices it as the
    //user plays, and the sheet must not move with it
    this.setPagesState({ pages: pages.map((p) => p.map((c) => c.clone())) });
  };
  clearPages = () => {
    this.setPagesState({ pages: [] });
  };
  setState = (state: Partial<PlayerControlsState>) => {
    Object.assign(this.state, state);
  };
  setScoreState = (state: Partial<ApproachingScore>) => {
    Object.assign(this.score, state);
  };
  setPagesState = (state: Partial<PagesState>) => {
    //a new object, not an assign into the old one: raw state only notifies when it is replaced
    this.pagesState = { ...this.pagesState, ...state };
  };
  setPosition = (position: number) => {
    this.setState({ position });
  };
  /**
   * SECTION BOUNDS, CHOSEN-BOUND-WINS (ADR-0010). A bound set from a Sheet Frame lands where it was
   * asked to and pushes its partner to the extreme it would have crossed (end -> song length,
   * start -> 0); the right selector's frame thumbs clamp against each other instead, and the
   * difference is deliberate - a thumb is dragged against a visible partner, while a click on a
   * distant frame that silently did nothing reads as breakage, and two clicks must be enough to
   * move the Section anywhere on the sheet. Neither touches `current`: the caller decides whether
   * the changed bound should restart an active run.
   */
  setSectionStart = (position: number) => {
    const start = clamp(position, 0, this.size);
    this.setState({ position: start, end: start >= this.end ? this.size : this.end });
  };
  setSectionEnd = (end: number) => {
    const bound = clamp(end, 0, this.size);
    this.setState({ end: bound, position: bound <= this.position ? 0 : this.position });
  };
  /**
   * Move the cursor FORWARD to `current`; a lower value is ignored. Within one run `current` is
   * monotonic - a note clicked out of order in practice, a circle that expires after a later one,
   * or a play note the plan reached late must never pull the highlight back over ground already
   * covered. Only a run dispatch resets it, through `setState`/`setCurrent`.
   */
  advanceCurrentTo = (current: number) => {
    if (current > this.current) this.setState({ current });
  };

  /**
   * A note REACHED THE EAR - the frame holding it is the one the highlight belongs on until the
   * next frame is heard to begin (see `sounded`). Forward-only for its sibling's reason: the plan
   * hands out events in note order, and a run must never walk its highlight back.
   */
  advanceSoundedTo = (sounded: number) => {
    if (sounded > this.state.sounded) this.setState({ sounded });
  };

  setCurrent = (current: number) => {
    this.setState({ current });
  };
  setEnd = (end: number) => {
    this.setState({ end });
  };
  setSize = (size: number) => {
    this.setState({ size });
  };
}

export const playerControlsStore = new PlayerControlsStore();
