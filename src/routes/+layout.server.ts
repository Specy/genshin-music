import type { LayoutServerLoad } from './$types';

// The language the page is rendered in, chosen on the server (src/hooks.server.ts): the root layout
// renders in it, and the browser loads its strings before it takes the page over (./+layout.ts).
// English for every prerendered page, rendered at build time.
export const load: LayoutServerLoad = ({ locals }) => ({ lang: locals.lang });
