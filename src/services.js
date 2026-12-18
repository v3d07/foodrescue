/**
 * Core FoodRescue domain services & non-negotiable server-side safety invariants.
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const { runImmediateTransaction, getAppState } = require('./db');
const { runLocalOcr } = require('./ocr');
const { analyzeOcrLines, normalizeAllergenKey, NON_SAFETY_NOTICE, ALLERGEN_DISPLAY_NAMES } = require('./rules');
const { getSarajevoNow, isValidHHMM, isPastUseByDate, parseTimestampIso } = require('./time');
const {
  defaultMadeOnSite,
  isTwoHourRuleApplicable,
  evaluateTwoHourRule,
  isValidCalendarDate,
  validatePickupWindow,
  computeWindowState,
  findAllergenOverlap,
  evaluateActiveEligibility,
} = require('./eligibility');

const DEFAULT_UPLOADS_DIR = path.resolve(__dirname, '../data/uploads');
const ALLOWED_IMAGE_FORMATS = new Set(['png', 'jpeg', 'webp']);

function resolveUploadsDir(uploadsDir) {
  return uploadsDir || process.env.UPLOADS_DIR || DEFAULT_UPLOADS_DIR;
}

class HttpError extends Error {
  constructor(status, error, message, details = null) {
    super(message);
    this.status = status;
    this.error = error;
    this.details = details;
  }
}

function safeJsonParse(str, fallback) {
  try {
    return str ? JSON.parse(str) : fallback;
  } catch {
    return fallback;
  }
}

function getEffectiveNow(db) {
  const demoClock = getAppState(db, 'demo_clock', null);
  return getSarajevoNow(demoClock);
}

function parseStrictQuantity(raw) {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function normalizeItemForDupCheck(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function formatFindingRow(row) {
  return {
    id: row.id,
    label_upload_id: row.label_upload_id,
    listing_id: row.listing_id,
    finding_type: row.finding_type,
    normalized_value: row.normalized_value,
    status: row.status,
    source_filename: row.source_filename,
    exact_excerpt: row.exact_excerpt,
    line_index: row.line_index,
    bbox: safeJsonParse(row.bbox_json, null),
    rule_id: row.rule_id,
    confidence: row.confidence,
    reason: row.reason,
    resolution_guidance: row.resolution_guidance,
  };
}

function formatUploadRow(u, { slim = false } = {}) {
  const base = {
    id: u.id,
    listing_id: u.listing_id,
    original_filename: u.original_filename,
    image_url: `/${String(u.stored_path || '').replace(/^\/+/, '')}`,
    ocr_engine: u.ocr_engine,
    ocr_avg_confidence: u.ocr_avg_confidence,
  };
  if (!slim) {
    base.image_width = u.image_width;
    base.image_height = u.image_height;
    base.analyzed_at = u.analyzed_at;
    base.sha256 = u.sha256;
    base.ocr_languages = u.ocr_languages;
    base.ocr_preprocessing = u.ocr_preprocessing;
    base.ocr_raw_text = u.ocr_raw_text;
    base.ocr_lines = safeJsonParse(u.ocr_lines_json, []);
  }
  return base;
}

/**
 * Derive structured extraction fields strictly from stored label_findings of an upload.
 */
function summarizeUploadFindings(db, uploadId) {
  const findings = db
    .prepare('SELECT * FROM label_findings WHERE label_upload_id = ? ORDER BY id ASC')
    .all(uploadId);

  const contains = [...new Set(findings.filter((f) => f.finding_type === 'CONTAINS').map((f) => f.normalized_value).filter(Boolean))];
  const mayContain = [...new Set(findings.filter((f) => f.finding_type === 'MAY_CONTAIN').map((f) => f.normalized_value).filter(Boolean))];
  const storageNotes = [...new Set(findings.filter((f) => f.finding_type === 'STORAGE_NOTE').map((f) => f.normalized_value).filter(Boolean))];
  const labelItemFinding = findings.find((f) => f.finding_type === 'LABEL_ITEM');
  const preparedFinding = findings.find((f) => f.finding_type === 'PREPARED_AT');
  const preparedAtIso = preparedFinding && preparedFinding.status === 'SUPPORTED' ? preparedFinding.normalized_value : null;
  const preparedAtRaw = preparedFinding
    ? preparedFinding.exact_excerpt.replace(/^(?:prepared|packed|made|pripremljeno|pakovano)\s*[:;-]?\s*/i, '').trim() || preparedFinding.normalized_value
    : null;
  const useByFindings = findings.filter((f) => f.finding_type === 'USE_BY' && f.status === 'SUPPORTED');
  const bestBeforeFindings = findings.filter((f) => f.finding_type === 'BEST_BEFORE' && f.status === 'SUPPORTED');
  const hasDateConflict = findings.some(
    (f) => f.finding_type === 'CONFLICT' && f.status === 'CHECK_BY_HAND' && String(f.rule_id || '').startsWith('DATE_')
  );

  const uniqueUseBy = [...new Set(useByFindings.map((f) => f.normalized_value).filter(Boolean))];
  const useByDate = !hasDateConflict && uniqueUseBy.length === 1 ? uniqueUseBy[0] : null;
  const uniqueBestBefore = [...new Set(bestBeforeFindings.map((f) => f.normalized_value).filter(Boolean))];
  const bestBeforeDate = uniqueBestBefore.length === 1 ? uniqueBestBefore[0] : null;

  const holdItems = [];
  for (const f of findings.filter((x) => x.status === 'CHECK_BY_HAND')) {
    const rid = String(f.rule_id || '');
    // PREPARED_TIME_UNCLEAR is scoped strictly to covered food types (cooked meal / ready-to-eat made on site)
    if (rid === 'PREPARED_TIME_UNCLEAR' || f.finding_type === 'PREPARED_AT') continue;
    const field = rid.startsWith('DATE_') ? 'use_by_date' : 'allergens';
    if (!holdItems.some((h) => h.field === field && h.code === rid && h.reason === f.reason)) {
      holdItems.push({
        field,
        code: rid || 'OCR_CHECK_BY_HAND',
        reason: f.reason,
        resolution_guidance: f.resolution_guidance || 'Inspect original package and verify in Human Review.',
      });
    }
  }

  return {
    findings: findings.map(formatFindingRow),
    contains,
    mayContain,
    storageNotes,
    labelItemName: labelItemFinding ? labelItemFinding.normalized_value : null,
    preparedAtRaw,
    preparedAtIso,
    useByDate,
    bestBeforeDate,
    holdItems,
  };
}

/**
 * Validate image buffer BEFORE writing to disk, run real offline OCR + rules,
 * persist label_uploads + label_findings, and return normalized metadata.
 */
async function analyzeAndStoreLabel(
  db,
  { buffer, originalFilename, listingId = null, bypassCache = false, uploadsDir = null }
) {
  if (!buffer || buffer.length === 0) {
    throw new HttpError(400, 'EMPTY_FILE', 'Uploaded label file is empty.');
  }

  // Validate image strictly BEFORE writing anything to disk (prevents 500s & leaked corrupt files)
  let meta;
  try {
    meta = await sharp(buffer).metadata();
  } catch {
    throw new HttpError(
      422,
      'INVALID_IMAGE',
      'Uploaded file is corrupt or not a readable image (expected PNG, JPG, or WEBP).'
    );
  }
  if (!meta || !meta.format || !ALLOWED_IMAGE_FORMATS.has(meta.format) || !meta.width || !meta.height) {
    throw new HttpError(
      422,
      'UNSUPPORTED_IMAGE_FORMAT',
      `Unsupported image format "${meta?.format || 'unknown'}". Upload a valid PNG, JPG, or WEBP photo.`
    );
  }

  const targetDir = resolveUploadsDir(uploadsDir);
  fs.mkdirSync(targetDir, { recursive: true });
  const ext = meta.format === 'jpeg' ? '.jpg' : `.${meta.format}`;
  const uniqueName = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`;
  const storedPath = path.join(targetDir, uniqueName);

  const ocr = await runLocalOcr(buffer, { db, bypassCache });
  const safeOriginalName = path.basename(originalFilename || uniqueName);
  const analysis = analyzeOcrLines(ocr, safeOriginalName);

  // Only write validated file to disk after decode & OCR succeed
  fs.writeFileSync(storedPath, buffer);
  const nowIso = new Date().toISOString();

  const uploadId = runImmediateTransaction(db, () => {
    const info = db
      .prepare(
        `INSERT INTO label_uploads (
          listing_id, original_filename, stored_path, sha256,
          ocr_engine, ocr_languages, ocr_preprocessing,
          ocr_raw_text, ocr_avg_confidence, ocr_lines_json,
          image_width, image_height, analyzed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        listingId,
        safeOriginalName,
        `uploads/${uniqueName}`,
        ocr.sha256,
        ocr.ocrEngine,
        ocr.ocrLanguages,
        ocr.ocrPreprocessing,
        ocr.rawText,
        ocr.avgConfidence,
        JSON.stringify(ocr.lines),
        ocr.imageWidth,
        ocr.imageHeight,
        nowIso
      );
    const id = Number(info.lastInsertRowid);

    const insertFinding = db.prepare(
      `INSERT INTO label_findings (
        label_upload_id, listing_id, finding_type, normalized_value, status,
        source_filename, exact_excerpt, line_index, bbox_json,
        rule_id, confidence, reason, resolution_guidance
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    for (const f of analysis.findings) {
      insertFinding.run(
        id,
        listingId,
        f.finding_type,
        f.normalized_value ?? null,
        f.status,
        f.source_filename,
        f.exact_excerpt,
        f.line_index,
        f.bbox ? JSON.stringify(f.bbox) : null,
        f.rule_id,
        f.confidence,
        f.reason,
        f.resolution_guidance ?? null
      );
    }

    return id;
  });

  const savedFindings = db
    .prepare('SELECT * FROM label_findings WHERE label_upload_id = ? ORDER BY id ASC')
    .all(uploadId)
    .map(formatFindingRow);

  const imageUrl = `/uploads/${uniqueName}`;
  return {
    // Normalized snake_case fields (consistent with saved upload objects)
    id: uploadId,
    original_filename: safeOriginalName,
    image_url: imageUrl,
    sha256: ocr.sha256,
    ocr_engine: ocr.ocrEngine,
    ocr_languages: ocr.ocrLanguages,
    ocr_preprocessing: ocr.ocrPreprocessing,
    ocr_raw_text: ocr.rawText,
    ocr_avg_confidence: ocr.avgConfidence,
    ocr_lines: ocr.lines,
    image_width: ocr.imageWidth,
    image_height: ocr.imageHeight,
    analyzed_at: nowIso,
    // Backwards-compatible camelCase aliases
    uploadId,
    imageUrl,
    originalFilename: safeOriginalName,
    fromCache: ocr.fromCache,
    ocrEngine: ocr.ocrEngine,
    ocrLanguages: ocr.ocrLanguages,
    ocrPreprocessing: ocr.ocrPreprocessing,
    ocrRawText: ocr.rawText,
    ocrAvgConfidence: ocr.avgConfidence,
    ocrLines: ocr.lines,
    imageWidth: ocr.imageWidth,
    imageHeight: ocr.imageHeight,
    analysis: {
      ...analysis,
      findings: savedFindings,
    },
  };
}

function findPossibleDuplicate(
  db,
  { donorId, itemName, quantityRaw, pickupFrom, pickupUntil, preparedAtRaw, listingDate, excludeListingId = null }
) {
  const candidates = db
    .prepare('SELECT * FROM listings WHERE donor_id = ? AND listing_date = ? ORDER BY id ASC')
    .all(donorId, listingDate);
  const normTarget = normalizeItemForDupCheck(itemName);
  const normPrep = (preparedAtRaw || '').trim().toLowerCase();

  for (const c of candidates) {
    if (excludeListingId && c.id === excludeListingId) continue;
    const sameItem = normalizeItemForDupCheck(c.item_name) === normTarget;
    const sameWindow = c.pickup_from === pickupFrom && (c.pickup_until || '') === (pickupUntil || '');
    const sameQty = String(c.quantity_raw || '').trim() === String(quantityRaw || '').trim();
    const samePrep = normPrep.length >= 8 && (c.prepared_at_raw || '').trim().toLowerCase() === normPrep;
    if (sameItem && (samePrep || (sameWindow && sameQty))) {
      return c;
    }
  }
  return null;
}

/**
 * Build structured field-scoped hold_items and initial status strictly from data + OCR findings.
 */
function buildInitialHoldsAndStatus({
  hasLabelUpload,
  foodType,
  madeOnSite,
  preparedAtRaw = null,
  preparedAtIso = null,
  quantityRaw,
  totalQuantity,
  pickupFrom,
  pickupUntil,
  locationClosesAt,
  useByDate,
  bestBeforeDate,
  ocrHoldItems = [],
  duplicateOf = null,
  now,
  todaySarajevo,
  requirePublish = false,
}) {
  const holdItems = [];
  const addHold = (field, code, reason, resolution_guidance) => {
    if (!holdItems.some((h) => h.field === field && h.code === code && h.reason === reason)) {
      holdItems.push({ field, code, reason, resolution_guidance });
    }
  };

  // 1. Expired use-by date -> EXPIRED
  if (useByDate && isPastUseByDate(useByDate, todaySarajevo)) {
    const reason = `Expired: label use-by date (${useByDate}) is before today (${todaySarajevo}).`;
    return {
      status: 'EXPIRED',
      holdItems: [{ field: 'use_by_date', code: 'LISTING_EXPIRED', reason, resolution_guidance: 'Do not distribute expired food.' }],
      holdReasons: [reason],
    };
  }

  // 1b. City Food Safety Office 2-hour rule (overrides use-by date for cooked meals & ready-to-eat made on site)
  const effectiveNow = now || { date: todaySarajevo, time: '00:00', iso: `${todaySarajevo} 00:00` };
  const twoHour = evaluateTwoHourRule(
    {
      food_type: foodType,
      made_on_site: madeOnSite,
      prepared_at_raw: preparedAtRaw,
      prepared_at_iso: preparedAtIso,
      pickup_from: pickupFrom,
      pickup_until: pickupUntil,
      listing_date: todaySarajevo,
    },
    effectiveNow
  );
  if (twoHour.status === 'EXPIRED_2H' || twoHour.status === 'WINDOW_AFTER_2H_CUTOFF') {
    return {
      status: 'EXPIRED',
      holdItems: [
        {
          field: 'prepared_at',
          code: twoHour.code,
          reason: twoHour.reason,
          resolution_guidance:
            twoHour.status === 'WINDOW_AFTER_2H_CUTOFF'
              ? 'Move pickup_from earlier than the 2-hour handover limit or do not distribute.'
              : 'Do not hand over cooked or ready-to-eat food more than 2 hours after preparation.',
        },
      ],
      holdReasons: [twoHour.reason],
    };
  }
  if (twoHour.status === 'MISSING_PREPARED') {
    addHold(
      'prepared_at',
      twoHour.code,
      twoHour.reason,
      'Inspect the original label and enter the verified preparation date & 24h time (YYYY-MM-DD HH:MM) in Human Review.'
    );
  }

  // 2. Missing label evidence gate
  if (!hasLabelUpload) {
    addHold(
      'missing_label',
      'MISSING_LABEL_PHOTO',
      'Check by hand: no food label photo was attached.',
      'Attach a verified label photo OR inspect the physical package and explicitly confirm Contains & May-Contain allergens in Human Review.'
    );
    addHold(
      'allergens',
      'UNVERIFIED_ALLERGENS_NO_LABEL',
      'Check by hand: allergens have not been verified from a label.',
      'Explicitly confirm Contains and May-Contain allergens in Human Review after inspecting the physical package.'
    );
  }

  // 3. Non-numeric or missing quantity
  if (totalQuantity === null || totalQuantity === undefined) {
    addHold(
      'quantity',
      'NON_NUMERIC_QUANTITY',
      `Check by hand: non-numeric quantity ("${quantityRaw}") — enter an exact countable integer quantity and unit before publishing.`,
      'Count exact portions/trays and enter a positive integer in Human Review.'
    );
  }

  // 4. Pickup window validation (missing, inverted, or after closing)
  const win = validatePickupWindow({ pickupFrom, pickupUntil, closesAt: locationClosesAt });
  if (!win.ok) {
    const reason =
      win.code === 'MISSING_PICKUP_END'
        ? `Missing pickup end time — check by hand (donor closes at ${locationClosesAt}; confirm with donor before publishing).`
        : `Check by hand: ${win.message}`;
    addHold(
      'pickup_window',
      win.code,
      reason,
      `Confirm a valid pickup window ending at or before ${locationClosesAt}.`
    );
  }

  // 5. OCR / label holds (preserving their field scope: use_by_date vs allergens)
  for (const h of ocrHoldItems) {
    addHold(h.field || 'allergens', h.code || 'OCR_HOLD', h.reason, h.resolution_guidance || null);
  }

  // 6. Missing use-by date fallback
  if (!useByDate && !holdItems.some((h) => h.field === 'use_by_date')) {
    addHold(
      'use_by_date',
      bestBeforeDate ? 'DATE_BEST_BEFORE_ONLY_NO_USE_BY' : 'DATE_USE_BY_MISSING',
      bestBeforeDate
        ? `Check by hand: only a best-before date (${bestBeforeDate}) is present; verify safety use-by date.`
        : 'Check by hand: missing verified use-by date.',
      'Inspect the physical package and enter the verified YYYY-MM-DD use-by date.'
    );
  }

  // 7. Duplicate warning
  if (duplicateOf) {
    const refLabel = duplicateOf.external_code
      ? `${duplicateOf.external_code} (#${duplicateOf.id})`
      : `#${duplicateOf.id}`;
    addHold(
      'duplicate',
      'POSSIBLE_DUPLICATE',
      `Possible duplicate of ${refLabel} (${duplicateOf.item_name}) — check by hand so shelters do not double-count portions.`,
      'Confirm with donor whether this is a separate batch before clearing duplicate hold.'
    );
  }

  const holdReasons = holdItems.map((h) => h.reason);
  if (holdItems.length > 0) {
    return { status: 'HOLD_CHECK_BY_HAND', holdItems, holdReasons };
  }

  return {
    status: requirePublish ? 'PUBLISHED' : 'DRAFT',
    holdItems: [],
    holdReasons: [],
  };
}

/**
 * Validate and store an optional donor food photo (separate from label OCR proof).
 * Validates strictly via sharp before writing to disk (never 500 on corrupt files).
 */
async function storeFoodPhoto({ buffer, originalFilename, uploadsDir = null }) {
  if (!buffer || buffer.length === 0) {
    throw new HttpError(400, 'EMPTY_FILE', 'Uploaded food photo is empty.');
  }
  let meta;
  try {
    meta = await sharp(buffer).metadata();
  } catch {
    throw new HttpError(422, 'INVALID_IMAGE', 'Food photo is corrupt or unreadable (expected PNG, JPG, or WEBP).');
  }
  if (!meta || !meta.format || !ALLOWED_IMAGE_FORMATS.has(meta.format) || !meta.width || !meta.height) {
    throw new HttpError(422, 'UNSUPPORTED_IMAGE_FORMAT', 'Food photo must be PNG, JPG, or WEBP.');
  }

  const targetDir = resolveUploadsDir(uploadsDir);
  fs.mkdirSync(targetDir, { recursive: true });
  const uniqueName = `food-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.jpg`;
  const dest = path.join(targetDir, uniqueName);
  // Normalize orientation & save web-friendly JPEG
  const outBuf = await sharp(buffer)
    .rotate()
    .resize(960, 600, { fit: 'cover', withoutEnlargement: true })
    .jpeg({ quality: 84 })
    .toBuffer();
  fs.writeFileSync(dest, outBuf);

  return {
    food_photo_path: `uploads/${uniqueName}`,
    food_photo_url: `/uploads/${uniqueName}`,
    original_filename: path.basename(originalFilename || uniqueName),
  };
}

/**
 * Create a new listing with strict donor/location ownership, bound-upload protection, and field-scoped holds.
 */
function createListing(db, payload, nowSarajevo = null) {
  const now = nowSarajevo || getEffectiveNow(db);
  const {
    externalCode = null,
    donorId,
    locationId,
    itemName,
    foodType = 'cooked meal',
    madeOnSite = null,
    preparedAtIso = null,
    quantityRaw,
    unit = 'portions',
    pickupFrom,
    pickupUntil = null,
    labelUploadId = null,
    foodPhotoPath = null,
    autoPublish = true,
    isSynthetic = null,
    createdAt = null,
  } = payload;

  if (!donorId || !locationId || !itemName || !pickupFrom) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'donorId, locationId, itemName, and pickupFrom are required.');
  }
  if (!isValidHHMM(String(pickupFrom).trim())) {
    throw new HttpError(400, 'INVALID_PICKUP_FROM', `pickupFrom ("${pickupFrom}") must be a valid 24h HH:MM time.`);
  }

  const donor = db.prepare('SELECT * FROM donors WHERE id = ?').get(donorId);
  const location = db.prepare('SELECT * FROM locations WHERE id = ?').get(locationId);
  if (!donor || !location) {
    throw new HttpError(404, 'NOT_FOUND', 'Donor or location not found.');
  }
  if (Number(location.donor_id) !== Number(donor.id)) {
    throw new HttpError(422, 'LOCATION_DONOR_MISMATCH', 'Selected location does not belong to the selected donor.');
  }

  const cleanUntil = pickupUntil && String(pickupUntil).trim() ? String(pickupUntil).trim() : null;
  // If user explicitly provided pickupUntil on creation, reject syntactically malformed or inverted windows cleanly?
  // Note: blank pickupUntil is allowed and routes cleanly to HOLD_CHECK_BY_HAND (matching P-317!).
  if (cleanUntil && !isValidHHMM(cleanUntil)) {
    throw new HttpError(400, 'INVALID_PICKUP_UNTIL', `pickupUntil ("${cleanUntil}") must be a valid 24h HH:MM time.`);
  }

  let summary = {
    contains: [],
    mayContain: [],
    storageNotes: [],
    labelItemName: null,
    preparedAtRaw: null,
    preparedAtIso: null,
    useByDate: null,
    bestBeforeDate: null,
    holdItems: [],
  };

  if (labelUploadId) {
    const upload = db.prepare('SELECT * FROM label_uploads WHERE id = ?').get(labelUploadId);
    if (!upload) {
      throw new HttpError(404, 'NOT_FOUND', 'Attached label upload not found.');
    }
    if (upload.listing_id !== null) {
      throw new HttpError(
        409,
        'UPLOAD_ALREADY_BOUND',
        `Label upload #${labelUploadId} is already bound to listing #${upload.listing_id} and cannot be reused.`
      );
    }
    summary = summarizeUploadFindings(db, labelUploadId);
  }

  const qtyRawStr = String(quantityRaw ?? '').trim();
  const parsedQty = parseStrictQuantity(qtyRawStr);

  const duplicateOf = findPossibleDuplicate(db, {
    donorId,
    itemName,
    quantityRaw: qtyRawStr,
    pickupFrom: String(pickupFrom).trim(),
    pickupUntil: cleanUntil,
    preparedAtRaw: summary.preparedAtRaw,
    listingDate: now.date,
  });

  const resolvedMadeOnSite =
    madeOnSite !== null && madeOnSite !== undefined ? (madeOnSite ? 1 : 0) : defaultMadeOnSite(foodType) ? 1 : 0;

  let resolvedPreparedIso = summary.preparedAtIso || null;
  if (!resolvedPreparedIso && preparedAtIso) {
    const parsedOverride = parseTimestampIso(String(preparedAtIso).trim());
    if (!parsedOverride) {
      throw new HttpError(422, 'INVALID_PREPARED_AT', `preparedAtIso ("${preparedAtIso}") must be a valid YYYY-MM-DD HH:MM timestamp.`);
    }
    resolvedPreparedIso = parsedOverride.iso;
  }

  const { status, holdItems, holdReasons } = buildInitialHoldsAndStatus({
    hasLabelUpload: Boolean(labelUploadId),
    foodType,
    madeOnSite: Boolean(resolvedMadeOnSite),
    preparedAtRaw: summary.preparedAtRaw || resolvedPreparedIso,
    preparedAtIso: resolvedPreparedIso,
    quantityRaw: qtyRawStr,
    totalQuantity: parsedQty,
    pickupFrom: String(pickupFrom).trim(),
    pickupUntil: cleanUntil,
    locationClosesAt: location.closes_at,
    useByDate: summary.useByDate,
    bestBeforeDate: summary.bestBeforeDate,
    ocrHoldItems: summary.holdItems,
    duplicateOf,
    now,
    todaySarajevo: now.date,
    requirePublish: autoPublish,
  });

  // Mark simulated activity honestly whenever Demo Clock is active or explicitly synthetic
  const syntheticFlag = isSynthetic !== null ? (isSynthetic ? 1 : 0) : now.isSimulated ? 1 : 0;
  const timestamp = createdAt || now.iso;
  const publishedAt = status === 'PUBLISHED' ? timestamp : null;

  const listingId = runImmediateTransaction(db, () => {
    // Double-check bound upload inside transaction for concurrency safety
    if (labelUploadId) {
      const checkUp = db.prepare('SELECT listing_id FROM label_uploads WHERE id = ?').get(labelUploadId);
      if (checkUp && checkUp.listing_id !== null) {
        throw new HttpError(409, 'UPLOAD_ALREADY_BOUND', 'Label upload was already bound to another listing.');
      }
    }

    const info = db
      .prepare(
        `INSERT INTO listings (
          external_code, donor_id, location_id, item_name, label_item_name, food_type,
          quantity_raw, total_quantity, available_quantity, unit,
          pickup_from, pickup_until, listing_date, status, hold_reasons_json, hold_items_json,
          duplicate_of_listing_id, use_by_date, best_before_date, prepared_at_raw, prepared_at_iso, made_on_site,
          storage_notes_json, contains_allergens_json, may_contain_allergens_json,
          is_synthetic, version, food_photo_path, created_at, published_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
      )
      .run(
        externalCode,
        donorId,
        locationId,
        itemName.trim(),
        summary.labelItemName,
        foodType,
        qtyRawStr,
        parsedQty,
        parsedQty,
        unit || 'portions',
        String(pickupFrom).trim(),
        cleanUntil,
        now.date,
        status,
        JSON.stringify(holdReasons),
        JSON.stringify(holdItems),
        duplicateOf ? duplicateOf.id : null,
        summary.useByDate,
        summary.bestBeforeDate,
        summary.preparedAtRaw || resolvedPreparedIso,
        resolvedPreparedIso,
        resolvedMadeOnSite,
        JSON.stringify(summary.storageNotes),
        JSON.stringify(summary.contains),
        JSON.stringify(summary.mayContain),
        syntheticFlag,
        foodPhotoPath ? String(foodPhotoPath).replace(/^\/+/, '') : null,
        timestamp,
        publishedAt
      );
    const id = Number(info.lastInsertRowid);

    if (labelUploadId) {
      db.prepare('UPDATE label_uploads SET listing_id = ? WHERE id = ?').run(id, labelUploadId);
      db.prepare('UPDATE label_findings SET listing_id = ? WHERE label_upload_id = ?').run(id, labelUploadId);
    }

    return id;
  });

  return getListingById(db, listingId, now);
}

/**
 * Stage a replacement label upload on an existing listing WITHOUT auto-publishing or overwriting fields.
 * A named human reviewer must explicitly inspect Current vs. Proposed and confirm in Human Review.
 */
function stageReplacementLabel(db, listingId, uploadId, nowSarajevo = null) {
  const now = nowSarajevo || getEffectiveNow(db);
  return runImmediateTransaction(db, () => {
    const listing = db.prepare('SELECT * FROM listings WHERE id = ?').get(listingId);
    if (!listing) throw new HttpError(404, 'NOT_FOUND', 'Listing not found.');

    const upload = db.prepare('SELECT * FROM label_uploads WHERE id = ?').get(uploadId);
    if (!upload) throw new HttpError(404, 'NOT_FOUND', 'Replacement label upload not found.');
    if (upload.listing_id !== null && Number(upload.listing_id) !== Number(listingId)) {
      throw new HttpError(
        409,
        'UPLOAD_ALREADY_BOUND',
        `Upload #${uploadId} is already bound to listing #${upload.listing_id}.`
      );
    }

    const holdItems = safeJsonParse(listing.hold_items_json, []);
    const reason = `Staged replacement label (${upload.original_filename}) awaiting explicit human comparison & approval — check by hand.`;
    const nextHoldItems = [
      ...holdItems.filter((h) => h.field !== 'replacement_review'),
      {
        field: 'replacement_review',
        code: 'STAGED_REPLACEMENT_PENDING',
        reason,
        resolution_guidance: 'Compare Current vs. Proposed item, date, and allergens, then confirm or discard with your name and evidence note.',
      },
    ];

    db.prepare(
      `UPDATE listings SET
        staged_upload_id = ?, hold_items_json = ?, hold_reasons_json = ?, version = version + 1
       WHERE id = ?`
    ).run(
      uploadId,
      JSON.stringify(nextHoldItems),
      JSON.stringify(nextHoldItems.map((h) => h.reason)),
      listingId
    );

    const proposed = summarizeUploadFindings(db, uploadId);
    return {
      listing: getListingById(db, listingId, now),
      stagedUpload: formatUploadRow(upload, { slim: false }),
      comparison: {
        current: {
          item_name: listing.item_name,
          label_item_name: listing.label_item_name,
          use_by_date: listing.use_by_date,
          best_before_date: listing.best_before_date,
          contains_allergens: safeJsonParse(listing.contains_allergens_json, []),
          may_contain_allergens: safeJsonParse(listing.may_contain_allergens_json, []),
        },
        proposed: {
          label_item_name: proposed.labelItemName,
          use_by_date: proposed.useByDate,
          best_before_date: proposed.bestBeforeDate,
          contains_allergens: proposed.contains,
          may_contain_allergens: proposed.mayContain,
          hold_items: proposed.holdItems,
        },
      },
    };
  });
}

/**
 * Server-enforced Publish gate: uses centralized eligibility & rejects (422) if any hold or expiry exists.
 */
function publishListing(db, listingId, nowSarajevo = null) {
  const now = nowSarajevo || getEffectiveNow(db);
  return runImmediateTransaction(db, () => {
    const listing = db.prepare('SELECT * FROM listings WHERE id = ?').get(listingId);
    if (!listing) throw new HttpError(404, 'NOT_FOUND', 'Listing not found.');
    const location = db.prepare('SELECT * FROM locations WHERE id = ?').get(listing.location_id);

    const holdItems = safeJsonParse(listing.hold_items_json, []);
    const holdReasons = safeJsonParse(listing.hold_reasons_json, []);

    if (listing.status === 'EXPIRED' || (listing.use_by_date && isPastUseByDate(listing.use_by_date, now.date))) {
      db.prepare("UPDATE listings SET status = 'EXPIRED', version = version + 1 WHERE id = ?").run(listingId);
      throw new HttpError(
        422,
        'LISTING_EXPIRED',
        `Cannot publish expired food (use-by ${listing.use_by_date} is before ${now.date}).`
      );
    }

    const twoHour = evaluateTwoHourRule(listing, now);
    if (!twoHour.ok) {
      if (twoHour.status === 'EXPIRED_2H' || twoHour.status === 'WINDOW_AFTER_2H_CUTOFF') {
        db.prepare("UPDATE listings SET status = 'EXPIRED', version = version + 1 WHERE id = ?").run(listingId);
      }
      throw new HttpError(422, twoHour.code, twoHour.reason, { twoHour });
    }
    if (listing.status === 'HOLD_CHECK_BY_HAND' || holdItems.length > 0 || holdReasons.length > 0 || listing.staged_upload_id) {
      throw new HttpError(
        422,
        'HOLD_CHECK_BY_HAND',
        'Cannot publish listing with unresolved "check by hand" holds. Resolve all held fields in Human Review first.',
        { holdItems, holdReasons }
      );
    }
    if (listing.available_quantity === null || listing.available_quantity <= 0) {
      throw new HttpError(422, 'INVALID_QUANTITY', 'Cannot publish listing without positive available quantity.');
    }
    if (!listing.use_by_date || !isValidCalendarDate(listing.use_by_date)) {
      throw new HttpError(422, 'MISSING_USE_BY', 'Cannot publish listing without a valid verified use-by date.');
    }

    const win = validatePickupWindow({
      pickupFrom: listing.pickup_from,
      pickupUntil: listing.pickup_until,
      closesAt: location.closes_at,
    });
    if (!win.ok) {
      throw new HttpError(422, win.code, win.message);
    }

    db.prepare("UPDATE listings SET status = 'PUBLISHED', published_at = ?, version = version + 1 WHERE id = ?").run(
      now.iso,
      listingId
    );
    return getListingById(db, listingId, now);
  });
}

/**
 * Revalidate active RESERVED claims if allergens or use-by date changed after reservation.
 */
function revalidateActiveReservations(db, listingId, { contains, mayContain, useByDate, todaySarajevo, twoHour = null }) {
  const activeRes = db
    .prepare("SELECT * FROM reservations WHERE listing_id = ? AND status = 'RESERVED'")
    .all(listingId);

  const flagged = [];
  for (const r of activeRes) {
    let reason = null;
    if (useByDate && isPastUseByDate(useByDate, todaySarajevo)) {
      reason = `Listing expired (${useByDate}) after reservation.`;
    } else if (twoHour && !twoHour.ok) {
      reason = twoHour.reason;
    } else if (r.collector_id) {
      const col = db.prepare('SELECT avoids_json FROM collectors WHERE id = ?').get(r.collector_id);
      const avoids = safeJsonParse(col?.avoids_json, []);
      const overlap = findAllergenOverlap(avoids, contains, mayContain);
      if (overlap.length > 0) {
        reason = `Allergen conflict after edit: collector avoids ${overlap.join(', ')}.`;
      }
    }
    db.prepare('UPDATE reservations SET safety_flag = ? WHERE id = ?').run(reason, r.id);
    if (reason) flagged.push({ reservationId: r.id, reason });
  }
  return flagged;
}

/**
 * Human Review resolution with:
 * - Optimistic concurrency locking (expectedVersion -> 409 STALE_REVIEW)
 * - Strict field-scoped hold clearing (fixing quantity NEVER clears an allergen/date/window/duplicate hold!)
 * - Transactional committed-stock accounting (never overbooks past total_quantity!)
 * - Explicit confirmation for staged replacement labels
 * - Immutable before/after audit trail in human_reviews
 */
function submitHumanReview(db, listingId, payload, nowSarajevo = null) {
  const now = nowSarajevo || getEffectiveNow(db);
  const {
    reviewerName,
    reviewerRole = 'Human Reviewer',
    action = 'APPROVE_WITH_EVIDENCE',
    evidenceNote,
    updates = {},
    expectedVersion = null,
    labelUploadId = null,
    confirmReplacement = false,
    discardReplacement = false,
    autoPublish = true,
  } = payload;

  if (!reviewerName || !String(reviewerName).trim()) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'reviewerName is required for the audit trail.');
  }
  if (!evidenceNote || !String(evidenceNote).trim()) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'evidenceNote explaining what you checked by hand is required.');
  }

  return runImmediateTransaction(db, () => {
    const listing = db.prepare('SELECT * FROM listings WHERE id = ?').get(listingId);
    if (!listing) throw new HttpError(404, 'NOT_FOUND', 'Listing not found.');

    // Optimistic concurrency check
    if (expectedVersion !== null && expectedVersion !== undefined && Number(expectedVersion) !== Number(listing.version)) {
      throw new HttpError(
        409,
        'STALE_REVIEW',
        `This listing was updated by another reviewer (expected v${expectedVersion}, current v${listing.version}). Load the latest state before saving.`,
        { latestListing: getListingById(db, listingId, now) }
      );
    }

    const location = db.prepare('SELECT * FROM locations WHERE id = ?').get(listing.location_id);
    const existingHolds = safeJsonParse(listing.hold_items_json, []);

    const before = {
      status: listing.status,
      use_by_date: listing.use_by_date,
      best_before_date: listing.best_before_date,
      prepared_at_iso: listing.prepared_at_iso,
      made_on_site: Boolean(listing.made_on_site),
      total_quantity: listing.total_quantity,
      available_quantity: listing.available_quantity,
      unit: listing.unit,
      pickup_from: listing.pickup_from,
      pickup_until: listing.pickup_until,
      contains_allergens: safeJsonParse(listing.contains_allergens_json, []),
      may_contain_allergens: safeJsonParse(listing.may_contain_allergens_json, []),
      duplicate_of_listing_id: listing.duplicate_of_listing_id,
      staged_upload_id: listing.staged_upload_id,
      hold_items: existingHolds,
    };

    let nextUseBy = listing.use_by_date;
    let nextBestBefore = listing.best_before_date;
    let nextPreparedRaw = listing.prepared_at_raw;
    let nextPreparedIso = listing.prepared_at_iso;
    let nextMadeOnSite = Boolean(listing.made_on_site);
    let nextTotalQty = listing.total_quantity;
    let nextAvailQty = listing.available_quantity;
    let nextUnit = listing.unit;
    let nextPickupFrom = listing.pickup_from;
    let nextPickupUntil = listing.pickup_until;
    let nextContains = before.contains_allergens;
    let nextMayContain = before.may_contain_allergens;
    let nextDupId = listing.duplicate_of_listing_id;
    let nextStorageNotes = safeJsonParse(listing.storage_notes_json, []);
    let nextLabelItemName = listing.label_item_name;
    let nextStagedUploadId = listing.staged_upload_id;
    let appliedUploadId = null;

    // Start from existing field-scoped holds; only clear fields explicitly resolved in this review!
    let nextHoldItems = [...existingHolds];
    const clearHoldField = (field) => {
      nextHoldItems = nextHoldItems.filter((h) => h.field !== field);
    };
    const upsertHold = (item) => {
      if (!nextHoldItems.some((h) => h.field === item.field && h.code === item.code && h.reason === item.reason)) {
        nextHoldItems.push(item);
      }
    };

    // Option 1: Discard staged replacement
    if (discardReplacement && nextStagedUploadId) {
      nextStagedUploadId = null;
      clearHoldField('replacement_review');
    }

    // Option 2: Explicitly confirm & apply staged replacement (or explicitly confirmed labelUploadId)
    const targetReplacementId = confirmReplacement ? labelUploadId || nextStagedUploadId : null;
    if (labelUploadId && !confirmReplacement) {
      // Safety gate: passing labelUploadId without confirmReplacement stages it instead of silently overwriting!
      const up = db.prepare('SELECT * FROM label_uploads WHERE id = ?').get(labelUploadId);
      if (!up) throw new HttpError(404, 'NOT_FOUND', 'Replacement label upload not found.');
      if (up.listing_id !== null && Number(up.listing_id) !== Number(listingId)) {
        throw new HttpError(409, 'UPLOAD_ALREADY_BOUND', `Upload #${labelUploadId} is already bound to another listing.`);
      }
      nextStagedUploadId = labelUploadId;
      clearHoldField('replacement_review');
      upsertHold({
        field: 'replacement_review',
        code: 'STAGED_REPLACEMENT_PENDING',
        reason: `Staged replacement label (${up.original_filename}) awaiting explicit comparison & confirmation — check by hand.`,
        resolution_guidance: 'Review Current vs. Proposed differences and submit with confirmReplacement=true.',
      });
    } else if (targetReplacementId) {
      const up = db.prepare('SELECT * FROM label_uploads WHERE id = ?').get(targetReplacementId);
      if (!up) throw new HttpError(404, 'NOT_FOUND', 'Staged replacement label upload not found.');
      if (up.listing_id !== null && Number(up.listing_id) !== Number(listingId)) {
        throw new HttpError(409, 'UPLOAD_ALREADY_BOUND', `Upload #${targetReplacementId} is already bound to another listing.`);
      }

      db.prepare('UPDATE label_uploads SET listing_id = ? WHERE id = ?').run(listingId, targetReplacementId);
      db.prepare('UPDATE label_findings SET listing_id = ? WHERE label_upload_id = ?').run(listingId, targetReplacementId);
      appliedUploadId = targetReplacementId;
      nextStagedUploadId = null;

      const proposed = summarizeUploadFindings(db, targetReplacementId);
      nextUseBy = proposed.useByDate;
      nextBestBefore = proposed.bestBeforeDate;
      nextPreparedRaw = proposed.preparedAtRaw || nextPreparedRaw;
      nextPreparedIso = proposed.preparedAtIso || nextPreparedIso;
      nextContains = proposed.contains;
      nextMayContain = proposed.mayContain;
      if (proposed.storageNotes.length > 0) nextStorageNotes = proposed.storageNotes;
      if (proposed.labelItemName) nextLabelItemName = proposed.labelItemName;

      clearHoldField('replacement_review');
      clearHoldField('missing_label');
      clearHoldField('allergens');
      clearHoldField('use_by_date');
      if (proposed.preparedAtIso) clearHoldField('prepared_at');
      for (const h of proposed.holdItems) upsertHold(h);
    }

    // Option 3: Explicit human-verified field updates (validated strictly!)
    if (updates.made_on_site !== undefined && updates.made_on_site !== null) {
      nextMadeOnSite = Boolean(updates.made_on_site);
      if (!nextMadeOnSite) {
        clearHoldField('prepared_at');
      }
    }

    if (updates.prepared_at_iso !== undefined && updates.prepared_at_iso !== null && String(updates.prepared_at_iso).trim() !== '') {
      const parsedPrep = parseTimestampIso(String(updates.prepared_at_iso).trim());
      if (!parsedPrep) {
        throw new HttpError(
          422,
          'INVALID_PREPARED_AT',
          `prepared_at_iso ("${updates.prepared_at_iso}") must be a valid YYYY-MM-DD HH:MM timestamp.`
        );
      }
      nextPreparedIso = parsedPrep.iso;
      nextPreparedRaw = parsedPrep.iso;
      clearHoldField('prepared_at');
    }

    if (updates.use_by_date !== undefined && updates.use_by_date !== null && String(updates.use_by_date).trim() !== '') {
      const val = String(updates.use_by_date).trim();
      if (!isValidCalendarDate(val)) {
        throw new HttpError(422, 'INVALID_DATE', `use_by_date ("${val}") is not a valid calendar date (YYYY-MM-DD).`);
      }
      nextUseBy = val;
      clearHoldField('use_by_date');
    }

    if (updates.total_quantity !== undefined && updates.total_quantity !== null && String(updates.total_quantity).trim() !== '') {
      const q = parseStrictQuantity(updates.total_quantity);
      if (!q) {
        throw new HttpError(422, 'INVALID_QUANTITY', 'total_quantity must be a positive integer.');
      }
      // Transactional committed-stock accounting (never overbook past total_quantity!)
      const committedQty = db
        .prepare(
          "SELECT COALESCE(SUM(quantity_reserved), 0) AS committed FROM reservations WHERE listing_id = ? AND status IN ('RESERVED', 'COLLECTED')"
        )
        .get(listingId).committed;
      if (q < committedQty) {
        throw new HttpError(
          422,
          'QUANTITY_BELOW_COMMITTED',
          `Cannot set total quantity to ${q}: ${committedQty} already reserved/collected.`
        );
      }
      nextTotalQty = q;
      nextAvailQty = q - committedQty;
      clearHoldField('quantity');
    }

    if (updates.unit && String(updates.unit).trim()) {
      nextUnit = String(updates.unit).trim();
    }

    const windowEdited =
      (updates.pickup_from !== undefined && String(updates.pickup_from).trim() !== '') ||
      (updates.pickup_until !== undefined && String(updates.pickup_until).trim() !== '');

    if (updates.pickup_from !== undefined && String(updates.pickup_from).trim() !== '') {
      const pf = String(updates.pickup_from).trim();
      if (!isValidHHMM(pf)) {
        throw new HttpError(422, 'INVALID_PICKUP_FROM', `pickup_from ("${pf}") must be HH:MM (24h).`);
      }
      nextPickupFrom = pf;
    }
    if (updates.pickup_until !== undefined && String(updates.pickup_until).trim() !== '') {
      const pu = String(updates.pickup_until).trim();
      if (!isValidHHMM(pu)) {
        throw new HttpError(422, 'INVALID_PICKUP_UNTIL', `pickup_until ("${pu}") must be HH:MM (24h).`);
      }
      nextPickupUntil = pu;
    }
    if (windowEdited) {
      const winCheck = validatePickupWindow({
        pickupFrom: nextPickupFrom,
        pickupUntil: nextPickupUntil,
        closesAt: location.closes_at,
      });
      if (!winCheck.ok) {
        throw new HttpError(422, winCheck.code, winCheck.message);
      }
      clearHoldField('pickup_window');
    }

    // Explicit separate human allergen verification (CONTAINS and MAY_CONTAIN kept strictly separate!)
    const allergensExplicitlyVerified =
      updates.allergens_verified === true ||
      Array.isArray(updates.contains_allergens) ||
      Array.isArray(updates.may_contain_allergens);

    if (Array.isArray(updates.contains_allergens)) {
      nextContains = [...new Set(updates.contains_allergens.map(normalizeAllergenKey).filter(Boolean))];
    }
    if (Array.isArray(updates.may_contain_allergens)) {
      nextMayContain = [...new Set(updates.may_contain_allergens.map(normalizeAllergenKey).filter(Boolean))];
    }
    if (allergensExplicitlyVerified) {
      clearHoldField('allergens');
      // If reviewer explicitly verified allergens from physical package with evidenceNote, also satisfy missing_label hold
      if (updates.allergens_verified === true) {
        clearHoldField('missing_label');
      }
    }

    if (action === 'RESOLVE_DUPLICATE' || updates.clear_duplicate === true) {
      nextDupId = null;
      clearHoldField('duplicate');
    }

    // Re-check structural invariants (never silently lose a required field hold!)
    if (nextTotalQty === null || nextTotalQty <= 0) {
      upsertHold({
        field: 'quantity',
        code: 'NON_NUMERIC_QUANTITY',
        reason: `Check by hand: non-numeric quantity ("${listing.quantity_raw}") still needs an exact integer.`,
        resolution_guidance: 'Enter an exact positive integer quantity.',
      });
    }
    const finalWin = validatePickupWindow({
      pickupFrom: nextPickupFrom,
      pickupUntil: nextPickupUntil,
      closesAt: location.closes_at,
    });
    if (!finalWin.ok) {
      upsertHold({
        field: 'pickup_window',
        code: finalWin.code,
        reason: `Check by hand: ${finalWin.message}`,
        resolution_guidance: `Confirm a valid pickup window ending at or before ${location.closes_at}.`,
      });
    }
    if (!nextUseBy || !isValidCalendarDate(nextUseBy)) {
      upsertHold({
        field: 'use_by_date',
        code: 'DATE_USE_BY_MISSING',
        reason: 'Check by hand: verified use-by date is still missing.',
        resolution_guidance: 'Enter a valid YYYY-MM-DD use-by date.',
      });
    }
    if (nextDupId) {
      upsertHold({
        field: 'duplicate',
        code: 'POSSIBLE_DUPLICATE',
        reason: `Possible duplicate of #${nextDupId} — check by hand and resolve duplicate flag.`,
        resolution_guidance: 'Confirm whether this is a separate batch.',
      });
    }

    // Re-check City Food Safety 2-hour rule on final values
    const finalTwoHour = evaluateTwoHourRule(
      {
        food_type: listing.food_type,
        made_on_site: nextMadeOnSite,
        prepared_at_raw: nextPreparedRaw,
        prepared_at_iso: nextPreparedIso,
        pickup_from: nextPickupFrom,
        pickup_until: nextPickupUntil,
        listing_date: listing.listing_date,
      },
      now
    );
    if (finalTwoHour.status === 'MISSING_PREPARED') {
      upsertHold({
        field: 'prepared_at',
        code: finalTwoHour.code,
        reason: finalTwoHour.reason,
        resolution_guidance: 'Inspect the original label and enter verified YYYY-MM-DD HH:MM preparation time.',
      });
    }

    // Compute final status
    let nextStatus = listing.status;
    if (action === 'KEEP_ON_HOLD') {
      if (nextHoldItems.length === 0) {
        nextHoldItems.push({
          field: 'manual_hold',
          code: 'KEPT_ON_HOLD',
          reason: 'Kept on hold by human reviewer.',
          resolution_guidance: 'Review again before publishing.',
        });
      }
      nextStatus = 'HOLD_CHECK_BY_HAND';
    } else if (nextUseBy && isPastUseByDate(nextUseBy, now.date)) {
      nextHoldItems = [
        {
          field: 'use_by_date',
          code: 'LISTING_EXPIRED',
          reason: `Expired: verified use-by date (${nextUseBy}) is before today (${now.date}).`,
          resolution_guidance: 'Do not distribute expired food.',
        },
      ];
      nextStatus = 'EXPIRED';
    } else if (finalTwoHour.status === 'EXPIRED_2H' || finalTwoHour.status === 'WINDOW_AFTER_2H_CUTOFF') {
      nextHoldItems = [
        {
          field: 'prepared_at',
          code: finalTwoHour.code,
          reason: finalTwoHour.reason,
          resolution_guidance: 'Do not hand over cooked or ready-to-eat food more than 2 hours after preparation.',
        },
      ];
      nextStatus = 'EXPIRED';
    } else if (nextHoldItems.length > 0 || nextStagedUploadId) {
      nextStatus = 'HOLD_CHECK_BY_HAND';
    } else if (nextAvailQty === 0) {
      nextStatus = 'CLAIMED';
    } else {
      nextStatus = autoPublish ? 'PUBLISHED' : 'DRAFT';
    }

    const nextHoldReasons = nextHoldItems.map((h) => h.reason);
    const publishedAt = nextStatus === 'PUBLISHED' ? listing.published_at || now.iso : listing.published_at;

    db.prepare(
      `UPDATE listings SET
        label_item_name = ?, use_by_date = ?, best_before_date = ?,
        prepared_at_raw = ?, prepared_at_iso = ?, made_on_site = ?,
        total_quantity = ?, available_quantity = ?, unit = ?,
        pickup_from = ?, pickup_until = ?,
        contains_allergens_json = ?, may_contain_allergens_json = ?, storage_notes_json = ?,
        duplicate_of_listing_id = ?, staged_upload_id = ?,
        hold_items_json = ?, hold_reasons_json = ?,
        status = ?, published_at = ?, version = version + 1
      WHERE id = ?`
    ).run(
      nextLabelItemName,
      nextUseBy,
      nextBestBefore,
      nextPreparedRaw,
      nextPreparedIso,
      nextMadeOnSite ? 1 : 0,
      nextTotalQty,
      nextAvailQty,
      nextUnit,
      nextPickupFrom,
      nextPickupUntil,
      JSON.stringify(nextContains),
      JSON.stringify(nextMayContain),
      JSON.stringify(nextStorageNotes),
      nextDupId,
      nextStagedUploadId,
      JSON.stringify(nextHoldItems),
      JSON.stringify(nextHoldReasons),
      nextStatus,
      publishedAt,
      listingId
    );

    // Revalidate any existing active reservations if allergens, use-by, or 2-hour compliance changed
    if (
      JSON.stringify(before.contains_allergens) !== JSON.stringify(nextContains) ||
      JSON.stringify(before.may_contain_allergens) !== JSON.stringify(nextMayContain) ||
      before.use_by_date !== nextUseBy ||
      before.prepared_at_iso !== nextPreparedIso ||
      before.made_on_site !== nextMadeOnSite
    ) {
      revalidateActiveReservations(db, listingId, {
        contains: nextContains,
        mayContain: nextMayContain,
        useByDate: nextUseBy,
        todaySarajevo: now.date,
        twoHour: finalTwoHour,
      });
    }

    const after = {
      status: nextStatus,
      use_by_date: nextUseBy,
      best_before_date: nextBestBefore,
      prepared_at_iso: nextPreparedIso,
      made_on_site: nextMadeOnSite,
      total_quantity: nextTotalQty,
      available_quantity: nextAvailQty,
      unit: nextUnit,
      pickup_from: nextPickupFrom,
      pickup_until: nextPickupUntil,
      contains_allergens: nextContains,
      may_contain_allergens: nextMayContain,
      duplicate_of_listing_id: nextDupId,
      staged_upload_id: nextStagedUploadId,
      hold_items: nextHoldItems,
    };

    const diff = {};
    for (const key of Object.keys(before)) {
      if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) {
        diff[key] = { before: before[key], after: after[key] };
      }
    }

    db.prepare(
      `INSERT INTO human_reviews (
        listing_id, reviewer_name, reviewer_role, action,
        changes_json, evidence_note, label_upload_id, reviewed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      listingId,
      String(reviewerName).trim(),
      String(reviewerRole).trim() || 'Human Reviewer',
      action,
      JSON.stringify(diff),
      String(evidenceNote).trim(),
      appliedUploadId || null,
      now.iso
    );

    return getListingById(db, listingId, now);
  });
}

/**
 * Atomic last-portion reservation inside BEGIN IMMEDIATE transaction.
 * Supports optional Idempotency-Key / clientRequestId for safe retries without double-decrementing.
 */
function reserveListing(db, listingId, payload, nowSarajevo = null) {
  const now = nowSarajevo || getEffectiveNow(db);
  const requestedQty = Number(payload.quantity ?? 1);
  if (!Number.isInteger(requestedQty) || requestedQty <= 0) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'quantity must be a positive integer.');
  }

  const idempotencyKey =
    payload.idempotencyKey && String(payload.idempotencyKey).trim()
      ? String(payload.idempotencyKey).trim().slice(0, 128)
      : null;

  return runImmediateTransaction(db, () => {
    // 0. Check idempotent retry first
    if (idempotencyKey) {
      const existing = db
        .prepare('SELECT * FROM reservations WHERE listing_id = ? AND idempotency_key = ?')
        .get(listingId, idempotencyKey);
      if (existing) {
        return {
          idempotentReplay: true,
          reservation: existing,
          listing: getListingById(db, listingId, now),
        };
      }
    }

    const listing = db.prepare('SELECT * FROM listings WHERE id = ?').get(listingId);
    if (!listing) throw new HttpError(404, 'NOT_FOUND', 'Listing not found.');
    const location = db.prepare('SELECT * FROM locations WHERE id = ?').get(listing.location_id);

    // Resolve collector profile & avoids
    const collectorId = payload.collectorId ? Number(payload.collectorId) : null;
    let collectorName = String(payload.collectorName || '').trim();
    let collectorType = String(payload.collectorType || 'neighbour').trim();
    let avoids = Array.isArray(payload.avoids)
      ? payload.avoids.map(normalizeAllergenKey).filter(Boolean)
      : [];

    if (collectorId) {
      const col = db.prepare('SELECT * FROM collectors WHERE id = ?').get(collectorId);
      if (!col) throw new HttpError(404, 'NOT_FOUND', 'Collector profile not found.');
      collectorName = collectorName || col.name;
      collectorType = col.type;
      avoids = safeJsonParse(col.avoids_json, []).map(normalizeAllergenKey).filter(Boolean);
    }
    if (!collectorName) collectorName = 'Walk-in Collector';

    // Check depletion (409) BEFORE other checks when listing is CLAIMED or PUBLISHED with insufficient qty
    if (listing.status === 'CLAIMED' || (listing.status === 'PUBLISHED' && (listing.available_quantity ?? 0) < requestedQty)) {
      throw new HttpError(409, 'Just claimed', 'Just claimed — no portions remain.');
    }

    // Run centralized eligibility engine (checks status, listing_date, use_by_date, window, closes_at, allergen overlap)
    const check = evaluateActiveEligibility({
      listing,
      location,
      now,
      collectorAvoids: avoids,
      checkStock: true,
      requestedQty,
    });
    if (!check.ok) {
      throw new HttpError(check.status, check.code, check.message, check.details || null);
    }

    // Atomic decrement + reservation insert
    const newAvail = listing.available_quantity - requestedQty;
    const newStatus = newAvail === 0 ? 'CLAIMED' : 'PUBLISHED';
    db.prepare('UPDATE listings SET available_quantity = ?, status = ?, version = version + 1 WHERE id = ?').run(
      newAvail,
      newStatus,
      listingId
    );

    const claimCode = `FR-${String(1000 + Math.floor(Math.random() * 9000))}`;
    const resInfo = db
      .prepare(
        `INSERT INTO reservations (
          listing_id, collector_id, collector_name, collector_type,
          quantity_reserved, status, claim_code, idempotency_key, created_at
        ) VALUES (?, ?, ?, ?, ?, 'RESERVED', ?, ?, ?)`
      )
      .run(listingId, collectorId, collectorName, collectorType, requestedQty, claimCode, idempotencyKey, now.iso);

    const reservation = db
      .prepare('SELECT * FROM reservations WHERE id = ?')
      .get(Number(resInfo.lastInsertRowid));

    return {
      idempotentReplay: false,
      reservation,
      listing: getListingById(db, listingId, now),
    };
  });
}

/**
 * Atomic idempotent pickup confirmation with strict centralized window/date/expiry validation on NEW confirmations.
 */
function confirmPickup(db, reservationId, confirmedBy = 'Donor Staff', nowSarajevo = null) {
  const now = nowSarajevo || getEffectiveNow(db);
  return runImmediateTransaction(db, () => {
    const res = db.prepare('SELECT * FROM reservations WHERE id = ?').get(reservationId);
    if (!res) throw new HttpError(404, 'NOT_FOUND', 'Reservation not found.');

    // 1. Idempotent replay of an ALREADY-confirmed handover always returns 200 without re-inserting
    const existingCol = db
      .prepare('SELECT * FROM collections WHERE reservation_id = ?')
      .get(reservationId);
    if (existingCol) {
      return {
        alreadyConfirmed: true,
        reservation: res,
        collection: existingCol,
        sponsorMetrics: getSponsorMetrics(db),
      };
    }

    // 2. Strict validation for any NEW confirmation
    if (res.status !== 'RESERVED') {
      throw new HttpError(422, 'INVALID_RESERVATION_STATUS', `Cannot confirm reservation with status "${res.status}".`);
    }
    if (res.safety_flag) {
      throw new HttpError(422, 'RESERVATION_SAFETY_FLAGGED', `Handover blocked: ${res.safety_flag}`);
    }

    const listing = db.prepare('SELECT * FROM listings WHERE id = ?').get(res.listing_id);
    const location = db.prepare('SELECT * FROM locations WHERE id = ?').get(listing.location_id);
    const donor = db.prepare('SELECT * FROM donors WHERE id = ?').get(listing.donor_id);

    const elig = evaluateActiveEligibility({
      listing,
      location,
      now,
      checkStock: false,
    });
    if (!elig.ok) {
      throw new HttpError(422, elig.code, `Cannot confirm handover: ${elig.message}`);
    }

    // Stamp immutable City Food Safety 2-hour compliance proof onto reservation for spot checks
    const twoHour = elig.twoHour || evaluateTwoHourRule(listing, now);
    let prepSource = null;
    if (listing.prepared_at_iso) {
      const hr = db
        .prepare('SELECT id, reviewer_name, changes_json FROM human_reviews WHERE listing_id = ? ORDER BY id DESC')
        .all(listing.id)
        .find((r) => {
          const ch = safeJsonParse(r.changes_json, {});
          return Object.prototype.hasOwnProperty.call(ch, 'prepared_at_iso');
        });
      if (hr) {
        prepSource = `Human Review #${hr.id} (${hr.reviewer_name})`;
      } else {
        const pf = db
          .prepare(
            "SELECT source_filename, line_index FROM label_findings WHERE listing_id = ? AND finding_type = 'PREPARED_AT' AND status = 'SUPPORTED' ORDER BY id DESC LIMIT 1"
          )
          .get(listing.id);
        prepSource = pf ? `OCR ${pf.source_filename} L${pf.line_index}` : 'Label / Donor Entry';
      }
    }

    db.prepare(
      `UPDATE reservations SET
        status = 'COLLECTED',
        prepared_at_iso = ?,
        handover_cutoff_iso = ?,
        minutes_since_prepared = ?,
        prepared_evidence_source = ?
       WHERE id = ?`
    ).run(
      listing.prepared_at_iso || null,
      twoHour.applies ? twoHour.cutoffIso : null,
      twoHour.applies ? twoHour.minutesSincePrepared : null,
      twoHour.applies ? prepSource : null,
      reservationId
    );
    const colInfo = db
      .prepare(
        `INSERT INTO collections (
          reservation_id, listing_id, donor_id, sponsor_id, confirmed_by, confirmed_at
        ) VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        reservationId,
        listing.id,
        donor.id,
        donor.sponsor_id || null,
        String(confirmedBy || 'Donor Staff').trim(),
        now.iso
      );

    const collection = db
      .prepare('SELECT * FROM collections WHERE id = ?')
      .get(Number(colInfo.lastInsertRowid));
    const updatedRes = db.prepare('SELECT * FROM reservations WHERE id = ?').get(reservationId);

    return {
      alreadyConfirmed: false,
      reservation: updatedRes,
      collection,
      sponsorMetrics: getSponsorMetrics(db),
    };
  });
}

/**
 * Privacy-safe, strictly sponsor-scoped CSR metrics queried exclusively via SQL over real collections rows.
 * - Excludes unsponsored donors (e.g., 6th donor D-06 outside the 5-location pilot boundary).
 * - Strips collector_name and claim_code from sponsor responses (privacy).
 * - Separates confirmed pickup count from collected quantities grouped by unit.
 */
function getSponsorMetrics(db, sponsorId = null) {
  const sponsor = sponsorId
    ? db.prepare('SELECT * FROM sponsors WHERE id = ?').get(sponsorId)
    : db.prepare('SELECT * FROM sponsors ORDER BY id ASC LIMIT 1').get() || null;

  const targetSponsorId = sponsor ? sponsor.id : null;

  const totalHandovers = targetSponsorId
    ? db.prepare('SELECT COUNT(*) AS cnt FROM collections WHERE sponsor_id = ?').get(targetSponsorId).cnt
    : 0;

  const unsponsoredHandovers = db
    .prepare('SELECT COUNT(*) AS cnt FROM collections WHERE sponsor_id IS NULL')
    .get().cnt;

  const sponsoredDonors = targetSponsorId
    ? db.prepare('SELECT COUNT(*) AS cnt FROM donors WHERE sponsor_id = ?').get(targetSponsorId).cnt
    : 0;

  const totalDonors = db.prepare('SELECT COUNT(*) AS cnt FROM donors').get().cnt;

  const openPublished = targetSponsorId
    ? db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM listings l
           JOIN donors d ON d.id = l.donor_id
           WHERE d.sponsor_id = ? AND l.status = 'PUBLISHED'`
        )
        .get(targetSponsorId).cnt
    : 0;

  const pendingReview = targetSponsorId
    ? db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM listings l
           JOIN donors d ON d.id = l.donor_id
           WHERE d.sponsor_id = ? AND l.status = 'HOLD_CHECK_BY_HAND'`
        )
        .get(targetSponsorId).cnt
    : 0;

  // Collected quantities grouped strictly by unit (never mix trays + portions!)
  const unitRows = targetSponsorId
    ? db
        .prepare(
          `SELECT l.unit, COALESCE(SUM(r.quantity_reserved), 0) AS total_qty
           FROM collections c
           JOIN reservations r ON r.id = c.reservation_id
           JOIN listings l ON l.id = c.listing_id
           WHERE c.sponsor_id = ?
           GROUP BY l.unit`
        )
        .all(targetSponsorId)
    : [];

  const collectedByUnit = {};
  for (const row of unitRows) {
    collectedByUnit[row.unit || 'portions'] = row.total_qty;
  }

  // Privacy-safe ledger: NO collector_name and NO claim_code!
  const ledger = targetSponsorId
    ? db
        .prepare(
          `SELECT c.id, c.confirmed_by, c.confirmed_at,
                  r.collector_type, r.quantity_reserved,
                  l.id AS listing_id, l.external_code, l.item_name, l.unit, l.is_synthetic,
                  d.name AS donor_name, loc.neighbourhood
           FROM collections c
           JOIN reservations r ON r.id = c.reservation_id
           JOIN listings l ON l.id = c.listing_id
           JOIN donors d ON d.id = c.donor_id
           JOIN locations loc ON loc.id = l.location_id
           WHERE c.sponsor_id = ?
           ORDER BY c.id DESC`
        )
        .all(targetSponsorId)
        .map((row) => ({
          id: row.id,
          listing_id: row.listing_id,
          external_code: row.external_code,
          donor_name: row.donor_name,
          neighbourhood: row.neighbourhood,
          item_name: row.item_name,
          quantity_reserved: row.quantity_reserved,
          unit: row.unit,
          recipient_category: row.collector_type,
          confirmed_by: row.confirmed_by,
          confirmed_at: row.confirmed_at,
          data_origin: row.is_synthetic ? 'SIMULATED_SAMPLE' : 'LIVE',
        }))
    : [];

  // City Food Safety Office 2-Hour Rule Spot-Check Log (privacy-safe, across all donors for city inspectors)
  const nowEff = getEffectiveNow(db);
  const allListingRows = db.prepare('SELECT * FROM listings ORDER BY id ASC').all();
  let blockedByTwoHourCount = 0;
  let heldForPreparedTimeCount = 0;
  for (const lr of allListingRows) {
    const th = evaluateTwoHourRule(lr, nowEff);
    if (th.status === 'EXPIRED_2H' || th.status === 'WINDOW_AFTER_2H_CUTOFF') blockedByTwoHourCount += 1;
    else if (th.status === 'MISSING_PREPARED') heldForPreparedTimeCount += 1;
  }

  const spotCheckLog = db
    .prepare(
      `SELECT c.id, c.confirmed_by, c.confirmed_at,
              r.collector_type, r.quantity_reserved,
              r.prepared_at_iso, r.handover_cutoff_iso, r.minutes_since_prepared, r.prepared_evidence_source,
              l.id AS listing_id, l.external_code, l.item_name, l.food_type, l.unit, l.made_on_site,
              d.name AS donor_name, loc.neighbourhood
       FROM collections c
       JOIN reservations r ON r.id = c.reservation_id
       JOIN listings l ON l.id = c.listing_id
       JOIN donors d ON d.id = c.donor_id
       JOIN locations loc ON loc.id = l.location_id
       WHERE l.made_on_site = 1 AND LOWER(l.food_type) IN ('cooked meal', 'ready-to-eat')
       ORDER BY c.id DESC`
    )
    .all()
    .map((row) => ({
      id: row.id,
      listing_id: row.listing_id,
      external_code: row.external_code,
      donor_name: row.donor_name,
      neighbourhood: row.neighbourhood,
      item_name: row.item_name,
      food_type: row.food_type,
      quantity_reserved: row.quantity_reserved,
      unit: row.unit,
      recipient_category: row.collector_type,
      prepared_at_iso: row.prepared_at_iso,
      handover_cutoff_iso: row.handover_cutoff_iso,
      confirmed_at: row.confirmed_at,
      minutes_since_prepared: row.minutes_since_prepared,
      prepared_evidence_source: row.prepared_evidence_source,
      confirmed_by: row.confirmed_by,
    }));

  return {
    sponsor,
    totalHandovers,
    unsponsoredHandovers,
    collectedByUnit,
    sponsoredDonors,
    totalDonors,
    openPublished,
    pendingReview,
    ledger,
    foodSafetySpotCheck: {
      blockedByTwoHourCount,
      heldForPreparedTimeCount,
      compliantCoveredHandovers: spotCheckLog.length,
      spotCheckLog,
    },
  };
}

function hydrateListingRow(db, row, now, { slim = false } = {}) {
  const donor = db.prepare('SELECT * FROM donors WHERE id = ?').get(row.donor_id);
  const location = db.prepare('SELECT * FROM locations WHERE id = ?').get(row.location_id);

  const rawUploads = db
    .prepare('SELECT * FROM label_uploads WHERE listing_id = ? ORDER BY id DESC')
    .all(row.id);

  const latestRawUpload = rawUploads[0] || null;
  const latestUpload = latestRawUpload ? formatUploadRow(latestRawUpload, { slim }) : null;

  const findings =
    !slim && latestRawUpload
      ? db
          .prepare('SELECT * FROM label_findings WHERE label_upload_id = ? ORDER BY id ASC')
          .all(latestRawUpload.id)
          .map(formatFindingRow)
      : [];

  const reviews = db
    .prepare('SELECT * FROM human_reviews WHERE listing_id = ? ORDER BY id DESC')
    .all(row.id)
    .map((r) => ({
      id: r.id,
      listing_id: r.listing_id,
      reviewer_name: r.reviewer_name,
      reviewer_role: r.reviewer_role,
      action: r.action,
      evidence_note: r.evidence_note,
      reviewed_at: r.reviewed_at,
      changes: safeJsonParse(r.changes_json, {}),
    }));

  const stagedUploadRow = row.staged_upload_id
    ? db.prepare('SELECT * FROM label_uploads WHERE id = ?').get(row.staged_upload_id)
    : null;
  let stagedReplacement = null;
  if (stagedUploadRow) {
    const prop = summarizeUploadFindings(db, stagedUploadRow.id);
    stagedReplacement = {
      upload: formatUploadRow(stagedUploadRow, { slim }),
      proposed: slim
        ? {
            labelItemName: prop.labelItemName,
            useByDate: prop.useByDate,
            bestBeforeDate: prop.bestBeforeDate,
            contains: prop.contains,
            mayContain: prop.mayContain,
            holdItems: prop.holdItems,
          }
        : prop,
    };
  }

  const contains = safeJsonParse(row.contains_allergens_json, []);
  const mayContain = safeJsonParse(row.may_contain_allergens_json, []);
  const storageNotes = safeJsonParse(row.storage_notes_json, []);
  const holdItems = safeJsonParse(row.hold_items_json, []);
  const holdReasons = holdItems.length > 0 ? holdItems.map((h) => h.reason) : safeJsonParse(row.hold_reasons_json, []);

  const isExpiredNow = Boolean(row.use_by_date && isPastUseByDate(row.use_by_date, now.date));
  const isUseToday = Boolean(row.use_by_date && row.use_by_date === now.date);
  const twoHour = evaluateTwoHourRule(
    {
      food_type: row.food_type,
      made_on_site: row.made_on_site,
      prepared_at_raw: row.prepared_at_raw,
      prepared_at_iso: row.prepared_at_iso,
      pickup_from: row.pickup_from,
      pickup_until: row.pickup_until,
      listing_date: row.listing_date,
    },
    now
  );
  const isTwoHourBlocked = twoHour.status === 'EXPIRED_2H' || twoHour.status === 'WINDOW_AFTER_2H_CUTOFF';

  const slimHoldItems = slim
    ? row.status === 'EXPIRED' || isExpiredNow || isTwoHourBlocked
      ? []
      : holdItems.map((h) => ({ field: h.field, code: h.code, reason: h.reason }))
    : holdItems;

  const listingObj = {
    id: row.id,
    version: row.version || 1,
    external_code: row.external_code,
    donor_id: row.donor_id,
    donor_name: donor?.name || '',
    donor_type: donor?.type || '',
    donor_sponsored: Boolean(donor?.sponsor_id),
    location_id: row.location_id,
    address: location?.address || '',
    neighbourhood: location?.neighbourhood || '',
    closes_at: location?.closes_at || '',
    item_name: row.item_name,
    label_item_name: row.label_item_name,
    food_type: row.food_type,
    made_on_site: Boolean(row.made_on_site),
    quantity_raw: row.quantity_raw,
    total_quantity: row.total_quantity,
    available_quantity: row.available_quantity,
    unit: row.unit,
    pickup_from: row.pickup_from,
    pickup_until: row.pickup_until,
    listing_date: row.listing_date,
    status: (isExpiredNow || isTwoHourBlocked) && row.status !== 'CLAIMED' ? 'EXPIRED' : row.status,
    hold_items: slimHoldItems,
    hold_reasons: slim && (row.status === 'EXPIRED' || isExpiredNow || isTwoHourBlocked) ? [] : holdReasons,
    duplicate_of_listing_id: row.duplicate_of_listing_id,
    ...(row.staged_upload_id ? { staged_upload_id: row.staged_upload_id } : {}),
    ...(stagedReplacement ? { staged_replacement: stagedReplacement } : {}),
    use_by_date: row.use_by_date,
    ...(row.best_before_date ? { best_before_date: row.best_before_date } : {}),
    ...(row.prepared_at_raw && (!slim || row.prepared_at_raw !== row.prepared_at_iso) ? { prepared_at_raw: row.prepared_at_raw } : {}),
    ...(row.prepared_at_iso ? { prepared_at_iso: row.prepared_at_iso } : {}),
    ...(twoHour.applies
      ? {
          two_hour_applies: true,
          two_hour_status: twoHour.status,
          ...(twoHour.cutoffIso ? { handover_cutoff_iso: twoHour.cutoffIso } : {}),
          ...(twoHour.effectivePickupUntil ? { effective_pickup_until: twoHour.effectivePickupUntil } : {}),
          ...(twoHour.isClamped ? { two_hour_clamped: true } : {}),
          ...(twoHour.minutesRemaining !== null ? { minutes_remaining_2h: twoHour.minutesRemaining } : {}),
          ...(!slim && twoHour.reason ? { two_hour_reason: twoHour.reason } : {}),
        }
      : { two_hour_applies: false }),
    storage_notes: storageNotes,
    contains_allergens: contains,
    may_contain_allergens: mayContain,
    is_expired_now: isExpiredNow || isTwoHourBlocked,
    is_two_hour_expired: isTwoHourBlocked,
    is_use_today: isUseToday,
    is_synthetic: Boolean(row.is_synthetic),
    ...(row.food_photo_path ? { food_photo_url: `/${String(row.food_photo_path).replace(/^\/+/, '')}` } : {}),
    created_at: row.created_at,
    ...(row.published_at ? { published_at: row.published_at } : {}),
    latest_upload: latestUpload,
    ...(!slim ? { findings } : {}),
    reviews,
  };

  // Authoritative server-computed board bucket state
  listingObj.window_state = computeWindowState(listingObj, location, now);
  listingObj.window_open_now = listingObj.window_state === 'OPEN_NOW';

  let allergenNotice = null;
  if (contains.length === 0 && mayContain.length === 0) {
    const rawText = latestRawUpload?.ocr_raw_text || '';
    const noneMatch = rawText.match(/Allergens\s*:\s*none/i);
    allergenNotice = noneMatch
      ? `Label states: "${noneMatch[0]}". ${NON_SAFETY_NOTICE}`
      : NON_SAFETY_NOTICE;
  }
  if (allergenNotice || !slim) listingObj.allergen_notice = allergenNotice;

  if (!slim) {
    listingObj.uploads = rawUploads.map((u) => formatUploadRow(u, { slim: false }));
    listingObj.reservations = db
      .prepare('SELECT * FROM reservations WHERE listing_id = ? ORDER BY id DESC')
      .all(row.id);
  }

  return listingObj;
}

function getListingById(db, listingId, nowSarajevo = null, opts = {}) {
  const now = nowSarajevo || getEffectiveNow(db);
  const row = db.prepare('SELECT * FROM listings WHERE id = ?').get(listingId);
  if (!row) return null;
  return hydrateListingRow(db, row, now, opts);
}

function listAllListings(db, nowSarajevo = null, opts = {}) {
  const now = nowSarajevo || getEffectiveNow(db);
  const rows = db.prepare('SELECT * FROM listings ORDER BY id ASC').all();
  return rows.map((r) => hydrateListingRow(db, r, now, opts));
}

module.exports = {
  DEFAULT_UPLOADS_DIR,
  resolveUploadsDir,
  HttpError,
  getEffectiveNow,
  parseStrictQuantity,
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
};
