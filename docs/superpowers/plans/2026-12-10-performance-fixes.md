# Performance fixes from the December 2026 profile

**Date:** 2026-12-10 **Status:** done. Results are in `docs/research/performance-profile.md`, one **After**
line per finding.

## Context

`docs/research/performance-profile.md` (branch `claude/loving-johnson-rrr7m0`, commit `6692e78`) ranked the
app's performance problems. The user's decisions:

- **Implement:**
  - 1: VSRG player idle rendering
  - 2: duplicate instrument loads
  - 4: theme images
  - 6: approach-mode cost
  - 7: blur ignoring the theme
  - reduced motion: OS setting only
  - startup bundle, limited to **FileService**, **fonts** and **small-chunk bundling**
- **Backlog:** 3 (`trimSilentTail`)
- **Earlier answers:**
  - re-encode the full-size backgrounds to WebP and remap old URLs;
  - keep the Snow GIF animated, with a still for previews and for reduced motion;
  - reduced motion follows only the OS setting.

**Process:**

1. This plan is reviewed by a subagent.
2. It is implemented in parallel workstreams.
3. A second subagent reviews the merged result.

**Repo rules every workstream follows:**

- `docs/STYLE_GUIDE.md`:
  - no `any` and no new `@ts-ignore`;
  - `$derived` over `$effect`; `{@attach}`;
  - comments say why, without other files' line numbers and without repo-wide quantifiers;
  - never delete a `QUIRK:`.
- Svelte 5 runes.
- Tests use `vite-plus/test`, run with `PUBLIC_GAME=genshin npx vp test run <files>`, and also under
  `PUBLIC_GAME=sky`.
- No model names in commits or code.

## Changes from the plan review (these override the workstream text below)

**W1:**

- **Frame-rate gate.** A 1 ms tolerance alone breaks the cap: at 120 Hz with `maxFps` 60 it fires at about
  80 fps, because `delta % interval` carries the remainder. Use the rAF timestamp. On a fire with
  `delta < interval`, reset `nextTick = now` and carry no remainder. Add tests with fake rAF:
  - 8.33 ms frames at `maxFps` 60 → about 60 fps;
  - 16.67 ms frames at `maxFps` 60 → every frame.
- **Pools and the no-cache path.** The no-cache branch of `draw()` and `replaceUnrestoredRenderer` must
  call `dropPools()` instead of `removeChildren` + destroy. Otherwise they destroy the layer containers.
- **Layer order:** lines, trails, end caps, start caps, taps. A later hold's start cap then still draws over
  an earlier hold's end cap in the same lane. Drop the claim that objects never overlap.
- Fix the moved `SpriteSlots` comment ("same order as the pre-pool code").
- Note in the loop that rAF stops in a hidden tab. The VSRG player pauses on hide anyway.
- **Countdown.** `VsrgPlayerCanvas` stores the countdown number itself as `$state`, written from the
  callback. Writing an identical value triggers nothing, so no extra range logic is needed.

**W2:** key the loads in flight by context:
`WeakMap<BaseAudioContext, Map<identityKey, Promise>>`.

- Engines on the same context share, which is every case the profile measured.
- A rebuilt or offline context is a new key, so an export never inherits a live decode's failure.
- `clearPool` and the epoch need no in-flight handling.
- W2 also owns `music/listen/appAudio.ts`: reword its comment about duplicate decodes.

**W3:** no overlay, and no change to the global `.click-event` / `.note-to-click*` rules. `BaseNote`,
`ZenNote` and the composer keys share them. Instead:

- drop `border-color 100ms` from `transitionStyle` when the key has no border (`game.features.hasNoteFrame`
  keys draw no CSS border);
- remove `background-color, border-color` from `will-change` on `.note` / `.note-sky`. This is a hint
  only, safe for every user.
- Store (a) and tick (b) are as planned. Add tests that unchanged rows keep their identity and that circle
  ids are unique.
- I measure after merging. A PlayerNote-scoped overlay is a later step only if the numbers still need it.

**W4:**

- Home card art is left unchanged. A 640 px thumbnail would look soft there.
- The URL regex must accept `-` and `_` in hashes, and also the legacy `/_next/static/media/<Stem>.<hash>.<ext>`
  form.
- New files in `src/lib/core/` follow that folder's own style (4-space indent, no semicolons). That folder
  is excluded from `vp fmt` and lint.

**W5:**

- **Logger test.** The blur test checks per element, not per rule: Logger's `.pill-visible` runs the
  animation, while `.pill` declares the filter.
- **Smooth scroll.** Apply reduced motion where the setting is passed in (`ComposerCanvas.svelte`), not
  inside `ComposerRenderer.ts`.
- The `fadeIn` override also reaches Tooltip, HelpTooltip, VsrgTrackSettings and PlayerFramePopover.
  That is intended; check them.
- Write W5's new `App.css` blocks after the 800px `.note-animation` block, clear of W3's `.approach-*` and
  `.note` lines.

**W6:**

- Lazy imports in `FileService` take only the `ImportMatcher` → sync chain off startup. `@tonejs/midi`
  stays, because `RecordedSong` imports it statically.
- **Small chunks.**
  - Use only per-group `minSize` / `groups`, under the client environment. A top-level `minSize` would
    also hit Kit's `sveltekit-manifest` group, and `experimentalInlineCommonChunks` conflicts with Kit's
    `preserveEntrySignatures: 'strict'`.
  - Verify the manifest chunk is still emitted, and ship only if the chunk count and the bytes improve.
- **Font preload:** match on `filename`.

**All:**

- Svelte components use `MediaQuery` from `svelte/reactivity`, as the style guide says.
  `NavigationProgress` and `SongSheet` already do; check how tests stub `matchMedia` for them.
- The Svelte MCP server is not connected this session, so agents follow `docs/STYLE_GUIDE.md` by hand.

## Execution

**Step 0 (me, on the branch, one commit).** It lands before any workstream starts, so every worktree
contains it:

- `src/lib/utils/reducedMotion.ts`: `prefersReducedMotion(): boolean` returns
  `globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false`, plus
  `REDUCED_MOTION_QUERY`. Svelte components that must react to changes use `new MediaQuery(...)` from
  `svelte/reactivity`, as the style guide says.
- `docs/performance-backlog.md`: item 3, in the format of `docs/worker-requests-backlog.md`.
- `docs/research/performance-profile.md`:
  - link finding #3 to the backlog;
  - fix finding #9's zod bullet: the zod at startup comes through `@specy/specy-client`, not `schema.ts`.
- A copy of this plan at `docs/superpowers/plans/2026-12-10-performance-fixes.md`, with
  `**Status:** in progress`.

**Workstreams W1–W6.** Each runs as an agent in its own git worktree.

- The agent runs `pnpm install --offline --frozen-lockfile` first; the store already has every package.
- Each workstream owns a disjoint set of files, listed below, and touches nothing else.
- It runs its own tests under both games, plus `pnpm run check`.
- It formats only the files it changed (`npx vp fmt <files>`).
- It commits on its worktree branch. I merge the branches in order W5, W4, W1, W2, W3, W6, then run the
  full suite.

**Final:** a review subagent reads the merged diff. I fix what it confirms, run verification, and push.

---

## W1 — VSRG player renders continuously (item 1)

**Files:**

- `src/lib/components/pages/VsrgPlayer/VsrgPlayerRenderer.ts`
- `VsrgPlayerCanvas.svelte`
- `src/lib/core/ThrottledEventLoop.ts`
- new `src/lib/components/pixiSpriteSlots.ts`
- `src/lib/components/pages/VsrgComposer/VsrgComposerRenderer.ts` (only to import `SpriteSlots` from the
  new module)
- `test/throttledEventLoop.test.ts`
- new `test/vsrgPlayerRenderer.test.ts`

**Changes:**

- **Render on demand.**
  - Add `autoStart: false` to `app.init` in `createApplication`, and `this.app.render()` as the last step
    of `draw()`.
  - `drawField` is only reached through `generateCache`, which then calls `draw()`, so field changes and
    context-loss recovery (`calculateSizes` → `generateCache` → `draw`) still reach a render.
  - Keep the existing guards (`contextLost`, `replacingLostRenderer`).
- **Clock only while playing.**
  - `init()` starts `throttledEventLoop` only `if (this.state.isPlaying)`.
  - `update()` starts or stops it when `isPlaying` changes, as `VsrgComposerRenderer.update()` does.
  - `handleTick` already returns early while paused.
  - The `handleKeyboard` QUIRK, where presses show on the next tick, is unchanged.
- **Pooled sprites.**
  - Move `SpriteSlots` verbatim, with its doc comment, from `VsrgComposerRenderer.ts` into
    `src/lib/components/pixiSpriteSlots.ts` and export it. The composer imports it from there.
  - `VsrgPlayerRenderer` gets five pools, each in its own child container of `hitObjectsContainer`, added
    in draw order: lines (they had `zIndex -1`), trails, start caps, end caps, taps.
  - `onCreate` sets only what never varies: the anchors, and the start cap's 45° angle.
  - Every paint writes x, y, width, height and texture.
  - `drawHitObjects` calls `begin()` on each pool, paints, then calls `end()`. Nothing is destroyed per
    frame.
  - Pools are destroyed in `destroy()` and when `generateCache` replaces the cache. Mirror the composer's
    `dropPools`. The old cache is destroyed 500 ms later (a QUIRK), and no pooled sprite may outlive it
    while still pointing at its textures.
  - Layering by kind matches today's per-object order on screen: objects in one column never overlap, and
    the lines were already sorted below.
- **Chord lines in O(n).** Build `Map<timestamp, {min, max}>` once per paint over the objects whose status
  is neither Hit nor Missed. Then `min = Math.min(own index, entry.min)` and likewise for max. This is
  identical to today's inner loop.
- **`ThrottledEventLoop`.**
  - Schedule with `requestAnimationFrame` and cancel with `cancelAnimationFrame`, instead of
    `setTimeout(tick, 8)`. Name the field honestly; today it is called `raf` but holds a timeout.
  - Keep the `maxFps` gate with a 1 ms tolerance (`deltaTime >= maxFpsInterval - 1`), so `maxFps` 60 on a
    60 Hz display does not drop every other frame.
  - Update the header, which says "byte-verbatim port", to state the change and why.
- **`VsrgPlayerCanvas.svelte`.** `onTimestampChange` writes the `timestamp` `$state` only while
  `t + scrollSpeed < 0` (the countdown), plus once when leaving that range. This keeps the countdown
  `$derived` identical.

**Tests:**

- `vsrgPlayerRenderer.test.ts`, modelled on the "paints from pools and renders on demand" block of
  `test/vsrgComposerRenderer.test.ts`:
  - `initOptions.autoStart === false`;
  - exactly one `render()` per `draw()`, and none while idle;
  - the loop starts and stops with `isPlaying`;
  - sprites are reused across two paints (same instances, no `destroy`);
  - the chord-line width comes out the same.
- `throttledEventLoop.test.ts`: fake `requestAnimationFrame`. Keep the existing assertions about the fps
  gate, start and stop.

## W2 — duplicate instrument loads (item 2)

**Files:** `src/lib/audio/Instrument.svelte.ts`, `test/audioContextRebuild.test.ts`.

**Cause:** `load` writes `INSTRUMENT_BUFFER_POOL` only after its await. N engines of one `identityKey`
loading together (composer tracks, player tracks, `AudioPlayer`, `OfflineSongRenderer`) each fetch,
decode, crossfade and trim their own copy.

**Changes:**

- **In-flight map.** Add
  `const INSTRUMENT_LOADS_IN_FLIGHT = new Map<string, Promise<{ buffers: AudioBuffer[]; loadedCorrectly: boolean }>>()`,
  with a comment on why: concurrent misses would each decode.
- **Pure processing functions.**
  - Turn `renderLoopCrossfades` and `trimSilentTails` into module functions of
    `(buffers, instrumentData, sustainConfig, context)`. Both depend only on the instrument's data, which
    `identityKey` fixes.
  - `sustainConfig` stays the instance getter's logic; a static helper computes it from
    `instrumentData`.
- **The shared load** (`decodeInstrument(identityKey, notes, instrumentData, context, epoch)`):
  1. Fetch and decode every note with today's `emptyBuffer` fallback, then crossfade, then trim.
  2. If `loadedCorrectly`, and (offline, or `epoch === CONTEXT_EPOCH`), and no `clearPool()` happened
     since it started, pool the result.
  3. In `finally`, delete its own map entry, but only if the entry is still its own promise.
  - Crossfade is not idempotent, so only the processed result is shared, never the raw decode.
- **`load`.**
  - On a pool miss, take `INSTRUMENT_LOADS_IN_FLIGHT.get(key)` or start the shared load.
  - Await it, then apply this engine's existing guard, unchanged: `isDeleted`, `generation`, live epoch.
  - If the guard passes, adopt the shared array. Never mutate the shared array; the existing code already
    only reassigns `this.buffers`.
  - A disposed starter no longer throws away a decode that joiners are waiting on.
  - The pool-hit path is unchanged.
  - Order is preserved: the engine still registers in `LIVE_INSTRUMENTS` before the await.
  - `load` stays an overridable instance field; the tests override it.
- **`clearPool()`** also clears the in-flight map, and bumps a module "pool generation" that the shared
  load checks before pooling. A rebuilt context then never adopts or pools an old-context decode.
- `appAudio`'s pre-decode workaround stays: it is now redundant, but its tests count decodes. Add a
  one-line comment there noting that `Instrument.load` now shares concurrent loads.

**Tests** (real `load` with the file's fake context; add a counter to `decodeAudioData`):

- two engines of one identity decode once, end with the same `buffers` array, and the pool holds it;
- a starter disposed mid-load still feeds a joiner;
- `clearPool()` during a load: a later load decodes again, and the stale result is not pooled;
- a failed note: nothing is pooled, and both engines get the fallback.

All existing tests in the file still pass, including "pending across beginContextEpoch resolves false".

## W3 — approach / practice mode cost (item 6)

**Files:**

- `src/lib/stores/PlayerControlsStore.svelte.ts`
- `src/lib/components/pages/Player/PlayerKeyboard.svelte`
- `PlayerNote.svelte`
- `src/lib/css/App.css`: only the `.note`, `.note-sky`, `.click-event*`, `.note-to-click*` and
  `.approach-wrong` / `.approach-correct` rules. Not `.note-animation` or `.side-menu`; those are W5's.
- tests: `test/playerControlsStore.test.ts`, plus a new test where needed.

**Public API of the store unchanged.** These keep their names and types: `cursor`, `currentChunkIndex`,
`currentGlobalChunkIndex`, `currentPageIndex`, `currentPage`, `currentChunk`, `frames`, `sectionFrames`,
`currentFrameBoundary` and `pagesState.pages`. W3 does not edit the consumers (`PlayerSheetCard`,
`PlayerSheetFrame`, `PlayerSlider`), so it does not conflict with W5.

**a) Store.**

- `pagesState` becomes `$state.raw`. `setPagesState` assigns a new object, since raw state must be
  replaced, not mutated. The deep clone in `setPages` stays.
- A private `layout = $derived.by(...)` computed from `pagesState.pages` alone: the `flat` list and
  `pageStarts`. `frames` returns `layout.flat`, a stable array identity per pages.
- `lastInRun = $derived(...)` of `layout` and `state.runEnd` alone.
- `globalIndex = $derived(...)`: `chunkIndexAt(layout.flat, sounded >= 0 ? sounded : current)`, clamped
  by `lastInRun`. This is the same rule as today.
- `currentGlobalChunkIndex`, `currentPageIndex` and `currentChunkIndex` each read their own number
  `$derived`. Page and chunk come from `pageStarts` by binary search, so a frame's
  `selected={index === currentGlobalChunkIndex}` re-runs only when the number changes.
- `cursor` stays as a `$derived` object built from those numbers, for compatibility.
- `sectionFrames` and `currentFrameBoundary` use `layout.flat` instead of `pages.flat()`.
- Existing tests pin the semantics: `runEnd` clamp, gap reach-forward, `sounded`, monotonic advance. Add
  one test that `frames` keeps its identity across `current` changes.

**b) `PlayerKeyboard.svelte` `tick` (every 50 ms).**

- **Queue clock.** Replace `notes.forEach(n => n.time -= tickTime)` over the whole queue with a run clock:
  `approachElapsed += tickTime`.
  - A queued note enters the grid when `note.time - approachElapsed < approachRate`, and the new circle
    gets `time: approachRate` as today.
  - Pause semantics stay the same: the clock only advances in `tick`.
  - Reset `approachElapsed` wherever `approachingNotesList` is (re)built or cleared.
  - Only the head of the queue is read.
- **Rows.**
  - `approachingNotes` becomes `$state.raw`.
  - Track which rows changed this tick and replace only those (`next[i] = row.slice()`). Unchanged rows
    keep their identity, so their `PlayerNote` `{#each}` does nothing.
  - The circles in a row still mutate their `time` in place every tick. Their CSS animation drives the
    visuals.
- **Circle ids** come from a module counter (`nextCircleId++`) instead of `Math.random() * 10000`, which
  could collide inside a keyed `{#each}`.
- **Hoisted colours.**
  - `const accentIsDefault = $derived(theme.isDefault('accent'))` is passed to `PlayerNote` through the
    `data` object the keyboard already builds.
  - The approach-circle colour (`theme.get('accent').rotate(180).hex()`) becomes one `$derived`, passed
    the same way.
  - `PlayerNote` reads both instead of calling `theme.isDefault` four times per key.

**c) `PlayerNote.svelte` and its CSS.**

- Draw the pressed / to-click colour on a child overlay (`.note-fill`) and transition its `opacity`.
  Animate only `opacity` and `transform`; the colours change instantly underneath.
- Keep each delay's timing, ease vs linear, as today.
- Drop `background-color` and `border-color` from `will-change` on `.note` / `.note-sky`; keep
  `transform`.
- The look must stay the same for an opaque colour. The border-colour change also moves to the overlay
  (an inset border on `.note-fill`) or switches instantly, whichever keeps the Genshin frame
  (`GenshinNoteBorder`) looking the same.
- Verify with before and after screenshots of the Player in play, practice and approach, on Genshin and
  Sky.
- Tests in `test/playerModeTransitions.test.ts` that assert `.note-to-click-main` / `-other` classes must
  still pass. Keep those classes on the same element.

## W4 — theme images (item 4)

**Files:**

- `src/lib/assets/images/themes/*` (new WebP files; the old jpg/png deleted)
- `src/lib/core/theme/defaultThemes.ts`
- new `src/lib/core/theme/themeImages.ts`
- new `src/lib/core/theme/themePreviews.ts`
- `src/lib/components/pages/theme/ThemePreview.svelte`
- `src/lib/components/theme/AppBackground.svelte`
- `ReadingBackground.svelte`
- `ThemeVars.svelte`: only the `keptImage(...)` argument
- `src/lib/core/theme/ThemeProvider.svelte.ts`: only `sanitize`
- `src/lib/core/Services/ThemeService.ts`: only `getTheme`
- `HomePlayerCardArt.svelte` / `HomeComposerCardArt.svelte`: only the image argument
- tests

**Assets** (Pillow 13 is available; ffmpeg has no libwebp):

| Asset                   | Encoding                     | Size             |
| ----------------------- | ---------------------------- | ---------------- |
| `Liyue_Theme.webp`      | 1920 wide, q80               | ~193 kB, was 804 |
| `Rainy_Theme.webp`      | q80                          | ~14 kB, was 336  |
| `Desert_Theme.webp`     | q80                          | ~40 kB, was 256  |
| `Legacy_Bg_Theme.webp`  | q80                          | ~15 kB, was 252  |
| `Snow_Theme_Still.webp` | GIF frame 0                  | ~7 kB            |
| `previews/<Stem>.webp`  | 640×360 cover, q72, all five | ~45 kB total     |

- Delete the replaced jpg/png files. `Snow_Theme.gif` stays.
- Record the encoder settings in a comment in `defaultThemes.ts`.
- Check visually that each re-encode looks the same at full size (screenshot, compared side by side).

**Modules:**

- **`themeImages.ts`** (imported at startup through the theme code, so keep it small and free of previews):
  - `currentThemeImage(url: string): string` maps a stale default-background URL to today's import.
    - It matches only paths containing `/_app/immutable/assets/` or `/src/lib/assets/images/themes/`
      (the dev form), whose file name is `<Stem>[.<hash>].(jpg|png)` with `Stem` one of `Liyue_Theme`,
      `Rainy_Theme`, `Desert_Theme`, `Legacy_Bg_Theme`.
    - Any other string, including user URLs and `data:` URLs, is returned unchanged.
    - Why: themes copied from a default theme store the hashed URL, and that file disappears with this
      change.
  - `motionSafeThemeImage(url, reduced: boolean)` returns the Snow still when `reduced` and `url` is the
    Snow GIF's URL (today's import, or a stale `Snow_Theme.<hash>.gif`). Otherwise it returns `url`.
- **`themePreviews.ts`** (only the theme page and Home card art import it): `themePreviewImage(url)`
  returns the thumbnail for a default background, current or stale; the Snow GIF gets its own thumbnail.
  Otherwise it returns `url`.
- **Inlining.** Import the small images with `?no-inline` if this Vite supports it, else `?url`. Confirm in
  the build output that no thumbnail is inlined as a `data:` URL into a startup chunk.

**Wiring:**

- `sanitize` maps `other.backgroundImageMain` / `backgroundImageComposer` through `currentThemeImage`.
  That covers imports and `getThemes`. `ThemeService.getTheme` does the same on the theme it returns.
- `AppBackground` / `ReadingBackground` use
  `motionSafeThemeImage(url, reducedMotion.matches)`, with
  `reducedMotion = createMediaQuery(REDUCED_MOTION_QUERY)`.
- `ThemeVars` passes `motionSafeThemeImage(url, prefersReducedMotion())` to `keptImage`, so the
  first-paint copy uses the still on a reduced-motion device.
- `ThemePreview`: replace the `background-image` div with
  `{#if image}<img class="theme-preview-bg" src={themePreviewImage(image)} alt="" loading="lazy" decoding="async">{/if}`
  styled with `object-fit: cover` and the same box.
- Home card art uses `themePreviewImage` for its background.

**Tests:**

- `themeImages.test.ts`:
  - stale hashed URLs with a `/genshinMusic` base and without one, and the dev form, map to the current
    import;
  - user URLs, empty strings and `data:` URLs are left unchanged;
  - the Snow still is used when `reduced`;
  - `themePreviewImage` maps both current and stale URLs.
- A `ThemePreview` mount test renders a lazy `<img>` with the thumbnail, and no `<img>` for a theme without
  an image.

## W5 — blur gating (item 7) and reduced motion

**Files:**

- `src/lib/css/Utility.scss`
- `src/lib/css/App.css`: only `.side-menu*` and the `.note-animation*` / reduced-motion blocks
- `DialogFrame.svelte`, `ComposerTools.svelte`, `InstrumentSettingsPopup.svelte`, `Logger.svelte`,
  `MidiParser.svelte`, `VsrgGenerateDialog.svelte`, `Home.svelte`
- `PlayerSheetCard.svelte`: only CSS and its Web Animations calls
- `SongFolder.svelte`, `ZenNote.svelte`, `SettingsRow.svelte`, `fieldsInSight.ts`, `PlaceStatus.svelte`
- `ComposerRenderer.ts`: only where `smoothScroll` is read
- tests

**Blur (item 7).**

- **Keyframes.** In `Utility.scss`, `@keyframes delayBackdrop` keeps `0% { backdrop-filter: none }` and
  `80% { backdrop-filter: blur(0) }` and drops the 100% step. Every use drops `forwards` from its
  `delayBackdrop` entry only; other animations in the same shorthand keep theirs. The animation then ends
  on the element's own `backdrop-filter`, which is the gated one. Comment why.
- **Elements that already declare a floating blur** now get it: `DialogFrame` (`--floating-primary-blur`),
  `InstrumentSettingsPopup` (`--floating-menu-background-blur`), the `Logger` pill
  (`--floating-glass-blur`). Leave their declarations as they are.
- **Elements with no own declaration** add, in the same rule that runs the animation,
  `-webkit-backdrop-filter`/`backdrop-filter: var(--glass-filter, blur(Npx))`. N is their current
  `--backdrop-amount`:

| Element                            | N                   |
| ---------------------------------- | ------------------- |
| `ComposerTools`                    | 3px; 2px for `-pro` |
| `MidiParser`                       | 4px                 |
| `VsrgGenerateDialog`               | 4px                 |
| `Home` `.home-visible`             | 4px                 |
| expanded `PlayerSheetCard` surface | 4px                 |

Remove the now-unused `--backdrop-amount` declarations.

- **`.side-menu-open`** in `App.css`: `blur(4px)` → `var(--glass-filter, blur(4px))`, for both prefixes.
  Keep the closed `blur(0px)` so the transition still interpolates.

**Reduced motion** (OS only). The app's convention: keep fades, drop movement. Gameplay motion stays:
approach circles, VSRG scrolling, the composer playhead.

- **`Utility.scss`.** Inside `@media (prefers-reduced-motion: reduce)`, redefine `@keyframes fadeIn` as
  opacity only. Both definitions are global, and the one that is conditional and later wins when it
  applies. This covers `MidiParser` and `InstrumentSettingsPopup`. Check the other keyframes in that file
  and do the same where they move things.
- **Component CSS blocks:**
  - `DialogFrame`: `prompt-show` becomes a fade, `transition: 0.3s all` becomes an opacity transition.
  - `ComposerTools`: no scale and no `bottom` slide, fade only.
  - `SongFolder`: `folder-open` becomes a fade, and the chevron rotation is instant.
  - `Home`: `home-appear` without scale.
  - `VsrgGenerateDialog`: `generate-appear` as a fade.
  - `Logger`: `pill-spin` stops, extending its existing reduced-motion block.
  - `App.css`: `.note-animation` / `.note-animation-sky`, on desktop and in the mobile redefinition,
    gets `animation: none; display: none`. `.side-menu` in reduced motion also drops its transform; it
    already does.
- **JS:**
  - `ZenNote.svelte`: skip the `rotateY` Web Animation when `prefersReducedMotion()`, and hide the pulse.
  - `PlayerSheetCard.svelte`: give its `element.animate(...)` calls `duration: 0` under reduced motion,
    the same pattern as `pageOpening.ts`.
  - `SettingsRow.svelte`: `transition:slide={{ duration: prefersReducedMotion() ? 0 : 150 }}`.
  - `fieldsInSight.ts`, `PlaceStatus.svelte`:
    `behavior: prefersReducedMotion() ? 'auto' : 'smooth'`.
  - `ComposerRenderer.ts`: the effective smooth scroll is `smoothScroll && !prefersReducedMotion()` at the
    places that read the setting.
- **Snow GIF:** W4 owns it.

**Tests:**

- A CSS-as-text test using the helpers style of `test/composerCanvasCss.test.ts`:
  - `delayBackdrop` has no 100% `backdrop-filter`;
  - every component rule that names `delayBackdrop` declares a `backdrop-filter` containing
    `--glass-filter` or `--floating-`;
  - `delayBackdrop` is never paired with `forwards`;
  - `Utility.scss` has the reduced-motion `fadeIn`;
  - `.note-animation` has a reduced-motion block.
- Mocked-`matchMedia` tests, following `test/pageOpening.test.ts`:
  - `prefersReducedMotion`;
  - the `ZenNote` spin is skipped, if it is mountable, otherwise the helper it calls.

## W6 — startup bundle: FileService, fonts, small chunks

**Files:**

- `src/lib/core/Services/FileService.ts`
- `src/hooks.server.ts`
- `src/lib/assets/font/` (deletions only)
- `vite.config.ts`
- tests

**Baseline first.**

- Build: `pnpm run build:genshin --music=none`. The script needs `PUBLIC_SW_VERSION`, which
  `scripts/buildApp.js` sets.
- Record the gzip bytes of the JS that `build/genshinMusic/backup.html` links (modulepreload plus
  scripts), and the number of chunks under 2 kB.
- Repeat after each step, and keep a step only if it improves the numbers.

**FileService.**

- Move to dynamic `import()` inside the methods that use them:
  - `midiConstructor` and `ownMidiImport`, in `importFiles`'s MIDI branch;
  - `ImportMatcher`, in `importUnknownFile`. It pulls the sync code and `@specy/specy-client`'s zod.
    `type DeviceItems` stays a type import.
- `audioBufferEncoders` is already lazy inside; leave it.
- Check with the visualizer, or by grepping the built startup chunks, that `@tonejs/midi` and the
  `importMatcher` → sync chain left the startup chunks. If zod is still pulled in by other startup
  importers (telemetry, `PlaceChoice`), say so; those are out of scope.
- Keep behaviour and error handling the same. A failed dynamic import surfaces through the existing
  `catch`/logger paths.
- Existing FileService and import tests must pass. Add one test that `importFiles` with a `.mid` still
  works through the lazy path.

**Fonts.**

- In `hooks.server.ts`, `resolve(event, { ..., preload: ({ type, path }) => ... })`:
  - return `true` for `js` and `css`, the default;
  - for `font`, only when the path matches `/(Vollkorn|SourceSans3)-latin\.[^/]*\.woff2$/`.
  - Comment why: these two latin subsets paint the first screen.
- Prerendered pages go through `handle` too. Verify that `build/.../backup.html` contains
  `<link rel="preload" as="font" type="font/woff2" crossorigin …Vollkorn-latin…>`.
- Delete `Merriweather-*.ttf` and `RobotoSerif-*.ttf` from `src/lib/assets/font/` after `rg` confirms no
  reference outside `docs/`.

**Small chunks.**

- In `vite.config.ts`, `build.rolldownOptions.output.codeSplitting` with a `minSize`, plus an `icons`
  group for `~icons/` modules. Merge with SvelteKit's own `codeSplitting` (Kit sets
  `groups: [{ name: 'sveltekit-manifest', … }]` in the client build). Read
  `node_modules/@sveltejs/kit/src/exports/vite/build/index.js` to see how a user config combines with
  Kit's, and make sure Kit's group is kept.
- Apply it to the client build only, not SSR or the service worker.
- Target: noticeably fewer chunks under 2 kB and no more startup bytes.
- If merging with Kit's settings is not possible without breaking its manifest group, do not ship this
  step; report why with the numbers.

**Tests:**

- Run the FileService tests.
- Build both games (`build:genshin`, `build:sky`, `--music=none`) and record before/after numbers in the
  commit message.

---

## Verification (after merging)

- `pnpm run test`, `pnpm run check`, `pnpm run check:sky`, `pnpm run lint`, `pnpm run format:check`.
- `pnpm run build:genshin --music=none`, a wrangler preview, and the scratchpad Playwright scripts:
  - **/vsrg-player idle:** CPU busy % drops from 96.5% to near idle. A played song still scrolls, scores
    and paints.
  - **/theme:** transferred image bytes drop from 3.66 MB to under 100 kB, and preview cards render. A
    stored theme carrying an old hashed Liyue URL still shows its background.
  - **Composer** with the test song: audio requests drop from 66 to about 24, and `ArrayBuffer` memory
    from ~83 to ~28 MB.
  - **Player approach mode, phone profile:** busy % (80% before), frames over 33 ms (17 before), and
    key-to-paint (72 ms before) all improve. Screenshots of the keys look the same.
  - **Blur:** the computed `backdrop-filter` under a non-default theme is `none` for ComposerTools, an
    opened dialog over an opaque surface, and the side menu. The default theme keeps its blur.
  - **Reduced motion emulated:** Zen key presses don't spin, dialogs fade without sliding, and Snow shows
    the still.
  - **Startup:** `backup.html` JS bytes and the small-chunk count are down, and fonts are preloaded.
- Update `docs/research/performance-profile.md` with an "After" note per item, set the plan doc status to
  done, commit, and push to `claude/loving-johnson-rrr7m0`.
