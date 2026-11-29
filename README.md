# 4Runner Monitor

Live OBD-II gauges, alerts, trip logging and trend/drift analysis for a 2020 Toyota 4Runner. A static web app: no build step, no dependencies. Opened in **Bluefy** on iPhone (Web Bluetooth) with an **OBDLink CX** (BLE) adapter. Trends also open in any desktop browser.

## iPhone setup (once)
1. Install **Bluefy** from the App Store (Safari has no Web Bluetooth).
2. Open the site URL in Bluefy; bookmark it / add to Home Screen.
3. Create a GitHub fine-grained token: GitHub → Settings → Developer settings → Fine-grained tokens → Generate. Repository access: **only `4runner-data`**. Permission: **Contents: Read and write**.
4. In the app: Settings → enter your GitHub username and the token → Save. The token stays in this device's localStorage only. Repeat on the Mac to see trends there.

## Using it
- **Drive** (phone): not a copy of the dash. It turns the readings into conclusions: one headline ("Everything looks normal" or the most important problem), then plain-language findings with what to do. Examples: ATF projected to hit its limit in N minutes, fuel trims interpreted per bank (leak vs MAF vs fuel pressure), warm-up pace against your usual, charging health, estimated mpg, trouble codes explained. Urgent alerts also show a banner and a repeating chime until you tap Got it.
- **Trips are automatic.** A trip starts when the adapter connects and ends 45 s after the engine stops or when the adapter drops. It then shows a debrief and uploads to `4runner-data` (queued and retried without signal). Bluefy needs one tap on Connect per drive unless it remembers the adapter, in which case the page reconnects by itself.
- **Diagnostics** (best on the Mac): a console that works like a mechanic. It reads three sources together: the driving data (each measurement modelled from the trip's air temperature, load and speed, so weather and driving style are not mistaken for wear), your service record, and Toyota's maintenance schedule.
  - **Diagnosis**: open cases, each with the likely problem, likely repair, a timeline, a confidence level and the evidence behind it (data, record, schedule, projection). It also infers from the record alone, for example battery age before the voltage shows a decline.
  - **Repair plan**: jobs grouped into shop visits on a countdown (next visit, the next mileage service, later). Work that can wait rides along with the next service, so it is one trip to the shop.
  - **Subsystems**: a status board (Nominal, Watch, Action) with the headline reading per system, and the signature plot with replay.
  - Everything is clickable: cases, jobs, tiles, evidence, chart points and trips open a detail sheet, and Back walks up the chain. Trips and all measurements live in the Telemetry archive.
- **Service record**: the app reads `service.json` from the private `4runner-data` repo (never the public code repo) and keeps a copy on each device. It combines the record with the intervals in Toyota's Warranty & Maintenance Guide for the 2020 4Runner and an odometer estimate (last reading plus tracked trip miles, or the truck's own odometer where the ECU reports it). That shows what is overdue, what is not on record, and what is coming, on the same timeline as the driving findings, with items due at the same mileage grouped as one visit. Findings that line up with a service are labelled, and a diagnosis notes what is or is not on record (for example no battery replacement or transmission fluid service). Add entries or tap Mark done in Trends, under Service.
- **Demo**: add `?demo=1`, optionally `&faults=atf-hot,charging-low,lean-b1,dtc&speed=60&history=1`. Demo data is never stored or uploaded.

## Calibration (first time with the truck)
The Toyota ATF temperature request (`7E1` / `2182`) and its formula are unverified. A small debug line on the Drive screen shows the raw ATF reply. Compare ATF, coolant and voltage with OBD Fusion side by side, fix the formula in `src/pids.js`, then take a real drive and confirm the trip lands in `4runner-data`. The CX's BLE service list in `src/obd.js` is also a guess until first pairing.

## Tuning
All alert and drift limits are data in `src/rules.js`. Only read modes `01`, `03`, `21` and `AT` setup commands are ever sent.

## Tests
`npm test` (Node's built-in runner).
