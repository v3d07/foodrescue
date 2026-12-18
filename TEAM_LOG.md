# FoodRescue — Team Decision Log

**Event:** Burch SaaS Hackathon (Sarajevo)  
**Challenge:** Card 4 — FoodRescue  
**Team:** VEUV  
**Team Members:** Vedad Muhić, Uroš Papaz, Vuk Đerić, Emin Grebić  
**Detailed AI Tool Usage Log:** See [docs/AI_LOG.md](docs/AI_LOG.md) *(root `TEAM_LOG.md` and `docs/TEAM_LOG.md` are kept identical so there is one canonical decision log).*

---

## Decision Log

| Time | Category | Decision | Options Considered | Reason / Trade-off | Decided By |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 09:16 | Process | Created `TEAM_LOG.md` at the start of the hackathon before writing code. | Writing the log at the end vs. maintaining live. | Prevents missing decisions or AI uses under time pressure and keeps evidence auditable. | Team |
| 09:25 | Business | Locked single payer to **Corporate CSR Budget (300 KM/month Sarajevo pilot hypothesis, up to 5 locations)**; donors & recipients stay 100% free. | Donor fee vs. city grant vs. corporate CSR subscription. | Removes onboarding friction for bakeries/shelters, avoids slow municipal procurement, and ties our privacy-safe verified handover ledger directly to CSR value. | Team |
| 09:40 | Database | Used Node 24 built-in **`node:sqlite` (`DatabaseSync`)** with `PRAGMA foreign_keys = ON`, WAL mode, `BEGIN IMMEDIATE` atomic locks, and compatible migrations. | `better-sqlite3` vs. `node:sqlite` vs. in-memory/NoSQL. | Host machine runs Node `v24.11.1` without Python/C++ build tools; `node:sqlite` provides full ACID concurrency (`201`/`409`) and restart persistence with zero native build fragility. | Engineering |
| 09:48 | Architecture | Single Express server (`localhost:3000`) serving REST API, monotonic-ID **SSE (`/api/events`)** + polling fallback, slim `/api/state` + on-demand `/evidence`, and zero-build mobile-first UI. | Separate SPA bundler + API vs. single Express server. | Zero CORS or bundler breakage, one command to launch, compact mobile UI above the fold, and simple codebase every teammate can explain. | Engineering |
| 10:18 | Data Purity | Removed all synthetic Sarajevo demo records and generated PNGs so the app, DB, and tests run **strictly on the mentor-provided `sample-pack/` data**. | Dual-mode (synthetic Sarajevo + sample-pack) vs. sample-pack only. | Keeps every record 100% grounded in the official provided dataset with zero invented sample records or synthetic images. | Team |
| 10:42 | AI / OCR | Upgraded primary offline OCR to **PP-OCRv4 (offline ONNX via `@gutenye/ocr-node`)** with geometric same-row box merging + offline `tesseract.js` fallback. | Tuning `tesseract.js` (`fast`/`best`) vs. Windows WinRT OCR vs. offline PP-OCRv4 ONNX. | Team caught cursive misreads on `P-307.png` and similar kitchen cards. Benchmarked all 3 offline engines; PP-OCRv4 improved accuracy to **20/20 exact dates & allergens (`91.2%–98.7%` conf)** completely offline with exact pixel bounding boxes. | Team / Engineering |
| 10:55 | Hardening (QA Audit) | Implemented all P0 safety/integrity fixes from teammate's QA audit: clause-by-clause extraction (no early `continue`), contradiction/blank/garbled allergen holds, field-scoped review holds, optimistic `version` locking + surgical draft preservation, staged replacement comparison, corrupt-upload `422` validation, centralized eligibility & handover guards, stock-committed math, idempotent reserve retries, slim `/api/state`, and sponsor 5-location scoping + privacy (no recipient name/claim code). | Ship baseline MVP vs. harden all P0 safety & concurrency gaps. | Closed real red-team failure modes (e.g., same-line `"Contains: peanuts. Use by: ..."` drop, review draft wipe on 3s polling, stock overbooking, late handover confirmation, and sponsor privacy leaks) while keeping the codebase small and explainable. | Team / Engineering |
| 11:30 | Visual / UX Redesign | Redesigned UI with *Save a Meal* × *Vishak.ba* warm-editorial palette (`#103F35` Deep Pine, `#FAF8EF` Warm Ivory, `#E6EFDE` Soft Sage, `#FFBB64` Warm Apricot), self-hosted offline **Manrope** WOFF2 fonts (`latin` + `latin-ext`), optional separate donor food photo upload (`POST /api/food-photos` + `food_photo_path`), perforated pickup tickets, Pre-Reservation Confirmation Sheet, 2-step Donor Flow, and fixed mobile bottom navigation. | Keep dense utility dashboard vs. visual redesign while preserving all P0 safety guarantees. | Makes FoodRescue welcoming and trustworthy with zero emojis, zero remote CDN requests, full desktop/mobile browser verification (`1280×800` & `390×844`), and the entire first card + `Reserve` button comfortably above the fold on mobile. | Team / Engineering |
| 11:50 | Media Authenticity & Dev OCR Tools | Removed all AI-generated food category photos so offer cards and the feature hero display the **actual uploaded/mentor label photos** (`object-fit: contain`, clickable for proof), and added **Developer Options** under `Demo tools` (`Developer OCR Mode` inline telemetry toggle + **Full OCR Data Explorer** modal backed by `/api/listings?full=1`). | AI-generated placeholder food photos vs. real label photos + opt-in developer OCR explorer. | Keeps every visible image 100% authentic to the mentor `sample-pack/` labels (zero synthetic visuals) while giving judges and developers 1-click access to raw OCR text, per-line confidences, pixel bounding boxes, rule findings, holds, and copyable JSON for every listing without cluttering `/api/state` or the default collector UI. | Team |
| 12:15 | Food Safety Twist (2-Hour Rule) | Implemented the City Food Safety Office (Ruth Okoye) 2-hour rule: cooked meals & ready-to-eat food made on site must be handed over within **120 minutes** of the preparation time on the label (overrides use-by date), enforced across OCR parsing, publish, reserve, and handover confirmation, with field-scoped `prepared_at` `"check by hand"` holds on unclear/missing times (never guessing `P-315`'s `202G`) and an inspector-ready **Spot-Check Compliance Log**. | UI-only warning vs. full server-side enforcement + immutable handover compliance log. | Prevents illegal >2h handovers even if reserved earlier (`422 TWO_HOUR_HANDOVER_EXPIRED`), catches `P-316`'s impossible window (`19:50 < 20:00`), preserves exemption for `baked goods`/`packaged`/`fresh produce`, and gives city inspectors 1-click photo-backed spot-check proof. | Team / Engineering |

---

## Scope Checklist
- **Completed & Verified:**
  - [x] Real-time surplus posting, atomic claiming (`201`/`409`), idempotent retries, persistent **My Pickups**, & monotonic SSE sync
  - [x] Authoritative server-computed pickup window states (`OPEN_NOW`, `UPCOMING`, `CLOSED_WINDOW`, `EXPIRED`, `HELD`, `CLAIMED`) sorted by earliest deadline
  - [x] Structured 14-EU allergens (`CONTAINS` vs `MAY_CONTAIN` strictly separate), multi-clause/contradiction/blank/garbled holds, server `422` safety gate, & non-safety caution notice
  - [x] 10-table normalized SQLite schema with foreign keys, optimistic `version` locking, & restart persistence
  - [x] Offline neural OCR (`PP-OCRv4` + `tesseract.js` fallback), on-demand Click-to-Trace Bounding-Box & Human-Override Evidence Inspector, staged replacement comparison, & immutable Human Review audit trail
  - [x] Privacy-safe, 5-location-scoped CSR Sponsor Dashboard (no recipient names or claim codes exposed)
  - [x] Compact mobile-first UI (4 visible tabs 320px–1440px, collapsible mobile filters, above-the-fold first action)
- **Deferred (Post-Hackathon):**
  - Native mobile app, automated monthly sponsor invoicing, SMS/push shelter alerts, multi-city tenant onboarding.
