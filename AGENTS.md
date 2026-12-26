# AGENTS.md — core-hunter contributor guide

> For human contributors and AI agents alike. Read this before opening a PR or starting a task.
> Project-specific rules and working methodology are here. Detailed architecture and design decisions
> live in `docs/`.

---

## 1. What is core-hunter

A MeshCore **node-hunting / direction-finding** tool. A mobile **hunter** (BLE RX-scanner + live
thermal map) lets you drive or walk toward a **target node of any role type** (companion, repeater,
sensor, room-server, …) and home in on its physical location using radio signal (RSSI/SNR) via mesh
topology. A public-channel flooder is the motivating example, but the target can be any transmitting
node type. Improved successor to an earlier method. Two reused building blocks:

1. **Scanner base** — the **CoreDrive RX** scanner (`corescope-rx`): BLE to a companion radio,
   captures every direct reception from the `0x88` RX-log frame, tagged with the phone's GPS.
2. **Map / visualisation base** — the **CoreScope** map and point-visualisation layer: map setup,
   point/marker rendering, coverage/hex heat, and SNR/RSSI colour scaling.

**Direction-finding principle:** every reception is heard directly, from whichever node transmitted
it last. What zero hops (`hops === 0`) adds is that this node is also the **originator**, so only
then does the RSSI/SNR say something about where the *source* stands. A relayed packet's signal
describes the repeater that forwarded it -- which is a real transmitter on a real spot, and one this
app lets you select as a target, just not the one whose packet you are reading. Drive toward the
strongest zero-hop heat to close in on a source; toward relayed heat to close in on the repeater.

Say this precisely, because the loose form ("only zero-hop tells you where a transmitter is") has
misled work twice: it reads as a capture rule, and it is not one. Capture keeps everything it can
place (#454), and audio follows the same rule (#468).

**"Direct" is not "authenticated" (#320).** The hop count and path are plaintext header fields with
no signature or MAC over them. MeshCore does authenticate payloads (channel/direct MACs, an Advert's
Ed25519 signature) but never routing metadata. core-hunter does verify an Advert's signature (#362),
and since #454 an advert that fails it keeps its reception and loses its identity: the RSSI, SNR and
fix are ours, the pubkey, name and advertised position are the attacker's. Everything else names its
sender with a field nothing signs, so any node transmitting directly to the hunter can claim
zero-hop, fabricate a relay path, or replay another node's identity — a replayed advert verifies
exactly as the genuine one does, because it is the genuine one.

RSSI/SNR are measured by our own radio and cannot be forged, so the map's **anonymous** coverage is
sound. But every claim of the form *"node N was here"* — Locate, drift, per-sender coverage — rests
on an identity the protocol does not authenticate: a forged sender id puts real measurements taken
at the attacker's position into that node's set, which moves its estimate, not just its label. See
`docs/2026-08-15-hop-count-trust.md`, and `docs/2026-08-17-fake-hop-detection.md` for why no
heuristic detector for a forged hop count is worth building (#321) — measured against real traffic,
every candidate is either indistinguishable from honest behaviour or needs data we do not record.

**Position is inferred:** position is *inferred* from radio
measurements (RSSI, SNR) via mesh topology — **not** from GPS tracking of the target node. The GPS
coordinates stored with each reception are the **hunter phone's own position** at the moment of
reception. The map shows where *you* were when you heard the target, and how well, not where the
target is.

---

## 2. Repo layout

```
app/                  Mobile hunter PWA (Vite ES-module)
  src/
    app.js            Orchestrator: BLE → capture → IndexedDB → map tick → MQTT drain
    meshpacket.js     Packet parsing + classifyReception (capture rule)
    capture.js        buildRecord — assembles the reception record
    publisher.js      Publisher — builds and sends the MQTT payload
    filters.js        Pure makeFilter (sender / type / time-window / direct-only)
    signal.js         Thermal tier helpers (snrTier / rssiTier)
    huntmap.js        Leaflet map: signal points + hex-heat layer
    hexgrid.js        Hex-grid binning geometry
    zoomfade.js       What the map shows at a zoom, as shares the style eases (#634)
    transport.js      BLE transport (ported from CoreDrive RX)
    frames.js         0x88 RX-log frame decoder
    gps.js            Phone Geolocation wrapper
    selfinfo.js       Companion self-info (pubkey, name)
    names.js          Name resolver (pubkey → human name via CoreScope endpoint)
    config.js         Runtime config loader (reads public/config.json)
    queue.js          IndexedDB store (`core-hunter` db, `receptions` object store)
    styles/
      tokens.css      Design tokens (--ch-* variables, two themes: dark default + light)
      app.css         App-level styles (uses tokens only — no hardcoded colour values)
  src/__tests__/      Vitest unit tests (co-located with source)
  public/
    config.example.json  Template — copy to config.json and fill in broker details
  index.html
  vite.config.js
  package.json

server/               Go MQTT ingestor + SQLite
  cmd/ingestor/
    main.go           Entry point: config → store → MQTT → ingest loop + /healthz
  internal/config/    Config loader (config.Load)
  internal/store/     hunter_receptions schema, ParsePayload, Open/Insert/Close
  internal/ingest/    Handle(Store, topic, body, now) — broker-independent; dead-letters what it cannot store
  Dockerfile          Distroless CGO-free image (runs as uid 65532)
  config.example.json Template — copy to config.json on the deploy host

docs/                 Design specs and decision logs (read before changing behaviour)
  2026-06-28-iteration-1-decisions.md   Brainstorm Q&A log for iteration 1
  2026-06-29-iteration-2-proposals.md   Iteration 2 proposals (see section 7)
  superpowers/
    specs/            Architecture and data-model design docs
    plans/            Task-by-task implementation plans
*.md                  Project and contributor documentation
```

---

## 3. Tech stack

| Layer | Technology |
|---|---|
| Mobile PWA | Vite ES-module, Web Bluetooth, phone Geolocation, `mqtt` 5.x over WSS, IndexedDB, Leaflet 1.9.4 |
| Unit tests (app) | Vitest (no browser required) |
| Go ingestor | Go 1.24+, `modernc.org/sqlite` (CGO-free), `eclipse/paho.mqtt.golang` |
| Unit tests (server) | `go test ./...` |
| Container | Docker distroless (non-root, uid 65532) |
| MQTT broker | EMQX; topic `meshcore/hunter/{rxPubkey}/packets`, QoS 1 |
| Storage (server) | SQLite, table `hunter_receptions`, no purge, UTC timestamps |
| Storage (app) | IndexedDB — `core-hunter` db, `receptions` store; local working set, drain to MQTT |

---

## 4. Build, run, and test

### App (`app/`)

```bash
npm install

# Dev server (http://localhost:5173 — qualifies as a secure context for Web Bluetooth)
npm run dev

# Production build
npm run build        # output in dist/
npm run preview      # serve dist/ locally

# Unit tests (Vitest, no browser)
npm run test
# or:
npx vitest run
```

**Configuration:** copy the example config before running:

```bash
cp public/config.example.json public/config.json
# then edit public/config.json — fill in mqttUrl, mqttUsername, mqttPassword
# optionally add resolveUrl or a resolvers array (see app/README.md)
```

`public/config.json` is gitignored. Never commit broker credentials.

Web Bluetooth and Geolocation require a [secure context](https://developer.mozilla.org/en-US/docs/Web/Security/Secure_Contexts).
`localhost` qualifies; any other host must be served over HTTPS.

### Server (`server/`)

```bash
cd server

# Sanity check / CI
go test ./...
go build ./...
go vet ./...

# Run locally (needs a config.json next to the binary or at the path given by --config)
go run ./cmd/ingestor

# Docker build (for deploy)
docker build -t core-hunter-ingestor .
```

`server/config.json` is gitignored. Copy `server/config.example.json` and fill in broker details
before running.

---

## 5. How we work

### 5.0 Start every task with an issue — problem/feature → issue → PR

Before you start a new feature or fix, open a GitHub issue for it. The lifecycle of all work is:

> **problem or feature → issue → PR**

1. **Open the issue first.** Write down everything needed to act on it without guessing: the problem
   (or the feature and why it matters), the expected behaviour / acceptance criteria, which component
   it touches (`app` / `server` / `web`), and any reproduction steps, screenshots, logs, or context.
   If the request came from someone else and the information is incomplete, **ask the contributor for
   the missing details before starting** — do not begin coding against an underspecified issue.
2. **Work from that issue.** One issue = one focused logical change (the same one-change rule as PRs,
   see §6). If the work splits into independent pieces, open an issue per piece.
3. **Link the PR back to the issue.** Put a closing keyword in the PR description —
   `Closes #<n>` (or `Fixes #<n>`) — so merging the PR auto-closes the issue and the issue ↔ PR trail
   is preserved.

Why: the issue is the one place where the problem and the agreed scope are recorded *before* any code
exists. It lets any agent or contributor pick up the work with full context, keeps scope from
drifting, and gives every PR a traceable reason for existing. **No issue → no PR.**

### 5.1 Test-driven development (TDD) — required for every logic change

Follow **red → green** strictly:

1. Write the failing test first. Run it and confirm it fails **for the right reason** (not a
   compilation error, not the wrong assertion).
2. Implement the minimum code to make it pass.
3. Refactor if needed; keep the test green.

**Never write implementation before the failing test exists.**

**Mutation-check every new test.** Red→green is only worth what "red" proved. For a brand-new
module, red comes free from module resolution — that is the weakest possible form of it, and it
proves nothing about the assertion. So before a test counts as written: **revert the fix (or break
the one constant the test is about) and confirm the test goes red for the reason you intended.** A
`Failed to load url … Does the file exist?` is **not** red. Neither is a suite that stays green with
the code under test deleted.

Traps that produce a test which cannot fail — all of these shipped in one review round:

- **A synchronous fake hiding the ordering under test.** A stub that resolves immediately makes an
  await-ordering bug invisible; the test passes with the await removed.
- **An assertion already true from setup.** `expect(objects.some((o) => o.stopped)).toBe(true)` when
  something in the fixture is already stopped before the code under test runs.
- **Setup that stops the code under test from running at all.** `setMode('off')` returns early, so
  the listener the test is about is never attached, and the assertion measures nothing.
- **A tautology of the constant under test.** `expect(mvToPercent(3700)).toBe(50)` passes *because*
  the endpoints are the ones being questioned — it restates the implementation instead of pinning
  behaviour.
- **An assertion that restates a literal.** "`VIEW_STATES` has exactly these 5 states in this order"
  re-types the array; it fails only when someone edits the array *and forgets to edit the test*,
  which is not the bug worth catching.
- **A value the build or release process owns, retyped instead of imported.** The same instinct as
  the one above, with a worse consequence: it is not permanently green, it goes red later, in
  someone else's PR. `expect(seen).toBe('1.5.0')` where the code writes `VERSION` from
  `web/version.js` passes today and fails the moment release-please rewrites that line — on the
  release PR's own CI run, which is generated rather than authored, so nobody is looking for it.
  Import the value and assert against it; the release bump then updates the assertion with the
  code. Same for a version in `package.json`, a tag, or anything else a tool rewrites.

A useful test names a behaviour that could plausibly break and would matter if it did. If you cannot
describe the failure it would catch, it is not a test.

Test locations:
- `app/src/__tests__/` — Vitest; run with `npx vitest run`. No browser required.
- `server/internal/*/` — `go test ./...` in `server/`.

**What gets unit tests:** every pure / logic function. Examples: `classifyReception`,
`buildRecord`, `makeFilter`, `snrTier`, `rssiTier`, `ParsePayload`, `config.Load`, `ingest.Handle`.

**What does not get isolated unit tests:** DOM-bound and hardware-bound glue code — `app.js`
(orchestrator), `huntmap.js` (Leaflet map), `transport.js` (BLE). These are verified by a clean
build plus manual/field test. Keep testable logic in small, pure, importable functions so the
untestable surface stays thin.

**Never weaken a test to make it pass.** If a test exposes a real bug, fix the bug.

### 5.2 Task-by-task execution with two-stage review

Work is broken into small, well-specified tasks — one logical change per task. See the plan under
`docs/superpowers/plans/` for the style (explicit pre-conditions, file list, interfaces, step-by-step
with expected test output at each step).

After each task, apply a two-stage review before moving on:

1. **Spec compliance review:** did the implementation do exactly what the task spec asked — nothing
   more, nothing less? Check files created/modified, interfaces exposed, test coverage, and that no
   speculative code was added.
2. **Code quality review:** is the code clean, maintainable, and correct? Look for dead code,
   incorrect error handling, missing edge cases, naming clarity, and adherence to project conventions
   (CSS tokens, no secrets, etc.).

Fix any findings from both stages, then proceed to the next task.

Human contributors: keep PRs small and focused (one logical change), self-review against the spec
before requesting review, then do a quality pass.

This is the *per-task* review, and it is deliberately generic. The *per-push* one is §5.4, which
lists the specific failure classes this project keeps producing; run that one once, over the whole
diff, immediately before pushing.

### 5.3 Verify before claiming done

Before marking a task or PR complete:

1. Run the relevant test suite and confirm it passes:
   - `npx vitest run` in `app/`
   - `go test ./...` + `go vet ./...` in `server/`
2. Confirm the build is clean: `npm run build` in `app/`, `go build ./...` in `server/`.
3. For the app, serve over a secure context and do a manual smoke-test if BLE hardware is available.

Do not claim "done" based on intent. Run the commands and confirm green output.

### 5.4 Pre-push self-review

The last step before pushing a PR: read your own diff against this list. Every item below is a
blocker that was found in review more than once — on 2026-07-29 six of seven open PRs were sent back,
and almost every blocker was one of these seven, not something novel. Reading them here is cheaper
than being told again.

1. **Cause vs. symptom.** Does this fix the defect, or hide it? Clipping an overflowing label with
   CSS when the real bug is the label lookup makes the bug *less visible and still present* — and it
   stops being reported. Time-boxing a `z-index` overlap to two seconds is not fixing the overlap.
   If you are treating a symptom knowingly, say so in the PR and link the cause.
2. **Layout claims, computed rather than assumed.** If the PR says "it ellipsises", "it fits at
   360px", "it wraps" — compute it. Common misses: `text-overflow` does nothing on an anonymous flex
   item (the parent is `display: inline-flex`), a removed element's `bottom:`/`z-index` rule left
   behind holds its space, `min-width: 0` on exactly one flex item makes that item absorb the entire
   deficit, and a bare `#id` selector loses to an `#id element` one already in the sheet.
3. **Async state flips.** A guard cannot observe a state that flips on a later tick. Calling
   `resumeCue()` on the same tick as `ctx.resume()` drops the cue in exactly the case the change
   exists for. Rendering from data that arrives later needs a re-render when it does.
4. **Unhappy-path guards.** Does the feature still work when the *unrelated* call fails? A list that
   renders only inside the success branch of another fetch disappears for an unrelated outage. If
   every sibling on a path has a guard and yours does not, that is not simplification.
5. **Stale references after a removal.** Grep for what you deleted: selectors, selector lists naming
   a removed id, `aria-label`s for controls that no longer exist, and header comments now
   contradicting the code ("falls back to index 0" above a `return 1`).
6. **Identity rendering.** Never present a raw 64-hex pubkey or a 2-hex path hash as a name — in
   visible text, in a `title` tooltip, or anywhere else (`app/src/feed.js`, `app/src/names.js`, and
   §7's prefix-attribution rule). An id is an id; show it as one.
7. **Parity when replacing a control.** Replacing a native control means re-providing what it did:
   all options reachable (scrolling, not just the first page), type-ahead, and an on-screen trace of
   the active selection once the panel is closed. List what the old control did before deciding the
   new one is done.

Then the mechanical pass: tests and build green (§5.3), every new test mutation-checked (§5.1), no
secrets or local paths in the diff (§7), colours via tokens (§7), and the issue referenced with a
closing keyword (§5.0).

---

## 6. Git conventions

### Branch policy

The project commits directly to `master` and keeps `origin/master` green at all times. Every push
should leave the build and tests passing. Contributors working via a fork should keep PRs small and
focused; one logical change per PR.

Every PR traces back to an issue (§5.0). Reference it in the PR description with a closing keyword —
`Closes #<n>` / `Fixes #<n>` — so merging auto-closes the issue.

### Staging

**Always stage named files.** Never use `git add -A` or `git add .` — those can silently include
unintended files (credentials, local config, scratch files).

```bash
# correct
git add app/src/signal.js app/src/__tests__/signal.test.js

# never do this
git add -A
git add .
```

### Commits

One commit per logical change. Use **conventional commit** messages:

```
feat(app): add rssiTier with fixed dBm bands
feat(server): add raw_messages dead-letter table
fix(app): prevent map render when GPS fix is absent
fix(server): close store on SIGTERM before exiting
docs: update AGENTS.md with iteration-2 direction
chore: raise Go floor to 1.24 in go.mod and Dockerfile
test(app): add unit tests for makeFilter time-window
```

Scopes: `app` for the PWA, `server` for the Go ingestor, omit scope for repo-wide changes.

**Do not start a PR-body line with a call at column 0 (#448).** We squash, so the PR body becomes the
commit body, and release-please parses it with the strict spec parser. At the start of a line that
parser is looking for a footer token, so an identifier immediately followed by two open parens is a
syntax error — and an unparseable commit is **dropped from the changelog and from the version bump
without an error**. #434 shipped that way.

The fix is one space, not a rewrite:

```
state.transport.onStatus((s) => {     <- column 0: breaks the whole message
  state.transport.onStatus((s) => {   <- indented: parses fine
```

Any line with a word before the call is also fine, and fenced code blocks are not the problem. The
`commit message` workflow checks this on every PR and re-checks on a description edit, so it fails
before the merge rather than after.

### Release notes — a user-visible change writes its own entry (#422)

`CHANGELOG.md` is generated by release-please and is the developer-facing record.
It is not what users read: the "What's new" panel in the app and on the map is fed by
**`changelog.d/`**, a hand-written list of changes a user could actually notice, one file per
entry, from which the two shipped `changelog.json` copies are built.

**If your change alters something a user can see or do, add an entry in the same PR.**
Not at release time — by then it means reconstructing, from commit subjects written for
developers, what someone would have noticed.

Add it as **one file under `changelog.d/`**, named `<date>-<NN>-<slug>.json`. For the entry
below that is `changelog.d/2026-08-21-01-readable-release-notes.json`.

```json
{
  "id": "2026-08-21-readable-release-notes",
  "date": "2026-08-21",
  "where": "both",
  "title": "Release notes in plain language",
  "body": "One sentence, written for the person using it. Two if a number or a caveat earns it."
}
```

- **Keep it to a glance.** Aim for about 15 words of `body`, and treat 30 as the ceiling. The
  panel is scanned, not read: #519 cut 23 entries from 1415 words to 332 because they had drifted
  to 62 words each. Spend the extra words only on a measured number or on saying what the change
  does not do.
- Newest entry first. `id` is a date-prefixed slug and must be unique — the seen-state is a
  position in this list, so an id that changes re-badges every reader.
- `where` is `app`, `map` or `both`.
- Plain language: no scope prefixes, no issue numbers, no conventional-commit vocabulary.
  Say what changed for the reader, and be honest about what it does not do.
- **`NN` is the position within that day**, `01` at the top. Several notes land on one date and
  which of them a reader sees first is your choice, not the alphabet's, so the filename carries it.
  The `id` inside the file stays `<date>-<slug>` and never gains the number.
- **Never edit `app/changelog.json` or `web/changelog.json` by hand.** Both are generated from
  `changelog.d/` by `scripts/build-changelog.mjs`. **A PR that adds an entry also commits both
  regenerated copies**: run `node scripts/build-changelog.mjs` and stage the two files with the
  entry. `web/parity.test.js` runs on every PR and fails while a copy differs from what
  `changelog.d/` produces, so an entry without its copies is red. `--check` asks whether the
  copies are current.
- Two PRs that each add an entry therefore conflict on the copies, never on `changelog.d/`
  (#509 gave each entry its own file). Resolve the conflict by running the generator again on the
  merged tree, never by picking a side. A PR stacked on another branch with an entry has the same
  conflict against that branch. `.github/workflows/changelog.yml` rebuilds the copies on master
  after a merge, as a safety net.
- Two copies, `app/changelog.json` and `web/changelog.json`, kept byte-identical — neither
  deploy path can read a file outside its own directory, and neither can generate the file for
  itself: the app image builds with `app/` as its Docker context, and the website is copied to the
  nginx box as a flat file list. `web/parity.test.js` pins both copies against the source.
- **No entry for work a user cannot see**: refactors, tests, docs, CI. An empty release is
  fine; the panel's dot is driven by entries, so a release with nothing user-visible in it
  correctly raises nothing.

### Before pushing

Run tests + build and confirm green. Do not push a broken `master`.

---

## 7. Hard rules

### Firmware is authoritative for protocol and packet formats

Never guess byte layouts, field positions, or flag values. Only parse fields that the existing
parser (`meshpacket.js`) already exposes based on confirmed firmware knowledge. If a field's byte
layout is not confirmed from MeshCore firmware source, defer it: plumb the field as `null` /
`"unknown"` and leave a comment. Do not fill it with a guessed value.

**This covers constants, thresholds, unit conversions, curves and sentinel values too** — not only
layouts. A number that only means something because the firmware says so is a firmware fact, and
inventing one produces a confidently wrong reading rather than an obvious bug. Two real examples,
both caught in review of #323 — `app/src/battery.js` carries the resolution and is the worked
example to copy:

- A 3200–4200 mV battery curve was invented. Firmware defines the endpoints as **per-board build
  flags** — `BATT_MIN_MILLIVOLTS` / `BATT_MAX_MILLIVOLTS` in `examples/companion_radio/ui-*/
  UITask.cpp`, `#ifndef`-guarded to 3000/4200, and the T-Beam 1W variant overrides them to
  6000/8400 for its 2S pack (`variants/lilygo_tbeam_1w/platformio.ini`). On that board a full pack
  reads as flat.
- `battery_mv == 0` was treated as "empty" while firmware returns a literal `0` for boards with no
  VBAT sense at all (`src/helpers/ESP32Board.h` without `PIN_VBAT_READ`,
  `src/helpers/stm32/STM32Board.h` unconditionally), so the low-battery warning was permanently on
  for every one of them. Firmware agrees with itself here: its own auto-shutdown guard reads
  `milliVolts > 0 && milliVolts < AUTO_SHUTDOWN_MILLIVOLTS` (`ui-new/UITask.cpp`), i.e. `0` is "not
  a reading", not "empty".

A rule this specific is only worth what the check behind it is: **grep the firmware for the
constant before writing one.** `LOW_BATT_MILLIVOLTS` (3500, `ui-orig/UITask.cpp` only) was missed
exactly that way — `app/src/battery.js` carried "firmware defines no low-battery threshold" for a
release, which was true of the newer UI and wrong for the older one.

**Where the authoritative value is a per-board build flag the app cannot read over the wire, show
the raw measurement and omit the derived value** — "4020 mV" rather than a percentage computed from
endpoints we are guessing, and nothing at all where the sentinel says the board cannot measure it.
Same principle as plumbing `sender_role` through as `null`: an absent value is honest, a guessed one
is not.

Currently deferred (firmware-gated):
- `sender_role` — advert role byte decode is deferred until the byte layout is confirmed. It is
  plumbed end-to-end through capture, MQTT payload, and the ingestor schema, but always `null`.
  It will never contain a guessed value.

Resolved (firmware-confirmed):
- Companion spreading-factor readback — `PACKET_SELF_INFO` (0x05) byte 56 is the LoRa spreading
  factor, per the upstream MeshCore firmware's own `docs/companion_protocol.md` and the
  `out_frame` construction in `examples/companion_radio/MyMesh.cpp` (`CMD_APP_START` handler).
  No longer gated; used to select the resolvers to ask (see §8).

### One design system across the three surfaces

`docs/design-system.md` is the register. A UI pattern is defined once and applied everywhere it
fits; a difference between surfaces is allowed only when it is functional, and is then written
down there as a rule about the **surface** rather than as an exception for one component.

Two consequences worth stating, because both were learned the expensive way:

- **Building a component is applying an existing pattern, not designing one.** Check the register
  first. Where the pattern exists, matching it is the default and deviating is what needs an
  argument.
- **A surface rule reaches everything on that surface.** A floating panel over the map is
  draggable, closable and collapsible, so the next one added to `web/` is too. Introducing a
  deviation means writing that sentence, not carving out one component.

Verify against the other surface, not only against the issue text: put the two CSS blocks or the
two screens side by side. Where a shared rule can be asserted, pin it in `web/parity.test.js` so
it is mechanical instead of remembered.

**A switch belongs to a row in a list; a loose boolean stays a checkbox (#554).** The brokers page
has one on/off per broker, and that is a switch: 46x28 track in a 46x44 hit area, `role="switch"`
with `aria-checked`, `--ch-accent` when on (`.bk-switch` in `app/src/styles/app.css`). It is the
one place a native checkbox does not fit, because a 13x13 box at the end of a row is not a 44px
target and a list of them does not read as "these are on". A yes/no that stands on its own (the
two filter rows, Remember me, Share my node name) stays a checkbox, as #563 decided. A new list
of things that are each on or off uses the switch; nothing else does.

### Prefix attribution: rows merge per surface, a relay id is placed by reach

One physical node is named by several different-length ids in the same pubkey namespace — the full
32-byte advert pubkey, an 8-byte (or full) discover prefix, a 1-3 byte relay path hash. Whether two
such ids may be treated as one node differs **per component, deliberately**:

- **App (`app/src/feed.js`, `web`-independent):** strict. A prefix attaches only when a name is
  present on **both** sides and matches. The app has a local capture store and can afford the name
  as a safety margin. Do not loosen this. What it attaches to is the longest id of its chain, the
  website's rule below, and no longer a full pubkey only (#625,
  `docs/2026-09-21-anchorless-prefix-merge.md`): a node with no advert in the window kept one row
  per id. The name is the one each row
  shows, so a relay's attribution by reach (#661, below) decides for its row: a collision or a
  placement on another node never merges, not even when that node shares the name (Kasper,
  2026-09-15).
- **Website (`web/targetpicker.js`):** merging **is** allowed without a resolved name (#331). A
  prefix merges onto the longest id it belongs to when everything longer that it could be forms a
  single chain (`4a4a` → `4a4abe` → `4a4abe11…`).

**Why the app's gate is not reused, stated correctly:** not because names are absent. `sender_label`
is **not** only set by an advert — the repeater-name backfill writes it onto short prefixes too, so
in a live window roughly 19% of 2-byte and 20% of 3-byte relay ids carry a name, while the largest
long-id population (8-byte discover ids) carries none. Requiring a match on both sides would
therefore merge the labelled minority and leave the ~200 unlabelled prefix rows that #331 is about.
The gate stays loose; disagreement is what refuses.

The website's looser rule is bounded by refusals that must stay in place. Ambiguity is evidence
*against* merging, never for it — a wrong merge feeds two physically separate transmitters to Locate
as one target:

- two candidates that are not prefixes of each other (`4a4abe11…` vs `4a4aff…`) → the prefix stands
  on its own row
- `channel_name` ids never merge — that id is a decrypted display name, not part of the pubkey
  namespace
- two full pubkeys are two nodes, always
- any two members of the group resolved to *different* names → refuse, and refuse the **whole
  group**, not just the pair. This must be checked across the assembled group, not pairwise against
  the longest id: an unlabelled longest id is compatible with everything, so a pairwise-only check
  lets two members with disagreeing names meet through it. Because the common long id carries no
  label, that is the ordinary shape here rather than a corner case.
- merging starts at 2 bytes (`MIN_MERGE_HEX_CHARS`): a 1-byte id is shared by too many nodes to fold
  picker rows on because one longer id happens to be in the window. That is a floor for merging
  rows, not for placing a reception on a node, which follows reach (below)

A merged row is named by the node's own key (the longest id known for it) with the id still shown,
keeps the newest reception for RSSI and age, and carries `merged_ids` so one click selects every
prefix variant as one target. Its displayed name comes from the **longest** member that has one: a
name on a full advert pubkey came from the advert, whereas one on a 2-byte prefix is a backfilled
unique-match guess, so the two are not interchangeable.

**Attribution by reach (#661).** Merging rows in a picker and saying which registry node a
reception came from are different acts. The second is one rule on both surfaces, in
`attribution.js` (copied whole). A relay id of 1, 2 or 3 bytes (`relay`, `path_hash`, and
`direct_hash` as a zero-hop source hash) is placed per reception:

1. **One candidate:** exactly one positioned registry node whose pubkey starts with the id lies
   within reach of where the reception was heard. The reception belongs to that node: its
   advertised position, and its name with the `~` guess mark (#452).
2. **No candidate, or no registry (a guest):** the estimate over the receptions of that id that
   fall under this rule themselves. A reception placed on a node belongs to that node and a
   collided one to nothing, so neither pulls the estimate. A 2 or 3-byte relay id keeps the
   resolver's name with `~`, unless the registry holds a positioned node with that prefix out of
   reach: that is evidence the name belongs to another node, so the id is shown instead.
3. **Two or more candidates within reach:** evidence of a collision. No position, no arrow, no name.

- **Reach** is the free-space distance at which a 1 W transmitter with 3 dBi antennas on both ends
  still arrives that strong at 868 MHz, capped at 15 km:
  `min(15, 10^((36 - RSSI - 20 log10(868) - 32.44) / 20))`. That is 5.5 km at -70 dBm, 9.8 km at
  -75 and 15 km at -79 and weaker. The frequency is assumed because the app does not read the
  companion's; on 433 MHz the same signal can come from twice as far.
- **The RSSI** in the app is the plotted one: `rssiCalibrationOffset` applied and the attenuator's
  loss added back (`effectivePlotOffset` in `signal.js`). The map receives neither, since the
  published RSSI stays raw (`signal.js`, `publisher.js`), so the map's reach uses the raw RSSI.
  The two differ by that offset, in either direction. When it is positive (an attenuator on, or a
  positive calibration) the map's reach is the larger one and it can see a collision the app does
  not. When it is negative (a negative calibration beyond the attenuator's loss) the map's reach
  is the smaller one and it can place a reception on a node the app calls a collision.
- **Candidates** in the app are the registry nodes of the resolvers on the companion's SF
  (`resolversFor`, #452), or of all resolvers when the SF is unknown or matches none. On the map
  they are the registry slice of the view widened by the 15 km reach on every side (`padBounds`),
  every SF, since the map has no companion; the layer still draws only the nodes in view. A node
  without an advertised position is no candidate, since reach cannot place it; one pubkey listed
  twice is one node.
- **Surfaces:** the reach stars and the node-position layer in the app and on the map, and in the
  app also the arrow (#660). The sender names follow it on both: in the app everywhere a sender
  is named, on the map in the ticker and the point popup (#663). How a name is printed is
  `namerules.js` (copied whole). The map's names take their registry slice around the rows they
  name, not around the view (`web/rowattribution.js`), since the ticker's lines are the latest
  wherever they were heard; the target picker keeps its own rule (above). The node-position layer
  draws registry nodes only, so there the rule pairs (rule 1) or refuses (rule 3); a rule-2
  estimate gets no marker of its own.
  A ● hub has no name on either surface since #632 (`docs/2026-09-21-node-glyphs-in-gl.md`): it
  is a GL feature keyed by its star's id, and the tooltip that carried `starLabel` went with the
  marker. Should a hub get a name surface again, a 1-byte id reads `#` plus the id, never a bare
  name (§5.4 item 6).
- Relay ids longer than 3 bytes, advert and discover keys and channel names keep their own rules.
  On the node-position layer and for the reach stars (#723), both surfaces pair an advert by its
  whole key, and a discover prefix from 2 bytes only when it starts exactly one key among the
  nodes compared (`registryMatcher`, used by `groupSenderPointsForNodes` and `coverageStars`); the
  other kinds never pair. This replaces the website's refusal
  to resolve a prefix to a node on its node-position layer (#296). The decision and its limits:
  `docs/2026-09-15-attribution-by-reach.md`.

### Colours via CSS variables only

All colour values in component styles must use the `--ch-*` design tokens defined in
`app/src/styles/tokens.css`. No hardcoded hex, RGB, or HSL values in component stylesheets.
The app has two distinct themes (dark default + light); both must work.

```css
/* correct */
color: var(--ch-sig-hot);

/* never do this */
color: #ff4444;
```

### No secrets in the repo

`public/config.json` and `server/config.json` are gitignored. Never commit broker URLs,
usernames, passwords, or API keys. Never commit local filesystem paths, server hostnames, IPs,
or SSH keys. Local agent context (`CLAUDE.md`) is also gitignored.

Before publishing anything (docs, comments, commit messages), scrub all infrastructure detail.

### No per-packet API calls from the frontend

The PWA must not make an individual API or HTTP request per received packet. Bulk fetch and
filter client-side. Name resolution is cached per pubkey.

### Database is UTC

All timestamps in `hunter_receptions` are UTC. Convert to local time only in the display layer.

### No speculative features

Implement exactly what the task spec asks. Do not add error-handling, validation, or behaviour
for scenarios that cannot occur within the current design. Do not pre-implement future iteration
features unless the spec explicitly includes them.

---

## 8. Where decisions live — iteration model

### Decision log

Design decisions are recorded as dated Markdown documents under `docs/`:

- **Brainstorm / decision log per iteration** — all questions, options considered, and final
  answers. Read the relevant log before changing behaviour; do not silently re-litigate a locked
  decision. Open a discussion or update the doc if you believe a decision needs revisiting.
- **Spec docs** (`docs/superpowers/specs/`) — architecture, data model, MQTT contract.
- **Implementation plans** (`docs/superpowers/plans/`) — bite-sized TDD task lists with
  pre-conditions, file lists, interfaces, and step-by-step expected outputs.

### Current iteration direction — iteration 2 (in progress)

Read [`docs/2026-06-29-iteration-2-proposals.md`](docs/2026-06-29-iteration-2-proposals.md) for
the full picture. Key changes under review or decided for iteration 2:

- **Zero-hop only.** Only what the hunter hears directly (`hops === 0`) is relevant for locating
  a target. Relayed (>0-hop) traffic is dropped from logging, MQTT publishing, and the map.
  The 1-byte sender-prefix attribution axis (which applied only to relayed FLOOD packets) is
  dropped accordingly. Zero-hop senders are either a full advert pubkey or `null` (unattributed).
- **Default signal metric: RSSI.** Fixed dBm bands (not auto-scaled) for the app; per-hunter
  relative normalisation on the multi-hunter website. SNR is still stored and may be displayed,
  but colour/heat defaults to RSSI. Optional per-device calibration offset in config.
- **Ignore-list.** A mute list of known station pubkeys (e.g. nearby repeaters that would form
  false hotspots) filters the map and hex-heat at render time. Capture and storage are unaffected
  (no purge). Ignore is a display/query filter, not a capture filter. Matching is on the full
  pubkey (always available at zero-hop). Backend ignore-list is global across all hunters.
- **Multiple regional name resolvers.** `config.json` accepts a `resolvers` array, each entry
  with a `label`, `sf`, and `url`. Every resolver matching the companion's spreading factor (read
  from `PACKET_SELF_INFO`, see §7) is asked at once, all of them when the SF is unknown or matches
  none. A name only when those that know the id agree on it, and the position from the first
  agreeing one in config order that has one (#452, `docs/2026-09-05-names-agree-or-nothing.md`).
  The legacy single `resolveUrl` field remains supported.

Iteration 1 code that will change in iteration 2 (after proposals are ratified):
- `meshpacket.js · classifyReception` — keep only `hops === 0` records.
- `capture.js` / `publisher.js` — drain zero-hop only to MQTT.
- `huntmap.js` — remove faded relay points; apply ignore-list to points and hex-binning.
- `filters.js` — add ignore-list predicate; `directOnly` becomes implicit.
- `signal.js` — add `rssiTier(rssi)` with fixed dBm bands; map/HUD/heat default to RSSI.

Do not implement these changes until the iteration-2 proposals are formally ratified.

---

## 9. MQTT payload contract (PWA → ingestor)

Topic: `meshcore/hunter/{rxPubkey}/packets`, QoS 1.

Payload (JSON):

```json
{
  "origin_id":   "<rxPubkey>",
  "origin":      "<companion name>",
  "timestamp":   "<rx_at RFC3339 UTC>",
  "type":        "PACKET",
  "direction":   "rx",
  "raw":         "<full packet hex>",
  "SNR":         -3.5,
  "RSSI":        -92,
  "is_direct":   true,
  "hops":        0,
  "packet_type": "GroupText",
  "sender_kind": "channel_name",
  "sender_id":   "Bob",
  "sender_label": "Bob",
  "sender_role": null,
  "channel_name": "#test",
  "radio": "869.618,62.5,8,5",
  "gps": { "lat": 51.0, "lon": 4.0, "acc_m": 8 }
}
```

**`radio` is optional (#744):** the network the reception was heard on, in the format every
MeshCore MQTT observer sends on `status`: frequency in MHz, bandwidth in kHz, SF, CR,
comma-separated. It is stamped on the stored row at capture, like `rx_pubkey`: a backlog may be
published under another preset than it was heard on. The field is absent when the companion did
not report all four values (older firmware) and on rows stored before the stamp existed, never
guessed from current settings.

The PWA publishes everything the companion hears (iteration 1) — or all zero-hop receptions
(iteration 2 after ratification). The local map filter (direct/all toggle) affects only the local
view, not what is published upstream. The ingestor deduplicates by `(hunter_pubkey, rx_at, raw)` (`server/internal/store/store.go`, `enforceReceptionIdentity`).
Receptions without a GPS fix are dropped at the PWA before publishing (no row, no publish), and a
fix too inaccurate to place one is refused there too (#274).

**Who sent the frame is read off `raw`** (`meshpacket.Classify`), and so are its type, role, `hops`
and `is_direct`: what the body says about those is ignored, and the `sender_key` columns only hold
values from old rows. From the body come `channel_name` on a channel message, and `sender_kind` with
`sender_id` for the four senders only the app can know: `channel_name` (the name inside a message it
could decrypt), `trace_reply`, `telemetry_reply` and `anon_reply` (the node it had asked). A change to
`classifyReception` in the app therefore also belongs in `server/internal/meshpacket/classify.go`, or
the map names another sender than the phone.

**`origin_id` must be the `{rxPubkey}` of the topic** (case does not matter). Anything else is
dead-lettered: the topic is what a broker can tie to a publisher, the body is not.

**`timestamp` may be old, not in the future.** A phone sends what it queued offline, however long
ago. A time more than 10 minutes ahead of the ingestor, or one that is no RFC3339, is dead-lettered:
a phone whose clock runs that far ahead loses its receptions.

**`gps` is required; `acc_m` is optional.** `lat` and `lon` must both be present — a payload without
them is dead-lettered into `raw_messages` rather than stored, since a value type would turn the
absence into 0,0, a real coordinate off West Africa. `acc_m` may be absent or `null` when the device
reports no accuracy figure; it is then stored as SQL `NULL`, never as `0` — which would mean the most
accurate fix in the table (#346). Keep the ingestor's `gps` fields pointers for exactly this reason.
A `lat` outside -90..90 or a `lon` outside -180..180 is dead-lettered as well.

**Size limits.** A `raw` over 255 bytes is dead-lettered: no radio sends a longer frame. `origin`,
`channel_name`, the name in `sender_id` and the name in an advert are cut to 184 bytes, the largest
payload. Both also hold for `wardriver/obs` (#735). A message over
4 KiB, or on a topic over 256 bytes, is dropped with a log line and not kept anywhere
(`server/internal/ingest/ingest.go`). An honest reception is one frame in hex plus short labels.

### Other brokers, and the wardrive format (#554)

The contract above is the one for a Mesh-Hunter server, and stays the format of the `mqttUrl`
broker. A broker marked `format: "wardrive"` (config.json, or a broker a hunter adds) gets two
other messages instead, built in `app/src/wardrive.js`:

- `meshcore/{label}/{PUBKEY}/wardriver/obs`: one reception. `v, origin_id, rx_at, pub_at, hash,
  raw, len, packet_type, route, payload_len, path[], RSSI, SNR, radio, pos{lat, lon, accuracy,
  src}`. `hash` is the firmware's packet hash (`Packet::calculatePacketHash`, 8 bytes, hex); a
  reception whose frame cannot be hashed is passed over for these brokers. `radio` is the optional
  radio string described above (#744).
- `meshcore/{label}/{PUBKEY}/wardriver/track`: one listening interval, every 10 s or 25 m.
  `v, origin_id, t0, t1, lat, lon, accuracy, rx_count, listening, radio, src`. `rx_count: 0` with
  `listening: true` is silence evidence, so `listening` is only true while the radio is connected,
  and a dropped link closes the interval with `listening: false`. Silence only counts per network,
  so the track carries the same optional `radio` string (#744).

`{label}` is a stream label, never an airport code: a moving receiver must not be read as a fixed
observer. DutchMeshCore has two production labels, `hunter` for direction-finding and fox hunts and
`wardriver` for a coverage drive. The label decides which of its maps shows the session, and the
default is `hunter`. `test` is a collector's sandbox region, not a label for live data. See
`docs/2026-09-21-mqtt-brokers.md`. `{PUBKEY}` is upper-case. The companion's name is not part of
either message. A broker marked `auth: "companion"` is signed in to as `v1_{PUBKEY}` with a token
the companion signs itself (`app/src/companionsign.js`).

A `config.json` broker can list `streams` instead of one `url` (#704): each stream has its own
`url` and `label`, and the broker stays one row with one switch. Each stream is its own connection
(`legsOf` in `app/src/brokers.js`), under the id `<broker>@<host>`, with its own watermark and
token. The site configures DutchMeshCore this way: collector 1 under `hunter`, collector 2 under
`wardriver`.

### Reading wardrive brokers (#735)

`extraBrokers` in the ingestor's `config.json` lists other brokers (`id`, `url`, `username`,
`password`, `clientId`, `topics`, `format`) whose `.../wardriver/obs` messages are read into
`hunter_receptions` next to our own. Each entry gets its own MQTT client (id `clientId`, default
`core-hunter-ingestor-<id>`), and a broker that is down at startup does not stop the ingestor.
`format` can only be `"wardrive"`, and `id` must be unique and not `"site"`: `site` is the source of a
reception from our own broker.

- The sender is read off `raw` alone by `meshpacket.Classify`. Its five rules need no channel keys
  and no app state, so `channel_name` and the `trace_reply`, `telemetry_reply` and `anon_reply`
  senders, which the app resolves from its own requests, are not set for these rows.
- The `track` message is not read, only `obs`.
- The `source` column holds the broker `id` (`site` for our own broker).
- `origin_id` and `raw` are folded to lower case, so the same reception through two brokers is one key.
- Insert rule: a row from our own broker takes over the names, sender, channel and classification of
  an extra-broker copy of the same reception, never the reverse. Position, signal and topic stay as
  first stored (`server/internal/store/store.go`).

---

## 10. Resilience invariants (do not break)

- Receptions are written to IndexedDB **before** any MQTT publish attempt. The map renders from the
  local store on every tick.
- The MQTT drain loop publishes rows to the broker and deletes a local row **only** once that row has
  reached the broker *and* has aged past the retention window (7 days). A reception that has not been
  published is never deleted, however old — an offline phone keeps everything until it drains.
  IndexedDB is the working set; the backend deduplicates. Publication is tracked by a durable
  watermark, not an in-memory set, so a restart does not re-publish the store.
  There is one watermark per broker (#554), and per stream of a broker that has streams (#704):
  each connection drains on its own, so one that is offline does not hold the others back, and
  retention deletes only below the lowest watermark of the brokers that are on. A broker switched
  off keeps its backlog for the retention window, not beyond it; with every broker off, all of them
  count and nothing unsent is deleted (`owedLegs` in `app/src/brokers.js`, which asks per
  connection, never per row).
  See `docs/2026-07-22-retention-and-bounded-reads.md` (#230); this replaces an earlier absolute
  "never deletes local rows" rule, which made the store unbounded.
- Queue reads are **bounded** — never `getAll()` over the store. The display reads its time window via
  the `rx_at` index, the non-window surfaces read the newest `RECENT_CAP` rows, and the drain reads
  only above the watermark. An O(store) read on a tick is a performance bug, not a style preference.
- If BLE drops, MQTT drops, or the browser is closed and reopened, the map reloads from stored
  data and continues filling after reconnect.
- The ingestor uses a **persistent MQTT session** (`CleanSession=false`) so the broker queues QoS 1
  messages during ingestor downtime. Together with the PWA's IndexedDB queue, this is the
  "no lost receptions" guarantee.
  The session belongs to whoever presents its client id, so set `mqttClientId` to a random string and
  keep it secret. Without it the id is the public `core-hunter-ingestor`, and the start logs a line.
  Keep the id between restarts: a new id starts with an empty queue. To change it without loss, first
  open a persistent session under the new id with the same subscription, and once the ingestor runs
  on it, remove the old session by connecting once with the old id and `CleanSession=true`.
  The same goes for `clientId` of an extra broker: its default is public too, and no line is logged.
- Parse failures and insert failures in the ingestor divert to a `raw_messages` dead-letter table,
  which keeps the newest 10000 rows. Every message that is not stored leaves a log line.
