/**
 * Europe/Sarajevo time utilities & transparent Demo Clock support.
 */

const SARAJEVO_TZ = 'Europe/Sarajevo';

function formatLiveSarajevoParts(dateObj = new Date()) {
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: SARAJEVO_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = {};
  for (const p of fmt.formatToParts(dateObj)) {
    if (p.type !== 'literal') parts[p.type] = p.value;
  }
  const hour = parts.hour === '24' ? '00' : parts.hour;
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  const time = `${hour}:${parts.minute}`;
  return {
    date,
    time,
    seconds: parts.second,
    iso: `${date} ${time}`,
    timezone: SARAJEVO_TZ,
  };
}

/**
 * Parse a simulated Sarajevo clock string like "2026-12-18 19:30" or "2026-12-18T19:30".
 */
function parseDemoClock(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const m = trimmed.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::(\d{2}))?$/);
  if (!m) return null;
  const [, date, time, sec] = m;
  const [y, mo, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) {
    return null;
  }
  return {
    date,
    time,
    seconds: sec || '00',
    iso: `${date} ${time}`,
    timezone: SARAJEVO_TZ,
    isSimulated: true,
  };
}

function getSarajevoNow(demoClockOverride = null) {
  const parsed = parseDemoClock(demoClockOverride);
  if (parsed) return parsed;
  return {
    ...formatLiveSarajevoParts(new Date()),
    isSimulated: false,
  };
}

function isValidHHMM(str) {
  if (typeof str !== 'string') return false;
  const m = str.trim().match(/^(\d{2}):(\d{2})$/);
  if (!m) return false;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  return h >= 0 && h <= 23 && mi >= 0 && mi <= 59;
}

function toMinutes(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

function fromMinutes(total) {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.floor(total)));
  const h = String(Math.floor(clamped / 60)).padStart(2, '0');
  const m = String(clamped % 60).padStart(2, '0');
  return `${h}:${m}`;
}

function addMinutesClamped(hhmm, deltaMins) {
  return fromMinutes(toMinutes(hhmm) + deltaMins);
}

function compareHHMM(a, b) {
  return toMinutes(a) - toMinutes(b);
}

function isWithinPickupWindow(nowHHMM, fromHHMM, untilHHMM) {
  if (!isValidHHMM(nowHHMM) || !isValidHHMM(fromHHMM) || !isValidHHMM(untilHHMM)) {
    return false;
  }
  const nowM = toMinutes(nowHHMM);
  const fromM = toMinutes(fromHHMM);
  const untilM = toMinutes(untilHHMM);
  return nowM >= fromM && nowM <= untilM;
}

function isPastUseByDate(useByDate, todaySarajevo) {
  if (!useByDate || !todaySarajevo) return false;
  return useByDate < todaySarajevo;
}

function addDaysYYYYMMDD(yyyyMmDd, deltaDays) {
  const [y, m, d] = yyyyMmDd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function formatDDMMYYYY(yyyyMmDd) {
  const [y, m, d] = yyyyMmDd.split('-');
  return `${d}.${m}.${y}`;
}

/**
 * Parse a strict Sarajevo timestamp "YYYY-MM-DD HH:MM" (or "YYYY-MM-DDTHH:MM")
 * into epoch minutes (UTC-based wall-clock minutes) for exact arithmetic across midnight/month boundaries.
 */
function parseTimestampIso(isoStr) {
  if (!isoStr || typeof isoStr !== 'string') return null;
  const parsed = parseDemoClock(isoStr);
  if (!parsed) return null;
  const [y, mo, d] = parsed.date.split('-').map(Number);
  const [h, mi] = parsed.time.split(':').map(Number);
  const epochMinutes = Math.floor(Date.UTC(y, mo - 1, d, h, mi) / 60000);
  return {
    date: parsed.date,
    time: parsed.time,
    iso: parsed.iso,
    epochMinutes,
  };
}

/**
 * Add deltaMinutes to a strict "YYYY-MM-DD HH:MM" timestamp (handles midnight/month/year rollover).
 */
function addMinutesToTimestamp(isoStr, deltaMinutes) {
  const p = parseTimestampIso(isoStr);
  if (!p) return null;
  const dt = new Date((p.epochMinutes + deltaMinutes) * 60000);
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  const hh = String(dt.getUTCHours()).padStart(2, '0');
  const mi = String(dt.getUTCMinutes()).padStart(2, '0');
  const date = `${yy}-${mm}-${dd}`;
  const time = `${hh}:${mi}`;
  return {
    date,
    time,
    iso: `${date} ${time}`,
    epochMinutes: p.epochMinutes + deltaMinutes,
  };
}

/**
 * Signed difference in minutes: (laterIso - earlierIso). Positive when laterIso is after earlierIso.
 */
function diffMinutesBetweenTimestamps(earlierIso, laterIso) {
  const a = parseTimestampIso(earlierIso);
  const b = parseTimestampIso(laterIso);
  if (!a || !b) return null;
  return b.epochMinutes - a.epochMinutes;
}

module.exports = {
  SARAJEVO_TZ,
  getSarajevoNow,
  parseDemoClock,
  isValidHHMM,
  toMinutes,
  fromMinutes,
  addMinutesClamped,
  compareHHMM,
  isWithinPickupWindow,
  isPastUseByDate,
  addDaysYYYYMMDD,
  formatDDMMYYYY,
  parseTimestampIso,
  addMinutesToTimestamp,
  diffMinutesBetweenTimestamps,
};
