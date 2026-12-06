/**
 * The Worker's environment (wrangler.jsonc), as `cloudflare:workers` gives it: MUSIC is the music
 * service's AppPages entrypoint, which the Song Library's pages read through on the server
 * ($lib/server/musicPages.ts); ASSETS its static assets, which the server reads a language's
 * strings from ($lib/server/serverLanguage.ts). Only the names the App reads are declared, so the
 * whole of @cloudflare/workers-types is not needed. On the development server the adapter gives the
 * same names from wrangler.jsonc ($lib/server/workerEnv.ts).
 */
declare module 'cloudflare:workers' {
  export const env: {
    readonly MUSIC?: { fetch(request: Request): Promise<Response> };
    readonly ASSETS?: { fetch(request: Request): Promise<Response> };
  };
}
