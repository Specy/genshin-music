import type { Attachment } from 'svelte/attachments';
import { SvelteMap } from 'svelte/reactivity';

/**
 * How long, in ms, a card takes no tap once it has arrived or begun to move to a new place: a tap
 * already on its way when the card came under it was aimed at what was there before (the card
 * that just left, the page). Its glide (Logger.svelte) and a little more.
 */
const STEADY_MS = 400;

/**
 * Takes no tap on a toast's slot while it is new or moving (STEADY_MS): the click is swallowed
 * before it reaches the card, its buttons or the page. A click from the keyboard (`detail` 0) is
 * aimed at the focus, wherever the card is, and always goes through.
 */
export const tapGuard: Attachment<HTMLElement> = (slot) => {
  let since = performance.now();
  const moved = (event: TransitionEvent) => {
    if (event.target === slot && event.propertyName === 'translate') since = event.timeStamp;
  };
  const click = (event: MouseEvent) => {
    if (event.detail === 0 || event.timeStamp - since >= STEADY_MS) return;
    event.preventDefault();
    event.stopPropagation();
  };
  slot.addEventListener('transitionrun', moved);
  slot.addEventListener('click', click, true);
  return () => {
    slot.removeEventListener('transitionrun', moved);
    slot.removeEventListener('click', click, true);
  };
};

/** How far, in px, a press moves before it is a swipe sideways, or, up or down, no swipe at all. */
const SLOP = 8;
/** Let go past this share of its card's width, a swipe dismisses the card. */
const FAR = 0.3;
/** Or let go moving at least this fast, in px per ms, the way it was swiped. */
const FLICK = 0.5;
/** The last stretch of a swipe, in ms, its speed at the release is taken over. */
const SPEED_SPAN = 80;

/**
 * Swiping a toast away, sideways, by touch, pen or mouse: the card follows the pointer, fading as
 * it goes; let go far enough or fast enough, it flies out the way it was swiped and is dismissed,
 * and otherwise it slides back. A press on a button can turn into a swipe, whose release then
 * presses nothing; one on the error code never does (it selects the code). Up and down are left
 * to the page, which scrolls (the card's `touch-action: pan-y`).
 */
export class ToastSwipe {
  /** The card being swiped, from the moment its press went far enough sideways. */
  id: number | null = $state(null);
  /** How far it is from where it was pressed, in px: right is positive. */
  dx = $state(0);
  /** The cards a swipe dismissed, each with the way it flies out: 1 right, -1 left. */
  readonly flung = new SvelteMap<number, 1 | -1>();
  #width = 1;

  constructor(private readonly dismiss: (id: number) => void) {}

  /** The swiped card's opacity: half gone at its own width away. */
  get opacity(): number {
    return 1 - 0.5 * Math.min(1, Math.abs(this.dx) / this.#width);
  }

  /** On the slot of the toast `id`. */
  on(id: number): Attachment<HTMLElement> {
    return (slot) => {
      let press: { pointerId: number; x: number; y: number; samples: [number, number][] } | null =
        null;
      // A swipe just let go: the click its release makes is no tap.
      let swallow = false;

      const stop = () => {
        press = null;
        if (this.id !== id) return;
        this.id = null;
        this.dx = 0;
      };
      // A press that never went sideways and was let go off the card has no release here (only a
      // swipe captures the pointer): the next press replaces it.
      const down = (event: PointerEvent) => {
        swallow = false;
        stop();
        if (!event.isPrimary || event.button !== 0) return;
        const target = event.target as Element;
        const card = target.closest('.logger-toast');
        if (card === null || target.closest('.logger-code') !== null) return;
        this.#width = card.getBoundingClientRect().width;
        press = {
          pointerId: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          samples: [[event.timeStamp, event.clientX]],
        };
      };
      const move = (event: PointerEvent) => {
        if (press === null || event.pointerId !== press.pointerId) return;
        const dx = event.clientX - press.x;
        if (this.id !== id) {
          const dy = event.clientY - press.y;
          if (Math.abs(dx) < SLOP && Math.abs(dy) < SLOP) return;
          // Up or down, or while another card is being swiped: no swipe.
          if (Math.abs(dy) >= Math.abs(dx) || this.id !== null) return stop();
          this.id = id;
          slot.setPointerCapture(event.pointerId);
        }
        this.dx = dx;
        press.samples.push([event.timeStamp, event.clientX]);
        while (press.samples.length > 2 && event.timeStamp - press.samples[0][0] > SPEED_SPAN) {
          press.samples.shift();
        }
      };
      const up = (event: PointerEvent) => {
        if (press === null || event.pointerId !== press.pointerId) return;
        const swiped = this.id === id;
        const dx = this.dx;
        const [[t0, x0]] = press.samples;
        const speed = event.timeStamp > t0 ? (event.clientX - x0) / (event.timeStamp - t0) : 0;
        stop();
        if (!swiped) return;
        swallow = true;
        const out =
          Math.abs(dx) >= FAR * this.#width ||
          (Math.abs(speed) >= FLICK && Math.sign(speed) === Math.sign(dx));
        if (!out) return;
        this.flung.set(id, dx > 0 ? 1 : -1);
        this.dismiss(id);
      };
      const cancel = (event: PointerEvent) => {
        if (press !== null && event.pointerId === press.pointerId) stop();
      };
      // Only the slot's own capture: a touch is captured by the element it pressed until the swipe
      // takes it, and that element's loss bubbles up here.
      const lost = (event: PointerEvent) => {
        if (event.target === slot) cancel(event);
      };
      const click = (event: MouseEvent) => {
        if (!swallow) return;
        swallow = false;
        event.preventDefault();
        event.stopPropagation();
      };

      slot.addEventListener('pointerdown', down);
      slot.addEventListener('pointermove', move);
      slot.addEventListener('pointerup', up);
      slot.addEventListener('pointercancel', cancel);
      slot.addEventListener('lostpointercapture', lost);
      slot.addEventListener('click', click, true);
      return () => {
        slot.removeEventListener('pointerdown', down);
        slot.removeEventListener('pointermove', move);
        slot.removeEventListener('pointerup', up);
        slot.removeEventListener('pointercancel', cancel);
        slot.removeEventListener('lostpointercapture', lost);
        slot.removeEventListener('click', click, true);
        stop();
        this.flung.delete(id);
      };
    };
  }
}
