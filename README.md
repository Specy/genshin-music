# Welcome to Genshin music and Sky music nightly

This repository holds the code of the two music apps for Genshin and Sky Cotl, you can see the published apps at [specy.app](https://specy.app)

# A look at the apps

Both apps are built from this one codebase, so the screenshots below are a mix of the two.

Practice a song note by note:

![The player in practice mode](docs/assets/player.webp)

Write songs with as many instruments as you want in the composer:

![The composer editing a multi instrument song](docs/assets/composer.webp)

The same song in the PRO composer, shown with a different theme:

![The PRO composer with the Sky Music theme](docs/assets/composer-pro.webp)

Rhythm game charts, with tap and held notes, are written in the VSRG composer:

![The VSRG composer editing a chart](docs/assets/vsrg-composer.webp)

...and played in the VSRG player:

![The VSRG player playing a chart](docs/assets/vsrg-player.webp)

Every page follows the theme you pick, the zen keyboard here uses that same "Sky Music" theme:

![The zen keyboard with the Sky Music theme](docs/assets/zen-keyboard.webp)

# Looking for help in translation

I'm looking for people who could help me translate the app to other languages, if you are interested, [look at the translation discussion here](https://github.com/Specy/genshin-music/discussions/52)

# How to run in dev mode

You need Node.js >= 20.19 installed on your computer, you can get it [here](https://nodejs.org/en/).
It uses [pnpm](https://pnpm.io/installation), at the version `package.json`'s `packageManager` names (`corepack enable` sets that up).
Then clone the repo to a folder and install the dependencies with `pnpm install`.

You always run a specific game, this will run the webapp for that game and swap the assets in:

You can run `pnpm run dev:sky` or `pnpm run dev:genshin`.

Note: there is also a plain `pnpm run dev`, but it skips the per-game asset setup step, so it is not a supported way to run the app - always use one of the two commands above.

## The music service (accounts, sync and the Song Library)

Accounts, sync and the Song Library talk to the music App Service of [specy-services](https://github.com/Specy/specy-services). `pnpm run dev:sky` and `pnpm run dev:genshin` use the **local** one by default: start specy-services' servers first (`pnpm start` there, after its `pnpm run setup` and `pnpm build`), then open the address the dev command prints, which is the one the local service accepts the App at: <http://sky-music.specy.localhost:8602> for Sky Music, <http://genshin-music.specy.localhost:8603> for Genshin Music. Signing in goes through the local Platform, whose mailer only writes to its log (specy-services' README, "Signing in").

Pick another with `--music=` (or the environment variable `MUSIC_SERVICE`; `--music` wins):

| Choice                        | The App talks to                                                                                                    |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `--music=local` (the default) | the local music service, <http://music-api.specy.localhost:8601>                                                    |
| `--music=beta`                | Beta's, <https://beta.music-api.specy.app>, for public reading only: see below                                      |
| `--music=none`                | no service: accounts, sync and the Song Library are off as in a build without one, and `?music-demo` opens the demo |

```sh
pnpm run dev:sky                      # the local music service
pnpm run dev:sky --music=beta      # Beta's, public reading only
MUSIC_SERVICE=none pnpm run dev:genshin
```

Against Beta from a local address, only public reading works: the Song Library's pages, its songs and their files. Beta takes the music service's other calls only from the Beta Apps' own addresses, and its sign-in cookie (`SameSite=Strict`) is never sent from another site, so signing in, sync, reviews and publishing cannot work from `localhost`. The dev command says so as it starts, and the App, told by the run (`PUBLIC_MUSIC_SIGN_IN=off`), asks Beta nothing about who is signed in and says in the place of signing in that it needs the local service. To sign in, run with the local music service (the default).

The Song Library's pages are rendered on the server. On the development server they read the music service through the `MUSIC` binding (`wrangler.jsonc`): the local music Worker, found through Wrangler's registry of the Workers running on this machine, or with `--music=beta` Beta's, through the `local-beta` environment's remote binding (it needs `wrangler login` to an account that can reach it). `PUBLIC_MUSIC_SERVICE_ORIGIN` set in the environment is used as it is, whatever the choice.

A build has no music service unless it is given one: the deploy workflows set `PUBLIC_MUSIC_SERVICE_ORIGIN` from the repository's variables `MUSIC_SERVICE_ORIGIN` (production) and `MUSIC_SERVICE_ORIGIN_BETA` (the betas). Without them, nothing of accounts, sync or the Song Library loads. To run a build with its Worker locally, against the local service by default:

```sh
pnpm run build:sky --music=local && pnpm run preview:sky      # or --music=beta for both
```

### The experiment environment

The experiment environment (specy-services' README, "The experiment environment") runs the whole system on the owner's separate experiment Cloudflare account, so that the setup and the deploy are tried for real before Beta. That account has no domain, so every Worker answers at its workers.dev address on the account's subdomain, `local-579`. Each App has its own experiment Worker there, `env.sky-experiment` and `env.genshin-experiment` in `wrangler.jsonc`, at <https://sky-music-experiment.local-579.workers.dev> and <https://genshin-music-experiment.local-579.workers.dev>, the addresses the experiment music service accepts its Apps at, with its `MUSIC` binding on the experiment music Worker (`specy-music-experiment`). The App and the service are then on one site, `local-579.workers.dev`, so the browser sends the service's sign-in cookie with the App's calls. The single-domain beta has no experiment copy, and no workflow deploys experiment: the owner does, from a checkout of this branch, after specy-services' servers are deployed there (the App's Worker binds to the music Worker, which has to exist first).

```sh
PUBLIC_TURNSTILE_SITE_KEY=<site key> pnpm run deploy:experiment    # in the owner's terminal, with the experiment profile loaded
PUBLIC_TURNSTILE_SITE_KEY=<site key> pnpm run build:experiment     # the build alone, needing no token
```

The site key is the music Apps' Turnstile widget's for experiment, which specy-services' `pnpm infra:plan --env experiment` prints ("the site key of specy-music-experiment, for the Apps' pages"). `scripts/deployExperiment.js` builds both Apps as `pnpm run build:all` does, against <https://specy-music-experiment.local-579.workers.dev>, with that key and `PUBLIC_IS_BETA`, which keeps the pages out of search engines as a beta's are, then runs `wrangler deploy --env sky-experiment` and `--env genshin-experiment`. It refuses to deploy unless the experiment profile's token is loaded (`CLOUDFLARE_PROFILE` is `experiment`, as in the owner's new terminals, or with `cf-exec experiment pnpm run deploy:experiment`), so that the Apps never go to another account with `wrangler login`'s token or Beta's. Then open an App's address and sign in: the code is not emailed there, and is read from the experiment Platform's output (specy-services' README, "The experiment environment").

# How to build

You can use the scripts `pnpm run build:genshin` and `pnpm run build:sky` which will build the correct app, or `pnpm run build:all` to build both. These build for hosting each app at the root of its own domain.

If instead you want to host both apps on the same domain under a subpath (e.g. `example.com/genshinMusic`, `example.com/skyMusic`), use `pnpm run build:genshin-no-root`, `pnpm run build:sky-no-root` or `pnpm run build:all-no-root`.

Once you have a build, you can serve it locally with `pnpm run preview:genshin` or `pnpm run preview:sky` (with its Worker, in Wrangler's local runtime; see "The music service" above for `--music=`). A build under a subpath (the `*-no-root` ones) asks for its files under that path, so it is served by `pnpm run preview` instead, the single-domain Worker, at <http://localhost:8787/skyMusic> and <http://localhost:8787/genshinMusic> for the games built; `preview:sky` and `preview:genshin` say so when given one.

# Tech stack

The app is built with SvelteKit 2 and Svelte 5 in TypeScript. The Composer, VSRG Composer and VSRG Player pages render their canvases with pixi.js 8.

# Repo layout

- `src/routes` the SvelteKit pages
- `src/lib/core` game-agnostic engine and model code
- `src/lib/games` the per-game data, see "Multi-game architecture" below
- `src/lib/stores` the app's Svelte stores
- `src/lib/components` UI components
- `src/lib/i18n` translations
- `static/` static assets copied as-is into every build
- `scripts/` the dev/build entry points that pick a game and produce the two apps

# Multi-game architecture

Genshin music and Sky music are derived from the same codebase.

You can edit and add a new game by creating a new folder under `src/lib/games/` and registering it in `scripts/buildApp.js`. You can reuse the current keyboard layouts or create your own custom ones by editing the

Each game's data lives in its own folder under `src/lib/games/<id>/`, and a build or dev run picks one of them at build time through the `$game` import alias, which points at that folder depending on the `PUBLIC_GAME` environment variable. Adding a new game means creating its `src/lib/games/<id>/` folder and registering it in `scripts/buildApp.js`.

# How to contribute

Make a new issue saying what you want to work on and wait for me to assign the issue. This way we can also communicate whether or it would be a valid issue to fix/add

# Checks to run

Before opening a PR, make sure the following all pass: `pnpm test`, `pnpm run check`, `pnpm run check:sky`, `pnpm run lint`, `pnpm run build:all`.

# README.MD

<a href="./README.md">English</a> | <a href="./README-ZH.md">简体中文</a> | <a href="./README-JP.md">日本語</a> | <a href="./README-TR.md">Türkçe</a> | <a href="./README-ID.md">Indonesian</a>
