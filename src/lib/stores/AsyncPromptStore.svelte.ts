// Calling prompt()/confirm()/select() again while one is already pending first resolves the
// pending promise with null (supersede-cancel), then installs the new
// question/cancellable/deferred.

import type { SongPlace } from '$lib/sync/memory';

export type AsyncPromptState = {
  question: string;
  cancellable: boolean;
  /**
   * Where a new song is kept, asked under its name (promptSong): the place chosen so far, or null
   * where the prompt asks only for a text, as every prompt did before accounts.
   */
  place: SongPlace | null;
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
  deferred: ((value: boolean | null) => void) | null;
};
/** The answer to a prompt for a new song's name: the name, and the place chosen, if one was asked. */
export type AsyncSongAnswer = {
  name: string;
  place: SongPlace | null;
};
export type AsyncConfirmOptions = {
  safe?: boolean;
  /**
   * Closes the question unanswered (null) when it aborts, as a question that holds only for the
   * person who was asked does once someone else is signed in; a question asked after it is kept.
   */
  signal?: AbortSignal;
};
export type AsyncSelectOptions<T> = {
  /** The option whose button has focus when the question opens; focus goes back at the end. */
  focus?: T;
};
export type AsyncSelectOption<T> = {
  value: T;
  text: string;
  description?: string;
  disabled?: boolean;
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
  deferred: ((value: unknown) => void) | null;
};

class AsyncPromptStore {
  promptState: AsyncPromptState = $state({
    question: '',
    cancellable: true,
    place: null,
    deferred: null,
  });
  confirmState: AsyncConfirmState = $state({
    question: '',
    cancellable: true,
    safe: false,
    deferred: null,
  });
  selectState: AsyncSelectState = $state({
    question: '',
    cancellable: true,
    options: [],
    focus: null,
    deferred: null,
  });

  prompt = (question: string, cancellable = true) => {
    if (this.promptState.deferred) this.promptState.deferred(null);
    return new Promise<string | null>((res) => {
      Object.assign(this.promptState, {
        question,
        cancellable,
        place: null,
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
  promptSong = (question: string, place: SongPlace | null) => {
    if (this.promptState.deferred) this.promptState.deferred(null);
    return new Promise<AsyncSongAnswer | null>((res) => {
      Object.assign(this.promptState, {
        question,
        cancellable: true,
        place,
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

export async function asyncPrompt(question: string): Promise<string | null> {
  return asyncPromptStore.prompt(question);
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
