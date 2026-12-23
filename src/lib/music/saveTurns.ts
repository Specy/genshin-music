/**
 * One save at a time, for one editor (./editorSession.svelte.ts): a save asked for while one is
 * under way begins once it has ended, and a second ask for the same song before it began joins it.
 * A save takes what it writes, and the version it is made from, as it begins: so it writes the
 * newest content, from the version the save before it left.
 */
export class SaveTurns<K, T> {
  /** The last save asked for, which the next one waits for. */
  #turn: Promise<unknown> = Promise.resolve();
  /** The save asked for that has not begun yet. */
  #waiting: { readonly key: K; readonly answer: Promise<T> } | null = null;

  /** Runs `save`, of `key`, once the save before it has ended; joins one of `key` not begun yet. */
  ask(key: K, save: () => Promise<T>): Promise<T> {
    const waiting = this.#waiting;
    if (waiting !== null && waiting.key === key) return waiting.answer;
    const answer: Promise<T> = this.#turn.then(() => {
      if (this.#waiting?.answer === answer) this.#waiting = null;
      return save();
    });
    this.#waiting = { key, answer };
    this.#turn = answer.catch(() => undefined);
    return answer;
  }
}
