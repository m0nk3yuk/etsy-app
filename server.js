require('dotenv').config();
const express = require('express');
const fetch = require('node-fetch');
const compression = require('compression');
const session = require('express-session');
const crypto = require('crypto');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

// Etsy OAuth 2.0 config — keystring = client_id (same credential, different usage)
const CLIENT_ID    = process.env.ETSY_CLIENT_ID || process.env.ETSY_API_KEY;
const REDIRECT_URI = process.env.ETSY_REDIRECT_URI || `http://localhost:${PORT}/auth/callback`;
const SCOPES       = 'listings_r shops_r';

const ETSY_AUTH_URL  = 'https://www.etsy.com/oauth/connect';
const ETSY_TOKEN_URL = 'https://api.etsy.com/v3/public/oauth/token';
const ETSY_BASE      = 'https://openapi.etsy.com/v3';

// ─── Middleware ───────────────────────────────────────────────────────────────
app.use(compression());
app.use(express.json());
app.use(session({
  secret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
  resave: false,
  saveUninitialized: false,
  cookie: { secure: false, httpOnly: true, maxAge: 7 * 24 * 60 * 60 * 1000 },
}));
app.use(express.static(path.join(__dirname, 'public')));

// ─── PKCE helpers ─────────────────────────────────────────────────────────────
function generateCodeVerifier() {
  return crypto.randomBytes(32).toString('base64url');
}

function generateCodeChallenge(verifier) {
  return crypto.createHash('sha256').update(verifier).digest('base64url');
}

// ─── Token management ─────────────────────────────────────────────────────────
function isTokenExpired(session) {
  if (!session.tokenExpiry) return true;
  return Date.now() >= session.tokenExpiry - 60_000; // 1 min buffer
}

async function refreshAccessToken(req) {
  if (!req.session.refreshToken) throw new Error('No refresh token available');

  const res = await fetch(ETSY_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type:    'refresh_token',
      client_id:     CLIENT_ID,
      refresh_token: req.session.refreshToken,
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    req.session.destroy(() => {});
    throw new Error(`Token refresh failed (${res.status}): ${body}`);
  }

  const data = await res.json();
  req.session.accessToken  = data.access_token;
  req.session.refreshToken = data.refresh_token || req.session.refreshToken;
  req.session.tokenExpiry  = Date.now() + data.expires_in * 1000;
  return data.access_token;
}

// ─── Etsy API helper ──────────────────────────────────────────────────────────
async function etsyGet(apiPath, params = {}, req = null) {
  if (!CLIENT_ID) throw new Error('ETSY_CLIENT_ID is not configured');

  const url = new URL(ETSY_BASE + apiPath);
  Object.entries(params).forEach(([k, v]) => v != null && url.searchParams.set(k, v));

  // Build auth headers — always need x-api-key; add Bearer if we have a token
  const headers = { 'x-api-key': CLIENT_ID };

  if (req && req.session.accessToken) {
    if (isTokenExpired(req.session)) {
      await refreshAccessToken(req);
    }
    headers['Authorization'] = `Bearer ${req.session.accessToken}`;
  }

  const res = await fetch(url.toString(), { headers });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Etsy API ${res.status}: ${body}`);
  }
  return res.json();
}

// ─── OAuth routes ─────────────────────────────────────────────────────────────

// GET /auth/debug  → show config state without exposing secrets (dev helper)
app.get('/auth/debug', (req, res) => {
  const clientIdSet = !!CLIENT_ID;
  const clientIdPreview = CLIENT_ID
    ? CLIENT_ID.slice(0, 6) + '…' + CLIENT_ID.slice(-4)
    : '(not set)';
  res.json({
    clientIdSet,
    clientIdPreview,
    redirectUri: REDIRECT_URI,
    scopes: SCOPES,
    authUrl: clientIdSet
      ? `${ETSY_AUTH_URL}?response_type=code&client_id=${CLIENT_ID}&redirect_uri=${encodeURIComponent(REDIRECT_URI)}&scope=${encodeURIComponent(SCOPES)}&code_challenge_method=S256&code_challenge=<generated>&state=<generated>`
      : null,
    tip: 'The redirect_uri above MUST be listed verbatim under "Callback URLs" in your Etsy app settings.',
  });
});

// GET /auth/login  → redirect to Etsy authorization page
app.get('/auth/login', (req, res) => {
  if (!CLIENT_ID) return res.status(500).send('ETSY_CLIENT_ID not configured — add it to .env');

  const codeVerifier  = generateCodeVerifier();
  const codeChallenge = generateCodeChallenge(codeVerifier);
  const state         = crypto.randomBytes(16).toString('hex');

  // Store in session for callback verification
  req.session.oauthState        = state;
  req.session.oauthCodeVerifier = codeVerifier;

  const params = new URLSearchParams({
    response_type:          'code',
    client_id:              CLIENT_ID,
    redirect_uri:           REDIRECT_URI,
    scope:                  SCOPES,
    state,
    code_challenge:         codeChallenge,
    code_challenge_method:  'S256',
  });

  res.redirect(`${ETSY_AUTH_URL}?${params}`);
});

// GET /auth/callback  → exchange code for tokens
app.get('/auth/callback', async (req, res) => {
  const { code, state, error } = req.query;

  if (error) return res.redirect('/?auth=error&reason=' + encodeURIComponent(error));

  if (!state || state !== req.session.oauthState) {
    return res.redirect('/?auth=error&reason=state_mismatch');
  }

  const codeVerifier = req.session.oauthCodeVerifier;
  delete req.session.oauthState;
  delete req.session.oauthCodeVerifier;

  try {
    const tokenRes = await fetch(ETSY_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type:    'authorization_code',
        client_id:     CLIENT_ID,
        redirect_uri:  REDIRECT_URI,
        code,
        code_verifier: codeVerifier,
      }),
    });

    if (!tokenRes.ok) {
      const body = await tokenRes.text();
      throw new Error(`Token exchange failed (${tokenRes.status}): ${body}`);
    }

    const tokens = await tokenRes.json();
    req.session.accessToken  = tokens.access_token;
    req.session.refreshToken = tokens.refresh_token;
    req.session.tokenExpiry  = Date.now() + tokens.expires_in * 1000;

    // Fetch authenticated user's shop info
    try {
      const me = await etsyGet('/application/users/me', {}, req);
      req.session.userId = me.user_id;
    } catch (_) { /* non-critical */ }

    res.redirect('/?auth=success');
  } catch (err) {
    console.error('OAuth callback error:', err.message);
    res.redirect('/?auth=error&reason=' + encodeURIComponent(err.message));
  }
});

// GET /auth/logout
app.get('/auth/logout', (req, res) => {
  req.session.destroy(() => res.redirect('/'));
});

// GET /auth/status  → returns current auth state for the frontend
app.get('/auth/status', (req, res) => {
  res.json({
    authenticated: !!(req.session.accessToken && !isTokenExpired(req.session)),
    hasClientId: !!CLIENT_ID,
  });
});

// ─── API routes ───────────────────────────────────────────────────────────────

app.get('/api/search', async (req, res) => {
  try {
    const { q, limit = 100, offset = 0, sort_on, min_price, max_price } = req.query;
    if (!q) return res.status(400).json({ error: 'Query parameter "q" is required' });

    const params = {
      keywords:   q,
      limit:      Math.min(Number(limit), 100),
      offset:     Number(offset),
      sort_on:    sort_on || 'score',
      sort_order: 'desc',
    };
    if (min_price) params.min_price = min_price;
    if (max_price) params.max_price = max_price;

    const data     = await etsyGet('/application/listings/active', params, req);
    const listings = data.results.map(l => enrichListing(l));
    const metrics  = computeSearchMetrics(listings);

    res.json({ listings, metrics, total: data.count, params: { q, limit: params.limit, offset: params.offset } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/listing/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const [listing, images] = await Promise.all([
      etsyGet(`/application/listings/${id}`, {}, req),
      etsyGet(`/application/listings/${id}/images`, {}, req).catch(() => ({ results: [] })),
    ]);

    const shop     = await etsyGet(`/application/shops/${listing.shop_id}`, {}, req).catch(() => null);
    const enriched = enrichListing(listing);
    enriched.images = images.results || [];
    enriched.shop   = shop ? enrichShop(shop) : null;

    res.json(enriched);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/shop/:shopName', async (req, res) => {
  try {
    const { shopName } = req.params;
    const shop         = await etsyGet(`/application/shops/${shopName}`, {}, req);
    const listingsData = await etsyGet(`/application/shops/${shop.shop_id}/listings/active`, {
      limit: 100, sort_on: 'score', sort_order: 'desc',
    }, req);

    const listings   = listingsData.results.map(l => enrichListing(l));
    const shopMetrics = enrichShop(shop);
    shopMetrics.listings       = listings;
    shopMetrics.listingMetrics = computeSearchMetrics(listings);

    res.json(shopMetrics);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/shop/:shopName/listings', async (req, res) => {
  try {
    const { shopName } = req.params;
    const { limit = 100, offset = 0 } = req.query;
    const shop = await etsyGet(`/application/shops/${shopName}`, {}, req);
    const data = await etsyGet(`/application/shops/${shop.shop_id}/listings/active`, {
      limit: Math.min(Number(limit), 100),
      offset: Number(offset),
      sort_on: 'score',
      sort_order: 'desc',
    }, req);
    res.json({ listings: data.results.map(enrichListing), total: data.count });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Enrichment helpers ────────────────────────────────────────────────────────

function enrichListing(l) {
  const now      = Date.now() / 1000;
  const createdAt = l.creation_timestamp || l.original_creation_timestamp || 0;
  const agedays  = createdAt ? Math.max(1, Math.round((now - createdAt) / 86400)) : null;

  const price    = l.price ? parseFloat(l.price.amount) / parseFloat(l.price.divisor) : null;
  const views    = l.views || 0;
  const favorites = l.num_favorers || 0;

  return {
    listing_id:       l.listing_id,
    title:            l.title,
    description:      (l.description || '').slice(0, 500),
    price,
    currency:         l.price?.currency_code || 'USD',
    quantity:         l.quantity,
    views,
    favorites,
    engagementRate:   views > 0 ? ((favorites / views) * 100).toFixed(2) : null,
    dailyViews:       agedays ? (views / agedays).toFixed(1) : null,
    competitionScore: computeListingCompetition(favorites, views),
    agedays,
    tags:             l.tags || [],
    taxonomy_id:      l.taxonomy_id,
    taxonomy_path:    l.taxonomy_path || [],
    shop_id:          l.shop_id,
    url:              l.url,
    images:           l.images || [],
    state:            l.state,
    creation_timestamp: l.creation_timestamp,
    updated_timestamp:  l.last_modified_timestamp,
  };
}

function enrichShop(s) {
  const now       = Date.now() / 1000;
  const createdAt = s.create_date || 0;
  const ageMonths = createdAt ? Math.max(1, Math.round((now - createdAt) / (86400 * 30))) : null;
  const totalSales = s.transaction_sold_count || 0;

  return {
    shop_id:              s.shop_id,
    shop_name:            s.shop_name,
    title:                s.title,
    announcement:         (s.announcement || '').slice(0, 300),
    avatar_src:           s.icon_url_fullxfull || null,
    url:                  s.url,
    total_sales:          totalSales,
    active_listings:      s.listing_active_count || 0,
    review_average:       s.review_average || null,
    review_count:         s.review_count || null,
    ageMonths,
    avgMonthlySales:      ageMonths ? (totalSales / ageMonths).toFixed(1) : null,
    create_date:          s.create_date,
    currency_code:        s.currency_code || 'USD',
    is_vacation:          s.is_vacation || false,
    digital_listing_count: s.digital_listing_count || 0,
    num_favorers:         s.num_favorers || 0,
  };
}

function computeListingCompetition(favorites, views) {
  const favScore  = Math.min(100, Math.sqrt(favorites) * 5);
  const viewScore = Math.min(100, Math.log10(Math.max(1, views)) * 20);
  return Math.round(favScore * 0.7 + viewScore * 0.3);
}

function computeSearchMetrics(listings) {
  if (!listings.length) return {};
  const prices = listings.map(l => l.price).filter(p => p != null && p > 0);
  const favs   = listings.map(l => l.favorites);
  const views  = listings.map(l => l.views);

  return {
    totalListings:    listings.length,
    avgPrice:         prices.length ? avg(prices).toFixed(2) : null,
    medianPrice:      prices.length ? median(prices).toFixed(2) : null,
    minPrice:         prices.length ? Math.min(...prices).toFixed(2) : null,
    maxPrice:         prices.length ? Math.max(...prices).toFixed(2) : null,
    avgFavorites:     avg(favs).toFixed(0),
    totalFavorites:   favs.reduce((a, b) => a + b, 0),
    avgViews:         avg(views).toFixed(0),
    totalViews:       views.reduce((a, b) => a + b, 0),
    competitionScore: Math.round(avg(listings.map(l => l.competitionScore))),
  };
}

const avg    = arr => arr.reduce((a, b) => a + b, 0) / arr.length;
const median = arr => {
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// ─── Start ────────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`Etsy Analytics running on http://localhost:${PORT}`);
  if (!CLIENT_ID) console.warn('WARNING: ETSY_CLIENT_ID not set – set it in .env');
});
