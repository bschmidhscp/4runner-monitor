# 4Runner Monitor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A web app that, opened in Bluefy on an iPhone, reads a 2020 4Runner through an OBDLink CX, shows live gauges with alerts, records every trip, syncs trips to a private GitHub repo, and shows trends and drift on phone and Mac.

**Architecture:** One static page (`index.html`) plus plain ES modules in `src/`. Pure logic (PID parsing, alert engine, trip summary, drift, simulator, sync) is separated from browser glue (Web Bluetooth, IndexedDB, DOM) so it runs under `node --test`. Hosted on GitHub Pages; trip data goes to a separate private repo through GitHub's contents API.

**Tech Stack:** Vanilla JS (ES modules), Web Bluetooth (Bluefy), IndexedDB, uPlot 1.6.30 from cdnjs, Node's built-in test runner. No framework, no build step, no npm dependencies.

**Spec:** `docs/specs/2026-11-29-4runner-monitor-design.md`

## Global Constraints

- Runs in Bluefy on iPhone (Web Bluetooth); Trends must also work in desktop Safari/Chrome with no Bluetooth.
- HTTPS hosting via GitHub Pages; code repo public, **no trip data in it**.
- Trip data only in private repo `4runner-data`, one JSON file per trip, written with `fetch` to `PUT /repos/{owner}/{repo}/contents/trips/{id}.json`.
- GitHub token: fine-grained, scoped to `4runner-data` only, kept in `localStorage` on each device, never committed or logged.
- Never send any OBD command that changes vehicle state: allowed modes are `01`, `03`, `21` (read) and `AT` setup commands only. No `04` (clear codes).
- Temperatures shown in °F, voltage in V, trims in %.
- Alert and drift limits live only in `src/rules.js` as data.
- Screen wake lock while connected. Alerts are a full-width banner plus chime; Alert level repeats the chime until acknowledged.
- Look: dark, high-contrast instrument-cluster style; 4 big gauges (ATF, coolant, voltage, fuel trims) plus status strip; one responsive page.

## Review Focus

1. **Adapter drops mid-drive** (ignition off or Bluetooth hiccup): samples already taken must survive and the trip must close and summarize, not vanish. → Task 4 test `closeTrip keeps samples after disconnect`.
2. **Adapter answers `NO DATA`, `?`, `STOPPED` or garbage** for a PID: the value must be `null` and must never trigger or clear an alert. → Task 2 test `parse returns null on non-data replies`, Task 1 test `null readings never alert`.
3. **Cold start:** coolant at 60 °F and big fuel trims in open loop must not alert. → Task 1 test `context gates block cold-start alerts`.
4. **No signal at trip end:** upload fails; trip stays queued and uploads on next open. → Task 4 test `failed upload stays queued`.
5. **Few trips:** with fewer than 15 trip summaries, drift reports nothing. → Task 3 test `drift silent under 15 trips`.

---

### Task 1: Project scaffold, rules table and alert engine

**Files:**
- Create: `package.json` (`{"type":"module","scripts":{"test":"node --test tests/"}}`), `.gitignore`, `src/rules.js`, `src/alerts.js`
- Test: `tests/alerts.test.js`

**Interfaces:**
- Produces: `Sample` object shape used by every later task:
  `{ t: number /*ms*/, coolantF, atfF, rpm, mph, load, throttle, iatF, maf, stft1, ltft1, stft2, ltft2, volts, closedLoop: boolean|null, mil: boolean|null, dtcs: string[]|null }` — any reading may be `null`.
- Produces: `ALERT_RULES` (array) and `DRIFT_RULES` (array) from `src/rules.js`.
- Produces: `createAlertEngine(rules = ALERT_RULES) -> { update(sample: Sample): Alert[] }` where `Alert = { id: string, level: 'watch'|'alert'|'critical', message: string, value: number|string }`. `update` returns the currently active alerts.

`ALERT_RULES` entries: `{ id, level, metric: (s) => number|null, test: (v) => boolean, sustainMs, when: (s, ctx) => boolean, message: (v) => string }`. `ctx` carries `{ engineRunningMs, warm }` the engine derives (`warm` = coolant ≥ 170 °F; `engineRunningMs` = time since rpm first > 400). Values from the spec:

| id | level | test | sustain | when |
|---|---|---|---|---|
| coolant-watch | watch | > 215 | 30 s | warm |
| coolant-alert | alert | > 225 | 10 s | warm |
| atf-watch | watch | > 220 | 60 s | always |
| atf-alert | alert | > 230 | 30 s | always |
| atf-critical | critical | > 250 | 0 | always |
| charge-watch | watch | < 13.6 | 60 s | rpm > 400 and engineRunningMs > 60 s |
| charge-alert | alert | < 13.5 or > 14.8 | 30 s | same |
| battery-keyon-watch | watch | < 12.4 | 0 | rpm == 0 or null, before engine start |
| battery-keyon-alert | alert | < 12.2 | 0 | same |
| trim-b1-watch / trim-b2-watch | watch | abs(stft+ltft) > 10 | 120 s | warm and closedLoop |
| trim-b1-alert / trim-b2-alert | alert | abs(stft+ltft) > 15 | 60 s | warm and closedLoop |
| idle-watch | watch | rpm > 900 | 60 s | warm and mph == 0 |
| idle-alert | alert | rpm > 1000 | 60 s | warm and mph == 0 |
| mil | alert | mil true or new DTC vs. first seen list | 0 | always |

Messages are plain words with the value and the action, e.g. `Transmission fluid hot: 236 °F. Ease off; pull over if it keeps climbing.`

- [ ] **Step 1: Write failing tests** in `tests/alerts.test.js` (feed timed sample sequences built with a small `seq(startSample, changes, stepMs=1000)` helper inside the test):
  - `atf alert fires after 30 s above 230`: ATF 236 for 29 samples → no `atf-alert`; 31 samples → `atf-alert` active.
  - `atf critical fires immediately`: one sample at 252 → `atf-critical`.
  - `alert clears when reading recovers`: after `atf-alert`, ATF 200 → not active.
  - `context gates block cold-start alerts`: coolant 60, closedLoop false, stft1 20, ltft1 5 for 300 s → no alerts.
  - `null readings never alert`: ATF `null` for 300 s after 236 → `atf-alert` not active and the sustain timer resets.
  - `trim alert needs warm closed loop`: coolant 195, closedLoop true, stft1 12 + ltft1 5 for 61 s → `trim-b1-alert`.
  - `new DTC alerts`: dtcs `[]` then `['P0171']` → `mil` active, message contains `P0171`.
- [ ] **Step 2:** Run `npm test` → FAIL (module not found).
- [ ] **Step 3:** Implement `src/rules.js` and `createAlertEngine` in `src/alerts.js`. Engine keeps, per rule, the timestamp the condition first became true; a `null` metric or false `when` resets it.
- [ ] **Step 4:** Run `npm test` → PASS.
- [ ] **Step 5:** `git init`, commit `feat: alert rules and engine`.

---

### Task 2: PID requests, response parsing and demo simulator

**Files:**
- Create: `src/pids.js`, `src/sim.js`
- Test: `tests/pids.test.js`, `tests/sim.test.js`

**Interfaces:**
- Consumes: `Sample` (Task 1).
- Produces: `POLL: Array<{ key: keyof Sample, header: '7E0'|'7E1', cmd: string, parse: (bytes: number[]) => any }>` and `parseReply(text: string): number[]|null` (strips spaces, echo, `>`, response header and mode/PID bytes; returns data bytes, or `null` for `NO DATA`, `?`, `STOPPED`, `CAN ERROR`, `UNABLE TO CONNECT`, empty, or non-hex).
- Produces: `parseDtcs(text: string): string[]` for mode `03`.
- Produces: `simulateDrive({ durationS = 900, faults = [] }): Sample[]` (1 Hz). Faults: `'atf-hot'`, `'charging-low'`, `'lean-b1'`, `'dtc'`.

Standard formulas (convert °C→°F): coolant `0105` A−40; IAT `010F` A−40; RPM `010C` (256A+B)/4; speed `010D` A km/h → mph; load `0104` A·100/255; throttle `0111` A·100/255; MAF `0110` (256A+B)/100; trims `0106/0107/0108/0109` (A−128)·100/128; voltage `0142` (256A+B)/1000; fuel status `0103` closedLoop = (A & 0x02) != 0; MIL `0101` (A & 0x80) != 0.
ATF: header `7E1`, cmd `2182`, starting formula `(256A+B)/256 − 40` °C → °F. Mark it `// shortcut: ATF request and formula unverified, confirm against OBD Fusion's reading on the truck (Task 5 calibration).`

- [ ] **Step 1: Write failing tests:**
  - `parses coolant`: `parseReply('41 05 7B')` → `[0x7B]`; coolant parse → 123 °C → `253.4` °F (round to 1 decimal).
  - `parses rpm`: `'41 0C 0B B8'` → 750.
  - `parses voltage`: `'41 42 37 B4'` → 14.26.
  - `parses trims`: `'41 06 8A'` → 7.8.
  - `parse returns null on non-data replies`: each of `'NO DATA'`, `'?'`, `'STOPPED'`, `''`, `'CAN ERROR'` → `null`.
  - `parses DTCs`: `'43 01 71 00 00 00 00'` → `['P0171']`; `'43 00 00 00 00 00 00'` → `[]`.
  - `sim normal drive raises no alerts`: run `simulateDrive()` through `createAlertEngine()` → zero alerts after warm-up.
  - `sim faults raise their alerts`: `faults:['atf-hot']` → `atf-alert` seen; `'charging-low'` → `charge-alert`; `'lean-b1'` → `trim-b1-alert`; `'dtc'` → `mil`.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3:** Implement. Simulator: cold start at 60 °F coolant warming to 195 °F over ~8 min, idle/city/highway segments, ATF tracking 160–195 °F, voltage 14.1, trims ±3, open loop for the first 90 s; faults overlay after minute 10 (use `durationS` ≥ 900 in fault tests).
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5:** Commit `feat: PID parsing and drive simulator`.

---

### Task 3: Trip summary and drift detection

**Files:**
- Create: `src/trip.js`, `src/drift.js`; add `DRIFT_RULES` values to `src/rules.js`
- Test: `tests/trip.test.js`, `tests/drift.test.js`

**Interfaces:**
- Consumes: `Sample`, `simulateDrive`, `ALERT_RULES`.
- Produces: `summarizeTrip(samples: Sample[], alertsSeen: Alert[]): Summary` where `Summary = { id: string /* ISO start time */, start, end, miles, keyOnVolts, avgChargeVolts, warmupMin /* start to 190 °F, null if never */, peakCoolantF, peakAtfF, avgAtfF, idleTrimB1, idleTrimB2, cruiseTrimB1, cruiseTrimB2, warmIdleRpm, alerts: string[] /* alert ids */ }`. Idle = warm, mph 0; cruise = warm, closed loop, mph 45–75. Trim = mean of stft+ltft. Miles = integral of mph over time.
- Produces: `detectDrift(summaries: Summary[], rules = DRIFT_RULES): DriftFlag[]`, `DriftFlag = { metric, recent: number, baseline: number, message }`.
- Produces: `healthReport(summary: Summary, drift: DriftFlag[]): { ok: boolean, lines: string[] }`.

`DRIFT_RULES` (spec values): `ltft-ish` idle/cruise trims per bank, limit 4 points; `avgAtfF` 10 °F; `keyOnVolts` 0.2 V (flag on drop only); `peakCoolantF` 8 °F; `warmupMin` 25% (flag on increase only). Recent = mean of last 10 trips; baseline = mean of all earlier; needs ≥ 15 trips with that metric non-null.

- [ ] **Step 1: Write failing tests:**
  - `summary of sim drive`: `summarizeTrip(simulateDrive({durationS:1200}), [])` → `miles` > 5, `warmupMin` between 6 and 10, `peakAtfF` ≤ 200, `keyOnVolts` ≈ sim's key-on value.
  - `summary tolerates nulls`: samples with all ATF `null` → `avgAtfF === null`, no throw.
  - `drift silent under 15 trips`: 14 summaries with a big ATF jump → `[]`.
  - `drift flags ATF rise`: 10 trips avgAtf 175 then 10 at 188 → one flag, metric `avgAtfF`.
  - `drift ignores voltage rise`: keyOnVolts up 0.3 → no flag.
  - `health report all normal`: no alerts, no drift → `{ ok: true }`.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5:** Commit `feat: trip summaries, drift and health report`.

---

### Task 4: Local trip storage and GitHub sync

**Files:**
- Create: `src/store.js` (IndexedDB), `src/sync.js`
- Test: `tests/sync.test.js` (inject `fetch` and a plain in-memory store; IndexedDB itself is verified in the browser in Task 5)

**Interfaces:**
- Produces (`store.js`, browser only): `openStore(): Promise<Store>`; `Store = { addSample(tripId, Sample), getSamples(tripId): Sample[], putTrip(tripRecord), listTrips(): TripRecord[], pendingUploads(): TripRecord[], markUploaded(id) }`. `TripRecord = { id, summary: Summary, uploaded: boolean }`. Samples are written one per poll so nothing is lost if the tab dies.
- Produces (`sync.js`): `closeTrip(store, tripId, alertsSeen): Promise<TripRecord>` (summarizes stored samples, saves record with `uploaded:false`); `uploadPending(store, cfg, fetchFn = fetch): Promise<{ uploaded: number, failed: number }>`; `fetchSummaries(cfg, fetchFn = fetch): Promise<Summary[]>` (lists `trips/` and reads each file's `summary`). `cfg = { owner, repo: '4runner-data', token }` read from `localStorage` key `monitor.github`.
- File content: `{ summary, samples }`, base64 of JSON, PUT with `message: 'trip <id>'`. A 422 "already exists" counts as uploaded.

- [ ] **Step 1: Write failing tests:**
  - `closeTrip keeps samples after disconnect`: add 300 sim samples to an in-memory store, call `closeTrip` without any further samples → record saved, `summary.miles` > 0.
  - `upload sends one PUT per pending trip` with fake `fetch` → URL `https://api.github.com/repos/me/4runner-data/contents/trips/<id>.json`, header `Authorization: Bearer <token>`, then `markUploaded`.
  - `failed upload stays queued`: fake fetch rejects → `failed: 1`, record still `uploaded:false`.
  - `existing file counts as uploaded`: fake 422 → `uploaded: 1`.
  - `token never in body or URL`: assert neither contains the token string.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3:** Implement. Make `closeTrip`/`uploadPending` take the store as a parameter so the test passes an in-memory object with the same methods.
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5:** Commit `feat: trip storage and GitHub sync`.

---

### Task 5: Bluetooth link and Drive screen

**Files:**
- Create: `src/obd.js`, `src/app.js`, `index.html` (markup + CSS tokens + both screens), `assets/chime.mp3` (short generated tone, or WebAudio beep instead of a file)
- Test: `tests/obd.test.js` (against a fake characteristic pair)

**Interfaces:**
- Consumes: `POLL`, `parseReply`, `parseDtcs`, `createAlertEngine`, `openStore`, `closeTrip`, `uploadPending`, `simulateDrive`.
- Produces: `connectCx(): Promise<Link>` using `navigator.bluetooth.requestDevice({ filters:[{ namePrefix:'OBDLink' }], optionalServices:[...] })`, then discovering the first service with a write and a notify characteristic. `Link = { send(cmd: string): Promise<string> /* resolves at '>' prompt, 2 s timeout → 'NO DATA' */, close(), onDisconnect(fn) }`. Init: `ATZ`, `ATE0`, `ATL0`, `ATS0`, `ATH0`, `ATSP6`. Switch header with `ATSH7E1` / `ATSH7E0` only when it changes.
- Produces: `createLinkFromChars(writeChar, notifyChar): Link` (the testable core `connectCx` wraps).

- [ ] **Step 1: Write failing tests** (`tests/obd.test.js`): fake chars that echo canned replies → `send('0105')` resolves `'41 05 7B'` once `'>'` arrives split across two notifications; `send` times out to `'NO DATA'` after 2 s (use a 50 ms timeout option in test); a command outside modes `01`/`03`/`21`/`AT` throws.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3:** Implement `obd.js`. In `app.js` wire the Drive screen: Connect button (or `?demo=1` / Demo button feeding `simulateDrive({faults})` at 1 Hz), poll loop over `POLL` ~1 Hz, DTC read at connect and every 5 min, store each sample, run alert engine, render gauges and banner, chime (WebAudio), wake lock, `onDisconnect` → `closeTrip` then `uploadPending`. Settings panel: GitHub owner + token fields saved to `localStorage`. Calibration readout: raw ATF bytes shown in a small debug line so the formula can be checked against OBD Fusion.
- [ ] **Step 4:** `npm test` → PASS. Then open `index.html?demo=1` via a local server in the browser pane at phone width (375 px); with `faults=atf-hot` confirm the banner and chime appear after minute 10 and clear when acknowledged.
- [ ] **Step 5:** Commit `feat: Bluetooth link and Drive screen`.

---

### Task 6: Trends screen and GitHub Pages deploy

**Files:**
- Modify: `index.html`, `src/app.js`
- Create: `README.md` (setup: Bluefy, token creation steps, calibration), `.github/` none needed (Pages from `main` root)

**Interfaces:**
- Consumes: `fetchSummaries`, `detectDrift`, `healthReport`, `DRIFT_RULES`, store `listTrips`.

- [ ] **Step 1:** Trends screen: latest health report card on top; one uPlot chart per drift metric (trip points, normal band shaded from `DRIFT_RULES`/alert limits); trip list with alert badges. Data = `fetchSummaries` merged with local `listTrips` (dedupe by `id`); with no token, local only. Layout: single column ≤ 700 px, two-column grid wider.
- [ ] **Step 2:** Verify in the browser pane: generate 20 demo trips (dev button in demo mode only, with a later ATF shift) → drift flag and health report appear; check at 375 px and 1280 px, light and dark both render the dark theme legibly.
- [ ] **Step 3:** Create public repo `4runner-monitor` and private repo `4runner-data` with `gh` (ask the user before creating them), push, enable Pages from `main` root, open the Pages URL and confirm it loads over HTTPS.
- [ ] **Step 4:** `npm test` → PASS. Commit `feat: trends screen, README` and push.

On-truck calibration (after the CX arrives, with the user): pair in Bluefy, compare ATF/coolant/voltage against OBD Fusion side by side, fix the ATF formula if needed, take one real drive, confirm the trip lands in `4runner-data`.
