/**
 * Downloads official tessdata_best (full float32 LSTM weights) for English (eng) and Bosnian (bos)
 * and gzips them into ./ocr-data/ once during setup so runtime OCR is 100% offline
 * with dramatically higher accuracy on handwritten/cursive fonts.
 */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const OCR_DIR = path.resolve(__dirname, '../../ocr-data');
const TESS_CACHE_DIR = path.resolve(__dirname, '../../data/tess-cache');
const BASE_URL = 'https://github.com/tesseract-ocr/tessdata_best/raw/main';
const LANGS = ['eng', 'bos'];

async function downloadAndGzip(url, dest) {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} downloading ${url}`);
  }
  const rawBuf = Buffer.from(await res.arrayBuffer());
  const gzBuf = zlib.gzipSync(rawBuf);
  fs.writeFileSync(dest, gzBuf);
  return { rawBytes: rawBuf.length, gzBytes: gzBuf.length };
}

async function main() {
  fs.mkdirSync(OCR_DIR, { recursive: true });
  const force = process.argv.includes('--force');
  for (const lang of LANGS) {
    const file = `${lang}.traineddata.gz`;
    const dest = path.join(OCR_DIR, file);
    if (!force && fs.existsSync(dest) && fs.statSync(dest).size > 100_000) {
      console.log(`[ocr-setup] Already present: ${dest} (${fs.statSync(dest).size} bytes)`);
      continue;
    }
    const url = `${BASE_URL}/${lang}.traineddata`;
    console.log(`[ocr-setup] Downloading ${url} ...`);
    const { rawBytes, gzBytes } = await downloadAndGzip(url, dest);
    console.log(`[ocr-setup] Saved ${dest} (${rawBytes} raw -> ${gzBytes} gz bytes)`);
  }
  // Clear tesseract.js unpacked cache so upgraded models are loaded fresh
  if (force && fs.existsSync(TESS_CACHE_DIR)) {
    fs.rmSync(TESS_CACHE_DIR, { recursive: true, force: true });
    console.log('[ocr-setup] Cleared data/tess-cache for fresh model load.');
  }
  console.log('[ocr-setup] Offline tessdata_best language packs ready.');
}

main().catch((err) => {
  console.error('[ocr-setup] Failed:', err.message);
  process.exit(1);
});
