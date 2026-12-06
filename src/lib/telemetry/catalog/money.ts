/**
 * Paid plans: upgrade prompts and features held back for a paid plan. Each name's comment says when
 * it fires and what its detail and numbers hold.
 *
 * No paid plan exists yet, so only the donations are counted. PLANNED, NOT EMITTED YET (add each
 * here with the UI that fires it):
 * - `upgrade.prompt.shown` (detail = where the offer shows),
 * - `upgrade.started` (the person goes to pay),
 * - `upgrade.finished` (a paid plan is bought),
 * - `paid-feature.blocked` (detail = the feature held back for a paid plan).
 */
export const MONEY_EVENTS = [
  /** A Donate button (the Player's and the Composer's menus) is pressed, to the donate page. */
  'money.donate.opened',
  /** A way to donate is pressed on the donate page, leaving for it; detail = paypal or kofi, value = 1 when Monthly was chosen. */
  'money.donate.started',
] as const;
