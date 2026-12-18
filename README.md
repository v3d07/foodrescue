# FoodRescue (Card 4 — Burch SaaS Hackathon)

**Team:** VEUV — Vedad Muhić, Uroš Papaz, Vuk Đerić, Emin Grebić

Real-time surplus food rescue connecting restaurants, bakeries, cafés, shops, and canteens with neighbours, students, and night shelters—backed by **100% offline, explainable neural OCR** (**PP-OCRv4 via ONNX** + `tesseract.js` fallback) and deterministic allergen & use-by safety verification.

---

## Quick Start (100% Offline After Setup)

**Requirements:** Node.js `v22.5+` / `v24+` (uses Node's built-in `node:sqlite` — zero C++ compiler needed).

```bash
# 1. Install dependencies (one-time, online)
npm install

# 2. Download English + Bosnian OCR language packs into ./ocr-data/ (one-time, online)
npm run setup:ocr

# 3. Verify offline OCR language files exist locally
ls ocr-data/   # Should contain eng.traineddata.gz and bos.traineddata.gz

# 4. Pre-seed Official Mentor Sample Pack (runs real local OCR & caches by SHA-256 in SQLite)
npm run seed:pack

# 5. Launch server (100% offline — defaults to Sample Pack Mode at http://localhost:3000)
npm start
```

### Useful Commands
| Command | Purpose |
| :--- | :--- |
| `npm start` | Start Express API + SSE + mobile-first UI at `http://localhost:3000` using strictly the provided `sample-pack/` data. |
| `npm run reset` | Reset database cleanly from `sample-pack/` (`2026-12-18 19:30` clock, ~110 ms via SHA-256 OCR cache). |
| `npm run seed:pack` | Explicitly seed from `sample-pack/` (`donors.csv`, `collectors.csv`, `posts.csv`, `labels/P-301..P-320.png`). |
| `npm test` | Run the 14-test automated P0 safety, City Food Safety 2-hour handover rule, eligibility, anti-cheating, race-condition, privacy, restart-persistence, and 20-label sample-pack audit suite. |

---

## Official Sample-Pack Data & Demo Roles

FoodRescue runs strictly on the mentor-provided **`sample-pack/`** dataset (zero synthetic/generated sample records):

- **Donors (`donors.csv`):** 6 local businesses (`Crumb and Co Bakery`, `Little Lisbon Kitchen`, `Greenway Market`, `Sato Noodle Bar`, `Mill Street Deli`, `Campus Canteen`) with closing times (`20:15`–`22:00`).
- **Collectors (`collectors.csv`):** 6 collectors (`K-01 Northside Night Shelter`, `K-02 Tariq Osei`, `K-03 Student Union Pantry`, `K-04 Mira Kowalski`, `K-05 St Brigid's Family Hub`, `K-06 Jamal Reed`) with strict allergen avoidance rules.
- **Posts & Labels (`posts.csv` + `labels/P-301..P-320.png`):** All 20 surplus food posts analyzed via real offline local OCR (no CSV duplicates the label text).
- **Transparent Clock:** Defaults to the pack's reference time (`2026-12-18 19:30`, `Europe/Sarajevo`) shown in a persistent amber banner with a 1-click **"Return to live Sarajevo clock"** button.

**Four Views + Developer Options in One App:**
- **Explore (Collector / Shelter):** Displays real mentor/uploaded label photos on every card; filters by collector allergen profile, area, van-run cutoff (`21:00`), and portions goal (`30` beds); enforces the **City Food Safety 2-Hour Handover Rule** on cooked meals & ready-to-eat food made on site (sorting by earliest effective cutoff, e.g. `P-301` capped at `20:10`, and blocking `>2h` items regardless of use-by date); click any allergen, prepared-time, or use-by chip for bounding-box proof; reserve atomically with a perforated pickup ticket.
- **Donor (2-Step Post & Handover):** Upload a real label photo + optional dish photo (or test offline OCR on `P-301.png`, `P-307.png`, or `P-318.png`), toggle `Made on site`, and confirm incoming live SSE reservations idempotently (with strict 2-hour handover enforcement).
- **Human Review (`check by hand`):** Inspect and resolve held listings (unclear handwritten dates, garbled `Prepared` timestamps like `P-315`'s `202G`, missing pickup end time on `P-317`, `"2-3 trays"` non-numeric quantity, possible duplicates like `P-314`) with an immutable before/after audit trail and optimistic version locking.
- **CSR Sponsor & City Spot-Check Log:** Live `SQL COUNT(*)` privacy-safe Verified Handover Ledger for the locked **300 KM/month** Corporate CSR pilot hypothesis (5-location scoped), paired with the **City Food Safety Office Spot-Check Log** showing `≤120 min` handover compliance proof and 1-click label verification.
- **Developer Options (`Demo tools` → gear menu):** Toggle **Developer OCR Mode** for inline OCR telemetry bars on every card, or open the **Full OCR Data Explorer** (`/api/listings?full=1`) to inspect raw OCR text, per-line confidences, interactive pixel bounding boxes, rule findings, active holds, and copyable JSON across all listings.

---

## Relational Data Model (10 Domain Tables + OCR Cache)

All tables enforce `PRAGMA foreign_keys = ON`, `PRAGMA journal_mode = WAL`, and synchronous `BEGIN IMMEDIATE` atomic transactions (`src/db.js`):

```text
+------------------+       +------------------+       +---------------------+
|    sponsors      |1     *|      donors      |1     *|      locations      |
|------------------|------>|------------------|------>|---------------------|
| PK id            |       | PK id            |       | PK id               |
|    name          |       | FK sponsor_id    |       | FK donor_id         |
|    monthly_fee_km|       |    external_code |       |    address          |
|    max_locations |       |    name, type    |       |    neighbourhood    |
+------------------+       +------------------+       |    closes_at (HH:MM)|
                                   |1                 +---------------------+
                                   |                             |1
                                   v *                           v *
                         +-------------------------------------------+
                         |                 listings                  |
                         |-------------------------------------------|
                         | PK id, external_code                      |
                         | FK donor_id, location_id                  |
                         | FK duplicate_of_listing_id (nullable)     |
                         |    item_name, label_item_name, food_type  |
                         |    quantity_raw, total_quantity (null OK) |
                         |    available_quantity (null OK), unit     |
                         |    pickup_from, pickup_until (null OK)    |
                         |    status (DRAFT|HOLD_CHECK_BY_HAND|      |
                         |            PUBLISHED|CLAIMED|EXPIRED)     |
                         |    use_by_date, best_before_date          |
                         |    prepared_at_raw, prepared_at_iso       |
                         |    made_on_site, food_photo_path          |
                         |    contains_allergens_json, may_contain.. |
                         +-------------------------------------------+
                           |1             |1                  |1
                           v *            v *                 v *
                  +---------------+ +---------------+ +-------------------+
                  | label_uploads | | human_reviews | |   reservations    |
                  |---------------| |---------------| |-------------------|
                  | PK id         | | PK id         | | PK id             |
                  | FK listing_id | | FK listing_id | | FK listing_id     |
                  |    sha256     | |    reviewer   | | FK collector_id --+---> [collectors]
                  |    ocr_lines  | |    action     | |    qty_reserved   |
                  |    confidence | |    changes_js | |    claim_code     |
                  +---------------+ |    evidence   | |    status         |
                         |1         +---------------+ +-------------------+
                         v *                                  |1
                  +---------------+                           v 0..1 (UNIQUE)
                  |label_findings |                   +-------------------+
                  |---------------|                   |    collections    |
                  | PK id         |                   |-------------------|
                  | FK upload_id  |                   | PK id             |
                  |    type/value |                   | UK reservation_id |
                  |    status     |                   | FK listing/donor/ |
                  |    excerpt    |                   |    sponsor_id     |
                  |    bbox_json  |                   |    confirmed_by   |
                  |    rule_id    |                   |    confirmed_at   |
                  +---------------+                   +-------------------+
```

*(Plus `ocr_cache` keyed by image `sha256` for instant repeat resets without bypassing fresh OCR on new/edited images, and `app_state` for active mode & Demo Clock.)*

---

## Plain-English Explanation of the Explainable AI Feature

Why does our label reader **never hallucinate or guess that food is safe**?

1. **Stage 1 — Local Neural Scene/Handwriting OCR (`src/ocr.js`):**
   - Auto-orients the photo and runs **PP-OCRv4 (offline ONNX via `@gutenye/ocr-node`)**, which accurately reads both printed supermarket/bakery/deli labels and cursive handwritten kitchen notes (`91%–99%` confidence across all 20 sample-pack labels).
   - Applies geometric same-row box merging so wide two-column label rows (`Use by:` + `19 Dec 2026`) combine cleanly while preserving exact original-image pixel bounding boxes. Falls back automatically to offline `tesseract.js` (`eng+bos`) if PP-OCRv4 returns empty.
2. **Stage 2 — Deterministic Bilingual Rule Engine (`src/rules.js`):**
   - **Zero black-box LLM guessing:** Every finding comes from explicit, auditable rules operating only on OCR line text and word confidences—never on filenames or post IDs.
   - **14 EU Allergens (EN + BCS):** Maps explicit allergen lines AND hidden ingredients (`cream → milk`, `tahini/sesame seeds → sesame`, `wheat flour → gluten`, `lješnjak → tree_nuts`, etc.) with negative-context guards (`coconut milk`, `peanut butter`, `rice flour`) and strict separation of **`CONTAINS`** vs **`MAY_CONTAIN`**.
   - **Safety Dates vs Quality Dates:** Separates `Use by` / `Upotrijebiti do` (safety) from `Best before` / `Najbolje upotrijebiti do` (quality).
   - **Fail-Safe `"check by hand"` Gates:** Leaves `use_by_date = null` and blocks publishing (`HTTP 422`) whenever a date is smudged/obscured (`18.12.202_`), missing, best-before-only, conflicting, earlier than the label's `Prepared` date, or below date-digit OCR confidence (`< 65%`).
   - **City Food Safety 2-Hour Rule (Prepared Time):** Strictly parses `Prepared` timestamps (`YYYY-MM-DD HH:MM`) without guessing garbled years (`202G` → `"check by hand"`). For cooked meals and ready-to-eat food made on site, enforces `handover <= prepared_at + 120 min` (overriding use-by date), clamps `pickup_until`, blocks impossible windows (`P-316`), and stamps immutable `minutes_since_prepared` proof on every confirmed handover for inspector spot checks.
   - **Silence Is Never Safety:** Even when a label says `"Allergens: none"`, the UI never says `"safe"` or `"allergen-free"`—it quotes the verbatim line alongside a mandatory caution notice.

---

## Official Hand-In Deliverables (All 5 Included)

1. **Working product in repo:** `src/`, `public/`, `test/`, `sample-pack/`
2. **One-page business plan:** [docs/BUSINESS.md](docs/BUSINESS.md)
3. **Team decision log & AI usage log:** [TEAM_LOG.md](TEAM_LOG.md), [docs/TEAM_LOG.md](docs/TEAM_LOG.md), [docs/AI_LOG.md](docs/AI_LOG.md)
4. **Testing & verification results:** [docs/TEST_RESULTS.md](docs/TEST_RESULTS.md)
5. **Four-minute pitch script:** [docs/PITCH.md](docs/PITCH.md)
6. **Tech stack log:** [docs/TECH_STACK.md](docs/TECH_STACK.md)
