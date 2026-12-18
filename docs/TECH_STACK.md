# FoodRescue — Tech Stack Log

**Event:** Burch SaaS Hackathon (Sarajevo) · **Card 4: FoodRescue** · **Team VEUV** *(Vedad Muhić, Uroš Papaz, Vuk Đerić, Emin Grebić)*  
**Summary:** FoodRescue runs 100% offline on a single Node 24 + Express + built-in SQLite server with a zero-build mobile-first vanilla JS frontend, SSE live sync, offline PP-OCRv4 neural OCR (with Tesseract.js fallback), and a deterministic English/Bosnian rule engine—zero paid API keys, zero cloud dependencies, and every output is traceable to an exact bounding box on the original label.

---

## Complete Stack Breakdown

| Layer | Technology / Package | Exact Version | Role in FoodRescue | Why We Chose It |
| :--- | :--- | :--- | :--- | :--- |
| **Runtime** | **Node.js** | `v24.11.1` (npm `11.12.1`) | Runs server, DB, OCR, seeders, and automated tests | Single-language full stack; ships with built-in SQLite (`node:sqlite`), `fetch`, `FormData`, and `node:assert`. |
| **Web Server & REST API** | **Express** (`express`) | `^4.21.2` | Single-port HTTP server (`localhost:3000`) serving REST API, static UI, and uploaded label images (`src/server.js`) | Zero CORS issues, minimal boilerplate, single `npm start` launch command. |
| **File Uploads** | **Multer** (`multer`) | `^1.4.5-lts.1` | In-memory `multipart/form-data` label photo upload handling (12 MB limit) | Allows strict image validation via `sharp` *before* writing anything to disk (prevents corrupt file leaks and 500s). |
| **Database** | **SQLite** via Node built-in **`node:sqlite`** (`DatabaseSync`) | Built into Node 24 | 10 normalized relational tables + `ocr_cache` + `app_state` (`src/db.js`) | Zero C++ native compilation risk on Windows; enforces `PRAGMA foreign_keys = ON`, WAL mode, `BEGIN IMMEDIATE` atomic transactions (`201`/`409`), optimistic `version` locking, and full restart persistence. |
| **Real-Time Sync** | **Server-Sent Events (SSE)** + 3s Polling Fallback | Native HTTP (`EventSource`) | Live multi-browser sync (`GET /api/events`) with monotonic event IDs (`id: N`) | Simpler and lighter than WebSockets, auto-reconnects cleanly, zero extra dependencies. |
| **Primary AI / OCR Engine** | **PP-OCRv4 (ONNX)** via **`@gutenye/ocr-node`** (`onnxruntime-node` + `@gutenye/ocr-models`) | `^1.4.9` | 100% offline neural scene/handwriting OCR with pixel bounding boxes & confidence scores (`src/ocr.js`) | Reads both printed labels and cursive handwritten kitchen notes (`20/20` exact on `sample-pack/`, `91.2%–98.7%` conf) completely offline with zero API keys. |
| **Fallback OCR Engine** | **Tesseract.js** (`tesseract.js`) + local `ocr-data/` (`eng` + `bos` `tessdata_best`) | `^5.1.1` | Automatic offline fallback if PP-OCRv4 returns zero lines | Local WASM + pre-downloaded `eng+bos` models for zero-Wi-Fi resilience. |
| **Explainable AI Rule Engine** | **Custom Deterministic Bilingual Engine** (Vanilla JS) | In-repo (`src/rules.js`) | Clause-by-clause EN + Bosnian/Croatian/Serbian extraction for 14 EU allergens (`CONTAINS` vs `MAY_CONTAIN`), `USE_BY` vs `BEST_BEFORE`, contradictions, blank/garbled holds, and `"check by hand"` escalation | 100% deterministic, zero LLM hallucination risk, every decision cites verbatim text + bounding box + `rule_id`. |
| **Image Processing** | **Sharp** (`sharp`) | `^0.33.5` | Strict image format/corruption validation (`png`/`jpeg`/`webp`) and EXIF auto-orientation | Fast prebuilt binaries; rejects corrupt uploads cleanly with HTTP `422` before touching disk. |
| **Eligibility & Food Safety** | **Native `Intl.DateTimeFormat`** (`Europe/Sarajevo`) + Custom Engine | In-repo (`src/time.js`, `src/eligibility.js`) | Centralized Gregorian calendar validation, 24h pickup window ordering, **City Food Safety 2-Hour Handover Rule** (clamping `pickup_until`, blocking `>2h` cooked/ready-to-eat items, stamping handover compliance proof), and transparent Demo Clock | Single source of truth across posting, review, board bucketing, reserving, and handover confirmation. |
| **Frontend UI** | **Vanilla HTML5 + CSS3 + ES6 Modules** + **Inline SVG** + Self-hosted **Manrope** WOFF2 (`latin` + `latin-ext`) | Zero framework / zero bundler | Mobile-first responsive UI with fixed mobile bottom nav, real label photos on cards, perforated pickup tickets, surgical DOM patching (preserves review drafts), SVG bounding-box Evidence Inspector, and **Developer OCR Data Explorer** (`public/`) | Zero build step, zero remote font/CDN requests, instant load, easy for every teammate to read and explain. |
| **CSV Ingestion** | **Custom RFC 4180 CSV Parser** | In-repo (`src/csv.js`) | Parses mentor `sample-pack/*.csv` cleanly | Zero extra dependency; preserves raw text like `"2-3 trays"` without crashing or inventing numbers. |
| **Automated Testing** | **Node.js `node:assert/strict` + Native `fetch`/`http`** | Built into Node 24 (`test/integration.test.js`) | 14 end-to-end integration, safety, 2-hour handover rule, concurrency, anti-cheating, privacy, restart-persistence, and 20-label OCR audit tests | Runs offline in isolated temp `DB_PATH` & `UPLOADS_DIR` (`14/14 PASS`). |

---

## Runtime Footprint & Offline Guarantees
- **Dependencies:** Only 5 direct npm packages (`express`, `multer`, `sharp`, `tesseract.js`, `@gutenye/ocr-node`).
- **Zero external APIs:** No OpenAI/Gemini/cloud vision keys required at runtime.
- **Zero Wi-Fi dependency:** After `npm install`, the server, SQLite database, PP-OCRv4 ONNX models, Tesseract fallback packs, and test suite all execute 100% locally.
