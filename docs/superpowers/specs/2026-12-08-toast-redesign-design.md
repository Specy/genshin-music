# Toasts: smaller, readable, and kept on screen while you read them

Status: IMPLEMENTED 2026-12-08 (uncommitted). The six proposals below were confirmed by the user
("ok implement") and built as written, phases 1 to 3 in one change.

Scope: **the toasts only**, the toast half of `src/lib/stores/LoggerStore.svelte.ts` and the toast
markup of `src/lib/components/shell/Logger.svelte`. The status pill (`showPill` / `hidePill`) stays
exactly as it is, by decision.

## What is wrong today

- **The progress bar never moved** (fixed 2026-12-08, uncommitted). The inline style named the
  keyframes `logger-animation`, but Svelte renames a component's keyframes to
  `svelte-<hash>-logger-animation`, so the inline `animation:` pointed at nothing and overrode the
  class's working one. A leftover from the React App, where CSS names were global.
- **The error code cannot be copied**: the whole toast closes on click, so clicking the code (which
  is `user-select: all`) selects it and closes the toast at once. Error toasts also leave after
  4.5 s by default and do not wait while the person reads.
- **Screen readers never hear a toast**: no live region. Each toast is a `role="button"`
  (DecoratedCard's `onclick`), so it is read as one large button.
- **Display times are picked by hand** at about 70 call sites (8000 ms at 47 of them, 12000 at 7,
  and so on), with nothing tying them to the text's length or kind.
- **The kinds are CSS colours** (`LoggerStatus.ERROR = 'var(--red)'`), and there is no neutral kind:
  `logger.log` (the update notes, "edit reloaded") shows a green success tick.
- **Smaller**: hand-inlined SVG icons (against the iconify rule); toasts over 150 characters lose
  their icon; identical toasts stack up without limit; the empty wrapper is a fixed,
  `overflow-y: scroll` box that probably leaves a 5 × 40 px strip catching clicks at the top right.
- **A vacuous test**: `test/libraryOffline.test.ts:353` filters `toast.type === 'error'`, which never
  matches a colour string, so it passes whatever happens.

## Decisions taken (2026-12-08)

| Question              | Decision                                                                                                                                                                                           |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Merge the status pill | **No.** The pill stays as it is; this change touches the toasts only.                                                                                                                              |
| Close mark (×)        | **None.** A toast closes when tapped, or when its time runs out.                                                                                                                                   |
| Buttons               | **On their own row under the text**, aligned to the end. **The App's button** (`AppButton`), not a smaller one of the toast's own.                                                                 |
| Progress line         | **3 px, inside the card's bottom edge**, in the toast's colour on a faint track. A 2 px line drawn on the border itself was tried and was hard to see. It adds no height (it sits in the padding). |
| Frame                 | **Keep DecoratedCard's star frame.**                                                                                                                                                               |
| Error code            | **The small "Error code" line, as now.** No chip, no Copy button, no link to the Error logs page: they made the toast too large.                                                                   |
| Phone portrait        | **Top centre, full width** (less a gutter).                                                                                                                                                        |
| Vertical space        | Phone landscape has very little height: nothing added to a toast may cost a line of its own except the buttons row.                                                                                |

## Also decided (proposed, then confirmed 2026-12-08)

1. **Kinds**: `success`, `info`, `warn`, `error` as plain strings (the field stays `type`, so the
   vacuous test above starts testing something). `info` is new, for neutral news.
2. **Display time from the kind and the length**, so the hand-picked numbers go:
   `clamp(base + 55 ms × characters, min, max)`, with success/info at base 2 s, min 4 s, max 10 s,
   warn/error at base 3 s, min 7 s, max 15 s, and at least 8 s for a toast with buttons. A caller can
   still pass `duration` for a real exception.
3. **Pause**: hovering or focusing anywhere on the stack pauses every toast; a hidden tab pauses them
   too. Tapping the error code line selects the code and stops that toast's timer, without closing it.
4. **Repeats**: a toast with the same type and text as one still showing adds "×2" (×3…) after its
   text and restarts its timer, instead of a second card. No added height.
5. **At most 3 cards at once, 2 when the window is under 500 px tall.** A new one pushes out the
   oldest early, the oldest non-error first. Error toasts are on the Error logs page anyway.
6. **Icons**: `~icons/fa6-solid/circle-check`, `circle-info`, `triangle-exclamation`,
   `circle-xmark`, in a fixed slot sized by ink (`inkScale`, `utility/inkFit.ts`). The icon is kept
   on long toasts too.

## Design

### Store API

```ts
type ToastType = 'success' | 'info' | 'warn' | 'error';
type ToastAction = { text: string; onClick: () => void; main?: boolean };
type ToastOptions = { duration?: number; actions?: ToastAction[] };

logger.success(text, options?)
logger.info(text, options?)
logger.warn(text, options?)
logger.error(text, options?)   // still adds the text to the Error logs page, as now
logger.logAppError(error)      // unchanged
```

`logger.toasts` stays an array of objects with `text`, `type`, `id` and `code` (20 test files read
`logger.toasts[].text`). It gains `count`, `actions`, `duration` and the store's own pause
bookkeeping lives in the store, and it loses `timeout`, `logger.log` and `LoggerStatus`. All three
phases landed together, so no number form of the second argument was kept.

Pressing a button runs its `onClick` and closes the toast. `main: true` marks the one main action.

### The card

- DecoratedCard frame, but **without its `onclick`**: the card holds buttons, and a `role="button"`
  around buttons is invalid. The tap-to-close is a pointer handler on the card that ignores taps on
  a button or on the code line.
- One line: icon slot, text, then "×N" when repeated, then the code line under the text for errors.
- Buttons row: `AppButton`s, coloured by the dialog answers' rule (`AsyncPrompt.svelte`'s
  `answerStyle`): plain ones on a 10 % layer off the card with the text colour that reads on it, the
  main one in the accent with the accent bevel.
- Progress line: absolutely placed along the inside of the bottom edge, 3 px, rounded with the
  card's bottom corners, on an 8 % track. Colour by type: success and info the accent, warn
  `--orange`, error `--red`. Driven by a CSS animation whose duration is set inline and whose
  `animation-play-state` follows the store's pause flag, so the line and the timer stop together. A
  repeat re-keys the line so it starts again full.
- Padding tightened to about `0.4rem 0.6rem 0.55rem 0.5rem`; width fits the text between 15rem and
  22rem.

### The stack

- Desktop and phone landscape: top right, as now. Phone portrait (the portrait shell's
  `(max-width: 920px) and (orientation: portrait)`): top centre, `calc(100vw - 1.6rem)` wide.
- The wrapper is `pointer-events: none` with the cards `auto`, and has no `overflow` (the cap makes
  scrolling unneeded), which removes the click-catching strip.
- Enter: slide down and fade in, as now. Leave: fade and slide up. With
  `prefers-reduced-motion: reduce`, fade only.

### Accessibility

- The stack is a polite live region (`aria-live="polite"`); an error card carries `role="alert"`.
- Toasts never take focus. Their buttons are reachable with Tab where the Logger sits in the layout,
  and focusing one pauses the stack (proposal 3), so a keyboard user has the time to use it.

## Not in this change

- **The pill's single slot**: any `hidePill()` hides whatever pill is up, including another caller's
  (a song load knocking away the signed-out pill, two "Loading instruments" pills). Known, kept for
  a change of its own.
- **Using the buttons**: this change adds the `actions` option and draws it; giving call sites an
  Undo (after a delete) or a Retry (after a failed sync) is later work, call site by call site.

## Phases

1. **Store and card** (`LoggerStore.svelte.ts`, `Logger.svelte`): types, display time, pause,
   repeats, cap, the new card and stack, icons, live region. Old call signatures keep working.
2. **Call sites** (63 files): drop the hand-picked durations, move `logger.log` to `info` (update
   notes, "edit reloaded") or `success` ("cloned song"), remove the number form of the second
   argument and `LoggerStatus`.
3. **Tests**: `test/stores.test.ts` for display time, pause, repeats and the cap; check that
   `libraryOffline.test.ts:353` now tests what it says.

## Checks

`check` and `lint` while iterating (no test suites between UI rounds). At the end: both games' test
suites, one after the other, and screenshots on a desktop, a phone in portrait and a phone in
landscape (640 × 300), with reduced motion on once. No screen reader pass is possible here.
