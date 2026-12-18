/**
 * SQLite database initialization & relational schema using Node 24's built-in node:sqlite.
 * Enforces PRAGMA foreign_keys = ON, WAL mode, and BEGIN IMMEDIATE atomic transactions.
 */
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const DEFAULT_DB_PATH = path.resolve(__dirname, '../data/foodrescue.db');

function openDatabase(dbPath = process.env.DB_PATH || DEFAULT_DB_PATH) {
  const dir = path.dirname(dbPath);
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA busy_timeout = 5000;');
  initSchema(db);
  runMigrations(db);
  return db;
}

function getColumnNames(db, table) {
  return new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((r) => r.name));
}

function runMigrations(db) {
  const listingCols = getColumnNames(db, 'listings');
  if (!listingCols.has('version')) {
    db.exec('ALTER TABLE listings ADD COLUMN version INTEGER NOT NULL DEFAULT 1;');
  }
  if (!listingCols.has('hold_items_json')) {
    db.exec("ALTER TABLE listings ADD COLUMN hold_items_json TEXT NOT NULL DEFAULT '[]';");
  }
  if (!listingCols.has('staged_upload_id')) {
    db.exec('ALTER TABLE listings ADD COLUMN staged_upload_id INTEGER REFERENCES label_uploads(id) ON DELETE SET NULL;');
  }
  if (!listingCols.has('food_photo_path')) {
    db.exec('ALTER TABLE listings ADD COLUMN food_photo_path TEXT;');
  }
  if (!listingCols.has('prepared_at_iso')) {
    db.exec('ALTER TABLE listings ADD COLUMN prepared_at_iso TEXT;');
  }
  if (!listingCols.has('made_on_site')) {
    db.exec('ALTER TABLE listings ADD COLUMN made_on_site INTEGER NOT NULL DEFAULT 0;');
  }
  const resCols = getColumnNames(db, 'reservations');
  if (!resCols.has('idempotency_key')) {
    db.exec('ALTER TABLE reservations ADD COLUMN idempotency_key TEXT;');
  }
  if (!resCols.has('safety_flag')) {
    db.exec('ALTER TABLE reservations ADD COLUMN safety_flag TEXT;');
  }
  if (!resCols.has('prepared_at_iso')) {
    db.exec('ALTER TABLE reservations ADD COLUMN prepared_at_iso TEXT;');
  }
  if (!resCols.has('handover_cutoff_iso')) {
    db.exec('ALTER TABLE reservations ADD COLUMN handover_cutoff_iso TEXT;');
  }
  if (!resCols.has('minutes_since_prepared')) {
    db.exec('ALTER TABLE reservations ADD COLUMN minutes_since_prepared INTEGER;');
  }
  if (!resCols.has('prepared_evidence_source')) {
    db.exec('ALTER TABLE reservations ADD COLUMN prepared_evidence_source TEXT;');
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_reservations_idempotency ON reservations(listing_id, idempotency_key) WHERE idempotency_key IS NOT NULL;');
}

function initSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS app_state (
      key TEXT PRIMARY KEY,
      value TEXT
    );

    CREATE TABLE IF NOT EXISTS ocr_cache (
      sha256 TEXT PRIMARY KEY,
      ocr_engine TEXT NOT NULL,
      ocr_languages TEXT NOT NULL,
      ocr_preprocessing TEXT NOT NULL,
      ocr_raw_text TEXT NOT NULL,
      ocr_avg_confidence REAL NOT NULL,
      ocr_lines_json TEXT NOT NULL,
      image_width INTEGER NOT NULL,
      image_height INTEGER NOT NULL,
      cached_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sponsors (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      monthly_fee_km INTEGER NOT NULL DEFAULT 300,
      max_locations INTEGER NOT NULL DEFAULT 5,
      is_synthetic INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS donors (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sponsor_id INTEGER REFERENCES sponsors(id) ON DELETE SET NULL,
      external_code TEXT,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      is_synthetic INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS locations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      donor_id INTEGER NOT NULL REFERENCES donors(id) ON DELETE CASCADE,
      address TEXT NOT NULL,
      neighbourhood TEXT NOT NULL,
      closes_at TEXT NOT NULL,
      timezone TEXT NOT NULL DEFAULT 'Europe/Sarajevo'
    );

    CREATE TABLE IF NOT EXISTS collectors (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      external_code TEXT,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      avoids_json TEXT NOT NULL DEFAULT '[]',
      is_synthetic INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS listings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      external_code TEXT,
      donor_id INTEGER NOT NULL REFERENCES donors(id) ON DELETE CASCADE,
      location_id INTEGER NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
      item_name TEXT NOT NULL,
      label_item_name TEXT,
      food_type TEXT NOT NULL,
      quantity_raw TEXT NOT NULL,
      total_quantity INTEGER,
      available_quantity INTEGER,
      unit TEXT NOT NULL DEFAULT 'portions',
      pickup_from TEXT NOT NULL,
      pickup_until TEXT,
      listing_date TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('DRAFT','HOLD_CHECK_BY_HAND','PUBLISHED','CLAIMED','CLOSED','EXPIRED')),
      hold_reasons_json TEXT NOT NULL DEFAULT '[]',
      duplicate_of_listing_id INTEGER REFERENCES listings(id) ON DELETE SET NULL,
      use_by_date TEXT,
      best_before_date TEXT,
      prepared_at_raw TEXT,
      prepared_at_iso TEXT,
      made_on_site INTEGER NOT NULL DEFAULT 0,
      storage_notes_json TEXT NOT NULL DEFAULT '[]',
      contains_allergens_json TEXT NOT NULL DEFAULT '[]',
      may_contain_allergens_json TEXT NOT NULL DEFAULT '[]',
      is_synthetic INTEGER NOT NULL DEFAULT 0,
      version INTEGER NOT NULL DEFAULT 1,
      hold_items_json TEXT NOT NULL DEFAULT '[]',
      staged_upload_id INTEGER REFERENCES label_uploads(id) ON DELETE SET NULL,
      food_photo_path TEXT,
      created_at TEXT NOT NULL,
      published_at TEXT
    );

    CREATE TABLE IF NOT EXISTS label_uploads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      listing_id INTEGER REFERENCES listings(id) ON DELETE SET NULL,
      original_filename TEXT NOT NULL,
      stored_path TEXT NOT NULL,
      sha256 TEXT NOT NULL,
      ocr_engine TEXT NOT NULL,
      ocr_languages TEXT NOT NULL,
      ocr_preprocessing TEXT NOT NULL,
      ocr_raw_text TEXT NOT NULL,
      ocr_avg_confidence REAL NOT NULL,
      ocr_lines_json TEXT NOT NULL,
      image_width INTEGER NOT NULL,
      image_height INTEGER NOT NULL,
      analyzed_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS label_findings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      label_upload_id INTEGER NOT NULL REFERENCES label_uploads(id) ON DELETE CASCADE,
      listing_id INTEGER REFERENCES listings(id) ON DELETE CASCADE,
      finding_type TEXT NOT NULL CHECK (finding_type IN (
        'CONTAINS','MAY_CONTAIN','USE_BY','BEST_BEFORE','PREPARED_AT',
        'STORAGE_NOTE','LABEL_ITEM','UNCLEAR_OR_MISSING','CONFLICT'
      )),
      normalized_value TEXT,
      status TEXT NOT NULL CHECK (status IN ('SUPPORTED','CHECK_BY_HAND')),
      source_filename TEXT NOT NULL,
      exact_excerpt TEXT NOT NULL,
      line_index INTEGER NOT NULL,
      bbox_json TEXT,
      rule_id TEXT NOT NULL,
      confidence REAL NOT NULL,
      reason TEXT NOT NULL,
      resolution_guidance TEXT
    );

    CREATE TABLE IF NOT EXISTS human_reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      listing_id INTEGER NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
      reviewer_name TEXT NOT NULL,
      reviewer_role TEXT NOT NULL DEFAULT 'Human Reviewer',
      action TEXT NOT NULL CHECK (action IN (
        'APPROVE_WITH_EVIDENCE','UPDATE_FIELD','ATTACH_BETTER_IMAGE',
        'RESOLVE_DUPLICATE','KEEP_ON_HOLD'
      )),
      changes_json TEXT NOT NULL DEFAULT '{}',
      evidence_note TEXT NOT NULL,
      label_upload_id INTEGER REFERENCES label_uploads(id) ON DELETE SET NULL,
      reviewed_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS reservations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      listing_id INTEGER NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
      collector_id INTEGER REFERENCES collectors(id) ON DELETE SET NULL,
      collector_name TEXT NOT NULL,
      collector_type TEXT NOT NULL,
      quantity_reserved INTEGER NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('RESERVED','COLLECTED','CANCELLED')),
      claim_code TEXT NOT NULL,
      idempotency_key TEXT,
      safety_flag TEXT,
      prepared_at_iso TEXT,
      handover_cutoff_iso TEXT,
      minutes_since_prepared INTEGER,
      prepared_evidence_source TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS collections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      reservation_id INTEGER NOT NULL UNIQUE REFERENCES reservations(id) ON DELETE CASCADE,
      listing_id INTEGER NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
      donor_id INTEGER NOT NULL REFERENCES donors(id) ON DELETE CASCADE,
      sponsor_id INTEGER REFERENCES sponsors(id) ON DELETE SET NULL,
      confirmed_by TEXT NOT NULL,
      confirmed_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_listings_status ON listings(status);
    CREATE INDEX IF NOT EXISTS idx_listings_donor ON listings(donor_id);
    CREATE INDEX IF NOT EXISTS idx_findings_upload ON label_findings(label_upload_id);
    CREATE INDEX IF NOT EXISTS idx_findings_listing ON label_findings(listing_id);
    CREATE INDEX IF NOT EXISTS idx_reservations_listing ON reservations(listing_id);
  `);
}

/**
 * Synchronous BEGIN IMMEDIATE transaction helper for atomic SQLite concurrency.
 */
function runImmediateTransaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch (_) {
      // ignore rollback errors if transaction already aborted
    }
    throw err;
  }
}

function getAppState(db, key, fallback = null) {
  const row = db.prepare('SELECT value FROM app_state WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

function setAppState(db, key, value) {
  if (value === null || value === undefined) {
    db.prepare('DELETE FROM app_state WHERE key = ?').run(key);
    return;
  }
  db.prepare(
    'INSERT INTO app_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, String(value));
}

function clearDomainTables(db) {
  // Keep ocr_cache intact across resets so repeat sample-pack seeding is instant!
  runImmediateTransaction(db, () => {
    db.exec(`
      DELETE FROM collections;
      DELETE FROM reservations;
      DELETE FROM human_reviews;
      DELETE FROM label_findings;
      DELETE FROM label_uploads;
      DELETE FROM listings;
      DELETE FROM collectors;
      DELETE FROM locations;
      DELETE FROM donors;
      DELETE FROM sponsors;
      DELETE FROM sqlite_sequence WHERE name IN (
        'collections','reservations','human_reviews','label_findings',
        'label_uploads','listings','collectors','locations','donors','sponsors'
      );
    `);
  });
}

module.exports = {
  DEFAULT_DB_PATH,
  openDatabase,
  initSchema,
  runImmediateTransaction,
  getAppState,
  setAppState,
  clearDomainTables,
};
