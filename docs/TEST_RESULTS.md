# FoodRescue — Testing & Verification Results

**Team:** VEUV — Vedad Muhić, Uroš Papaz, Vuk Đerić, Emin Grebić

## Section 1: Automated Tests Executed After Final Hardening

**Command Executed:** `npm test` (`node test/integration.test.js` — runs with isolated temp `DB_PATH` & `UPLOADS_DIR`, zero repo pollution)  
**Dataset:** Strictly the official mentor-provided `sample-pack/` (`donors.csv`, `collectors.csv`, `posts.csv`, `labels/P-301..P-320.png`) — zero synthetic donor/listing records.  
**Environment:** Windows, Node.js `v24.11.1`, built-in `node:sqlite`, offline **PP-OCRv4 (ONNX via `@gutenye/ocr-node`)** + offline `tesseract.js` fallback, real Express HTTP server.  
**Last Run Timestamp (UTC):** `2026-12-18T11:17:18Z`  
**Overall Result:** **14 / 14 PASSED, 0 FAILED**

| ID | Input | Expected Result | Actual Result | Executed | Status |
| :--- | :--- | :--- | :--- | :---: | :---: |
| **T-01** | Auto-seed from `sample-pack/` (`donors.csv`, `collectors.csv`, `posts.csv`, `labels/P-301..P-320.png`) | 20/20 exact dates & allergens; `P-318` expired, `P-308` today+chilled, `P-314` dup, `P-315` non-numeric, `P-317` blank end | 20/20 exact dates & allergens; held=`[P-314, P-315, P-317]` (209 ms) | YES | PASS |
| **T-02** | `POST /api/labels/analyze?fresh=1` with `sample-pack/labels/P-308.png` | Normalized `original_filename="P-308.png"`; extracts `gluten`, `milk`, `mustard`, `2026-12-18`; every finding has bbox & `rule_id` | 10 traceable findings, `original_filename="P-308.png"` (5279 ms) | YES | PASS |
| **T-03** | Upload `P-308.png` under random UUID filename + `P-316.png` under neutral filename | UUID copy matches identically; `P-316` outputs `sesame` + `2026-12-19` (NOT `milk`/`mustard`) | UUID copy matched; neutral `P-316` extracted `sesame` + `2026-12-19` (10319 ms) | YES | PASS |
| **T-04** | Upload handwritten `P-307.png` fresh; attempt `POST /publish` on held `P-317` | `P-307` reads `2026-12-19` + `gluten/soybeans/sesame`; held `P-317` rejects `POST /publish` with `422` | `P-307` read cleanly (`2026-12-19`, `gluten/soybeans/sesame`); `P-317` publish blocked `422` (4369 ms) | YES | PASS |
| **T-05** | P0.1 unit checks on `analyzeOcrLines()`: same-line `"Contains: peanuts. Use by: 2026-12-22"`, contradiction `"Allergens: none. May contain peanuts."`, blank `"Allergens:"`, garbled `"sov"`, `"gluten-free bread, wheat sauce"`, missing-colon `"Prepared 18 Dec 2026, 18:10"`, Bosnian `CONTAINS` vs `MAY_CONTAIN` + `Najbolje upotrijebiti do` | All 6 multi-clause, contradiction, blank/garbled hold, span-masking, missing-colon, and Bosnian rules pass without guessing | All 6 P0.1 clause/contradiction/blank/garbled/span/Bosnian cases verified (10 ms) | YES | PASS |
| **T-06** | Create no-label listing (`labelUploadId: null`) -> fix date only -> test stale `expectedVersion` -> explicit separate allergen verify -> block `K-01` on `may_contain` -> resolve `P-317` | Date-only edit keeps no-label listing held; stale `expectedVersion` returns `409 STALE_REVIEW`; explicit allergen verify publishes; `may_contain` blocks `K-01` (`422`); `P-317` publishes with audit diff | No-label gate held until explicit allergen verify; stale review -> `409`; `may_contain` blocked `K-01` (`422`); `P-317` published (104 ms) | YES | PASS |
| **T-07** | Upload corrupt JPEG bytes (label & optional food photo); upload valid food photo; reuse bound `P-308` uploadId; stage `P-304.png` onto `P-307` (Gyoza) | Corrupt uploads return `422` with 0 leaked files; valid food photo returns `201`; bound upload returns `409`; staged replacement keeps `sesame` intact without auto-publishing | Corrupt -> `422` (0 files leaked); valid food photo -> `201`; bound reuse -> `409`; staged replacement kept `sesame` intact (847 ms) | YES | PASS |
| **T-08** | Subscribe to `GET /api/events` then `POST /api/listings` | `listing:created` with monotonic `id:` arrives in `< 3` seconds | SSE `listing:created` delivered with monotonic `id` for listing #22 (207 ms) | YES | PASS |
| **T-09** | Concurrent `Promise.all` reserve on `qty=1` listing + repeat `confirm-pickup` + replay `Idempotency-Key` on `P-302` | Race -> `[201, 409 "Just claimed"]`; repeat confirm returns `alreadyConfirmed=true` (`count=1`); `Idempotency-Key` replay returns `200 idempotentReplay=true` without double-decrementing | Race=`[201,409]`; confirm idempotent=`1`; `Idempotency-Key` replay kept stock at `6/8` (132 ms) | YES | PASS |
| **T-10** | Test `2027-02-31`, `20:00–18:00`, cross-donor location, stock overbooking on `P-315` (`3 -> reserve 1 -> resubmit 3`), late `21:31` `confirmPickup`, and next-day `P-302` reserve | All invalid dates/windows/cross-donor/overbooking/late-handover/next-day attempts rejected (`422`/`409`), while already-confirmed replay still returns `200` | Rejected `2027-02-31`, `20:00–18:00`, cross-donor, stock overbooking, late `confirmPickup` & next-day reserve (163 ms) | YES | PASS |
| **T-11** | `K-04` (avoids `milk`) reserves `P-309`; upload `P-313.png` (`Allergens: none`) | `K-04` rejected `422`; `P-313` shows mandatory non-safety caution (never `"allergen-free"` or `"safe"`) | `K-04` milk block -> `422`; `P-313` mandatory non-safety notice present (3752 ms) | YES | PASS |
| **T-12** | Measure `/api/state` byte size, fetch `/api/listings/:id/evidence`, confirm unsponsored `D-06` (`P-311`), check `21:31` `window_state`, check sponsor privacy | `/api/state < 45 KB`; `/evidence` returns `ocr_lines`; `D-06` excluded from sponsor total; zero `collector_name`/`claim_code` in sponsor ledger; `21:31` has `0` open | `/api/state=42.2 KB`; `/evidence` ok; `D-06` excluded; privacy clean; `21:31` open=`0` (23 ms) | YES | PASS |
| **T-13** | Close Express server & SQLite DB, restart on same DB file, re-query state | All listings, human review audit trail, reservations, and sponsor handover count=`1` persist | After restart: `totalHandovers=1`, review audit trail & `COLLECTED` reservation persisted (19 ms) | YES | PASS |
| **T-14** | City Food Safety Office 2-Hour Rule (Ruth Okoye twist): check `P-305`/`P-307`/`P-308`/`P-310`/`P-319` (`EXPIRED_2H`), `P-316` (`WINDOW_AFTER_2H_CUTOFF`), `P-302`/`P-309` exempt, `P-301` capped at `20:10` confirmed at `20:05` (`115m`) and blocked at `20:11` (`121m`) | All 6 >2h / window-impossible items blocked `422`; exempt categories untouched; `P-301` handover succeeds at `115 min` with Spot-Check Log proof and rejects `422 TWO_HOUR_HANDOVER_EXPIRED` at `121 min` | Blocked 5 `EXPIRED_2H` + `P-316` `WINDOW_AFTER_2H_CUTOFF`; `P-301` confirmed at `115m` & blocked at `121m` (`422`) (29 ms) | YES | PASS |

---

## Section 2: 20-Label Official Sample-Pack OCR Audit (PP-OCRv4)

- **Use-by dates:** **20 correct**, **0 wrong**, **0 withheld**
- **Declared allergen sets:** **20 correct**, **0 wrong**, **0 withheld**
- **Confidence range:** `91.2%` – `98.7%` across all 5 visual donor styles (printed bakery cards, supermarket barcodes, thermal deli receipts, blue canteen headers, and cursive lined kitchen notes).
- **Traps caught automatically (zero hardcoding):**
  - `P-318` (Cheddar slices): **`EXPIRED`** (`2026-12-17 < 2026-12-18`)
  - `P-308` (Ham & cheese sandwiches): **`USE TODAY`** (`2026-12-18`) + `"Keep chilled below 5 C."`
  - `P-314` (Cinnamon buns): **`HOLD_CHECK_BY_HAND`** (linked `duplicate_of_listing_id = #3` / `P-303`)
  - `P-315` (Fried rice): **`HOLD_CHECK_BY_HAND`** (raw `"2-3 trays"`, `available_quantity = null`, plus `gluten, eggs, soybeans`)
  - `P-317` (Grilled sardines): **`HOLD_CHECK_BY_HAND`** (blank `pickup_until`, donor closes `22:00`)
  - Hidden allergens caught: `P-309` (`cream -> milk`), `P-311` (`sesame seeds -> sesame`), `P-316` (`tahini -> sesame`), `P-320` (`peanuts, soy, gluten, sesame` — blocked for `K-01`).

---

## Section 3: Live Browser / Responsive Visual Verification

Executed via built-in browser verification against live `http://localhost:3000` (after redesign and mobile above-the-fold tuning):

- **Desktop (`1280 × 800`) — `PASS`:**
  - `0` console errors; `0` requests to AI-generated category photos; `200 OK` on `/`, `/styles.css`, `/app.js`, `/fonts/manrope-latin-{700,800}.woff2`, `/api/state`, `/api/events`, `/api/listings?full=1`, and all real `/uploads/*.png` mentor label photos.
  - Top bar `.topbar-inner` height = `64px`; zero horizontal overflow (`1264.8px <= 1280px`); Deep Pine `#feature-hero` and 3-column offer grid render the real framed label photos (`Label · P-3xx.png`, zero cropped text).
  - **Developer Options & Full OCR Data Explorer verified:** Enabling `Developer OCR Mode` under `Demo tools` displays the topbar `OCR Data` pill and inline dark-pine OCR telemetry bars on every card; opening **Full OCR Data Explorer** (`#dev-ocr-modal`) loads all 20 listings (`96.3%` avg conf, `151` findings, `3` holds), highlights selected OCR lines on the label image (e.g. `P-307` `L3: "Use by: 19 Dec 2026"`), and exposes raw OCR text, per-line bounding boxes, rule findings, and copyable JSON.
  - **City Food Safety 2-Hour Rule verified:** `P-301` (`Chicken and rice`, prepared `18:10`) featured with capped window `19:30–20:10 (2h cap)` and clickable `Prep 18:10 · 2h limit 20:10 · 40m left` chip highlighting the exact `PREPARED_AT` OCR bounding box; `P-305`, `P-307`, `P-308`, `P-310`, `P-316`, `P-319` automatically moved out of `Ready for pickup now`; `P-315` (`202G`) shows both `[prepared_at]` and `[quantity]` holds in Review; **City Food Safety Spot-Check Log** renders in Sponsor tab (`Compliant Handovers: 0`, `Auto-Blocked (>2h Old): 6`, `Held: Unclear Prep Time: 1`).
  - Interactive flows passed: Evidence Inspector, Pre-Reservation Confirmation Sheet, `My pickups` ticket drawer, 2-step `Donor` flow, `Review` held cards (`P-314`, `P-315`, `P-317`), and `Sponsor` privacy-safe ledger.
- **Mobile (`390 × 844`) — `PASS`:**
  - `.topbar-inner` height = `52px`; 1-line `.demo-clock-strip` = `25.5px` (total `<header>` = `78.3px`); zero horizontal overflow (`375.2px <= 390px`).
  - `#feature-hero` hidden on mobile; entire first offer card (`Lentil curry`, `P-310`, `top=348.2px`, `bottom=693.2px`) and its `Reserve` button (`bottom=680.4px`) sit **104.8 px above** the fixed `.mobile-bottom-nav` (`top=785.2px`).
  - Bottom nav icons clear of badges; zero-count badges (`Donor`, `Sponsor`) hidden.

---

## Section 4: Team Manual Rehearsal & Human Verification

| # | Manual Check (10-Minute Rehearsal) | Steps to Execute | Expected Behavior | Team Observation | Verified By |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **M-01** | Mobile `390 × 844` above-the-fold check | Open Chrome DevTools mobile view (`390 × 844`) at `http://localhost:3000`. | Compact 1-row header + fixed 4-tab bottom bar visible; first **Open Now** offer card (`P-301`) and **Reserve** button appear above the fold without scrolling. | Verified on mobile view (`390 × 844`): header, real label card, and `Reserve` button sit cleanly above the bottom nav bar. | Vuk Đerić, Uroš Papaz |
| **M-02** | Click-to-trace & Human-Override Inspector | Tap `Prep 18:10` / `Celery` on `P-301` or `Contains: Sesame` on `P-316`, then resolve `P-317` in Review and tap its proof chip. | Label chips highlight exact OCR bounding boxes; human-edited fields show **Human Verification Proof** (`before -> after`, reviewer, note). | Verified bounding-box highlighting on original label photos and human-override audit diff after Review save. | Vuk Đerić, Uroš Papaz |
| **M-03** | Review draft preservation across polling & SSE | Type values into `P-315` in Review tab, wait `>= 7` seconds while reserving a listing in Browser B. | Typed quantity, prepared time, reviewer name, note, focus, and scroll stay completely intact. | Verified typed Review draft fields stayed intact across polling and live SSE events. | Vuk Đerić, Uroš Papaz |
| **M-04** | Two-browser live sync, 2h handover rule, My Pickups & Sponsor privacy | Reserve `P-301` in Browser B -> test late handover block at `20:11` (`422`) -> set clock `20:05` -> confirm handover twice in Browser A -> inspect Sponsor tab & Spot-Check Log. | Claim code persists in **My Pickups** after reload; handover blocked at `20:11` (`121m`), counts once at `20:05` (`115m`); Sponsor tab shows `1 confirmed handover`, `5 / 5 sponsored locations`, City Spot-Check proof, and zero recipient names or claim codes. | Verified live SSE delivery, persistent pickup tickets, 2h handover enforcement, idempotent confirmation, and privacy-safe Sponsor & Spot-Check ledgers. | Vuk Đerić, Uroš Papaz |
| **M-05** | Real phone photo upload & corrupt file check | Upload a real phone photo of a handwritten label, and also try uploading a renamed `.txt` file as `.jpg`. | Real phone photo runs offline PP-OCRv4; corrupt `.jpg` shows clean inline `422` error without clearing typed donor fields or reusing an old upload. | Verified offline OCR upload and clean inline `422` rejection on corrupt file without losing form inputs. | Vuk Đerić, Uroš Papaz |
| **M-06** | Confirmed Reset Sample Pack | Open **Demo tools** -> click **Reset Sample Pack** -> confirm prompt. | Restores clean initial `sample-pack/` state (`~125 ms`). | Verified clean sample-pack reset after confirmation prompt. | Vuk Đerić, Uroš Papaz |
