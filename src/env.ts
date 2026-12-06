import { defineEnvVars } from '@sveltejs/kit/env';

/**
 * The environment variables SvelteKit 3 gives through $app/env/public, each declared here. Only
 * the service worker reads one: PUBLIC_SW_VERSION, the per-build version scripts/buildApp.js and
 * scripts/startApp.js set, baked into the worker at build time (src/service-worker.ts says why it
 * cannot be `import.meta.env`). The App's other PUBLIC_ variables are read through
 * `import.meta.env` (src/lib/env.ts).
 *
 * A build without it fails, as it did before SvelteKit 3: a worker built with no version keeps one
 * cache name across every deploy. SvelteKit checks every declared variable as it starts, the
 * development server and the tests included, which never ship a worker, so there it is 'dev', as
 * vite.config.ts's `version.name` falls back to; Vite sets NODE_ENV to production for a build only.
 */
export const variables = defineEnvVars({
  PUBLIC_SW_VERSION: {
    public: true,
    static: true,
    schema: (value) => {
      if (value !== undefined && value !== '') return value;
      if (globalThis.process?.env?.NODE_ENV !== 'production') return 'dev';
      throw new Error(
        'PUBLIC_SW_VERSION is not set: build with scripts/buildApp.js and run with scripts/startApp.js, which set it'
      );
    },
  },
});
