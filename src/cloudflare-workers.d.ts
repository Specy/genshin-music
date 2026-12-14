/**
 * The Worker's environment (wrangler.jsonc), as `cloudflare:workers` gives it: MUSIC is the music
 * service's AppPages entrypoint, which the Song Library's pages read through on the server
 * ($lib/server/musicPages.ts); ASSETS its static assets, which the server reads a language's
 * strings from ($lib/server/serverLanguage.ts); PREVIEWS the R2 bucket that keeps the pictures of
 * link previews ($lib/server/previewAnswer.ts). Only the names the App reads are declared, so the
 * whole of @cloudflare/workers-types is not needed. On the development server the adapter gives the
 * same names from wrangler.jsonc ($lib/server/workerEnv.ts).
 */
declare module 'cloudflare:workers' {
  /** An object of an R2 bucket, as far as the App reads one. */
  interface StoredObject {
    readonly customMetadata?: Readonly<Record<string, string>>;
    arrayBuffer(): Promise<ArrayBuffer>;
  }

  export const env: {
    readonly MUSIC?: { fetch(request: Request): Promise<Response> };
    readonly ASSETS?: { fetch(request: Request): Promise<Response> };
    readonly PREVIEWS?: {
      get(key: string): Promise<StoredObject | null>;
      put(
        key: string,
        value: Uint8Array,
        options?: {
          readonly customMetadata?: Readonly<Record<string, string>>;
          readonly httpMetadata?: { readonly contentType?: string };
        }
      ): Promise<unknown>;
      delete(key: string): Promise<void>;
    };
  };

  /** Keeps the Worker running for `work` after its request is answered. */
  export function waitUntil(work: Promise<unknown>): void;
}
