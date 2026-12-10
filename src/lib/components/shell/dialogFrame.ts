/**
 * The options of the App's dialog frame (DialogFrame.svelte), typed so that a wrong combination
 * cannot be written: the comment at the top of src/lib/stores/AsyncPromptStore.svelte.ts says each.
 */
import type { Snippet } from 'svelte';
import type { AnswersLook } from '$stores/AsyncPromptStore.svelte';

/** One of the App's questions, one text as it was written. */
export type DialogQuestionHead = {
  readonly question: string;
  readonly title?: never;
  readonly text?: never;
};

/**
 * A title in bold on one line, after the dialog's icon (DialogFrame's `icon`, which a titled head
 * always has), and an optional text under the two, the frame's whole width.
 */
export type DialogTitleHead = {
  readonly title: string;
  readonly text?: string;
  readonly question?: never;
};

/**
 * What the head says: a question, or a title and its text; never both. The frame ties them to the
 * dialog for a screen reader.
 */
export type DialogHead = DialogQuestionHead | DialogTitleHead;

/**
 * How the frame is laid out: its width, and where the answers sit. `minWidth`, a CSS length, is the
 * least the frame is wide, over either width (for answers that should stand in one row); it is still
 * no wider than the screen, a rem short of each side.
 */
export type DialogLook = Pick<AnswersLook, 'width' | 'actions'> & {
  readonly minWidth?: string;
};

/**
 * How a dialog closes unanswered: `onclose`, which Escape and Back call (closesOnBack; for one of
 * the App's questions only where it is cancellable), and, each off unless asked for, a close
 * button in the frame's corner and a press on the backdrop beside it. None of them closes it while
 * `disabled`.
 */
export interface DialogClose {
  readonly onclose: () => void;
  readonly button?: boolean;
  readonly backdrop?: boolean;
  readonly disabled?: boolean;
}

/**
 * What makes a dialog with a body of its own modal, as the frame holds it: focus goes into it as it
 * is shown (to `focus`, or the dialog itself) and back to `returnFocus` as it closes, Tab stays in
 * it, focus that leaves it for the page comes back, and Escape closes it; all only while it is the
 * topmost of the frames open. No key pressed in it, or aimed at the page behind it, reaches the
 * App's keys either (the Player's and the Composer's notes, their shortcuts), unless
 * `keysStayInside` is false. The frame is mounted once for each dialog opened: a caller that opens
 * one in the place of another keys it anew.
 */
export interface DialogModal {
  readonly returnFocus: Element | null;
  readonly focus?: () => HTMLElement | null | undefined;
  /** True unless said otherwise. */
  readonly keysStayInside?: boolean;
  /**
   * Drawn over everything else the shell draws, the screen that asks to turn the device included,
   * and over every other frame, whenever those opened: for what must be read before anything else
   * can be done. Read once, as the dialog opens.
   */
  readonly foremost?: boolean;
}

/** A way back to the step before, on the left of the footer. */
export interface DialogBack {
  readonly text: string;
  readonly onclick: () => void;
  readonly disabled?: boolean;
}

/** The line beside the answers: a counter, a hint. */
export type DialogFooter = string | Snippet;
