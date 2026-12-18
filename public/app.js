/**
 * FoodRescue — Calm, Evidence-Backed Mobile-First UI (Zero-dependency ES6).
 * Preserves all P0 safety, surgical draft preservation, optimistic concurrency,
 * on-demand bounding-box / human-override evidence inspection, and SSE live sync.
 */

const state = {
  data: null,
  activeTab: 'board',
  selectedCollectorId: null,
  selectedArea: 'ALL',
  selectedCategory: 'ALL',
  searchQuery: '',
  cutoffTime: '',
  portionsGoal: '',
  filtersOpen: false,

  // Two-step donor flow
  donorStep: 1,
  pendingUpload: null,
  pendingFoodPhoto: null,
  uploadSeq: 0,
  uploadInFlight: false,
  uploadError: null,
  lastCreatedListing: null,

  // Surgical review drafts & optimistic conflicts
  reviewDrafts: new Map(),
  staleConflicts: new Map(),

  // Modals / sheets
  reserveModalListingId: null,
  reserveModalQty: 1,
  lastTriggerEl: null,

  // Developer OCR Mode (persisted in localStorage)
  devMode: (() => {
    try { return localStorage.getItem('foodrescue_dev_ocr') === '1'; } catch { return false; }
  })(),
  devOcr: {
    open: false,
    loading: false,
    listings: [],
    selectedId: null,
    query: '',
    filter: 'ALL',
    activeLineIdx: -1,
    boxMode: 'lines', // 'lines' | 'findings'
  },

  lastSseId: 0,
  sseConnected: false,
  inspector: {
    open: false,
    listingId: null,
    title: '',
    upload: null,
    findings: [],
    reviews: [],
    activeKind: 'finding',
    activeIndex: 0,
    humanField: null,
    showAllBoxes: false,
  },
};

const ALLERGEN_LABELS = {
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

const CATEGORY_LABELS = {
  ALL: 'All',
  'baked goods': 'Baked goods',
  'cooked meal': 'Cooked meal',
  'ready-to-eat': 'Ready-to-eat',
  'fresh produce': 'Fresh produce',
  packaged: 'Packaged',
};

// Unified thin-stroke SVG icon helpers (1.75px stroke, zero emojis)
const ICONS = {
  clock: `<svg class="ico ico-sm" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>`,
  pin: `<svg class="ico ico-sm" viewBox="0 0 24 24"><path d="M12 21s-6-5.3-6-10a6 6 0 1 1 12 0c0 4.7-6 10-6 10Z"/><circle cx="12" cy="11" r="2.2"/></svg>`,
  shield: `<svg class="ico ico-sm" viewBox="0 0 24 24"><path d="M12 3 4 7v6c0 5 3.5 7.5 8 8 4.5-.5 8-3 8-8V7l-8-4Z"/></svg>`,
  alert: `<svg class="ico ico-sm" viewBox="0 0 24 24"><path d="M10.3 3.9 2.6 17.5A2 2 0 0 0 4.3 20.5h15.4a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4m0 4h.01"/></svg>`,
  check: `<svg class="ico ico-sm" viewBox="0 0 24 24"><path d="m5 12 5 5L20 7"/></svg>`,
  snow: `<svg class="ico ico-sm" viewBox="0 0 24 24"><path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9"/></svg>`,
  all: `<svg class="ico ico-sm" viewBox="0 0 24 24"><rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/></svg>`,
  bakery: `<svg class="ico ico-sm" viewBox="0 0 24 24"><path d="M4 15c0-4.4 3.6-8 8-8s8 3.6 8 8v2H4v-2Z"/><path d="M9 10.5 11 13m3-2.5 2 2.5"/></svg>`,
  meal: `<svg class="ico ico-sm" viewBox="0 0 24 24"><path d="M4 12h16a8 8 0 0 1-16 0Z"/><path d="M9 7c0-1 .8-1.5.8-2.5M14 7c0-1 .8-1.5.8-2.5"/></svg>`,
  salad: `<svg class="ico ico-sm" viewBox="0 0 24 24"><path d="M4 13h16a8 8 0 0 1-16 0Z"/><path d="M8 13c0-3 2-5 4-5s4 2 4 5"/></svg>`,
  produce: `<svg class="ico ico-sm" viewBox="0 0 24 24"><path d="M12 20c5 0 7-4 7-8.5C19 7.5 16 6 12 7c-4-1-7 .5-7 4.5C5 16 7 20 12 20Z"/><path d="M12 7c.5-2.2 2-3.5 4-3.5"/></svg>`,
  box: `<svg class="ico ico-sm" viewBox="0 0 24 24"><path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Z"/><path d="M12 12v9m8-13.5-8 4.5-8-4.5"/></svg>`,
};

// Calm inline illustration for empty states & live publish confirmations (pine + sage + apricot)
const CALM_BOWL_SVG = `
<svg width="78" height="66" viewBox="0 0 78 66" fill="none" aria-hidden="true">
  <circle cx="39" cy="34" r="28" fill="#E6EFDE"/>
  <path d="M18 36h42a21 21 0 0 1-42 0Z" fill="#FFBB64" stroke="#103F35" stroke-width="2"/>
  <path d="M25 36c1-6 6-10 14-10s13 4 14 10" fill="#14634E" stroke="#103F35" stroke-width="2"/>
  <circle cx="33" cy="43" r="1.6" fill="#103F35"/>
  <circle cx="45" cy="43" r="1.6" fill="#103F35"/>
  <path d="M36 47c1.5 1.6 4.5 1.6 6 0" stroke="#103F35" stroke-width="1.8" stroke-linecap="round"/>
  <path d="M58 18l3-3m3 8h4m-13-9v-4" stroke="#14634E" stroke-width="1.8" stroke-linecap="round"/>
</svg>`;

const FALLBACK_FOOD_SVG_URI =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500" viewBox="0 0 800 500"><rect width="800" height="500" fill="#E6EFDE"/><circle cx="400" cy="250" r="96" fill="#FAF8EF" stroke="#14634E" stroke-width="6"/><path d="M345 258h110a55 55 0 0 1-110 0Z" fill="#FFBB64" stroke="#103F35" stroke-width="5"/></svg>'
  );

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function allergenName(key) {
  return ALLERGEN_LABELS[key] || key;
}

function categoryIcon(cat) {
  if (cat === 'baked goods') return ICONS.bakery;
  if (cat === 'cooked meal') return ICONS.meal;
  if (cat === 'ready-to-eat') return ICONS.salad;
  if (cat === 'fresh produce') return ICONS.produce;
  if (cat === 'packaged') return ICONS.box;
  return ICONS.all;
}

function getListingPhoto(l) {
  if (l.food_photo_url) {
    return { url: l.food_photo_url, kind: 'Donor photo', isLabel: false };
  }
  if (l.latest_upload?.image_url) {
    return {
      url: l.latest_upload.image_url,
      kind: `Label · ${l.latest_upload.original_filename}`,
      isLabel: true,
    };
  }
  return {
    url: null,
    kind: 'No label photo',
    isLabel: false,
  };
}

function renderDevOcrStrip(l) {
  if (!state.devMode) return '';
  const u = l.latest_upload;
  const conf = u ? `${u.ocr_avg_confidence}%` : 'no-ocr';
  const file = u ? u.original_filename : 'no-label';
  const engine = u ? String(u.ocr_engine || '').replace(' (offline ONNX)', '') : 'manual';
  const holds = l.hold_items?.length ? ` · ${l.hold_items.length} hold` : '';
  return `
    <div class="dev-ocr-strip tabular">
      <div class="dev-ocr-meta">
        <span>${esc(file)}</span>
        <span>·</span>
        <span>${esc(engine)}</span>
        <span>·</span>
        <span>${esc(conf)}</span>
        <span>·</span>
        <span>${esc(l.window_state || l.status)}</span>
        <span>v${esc(l.version)}${esc(holds)}</span>
      </div>
      <button type="button" class="dev-ocr-btn" data-open-dev-ocr="${l.id}">OCR Data</button>
    </div>
  `;
}

function syncDevModeUi() {
  const chk = document.getElementById('toggle-dev-mode');
  if (chk) chk.checked = state.devMode;
  const pill = document.getElementById('btn-topbar-dev-ocr');
  if (pill) pill.classList.toggle('hidden', !state.devMode);
}

function compareHHMM(a, b) {
  if (!a || !b) return 0;
  const [ah, am] = a.split(':').map(Number);
  const [bh, bm] = b.split(':').map(Number);
  return ah * 60 + am - (bh * 60 + bm);
}

function formatUnitTotals(byUnit) {
  const entries = Object.entries(byUnit).filter(([, qty]) => qty > 0);
  if (entries.length === 0) return '0 portions';
  return entries.map(([unit, qty]) => `${qty} ${unit}`).join(', ');
}

function toast(msg, kind = 'info') {
  const wrap = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = `toast ${kind === 'error' ? 'toast-error' : kind === 'success' ? 'toast-success' : ''}`;
  el.textContent = msg;
  wrap.appendChild(el);
  setTimeout(() => el.remove(), 4500);
}

async function apiJson(url, opts = {}) {
  const res = await fetch(url, opts);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(body.message || body.error || `HTTP ${res.status}`);
    err.status = res.status;
    err.body = body;
    throw err;
  }
  return body;
}

/* ==================== STATE & RESILIENT SSE SYNC ==================== */

let refreshInFlight = false;
async function refreshState() {
  if (refreshInFlight) return;
  refreshInFlight = true;
  try {
    const data = await apiJson('/api/state');
    const firstLoad = !state.data;
    const prevClock = state.data?.now?.iso;
    state.data = data;

    if (firstLoad) {
      const shelter = data.collectors.find((c) => c.type === 'shelter') || data.collectors[0];
      state.selectedCollectorId = shelter ? String(shelter.id) : '';
      state.selectedArea = 'ALL';
      if (shelter?.external_code === 'K-01') {
        state.cutoffTime = '21:00';
        state.portionsGoal = '30';
      }
      document.getElementById('input-cutoff').value = state.cutoffTime;
      document.getElementById('input-portions-goal').value = state.portionsGoal;
      syncDonorFormDefaults(true);
    } else if (prevClock !== data.now.iso) {
      updateDonorWindowDefaults(true);
    }

    renderAll();
  } catch (err) {
    console.error('[ui] refreshState error:', err);
  } finally {
    refreshInFlight = false;
  }
}

function connectSSE() {
  const dot = document.getElementById('sse-dot');
  let es;
  try {
    es = new EventSource('/api/events');
  } catch {
    return;
  }

  es.addEventListener('connected', (ev) => {
    state.sseConnected = true;
    dot.className = 'sse-dot live';
    try {
      const d = JSON.parse(ev.data);
      if (state.lastSseId && d.seq > state.lastSseId) refreshState();
      state.lastSseId = d.seq || state.lastSseId;
    } catch {}
  });

  for (const evName of [
    'listing:created',
    'listing:updated',
    'reservation:created',
    'pickup:confirmed',
    'metrics:updated',
    'clock:updated',
    'system:reset',
  ]) {
    es.addEventListener(evName, (ev) => {
      const id = Number(ev.lastEventId || 0);
      if (id > state.lastSseId) state.lastSseId = id;
      refreshState();
    });
  }

  es.onerror = () => {
    state.sseConnected = false;
    dot.className = 'sse-dot warn';
  };
}

/* ==================== RENDER ORCHESTRATION ==================== */

function renderAll() {
  if (!state.data) return;
  renderHeaderAndClock();
  renderExploreTab();
  renderDonorTab();
  renderReviewTabSurgical();
  renderSponsorTab();
  updateBadges();
  if (!document.getElementById('pickups-modal').classList.contains('hidden')) {
    renderPickupsModal();
  }
}

function renderHeaderAndClock() {
  const { now } = state.data;
  document.getElementById('clock-display').textContent = `${now.time} · ${state.sseConnected ? 'Live' : 'Sync'}`;
  document.getElementById('demo-clock-status').textContent = `${now.date} ${now.time} (${now.isSimulated ? 'Simulated' : 'Live Sarajevo'})`;
  const clockInput = document.getElementById('input-demo-clock');
  if (document.activeElement !== clockInput) clockInput.value = now.iso;

  const banner = document.getElementById('demo-clock-banner');
  if (now.isSimulated) {
    banner.classList.remove('hidden');
    document.getElementById('banner-clock-text').textContent = `Demo clock: ${now.date} ${now.time}`;
  } else {
    banner.classList.add('hidden');
  }
}

function getActiveCollector() {
  return state.data?.collectors.find((c) => String(c.id) === String(state.selectedCollectorId)) || null;
}

function updateBadges() {
  const { listings, reservations, sponsorMetrics } = state.data;
  const openCount = listings.filter((l) => l.window_state === 'OPEN_NOW').length;
  const pendingRes = reservations.filter((r) => r.status === 'RESERVED').length;
  const reviewCount = listings.filter((l) => l.status === 'HOLD_CHECK_BY_HAND').length;

  const map = { board: openCount, donor: pendingRes, review: reviewCount, sponsor: sponsorMetrics.totalHandovers };
  for (const [k, v] of Object.entries(map)) {
    document.querySelectorAll(`[data-badge="${k}"]`).forEach((el) => {
      el.textContent = String(v);
      if (el.classList.contains('mobile-nav-badge')) {
        el.classList.toggle('hidden', v === 0);
      }
    });
  }

  const col = getActiveCollector();
  const myCount = reservations.filter((r) => col && Number(r.collector_id) === Number(col.id)).length;
  document.getElementById('badge-my-pickups').textContent = String(myCount);
}

/* ==================== TAB 1: EXPLORE ==================== */

function renderExploreTab() {
  const { collectors, listings, reservations } = state.data;
  const collector = getActiveCollector();
  const avoidsSet = new Set(collector?.avoids || []);

  // Populate filter selects without disturbing focus
  const selCol = document.getElementById('select-collector');
  if (document.activeElement !== selCol) {
    selCol.innerHTML = collectors
      .map((c) => {
        const avoidsTxt = c.avoids.length ? `avoids: ${c.avoids.map(allergenName).join(', ')}` : 'no restrictions';
        const code = c.external_code ? `${c.external_code} · ` : '';
        return `<option value="${c.id}">${esc(code + c.name)} (${esc(avoidsTxt)})</option>`;
      })
      .join('');
    if (state.selectedCollectorId) selCol.value = state.selectedCollectorId;
  }

  const areas = [...new Set(listings.map((l) => l.neighbourhood).filter(Boolean))].sort();
  const selArea = document.getElementById('select-area');
  if (document.activeElement !== selArea) {
    selArea.innerHTML =
      `<option value="ALL">All areas (${areas.length})</option>` +
      areas.map((a) => `<option value="${esc(a)}">${esc(a)}</option>`).join('');
    selArea.value = areas.includes(state.selectedArea) ? state.selectedArea : 'ALL';
  }

  // Dynamic category pills built strictly from actual listing food_type values
  const categories = ['ALL', ...new Set(listings.map((l) => l.food_type).filter(Boolean))];
  document.getElementById('category-pills').innerHTML = categories
    .map(
      (cat) => `
      <button type="button" class="cat-pill ${state.selectedCategory === cat ? 'active' : ''}" data-category="${esc(cat)}">
        ${categoryIcon(cat)}
        <span>${esc(CATEGORY_LABELS[cat] || cat)}</span>
      </button>
    `
    )
    .join('');

  // Always-visible slim restrictions strip
  const bar = document.getElementById('collector-safety-bar');
  if (collector) {
    const avoidsHtml = collector.avoids.length
      ? collector.avoids.map((a) => `<span class="chip chip-contains" style="min-height:26px;padding:2px 8px;cursor:default;">${ICONS.shield}<span>${esc(allergenName(a))}</span></span>`).join('')
      : '<span style="color:var(--muted);">No allergen restrictions</span>';
    bar.innerHTML = `
      <div class="restrictions-left">
        <strong>${esc(collector.name)}</strong>
        <span style="color:var(--muted);">· ${esc(state.selectedArea === 'ALL' ? 'All areas' : state.selectedArea)}</span>
        <span style="color:var(--muted);">· Avoids:</span>
        ${avoidsHtml}
      </div>
      <button type="button" class="strip-link" id="btn-inline-switch-collector" style="color:var(--green);">Switch profile</button>
    `;
  }

  // Partition listings strictly by server window_state + filters
  const q = state.searchQuery.trim().toLowerCase();
  const openNow = [];
  const upcoming = [];
  const allergenBlocked = [];
  const other = [];

  for (const l of listings) {
    if (state.selectedArea !== 'ALL' && l.neighbourhood !== state.selectedArea) continue;
    if (state.selectedCategory !== 'ALL' && l.food_type !== state.selectedCategory) continue;
    if (q) {
      const hay = `${l.item_name} ${l.label_item_name || ''} ${l.donor_name} ${l.neighbourhood} ${l.food_type}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }

    const allAllergens = [...new Set([...(l.contains_allergens || []), ...(l.may_contain_allergens || [])])];
    const blockedBy = allAllergens.filter((a) => avoidsSet.has(a));

    if (l.window_state === 'OPEN_NOW' || l.window_state === 'UPCOMING') {
      if (blockedBy.length > 0) {
        allergenBlocked.push({ listing: l, blockedBy });
        continue;
      }
      if (state.cutoffTime && l.pickup_from && compareHHMM(l.pickup_from, state.cutoffTime) > 0) {
        other.push({ listing: l, note: `Opens at ${l.pickup_from} (after ${state.cutoffTime} cutoff)` });
        continue;
      }
      if (l.window_state === 'OPEN_NOW') openNow.push(l);
      else upcoming.push(l);
    } else {
      other.push({ listing: l, note: null });
    }
  }

  const deadlineSort = (a, b) =>
    compareHHMM(a.effective_pickup_until || a.pickup_until || '23:59', b.effective_pickup_until || b.pickup_until || '23:59') ||
    compareHHMM(a.pickup_from || '23:59', b.pickup_from || '23:59') ||
    a.id - b.id;
  openNow.sort(deadlineSort);
  upcoming.sort(deadlineSort);

  // Honest unit-grouped supply totals
  const openByUnit = {};
  const upcomingByUnit = {};
  for (const l of openNow) openByUnit[l.unit || 'portions'] = (openByUnit[l.unit || 'portions'] || 0) + (l.available_quantity || 0);
  for (const l of upcoming) upcomingByUnit[l.unit || 'portions'] = (upcomingByUnit[l.unit || 'portions'] || 0) + (l.available_quantity || 0);
  const openLocs = new Set(openNow.map((l) => l.location_id)).size;

  const myRes = reservations.filter((r) => collector && Number(r.collector_id) === Number(collector.id));
  const myReserved = myRes.filter((r) => r.status === 'RESERVED').reduce((s, r) => s + r.quantity_reserved, 0);
  const myCollected = myRes.filter((r) => r.status === 'COLLECTED').reduce((s, r) => s + r.quantity_reserved, 0);

  // Render Desktop Deep Pine Feature Hero (uses earliest-deadline open listing without repeating it below on desktop)
  const featured = openNow[0] || upcoming[0] || null;
  const isDesktop = window.innerWidth >= 768;
  renderFeatureHero({ featured, openNow, upcoming, openByUnit, upcomingByUnit, openLocs, collector });

  // Shelter pickup plan strip
  const vanBar = document.getElementById('van-run-summary');
  if (collector?.type === 'shelter' || state.cutoffTime || state.portionsGoal) {
    const cutoffTxt = state.cutoffTime ? ` before ${state.cutoffTime}` : '';
    const upTxt = upcoming.length ? ` · ${formatUnitTotals(upcomingByUnit)} opening later` : '';
    const myTxt = myReserved || myCollected ? ` · Your tickets: ${myReserved} reserved, ${myCollected} collected` : '';
    vanBar.classList.remove('hidden');
    vanBar.innerHTML = `
      <div class="tabular">
        <strong>Pickup plan:</strong>
        ${openNow.length ? `${esc(formatUnitTotals(openByUnit))} open now across ${openLocs} location(s)${esc(cutoffTxt)}` : `0 open now${esc(cutoffTxt)}`}${esc(upTxt)}${esc(myTxt)}
      </div>
      <span class="plan-note" style="font-size:0.78rem;color:var(--muted);">Check travel time between stops</span>
    `;
  } else {
    vanBar.classList.add('hidden');
  }

  // Grid cards: on desktop, exclude featured open listing so it is NOT duplicated! On mobile, show ALL open cards!
  const gridOpen = isDesktop && openNow.length > 0 && featured?.id === openNow[0].id ? openNow.slice(1) : openNow;
  const grid = document.getElementById('claimable-grid');

  if (openNow.length === 0) {
    grid.innerHTML = `
      <div class="empty-state" style="grid-column:1/-1;">
        ${CALM_BOWL_SVG}
        <h3>No offers open right now</h3>
        <p>Nothing matches your current filters and pickup window. Check upcoming offers tonight or clear filters to see more.</p>
        <button type="button" class="btn btn-sm btn-secondary" id="btn-clear-explore-filters">Clear filters</button>
      </div>
    `;
  } else if (gridOpen.length === 0) {
    grid.innerHTML = `
      <div class="empty-state" style="grid-column:1/-1;">
        <p>The only open offer right now is featured above. Check <strong>Opening later tonight</strong> below for upcoming windows.</p>
      </div>
    `;
  } else {
    grid.innerHTML = gridOpen.map((l) => renderOfferCard(l, { mode: 'open' })).join('');
  }

  document.getElementById('upcoming-count').textContent = String(upcoming.length);
  document.getElementById('upcoming-grid').innerHTML =
    upcoming.length === 0
      ? '<div style="font-size:0.84rem;color:var(--muted);">No upcoming offers tonight.</div>'
      : upcoming.map((l) => renderOfferCard(l, { mode: 'upcoming' })).join('');

  document.getElementById('blocked-count').textContent = String(allergenBlocked.length);
  document.getElementById('blocked-grid').innerHTML =
    allergenBlocked.length === 0
      ? '<div style="font-size:0.84rem;color:var(--muted);">No active offers were blocked for your allergens.</div>'
      : allergenBlocked.map(({ listing, blockedBy }) => renderOfferCard(listing, { mode: 'blocked', blockedBy })).join('');

  document.getElementById('other-count').textContent = String(other.length);
  document.getElementById('other-grid').innerHTML =
    other.length === 0
      ? '<div style="font-size:0.84rem;color:var(--muted);">None.</div>'
      : other.map(({ listing, note }) => renderOfferCard(listing, { mode: 'other', note })).join('');
}

function renderFeatureHero({ featured, openNow, upcoming, openByUnit, upcomingByUnit, openLocs, collector }) {
  const hero = document.getElementById('feature-hero');
  const avoidsLabel = collector?.avoids?.length
    ? `Avoiding: ${collector.avoids.map(allergenName).join(', ')}`
    : 'No allergen exclusions';
  const areaLabel = state.selectedArea === 'ALL' ? 'All areas' : state.selectedArea;

  if (!featured) {
    hero.innerHTML = `
      <div>
        <div class="hero-eyebrow">${ICONS.shield}<span>${esc(areaLabel)} · ${esc(avoidsLabel)}</span></div>
        <h1 class="hero-title">Checking tonight's kitchens.</h1>
        <p class="hero-sub">No offers are currently open for these filters. Broaden your area or check the Review queue for items waiting on human verification.</p>
        <button type="button" class="btn-apricot" id="btn-hero-clear">Reset filters</button>
      </div>
      <div class="empty-state" style="background:rgba(255,255,255,0.08);border-color:rgba(255,255,255,0.16);color:#fff;">
        ${CALM_BOWL_SVG}
        <h3 style="color:#fff;">All quiet for now</h3>
        <p style="color:rgba(250,248,239,0.82);">New donor posts appear here live without refreshing.</p>
      </div>
    `;
    return;
  }

  const isOpen = featured.window_state === 'OPEN_NOW';
  const photo = getListingPhoto(featured);
  const effUntil = featured.effective_pickup_until || featured.pickup_until;
  const twoHourHeroChip = renderTwoHourChip(featured);
  const availSentence =
    openNow.length > 0
      ? `${formatUnitTotals(openByUnit)} open now across ${openLocs} location(s)${upcoming.length ? `; ${formatUnitTotals(upcomingByUnit)} opening later tonight.` : '.'}`
      : `Next pickup opens at ${featured.pickup_from} (${formatUnitTotals(upcomingByUnit)} available tonight).`;

  hero.innerHTML = `
    <div>
      <div class="hero-eyebrow">${ICONS.shield}<span>${esc(areaLabel)} · ${esc(avoidsLabel)}</span></div>
      <h1 class="hero-title">${isOpen ? 'Ready for pickup.' : `Opening at ${esc(featured.pickup_from)}.`}</h1>
      <p class="hero-sub tabular">${esc(availSentence)}</p>
      <button type="button" class="btn-apricot" data-open-reserve="${featured.id}">
        <span>${isOpen ? 'Inspect & reserve featured' : 'Inspect upcoming offer'}</span>
        <svg class="ico ico-sm" viewBox="0 0 24 24"><path d="M5 12h14m-6-6 6 6-6 6"/></svg>
      </button>
    </div>

    <article class="hero-offer-card">
      <div class="hero-offer-media ${photo.isLabel ? 'media-is-label' : ''}" data-inspect-listing="${featured.id}" data-inspect-field="summary" title="Click to inspect full label evidence">
        ${
          photo.url
            ? `<img src="${esc(photo.url)}" alt="${esc(featured.item_name)} (${esc(photo.kind)})" width="800" height="500" onerror="this.src='${FALLBACK_FOOD_SVG_URI}'" />`
            : `<div class="media-placeholder">${CALM_BOWL_SVG}<span>No label photo yet</span></div>`
        }
        <span class="photo-badge-top-left ${featured.is_use_today || featured.two_hour_clamped ? 'badge-today' : ''}">
          ${featured.two_hour_clamped ? `2h rule · by ${esc(effUntil)}` : featured.is_use_today ? 'Use today' : `Closes ${esc(effUntil)}`}
        </span>
        <span class="photo-badge-bottom-right">${esc(photo.kind)}</span>
      </div>
      <div class="hero-offer-body">
        <div>
          <h3>${esc(featured.item_name)}</h3>
          <div class="offer-donor">${ICONS.pin}<span>${esc(featured.donor_name)} · ${esc(featured.neighbourhood)}</span></div>
        </div>
        <div class="pickup-ticket tabular">
          <div class="ticket-row">
            <span style="display:inline-flex;align-items:center;gap:5px;font-weight:700;color:var(--pine);">${ICONS.clock}${esc(featured.pickup_from)}–${esc(effUntil)}${featured.two_hour_clamped ? ' (2h cap)' : ''}</span>
            <strong>${featured.available_quantity} ${esc(featured.unit)}</strong>
          </div>
          <div class="ticket-perforation"></div>
          <div class="chips-row">
            ${twoHourHeroChip}
            <button type="button" class="chip ${featured.is_use_today ? 'chip-today' : 'chip-date'}" data-inspect-listing="${featured.id}" data-inspect-field="use_by_date">
              ${ICONS.check}<span>Use by ${esc(featured.use_by_date)}</span>
            </button>
            ${(featured.contains_allergens || []).slice(0, 2).map((a) => `<button type="button" class="chip chip-contains" data-inspect-listing="${featured.id}" data-inspect-field="contains:${esc(a)}">${esc(allergenName(a))}</button>`).join('')}
          </div>
        </div>
        ${renderDevOcrStrip(featured)}
      </div>
    </article>
  `;
}

function renderTwoHourChip(l) {
  if (!l.two_hour_applies) return '';
  const prepTime = l.prepared_at_iso ? l.prepared_at_iso.slice(11, 16) : null;
  const cutoffTime = l.handover_cutoff_iso ? l.handover_cutoff_iso.slice(11, 16) : null;
  if (l.two_hour_status === 'EXPIRED_2H') {
    return `<button type="button" class="chip chip-expired" data-inspect-listing="${l.id}" data-inspect-field="prepared_at">${ICONS.alert}<span>&gt;2h since prep (${esc(prepTime || '?')} → ${esc(cutoffTime || '?')})</span></button>`;
  }
  if (l.two_hour_status === 'WINDOW_AFTER_2H_CUTOFF') {
    return `<button type="button" class="chip chip-expired" data-inspect-listing="${l.id}" data-inspect-field="prepared_at">${ICONS.alert}<span>2h cutoff ${esc(cutoffTime)} before window ${esc(l.pickup_from)}</span></button>`;
  }
  if (l.two_hour_status === 'MISSING_PREPARED') {
    return `<button type="button" class="chip chip-hold" data-inspect-listing="${l.id}" data-inspect-field="prepared_at">${ICONS.alert}<span>Prepared time: check by hand</span></button>`;
  }
  const minsTxt = typeof l.minutes_remaining_2h === 'number' ? ` · ${l.minutes_remaining_2h}m left` : '';
  return `<button type="button" class="chip chip-today" data-inspect-listing="${l.id}" data-inspect-field="prepared_at">${ICONS.clock}<span>Prep ${esc(prepTime)} · 2h limit ${esc(cutoffTime)}${esc(minsTxt)}</span></button>`;
}

function renderOfferCard(l, { mode, blockedBy = [], note = null }) {
  const photo = getListingPhoto(l);
  const labelMismatch =
    l.label_item_name && l.label_item_name.toLowerCase() !== l.item_name.toLowerCase()
      ? `<div style="font-size:0.76rem;color:var(--muted);">Label reads: <strong>"${esc(l.label_item_name)}"</strong></div>`
      : '';

  const effUntil = l.effective_pickup_until || l.pickup_until;
  // Top-left urgency/status pill on photo
  let topPill = '';
  if (mode === 'blocked') {
    topPill = `<span class="photo-badge-top-left badge-danger">Blocked: avoids ${esc(blockedBy.map(allergenName).join(', '))}</span>`;
  } else if (l.two_hour_status === 'EXPIRED_2H') {
    topPill = `<span class="photo-badge-top-left badge-danger">Blocked: &gt;2h since prepared</span>`;
  } else if (l.two_hour_status === 'WINDOW_AFTER_2H_CUTOFF') {
    topPill = `<span class="photo-badge-top-left badge-danger">Blocked: 2h limit before window</span>`;
  } else if (l.window_state === 'EXPIRED' || l.status === 'EXPIRED') {
    topPill = `<span class="photo-badge-top-left badge-danger">Expired (${esc(l.use_by_date)})</span>`;
  } else if (l.window_state === 'HELD') {
    topPill = `<span class="photo-badge-top-left badge-warn">Check by hand</span>`;
  } else if (l.window_state === 'CLOSED_WINDOW') {
    topPill = `<span class="photo-badge-top-left">Window closed (${esc(effUntil || l.closes_at)})</span>`;
  } else if (mode === 'upcoming') {
    topPill = `<span class="photo-badge-top-left">${l.two_hour_clamped ? `Opens ${esc(l.pickup_from)} · 2h cap ${esc(effUntil)}` : `Opens ${esc(l.pickup_from)}`}</span>`;
  } else if (l.two_hour_clamped) {
    topPill = `<span class="photo-badge-top-left badge-today">2h rule · hand over by ${esc(effUntil)}</span>`;
  } else if (l.is_use_today) {
    topPill = `<span class="photo-badge-top-left badge-today">Use today · closes ${esc(effUntil)}</span>`;
  } else {
    topPill = `<span class="photo-badge-top-left">Closes ${esc(effUntil)}</span>`;
  }

  const twoHourChip = renderTwoHourChip(l);

  // Clickable date & storage chips
  let dateChip = '';
  if (l.is_two_hour_expired) {
    dateChip = l.use_by_date
      ? `<button type="button" class="chip chip-date" data-inspect-listing="${l.id}" data-inspect-field="use_by_date">${ICONS.check}<span>Use by ${esc(l.use_by_date)} (overridden by 2h rule)</span></button>`
      : '';
  } else if (l.window_state === 'EXPIRED' || l.status === 'EXPIRED') {
    dateChip = `<button type="button" class="chip chip-expired" data-inspect-listing="${l.id}" data-inspect-field="use_by_date">${ICONS.alert}<span>Expired ${esc(l.use_by_date || '')}</span></button>`;
  } else if (l.use_by_date) {
    dateChip = `<button type="button" class="chip ${l.is_use_today ? 'chip-today' : 'chip-date'}" data-inspect-listing="${l.id}" data-inspect-field="use_by_date">${ICONS.check}<span>${l.is_use_today ? 'Use today' : 'Use by ' + l.use_by_date}</span></button>`;
  } else {
    dateChip = `<button type="button" class="chip chip-hold" data-inspect-listing="${l.id}" data-inspect-field="use_by_date">${ICONS.alert}<span>Date check by hand</span></button>`;
  }

  const storageChips = (l.storage_notes || [])
    .map((sn) => `<button type="button" class="chip chip-storage" data-inspect-listing="${l.id}" data-inspect-field="storage_note">${ICONS.snow}<span>${esc(sn)}</span></button>`)
    .join('');

  const containsChips = (l.contains_allergens || [])
    .map((a) => `<button type="button" class="chip chip-contains" data-inspect-listing="${l.id}" data-inspect-field="contains:${esc(a)}">${ICONS.alert}<span>${esc(allergenName(a))}</span></button>`)
    .join('');

  const mayChips = (l.may_contain_allergens || [])
    .map((a) => `<button type="button" class="chip chip-may" data-inspect-listing="${l.id}" data-inspect-field="may_contain:${esc(a)}"><span>May contain: ${esc(allergenName(a))}</span></button>`)
    .join('');

  const noAllergenNote =
    l.contains_allergens.length === 0 && l.may_contain_allergens.length === 0 && l.allergen_notice
      ? `<div class="caution-note">${esc(l.allergen_notice)}</div>`
      : '';

  const windowTxt = effUntil
    ? `${l.pickup_from}–${effUntil}${l.two_hour_clamped ? ` (2h cap; posted ${l.pickup_until})` : ''}`
    : `${l.pickup_from}–missing`;
  const qtyTxt = l.available_quantity !== null ? `${l.available_quantity} ${l.unit} left` : `"${l.quantity_raw}"`;

  let actionBtn = '';
  if (mode === 'open') {
    actionBtn = `<button type="button" class="btn btn-sm btn-primary" data-open-reserve="${l.id}">Reserve</button>`;
  } else if (mode === 'upcoming') {
    actionBtn = `<button type="button" class="btn btn-sm btn-secondary" data-open-reserve="${l.id}">Details</button>`;
  } else {
    actionBtn = `<button type="button" class="btn btn-sm btn-secondary" data-inspect-listing="${l.id}" data-inspect-field="summary">Inspect label</button>`;
  }

  const cardCls = mode === 'blocked' ? 'offer-card is-blocked' : l.window_state === 'EXPIRED' ? 'offer-card is-expired' : 'offer-card';

  return `
    <article class="${cardCls}">
      <div class="offer-media ${photo.isLabel ? 'media-is-label' : ''}" data-inspect-listing="${l.id}" data-inspect-field="summary" title="Click to inspect full label evidence">
        ${
          photo.url
            ? `<img src="${esc(photo.url)}" alt="${esc(l.item_name)} (${esc(photo.kind)})" width="800" height="500" loading="lazy" onerror="this.src='${FALLBACK_FOOD_SVG_URI}'" />`
            : `<div class="media-placeholder">${CALM_BOWL_SVG}<span>No label photo yet</span></div>`
        }
        ${topPill}
        <span class="photo-badge-bottom-right">${esc(photo.kind)}</span>
      </div>
      <div class="offer-body">
        <div class="offer-title-row">
          <div>
            <h3 class="offer-title">${esc(l.item_name)}</h3>
            <div class="offer-donor">${ICONS.pin}<span>${esc(l.donor_name)} · ${esc(l.neighbourhood)}</span></div>
            ${labelMismatch}
          </div>
          ${l.external_code ? `<span class="nav-badge tabular">${esc(l.external_code)}</span>` : ''}
        </div>

        <div class="offer-meta-strip tabular">
          <span style="display:inline-flex;align-items:center;gap:5px;">${ICONS.clock}${esc(windowTxt)}</span>
          <span>${esc(note || `Closes ${l.closes_at}`)}</span>
        </div>

        <div class="chips-row">${twoHourChip}${dateChip}${storageChips}${containsChips}${mayChips}</div>
        ${noAllergenNote}
        ${renderDevOcrStrip(l)}

        <div class="offer-footer">
          <span class="stock-label tabular">${esc(qtyTxt)}</span>
          ${actionBtn}
        </div>
      </div>
    </article>
  `;
}

/* ==================== PRE-RESERVATION CONFIRMATION SHEET ==================== */

function openReserveModal(listingId, triggerEl = null) {
  const l = state.data?.listings.find((x) => x.id === listingId);
  if (!l) return;
  state.lastTriggerEl = triggerEl || document.activeElement;
  state.reserveModalListingId = listingId;
  state.reserveModalQty = 1;
  renderReserveModal(l);
  document.getElementById('reserve-modal').classList.remove('hidden');
}

function closeReserveModal() {
  state.reserveModalListingId = null;
  document.getElementById('reserve-modal').classList.add('hidden');
  state.lastTriggerEl?.focus?.();
}

function formatQtyUnit(n, unit) {
  const u = String(unit || 'portions').trim();
  if (Number(n) === 1) {
    if (u === 'boxes') return '1 box';
    if (u === 'loaves') return '1 loaf';
    if (u.endsWith('s') && u.length > 2) return `1 ${u.slice(0, -1)}`;
  }
  return `${n} ${u}`;
}

function renderReserveModal(l) {
  const collector = getActiveCollector();
  const isOpen = l.window_state === 'OPEN_NOW';
  const maxQ = Math.max(1, Math.min(20, l.available_quantity || 1));
  const opts = Array.from(
    { length: maxQ },
    (_, i) => `<option value="${i + 1}" ${i + 1 === state.reserveModalQty ? 'selected' : ''}>${esc(formatQtyUnit(i + 1, l.unit))}</option>`
  ).join('');

  const effUntil = l.effective_pickup_until || l.pickup_until;
  document.getElementById('reserve-modal-title').textContent = isOpen ? 'Confirm pickup reservation' : 'Offer details';
  document.getElementById('reserve-modal-body').innerHTML = `
    <div>
      <h3 style="margin:0 0 4px;font-size:1.2rem;">${esc(l.item_name)}</h3>
      <div class="offer-donor">${ICONS.pin}<span>${esc(l.address || `${l.donor_name}, ${l.neighbourhood}`)}</span></div>
    </div>

    <div class="pickup-ticket pickup-ticket-apricot tabular">
      <div class="ticket-row">
        <span style="display:inline-flex;align-items:center;gap:6px;font-weight:700;">${ICONS.clock}Pickup window</span>
        <strong>${esc(l.pickup_from)}–${esc(effUntil)}${l.two_hour_clamped ? ' (2h rule cap)' : ` (closes ${esc(l.closes_at)})`}</strong>
      </div>
      ${
        l.two_hour_applies && l.handover_cutoff_iso
          ? `<div class="ticket-row"><span>City Food Safety 2h limit</span><strong>Hand over by ${esc(l.handover_cutoff_iso)} (${esc(l.minutes_remaining_2h)}m left)</strong></div>`
          : ''
      }
      <div class="ticket-perforation"></div>
      <div class="ticket-row">
        <span>Collecting as</span>
        <strong>${esc(collector?.name || 'Walk-in Collector')}</strong>
      </div>
      <div class="ticket-row">
        <span>Remaining stock</span>
        <strong>${l.available_quantity} / ${l.total_quantity} ${esc(l.unit)}</strong>
      </div>
    </div>

    <div>
      <div style="font-size:0.8rem;font-weight:700;color:var(--muted);margin-bottom:6px;">Label proof (tap any chip to inspect highlighted photo)</div>
      <div class="chips-row">
        ${renderTwoHourChip(l)}
        <button type="button" class="chip ${l.is_use_today ? 'chip-today' : 'chip-date'}" data-inspect-listing="${l.id}" data-inspect-field="use_by_date">
          ${ICONS.check}<span>Use by ${esc(l.use_by_date || 'check by hand')}</span>
        </button>
        ${(l.storage_notes || []).map((sn) => `<button type="button" class="chip chip-storage" data-inspect-listing="${l.id}" data-inspect-field="storage_note">${ICONS.snow}<span>${esc(sn)}</span></button>`).join('')}
        ${(l.contains_allergens || []).map((a) => `<button type="button" class="chip chip-contains" data-inspect-listing="${l.id}" data-inspect-field="contains:${esc(a)}">${ICONS.alert}<span>Contains: ${esc(allergenName(a))}</span></button>`).join('')}
        ${(l.may_contain_allergens || []).map((a) => `<button type="button" class="chip chip-may" data-inspect-listing="${l.id}" data-inspect-field="may_contain:${esc(a)}"><span>May contain: ${esc(allergenName(a))}</span></button>`).join('')}
      </div>
      ${l.allergen_notice ? `<div class="caution-note" style="margin-top:8px;">${esc(l.allergen_notice)}</div>` : ''}
    </div>

    ${
      isOpen
        ? `
      <label class="field">
        <span>How many ${esc(l.unit)} do you need?</span>
        <select id="reserve-modal-qty">${opts}</select>
      </label>
      <div class="btn-row" style="justify-content:flex-end;">
        <button type="button" class="btn btn-secondary" id="btn-cancel-reserve">Cancel</button>
        <button type="button" class="btn btn-primary" id="btn-confirm-reserve-submit" data-listing-id="${l.id}">
          ${ICONS.check}<span>Confirm reservation</span>
        </button>
      </div>
    `
        : `<div class="inline-alert">This window opens at ${esc(l.pickup_from)}. Come back when the pickup window is open to claim.</div>`
    }
  `;
}

/* ==================== PERSISTENT MY PICKUPS TICKET DRAWER ==================== */

function openPickupsModal(triggerEl = null) {
  state.lastTriggerEl = triggerEl || document.activeElement;
  renderPickupsModal();
  document.getElementById('pickups-modal').classList.remove('hidden');
}

function closePickupsModal() {
  document.getElementById('pickups-modal').classList.add('hidden');
  state.lastTriggerEl?.focus?.();
}

function renderPickupsModal() {
  const col = getActiveCollector();
  const list = (state.data?.reservations || []).filter((r) => col && Number(r.collector_id) === Number(col.id));
  const body = document.getElementById('pickups-modal-body');

  if (list.length === 0) {
    body.innerHTML = `
      <div class="empty-state" style="border:none;padding:16px 8px;">
        ${CALM_BOWL_SVG}
        <h3>No pickup tickets yet</h3>
        <p>When you reserve surplus food as <strong>${esc(col?.name || 'Collector')}</strong>, your claim code ticket stays saved here even if you reload the page.</p>
      </div>
    `;
    return;
  }

  body.innerHTML = list
    .map(
      (r) => `
    <div class="pickup-ticket ${r.status === 'COLLECTED' ? '' : 'pickup-ticket-apricot'} tabular">
      <div class="ticket-row">
        <span class="ticket-code-pill">#${esc(r.claim_code)}</span>
        <span class="nav-badge ${r.status === 'COLLECTED' ? '' : 'nav-badge-warn'}">${esc(r.status)}</span>
      </div>
      <div style="font-weight:700;color:var(--pine);">${esc(r.item_name)} &times; ${r.quantity_reserved} ${esc(r.unit)}</div>
      <div class="ticket-perforation"></div>
      <div class="ticket-row" style="font-size:0.8rem;color:var(--muted);">
        <span>${esc(r.donor_name)} · ${esc(r.neighbourhood)}</span>
        <span>${esc(r.pickup_from)}–${esc(r.pickup_until || '?')}</span>
      </div>
      ${r.safety_flag ? `<div class="inline-alert inline-alert-danger" style="padding:6px 10px;font-size:0.78rem;">${esc(r.safety_flag)}</div>` : ''}
    </div>
  `
    )
    .join('');
}

/* ==================== TAB 2: TWO-STEP CALM DONOR FLOW ==================== */

function setDonorStep(step) {
  state.donorStep = step;
  document.getElementById('donor-step-1').classList.toggle('hidden', step !== 1);
  document.getElementById('donor-step-2').classList.toggle('hidden', step !== 2);
  document.getElementById('donor-step-pill').textContent = `${step} / 2`;
  document.getElementById('donor-progress-fill').style.width = step === 1 ? '50%' : '100%';
  document.getElementById('donor-step-label').textContent =
    step === 1
      ? 'Step 1 of 2 — Food details & label photo'
      : 'Step 2 of 2 — Pickup window, label check & publish';
  if (step === 2) {
    validateDonorWindowWarning();
    renderPendingOcrPreview();
  }
}

function syncDonorFormDefaults(forceTimes = false) {
  if (!state.data) return;
  const sel = document.getElementById('post-donor');
  const prevVal = sel.value;
  sel.innerHTML = state.data.donors
    .map(
      (d) =>
        `<option value="${d.id}" data-loc-id="${d.location_id}" data-closes="${esc(d.closes_at)}">${esc(d.name)} — ${esc(d.neighbourhood)} (closes ${esc(d.closes_at)})</option>`
    )
    .join('');
  if (prevVal && [...sel.options].some((o) => o.value === prevVal)) sel.value = prevVal;
  updateDonorWindowDefaults(forceTimes);
}

function updateDonorWindowDefaults(resetValues = false) {
  if (!state.data) return;
  const sel = document.getElementById('post-donor');
  const closes = sel.selectedOptions[0]?.dataset?.closes || '22:00';
  document.getElementById('donor-closes-hint').textContent = `Donor closes at ${closes} — pickup window must end at or before closing.`;

  const fromEl = document.getElementById('post-pickup-from');
  const untilEl = document.getElementById('post-pickup-until');
  if (resetValues || !fromEl.value) {
    fromEl.value = compareHHMM(state.data.now.time, closes) < 0 ? state.data.now.time : '19:00';
  }
  if (resetValues || !untilEl.value) untilEl.value = closes;
  validateDonorWindowWarning();
}

function validateDonorWindowWarning() {
  const sel = document.getElementById('post-donor');
  const closes = sel.selectedOptions[0]?.dataset?.closes || '22:00';
  const fromVal = document.getElementById('post-pickup-from').value;
  const untilVal = document.getElementById('post-pickup-until').value;
  const warn = document.getElementById('donor-window-warning');

  if (untilVal && fromVal && compareHHMM(fromVal, untilVal) >= 0) {
    warn.classList.remove('hidden');
    warn.textContent = `Pickup end (${untilVal}) must be strictly after pickup start (${fromVal}).`;
  } else if (untilVal && compareHHMM(untilVal, closes) > 0) {
    warn.classList.remove('hidden');
    warn.textContent = `Pickup end (${untilVal}) exceeds donor closing time (${closes}).`;
  } else {
    warn.classList.add('hidden');
  }
}

function renderDonorTab() {
  const sel = document.getElementById('post-donor');
  if (!sel.options.length) syncDonorFormDefaults(true);

  const list = document.getElementById('reservations-list');
  const { reservations } = state.data;
  if (reservations.length === 0) {
    list.innerHTML = `
      <div class="empty-state" style="border-style:dashed;">
        ${CALM_BOWL_SVG}
        <h3>Waiting for pickups</h3>
        <p>When a shelter or neighbour reserves an offer, their pickup ticket appears live right here.</p>
      </div>
    `;
    return;
  }

  list.innerHTML = reservations
    .map((r) => {
      const collected = r.status === 'COLLECTED';
      const flagged = Boolean(r.safety_flag);
      return `
        <div class="pickup-ticket ${collected ? '' : 'pickup-ticket-apricot'} tabular">
          <div class="ticket-row">
            <span class="ticket-code-pill">#${esc(r.claim_code)}</span>
            <strong>${r.quantity_reserved} ${esc(r.unit)} · ${esc(r.item_name)}</strong>
          </div>
          <div style="font-size:0.82rem;color:var(--muted);">
            ${esc(r.collector_name)} (${esc(r.collector_type)}) · ${esc(r.donor_name)} · ${esc(r.created_at)}
          </div>
          ${flagged ? `<div class="inline-alert inline-alert-danger" style="padding:6px 10px;">Blocked: ${esc(r.safety_flag)}</div>` : ''}
          <div class="ticket-perforation"></div>
          <div class="ticket-row">
            <span style="font-size:0.8rem;color:var(--muted);">Window ${esc(r.pickup_from)}–${esc(r.pickup_until || '?')}</span>
            ${
              collected
                ? `<button type="button" class="btn btn-sm btn-secondary" data-confirm-res="${r.id}">${ICONS.check}<span>Already confirmed — counted once</span></button>`
                : `<button type="button" class="btn btn-sm btn-primary" data-confirm-res="${r.id}" ${flagged ? 'disabled' : ''}>${ICONS.check}<span>Confirm handover</span></button>`
            }
          </div>
        </div>
      `;
    })
    .join('');
}

function renderPendingOcrPreview() {
  const box = document.getElementById('ocr-preview');
  const step1Box = document.getElementById('ocr-preview-step1');
  const errBox = document.getElementById('ocr-error');
  const btnPub = document.getElementById('btn-publish-listing');
  const btnSaveHold = document.getElementById('btn-save-review');
  const blockAlert = document.getElementById('publish-block-reason');

  if (state.uploadError) {
    errBox.classList.remove('hidden');
    errBox.textContent = state.uploadError;
  } else {
    errBox.classList.add('hidden');
  }

  if (state.uploadInFlight) {
    box.classList.add('hidden');
    step1Box.classList.add('hidden');
    btnPub.disabled = true;
    btnSaveHold.classList.add('hidden');
    blockAlert.classList.add('hidden');
    return;
  }

  const u = state.pendingUpload;
  if (!u) {
    box.classList.add('hidden');
    step1Box.classList.add('hidden');
    if (state.uploadError) {
      btnPub.disabled = true;
      btnSaveHold.classList.remove('hidden');
      blockAlert.classList.remove('hidden');
      blockAlert.textContent = 'Previous label upload failed — upload a valid photo or save to Human Review Queue.';
    } else {
      btnPub.disabled = false;
      btnSaveHold.classList.add('hidden');
      blockAlert.classList.add('hidden');
    }
    return;
  }

  const a = u.analysis;
  const isExpiredPreview = Boolean(a.useByDate && state.data?.now?.date && a.useByDate < state.data.now.date);
  const foodTypeSel = document.getElementById('post-food-type')?.value || '';
  const madeOnSiteChecked = Boolean(document.getElementById('post-made-on-site')?.checked);
  const twoHourAppliesPreview = (foodTypeSel === 'cooked meal' || foodTypeSel === 'ready-to-eat') && madeOnSiteChecked;
  const prepInput = document.getElementById('post-prepared-at');
  if (a.preparedAtIso && prepInput && !prepInput.value) {
    prepInput.value = a.preparedAtIso;
  }
  const activePrepIso = prepInput?.value?.trim() || a.preparedAtIso || null;
  let twoHourPreviewExpired = false;
  let twoHourPreviewMissing = false;
  let twoHourPreviewMsg = '';
  if (twoHourAppliesPreview) {
    if (!activePrepIso) {
      twoHourPreviewMissing = true;
      twoHourPreviewMsg = a.preparedAtRaw
        ? `Prepared time "${a.preparedAtRaw}" could not be parsed cleanly (check by hand required for 2h rule).`
        : 'Prepared time missing — required for City Food Safety 2-hour rule.';
    } else if (state.data?.now?.iso) {
      const pMs = Date.parse(activePrepIso.replace(' ', 'T') + 'Z');
      const nMs = Date.parse(state.data.now.iso.replace(' ', 'T') + 'Z');
      if (!Number.isNaN(pMs) && !Number.isNaN(nMs)) {
        const elapsed = Math.round((nMs - pMs) / 60000);
        if (elapsed > 120) {
          twoHourPreviewExpired = true;
          twoHourPreviewMsg = `Prepared at ${activePrepIso} (${elapsed} min ago — exceeds City Food Safety 120 min limit; overrides use-by date).`;
        }
      }
    }
  }

  const prepChipHtml = a.preparedAtIso
    ? `<button type="button" class="chip ${twoHourPreviewExpired ? 'chip-expired' : 'chip-today'}" data-inspect-pending="prepared_at">${ICONS.clock}<span>Prepared: ${esc(a.preparedAtIso)}</span></button>`
    : a.preparedAtRaw
    ? `<button type="button" class="chip chip-hold" data-inspect-pending="prepared_at">${ICONS.alert}<span>Prepared unclear: "${esc(a.preparedAtRaw)}"</span></button>`
    : '';

  const summaryHtml = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">
      <strong>Label proof (${esc(u.original_filename)})</strong>
      <span class="tabular" style="font-size:0.78rem;color:var(--muted);">${u.ocr_avg_confidence}% OCR conf</span>
    </div>
    <div class="chips-row">
      ${prepChipHtml}
      <button type="button" class="chip ${isExpiredPreview ? 'chip-expired' : a.useByDate ? 'chip-date' : 'chip-hold'}" data-inspect-pending="use_by_date">
        ${isExpiredPreview ? ICONS.alert : ICONS.check}
        <span>${a.useByDate ? (isExpiredPreview ? 'Expired: ' : 'Use by: ') + a.useByDate : 'Check by hand: date unclear'}</span>
      </button>
      ${a.containsAllergens.map((k) => `<button type="button" class="chip chip-contains" data-inspect-pending="contains:${esc(k)}">${ICONS.alert}<span>${esc(allergenName(k))}</span></button>`).join('')}
      ${a.mayContainAllergens.map((k) => `<button type="button" class="chip chip-may" data-inspect-pending="may_contain:${esc(k)}"><span>May contain: ${esc(allergenName(k))}</span></button>`).join('')}
      <button type="button" class="btn btn-sm btn-secondary" data-inspect-pending="summary">Inspect boxes</button>
    </div>
    ${a.allergenNotice ? `<div class="caution-note" style="margin-top:8px;">${esc(a.allergenNotice)}</div>` : ''}
    ${
      state.devMode
        ? `
      <details class="tech-details" style="margin-top:10px;" open>
        <summary>Developer OCR Payload (${esc(u.ocr_engine || 'offline OCR')} · ${(u.ocr_lines || []).length} lines · ${(a.findings || []).length} findings)</summary>
        <pre class="dev-code-box" style="margin-top:6px;">${esc(JSON.stringify({ file: u.original_filename, engine: u.ocr_engine, avgConfidence: u.ocr_avg_confidence, rawText: u.ocr_raw_text, ocrLines: u.ocr_lines, analysis: a }, null, 2))}</pre>
      </details>`
        : ''
    }
  `;

  step1Box.classList.remove('hidden');
  step1Box.innerHTML = summaryHtml;
  box.classList.remove('hidden');
  box.innerHTML = summaryHtml;

  if (a.labelItemName && !document.getElementById('post-item-name').value) {
    document.getElementById('post-item-name').value = a.labelItemName;
  }

  if (isExpiredPreview) {
    btnPub.disabled = true;
    btnSaveHold.classList.add('hidden');
    blockAlert.classList.remove('hidden');
    blockAlert.innerHTML = `<strong>Publish blocked (EXPIRED):</strong> Label use-by date (${esc(a.useByDate)}) is before ${esc(state.data.now.date)}.`;
  } else if (twoHourPreviewExpired) {
    btnPub.disabled = true;
    btnSaveHold.classList.add('hidden');
    blockAlert.classList.remove('hidden');
    blockAlert.innerHTML = `<strong>Publish blocked (2-Hour Rule):</strong> ${esc(twoHourPreviewMsg)}`;
  } else if (a.needsHumanReview || twoHourPreviewMissing) {
    btnPub.disabled = true;
    btnSaveHold.classList.remove('hidden');
    blockAlert.classList.remove('hidden');
    const reasons = [...a.holdReasons, ...(twoHourPreviewMissing ? [twoHourPreviewMsg] : [])];
    blockAlert.innerHTML = `<strong>Publish blocked ("check by hand"):</strong> ${esc(reasons.join(' | '))}`;
  } else {
    btnPub.disabled = false;
    btnSaveHold.classList.add('hidden');
    blockAlert.classList.add('hidden');
  }
}

/* ==================== TAB 3: SURGICAL HUMAN REVIEW QUEUE ==================== */

function captureReviewDraft(form) {
  const id = Number(form.dataset.reviewForm);
  state.reviewDrafts.set(id, {
    use_by_date: form.querySelector('[name="use_by_date"]')?.value || '',
    prepared_at_iso: form.querySelector('[name="prepared_at_iso"]')?.value || '',
    made_on_site: Boolean(form.querySelector('[name="made_on_site"]')?.checked),
    total_quantity: form.querySelector('[name="total_quantity"]')?.value || '',
    unit: form.querySelector('[name="unit"]')?.value || 'portions',
    pickup_until: form.querySelector('[name="pickup_until"]')?.value || '',
    reviewer_name: form.querySelector('[name="reviewer_name"]')?.value || '',
    evidence_note: form.querySelector('[name="evidence_note"]')?.value || '',
    clear_duplicate: Boolean(form.querySelector('[name="clear_duplicate"]')?.checked),
    allergens_verified: Boolean(form.querySelector('[name="allergens_verified"]')?.checked),
    contains_allergens: [...form.querySelectorAll('input[name="contains_allergens"]:checked')].map((i) => i.value),
    may_contain_allergens: [...form.querySelectorAll('input[name="may_contain_allergens"]:checked')].map((i) => i.value),
  });
}

function buildReviewCardHtml(l) {
  const draft = state.reviewDrafts.get(l.id);
  const conflict = state.staleConflicts.get(l.id);
  const useByVal = draft ? draft.use_by_date : l.use_by_date || '';
  const prepVal = draft ? draft.prepared_at_iso : l.prepared_at_iso || '';
  const madeOnSiteChecked = draft ? draft.made_on_site : Boolean(l.made_on_site);
  const qtyVal = draft ? draft.total_quantity : l.total_quantity ?? '';
  const unitVal = draft ? draft.unit : l.unit || 'portions';
  const untilVal = draft ? draft.pickup_until : l.pickup_until || '';
  const revNameVal = draft ? draft.reviewer_name : '';
  const noteVal = draft ? draft.evidence_note : '';
  const clearDupChecked = draft ? draft.clear_duplicate : false;
  const allergVerChecked = draft ? draft.allergens_verified : false;
  const activeContains = new Set(draft ? draft.contains_allergens : l.contains_allergens || []);
  const activeMay = new Set(draft ? draft.may_contain_allergens : l.may_contain_allergens || []);

  const holdFields = new Set((l.hold_items || []).map((h) => h.field));
  const needsAllergenCheck = holdFields.has('allergens') || holdFields.has('missing_label');
  const catalog = state.data.allergenCatalog || [];

  const stagedHtml = l.staged_replacement
    ? `
      <div class="staged-compare-box">
        <strong>Staged Replacement Label (${esc(l.staged_replacement.upload.original_filename)}) — Explicit Confirmation Required</strong>
        <div class="compare-grid">
          <div>
            <strong>Current:</strong><br/>
            Item: ${esc(l.label_item_name || l.item_name)}<br/>
            Use by: ${esc(l.use_by_date || 'null')}<br/>
            Contains: ${esc((l.contains_allergens || []).join(', ') || 'none')}<br/>
            May contain: ${esc((l.may_contain_allergens || []).join(', ') || 'none')}
          </div>
          <div>
            <strong>Proposed (from new photo):</strong><br/>
            Item: ${esc(l.staged_replacement.proposed.labelItemName || '(unextracted)')}<br/>
            Use by: ${esc(l.staged_replacement.proposed.useByDate || 'null')}<br/>
            Contains: ${esc((l.staged_replacement.proposed.contains || []).join(', ') || 'none')}<br/>
            May contain: ${esc((l.staged_replacement.proposed.mayContain || []).join(', ') || 'none')}
          </div>
        </div>
        <div class="btn-row">
          <button type="button" class="btn btn-sm btn-primary" data-confirm-staged="${l.id}">Confirm &amp; Apply Replacement</button>
          <button type="button" class="btn btn-sm btn-secondary" data-discard-staged="${l.id}">Discard</button>
        </div>
      </div>
    `
    : '';

  const conflictHtml = conflict
    ? `
      <div class="inline-alert inline-alert-danger">
        Another reviewer updated this listing to v${conflict.version} while you were typing.
        <button type="button" class="btn btn-sm btn-secondary" data-reload-latest="${l.id}" style="margin-left:8px;">Load latest values</button>
      </div>
    `
    : '';

  return `
    <div class="offer-title-row">
      <div>
        <h3 class="offer-title">${l.external_code ? `[${esc(l.external_code)}] ` : ''}${esc(l.item_name)} <span class="nav-badge tabular">v${l.version}</span></h3>
        <div class="offer-donor">${ICONS.pin}<span>${esc(l.donor_name)} · ${esc(l.neighbourhood)} (closes ${esc(l.closes_at)})</span></div>
      </div>
      <button type="button" class="btn btn-sm btn-secondary" data-inspect-listing="${l.id}" data-inspect-field="summary">Inspect label</button>
    </div>

    ${conflictHtml}

    <div class="hold-reasons-box">
      <strong>Held fields ("check by hand"):</strong>
      <ul>${(l.hold_items?.length ? l.hold_items : l.hold_reasons.map((r) => ({ field: 'general', reason: r }))).map((h) => `<li><strong>[${esc(h.field)}]</strong> ${esc(h.reason)}</li>`).join('')}</ul>
    </div>
    ${renderDevOcrStrip(l)}

    ${stagedHtml}

    <form class="review-form" data-review-form="${l.id}" data-version="${l.version}">
      <div class="review-form-grid">
        <label class="field">
          <span>Verified Use-By Date</span>
          <input name="use_by_date" type="date" value="${esc(useByVal)}" />
        </label>
        <label class="field">
          <span>Verified Prepared At (raw: "${esc(l.prepared_at_raw || 'none')}")</span>
          <input name="prepared_at_iso" type="text" value="${esc(prepVal)}" placeholder="YYYY-MM-DD HH:MM" />
        </label>
        <label class="field">
          <span>Exact Quantity (raw: "${esc(l.quantity_raw)}")</span>
          <input name="total_quantity" type="number" min="1" value="${esc(qtyVal)}" placeholder="e.g. 3" />
        </label>
        <label class="field">
          <span>Unit</span>
          <input name="unit" type="text" value="${esc(unitVal)}" />
        </label>
        <label class="field">
          <span>Verified Pickup Until (≤ ${esc(l.closes_at)})</span>
          <input name="pickup_until" type="time" value="${esc(untilVal)}" />
        </label>
        <label class="field">
          <span>Reviewer Name *</span>
          <input name="reviewer_name" type="text" required value="${esc(revNameVal)}" placeholder="Your name" />
        </label>
        <label class="field">
          <span>Evidence Checked by Hand *</span>
          <input name="evidence_note" type="text" required value="${esc(noteVal)}" placeholder="What you verified physically" />
        </label>
      </div>

      <div style="display:flex;flex-wrap:wrap;gap:14px;margin-top:10px;font-size:0.86rem;">
        <label class="checkbox-inline">
          <input type="checkbox" name="made_on_site" value="1" ${madeOnSiteChecked ? 'checked' : ''} />
          <span>Made on site (2h rule applies to cooked / ready-to-eat)</span>
        </label>
        ${
          l.duplicate_of_listing_id
            ? `<label class="checkbox-inline">
                 <input type="checkbox" name="clear_duplicate" value="1" ${clearDupChecked ? 'checked' : ''} />
                 <span>Confirmed separate batch — clear duplicate hold (#${l.duplicate_of_listing_id})</span>
               </label>`
            : ''
        }
      </div>

      <details class="allergen-editor" style="margin-top:10px;" ${needsAllergenCheck ? 'open' : ''}>
        <summary style="cursor:pointer;font-weight:700;color:var(--pine);">Verify / edit allergens separately (Contains vs May contain)</summary>
        <div style="margin-top:8px;"><strong>Contains:</strong></div>
        <div class="allergen-checks">
          ${catalog.map((c) => `<label class="checkbox-inline"><input type="checkbox" name="contains_allergens" value="${esc(c.key)}" ${activeContains.has(c.key) ? 'checked' : ''}/> ${esc(c.label)}</label>`).join('')}
        </div>
        <div style="margin-top:8px;"><strong>May contain (traces):</strong></div>
        <div class="allergen-checks">
          ${catalog.map((c) => `<label class="checkbox-inline"><input type="checkbox" name="may_contain_allergens" value="${esc(c.key)}" ${activeMay.has(c.key) ? 'checked' : ''}/> ${esc(c.label)}</label>`).join('')}
        </div>
        <label class="checkbox-inline" style="margin-top:10px;font-weight:700;">
          <input type="checkbox" name="allergens_verified" value="1" ${allergVerChecked ? 'checked' : ''} />
          <span>I inspected the physical package and confirm the Contains &amp; May-Contain lists above</span>
        </label>
      </details>

      <div class="btn-row" style="margin-top:12px;">
        <button type="submit" class="btn btn-sm btn-primary">${ICONS.check}<span>Save verified evidence</span></button>
        <label class="btn btn-sm btn-secondary" style="cursor:pointer;">
          <span>Stage clearer label photo</span>
          <input type="file" accept="image/png,image/jpeg,image/webp" data-replace-label="${l.id}" style="display:none;" />
        </label>
      </div>
    </form>
  `;
}

function renderReviewTabSurgical() {
  const { listings } = state.data;
  const held = listings.filter((l) => l.status === 'HOLD_CHECK_BY_HAND');
  const heldMap = new Map(held.map((l) => [l.id, l]));
  const container = document.getElementById('review-queue-list');

  const emptyEl = container.querySelector('[data-review-empty]');
  if (held.length > 0 && emptyEl) emptyEl.remove();

  for (const card of [...container.querySelectorAll('[data-review-card]')]) {
    const id = Number(card.dataset.reviewCard);
    if (!heldMap.has(id)) {
      if (state.reviewDrafts.has(id)) {
        toast(`Listing #${id} was resolved by another reviewer.`, 'info');
        state.reviewDrafts.delete(id);
      }
      state.staleConflicts.delete(id);
      card.remove();
    }
  }

  if (held.length === 0) {
    if (!container.querySelector('[data-review-empty]')) {
      container.innerHTML = `<div class="empty-state" data-review-empty="1">${CALM_BOWL_SVG}<h3>All clear</h3><p>No listings are currently held for manual review.</p></div>`;
    }
  } else {
    for (const l of held) {
      const existing = container.querySelector(`[data-review-card="${l.id}"]`);
      if (!existing) {
        const article = document.createElement('article');
        article.className = 'review-card';
        article.dataset.reviewCard = String(l.id);
        article.dataset.version = String(l.version);
        article.dataset.staged = String(l.staged_upload_id || '');
        article.innerHTML = buildReviewCardHtml(l);
        container.appendChild(article);
      } else {
        const prevVer = Number(existing.dataset.version || 0);
        const prevStaged = existing.dataset.staged || '';
        const curStaged = String(l.staged_upload_id || '');
        if ((prevVer !== l.version || prevStaged !== curStaged) && !existing.contains(document.activeElement)) {
          existing.dataset.version = String(l.version);
          existing.dataset.staged = curStaged;
          existing.innerHTML = buildReviewCardHtml(l);
        }
      }
    }
  }

  const reviewed = listings.filter((l) => (l.reviews || []).length > 0);
  document.getElementById('audit-count').textContent = String(reviewed.length);
  document.getElementById('audit-history-list').innerHTML =
    reviewed.length === 0
      ? '<div style="font-size:0.84rem;color:var(--muted);">No human review entries logged yet.</div>'
      : reviewed
          .flatMap((l) =>
            l.reviews.map(
              (rv) => `
            <div class="audit-entry">
              <div><strong>${esc(l.item_name)}</strong> (#${l.id}) · <strong>${esc(rv.action)}</strong> by <strong>${esc(rv.reviewer_name)}</strong> at ${esc(rv.reviewed_at)}</div>
              <div>Evidence note: <em>"${esc(rv.evidence_note)}"</em></div>
              <div>Diff: <code>${esc(JSON.stringify(rv.changes))}</code></div>
            </div>
          `
            )
          )
          .join('');
}

/* ==================== TAB 4: CSR SPONSOR LEDGER ==================== */

function renderSponsorTab() {
  const m = state.data.sponsorMetrics;
  const unitSummary = formatUnitTotals(m.collectedByUnit || {});
  const excludedCount = Math.max(0, (m.totalDonors || 0) - (m.sponsoredDonors || 0));

  document.getElementById('sponsor-kpis').innerHTML = `
    <div class="kpi-card">
      <div class="kpi-label">Confirmed Handovers</div>
      <div class="kpi-value tabular">${m.totalHandovers}</div>
      <div style="font-size:0.8rem;color:var(--muted);" class="tabular">Collected: ${esc(unitSummary)}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Pilot Hypothesis</div>
      <div class="kpi-value tabular">${m.sponsor?.monthly_fee_km || 300} KM/mo</div>
      <div style="font-size:0.8rem;color:var(--muted);">Up to ${m.sponsor?.max_locations || 5} Sarajevo locations</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Pilot Locations</div>
      <div class="kpi-value tabular">${m.sponsoredDonors} / ${m.sponsor?.max_locations || 5}</div>
      <div style="font-size:0.8rem;color:var(--muted);">${excludedCount > 0 ? `${excludedCount} unsponsored excluded` : 'All covered'}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Safety Holds Caught</div>
      <div class="kpi-value tabular">${m.pendingReview}</div>
      <div style="font-size:0.8rem;color:var(--muted);">Waiting in Human Review</div>
    </div>
  `;

  const tbody = document.getElementById('ledger-tbody');
  tbody.innerHTML =
    m.ledger.length === 0
      ? `<tr><td colspan="7" style="color:var(--muted);">No confirmed handovers yet for sponsored locations. Reserve and confirm a pickup to record handover #1.</td></tr>`
      : m.ledger
          .map(
            (row) => `
          <tr class="tabular">
            <td>#${row.id}</td>
            <td>${esc(row.donor_name)} (${esc(row.neighbourhood)})</td>
            <td>${esc(row.item_name)} &times; ${row.quantity_reserved} ${esc(row.unit)}</td>
            <td><span class="nav-badge">${esc(row.recipient_category)}</span></td>
            <td><span class="nav-badge nav-badge-warn">${esc(row.data_origin)}</span></td>
            <td>${esc(row.confirmed_by)}</td>
            <td>${esc(row.confirmed_at)}</td>
          </tr>
        `
          )
          .join('');

  // City Food Safety Office 2-Hour Rule Spot-Check Compliance Log
  const sc = m.foodSafetySpotCheck || {
    blockedByTwoHourCount: 0,
    heldForPreparedTimeCount: 0,
    compliantCoveredHandovers: 0,
    spotCheckLog: [],
  };
  const scKpis = document.getElementById('spot-check-kpis');
  if (scKpis) {
    scKpis.innerHTML = `
      <div class="kpi-card">
        <div class="kpi-label">Compliant Handovers (&le;120m)</div>
        <div class="kpi-value tabular">${sc.compliantCoveredHandovers}</div>
        <div style="font-size:0.78rem;color:var(--muted);">Cooked / ready-to-eat made on site</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Auto-Blocked (&gt;2h Old)</div>
        <div class="kpi-value tabular">${sc.blockedByTwoHourCount}</div>
        <div style="font-size:0.78rem;color:var(--muted);">Blocked regardless of use-by date</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Held: Unclear Prep Time</div>
        <div class="kpi-value tabular">${sc.heldForPreparedTimeCount}</div>
        <div style="font-size:0.78rem;color:var(--muted);">Never guessed · check by hand</div>
      </div>
    `;
  }
  const scBody = document.getElementById('spot-check-tbody');
  if (scBody) {
    scBody.innerHTML =
      sc.spotCheckLog.length === 0
        ? `<tr><td colspan="6" style="color:var(--muted);">No confirmed cooked / ready-to-eat handovers yet. Confirm an eligible handover (e.g. P-301 before 20:10) to log verified &le;120 min compliance proof.</td></tr>`
        : sc.spotCheckLog
            .map(
              (r) => `
          <tr class="tabular">
            <td><strong>${esc(r.external_code ? `${r.external_code} · ` : '')}${esc(r.item_name)}</strong><div style="font-size:0.76rem;color:var(--muted);">${esc(r.donor_name)} · ${esc(r.food_type)}</div></td>
            <td>${esc(r.prepared_at_iso || '—')}</td>
            <td>${esc(r.handover_cutoff_iso || '—')}</td>
            <td>${esc(r.confirmed_at)}</td>
            <td><span class="chip chip-date" style="min-height:24px;padding:2px 8px;cursor:default;">${esc(r.minutes_since_prepared)} min / 120m</span></td>
            <td>
              <button type="button" class="btn btn-sm btn-secondary" data-inspect-listing="${r.listing_id}" data-inspect-field="prepared_at">
                ${esc(r.prepared_evidence_source || 'Inspect label')}
              </button>
            </td>
          </tr>`
            )
            .join('');
  }
}

/* ==================== ON-DEMAND CLICK-TO-TRACE EVIDENCE INSPECTOR ==================== */

async function openListingEvidenceInspector(listingId, fieldSpec = 'summary') {
  try {
    const ev = await apiJson(`/api/listings/${listingId}/evidence`);
    const findings = ev.findings || [];
    const reviews = ev.reviews || [];

    let activeKind = 'finding';
    let activeIndex = -1;
    let humanField = null;
    const findHuman = (k) => reviews.findIndex((rv) => rv.changes && Object.prototype.hasOwnProperty.call(rv.changes, k));

    if (fieldSpec === 'prepared_at') {
      const h = findHuman('prepared_at_iso');
      if (h >= 0) {
        activeKind = 'human_review';
        activeIndex = h;
        humanField = 'prepared_at_iso';
      } else {
        activeIndex = findings.findIndex((f) => f.finding_type === 'PREPARED_AT');
      }
    } else if (fieldSpec === 'use_by_date') {
      const h = findHuman('use_by_date');
      if (h >= 0) {
        activeKind = 'human_review';
        activeIndex = h;
        humanField = 'use_by_date';
      } else {
        activeIndex = findings.findIndex((f) => f.finding_type === 'USE_BY' || f.finding_type === 'BEST_BEFORE' || String(f.rule_id || '').startsWith('DATE_'));
      }
    } else if (fieldSpec.startsWith('contains:')) {
      const key = fieldSpec.slice('contains:'.length);
      activeIndex = findings.findIndex((f) => f.finding_type === 'CONTAINS' && f.normalized_value === key);
      if (activeIndex < 0) {
        const h = findHuman('contains_allergens');
        if (h >= 0) { activeKind = 'human_review'; activeIndex = h; humanField = 'contains_allergens'; }
      }
    } else if (fieldSpec.startsWith('may_contain:')) {
      const key = fieldSpec.slice('may_contain:'.length);
      activeIndex = findings.findIndex((f) => f.finding_type === 'MAY_CONTAIN' && f.normalized_value === key);
      if (activeIndex < 0) {
        const h = findHuman('may_contain_allergens');
        if (h >= 0) { activeKind = 'human_review'; activeIndex = h; humanField = 'may_contain_allergens'; }
      }
    } else if (fieldSpec === 'storage_note') {
      activeIndex = findings.findIndex((f) => f.finding_type === 'STORAGE_NOTE');
    } else if (findings.length > 0) {
      activeIndex = 0;
    }

    state.inspector = {
      open: true,
      listingId: ev.id,
      title: ev.item_name,
      upload: ev.latest_upload,
      findings,
      reviews,
      activeKind,
      activeIndex,
      humanField,
      showAllBoxes: state.devMode,
    };
    document.getElementById('toggle-all-boxes').checked = state.devMode;
    document.getElementById('inspector-modal').classList.remove('hidden');
    renderInspector();
  } catch (err) {
    toast(`Could not load label evidence: ${err.message}`, 'error');
  }
}

function openPendingEvidenceInspector(fieldSpec = 'summary') {
  const u = state.pendingUpload;
  if (!u) return;
  const findings = u.analysis?.findings || [];
  let activeIndex = -1;
  if (fieldSpec === 'prepared_at') activeIndex = findings.findIndex((f) => f.finding_type === 'PREPARED_AT');
  else if (fieldSpec === 'use_by_date') activeIndex = findings.findIndex((f) => f.finding_type === 'USE_BY' || f.status === 'CHECK_BY_HAND');
  else if (fieldSpec.startsWith('contains:')) activeIndex = findings.findIndex((f) => f.finding_type === 'CONTAINS' && f.normalized_value === fieldSpec.slice(9));
  else if (fieldSpec.startsWith('may_contain:')) activeIndex = findings.findIndex((f) => f.finding_type === 'MAY_CONTAIN' && f.normalized_value === fieldSpec.slice(12));
  else if (findings.length > 0) activeIndex = 0;

  state.inspector = {
    open: true,
    listingId: null,
    title: u.original_filename,
    upload: u,
    findings,
    reviews: [],
    activeKind: 'finding',
    activeIndex,
    humanField: null,
    showAllBoxes: state.devMode,
  };
  document.getElementById('toggle-all-boxes').checked = state.devMode;
  document.getElementById('inspector-modal').classList.remove('hidden');
  renderInspector();
}

function closeInspector() {
  state.inspector.open = false;
  document.getElementById('inspector-modal').classList.add('hidden');
}

function renderInspector() {
  const { title, upload, findings, reviews, activeKind, activeIndex, humanField, showAllBoxes } = state.inspector;
  document.getElementById('inspector-title').textContent = `Label Proof — ${title}`;
  document.getElementById('inspector-subtitle').textContent = upload ? `File: ${upload.original_filename}` : 'Manual verification (no label image)';
  document.getElementById('inspector-ocr-meta').textContent = upload ? `${upload.ocr_engine} · ${upload.ocr_avg_confidence}% conf` : '';

  const img = document.getElementById('inspector-img');
  const svg = document.getElementById('inspector-svg');

  if (upload) {
    img.style.display = 'block';
    img.src = upload.image_url;
    svg.setAttribute('viewBox', `0 0 ${upload.image_width || 1000} ${upload.image_height || 600}`);

    const boxes = [];
    if (showAllBoxes) {
      for (const l of upload.ocr_lines || []) {
        if (!l.bbox) continue;
        boxes.push(`<rect x="${l.bbox.x0}" y="${l.bbox.y0}" width="${Math.max(4, l.bbox.x1 - l.bbox.x0)}" height="${Math.max(4, l.bbox.y1 - l.bbox.y0)}" fill="rgba(255,255,255,0.12)" stroke="#93c5fd" stroke-width="2"/>`);
      }
    }
    const af = activeKind === 'finding' && activeIndex >= 0 ? findings[activeIndex] : null;
    if (af && af.bbox) {
      const b = af.bbox;
      const stroke = af.status === 'CHECK_BY_HAND' || af.finding_type === 'MAY_CONTAIN' ? '#FFBB64' : af.finding_type === 'CONTAINS' ? '#ef4444' : af.finding_type === 'STORAGE_NOTE' ? '#60a5fa' : '#22c55e';
      const fill = af.status === 'CHECK_BY_HAND' || af.finding_type === 'MAY_CONTAIN' ? 'rgba(255,187,100,0.3)' : af.finding_type === 'CONTAINS' ? 'rgba(239,68,68,0.26)' : 'rgba(34,197,94,0.25)';
      boxes.push(`<rect x="${Math.max(0, b.x0 - 4)}" y="${Math.max(0, b.y0 - 4)}" width="${Math.max(8, b.x1 - b.x0 + 8)}" height="${Math.max(8, b.y1 - b.y0 + 8)}" fill="${fill}" stroke="${stroke}" stroke-width="5" rx="6"/>`);
    }
    svg.innerHTML = boxes.join('');
  } else {
    img.style.display = 'none';
    svg.innerHTML = '';
  }

  const activeBox = document.getElementById('inspector-active-finding');
  if (activeKind === 'human_review' && activeIndex >= 0 && reviews[activeIndex]) {
    const rv = reviews[activeIndex];
    const diff = humanField && rv.changes?.[humanField] ? rv.changes[humanField] : null;
    activeBox.className = 'active-finding-box finding-human';
    activeBox.innerHTML = `
      <div><strong>HUMAN VERIFICATION PROOF</strong> · ${esc(rv.action)}</div>
      <div class="excerpt-quote">Verified by <strong>${esc(rv.reviewer_name)}</strong> at ${esc(rv.reviewed_at)}</div>
      <div><strong>Checked by hand:</strong> "${esc(rv.evidence_note)}"</div>
      ${diff ? `<div style="margin-top:6px;"><strong>${esc(humanField)}:</strong> <code>${esc(JSON.stringify(diff.before))}</code> &rarr; <code>${esc(JSON.stringify(diff.after))}</code></div>` : ''}
    `;
  } else if (activeKind === 'finding' && activeIndex >= 0 && findings[activeIndex]) {
    const f = findings[activeIndex];
    activeBox.className =
      f.status === 'CHECK_BY_HAND' || f.finding_type === 'MAY_CONTAIN'
        ? 'active-finding-box finding-warn'
        : f.finding_type === 'CONTAINS'
        ? 'active-finding-box finding-danger'
        : 'active-finding-box';
    activeBox.innerHTML = `
      <div><strong>${esc(f.finding_type)}</strong> · ${esc(f.status)}</div>
      <div class="excerpt-quote">"${esc(f.exact_excerpt)}"</div>
      <div>${esc(f.reason)}</div>
      ${f.resolution_guidance ? `<div style="margin-top:6px;"><strong>How to resolve:</strong> ${esc(f.resolution_guidance)}</div>` : ''}
    `;
  } else {
    activeBox.className = 'active-finding-box';
    activeBox.innerHTML = 'Select a finding or human review below to highlight its proof on the label.';
  }

  const listEl = document.getElementById('inspector-findings-list');
  listEl.innerHTML =
    findings
      .map(
        (f, idx) => `
      <button type="button" class="finding-row-btn ${activeKind === 'finding' && idx === activeIndex ? 'active' : ''}" data-select-finding="${idx}">
        <span><strong>${esc(f.finding_type)}</strong>: ${esc(f.normalized_value || f.status)}</span>
        <span class="tabular" style="font-size:0.75rem;color:var(--muted);">L${f.line_index} · ${f.confidence}%</span>
      </button>
    `
      )
      .join('') +
    reviews
      .map(
        (rv, idx) => `
      <button type="button" class="finding-row-btn ${activeKind === 'human_review' && idx === activeIndex ? 'active' : ''}" data-select-review="${idx}">
        <span><strong>HUMAN REVIEW</strong>: ${esc(rv.reviewer_name)}</span>
        <span class="tabular" style="font-size:0.75rem;color:var(--muted);">${esc(rv.reviewed_at)}</span>
      </button>
    `
      )
      .join('');

  const af = activeKind === 'finding' && activeIndex >= 0 ? findings[activeIndex] : null;
  document.getElementById('inspector-tech-meta').textContent = upload
    ? `File: ${upload.original_filename} · SHA-256: ${(upload.sha256 || '').slice(0, 12)}… · Pass: ${upload.ocr_preprocessing || 'n/a'} · Size: ${upload.image_width || '?'}×${upload.image_height || '?'}${af ? ` · Rule: ${af.rule_id}` : ''}`
    : 'No uploaded image.';
  document.getElementById('inspector-raw-ocr').textContent = upload?.ocr_raw_text || '(empty)';

  const techDetails = document.getElementById('inspector-tech-details');
  if (techDetails && state.devMode) techDetails.open = true;

  const devLinesWrap = document.getElementById('inspector-dev-lines');
  const lines = upload?.ocr_lines || [];
  if (devLinesWrap) {
    devLinesWrap.innerHTML =
      lines.length > 0
        ? `
        <div class="dev-table-wrap">
          <table class="dev-table tabular">
            <thead><tr><th>Line</th><th>OCR Text</th><th>Conf</th><th>BBox [x0,y0,x1,y1]</th></tr></thead>
            <tbody>
              ${lines
                .map(
                  (ln, idx) => `
                <tr>
                  <td><code>L${idx}</code></td>
                  <td>${esc(ln.text)}</td>
                  <td>${esc(ln.confidence ?? '?')}%</td>
                  <td><code>${ln.bbox ? `[${ln.bbox.x0},${ln.bbox.y0},${ln.bbox.x1},${ln.bbox.y1}]` : '—'}</code></td>
                </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>`
        : '';
  }

  const openDevBtn = document.getElementById('btn-inspector-open-dev');
  if (openDevBtn) {
    openDevBtn.classList.toggle('hidden', !state.inspector.listingId);
  }
}

/* ==================== DEVELOPER FULL OCR DATA EXPLORER ==================== */

async function copyTextToClipboard(text, label = 'JSON') {
  try {
    await navigator.clipboard.writeText(text);
    toast(`${label} copied to clipboard.`, 'success');
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    toast(`${label} copied to clipboard.`, 'success');
  }
}

async function openDevOcrModal(focusListingId = null) {
  state.devOcr.open = true;
  state.devOcr.loading = true;
  if (focusListingId) state.devOcr.selectedId = Number(focusListingId);
  state.devOcr.activeLineIdx = -1;
  document.getElementById('dev-ocr-modal').classList.remove('hidden');
  document.getElementById('demo-tools-menu')?.removeAttribute('open');
  renderDevOcrModal();

  try {
    const res = await apiJson('/api/listings?full=1');
    state.devOcr.listings = res.listings || [];
    if (!state.devOcr.selectedId || !state.devOcr.listings.some((x) => x.id === state.devOcr.selectedId)) {
      state.devOcr.selectedId = state.devOcr.listings[0]?.id ?? null;
    }
  } catch (err) {
    toast(`Could not load full OCR dataset: ${err.message}`, 'error');
  } finally {
    state.devOcr.loading = false;
    renderDevOcrModal();
  }
}

function closeDevOcrModal() {
  state.devOcr.open = false;
  document.getElementById('dev-ocr-modal').classList.add('hidden');
}

function renderDevOcrModal() {
  const body = document.getElementById('dev-ocr-body');
  if (!body) return;

  if (state.devOcr.loading) {
    body.innerHTML = `<div class="ocr-stage-box"><span class="spinner"></span><span>Loading full OCR data across all listings (/api/listings?full=1)...</span></div>`;
    return;
  }

  const all = state.devOcr.listings || [];
  const q = state.devOcr.query.trim().toLowerCase();
  const filt = state.devOcr.filter;

  const filtered = all.filter((l) => {
    if (filt === 'HELD' && l.status !== 'HOLD_CHECK_BY_HAND') return false;
    if (filt === 'EXPIRED' && l.status !== 'EXPIRED' && l.window_state !== 'EXPIRED') return false;
    if (filt === 'OPEN' && l.window_state !== 'OPEN_NOW') return false;
    if (q) {
      const hay = `${l.external_code || ''} ${l.item_name} ${l.donor_name} ${l.latest_upload?.original_filename || ''} ${l.latest_upload?.ocr_raw_text || ''} ${(l.contains_allergens || []).join(' ')} ${(l.may_contain_allergens || []).join(' ')} ${l.use_by_date || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (filtered.length > 0 && !filtered.some((x) => x.id === state.devOcr.selectedId)) {
    state.devOcr.selectedId = filtered[0].id;
    state.devOcr.activeLineIdx = -1;
  }

  const sel = filtered.find((x) => x.id === state.devOcr.selectedId) || filtered[0] || null;
  const withOcr = all.filter((l) => l.latest_upload);
  const avgConf = withOcr.length
    ? (withOcr.reduce((acc, l) => acc + Number(l.latest_upload.ocr_avg_confidence || 0), 0) / withOcr.length).toFixed(1)
    : '0.0';
  const totalFindings = all.reduce((acc, l) => acc + (l.findings?.length || 0), 0);
  const heldCount = all.filter((l) => l.status === 'HOLD_CHECK_BY_HAND').length;
  const engineLabel = withOcr[0]?.latest_upload?.ocr_engine || 'PP-OCRv4 (offline ONNX)';

  const listHtml = filtered
    .map((l) => {
      const u = l.latest_upload;
      const active = sel && sel.id === l.id;
      const conf = u ? `${u.ocr_avg_confidence}%` : 'no-label';
      const allergs = [...(l.contains_allergens || []), ...(l.may_contain_allergens || []).map((a) => `~${a}`)].join(', ') || 'none';
      return `
        <button type="button" class="dev-ocr-item ${active ? 'active' : ''}" data-dev-select-listing="${l.id}">
          <div class="dev-ocr-item-top">
            <span>${esc(l.external_code || `#${l.id}`)} · ${esc(l.item_name)}</span>
            <span class="tabular" style="font-size:0.72rem;">${esc(conf)}</span>
          </div>
          <div class="dev-ocr-item-sub">
            ${esc(u?.original_filename || 'no-label')} · ${esc(l.use_by_date || 'NO_DATE')} · ${esc(l.window_state || l.status)}
          </div>
          <div class="dev-ocr-item-sub">allergens: ${esc(allergs)}</div>
        </button>
      `;
    })
    .join('');

  let detailHtml = '<div class="empty-state"><p>No listings match this filter.</p></div>';
  if (sel) {
    const u = sel.latest_upload;
    const lines = u?.ocr_lines || [];
    const findings = sel.findings || [];
    const reviews = sel.reviews || [];
    const boxMode = state.devOcr.boxMode;

    let svgBoxes = '';
    if (u) {
      if (boxMode === 'lines') {
        svgBoxes = lines
          .map((ln, idx) => {
            if (!ln.bbox) return '';
            const b = ln.bbox;
            const isAct = idx === state.devOcr.activeLineIdx;
            return `<rect class="dev-bbox-line ${isAct ? 'is-active' : ''}" x="${b.x0}" y="${b.y0}" width="${Math.max(4, b.x1 - b.x0)}" height="${Math.max(4, b.y1 - b.y0)}" rx="4"/>`;
          })
          .join('');
      } else {
        svgBoxes = findings
          .map((f) => {
            if (!f.bbox) return '';
            const b = f.bbox;
            const stroke = f.status === 'CHECK_BY_HAND' || f.finding_type === 'MAY_CONTAIN' ? '#D97706' : f.finding_type === 'CONTAINS' ? '#B83A2D' : '#14634E';
            const fill = f.status === 'CHECK_BY_HAND' || f.finding_type === 'MAY_CONTAIN' ? 'rgba(255,187,100,0.28)' : f.finding_type === 'CONTAINS' ? 'rgba(184,58,45,0.22)' : 'rgba(20,99,78,0.18)';
            return `<rect x="${b.x0}" y="${b.y0}" width="${Math.max(4, b.x1 - b.x0)}" height="${Math.max(4, b.y1 - b.y0)}" fill="${fill}" stroke="${stroke}" stroke-width="3" rx="4"/>`;
          })
          .join('');
      }
    }

    const fullPayload = {
      id: sel.id,
      external_code: sel.external_code,
      item_name: sel.item_name,
      donor_name: sel.donor_name,
      status: sel.status,
      window_state: sel.window_state,
      version: sel.version,
      use_by_date: sel.use_by_date,
      best_before_date: sel.best_before_date,
      prepared_at_raw: sel.prepared_at_raw,
      storage_notes: sel.storage_notes,
      contains_allergens: sel.contains_allergens,
      may_contain_allergens: sel.may_contain_allergens,
      hold_items: sel.hold_items,
      latest_upload: u,
      findings,
      reviews,
    };

    detailHtml = `
      <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;">
        <div>
          <strong style="font-size:1.05rem;color:var(--pine);">${esc(sel.external_code || `#${sel.id}`)} · ${esc(sel.item_name)}</strong>
          <div style="font-size:0.78rem;color:var(--muted);">${esc(sel.donor_name)} · ${esc(sel.neighbourhood)} · ${esc(sel.status)} / ${esc(sel.window_state)}</div>
        </div>
        <div class="btn-row">
          <button type="button" class="btn btn-sm ${boxMode === 'lines' ? 'btn-primary' : 'btn-secondary'}" data-dev-box-mode="lines">OCR Lines (${lines.length})</button>
          <button type="button" class="btn btn-sm ${boxMode === 'findings' ? 'btn-primary' : 'btn-secondary'}" data-dev-box-mode="findings">Rule Findings (${findings.length})</button>
          <button type="button" class="btn btn-sm btn-secondary" data-dev-copy-one="${sel.id}">Copy Listing JSON</button>
        </div>
      </div>

      ${
        u
          ? `
        <div style="background:#10251F;padding:10px;border-radius:14px;display:flex;justify-content:center;">
          <div class="image-stage" style="width:100%;max-width:440px;margin:0;border-radius:8px;overflow:hidden;">
            <img src="${esc(u.image_url)}" alt="${esc(u.original_filename)}" style="width:100%;height:auto;display:block;" />
            <svg class="bbox-svg" viewBox="0 0 ${u.image_width || 1000} ${u.image_height || 600}" preserveAspectRatio="none">${svgBoxes}</svg>
          </div>
        </div>
        <div class="dev-kv-grid tabular">
          <div class="dev-kv"><span>File</span><strong>${esc(u.original_filename)}</strong></div>
          <div class="dev-kv"><span>OCR Engine</span><strong>${esc(u.ocr_engine)}</strong></div>
          <div class="dev-kv"><span>Avg Confidence</span><strong>${esc(u.ocr_avg_confidence)}%</strong></div>
          <div class="dev-kv"><span>Dimensions</span><strong>${esc(u.image_width)} × ${esc(u.image_height)}</strong></div>
          <div class="dev-kv"><span>Languages</span><strong>${esc(u.ocr_languages || 'n/a')}</strong></div>
          <div class="dev-kv"><span>SHA-256</span><strong>${esc((u.sha256 || '').slice(0, 16))}…</strong></div>
        </div>
        <div>
          <div style="font-size:0.76rem;font-weight:700;color:var(--muted);margin-bottom:4px;">RAW OCR TEXT</div>
          <pre class="dev-code-box">${esc(u.ocr_raw_text || '(empty)')}</pre>
        </div>
        <div>
          <div style="font-size:0.76rem;font-weight:700;color:var(--muted);margin-bottom:4px;">OCR LINES &amp; BOUNDING BOXES (click a row to highlight on image)</div>
          <div class="dev-table-wrap">
            <table class="dev-table tabular">
              <thead><tr><th>Idx</th><th>Text</th><th>Conf</th><th>BBox [x0, y0, x1, y1]</th></tr></thead>
              <tbody>
                ${lines
                  .map(
                    (ln, idx) => `
                  <tr data-dev-line-idx="${idx}" style="cursor:pointer;${idx === state.devOcr.activeLineIdx ? 'background:var(--sage);font-weight:700;' : ''}">
                    <td><code>L${idx}</code></td>
                    <td>${esc(ln.text)}</td>
                    <td>${esc(ln.confidence ?? '?')}%</td>
                    <td><code>${ln.bbox ? `[${ln.bbox.x0}, ${ln.bbox.y0}, ${ln.bbox.x1}, ${ln.bbox.y1}]` : '—'}</code></td>
                  </tr>`
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>`
          : `<div class="inline-alert">No label image attached to this listing (manual-only record).</div>`
      }

      <div>
        <div style="font-size:0.76rem;font-weight:700;color:var(--muted);margin-bottom:4px;">EXTRACTED RULE FINDINGS (${findings.length})</div>
        <div class="dev-table-wrap">
          <table class="dev-table tabular">
            <thead><tr><th>Type</th><th>Value</th><th>Status</th><th>Rule ID</th><th>Line</th><th>Excerpt</th></tr></thead>
            <tbody>
              ${
                findings.length
                  ? findings
                      .map(
                        (f) => `
                  <tr>
                    <td><code>${esc(f.finding_type)}</code></td>
                    <td><strong>${esc(f.normalized_value ?? '—')}</strong></td>
                    <td><code>${esc(f.status)}</code></td>
                    <td><code>${esc(f.rule_id)}</code></td>
                    <td><code>L${esc(f.line_index ?? '?')}</code></td>
                    <td>"${esc(f.exact_excerpt || '')}"</td>
                  </tr>`
                      )
                      .join('')
                  : `<tr><td colspan="6" style="color:var(--muted);">No findings recorded.</td></tr>`
              }
            </tbody>
          </table>
        </div>
      </div>

      ${
        sel.hold_items?.length
          ? `<div class="hold-reasons-box"><strong>Active Hold Items (${sel.hold_items.length}):</strong><ul>${sel.hold_items.map((h) => `<li><code>[${esc(h.field)} / ${esc(h.code)}]</code> ${esc(h.reason)}</li>`).join('')}</ul></div>`
          : ''
      }

      <details class="tech-details">
        <summary>Complete Raw Listing + OCR JSON</summary>
        <pre class="dev-code-box" style="margin-top:6px;">${esc(JSON.stringify(fullPayload, null, 2))}</pre>
      </details>
    `;
  }

  body.innerHTML = `
    <div class="dev-summary-bar tabular">
      <span><strong>${all.length}</strong> listings · <strong>${withOcr.length}</strong> OCR uploads · avg conf <strong>${avgConf}%</strong> · <strong>${totalFindings}</strong> rule findings · <strong>${heldCount}</strong> held</span>
      <span style="opacity:0.82;">Engine: ${esc(engineLabel)}</span>
    </div>

    <div class="dev-toolbar">
      <input id="dev-ocr-search" type="search" value="${esc(state.devOcr.query)}" placeholder="Filter by code, item, allergen, filename, or raw OCR text..." />
      <div class="btn-row">
        <button type="button" class="btn btn-sm ${filt === 'ALL' ? 'btn-primary' : 'btn-secondary'}" data-dev-filter="ALL">All (${all.length})</button>
        <button type="button" class="btn btn-sm ${filt === 'OPEN' ? 'btn-primary' : 'btn-secondary'}" data-dev-filter="OPEN">Open Now</button>
        <button type="button" class="btn btn-sm ${filt === 'HELD' ? 'btn-primary' : 'btn-secondary'}" data-dev-filter="HELD">Held (${heldCount})</button>
        <button type="button" class="btn btn-sm ${filt === 'EXPIRED' ? 'btn-primary' : 'btn-secondary'}" data-dev-filter="EXPIRED">Expired</button>
      </div>
    </div>

    <div class="dev-ocr-split">
      <div class="dev-ocr-list">${listHtml || '<div style="font-size:0.82rem;color:var(--muted);">No matches.</div>'}</div>
      <div class="dev-ocr-detail">${detailHtml}</div>
    </div>
  `;
}

/* ==================== UPLOADS & EVENTS ==================== */

async function uploadLabelBlob(blob, filename) {
  const token = ++state.uploadSeq;
  state.uploadInFlight = true;
  state.pendingUpload = null;
  state.uploadError = null;
  renderPendingOcrPreview();

  const prog = document.getElementById('ocr-progress');
  const stageTxt = document.getElementById('ocr-stage-text');
  prog.classList.remove('hidden');
  stageTxt.textContent = 'Uploading & validating image...';
  const stageTimer = setTimeout(() => {
    if (token === state.uploadSeq && state.uploadInFlight) {
      stageTxt.textContent = 'Reading label offline (PP-OCRv4) & checking allergens...';
    }
  }, 450);

  try {
    const fd = new FormData();
    fd.append('label', blob, filename);
    const result = await apiJson('/api/labels/analyze', { method: 'POST', body: fd });
    if (token !== state.uploadSeq) return;
    state.pendingUpload = result;
    state.uploadError = null;
    toast(`Read ${result.original_filename} (${result.ocr_avg_confidence}% conf).`, 'success');
  } catch (err) {
    if (token !== state.uploadSeq) return;
    state.pendingUpload = null;
    state.uploadError = err.message || 'Upload failed.';
    toast(state.uploadError, 'error');
  } finally {
    clearTimeout(stageTimer);
    if (token === state.uploadSeq) {
      state.uploadInFlight = false;
      prog.classList.add('hidden');
      const el = document.getElementById('post-label-file');
      if (el) el.value = '';
      renderPendingOcrPreview();
    }
  }
}

function switchTab(tabName) {
  state.activeTab = tabName;
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    const active = btn.dataset.tab === tabName;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll('.tab-panel').forEach((p) => {
    p.classList.toggle('active', p.id === `tab-${tabName}`);
  });
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function wireEvents() {
  // Desktop + Mobile Tabs
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // My Pickups Drawer
  document.getElementById('btn-open-pickups').addEventListener('click', (e) => openPickupsModal(e.currentTarget));
  document.getElementById('btn-close-pickups').addEventListener('click', closePickupsModal);
  document.getElementById('pickups-backdrop').addEventListener('click', closePickupsModal);

  // Reserve Sheet close
  document.getElementById('btn-close-reserve').addEventListener('click', closeReserveModal);
  document.getElementById('reserve-backdrop').addEventListener('click', closeReserveModal);

  // Demo tools
  document.getElementById('btn-set-clock').addEventListener('click', async () => {
    try {
      await apiJson('/api/clock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ demoClock: document.getElementById('input-demo-clock').value.trim() || null }),
      });
      await refreshState();
      toast('Clock updated.', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  async function returnLiveClock() {
    try {
      await apiJson('/api/clock', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ demoClock: null }) });
      await refreshState();
      toast('Switched to live Europe/Sarajevo clock.', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  }
  document.getElementById('btn-return-live-clock').addEventListener('click', returnLiveClock);
  document.getElementById('btn-banner-live-clock').addEventListener('click', returnLiveClock);

  document.getElementById('btn-reset-demo').addEventListener('click', async () => {
    if (!window.confirm('Reset back to the clean official sample-pack state? Session reservations and reviews will be cleared.')) return;
    try {
      await apiJson('/api/reset', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      state.pendingUpload = null;
      state.pendingFoodPhoto = null;
      state.uploadError = null;
      state.reviewDrafts.clear();
      state.staleConflicts.clear();
      document.getElementById('demo-tools-menu').open = false;
      renderPendingOcrPreview();
      await refreshState();
      toast('Sample pack reset cleanly.', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  // Explore Search & Filters
  document.getElementById('input-search').addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    renderExploreTab();
  });

  document.getElementById('btn-toggle-filters').addEventListener('click', () => {
    state.filtersOpen = !state.filtersOpen;
    document.getElementById('filters-panel').classList.toggle('hidden', !state.filtersOpen);
    document.getElementById('btn-toggle-filters').setAttribute('aria-expanded', String(state.filtersOpen));
  });

  document.getElementById('select-collector').addEventListener('change', (e) => {
    state.selectedCollectorId = e.target.value;
    updateBadges();
    renderExploreTab();
  });
  document.getElementById('select-area').addEventListener('change', (e) => {
    state.selectedArea = e.target.value;
    renderExploreTab();
  });
  document.getElementById('input-cutoff').addEventListener('input', (e) => {
    state.cutoffTime = e.target.value;
    renderExploreTab();
  });
  document.getElementById('input-portions-goal').addEventListener('input', (e) => {
    state.portionsGoal = e.target.value;
    renderExploreTab();
  });

  // Donor 2-Step Controls & Uploads
  document.getElementById('btn-donor-next').addEventListener('click', () => {
    if (!document.getElementById('post-item-name').value.trim()) {
      toast('Enter a food item name first.', 'error');
      document.getElementById('post-item-name').focus();
      return;
    }
    setDonorStep(2);
  });
  document.getElementById('btn-donor-back').addEventListener('click', () => setDonorStep(1));
  document.getElementById('post-donor').addEventListener('change', () => updateDonorWindowDefaults(true));
  document.getElementById('post-pickup-from').addEventListener('input', validateDonorWindowWarning);
  document.getElementById('post-pickup-until').addEventListener('input', validateDonorWindowWarning);

  document.getElementById('post-label-file').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (file) await uploadLabelBlob(file, file.name);
  });

  document.getElementById('post-food-photo-file').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const fd = new FormData();
      fd.append('photo', file, file.name);
      const res = await apiJson('/api/food-photos', { method: 'POST', body: fd });
      state.pendingFoodPhoto = res;
      document.getElementById('food-photo-preview-img').src = res.food_photo_url;
      document.getElementById('food-photo-preview-wrap').classList.remove('hidden');
      toast('Food photo attached.', 'success');
    } catch (err) {
      state.pendingFoodPhoto = null;
      document.getElementById('food-photo-preview-wrap').classList.add('hidden');
      toast(err.message, 'error');
    } finally {
      e.target.value = '';
    }
  });

  document.getElementById('post-food-type').addEventListener('change', (e) => {
    const ft = e.target.value;
    document.getElementById('post-made-on-site').checked = ft === 'cooked meal' || ft === 'ready-to-eat';
    renderPendingOcrPreview();
  });
  document.getElementById('post-made-on-site').addEventListener('change', renderPendingOcrPreview);
  document.getElementById('post-prepared-at').addEventListener('input', renderPendingOcrPreview);

  document.getElementById('btn-sample-p301')?.addEventListener('click', async () => {
    document.getElementById('post-food-type').value = 'cooked meal';
    document.getElementById('post-made-on-site').checked = true;
    document.getElementById('post-prepared-at').value = '';
    const res = await fetch('/sample-pack-labels/P-301.png');
    await uploadLabelBlob(await res.blob(), 'P-301.png');
  });
  document.getElementById('btn-sample-p307').addEventListener('click', async () => {
    document.getElementById('post-food-type').value = 'cooked meal';
    document.getElementById('post-made-on-site').checked = true;
    document.getElementById('post-prepared-at').value = '';
    const res = await fetch('/sample-pack-labels/P-307.png');
    await uploadLabelBlob(await res.blob(), 'P-307.png');
  });
  document.getElementById('btn-sample-p318').addEventListener('click', async () => {
    document.getElementById('post-food-type').value = 'packaged';
    document.getElementById('post-made-on-site').checked = false;
    document.getElementById('post-prepared-at').value = '';
    const res = await fetch('/sample-pack-labels/P-318.png');
    await uploadLabelBlob(await res.blob(), 'P-318.png');
  });

  async function submitDonorListing(autoPublish) {
    if (state.uploadInFlight) return;
    const sel = document.getElementById('post-donor');
    const opt = sel.selectedOptions[0];
    if (!opt) return;
    try {
      const created = await apiJson('/api/listings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          donorId: Number(opt.value),
          locationId: Number(opt.dataset.locId),
          itemName: document.getElementById('post-item-name').value.trim(),
          foodType: document.getElementById('post-food-type').value,
          madeOnSite: document.getElementById('post-made-on-site').checked,
          preparedAtIso: document.getElementById('post-prepared-at').value.trim() || null,
          quantityRaw: document.getElementById('post-quantity').value.trim(),
          unit: document.getElementById('post-unit').value.trim() || 'portions',
          pickupFrom: document.getElementById('post-pickup-from').value,
          pickupUntil: document.getElementById('post-pickup-until').value || null,
          labelUploadId: state.pendingUpload?.id || null,
          foodPhotoPath: state.pendingFoodPhoto?.food_photo_path || null,
          autoPublish,
        }),
      });
      state.pendingUpload = null;
      state.pendingFoodPhoto = null;
      state.uploadError = null;
      document.getElementById('post-item-name').value = '';
      document.getElementById('post-prepared-at').value = '';
      document.getElementById('food-photo-preview-wrap').classList.add('hidden');
      renderPendingOcrPreview();
      setDonorStep(1);

      // Calm affirming confirmation card (Save-a-Meal Page 7 inspiration)
      const succ = document.getElementById('donor-success-box');
      succ.classList.remove('hidden');
      succ.innerHTML = `
        ${CALM_BOWL_SVG}
        <h3 style="margin:0;">${created.status === 'PUBLISHED' ? 'Your listing is live!' : 'Saved to Human Review Queue'}</h3>
        <p style="margin:0;font-size:0.86rem;color:var(--muted);">
          <strong>${esc(created.item_name)}</strong> (${esc(created.quantity_raw)} ${esc(created.unit)}) · Status: <strong>${esc(created.status)}</strong>
        </p>
        <div class="btn-row">
          <button type="button" class="btn btn-sm btn-primary" data-jump-tab="${created.status === 'PUBLISHED' ? 'board' : 'review'}">
            ${created.status === 'PUBLISHED' ? 'View on Explore' : 'Open Review Queue'}
          </button>
          <button type="button" class="btn btn-sm btn-secondary" id="btn-dismiss-donor-success">Post another</button>
        </div>
      `;
      await refreshState();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  document.getElementById('donor-post-form').addEventListener('submit', (e) => {
    e.preventDefault();
    submitDonorListing(true);
  });
  document.getElementById('btn-save-review').addEventListener('click', () => submitDonorListing(false));

  // Capture review form drafts on input/change
  document.addEventListener('input', (e) => {
    const form = e.target.closest('[data-review-form]');
    if (form) captureReviewDraft(form);
  });
  document.addEventListener('change', (e) => {
    const form = e.target.closest('[data-review-form]');
    if (form) captureReviewDraft(form);
    if (e.target.id === 'reserve-modal-qty') {
      state.reserveModalQty = Number(e.target.value || 1);
    }
  });

  // Delegated Clicks
  document.addEventListener('click', async (e) => {
    if (e.target.closest('#btn-inline-switch-collector')) {
      state.filtersOpen = true;
      document.getElementById('filters-panel').classList.remove('hidden');
      document.getElementById('select-collector').focus();
      return;
    }
    if (e.target.closest('#btn-clear-explore-filters') || e.target.closest('#btn-hero-clear')) {
      state.selectedArea = 'ALL';
      state.selectedCategory = 'ALL';
      state.searchQuery = '';
      state.cutoffTime = '';
      document.getElementById('input-search').value = '';
      document.getElementById('input-cutoff').value = '';
      renderExploreTab();
      return;
    }
    if (e.target.closest('#btn-dismiss-donor-success')) {
      document.getElementById('donor-success-box').classList.add('hidden');
      return;
    }
    const jump = e.target.closest('[data-jump-tab]');
    if (jump) {
      document.getElementById('donor-success-box').classList.add('hidden');
      switchTab(jump.dataset.jumpTab);
      return;
    }

    const catBtn = e.target.closest('[data-category]');
    if (catBtn) {
      state.selectedCategory = catBtn.dataset.category;
      renderExploreTab();
      return;
    }

    const openRes = e.target.closest('[data-open-reserve]');
    if (openRes) {
      openReserveModal(Number(openRes.dataset.openReserve), openRes);
      return;
    }

    if (e.target.closest('#btn-cancel-reserve')) {
      closeReserveModal();
      return;
    }

    const confReserve = e.target.closest('#btn-confirm-reserve-submit');
    if (confReserve) {
      const id = Number(confReserve.dataset.listingId);
      const qty = Number(document.getElementById('reserve-modal-qty')?.value || 1);
      const collector = getActiveCollector();
      const idempKey = `ui-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      confReserve.disabled = true;
      try {
        const result = await apiJson(`/api/listings/${id}/reserve`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempKey },
          body: JSON.stringify({
            collectorId: collector?.id || null,
            collectorName: collector?.name || 'Collector',
            collectorType: collector?.type || 'neighbour',
            quantity: qty,
          }),
        });
        closeReserveModal();
        toast(`Reserved! Ticket #${result.reservation.claim_code} saved in My pickups.`, 'success');
        await refreshState();
        openPickupsModal();
      } catch (err) {
        toast(err.message, 'error');
        await refreshState();
        const fresh = state.data?.listings.find((x) => x.id === id);
        if (fresh && fresh.window_state === 'OPEN_NOW') renderReserveModal(fresh);
        else closeReserveModal();
      } finally {
        confReserve.disabled = false;
      }
      return;
    }

    const inspBtn = e.target.closest('[data-inspect-listing]');
    if (inspBtn) {
      await openListingEvidenceInspector(Number(inspBtn.dataset.inspectListing), inspBtn.dataset.inspectField || 'summary');
      return;
    }

    const pendBtn = e.target.closest('[data-inspect-pending]');
    if (pendBtn) {
      openPendingEvidenceInspector(pendBtn.dataset.inspectPending || 'summary');
      return;
    }

    const selFinding = e.target.closest('[data-select-finding]');
    if (selFinding) {
      state.inspector.activeKind = 'finding';
      state.inspector.activeIndex = Number(selFinding.dataset.selectFinding);
      renderInspector();
      return;
    }

    const selReview = e.target.closest('[data-select-review]');
    if (selReview) {
      state.inspector.activeKind = 'human_review';
      state.inspector.activeIndex = Number(selReview.dataset.selectReview);
      state.inspector.humanField = null;
      renderInspector();
      return;
    }

    const confBtn = e.target.closest('[data-confirm-res]');
    if (confBtn) {
      const id = Number(confBtn.dataset.confirmRes);
      try {
        const result = await apiJson(`/api/reservations/${id}/confirm-pickup`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ confirmedBy: 'Donor Staff' }),
        });
        if (result.alreadyConfirmed) toast('Already confirmed — counted once.', 'info');
        else toast(`Handover confirmed! Total verified handovers: ${result.sponsorMetrics.totalHandovers}`, 'success');
        await refreshState();
      } catch (err) {
        toast(err.message, 'error');
      }
      return;
    }

    const reloadBtn = e.target.closest('[data-reload-latest]');
    if (reloadBtn) {
      const id = Number(reloadBtn.dataset.reloadLatest);
      state.reviewDrafts.delete(id);
      state.staleConflicts.delete(id);
      document.querySelector(`[data-review-card="${id}"]`)?.remove();
      await refreshState();
      toast('Loaded latest server values.', 'info');
      return;
    }

    const confStaged = e.target.closest('[data-confirm-staged]');
    if (confStaged) {
      const id = Number(confStaged.dataset.confirmStaged);
      const form = document.querySelector(`[data-review-form="${id}"]`);
      const reviewerName = form?.querySelector('[name="reviewer_name"]')?.value?.trim();
      const evidenceNote = form?.querySelector('[name="evidence_note"]')?.value?.trim();
      if (!reviewerName || !evidenceNote) {
        toast('Enter Reviewer Name and Evidence Note before confirming a replacement label.', 'error');
        return;
      }
      try {
        await apiJson(`/api/listings/${id}/review`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            reviewerName,
            action: 'ATTACH_BETTER_IMAGE',
            evidenceNote,
            confirmReplacement: true,
            expectedVersion: Number(form.dataset.version),
            autoPublish: true,
          }),
        });
        state.reviewDrafts.delete(id);
        state.staleConflicts.delete(id);
        toast('Replacement label confirmed and applied.', 'success');
        await refreshState();
      } catch (err) {
        toast(err.message, 'error');
      }
      return;
    }

    const discStaged = e.target.closest('[data-discard-staged]');
    if (discStaged) {
      const id = Number(discStaged.dataset.discardStaged);
      const form = document.querySelector(`[data-review-form="${id}"]`);
      try {
        await apiJson(`/api/listings/${id}/review`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            reviewerName: form?.querySelector('[name="reviewer_name"]')?.value?.trim() || 'Human Reviewer',
            action: 'KEEP_ON_HOLD',
            evidenceNote: 'Discarded mismatched replacement label photo.',
            discardReplacement: true,
            expectedVersion: Number(form.dataset.version),
          }),
        });
        toast('Staged replacement discarded.', 'info');
        await refreshState();
      } catch (err) {
        toast(err.message, 'error');
      }
      return;
    }
  });

  // Human Review Submit
  document.addEventListener('submit', async (e) => {
    const form = e.target.closest('[data-review-form]');
    if (!form) return;
    e.preventDefault();
    const listingId = Number(form.dataset.reviewForm);
    captureReviewDraft(form);
    const d = state.reviewDrafts.get(listingId);

    try {
      const updated = await apiJson(`/api/listings/${listingId}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reviewerName: d.reviewer_name,
          reviewerRole: 'Human Reviewer',
          action: d.clear_duplicate ? 'RESOLVE_DUPLICATE' : 'APPROVE_WITH_EVIDENCE',
          evidenceNote: d.evidence_note,
          expectedVersion: Number(form.dataset.version),
          updates: {
            use_by_date: d.use_by_date || undefined,
            prepared_at_iso: d.prepared_at_iso || undefined,
            made_on_site: d.made_on_site,
            total_quantity: d.total_quantity || undefined,
            unit: d.unit || undefined,
            pickup_until: d.pickup_until || undefined,
            clear_duplicate: d.clear_duplicate,
            ...(d.allergens_verified
              ? {
                  allergens_verified: true,
                  contains_allergens: d.contains_allergens,
                  may_contain_allergens: d.may_contain_allergens,
                }
              : {}),
          },
          autoPublish: true,
        }),
      });
      state.reviewDrafts.delete(listingId);
      state.staleConflicts.delete(listingId);
      document.querySelector(`[data-review-card="${listingId}"]`)?.remove();
      toast(`Review saved! Status: ${updated.status}`, 'success');
      await refreshState();
    } catch (err) {
      if (err.status === 409 && err.body?.error === 'STALE_REVIEW' && err.body?.details?.latestListing) {
        state.staleConflicts.set(listingId, err.body.details.latestListing);
        const card = document.querySelector(`[data-review-card="${listingId}"]`);
        if (card) card.innerHTML = buildReviewCardHtml(state.data.listings.find((x) => x.id === listingId));
      }
      toast(err.message, 'error');
    }
  });

  // Stage Replacement Label
  document.addEventListener('change', async (e) => {
    const fileInput = e.target.closest('[data-replace-label]');
    if (!fileInput || !fileInput.files?.[0]) return;
    const listingId = Number(fileInput.dataset.replaceLabel);
    const file = fileInput.files[0];
    try {
      toast(`Analyzing replacement photo (${file.name})...`);
      const fd = new FormData();
      fd.append('label', file, file.name);
      const uploaded = await apiJson('/api/labels/analyze', { method: 'POST', body: fd });
      await apiJson(`/api/listings/${listingId}/stage-replacement`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ labelUploadId: uploaded.id }),
      });
      toast('Replacement staged — review Current vs Proposed before confirming.', 'info');
      await refreshState();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      fileInput.value = '';
    }
  });

  // Developer OCR Mode & Full OCR Data Explorer controls
  document.getElementById('toggle-dev-mode').addEventListener('change', (e) => {
    state.devMode = e.target.checked;
    try { localStorage.setItem('foodrescue_dev_ocr', state.devMode ? '1' : '0'); } catch {}
    syncDevModeUi();
    if (state.data) {
      renderExploreTab();
      renderPendingOcrPreview();
      // Re-render review cards so inline dev strip appears/hides without dropping drafts
      const revList = document.getElementById('review-queue-list');
      if (revList) {
        revList.innerHTML = '';
        renderReviewTabSurgical();
      }
    }
    toast(state.devMode ? 'Developer OCR Mode enabled — inline OCR telemetry visible.' : 'Developer OCR Mode disabled.', 'info');
  });

  document.getElementById('btn-open-dev-ocr').addEventListener('click', () => openDevOcrModal());
  document.getElementById('btn-topbar-dev-ocr').addEventListener('click', () => openDevOcrModal());
  document.getElementById('btn-close-dev-ocr').addEventListener('click', closeDevOcrModal);
  document.getElementById('dev-ocr-backdrop').addEventListener('click', closeDevOcrModal);
  document.getElementById('btn-dev-refresh').addEventListener('click', () => openDevOcrModal(state.devOcr.selectedId));
  document.getElementById('btn-dev-copy-all').addEventListener('click', () => {
    copyTextToClipboard(JSON.stringify(state.devOcr.listings || [], null, 2), 'All OCR listings JSON');
  });
  document.getElementById('btn-inspector-open-dev').addEventListener('click', () => {
    const lid = state.inspector.listingId;
    closeInspector();
    openDevOcrModal(lid);
  });

  document.addEventListener('click', (e) => {
    const openDevBtn = e.target.closest('[data-open-dev-ocr]');
    if (openDevBtn) {
      e.stopPropagation();
      openDevOcrModal(Number(openDevBtn.dataset.openDevOcr));
      return;
    }

    const selItem = e.target.closest('[data-dev-select-listing]');
    if (selItem) {
      state.devOcr.selectedId = Number(selItem.dataset.devSelectListing);
      state.devOcr.activeLineIdx = -1;
      renderDevOcrModal();
      return;
    }

    const filtBtn = e.target.closest('[data-dev-filter]');
    if (filtBtn) {
      state.devOcr.filter = filtBtn.dataset.devFilter;
      state.devOcr.activeLineIdx = -1;
      renderDevOcrModal();
      return;
    }

    const modeBtn = e.target.closest('[data-dev-box-mode]');
    if (modeBtn) {
      state.devOcr.boxMode = modeBtn.dataset.devBoxMode;
      renderDevOcrModal();
      return;
    }

    const lineRow = e.target.closest('[data-dev-line-idx]');
    if (lineRow) {
      const idx = Number(lineRow.dataset.devLineIdx);
      state.devOcr.boxMode = 'lines';
      state.devOcr.activeLineIdx = state.devOcr.activeLineIdx === idx ? -1 : idx;
      renderDevOcrModal();
      return;
    }

    const copyOne = e.target.closest('[data-dev-copy-one]');
    if (copyOne) {
      const lid = Number(copyOne.dataset.devCopyOne);
      const item = (state.devOcr.listings || []).find((x) => x.id === lid);
      if (item) copyTextToClipboard(JSON.stringify(item, null, 2), `${item.external_code || '#' + lid} OCR JSON`);
      return;
    }
  });

  document.addEventListener('input', (e) => {
    if (e.target && e.target.id === 'dev-ocr-search') {
      const pos = e.target.selectionStart;
      state.devOcr.query = e.target.value;
      renderDevOcrModal();
      const restored = document.getElementById('dev-ocr-search');
      if (restored) {
        restored.focus();
        if (typeof pos === 'number') restored.setSelectionRange(pos, pos);
      }
    }
  });

  // Inspector controls & Escape handling
  document.getElementById('btn-close-inspector').addEventListener('click', closeInspector);
  document.getElementById('inspector-backdrop').addEventListener('click', closeInspector);
  document.getElementById('toggle-all-boxes').addEventListener('change', (e) => {
    state.inspector.showAllBoxes = e.target.checked;
    renderInspector();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (state.devOcr.open) closeDevOcrModal();
      else if (state.inspector.open) closeInspector();
      else if (state.reserveModalListingId) closeReserveModal();
      else if (!document.getElementById('pickups-modal').classList.contains('hidden')) closePickupsModal();
    }
  });

  window.addEventListener('resize', () => {
    if (state.data && state.activeTab === 'board') renderExploreTab();
  });
}

syncDevModeUi();
wireEvents();
connectSSE();
refreshState();
setInterval(refreshState, 3000);
