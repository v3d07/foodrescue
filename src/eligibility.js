/**
 * Centralized FoodRescue Eligibility, Calendar, Window, Allergen Safety
 * & City Food Safety Office 2-Hour Handover Rule Engine.
 * Used uniformly across createListing, submitHumanReview, publishListing,
 * board bucketing, reserveListing, and confirmPickup.
 */
const {
  isValidHHMM,
  compareHHMM,
  isPastUseByDate,
  parseTimestampIso,
  addMinutesToTimestamp,
  diffMinutesBetweenTimestamps,
} = require('./time');

const TWO_HOUR_LIMIT_MINUTES = 120;
const TWO_HOUR_COVERED_FOOD_TYPES = new Set(['cooked meal', 'ready-to-eat']);

function defaultMadeOnSite(foodType) {
  return TWO_HOUR_COVERED_FOOD_TYPES.has(String(foodType || '').trim().toLowerCase());
}

/**
 * Ruth Okoye (City Food Safety Office) 2-hour rule applies to:
 * cooked meals and ready-to-eat food made on site.
 */
function isTwoHourRuleApplicable(listing) {
  if (!listing) return false;
  const ft = String(listing.food_type || '').trim().toLowerCase();
  if (!TWO_HOUR_COVERED_FOOD_TYPES.has(ft)) return false;
  if (listing.made_on_site === 0 || listing.made_on_site === false) return false;
  return true;
}

/**
 * Evaluate the City Food Safety Office 2-hour rule from the label's preparation time.
 * Overrides use-by date for covered food; never guesses missing/unclear prepared times.
 */
function evaluateTwoHourRule(listing, now) {
  if (!isTwoHourRuleApplicable(listing)) {
    return {
      applies: false,
      ok: true,
      status: 'EXEMPT',
      code: null,
      cutoffIso: null,
      cutoffTime: null,
      effectivePickupUntil: listing?.pickup_until || null,
      isClamped: false,
      minutesSincePrepared: null,
      minutesRemaining: null,
      reason: null,
    };
  }

  const prepIso = listing.prepared_at_iso;
  const parsedPrep = parseTimestampIso(prepIso);
  if (!parsedPrep) {
    return {
      applies: true,
      ok: false,
      status: 'MISSING_PREPARED',
      code: listing.prepared_at_raw ? 'PREPARED_TIME_UNCLEAR' : 'PREPARED_TIME_MISSING',
      cutoffIso: null,
      cutoffTime: null,
      effectivePickupUntil: null,
      isClamped: false,
      minutesSincePrepared: null,
      minutesRemaining: null,
      reason: listing.prepared_at_raw
        ? `Check by hand: Preparation time on label ("${listing.prepared_at_raw}") could not be parsed cleanly — required for the City Food Safety 2-hour rule.`
        : 'Check by hand: Preparation time is missing — required for the City Food Safety 2-hour rule on cooked/ready-to-eat food made on site.',
    };
  }

  const cutoff = addMinutesToTimestamp(parsedPrep.iso, TWO_HOUR_LIMIT_MINUTES);
  const minutesSincePrepared = diffMinutesBetweenTimestamps(parsedPrep.iso, now.iso);
  const minutesRemaining = diffMinutesBetweenTimestamps(now.iso, cutoff.iso);

  let effectivePickupUntil = listing.pickup_until || null;
  let isClamped = false;
  if (listing.listing_date) {
    if (cutoff.date < listing.listing_date) {
      effectivePickupUntil = null;
      isClamped = Boolean(listing.pickup_until);
    } else if (cutoff.date === listing.listing_date) {
      if (listing.pickup_until && isValidHHMM(listing.pickup_until)) {
        if (compareHHMM(cutoff.time, listing.pickup_until) < 0) {
          effectivePickupUntil = cutoff.time;
          isClamped = true;
        }
      } else {
        effectivePickupUntil = cutoff.time;
      }
    }
  }

  if (minutesRemaining < 0) {
    return {
      applies: true,
      ok: false,
      status: 'EXPIRED_2H',
      code: 'TWO_HOUR_HANDOVER_EXPIRED',
      cutoffIso: cutoff.iso,
      cutoffTime: cutoff.time,
      effectivePickupUntil,
      isClamped,
      minutesSincePrepared,
      minutesRemaining,
      reason: `Blocked by City Food Safety 2-hour rule: prepared at ${parsedPrep.iso} (2h handover limit was ${cutoff.iso}; ${minutesSincePrepared} min elapsed — overrides use-by date).`,
    };
  }

  if (listing.listing_date && listing.pickup_from && isValidHHMM(listing.pickup_from)) {
    const windowStartIso = `${listing.listing_date} ${listing.pickup_from}`;
    const minsBeforeWindowStart = diffMinutesBetweenTimestamps(windowStartIso, cutoff.iso);
    if (minsBeforeWindowStart !== null && minsBeforeWindowStart <= 0) {
      return {
        applies: true,
        ok: false,
        status: 'WINDOW_AFTER_2H_CUTOFF',
        code: 'WINDOW_AFTER_2H_CUTOFF',
        cutoffIso: cutoff.iso,
        cutoffTime: cutoff.time,
        effectivePickupUntil,
        isClamped: true,
        minutesSincePrepared,
        minutesRemaining,
        reason: `Blocked by City Food Safety 2-hour rule: 2h handover limit (${cutoff.time}) expires before pickup window opens (${listing.pickup_from}).`,
      };
    }
  }

  return {
    applies: true,
    ok: true,
    status: 'WITHIN_2H',
    code: null,
    cutoffIso: cutoff.iso,
    cutoffTime: cutoff.time,
    effectivePickupUntil,
    isClamped,
    minutesSincePrepared,
    minutesRemaining,
    reason: null,
  };
}

/**
 * Strict Gregorian calendar date validation (YYYY-MM-DD via UTC round-trip).
 * Rejects impossible dates like 2027-02-31, 2026-02-29, 2026-13-01.
 */
function isValidCalendarDate(dateStr) {
  if (typeof dateStr !== 'string') return false;
  const m = dateStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 2020 || y > 2040 || mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/**
 * Validate pickup window ordering and donor closing boundary.
 * Requires valid HH:MM, pickupFrom < pickupUntil, and pickupUntil <= closesAt.
 */
function validatePickupWindow({ pickupFrom, pickupUntil, closesAt }) {
  if (!isValidHHMM(pickupFrom)) {
    return { ok: false, code: 'INVALID_PICKUP_FROM', message: `Invalid pickup_from time ("${pickupFrom}"). Must be HH:MM (24h).` };
  }
  if (!pickupUntil || !isValidHHMM(pickupUntil)) {
    return { ok: false, code: 'MISSING_PICKUP_END', message: `Missing or invalid pickup_until time (donor closes at ${closesAt}).` };
  }
  if (compareHHMM(pickupFrom, pickupUntil) >= 0) {
    return { ok: false, code: 'INVERTED_PICKUP_WINDOW', message: `Pickup end (${pickupUntil}) must be strictly after pickup start (${pickupFrom}).` };
  }
  if (isValidHHMM(closesAt) && compareHHMM(pickupUntil, closesAt) > 0) {
    return { ok: false, code: 'WINDOW_AFTER_CLOSE', message: `Pickup end (${pickupUntil}) cannot exceed donor closing time (${closesAt}).` };
  }
  return { ok: true };
}

/**
 * Compute authoritative server-side window_state for board bucketing and enforcement.
 * Returns one of: 'EXPIRED' | 'HELD' | 'CLAIMED' | 'CLOSED_WINDOW' | 'UPCOMING' | 'OPEN_NOW' | 'DRAFT'
 */
function computeWindowState(listing, location, now) {
  const holdItems = Array.isArray(listing.hold_items) ? listing.hold_items : [];
  const holdReasons = Array.isArray(listing.hold_reasons) ? listing.hold_reasons : [];
  const twoHour = evaluateTwoHourRule(listing, now);

  if (listing.status === 'EXPIRED' || (listing.use_by_date && isPastUseByDate(listing.use_by_date, now.date))) {
    return 'EXPIRED';
  }
  if (twoHour.status === 'EXPIRED_2H' || twoHour.status === 'WINDOW_AFTER_2H_CUTOFF') {
    return 'EXPIRED';
  }
  if (listing.status === 'HOLD_CHECK_BY_HAND' || holdItems.length > 0 || holdReasons.length > 0 || twoHour.status === 'MISSING_PREPARED') {
    return 'HELD';
  }
  if (listing.status === 'CLAIMED' || (listing.available_quantity !== null && listing.available_quantity <= 0)) {
    return 'CLAIMED';
  }
  if (listing.status === 'DRAFT') {
    return 'DRAFT';
  }
  if (listing.status === 'CLOSED') {
    return 'CLOSED_WINDOW';
  }

  // Must match today's Europe/Sarajevo date to be open or upcoming tonight
  if (listing.listing_date !== now.date) {
    return listing.listing_date < now.date ? 'CLOSED_WINDOW' : 'UPCOMING';
  }

  const closesAt = location?.closes_at || listing.closes_at;
  const winCheck = validatePickupWindow({
    pickupFrom: listing.pickup_from,
    pickupUntil: listing.pickup_until,
    closesAt,
  });
  if (!winCheck.ok) {
    return 'HELD';
  }

  const effectiveUntil = twoHour.effectivePickupUntil || listing.pickup_until;
  if (compareHHMM(now.time, effectiveUntil) > 0 || (isValidHHMM(closesAt) && compareHHMM(now.time, closesAt) > 0)) {
    return 'CLOSED_WINDOW';
  }
  if (compareHHMM(now.time, listing.pickup_from) < 0) {
    return 'UPCOMING';
  }
  return 'OPEN_NOW';
}

/**
 * Check whether collector avoids overlap contains OR may_contain allergens.
 */
function findAllergenOverlap(collectorAvoids = [], contains = [], mayContain = []) {
  const all = new Set([...(contains || []), ...(mayContain || [])]);
  return (collectorAvoids || []).filter((a) => all.has(a));
}

/**
 * Evaluate full eligibility for reserving or confirming a new handover.
 */
function evaluateActiveEligibility({ listing, location, now, collectorAvoids = null, checkStock = true, requestedQty = 1 }) {
  if (listing.use_by_date && isPastUseByDate(listing.use_by_date, now.date)) {
    return {
      ok: false,
      status: 422,
      code: 'LISTING_EXPIRED',
      message: `Food cannot be handed over past its use-by date (${listing.use_by_date}; today is ${now.date}).`,
    };
  }
  if (!listing.use_by_date || !isValidCalendarDate(listing.use_by_date)) {
    return {
      ok: false,
      status: 422,
      code: 'MISSING_USE_BY',
      message: 'Listing does not have a valid verified use-by date.',
    };
  }

  const twoHour = evaluateTwoHourRule(listing, now);
  if (!twoHour.ok) {
    return {
      ok: false,
      status: 422,
      code: twoHour.code,
      message: twoHour.reason,
      details: { twoHour },
    };
  }

  if (listing.listing_date !== now.date) {
    return {
      ok: false,
      status: 422,
      code: 'WRONG_LISTING_DATE',
      message: `Listing is scheduled for ${listing.listing_date}, not current Sarajevo date ${now.date}.`,
    };
  }

  const win = validatePickupWindow({
    pickupFrom: listing.pickup_from,
    pickupUntil: listing.pickup_until,
    closesAt: location.closes_at,
  });
  if (!win.ok) {
    return { ok: false, status: 422, code: win.code, message: win.message };
  }

  const effectiveUntil = twoHour.effectivePickupUntil || listing.pickup_until;
  if (compareHHMM(now.time, listing.pickup_from) < 0 || compareHHMM(now.time, effectiveUntil) > 0) {
    return {
      ok: false,
      status: 422,
      code: twoHour.isClamped && compareHHMM(now.time, effectiveUntil) > 0 ? 'TWO_HOUR_HANDOVER_EXPIRED' : 'OUTSIDE_PICKUP_WINDOW',
      message: twoHour.isClamped
        ? `Pickup window is ${listing.pickup_from}–${effectiveUntil} (capped by City Food Safety 2h rule from ${listing.prepared_at_iso}); current Sarajevo time is ${now.time}.`
        : `Pickup window is ${listing.pickup_from}–${listing.pickup_until}; current Sarajevo time is ${now.time}.`,
    };
  }
  if (isValidHHMM(location.closes_at) && compareHHMM(now.time, location.closes_at) > 0) {
    return {
      ok: false,
      status: 422,
      code: 'DONOR_CLOSED',
      message: `Donor closed at ${location.closes_at}; current Sarajevo time is ${now.time}.`,
    };
  }

  if (checkStock) {
    if (listing.status === 'CLAIMED' || (listing.status === 'PUBLISHED' && (listing.available_quantity ?? 0) < requestedQty)) {
      return {
        ok: false,
        status: 409,
        code: 'Just claimed',
        message: 'Just claimed — no portions remain.',
      };
    }
    if (listing.status !== 'PUBLISHED' || listing.available_quantity === null) {
      return {
        ok: false,
        status: 422,
        code: 'NOT_CLAIMABLE',
        message: `Listing is not open for claims (current status: ${listing.status}).`,
      };
    }
  }

  if (Array.isArray(collectorAvoids)) {
    const contains = Array.isArray(listing.contains_allergens)
      ? listing.contains_allergens
      : JSON.parse(listing.contains_allergens_json || '[]');
    const mayContain = Array.isArray(listing.may_contain_allergens)
      ? listing.may_contain_allergens
      : JSON.parse(listing.may_contain_allergens_json || '[]');
    const overlap = findAllergenOverlap(collectorAvoids, contains, mayContain);
    if (overlap.length > 0) {
      return {
        ok: false,
        status: 422,
        code: 'ALLERGEN_SAFETY_BLOCK',
        message: `Blocked for allergen safety: collector avoids ${overlap.join(', ')}.`,
        details: { overlappingAllergens: overlap },
      };
    }
  }

  return { ok: true, twoHour };
}

module.exports = {
  TWO_HOUR_LIMIT_MINUTES,
  TWO_HOUR_COVERED_FOOD_TYPES,
  defaultMadeOnSite,
  isTwoHourRuleApplicable,
  evaluateTwoHourRule,
  isValidCalendarDate,
  validatePickupWindow,
  computeWindowState,
  findAllergenOverlap,
  evaluateActiveEligibility,
};
