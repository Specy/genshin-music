import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig, lazyPlugins } from 'vite-plus';
import { visualizer } from 'rollup-plugin-visualizer';
import Icons from 'unplugin-icons/vite';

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
  const list = [Icons({ compiler: 'svelte' }), sveltekit()];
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
  },
});
