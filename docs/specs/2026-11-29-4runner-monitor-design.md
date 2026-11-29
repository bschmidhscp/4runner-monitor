# 4Runner Monitor: Design

Date: 2026-11-29
Status: approved 2026-11-29

## Intent

Brian wants to know early when something on his 2020 4Runner SR5 (1GR-FE V6, A750F automatic, part-time 4WD, ~57k mi) starts going wrong, before it becomes a breakdown or a big bill. Two kinds of problems matter:

- **Acute:** something goes out of range while driving (ATF overheating while towing, charging failing, coolant climbing). He wants to be told right away.
- **Slow:** something drifts over weeks or months (fuel trims creeping lean, ATF running hotter, battery resting voltage sagging, warm-up getting slower). Known weak spots on this truck (water pump weeping at 80–100k, torque-converter shudder) show up this way first.

He wants it on his iPhone and on his Mac, and it should look good (a design plugin is installed for this).

## Goals

1. Live dashboard on the iPhone while driving, with alerts the moment a reading is out of range.
2. Every drive recorded automatically, without extra steps.
3. Trend view on the phone and the Mac: each key reading over time against its normal band, with drift flagged.
4. A short health report after each drive: "all normal" or what to look at and why.
5. Polished, glanceable, dark "instrument cluster" look that reads at arm's length in a moving truck.

## Non-goals

- Clearing trouble codes or sending any command that changes the vehicle's state.
- Alerts while the app isn't open (iOS doesn't allow it for this setup; see Constraints).
- Android, Windows, other vehicles.
- Importing OBD Fusion logs (possible later).

## Anti-goals (would make it a failure even if it works)

- **Crying wolf.** Alerts that fire on normal transients (cold start, a hill, a stoplight) will get ignored. Every alert must need a sustained reading and the right context.
- **Distraction.** Nothing that requires reading small text or tapping while driving.
- **Leaking his data.** Trip data must not be public.

## Constraints

- **iPhone, no paid Apple Developer account, so no native app.** Safari has no Web Bluetooth. The app runs in **Bluefy** (free App Store browser that implements Web Bluetooth).
- **Adapter: OBDLink CX** (Bluetooth Low Energy). The MX+ he ordered uses Apple-certified Bluetooth Classic and can't be reached from a web page, so it gets returned (window open until 2027-01-31).
- Web Bluetooth requires HTTPS hosting.
- Bluefy must be in the foreground with the screen on for live monitoring. Assumed usage: phone mounted on the dash during drives. The app holds a screen wake lock.
- iOS ignores the Vibration API; alerts are visual and audible.
- The CX arrives after the build starts, so the app needs a realistic **demo mode** (simulated truck data) for building and testing.

## Approaches considered

| Approach | Trade-off | Decision |
|---|---|---|
| **A. Web app in Bluefy + OBDLink CX** | Live data and alerts in something we build; free; works on phone and Mac. Alerts only while the page is open; needs the cheaper CX. | **Chosen.** Only option where our own app watches the truck live without Apple fees. |
| B. OBD Fusion + MX+ for live alarms, web app analyzes exported logs | Keeps the MX+ and a polished live app. Live part isn't ours; log export likely manual; alerts only after the trip. | Rejected: loses the real-time part he asked for. |
| C. Native iPhone app | Best experience, background alerts possible. Needs the $99/yr developer account, or reinstalling every 7 days. | Rejected: he won't pay for the account. |

## Design

### One web app, two modes

- **Drive** (phone, in Bluefy): connect to the CX, show live gauges, raise alerts, record the trip.
- **Trends** (phone or Mac, any browser): trip history, charts, health reports. Doesn't need Bluetooth.

Installed as a home-screen icon on the iPhone (Bluefy bookmark) and opened in a normal browser on the Mac.

### Live readings (poll about once a second)

Standard OBD-II: coolant temp, RPM, vehicle speed, engine load, throttle, intake air temp, MAF, short- and long-term fuel trim (bank 1 and bank 2), control-module voltage, fuel system status (open/closed loop), MIL status.
Toyota enhanced: **ATF temperature** (the most important reading for this truck). Exact request (ECU header and PID) to be confirmed on the truck.
Trouble codes: read at connect and every 5 minutes; any new code is an alert.

### Alert rules

Thresholds come from the Vehicle Profile baseline. Each rule has a level, a sustain time, and a context.

| Reading | Watch | Alert | Context |
|---|---|---|---|
| Coolant | > 215 °F for 30 s | > 225 °F for 10 s | engine warm |
| ATF | > 220 °F for 60 s | > 230 °F for 30 s; critical > 250 °F | any |
| Charging voltage | < 13.6 V for 60 s | < 13.5 or > 14.8 V for 30 s | engine running > 1 min |
| Battery at key-on (engine off) | < 12.4 V | < 12.2 V | before start |
| Fuel trim (STFT+LTFT, per bank) | beyond ±10% for 2 min | beyond ±15% for 1 min | warm, closed loop |
| Warm idle RPM | > 900 for 60 s | > 1,000 for 60 s | warm, speed 0 |
| New trouble code or MIL on | — | immediate | any |

Alert display: full-width colored banner with plain words ("Transmission fluid hot: 236 °F. Ease off; pull over if it keeps climbing."), a chime that repeats until acknowledged for Alert level, and a single chime for Watch.

### Trip recording and storage

- Samples stored on the phone (IndexedDB) during the drive, so a dropped connection or closed tab loses nothing.
- Trip ends when the adapter disconnects (ignition off) or he taps End. The app computes the trip summary then.
- **Sync:** a private GitHub repo (`4runner-data`) holds one JSON file per trip (summary plus 1 Hz samples), written with plain `fetch` calls to GitHub's contents API. Each device is set up once with a fine-grained GitHub token limited to that one repo. No new accounts, no server. Uploads that fail stay queued on the phone and retry at the next app open.

### Trend analysis

Per trip, compute: warm-idle and cruise fuel trims per bank, peak and average ATF, peak coolant, time from start to 190 °F, battery voltage at key-on, average charging voltage, warm idle RPM, miles driven (from speed).
Trend view: one chart per metric, with each trip as a point and the normal band shaded.
Drift detection: one rule for every metric: the average of the last 10 trips vs. the average of all earlier trips, flagged when the gap exceeds that metric's drift limit (long-term trim 4 points, ATF 10 °F, key-on voltage 0.2 V, coolant 8 °F, warm-up time 25%). Needs 15+ trips before it says anything.
Health report after each trip: the trip's alerts plus any drift flags, in plain words with what to check, or "all normal."

### Look

Dark, high-contrast instrument-cluster style. Phone: 4 big gauges (ATF, coolant, voltage, fuel trims) plus a status strip. One responsive page; on the Mac the same page simply gets more room for charts. Built with the installed design plugin's guidance.

### Build shape

No framework and no build step: one `index.html`, a few plain JavaScript modules, and one small charting library from a CDN. The alert rules and drift rules are plain data tables in one file, so tuning a limit is a one-line edit. The alert engine, trip summary and drift math get small tests run against the demo-mode data.

### Hosting

Code in a public GitHub repo with GitHub Pages (HTTPS). No trip data in it. Trip data only in the private data repo.

## Simplification pass (Ponytail, full level)

Cut or shrunk from the first draft, nothing he asked for removed:
- "Unstable idle" rule dropped (noisy, hard to tune); kept a plain high-idle limit.
- Per-metric drift models replaced by one rule with a per-metric limit.
- Separate Mac layout dropped; one responsive page.
- Trip-end guessing replaced by disconnect-or-tap.
- No app framework, server or build tooling.

Kept on purpose (Ponytail's "never cut" list): sustain times and context on every alert (calibration for real hardware), queued uploads so a dropped signal loses no trip (data loss), token stored only on his devices and scoped to one repo (security).

## Left to the builder

- Framework and chart library choices.
- OBDLink CX BLE service and characteristic discovery; ELM327/STN init sequence; request pacing.
- Exact Toyota ATF temperature request, verified against the truck.
- Demo-mode simulator: realistic drive profiles, including injected faults to test each alert.
- Trip-end detection details and upload retry.
