# Usage telemetry goes through one catalogue and swappable sinks

We want to know how people use the App: which screens they reach, what they open and do there, where they stop, what fails and what is slow (the agreed plan: `docs/superpowers/specs/2026-12-06-usage-telemetry-design.md`). Until now the App had `$lib/analytics`: nine events typed as GA parameters, one Google Analytics sink, and a page view per navigation titled with the address. That is too little to answer those questions, and it tied every call site to GA's shape.

We decided (`2026-12-06`): **every Usage Event is a name from one catalogue, emitted through `$lib/telemetry`, and where it goes is decided in one place by sinks** (`src/lib/telemetry/`, replacing `$lib/analytics`).

**The catalogue.** `src/lib/telemetry/catalog/` has one file per domain (ui, player, composer, midi, vsrg, zen, library, account, settings, app, money). Each exports a readonly list of names, each with a one-line comment saying when it fires and what its detail and numbers hold. A name is `domain.object.verb` in the Collector's word shape (`^[a-z][a-z0-9]*([._-][a-z0-9]+)*$`, at most 48 characters), and no two domains share one; `test/telemetryCatalog.test.ts` checks both. `emit(name, { detail?, value?, value2?, value3? })` is typed against the catalogue, never throws and never waits. A feature adds names to its own domain's file and calls `emit()`; nothing else changes. Volume rules: never one event per note, key press, frame or slider tick (summarise into a session event as the person leaves the thing); a detail is a word from a fixed set in code, never text a person typed.

**Sinks.** `emit()` hands each event to the sinks `src/lib/telemetry/start.ts` adds as the App's shell mounts, behind one interface (`TelemetrySink`):

- **The Collector**, through `createEvents` of `@specy/specy-client/events`, for everyone whenever a Collector address is configured (`PUBLIC_COLLECTOR_ORIGIN`, set like `PUBLIC_MUSIC_SERVICE_ORIGIN`). The client batches (one request per 30 s at most while the page is shown, the rest at once as it hides), numbers the events, holds the visit and the trail, and backs off when refused.
- **Google Analytics**, only for the nine events it had, mapped from their new names back to GA's old names and parameters, so that GA's numbers stay comparable until it is dropped.
- **Development**: a console group per event and `window.__telemetry` for the browser tests.

Moving to another destination (PostHog was named) is a change at the Collector or one new sink, never at the call sites.

**Screens.** Every event carries the screen: the SvelteKit route id made into a word with no part of the address (`/[library=library]/song/[id]/[[slug]]` is `library.song`, every blog post is `blog.post`). `screen.view` fires after a navigation to another path, and `screen.leave` carries the milliseconds the screen was visible; hiding the page ends that stretch, so hidden time is never counted.

**Marks.** Beside the events, the catalogue has a second, short list (`catalog/marks.ts`), which `mark(name, detail?)` takes: a step for the trail an Error Report carries, such as a call that failed, which helps read a failure and is no measure of use. A mark is never counted and never sent by itself; it leaves the page only inside a report, with how long before the report it happened as one of five rough words, never seconds (specy-services decision 0044, note of 12 December 2026). The Collector's client makes four by itself: the page hidden and shown, the browser offline and online. A mark follows the events' rules for its name and its detail, and shares no name with an event.

**Errors** (note of 12 December 2026, specy-services decisions 0067 and 0068). The App's errors go through one error log, `createErrorLog` of `@specy/specy-client/errors`, under a thin Svelte store (`logsStore`, `src/lib/stores/LogsStore.svelte.ts`) that the `/error` page and the toasts read. The log hears the window's uncaught errors and unhandled rejections, and `console.error` outside localhost; the App's own sources call `capture`: an error toast (`shown`, `toast`) and a song sync could not save or a start that stalls (`sync`), each by the i18n key of the words the person was shown (`$i18n/keyOf`), never the text rendered from it, which can name a song, a folder or a file. Each new error is sent as an Error Report once, at most five while the page is loaded, through the Collector's client the sinks start (`errorEvents`, with the request ID a failed call tagged its failure with); an error toast and a song sync could not save are not, as the App has already said so, and a start that stalls is. The log keeps the code, and with each error the steps, state and screen its report had (`snapshot()`), never the request ID, the visit ID or the device ID. It cleans each error as it takes it (no query, nothing shaped like an ID, no email, no quoted text, no person's file name, no extension's address, every path's segments that are not plain words as `:id`, the page as the SvelteKit route's pattern, times to the minute) and keeps the last 30 on the device across reloads (`<APP_NAME>_Recent_Errors`); the logs older builds kept (`<APP_NAME>_Error_Logs`) are moved into it once, cleaned, and their key deleted. The feedback form sends the log's Recent Errors, unseen, with every message that has any, as their own part of the Submission. Each deploy uploads the build's source maps to a private bucket with `specy-maps`, where the owner's Dashboard maps a Ticket's stacks with them; the workflow artifacts stay for `scripts/readStack.js`.

**The usage counts can be turned off** (note of 22 December 2026). The privacy page has a "Send usage counts" switch, on until the person turns it off (`src/lib/telemetry/usageCounts.svelte.ts`). Off, no Usage Event leaves the browser, in any open tab or at any later visit, and those that waited are dropped; Error Reports go on, and an event is then only a step of their trail. It also turns "Remember this device" off, since the device ID only ever goes with the events. Where storage cannot be read, an `off` could not be seen either, so nothing is counted; an `off` that could not be saved holds while the page is open, and the page says so. The Hub's Music Privacy Policy names the switch by its label.

**Privacy boundaries:**

- **The visit ID is held in memory only**, by the Collector's client, and renewed after 30 minutes hidden. It goes to the Collector with Usage Events and nowhere else: never to the music service or the Platform, never in an Error Report (a report carries a request ID, which the server's Log ties to an Account for 7 days; a visit ID beside it would tie the whole visit to that Account).
- **The device ID only with the person's agreement** (`setConsent('granted')`), kept in localStorage with the date of agreement, deleted 13 months later (the answer goes back to `unknown` and the person is asked again), and deleted at once on `denied` or `unknown`.
- **No typed text, no address, no Account ID**: details are fixed words, the screen is the route's word, and signed-in is a yes or no.
- **No per-note events**, nor anything else at the rate of input.
- **Request IDs** (`requestIds.next`, given to every music client) are the only link from the App to a server's Log, one call at a time.

## Considered Options

- **Keep `$lib/analytics` and add a Collector sink to it** - rejected: its events were typed as GA's parameters (`{ page: 'player' }`), so each new event would have been shaped for a sink we are about to remove.
- **Automatic click capture or session replay** - rejected in the plan: noisy, heavy, and it reads what people type.
- **A device ID for everyone** - rejected: a return visit is only seen for people who agree to it.

## Consequences

- The answer is given with a "Remember this device" switch, off until the person turns it on, on `/privacy` alone (`RememberDeviceSwitch.svelte`); nothing pops up to ask.
- GA's `page_view` is now sent on `screen.view`, which fires only when the path changes: a navigation that changes only the query (the Song Library's filters) is no longer a page view. The pages released before the Song Library navigate between paths, so GA's numbers should barely move; compare them across the change before trusting a difference.
- Every new navigation hook still passes shallow navigations by with `onlyShallow()` (ADR-0021).
- Surfaces (named through `closesOnBack`, with how each closed), Error Reports (a code to quote and the failing call's request ID, never the visit ID), web vitals and timings are built on the module's seams (`surface.*`, `perf.*` and `timing.*` in `ui.ts`, `report()`, `span()`).
- `plan` is in every batch's context from the start and reads `free` until paid plans exist; `plan()` in `src/lib/telemetry/config.ts` is the one place to change then.
