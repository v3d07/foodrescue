/**
 * Deterministic Bilingual (EN + Bosnian/Croatian/Serbian) Explainable Label Extraction Engine.
 *
 * Zero guessing, zero filename/ID branching:
 * - Splits every OCR line into independent clauses (never short-circuits other clauses on the same line).
 * - Maps all 14 EU major allergen groups with diacritic folding and strict CONTAINS vs MAY_CONTAIN separation.
 * - Flags blank/incomplete allergen declarations, "Allergens: none" contradictions, and unrecognized/garbled
 *   tokens in explicit allergen declarations as field-scoped "check by hand" holds.
 * - Strictly separates USE_BY (safety date) from BEST_BEFORE (quality date).
 * - Never invents missing/obscured dates or claims food is "safe" or "allergen-free".
 */

const NON_SAFETY_NOTICE =
  'No allergens matched in readable label text. Absence of a match is not proof of safety — check original label if allergic.';

const EU_ALLERGEN_KEYS = [
  'gluten',
  'crustaceans',
  'eggs',
  'fish',
  'peanuts',
  'soybeans',
  'milk',
  'tree_nuts',
  'celery',
  'mustard',
  'sesame',
  'sulphites',
  'lupin',
  'molluscs',
];

const ALLERGEN_DISPLAY_NAMES = {
  gluten: 'Gluten',
  crustaceans: 'Crustaceans',
  eggs: 'Eggs',
  fish: 'Fish',
  peanuts: 'Peanuts',
  soybeans: 'Soybeans',
  milk: 'Milk',
  tree_nuts: 'Tree Nuts',
  celery: 'Celery',
  mustard: 'Mustard',
  sesame: 'Sesame',
  sulphites: 'Sulphites',
  lupin: 'Lupin',
  molluscs: 'Molluscs',
};

function foldText(str) {
  if (!str) return '';
  return String(str)
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function normalizeAllergenKey(raw) {
  const f = foldText(raw).trim();
  if (!f || f === 'none' || f === 'nema') return null;
  const aliases = {
    gluten: 'gluten',
    wheat: 'gluten',
    crustaceans: 'crustaceans',
    crustacean: 'crustaceans',
    egg: 'eggs',
    eggs: 'eggs',
    jaje: 'eggs',
    jaja: 'eggs',
    fish: 'fish',
    riba: 'fish',
    peanut: 'peanuts',
    peanuts: 'peanuts',
    kikiriki: 'peanuts',
    soy: 'soybeans',
    soya: 'soybeans',
    soybean: 'soybeans',
    soybeans: 'soybeans',
    soja: 'soybeans',
    milk: 'milk',
    dairy: 'milk',
    mlijeko: 'milk',
    tree_nuts: 'tree_nuts',
    'tree nuts': 'tree_nuts',
    nuts: 'tree_nuts',
    orasasti: 'tree_nuts',
    celery: 'celery',
    celer: 'celery',
    mustard: 'mustard',
    senf: 'mustard',
    gorusica: 'mustard',
    sesame: 'sesame',
    susam: 'sesame',
    sezam: 'sesame',
    sulphite: 'sulphites',
    sulphites: 'sulphites',
    sulfite: 'sulphites',
    sulfites: 'sulphites',
    lupin: 'lupin',
    lupine: 'lupin',
    mollusc: 'molluscs',
    molluscs: 'molluscs',
    mollusk: 'molluscs',
    mollusks: 'molluscs',
  };
  return aliases[f] || (EU_ALLERGEN_KEYS.includes(f) ? f : null);
}

const ALLERGEN_RULES = [
  {
    key: 'gluten',
    ruleId: 'ALLERGEN_EU_01_GLUTEN',
    terms: [
      'gluten', 'wheat', 'barley', 'rye', 'oats', 'spelt',
      'wheat flour', 'wheat bread', 'wheat noodle', 'wheat noodles',
      'wheat wrapper', 'wheat wrappers', 'wheat pastry', 'wheat tortilla',
      'egg pasta', 'pasta', 'lasagne', 'lasagna', 'noodle', 'noodles',
      'psenica', 'psenicno', 'psenicni', 'jecam', 'raz', 'zob',
      'brasno', 'hljeb', 'kruh', 'tjestenina', 'pecivo',
    ],
    extraRegex: /(?<!rice\s)(?<!corn\s)(?<!maize\s)(?<!chickpea\s)(?<!almond\s)(?<!coconut\s)(?<!potato\s)(?<!buckwheat\s)\b(flour|bread)\b/i,
    // Mask only the specific negative span (e.g., "gluten-free bread") without hiding "wheat sauce" later in the same clause
    maskNegativeRegex: /\b(gluten[\s-]free(?:\s+bread|\s+flour|\s+pasta)?|bez\s+glutena)\b/gi,
  },
  {
    key: 'crustaceans',
    ruleId: 'ALLERGEN_EU_02_CRUSTACEANS',
    terms: ['crustaceans', 'crustacean', 'shrimp', 'prawn', 'prawns', 'crab', 'lobster', 'rakovi', 'skampi'],
  },
  {
    key: 'eggs',
    ruleId: 'ALLERGEN_EU_03_EGGS',
    terms: ['egg', 'eggs', 'egg yolk', 'boiled egg', 'mayonnaise', 'jaje', 'jaja', 'majoneza'],
  },
  {
    key: 'fish',
    ruleId: 'ALLERGEN_EU_04_FISH',
    terms: ['fish', 'sardine', 'sardines', 'salmon', 'tuna', 'cod', 'anchovy', 'anchovies', 'riba', 'sardina', 'losos', 'tunjevina'],
  },
  {
    key: 'peanuts',
    ruleId: 'ALLERGEN_EU_05_PEANUTS',
    terms: ['peanut', 'peanuts', 'peanut sauce', 'peanut butter', 'groundnut', 'groundnuts', 'kikiriki'],
  },
  {
    key: 'soybeans',
    ruleId: 'ALLERGEN_EU_06_SOYBEANS',
    terms: ['soy', 'soya', 'soybean', 'soybeans', 'soy sauce', 'tofu', 'soja', 'sojin', 'soja sos'],
  },
  {
    key: 'milk',
    ruleId: 'ALLERGEN_EU_07_MILK',
    terms: [
      'dairy', 'lactose', 'cheese', 'cheddar', 'yogurt', 'yoghurt', 'whey',
      'custard', 'bechamel', 'mlijeko', 'mlijecni', 'mlijecno', 'laktoza',
      'maslac', 'puter', 'pavlaka', 'vrhnje', 'sir', 'sirom', 'jogurt',
    ],
    extraRegex: /(?<!coconut\s)(?<!almond\s)(?<!oat\s)(?<!soy\s)(?<!soya\s)(?<!rice\s)\bmilk\b|(?<!coconut\s)\bcream\b|(?<!peanut\s)(?<!almond\s)(?<!cocoa\s)(?<!shea\s)\bbutter\b/i,
  },
  {
    key: 'tree_nuts',
    ruleId: 'ALLERGEN_EU_08_TREE_NUTS',
    terms: [
      'tree nuts', 'tree nut', 'hazelnut', 'hazelnuts', 'almond', 'almonds',
      'walnut', 'walnuts', 'cashew', 'cashews', 'pistachio', 'pistachios',
      'pecan', 'pecans', 'macadamia', 'orasasti', 'ljesnjak', 'ljesnjaci',
      'badem', 'bademi', 'orah', 'orasi', 'indijski orah', 'pistacija', 'pistacije',
    ],
    extraRegex: /(?<!pea)(?<!ground)(?<!coco)(?<!butter)(?<!chest)\bnuts\b/i,
  },
  {
    key: 'celery',
    ruleId: 'ALLERGEN_EU_09_CELERY',
    terms: ['celery', 'celeriac', 'celer'],
  },
  {
    key: 'mustard',
    ruleId: 'ALLERGEN_EU_10_MUSTARD',
    terms: ['mustard', 'mustard seeds', 'mustard dressing', 'gorusica', 'senf'],
  },
  {
    key: 'sesame',
    ruleId: 'ALLERGEN_EU_11_SESAME',
    terms: ['sesame', 'sesame seeds', 'sesame oil', 'tahini', 'sezam', 'susam'],
  },
  {
    key: 'sulphites',
    ruleId: 'ALLERGEN_EU_12_SULPHITES',
    terms: ['sulphite', 'sulphites', 'sulfite', 'sulfites', 'sulphur dioxide', 'sulfur dioxide', 'sulfiti', 'sumpor dioksid'],
  },
  {
    key: 'lupin',
    ruleId: 'ALLERGEN_EU_13_LUPIN',
    terms: ['lupin', 'lupine', 'lupina'],
  },
  {
    key: 'molluscs',
    ruleId: 'ALLERGEN_EU_14_MOLLUSCS',
    terms: ['mollusc', 'molluscs', 'mollusk', 'mollusks', 'squid', 'mussel', 'mussels', 'oyster', 'oysters', 'clam', 'clams', 'mekusci', 'lignje', 'dagnje'],
  },
];

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchAllergensInClause(clauseRaw) {
  const folded = foldText(clauseRaw);
  const matched = [];
  for (const rule of ALLERGEN_RULES) {
    const textForRule = rule.maskNegativeRegex
      ? folded.replace(rule.maskNegativeRegex, ' ')
      : folded;

    let hitTerm = null;
    for (const term of rule.terms) {
      const re = new RegExp(`\\b${escapeRegex(term)}\\b`, 'i');
      if (re.test(textForRule)) {
        hitTerm = term;
        break;
      }
    }
    if (!hitTerm && rule.extraRegex) {
      const m = textForRule.match(rule.extraRegex);
      if (m) hitTerm = m[0];
    }
    if (hitTerm) {
      matched.push({ key: rule.key, ruleId: rule.ruleId, matchedTerm: hitTerm });
    }
  }
  return matched;
}

const MONTH_MAP = {
  jan: 1, january: 1, januar: 1,
  feb: 2, february: 2, februar: 2,
  mar: 3, march: 3, mart: 3,
  apr: 4, april: 4,
  may: 5, maj: 5,
  jun: 6, june: 6, juni: 6,
  jul: 7, july: 7, juli: 7,
  aug: 8, august: 8, avg: 8, avgust: 8,
  sep: 9, sept: 9, september: 9, septembar: 9,
  oct: 10, october: 10, okt: 10, oktobar: 10,
  nov: 11, november: 11, novembar: 11,
  dec: 12, december: 12, decembar: 12,
};

function validateCalendarDate(y, m, d) {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null;
  if (y < 2020 || y > 2040 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    return null;
  }
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function parseDateValue(text) {
  if (!text) return { status: 'MISSING', iso: null, token: null, reason: 'No date text present' };
  const cleaned = text.trim();

  // Check explicit obscured/smudged/partial date patterns first
  const obscuredPatterns = [
    /\b\d{1,2}[./-]\d{1,2}[./-]\d{0,3}[_?*#xX]+\d*\b/,
    /\b\d?[ _?*#xX]+\d?[./-]\d{1,2}[./-]\d{2,4}\b/,
    /\b\d{1,2}[./-]\d?[ _?*#xX]+\d?[./-]\d{2,4}\b/,
    /\b\d{4}-\d{1,2}-\d?[_?*#xX]+\b/,
    /\b\d{1,2}[./-]\d{1,2}[./-]\d{3}\b(?!\d)/,
    /\b\d{1,2}\s+[A-Za-z]{3,9}\s+\d{0,3}[_?*#xX]+\b/,
  ];
  for (const pat of obscuredPatterns) {
    const m = cleaned.match(pat);
    if (m) {
      return {
        status: 'OBSCURED_OR_INVALID',
        iso: null,
        token: m[0],
        reason: `Date token "${m[0]}" is obscured, smudged, or incomplete`,
      };
    }
  }

  // 1. ISO YYYY-MM-DD
  let m = cleaned.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (m) {
    const iso = validateCalendarDate(Number(m[1]), Number(m[2]), Number(m[3]));
    if (iso) return { status: 'VALID', iso, token: m[0], reason: 'Parsed YYYY-MM-DD date' };
    return { status: 'OBSCURED_OR_INVALID', iso: null, token: m[0], reason: `Impossible calendar date "${m[0]}"` };
  }

  // 2. DD Mon YYYY (e.g., 19 Dec 2026, 19. Dec 2026, 17 Dec2026)
  m = cleaned.match(/\b(\d{1,2})[.,]?\s*([A-Za-z]{3,9})[.,]?\s*(\d{4})\b/);
  if (m) {
    const mo = MONTH_MAP[foldText(m[2])];
    if (mo) {
      const iso = validateCalendarDate(Number(m[3]), mo, Number(m[1]));
      if (iso) return { status: 'VALID', iso, token: m[0], reason: 'Parsed DD Mon YYYY date' };
      return { status: 'OBSCURED_OR_INVALID', iso: null, token: m[0], reason: `Impossible calendar date "${m[0]}"` };
    }
  }

  // 3. DD.MM.YYYY or DD/MM/YYYY or DD-MM-YYYY
  m = cleaned.match(/\b(\d{1,2})[./-](\d{1,2})[./-](\d{4})\b/);
  if (m) {
    const iso = validateCalendarDate(Number(m[3]), Number(m[2]), Number(m[1]));
    if (iso) return { status: 'VALID', iso, token: m[0], reason: 'Parsed DD.MM.YYYY date' };
    return { status: 'OBSCURED_OR_INVALID', iso: null, token: m[0], reason: `Impossible calendar date "${m[0]}"` };
  }

  // 4. Unambiguous DD.MM.YY
  m = cleaned.match(/\b(\d{1,2})\.(\d{1,2})\.(\d{2})\b/);
  if (m) {
    const iso = validateCalendarDate(2000 + Number(m[3]), Number(m[2]), Number(m[1]));
    if (iso) return { status: 'VALID', iso, token: m[0], reason: 'Parsed DD.MM.YY date' };
    return { status: 'OBSCURED_OR_INVALID', iso: null, token: m[0], reason: `Impossible calendar date "${m[0]}"` };
  }

  const partialDigits = cleaned.match(/\d{1,2}[./-]\d{1,2}[./-]?[^\s]*/);
  if (partialDigits) {
    return {
      status: 'OBSCURED_OR_INVALID',
      iso: null,
      token: partialDigits[0],
      reason: `Unparseable or partial date token "${partialDigits[0]}"`,
    };
  }

  return { status: 'MISSING', iso: null, token: null, reason: 'Date label found without readable date value' };
}

/**
 * Strictly parse a preparation timestamp containing BOTH a valid Gregorian date
 * and a valid 24h time HH:MM (e.g. "18 Dec 2026, 18:10" or "2026-12-18 18:10").
 * Never guesses garbled years (e.g. "202G" or "202") or missing times/dates.
 */
function parsePreparedTimestamp(text) {
  if (!text || typeof text !== 'string') {
    return { status: 'MISSING', iso: null, date: null, time: null, reason: 'No preparation timestamp present.' };
  }
  const cleaned = text.trim();
  const dateParsed = parseDateValue(cleaned);
  if (dateParsed.status !== 'VALID' || !dateParsed.iso) {
    return {
      status: 'UNCLEAR',
      iso: null,
      date: null,
      time: null,
      reason: `Preparation date in "${cleaned}" is unclear or incomplete (${dateParsed.reason}).`,
    };
  }
  // Extract strict 24h HH:MM (allowing comma/space/T separator before time, e.g. "2026,15:20" or "2026 18:10")
  const timeMatch = cleaned.match(/(?:^|[\s,T@])(\d{1,2}):(\d{2})(?::\d{2})?(?:\b|$)/);
  if (!timeMatch) {
    return {
      status: 'UNCLEAR',
      iso: null,
      date: dateParsed.iso,
      time: null,
      reason: `Preparation time (HH:MM) is missing or unreadable in "${cleaned}".`,
    };
  }
  const h = Number(timeMatch[1]);
  const mi = Number(timeMatch[2]);
  if (!Number.isInteger(h) || !Number.isInteger(mi) || h < 0 || h > 23 || mi < 0 || mi > 59) {
    return {
      status: 'UNCLEAR',
      iso: null,
      date: dateParsed.iso,
      time: null,
      reason: `Invalid preparation time "${timeMatch[1]}:${timeMatch[2]}" in "${cleaned}".`,
    };
  }
  const hhmm = `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`;
  return {
    status: 'VALID',
    iso: `${dateParsed.iso} ${hhmm}`,
    date: dateParsed.iso,
    time: hhmm,
    reason: `Parsed preparation timestamp ${dateParsed.iso} ${hhmm}.`,
  };
}

/**
 * Split a line into independent clauses without breaking numeric dates (18.12.2026 or 19. Dec 2026).
 * Splits on sentence-ending punctuation (period not preceded by a digit, or semicolon)
 * AND inline field/clause headers.
 */
const INLINE_HEADER_LOOKAHEAD = new RegExp(
  '(?<!^)\\s*(?=\\b(?:' +
    'najbolje\\s+upotrijebiti\\s+do|(?<!najbolje\\s)upotrijebiti\\s+do|upotrebljivo\\s+do|rok\\s+trajanja|' +
    'best[\\s-]*before|use[\\s-]*by|consume[\\s-]*by|bbe\\b|' +
    'prepared|packed|pripremljeno|pakovano|' +
    'keep\\s+chilled|keep\\s+refrigerated|reheat\\s+until|[cč]uvati\\s+na\\s+hladnom|' +
    'may\\s+contain|traces\\s+of|produced\\s+in\\s+a\\s+facility|mo[zž]e\\s+sadr[zž]avati|u\\s+tragovima|' +
    'allergens?|contains|ingredients?|alergeni|sadr[zž]i|sastojci' +
    ')\\b)',
  'i'
);

function splitIntoClauses(lineText) {
  const step1 = String(lineText || '')
    .split(/(?<!\d)\.\s+|;\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const clauses = [];
  for (const part of step1) {
    const sub = part
      .split(INLINE_HEADER_LOOKAHEAD)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const s of sub) clauses.push(s);
  }
  return clauses.length > 0 ? clauses : [String(lineText || '').trim()];
}

const MAY_CONTAIN_HEADER_RE = /\b(may\s+contain(?:\s+traces\s+of)?|traces\s+of|produced\s+in\s+a\s+facility(?:\s+that\s+(?:handles|processes|uses))?|moze\s+sadrzavati(?:\s+tragove)?|u\s+tragovima)\b/i;
const EXPLICIT_ALLERGEN_HEADER_RE = /\b(allergens?|contains|alergeni|sadrzi)\b/i;
const INGREDIENTS_HEADER_RE = /\b(ingredients?|sastojci)\b/i;
const EXPLICIT_NONE_ALLERGENS_RE = /\b(allergens?|alergeni|contains|sadrzi)\s*:?\s*(none|nema|no\s+allergens(?:\s+declared)?)\b/i;

const BEST_BEFORE_RE = /\b(best[\s-]*before|bbe|najbolje\s+upotrijebiti\s+do(?:\s+kraja)?)\b/i;
const USE_BY_RE = /\b(use[\s-]*by|consume[\s-]*by|upotrijebiti\s+do|upotrebljivo\s+do|rok\s+trajanja)\b/i;
const PREPARED_RE = /\b(prepared|packed|pripremljeno|pakovano)\b/i;
const STORAGE_RE = /\b(keep\s+chilled|keep\s+refrigerated|below\s+\d+\s*c|reheat\s+until|cuvati\s+na\s+hladnom|hladnjaku)\b/i;

const HARMLESS_DECLARATION_WORDS = new Set([
  'allergen', 'allergens', 'alergeni', 'contains', 'contain', 'sadrzi', 'sadrzavati',
  'may', 'moze', 'traces', 'trace', 'of', 'u', 'tragovima', 'tragove', 'produced',
  'in', 'a', 'facility', 'that', 'processes', 'handles', 'uses', 'also', 'and', 'or',
  'i', 'ili', 'none', 'nema', 'no', 'declared', 'listed', 'present', 'detected',
]);

/**
 * Extract the text strictly following a matched regex header (never relying on raw.indexOf(':')).
 */
function sliceAfterMatch(originalText, foldedMatch) {
  const endIdx = foldedMatch.index + foldedMatch[0].length;
  return originalText.slice(endIdx).replace(/^[\s:;-]+/, '').trim();
}

/**
 * Inspect an explicit allergen declaration value (after "Allergens:" / "Contains:" / "May contain:")
 * for unrecognized or garbled tokens (e.g., "sov", "sev").
 * Returns array of unrecognized token strings (never guesses them).
 */
function findUnrecognizedAllergenTokens(valueText) {
  if (!valueText) return [];
  const items = valueText
    .replace(/[.!?]+$/g, '')
    .split(/[,;/]|\s+\b(?:and|or|i|ili)\b\s+/i)
    .map((s) => s.trim())
    .filter(Boolean);

  const unrecognized = [];
  for (const item of items) {
    const folded = foldText(item).replace(/[^a-z0-9\s-]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!folded) continue;
    // If all words are harmless connectors/none words, skip
    const words = folded.split(' ').filter(Boolean);
    if (words.every((w) => HARMLESS_DECLARATION_WORDS.has(w))) continue;
    // Check if this item matches at least one EU allergen rule
    const hits = matchAllergensInClause(item);
    if (hits.length === 0) {
      unrecognized.push(item);
    }
  }
  return unrecognized;
}

/**
 * Compute OCR confidence specifically for words belonging to the matched date token.
 */
function computeDateTokenConfidence(line, dateToken) {
  if (!line.words || line.words.length === 0 || !dateToken) return line.confidence;
  const tokenParts = foldText(dateToken).split(/[\s.,/-]+/).filter(Boolean);
  const matchingWords = line.words.filter((w) => {
    const wf = foldText(w.text || '').replace(/[^a-z0-9]/g, '');
    return wf && tokenParts.some((tp) => wf.includes(tp) || tp.includes(wf));
  });
  if (matchingWords.length === 0) return line.confidence;
  return Math.min(...matchingWords.map((w) => w.confidence ?? line.confidence));
}

function isVendorHeaderLine(lineText, idx, totalLines) {
  const f = foldText(lineText);
  return (
    idx === 0 &&
    totalLines >= 3 &&
    (/\b(bakery|kitchen|market|bar|deli|canteen|label|pekara|restoran)\b/i.test(f) ||
      lineText === lineText.toUpperCase())
  );
}

/**
 * Main deterministic analyzer.
 * @param {object} ocrResult - { lines: [{ text, confidence, bbox, words? }], avgConfidence, rawText }
 * @param {string} sourceFilename - Used strictly for evidence citation display, NEVER inspected for answers.
 */
function analyzeOcrLines(ocrResult, sourceFilename = 'uploaded-label.png') {
  const lines = (ocrResult.lines || [])
    .map((l, idx) => ({
      lineIndex: idx,
      text: String(l.text || '').replace(/\s+/g, ' ').trim(),
      confidence: typeof l.confidence === 'number' ? l.confidence : 0,
      bbox: l.bbox || null,
      words: Array.isArray(l.words) ? l.words : [],
    }))
    .filter((l) => l.text.length > 0);

  const findings = [];
  const holdItems = [];
  const containsSet = new Set();
  const mayContainSet = new Set();
  const storageNotes = [];

  const useByMatches = [];
  const bestBeforeMatches = [];
  let preparedAtRaw = null;
  let preparedAtIso = null;
  let labelItemName = null;
  let explicitNoneLine = null;
  let inIngredientsBlock = false;
  let pendingAllergenHeader = null; // tracks blank "Allergens:" waiting for immediate continuation line
  let seenAllergensLine = false;
  let seenDateLine = false;

  function addHoldItem(field, code, reason, resolution_guidance) {
    if (!holdItems.some((h) => h.field === field && h.code === code && h.reason === reason)) {
      holdItems.push({ field, code, reason, resolution_guidance });
    }
  }

  // Extract label item title from first non-header, non-field line
  for (let i = 0; i < Math.min(lines.length, 4); i++) {
    const l = lines[i];
    const f = foldText(l.text);
    if (
      BEST_BEFORE_RE.test(f) ||
      USE_BY_RE.test(f) ||
      PREPARED_RE.test(f) ||
      EXPLICIT_ALLERGEN_HEADER_RE.test(f) ||
      INGREDIENTS_HEADER_RE.test(f) ||
      MAY_CONTAIN_HEADER_RE.test(f) ||
      STORAGE_RE.test(f) ||
      /^\d[\d\s]{5,}$/.test(l.text) ||
      /^\[synthetic/i.test(l.text)
    ) {
      continue;
    }
    if (isVendorHeaderLine(l.text, i, lines.length)) continue;

    if (!labelItemName && l.text.length >= 3) {
      labelItemName = l.text;
      findings.push({
        finding_type: 'LABEL_ITEM',
        normalized_value: labelItemName,
        status: 'SUPPORTED',
        source_filename: sourceFilename,
        exact_excerpt: l.text,
        line_index: l.lineIndex,
        bbox: l.bbox,
        rule_id: 'LABEL_ITEM_HEADER',
        confidence: l.confidence,
        reason: 'Extracted item title printed on the food label.',
        resolution_guidance: null,
      });
      break;
    }
  }

  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    const rawLine = line.text;

    // Skip barcode-only numeric lines
    if (/^\d[\d\s]{7,}$/.test(rawLine)) continue;
    // Skip top vendor header line for allergen scanning
    if (isVendorHeaderLine(rawLine, li, lines.length)) continue;

    const clauses = splitIntoClauses(rawLine);

    for (const clause of clauses) {
      const cf = foldText(clause);
      if (!cf) continue;

      let clauseMatchedStructuredHeader = false;

      // A. Storage / chilling instructions
      if (STORAGE_RE.test(cf)) {
        clauseMatchedStructuredHeader = true;
        inIngredientsBlock = false;
        storageNotes.push(clause);
        findings.push({
          finding_type: 'STORAGE_NOTE',
          normalized_value: clause,
          status: 'SUPPORTED',
          source_filename: sourceFilename,
          exact_excerpt: clause,
          line_index: line.lineIndex,
          bbox: line.bbox,
          rule_id: 'STORAGE_INSTRUCTION',
          confidence: line.confidence,
          reason: 'Extracted storage or temperature handling instruction from label.',
          resolution_guidance: null,
        });
      }

      // B. Prepared / Packed timestamp (extract strictly relative to matched header, never raw.indexOf(':'))
      const prepMatch = cf.match(PREPARED_RE);
      if (prepMatch) {
        clauseMatchedStructuredHeader = true;
        inIngredientsBlock = false;
        const val = sliceAfterMatch(clause, prepMatch);
        if (val && !preparedAtRaw) {
          preparedAtRaw = val;
          const parsedPrep = parsePreparedTimestamp(val);
          if (parsedPrep.status === 'VALID') {
            preparedAtIso = parsedPrep.iso;
            findings.push({
              finding_type: 'PREPARED_AT',
              normalized_value: parsedPrep.iso,
              status: 'SUPPORTED',
              source_filename: sourceFilename,
              exact_excerpt: clause,
              line_index: line.lineIndex,
              bbox: line.bbox,
              rule_id: 'DATE_PREPARED_PACKED',
              confidence: line.confidence,
              reason: `Extracted preparation/packing timestamp (${parsedPrep.iso}) printed on label.`,
              resolution_guidance: null,
            });
          } else {
            findings.push({
              finding_type: 'PREPARED_AT',
              normalized_value: null,
              status: 'CHECK_BY_HAND',
              source_filename: sourceFilename,
              exact_excerpt: clause,
              line_index: line.lineIndex,
              bbox: line.bbox,
              rule_id: 'PREPARED_TIME_UNCLEAR',
              confidence: line.confidence,
              reason: `Check by hand: ${parsedPrep.reason} Never guess a preparation time.`,
              resolution_guidance: 'Inspect the original label and enter the exact preparation date & 24h time (YYYY-MM-DD HH:MM) in Human Review.',
            });
          }
        }
      }

      // C. Dates: check BEST_BEFORE before USE_BY ("Najbolje upotrijebiti do" contains "upotrijebiti do")
      const bbMatch = cf.match(BEST_BEFORE_RE);
      const ubMatch = !bbMatch ? cf.match(USE_BY_RE) : null;

      if (bbMatch || ubMatch) {
        clauseMatchedStructuredHeader = true;
        seenDateLine = true;
        inIngredientsBlock = false;
        const dateKind = bbMatch ? 'BEST_BEFORE' : 'USE_BY';
        const afterLabel = sliceAfterMatch(clause, bbMatch || ubMatch);
        const parsed = parseDateValue(afterLabel);
        const dateTokenConf = computeDateTokenConfidence(line, parsed.token);

        if (parsed.status === 'VALID' && dateTokenConf >= 65) {
          const entry = {
            iso: parsed.iso,
            line,
            clause,
            token: parsed.token,
            confidence: Math.round(Math.min(line.confidence, dateTokenConf) * 10) / 10,
          };
          if (dateKind === 'USE_BY') useByMatches.push(entry);
          else bestBeforeMatches.push(entry);

          findings.push({
            finding_type: dateKind,
            normalized_value: parsed.iso,
            status: 'SUPPORTED',
            source_filename: sourceFilename,
            exact_excerpt: clause,
            line_index: line.lineIndex,
            bbox: line.bbox,
            rule_id: dateKind === 'USE_BY' ? 'DATE_USE_BY_EXACT' : 'DATE_BEST_BEFORE_EXACT',
            confidence: entry.confidence,
            reason:
              dateKind === 'USE_BY'
                ? `Parsed safety use-by date (${parsed.iso}) from verbatim label clause.`
                : `Parsed quality best-before date (${parsed.iso}) — not a safety use-by date.`,
            resolution_guidance:
              dateKind === 'BEST_BEFORE'
                ? 'Confirm safety use-by date by hand before publishing.'
                : null,
          });
        } else {
          const lowConf = parsed.status === 'VALID' && dateTokenConf < 65;
          const reason = lowConf
            ? `Check by hand: OCR confidence on date token "${parsed.token}" was too low (${Math.round(dateTokenConf)}%).`
            : `Check by hand: ${parsed.reason}.`;
          const guidance =
            'Inspect the original food package or upload a clearer photo showing the full date clearly, then record the verified use-by date in Human Review.';
          findings.push({
            finding_type: 'UNCLEAR_OR_MISSING',
            normalized_value: null,
            status: 'CHECK_BY_HAND',
            source_filename: sourceFilename,
            exact_excerpt: clause,
            line_index: line.lineIndex,
            bbox: line.bbox,
            rule_id: lowConf ? 'DATE_LOW_OCR_CONFIDENCE' : 'DATE_OBSCURED_OR_UNPARSEABLE',
            confidence: Math.round(dateTokenConf * 10) / 10,
            reason,
            resolution_guidance: guidance,
          });
          addHoldItem('use_by_date', lowConf ? 'DATE_LOW_OCR_CONFIDENCE' : 'DATE_OBSCURED_OR_UNPARSEABLE', reason, guidance);
        }
      }

      // D. Explicit "Allergens: none" (DO NOT continue — evaluate remaining clauses independently!)
      const isExplicitNone = EXPLICIT_NONE_ALLERGENS_RE.test(cf);
      if (isExplicitNone) {
        clauseMatchedStructuredHeader = true;
        explicitNoneLine = { text: clause, lineIndex: line.lineIndex, bbox: line.bbox, confidence: line.confidence };
        seenAllergensLine = true;
        inIngredientsBlock = false;
        if (pendingAllergenHeader) pendingAllergenHeader = null;
      }

      // E. Explicit MAY_CONTAIN or CONTAINS / ALLERGENS or INGREDIENTS clauses
      const mayHeaderMatch = cf.match(MAY_CONTAIN_HEADER_RE);
      const explicitAllergenMatch = !mayHeaderMatch && !isExplicitNone ? cf.match(EXPLICIT_ALLERGEN_HEADER_RE) : null;
      const ingredientsMatch = !mayHeaderMatch && !explicitAllergenMatch ? cf.match(INGREDIENTS_HEADER_RE) : null;

      // Resolve pending blank "Allergens:" header if the very next non-header line provides the list
      let consumingPendingAllergenMode = null;
      if (pendingAllergenHeader) {
        if (!clauseMatchedStructuredHeader && !mayHeaderMatch && !explicitAllergenMatch && !ingredientsMatch) {
          consumingPendingAllergenMode = pendingAllergenHeader.mode;
          pendingAllergenHeader = null;
        } else {
          // A new header started before anything filled the blank Allergens: declaration -> incomplete hold!
          const p = pendingAllergenHeader;
          pendingAllergenHeader = null;
          const reason = `Check by hand: "${p.clause}" declaration is blank or incomplete.`;
          const guidance = 'Inspect the original food label and confirm all allergens (or explicitly verify none) in Human Review.';
          findings.push({
            finding_type: 'UNCLEAR_OR_MISSING',
            normalized_value: null,
            status: 'CHECK_BY_HAND',
            source_filename: sourceFilename,
            exact_excerpt: p.clause,
            line_index: p.line.lineIndex,
            bbox: p.line.bbox,
            rule_id: 'ALLERGEN_DECLARATION_INCOMPLETE',
            confidence: p.line.confidence,
            reason,
            resolution_guidance: guidance,
          });
          addHoldItem('allergens', 'ALLERGEN_DECLARATION_INCOMPLETE', reason, guidance);
        }
      }

      if (ingredientsMatch) {
        inIngredientsBlock = true;
        seenAllergensLine = true;
      }
      if (mayHeaderMatch || explicitAllergenMatch) {
        seenAllergensLine = true;
        inIngredientsBlock = false;
      }

      // Check blank/incomplete explicit allergen declaration header
      if (mayHeaderMatch || explicitAllergenMatch) {
        const afterVal = sliceAfterMatch(clause, mayHeaderMatch || explicitAllergenMatch);
        if (!afterVal) {
          pendingAllergenHeader = {
            mode: mayHeaderMatch ? 'MAY_CONTAIN' : 'CONTAINS',
            clause,
            line,
          };
          continue;
        }

        // Check for unrecognized/garbled tokens inside explicit allergen declarations (e.g., "sov", "sev")
        const unrecognized = findUnrecognizedAllergenTokens(afterVal);
        if (unrecognized.length > 0) {
          const reason = `Check by hand: Unrecognized or garbled allergen text (${unrecognized.map((t) => `"${t}"`).join(', ')}) in "${clause}".`;
          const guidance = 'Check the original package label and explicitly verify Contains and May-Contain allergens in Human Review.';
          findings.push({
            finding_type: 'UNCLEAR_OR_MISSING',
            normalized_value: null,
            status: 'CHECK_BY_HAND',
            source_filename: sourceFilename,
            exact_excerpt: clause,
            line_index: line.lineIndex,
            bbox: line.bbox,
            rule_id: 'ALLERGEN_UNRECOGNIZED_TOKEN',
            confidence: line.confidence,
            reason,
            resolution_guidance: guidance,
          });
          addHoldItem('allergens', 'ALLERGEN_UNRECOGNIZED_TOKEN', reason, guidance);
        }
      }

      const isImplicitIngredientLine =
        !clauseMatchedStructuredHeader &&
        (inIngredientsBlock ||
          Boolean(consumingPendingAllergenMode) ||
          ((seenAllergensLine || seenDateLine) && (clause.includes(',') || line.lineIndex >= 3)));

      if (mayHeaderMatch || explicitAllergenMatch || ingredientsMatch || isImplicitIngredientLine) {
        const mode = mayHeaderMatch
          ? 'MAY_CONTAIN'
          : consumingPendingAllergenMode || 'CONTAINS';

        // If this clause filled a previously blank explicit Allergens: header, also verify tokens
        if (consumingPendingAllergenMode) {
          const unrecognized = findUnrecognizedAllergenTokens(clause);
          if (unrecognized.length > 0) {
            const reason = `Check by hand: Unrecognized allergen text (${unrecognized.map((t) => `"${t}"`).join(', ')}) in "${clause}".`;
            const guidance = 'Verify the physical label and confirm Contains and May-Contain allergens in Human Review.';
            findings.push({
              finding_type: 'UNCLEAR_OR_MISSING',
              normalized_value: null,
              status: 'CHECK_BY_HAND',
              source_filename: sourceFilename,
              exact_excerpt: clause,
              line_index: line.lineIndex,
              bbox: line.bbox,
              rule_id: 'ALLERGEN_UNRECOGNIZED_TOKEN',
              confidence: line.confidence,
              reason,
              resolution_guidance: guidance,
            });
            addHoldItem('allergens', 'ALLERGEN_UNRECOGNIZED_TOKEN', reason, guidance);
          }
        }

        const textToScan =
          mayHeaderMatch || explicitAllergenMatch
            ? sliceAfterMatch(clause, mayHeaderMatch || explicitAllergenMatch)
            : ingredientsMatch
            ? sliceAfterMatch(clause, ingredientsMatch)
            : clause;

        const hits = matchAllergensInClause(textToScan);
        for (const hit of hits) {
          const targetSet = mode === 'MAY_CONTAIN' ? mayContainSet : containsSet;
          const alreadyOnLine = findings.some(
            (f) =>
              f.finding_type === mode &&
              f.normalized_value === hit.key &&
              f.line_index === line.lineIndex
          );
          if (!alreadyOnLine) {
            targetSet.add(hit.key);
            findings.push({
              finding_type: mode,
              normalized_value: hit.key,
              status: 'SUPPORTED',
              source_filename: sourceFilename,
              exact_excerpt: clause,
              line_index: line.lineIndex,
              bbox: line.bbox,
              rule_id: `${hit.ruleId}_${mode}`,
              confidence: line.confidence,
              reason:
                mode === 'MAY_CONTAIN'
                  ? `Matched "${hit.matchedTerm}" inside a may-contain/traces clause -> ${ALLERGEN_DISPLAY_NAMES[hit.key]}.`
                  : `Matched "${hit.matchedTerm}" in label text -> ${ALLERGEN_DISPLAY_NAMES[hit.key]}.`,
              resolution_guidance: null,
            });
          }
        }
      }
    }
  }

  // If file ended right after a blank "Allergens:" header -> incomplete declaration hold
  if (pendingAllergenHeader) {
    const p = pendingAllergenHeader;
    const reason = `Check by hand: "${p.clause}" declaration is blank or incomplete.`;
    const guidance = 'Inspect the original food label and confirm all allergens (or explicitly verify none) in Human Review.';
    findings.push({
      finding_type: 'UNCLEAR_OR_MISSING',
      normalized_value: null,
      status: 'CHECK_BY_HAND',
      source_filename: sourceFilename,
      exact_excerpt: p.clause,
      line_index: p.line.lineIndex,
      bbox: p.line.bbox,
      rule_id: 'ALLERGEN_DECLARATION_INCOMPLETE',
      confidence: p.line.confidence,
      reason,
      resolution_guidance: guidance,
    });
    addHoldItem('allergens', 'ALLERGEN_DECLARATION_INCOMPLETE', reason, guidance);
  }

  // Contradiction check: "Allergens: none" alongside any detected CONTAINS or MAY_CONTAIN allergen
  const containsAllergens = EU_ALLERGEN_KEYS.filter((k) => containsSet.has(k));
  const mayContainAllergens = EU_ALLERGEN_KEYS.filter((k) => mayContainSet.has(k));

  if (explicitNoneLine && (containsAllergens.length > 0 || mayContainAllergens.length > 0)) {
    const detectedList = [...new Set([...containsAllergens, ...mayContainAllergens])]
      .map((k) => ALLERGEN_DISPLAY_NAMES[k] || k)
      .join(', ');
    const reason = `Check by hand: Contradictory allergen statement — label states "${explicitNoneLine.text}" while also referencing ${detectedList}.`;
    const guidance = 'Verify the physical package and confirm the final Contains and May-Contain allergen lists in Human Review.';
    findings.push({
      finding_type: 'CONFLICT',
      normalized_value: null,
      status: 'CHECK_BY_HAND',
      source_filename: sourceFilename,
      exact_excerpt: explicitNoneLine.text,
      line_index: explicitNoneLine.lineIndex,
      bbox: explicitNoneLine.bbox,
      rule_id: 'ALLERGEN_NONE_CONTRADICTION',
      confidence: explicitNoneLine.confidence,
      reason,
      resolution_guidance: guidance,
    });
    addHoldItem('allergens', 'ALLERGEN_NONE_CONTRADICTION', reason, guidance);
  }

  // Resolve dates & domain consistency checks
  let useByDate = null;
  let bestBeforeDate = null;

  const uniqueUseBy = [...new Set(useByMatches.map((m) => m.iso))];
  if (uniqueUseBy.length === 1) {
    useByDate = uniqueUseBy[0];
  } else if (uniqueUseBy.length > 1) {
    useByDate = null;
    const reason = `Check by hand: Conflicting use-by dates detected (${uniqueUseBy.join(' vs ')}).`;
    const guidance = 'Compare all dates on the physical package and record the verified use-by date in Human Review.';
    for (const m of useByMatches) {
      findings.push({
        finding_type: 'CONFLICT',
        normalized_value: null,
        status: 'CHECK_BY_HAND',
        source_filename: sourceFilename,
        exact_excerpt: m.clause,
        line_index: m.line.lineIndex,
        bbox: m.line.bbox,
        rule_id: 'DATE_USE_BY_CONFLICT',
        confidence: m.confidence,
        reason,
        resolution_guidance: guidance,
      });
    }
    addHoldItem('use_by_date', 'DATE_USE_BY_CONFLICT', reason, guidance);
  }

  // Domain consistency check: use-by date cannot precede prepared/packed date on the same label
  if (useByDate && preparedAtRaw) {
    const parsedPrep = parseDateValue(preparedAtRaw);
    if (parsedPrep.status === 'VALID' && useByDate < parsedPrep.iso) {
      const m = useByMatches[0];
      useByDate = null;
      const reason = `Check by hand: Read use-by date (${m.iso}) is earlier than label prepared/packed date (${parsedPrep.iso}) — likely OCR misread or label error.`;
      const guidance = 'Inspect the physical label date digits closely and enter the verified use-by date in Human Review.';
      findings.push({
        finding_type: 'CONFLICT',
        normalized_value: null,
        status: 'CHECK_BY_HAND',
        source_filename: sourceFilename,
        exact_excerpt: m.clause,
        line_index: m.line.lineIndex,
        bbox: m.line.bbox,
        rule_id: 'DATE_USE_BY_BEFORE_PREPARED',
        confidence: m.confidence,
        reason,
        resolution_guidance: guidance,
      });
      addHoldItem('use_by_date', 'DATE_USE_BY_BEFORE_PREPARED', reason, guidance);
    }
  }

  const uniqueBestBefore = [...new Set(bestBeforeMatches.map((m) => m.iso))];
  if (uniqueBestBefore.length === 1) {
    bestBeforeDate = uniqueBestBefore[0];
  } else if (uniqueBestBefore.length > 1) {
    bestBeforeDate = null;
    const reason = `Check by hand: Conflicting best-before dates detected (${uniqueBestBefore.join(' vs ')}).`;
    const guidance = 'Inspect the original label and enter the verified safety use-by date by hand.';
    for (const m of bestBeforeMatches) {
      findings.push({
        finding_type: 'CONFLICT',
        normalized_value: null,
        status: 'CHECK_BY_HAND',
        source_filename: sourceFilename,
        exact_excerpt: m.clause,
        line_index: m.line.lineIndex,
        bbox: m.line.bbox,
        rule_id: 'DATE_BEST_BEFORE_CONFLICT',
        confidence: m.confidence,
        reason,
        resolution_guidance: guidance,
      });
    }
    addHoldItem('use_by_date', 'DATE_BEST_BEFORE_CONFLICT', reason, guidance);
  }

  const hasDateHold = holdItems.some((h) => h.field === 'use_by_date');
  if (!useByDate && bestBeforeDate && !hasDateHold) {
    const bb = bestBeforeMatches[0];
    const reason = `Check by hand: Label shows only a Best-before quality date (${bestBeforeDate}), not a safety Use-by date.`;
    const guidance = 'Confirm whether the food is safe to distribute and verify its safety use-by date by hand in Human Review.';
    findings.push({
      finding_type: 'UNCLEAR_OR_MISSING',
      normalized_value: null,
      status: 'CHECK_BY_HAND',
      source_filename: sourceFilename,
      exact_excerpt: bb.clause,
      line_index: bb.line.lineIndex,
      bbox: bb.line.bbox,
      rule_id: 'DATE_BEST_BEFORE_ONLY_NO_USE_BY',
      confidence: bb.confidence,
      reason,
      resolution_guidance: guidance,
    });
    addHoldItem('use_by_date', 'DATE_BEST_BEFORE_ONLY_NO_USE_BY', reason, guidance);
  } else if (!useByDate && !hasDateHold) {
    const fallbackLine = lines[0] || { text: '(No readable text extracted)', lineIndex: 0, bbox: null, confidence: 0 };
    const reason = 'Check by hand: No readable use-by date was found on the label.';
    const guidance = 'Upload a clearer photo showing the use-by date, or verify the package by hand and enter the date in Human Review.';
    findings.push({
      finding_type: 'UNCLEAR_OR_MISSING',
      normalized_value: null,
      status: 'CHECK_BY_HAND',
      source_filename: sourceFilename,
      exact_excerpt: fallbackLine.text,
      line_index: fallbackLine.lineIndex,
      bbox: fallbackLine.bbox,
      rule_id: 'DATE_USE_BY_MISSING',
      confidence: fallbackLine.confidence,
      reason,
      resolution_guidance: guidance,
    });
    addHoldItem('use_by_date', 'DATE_USE_BY_MISSING', reason, guidance);
  }

  // Overall very low OCR confidence guard (< 45%)
  const avgConf = typeof ocrResult.avgConfidence === 'number' ? ocrResult.avgConfidence : 0;
  if (lines.length === 0 || avgConf < 45) {
    const firstLine = lines[0] || { text: '(Unreadable label image)', lineIndex: 0, bbox: null, confidence: avgConf };
    const reason = `Check by hand: Overall OCR confidence is low (${Math.round(avgConf)}%). Do not rely on automated extraction alone.`;
    const guidance = 'Take a sharper, well-lit photo of the label or verify every allergen and date manually in Human Review.';
    findings.push({
      finding_type: 'UNCLEAR_OR_MISSING',
      normalized_value: null,
      status: 'CHECK_BY_HAND',
      source_filename: sourceFilename,
      exact_excerpt: firstLine.text,
      line_index: firstLine.lineIndex,
      bbox: firstLine.bbox,
      rule_id: 'OCR_LOW_OVERALL_CONFIDENCE',
      confidence: Math.round(avgConf * 10) / 10,
      reason,
      resolution_guidance: guidance,
    });
    addHoldItem('allergens', 'OCR_LOW_OVERALL_CONFIDENCE', reason, guidance);
  }

  const needsHumanReview = holdItems.length > 0;

  let allergenNotice = null;
  if (containsAllergens.length === 0 && mayContainAllergens.length === 0) {
    allergenNotice = explicitNoneLine
      ? `Label states: "${explicitNoneLine.text}". ${NON_SAFETY_NOTICE}`
      : NON_SAFETY_NOTICE;
  }

  return {
    labelItemName,
    useByDate,
    bestBeforeDate,
    preparedAtRaw,
    preparedAtIso,
    storageNotes,
    containsAllergens,
    mayContainAllergens,
    explicitNoneExcerpt: explicitNoneLine ? explicitNoneLine.text : null,
    allergenNotice,
    needsHumanReview,
    holdItems,
    holdReasons: holdItems.map((h) => h.reason),
    findings,
  };
}

module.exports = {
  NON_SAFETY_NOTICE,
  EU_ALLERGEN_KEYS,
  ALLERGEN_DISPLAY_NAMES,
  foldText,
  normalizeAllergenKey,
  parseDateValue,
  parsePreparedTimestamp,
  analyzeOcrLines,
};
