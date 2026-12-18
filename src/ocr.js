/**
 * Local Offline Neural OCR Pipeline:
 * - Primary engine: PP-OCRv4 (via @gutenye/ocr-node + onnxruntime-node, 100% offline).
 *   Handles both printed labels and cursive/handwritten kitchen notes accurately,
 *   returning exact pixel bounding boxes and line-level confidence scores.
 * - Automatic geometric row merging joins wide two-column label rows (e.g. "Use by:" + "19 Dec 2026")
 *   into unified lines while preserving combined bounding boxes in original image pixel coordinates.
 * - Fallback engine: offline tesseract.js v5 (eng+bos from ./ocr-data/) if PP-OCRv4 returns empty.
 * - Caches raw OCR results in SQLite keyed by image SHA-256 + engine version for instant repeat resets
 *   while guaranteeing fresh OCR on every new or edited image.
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sharp = require('sharp');
const { createWorker } = require('tesseract.js');

const OCR_DATA_DIR = path.resolve(__dirname, '../ocr-data');
const OCR_CACHE_TMP_DIR = path.resolve(__dirname, '../data/tess-cache');
const ENGINE_CACHE_VERSION = 'ppocrv4-v1';

let ppOcrPromise = null;
let tessWorkerPromise = null;
let ocrQueue = Promise.resolve();

function computeSha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function enqueueOcr(fn) {
  const run = ocrQueue.then(fn, fn);
  ocrQueue = run.then(
    () => {},
    () => {}
  );
  return run;
}

async function getPpOcr() {
  if (!ppOcrPromise) {
    ppOcrPromise = (async () => {
      const mod = await import('@gutenye/ocr-node');
      const Ocr = mod.default || mod;
      return Ocr.create();
    })();
  }
  return ppOcrPromise;
}

async function getTessWorker() {
  if (!tessWorkerPromise) {
    tessWorkerPromise = (async () => {
      fs.mkdirSync(OCR_CACHE_TMP_DIR, { recursive: true });
      const worker = await createWorker('eng+bos', 1, {
        langPath: OCR_DATA_DIR,
        cachePath: OCR_CACHE_TMP_DIR,
        gzip: true,
        logger: () => {},
      });
      return worker;
    })();
  }
  return tessWorkerPromise;
}

async function terminateOcrWorker() {
  if (tessWorkerPromise) {
    const worker = await tessWorkerPromise;
    tessWorkerPromise = null;
    await worker.terminate();
  }
  // PP-OCRv4 ONNX session cleans up automatically on process exit
}

/**
 * Group horizontally aligned PP-OCRv4 text boxes (same visual row, e.g. "Use by:" on left and "20 Dec 2026" on right)
 * into single logical lines sorted top-to-bottom, left-to-right.
 */
function mergeSameRowRegions(regions) {
  if (!regions || regions.length === 0) return [];

  // Sort roughly top-to-bottom by vertical center
  const sorted = [...regions].sort((a, b) => {
    const ay = (a.bbox.y0 + a.bbox.y1) / 2;
    const by = (b.bbox.y0 + b.bbox.y1) / 2;
    return ay - by || a.bbox.x0 - b.bbox.x0;
  });

  const rows = [];
  for (const reg of sorted) {
    const rHeight = Math.max(8, reg.bbox.y1 - reg.bbox.y0);
    const rCenterY = (reg.bbox.y0 + reg.bbox.y1) / 2;

    let targetRow = null;
    for (const row of rows) {
      const rowHeight = Math.max(8, row.y1 - row.y0);
      const rowCenterY = (row.y0 + row.y1) / 2;
      const verticalOverlap = Math.min(row.y1, reg.bbox.y1) - Math.max(row.y0, reg.bbox.y0);
      const minH = Math.min(rowHeight, rHeight);
      const centerDiff = Math.abs(rCenterY - rowCenterY);

      if (verticalOverlap >= minH * 0.42 || centerDiff <= minH * 0.48) {
        targetRow = row;
        break;
      }
    }

    if (targetRow) {
      targetRow.items.push(reg);
      targetRow.y0 = Math.min(targetRow.y0, reg.bbox.y0);
      targetRow.y1 = Math.max(targetRow.y1, reg.bbox.y1);
    } else {
      rows.push({
        items: [reg],
        y0: reg.bbox.y0,
        y1: reg.bbox.y1,
      });
    }
  }

  // Sort rows top-to-bottom and items within each row left-to-right
  rows.sort((a, b) => a.y0 - b.y0);

  return rows.map((row) => {
    row.items.sort((a, b) => a.bbox.x0 - b.bbox.x0);
    const text = row.items
      .map((it) => it.text.trim())
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();

    const bbox = {
      x0: Math.min(...row.items.map((it) => it.bbox.x0)),
      y0: Math.min(...row.items.map((it) => it.bbox.y0)),
      x1: Math.max(...row.items.map((it) => it.bbox.x1)),
      y1: Math.max(...row.items.map((it) => it.bbox.y1)),
    };

    const avgConf =
      Math.round(
        (row.items.reduce((acc, it) => acc + it.confidence, 0) / row.items.length) * 10
      ) / 10;

    // Preserve segment-level confidences as word-like objects for downstream date-confidence checks
    const words = row.items.flatMap((it) =>
      it.text
        .split(/\s+/)
        .filter(Boolean)
        .map((w) => ({ text: w, confidence: it.confidence }))
    );

    return { text, confidence: avgConf, bbox, words };
  });
}

async function runPpOcrPass(orientedBuf, origWidth, origHeight) {
  const ocr = await getPpOcr();
  // @gutenye/ocr-node detect() accepts a file path; write to a temp PNG and clean up immediately
  const tmpFile = path.join(
    os.tmpdir(),
    `fr-ocr-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.png`
  );
  try {
    fs.writeFileSync(tmpFile, orientedBuf);
    const detected = await ocr.detect(tmpFile);
    const texts = Array.isArray(detected?.texts) ? detected.texts : [];
    const scaleX = detected?.resizedImageWidth ? origWidth / detected.resizedImageWidth : 1;
    const scaleY = detected?.resizedImageHeight ? origHeight / detected.resizedImageHeight : 1;

    const regions = texts
      .filter((t) => t && String(t.text || '').trim().length > 0)
      .map((t) => {
        const pts = Array.isArray(t.box) ? t.box : [];
        const xs = pts.map((p) => p[0] * scaleX);
        const ys = pts.map((p) => p[1] * scaleY);
        const bbox =
          xs.length > 0
            ? {
                x0: Math.max(0, Math.min(origWidth, Math.round(Math.min(...xs)))),
                y0: Math.max(0, Math.min(origHeight, Math.round(Math.min(...ys)))),
                x1: Math.max(0, Math.min(origWidth, Math.round(Math.max(...xs)))),
                y1: Math.max(0, Math.min(origHeight, Math.round(Math.max(...ys)))),
              }
            : { x0: 0, y0: 0, x1: origWidth, y1: origHeight };
        return {
          text: String(t.text).trim(),
          confidence: Math.round((t.mean || 0) * 1000) / 10,
          bbox,
        };
      });

    const lines = mergeSameRowRegions(regions);
    const avgConfidence =
      lines.length > 0
        ? Math.round((lines.reduce((acc, l) => acc + l.confidence, 0) / lines.length) * 10) / 10
        : 0;

    return {
      ocrEngine: 'PP-OCRv4 (offline ONNX)',
      ocrLanguages: 'en+latin',
      ocrPreprocessing: 'auto-orient+row-merge',
      rawText: lines.map((l) => l.text).join('\n'),
      avgConfidence,
      lines,
      imageWidth: origWidth,
      imageHeight: origHeight,
    };
  } finally {
    try {
      fs.unlinkSync(tmpFile);
    } catch {
      // ignore cleanup errors
    }
  }
}

async function runTesseractFallback(orientedBuf, origWidth, origHeight) {
  const worker = await getTessWorker();
  const procBuf = await sharp(orientedBuf).grayscale().normalize().png().toBuffer();
  const r = await worker.recognize(procBuf);
  const rawLines = Array.isArray(r.data.lines) ? r.data.lines : [];
  const lines = rawLines
    .map((l) => ({
      text: String(l.text || '').replace(/\s+/g, ' ').trim(),
      confidence: Math.round((l.confidence || 0) * 10) / 10,
      bbox: l.bbox
        ? {
            x0: Math.max(0, Math.min(origWidth, Math.round(l.bbox.x0))),
            y0: Math.max(0, Math.min(origHeight, Math.round(l.bbox.y0))),
            x1: Math.max(0, Math.min(origWidth, Math.round(l.bbox.x1))),
            y1: Math.max(0, Math.min(origHeight, Math.round(l.bbox.y1))),
          }
        : null,
      words: (l.words || []).map((w) => ({
        text: String(w.text || '').trim(),
        confidence: Math.round((w.confidence || 0) * 10) / 10,
      })),
    }))
    .filter((l) => l.text.length > 0);

  const avgConfidence =
    lines.length > 0
      ? Math.round((lines.reduce((acc, l) => acc + l.confidence, 0) / lines.length) * 10) / 10
      : 0;

  return {
    ocrEngine: 'tesseract.js v5 (offline fallback)',
    ocrLanguages: 'eng+bos',
    ocrPreprocessing: 'auto-orient+grayscale+normalize',
    rawText: lines.map((l) => l.text).join('\n'),
    avgConfidence,
    lines,
    imageWidth: origWidth,
    imageHeight: origHeight,
  };
}

/**
 * Run real local offline OCR on an image buffer (with optional SQLite SHA-256 cache).
 */
async function runLocalOcr(imageBuffer, { db = null, bypassCache = false } = {}) {
  const sha256 = computeSha256(imageBuffer);
  const cacheKey = `${ENGINE_CACHE_VERSION}:${sha256}`;

  if (db && !bypassCache) {
    const cached = db.prepare('SELECT * FROM ocr_cache WHERE sha256 = ?').get(cacheKey);
    if (cached) {
      return {
        sha256,
        fromCache: true,
        ocrEngine: cached.ocr_engine,
        ocrLanguages: cached.ocr_languages,
        ocrPreprocessing: cached.ocr_preprocessing,
        rawText: cached.ocr_raw_text,
        avgConfidence: cached.ocr_avg_confidence,
        lines: JSON.parse(cached.ocr_lines_json),
        imageWidth: cached.image_width,
        imageHeight: cached.image_height,
      };
    }
  }

  return enqueueOcr(async () => {
    const orientedBuf = await sharp(imageBuffer).rotate().png().toBuffer();
    const meta = await sharp(orientedBuf).metadata();
    const origWidth = meta.width || 1000;
    const origHeight = meta.height || 600;

    let extracted = await runPpOcrPass(orientedBuf, origWidth, origHeight);

    // Fallback to offline tesseract.js only if PP-OCRv4 finds no readable lines
    if (extracted.lines.length === 0) {
      extracted = await runTesseractFallback(orientedBuf, origWidth, origHeight);
    }

    const result = {
      sha256,
      fromCache: false,
      ...extracted,
    };

    if (db) {
      db.prepare(
        `INSERT INTO ocr_cache (
          sha256, ocr_engine, ocr_languages, ocr_preprocessing,
          ocr_raw_text, ocr_avg_confidence, ocr_lines_json,
          image_width, image_height, cached_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(sha256) DO UPDATE SET
          ocr_engine = excluded.ocr_engine,
          ocr_preprocessing = excluded.ocr_preprocessing,
          ocr_raw_text = excluded.ocr_raw_text,
          ocr_avg_confidence = excluded.ocr_avg_confidence,
          ocr_lines_json = excluded.ocr_lines_json,
          cached_at = excluded.cached_at`
      ).run(
        cacheKey,
        result.ocrEngine,
        result.ocrLanguages,
        result.ocrPreprocessing,
        result.rawText,
        result.avgConfidence,
        JSON.stringify(result.lines),
        result.imageWidth,
        result.imageHeight,
        new Date().toISOString()
      );
    }

    return result;
  });
}

module.exports = {
  OCR_DATA_DIR,
  computeSha256,
  runLocalOcr,
  terminateOcrWorker,
};
