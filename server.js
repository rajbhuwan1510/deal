require('dotenv').config({ quiet: true });
const path = require('path');
const express = require('express');
const crypto = require('crypto');
const { MongoClient, ObjectId } = require('mongodb');

const {
  MONGO_URI,
  MONGO_DB = 'fs_graph',
  MONGO_COLLECTION = 'site_deals',
  CATALOG_COLLECTION = 'price_graph',
  SEARCH_API_URL = 'https://deals.flipshope.com/search',
  PORT = 3000,
  POLL_MINUTES = 5,
} = process.env;

if (!MONGO_URI) {
  console.error('MONGO_URI missing in .env');
  process.exit(1);
}

const POLL_MS = Number(POLL_MINUTES) * 60 * 1000;
const CACHE_SIZE = 600;
const PAGE_SIZE = 40;
const MIN_DEAL_SCORE = 75;

const STORES = {
  1: 'Flipkart', 2: 'Amazon', 6: 'Tata CLiQ', 7: 'Myntra',
  9: 'Ajio', 13: 'Croma', 14: 'JioMart', 15: 'Meesho',
};

// Product page on the store, built from pid, for catalog items that carry no url.
const STORE_URL = {
  1: (pid) => `https://www.flipkart.com/product/p/itme?pid=${encodeURIComponent(pid)}`,
  2: (pid) => `https://www.amazon.in/dp/${encodeURIComponent(pid)}`,
  6: (pid) => `https://www.tatacliq.com/p-${encodeURIComponent(String(pid).toLowerCase())}`,
  7: (pid) => `https://www.myntra.com/${encodeURIComponent(pid)}`,
  9: (pid) => `https://www.ajio.com/p/${encodeURIComponent(pid)}`,
  13: (pid) => `https://www.croma.com/p/${encodeURIComponent(pid)}`,
};
const storeUrl = (sid, pid) => (pid != null && STORE_URL[sid] ? STORE_URL[sid](pid) : null);

// Only the fields the UI needs.
const PROJECTION = {
  sid: 1, pid: 1, Time: 1, time: 1, title: 1, brand: 1, cat: 1, color: 1,
  imgurl: 1, all_imgurls: 1,
  price: 1, current_price: 1, mrp: 1, old_price: 1, discount: 1,
  rating: 1, rating_count: 1, inStock: 1, active: 1,
  price_insights: 1, graph_data: 1,
};

// Myntra URLs carry size placeholders: h_($height),q_($qualityPercentage),w_($width)
// Also upgrades http:// image URLs, which an HTTPS page (and app WebViews) would block.
function fixImg(url) {
  if (!url) return url;
  return url
    .replace(/^http:\/\//, 'https://')
    .replace('($height)', '720')
    .replace('($qualityPercentage)', '85')
    .replace('($width)', '540');
}

// Some scraped titles carry HTML entities (e.g. "Lay&#39;s").
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function decode(s) {
  if (!s || !s.includes('&')) return s;
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

function medianOf(nums) {
  if (!nums.length) return null;
  const s = nums.slice().sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}

/**
 * Computes a 0–100 dealScore from historical price, drop, savings, ratings, and freshness,
 * and decides whether the product qualifies as an actual deal.
 */
function evaluateDeal({ price, mrp, oldPrice, drop, rating, ratingCount, inStock, insights, history, active, time }) {
  const histPrices = (history || []).map((g) => g.p).filter((p) => typeof p === 'number' && p > 0);
  const medianPrice = histPrices.length >= 3 ? medianOf(histPrices) : null;

  if (!price || price <= 0 || !inStock) {
    return { medianPrice, dealScore: 0, isActualDeal: false };
  }

  // 1. Historical price advantage (0–40 pts)
  let histPts = 0;
  if (medianPrice && medianPrice > price) {
    const pctBelowMedian = (1 - price / medianPrice) * 100;
    histPts += Math.min(25, Math.round(pctBelowMedian * 0.625));
  }
  if (insights?.lowest_ever != null && price <= insights.lowest_ever) histPts += 15;
  else if (insights?.lowest_6m != null && price <= insights.lowest_6m) histPts += 10;
  else if (insights?.lowest_1m != null && price <= insights.lowest_1m) histPts += 5;

  // 2. Immediate drop & rupee savings (0–30 pts)
  const dropPts = Math.min(20, Math.round(Math.min(Math.max(drop || 0, 0), 70) * (20 / 70)));
  const realSave = Math.max(
    oldPrice && oldPrice > price ? oldPrice - price : 0,
    mrp && mrp > price ? (mrp - price) * 0.5 : 0,
  );
  const savePts = realSave > 0 ? Math.min(10, Math.round(Math.log10(realSave + 1) * 3.3)) : 0;

  // 3. Product quality & review trust (0–20 pts)
  const ratingPts = rating != null && rating >= 3.0
    ? Math.min(12, Math.max(0, Math.round((rating - 3.0) * 6)))
    : 0;
  const countPts = ratingCount > 0 ? Math.min(8, Math.round(Math.log10(ratingCount + 1) * 2.3)) : 0;

  // 4. Active status & freshness (0–10 pts)
  const activePts = active ? 5 : 0;
  const ageHours = time ? Math.max(0, (Date.now() - new Date(time).getTime()) / 36e5) : 999;
  const freshPts = ageHours < 24 ? Math.max(0, Math.round(5 * (1 - ageHours / 24))) : 0;

  const dealScore = Math.max(0, Math.min(100, histPts + dropPts + savePts + ratingPts + countPts + activePts + freshPts));

  // Hard gates to pick only top actual deals (active, proven rating, meaningful drop, at/near historical low)
  const isActive = !!active;
  const hasRealDrop = (drop || 0) >= 25 || (medianPrice != null && price <= medianPrice * 0.75);
  const atHistoricalLow =
    (insights?.lowest_ever != null && price <= insights.lowest_ever) ||
    (insights?.lowest_6m != null && price <= insights.lowest_6m);
  const belowTypical = medianPrice == null || price <= medianPrice * 0.85;
  const provenQuality = rating != null && rating >= 4.0 && (ratingCount || 0) >= 25;

  const isActualDeal = isActive && hasRealDrop && atHistoricalLow && belowTypical && provenQuality && dealScore >= MIN_DEAL_SCORE;
  return { medianPrice, dealScore, isActualDeal };
}

function shape(d) {
  const price = d.price ?? d.current_price;
  const offMrp = d.mrp && price && d.mrp > price ? Math.round((1 - price / d.mrp) * 100) : 0;
  const drop = d.discount ? Math.round(d.discount) : 0;
  const inStock = d.inStock === 1;
  const insights = d.price_insights || null;
  const history = (d.graph_data || []).map(g => ({ t: g.time, p: g.min_price }));
  const dealTime = d.Time || (d.time ? new Date(String(d.time).replace(' ', 'T') + '+05:30') : null);
  const { medianPrice, dealScore, isActualDeal } = evaluateDeal({
    price, mrp: d.mrp, oldPrice: d.old_price, drop,
    rating: d.rating, ratingCount: d.rating_count,
    inStock, insights, history, active: d.active === 1, time: dealTime,
  });
  return {
    id: String(d._id),
    sid: d.sid,
    pid: d.pid,
    store: STORES[d.sid] || `Store ${d.sid}`,
    time: dealTime,
    title: decode(d.title),
    brand: decode(d.brand),
    cat: decode(d.cat),
    color: d.color,
    img: fixImg(d.imgurl),
    imgs: (d.all_imgurls || []).map(fixImg),
    url: storeUrl(d.sid, d.pid),
    price,
    mrp: d.mrp,
    oldPrice: d.old_price,
    drop, // % drop vs previous price
    offMrp,
    rating: d.rating,
    ratingCount: d.rating_count,
    inStock,
    insights,
    history,
    medianPrice,
    dealScore,
    isActualDeal,
  };
}

/* ------------------------------------------------------------------ */
/* Search engine + catalog (price_graph)                               */
/* ------------------------------------------------------------------ */

const SEARCH_TTL_MS = 10 * 60 * 1000;
const searchCache = new Map(); // title -> { at, ids }

// POST {job_id, title} -> [{_id, score}] (unsorted). Returns ids of good matches, best first.
async function searchEngine(title) {
  const key = title.trim().toLowerCase();
  const hit = searchCache.get(key);
  if (hit && Date.now() - hit.at < SEARCH_TTL_MS) return hit.ids;

  const res = await fetch(SEARCH_API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ job_id: `dp-${crypto.randomUUID()}`, title }),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`search api HTTP ${res.status}`);
  const body = await res.json();
  const sorted = (body.similar_products || [])
    .filter((s) => s && s._id && ObjectId.isValid(s._id))
    .sort((a, b) => b.score - a.score);
  // Scores of 0 / 0.5 are filler matches; anything above 1 is a real match.
  // (No "relative to best" cut: for similar products the item itself scores far above the rest.)
  const ids = sorted.filter((s) => s.score > 1).map((s) => s._id);

  searchCache.set(key, { at: Date.now(), ids });
  if (searchCache.size > 500) searchCache.delete(searchCache.keys().next().value);
  return ids;
}

const CATALOG_PROJECTION = {
  pid: 1, sid: 1, title: 1, brand: 1, cat: 1, color: 1, imgurl: 1, all_imgurls: 1,
  price: 1, mrp: 1, stock: 1, rating: 1, rating_count: 1, url: 1, lp_time: 1, data: 1,
};

// price_graph.data = { "YYYY-MM-DD": { "0": lowest, "1": highest } }
function historyFromData(data) {
  const days = Object.keys(data || {}).sort();
  const pts = days.map((t) => ({ t, p: data[t] && (data[t][0] ?? data[t]['0']) })).filter((x) => x.p != null);
  if (!pts.length) return { history: [], insights: null };
  const since = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
  const minFrom = (from) => {
    const v = pts.filter((x) => x.t >= from).map((x) => x.p);
    return v.length ? Math.min(...v) : null;
  };
  return {
    history: pts.slice(-90),
    insights: {
      lowest_ever: Math.min(...pts.map((x) => x.p)),
      lowest_6m: minFrom(since(180)),
      lowest_1m: minFrom(since(30)),
    },
  };
}

function shapeCatalog(p, deal) {
  const { history, insights } = historyFromData(p.data);
  const price = p.price;
  // Previous different price, to show "dropped x% from ₹y".
  let oldPrice = null;
  for (let i = history.length - 1; i >= 0; i--) if (history[i].p !== price) { oldPrice = history[i].p; break; }
  const drop = oldPrice && price < oldPrice ? Math.round((1 - price / oldPrice) * 100) : 0;
  const offMrp = p.mrp && price && p.mrp > price ? Math.round((1 - price / p.mrp) * 100) : 0;
  const inStock = p.stock === 1;
  const active = !!(deal && deal.active === 1);
  const { medianPrice, dealScore, isActualDeal } = evaluateDeal({
    price, mrp: p.mrp, oldPrice, drop,
    rating: p.rating, ratingCount: p.rating_count,
    inStock, insights, history, active, time: p.lp_time,
  });
  return {
    id: String(p._id),
    sid: p.sid,
    pid: p.pid,
    store: STORES[p.sid] || `Store ${p.sid}`,
    time: p.lp_time || null,
    title: decode(p.title),
    brand: decode(p.brand),
    cat: decode(p.cat),
    color: p.color,
    img: fixImg(p.imgurl),
    imgs: (p.all_imgurls || []).map(fixImg),
    // Direct store page (no affiliate link).
    url: p.url || storeUrl(p.sid, p.pid),
    price,
    mrp: p.mrp,
    oldPrice,
    drop,
    offMrp,
    rating: p.rating,
    ratingCount: p.rating_count,
    inStock,
    insights,
    history,
    medianPrice,
    dealScore,
    isActualDeal,
    isDeal: active,
  };
}

// Load products in the given order, joined with site_deals for affiliate links.
async function loadCatalog(ids) {
  if (!ids.length) return [];
  const docs = await catalog.find({ _id: { $in: ids.map((i) => new ObjectId(i)) } }, { projection: CATALOG_PROJECTION }).toArray();
  const byId = new Map(docs.map((d) => [String(d._id), d]));
  const ordered = ids.map((i) => byId.get(i)).filter((d) => d && d.title && d.price);

  const keys = ordered.filter((d) => d.sid != null && d.pid != null).map((d) => ({ sid: d.sid, pid: d.pid }));
  const deals = keys.length
    ? await col.find({ $or: keys }, { projection: { sid: 1, pid: 1, active: 1 } }).toArray()
    : [];
  const dealBy = new Map(deals.map((d) => [`${d.sid}:${d.pid}`, d]));
  return ordered.map((p) => shapeCatalog(p, dealBy.get(`${p.sid}:${p.pid}`)));
}

let col;
let catalog;
let cache = [];            // newest first
let lastTime = null;       // newest Time seen
let lastPollAt = null;
let lastPollError = null;
let dailyCounts = { total: 0, byStore: {} };
const clients = new Set(); // SSE responses

async function refreshDailyCounts() {
  const since = new Date(Date.now() - 24 * 3600 * 1000);
  const docs = await col.find({ Time: { $gte: since } }, { projection: PROJECTION }).toArray();
  const byStore = {};
  let total = 0;
  for (const doc of docs) {
    const d = shape(doc);
    if (!d.isActualDeal) continue;
    byStore[d.store] = (byStore[d.store] || 0) + 1;
    total += 1;
  }
  dailyCounts = { total, byStore };
}

function upsertIntoCache(deals) {
  const ids = new Set(deals.map(d => d.id));
  cache = deals.concat(cache.filter(d => !ids.has(d.id))).slice(0, CACHE_SIZE);
  if (cache.length) lastTime = new Date(cache[0].time);
}

async function loadInitial() {
  const docs = await col.find({}, { projection: PROJECTION })
    .sort({ Time: -1 }).limit(CACHE_SIZE).toArray();
  upsertIntoCache(docs.map(shape));
  await refreshDailyCounts();
  lastPollAt = new Date();
  console.log(`[init] cached ${cache.length} deals, newest ${lastTime?.toISOString()}`);
}

// One poll at a time; pull-to-refresh and the timer share it.
let polling = null;
function poll() {
  if (!polling) polling = doPoll().finally(() => { polling = null; });
  return polling;
}

async function doPoll() {
  try {
    const docs = await col.find({ Time: { $gt: lastTime } }, { projection: PROJECTION })
      .sort({ Time: -1 }).limit(CACHE_SIZE).toArray();
    lastPollAt = new Date();
    lastPollError = null;
    await refreshDailyCounts();
    if (docs.length) {
      const fresh = docs.map(shape);
      upsertIntoCache(fresh);
      const actual = fresh.filter(d => d.isActualDeal);
      if (actual.length) broadcast('deals', { deals: actual, meta: meta() });
      else broadcast('meta', meta());
    } else {
      broadcast('meta', meta());
    }
    console.log(`[poll ${lastPollAt.toISOString()}] ${docs.length} new`);
  } catch (e) {
    lastPollError = e.message;
    console.error('[poll] failed:', e.message);
  }
}

function meta() {
  return {
    lastPollAt,
    nextPollAt: lastPollAt ? new Date(lastPollAt.getTime() + POLL_MS) : null,
    pollMinutes: Number(POLL_MINUTES),
    error: lastPollError,
    dailyCounts,
  };
}

function broadcast(event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) res.write(msg);
}

const app = express();
app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders(res, file) {
    // The service worker must always be re-checked so app updates reach installed users.
    if (file.endsWith('sw.js')) res.set('Cache-Control', 'no-cache');
  },
}));

const byScore = (a, b) => (b.dealScore || 0) - (a.dealScore || 0) || new Date(b.time) - new Date(a.time);

// GET /api/deals            -> top actual deals (sorted by dealScore desc)
// GET /api/deals?since=ISO  -> cached actual deals newer than ISO (catch-up after reconnect)
//     &fresh=1              -> pull-to-refresh: check Mongo now if the last check is >60s old
// GET /api/deals?before=ISO -> older actual deals straight from Mongo
app.get('/api/deals', async (req, res) => {
  try {
    const { since, before } = req.query;
    if (before) {
      const docs = await col.find({ Time: { $lt: new Date(before) } }, { projection: PROJECTION })
        .sort({ Time: -1 }).limit(PAGE_SIZE * 3).toArray();
      return res.json({ deals: docs.map(shape).filter(d => d.isActualDeal).sort(byScore).slice(0, PAGE_SIZE), meta: meta() });
    }
    if (since) {
      if (req.query.fresh && (!lastPollAt || Date.now() - lastPollAt.getTime() > 60000)) await poll();
      const t = new Date(since).getTime();
      return res.json({ deals: cache.filter(d => d.isActualDeal && new Date(d.time).getTime() > t).sort(byScore), meta: meta() });
    }
    res.json({ deals: cache.filter(d => d.isActualDeal).sort(byScore).slice(0, 60), meta: meta() });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/search?q=boat earbuds         -> best catalog matches from the search engine
app.get('/api/search', async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 200);
  const limit = Math.min(Number(req.query.limit) || 30, 50);
  if (q.length < 2) return res.json({ results: [] });
  try {
    const ids = await searchEngine(q);
    res.json({ results: await loadCatalog(ids.slice(0, limit)) });
  } catch (e) {
    console.error('[search]', e.message);
    res.status(502).json({ error: 'Search is unavailable right now' });
  }
});

// GET /api/similar?title=…&sid=7&pid=123 -> top 10 similar products, excluding the product itself
app.get('/api/similar', async (req, res) => {
  const title = String(req.query.title || '').trim().slice(0, 300);
  const { sid, pid } = req.query;
  const limit = Math.min(Number(req.query.limit) || 10, 20);
  if (!title) return res.json({ results: [] });
  try {
    const ids = await searchEngine(title);
    // Fetch a few extra so removing the product itself still leaves `limit` items.
    const items = await loadCatalog(ids.slice(0, limit + 5));
    const others = items.filter((p) => !(String(p.sid) === String(sid) && String(p.pid) === String(pid)));
    res.json({ results: others.slice(0, limit) });
  } catch (e) {
    console.error('[similar]', e.message);
    res.status(502).json({ error: 'Similar products are unavailable right now' });
  }
});

app.get('/api/stream', (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  res.flushHeaders();
  res.write(`event: meta\ndata: ${JSON.stringify(meta())}\n\n`);
  clients.add(res);
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => { clearInterval(ping); clients.delete(res); });
});

(async () => {
  const client = new MongoClient(MONGO_URI, { serverSelectionTimeoutMS: 15000 });
  await client.connect();
  col = client.db(MONGO_DB).collection(MONGO_COLLECTION);
  catalog = client.db(MONGO_DB).collection(CATALOG_COLLECTION);
  await loadInitial();
  setInterval(poll, POLL_MS);
  app.listen(PORT, () => console.log(`deal_picker running → http://localhost:${PORT}  (checking every ${POLL_MINUTES} min)`));
})().catch(e => {
  console.error('Startup failed:', e.message);
  process.exit(1);
});
