/**
 * The App's own questions: prompt (a text), promptSong (a new song's name, and where to keep it),
 * confirm (Yes or No) and select (one of some options). AsyncPrompt.svelte draws each in the App's
 * dialog frame (DialogFrame.svelte): the decoration at its corners, a height bounded by the screen
 * with the body scrolling between the question and the answers, and only the theme's colours.
 *
 * How a question looks is asked in its options object, the last argument of each, whose every part
 * is off unless asked for, so that a question that asks none looks as it always did:
 *   width: 'wide'               every question: a wider frame, for a question that lists or compares
 *   footer: '…'                 every question: a line in the footer, a counter or a hint
 *   actions: 'end'              prompt, promptSong and confirm: both answers on the right, the main
 *                               one last; left out, the first sits on the left and the last on the
 *                               right, as they always did
 *   emphasis: 'main' | 'safe'   prompt and promptSong: which answer wears the accent colour, the
 *                               main one (Ok) or the safe one (Cancel); left out, neither does
 *   placeholder: '…'            prompt and promptSong: what the empty field says it is for
 *                               ("Folder name"); the one part never off: left out, the field says
 *                               "Write here", so that it reads as a field (user, 2026-12-10)
 * One rule for every question: the answer emphasised wears the accent, every other answer is plain,
 * a layer off the dialog's background. A confirm emphasises Yes, and No where it is asked with a safe
 * answer (`safe`), which also has the focus: its emphasis is not asked apart. A select has no
 * answers of its own to place or emphasise: its options each take a tone instead, 'main' in the
 * accent colour or 'quiet', only an outline. Its options object also takes focus (the option
 * focused as it opens); a confirm's takes safe, labels and signal (each says what it does below).
 * Whether a question can be closed unanswered (Escape, a press beside it) is its cancellable
 * argument, as it always was.
 *
 * A dialog with a body of its own (a list, a comparison, steps with a way back) is drawn in the same
 * frame, which takes its options as its props (DialogFrame.svelte says each): the width and where
 * the answers sit as above, a footer line, a way back, and, off unless asked for, a close button in
 * its corner and closing by a press beside it. holdDialogs (src/lib/music/noticeDialogs.svelte.ts)
 * gives such a dialog its place in the queue of the App's dialogs. Those dialogs sit under these
 * questions.
 *
 * Calling prompt()/confirm()/select() again while one is already pending first resolves the
 * pending promise with null (supersede-cancel), then installs the new question.
 */

import type { SongPlace } from '$lib/sync/memory';

/** How any question looks; every part is off unless asked for (the comment at the top says each). */
export interface QuestionLook {
  readonly width?: 'usual' | 'wide';
  readonly footer?: string;
}

/** How a question with answers of its own (prompt, promptSong, confirm) looks, and places them. */
export interface PlacedLook extends QuestionLook {
  readonly actions?: 'apart' | 'end';
}

/** How a prompt looks, places its answers, and which it emphasises. */
export interface AnswersLook extends PlacedLook {
  readonly emphasis?: 'main' | 'safe';
}

export type AsyncPromptState = {
  question: string;
  cancellable: boolean;
  /**
   * Where a new song is kept, asked under its name (promptSong): the place chosen so far, or null
   * where the prompt asks only for a text, as every prompt did before accounts.
   */
  place: SongPlace | null;
  look: AnswersLook;
  /** What the empty field says it is for, or null for the prompt's own default. */
  placeholder: string | null;
  deferred: ((value: string | null) => void) | null;
};
export type AsyncConfirmState = {
  question: string;
  cancellable: boolean;
  /**
   * For a question whose Yes removes something: No has focus when it opens, Enter presses the
   * button that has focus rather than answering Yes, and focus goes back where it was at the end.
   */
  safe: boolean;
  /** The words on the two answers, or null for Yes and No. */
  labels: ConfirmLabels | null;
  look: PlacedLook;
  deferred: ((value: boolean | null) => void) | null;
};
/** The answer to a prompt for a new song's name: the name, and the place chosen, if one was asked. */
export type AsyncSongAnswer = {
  name: string;
  place: SongPlace | null;
};
/**
 * The words on a confirm's two answers, for a question whose Yes and No would make the person read
 * the question again to know which does what: yes on the answer that does it ("Sign out"), no on
 * the one that does not ("Cancel"). Each is already translated.
 */
export interface ConfirmLabels {
  readonly yes: string;
  readonly no: string;
}
/**
 * A prompt's options (prompt and promptSong): how it looks, and what its empty field says it is
 * for, already translated ("Folder name"); left out, it says a word of its own ("Write here"), so
 * that every prompt's field can be told for one.
 */
export type AsyncPromptOptions = AnswersLook & {
  placeholder?: string;
};
export type AsyncConfirmOptions = PlacedLook & {
  /** Also what a confirm emphasises: No where it is safe, and Yes otherwise. */
  safe?: boolean;
  /** The words on the two answers; left out, they are Yes and No. */
  labels?: ConfirmLabels;
  /**
   * Closes the question unanswered (null) when it aborts, as a question that holds only for the
   * person who was asked does once someone else is signed in; a question asked after it is kept.
   */
  signal?: AbortSignal;
};
export type AsyncSelectOptions<T> = QuestionLook & {
  /** The option whose button has focus when the question opens; focus goes back at the end. */
  focus?: T;
};
export type AsyncSelectOption<T> = {
  value: T;
  text: string;
  description?: string;
  disabled?: boolean;
  /** 'main': the answer most people give, in the accent colour; 'quiet': only an outline. */
  tone?: 'main' | 'quiet';
};
export type AsyncSelectState = {
  question: string;
  cancellable: boolean;
  /**
   * THE BOUNDARY. A `$state` field cannot carry the caller's type parameter, so the pending
   * options are held here with `unknown` values and the generic `select()` below does the
   * narrowing. Nothing on this side ever interprets a value: the dialog renders `text` /
   * `description` / `disabled` and answers with the very value it was handed, which `select()`
   * looks back up among the options that one call supplied — so the T that comes out is the T
   * that went in, by position, with no assertion anywhere.
   */
  options: AsyncSelectOption<unknown>[];
  /** The position of the option focused when the question opens, or null for none. */
  focus: number | null;
  look: QuestionLook;
  deferred: ((value: unknown) => void) | null;
};

/** The parts of a QuestionLook alone, out of options that carry other choices too. */
function questionLook(options: QuestionLook): QuestionLook {
  const { width, footer } = options;
  return {
    ...(width !== undefined && { width }),
    ...(footer !== undefined && { footer }),
  };
}

/** The parts of a PlacedLook alone, out of options that carry other choices too. */
function placedLook(options: PlacedLook): PlacedLook {
  const { actions } = options;
  return {
    ...questionLook(options),
    ...(actions !== undefined && { actions }),
  };
}

/** The parts of an AnswersLook alone, out of options that carry other choices too. */
function answersLook(options: AnswersLook): AnswersLook {
  const { emphasis } = options;
  return {
    ...placedLook(options),
    ...(emphasis !== undefined && { emphasis }),
  };
}

class AsyncPromptStore {
  promptState: AsyncPromptState = $state({
    question: '',
    cancellable: true,
    place: null,
    look: {},
    placeholder: null,
    deferred: null,
  });
  confirmState: AsyncConfirmState = $state({
    question: '',
    cancellable: true,
    safe: false,
    labels: null,
    look: {},
    deferred: null,
  });
  selectState: AsyncSelectState = $state({
    question: '',
    cancellable: true,
    options: [],
    focus: null,
    look: {},
    deferred: null,
  });

  prompt = (question: string, cancellable = true, options: AsyncPromptOptions = {}) => {
    if (this.promptState.deferred) this.promptState.deferred(null);
    return new Promise<string | null>((res) => {
      Object.assign(this.promptState, {
        question,
        cancellable,
        place: null,
        look: answersLook(options),
        placeholder: options.placeholder ?? null,
        deferred: res,
      });
    });
  };

  /**
   * Asks a new song's name and, with `place` given, where to keep it, starting at `place`: the
   * dialog shows the choice under the name while the music switch is on and someone is signed in
   * (src/lib/music/songPlaces.svelte.ts says which to start at). With `place` null it is the
   * prompt above, and answers the place as null.
   */
  promptSong = (question: string, place: SongPlace | null, options: AsyncPromptOptions = {}) => {
    if (this.promptState.deferred) this.promptState.deferred(null);
    return new Promise<AsyncSongAnswer | null>((res) => {
      Object.assign(this.promptState, {
        question,
        cancellable: true,
        place,
        look: answersLook(options),
        placeholder: options.placeholder ?? null,
        // The place is read as the name is answered, so it is the one shown at that moment.
        deferred: (name: string | null) =>
          res(name === null ? null : { name, place: this.promptState.place }),
      });
    });
  };

  answerPrompt = (answer: string | null) => {
    if (this.promptState.deferred) {
      this.promptState.deferred(answer);
    } else {
      console.warn('No deferred prompt');
    }
    this.promptState.deferred = null;
  };

  confirm = (question: string, cancellable = true, options: AsyncConfirmOptions = {}) => {
    if (this.confirmState.deferred) this.confirmState.deferred(null);
    const { signal } = options;
    if (signal?.aborted) return Promise.resolve(null);
    return new Promise<boolean | null>((res) => {
      const deferred = (answer: boolean | null) => res(answer);
      Object.assign(this.confirmState, {
        question,
        cancellable,
        safe: options.safe ?? false,
        labels: options.labels ?? null,
        look: placedLook(options),
        deferred,
      });
      signal?.addEventListener(
        'abort',
        () => {
          if (this.confirmState.deferred === deferred) this.answerConfirm(null);
        },
        { once: true }
      );
    });
  };

  answerConfirm = (answer: boolean | null) => {
    if (this.confirmState.deferred) {
      this.confirmState.deferred(answer);
    } else {
      console.warn('No deferred confirm');
    }
    this.confirmState.deferred = null;
  };

  select = <T>(
    question: string,
    options: AsyncSelectOption<T>[],
    cancellable = true,
    choices: AsyncSelectOptions<T> = {}
  ) => {
    if (this.selectState.deferred) this.selectState.deferred(null);
    const focus = options.findIndex((option) => option.value === choices.focus);
    return new Promise<T | null>((res) => {
      Object.assign(this.selectState, {
        question,
        cancellable,
        options,
        focus: 'focus' in choices && focus !== -1 ? focus : null,
        look: questionLook(choices),
        // The narrowing the state's boundary note describes. The lookup runs over the STATE's
        // options rather than the array captured here, so it compares what the dialog actually
        // read against what the dialog answered with — `$state` deep-proxies whatever it stores,
        // and an object-valued option read back out is a proxy, never the caller's own reference.
        // The value handed back then comes from the captured, typed array at the same position,
        // so it is a T without being asserted to be one. A miss — a cancel's null included —
        // answers null.
        deferred: (answer: unknown) => {
          const index = this.selectState.options.findIndex((option) => option.value === answer);
          res(index === -1 ? null : options[index].value);
        },
      });
    });
  };

  answerSelect = (answer: unknown) => {
    if (this.selectState.deferred) {
      this.selectState.deferred(answer);
    } else {
      console.warn('No deferred select');
    }
    this.selectState.deferred = null;
  };

  clearAll = () => {
    if (this.promptState.deferred) this.promptState.deferred(null);
    if (this.confirmState.deferred) this.confirmState.deferred(null);
    if (this.selectState.deferred) this.selectState.deferred(null);
  };
}

export const asyncPromptStore = new AsyncPromptStore();

export async function asyncPrompt(
  question: string,
  cancellable = true,
  options: AsyncPromptOptions = {}
): Promise<string | null> {
  return asyncPromptStore.prompt(question, cancellable, options);
}

export async function asyncConfirm(
  question: string,
  cancellable = true,
  options: AsyncConfirmOptions = {}
): Promise<boolean | null> {
  return asyncPromptStore.confirm(question, cancellable, options);
}

export async function asyncSelect<T>(
  question: string,
  options: AsyncSelectOption<T>[],
  cancellable = true,
  choices: AsyncSelectOptions<T> = {}
): Promise<T | null> {
  return asyncPromptStore.select(question, options, cancellable, choices);
}
