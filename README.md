# 4Runner Monitor

Live OBD-II gauges, alerts, trip logging and trend/drift analysis for a 2020 Toyota 4Runner. A static web app: no build step, no dependencies. Opened in **Bluefy** on iPhone (Web Bluetooth) with an **OBDLink CX** (BLE) adapter. Trends also open in any desktop browser.

## iPhone setup (once)
1. Install **Bluefy** from the App Store (Safari has no Web Bluetooth).
2. Open the site URL in Bluefy; bookmark it / add to Home Screen.
3. Create a GitHub fine-grained token: GitHub → Settings → Developer settings → Fine-grained tokens → Generate. Repository access: **only `4runner-data`**. Permission: **Contents: Read and write**.
4. In the app: Settings → enter your GitHub username and the token → Save. The token stays in this device's localStorage only. Repeat on the Mac to see trends there.

## Using it
- **Drive** tab: Connect (pairs the CX), phone on the dash, screen stays on. Alerts show as a banner with a chime; tap OK to acknowledge. A trip ends when the adapter disconnects (ignition off) or you tap End trip; it then uploads to `4runner-data` (queued and retried if there is no signal).
- **Demo**: add `?demo=1` to the URL, optionally `&faults=atf-hot,charging-low,lean-b1,dtc&speed=60`. Demo trips are never stored or uploaded.
- **Trends** tab: health report, one chart per drift metric (shaded band = earlier average ± drift limit), trip list. Drift needs 15+ trips.

## Calibration (first time with the truck)
The Toyota ATF temperature request (`7E1` / `2182`) and its formula are unverified. A small debug line on the Drive screen shows the raw ATF reply. Compare ATF, coolant and voltage with OBD Fusion side by side, fix the formula in `src/pids.js`, then take a real drive and confirm the trip lands in `4runner-data`. The CX's BLE service list in `src/obd.js` is also a guess until first pairing.

## Tuning
All alert and drift limits are data in `src/rules.js`. Only read modes `01`, `03`, `21` and `AT` setup commands are ever sent.

## Tests
`npm test` (Node's built-in runner).
