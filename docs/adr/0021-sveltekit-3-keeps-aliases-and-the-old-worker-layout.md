# SvelteKit 3 keeps the App's import aliases and its Worker's build layout

We moved the App from SvelteKit 2.70 to SvelteKit 3 (`2026-12-04`), first of all so that a dialog or menu can be given its own history entry with `goto(url, { shallow: true, state })` and be closed by the browser's Back, which SvelteKit 3 makes the way to do it (`pushState`/`replaceState` are deprecated). The project configuration moved from `svelte.config.js` into `sveltekit({...})` in `vite.config.ts`, and the code follows SvelteKit 3 where it removed something. Three places deliberately do not take the new way yet.

**Aliases stay `config.alias`, not `#lib` subpath imports.** SvelteKit 3 no longer makes `$lib` itself and deprecates `alias` in favour of `package.json` `imports`. We declare `$lib` in `alias` next to `$game`, `$core`, `$cmp`, `$stores` and `$i18n`. The reason is `$game`: it points at `src/lib/games/<id>` chosen by `PUBLIC_GAME` at build time, which a static `imports` map cannot say, and moving only some aliases would leave two ways of importing in one codebase. Moving all of them is about 2,400 import lines with explicit extensions, for no change in behaviour.

**`@sveltejs/adapter-cloudflare` is 8, not 9.** Adapter 9 builds the Worker through Cloudflare's own Vite plugin, sets the Worker's entry itself and refuses a `main` in `wrangler.jsonc`. Our per-game, per-environment Workers (`wrangler.jsonc`'s `env`) point `main` at `build/workers/<game>/cloudflare/_worker.js`, which `scripts/buildApp.js` moves each game's build to. Adapter 8 supports SvelteKit 3 and keeps that layout.

**A game's own static files are addressed with `gameAsset()`, not `asset()`.** SvelteKit 3 removed `base` from `$app/paths`, and types `asset()` by the files in `static/` when it syncs. A game's icons, manifest, screenshots and instrument samples are copied there from `src/lib/games/<id>/static` only by a build or a development run (`scripts/gameStatic.js`), so `asset()` refuses them in a fresh checkout. `gameAsset()` and `appBase()` in `src/lib/utils/appPathname.ts` give the same addresses `base` did; files that are always in `static/` use `asset()`.

## Considered Options

- **The `sv migrate sveltekit-3` codemod as it comes** — rejected after review: it rewrote `{base}/file` as `{resolve('')}/file`, which is `//file` at the root deploy (a protocol-relative address to a host named after the file), turned `appPathname`'s `if (base && …)` into a test that is always true, changed the language cookie's path from `''` to `'/'`, and reprinted untouched markup. We used its task list and rewrote each change by hand.
- **Adapter 9 now** — deferred: it is a change to how the App is built and deployed (`scripts/buildApp.js`, every `wrangler.jsonc` environment), not to SvelteKit, and belongs in its own change.

## Consequences

- SvelteKit 3 runs `beforeNavigate`, `onNavigate` and `afterNavigate` for a shallow `goto` too. Every hook of the App passes those by with `onlyShallow()` (`src/lib/utils/shallowNavigation.ts`); without it the leave guard in `src/routes/+layout.svelte` would cancel a dialog opening on a page with unsaved work and re-issue it as a full navigation, and analytics would count one page view per dialog. A new navigation hook must do the same.
- The Worker's environment comes from `cloudflare:workers` (`src/lib/server/workerEnv.ts`, typed in `src/cloudflare-workers.d.ts`); SvelteKit 3 no longer hands it to a request as `event.platform.env`.
- The service worker's `PUBLIC_SW_VERSION` comes from `$app/env/public`, declared in `src/env.ts`.
- `svelte-kit sync` warns that `config.alias` is deprecated on every run until the aliases move.
- SvelteKit 3 imports `src/params.ts` with Node itself at build time, so it and `src/lib/music/musicPagesBuilt.ts` import nothing through an alias and read `import.meta.env` with `?.`.
- The migration landed on SvelteKit 3.4.1: 3.5.0 was published the same day, inside the workspace's minimum release age, and was not excluded from it.
