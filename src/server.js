/**
 * FoodRescue Express Server:
 * - Single port (default http://localhost:3000) serving REST API, monotonic-ID SSE sync, and mobile-first UI.
 * - Uses strictly the official mentor sample-pack/ data (zero synthetic donor/listing records).
 * - Supports isolated dbPath and uploadsDir for clean, pollution-free automated tests.
 */
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const multer = require('multer');
const { openDatabase, getAppState, setAppState } = require('./db');
const {
  resolveUploadsDir,
  HttpError,
  getEffectiveNow,
  analyzeAndStoreLabel,
  storeFoodPhoto,
  stageReplacementLabel,
  createListing,
  publishListing,
  submitHumanReview,
  reserveListing,
  confirmPickup,
  getSponsorMetrics,
  getListingById,
  listAllListings,
} = require('./services');
const { detectSamplePackDir, seedSamplePack } = require('./seed');
const { parseDemoClock } = require('./time');
const { ALLERGEN_DISPLAY_NAMES, EU_ALLERGEN_KEYS } = require('./rules');

const PUBLIC_DIR = path.resolve(__dirname, '../public');

function createApp({ dbPath, uploadsDir } = {}) {
  const db = openDatabase(dbPath);
  const resolvedUploadsDir = resolveUploadsDir(uploadsDir);
  const app = express();

  fs.mkdirSync(resolvedUploadsDir, { recursive: true });

  app.use(express.json({ limit: '5mb' }));
  app.use(express.static(PUBLIC_DIR));
  app.use('/uploads', express.static(resolvedUploadsDir));

  const packDir = detectSamplePackDir();
  if (packDir) {
    app.use('/sample-pack-labels', express.static(path.join(packDir, 'labels')));
  }

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 12 * 1024 * 1024 },
  });

  // SSE connected clients + monotonic event IDs
  const sseClients = new Set();
  let sseSeq = 0;

  function broadcast(eventType, payload) {
    sseSeq += 1;
    const data = JSON.stringify({
      id: sseSeq,
      type: eventType,
      timestamp: new Date().toISOString(),
      payload,
    });
    for (const res of sseClients) {
      try {
        res.write(`id: ${sseSeq}\nevent: ${eventType}\ndata: ${data}\n\n`);
      } catch {
        sseClients.delete(res);
      }
    }
  }

  // Server-side serialization lock for /api/reset so concurrent calls cannot race reseeding
  let resetLock = Promise.resolve();
  function runSerializedReset(fn) {
    const next = resetLock.then(fn, fn);
    resetLock = next.then(
      () => {},
      () => {}
    );
    return next;
  }

  function buildSlimState() {
    const now = getEffectiveNow(db);
    const mode = getAppState(db, 'active_mode', 'sample_pack');
    const donors = db
      .prepare(
        `SELECT d.*, l.id AS location_id, l.address, l.neighbourhood, l.closes_at, l.timezone
         FROM donors d
         JOIN locations l ON l.donor_id = d.id
         ORDER BY d.id ASC`
      )
      .all();
    const collectors = db
      .prepare('SELECT * FROM collectors ORDER BY id ASC')
      .all()
      .map((c) => ({
        ...c,
        avoids: JSON.parse(c.avoids_json || '[]'),
      }));
    const listings = listAllListings(db, now, { slim: true });
    const reservations = db
      .prepare(
        `SELECT r.*, l.item_name, l.external_code, l.unit, l.pickup_from, l.pickup_until,
                d.name AS donor_name, loc.neighbourhood
         FROM reservations r
         JOIN listings l ON l.id = r.listing_id
         JOIN donors d ON d.id = l.donor_id
         JOIN locations loc ON loc.id = l.location_id
         ORDER BY r.id DESC`
      )
      .all();
    const sponsorMetrics = getSponsorMetrics(db);

    return {
      mode,
      sseSeq,
      samplePackAvailable: Boolean(detectSamplePackDir()),
      now,
      allergenCatalog: EU_ALLERGEN_KEYS.map((k) => ({ key: k, label: ALLERGEN_DISPLAY_NAMES[k] })),
      donors,
      collectors,
      listings,
      reservations,
      sponsorMetrics,
    };
  }

  // --- SSE Real-Time Sync (monotonic event IDs) ---
  app.get('/api/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    res.write(
      `id: ${sseSeq}\nevent: connected\ndata: ${JSON.stringify({ ok: true, mode: 'sample_pack', seq: sseSeq })}\n\n`
    );
    sseClients.add(res);

    const keepAlive = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch {
        clearInterval(keepAlive);
        sseClients.delete(res);
      }
    }, 20000);

    req.on('close', () => {
      clearInterval(keepAlive);
      sseClients.delete(res);
    });
  });

  // --- Health & Slim State ---
  app.get('/api/health', (req, res) => {
    res.json({
      ok: true,
      mode: 'sample_pack',
      now: getEffectiveNow(db),
      samplePackAvailable: Boolean(detectSamplePackDir()),
    });
  });

  app.get('/api/state', (req, res) => {
    res.json(buildSlimState());
  });

  // --- Local OCR Label Analysis ---
  app.post('/api/labels/analyze', upload.single('label'), async (req, res, next) => {
    try {
      if (!req.file || !req.file.buffer || req.file.buffer.length === 0) {
        throw new HttpError(400, 'NO_FILE', 'Upload a label image (PNG, JPG, or WEBP) in field "label".');
      }
      const bypassCache = req.query.fresh === '1' || req.body?.fresh === 'true';
      const result = await analyzeAndStoreLabel(db, {
        buffer: req.file.buffer,
        originalFilename: req.file.originalname || 'label.png',
        bypassCache,
        uploadsDir: resolvedUploadsDir,
      });
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  // --- Optional Donor Food Photo Upload (strictly separate from label OCR proof) ---
  app.post('/api/food-photos', upload.single('photo'), async (req, res, next) => {
    try {
      if (!req.file || !req.file.buffer || req.file.buffer.length === 0) {
        throw new HttpError(400, 'NO_FILE', 'Upload a food photo (PNG, JPG, or WEBP) in field "photo".');
      }
      const result = await storeFoodPhoto({
        buffer: req.file.buffer,
        originalFilename: req.file.originalname || 'food.jpg',
        uploadsDir: resolvedUploadsDir,
      });
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  // --- Listings & On-Demand Evidence ---
  app.get('/api/listings', (req, res) => {
    const slim = req.query.full !== '1';
    res.json({ now: getEffectiveNow(db), listings: listAllListings(db, null, { slim }) });
  });

  app.get('/api/listings/:id', (req, res, next) => {
    try {
      const listing = getListingById(db, Number(req.params.id), null, { slim: false });
      if (!listing) throw new HttpError(404, 'NOT_FOUND', 'Listing not found.');
      res.json(listing);
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/listings/:id/evidence', (req, res, next) => {
    try {
      const listing = getListingById(db, Number(req.params.id), null, { slim: false });
      if (!listing) throw new HttpError(404, 'NOT_FOUND', 'Listing not found.');
      res.json({
        listingId: listing.id,
        version: listing.version,
        item_name: listing.item_name,
        use_by_date: listing.use_by_date,
        best_before_date: listing.best_before_date,
        prepared_at_raw: listing.prepared_at_raw,
        prepared_at_iso: listing.prepared_at_iso,
        made_on_site: listing.made_on_site,
        two_hour_applies: listing.two_hour_applies,
        handover_cutoff_iso: listing.handover_cutoff_iso,
        contains_allergens: listing.contains_allergens,
        may_contain_allergens: listing.may_contain_allergens,
        hold_items: listing.hold_items,
        latest_upload: listing.latest_upload,
        uploads: listing.uploads,
        staged_replacement: listing.staged_replacement,
        findings: listing.findings,
        reviews: listing.reviews,
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/listings', (req, res, next) => {
    try {
      const listing = createListing(db, req.body);
      broadcast('listing:created', { listingId: listing.id });
      res.status(201).json(listing);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/listings/:id/publish', (req, res, next) => {
    try {
      const listing = publishListing(db, Number(req.params.id));
      broadcast('listing:updated', { listingId: listing.id });
      res.json(listing);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/listings/:id/stage-replacement', (req, res, next) => {
    try {
      const uploadId = Number(req.body?.labelUploadId);
      if (!uploadId) throw new HttpError(400, 'VALIDATION_ERROR', 'labelUploadId is required.');
      const result = stageReplacementLabel(db, Number(req.params.id), uploadId);
      broadcast('listing:updated', { listingId: result.listing.id });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/listings/:id/review', (req, res, next) => {
    try {
      const listing = submitHumanReview(db, Number(req.params.id), req.body);
      broadcast('listing:updated', { listingId: listing.id });
      res.json(listing);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/listings/:id/reserve', (req, res, next) => {
    try {
      const idempotencyKey =
        req.get('Idempotency-Key') || req.body?.idempotencyKey || req.body?.clientRequestId || null;
      const result = reserveListing(db, Number(req.params.id), {
        ...(req.body || {}),
        idempotencyKey,
      });
      if (!result.idempotentReplay) {
        broadcast('reservation:created', { listingId: result.listing.id, reservationId: result.reservation.id });
        broadcast('listing:updated', { listingId: result.listing.id });
      }
      res.status(result.idempotentReplay ? 200 : 201).json(result);
    } catch (err) {
      next(err);
    }
  });

  // --- Reservations & Pickup Handover ---
  app.post('/api/reservations/:id/confirm-pickup', (req, res, next) => {
    try {
      const confirmedBy = req.body?.confirmedBy || 'Donor Staff';
      const result = confirmPickup(db, Number(req.params.id), confirmedBy);
      if (!result.alreadyConfirmed) {
        broadcast('pickup:confirmed', { reservationId: result.reservation.id });
        broadcast('metrics:updated', { totalHandovers: result.sponsorMetrics.totalHandovers });
      }
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // --- Sponsor Metrics (privacy-safe & 5-location scoped) ---
  app.get('/api/metrics/sponsor', (req, res) => {
    res.json(getSponsorMetrics(db));
  });

  // --- Transparent Demo Clock ---
  app.post('/api/clock', (req, res, next) => {
    try {
      const { demoClock } = req.body || {};
      if (demoClock === null || demoClock === '' || demoClock === undefined) {
        setAppState(db, 'demo_clock', null);
      } else {
        const parsed = parseDemoClock(demoClock);
        if (!parsed) {
          throw new HttpError(400, 'INVALID_CLOCK', 'demoClock must be YYYY-MM-DD HH:MM or null.');
        }
        setAppState(db, 'demo_clock', parsed.iso);
      }
      const now = getEffectiveNow(db);
      broadcast('clock:updated', { now });
      res.json({ now });
    } catch (err) {
      next(err);
    }
  });

  // --- Serialized Sample-Pack Reset ---
  app.post('/api/reset', async (req, res, next) => {
    try {
      const summary = await runSerializedReset(() =>
        seedSamplePack(db, { uploadsDir: resolvedUploadsDir })
      );
      broadcast('system:reset', { summary });
      res.json({ ok: true, summary, state: buildSlimState() });
    } catch (err) {
      next(err);
    }
  });

  // --- Error Handler (including Multer 4xx handling — never 500 on client upload errors) ---
  app.use((err, req, res, _next) => {
    if (err instanceof multer.MulterError) {
      const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
      return res.status(status).json({
        error: err.code,
        message: err.message,
      });
    }
    if (err instanceof HttpError) {
      return res.status(err.status).json({
        error: err.error,
        message: err.message,
        ...(err.details ? { details: err.details } : {}),
      });
    }
    console.error('[server] Unexpected error:', err);
    return res.status(500).json({
      error: 'INTERNAL_ERROR',
      message: err.message || 'Internal server error',
    });
  });

  return { app, db, broadcast, uploadsDir: resolvedUploadsDir };
}

async function ensureInitialSeed(db, { uploadsDir } = {}) {
  const count = db.prepare('SELECT COUNT(*) AS cnt FROM donors').get().cnt;
  if (count === 0) {
    console.log('[server] Empty DB detected — seeding from official sample-pack/ ...');
    await seedSamplePack(db, { uploadsDir });
    console.log('[server] Initial sample-pack seed complete.');
  }
}

async function startServer({
  port = Number(process.env.PORT || 3000),
  dbPath,
  uploadsDir,
  autoSeed = true,
} = {}) {
  const { app, db, uploadsDir: resolvedUploadsDir } = createApp({ dbPath, uploadsDir });
  if (autoSeed) {
    await ensureInitialSeed(db, { uploadsDir: resolvedUploadsDir });
  }
  return new Promise((resolve) => {
    const server = app.listen(port, () => {
      const actualPort = server.address().port;
      console.log(`FoodRescue running at http://localhost:${actualPort} (official sample-pack data)`);
      resolve({ server, app, db, port: actualPort, uploadsDir: resolvedUploadsDir });
    });
  });
}

if (require.main === module) {
  startServer().catch((err) => {
    console.error('[server] Fatal startup error:', err);
    process.exit(1);
  });
}

module.exports = { createApp, startServer, ensureInitialSeed };
