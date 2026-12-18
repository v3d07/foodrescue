/**
 * Official Mentor Sample Pack Database Seeder.
 * Uses strictly the provided sample-pack/ CSVs and label PNGs (zero synthetic donor/listing records).
 * Links up to 5 donor locations (D-01..D-05) to the pilot CSR sponsor boundary (excluding D-06)
 * so sponsor metrics accurately enforce the 5-location pilot scope.
 */
const fs = require('node:fs');
const path = require('node:path');
const { clearDomainTables, setAppState } = require('./db');
const { parseCsv } = require('./csv');
const { analyzeAndStoreLabel, createListing } = require('./services');
const { normalizeAllergenKey } = require('./rules');
const { getSarajevoNow } = require('./time');

const SAMPLE_PACK_DEMO_CLOCK = '2026-12-18 19:30';

function detectSamplePackDir() {
  const root = path.resolve(__dirname, '..');
  const candidates = [
    process.env.SAMPLE_PACK_DIR,
    path.join(root, 'sample-pack'),
    path.join(root, 'data/sample-pack'),
    root,
    path.resolve(root, '../sample-pack'),
  ].filter(Boolean);

  for (const dir of candidates) {
    if (
      fs.existsSync(path.join(dir, 'donors.csv')) &&
      fs.existsSync(path.join(dir, 'collectors.csv')) &&
      fs.existsSync(path.join(dir, 'posts.csv')) &&
      fs.existsSync(path.join(dir, 'labels'))
    ) {
      return dir;
    }
  }
  return null;
}

async function seedSamplePack(db, { uploadsDir = null } = {}) {
  const packDir = detectSamplePackDir();
  if (!packDir) {
    throw new Error(
      'Official mentor sample-pack directory not found (expected donors.csv, collectors.csv, posts.csv, labels/).'
    );
  }

  clearDomainTables(db);
  setAppState(db, 'active_mode', 'sample_pack');
  setAppState(db, 'demo_clock', SAMPLE_PACK_DEMO_CLOCK);

  const now = getSarajevoNow(SAMPLE_PACK_DEMO_CLOCK);

  // Pilot CSR sponsor boundary (300 KM/month hypothesis, strictly max 5 donor locations -> D-01..D-05; D-06 excluded)
  const sponsorId = Number(
    db
      .prepare(
        `INSERT INTO sponsors (name, monthly_fee_km, max_locations, is_synthetic, created_at)
         VALUES (?, ?, ?, 1, ?)`
      )
      .run('Corporate CSR Pilot Plan (300 KM/mo Hypothesis — up to 5 locations)', 300, 5, now.iso).lastInsertRowid
  );

  // 1. Load donors.csv + locations (strictly from sample-pack/donors.csv)
  const donorsCsv = parseCsv(fs.readFileSync(path.join(packDir, 'donors.csv'), 'utf8'));
  const donorMap = new Map();
  const locationMap = new Map();

  for (let i = 0; i < donorsCsv.length; i++) {
    const d = donorsCsv[i];
    // Enforce max_locations = 5: first 5 donors (D-01..D-05) linked to pilot sponsor, 6th (D-06) remains unsponsored
    const assignedSponsorId = i < 5 ? sponsorId : null;
    const dId = Number(
      db
        .prepare(
          `INSERT INTO donors (sponsor_id, external_code, name, type, is_synthetic, created_at)
           VALUES (?, ?, ?, ?, 1, ?)`
        )
        .run(assignedSponsorId, d.donor_id, d.name, d.type, now.iso).lastInsertRowid
    );
    const lId = Number(
      db
        .prepare(
          `INSERT INTO locations (donor_id, address, neighbourhood, closes_at, timezone)
           VALUES (?, ?, ?, ?, 'Europe/Sarajevo')`
        )
        .run(dId, `${d.name}, ${d.area}`, d.area, d.closes_at).lastInsertRowid
    );
    donorMap.set(d.donor_id, dId);
    locationMap.set(d.donor_id, lId);
  }

  // 2. Load collectors.csv
  const collectorsCsv = parseCsv(fs.readFileSync(path.join(packDir, 'collectors.csv'), 'utf8'));
  for (const c of collectorsCsv) {
    const avoids =
      c.avoids && c.avoids.toLowerCase() !== 'none'
        ? c.avoids
            .split(';')
            .map((s) => normalizeAllergenKey(s.trim()))
            .filter(Boolean)
        : [];
    db.prepare(
      `INSERT INTO collectors (external_code, name, type, avoids_json, is_synthetic)
       VALUES (?, ?, ?, ?, 1)`
    ).run(c.collector_id, c.name, c.type, JSON.stringify(avoids));
  }

  // 3. Load posts.csv and run REAL local offline OCR across every labels/*.png
  const postsCsv = parseCsv(fs.readFileSync(path.join(packDir, 'posts.csv'), 'utf8'));
  const seededListings = [];

  for (const p of postsCsv) {
    const donorId = donorMap.get(p.donor_id);
    const locationId = locationMap.get(p.donor_id);
    const labelPath = path.join(packDir, p.label_file);
    let uploadId = null;

    if (fs.existsSync(labelPath)) {
      const buf = fs.readFileSync(labelPath);
      const uploaded = await analyzeAndStoreLabel(db, {
        buffer: buf,
        originalFilename: path.basename(labelPath),
        uploadsDir,
      });
      uploadId = uploaded.uploadId;
    }

    const created = createListing(
      db,
      {
        externalCode: p.post_id,
        donorId,
        locationId,
        itemName: p.item_name,
        foodType: p.food_type,
        quantityRaw: p.portions,
        unit: 'portions',
        pickupFrom: p.pickup_from,
        pickupUntil: p.pickup_until || null,
        labelUploadId: uploadId,
        autoPublish: true,
        isSynthetic: true,
        createdAt: p.posted_at || now.iso,
      },
      now
    );
    seededListings.push(created);
  }

  return {
    mode: 'sample_pack',
    packDir,
    demoClock: SAMPLE_PACK_DEMO_CLOCK,
    donorsCount: donorsCsv.length,
    collectorsCount: collectorsCsv.length,
    listingsCount: seededListings.length,
  };
}

module.exports = {
  SAMPLE_PACK_DEMO_CLOCK,
  detectSamplePackDir,
  seedSamplePack,
};
