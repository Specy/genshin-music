# Link preview images drawn for each song, author and Share Link

**Date:** 2026-12-14 **Status:** plan, not started. Nothing is built. Six decisions are the owner's and are
listed under "Open decisions", each with a recommendation.

## Goal

When someone pastes a link to a song, an author or a Share Link into Discord, WhatsApp, Telegram, X or Facebook,
the preview shows a picture made for that page: the song's title and who published it, the author's name and
picture, or the shared song's title and who shared it. Today all three show the same screenshot of the Song
Library.

It must stay cheap on Cloudflare: no new paid product, no cost that grows with visitors, and a cost per picture
small enough to ignore.

## What is there today

- Every page sets its preview tags through `src/lib/components/shell/PageMetadata.svelte`. The song page, the
  author page, the Share Link page and its "link gone" page all pass `SHARE_IMAGES.library`, a 1200x630 JPEG
  screenshot kept in `src/lib/games/<game>/share/library.jpg`.
- These three pages are the only ones the App's Worker renders for each request
  (`src/routes/[library=library]/song/[id]/[[slug]]`, `.../author/[id]/[[slug]]`,
  `src/routes/[shared=shared]/[id]/[[slug]]`). Their loads read the music service through the `MUSIC` service
  binding (`src/lib/server/musicPages.ts`), and the service keeps each public answer at the edge.
- What those reads give, and so what a picture can show without any new service work:
  - **Song** (`LibrarySongPage.song`): title, artist, author (handle, display name, picture code), game, kind,
    instruments, length, note count, tempo, complexity, keyboard fit, categories, description, downloads, reviews.
  - **Author** (`AuthorPage.author`): handle, display name, picture code, description, links, song and download
    totals.
  - **Share Link** (`ShareLinkPage`): game, title (null until the text check has let it through), and the sharer's
    handle (null until their profile is public).
- A profile picture is one of 18 drawings the App owns (`src/lib/components/music/pictures/*.svelte`, plain SVG in
  `currentColor`), or the first letter of the name.
- The address in `og:image` is built on the canonical origin (`absoluteUrl` in `src/lib/seo.ts`). On Beta that is
  the production site, which works today only because the screenshots are the same files there.

## Decisions

These are the recommended choices. Three of them differ from the first sketch given in conversation, and say why.

1. **The picture is drawn when it is first asked for, by an endpoint of the App's own Worker.** No separate
   Worker. The App's Worker already has the `MUSIC` binding and the code that reads a song, and it owns everything
   the picture is made of: the game's name and colours, the fonts, the profile drawings. A separate Worker would
   need all of that copied or bound, a deploy of its own in every environment, and a deploy order. The spike
   (stage 0) checks the one thing that could overturn this: whether the drawing library passes through the
   SvelteKit build and how much it adds to the Worker's start-up time. If it fails, the fallback is the same code
   in a small Worker the App reaches through a service binding.
2. **No R2. The picture is kept by Cloudflare's cache only** (the Cache API, `caches.default`). _Changed from the
   first sketch._ Drawing turned out to be so cheap (see "Cost") that storing the result is not what keeps the
   cost down. R2 would add a bucket for each environment, bindings in every Worker environment and their `-off`
   twins, and a rule for removing pictures of old versions. If Beta's numbers show the same picture being drawn
   again and again, R2 is a small later addition behind the same function.
3. **Takumi draws it** (`takumi-js`, pinned to an exact version), not satori with resvg. _Changed from the first
   sketch._ Takumi writes JPEG directly, which is what the App's other preview pictures are and what keeps a
   picture with a drawn background small; resvg writes PNG only. Takumi reads the App's own WOFF2 fonts, lays out
   right-to-left and mixed-direction text, cuts a long title after two lines, and loads on Workers with no set-up.
   It also runs natively in Node, so the pictures can be drawn by a script and in tests. Its weakness is that it
   changes fast (three releases in one day in December 2026) and promises no stable API, so the version is pinned
   and every call to it sits in one module. Fallback if the spike fails: `satori/standalone` and
   `@resvg/resvg-wasm`, PNG output.
4. **The address names the version of what is drawn.** The page works out a short hash of exactly the fields the
   picture shows and puts it in the address. A changed title or handle gives a new address, so every platform
   fetches the new picture, and each address can be kept for ever.
5. **Only what changes when someone edits is drawn.** No downloads, ratings or song counts: each change would be a
   new picture.
6. **The pictures are in English.** A crawler sends no language, and a picture for each language would multiply
   every picture by ten. The words on a picture are few: the game's name, "Song Library", "Shared song",
   "published by", "shared by", a complexity name and instrument names.

## How it works

### The address

```
<own origin><base>/library/preview/song/<song id>/<hash>.jpg
<own origin><base>/library/preview/author/<profile id>/<hash>.jpg
<own origin><base>/library/preview/share/<share link id>/<hash>.jpg
```

- One endpoint: `src/routes/[library=library]/preview/[kind]/[id]/[hash].jpg/+server.ts`, `prerender = false`.
  It sits under `preview/`, away from the pages' own `[[slug]]`, so no title can ever collide with it. A build
  with no music service has no `library` route at all (`matchLibrary`), so it has no endpoint either.
- **Own origin, not the canonical one.** The address uses the origin and base path the page was asked at, so
  Beta's pages name Beta's endpoint and the subpath builds name theirs. In production the two are the same.
  `PageMetadata` passes an address that is already absolute through unchanged.

### The card and its hash

One module, `src/lib/music/library/previewCard.ts`, used by the page and by the endpoint:

- `songCard(page)`, `authorCard(page)`, `shareCard(page)` each return a plain object holding only what is drawn,
  for example `{ kind: 'song', game, title, artist, authorName, authorHandle, picture, instruments, lengthMs,
complexity }`.
- `cardHash(card)` is a short hash of that object written in a fixed key order, together with `CARD_DESIGN`, a
  number raised whenever the look changes so that a redesign replaces every picture. It is a plain synchronous
  hash, not a secret: the endpoint never trusts it, it only compares it.
- `previewAddress(card, origin)` builds the address.

Because both sides build the card with the same function from the same read, they agree by construction.

### The endpoint, step by step

1. Check `kind`, the ID's form and the hash's form. Anything else: 404.
2. Look in `caches.default` under the address with no query. Found: answer it. (No effect on `workers.dev`, which
   only the experiment environment uses.)
3. Read the song, author or Share Link with the same public read the page uses, through `MUSIC`, with the
   caller's address forwarded as the pages do, so the service's limits count it.
4. Not there, hidden or ended: **404**, `no-store`. Platforms then show the link with no picture.
5. Build the card and its hash. If the hash in the address is not the current one: **302** to the current
   address, `no-store`. Nothing is drawn for an address that is not current, so nobody can make the Worker draw
   pictures by inventing addresses.
6. Draw it (below), answer `image/jpeg` with `Cache-Control: public, max-age=31536000, immutable`, and put the
   answer in the cache with `waitUntil`.
7. If the service does not answer or limits the caller, or the drawing throws: **302** to the game's static
   `library.jpg`, `no-store`. A link always gets a picture, and the next fetch tries again.
8. One log line for each drawing: kind, milliseconds, bytes, which fonts were fetched. This is how the cost is read
   afterwards.

### Drawing

`src/lib/server/previewImage.ts` is the only file that imports `takumi-js`, and it imports it inside the function
(`await import`), so the pages' own renders never run its code.

- Input: a card. Output: JPEG bytes, 1200x630, quality about 85.
- The tree is built as plain nodes (`container`, `text`, `image`), never as an HTML string, so a title is always
  text and needs no escaping.
- **Fonts:** Vollkorn for the title and Source Sans 3 for the rest, from the App's own WOFF2 files, read once for
  each Worker instance from the `ASSETS` binding (free) and kept in memory.
- **Other scripts:** a title in Chinese, Japanese, Korean or another script the two fonts lack is drawn with Noto
  Sans, fetched from Google Fonts as a subset of only the characters needed (about 16 KB for a Japanese title),
  and only when the bundled fonts miss a character. Kana in the title picks the Japanese font, hangul the Korean
  one, otherwise Simplified Chinese.
- **Emoji:** Twemoji drawings fetched from jsDelivr, Takumi's default. A failed fetch must not fail the picture
  (`throwOnError: false`).
- **Profile picture:** the 18 drawings are rendered to SVG text on the server from the same Svelte components
  (`render` from `svelte/server`), coloured, and given to the tree as an image. No second copy of the drawings.
- **Background:** drawn from shapes and gradients in the game's colours, close to the Midnight Gold look of the
  other preview pictures. No photograph, so the file stays small.

### What each picture shows (proposal, the owner picks from real samples in stage 2)

- **Song:** the game's name and "Song Library" small at the top; the title large, at most two lines, then cut
  with "…"; the original artist under it; the author's picture, name and @handle; a row of facts: instruments
  (the first two, then "+N"), length, complexity.
- **Author:** the picture large, the display name, the @handle, the first line of the description, the game's name
  and "Song Library".
- **Share Link:** "Shared song", the title (or "A shared song" while the title is null), "shared by @handle" when
  there is one, the game's name.

### The pages

- `SongPage.svelte`, `AuthorPage.svelte`, `SharedSongPage.svelte` and the three `+page.svelte` files pass
  `image={previewAddress(card, page.url.origin)}` when the page has its data, and keep `SHARE_IMAGES.library`
  for the not-found, gone and not-loaded cases.
- `PageMetadata.svelte` also writes `og:image:width` 1200, `og:image:height` 630, `og:image:type`, and an
  `og:image:alt` and `twitter:image:alt` (the page's title). This helps every page, the static ones too: a
  platform that knows the size shows the large preview on the first paste.
- The song's and author's structured data (`structuredData.ts`) name the same picture.

## Cost

Prices read from Cloudflare's pages on 2026-12-14 (Workers Paid, Standard).

| What                                   | Price                                                   |
| -------------------------------------- | ------------------------------------------------------- |
| A request to the endpoint              | 10 million a month included, then $0.30 a million       |
| CPU for drawing                        | 30 million ms a month included, then $0.02 a million ms |
| The read through `MUSIC`               | no request fee (service binding), only its CPU          |
| Fonts from the App's own static assets | free                                                    |
| Keeping the picture (Cache API)        | free                                                    |

- A drawing is expected to take 100 to 300 ms of CPU. This is an estimate from other people's reports; the spike
  measures it. At 200 ms, **150,000 drawings fit in the included CPU each month**, and past that a thousand
  drawings cost less than half a cent.
- A picture is fetched only when a link is pasted somewhere, and each platform keeps its own copy for days or
  weeks. So the number of requests follows the number of shares, not the number of visitors.
- Worst case: the cache keeps a picture for each Cloudflare location separately, so the same picture can be drawn
  once in each location that a crawler reaches. Platforms' crawlers come from few locations.
- Limits that matter (Workers Paid): the Worker may be 64 MiB uncompressed (Takumi's code is about 4.3 MB),
  start-up must take under 1 second, memory is 128 MB, CPU is 30 seconds a request by default.

## Stages

Each stage ends with something that can be looked at or measured.

**Stage 0. Spike, on the experiment environment. Nothing kept if it fails.**
A throwaway endpoint that draws one fixed card.

- Does `takumi-js` pass through `vite build`, `scripts/packageWorker.js` and `wrangler deploy`? In the SvelteKit
  build the library probably has to stay an external import so that Wrangler, not Vite, bundles its WebAssembly.
- Does the development server draw (there the code runs in Node, with Takumi's native build)?
- Start-up time of the App's Worker before and after, as `wrangler deploy` prints it. Pass: under 100 ms added.
- CPU for the first drawing in a fresh instance and for later ones, from the Worker's logs. Pass: under 500 ms and
  under 300 ms.
- A Latin title, a Chinese one, a Japanese one, an Arabic one, one with emoji, and one of 200 characters.
- File size of the result. Pass: under 200 KB.
- If the build or the start-up fails: repeat with the code in a small Worker of its own, reached by a service
  binding. If Takumi itself fails: repeat with `satori/standalone` and `@resvg/resvg-wasm`.

**Stage 1. The card and its hash.** `previewCard.ts` with its tests: the same data gives the same hash, each drawn
field changes it, a field that is not drawn (downloads, reviews) does not.

**Stage 2. The look.** `previewImage.ts` and a script, `scripts/previewImages.js`, that draws sample cards for
both games into a folder: short and very long titles, each script, each profile drawing, a hidden profile, a
Share Link with no title. The owner looks at the files and the look is changed until it is right. No endpoint yet.

**Stage 3. The endpoint.** Steps 1 to 8 above, with tests for each answer: wrong form, not found, old hash, drawn,
service down.

**Stage 4. The pages.** The three pages name their picture; `PageMetadata` writes the size, type and alt tags;
structured data follows.

**Stage 5. Beta.** Paste real links into Discord, Telegram, WhatsApp, X and Facebook's sharing debugger; edit a
title and paste again; hide a song and paste again. Read a week of the endpoint's log lines: drawings a day, CPU
for each, how often the same address was drawn twice. This is where R2 is decided.

**Stage 6. Production**, with the App's ordinary release.

Tests follow the house rule: check, lint and looking at the pictures while the look is being worked on; the full
suites once at the end.

## Risks

- **The WebAssembly does not survive the SvelteKit build.** Stage 0 is there to find out before anything else is
  written. The fallback is known.
- **Takumi changes under us.** Exact version pinned; one module touches it; the sample script shows any change in
  the pictures before an upgrade is taken.
- **Google Fonts or jsDelivr is down or slow.** A short timeout on each fetch; the picture is then drawn with the
  characters it has, and is not put in the cache with `immutable`, so the next fetch draws it whole.
- **A crawler gives up before a first drawing finishes.** Platforms wait a few seconds; the expected time is well
  under one. The sizes in the tags let a platform lay the preview out even when the picture comes late.
- **The page and the endpoint read different kept answers** just after an edit. The endpoint then redirects to
  the address it believes in, and the picture is at worst one version old until the service's kept answer turns
  over.
- **Share Link titles.** The title is checked when the link is read, a few new titles an hour for each link. The
  endpoint's read is the same read the page makes, so it asks for nothing more; while the title is null the
  picture says "A shared song", and when the title arrives the hash changes with it.
- **Other sessions.** `PageMetadata.svelte` and the three pages are touched by other work in this checkout; commit
  by pathspec.

## Open decisions

1. **The look of the three pictures.** Decided from real samples in stage 2. Recommended starting point: the
   layouts under "What each picture shows".
2. **Other scripts' fonts from Google Fonts, fetched by the Worker.** The characters of a public title go to
   Google; nothing about the visitor does. The alternative is to host sliced Noto fonts as the App's own static
   files (no outside request, about 20 MB more in each build). Recommended: Google Fonts.
3. **Emoji from jsDelivr (Twemoji), or no emoji in pictures.** Recommended: Twemoji, with the failure allowed.
4. **Han characters with no kana or hangul are drawn in the Simplified Chinese font.** The alternative is
   Traditional or Japanese shapes. Recommended: Simplified, unless most such titles come from elsewhere.
5. **A failed drawing answers with the static Library picture** (recommended), or with nothing.
6. **English only** (recommended), or the words on the picture in the language of the page that was asked for.

## Not in this plan

- **A strip of the song's own notes on its picture**, which would make each picture look like its song. The
  Worker may not read a song's file through `MUSIC` (the Listening Limit), so the service would have to work out a
  small shape of the song at publishing and give it with the facts. Worth doing after the first version is seen.
- **R2**, unless stage 5 asks for it.
- **Pictures for the Library's lists** (a search, a category). They keep the static picture.

## Files

New: `src/lib/music/library/previewCard.ts`, `src/lib/server/previewImage.ts`,
`src/routes/[library=library]/preview/[kind]/[id]/[hash].jpg/+server.ts`, `scripts/previewImages.js`, and their
tests.

Changed: `PageMetadata.svelte`, `SongPage.svelte`, `AuthorPage.svelte`, `SharedSongPage.svelte`, the three
`+page.svelte` files, `structuredData.ts`, `package.json` (one dependency), and `vite.config.ts` if the library
must be kept external.

Not changed: `wrangler.jsonc`, the deploy workflows, specy-services.
