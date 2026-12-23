import { createContext } from 'svelte';

/**
 * Whether the page being drawn shows the theme's background image, as AppBackground decided it:
 * from the theme's image for that page and the reduced-motion preference, following both while the
 * page is open. AppBackground is the ONE place that decides it; it puts `has-background-image` on
 * its wrapper for the stylesheets and hands this to what it wraps, so that a component that draws
 * something else from the same answer (the VSRG Composer's canvas mixes its colours when there is
 * no image) cannot disagree with the stylesheets.
 */
export interface PageBackground {
  readonly hasImage: boolean;
}

const [getPageBackgroundContext, setPageBackgroundContext, hasPageBackgroundContext] =
  createContext<PageBackground>();

export const setPageBackground = setPageBackgroundContext;

/** The page's background as its AppBackground decided it, or null outside one. */
export function getPageBackground(): PageBackground | null {
  return hasPageBackgroundContext() ? getPageBackgroundContext() : null;
}
