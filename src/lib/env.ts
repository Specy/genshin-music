// PUBLIC_IS_BETA is only ever set (to the literal string 'true') by the beta-deploy CI
// workflows (.github/workflows/deployBeta.yml, deployBetaSingleDomain.yml) — every other
// build (dev, the production Deploy.yml, this repo's own pnpm run build*) leaves it unset.
//
// $env/static/public requires every named import to exist in the environment at
// sync/build time (Kit generates that virtual module's exports by enumerating the actual
// PUBLIC_-prefixed vars it finds) — importing an absent one is a hard error. Verified
// empirically: `import {PUBLIC_IS_BETA} from '$env/static/public'` with the var unset
// fails `svelte-check` with "Module '\"$env/static/public\"' has no exported member
// 'PUBLIC_IS_BETA'" (and fails the Vite build the same way), so that form can't be used
// for an optional flag. Falling back to Vite's own import.meta.env instead: Vite exposes
// any process env var matching Kit's publicPrefix ('PUBLIC_' by default) on
// import.meta.env automatically (the same mechanism $env/static/public itself is built
// on) — undefined when unset, the literal string when set. Verified empirically via
// `PUBLIC_IS_BETA=true pnpm run build:genshin` + grepping the emitted output for the
// inlined `true`.
export const IS_BETA = import.meta.env.PUBLIC_IS_BETA === 'true';

// PUBLIC_DRAWN_PREVIEWS is set, to the literal string 'off', only by a build for the experiment
// environment (scripts/experiment.js): its Workers are on Workers Free, where drawing the picture
// of a link preview does not fit in the CPU a request may use, so its pages name the Song
// Library's picture, as every build did before ($lib/music/library/previewPicture.ts). Unset
// everywhere else, where the pictures are drawn. Read as IS_BETA is, and for the same reason.
export const DRAWN_PREVIEWS = import.meta.env.PUBLIC_DRAWN_PREVIEWS !== 'off';

// PUBLIC_CANONICAL_ORIGIN overrides each game's own `meta.canonicalOrigin` (game.json).
// Unset in every build today, so each game canonicalises to its own production origin;
// the single-domain deploy sets it once and every page follows. Read through
// import.meta.env for the same reason IS_BETA is: $env/static/public hard-errors on an
// import that is not present in the environment, which an optional var never is.
export const CANONICAL_ORIGIN_OVERRIDE = import.meta.env.PUBLIC_CANONICAL_ORIGIN as
  | string
  | undefined;
