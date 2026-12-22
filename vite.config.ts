import adapter from '@sveltejs/adapter-cloudflare';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig, lazyPlugins, type Plugin } from 'vite-plus';
import { visualizer } from 'rollup-plugin-visualizer';
import Icons from 'unplugin-icons/vite';
import { measureSvgInk } from './src/lib/games/svgInk';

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

/**
 * The client modules by the step of Kit's start-up that evaluates them, read from the client
 * build's module graph (startupPhases) by the code-splitting groups in `environments.client`.
 */
const startupModules = {
  /** What Kit's start entry imports: evaluated before `kit.init` hands the client its payload. */
  start: new Set<string>(),
  /** Kit's client runtime, which the start entry imports only once the payload is set. */
  client: new Set<string>(),
  /** What the app entry (hooks, matchers) imports, evaluated after `kit.init`. */
  app: new Set<string>(),
  /** The App's modules and icons the root layout imports, evaluated as Kit loads it. */
  rootLayout: new Set<string>(),
};
const APP_SOURCE = fileURLToPath(new URL('./src/', import.meta.url)).replaceAll('\\', '/');

// Every page loads the root layout (Kit's node 0) and all it imports, so those modules can be one
// chunk instead of dozens of small ones without adding a byte to any page. A code-splitting group
// takes its modules' dependencies along, and Kit's strict entry signatures keep that on, so Svelte
// and Kit's runtime would follow into that chunk and run before Kit sets the client's payload. The
// three groups ahead of it hold each step of Kit's start-up where it runs. The paths are Kit's
// file layout: a Kit release that moves them fails the build here.
const startupPhases: Plugin = {
  name: 'startup-phases',
  apply: 'build',
  applyToEnvironment: (environment) => environment.name === 'client',
  buildEnd() {
    const ids = [...this.getModuleIds()];
    const find = (pattern: RegExp): string => {
      const id = ids.find((candidate) => pattern.test(candidate));
      return id ?? this.error(`startup-phases: no client module matches ${pattern}`);
    };
    const startEntry = find(/[\\/]runtime[\\/]client[\\/]entry\.js$/);
    const appEntry = find(/[\\/]generated[\\/]build[\\/]client-optimized[\\/]app\.js$/);
    const rootLayout = find(/[\\/]generated[\\/]build[\\/]client-optimized[\\/]nodes[\\/]0\.js$/);
    const clientRuntime = this.getModuleInfo(startEntry)?.dynamicallyImportedIds ?? [];
    // Each step takes what its entries import that no earlier step took. The entries themselves
    // stay out of the groups: Kit loads each as its own chunk. An entry that another one imports
    // is taken with it all the same (Kit's payload entry, which the start entry imports), and its
    // own chunk is then a one-line re-export of the group's chunk, preloaded with the rest.
    const taken = new Set<string>();
    const take = (entries: readonly string[], into: Set<string>) => {
      into.clear();
      const queue = entries.filter((id) => !taken.has(id));
      for (const id of queue) taken.add(id);
      for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
        if (!entries.includes(id)) into.add(id);
        for (const next of this.getModuleInfo(id)?.importedIds ?? []) {
          if (taken.has(next)) continue;
          taken.add(next);
          queue.push(next);
        }
      }
    };
    take([startEntry], startupModules.start);
    take(clientRuntime, startupModules.client);
    take([appEntry], startupModules.app);
    take([rootLayout], startupModules.rootLayout);
    // Only the App's own files and icons. The module graph also lists imports whose bindings no
    // start-up code uses, and the bundler leaves those modules to the lazily loaded chunks that
    // do use them, but a group takes them in. In packages' dist files that added the oRPC
    // client's internals, 5 kB gzip, to every page.
    for (const id of startupModules.rootLayout) {
      // Compared with forward slashes, which a Windows path may not use.
      const posixId = id.replaceAll('\\', '/');
      const own =
        posixId.startsWith(APP_SOURCE) ||
        posixId.startsWith('~icons/') ||
        posixId.startsWith('~svg-icon/');
      if (!own) startupModules.rootLayout.delete(id);
    }
    // Kit picks the stylesheets a prerendered page links by walking a chunk's imports, then its
    // dynamic imports, and never visits a chunk twice. Pages reach the large chunk early, so a
    // component that one of its dynamic imports also reaches would be filed under that import,
    // and its CSS left out of the HTML of pages that render it: unstyled until the scripts run.
    // The group takes no module that leads to a dynamic import, which keeps the chunk free of them.
    const leadsToDynamicImport = new Set(
      ids.filter((id) => (this.getModuleInfo(id)?.dynamicallyImportedIds.length ?? 0) > 0)
    );
    const queue = [...leadsToDynamicImport];
    for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
      for (const importer of this.getModuleInfo(id)?.importers ?? []) {
        if (leadsToDynamicImport.has(importer)) continue;
        leadsToDynamicImport.add(importer);
        queue.push(importer);
      }
    }
    for (const id of leadsToDynamicImport) startupModules.rootLayout.delete(id);
  },
};

// The files of the client build that the service worker leaves out of what it keeps for offline
// ($lib/offlineFiles), as `virtual:offline-left-out` gives them to it: the audio-to-MIDI importer's
// library (@spotify/basic-pitch and the TensorFlow.js it brings, about 1 MB), whose model in
// static/assets is not kept either, so it could not run with no connection. A chunk with any of the
// App's own code in it is kept. Kit builds the service worker after the client, in the same build,
// so the list is complete when the worker reads it; the development server's worker gets none.
const OFFLINE_LEFT_OUT = 'virtual:offline-left-out';
const AUDIO_TO_MIDI_LIBRARY = /[\\/]node_modules[\\/].*@spotify[\\/]basic-pitch[\\/]/;
const offlineLeftOut: string[] = [];
const offlineLeftOutFiles: Plugin = {
  name: 'offline-left-out',
  resolveId: (id) => (id === OFFLINE_LEFT_OUT ? `\0${OFFLINE_LEFT_OUT}` : undefined),
  load: (id) =>
    id === `\0${OFFLINE_LEFT_OUT}`
      ? `export default ${JSON.stringify(offlineLeftOut)};`
      : undefined,
  generateBundle(_options, bundle) {
    if (this.environment.name !== 'client') return;
    offlineLeftOut.length = 0;
    for (const file of Object.values(bundle)) {
      if (file.type !== 'chunk') continue;
      const ids = file.moduleIds.map((id) => id.replaceAll('\\', '/'));
      const library = ids.some((id) => AUDIO_TO_MIDI_LIBRARY.test(id));
      const own = ids.some((id) => id.startsWith(APP_SOURCE));
      if (library && !own) offlineLeftOut.push(file.fileName);
    }
  },
};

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
// Turns `*.svg?icon` imports (used by each game's `index.ts` to glob its per-instrument `icon.svg`
// files) into Svelte 5 components with `width="1.2em" height="1.2em"`, prop forwarding, and a
// build-time-measured `export const ink` (`inkFit.ts`), matching `unplugin-icons` (`~icons/*`) so
// instrument icons render and size by their ink alongside Iconify icons.
// Virtual `~svg-icon/` ids mirror `~icons/`: Vite's dep-scanner treats non-filesystem ids as
// external, while `@sveltejs/vite-plugin-svelte` compiles the `.svelte` suffix.
const SVG_ICON_PREFIX = '~svg-icon/';
const svgIconComponent: Plugin = {
  name: 'svg-icon-component',
  enforce: 'pre',
  async resolveId(source, importer, options) {
    if (!source.endsWith('.svg?icon')) return null;
    const resolved = await this.resolve(source.slice(0, -'?icon'.length), importer, {
      ...options,
      skipSelf: true,
    });
    if (!resolved) return null;
    const posixId = resolved.id.replaceAll('\\', '/');
    if (!posixId.startsWith(APP_SOURCE)) return null;
    return `${SVG_ICON_PREFIX}${posixId.slice(APP_SOURCE.length)}.svelte`;
  },
  load(id) {
    if (!id.startsWith(SVG_ICON_PREFIX) || !id.endsWith('.svelte')) return null;
    const relPath = id.slice(SVG_ICON_PREFIX.length, -'.svelte'.length);
    const filePath = fileURLToPath(new URL(`./src/${relPath}`, import.meta.url));
    this.addWatchFile(filePath);
    const svg = fs.readFileSync(filePath, 'utf8').trim();
    const openEnd = svg.indexOf('>');
    if (openEnd === -1) this.error(`svg-icon-component: invalid SVG in ${filePath}`);
    const head = svg.slice(0, openEnd);
    const tail = svg.slice(openEnd + 1);
    const dims = `${/\bwidth=/.test(head) ? '' : ' width="1.2em"'}${/\bheight=/.test(head) ? '' : ' height="1.2em"'}`;
    const [inkW, inkH] = measureSvgInk(svg);
    return {
      code: `<script module>export const ink = [${inkW}, ${inkH}];</script><script>const { ...p } = $props();</script>${head}${dims} {...p}>${tail}`,
      map: { version: 3, mappings: '', sources: [] },
    };
  },
};

const plugins = lazyPlugins(() => {
  const list = [
    startupPhases,
    offlineLeftOutFiles,
    svgIconComponent,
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
      // pollInterval: how often an open page asks whether a newer version is out, beside asking
      // when it is shown again or focused (Kit's own default is an hour); a change of page then
      // loads the new version (src/lib/newVersion.ts). version.json is a static file: no Worker runs.
      version: { name: process.env.BUILD_VERSION_NAME || 'dev', pollInterval: 10 * 60 * 1000 },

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

// BUILD_SOURCE_MAPS=hidden, which scripts/buildApp.js sets: a source map beside each file of the
// browser's code under _app/immutable, and no comment in the code that points at it, so no browser
// asks for one. buildApp.js then moves the maps out of what is deployed (scripts/buildMaps.js), for
// scripts/readStack.js to read an Error Report's stack with. `vp dev`, the tests and a bare
// `vp build` write none.
const hiddenSourceMaps = process.env.BUILD_SOURCE_MAPS === 'hidden';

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
  // The build's CSS minifier (Lightning CSS, at Vite's default target of Safari 16.4) rewrote every
  // `max-width` media query as range syntax (`width<=920px`), which Safari reads only from 16.4: on
  // iOS 15 the phone and portrait layouts never applied. 128 is Lightning CSS's
  // Features.MediaRangeSyntax (lightningcss is not a dependency of the App), which `include` always
  // writes as `min-`/`max-` features, the one range query of the source with them.
  css: { lightningcss: { include: 128 } },
  worker: {
    format: 'es',
  },
  // The development server's pages are rendered as the Worker would render them: the Cloudflare
  // adapter has the server's dependencies pre-bundled for a "neutral" platform, which reads no
  // package's `main` unless told to. A dependency of a dependency that has only `main` (q, under
  // @insertish/zangodb) is then left as a bare `require`, and every page answers 500.
  environments: {
    ssr: {
      optimizeDeps: { rolldownOptions: { resolve: { mainFields: ['module', 'main'] } } },
      // A build by scripts/buildApp.js (BUILD_SOURCE_MAPS, below) writes no maps of the Worker's
      // code, which Kit writes otherwise: nothing reads them.
      ...(hiddenSourceMaps && { build: { sourcemap: false } }),
    },
    // The client only: the server and the service worker load no root layout. Vite appends Kit's
    // own groups to these. A higher priority claims a module first; Kit's `sveltekit-manifest`
    // group, at the default 0, stays ahead of them all. No `maxSize`: splitting the root layout's
    // chunk made the pieces import each other in a cycle.
    client: {
      build: {
        ...(hiddenSourceMaps && { sourcemap: 'hidden' as const }),
        rolldownOptions: {
          output: {
            codeSplitting: {
              groups: [
                { name: 'kit-start', priority: -1, test: (id) => startupModules.start.has(id) },
                { name: 'kit-client', priority: -2, test: (id) => startupModules.client.has(id) },
                { name: 'kit-app', priority: -3, test: (id) => startupModules.app.has(id) },
                {
                  name: 'root-layout',
                  priority: -4,
                  test: (id) => startupModules.rootLayout.has(id),
                },
              ],
            },
          },
        },
      },
    },
  },
  // Vite only exposes import.meta.env.* for vars matching envPrefix (default: just
  // 'VITE_'). Kit's own $env/static|dynamic/public modules read process.env directly
  // and don't go through this — but src/lib/env.ts (Task 9) sources PUBLIC_IS_BETA via
  // plain import.meta.env (see that file's header comment for why), which needs the
  // 'PUBLIC_' prefix registered here too or it's always undefined. Verified empirically:
  // without this line, a PUBLIC_IS_BETA=true build still inlined IS_BETA as false.
  envPrefix: ['VITE_', 'PUBLIC_'],
  // Golden-fixture suite (live since Phase 2; fixtures are ground truth — never regenerate).
  // jsdom's default UA is desktop — REQUIRED: settings fixtures were
  // captured with desktop defaults (see test/README.md).
  resolve: { conditions: ['browser'] },
  test: {
    environment: 'jsdom',
    setupFiles: ['./test/setup.ts'],
    include: ['test/**/*.test.ts'],
    // The longest tests take 2 s alone, and passed the default 5 s when the machine was busy.
    testTimeout: 15_000,
  },
});
