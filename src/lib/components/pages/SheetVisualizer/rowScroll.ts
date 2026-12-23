/**
 * THE SCROLL OF A SHEET THAT FOLLOWS A LISTEN when the row heard changes (SheetFollow's hosts: the
 * Sheet Visualizer's page, the Song Library's sheet panel): a short glide to the new row rather
 * than a jump, so the eye keeps its place (the owner, 2026-12-09). Its own and not the browser's
 * smooth scroll, whose length cannot be told and which, on a fast song, was still on its way when
 * the next row came. At once, as before, when the way is long (a seek, a loop starting over, a
 * listen begun far from where the sheet stood) and for a person who asks for less motion.
 *
 * The person's own scrolling wins: when the sheet is found anywhere but where the glide left it
 * (a wheel, a finger, the scrollbar, a key), the glide stops there. The next row heard scrolls to
 * it again, as before.
 */

/** How long a glide takes, in ms. */
const GLIDE_MS = 220;
/** Farther than this many rows, the sheet is there at once. */
const GLIDE_MAX_ROWS = 3;

export class RowScroll {
  #frame = 0;

  /**
   * Scrolls `box` (the page itself when null) to `top`, gliding when that is at most a few rows of
   * `rowPitch` px away.
   */
  to(box: HTMLElement | null, top: number, rowPitch: number): void {
    this.stop();
    const read = () => (box === null ? window.scrollY : box.scrollTop);
    const write = (y: number) => {
      if (box === null) window.scrollTo({ top: y, behavior: 'instant' });
      else box.scrollTo({ top: y, behavior: 'instant' });
    };
    const end =
      box === null
        ? document.documentElement.scrollHeight - window.innerHeight
        : box.scrollHeight - box.clientHeight;
    const target = Math.max(0, Math.min(top, end));
    const from = read();
    const distance = target - from;
    if (Math.abs(distance) < 1) return;
    const lessMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (lessMotion || Math.abs(distance) > GLIDE_MAX_ROWS * rowPitch) {
      write(target);
      return;
    }
    // one clock for the start and every step: a frame's own timestamp may count from another origin (jsdom's does)
    const start = performance.now();
    let left = from;
    const step = () => {
      // scrolled by someone else since the last step: theirs stands
      if (Math.abs(read() - left) > 1) {
        this.#frame = 0;
        return;
      }
      const done = Math.min(1, (performance.now() - start) / GLIDE_MS);
      left = done === 1 ? target : from + distance * (1 - (1 - done) ** 3);
      write(left);
      this.#frame = done === 1 ? 0 : requestAnimationFrame(step);
    };
    this.#frame = requestAnimationFrame(step);
  }

  /** Stops a glide where it is. */
  stop(): void {
    if (this.#frame !== 0) cancelAnimationFrame(this.#frame);
    this.#frame = 0;
  }
}
