# Link preview images drawn for each song, author and Share Link

**Date:** 2026-12-14 **Status:** stages 0 to 4 built and **on Beta since 2026-12-14** (commit 894e7070 on
`beta`); stage 5 (Beta) begun the same day, see its results below; stage 6 (production) not started. Six
decisions are the owner's and are listed under "Open decisions", each with a recommendation. Revised the same
day with the owner: the pictures are stored in R2, and Cloudflare's cache in front of it keeps each one for a
week.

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

These are the choices. Where one differs from the first sketch given in conversation, it says why.

1. **The picture is drawn when it is first asked for, by an endpoint of the App's own Worker.** No separate
   Worker. The App's Worker already has the `MUSIC` binding and the code that reads a song, and it owns everything
   the picture is made of: the game's name and colours, the fonts, the profile drawings. A separate Worker would
   need all of that copied or bound, a deploy of its own in every environment, and a deploy order. The spike
   (stage 0) checks the one thing that could overturn this: whether the drawing library passes through the
   SvelteKit build and how much it adds to the Worker's start-up time. If it fails, the fallback is the same code
   in a small Worker the App reaches through a service binding.
2. **A picture is drawn once and stored in R2; Cloudflare's cache in front keeps it for a week.** _Decided with
   the owner on 2026-12-14._ Cloudflare's cache (the Cache API, `caches.default`) is separate in every location
   and may drop anything at any time, so alone it lets the same picture be drawn again and again. R2 is the one
   stored copy for all locations. The cache in front answers most fetches without reading the song or the bucket
   at all.
3. **Takumi draws it** (`takumi-js`, pinned to an exact version), not satori with resvg. _Changed from the first
   sketch._ Takumi writes JPEG directly, which is what the App's other preview pictures are and what keeps a
   picture with a drawn background small; resvg writes PNG only. Takumi reads the App's own WOFF2 fonts, lays out
   right-to-left and mixed-direction text, cuts a long title after two lines, and loads on Workers with no set-up.
   It also runs natively in Node, so the pictures can be drawn by a script and in tests. Its weakness is that it
   changes fast (three releases in one day in December 2026) and promises no stable API, so the version is pinned
   and every call to it sits in one module. Fallback if the spike fails: `satori/standalone` and
   `@resvg/resvg-wasm`, PNG output.
4. **The address names the version of what is drawn, and that is the whole of invalidation.** The page works out
   a short hash of exactly the fields the picture shows and puts it in the address. When anything that matters to
   the picture changes (a title, an artist, the author's name, handle or picture, the instruments), the hash
   changes: the page names a new address, every platform fetches the new picture, and the stored copy is
   overwritten. Nothing has to notice the change or purge anything, and the music service is not involved.
5. **Only what changes when someone edits is drawn.** No downloads, ratings or song counts: each change would be a
   new picture.
6. **The pictures are in English.** A crawler sends no language, and a picture for each language would multiply
   every picture by ten. The words on a picture are few: the game's name, "Song Library", "Shared song",
   "published by", "shared by", a complexity name and instrument names.
7. **A Share Link's picture shows its song's facts, worked out by the endpoint from the song's file when it
   draws.** _Decided by the owner on 2026-12-14_, over leaving them out and over having the service give them
   with the link's read (a change to specy-services and a release of the client). It costs one read of the file
   and its unpacking for each drawing of a shared song, and nothing for a page view.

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

### What is kept, and where

- **Cloudflare's cache**, under the address (which holds the hash), for a week. The answer says so in its
  header, `max-age=604800`, so a platform that honours it fetches again after a week. Separate for each location.
- **R2**, one object for each song, author or Share Link, under `<the App's game>/<kind>/<id>.jpg`, with the hash
  of what it shows in the object's own metadata. The key has no hash on purpose: a new version overwrites the old
  one, so the bucket never holds pictures of old titles and needs no rule to remove them. The App's game is in
  the key because a song for the other game can be shown by either App, each with its own look.
- Binding `PREVIEWS`; buckets `specy-link-previews` (production), `specy-link-previews-beta` and one on the
  experiment account. Both games share a bucket. The development server simulates the bucket and starts empty.

### The endpoint, step by step

1. Check `kind`, the ID's form and the hash's form. Anything else: 404.
2. Look in Cloudflare's cache under the address with no query. Found: answer it, and nothing else runs. (No effect
   on `workers.dev`, which only the experiment environment uses; there every fetch goes on to step 3.)
3. Read the song, author or Share Link with the same public read the page uses, through `MUSIC`, with the
   caller's address forwarded as the pages do, so the service's limits count it.
4. Not there, hidden or ended: delete its object from R2 (a delete is free), then **404**, `no-store`. Platforms
   show the link with no picture.
5. Build the card and its hash. If the hash in the address is not the current one: **302** to the current
   address, `no-store`. Nothing is drawn for an address that is not current, so nobody can make the Worker draw
   pictures by inventing addresses.
6. Read the object from R2. If its stored hash is the current one: answer it, and put the answer in Cloudflare's
   cache with `waitUntil`. No drawing.
7. Otherwise draw it (below), write it to R2 over whatever was there, put it in Cloudflare's cache, and answer
   `image/jpeg`. For a Share Link, first read the song's file at the link's version through `MUSIC`
   (`public.shares.file`, which needs no Reader Pass and counts toward no Listening Limit) and work its facts
   out. A file that is no song the App shares gives a picture with no facts, which is whole. A file that could
   not be read gives the same picture, which is not whole and is stored nowhere.
8. If the service does not answer or limits the caller, or the drawing throws: **302** to the game's static
   `library.jpg`, `no-store`. A link always gets a picture, and the next fetch tries again. If R2 does not answer,
   the picture is drawn and answered anyway.
9. One log line for each fetch that got past step 2: kind, whether it was read from R2 or drawn, milliseconds,
   bytes, which fonts were fetched. This is how the cost is read afterwards.

A picture drawn with characters missing (a font fetch failed) is answered but stored nowhere.

### After a change, and after a removal

- **A change to something drawn.** The page names the new address at once. The first fetch of it draws the new
  picture and overwrites the object. The old address is no longer named by anything; where a location still has
  it in its cache it answers the old picture for up to a week, and after that it redirects to the new one.
- **A song hidden or taken down, a Share Link ended, a profile hidden.** The page stops existing, so no platform
  is given the address again. A location that had the picture in its cache can still answer the old address for
  up to a week; every other fetch gets 404, and the first of those deletes the stored object. A Worker cannot
  empty Cloudflare's cache in every location, so this week is the price of step 2, which the owner accepted on 2026-12-14. If a removal has to take the
  picture away at once, the change is to drop step 2: every fetch then reads the song first, at the cost of one
  small read through `MUSIC` and one read of R2 for each fetch.
- **A new look.** Raising `CARD_DESIGN` changes every hash, so every picture is redrawn the next time it is
  fetched.

### Drawing

`src/lib/server/previewImage.ts` is the only file that imports `takumi-js`, and it imports it inside the function
(`await import`), so the pages' own renders never run its code.

- Input: a card. Output: JPEG bytes, 1200x630, quality about 85.
- The tree is built as plain nodes (`container`, `text`, `image`), never as an HTML string, so a title is always
  text and needs no escaping.
- **Fonts:** Vollkorn for the title and Source Sans 3 for the rest, from the App's own WOFF2 files, read once for
  each Worker instance from the `ASSETS` binding (free) and kept in memory.
- **Other scripts:** a card with a character the two fonts lack is drawn with Noto Sans, fetched from Google
  Fonts with only the characters of that card (`googleFonts` with `text`, one small file for each family). A card
  the two fonts cover asks Google for nothing. Kana in the title picks the Japanese font, hangul the Korean one,
  otherwise Simplified Chinese.
- **Emoji:** Twemoji drawings fetched from jsDelivr, Takumi's default. A failed fetch must not fail the picture
  (`throwOnError: false`).
- **Profile picture:** the 18 drawings are rendered to SVG text on the server from the same Svelte components
  (`render` from `svelte/server`), coloured, and given to the tree as an image. No second copy of the drawings.
- **Background:** the reading pages' own: the glow of the accent and the four Starsong tiles in the Midnight Gold
  colours, faded toward the corner as `BannerArt.svelte` fades them. It is one PNG drawn beforehand by
  `scripts/previewImages.js` and kept beside the game's other preview pictures; the Worker reads it once for each
  instance from `ASSETS` and lays the text over it.

### What each picture shows (proposal, the owner picks from real samples in stage 2)

- **Song** (the owner's remarks on the spike's samples, 2026-12-14, are in): the page's own background, the
  Starsong tiles kept to the top end corner; the game's name and "Song Library" in one small line at the top,
  taking little room; the title large, at most two lines, then cut with "…"; the original artist under it; the
  author's picture, name and @handle; a row of facts: instruments (the first two, then "+N"), length, and the
  Complexity as its word and five diamonds, as the song cards show it.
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

| What                                   | Price                                                             |
| -------------------------------------- | ----------------------------------------------------------------- |
| A request to the endpoint              | 10 million a month included, then $0.30 a million                 |
| CPU for drawing                        | 30 million ms a month included, then $0.02 a million ms           |
| The read through `MUSIC`               | no request fee (service binding), only its CPU                    |
| Fonts from the App's own static assets | free                                                              |
| Cloudflare's cache                     | free                                                              |
| R2 storage                             | 10 GB free, then $0.015 a GB each month ($0.0185 from March 2027) |
| R2 writes (one for each drawing)       | 1 million a month free, then $4.50 a million                      |
| R2 reads                               | 10 million a month free, then $0.36 a million                     |
| R2 deletes                             | free                                                              |

- **Each version of a picture is drawn once**, whatever the number of locations or fetches. With R2 in front most
  drawings are the first in their Worker instance. Measured on Cloudflare in the spike, such a drawing cost 0.6
  to 1.6 seconds of CPU; with the two changes under "Where a first drawing's time goes" it is expected to cost
  0.3 to 0.5 seconds (measured here, to be confirmed on Beta). At half a second each, 60,000 drawings fit in the
  included CPU each month, and a thousand more cost 1 cent.
- A fetch answered by Cloudflare's cache costs one request and almost no CPU. A fetch answered from R2 costs one
  request, one small read through `MUSIC` and one R2 read.
- A picture is fetched only when a link is pasted somewhere, and each platform keeps its own copy for days or
  weeks. So the number of requests follows the number of shares, not the number of visitors.
- Storage: at about 80 KB a picture, the free 10 GB holds over 100,000 pictures. There is one for each song,
  author or Share Link that was ever pasted somewhere, not one for each version.
- Limits that matter (Workers Paid): the Worker may be 64 MiB uncompressed (Takumi's code is about 4.3 MB),
  start-up must take under 1 second, memory is 128 MB, CPU is 30 seconds a request by default.

## What the spike found (2026-12-14)

Run in a worktree (`genshin-music-worktrees/preview-spike`, branch `spike/link-preview`, nothing committed), with
a throwaway endpoint, `takumi-js` 2.23.2, and a Worker and a bucket of their own on the experiment account, both
deleted afterwards. The experiment Apps were not touched.

**What passed**

- **The build.** `takumi-js` goes through `vite build`, `scripts/packageWorker.js` and `wrangler deploy` with no
  change to any of them and no setting in `vite.config.ts`: Vite writes the WebAssembly as a file beside the
  server's code and Wrangler bundles it. The endpoint loads the library with `await import`.
- **The same picture everywhere.** Node (Takumi's native build), the local Workers runtime and Cloudflare gave
  the same bytes for the same card. So the sample script and the tests show what the Worker will draw.
- **The text.** Latin, Chinese, Japanese, Korean, Arabic with Latin in one title (shaped and ordered rightly),
  emoji, and a 200-character title cut after two lines with "…".
- **The page's own background.** The four Starsong tiles (`src/lib/assets/images/background/`), each coloured as
  the page colours them and faded toward the corner with a mask, and the Complexity diamonds cut with
  `clip-path`, all draw as in the browser.
- **Size.** 55 to 100 KB a picture, JPEG at quality 85.
- **R2.** Write, read with its metadata, overwrite and delete worked through the binding, locally and on the
  experiment account, with the experiment token.
- **Worker size.** 8.7 MB, 2.9 MB compressed, against 4.4 MB and 1.0 MB without Takumi. The limit is 64 MiB.
- **Start-up.** 109 and 262 ms with Takumi over two deploys, 146 and 74 ms without. The figure moves more from
  one deploy to the next than Takumi adds; the limit is 1 second.

**What did not pass: CPU for a drawing** (pass was under 500 ms for the first and under 300 ms after)

| A drawing on Cloudflare                                          | CPU               |
| ---------------------------------------------------------------- | ----------------- |
| Instance has drawn before, Latin title, with the background      | 245 to 252 ms     |
| The same without the background tiles                            | 128 ms            |
| Instance has not drawn before, Latin title                       | 630 to 1,210 ms   |
| Instance has not drawn before, Chinese, Japanese or Arabic title | 1,070 to 1,580 ms |

- A first drawing pays for starting Takumi (about 270 ms), for reading the list of Google's font slices (about
  200 ms, 354 slices for four families) and for reading the fonts and tiles.
- With R2 in front, drawings are rare, so most of them will be first drawings. The plan's cost figures now use one
  second a drawing. The money is still small; what matters is the wait: the first fetch of a picture took 1.4 to
  2.5 seconds end to end.
- Two changes bring a first drawing down by more than half. Both were measured the same day, see "Where a
  first drawing's time goes" below.

### Where a first drawing's time goes, and what takes it away (measured 2026-12-14)

Measured on this machine with Takumi's WebAssembly build, a fresh process for each run
(`scripts/spike/bench.mjs` in the spike's worktree). The same harness gives 880 ms for the first Latin drawing
and about 250 ms for a later one, where Cloudflare gave 630 to 1,210 ms and 245 to 252 ms, so its figures can be
read as Cloudflare's. They are still to be confirmed on Beta.

| Part of a first drawing (Latin title)                        | CPU          |
| ------------------------------------------------------------ | ------------ |
| Starting Takumi                                              | about 90 ms  |
| Reading Google's list of font slices (354 for four families) | about 180 ms |
| Taking those slices into the drawing                         | about 90 ms  |
| Reading and drawing the four background tiles as vectors     | about 300 ms |
| The App's own two fonts                                      | about 30 ms  |
| Laying out and drawing the text, pills and picture           | about 150 ms |
| Writing the JPEG                                             | about 35 ms  |

| First drawing, whole                         | Before  | After        |
| -------------------------------------------- | ------- | ------------ |
| Latin title                                  | 880 ms  | 310 ms       |
| Chinese title                                | 980 ms  | 450 ms       |
| Japanese title                               | not run | 460 ms       |
| Arabic title                                 | not run | 475 ms       |
| Title with four emoji                        | not run | 510 ms       |
| A later drawing in the same instance (Latin) | 250 ms  | 80 to 140 ms |

The two changes, both now part of the design:

1. **The background is one picture, drawn beforehand.** A script draws the glow and the four tiles once with
   Takumi's native build and writes a PNG of about 72 KB, kept in the repository beside the other preview
   pictures and drawn again only when the look changes. The Worker lays the text over it. The card over the
   picture came out byte for byte the same as the card over the vector tiles. Saves about 300 ms of a first
   drawing and 100 ms of every later one.
2. **Google is asked only for the characters a title needs.** `googleFonts` with its `text` option returns one
   small file for each family instead of the list of 354 slices, and it is not called at all when the App's own
   fonts have every character of the card. The pictures are the same bytes as with the slices. Saves about
   270 ms for a Latin title and about 220 ms for the others.

What is left is mostly not ours to take away: starting Takumi and running its code for the first time in an
instance is about 250 ms whatever the card holds.

Smaller savings, not taken yet:

- **Emoji.** Each emoji is an SVG fetched from Twemoji and drawn as vectors: four of them add about 200 ms to a
  first drawing. Twemoji's 72-pixel PNGs would be cheaper and a little soft at the title's size.
- **The App's own fonts as TTF** instead of WOFF2 would save part of their 30 ms.

**What the spike could not do**

- **The experiment account is on the Workers Free plan**, whose limit is 10 ms of CPU a request. It let a few
  drawings through and then answered 503 ("Worker exceeded CPU time limit") for every address of that Worker,
  pages included. So the endpoint cannot be tried on experiment, and Beta is the first place it runs for real.
  The CPU figures above are from the drawings that were let through.
- The Worker's CPU limit cannot be raised there either (`limits.cpu_ms` is refused on the Free plan).
- Not tried: the service binding read, the cache in front, a real platform's crawler.

## Stages

Each stage ends with something that can be looked at or measured.

**Stage 0. Spike. Done on 2026-12-14**, see "What the spike found" below.

**Stage 1. The card and its hash. Built.** `src/lib/music/library/previewCard.ts` and
`test/previewCard.test.ts`: the same data gives the same hash, each drawn field changes it, a field that is not
drawn (Downloads, Reviews, the description of a song) does not. A card holds data, not words (the level of a
Complexity, an instrument's name as the file gives it); the drawing writes the words.

**Stage 2. The look. Built, not yet agreed.** `src/lib/server/previewImage.ts` draws the three pictures,
`src/lib/server/previewBackground.ts` the background, and `scripts/previewImages.js` writes 21 sample cards for
each game into a folder (`node ./scripts/previewImages.js <folder>`, with `--background` to draw the background
again). `test/previewImage.test.ts` draws for real. What came out differently from what was planned:

- **One background for both games**, `src/lib/assets/images/preview/card-background.png`: the default theme and
  the tiles are the same in both, so the picture is.
- **The App's own fonts cover more than Latin.** Each of their thirteen files is read only for a card with a
  character in its range (`src/lib/server/previewFonts.ts`, the ranges of App.css, which a test compares), so
  Cyrillic, Greek and Vietnamese titles are drawn in Vollkorn and Source Sans 3 and ask Google for nothing.
- **Takumi says which characters no font draws** (`loadFallbacks`), so Google is asked for exactly those, in the
  Noto family of their script, at the two weights a picture uses. A test draws a Latin card with every fetch
  refused, and it comes out whole.
- **A picture says whether it is whole.** `drawPreview` answers `whole: false` when a font or an emoji from
  outside did not come, which is what stage 3 needs to keep such a picture out of R2.
- **The script runs through Vite**, since the drawing is TypeScript with the App's aliases and renders the
  profile pictures' Svelte components. Its first run for a game with nothing of Vite's kept can fail and is
  tried once more by the script itself.
- **A Share Link's picture is laid out as a Published Song's and shows the song's facts** (its instruments, its
  length, its Complexity), as the owner asked on 2026-12-14. Its read, `public.shares.get`, gives only the title
  and the sharer's handle, so:
  - the card holds the song's version in the facts' place, and the hash with it. A page never reads a file to
    name its picture, and any change to the song is a new address;
  - the endpoint works the facts out when it draws: `factsOfSongFile` (`src/lib/server/previewShareFacts.ts`)
    unpacks the file `public.shares.file` answers and reads it with the song format package, as the page does
    in the browser (`sharedFacts`). A test holds the two to the same answer;
  - `drawPreview` is given them beside the card (`shareFacts`). With none (a file not read, or a chart) the
    picture shows the title and the sharer alone.

  Still not on it, because no read gives them: the original artist, and the sharer's name and picture (their
  circle holds the first letter of their handle). Those need the service.

**Stage 3. The endpoint and the bucket. Built.** `src/lib/server/previewAnswer.ts` decides the answer, with what
it reads, keeps and draws with handed to it, and `test/previewAnswer.test.ts` tries each answer: an address of
another form, not found (and its picture deleted), an old hash, drawn and stored, answered by the cache, answered
from R2, a changed card drawn over the old picture, the service down, the drawing failing, R2 failing, a picture
that is not whole, and a Share Link's with its facts, with none, and with a file not read. The route,
`src/routes/[library=library]/preview/[kind]/[id]/[hash].jpg/+server.ts`, gives it the Worker's own things.

- **Buckets:** `specy-link-previews` (production) and `specy-link-previews-beta`, bound as `PREVIEWS` in every
  deployed environment of `wrangler.jsonc` that has `MUSIC`; a stand-in locally. They are made by
  specy-services' setup, not by hand (the owner's word, 2026-12-14): it lists the buckets that Workers of other
  repositories bind (`packages/infra/src/rules/outside-buckets.ts`, uncommitted there) and `pnpm infra:apply`
  creates each in Western Europe, as the music buckets. **Beta's exists**, made that way on 2026-12-14.
  **Production's does not**: `pnpm infra:apply --env production` in specy-services before the first production
  deploy of this, which fails otherwise. The deploy workflows' token must be allowed R2, which is not checked.
- A bucket made by hand first landed in Eastern Europe, and the setup's plan passed it: Cloudflare answers a
  bucket's location in capitals and the setup compared it in small letters, so its check of a bucket made
  elsewhere never fired on a real account. Fixed there with a test, and the hand-made bucket replaced.
- **Experiment has no bucket**, and its `-off` twins none: on the Free plan a drawing does not fit in a request,
  so stage 4 must leave experiment's pages their static picture.
- `test/serverRoutes.test.ts` now wants each deployed environment's bucket, a twin that equals its environment
  less `services` and `r2_buckets`, and the endpoint as the one address answered beside the pages.
- **Tried:** on the development server with the demo's songs, an old hash redirected to the current address,
  the picture was drawn from the song the service's read gave, the next fetch was answered from the stand-in
  bucket in 15 to 35 ms, an author's picture the same, addresses of another form and a song not there were 404,
  and with no service the answer was a redirect to the Song Library's picture. The production build and
  `wrangler deploy --dry-run` pass (8.7 MB), and the built Worker, run locally with no service to reach, loads
  the route and answers the redirect and the 404.
- **Not tried:** a drawing through the route in the Workers runtime with a service to read (the spike drew
  there, with a throwaway route), a Share Link's picture against a service (the demo's reads have no link to
  ask for), `public.shares.file` through the binding, Cloudflare's cache, and a real bucket. All of them are
  Beta's to show.
- Takumi's WebAssembly is also written among the App's static files (4.2 MB, `_app/immutable/assets`), where
  nothing asks for it: Vite copies what the server imports. It is in no list the service worker keeps.

**Stage 4. The pages. Built.** `src/lib/music/library/previewPicture.ts` gives each page the address of its
picture, on the origin the page was asked at and with the base path; the song page, the author page and the
Share Link page give it to `PageMetadata` once they have their song, author or link, and the Song Library's
picture until then, as before.

- `PageMetadata` writes `og:image:width`, `og:image:height` and `og:image:type` for every picture of the App's
  own, drawn or not (1200 by 630, JPEG), and none for a blog post's header, which is another size; and
  `og:image:alt` and `twitter:image:alt`, the page's title, for every image.
- The song's and the author's structured data name the same picture (`image`).
- **Experiment keeps the static picture:** its build sets `PUBLIC_DRAWN_PREVIEWS=off` (`scripts/experiment.js`,
  read in `src/lib/env.ts`), which makes every page name the Song Library's picture and the endpoint answer 404.
- **Tried** on the development server with the demo's songs: the song page's tags named
  `/library/preview/song/<id>/<hash>.jpg` on the server's own origin, and that address answered the picture at
  once, with no redirect, so the page and the endpoint worked out the same hash; the author page the same; the
  library's home kept its static picture, now with its size.
- Seen there, and not from this work (the code before it answers the same): the page of a song that is not
  there answers 500 with "Couldn't load this page" on the development server with the demo, where the App's
  "page not found" was expected. Not looked into.

**Stage 5. Beta. Begun.** Deployed on 2026-12-14 by the push of 894e7070 (both Beta workflows passed, so their
token can deploy a Worker that binds R2). What Beta showed the same day, asked with curl:

- A song's page, an author's page and a song's page on the other game each name their picture on Beta's own
  origin, with its size, format and alt.
- The pictures came: 47 to 71 KB, the first fetch of each in 1.1 to 1.9 seconds end to end.
- **CPU of a first drawing, from the Worker's own logs: 255 ms for a Latin title, 445 ms for one with Chinese
  characters, 227 ms for an author.** This is what the spike's two changes were measured to give.
- The next fetches of a picture were answered by Cloudflare's cache (`cf-cache-status: HIT`).
- R2 holds one object for each, under its App's game, with its hash and `image/jpeg`.
- An old hash answered a redirect to the current address, a song that is not there 404, an address of another
  form 404.

Still to do on Beta:

- Paste real links into Discord, Telegram, WhatsApp, X and Facebook's sharing debugger: no platform's crawler has
  fetched one yet.
- **A Share Link's picture**, which reads the song's file through the binding: not asked yet, for want of a link
  to ask for.
- A picture answered from R2 where the cache has none (another location, or after the week).
- Edit a title and paste again; hide a song and paste again.
- Read a week of the endpoint's log lines: fetches a day, how many were drawn and how many read from R2, CPU for
  each. A picture drawn twice with the same hash would be a fault.

**Stage 6. Production**, with the App's ordinary release, after its bucket is made.

Tests follow the house rule: check, lint and looking at the pictures while the look is being worked on; the full
suites once at the end.

## Risks

- **The WebAssembly does not survive the SvelteKit build.** Stage 0 is there to find out before anything else is
  written. The fallback is known.
- **Takumi changes under us.** Exact version pinned; one module touches it; the sample script shows any change in
  the pictures before an upgrade is taken.
- **Google Fonts or jsDelivr is down or slow.** A short timeout on each fetch; the picture is then drawn with the
  characters it has and stored nowhere, so the next fetch draws it whole.
- **A crawler gives up before a first drawing finishes.** The spike's first fetches took 1.4 to 2.5 seconds.
  Platforms wait a few seconds, so this is near enough to matter: stage 2 brings it down (see "What the spike
  found"), and stage 5 checks each platform with a picture never drawn before. The sizes in the tags let a
  platform lay the preview out even when the picture comes late.
- **Experiment cannot run the endpoint** (Free plan, 10 ms of CPU). There the pages name a picture that answers 503. Either the three pages keep the static picture on experiment, or the account is moved to the paid plan.
- **The page and the endpoint read different kept answers** just after an edit. The endpoint then redirects to
  the address it believes in, and the picture is at worst one version old until the service's kept answer turns
  over.
- **A removed picture stays reachable for up to a week** at its old address, in the locations that had it. See
  "After a change, and after a removal" for what that covers and how to give it up.
- **Two first fetches at once** both draw and both write. The pictures are the same; the second write is wasted
  and nothing else happens.
- **The deploy token has no R2 permission.** A Worker with a bucket binding would then fail to deploy. Stage 0
  finds out on the experiment account; the workflows' token is checked before stage 3 reaches Beta.
- **A shared song's file read through the binding is not tried yet.** The Contract and the service's entrypoint
  allow it (only `public.songs.file` is refused there); stage 3 tries it against the local service first. A file
  is at most 1 MB packed and 2 MB unpacked, and what unpacking and reading the largest costs in the Worker is
  to be measured on Beta.
- **Share Link titles.** The title is checked when the link is read, a few new titles an hour for each link. The
  endpoint's read is the same read the page makes, so it asks for nothing more; while the title is null the
  picture says "A shared song", and when the title arrives the hash changes with it.
- **Other sessions.** `PageMetadata.svelte` and the three pages are touched by other work in this checkout; commit
  by pathspec.

## Open decisions

1. **The look of the three pictures.** Decided from real samples in stage 2. The song picture has the owner's
   first remarks in; the author and Share Link pictures have not been drawn yet.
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
- **Emptying Cloudflare's cache from the music service** when a song is removed (its purge API, with a token and
  the list of every address). The owner accepted the week above instead, on 2026-12-14.
- **The facts of every Synced Song kept by the service**, worked out as it is uploaded, where the service already
  reads the whole song (`putSong`, specy-services), and given with a Share Link's read. The shared page could
  then show them at once and the picture would read no file. The owner's word on 2026-12-14: not for now,
  pictures only. What working them out adds to each upload was not measured.
- **Pictures for the Library's lists** (a search, a category). They keep the static picture.

## Files

New: `src/lib/music/library/previewCard.ts`, `src/lib/server/previewImage.ts`,
`src/routes/[library=library]/preview/[kind]/[id]/[hash].jpg/+server.ts`, `scripts/previewImages.js`, and their
tests.

Changed: `PageMetadata.svelte`, `SongPage.svelte`, `AuthorPage.svelte`, `SharedSongPage.svelte`, the three
`+page.svelte` files, `structuredData.ts`, `package.json` (one dependency), `wrangler.jsonc` (the `PREVIEWS`
bucket in each environment with `MUSIC`), `src/cloudflare-workers.d.ts`, `test/serverRoutes.test.ts`, and
`vite.config.ts` if the library must be kept external.

Not changed: the deploy workflows, specy-services.
