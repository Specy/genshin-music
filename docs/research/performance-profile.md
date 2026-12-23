# Performance profile — December 2026

A profile of the Genshin build at commit `5f8d5c3`: what the app costs to load, to idle, and to use, with a
ranked list of what to change. Line numbers are as of that commit; symbol names are given alongside so the
references survive edits.

**Update, December 10:** findings 1, 2, 4, 6 and 7 are fixed, finding 9 in part, and reduced motion now
follows the OS setting. Each carries a **Done** line and an **After** line measured the same way, one run
each. Finding 3 is in the backlog. Finding 8 was fixed on December 22. The plan is `docs/superpowers/plans/2026-12-10-performance-fixes.md`.

## How it was measured

- **Build:** `pnpm run build:genshin --music=none`, served by `pnpm run preview:genshin` (Wrangler, as
  Cloudflare serves it). Rebuilt once with source maps so CPU profiles name real functions.
- **Browser:** headless Chromium driven by Playwright, a fresh profile per run, service worker blocked.
- **Two profiles:**
  - _Desktop:_ 1440×900, no throttling.
  - _Phone:_ 915×412 landscape at DPR 2.6, 4× CPU slowdown, "Fast 4G" network (9 Mbps, 60 ms RTT).
- **What was recorded:** Core Web Vitals (FCP, LCP, CLS), total blocking time (TBT), Long Animation Frames,
  Event Timing, CDP performance counters (script, style, layout time), sampled CPU profiles, Chrome traces,
  heap and ArrayBuffer usage, and network per request.
- **Scenarios:**
  - cold loads of 15 routes, followed by 5 s idle;
  - 120 rapid key presses on the Player keyboard;
  - a 2,500-note recorded song in playback, practice and approach mode;
  - a 3,000-column, 3-track composed song opened, played, scrolled, stepped and edited in the Composer;
  - four rounds of client-side navigation across the heavy pages;
  - a 129-song library in IndexedDB.
- **Code review:** alongside the measurements, the styling, the Svelte reactivity and the audio/canvas layers
  were reviewed. Findings marked _(review)_ come from reading the code and were not measured.

**Caveat: there is no GPU in this environment.** WebGL ran on SwiftShader, on the CPU, and the compositor read
each WebGL frame back. Canvas numbers (Composer playback fps, VSRG idle cost) are therefore pessimistic. They
show _that_ a canvas draws, not what it costs on real hardware. JavaScript, style and layout numbers are not
affected.

## Headline numbers

| Route                   | Desktop TBT | Phone TBT | Phone LCP  | Phone CLS               | Transferred | Idle main-thread (phone) |
| ----------------------- | ----------- | --------- | ---------- | ----------------------- | ----------- | ------------------------ |
| `/`                     | 260 ms      | 964 ms    | 2.56 s     | **0.193** (first visit) | 855 kB      | 0%                       |
| `/player`               | 156 ms      | 843 ms    | 0.76 s     | 0.093                   | 2.6 MB      | 0%                       |
| `/composer`             | 1.4–2.3 s*  | 3.2 s*    | 0.66 s     | 0                       | 2.9 MB      | 7.7%*                    |
| `/vsrg-player`          | 474 ms      | 1.37 s    | 0.80 s     | 0.004                   | 1.2 MB      | **96.5%***               |
| `/theme`                | 197 ms      | 1.37 s    | **4.63 s** | 0                       | **6.3 MB**  | 0%                       |
| `/backup` (simple page) | 34 ms       | 530 ms    | 2.1 s      | 0                       | 804 kB      | 0%                       |

\* Inflated by software WebGL; see the caveat above. Most of the Composer's desktop blocking time is compositor
`Commit` waiting on SwiftShader.

What every route pays:

- **JavaScript:** 440 kB gzip across 84 script files, 57 of them under 2 kB.
- **CSS:** 21 stylesheets.
- **Audio setup:** a 258 kB `reverb4.wav` is fetched and decoded, even on `/donate` and the blog.

### What the Player does on a phone (4× CPU)

| Scenario               | fps      | Frames over 33 ms | Main thread busy | Worst key-to-paint |
| ---------------------- | -------- | ----------------- | ---------------- | ------------------ |
| Free play: 120 presses | 58.8     | 1                 | 63%              | 40 ms              |
| Playback, 10 s         | 57.6     | 3                 | 32%              | n/a                |
| Practice: 120 presses  | 57.5     | 3                 | 60%              | 48 ms              |
| **Approach mode**      | **55.3** | **17**            | **80%**          | **72 ms**          |

On desktop all four run at a locked 60 fps with no long frames. Approach mode on the phone spends about as much
time recalculating style (1.66 s) as running script (1.59 s).

### Memory

|                                  | Decoded audio (ArrayBuffers) |
| -------------------------------- | ---------------------------- |
| `/backup`                        | 1.5 MB                       |
| `/player` (one Lyre)             | 28 MB                        |
| `/composer` (new song: 3 × Lyre) | **83 MB**                    |

- **Leaks:** none across navigation. After four rounds through the five heavy pages, DOM nodes, listeners and
  buffers are flat, and the JS heap grows about 0.5 MB a round.
- **What stays resident:** after leaving the music pages, 31 MB of decoded audio (one instrument plus the
  reverb) remains in memory for the rest of the session.

## Ranked findings

### 1. The VSRG Player renders continuously while nothing is playing — measured, high

- **Measured:** idle on `/vsrg-player` with no song, the main thread is 26% busy on desktop and 96% on the
  phone profile.
- **The trace shows two loops:**
  - Pixi's ticker calls `app.render` on every frame.
  - `ThrottledEventLoop.tick` runs about 104 times a second.
- **Cause, Pixi:** `VsrgPlayerRenderer.createApplication` (`VsrgPlayerRenderer.ts:217`) leaves `autoStart`
  at its default, so the full-viewport, antialiased canvas redraws at display rate for as long as the page is
  open.
- **Cause, event loop:** `this.throttledEventLoop.start()` (`:205`) runs at init and is only stopped in
  `destroy`. The loop is `setTimeout(this.tick, 8)` (`ThrottledEventLoop.ts:75`): about 125 wake-ups a second,
  not aligned to vsync, so frame pacing can judder even while playing.
- **(review) During play:** `drawHitObjects` destroys and recreates every Sprite each tick, and its chord
  lookup is O(n²).
- **Fix:** copy the Composer's pattern. `VsrgComposerRenderer` already sets `autoStart: false`, renders from
  `draw()`, starts and stops its loop on `isPlaying`, and pools sprites with `SpriteSlots`. Drive the loop with
  `requestAnimationFrame` capped at `maxFps`.
- **Done:** the renderer draws on demand. Its loop runs only while a song plays, on
  `requestAnimationFrame`, and on a timer while the page is hidden. Sprites are pooled and the chord lookup
  is a map.
- **After:** idle on the phone profile, the main thread is 7.9% busy (was 96.5%). What remains is Pixi's
  pointer-event ticker (`EventsTicker` on `Ticker.system`). It wakes once a frame on every page with a Pixi
  canvas, draws nothing, and is the Composers' 7.7% as well.

### 2. The same instrument is fetched, decoded and held once per track — measured, high

- **Measured:** a new Composer song (three Lyre tracks) requests each of Lyre's 21 samples three times: 66
  audio requests for 24 unique files. It decodes them three times and holds 83 MB of decoded audio, where one
  copy is 28 MB. The HTTP cache absorbs the repeat downloads; the decoding and the memory are real.
- **Cause:** `Instrument.load` (`Instrument.svelte.ts:748` to `:786`) checks `INSTRUMENT_BUFFER_POOL` before
  awaiting the decode, but only fills it afterwards. Nothing shares a load that is already under way.
- **(review) Other paths with the same race:** `Player.svelte` `doLoadInstruments`, `AudioPlayer.ts`,
  `OfflineSongRenderer.loadPlannedInstruments` and `music/listen/appAudio.ts`.
- **Fix:** keep a module-level `Map<identityKey, Promise<AudioBuffer[]>>` of loads in progress (invalidated
  with `CONTEXT_EPOCH`) so concurrent engines await one load and share one buffer array.
- **Done:** concurrent loads of one instrument on one audio context share a single fetch, decode and buffer
  array. The map is keyed by context, so a rebuilt or offline context starts its own load.
- **After:** the new Composer song makes 24 audio requests (was 66) and holds 29.5 MB of decoded audio
  (was 83 MB).

### 3. `trimSilentTail` runs about 250 ms of sample scanning on the main thread per instrument — measured, high on phones

- **Measured:** the Composer's load profile has `trimSilentTail` (`trimSilentTail.ts:26`) as the top
  self-time function: 229 ms on desktop. It shows up as two separate 255 ms tasks where the decode promises
  resolve. On the phone profile the worst Player frame (216 ms) is the same `decodeAudioData.then` callback.
- **Cause:** `trimSilentTails` (`Instrument.svelte.ts:776`) walks every sample of every decoded buffer, about
  11 M samples for Lyre at 48 kHz stereo, synchronously and all at once.
- **Fixes, best first:**
  - Trim the shipped files once, at build time or as an asset change. The cut is deterministic (–60 dB gate
    plus a 100 ms cosine fade). This also shrinks the downloads by the 12–30% the file header quotes per
    instrument, and the work disappears entirely.
  - Failing that, trim per buffer, yielding between buffers, or in a worker on the channel data.
  - At least, avoid `Math.max`/`Math.abs` in the peak loop.
- **Status:** in the backlog (`docs/performance-backlog.md`, item 1).

### 4. The theme page downloads 6.3 MB to show thumbnails — measured, high for that page

- **Measured:** `/theme` transfers 6.3 MB and reaches LCP at 4.6 s on the phone profile. Of that, 3.7 MB is
  images and 1.9 MB is the keyboard's instrument samples. The full-size backgrounds are used as CSS
  backgrounds for small preview cards:

  | Image                 | Size   |
  | --------------------- | ------ |
  | `Snow_Theme.gif`      | 2.0 MB |
  | `Liyue_Theme.jpg`     | 803 kB |
  | `Rainy_Theme.png`     | 336 kB |
  | `Desert_Theme.jpg`    | 254 kB |
  | `Legacy_Bg_Theme.png` | 249 kB |

- **(review) Thumbnails:** 480 px WebP versions of all five total about 38 kB. Full-size WebP at q80:
  Liyue 198 kB, Desert 42 kB, Rainy 15 kB, Legacy 16 kB.
- **(review) The Snow GIF when selected:** 640×368, 150 frames at 30 ms. As the app background it
  re-rasterizes the whole viewport about 33 times a second under the keyboard on every game page, and it
  ignores `prefers-reduced-motion`.
- **Fix:**
  - A `thumbnail` per default theme, rendered with `<img loading="lazy">`.
  - Full-size images converted to WebP or AVIF.
  - Snow as a still image, or a muted looping `<video>` that pauses for reduced motion and when the page is
    hidden.
- **Done:**
  - 640 px WebP previews in lazy `<img>` elements.
  - WebP full-size backgrounds: Liyue 193 kB, Rainy 14 kB, Desert 41 kB, Legacy 16 kB.
  - The Snow GIF stays animated, but the previews and reduced-motion users get a still.
  - Stored and imported themes that name the old files are remapped when read.
- **After:** `/theme` transfers 66 kB of images (was 3.7 MB). On the phone profile the page transfers
  2.7 MB in all (was 6.3 MB) and reaches LCP at 2.6 s (was 4.6 s).

### 5. Every page sets up audio, and the Player waits for the reverb before fetching samples — measured, medium

- **Measured:** `reverb4.wav` (258 kB, 16-bit PCM WAV) is fetched on every route, including `/donate`,
  `/changelog`, `/backup` and the blog. `AppInit` creates the `AudioContext` and loads the reverb and
  metronome samples at startup.
- **Measured:** on a direct load of `/player`, the first Lyre sample is requested 413 ms after the reverb on
  the phone profile, because `init` awaits `AudioProvider.waitReverb()` first (`Player.svelte:309`).
  `AudioProvider` already re-wires destinations once the reverb arrives, so the samples don't need to wait.
- **(review) The context never sleeps:** nothing suspends the `AudioContext` once it is running. The audio
  thread keeps waking for the rest of the session, on silent pages too.
- **Fixes:**
  - Start the instrument load without awaiting the reverb.
  - Initialise audio on the first music route or first gesture.
  - Suspend after about 30 s with no voices, transport, metronome or recording.
  - Ship the impulse response compressed (Opus, or a mono/shorter IR). `reverb5.wav` (264 kB) is in the
    build but nothing references it.

### 6. The Player's approach and practice modes do O(song) reactive work per note — measured on phone, medium-high

- **Measured, approach-mode CPU profile:** the hot app code is the `cursor` `$derived`
  (`PlayerControlsStore.svelte.ts`, from line 89), the `frames` getter (`:136`, `pages.flat()`), the
  `PlayerKeyboard` tick and Svelte proxy reads. Each sounded note re-flattens the deep `$state`
  `pagesState` (`:54`), scans all frames for `lastInRun` and returns a new object. Every `PlayerSheetFrame`
  then re-evaluates.
- **Fix:**
  - Make `pagesState` `$state.raw`; it is only ever replaced whole.
  - Cache a flat frame array and per-page start indexes in `setPages`.
  - Find the current frame by binary search on `lastNoteIndex`.
  - Keep the cursor as plain numbers.
  - (review) Make `approachingNotes` (`PlayerKeyboard.svelte:153`) `$state.raw` and replace only the rows
    that changed. Hoist `theme.isDefault('accent')`, which parses two `Color`s, out of each `PlayerNote`'s
    deriveds.
- **Style cost:**
  - **Measured:** each sounded note starts five colour transitions that can't run on the compositor:
    `background-color` and `border-*-color` (four sides), set inline by `PlayerNote.svelte`'s
    `transitionStyle`. During playback that is about 23 main-thread transitions a second.
  - **Suggestion:** animate the opacity of an overlay or pseudo-element in the pressed colour instead of the
    colours themselves.
- **Done:**
  - `pagesState` is `$state.raw`, with a cached flat list and page starts.
  - The cursor's numbers are separate deriveds, found by binary search.
  - The approach queue runs on a clock, and only the rows that changed are replaced.
  - The accent colours are computed once per keyboard.
  - Keys that draw no CSS border no longer transition their border colour.
  - The overlay was not needed for these numbers; the background-colour transition still runs on the main
    thread.
- **After, phone profile:**

  | Scenario      | Main thread busy | Frames over 33 ms | fps         |
  | ------------- | ---------------- | ----------------- | ----------- |
  | Approach mode | 80% → 46%        | 17 → 4            | 55.3 → 59.2 |
  | Free play     | 63% → 39%        |                   |             |
  | Practice      | 60% → 47%        |                   |             |

  In approach mode the 98th-percentile key-to-paint is 48 ms (was 64 ms). The single worst event was 80 ms
  (was 72 ms), a keyup that waited 40 ms to start.

### 7. Glass blur is applied where the theme says it shouldn't be — confirmed in code, medium

- **Cause:** `@keyframes delayBackdrop` (`Utility.scss:121`) ends on a hard-coded
  `backdrop-filter: blur(var(--backdrop-amount, 2px))`, and it is used with `forwards`. An animation's fill
  overrides normal declarations, so the theme's `--glass-filter: none` / `--floating-*-blur: none` gating
  never takes effect on those surfaces.
- **Where it applies:** `ComposerTools`, `DialogFrame`, `InstrumentSettingsPopup`, `Logger`, `MidiParser`,
  `VsrgGenerateDialog` and `Home`.
- **(review) Hard-coded blurs:**
  - `.side-menu-open` (`App.css:938`), `blur(4px)` over 40vw × 100vh.
  - The expanded `PlayerSheetCard` (`:1000`), `blur(4px)` over most of the screen, directly above the
    animating keyboard.
- **Why it matters:** each repaint underneath forces a re-blur of the whole surface. This is the
  "full-screen readback" `App.css` already warns about for the Composer canvas.
- **Fix:**
  - Drop `forwards` and the final keyframe, and let each element's own variable-driven `backdrop-filter`
    apply.
  - Use `var(--floating-menu-background-blur)` for the side menu.
  - Use an opaque 92% fill for the sheet card.
- **Done:** `delayBackdrop` now ends on the element's own `backdrop-filter`. Surfaces that had no blur of
  their own declare `var(--glass-filter, blur(Npx))`, and so does the side menu. The sheet card keeps its
  fill and gates its blur the same way.
- **After:** under the Classic theme, the Composer's tools, the side menu and Home compute
  `backdrop-filter: none`. Under the default theme they keep 3–4 px.
- **Later the same day (owner's call):** the glass now blurs under every theme. ThemeVars no longer
  sets `--glass-filter: none` off the default theme, so these surfaces blur under Classic too. The
  fix above still stands: the dialogs, the instrument popup and the status pill follow their own
  floating blur, `none` where their surface is opaque. The glass blur's cost over a theme's
  background image is back, most of all over the animated Snow GIF, which it re-blurs on every frame.

### 8. First-visit layout shift on Home: CLS 0.19 — measured, medium

- **Measured:** on a first visit, the welcome block is inserted above the cards after hydration, pushing the
  grid down 218 px. The block holds the add-to-home-screen hint, two storage warnings and the analytics
  consent. On the phone profile this lands 2.2 s into the load, giving CLS 0.193.
- **Background:** `HomeContent.svelte` defaults `hasVisited` to `true` on purpose, so returning users don't
  shift (the comment explains it).
- **Fix that removes it for both groups:** `app.html` already has an inline pre-paint script that reads
  `localStorage`. Set a `data-visited` attribute on `<html>` there, render both blocks in the prerendered
  HTML, and let CSS show the right one. Nobody shifts.
- **Done:** as above (`src/lib/components/shell/firstVisit.ts`). The mark is set on a first visit, so without
  JavaScript the welcome stays hidden, as before. Its storage line is in the page from the start too.
- **After (December 22):** measured again on 844×390, 4× CPU slowdown and no network slowdown, medians of five
  loads in turn with the build before. CLS on a first visit went from 0.179 to 0 (portrait: 0.318 to 0), and
  stays 0 on later visits.
- **LCP in landscape is still about 1.6 s, against a first paint at 0.3 s, and only a number:** Chromium
  reports the background's pattern (`reading-background-tile`) as the largest paint once the App has taken
  the page over. The pattern is painted before that: with the App's scripts missing the page looks the same,
  pixel for pixel. Preloading or inlining the pattern changes nothing. In portrait the LCP is the first paint.
- **Design note:** on a 412 px-tall phone, the first-visit block fills the whole first screen before any app
  card is visible. The two warnings could be merged into one line with the persistent-storage button.

### 9. Startup bundle — measured, medium

- **What every page loads:** one 157 kB gzip chunk (920 kB raw). Its main contents:

  | Module                           | Raw size |
  | -------------------------------- | -------- |
  | `zod` (classic API)              | 181 kB   |
  | `@insertish/zangodb`             | 136 kB   |
  | English locale                   | 115 kB   |
  | `i18next`                        | 82 kB    |
  | `object-hash` (only via zangodb) | 47 kB    |
  | `ComposedSong`                   | 41 kB    |

- **Zod:** the startup copy of the classic API comes through `@specy/specy-client`, which imports
  `* as z from "zod"` at the top of its event, music and sign-in modules. The root layout reaches it
  through `$lib/telemetry` (request ids, the collector), `AsyncPrompt` → `PlaceChoice` → the sync store, and
  `FileService` → `importMatcher` → sync. The song-format schema (`packages/song-format/src/schema.ts`) is
  not on the startup path: its runtime importers are loaded on demand. Moving the schema to `zod/mini`
  would therefore not take zod off startup; making those importers lazy, or the client package
  `zod/mini`-based, would.
- **Small chunks:** 57 of the 84 script files on a simple page are under 2 kB, mostly icons and small
  components. A chunk-grouping rule with a minimum size in the Rolldown output options would merge them,
  saving request overhead on high-latency mobile connections.
- **Fonts:** Vollkorn (46 kB) and Source Sans 3 (29 kB) are discovered only after the layout CSS is parsed,
  with no preload and no metric-matched fallback, so the swap reflows the UI. On `/player` (phone profile)
  Source Sans finished loading at 5.3 s.
  - Preload both files (with `crossorigin`).
  - Add `size-adjust` / `ascent-override` fallback faces.
  - (review) XVACLE ships as a 42 kB TTF; a WOFF2 would be smaller.
- **(review) Dormant Home:** the "DORMANT" `<Home />` overlay in `+layout.svelte` still ships its CSS
  (HomeContent 11 kB) and JavaScript to every page.
- **Done, in part:**
  - `FileService` loads the import matcher and the MIDI reader on first use.
  - The two first-screen latin fonts are preloaded.
  - The root layout's modules are bundled into one client chunk.
  - Not done: zod is still on startup through telemetry and `PlaceChoice`. The fallback faces, XVACLE and
    the dormant Home are also unchanged.
- **After:**
  - The JS that `backup.html` links: 410 kB gzip in 31 files (was 440 kB in 85).
  - On the phone profile, `/backup` makes 54 requests (was 115).

### 10. The song list is built from full song documents — measured, medium (memory, not jank)

- **Measured:** with 129 large songs stored (about 12 MB), every cold page load allocates about 55 MB of
  short-lived heap (58 MB before GC, 6.4 MB after). Main-thread blocking did not rise, even at 4× CPU.
- **Measured, bulk import:** each import re-reads the whole library, so importing 150 songs one after another
  left 288–650 MB of uncollected heap.
- **Cause:** `SongsStore.sync` → `songService.getStorableSongs()` runs `find({})` over full documents (all
  notes) to keep `{id, name, type, folderId}`. It runs at startup on every route and after every add, rename,
  move or delete.
- **Fix:** keep a lightweight metadata index maintained on writes, or a zangodb projection if one avoids
  deserialising the notes. Batch re-syncs during multi-file imports.

### 11. Composer autosave can start overlapping saves — confirmed in code, medium

- **Cause:** `countActivity` calls `updateSong` whenever `changes > 5`, but `updateSong` resets `changes` only
  after its awaits (`Composer.svelte:2193` onwards). Every edit made while a save is in flight starts another
  full save.
- **What each save does:** two full IndexedDB reads, `serialize()` and a write.
- **Fix:** an in-flight flag plus a trailing debounce of about 1–2 s.

### 12. Decoded samples are never evicted — measured, medium on phones

- **Cause:** `INSTRUMENT_BUFFER_POOL` (`Instrument.svelte.ts:58`) is cleared only on an audio-context
  rebuild.
- **Measured:** 31 MB stays resident after leaving the music pages.
- **(review) Decoded sizes:** NightwindHorn is about 34 MB decoded and Sky's Aurora about 65 MB. Every
  instrument and variant tried in a session stays decoded, which on phones leads to tab reloads.
- **Fix:** reference-count identities and keep a small LRU of unused ones, capped by bytes.

### Lower priority (review unless noted)

- **Composer, O(columns) per column:** `heldButtons` (`Composer.svelte`, from line 2117) scans back to
  column 0 on every column in the default (non-Pro) view. `songLength` recomputes the whole duration from
  `settings.bpm`. It did not show up as a hotspot at 3,000 columns, so this is cleanup rather than urgent.
- **`transition: all` in about 17 places:** some animate layout properties, such as `.song-row`'s
  `padding-left`, `.menu`'s `margin-left`, ComposerTools' `bottom` and MultipleOptionSlider's
  `width`/`left`. Name the properties and move position changes to `transform`.
- **Folders and song rows:** folders animate `grid-template-rows` / `max-height`, and song rows have no
  containment. `content-visibility: auto; contain-intrinsic-size: auto 2.5rem` on `.song-row` would help
  large libraries.
- **Canvas resolution:** all three Pixi apps use `antialias: true` on top of resolution 2. `ComposerCache`
  bakes textures at the uncapped DPR, about 2.25× the memory on DPR-3 phones. Use `pixiResolution()`.
- **VSRG resize:** the VSRG Player rebuilds its texture cache on every `resize` event, with no debounce.
- **Audio export:** export holds two full copies of the render, about 106 MB each for 5 minutes. Encode a
  range of the render instead of copying it.
- **Images:**
  - The promotion card loads a 1440×900 image just to blur it, and `manifestData` is excluded from the
    service worker cache.
  - `windsong-db.jpg` (355 kB) fills a 20rem card.
  - Blog cards blur full-size images, and `BlogImage` has no `loading="lazy"`.
- **Unused fonts:** RobotoSerif and Merriweather (1 MB) sit in `src/lib/assets/font`, unreferenced. They are
  not in the build but add repository weight.
  **Done:** deleted.
- **Dropdown follow loops:** `FloatingDropdown` and `AppSelect` read layout every animation frame while open.

### Design, accessibility and function

- **Composer hamburger:** on phones the Composer's menu toggle is a `<div onclick>` with the a11y lint rules
  suppressed (`ComposerMenu.svelte`, `{#snippet hamburger()}`). It has no role or label and can't be reached
  by keyboard. Make it a `<button aria-label=…>`.
- **Reduced motion is missing for:**
  - the ZenNote press spin;
  - the keyboard pulse and approach rings;
  - the DialogFrame slide-in;
  - the ComposerTools opening;
  - the folder opening;
  - the Snow GIF.

  About 40 other components already handle `prefers-reduced-motion`.

  **Done:** each of these now follows the OS setting, keeping fades and dropping movement. The approach rings
  are the exception: they are gameplay.

- **Service worker, audio caching:** the audio `CacheFirst` rule sits below the catch-all `NetworkFirst`, so
  it never matches (`service-worker.ts:87` and `:99`, marked `QUIRK`). Each instrument load therefore makes
  one network round trip per sample before the cache is used. That is slow on weak mobile connections, and
  offline it depends on the network request failing.
  - The runtime cache is already per-version and wiped on activate, so moving the rule up looks safe.
  - It is marked `QUIRK`, so this is the maintainer's decision, not a silent fix.
  - `_headers` also sets no cache policy for `/assets/audio/*`.

  **Done (2026-12-16):** the audio rule now comes before the catch-all, so a sample is fetched once
  per version and then answered from the cache. `_headers` is unchanged.

## Already done well — keep

- **Composer renderer:** culls and pools columns, stops its ticker at rest, caps playback at 48 fps, and
  rebuilds the minimap in idle slices. Its JavaScript was about 4% of playback time on desktop.
- **Playback timing:** look-ahead scheduling on the audio clock through worker-timers. Voice nodes are
  disconnected on `ended`.
- **Lazy-loaded libraries:** TensorFlow / basic-pitch (1.9 MB raw), mediabunny, the mp3 encoder and Pixi load
  only through dynamic imports.
- **No leaks:** none across client-side navigation. Pixi apps release their WebGL contexts.
- **Player on desktop:** a locked 60 fps in every mode, with no layout work per key press.
- **Animations:** most keyframes animate only transform/opacity. The per-press pulse restarts with a
  `{#key}` remount, not a forced reflow.
- **Long lists and assets:** large sheets use `content-visibility`. `/_app/immutable` is cached for a year.
- **Song import:** de-duplicates songs by content.
