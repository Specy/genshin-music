# Usage telemetry: events, screens, errors and timings across the App

Status: AGREED plan, 2026-12-06 (every open question settled). Nothing built. Spans this repository and specy-services.

## Goal

Know how people use the App: which screens they reach, what they open and do there, where they
stop, what fails and what is slow. Build the machinery once, so that a new feature only adds names
to a catalogue, and so that the destination can change (Analytics Engine now, perhaps PostHog later)
without touching the App's code.

## Decisions taken (2026-12-06)

| Question              | Decision                                                                                                                                                                                                             |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| How events are linked | A **visit ID** for everyone, random, made when the page loads and kept only in memory. A **device ID** only for people who opt in, kept on the device, so that return visits can be seen. Still never an Account ID. |
| Where the data goes   | **Analytics Engine for now**, through the Collector. The machinery is built so that a PostHog forwarder can be added at the Collector later.                                                                         |
| How much UI detail    | **Screens + named actions**: every screen, dialog, menu, dropdown, tab and tool opened, and every meaningful action, as typed events from one catalogue. No automatic click capture, no session replay.              |
| Google Analytics      | **Run both, then drop GA** once the new numbers have been checked against it in production.                                                                                                                          |

The first decision changes specy-services' ADR 0012, which today says a Usage Event carries no ID
of a visit or a device, no time and no page. See [Changes to the privacy rules](#changes-to-the-privacy-rules).

## What exists today

- App: `$lib/analytics` (`track()`, a sink interface, consent gate) with 9 events, one sink (Google
  Analytics). Errors are caught in `AppInit.svelte` into `logsStore`, kept in `localStorage`, and
  only shown on `/error`. The music client's `requestId` option is not passed.
- specy-services: the Collector (built, `COLLECTION` off outside local, never run on Cloudflare),
  its Contract `@specy/specy-client/events` (name + detail + value per event), the kit's structured
  Log with request IDs on every server. Cloudflare Traces are not switched on (`traces.enabled` is
  missing from the music service's and the Platform's `wrangler.jsonc`).

## Shape of the system

```
App (browser)                                    specy-services
┌──────────────────────────────────────┐        ┌──────────────────────────────────────┐
│ catalogue (typed names)              │        │ Collector                            │
│   │                                  │        │   checks Contract v2, cleans         │
│ emit() ─▶ enrich: visit, seq, at,    │  POST  │   ├─▶ Counter: Analytics Engine      │
│           screen, context            │ ─────▶ │   ├─▶ Log (error reports)            │
│   ├─▶ CollectorSink (batch, keepalive)│        │   └─▶ Forwarder (later: PostHog)     │
│   ├─▶ GoogleAnalyticsSink (temporary)│        │ daily rollup ─▶ totals kept > 3 mo.  │
│   └─▶ DevSink (console, test buffer) │        │                                      │
│ auto: route changes, surfaces,       │        │ music service / Platform             │
│       web vitals, errors             │ x-req- │   structured Logs + Cloudflare Traces│
│ music client ── requestId ───────────┼──id──▶ │   server-truth counts (no Account)   │
└──────────────────────────────────────┘        └──────────────────────────────────────┘
```

## App side

### One module: `$lib/telemetry`

Replaces `$lib/analytics`. Public surface:

- `emit(name, { detail?, value? })`: typed against the catalogue, never throws, never awaits.
- `span(name)`: returns `end(detail?)`, which emits the elapsed ms as `value`.
- `setConsent(state)`: the existing three states. `granted` adds the device ID (and GA while it
  lasts); `denied` or withdrawn deletes the device ID from the device. The ID is stored with the
  date of agreement; 13 months later it is deleted and the consent question asked again.
- Sinks behind one interface, as `AnalyticsSink` is today:
  - **CollectorSink**: the events client from `@specy/specy-client/events`, sending as few
    requests as it can (see [Batching](#batching)). Silent on failure. Sends for everyone (no
    consent needed for visit-level data under the amended ADR 0012); adds the device ID only with
    consent.
  - **GoogleAnalyticsSink**: today's mapping, consent-gated, kept until GA is dropped. Only the 9
    existing events are mapped; new events don't go to GA.
  - **DevSink**: in development, a grouped console line per event and a `window.__telemetry`
    buffer that Playwright tests can read to assert an event fired.

### Batching

Events wait in memory and go out together, so a busy session costs a handful of requests and
never a burst of them:

- **While the page is visible**, at most one request every 30 s. A new event only starts the
  timer; it never sends on its own.
- **Sent early** only when the batch reaches the Contract's size bound (events or bytes), or when
  the page is hidden (`visibilitychange`) or closing (`pagehide`), which sends whatever is waiting
  with `keepalive` so it survives the tab closing.
- **One request in flight** at a time. What arrives meanwhile waits for the next one.
- **The context is sent once per batch**, not per event, so a batch stays small.
- **On failure**, the batch is dropped, not retried. Telemetry must never queue up or spend a
  person's data. A refusal of `RATE_LIMITED` also doubles the wait before the next send, up to
  5 minutes, for the rest of the visit.
- **Error Reports** go on their own, right away, but are already capped at 5 per visit.
- The bounds: today's Contract allows 20 events and 8 KB per batch. A compact event with the
  context hoisted is about 100 to 150 bytes, so v2 can raise the count to about 50 within the same
  8 KB, and a 30 s window rarely fills it.

Measured against the Collector's 120 requests a minute per address, one visit sends about 2 a
minute at most while active. The limit was checked and is fine as it is (2026-12-06).

### What every event carries automatically

Added by `emit`, never by the caller:

| Field                      | Where it comes from                                                                                                                                                                                                                                                 |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `visit`                    | `crypto.randomUUID()` at page load, in memory. A new one after 30 minutes hidden, so a tab left open overnight is not one visit (decided 2026-12-06).                                                                                                               |
| `seq`                      | Counter within the visit, so order survives batching.                                                                                                                                                                                                               |
| `at`                       | ms since the visit started. No wall-clock time from the browser; the Collector stamps the time it received the batch.                                                                                                                                               |
| `screen`                   | The SvelteKit route id made into an event word, with no parameters: `/[library=library]/song/[id]/[[slug]]` → `library.song`. Never the URL.                                                                                                                        |
| `context` (once per batch) | game, language, layout (portrait / landscape), primary input (touch / mouse / MIDI connected), installed as PWA, signed in (yes/no), plan (free / paid; always `free` until paid tiers exist), build. Read from config and stores, never by branching on a game id. |
| `device`                   | Only with consent.                                                                                                                                                                                                                                                  |

### Screens and surfaces, automatically

- **Screens**: `afterNavigate` emits `screen.view` (detail = screen) and, on leaving, `screen.leave`
  with the ms spent. Hidden time is not counted.
- **Surfaces**: everything that opens over a page already passes through one place,
  `closesOnBack.svelte.ts` (DialogFrame, AsyncPrompt, MenuPanelWrapper, dropdowns, filter panels,
  popovers, Composer tools). Each takes a required `surface` name (an event word, e.g.
  `composer.layer-settings`, `player.song-menu`), and the shared code emits `surface.open` and
  `surface.close` (value = ms open, detail = how it closed: back, button, escape, backdrop,
  replaced). Making the name required means the type checker lists every surface still unnamed
  (about 20 files call it today). It emits for every opening, not only those that get a history
  entry.
- **Tabs** inside pages (library tabs, settings sections) emit `surface.tab` with the tab's name.

### Named actions: the catalogue

One file per domain under `src/lib/telemetry/catalog/`, each event with a one-line comment saying
when it fires. Names are `domain.object.verb`, matching the Collector's word shape
(`^[a-z][a-z0-9]*([._-][a-z0-9]+)*$`, max 48). A test checks every name and detail against that
shape and that no two events share a name.

First pass, to be completed per domain during implementation:

| Domain         | Examples                                                                                                                                                                                                                                                                                                |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| player         | `player.song.opened` (detail = origin: own / library / import), `player.mode.changed` (practice / approaching / sheet), `player.session.ended` (value = seconds played), `player.recording.saved`, `player.section.set`                                                                                 |
| composer       | `composer.song.created` (detail = blank / midi / duplicate), `composer.song.saved`, `composer.layer.added`, `composer.instrument.changed`, `composer.proview.toggled`, `composer.undo` (counted per session, not per press), `composer.export.started` / `.finished` (detail = wav / mp3 / midi / json) |
| midi           | `midi.import.started` / `.finished` / `.abandoned`, `midi.device.connected`                                                                                                                                                                                                                             |
| vsrg           | `vsrg.chart.generated` (value = rating), `vsrg.play.finished` (value = accuracy), `vsrg.composer.saved`                                                                                                                                                                                                 |
| zen            | `zen.session.ended` (value = seconds)                                                                                                                                                                                                                                                                   |
| library        | `library.search` (value = result count, never the text), `library.filter.changed` (detail = filter name), `library.song.viewed`, `library.song.downloaded`, `library.song.reviewed`, `library.publish.started` / `.finished`                                                                            |
| account + sync | `account.sign-in.started` / `.finished` / `.failed` (detail = provider), `sync.enabled`, `sync.conflict.shown`, `sync.move-songs.finished` (value = count), `selection.action` (detail = which of the five)                                                                                             |
| settings       | `theme.changed`, `theme.editor.opened`, `keybind.changed`, `language.changed`, `setting.changed` (detail = setting key, never its value unless it is an enum)                                                                                                                                           |
| app            | `app.started` (detail = cold / warm), `pwa.install.prompted` / `.accepted`, `app.update.applied`, `blog.post.viewed`                                                                                                                                                                                    |
| money          | `upgrade.prompt.shown` (detail = where), `upgrade.started`, `upgrade.finished`, `paid-feature.blocked` (detail = feature)                                                                                                                                                                               |

Volume rules, so the data stays useful and inside the Collector's limits:

- Never one event per note, key press, frame or slider tick. Summarise into a session event when
  the person leaves the thing (`player.session.ended`).
- Text a person typed never goes into an event (searches, song names, profile text). Counts only.
- A detail is a value from a fixed set in code, never free text.

### Errors and logs

- `logsStore` entries (uncaught errors, unhandled rejections, `console.error` outside localhost)
  also go to the Collector as Error Reports through the events client, which already cleans them.
  At most 5 per visit, de-duplicated by name + message.
- The music client gets `requestId: newRequestId`; an `AppError` from a failed call keeps the
  request ID it was sent with, and its report carries it, so the server's Log can be found.
- The report code is shown on `/error` and in the error toast, so a person can quote it.
- Each report carries a **trail**: the screen and the last 10 event names of the visit (names only),
  which shows what led to the failure. This needs a new field in the Contract.
- A report does **not** carry the visit ID. A report carries a request ID, the server's Log maps
  that to an Account for 7 days, so a visit ID in the report would tie the whole visit's events to
  an Account. The trail gives most of the same help without that link (decided 2026-12-06).

### Timings

- Web vitals once per visit: `perf.lcp`, `perf.inp`, `perf.cls` (value = ms or score) from
  `PerformanceObserver` or the small `web-vitals` package.
- App spans through `span()`: `timing.app.ready`, `timing.audio.ready`, `timing.instrument.load`
  (detail = instrument), `timing.song.load`, `timing.midi.import`, `timing.export.render`,
  `timing.sync.round`, `timing.library.page`.

## Collector side (specy-services)

### Contract v2 of `@specy/specy-client/events`

- Batch gains `visit` (UUID v4, same pattern as a request ID), `context` (the fields above, each a
  known word or boolean) and optional `device` (UUID, only sent with consent).
- `EVENTS_PER_BATCH_MAX` goes from 20 to about 50, inside the same 8 KB body (see Batching).
- Each event gains `seq`, `at` and `screen`, and up to two more numbers (`value2`, `value3`) whose
  meaning the catalogue names per event.
- Error Report gains `trail` (bounded list of event words).
- Still strict objects; still no Account ID shape anywhere; still no address query.
- Old v1 batches keep being accepted until no build sends them.

### Analytics Engine mapping

One data point per event. Analytics Engine has 1 index, 20 blobs and 20 doubles per point.

- **index**: `visit`. Cloudflare's docs describe the index as the sampling key, so sampling should
  keep or drop whole visits and paths stay intact. Check this against the docs before building.
- **blobs**: app, name, detail, screen, game, language, layout, input, pwa, signed-in, plan, build,
  device (when sent).
- **doubles**: value, value2, value3, seq, at.

### Keeping data past three months

A daily scheduled job in the Collector runs a fixed set of rollup queries on Analytics Engine
(visits per screen, events per name and build, funnel steps) and saves the totals in D1 or R2.
ADR 0013 already notes that a long trend needs totals saved elsewhere.

### Querying

`collector/queries/*.sql` with a `pnpm query <name> [--since 7d]` script that calls the Analytics
Engine SQL API. Starter set: visits and screens per day, top screen-to-screen transitions, surfaces
opened per screen, funnels within a visit (e.g. `composer.song.created` → `composer.song.saved`),
events and errors per build. Analytics Engine's SQL is limited; if path queries turn out too
awkward there, export a window to DuckDB. Grafana can read the same SQL API if a dashboard is
wanted.

### Later: PostHog

A `Forwarder` interface beside the existing `COUNTER`, with a PostHog implementation that sends the
already-cleaned record (no IP, no script in the App). `visit` becomes PostHog's session and
`device`, when present, its distinct ID; without it, each visit is its own anonymous person.

## Server logs and traces

- Switch on Cloudflare Traces for the music service and the Platform (`observability.traces`,
  with a head sampling rate), never for the Collector.
- The App's request ID on every call (above) joins a browser failure to the server's Log and trace.
- The visit ID is **never** sent to a server, for the same reason as the error report.
- Server-truth counts in the music service, with no Account: songs published, synced writes,
  searches with no result, downloads. Written to Analytics Engine with app = `music-service`.

## Changes to the privacy rules

- **specy-services ADR 0012**: amend, or supersede in part with a new ADR. A Usage Event may carry
  a visit ID kept only in memory, its order and time within the visit, the screen, and a coarse
  context; a device ID only with the person's agreement, deleted when it is withdrawn. Still no
  Account ID, no IP, no cookie, no typed text. The visit ID never reaches a server's Log.
- **specy-services ADR 0013**: the Collector also keeps rollups, and has a forwarder slot.
- **This repository**: a new ADR for `$lib/telemetry`, the catalogue rule and surfaces named
  through `closesOnBack`.
- **`/privacy` page**: say what is collected for everyone, what only with agreement, how long each
  is kept, and that GA is going.
- The consent prompt changes from "Google Analytics" to "remember this device to see return
  visits" (plus GA while it lasts).

## Phases

1. **Contract v2 + Collector** (specy-services): ADR amendments, Contract fields, AE mapping,
   tests, client. Deploy to experiment, run once on Cloudflare for real.
2. **App core**: `$lib/telemetry`, the three sinks, visit and context, consent and device ID,
   request IDs into the music client, the 9 existing events ported (GA keeps its old names).
3. **Automatic capture**: screens, surfaces through `closesOnBack`, tabs, web vitals.
4. **Catalogue rollout** by domain, each with the DevSink test assertions.
5. **Errors and timings**: reports with trail and report code, spans.
6. **Turn on**: `COLLECTION` on in Beta, starter queries, compare with GA for a few weeks, then
   production, then remove GA and its consent wording.
7. **Later**: rollups job if not done in 1, PostHog forwarder if wanted.

## Settled questions (2026-12-06)

- The Collector's rate limit stays as it is.
- A new visit starts after 30 minutes hidden.
- `plan` (free / paid) is in the context from the start, reading `free` until paid tiers exist, so
  every query can split paying from free users the day they ship.
- The device ID lives 13 months from when the person agreed, then it is deleted and the person is
  asked again (the longest the French regulator, CNIL, accepts for an audience-measurement
  identifier; not legal advice).
- An Error Report does not carry the visit ID; the trail stands in for it.
