/** How long an answer about telemetry is kept, in calendar months from when it was given (./consent.svelte.ts). */
export const ANSWER_KEPT_MONTHS = 13;

/** When an answer given at `at` (ms since the epoch) stops counting: ANSWER_KEPT_MONTHS later, by the calendar. */
export function answerExpiresAt(at: number): number {
  const date = new Date(at);
  date.setMonth(date.getMonth() + ANSWER_KEPT_MONTHS);
  return date.getTime();
}
