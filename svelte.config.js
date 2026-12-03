import adapter from '@sveltejs/adapter-cloudflare';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import fs from 'node:fs';

// Build-time DEFAULT-game selection (spec §5.5 + ADR-0003): games are DISCOVERED
// from src/lib/games/<id>/game.json folders; PUBLIC_GAME picks which one the
// `$game` alias resolves to (fallback: genshin). All games' JSON metadata is
// bundled regardless via games/registry.ts — a future runtime game switch only
// replaces the alias consumer, not this discovery.
const discoveredGames = fs
  .readdirSync('./src/lib/games', { withFileTypes: true })
  .filter((d) => d.isDirectory() && fs.existsSync(`./src/lib/games/${d.name}/game.json`))
  .map((d) => d.name);
const gameId = discoveredGames.includes(process.env.PUBLIC_GAME)
  ? process.env.PUBLIC_GAME
  : 'genshin';
// '' for production build:all; '/skyMusic' | '/genshinMusic' for *-no-root builds
const basePath = process.env.PUBLIC_BASE_PATH ?? '';

/** @type {import('@sveltejs/kit').Config} */
const config = {
  preprocess: vitePreprocess(),
  kit: {
    // scripts/buildApp.js sets BUILD_VERSION_NAME to the same per-build timestamp it gives
    // PUBLIC_SW_VERSION, so every deploy publishes a distinct `_app/version.json`. This value is
    // NOT inert even though no app code reads `updated` from `$app/state`: Kit's own client
    // fetches version.json whenever a load throws or a navigation resolves >= 400, and on a
    // mismatch updates the service worker and does a full `location.href` navigation to the
    // target URL instead of rendering +error.svelte (runtime/client/client.js). That is the only
    // thing rescuing a tab left open across a deploy when a hashed chunk it imports is gone -
    // the SW's SKIP_WAITING prompt handles the precache side, not this one. Pinning it to a
    // constant silently disables that recovery; scripts/commentOnlyCheck.js and
    // scripts/classAttrCheck.js do pin it deliberately, to prove two builds of identical source
    // are byte-identical. The 'dev' fallback only applies to a bare `vite build`/`vite dev`.
    version: { name: process.env.BUILD_VERSION_NAME || 'dev' },
    // Cloudflare Workers with static assets (wrangler.jsonc). Every page that prerenders is written
    // as a static asset, served without running the Worker; the Worker renders the rest on the
    // server: the Song Library's three pages, and the App's own "page not found" for an address that
    // matches nothing (the old static export served an unprerendered 404.html shell for that, which
    // this replaces). The adapter writes to .svelte-kit/cloudflare, as wrangler.jsonc's top level
    // says, and scripts/buildApp.js moves each game's build to build/<game> (BUILD_PATH).
    adapter: adapter({
      config: 'wrangler.jsonc',
      // The development server's `platform.env` (the MUSIC binding): wrangler.jsonc's top level,
      // which binds the local music Worker, or its local-beta environment, Beta's, when the run
      // chose Beta's service (scripts/musicService.js, --music=beta).
      platformProxy: {
        configPath: 'wrangler.jsonc',
        persist: false,
        ...(process.env.MUSIC_SERVICE === 'beta' && { environment: 'local-beta' }),
      },
    }),
    paths: {
      base: basePath,
      // absolute asset URLs, mirroring the old app's output; relative refs
      // would break bare /genshinMusic (no trailing slash) on the
      // single-domain deploy
      relative: false,
    },
    alias: {
      $game: `./src/lib/games/${gameId}`,
      $core: './src/lib/core',
      $cmp: './src/lib/components',
      $stores: './src/lib/stores',
      $i18n: './src/lib/i18n',
    },
    // Phase 5 Task 1: Kit auto-registers src/service-worker.ts by default; this app
    // registers it manually instead (Task 2), exactly as old's next.config.js set
    // `register: false` on its `withSerwist` call for the same reason (see
    // src/service-worker.ts's own header). Must land in the same commit as that file
    // — without this, Kit's default auto-registration and Task 2's manual one would
    // both run.
    serviceWorker: {
      register: false,
    },
    prerender: {
      // Nothing links to the sitemap, so the crawler never reaches it on its own. Written
      // base-RELATIVE: Kit prepends the configured base to each entry itself, and a
      // base-prefixed one here builds /skyMusic/skyMusic/sitemap.xml and fails the *-no-root
      // builds. Any broken internal link or asset the crawler finds fails the build (Kit's
      // default handleHttpError) - on the *-no-root builds that includes every href/src that
      // forgot `base`/AppLink.
      entries: ['*', '/sitemap.xml'],
    },
  },
};

export default config;
