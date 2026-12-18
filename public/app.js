(() => {
  const $ = (s) => document.querySelector(s);
  const el = {
    screen: $('#screen'), grid: $('#grid'), chips: $('#chips'), q: $('#q'),
    banners: $('#banners'), bannerDots: $('#bannerDots'), bannersWrap: $('#bannersWrap'),
    pageTitle: $('#pageTitle'), status: $('#status'), statusText: $('#statusText'),
    bellBtn: $('#bellBtn'), bellBadge: $('#bellBadge'),
    newPill: $('#newPill'), newPillText: $('#newPillText'),
    empty: $('#empty'), emptyText: $('#emptyText'), loader: $('#loader'), sentinel: $('#sentinel'),
    sectionTitle: $('#sectionTitle'), sortWrap: $('#sortWrap'), sortBtn: $('#sortBtn'), sortMenu: $('#sortMenu'), sortLabel: $('#sortLabel'), stockBtn: $('#stockBtn'),
    savedCount: $('#savedCount'), toast: $('#toast'),
    detail: $('#detail'), detailScroll: $('#detailScroll'), slides: $('#slides'), dots: $('#dots'),
    sheet: $('#sheet'), backBtn: $('#backBtn'), detailFav: $('#detailFav'),
    buyPrice: $('#buyPrice'), buyBtn: $('#buyBtn'), buyLabel: $('#buyLabel'),
  };

  // Stores whose photos are lifestyle/model shots look best cropped.
  const COVER_STORES = new Set([6, 7, 9]);
  const STORE_ORDER = ['Amazon', 'Flipkart', 'Myntra', 'Ajio', 'Tata CLiQ', 'JioMart', 'Meesho'];
  const STORE_COLOR = {
    Amazon: '#F3A847', Flipkart: '#5A8DEE', Myntra: '#F26B8A', Ajio: '#6B7A90',
    'Tata CLiQ': '#C9578A', JioMart: '#3A9AD0', Meesho: '#A35BB5', Croma: '#2DB3A0',
  };
  const STORE_DOMAIN = {
    Amazon: 'amazon.in', Flipkart: 'flipkart.com', Myntra: 'myntra.com', Ajio: 'ajio.com',
    'Tata CLiQ': 'tatacliq.com', JioMart: 'jiomart.com', Meesho: 'meesho.com', Croma: 'croma.com',
  };
  const storeColor = (s) => STORE_COLOR[s] || '#B3B5C3';
  const storeLogoUrl = (s) => (STORE_DOMAIN[s] ? `https://www.google.com/s2/favicons?domain=${STORE_DOMAIN[s]}&sz=64` : '');
  function storeIconHTML(s, cls = 'ic') {
    const url = storeLogoUrl(s);
    const img = url
      ? `<img src="${esc(url)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()" />`
      : '';
    return `<span class="${cls}" style="background:${storeColor(s)}">${esc(s[0] || '')}${img}</span>`;
  }
  const TINTS = ['#FFE1E1', '#D7F1F4', '#FFE8D2', '#E6E0FB', '#DFF3D9', '#FFF0C8'];
  const tint = (id) => TINTS[[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % TINTS.length];
  const SORTS = { new: 'Newest', score: 'Top score', drop: 'Biggest drop', price: 'Price: low' };

  const state = {
    list: [],              // shown deals
    pending: new Map(),    // arrived via live updates, not yet shown
    newIds: new Set(),     // highlighted as NEW
    rendered: new Set(),   // ids already animated in
    store: 'all',
    tab: 'home',
    sort: 'new',
    inStockOnly: false,
    query: '',
    meta: null,
    loadingMore: false,
    reachedEnd: false,
    autoLoads: 0,
    saved: loadSaved(),
    current: null,
    stack: [],             // open product pages (similar → similar → …), for the back button
    bannerIdx: 0,
    search: { q: '', results: [], loading: false, error: null, ctrl: null },
    extra: new Map(),      // products from search / similar, by id
    similar: new Map(),    // product id -> similar results (cached for this session)
    similarCtrl: null,
  };

  /* ---------------- helpers ---------------- */
  const num = (n) => Number(n).toLocaleString('en-IN');
  const inr = (n) => (n == null ? '—' : '₹' + num(n));
  const priceHTML = (n) => (n == null ? '—' : `<sup>₹</sup>${num(n)}`);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const savings = (d) => (d.mrp && d.price && d.mrp > d.price ? d.mrp - d.price : 0);
  const isLowest = (d) => d.insights && d.insights.lowest_ever != null && d.price <= d.insights.lowest_ever;
  const offPct = (d) => d.offMrp || d.drop || 0;
  // Search / similar results come from the product catalog and carry isDeal (true/false); feed deals don't.
  const isCatalog = (d) => typeof d.isDeal === 'boolean';
  function withBrand(d) {
    const t = d.title || '';
    if (!d.brand || t.toLowerCase().includes(d.brand.toLowerCase())) return t;
    return `${d.brand} ${t}`;
  }
  function starsHTML(r) {
    if (!r) return '';
    const full = Math.round(r);
    return `<div class="stars">${[1, 2, 3, 4, 5].map((i) => `<span class="${i <= full ? 'on' : 'off'}">★</span>`).join('')}</div>`;
  }
  function ago(t) {
    const ms = new Date(t).getTime();
    if (!Number.isFinite(ms)) return '';
    const s = Math.max(0, (Date.now() - ms) / 1000);
    if (s < 60) return 'just now';
    if (s < 3600) {
      const m = Math.floor(s / 60);
      return `${m} ${m === 1 ? 'min' : 'mins'} ago`;
    }
    if (s < 86400) {
      const h = Math.floor(s / 3600);
      return `${h} ${h === 1 ? 'hour' : 'hours'} ago`;
    }
    const d = Math.floor(s / 86400);
    return `${d} ${d === 1 ? 'day' : 'days'} ago`;
  }
  function until(t) {
    const m = Math.ceil((new Date(t).getTime() - Date.now()) / 60000);
    return m <= 0 ? 'soon' : `in ${m}m`;
  }
  /**
   * Open a deal outside the WebView so the store's own app (Amazon, Flipkart…) can take over.
   * The native shell can expose either bridge; without one we fall back to a normal link.
   *   Android: webView.addJavascriptInterface(obj, "DealPickerNative") with @JavascriptInterface openExternal(url)
   *   iOS:     userContentController.add(handler, name: "openExternal")
   */
  function openExternal(url) {
    if (!url || url === '#') return;
    try {
      if (window.DealPickerNative && window.DealPickerNative.openExternal) return window.DealPickerNative.openExternal(url);
      if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.openExternal) {
        return window.webkit.messageHandlers.openExternal.postMessage(url);
      }
    } catch {}
    const w = window.open(url, '_blank');
    if (w) w.opener = null;
    else location.href = url; // WebViews that block new windows
  }
  function toast(msg) {
    el.toast.textContent = msg;
    el.toast.classList.add('show');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => el.toast.classList.remove('show'), 2200);
  }
  function loadSaved() {
    try { return new Map(JSON.parse(localStorage.getItem('dp_saved') || '[]').map((d) => [d.id, d])); }
    catch { return new Map(); }
  }
  function persistSaved() {
    localStorage.setItem('dp_saved', JSON.stringify([...state.saved.values()]));
    el.savedCount.textContent = state.saved.size;
    el.savedCount.classList.toggle('hidden', state.saved.size === 0);
  }
  function toggleSave(d) {
    if (state.saved.has(d.id)) { state.saved.delete(d.id); toast('Removed from saved'); }
    else { state.saved.set(d.id, d); toast('Saved to your list ♥'); }
    persistSaved();
    render();
    if (state.current && state.current.id === d.id) el.detailFav.classList.toggle('on', state.saved.has(d.id));
  }

  /* ---------------- data ---------------- */
  function mergeIntoList(deals, { asNew = false } = {}) {
    const byId = new Map(state.list.map((d) => [d.id, d]));
    for (const d of deals) {
      byId.set(d.id, d);
      if (asNew) state.newIds.add(d.id);
    }
    state.list = [...byId.values()].sort((a, b) => new Date(b.time) - new Date(a.time));
  }

  async function api(qs = '') {
    const r = await fetch('/api/deals' + qs);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }

  async function initialLoad() {
    el.grid.innerHTML = '<div class="skeleton"></div>'.repeat(4);
    try {
      const { deals, meta } = await api();
      state.meta = meta;
      mergeIntoList(deals);
      render({ banners: true });
      updateStatus();
    } catch (e) {
      el.grid.innerHTML = '';
      el.empty.classList.remove('hidden');
      el.emptyText.textContent = 'Could not load deals. Is the server running?';
    }
  }

  /* ---------------- search (search engine API via /api/search) ---------------- */
  async function runSearch(q) {
    state.query = q;
    if (state.tab === 'saved') { render(); return; } // saved items are filtered on the device
    if (state.search.q === q && !state.search.error) { render(); return; }
    if (state.search.ctrl) state.search.ctrl.abort();
    const ctrl = new AbortController();
    state.search = { q, results: [], loading: true, error: null, ctrl };
    state.store = 'all';
    render({ banners: true });
    el.screen.scrollTop = 0;
    try {
      const r = await fetch('/api/search?q=' + encodeURIComponent(q), { signal: ctrl.signal });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'Search failed');
      if (state.search.ctrl !== ctrl) return; // a newer search started
      j.results.forEach((d) => state.extra.set(d.id, d));
      state.search = { q, results: j.results, loading: false, error: null, ctrl: null };
    } catch (e) {
      if (e.name === 'AbortError') return;
      state.search = { q, results: [], loading: false, error: e.message || 'Search failed', ctrl: null };
    }
    render();
  }

  function clearSearch({ silent = false } = {}) {
    if (state.search.ctrl) state.search.ctrl.abort();
    state.query = '';
    state.search = { q: '', results: [], loading: false, error: null, ctrl: null };
    state.store = 'all';
    if (!silent) render({ banners: true });
  }

  async function loadMore() {
    if (state.loadingMore || state.reachedEnd || state.tab === 'saved' || state.query || !state.list.length) return;
    state.loadingMore = true;
    el.loader.classList.remove('hidden');
    try {
      const oldest = state.list.reduce((m, d) => (d.time && (!m || d.time < m) ? d.time : m), null);
      if (!oldest) { state.reachedEnd = true; return; }
      const { deals } = await api('?before=' + encodeURIComponent(oldest));
      if (!deals.length) state.reachedEnd = true;
      mergeIntoList(deals);
      render();
    } catch (e) {
      toast('Could not load more');
    } finally {
      state.loadingMore = false;
      el.loader.classList.toggle('hidden', state.reachedEnd);
      // Keep filling when a filter leaves the sentinel on screen (capped).
      requestAnimationFrame(() => {
        if (sentinelVisible() && state.autoLoads < 8) { state.autoLoads++; loadMore(); }
      });
    }
  }
  function sentinelVisible() {
    const r = el.sentinel.getBoundingClientRect();
    const s = el.screen.getBoundingClientRect();
    return r.top < s.bottom + 300;
  }

  /* ---------------- live updates (SSE) ---------------- */
  function connectLive() {
    const es = new EventSource('/api/stream');
    let hadError = false;

    es.addEventListener('open', async () => {
      el.status.classList.remove('err');
      el.status.classList.add('live');
      if (hadError && state.list.length) {
        // Catch up on anything we missed while disconnected.
        try {
          const { deals, meta } = await api('?since=' + encodeURIComponent(state.list[0].time));
          state.meta = meta;
          receive(deals);
        } catch {}
      }
      hadError = false;
      updateStatus();
    });

    es.addEventListener('meta', (e) => { state.meta = JSON.parse(e.data); updateStatus(); });

    es.addEventListener('deals', (e) => {
      const { deals, meta } = JSON.parse(e.data);
      state.meta = meta;
      receive(deals);
      updateStatus();
    });

    es.addEventListener('error', () => {
      hadError = true;
      el.status.classList.remove('live');
      el.status.classList.add('err');
      el.statusText.textContent = 'Reconnecting…';
    });
  }

  function receive(deals) {
    const shown = new Map(state.list.map((d) => [d.id, d.time]));
    const fresh = deals.filter((d) => shown.get(d.id) !== d.time);
    if (!fresh.length) return;
    fresh.forEach((d) => state.pending.set(d.id, d));

    el.bellBtn.classList.remove('ring'); void el.bellBtn.offsetWidth; el.bellBtn.classList.add('ring');
    const atTop = el.screen.scrollTop < 40 && !el.detail.classList.contains('open') && state.tab !== 'saved' && !state.query;
    if (atTop) applyPending();
    else updatePending();
  }

  function applyPending() {
    const n = state.pending.size;
    if (!n) return;
    state.newIds.clear();
    mergeIntoList([...state.pending.values()], { asNew: true });
    state.pending.clear();
    updatePending();
    render({ banners: true });
    toast(`${n} new deal${n > 1 ? 's' : ''} just dropped`);
  }

  function updatePending() {
    const n = state.pending.size;
    el.newPill.classList.toggle('hidden', n === 0);
    el.newPillText.textContent = `${n} new deal${n > 1 ? 's' : ''}`;
    el.bellBadge.textContent = n;
    el.bellBadge.classList.toggle('hidden', n === 0);
    document.title = n ? `(${n}) Deal Picker` : 'Deal Picker';
  }

  function updateStatus() {
    const m = state.meta;
    if (!m || !el.status.classList.contains('live')) return;
    if (m.error) { el.statusText.textContent = 'Update failed · retrying'; return; }
    el.statusText.textContent = m.lastPollAt ? `Live · updated ${ago(m.lastPollAt)} · next ${until(m.nextPollAt)}` : 'Live';
  }

  /* ---------------- banners ---------------- */
  function pickBanners() {
    const pool = state.list.slice(0, 60).filter((d) => d.inStock && d.img);
    const used = new Set();
    const best = (score, filter = () => true) => {
      const c = pool.filter((d) => !used.has(d.id) && filter(d)).sort((a, b) => score(b) - score(a))[0];
      if (c) used.add(c.id);
      return c;
    };
    return [
      { d: best((d) => offPct(d) * 1000 + savings(d)), label: 'Deal of the moment', kind: 'pct' },
      { d: best((d) => offPct(d), isLowest), label: 'Lowest price ever', kind: 'pct' },
      { d: best(savings, (d) => savings(d) > 0), label: 'Biggest saving today', kind: 'save' },
    ].filter((b) => b.d);
  }

  function renderBanners() {
    const show = state.tab === 'home' && state.store === 'all' && !state.query;
    const items = show ? pickBanners() : [];
    el.bannersWrap.classList.toggle('hidden', !items.length);
    if (!items.length) return;
    el.banners.innerHTML = items.map(({ d, label, kind }, i) => {
      const big = kind === 'save'
        ? `<em>Save</em><b><span>₹</span>${num(savings(d))}</b>`
        : `<b>${offPct(d)}<span> %</span><br>OFF</b>`;
      return `
        <div class="banner g${i % 3}" data-id="${esc(d.id)}">
          <div class="glass"><small>${esc(label)}<br>on ${esc(d.store)}</small>${big}</div>
          <div class="banner-img">
            <div class="frame ${COVER_STORES.has(d.sid) ? 'cover' : ''}"><img src="${esc(d.img)}" alt="" referrerpolicy="no-referrer" /></div>
          </div>
          <span class="banner-star"><svg viewBox="0 0 24 24"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/></svg></span>
        </div>`;
    }).join('');
    el.bannerDots.innerHTML = items.map((_, i) => `<i class="${i === 0 ? 'on' : ''}"></i>`).join('');
    state.bannerIdx = 0;
    el.banners.scrollLeft = 0;
  }

  el.banners.addEventListener('scroll', () => {
    const i = Math.round(el.banners.scrollLeft / el.banners.clientWidth);
    state.bannerIdx = i;
    [...el.bannerDots.children].forEach((dot, k) => dot.classList.toggle('on', k === i));
  }, { passive: true });

  setInterval(() => {
    const n = el.banners.children.length;
    if (n < 2 || el.detail.classList.contains('open')) return;
    const next = (state.bannerIdx + 1) % n;
    const b = el.banners.children[next];
    el.banners.scrollTo({ left: b.offsetLeft - 18, behavior: 'smooth' });
  }, 5000);

  /* ---------------- render ---------------- */
  const searching = () => !!state.query && state.tab !== 'saved';

  // What the grid is showing before store / stock filters: search results, saved items or the live feed.
  function sourceItems() {
    if (state.tab === 'saved') {
      const saved = [...state.saved.values()];
      if (!state.query) return saved;
      const q = state.query.toLowerCase();
      return saved.filter((d) => `${d.title} ${d.brand} ${d.store} ${d.cat}`.toLowerCase().includes(q));
    }
    return searching() ? state.search.results : state.list;
  }

  function visibleDeals() {
    let items = sourceItems().slice(); // search results stay in best-match order
    if (state.store !== 'all') items = items.filter((d) => d.store === state.store);
    if (state.inStockOnly) items = items.filter((d) => d.inStock);
    if (state.sort === 'score' && !searching()) items.sort((a, b) => (b.dealScore || 0) - (a.dealScore || 0) || new Date(b.time) - new Date(a.time));
    if (state.sort === 'new') items.sort((a, b) => new Date(b.time) - new Date(a.time));
    if (state.sort === 'drop') items.sort((a, b) => offPct(b) - offPct(a) || savings(b) - savings(a));
    if (state.sort === 'price') items.sort((a, b) => (a.price ?? 1e12) - (b.price ?? 1e12));
    return items;
  }

  function renderChips() {
    const source = sourceItems();
    const useDaily = !searching() && state.tab !== 'saved' && state.meta && state.meta.dailyCounts;
    const counts = {};
    if (useDaily) {
      Object.assign(counts, state.meta.dailyCounts.byStore || {});
    } else {
      source.forEach((d) => { counts[d.store] = (counts[d.store] || 0) + 1; });
    }
    const totalCount = useDaily ? (state.meta.dailyCounts.total || 0) : source.length;
    const stores = Object.keys(counts).sort((a, b) => {
      const ia = STORE_ORDER.indexOf(a), ib = STORE_ORDER.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
    if (state.store !== 'all' && !counts[state.store]) stores.push(state.store);
    const allIcon = '<span class="ic all"><svg viewBox="0 0 24 24" style="width:11px;height:11px;stroke-width:2.4"><rect x="4" y="4" width="6" height="6" rx="1.5"/><rect x="14" y="4" width="6" height="6" rx="1.5"/><rect x="4" y="14" width="6" height="6" rx="1.5"/><rect x="14" y="14" width="6" height="6" rx="1.5"/></svg></span>';
    el.chips.innerHTML =
      `<button class="chip ${state.store === 'all' ? 'active' : ''}" data-store="all">${allIcon}All<span class="chip-cnt">${totalCount}</span></button>` +
      stores.map((s) => `<button class="chip ${state.store === s ? 'active' : ''}" data-store="${esc(s)}">
        ${storeIconHTML(s)}${esc(s)}<span class="chip-cnt">${counts[s] || 0}</span></button>`).join('');
  }

  function cardHTML(d) {
    const saved = state.saved.has(d.id);
    const isNew = state.newIds.has(d.id);
    const anim = state.rendered.has(d.id) ? 'animation:none;' : '';
    const save = savings(d);
    const pct = offPct(d);
    const badges = [
      d.dealScore ? `<span class="mb score">Score ${d.dealScore}</span>` : '',
      d.isDeal ? '<span class="mb deal">Live deal</span>' : '',
      isLowest(d) ? '<span class="mb low">Lowest ever</span>' : (save ? `<span class="mb save">Save ${inr(save)}</span>` : ''),
    ].filter(Boolean).slice(0, 2).join('');
    return `
      <article class="card ${isNew ? 'is-new' : ''}" data-id="${esc(d.id)}" style="${anim}--tint:${tint(d.id)}">
        ${pct ? `<span class="off-tag">${pct}% OFF</span>` : ''}
        ${isNew ? '<span class="new-tag">New</span>' : ''}
        <button class="heart ${saved ? 'on' : ''}" data-save="${esc(d.id)}" title="Save">
          <svg viewBox="0 0 24 24"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg>
        </button>
        <div class="thumb ${COVER_STORES.has(d.sid) ? 'cover' : ''}">
          <span class="glow"></span>
          <img src="${esc(d.img)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.opacity=0" />
          ${d.inStock ? '' : '<span class="oos">Out of stock</span>'}
        </div>
        <div class="store">${storeIconHTML(d.store, 'store-ic')}${esc(d.store)}${d.time && !isCatalog(d) ? ` · ${ago(d.time)}` : ''}</div>
        <div class="title">${esc(withBrand(d))}</div>
        <div class="price-line">
          <div>
            ${save ? `<span class="mrp">${inr(d.mrp)}</span>` : ''}
            <div class="price">${priceHTML(d.price)}</div>
            ${starsHTML(d.rating)}
          </div>
          ${d.url ? `<a class="go-btn" href="${esc(d.url)}" target="_blank" rel="noopener noreferrer" title="Open deal">
            <svg viewBox="0 0 24 24"><path d="M7 17 17 7M9 7h8v8"/></svg>
          </a>` : ''}
        </div>
        ${badges ? `<div class="mini-badges">${badges}</div>` : ''}
      </article>`;
  }

  function render({ banners = false } = {}) {
    if (banners) renderBanners();
    renderChips();
    el.pageTitle.textContent = { home: 'Deals', drops: 'Top drops', saved: 'Saved' }[state.tab];
    el.sortLabel.textContent = searching() && state.sort === 'new' ? 'Best match' : SORTS[state.sort];

    if (searching()) {
      el.sectionTitle.textContent = `Results for “${state.query}”`;
      el.loader.classList.add('hidden');
      if (state.search.loading) {
        el.grid.innerHTML = '<div class="skeleton"></div>'.repeat(4);
        el.empty.classList.add('hidden');
        return;
      }
    } else {
      el.sectionTitle.textContent = state.store !== 'all' ? `${state.store} deals`
        : { home: 'Top actual deals', drops: 'Biggest price drops', saved: 'Your saved deals' }[state.tab];
      el.loader.classList.toggle('hidden', state.tab === 'saved' || state.reachedEnd);
    }

    const items = visibleDeals();
    el.grid.innerHTML = items.map(cardHTML).join('');
    items.forEach((d) => state.rendered.add(d.id));
    el.empty.classList.toggle('hidden', items.length > 0);
    el.emptyText.textContent = searching()
      ? (state.search.error || `No products found for “${state.query}”`)
      : state.tab === 'saved' ? 'Tap the heart on any deal to save it here' : 'No deals match your filters';
  }

  /* ---------------- detail ---------------- */
  function chartSVG(history) {
    const pts = history.filter((h) => h.p != null);
    if (pts.length < 2) return '';
    const W = 320, H = 110, P = 8;
    const prices = pts.map((p) => p.p);
    const min = Math.min(...prices), max = Math.max(...prices);
    const span = max - min || 1;
    const x = (i) => P + (i / (pts.length - 1)) * (W - 2 * P);
    const y = (v) => P + (1 - (v - min) / span) * (H - 2 * P);
    let d = `M${x(0)},${y(pts[0].p)}`;
    for (let i = 1; i < pts.length; i++) d += ` H${x(i)} V${y(pts[i].p)}`;
    const area = `${d} V${H} H${x(0)} Z`;
    const last = pts.length - 1;
    const fmt = (t) => new Date(t).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
    return `
      <div class="chart">
        <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
          <defs><linearGradient id="g" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stop-color="#FA7272" stop-opacity=".18"/><stop offset="1" stop-color="#FA7272" stop-opacity="0"/>
          </linearGradient></defs>
          <path d="${area}" fill="url(#g)" stroke="none"/>
          <path d="${d}" stroke="#FA7272" vector-effect="non-scaling-stroke"/>
          <circle cx="${x(last)}" cy="${y(pts[last].p)}" r="4" fill="#2BB673" stroke="#fff" stroke-width="2"/>
        </svg>
        <div class="axis"><span>${fmt(pts[0].t)}</span><span>High ${inr(max)} · Low ${inr(min)}</span><span>${fmt(pts[last].t)}</span></div>
      </div>`;
  }

  function verdict(d) {
    const ins = d.insights || {};
    if (ins.lowest_ever == null) return '';
    if (d.price <= ins.lowest_ever) return '<b>This is the lowest price ever recorded</b>, a great time to buy.';
    if (ins.lowest_1m != null && d.price <= ins.lowest_1m) return `<b>Lowest price this month.</b> Only ${inr(d.price - ins.lowest_ever)} above the all-time low.`;
    return `Currently ${inr(d.price - ins.lowest_ever)} above the all-time low of ${inr(ins.lowest_ever)}.`;
  }

  /* ---------------- similar products (search engine API via /api/similar) ---------------- */
  function simCardHTML(s, base) {
    const cheaper = base && base.price && s.price < base.price ? base.price - s.price : 0;
    return `
      <button class="sim" data-id="${esc(s.id)}" style="--tint:${tint(s.id)}">
        <div class="sim-thumb ${COVER_STORES.has(s.sid) ? 'cover' : ''}">
          <span class="glow"></span>
          <img src="${esc(s.img)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.opacity=0" />
          ${offPct(s) ? `<span class="off-tag">${offPct(s)}% OFF</span>` : ''}
        </div>
        <div class="store">${storeIconHTML(s.store, 'store-ic')}${esc(s.store)}</div>
        <div class="sim-title">${esc(withBrand(s))}</div>
        <div class="sim-price"><b>${priceHTML(s.price)}</b>${savings(s) ? `<s>${inr(s.mrp)}</s>` : ''}</div>
        ${cheaper ? `<span class="mb save">${inr(cheaper)} cheaper</span>` : s.isDeal ? '<span class="mb deal">Live deal</span>' : ''}
      </button>`;
  }

  function renderSimilar(d, data) {
    const box = document.getElementById('similar');
    const note = document.getElementById('simNote');
    if (!box || !state.current || state.current.id !== d.id) return; // user moved on
    if (data === 'loading') {
      box.innerHTML = '<div class="sim sk"></div>'.repeat(3);
      note.textContent = 'Finding matches…';
      return;
    }
    if (data instanceof Error || !data.length) {
      box.innerHTML = `<p class="sim-empty">${data instanceof Error ? 'Could not load similar products right now.' : 'No similar products found.'}</p>`;
      note.textContent = '';
      return;
    }
    box.innerHTML = data.map((s) => simCardHTML(s, d)).join('');
    const cheaperCount = data.filter((s) => s.price < d.price).length;
    note.textContent = cheaperCount ? `${cheaperCount} cheaper option${cheaperCount > 1 ? 's' : ''}` : `${data.length} products`;
  }

  async function loadSimilar(d) {
    if (state.similar.has(d.id)) return renderSimilar(d, state.similar.get(d.id));
    if (state.similarCtrl) state.similarCtrl.abort();
    const ctrl = (state.similarCtrl = new AbortController());
    renderSimilar(d, 'loading');
    try {
      const qs = new URLSearchParams({ title: d.title || '', sid: d.sid ?? '', pid: d.pid ?? '', limit: 10 });
      const r = await fetch('/api/similar?' + qs, { signal: ctrl.signal });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'failed');
      const items = j.results.slice(0, 10);
      items.forEach((s) => state.extra.set(s.id, s));
      state.similar.set(d.id, items);
      renderSimilar(d, items);
    } catch (e) {
      if (e.name !== 'AbortError') renderSimilar(d, e);
    }
  }

  // push = false when re-showing a page from the back stack.
  function openDetail(d, push = true) {
    if (!d) return;
    state.current = d;
    const imgs = (d.imgs && d.imgs.length ? d.imgs : [d.img]).slice(0, 8);
    el.slides.innerHTML = imgs.map((u) => `<img src="${esc(u)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()" />`).join('');
    el.dots.innerHTML = imgs.length > 1 ? imgs.map((_, i) => `<i class="${i === 0 ? 'on' : ''}"></i>`).join('') : '';
    el.slides.scrollLeft = 0;
    el.detailFav.classList.toggle('on', state.saved.has(d.id));

    const ins = d.insights || {};
    const save = savings(d);
    const pct = offPct(d);
    const low = (label, v) => (v == null ? '' : `<span class="opt ${d.price <= v ? 'dark' : ''}">${label} ${inr(v)}</span>`);
    el.sheet.innerHTML = `
      <div class="sheet-head">
        <div>
          <h3>${esc(d.title)}</h3>
          <div class="by">${storeIconHTML(d.store, 'store-ic')}${d.brand ? `By ${esc(d.brand)} · ` : ''}${esc(d.store)}${d.time ? (isCatalog(d) ? ` · price checked ${ago(d.time)}` : ` · ${ago(d.time)}`) : ''}</div>
        </div>
        <div class="sheet-price">
          <div class="price">${priceHTML(d.price)}</div>
          ${save ? `<span class="mrp">${inr(d.mrp)}</span>` : ''}
          ${d.rating ? `<div class="rating"><span>★</span> ${d.rating}</div>` : ''}
        </div>
      </div>

      <div class="row"><label>Discount</label>
        <div class="opts">
          ${pct ? `<span class="opt coral">${pct}% OFF</span>` : ''}
          ${save ? `<span class="opt green">Save ${inr(save)}</span>` : ''}
          ${d.drop ? `<span class="opt">↓ ${d.drop}% from ${inr(d.oldPrice)}</span>` : ''}
        </div>
      </div>
      ${ins.lowest_ever != null ? `
      <div class="row"><label>Lowest</label>
        <div class="opts">${low('Ever', ins.lowest_ever)}${low('6M', ins.lowest_6m)}${low('1M', ins.lowest_1m)}</div>
      </div>` : ''}
      <div class="row"><label>Status</label>
        <div class="opts">
          ${isLowest(d) ? '<span class="opt gold">Lowest ever</span>' : ''}
          <span class="opt">${d.inStock ? 'In stock' : 'Out of stock'}</span>
          ${d.color ? `<span class="opt">${esc(d.color)}</span>` : ''}
        </div>
      </div>

      ${d.history && d.history.length > 1 ? `
      <div class="block"><h4>Price history <small>${d.history.length} price points</small></h4>${chartSVG(d.history)}</div>` : ''}

      <div class="block"><h4>Similar products <small id="simNote"></small></h4>
        <div class="similar" id="similar"></div>
      </div>

      <div class="block"><h4>About this ${d.isDeal === false ? 'product' : 'deal'}</h4>
        <p>${verdict(d)} ${d.rating ? `Rated ${d.rating}/5 by ${num(d.ratingCount || 0)} buyers.` : ''}
        ${d.cat ? `<br>Category: ${esc(d.cat)}` : ''}</p>
      </div>
    `;
    el.buyPrice.textContent = inr(d.price);
    el.buyLabel.textContent = d.isDeal === false ? `Buy on ${d.store}` : `Get deal on ${d.store}`;
    el.buyBtn.href = d.url || '#';
    el.buyBtn.classList.toggle('hidden', !d.url);
    el.detailScroll.scrollTop = 0;
    el.detail.classList.add('open');
    el.detail.setAttribute('aria-hidden', 'false');
    if (push) {
      state.stack.push(d);
      history.pushState({ detail: d.id }, '');
    }
    loadSimilar(d);
  }

  function closeDetail() {
    el.detail.classList.remove('open');
    el.detail.setAttribute('aria-hidden', 'true');
    state.current = null;
    state.stack = [];
    if (state.similarCtrl) state.similarCtrl.abort();
  }

  // Back (button, Android back key, swipe): previous product page, or close.
  window.addEventListener('popstate', () => {
    state.stack.pop();
    if (state.stack.length) openDetail(state.stack[state.stack.length - 1], false);
    else closeDetail();
  });

  el.sheet.addEventListener('click', (e) => {
    const s = e.target.closest('.sim[data-id]');
    if (s) openDetail(findDeal(s.dataset.id));
  });

  /* ---------------- events ---------------- */
  const findDeal = (id) => state.list.find((x) => x.id === id) || state.saved.get(id) || state.extra.get(id);

  el.grid.addEventListener('click', (e) => {
    const go = e.target.closest('.go-btn');
    if (go) { e.preventDefault(); openExternal(go.getAttribute('href')); return; }
    const saveBtn = e.target.closest('[data-save]');
    if (saveBtn) {
      e.stopPropagation();
      const d = findDeal(saveBtn.dataset.save);
      if (d) toggleSave(d);
      return;
    }
    const card = e.target.closest('.card');
    if (card) {
      const d = findDeal(card.dataset.id);
      if (d) openDetail(d);
    }
  });

  el.banners.addEventListener('click', (e) => {
    const b = e.target.closest('.banner');
    const d = b && findDeal(b.dataset.id);
    if (d) openDetail(d);
  });

  el.chips.addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    state.store = chip.dataset.store;
    state.autoLoads = 0;
    render({ banners: true });
    requestAnimationFrame(() => sentinelVisible() && loadMore());
  });

  // Search as you type (after a short pause), or right away on the keyboard's search/enter key.
  let qTimer;
  el.q.addEventListener('input', () => {
    clearTimeout(qTimer);
    const q = el.q.value.trim();
    if (!q) { clearSearch(); return; }
    if (q.length < 2) return;
    qTimer = setTimeout(() => runSearch(q), 600);
  });
  el.q.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    clearTimeout(qTimer);
    const q = el.q.value.trim();
    if (q.length >= 2) runSearch(q);
    el.q.blur(); // hide the keyboard
  });

  el.stockBtn.addEventListener('click', () => {
    state.inStockOnly = !state.inStockOnly;
    el.stockBtn.classList.toggle('on', state.inStockOnly);
    toast(state.inStockOnly ? 'Showing in-stock deals only' : 'Showing all deals');
    render();
  });

  function renderSortMenu() {
    el.sortMenu.innerHTML = Object.entries(SORTS)
      .map(([k, label]) => `<button class="sort-opt ${state.sort === k ? 'active' : ''}" type="button" data-sort="${k}">${esc(label)}</button>`)
      .join('');
  }

  el.sortBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    renderSortMenu();
    el.sortMenu.classList.toggle('hidden');
  });

  el.sortMenu.addEventListener('click', (e) => {
    const opt = e.target.closest('[data-sort]');
    if (!opt) return;
    state.sort = opt.dataset.sort;
    el.sortMenu.classList.add('hidden');
    render();
  });

  document.addEventListener('click', (e) => {
    if (!el.sortWrap.contains(e.target)) el.sortMenu.classList.add('hidden');
  });

  // Show the new deals: leaves search and goes back to the live feed.
  function showNewDeals() {
    if (state.query) { el.q.value = ''; clearSearch({ silent: true }); }
    applyPending();
    render({ banners: true });
    el.screen.scrollTo({ top: 0, behavior: 'smooth' });
  }

  el.bellBtn.addEventListener('click', () => {
    if (!state.pending.size) { toast('You are all caught up'); return; }
    showNewDeals();
  });

  document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((x) => x.classList.remove('active'));
    t.classList.add('active');
    state.tab = t.dataset.tab;
    state.sort = state.tab === 'drops' ? 'drop' : 'new';
    if (state.query) { el.q.value = ''; clearSearch({ silent: true }); }
    state.store = 'all';
    state.autoLoads = 0;
    el.screen.scrollTop = 0;
    if (state.tab !== 'saved' && state.pending.size) applyPending();
    render({ banners: true });
  }));

  el.newPill.addEventListener('click', showNewDeals);

  el.screen.addEventListener('scroll', () => {
    if (el.screen.scrollTop < 40 && state.pending.size && state.tab !== 'saved' && !state.query) applyPending();
  }, { passive: true });

  new IntersectionObserver((entries) => {
    if (entries[0].isIntersecting) { state.autoLoads = 0; loadMore(); }
  }, { root: el.screen, rootMargin: '300px' }).observe(el.sentinel);

  el.slides.addEventListener('scroll', () => {
    const i = Math.round(el.slides.scrollLeft / el.slides.clientWidth);
    [...el.dots.children].forEach((dot, k) => dot.classList.toggle('on', k === i));
  }, { passive: true });

  el.buyBtn.addEventListener('click', (e) => { e.preventDefault(); openExternal(el.buyBtn.getAttribute('href')); });

  /* ---------------- app lifecycle ---------------- */
  // When the app comes back from the background the live connection may have slept: catch up.
  async function catchUp({ fresh = false } = {}) {
    if (!state.list.length) return 0;
    const before = state.pending.size;
    const { deals, meta } = await api(`?since=${encodeURIComponent(state.list[0].time)}${fresh ? '&fresh=1' : ''}`);
    state.meta = meta;
    receive(deals);
    updateStatus();
    return deals.length || state.pending.size - before;
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') catchUp().catch(() => {});
  });
  window.addEventListener('offline', () => toast('You are offline'));
  window.addEventListener('online', () => { toast('Back online'); catchUp().catch(() => {}); });

  /* ---------------- pull to refresh ---------------- */
  (() => {
    const ptr = $('#ptr');
    let startY = null, dist = 0, busy = false;
    const set = (y, o) => { ptr.style.transform = `translateY(${y}px) rotate(${y * 3}deg)`; ptr.style.opacity = o; };
    el.screen.addEventListener('touchstart', (e) => {
      if (busy || el.screen.scrollTop > 0) return;
      startY = e.touches[0].clientY; dist = 0; ptr.classList.remove('settle');
    }, { passive: true });
    el.screen.addEventListener('touchmove', (e) => {
      if (startY == null) return;
      dist = Math.max(0, e.touches[0].clientY - startY) * 0.5;
      if (el.screen.scrollTop > 0) { startY = null; return; }
      set(Math.min(dist, 80) - 50, Math.min(1, dist / 60));
    }, { passive: true });
    el.screen.addEventListener('touchend', async () => {
      if (startY == null) return;
      startY = null;
      ptr.classList.add('settle');
      if (dist < 60) { set(-60, 0); return; }
      busy = true; set(20, 1); ptr.classList.add('spin');
      try {
        const n = await catchUp({ fresh: true });
        if (!n) toast('You are up to date');
      } catch { toast('Could not refresh'); }
      ptr.classList.remove('spin'); set(-60, 0); busy = false;
    });
  })();

  /* ---------------- install / offline shell ---------------- */
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  el.backBtn.addEventListener('click', () => history.back());
  el.detailFav.addEventListener('click', () => state.current && toggleSave(state.current));

  setInterval(updateStatus, 15000);
  // Refresh "x m ago" labels without re-animating.
  setInterval(() => { if (!el.detail.classList.contains('open')) render(); }, 60000);

  /* ---------------- go ---------------- */
  persistSaved();
  initialLoad().then(connectLive);
})();
