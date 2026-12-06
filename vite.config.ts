import adapter from '@sveltejs/adapter-cloudflare';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import fs from 'node:fs';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig, lazyPlugins } from 'vite-plus';
import { visualizer } from 'rollup-plugin-visualizer';
import Icons from 'unplugin-icons/vite';

// Build-time DEFAULT-game selection (spec §5.5 + ADR-0003): games are DISCOVERED
// from src/lib/games/<id>/game.json folders; PUBLIC_GAME picks which one the
// `$game` alias resolves to (fallback: genshin). All games' JSON metadata is
// bundled regardless via games/registry.ts — a future runtime game switch only
// replaces the alias consumer, not this discovery. Read from this file's own folder, and only
// when the plugins are built: `vp lint` and `vp fmt` load this config from packages/song-format
// too, where ./src/lib/games is not there.
function chosenGame(): string {
  const games = new URL('./src/lib/games/', import.meta.url);
  const discovered = fs
    .readdirSync(games, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(new URL(`${d.name}/game.json`, games)))
    .map((d) => d.name);
  const requested = process.env.PUBLIC_GAME;
  return requested !== undefined && discovered.includes(requested) ? requested : 'genshin';
}

// Where @specy/specy-client really is, for `server.fs.allow` below while it is a `link:`; read from
// this file's own folder, and nothing where it is not installed (`vp lint` from packages/song-format).
function linkedSpecyClient(): string[] {
  const installed = new URL('./node_modules/@specy/specy-client', import.meta.url);
  return fs.existsSync(installed) ? [fs.realpathSync(installed)] : [];
}

// '' for production build:all; '/skyMusic' | '/genshinMusic' for *-no-root builds
const basePath = (process.env.PUBLIC_BASE_PATH ?? '') as '' | `/${string}`;

// P5 Task 3: named replacement for old's @next/bundle-analyzer (spec §4.1).
// scripts/buildApp.js spawns `pnpm run build` with `...process.env`, so ANALYZE
// propagates from the `build:*:analyze` scripts without touching that script.
// filename is repo-root-relative (rollup-plugin-visualizer writes via
// fs.writeFile(filename, ...) against process.cwd(), not an output dir) and
// matches .gitignore's pre-existing `build-stats.html` entry — do not
// introduce a second ignored artifact name.
// unplugin-icons must come BEFORE sveltekit(): it resolves `~icons/<set>/<name>` to Svelte
// COMPONENT SOURCE, which the svelte plugin then has to compile - the other order hands the
// svelte plugin nothing to compile and the import stays raw source at runtime.
//
// Icon sets are installed per collection (@iconify-json/fa6-solid, matching the Font Awesome
// icons this app already inlines by hand); add another @iconify-json/* devDependency to use
// another set. Only the icons actually imported end up in the bundle. Type declarations for
// the virtual `~icons/*` modules are referenced from src/app.d.ts.
// Lazy-loaded so `vp fmt` and `vp lint` (including from workspace subdirectories like
// packages/song-format) read `fmt`/`lint` without booting SvelteKit's plugin.
const plugins = lazyPlugins(() => {
  const list = [
    Icons({ compiler: 'svelte' }),
    sveltekit({
      preprocess: vitePreprocess(),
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
        // The development server's Worker environment (the MUSIC binding, read through
        // $lib/server/workerEnv.ts): wrangler.jsonc's top level,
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
      // SvelteKit 3 no longer makes `$lib` itself; it stays an alias here, as the others, rather
      // than the `#lib` subpath import Kit now prefers: `$game` has to follow PUBLIC_GAME, which a
      // static package.json `imports` map cannot (ADR-0021).
      alias: {
        $lib: './src/lib',
        $game: `./src/lib/games/${chosenGame()}`,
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
      serviceWorker: { register: false },
      prerender: {
        // Nothing links to the sitemap, so the crawler never reaches it on its own. Written
        // base-RELATIVE: Kit prepends the configured base to each entry itself, and a
        // base-prefixed one here builds /skyMusic/skyMusic/sitemap.xml and fails the *-no-root
        // builds. Any broken internal link or asset the crawler finds fails the build (Kit's
        // default handleHttpError) - on the *-no-root builds that includes every href/src that
        // forgot `base`/AppLink.
        entries: ['*', '/sitemap.xml'],
      },
    }),
  ];

  if (process.env.ANALYZE === 'true') {
    list.push(
      visualizer({
        filename: 'build-stats.html',
        gzipSize: true,
        brotliSize: true,
        template: 'treemap',
      })
    );
  }
  return list;
});

export default defineConfig({
  // `vp dev`, `vp build` and `vp preview` at the workspace root target the app itself
  // rather than asking to pick between `.` and `packages/song-format`.
  defaultPackage: '.',
  fmt: {
    useTabs: false,
    tabWidth: 2,
    semi: true,
    singleQuote: true,
    trailingComma: 'es5',
    printWidth: 100,
    // Off by default in Oxfmt; mirrors the `prettier-plugin-svelte` setup the project had.
    svelte: {},
    sortPackageJson: false,
    ignorePatterns: [
      'build/',
      '.svelte-kit/',
      'node_modules/',
      'static/',
      'test/',
      '.claude/',
      '.superpowers/',
      'src/lib/core/',
      'pnpm-lock.yaml',
    ],
  },
  // Oxlint lints everything except the Svelte files, which stay on ESLint (`eslint.config.js`)
  // for `eslint-plugin-svelte`. The rules mirror the ESLint and typescript-eslint recommended
  // sets the project had.
  lint: {
    ignorePatterns: [
      'build/',
      '.svelte-kit/',
      'static/',
      // The App's tests, at the root only: packages/song-format's are linted and type-checked
      // with the package (its `check`).
      '/test/',
      'node_modules/',
      '.claude/',
      '.superpowers/',
      'src/lib/core/',
      '**/*.svelte',
      '**/*.svelte.ts',
      '**/*.svelte.js',
    ],
    plugins: ['typescript'],
    categories: { correctness: 'off' },
    env: { browser: true, node: true },
    rules: {
      // ESLint recommended
      'constructor-super': 'error',
      'for-direction': 'error',
      'getter-return': 'error',
      'no-async-promise-executor': 'error',
      'no-case-declarations': 'error',
      'no-class-assign': 'error',
      'no-compare-neg-zero': 'error',
      'no-cond-assign': 'error',
      'no-const-assign': 'error',
      'no-constant-binary-expression': 'error',
      'no-constant-condition': 'error',
      'no-control-regex': 'error',
      'no-debugger': 'error',
      'no-delete-var': 'error',
      'no-dupe-class-members': 'error',
      'no-dupe-else-if': 'error',
      'no-dupe-keys': 'error',
      'no-duplicate-case': 'error',
      'no-empty': 'error',
      'no-empty-character-class': 'error',
      'no-empty-pattern': 'error',
      'no-empty-static-block': 'error',
      'no-ex-assign': 'error',
      'no-extra-boolean-cast': 'error',
      'no-fallthrough': 'error',
      'no-func-assign': 'error',
      'no-global-assign': 'error',
      'no-import-assign': 'error',
      'no-invalid-regexp': 'error',
      'no-irregular-whitespace': 'error',
      'no-loss-of-precision': 'error',
      'no-misleading-character-class': 'error',
      'no-new-native-nonconstructor': 'error',
      'no-nonoctal-decimal-escape': 'error',
      'no-obj-calls': 'error',
      'no-prototype-builtins': 'error',
      'no-redeclare': 'error',
      'no-regex-spaces': 'error',
      'no-self-assign': 'error',
      'no-setter-return': 'error',
      'no-shadow-restricted-names': 'error',
      'no-sparse-arrays': 'error',
      'no-this-before-super': 'error',
      'no-unassigned-vars': 'error',
      'no-unreachable': 'error',
      'no-unsafe-finally': 'error',
      'no-unsafe-negation': 'error',
      'no-unsafe-optional-chaining': 'error',
      'no-unused-labels': 'error',
      'no-unused-private-class-members': 'error',
      'no-useless-backreference': 'error',
      'no-useless-catch': 'error',
      'no-with': 'error',
      'preserve-caught-error': 'error',
      'require-yield': 'error',
      'use-isnan': 'error',
      'valid-typeof': 'error',
      // typescript-eslint recommended
      'no-array-constructor': 'error',
      'no-unused-expressions': 'error',
      'no-unused-vars': 'error',
      'typescript/ban-ts-comment': 'error',
      'typescript/no-duplicate-enum-values': 'error',
      'typescript/no-empty-object-type': 'error',
      'typescript/no-explicit-any': 'error',
      'typescript/no-extra-non-null-assertion': 'error',
      'typescript/no-misused-new': 'error',
      'typescript/no-namespace': 'error',
      'typescript/no-non-null-asserted-optional-chain': 'error',
      'typescript/no-require-imports': 'error',
      'typescript/no-this-alias': 'error',
      'typescript/no-unnecessary-type-constraint': 'error',
      'typescript/no-unsafe-declaration-merging': 'error',
      'typescript/no-unsafe-function-type': 'error',
      'typescript/no-wrapper-object-types': 'error',
      'typescript/prefer-as-const': 'error',
      'typescript/prefer-namespace-keyword': 'error',
      'typescript/triple-slash-reference': 'error',
    },
    overrides: [
      {
        // typescript-eslint's `eslint-recommended`: the compiler checks what these rules
        // would, and TypeScript code is held to the modern forms.
        files: ['**/*.ts', '**/*.tsx', '**/*.mts', '**/*.cts'],
        rules: {
          'constructor-super': 'off',
          'getter-return': 'off',
          'no-class-assign': 'off',
          'no-const-assign': 'off',
          'no-dupe-class-members': 'off',
          'no-dupe-keys': 'off',
          'no-func-assign': 'off',
          'no-import-assign': 'off',
          'no-new-native-nonconstructor': 'off',
          'no-obj-calls': 'off',
          'no-redeclare': 'off',
          'no-setter-return': 'off',
          'no-this-before-super': 'off',
          'no-unreachable': 'off',
          'no-unsafe-negation': 'off',
          'no-with': 'off',
          'no-var': 'error',
          'prefer-const': 'error',
          'prefer-rest-params': 'error',
          'prefer-spread': 'error',
        },
      },
      {
        // The compiler covers undefined names in TypeScript.
        files: ['**/*.js', '**/*.mjs'],
        rules: { 'no-undef': 'error' },
      },
      {
        // The service worker runs off-main-thread and has its own global scope.
        files: ['src/service-worker.ts', 'src/service-worker/**/*.ts'],
        env: { serviceworker: true },
      },
    ],
  },
  plugins,
  // The development server's pages are rendered as the Worker would render them: the Cloudflare
  // adapter has the server's dependencies pre-bundled for a "neutral" platform, which reads no
  // package's `main` unless told to. A dependency of a dependency that has only `main` (q, under
  // @insertish/zangodb) is then left as a bare `require`, and every page answers 500.
  environments: {
    ssr: { optimizeDeps: { rolldownOptions: { resolve: { mainFields: ['module', 'main'] } } } },
  },
  // Vite only exposes import.meta.env.* for vars matching envPrefix (default: just
  // 'VITE_'). Kit's own $env/static|dynamic/public modules read process.env directly
  // and don't go through this — but src/lib/env.ts (Task 9) sources PUBLIC_IS_BETA via
  // plain import.meta.env (see that file's header comment for why), which needs the
  // 'PUBLIC_' prefix registered here too or it's always undefined. Verified empirically:
  // without this line, a PUBLIC_IS_BETA=true build still inlined IS_BETA as false.
  envPrefix: ['VITE_', 'PUBLIC_'],
  // TEMPORARY, with package.json's `link:` to specy-services' unpublished @specy/specy-client v2:
  // a linked package is served from where it really is, outside this folder, which the development
  // server refuses unless it is allowed here. Inside node_modules (a published version) this is
  // what Vite allows anyway; remove it when the link goes.
  // A list here replaces Vite's own (the project), so the project is named again beside the linked client.
  server: {
    fs: { allow: [fs.realpathSync(new URL('.', import.meta.url)), ...linkedSpecyClient()] },
  },
  // Golden-fixture suite (live since Phase 2; fixtures are ground truth — never regenerate).
  // jsdom's default UA is desktop — REQUIRED: settings fixtures were
  // captured with desktop defaults (see test/README.md).
  resolve: { conditions: ['browser'] },
  test: {
    environment: 'jsdom',
    setupFiles: ['./test/setup.ts'],
    include: ['test/**/*.test.ts'],
  },
});
