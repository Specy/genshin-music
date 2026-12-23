/** The OS "reduce motion" setting, as a media query. */
export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/**
 * Whether the OS asks for less motion, read once at the moment of asking. For a value a component
 * draws from and that must follow a change of the setting, use `new MediaQuery(REDUCED_MOTION_QUERY)`
 * from `svelte/reactivity` instead.
 *
 * `matchMedia` is optional-chained because the test DOM has none: there it answers "no", the same as
 * a browser with the setting off. `svelte/motion`'s `prefersReducedMotion` throws in that case.
 */
export function prefersReducedMotion(): boolean {
  return globalThis.matchMedia?.(REDUCED_MOTION_QUERY).matches ?? false;
}
