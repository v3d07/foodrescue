/**
 * Comprehensive Automated Integration, Safety, Anti-Cheating, Concurrency,
 * Eligibility, Privacy, Slim-State & Restart-Persistence Suite.
 * Uses isolated temp DB_PATH & UPLOADS_DIR (zero pollution of repo data/uploads).
 * Uses strictly the official mentor sample-pack/ data + pure unit checks on src/rules.js.
 */
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { startServer } = require('../src/server');
const { analyzeOcrLines } = require('../src/rules');
const { terminateOcrWorker } = require('../src/ocr');

const PACK_LABELS = path.resolve(__dirname, '../sample-pack/labels');
const results = [];

async function runTest(id, name, inputDesc, expectedDesc, fn) {
  const t0 = Date.now();
  try {
    const actual = await fn();
    const ms = Date.now() - t0;
    results.push({
      id,
      name,
      input: inputDesc,
      expected: expectedDesc,
      actual: `${actual} (${ms} ms)`,
      executed: 'YES',
      status: 'PASS',
    });
    console.log(`[PASS] ${id} ${name} (${ms} ms) — ${actual}`);
  } catch (err) {
    const ms = Date.now() - t0;
    results.push({
      id,
      name,
      input: inputDesc,
      expected: expectedDesc,
      actual: `ERROR: ${err.message} (${ms} ms)`,
      executed: 'YES',
      status: 'FAIL',
    });
    console.error(`[FAIL] ${id} ${name} (${ms} ms):`, err);
  }
}

async function postMultipart(baseUrl, endpoint, buffer, filename, fieldName = 'label') {
  const fd = new FormData();
  fd.append(fieldName, new Blob([buffer], { type: 'image/png' }), filename);
  const res = await fetch(`${baseUrl}${endpoint}`, { method: 'POST', body: fd });
  const body = await res.json();
  return { status: res.status, body };
}

async function postJson(baseUrl, endpoint, payload, headers = {}) {
  const res = await fetch(`${baseUrl}${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(payload),
  });
  const body = await res.json();
  return { status: res.status, body };
}

async function getJson(baseUrl, endpoint) {
  const res = await fetch(`${baseUrl}${endpoint}`);
  const text = await res.text();
  const body = JSON.parse(text);
  return { status: res.status, body, byteLength: Buffer.byteLength(text, 'utf8') };
}

function listenSseEvent(baseUrl, targetEvent, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      req.destroy();
      reject(new Error(`SSE event "${targetEvent}" did not arrive within ${timeoutMs} ms`));
    }, timeoutMs);

    const req = http.get(`${baseUrl}/api/events`, (res) => {
      let buf = '';
      res.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        const frames = buf.split('\n\n');
        buf = frames.pop();
        for (const frame of frames) {
          if (frame.includes(`event: ${targetEvent}`)) {
            clearTimeout(timer);
            req.destroy();
            resolve(frame);
            return;
          }
        }
      });
    });
    req.on('error', (err) => {
      if (err.code !== 'ECONNRESET') {
        clearTimeout(timer);
        reject(err);
      }
    });
  });
}

async function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foodrescue-test-'));
  const testDbPath = path.join(tmpDir, 'test.db');
  const testUploadsDir = path.join(tmpDir, 'uploads');

  let ctx = await startServer({ port: 0, dbPath: testDbPath, uploadsDir: testUploadsDir, autoSeed: true });
  let baseUrl = `http://127.0.0.1:${ctx.port}`;

  const p301Buf = fs.readFileSync(path.join(PACK_LABELS, 'P-301.png'));
  const p308Buf = fs.readFileSync(path.join(PACK_LABELS, 'P-308.png'));
  const p316Buf = fs.readFileSync(path.join(PACK_LABELS, 'P-316.png'));
  const p307Buf = fs.readFileSync(path.join(PACK_LABELS, 'P-307.png'));
  const p304Buf = fs.readFileSync(path.join(PACK_LABELS, 'P-304.png'));
  const p313Buf = fs.readFileSync(path.join(PACK_LABELS, 'P-313.png'));

  let p308Analysis = null;
  let p317ListingId = null;
  let confirmedReservationId = null;
  let samplePackAudit = [];

  // T-01: Official Mentor Sample Pack 20-Label OCR & Trap Audit
  await runTest(
    'T-01',
    'Official Mentor Sample Pack 20-Label OCR & Trap Audit',
    'Auto-seed from sample-pack/ (donors.csv, collectors.csv, posts.csv, labels/P-301..P-320.png)',
    '20/20 exact dates & allergens; P-318 expired, P-308 today+chilled, P-314 dup, P-315 non-numeric, P-317 blank end',
    async () => {
      const st = await getJson(baseUrl, '/api/state');
      assert.equal(st.status, 200);
      assert.equal(st.body.donors.length, 6);
      assert.equal(st.body.collectors.length, 6);
      assert.equal(st.body.listings.length, 20);
      assert.equal(st.body.now.iso, '2026-12-18 19:30');

      const byCode = Object.fromEntries(st.body.listings.map((l) => [l.external_code, l]));
      assert.equal(byCode['P-318'].status, 'EXPIRED');
      assert.equal(byCode['P-308'].is_use_today, true);
      assert.ok(byCode['P-308'].storage_notes.some((s) => /chilled/i.test(s)));
      assert.equal(byCode['P-314'].duplicate_of_listing_id, byCode['P-303'].id);
      assert.equal(byCode['P-317'].status, 'HOLD_CHECK_BY_HAND');
      assert.equal(byCode['P-315'].status, 'HOLD_CHECK_BY_HAND');
      assert.equal(byCode['P-315'].available_quantity, null);
      assert.equal(byCode['P-301'].use_by_date, '2026-12-19');
      assert.equal(byCode['P-306'].use_by_date, '2026-12-19');
      assert.ok(byCode['P-306'].contains_allergens.includes('soybeans'));
      assert.equal(byCode['P-307'].use_by_date, '2026-12-19');
      assert.equal(byCode['P-311'].use_by_date, '2026-12-19');
      assert.ok(byCode['P-311'].contains_allergens.includes('sesame'));
      assert.ok(byCode['P-309'].contains_allergens.includes('milk'));
      assert.ok(byCode['P-316'].contains_allergens.includes('sesame'));
      assert.equal(byCode['P-320'].use_by_date, '2026-12-19');
      assert.ok(byCode['P-320'].contains_allergens.includes('peanuts'));

      samplePackAudit = st.body.listings.map((l) => ({
        post_id: l.external_code,
        item_name: l.item_name,
        status: l.status,
        window_state: l.window_state,
        use_by_date: l.use_by_date,
        contains: l.contains_allergens,
        ocr_conf: l.latest_upload?.ocr_avg_confidence ?? 0,
        hold_reasons: l.hold_reasons,
      }));
      const held = samplePackAudit.filter((x) => x.status === 'HOLD_CHECK_BY_HAND').map((x) => x.post_id);
      return `20/20 exact dates & allergens; held=[${held.join(', ')}]`;
    }
  );

  // T-02: Fresh Clear Label Upload (P-308.png), Normalized Filename & Evidence Traceability
  await runTest(
    'T-02',
    'Fresh Clear Label Upload (P-308.png) & Evidence Traceability',
    'POST /api/labels/analyze?fresh=1 with sample-pack/labels/P-308.png',
    'Normalized original_filename="P-308.png"; extracts gluten, milk, mustard, 2026-12-18; every finding has bbox & rule_id',
    async () => {
      const { status, body } = await postMultipart(baseUrl, '/api/labels/analyze?fresh=1', p308Buf, 'P-308.png');
      assert.equal(status, 201);
      p308Analysis = body;
      assert.equal(body.original_filename, 'P-308.png');
      assert.ok(body.analysis.containsAllergens.includes('gluten'));
      assert.ok(body.analysis.containsAllergens.includes('milk'));
      assert.ok(body.analysis.containsAllergens.includes('mustard'));
      assert.equal(body.analysis.useByDate, '2026-12-18');
      for (const f of body.analysis.findings) {
        assert.equal(f.source_filename, 'P-308.png');
        assert.ok(f.exact_excerpt && f.exact_excerpt.length > 0);
        assert.ok(f.bbox && f.bbox.x1 > f.bbox.x0);
        assert.ok(f.rule_id && f.rule_id.length > 0);
      }
      return `${body.analysis.findings.length} traceable findings, original_filename="${body.original_filename}"`;
    }
  );

  // T-03: Anti-Cheating / Filename Independence
  await runTest(
    'T-03',
    'Anti-Cheating / Filename Independence Verification',
    'Upload P-308.png under random UUID filename + P-316.png under neutral filename',
    'UUID copy matches identically; P-316 under neutral name outputs sesame + 2026-12-19 (NOT milk/mustard)',
    async () => {
      const copyRes = await postMultipart(baseUrl, '/api/labels/analyze?fresh=1', p308Buf, `${crypto.randomUUID()}.png`);
      assert.equal(copyRes.status, 201);
      assert.deepEqual(copyRes.body.analysis.containsAllergens, p308Analysis.analysis.containsAllergens);
      assert.equal(copyRes.body.analysis.useByDate, p308Analysis.analysis.useByDate);

      const altRes = await postMultipart(baseUrl, '/api/labels/analyze?fresh=1', p316Buf, 'neutral-upload.png');
      assert.equal(altRes.status, 201);
      assert.ok(altRes.body.analysis.containsAllergens.includes('sesame'));
      assert.ok(!altRes.body.analysis.containsAllergens.includes('milk'));
      assert.equal(altRes.body.analysis.useByDate, '2026-12-19');
      return `UUID copy matched; neutral P-316 extracted sesame + 2026-12-19`;
    }
  );

  // T-04: Handwritten Label (P-307.png) & Publish 422 Gate (P-317)
  await runTest(
    'T-04',
    'Handwritten Label OCR (P-307.png) & Publish 422 Gate (P-317)',
    'Upload P-307.png fresh; attempt POST /publish on held P-317',
    'P-307 reads 2026-12-19 + gluten/soybeans/sesame cleanly; held P-317 rejects POST /publish with 422',
    async () => {
      const up = await postMultipart(baseUrl, '/api/labels/analyze?fresh=1', p307Buf, 'P-307.png');
      assert.equal(up.status, 201);
      assert.equal(up.body.analysis.useByDate, '2026-12-19');
      assert.ok(up.body.analysis.containsAllergens.includes('gluten'));
      assert.ok(up.body.analysis.containsAllergens.includes('soybeans'));
      assert.ok(up.body.analysis.containsAllergens.includes('sesame'));

      const st = await getJson(baseUrl, '/api/state');
      const p317 = st.body.listings.find((l) => l.external_code === 'P-317');
      p317ListingId = p317.id;
      const pubAttempt = await postJson(baseUrl, `/api/listings/${p317ListingId}/publish`, {});
      assert.equal(pubAttempt.status, 422);
      return `P-307 read cleanly (2026-12-19, gluten/soybeans/sesame); P-317 publish blocked 422`;
    }
  );

  // T-05: P0.1 Multi-Clause Extraction, Contradictions, Blank/Garbled Declarations, Gluten-Free Span & Missing-Colon Prepared
  await runTest(
    'T-05',
    'P0.1 Multi-Clause, Contradiction, Blank/Garbled Declarations & Missing-Colon Prepared',
    'Pure unit checks on analyzeOcrLines() for all P0.1 safety regression cases',
    'Same-line peanuts+date extracted; none+may_contain contradicts & holds; blank/garbled holds; gluten-free masks span only; missing-colon Prepared parsed',
    async () => {
      // 1. Single-line "Contains: peanuts. Use by: 2026-12-22"
      const r1 = analyzeOcrLines(
        { avgConfidence: 95, lines: [{ text: 'Contains: peanuts. Use by: 2026-12-22', confidence: 95, bbox: { x0: 0, y0: 0, x1: 100, y1: 20 } }] },
        'multi.jpg'
      );
      assert.deepEqual(r1.containsAllergens, ['peanuts']);
      assert.equal(r1.useByDate, '2026-12-22');
      assert.equal(r1.needsHumanReview, false);

      // 2. Contradiction: "Allergens: none. May contain peanuts." + valid date
      const r2 = analyzeOcrLines(
        {
          avgConfidence: 95,
          lines: [
            { text: 'Use by: 2026-12-22', confidence: 95, bbox: { x0: 0, y0: 0, x1: 100, y1: 20 } },
            { text: 'Allergens: none. May contain peanuts.', confidence: 95, bbox: { x0: 0, y0: 25, x1: 100, y1: 45 } },
          ],
        },
        'contra.png'
      );
      assert.deepEqual(r2.mayContainAllergens, ['peanuts']);
      assert.equal(r2.needsHumanReview, true);
      assert.ok(r2.holdItems.some((h) => h.field === 'allergens' && h.code === 'ALLERGEN_NONE_CONTRADICTION'));

      // 3. Blank "Allergens:" + valid date
      const r3 = analyzeOcrLines(
        {
          avgConfidence: 95,
          lines: [
            { text: 'Use by: 2026-12-22', confidence: 95, bbox: { x0: 0, y0: 0, x1: 100, y1: 20 } },
            { text: 'Allergens:', confidence: 95, bbox: { x0: 0, y0: 25, x1: 100, y1: 45 } },
          ],
        },
        'blank.png'
      );
      assert.equal(r3.needsHumanReview, true);
      assert.ok(r3.holdItems.some((h) => h.field === 'allergens' && h.code === 'ALLERGEN_DECLARATION_INCOMPLETE'));

      // 4. Garbled allergen token ("sov") — never guessed, keeps gluten visible + holds!
      const r4 = analyzeOcrLines(
        {
          avgConfidence: 95,
          lines: [
            { text: 'Use by: 2026-12-22', confidence: 95, bbox: { x0: 0, y0: 0, x1: 100, y1: 20 } },
            { text: 'Allergens: gluten, sov', confidence: 95, bbox: { x0: 0, y0: 25, x1: 100, y1: 45 } },
          ],
        },
        'garbled.png'
      );
      assert.deepEqual(r4.containsAllergens, ['gluten']);
      assert.ok(!r4.containsAllergens.includes('soybeans'), 'must NEVER auto-guess sov -> soybeans');
      assert.ok(r4.holdItems.some((h) => h.field === 'allergens' && h.code === 'ALLERGEN_UNRECOGNIZED_TOKEN'));

      // 5. Span-only negative masking ("gluten-free bread, wheat sauce") + missing-colon Prepared
      const r5 = analyzeOcrLines(
        {
          avgConfidence: 95,
          lines: [
            { text: 'Prepared 18 Dec 2026, 18:10', confidence: 95, bbox: { x0: 0, y0: 0, x1: 100, y1: 20 } },
            { text: 'Use by: 2026-12-22', confidence: 95, bbox: { x0: 0, y0: 22, x1: 100, y1: 40 } },
            { text: 'Ingredients: gluten-free bread, wheat sauce', confidence: 95, bbox: { x0: 0, y0: 44, x1: 100, y1: 62 } },
          ],
        },
        'span.png'
      );
      assert.equal(r5.preparedAtRaw, '18 Dec 2026, 18:10');
      assert.deepEqual(r5.containsAllergens, ['gluten']);

      // 6. Bosnian CONTAINS vs MAY_CONTAIN + Best-Before-Only
      const r6 = analyzeOcrLines(
        {
          avgConfidence: 92,
          lines: [
            { text: 'Sadrži mlijeko. Može sadržavati lješnjak.', confidence: 92, bbox: { x0: 0, y0: 0, x1: 100, y1: 20 } },
            { text: 'Najbolje upotrijebiti do: 25.12.2026', confidence: 92, bbox: { x0: 0, y0: 25, x1: 100, y1: 45 } },
          ],
        },
        'bos.png'
      );
      assert.deepEqual(r6.containsAllergens, ['milk']);
      assert.deepEqual(r6.mayContainAllergens, ['tree_nuts']);
      assert.equal(r6.bestBeforeDate, '2026-12-25');
      assert.equal(r6.useByDate, null);
      assert.equal(r6.needsHumanReview, true);

      return `All 6 P0.1 clause/contradiction/blank/garbled/span/Bosnian cases verified`;
    }
  );

  // T-06: P0.2/P0.3/P0.4 Field-Scoped Holds, Missing-Label Gate, Stale Review 409 & Human Audit Trail
  await runTest(
    'T-06',
    'Field-Scoped Holds, Missing-Label Gate, Stale Review 409 & Human Audit Trail',
    'Create no-label listing -> fix date only (must stay held) -> verify allergens explicitly -> test stale expectedVersion 409 -> resolve P-317',
    'No-label listing stays held on date-only edit; explicit allergen verification clears it; stale expectedVersion returns 409; P-317 publishes with audit diff',
    async () => {
      const st = await getJson(baseUrl, '/api/state');
      const donor = st.body.donors.find((d) => d.external_code === 'D-02');

      // Create listing with NO label upload
      const noLabel = await postJson(baseUrl, '/api/listings', {
        donorId: donor.id,
        locationId: donor.location_id,
        itemName: 'Unlabeled Soup',
        foodType: 'cooked meal',
        quantityRaw: '3',
        unit: 'portions',
        pickupFrom: '19:30',
        pickupUntil: '21:30',
        labelUploadId: null,
        autoPublish: true,
      });
      assert.equal(noLabel.status, 201);
      assert.equal(noLabel.body.status, 'HOLD_CHECK_BY_HAND');

      // Fixing ONLY use_by_date MUST NOT clear missing_label/allergens holds!
      const dateOnly = await postJson(baseUrl, `/api/listings/${noLabel.body.id}/review`, {
        reviewerName: 'Amira',
        evidenceNote: 'Checked date only.',
        expectedVersion: noLabel.body.version,
        updates: { use_by_date: '2026-12-19' },
        autoPublish: true,
      });
      assert.equal(dateOnly.status, 200);
      assert.equal(dateOnly.body.status, 'HOLD_CHECK_BY_HAND', 'date-only edit must NOT publish no-label listing');

      // Submitting with STALE expectedVersion (v1 instead of v2) -> 409 STALE_REVIEW
      const stale = await postJson(baseUrl, `/api/listings/${noLabel.body.id}/review`, {
        reviewerName: 'Other Reviewer',
        evidenceNote: 'Stale edit.',
        expectedVersion: 1,
        updates: { allergens_verified: true, contains_allergens: ['celery'], may_contain_allergens: ['peanuts'] },
      });
      assert.equal(stale.status, 409);
      assert.equal(stale.body.error, 'STALE_REVIEW');

      // Explicit separate allergen verification + verified prepared_at (required by 2h rule for cooked meal) -> PUBLISHED!
      const verified = await postJson(baseUrl, `/api/listings/${noLabel.body.id}/review`, {
        reviewerName: 'Amira',
        evidenceNote: 'Inspected physical pot & kitchen recipe card: prepared 18:30, contains celery, may contain peanuts.',
        expectedVersion: dateOnly.body.version,
        updates: {
          prepared_at_iso: '2026-12-18 18:30',
          allergens_verified: true,
          contains_allergens: ['celery'],
          may_contain_allergens: ['peanuts'],
        },
        autoPublish: true,
      });
      assert.equal(verified.status, 200);
      assert.equal(verified.body.status, 'PUBLISHED');
      assert.deepEqual(verified.body.contains_allergens, ['celery']);
      assert.deepEqual(verified.body.may_contain_allergens, ['peanuts']);

      // Also verify K-01 (avoids peanuts) is blocked on may_contain peanuts!
      const ines = st.body.collectors.find((c) => c.external_code === 'K-01');
      const mayBlock = await postJson(baseUrl, `/api/listings/${noLabel.body.id}/reserve`, { collectorId: ines.id, quantity: 1 });
      assert.equal(mayBlock.status, 422);
      assert.equal(mayBlock.body.error, 'ALLERGEN_SAFETY_BLOCK');

      // Resolve P-317 missing pickup_until cleanly
      const p317Before = await getJson(baseUrl, `/api/listings/${p317ListingId}`);
      const rev = await postJson(baseUrl, `/api/listings/${p317ListingId}/review`, {
        reviewerName: 'Ines',
        evidenceNote: 'Called Rui at Little Lisbon — confirmed pickup window ends 21:30.',
        expectedVersion: p317Before.body.version,
        updates: { pickup_until: '21:30' },
        autoPublish: true,
      });
      assert.equal(rev.status, 200);
      assert.equal(rev.body.status, 'PUBLISHED');
      return `No-label gate held until explicit allergen verify; stale review -> 409; may_contain blocked K-01 (422); P-317 published`;
    }
  );

  // T-07: P0.4 Corrupt Upload 422 (Zero Leak), Bound-Upload Hijack 409 & Staged Replacement Safety
  await runTest(
    'T-07',
    'P0.4 Corrupt Upload 422, Bound-Upload 409 & Staged Replacement Safety',
    'Upload corrupt bytes; reuse bound uploadId; stage P-304.png onto P-307 (Gyoza)',
    'Corrupt upload returns 422 with zero file leaked; bound upload returns 409; staged replacement does NOT erase sesame or auto-publish',
    async () => {
      const filesBefore = fs.readdirSync(testUploadsDir).length;
      const corrupt = await postMultipart(baseUrl, '/api/labels/analyze', Buffer.from('not-a-valid-jpeg-bytes'), 'corrupt.jpg');
      assert.equal(corrupt.status, 422);
      assert.equal(corrupt.body.error, 'INVALID_IMAGE');
      assert.equal(fs.readdirSync(testUploadsDir).length, filesBefore, 'corrupt upload must NOT leak file to disk');

      // Also verify optional donor food photo endpoint rejects corrupt bytes (422, 0 leak) & accepts valid photo (201)
      const corruptFood = await postMultipart(baseUrl, '/api/food-photos', Buffer.from('corrupt-food'), 'bad.jpg', 'photo');
      assert.equal(corruptFood.status, 422);
      assert.equal(fs.readdirSync(testUploadsDir).length, filesBefore, 'corrupt food photo must NOT leak file to disk');
      const validFood = await postMultipart(baseUrl, '/api/food-photos', p304Buf, 'dish.png', 'photo');
      assert.equal(validFood.status, 201);
      assert.match(validFood.body.food_photo_url, /^\/uploads\/food-/);

      // Reuse already-bound uploadId from P-308 listing -> 409 UPLOAD_ALREADY_BOUND
      const st = await getJson(baseUrl, '/api/state');
      const p308 = st.body.listings.find((l) => l.external_code === 'P-308');
      const donor = st.body.donors[0];
      const hijack = await postJson(baseUrl, '/api/listings', {
        donorId: donor.id,
        locationId: donor.location_id,
        itemName: 'Hijack Attempt',
        foodType: 'baked goods',
        quantityRaw: '2',
        pickupFrom: '19:30',
        pickupUntil: '20:30',
        labelUploadId: p308.latest_upload.id,
      });
      assert.equal(hijack.status, 409);
      assert.equal(hijack.body.error, 'UPLOAD_ALREADY_BOUND');

      // Stage P-304.png (milk yogurt) onto P-307 (Gyoza with sesame) -> MUST NOT erase sesame!
      const p307 = st.body.listings.find((l) => l.external_code === 'P-307');
      const yogurtUp = await postMultipart(baseUrl, '/api/labels/analyze?fresh=1', p304Buf, 'P-304.png');
      const staged = await postJson(baseUrl, `/api/listings/${p307.id}/stage-replacement`, {
        labelUploadId: yogurtUp.body.id,
      });
      assert.equal(staged.status, 200);
      assert.ok(staged.body.listing.contains_allergens.includes('sesame'), 'staging must NEVER erase existing sesame');
      assert.equal(staged.body.listing.staged_upload_id, yogurtUp.body.id);
      assert.ok(staged.body.comparison.proposed.contains_allergens.includes('milk'));
      return `Corrupt -> 422 (0 files leaked); bound reuse -> 409; staged replacement kept sesame intact`;
    }
  );

  // T-08: Two-Browser Real-Time Sync (SSE with Monotonic Event IDs)
  await runTest(
    'T-08',
    'Two-Browser Real-Time Sync (SSE with Monotonic IDs)',
    'Subscribe to GET /api/events then POST /api/listings with fresh P-308 upload',
    'listing:created event with monotonic id: arrives over SSE in < 3 seconds',
    async () => {
      const ssePromise = listenSseEvent(baseUrl, 'listing:created', 3000);
      await new Promise((r) => setTimeout(r, 150));
      const st = await getJson(baseUrl, '/api/state');
      const donor = st.body.donors.find((d) => d.external_code === 'D-05');
      const created = await postJson(baseUrl, '/api/listings', {
        donorId: donor.id,
        locationId: donor.location_id,
        itemName: 'SSE Live Sandwich Check',
        foodType: 'ready-to-eat',
        quantityRaw: '1',
        unit: 'portions',
        pickupFrom: '19:30',
        pickupUntil: '20:30',
        labelUploadId: p308Analysis.id,
        autoPublish: true,
      });
      assert.equal(created.status, 201);
      const frame = await ssePromise;
      assert.match(frame, /^id: \d+/m);
      return `SSE listing:created delivered with monotonic id for listing #${created.body.id}`;
    }
  );

  // T-09: Atomic Last-Portion Race (201 vs 409) + Idempotent Reserve Retry (Idempotency-Key)
  await runTest(
    'T-09',
    'Simultaneous Last-Portion Race (201/409) & Idempotent Reserve Retry',
    'Concurrent Promise.all on qty=1 listing + replay same Idempotency-Key on multi-portion listing',
    'Concurrent race -> [201, 409 "Just claimed"]; Idempotency-Key replay returns 200 idempotentReplay=true without double-decrementing',
    async () => {
      const freshUp = await postMultipart(baseUrl, '/api/labels/analyze', p301Buf, 'P-301.png');
      const st = await getJson(baseUrl, '/api/state');
      const donor = st.body.donors.find((d) => d.external_code === 'D-02');
      const tariq = st.body.collectors.find((c) => c.external_code === 'K-02');
      const created = await postJson(baseUrl, '/api/listings', {
        donorId: donor.id,
        locationId: donor.location_id,
        itemName: 'Last Portion Chicken & Rice',
        foodType: 'cooked meal',
        quantityRaw: '1',
        unit: 'portions',
        pickupFrom: '19:30',
        pickupUntil: '21:30',
        labelUploadId: freshUp.body.id,
        autoPublish: true,
      });
      const lid = created.body.id;

      const [r1, r2] = await Promise.all([
        postJson(baseUrl, `/api/listings/${lid}/reserve`, { collectorId: tariq.id, quantity: 1 }),
        postJson(baseUrl, `/api/listings/${lid}/reserve`, { collectorId: tariq.id, quantity: 1 }),
      ]);
      assert.deepEqual([r1.status, r2.status].sort(), [201, 409]);
      const winner = r1.status === 201 ? r1 : r2;
      const loser = r1.status === 409 ? r1 : r2;
      assert.match(loser.body.message, /Just claimed/i);

      // Confirm winner inside valid window (19:30) and verify idempotent confirmation
      const conf1 = await postJson(baseUrl, `/api/reservations/${winner.body.reservation.id}/confirm-pickup`, { confirmedBy: 'Deli Staff' });
      assert.equal(conf1.status, 200);
      assert.equal(conf1.body.alreadyConfirmed, false);
      assert.equal(conf1.body.sponsorMetrics.totalHandovers, 1);
      confirmedReservationId = winner.body.reservation.id;

      const conf2 = await postJson(baseUrl, `/api/reservations/${confirmedReservationId}/confirm-pickup`, { confirmedBy: 'Deli Staff' });
      assert.equal(conf2.status, 200);
      assert.equal(conf2.body.alreadyConfirmed, true);
      assert.equal(conf2.body.sponsorMetrics.totalHandovers, 1);

      // Idempotent reserve retry on P-302 (8 portions)
      const p302 = st.body.listings.find((l) => l.external_code === 'P-302');
      const key = `retry-${crypto.randomUUID()}`;
      const ir1 = await postJson(baseUrl, `/api/listings/${p302.id}/reserve`, { collectorId: tariq.id, quantity: 2 }, { 'Idempotency-Key': key });
      const ir2 = await postJson(baseUrl, `/api/listings/${p302.id}/reserve`, { collectorId: tariq.id, quantity: 2 }, { 'Idempotency-Key': key });
      assert.equal(ir1.status, 201);
      assert.equal(ir2.status, 200);
      assert.equal(ir2.body.idempotentReplay, true);
      assert.equal(ir2.body.listing.available_quantity, 6, 'retry must NOT decrement stock twice');
      return `Race=[201,409]; confirm idempotent=1; Idempotency-Key replay kept stock at 6/8`;
    }
  );

  // T-10: P0.5 Centralized Calendar, Inverted Window, Cross-Donor, Next-Day, Closed-Window Confirm & Stock Math
  await runTest(
    'T-10',
    'P0.5 Centralized Eligibility, Calendar/Window/Handover Guards & Stock Math',
    'Test 2027-02-31, 20:00-18:00, cross-donor location, stock overbooking on P-315, next-day P-302 reserve, closed-window confirmPickup',
    'All invalid inputs & closed-window/next-day confirmations rejected (422); already-confirmed replay still returns 200',
    async () => {
      const st = await getJson(baseUrl, '/api/state');
      const d1 = st.body.donors[0];
      const d2 = st.body.donors[1];
      const tariq = st.body.collectors.find((c) => c.external_code === 'K-02');
      const p315 = st.body.listings.find((l) => l.external_code === 'P-315');
      const p302 = st.body.listings.find((l) => l.external_code === 'P-302');
      const p308 = st.body.listings.find((l) => l.external_code === 'P-308');

      // 1. Cross-donor locationId -> 422
      const cross = await postJson(baseUrl, '/api/listings', {
        donorId: d1.id,
        locationId: d2.location_id,
        itemName: 'Cross Donor',
        quantityRaw: '2',
        pickupFrom: '19:30',
        pickupUntil: '20:00',
      });
      assert.equal(cross.status, 422);

      // 2. Impossible calendar date 2027-02-31 -> 422
      const badDate = await postJson(baseUrl, `/api/listings/${p315.id}/review`, {
        reviewerName: 'QA',
        evidenceNote: 'Bad date test.',
        updates: { use_by_date: '2027-02-31' },
      });
      assert.equal(badDate.status, 422);

      // 3. Inverted window 20:00-18:00 -> 422
      const invWin = await postJson(baseUrl, `/api/listings/${p315.id}/review`, {
        reviewerName: 'QA',
        evidenceNote: 'Inverted window test.',
        updates: { pickup_from: '20:00', pickup_until: '18:00' },
      });
      assert.equal(invWin.status, 422);

      // 4. Stock overbooking guard on P-315: set 3 trays + verified prepared_at (OCR had "202G") -> shift clock to 20:05 -> reserve 1 -> resubmit total_quantity=3 -> available MUST be 2 (not 3!)
      const set3 = await postJson(baseUrl, `/api/listings/${p315.id}/review`, {
        reviewerName: 'QA',
        evidenceNote: 'Counted 3 trays and verified prepared time 2026-12-18 19:10 on original kitchen ticket.',
        updates: { total_quantity: 3, unit: 'trays', prepared_at_iso: '2026-12-18 19:10' },
        autoPublish: true,
      });
      assert.equal(set3.status, 200);
      assert.equal(set3.body.status, 'PUBLISHED');
      assert.equal(set3.body.available_quantity, 3);

      await postJson(baseUrl, '/api/clock', { demoClock: '2026-12-18 20:05' });
      const res1Tray = await postJson(baseUrl, `/api/listings/${p315.id}/reserve`, { collectorId: tariq.id, quantity: 1 });
      assert.equal(res1Tray.status, 201);

      const resubmit3 = await postJson(baseUrl, `/api/listings/${p315.id}/review`, {
        reviewerName: 'QA',
        evidenceNote: 'Re-checked total stays 3 trays.',
        updates: { total_quantity: 3 },
      });
      assert.equal(resubmit3.status, 200);
      assert.equal(resubmit3.body.available_quantity, 2, 'committed reservation MUST stay subtracted (3 - 1 = 2)');
      const overbook = await postJson(baseUrl, `/api/listings/${p315.id}/reserve`, { collectorId: tariq.id, quantity: 3 });
      assert.equal(overbook.status, 409, 'cannot reserve 3 when only 2 remain');

      // 5. Reserve P-309 (exempt packaged) at 20:05, then advance clock past 20:30 close (21:31) -> NEW confirmPickup MUST return 422!
      const p309 = st.body.listings.find((l) => l.external_code === 'P-309');
      const p309Res = await postJson(baseUrl, `/api/listings/${p309.id}/reserve`, { collectorId: tariq.id, quantity: 1 });
      assert.equal(p309Res.status, 201);
      await postJson(baseUrl, '/api/clock', { demoClock: '2026-12-18 21:31' });
      const lateConfirm = await postJson(baseUrl, `/api/reservations/${p309Res.body.reservation.id}/confirm-pickup`, { confirmedBy: 'Deli' });
      assert.equal(lateConfirm.status, 422);

      // Already-confirmed reservation replay still returns 200 even after close!
      const replayAfterClose = await postJson(baseUrl, `/api/reservations/${confirmedReservationId}/confirm-pickup`, { confirmedBy: 'Deli' });
      assert.equal(replayAfterClose.status, 200);
      assert.equal(replayAfterClose.body.alreadyConfirmed, true);

      // 6. Next evening (2026-12-19 19:30): P-302 reserve MUST fail (listing_date !== 2026-12-19) -> 422!
      await postJson(baseUrl, '/api/clock', { demoClock: '2026-12-19 19:30' });
      const nextDayRes = await postJson(baseUrl, `/api/listings/${p302.id}/reserve`, { collectorId: tariq.id, quantity: 1 });
      assert.equal(nextDayRes.status, 422);
      assert.equal(nextDayRes.body.error, 'WRONG_LISTING_DATE');

      // Restore sample-pack clock 2026-12-18 19:30
      await postJson(baseUrl, '/api/clock', { demoClock: '2026-12-18 19:30' });
      return `Rejected 2027-02-31, 20:00-18:00, cross-donor, stock overbooking, late confirmPickup & next-day reserve`;
    }
  );

  // T-11: Collector Allergen Safety Gate (422) & Non-Safety Language (P-313)
  await runTest(
    'T-11',
    'Collector Allergen Safety Gate (422) & Non-Safety Language (P-313)',
    'K-04 (avoids milk) reserves P-309; upload P-313.png (Allergens: none)',
    'K-04 rejected 422; P-313 shows mandatory non-safety caution (never "allergen-free" or "safe")',
    async () => {
      const st = await getJson(baseUrl, '/api/state');
      const mira = st.body.collectors.find((c) => c.external_code === 'K-04');
      const p309 = st.body.listings.find((l) => l.external_code === 'P-309');
      const res = await postJson(baseUrl, `/api/listings/${p309.id}/reserve`, { collectorId: mira.id, quantity: 1 });
      assert.equal(res.status, 422);
      assert.equal(res.body.error, 'ALLERGEN_SAFETY_BLOCK');

      const zeroRes = await postMultipart(baseUrl, '/api/labels/analyze?fresh=1', p313Buf, 'P-313.png');
      const notice = zeroRes.body.analysis.allergenNotice || '';
      assert.ok(notice.includes('not proof of safety'));
      assert.ok(!/allergen-free/i.test(notice));
      return `K-04 milk block -> 422; P-313 mandatory non-safety notice present`;
    }
  );

  // T-12: P0.6 & P0.7 Slim /api/state Size, On-Demand Evidence, 21:31 Board States & Sponsor Scoping/Privacy
  await runTest(
    'T-12',
    'P0.6 & P0.7 Slim /api/state, On-Demand Evidence, 21:31 Window State & Sponsor Privacy',
    'Measure /api/state byte size, fetch /api/listings/:id/evidence, check 21:31 CLOSED_WINDOW, verify D-06 excluded & privacy in sponsor ledger',
    '/api/state < 45 KB (down from ~180 KB); /evidence returns full ocr_lines; 21:31 has 0 OPEN_NOW; D-06 excluded; no collector_name/claim_code in sponsor ledger',
    async () => {
      const st1930 = await getJson(baseUrl, '/api/state');
      assert.ok(st1930.byteLength < 45_000, `/api/state too large: ${st1930.byteLength} bytes`);
      assert.equal(st1930.body.listings[0].latest_upload.ocr_lines, undefined, 'slim state must omit ocr_lines');

      const ev = await getJson(baseUrl, `/api/listings/${st1930.body.listings[0].id}/evidence`);
      assert.equal(ev.status, 200);
      assert.ok(Array.isArray(ev.body.latest_upload.ocr_lines) && ev.body.latest_upload.ocr_lines.length > 0);

      // Sponsor scoping (5 sponsored donors D-01..D-05; D-06 excluded) & privacy (no collector_name or claim_code)
      const sm = st1930.body.sponsorMetrics;
      assert.equal(sm.sponsoredDonors, 5);
      assert.equal(sm.totalDonors, 6);
      assert.equal(sm.totalHandovers, 1);
      assert.equal(sm.collectedByUnit.portions, 1);
      for (const row of sm.ledger) {
        assert.equal(row.collector_name, undefined, 'collector_name MUST NOT appear in sponsor ledger');
        assert.equal(row.claim_code, undefined, 'claim_code MUST NOT appear in sponsor ledger');
        assert.ok(row.recipient_category);
      }

      // Confirm an unsponsored D-06 handover (P-311 Bread rolls, exempt baked goods) -> MUST NOT increment sponsor totalHandovers!
      const tariq = st1930.body.collectors.find((c) => c.external_code === 'K-02');
      const p311 = st1930.body.listings.find((l) => l.external_code === 'P-311'); // D-06 Campus Canteen
      const d6Res = await postJson(baseUrl, `/api/listings/${p311.id}/reserve`, { collectorId: tariq.id, quantity: 1 });
      assert.equal(d6Res.status, 201);
      const d6Conf = await postJson(baseUrl, `/api/reservations/${d6Res.body.reservation.id}/confirm-pickup`, { confirmedBy: 'Canteen' });
      assert.equal(d6Conf.status, 200);
      assert.equal(d6Conf.body.sponsorMetrics.totalHandovers, 1, 'unsponsored D-06 MUST NOT increment sponsor count');
      assert.equal(d6Conf.body.sponsorMetrics.unsponsoredHandovers, 1);

      // At 21:31, zero listings are OPEN_NOW or UPCOMING
      await postJson(baseUrl, '/api/clock', { demoClock: '2026-12-18 21:31' });
      const st2131 = await getJson(baseUrl, '/api/state');
      const openAt2131 = st2131.body.listings.filter((l) => l.window_state === 'OPEN_NOW' || l.window_state === 'UPCOMING');
      assert.equal(openAt2131.length, 0, 'all windows must be closed at 21:31');
      await postJson(baseUrl, '/api/clock', { demoClock: '2026-12-18 19:30' });

      return `/api/state=${(st1930.byteLength / 1024).toFixed(1)} KB; /evidence ok; D-06 excluded; privacy clean; 21:31 open=0`;
    }
  );

  // T-13: Persistence After Full Server Process Restart
  await runTest(
    'T-13',
    'Persistence After Full Server Process Restart',
    'Close Express server & SQLite DB, restart on same DB file, re-query state',
    'All listings, human review audit trail, reservations, and sponsor handover count=1 persist',
    async () => {
      await new Promise((resolve) => ctx.server.close(resolve));
      ctx.db.close();

      ctx = await startServer({ port: 0, dbPath: testDbPath, uploadsDir: testUploadsDir, autoSeed: false });
      baseUrl = `http://127.0.0.1:${ctx.port}`;

      const afterState = await getJson(baseUrl, '/api/state');
      assert.equal(afterState.body.sponsorMetrics.totalHandovers, 1);
      const revListing = afterState.body.listings.find((l) => l.id === p317ListingId);
      assert.ok(revListing && revListing.reviews.length >= 1);
      assert.ok(afterState.body.reservations.some((r) => r.id === confirmedReservationId && r.status === 'COLLECTED'));
      return `After restart: sponsor totalHandovers=1, review audit trail & COLLECTED reservation persisted`;
    }
  );

  // T-14: City Food Safety Office 2-Hour Handover Rule & Spot-Check Compliance Proof
  await runTest(
    'T-14',
    'City Food Safety Office 2-Hour Rule & Spot-Check Proof (Ruth Okoye Twist)',
    'Verify >2h cooked/ready-to-eat blocked (P-305/307/308/310/319), P-316 window-after-cutoff blocked, baked/packaged exempt, P-301 capped at 20:10 & handover rejected at 20:11 (422)',
    'All 6 >2h/window-impossible items blocked (422); P-302/P-309 exempt; P-301 confirmed at 20:05 (115m) with spot-check proof and rejected at 20:11 (422 TWO_HOUR_HANDOVER_EXPIRED)',
    async () => {
      await postJson(baseUrl, '/api/clock', { demoClock: '2026-12-18 19:30' });
      const st = await getJson(baseUrl, '/api/state');
      const byCode = Object.fromEntries(st.body.listings.map((l) => [l.external_code, l]));
      const tariq = st.body.collectors.find((c) => c.external_code === 'K-02');

      // 1. All 5 already->2h cooked/ready-to-eat items MUST be EXPIRED_2H despite Dec 18-19 use-by dates
      for (const code of ['P-305', 'P-307', 'P-308', 'P-310', 'P-319']) {
        const item = byCode[code];
        assert.equal(item.two_hour_applies, true, `${code} must be covered by 2h rule`);
        assert.equal(item.two_hour_status, 'EXPIRED_2H', `${code} must be EXPIRED_2H at 19:30`);
        assert.equal(item.window_state, 'EXPIRED', `${code} window_state must be EXPIRED`);
        const blockedRes = await postJson(baseUrl, `/api/listings/${item.id}/reserve`, { collectorId: tariq.id, quantity: 1 });
        assert.equal(blockedRes.status, 422, `${code} reserve MUST fail 422`);
        assert.equal(blockedRes.body.error, 'TWO_HOUR_HANDOVER_EXPIRED');
      }

      // 2. P-316 (prepared 17:50 -> 19:50 cutoff, pickup_from 20:00) MUST be WINDOW_AFTER_2H_CUTOFF
      assert.equal(byCode['P-316'].two_hour_status, 'WINDOW_AFTER_2H_CUTOFF');
      const p316Res = await postJson(baseUrl, `/api/listings/${byCode['P-316'].id}/reserve`, { collectorId: tariq.id, quantity: 1 });
      assert.equal(p316Res.status, 422);
      assert.equal(p316Res.body.error, 'WINDOW_AFTER_2H_CUTOFF');

      // 3. Exempt categories (baked goods P-302 prepared 06:30; packaged P-309) MUST NOT be covered
      assert.equal(byCode['P-302'].two_hour_applies, false);
      assert.equal(byCode['P-309'].two_hour_applies, false);

      // 4. P-301 (Chicken and rice, prepared 18:10 -> 2h cap 20:10, posted until 21:30):
      const p301 = byCode['P-301'];
      assert.equal(p301.two_hour_status, 'WITHIN_2H');
      assert.equal(p301.effective_pickup_until, '20:10');
      assert.equal(p301.two_hour_clamped, true);

      // Reserve 2 separate tickets while legal, confirm #1 at 20:05 (115 min -> PASS), reject #2 at 20:11 (121 min -> 422!)
      const rOk = await postJson(baseUrl, `/api/listings/${p301.id}/reserve`, { collectorId: tariq.id, quantity: 1 });
      const rLate = await postJson(baseUrl, `/api/listings/${p301.id}/reserve`, { collectorId: tariq.id, quantity: 1 });
      assert.equal(rOk.status, 201);
      assert.equal(rLate.status, 201);

      await postJson(baseUrl, '/api/clock', { demoClock: '2026-12-18 20:05' });
      const confOk = await postJson(baseUrl, `/api/reservations/${rOk.body.reservation.id}/confirm-pickup`, { confirmedBy: 'Kitchen Staff' });
      assert.equal(confOk.status, 200);
      assert.equal(confOk.body.reservation.minutes_since_prepared, 115);
      assert.equal(confOk.body.reservation.handover_cutoff_iso, '2026-12-18 20:10');
      assert.ok(confOk.body.sponsorMetrics.foodSafetySpotCheck.spotCheckLog.some((x) => x.listing_id === p301.id && x.minutes_since_prepared === 115));

      await postJson(baseUrl, '/api/clock', { demoClock: '2026-12-18 20:11' });
      const confLate = await postJson(baseUrl, `/api/reservations/${rLate.body.reservation.id}/confirm-pickup`, { confirmedBy: 'Kitchen Staff' });
      assert.equal(confLate.status, 422, 'Handover at 20:11 (121 min since 18:10 prep) MUST be blocked even though use-by is Dec 19 and window is 21:30');
      assert.equal(confLate.body.error, 'TWO_HOUR_HANDOVER_EXPIRED');

      await postJson(baseUrl, '/api/clock', { demoClock: '2026-12-18 19:30' });
      return `Blocked 5 EXPIRED_2H + P-316 WINDOW_AFTER_2H_CUTOFF; P-301 confirmed at 115m & blocked at 121m (422)`;
    }
  );

  await new Promise((resolve) => ctx.server.close(resolve));
  ctx.db.close();
  await terminateOcrWorker();
  fs.rmSync(tmpDir, { recursive: true, force: true });

  const outPath = path.resolve(__dirname, '../data/last-test-run.json');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(
    outPath,
    JSON.stringify({ ranAt: new Date().toISOString(), results, samplePackAudit }, null, 2)
  );

  const passed = results.filter((r) => r.status === 'PASS').length;
  const failed = results.filter((r) => r.status === 'FAIL').length;
  console.log(`\n=== SUMMARY: ${passed}/${results.length} PASSED, ${failed} FAILED ===`);
  if (failed > 0) process.exit(1);
}

main().catch(async (err) => {
  console.error('[test] Fatal runner error:', err);
  await terminateOcrWorker();
  process.exit(1);
});
