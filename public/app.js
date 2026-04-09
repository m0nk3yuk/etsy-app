/* ── Auth ────────────────────────────────────────────────────────── */
async function initAuth() {
  const authArea = document.getElementById('auth-area');
  try {
    const s = await apiFetch('/auth/status');
    if (!s.hasClientId) {
      authArea.innerHTML = `<span class="auth-pill disconnected"><span class="dot"></span>No API key</span>`;
      showBanner(`<strong>Setup required:</strong> Add your <code>ETSY_CLIENT_ID</code> to <code>.env</code> and restart. <a href="https://www.etsy.com/developers/your-apps" target="_blank" rel="noopener">Get your keystring ↗</a>`);
      return;
    }
    if (s.authenticated) {
      authArea.innerHTML = `
        <span class="auth-pill connected"><span class="dot"></span>Connected to Etsy</span>
        <a href="/auth/logout" class="btn-logout">Disconnect</a>`;
    } else {
      authArea.innerHTML = `
        <span class="auth-pill disconnected"><span class="dot"></span>Not connected</span>
        <a href="/auth/login" class="btn-login">Connect Etsy</a>`;
    }
  } catch (_) {
    authArea.innerHTML = '';
  }

  // Handle redirect result
  const params = new URLSearchParams(location.search);
  if (params.has('auth')) {
    const status = params.get('auth');
    if (status === 'success') showToast('Connected to Etsy successfully!');
    else showToast('Etsy auth failed: ' + (params.get('reason') || 'unknown error'));
    history.replaceState({}, '', '/');
  }
}

function showBanner(html) {
  const main = document.querySelector('main');
  const existing = document.getElementById('setup-banner');
  if (existing) return;
  const el = document.createElement('div');
  el.id = 'setup-banner';
  el.className = 'banner';
  el.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg> ${html}`;
  main.prepend(el);
}

/* ── State ─────────────────────────────────────────────────────────── */
const state = {
  listings: [],
  sortCol: null,
  sortDir: 'desc',
  page: 0,
  pageSize: 100,
  lastQuery: '',
  totalResults: 0,
  metrics: {},
};

/* ── DOM refs ────────────────────────────────────────────────────── */
const $ = id => document.getElementById(id);
const keywordForm    = $('keyword-form');
const keywordInput   = $('keyword-input');
const sortSelect     = $('sort-select');
const minPrice       = $('min-price');
const maxPrice       = $('max-price');
const searchResults  = $('search-results');
const searchEmpty    = $('search-empty');
const metricsSummary = $('metrics-summary');
const resultCount    = $('results-count');
const pageInfo       = $('page-info');
const prevPage       = $('prev-page');
const nextPage       = $('next-page');
const listingsTbody  = $('listings-tbody');
const shopForm       = $('shop-form');
const shopInput      = $('shop-input');
const shopResults    = $('shop-results');
const shopProfile    = $('shop-profile');
const shopMetrics    = $('shop-metrics');
const shopListCount  = $('shop-listing-count');
const shopTbody      = $('shop-tbody');
const modalOverlay   = $('modal-overlay');
const modalContent   = $('modal-content');
const modalClose     = $('modal-close');
const loadingEl      = $('loading');
const loadingMsg     = $('loading-msg');
const toastEl        = $('toast');

/* ── Navigation ──────────────────────────────────────────────────── */
document.querySelectorAll('.nav-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    btn.classList.add('active');
    $('view-' + btn.dataset.view).classList.add('active');
  });
});

/* ── Keyword search ─────────────────────────────────────────────── */
keywordForm.addEventListener('submit', async e => {
  e.preventDefault();
  const q = keywordInput.value.trim();
  if (!q) return;
  state.page = 0;
  state.lastQuery = q;
  await doSearch(q, 0);
});

prevPage.addEventListener('click', () => {
  if (state.page > 0) { state.page--; doSearch(state.lastQuery, state.page); }
});

nextPage.addEventListener('click', () => {
  if ((state.page + 1) * state.pageSize < state.totalResults) {
    state.page++;
    doSearch(state.lastQuery, state.page);
  }
});

async function doSearch(q, page) {
  showLoading('Searching Etsy listings...');
  try {
    const params = new URLSearchParams({
      q,
      limit: state.pageSize,
      offset: page * state.pageSize,
      sort_on: sortSelect.value,
    });
    if (minPrice.value) params.set('min_price', minPrice.value);
    if (maxPrice.value) params.set('max_price', maxPrice.value);

    const data = await apiFetch(`/api/search?${params}`);

    state.listings = data.listings;
    state.metrics  = data.metrics;
    state.totalResults = data.total;
    state.sortCol  = null;

    renderMetrics(metricsSummary, buildKeywordMetricCards(data.metrics, q));
    renderListingsTable(state.listings);
    updatePagination();

    searchResults.classList.remove('hidden');
    searchEmpty.classList.add('hidden');

    if (!data.listings.length) {
      searchResults.classList.add('hidden');
      searchEmpty.classList.remove('hidden');
    }
  } catch (err) {
    showToast(err.message);
  } finally {
    hideLoading();
  }
}

function buildKeywordMetricCards(m, q) {
  const comp = m.competitionScore || 0;
  const compLabel = comp < 30 ? 'Low' : comp < 60 ? 'Medium' : 'High';
  const compColor = comp < 30 ? '#1A7340' : comp < 60 ? '#B7791F' : '#C0392B';
  return [
    { label: 'Total Results', value: fmtNum(m.totalListings), sub: `for "${q}"` },
    { label: 'Avg Price', value: m.avgPrice ? fmtMoney(m.avgPrice) : '—', sub: `Median ${m.medianPrice ? fmtMoney(m.medianPrice) : '—'}` },
    { label: 'Price Range', value: m.minPrice ? `${fmtMoney(m.minPrice)}–${fmtMoney(m.maxPrice)}` : '—' },
    { label: 'Avg Favorites', value: fmtNum(m.avgFavorites), sub: `${fmtNum(m.totalFavorites)} total` },
    { label: 'Avg Views', value: fmtNum(m.avgViews), sub: `${fmtNum(m.totalViews)} total` },
    { label: 'Competition', value: compLabel, sub: `Score: ${comp}/100`, color: compColor },
  ];
}

/* ── Table rendering ─────────────────────────────────────────────── */
function renderListingsTable(listings) {
  listingsTbody.innerHTML = listings.map(l => listingRow(l)).join('');
  attachDetailButtons(listingsTbody);
}

function listingRow(l) {
  const thumb = l.images && l.images.length
    ? `<img class="listing-thumb" src="${esc(l.images[0].url_75x75)}" alt="" loading="lazy">`
    : `<div class="listing-thumb" style="background:#EEE"></div>`;
  const comp = l.competitionScore || 0;
  const compColor = comp < 30 ? '#1A7340' : comp < 60 ? '#B7791F' : '#C0392B';
  const compLabel = comp < 30 ? 'Low' : comp < 60 ? 'Med' : 'High';

  return `<tr>
    <td>
      <div class="listing-cell">
        ${thumb}
        <span class="listing-title">${esc(l.title)}</span>
      </div>
    </td>
    <td>${l.price != null ? fmtMoney(l.price) : '—'}</td>
    <td>${fmtNum(l.views)}</td>
    <td>${fmtNum(l.favorites)}</td>
    <td>${l.engagementRate != null ? l.engagementRate + '%' : '—'}</td>
    <td>
      <div class="comp-bar-wrap">
        <div class="comp-bar"><div class="comp-bar-fill" style="width:${comp}%;background:${compColor}"></div></div>
        <span class="comp-label" style="color:${compColor}">${compLabel}</span>
      </div>
    </td>
    <td>
      ${l.shop_id
        ? `<button class="btn-detail shop-btn" data-shop="${esc(l.shop_id)}" data-listing-shop="true">Shop ↗</button>`
        : '—'}
    </td>
    <td class="text-muted">${l.agedays != null ? fmtAge(l.agedays) : '—'}</td>
    <td><button class="btn-detail" data-id="${l.listing_id}">Details</button></td>
  </tr>`;
}

function attachDetailButtons(tbody) {
  tbody.querySelectorAll('.btn-detail[data-id]').forEach(btn => {
    btn.addEventListener('click', () => openListingModal(btn.dataset.id));
  });
  tbody.querySelectorAll('.btn-detail[data-listing-shop]').forEach(btn => {
    btn.addEventListener('click', () => openShopById(btn.dataset.shop));
  });
}

/* ── Column sorting ─────────────────────────────────────────────── */
document.querySelectorAll('#listings-table thead th.sortable').forEach(th => {
  th.addEventListener('click', () => {
    const col = th.dataset.col;
    if (state.sortCol === col) {
      state.sortDir = state.sortDir === 'desc' ? 'asc' : 'desc';
    } else {
      state.sortCol = col;
      state.sortDir = 'desc';
    }
    // Update header classes
    document.querySelectorAll('#listings-table thead th').forEach(h => {
      h.classList.remove('sort-asc', 'sort-desc');
    });
    th.classList.add(state.sortDir === 'asc' ? 'sort-asc' : 'sort-desc');

    const sorted = [...state.listings].sort((a, b) => {
      const av = a[col] != null ? Number(a[col]) : -1;
      const bv = b[col] != null ? Number(b[col]) : -1;
      return state.sortDir === 'asc' ? av - bv : bv - av;
    });
    renderListingsTable(sorted);
  });
});

/* ── Pagination ─────────────────────────────────────────────────── */
function updatePagination() {
  const total = state.totalResults;
  const page  = state.page;
  const size  = state.pageSize;
  const from  = page * size + 1;
  const to    = Math.min(from + size - 1, total);
  resultCount.textContent = `Showing ${from}–${to} of ${fmtNum(total)} listings`;
  pageInfo.textContent    = `Page ${page + 1} of ${Math.ceil(total / size)}`;
  prevPage.disabled = page === 0;
  nextPage.disabled = to >= total;
}

/* ── Listing detail modal ────────────────────────────────────────── */
async function openListingModal(id) {
  showLoading('Loading listing details...');
  try {
    const l = await apiFetch(`/api/listing/${id}`);
    renderModal(l);
    modalOverlay.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  } catch (err) {
    showToast(err.message);
  } finally {
    hideLoading();
  }
}

function renderModal(l) {
  const images = l.images || [];
  const imgHtml = images.slice(0, 6).map((img, i) =>
    `<img class="modal-img" src="${esc(i === 0 ? img.url_570xN || img.url_75x75 : img.url_75x75)}" alt="" loading="${i === 0 ? 'eager' : 'lazy'}">`
  ).join('');

  const shop = l.shop;
  const shopHtml = shop ? `
    <div class="modal-section">
      <h3>Shop</h3>
      <div class="modal-shop-mini">
        ${shop.avatar_src
          ? `<img src="${esc(shop.avatar_src)}" class="shop-avatar" style="width:44px;height:44px" alt="">`
          : `<div class="shop-avatar-placeholder" style="width:44px;height:44px;font-size:18px">${(shop.shop_name||'?')[0].toUpperCase()}</div>`}
        <div class="shop-mini-info">
          <div class="shop-mini-name">${esc(shop.shop_name)}</div>
          <div class="shop-mini-meta">
            ${shop.total_sales ? fmtNum(shop.total_sales) + ' sales' : ''}
            ${shop.active_listings ? ' · ' + fmtNum(shop.active_listings) + ' listings' : ''}
            ${shop.review_average ? ' · ★ ' + shop.review_average : ''}
          </div>
        </div>
        <button class="btn-shop-analyze" data-shop-name="${esc(shop.shop_name)}">Analyze Shop</button>
      </div>
    </div>` : '';

  const tagsHtml = l.tags && l.tags.length
    ? `<div class="modal-section"><h3>Tags</h3><div class="tags-wrap">${l.tags.map(t => `<span class="tag">${esc(t)}</span>`).join('')}</div></div>`
    : '';

  const descHtml = l.description
    ? `<div class="modal-section"><h3>Description</h3><p style="font-size:13px;color:var(--muted);line-height:1.7">${esc(l.description).slice(0, 500)}${l.description.length > 500 ? '…' : ''}</p></div>`
    : '';

  const comp = l.competitionScore || 0;
  const compLabel = comp < 30 ? 'Low' : comp < 60 ? 'Medium' : 'High';
  const compColor = comp < 30 ? '#1A7340' : comp < 60 ? '#B7791F' : '#C0392B';

  modalContent.innerHTML = `
    <div class="modal-body">
      ${images.length ? `<div class="modal-images">${imgHtml}</div>` : ''}
      <div class="modal-title">${esc(l.title)}</div>
      <div class="modal-price">${l.price != null ? fmtMoney(l.price) : '—'} <span style="font-size:14px;color:var(--muted);font-weight:400">${l.currency || 'USD'}</span></div>
      <div class="modal-stats">
        <div class="modal-stat"><div class="ms-label">Views</div><div class="ms-value">${fmtNum(l.views)}</div></div>
        <div class="modal-stat"><div class="ms-label">Favorites</div><div class="ms-value">${fmtNum(l.favorites)}</div></div>
        <div class="modal-stat"><div class="ms-label">Eng. Rate</div><div class="ms-value">${l.engagementRate != null ? l.engagementRate + '%' : '—'}</div></div>
        <div class="modal-stat"><div class="ms-label">Daily Views</div><div class="ms-value">${l.dailyViews != null ? l.dailyViews : '—'}</div></div>
        <div class="modal-stat"><div class="ms-label">Quantity</div><div class="ms-value">${l.quantity != null ? l.quantity : '—'}</div></div>
        <div class="modal-stat"><div class="ms-label">Age</div><div class="ms-value">${l.agedays != null ? fmtAge(l.agedays) : '—'}</div></div>
        <div class="modal-stat"><div class="ms-label">Competition</div><div class="ms-value" style="color:${compColor}">${compLabel}</div></div>
        ${shop && shop.avgMonthlySales ? `<div class="modal-stat"><div class="ms-label">Shop Mo. Sales</div><div class="ms-value">${shop.avgMonthlySales}</div></div>` : ''}
      </div>
      ${shopHtml}
      ${tagsHtml}
      ${descHtml}
      <div style="margin-top:20px">
        <a href="${esc(l.url || `https://www.etsy.com/listing/${l.listing_id}`)}" target="_blank" rel="noopener" class="btn-primary" style="text-decoration:none;display:inline-flex">
          View on Etsy ↗
        </a>
      </div>
    </div>`;

  // Attach shop analyze button
  modalContent.querySelectorAll('.btn-shop-analyze').forEach(btn => {
    btn.addEventListener('click', () => {
      closeModal();
      analyzeShop(btn.dataset.shopName);
    });
  });
}

modalClose.addEventListener('click', closeModal);
modalOverlay.addEventListener('click', e => { if (e.target === modalOverlay) closeModal(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });

function closeModal() {
  modalOverlay.classList.add('hidden');
  document.body.style.overflow = '';
}

/* ── Shop analysis ─────────────────────────────────────────────── */
shopForm.addEventListener('submit', async e => {
  e.preventDefault();
  const name = shopInput.value.trim();
  if (!name) return;
  await analyzeShop(name);
});

async function analyzeShop(name) {
  // Switch to shop view
  document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  document.querySelector('.nav-btn[data-view="shop"]').classList.add('active');
  $('view-shop').classList.add('active');
  shopInput.value = name;

  showLoading(`Analyzing shop "${name}"...`);
  try {
    const data = await apiFetch(`/api/shop/${encodeURIComponent(name)}`);
    renderShopProfile(data);
    renderMetrics(shopMetrics, buildShopMetricCards(data));
    renderShopListings(data.listings || []);
    shopListCount.textContent = `${fmtNum((data.listings || []).length)} active listings`;
    shopResults.classList.remove('hidden');
  } catch (err) {
    showToast(`Could not load shop "${name}": ${err.message}`);
  } finally {
    hideLoading();
  }
}

async function openShopById(shopId) {
  showLoading('Loading shop...');
  try {
    // First get shop details to find the name, then analyze
    const data = await apiFetch(`/api/shop/${encodeURIComponent(shopId)}`);
    hideLoading();
    await analyzeShop(data.shop_name || shopId);
  } catch (err) {
    hideLoading();
    showToast(err.message);
  }
}

function renderShopProfile(s) {
  const avatar = s.avatar_src
    ? `<img src="${esc(s.avatar_src)}" class="shop-avatar" alt="">`
    : `<div class="shop-avatar-placeholder">${(s.shop_name || '?')[0].toUpperCase()}</div>`;

  const stars = s.review_average
    ? '★'.repeat(Math.round(s.review_average)) + '☆'.repeat(5 - Math.round(s.review_average))
    : '';

  shopProfile.innerHTML = `
    <div class="shop-profile-card">
      ${avatar}
      <div class="shop-info">
        <h2><a href="${esc(s.url || `https://www.etsy.com/shop/${s.shop_name}`)}" target="_blank" rel="noopener">${esc(s.shop_name)}</a></h2>
        ${s.title ? `<div style="font-size:13px;color:var(--muted)">${esc(s.title)}</div>` : ''}
        <div class="shop-meta">
          ${s.ageMonths ? `Est. ${fmtAge(s.ageMonths * 30)} ago` : ''}
          ${s.is_vacation ? ' · <span style="color:#C0392B">On Vacation</span>' : ''}
        </div>
        <div class="shop-stats">
          <div class="shop-stat"><div class="val">${fmtNum(s.total_sales)}</div><div class="lbl">Total Sales</div></div>
          <div class="shop-stat"><div class="val">${fmtNum(s.active_listings)}</div><div class="lbl">Listings</div></div>
          ${s.avgMonthlySales ? `<div class="shop-stat"><div class="val">${s.avgMonthlySales}</div><div class="lbl">Mo. Sales Est.</div></div>` : ''}
          ${s.review_average ? `<div class="shop-stat"><div class="val" style="color:#B7791F">${s.review_average.toFixed(1)}</div><div class="lbl">Avg Rating</div></div>` : ''}
          ${s.num_favorers ? `<div class="shop-stat"><div class="val">${fmtNum(s.num_favorers)}</div><div class="lbl">Admirers</div></div>` : ''}
        </div>
      </div>
    </div>`;
}

function buildShopMetricCards(s) {
  const listings = s.listings || [];
  const lm = s.listingMetrics || {};
  return [
    { label: 'Total Sales', value: fmtNum(s.total_sales) },
    { label: 'Monthly Sales', value: s.avgMonthlySales || '—', sub: 'estimate' },
    { label: 'Active Listings', value: fmtNum(s.active_listings) },
    { label: 'Avg Listing Price', value: lm.avgPrice ? fmtMoney(lm.avgPrice) : '—' },
    { label: 'Total Views', value: fmtNum(lm.totalViews) },
    { label: 'Total Favorites', value: fmtNum(lm.totalFavorites) },
    { label: 'Digital Listings', value: fmtNum(s.digital_listing_count || 0) },
    { label: 'Shop Age', value: s.ageMonths ? Math.round(s.ageMonths / 12) + 'y' : '—', sub: s.ageMonths ? `${s.ageMonths} months` : '' },
  ];
}

function renderShopListings(listings) {
  shopTbody.innerHTML = listings.map(l => {
    const thumb = l.images && l.images.length
      ? `<img class="listing-thumb" src="${esc(l.images[0].url_75x75)}" alt="" loading="lazy">`
      : `<div class="listing-thumb" style="background:#EEE"></div>`;
    return `<tr>
      <td><div class="listing-cell">${thumb}<span class="listing-title">${esc(l.title)}</span></div></td>
      <td>${l.price != null ? fmtMoney(l.price) : '—'}</td>
      <td>${fmtNum(l.views)}</td>
      <td>${fmtNum(l.favorites)}</td>
      <td>${l.engagementRate != null ? l.engagementRate + '%' : '—'}</td>
      <td>${l.dailyViews != null ? l.dailyViews : '—'}</td>
      <td class="text-muted">${l.agedays != null ? fmtAge(l.agedays) : '—'}</td>
      <td><button class="btn-detail" data-id="${l.listing_id}">Details</button></td>
    </tr>`;
  }).join('');
  attachDetailButtons(shopTbody);
}

/* ── Metrics renderer ────────────────────────────────────────────── */
function renderMetrics(container, cards) {
  container.innerHTML = cards.map(c => `
    <div class="metric-card">
      <div class="metric-label">${c.label}</div>
      <div class="metric-value" ${c.color ? `style="color:${c.color}"` : ''}>${c.value}</div>
      ${c.sub ? `<div class="metric-sub">${c.sub}</div>` : ''}
    </div>`).join('');
}

/* ── API helper ──────────────────────────────────────────────────── */
async function apiFetch(url) {
  const res = await fetch(url);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

/* ── Loading / Toast ─────────────────────────────────────────────── */
let toastTimer;
function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.add('hidden'), 5000);
}

function showLoading(msg = 'Loading...') {
  loadingMsg.textContent = msg;
  loadingEl.classList.remove('hidden');
}

function hideLoading() {
  loadingEl.classList.add('hidden');
}

/* ── Formatters ─────────────────────────────────────────────────── */
function fmtMoney(v, currency = 'USD') {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency, minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(v);
}

function fmtNum(v) {
  if (v == null || v === '') return '0';
  const n = Number(v);
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + 'M';
  if (n >= 10_000) return (n / 1_000).toFixed(1) + 'K';
  return new Intl.NumberFormat('en-US').format(n);
}

function fmtAge(days) {
  if (days < 30) return `${days}d`;
  if (days < 365) return `${Math.round(days / 30)}mo`;
  return `${(days / 365).toFixed(1)}y`;
}

function esc(str) {
  if (str == null) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/* ── Boot ────────────────────────────────────────────────────────── */
initAuth();
