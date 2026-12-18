# FoodRescue — 4-Minute Hackathon Pitch Script (240 Seconds)

**Team:** VEUV — Vedad Muhić, Uroš Papaz, Vuk Đerić, Emin Grebić

**Pre-Stage Setup (30 seconds before timer starts):**
- Run `npm start` (100% offline, `http://localhost:3000`, strictly official `sample-pack/` data).
- Open **Browser A** (Donor / Review / Sponsor) and **Browser B** (Collector, narrow mobile width `~390px`) side-by-side.
- Confirm the compact amber clock strip shows **`Demo clock: 2026-12-18 19:30`**.

---

## 0:00 – 0:25 | The Hook & Problem (25s)
**Spoken:**
> *"A bakery has one tray left and twenty minutes before closing. Who can pick it up?"*
>
> "Every night, bakeries, restaurants, and canteens throw away safe surplus food while neighbours, students, and night shelters right down the street need it. The hard part isn't posting leftovers—it's **speed and food safety**. If a night shelter has two residents with a peanut allergy—and the City Food Safety Office now enforces a strict 2-hour handover limit from preparation time—you cannot gamble on messy labels or an AI that guesses."

---

## 0:25 – 1:15 | Live Demo Part 1: Mobile Explore, 2-Hour Rule & Click-to-Trace Proof (50s)
**On-screen clicks (Browser B — Explore, `390px` mobile):**
1. Point out the compact mobile header, real mentor label photos on every card, and the first **Open Now** card (**`P-301 Chicken and rice`**, capped to **`19:30–20:10`** by the 2-hour rule with `40m left`) + **Reserve** button immediately visible above the fixed bottom nav bar.
2. Tap **`Prep 18:10 · 2h limit 20:10 · 40m left`** → **Split-Pane Evidence Inspector** opens on demand, highlighting the exact `"Prepared: 18 Dec 2026, 18:10"` bounding box on the handwritten label photo.
3. Expand **"Blocked for your allergens"** → show **`P-320 Peanut noodle salad`** automatically blocked for `K-01 Northside Night Shelter (Avoids: Peanuts)` on both UI and server (`422`), even though `posts.csv` has zero allergen columns.
4. Expand **"Closed, Expired, Held, or Claimed"** → show **`P-318 Cheddar slices`** (`EXPIRED 2026-12-17`) AND the **6 cooked/ready-to-eat items auto-blocked by the City Food Safety 2-hour rule** (`P-305`, `P-307`, `P-308`, `P-310`, `P-319` past 2h, plus `P-316` whose `19:50` 2h limit expires before its `20:00` pickup window), while exempt baked goods (`P-302`, `P-311`) stay open.

**Spoken:**
> "Look at Ines at Northside Night Shelter on a phone. She immediately sees what's legally open right now—starting with Little Lisbon's Chicken and Rice, whose window is automatically capped to 20:10 under the City Food Safety Office's 2-hour rule. Our offline neural OCR (`PP-OCRv4`) read all 20 mentor labels—including cursive handwritten kitchen cards—with zero cloud APIs. Peanut dishes, yesterday's cheddar, and all six cooked or ready-to-eat batches past their 2-hour limit are blocked server-side, and tapping any chip highlights the exact line on the original label photo."

---

## 1:15 – 2:10 | Live Demo Part 2: "Check by Hand" Safety Gate & Human Review (55s)
**On-screen clicks (Browser A — Donor → Review):**
1. In **Donor** tab, click **"Test P-301.png (2h Valid)"** *(reads `Prepared: 2026-12-18 18:10`, `Use by: 2026-12-19`, `Celery`)*, then click **"Test P-307.png (>2h Blocked)"** *(reads `17:00` prep cleanly and blocks Publish under the 2-hour rule despite tomorrow's use-by date)*.
2. Click **Review** tab → show the 3 mentor-pack holds: **`P-317`** (blank `pickup_until`), **`P-315`** (non-numeric `"2-3 trays"` **plus** `[prepared_at]` hold because cursive OCR read `"202G"`—never guessed!), and **`P-314`** (duplicate of `P-303`).
3. On **`P-317` (Grilled sardines)**, enter Reviewer Name, verified `pickup_until` (`21:00`), and evidence note → click **Save Verified Evidence**.
4. Expand **Immutable Review Audit Trail** → show the exact `before → after` diff (and optionally flash **Demo tools → Open Full OCR Data Explorer** if judges want to see all 20 raw OCR payloads and bounding boxes).

**Spoken:**
> "Whenever anything is missing, ambiguous, contradictory, or garbled—like Sato's cursive year `'202G'` on Fried Rice (`P-315`), Little Lisbon's missing pickup end time (`P-317`), or Crumb & Co's duplicate cinnamon buns (`P-314`)—FoodRescue refuses to guess, says **'check by hand,'** and enforces field-scoped holds on the server. A reviewer verifies the physical label, logs an evidence note, and our immutable audit trail records the exact before-and-after diff with optimistic version locking."

---

## 2:10 – 2:55 | Live Demo Part 3: Live Two-Browser Reserve, 2-Hour Handover Gate & Spot-Check Log (45s)
**On-screen clicks (Browser B ↔ Browser A):**
1. In **Browser B**, tap **Reserve** on **`P-301 Chicken and rice`** → confirm quantity `1` in the perforated ticket sheet → point to **My Pickups** showing persistent claim code `#FR-XXXX`.
2. Switch to **Browser A (Donor)** → incoming reservation appeared **live over SSE without refreshing**.
3. *(Optional 8-second twist punchline)* Open **Demo tools**, set clock to **`2026-12-18 20:11`** (1 minute past the 2h limit), click **Confirm Handover** → server blocks it (`422 TWO_HOUR_HANDOVER_EXPIRED`). Set clock back to **`2026-12-18 20:05`** → click **Confirm Handover** twice → *"Already confirmed — counted once."*
4. Click **Sponsor** tab → show **Confirmed Handovers** incremented `0 → 1` (5-location scoped, zero recipient names or claim codes) AND scroll to **City Food Safety Spot-Check Log (2-Hour Rule)** showing `P-301` handed over at **`115 min / 120m`** with 1-click label proof + `6` batches auto-blocked.

**Spoken:**
> "Reserving runs inside an atomic SQLite `BEGIN IMMEDIATE` transaction with an idempotency key—two collectors racing for the last portion get `201` and `409 Just claimed`. Even after a valid reservation, if pickup slips past the 2-hour mark, handover is blocked on the server. Confirmed handovers stamp immutable elapsed-time proof straight into our City Food Safety Spot-Check Log and privacy-safe CSR Sponsor Ledger."

---

## 2:55 – 3:40 | Business Model & Pilot Validation (45s)
**Spoken:**
> "So who pays? Not bakeries, and never shelters—both use FoodRescue **free**.
>
> **For 300 KM/month, FoodRescue turns a Sarajevo company's CSR budget into a database-verified monthly ledger of local restaurant surplus handed safely to shelters and neighbours—without the sponsor ever touching food or logistics.**
>
> And with City Food Safety spot checks starting this week, that same photo-backed audit trail protects both donors and sponsors from compliance risk. The 300 KM/month covering up to 5 Sarajevo locations is our pilot hypothesis—zero fabricated partners or CO₂ stats. Next week we interview 8–10 CSR leads at Sarajevo banks, telcos, and IT firms using this live ledger to test 200, 300, and 500 KM tiers and request a non-binding 60-day pilot LOI."

---

## 3:40 – 4:00 | Testing Proof & Close (20s)
**Spoken:**
> "Everything runs 100% locally and offline on the official sample pack. We verified allergens, the City Food Safety 2-hour rule, corrupt uploads, stock overbooking, concurrency, privacy, and restart persistence with **14/14 automated integration tests** and a **20/20 sample-pack OCR audit**. Thank you—we're ready for your questions!"

---

## 60-Second Emergency Fallback Demo (If Stage Time Is Cut Short)
1. **0:00–0:15:** Hook + show Browser B (`K-01`) **`P-301` Open Now** card above the fold (`19:30–20:10`, 2h cap) → tap **`Prep 18:10`** to flash the highlighted bounding box, and point to 6 auto-blocked `>2h` items.
2. **0:15–0:30:** Reserve `P-301` (shows persistent `#FR-XXXX` in **My Pickups**) → switch to Browser A **Donor** → tap **Confirm Handover** twice → show **Sponsor** tab (`0 → 1`) + **City Food Safety Spot-Check Log** (`≤120m` proof, privacy-safe).
3. **0:30–0:45:** Click **Review** tab → show `P-314` (duplicate), `P-315` (`"2-3 trays"` + unparsed `"202G"` prepared time), and `P-317` (missing end time) held for `"check by hand"` with immutable audit trail.
4. **0:45–1:00:** Deliver the 300 KM/month Corporate CSR one-sentence sponsor pitch + 60-day pilot validation ask.
