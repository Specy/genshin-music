# Error Reports that can be debugged: device and state, readable stacks, a timed trail

Status: AGREED, 2026-12-12: the owner took the four recommendations (see
[Settled questions](#settled-questions-2026-12-12)). Spans this repository and specy-services.

Built 2026-12-12. In specy-services: the Collector, the Contract and the client, deployed to Beta
and published as `@specy/specy-client` 0.2.0-beta.13. Here: the source maps, their artifacts and
`scripts/readStack.js`; the pin of that client, which brings the state, the timed trail and the
client's own marks; and the App's two marks (`call.failed`, `sync.start.slow`), with ADR-0022's
paragraph on marks; and the `/privacy` page's "Error reports" section, which says what a report
now carries. All of it is live on Beta. Still to do: production, where the Collector keeps
nothing yet. The deploy workflows' new steps come after the deploy and cannot fail it; they ran
on Beta, and production's step that attaches the maps to a release has not run yet.

## Goal

Read an Error Report and know where it happened, on what, and what led to it, without asking the
person. The Composer that would not open a song (`docs/bugs-backlog.md`) showed what is missing: a
report could not have said whether the phone was Android or an iPhone, whether the App ran installed,
or that the page had just been shown again; and its stack would have named minified code.

Three ideas are taken from how Sentry's tracker works in the page, each cut down to what this
system needs. Not taken: grouping reports by a fingerprint, sending later what could not be sent,
and a list of noise to leave out. Each is worth having and is left for a second round.

## What a report holds today

Sent by the events client of `@specy/specy-client` (`report()`), at most 5 while the page stays
loaded and each error once (`src/lib/telemetry/errorReports.ts`). The Collector cleans it and writes
one Log line, `error report`, and one count (specy-services `collector/src/features/reports`).

| Field                      | What it is                                                           |
| -------------------------- | -------------------------------------------------------------------- |
| `code`                     | The short code the person can quote                                  |
| `requestId`                | The failed call's, which the server's Log has; a fresh one otherwise |
| `build`                    | Version and build stamp, `5.0.0+2026-12-12_0-55`                     |
| `name`, `message`, `stack` | As the browser gave them, the stack up to 6,000 characters           |
| `page`, `screen`           | The address without its query, and the screen's word                 |
| `trail`                    | The names of the visit's last 10 Usage Events, with no times         |

It holds nothing of the browser, the system or the state of the page. The context every batch of
Usage Events carries (`src/lib/telemetry/context.ts`) is not in a report. The stack is of the built
code: the build writes no source maps.

## 1. Device and state

Two sources, because they know different things.

**The Collector reads the browser and the system from the request.** It reads the `User-Agent`
header of the report's own request, and `Sec-CH-UA-Platform` and `Sec-CH-UA-Mobile` where the
browser sends them, and writes words only. The header itself is never kept.

| Field            | Words                                                                |
| ---------------- | -------------------------------------------------------------------- |
| `browser`        | `chrome`, `edge`, `samsung`, `firefox`, `safari`, `webview`, `other` |
| `browserVersion` | The major version, a number                                          |
| `system`         | `android`, `ios`, `windows`, `macos`, `linux`, `chromeos`, `other`   |
| `mobile`         | yes or no                                                            |

Done there and not in the App because it needs no change to the Contract or the client, it covers
every build already out, and one table of words is kept in one place.

**The App says what only the page knows**, in a new optional `state` of the report:

| Field                                        | Where it comes from                                       |
| -------------------------------------------- | --------------------------------------------------------- |
| `installed`, `layout`, `pointer`, `signedIn` | `readContext()`, the same words a batch of events carries |
| `shown`                                      | Whether the page is visible as the report is made         |
| `online`                                     | `navigator.onLine`                                        |
| `age`                                        | How long the page has been loaded, as a word (see below)  |

The client makes the `state` itself. The four words of the first row it takes from the `context`
reader the App already gives it for batches, and the other three it reads from the page, as it
already hears the page hide and show. So the App's code does not change for the state: it gets it
with the client's next version. A field the Contract would refuse drops the `state` and the report
still goes, as with a batch's context.

## 2. Readable stacks

The stack stays as the browser gave it. It is made readable when someone reads it, by a script,
from source maps kept for each build. No server maps anything and the Collector does not change.

- **The build writes hidden source maps** (`build.sourcemap: 'hidden'` in `vite.config.ts`): a
  `.map` beside each file under `_app/immutable`, and no comment in the code that points at it, so
  no browser asks for one.
- **The maps are not deployed.** `scripts/buildApp.js` moves them out of `build/<game>` into
  `build/maps/<game>`, with a file that holds the build number as the App computes it (`buildNumber`
  in `src/lib/telemetry/config.ts`), so that the two cannot differ. The deploy uploads what it
  uploads today.
- **Each deploy keeps its maps as a workflow artifact**, named `maps-<app>-<build>`, in the three
  deploy workflows. The two games are built a moment apart and can have different stamps, so each
  has its own.
- **`scripts/readStack.js` maps a report's stack back.** Given the app, the build and the stack, it
  fetches that build's artifact once with `gh`, keeps it under `.cache/maps`, and prints each frame
  as `loadSong (src/lib/components/pages/Composer/Composer.svelte:2422:20)`. It reads Chromium's
  `at name (address:line:column)` and WebKit's and Firefox's `name@address:line:column`, and leaves a
  frame it cannot map as it is. `@jridgewell/trace-mapping` does the mapping: it is in the tree
  already, under the build tools, and becomes a dev dependency of its own.

A file under `_app/immutable` is named by a hash of its content, so one name is one map: a frame
finds its map by the file's name alone, and the build number only says which artifact to fetch.

Not measured: how much longer a build takes, and how large the maps are. The built code of one game
is 240 files and 11 MB; maps are usually a few times that.

## 3. A timed trail

The trail becomes a list of steps: a name, an optional word of detail, and how long before the
report it happened. Up to 30, where there are 10 names now.

- **Every Usage Event is a step**, as today.
- **`mark(name, detail?)` adds a step that is not a Usage Event**: something that helps read a
  failure and is no measure of use, and nothing is counted for it. The client makes the page's and
  the network's marks itself. The App makes the other two, typed against a second, short list in
  the catalogue that it gives the client beside the events' names.

| Mark                        | Detail                      | From                                    |
| --------------------------- | --------------------------- | --------------------------------------- |
| `page.hidden`, `page.shown` |                             | The document's visibility               |
| `net.offline`, `net.online` |                             | The window's events                     |
| `call.failed`               | The error's code, as a word | Where a failed call gets its request ID |
| `sync.start.slow`           |                             | `src/lib/sync/firstReadWatch.ts`        |

**How long before** is a word, not a number: `now` (under 2 s), `seconds` (under 10 s),
`under-a-minute`, `minutes` (under 10 min), `longer`. `age` in the state uses the same words. Order
and rough distance are what reading a failure needs: "hidden under a minute before, shown seconds
before". Why not seconds is the second open question.

The Log line keeps one field, as now, written as
`screen.view minutes > page.hidden under-a-minute > page.shown seconds > call.failed:no-answer now`.

## What the Log line of the stalled start would have said

```
error report  app=genshin-music build=5.0.0+2026-12-12_0-55 report=K7QF2M
  errorMessage="sync: the start has not read this device's memory of sync after 10 s. Waiting on: read device 10 s. …"
  browser=chrome browserVersion=143 system=android mobile=yes
  installed=yes layout=landscape pointer=coarse signedIn=yes shown=yes online=yes age=under-a-minute
  screen=vsrg-player
  trail="app.started under-a-minute > screen.view under-a-minute > sync.start.slow now"
```

That answers what had to be asked this time: Android, the installed App, a page loaded under a
minute before, and which screen came first.

## Changes to the Contract and the order they go out

1. **Collector**: reads the browser and system words; takes a report with `state` and with a trail
   of steps as well as today's shape; writes the new fields. Deployed first: `ErrorReport` is a
   strict object, so a Collector that does not know `state` refuses the whole report.
2. **Client** (`@specy/specy-client`, the next beta): `state` reader, steps with their words,
   `mark()`. A report still fits 32 KiB; the stack is dropped first when it does not, as today.
3. **App**: builds and keeps the maps and `scripts/readStack.js`, which wait for nothing. Once the
   client's new version is published: pins it, which brings the state, the timed trail and the
   client's own marks with no other change, then calls `mark` for `call.failed` and
   `sync.start.slow`.

Step 1 alone already gives the browser and the system for every build.

## Changes to the privacy rules

- **specy-services decisions 0012 and 0044**: a note on each. An Error Report now carries words of
  the browser, the system and the page's state, and a trail of up to 30 steps, each with a rough
  distance in time. A report can be matched to an Account for the 7 days Logs are kept (0012), so
  for those days these words can be too. Still no Account ID, visit ID, device ID or IP address, and
  nothing a person typed; the `User-Agent` header is read and not kept.
- **This repository**: ADR-0022 gains the second list of the catalogue (marks) and the rule that a
  mark is never counted.
- **`/privacy`**: the line on Error Reports says they name the kind of browser and system.

## Settled questions (2026-12-12)

1. **A report names the browser and the system.** They are four coarse words, and without them a
   report from a phone cannot be told from one from a desktop.
2. **How long before is a word, not seconds.** Decision 0044 keeps the visit ID out of a report so
   that a visit's events cannot be tied to an Account through the report's request ID. A trail with
   exact seconds between its steps is a pattern that could be matched to one visit's events in
   Analytics Engine, which undoes that. Words keep most of the help and make that match much
   weaker. Names alone can already be matched on a quiet day; this does not make that worse.
3. **The maps are kept as workflow artifacts**, which need nothing new, and move to an R2 bucket
   keyed by file name once there is one (the bucket and token the daily rollup also waits for).
   Deployed beside the code was the other way: simplest to read, but a deploy replaces the last
   one's files, so a report from this morning's Beta build could not be mapped by the evening.
4. **Production's maps are also attached to a release.** An artifact is kept 90 days at most, and
   a production build can be live for longer.
