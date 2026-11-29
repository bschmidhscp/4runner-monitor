# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Primary: the owner of one 2020 Toyota 4Runner SR5 4x4** (4.0L V6 1GR-FE, 5-speed A750F automatic, part-time 4WD). Two situations:
  - **Driving:** phone mounted on the dash, the app open in Bluefy. They need to be told, at a glance, when something is going out of range, without reading small text or tapping while driving.
  - **At the desk:** on a Mac, working out what is changing over weeks and months, what work is likely needed, and when.
- **Their mechanic** (a shop or the dealer does the work, not the owner) receives what the app concludes. The owner wants a printout of the mechanic-relevant data to hand over.
- **Later, possibly other 4Runner owners**, if the tool proves itself. Not a current audience; see Capabilities and Constraints.

## Product Purpose

Catch problems early, before they become a breakdown or a big bill. There are two kinds of problem:

- **Acute:** something goes out of range while driving (transmission fluid overheating, charging failing, coolant climbing). The owner is told right away.
- **Slow:** something drifts over weeks or months (fuel trims creeping, the transmission running hotter, the battery sagging, warm-up getting slower).

It works like a diagnostic mechanic. It reads the driving data, the service record and Toyota's maintenance schedule together, and turns them into likely problems, likely repairs and timelines.

Success means the owner hears about a real problem early enough to act, is never alarmed by a normal transient, and walks into the shop knowing what to ask for and how urgent it is.

## Positioning

A generic OBD app shows readings. This one judges each reading against **this truck's own normal for the same conditions**: air temperature, engine load, speed and stop-and-go. Weather and driving style are therefore not mistaken for wear.

It also **fuses three sources** into one diagnosis:
- the condition-adjusted driving data
- the owner's service record
- Toyota's maintenance schedule for this exact model

It says what it is confident about and what it is not, with the evidence one click away. It is private by construction. It is read-only toward the vehicle, uses no account and runs no server.

## Operating Context

- **Hardware:** an OBDLink CX adapter, Bluetooth Low Energy, read by the web app through Web Bluetooth in the Bluefy browser on iPhone. Safari has no Web Bluetooth. The owner has no paid Apple Developer account, so there is no native app. The CX had not yet arrived when this was written; development uses demo mode with simulated data.
- **Trips:** a trip starts when the adapter connects and ends when the engine stops or the adapter drops. Samples are written to the phone as they arrive. Finished trips upload to a private GitHub repo (`4runner-data`) and stay queued without signal.
- **Service record:** lives as `service.json` in that private repo, with a copy on each device. The owner adds entries or marks items done in the app.
- **Driving profile:** daily commuting on paved roads, plus repeated short trips in freezing weather. Under Toyota's guide, the short cold trips are a "special operating condition" that calls for oil and filter every 5,000 miles or 6 months. No towing or regular dirt-road driving.
- **Repairs:** done by a shop or the dealer. The app's job is to say what work to ask for and how soon, not to give DIY procedures.

## Capabilities and Constraints

- **Live (Drive):**
  - A plain-language verdict with findings, projections (for example time to a temperature limit) and interpreted fuel trims.
  - A scale drawing of the truck with each system's status.
  - Sustained, context-gated alerts with a banner and a chime that repeats until acknowledged.
  - The screen stays awake.
- **Analysis (Diagnostics):**
  - Each measurement is modelled from trip conditions.
  - Real changes are dated to the trip where they began; declines toward a limit get a projected time window.
  - Signals are combined into diagnoses (thermostat versus water pump, battery versus alternator, one bank versus both).
  - Cases carry the likely repair, timeline, confidence and evidence.
  - A repair plan groups jobs into shop visits.
  - Everything drills down to the individual trip.
  - Driving-data findings need 10 trips first.
- **Maintenance:** intervals come from Toyota's Warranty & Maintenance Guide for the 2020 4Runner. "Not on record" is never treated as "not done".
- **Hard constraints:**
  - Only read commands are ever sent to the vehicle (OBD modes 01, 03, 21 and AT setup). Never clear codes or change vehicle state.
  - The code repo is public; trip and service data live only in the private data repo. The GitHub token is scoped to that one repo and stays on each device.
  - Static site on GitHub Pages: plain JavaScript modules, no framework, no build step, no npm dependencies.
  - Temperatures in °F, voltage in V, trims in %.
  - Alert and model limits live as data in one place.
- **Known unknowns (do not present as settled):**
  - The Toyota transmission fluid temperature request and its formula are unverified until calibrated against OBD Fusion on the truck. The adapter's Bluetooth service list is likewise unconfirmed.
  - Model sensitivity thresholds are starting guesses until real trips exist.
  - There is no repair-cost data, and none should be invented.
- **Requested, not built:**
  - A printout of mechanic-relevant data: findings, evidence, service history and recommended work.
- **Not yet implemented in the app:**
  - The oil interval should follow the short-cold-trip condition (5,000 mi or 6 months). The app currently uses the normal 10,000 mi or 12 months.
- **Future, undecided:**
  - Giving the tool to other owners. Today it is built around one truck (the drawing, the schedule, the single data repo). Sharing it would need per-owner vehicle setup and data, and must keep the same privacy model.

## Brand Commitments

- **Name in the interface:** "4Runner".
- **Voice:** plain, specific and calm. It says what is happening, what to do and how sure it is. No hype, no exclamation marks, no alarm without cause.
- **References the owner named as binding direction** (recorded here, not expanded):
  - Apple's interface quality and restraint
  - the Flighty app
  - "the space program, futuristic engineering", "this is your car's brain"
  - minimal, and must not look AI-generated or "vibecoded"

## Evidence on Hand

- **Owner's paper records, kept privately and not in this repo:**
  - dealer repair order and Toyota CPO 160-point inspection
  - Maryland safety inspection, which includes brake pad and rotor measurements
  - DC emissions inspection
  - the Toyota Warranty & Maintenance Guide and owner's manuals

  These were transcribed into `service.json` in the private data repo, without the VIN, plate, names or addresses.
- **Demo data** (invented, always labelled as such) exercises every feature. No real trips exist yet.
- **No testimonials, users, benchmarks or cost figures exist.** Do not fabricate them.

## Product Principles

1. **Conclusions first, evidence one click away.** Lead with what it means and what to do. Every conclusion must trace back to the data, record or schedule behind it.
2. **Never cry wolf.** Alerts and findings need sustained, condition-adjusted evidence. A normal transient (cold start, a hill, winter) is not a problem.
3. **Honest about certainty.** State confidence. Separate "not on record" from "not done", and measured from projected. Never invent data, costs or certainty.
4. **Glanceable on the road, deep at the desk.** Nothing that needs reading small text or tapping while driving. Full drill-down on the Mac.
5. **Read-only and private.** Never change the vehicle's state. The owner's data stays in the owner's private repo.

## Accessibility & Inclusion

- **Driving safety:** live alerts must be readable at arm's length in a moving vehicle, and acknowledgeable with one large target.
- **Motion:** honour reduced-motion preferences. Motion is never the only carrier of status.
- **Status color:** always paired with words (Action, Watch, Nominal).
