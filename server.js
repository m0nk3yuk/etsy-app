require('dotenv').config();
const express = require('express');
const fetch = require('node-fetch');
const compression = require('compression');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const ETSY_API_KEY = process.env.ETSY_API_KEY;
const ETSY_BASE = 'https://openapi.etsy.com/v3';

app.use(compression());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ─── Etsy API helper ───────────────────────────────────────────────────────────
async function etsyGet(path, params = {}) {
  if (!ETSY_API_KEY) throw new Error('ETSY_API_KEY is not configured');
  const url = new URL(ETSY_BASE + path);
  Object.entries(params).forEach(([k, v]) => v != null && url.searchParams.set(k, v));
  const res = await fetch(url.toString(), {
    headers: { 'x-api-key': ETSY_API_KEY }
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Etsy API ${res.status}: ${body}`);
  }
  return res.json();
}

// ─── Routes ───────────────────────────────────────────────────────────────────

// Keyword research: search active listings
app.get('/api/search', async (req, res) => {
  try {
    const { q, limit = 100, offset = 0, sort_on, min_price, max_price } = req.query;
    if (!q) return res.status(400).json({ error: 'Query parameter "q" is required' });

    const params = {
      keywords: q,
      limit: Math.min(Number(limit), 100),
      offset: Number(offset),
      sort_on: sort_on || 'score',
      sort_order: 'desc',
    };
    if (min_price) params.min_price = min_price;
    if (max_price) params.max_price = max_price;

    const data = await etsyGet('/application/listings/active', params);

    // Enrich with computed metrics
    const listings = data.results.map(l => enrichListing(l));
    const metrics = computeSearchMetrics(listings);

    res.json({ listings, metrics, total: data.count, params: { q, limit: params.limit, offset: params.offset } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get single listing detail (with shop info)
app.get('/api/listing/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const [listing, images] = await Promise.all([
      etsyGet(`/application/listings/${id}`),
      etsyGet(`/application/listings/${id}/images`).catch(() => ({ results: [] }))
    ]);

    // Fetch shop info in parallel
    const shop = await etsyGet(`/application/shops/${listing.shop_id}`).catch(() => null);

    const enriched = enrichListing(listing);
    enriched.images = images.results || [];
    enriched.shop = shop ? enrichShop(shop) : null;

    res.json(enriched);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Shop analysis
app.get('/api/shop/:shopName', async (req, res) => {
  try {
    const { shopName } = req.params;
    const shop = await etsyGet(`/application/shops/${shopName}`);
    const listingsData = await etsyGet(`/application/shops/${shop.shop_id}/listings/active`, {
      limit: 100,
      sort_on: 'score',
      sort_order: 'desc'
    });

    const listings = listingsData.results.map(l => enrichListing(l));
    const shopMetrics = enrichShop(shop);
    shopMetrics.listings = listings;
    shopMetrics.listingMetrics = computeSearchMetrics(listings);

    res.json(shopMetrics);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Shop listings (pagination)
app.get('/api/shop/:shopName/listings', async (req, res) => {
  try {
    const { shopName } = req.params;
    const { limit = 100, offset = 0 } = req.query;
    const shop = await etsyGet(`/application/shops/${shopName}`);
    const data = await etsyGet(`/application/shops/${shop.shop_id}/listings/active`, {
      limit: Math.min(Number(limit), 100),
      offset: Number(offset),
      sort_on: 'score',
      sort_order: 'desc'
    });
    res.json({ listings: data.results.map(enrichListing), total: data.count });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Enrichment helpers ────────────────────────────────────────────────────────

function enrichListing(l) {
  const now = Date.now() / 1000;
  const createdAt = l.creation_timestamp || l.original_creation_timestamp || 0;
  const agedays = createdAt ? Math.max(1, Math.round((now - createdAt) / 86400)) : null;

  const price = l.price
    ? parseFloat(l.price.amount) / parseFloat(l.price.divisor)
    : null;

  const views = l.views || 0;
  const favorites = l.num_favorers || 0;

  // Engagement rate: favorites / views
  const engagementRate = views > 0 ? ((favorites / views) * 100).toFixed(2) : null;

  // Daily views estimate
  const dailyViews = agedays ? (views / agedays).toFixed(1) : null;

  // Competition score (0-100): lower favorites+price competition = easier
  // Using sqrt scale so it doesn't saturate too quickly
  const competitionScore = computeListingCompetition(favorites, views);

  return {
    listing_id: l.listing_id,
    title: l.title,
    description: (l.description || '').slice(0, 500),
    price,
    currency: l.price?.currency_code || 'USD',
    quantity: l.quantity,
    views,
    favorites,
    engagementRate,
    dailyViews,
    competitionScore,
    agedays,
    tags: l.tags || [],
    taxonomy_id: l.taxonomy_id,
    taxonomy_path: l.taxonomy_path || [],
    shop_id: l.shop_id,
    url: l.url,
    images: l.images || [],
    state: l.state,
    creation_timestamp: l.creation_timestamp,
    updated_timestamp: l.last_modified_timestamp,
  };
}

function enrichShop(s) {
  const now = Date.now() / 1000;
  const createdAt = s.create_date || 0;
  const ageMonths = createdAt ? Math.max(1, Math.round((now - createdAt) / (86400 * 30))) : null;
  const totalSales = s.transaction_sold_count || 0;
  const avgMonthlySales = ageMonths ? (totalSales / ageMonths).toFixed(1) : null;

  return {
    shop_id: s.shop_id,
    shop_name: s.shop_name,
    title: s.title,
    announcement: (s.announcement || '').slice(0, 300),
    avatar_src: s.icon_url_fullxfull || null,
    url: s.url,
    total_sales: totalSales,
    active_listings: s.listing_active_count || 0,
    review_average: s.review_average || null,
    review_count: s.num_favorers || s.review_count || null,
    ageMonths,
    avgMonthlySales,
    create_date: s.create_date,
    currency_code: s.currency_code || 'USD',
    is_vacation: s.is_vacation || false,
    digital_listing_count: s.digital_listing_count || 0,
    num_favorers: s.num_favorers || 0,
  };
}

function computeListingCompetition(favorites, views) {
  // Scale: 0 = no competition, 100 = highly competitive
  const favScore = Math.min(100, Math.sqrt(favorites) * 5);
  const viewScore = Math.min(100, Math.log10(Math.max(1, views)) * 20);
  return Math.round((favScore * 0.7 + viewScore * 0.3));
}

function computeSearchMetrics(listings) {
  if (!listings.length) return {};
  const prices = listings.map(l => l.price).filter(p => p != null && p > 0);
  const favs = listings.map(l => l.favorites);
  const views = listings.map(l => l.views);

  return {
    totalListings: listings.length,
    avgPrice: prices.length ? avg(prices).toFixed(2) : null,
    medianPrice: prices.length ? median(prices).toFixed(2) : null,
    minPrice: prices.length ? Math.min(...prices).toFixed(2) : null,
    maxPrice: prices.length ? Math.max(...prices).toFixed(2) : null,
    avgFavorites: avg(favs).toFixed(0),
    totalFavorites: favs.reduce((a, b) => a + b, 0),
    avgViews: avg(views).toFixed(0),
    totalViews: views.reduce((a, b) => a + b, 0),
    competitionScore: Math.round(avg(listings.map(l => l.competitionScore))),
  };
}

const avg = arr => arr.reduce((a, b) => a + b, 0) / arr.length;
const median = arr => {
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// ─── Start ────────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`Etsy Analytics running on http://localhost:${PORT}`);
  if (!ETSY_API_KEY) console.warn('WARNING: ETSY_API_KEY not set – API calls will fail');
});
