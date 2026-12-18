/**
 * CLI seeding script: seeds strictly from the official mentor sample-pack/.
 */
const { openDatabase } = require('../db');
const { seedSamplePack } = require('../seed');
const { terminateOcrWorker } = require('../ocr');

async function main() {
  const db = openDatabase();
  console.log('[seed] Seeding FoodRescue from official mentor sample-pack ...');
  const t0 = Date.now();
  const summary = await seedSamplePack(db);
  const ms = Date.now() - t0;
  console.log(`[seed] Completed in ${ms} ms:`, JSON.stringify(summary));

  await terminateOcrWorker();
  db.close();
}

main().catch(async (err) => {
  console.error('[seed] Failed:', err);
  await terminateOcrWorker();
  process.exit(1);
});
