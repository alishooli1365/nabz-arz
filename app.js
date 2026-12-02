/* ═══════════════════════════════════════════════════════
   نبض ارز — live Toman rates
   Free-market currencies, coins and gold: api.tgju.org
   Tether order book and crypto tickers:   api.bitpin.org
   ═══════════════════════════════════════════════════════ */
'use strict';
(() => {
  /* ─── helpers ─── */
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const animOK = () => !reduced.matches;
  const store = {
    get(k, d) { try { const v = localStorage.getItem('nabz:' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem('nabz:' + k, JSON.stringify(v)); } catch { /* storage unavailable */ } },
  };

  /* ─── data sources ─── */
  const TGJU = 'https://api.tgju.org/v1/market';
  const API = {
    list: (cats, len) => `${TGJU}/list-data?category_ids=${cats}&extra_data=1&lang=fa&start=0&length=${len}`,
    history: (key, len) => `${TGJU}/indicator/summary-table-data/${key}?lang=fa&order_dir=desc&draw=1&start=0&length=${len}`,
    today: (key, len) => `${TGJU}/indicator/today-table-data/${key}?lang=fa&order_dir=desc&draw=1&start=0&length=${len}`,
    book: sym => `https://api.bitpin.org/api/v1/mth/orderbook/${sym}/`,
    tickers: 'https://api.bitpin.org/api/v1/mkt/tickers/',
  };
  const CAT_FX = '28070';               // free-market currencies
  const CAT_GOLD = '28068,91818,28076'; // coins, gold per gram, global metals

  async function getJSON(url, ms = 8000) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ms);
    try {
      const res = await fetch(url, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: ctrl.signal });
      if (!res.ok) {
        const err = new Error(`HTTP ${res.status} for ${url}`);
        err.status = res.status;
        throw err;
      }
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }

  /* ─── numbers & dates ─── */
  const FA = '۰۱۲۳۴۵۶۷۸۹';
  const faNum = s => String(s).replace(/[0-9]/g, d => FA[d]);
  const enNum = s => String(s).replace(/[۰-۹]/g, d => FA.indexOf(d)).replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
  const nfCache = new Map();
  const nf = dec => {
    if (!nfCache.has(dec)) nfCache.set(dec, new Intl.NumberFormat('fa-IR', { maximumFractionDigits: dec }));
    return nfCache.get(dec);
  };
  const autoDec = v => { const a = Math.abs(v); return a >= 1000 ? 0 : a >= 100 ? 1 : a >= 1 ? 2 : 4; };
  const fmt = (v, dec) => (Number.isFinite(v) ? nf(dec ?? autoDec(v)).format(v) : '—');
  const fmtPct = p => nf(2).format(Math.abs(p)) + '٪';

  let unit = store.get('unit', 'toman') === 'rial' ? 'rial' : 'toman';
  const toUnit = rial => (unit === 'toman' ? rial / 10 : rial);
  const unitName = () => (unit === 'toman' ? 'تومان' : 'ریال');
  const money = rial => fmt(toUnit(rial));

  function dtf(locale, opts) {
    try { return new Intl.DateTimeFormat(locale, { ...opts, timeZone: 'Asia/Tehran' }); }
    catch { return new Intl.DateTimeFormat(locale, opts); }
  }
  const clockFmt = dtf('fa-IR', { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  const dateFmt = dtf('fa-IR-u-ca-persian', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const isoDay = dtf('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' });
  const todayISO = () => isoDay.format(new Date());
  const MONTHS = ['فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور', 'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند'];

  function jLabel(jd, monthMode, full) {
    const m = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(enNum(jd || ''));
    if (!m) return faNum(jd || '');
    const y = +m[1], mo = +m[2], d = +m[3];
    if (full) return `${faNum(d)} ${MONTHS[mo - 1]} ${faNum(y)}`;
    return monthMode ? `${MONTHS[mo - 1]} ${faNum(y)}` : `${faNum(d)} ${MONTHS[mo - 1]}`;
  }
  function timeLabel(t, long) {
    const s = enNum(t || '').trim();
    if (!s) return '—';
    if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(s)) return (long ? 'امروز، ' : '') + faNum(s);
    return faNum(s);
  }

  /* ─── TGJU row parsing ─── */
  const strip = s => String(s ?? '').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim();
  const num = s => { const v = parseFloat(enNum(strip(s)).replace(/[^0-9.\-]/g, '')); return Number.isFinite(v) ? v : NaN; };
  const dirOf = s => (/class="[^"]*\bhigh\b/.test(s || '') ? 1 : /class="[^"]*\blow\b/.test(s || '') ? -1 : 0);

  // list-data columns: name · price · last update · change · change % · high · low · …
  function parseRow(r) {
    const m = /profile\/([\w-]+)/.exec((r && r[0]) || '');
    const price = num(r && r[1]);
    if (!m || !Number.isFinite(price)) return null;
    const dir = dirOf(r[3]) || dirOf(r[4]);
    const abs = Math.abs(num(r[3])) || 0;
    const change = dir < 0 ? -abs : abs;
    let pct = Math.abs(num(r[4]));
    if (!Number.isFinite(pct)) pct = price - change ? Math.abs(change / (price - change)) * 100 : 0;
    return { key: m[1], name: strip(r[0]), price, time: strip(r[2]), change, pct: change < 0 ? -pct : pct, high: num(r[5]), low: num(r[6]) };
  }

  /* ─── catalog ─── */
  const META = {
    price_dollar_rl: { fa: 'دلار آمریکا', en: 'US Dollar', cc: 'us' },
    price_eur: { fa: 'یورو', en: 'Euro', cc: 'eu' },
    price_gbp: { fa: 'پوند انگلیس', en: 'British Pound', cc: 'gb' },
    price_aed: { fa: 'درهم امارات', en: 'UAE Dirham', cc: 'ae' },
    price_try: { fa: 'لیر ترکیه', en: 'Turkish Lira', cc: 'tr' },
    price_chf: { fa: 'فرانک سوئیس', en: 'Swiss Franc', cc: 'ch' },
    price_cny: { fa: 'یوان چین', en: 'Chinese Yuan', cc: 'cn' },
    price_cad: { fa: 'دلار کانادا', en: 'Canadian Dollar', cc: 'ca' },
    price_aud: { fa: 'دلار استرالیا', en: 'Australian Dollar', cc: 'au' },
    price_jpy: { fa: 'ین ژاپن', en: 'Japanese Yen', cc: 'jp', per: 100, note: 'هر ۱۰۰ ین' },
    price_rub: { fa: 'روبل روسیه', en: 'Russian Ruble', cc: 'ru' },
    price_iqd: { fa: 'دینار عراق', en: 'Iraqi Dinar', cc: 'iq' },
    price_kwd: { fa: 'دینار کویت', en: 'Kuwaiti Dinar', cc: 'kw' },
  };
  const POPULAR = ['price_eur', 'price_gbp', 'price_aed', 'price_try', 'price_cny', 'price_chf', 'price_cad', 'price_aud', 'price_jpy', 'price_rub', 'price_iqd', 'price_kwd'];
  const GOLD = [
    { key: 'sekee', fa: 'سکه امامی', sub: 'طرح جدید · ۸٫۱۳ گرم', icon: 'coin', r: 17, word: 'سکه' },
    { key: 'sekeb', fa: 'سکه بهار آزادی', sub: 'طرح قدیم · ۸٫۱۳ گرم', icon: 'coin', r: 17, word: 'سکه' },
    { key: 'nim', fa: 'نیم سکه', sub: '۴٫۰۶ گرم', icon: 'coin', r: 14, word: 'سکه' },
    { key: 'rob', fa: 'ربع سکه', sub: '۲٫۰۳ گرم', icon: 'coin', r: 11.5, word: 'سکه' },
    { key: 'gerami', fa: 'سکه گرمی', sub: 'حدود ۱ گرم', icon: 'coin', r: 9, word: 'سکه' },
    { key: 'geram18', fa: 'طلای ۱۸ عیار', sub: 'هر گرم · عیار ۷۵۰', icon: 'bar', word: 'گرم', amountName: 'گرم طلای ۱۸ عیار' },
    { key: 'geram24', fa: 'طلای ۲۴ عیار', sub: 'هر گرم', icon: 'bar', word: 'گرم', amountName: 'گرم طلای ۲۴ عیار' },
    { key: 'ons', fa: 'انس جهانی طلا', sub: 'به دلار · ۳۱٫۱ گرم', icon: 'oz', usd: true, word: 'انس', amountName: 'انس طلا' },
  ];
  const CRYPTO = [
    { key: 'USDT_IRT', fa: 'تتر', code: 'USDT', color: '#26A17B', glyph: '₮' },
    { key: 'BTC_IRT', fa: 'بیت‌کوین', code: 'BTC', color: '#F7931A', glyph: '₿' },
    { key: 'ETH_IRT', fa: 'اتریوم', code: 'ETH', color: '#627EEA', glyph: 'Ξ' },
    { key: 'BNB_IRT', fa: 'بی‌ان‌بی', code: 'BNB', color: '#D9A20B', glyph: 'B' },
    { key: 'SOL_IRT', fa: 'سولانا', code: 'SOL', color: '#8B5CF6', glyph: 'S' },
    { key: 'XRP_IRT', fa: 'ریپل', code: 'XRP', color: '#3F4B5B', glyph: 'X' },
    { key: 'TRX_IRT', fa: 'ترون', code: 'TRX', color: '#E5243B', glyph: 'T' },
    { key: 'DOGE_IRT', fa: 'دوج‌کوین', code: 'DOGE', color: '#BA9F33', glyph: 'Ð' },
  ];
  const TAPE = ['price_dollar_rl', 'USDT_IRT', 'price_eur', 'price_gbp', 'price_aed', 'price_try', 'sekee', 'geram18', 'price_cny', 'ons', 'BTC_IRT', 'price_cad', 'price_chf', 'price_iqd', 'rob'];
  const CONVERT = [
    ['ارز', ['price_dollar_rl', 'price_eur', 'price_gbp', 'price_aed', 'price_try', 'price_cny', 'price_chf', 'price_cad', 'price_aud', 'price_jpy', 'price_rub', 'price_iqd', 'price_kwd']],
    ['طلا و سکه', ['geram18', 'sekee', 'nim', 'rob']],
    ['رمزارز', ['USDT_IRT', 'BTC_IRT', 'ETH_IRT']],
  ];
  const GOLD_BY = Object.fromEntries(GOLD.map(g => [g.key, g]));
  const CRYPTO_BY = Object.fromEntries(CRYPTO.map(c => [c.key, c]));
  const FLAG_FIX = { eur: 'eu', xaf: 'cm', xof: 'sn', xpf: 'pf', xcd: 'ag', ang: 'cw', cyp: 'cy' };
  const codeOf = key => (key === 'price_dollar_rl' ? 'USD' : ((/^price_([a-z]{3})$/.exec(key) || [])[1] || key).toUpperCase());
  const ccOf = code => FLAG_FIX[code.toLowerCase()] || code.toLowerCase().slice(0, 2);

  /* ─── state ─── */
  const items = new Map();
  const upsert = (key, patch) => { const it = items.get(key) || { key }; Object.assign(it, patch); items.set(key, it); return it; };

  function info(key) {
    const it = items.get(key) || { key };
    if (GOLD_BY[key]) { const g = GOLD_BY[key]; return { ...it, ...g, kind: g.usd ? 'metal' : 'gold', per: 1 }; }
    if (CRYPTO_BY[key]) { const c = CRYPTO_BY[key]; return { ...it, ...c, kind: 'crypto', per: 1, sub: c.code }; }
    const code = codeOf(key), m = META[key] || {};
    const per = m.per || it.per || 1;
    const note = m.note || (per > 1 ? `هر ${faNum(per)} واحد` : '');
    return { ...it, kind: 'fx', code, cc: m.cc || ccOf(code), fa: m.fa || it.fa || code, en: m.en || '', per, note,
      sub: [code, note || m.en].filter(Boolean).join(' · ') };
  }
  const priceText = (i, v) => (i.usd ? fmt(v, 2) : money(v));
  const unitOf = i => (i.usd ? 'دلار' : unitName());

  const S = {
    usd: { price: NaN, change: 0, pct: 0, high: NaN, low: NaN, time: '', prev: NaN, okAt: 0 },
    usdt: { bid: NaN, ask: NaN, mid: NaN, okAt: 0, series: [] },
    chart: { range: String(store.get('range', '30')), pts: null },
    detail: { key: null, range: '30', pts: null },
    conv: { key: 'price_dollar_rl', reverse: store.get('convRev', false) === true },
    table: { q: '', sort: null, dir: 1, expanded: false },
  };
  if (!['today', '7', '30', '90', '365'].includes(S.chart.range)) S.chart.range = '30';
  const P = {};
  let odo;

  /* ─── small UI pieces ─── */
  function setChip(el, pct, compact) {
    if (!el) return;
    const p = Number.isFinite(pct) ? pct : 0;
    const dir = p > 0.004 ? 'up' : p < -0.004 ? 'down' : 'flat';
    el.className = 'chip ' + dir;
    el.textContent = dir === 'flat' ? (compact ? '۰٪' : 'بدون تغییر') : `${dir === 'up' ? '▲' : '▼'} ${fmtPct(p)}`;
  }

  function tweenNum(el, to, f, silent) {
    if (!el) return;
    const from = el._v;
    el._v = to;
    el._f = f;
    cancelAnimationFrame(el._raf);
    if (silent || !animOK() || !Number.isFinite(from) || !Number.isFinite(to) || from === to) {
      el.textContent = Number.isFinite(to) ? f(to) : '—';
      return;
    }
    const t0 = performance.now(), dur = 900;
    const step = now => {
      const k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 4);
      el.textContent = f(from + (to - from) * e);
      if (k < 1) el._raf = requestAnimationFrame(step);
    };
    el._raf = requestAnimationFrame(step);
  }

  function flash(el, dir) {
    if (!el || !animOK()) return;
    el.classList.remove('flash-up', 'flash-down');
    void el.offsetWidth;
    el.classList.add(dir > 0 ? 'flash-up' : 'flash-down');
    clearTimeout(el._flashT);
    el._flashT = setTimeout(() => el.classList.remove('flash-up', 'flash-down'), 1600);
  }

  function flagHTML(code, cc, size) {
    return `<span class="flag" style="--s:${size}px"><span class="flag-fb">${esc(code.slice(0, 3))}</span>` +
      `<img src="https://hatscripts.github.io/circle-flags/flags/${esc(cc)}.svg" alt="" width="${size}" height="${size}" loading="lazy" decoding="async" onerror="this.remove()"></span>`;
  }
  function goldIcon(g, size) {
    let inner;
    if (g.icon === 'coin') {
      inner = `<circle cx="20" cy="20" r="${g.r}" fill="url(#gFace)"/>` +
        `<circle cx="20" cy="20" r="${g.r - 2.4}" fill="none" stroke="url(#gRim)" stroke-width="1.1" stroke-dasharray="1.2 1.6"/>` +
        `<circle cx="20" cy="20" r="${g.r}" fill="none" stroke="#7a4e0c" stroke-opacity=".45"/>`;
    } else if (g.icon === 'bar') {
      inner = `<path d="M8.5 27.5 13.5 14h13l5 13.5z" fill="url(#gFace)" stroke="#7a4e0c" stroke-opacity=".45" stroke-linejoin="round"/>` +
        `<path d="M15 16.8h10" stroke="#FFF6D8" stroke-opacity=".8" stroke-linecap="round"/>`;
    } else {
      inner = `<circle cx="20" cy="20" r="15" fill="url(#gFace)"/><circle cx="20" cy="20" r="15" fill="none" stroke="#7a4e0c" stroke-opacity=".45"/>` +
        `<text x="20" y="24.2" text-anchor="middle" font-family="JetBrains Mono, Consolas, monospace" font-weight="700" font-size="11.5" fill="#5b3a06">oz</text>`;
    }
    return `<span class="gico" style="--s:${size}px"><svg viewBox="0 0 40 40" aria-hidden="true">${inner}</svg></span>`;
  }
  function iconHTML(key, size) {
    if (GOLD_BY[key]) return goldIcon(GOLD_BY[key], size);
    if (CRYPTO_BY[key]) {
      const c = CRYPTO_BY[key];
      return `<span class="coin" style="--c:${c.color};--s:${size}px" aria-hidden="true">${esc(c.glyph)}</span>`;
    }
    const i = info(key);
    return flagHTML(i.code, i.cc, size);
  }

  /* ─── odometer: each digit is a rolling strip ─── */
  class Odometer {
    constructor(el) { this.el = el; this.shape = ''; this.strips = []; }
    set(text) {
      const chars = Array.from(text);
      const shape = chars.map(c => (FA.includes(c) ? '#' : c)).join('');
      if (shape !== this.shape) this.build(chars, shape);
      chars.forEach((c, i) => {
        const s = this.strips[i];
        if (s) s.style.transform = `translateY(${-FA.indexOf(c) * 10}%)`;
      });
    }
    build(chars, shape) {
      this.el.textContent = '';
      this.strips = chars.map((c, i) => {
        if (!FA.includes(c)) {
          const sep = document.createElement('span');
          sep.className = 'odo-sep';
          sep.textContent = c;
          this.el.append(sep);
          return null;
        }
        const col = document.createElement('span');
        col.className = 'odo-col';
        const stripEl = document.createElement('span');
        stripEl.className = 'odo-strip';
        stripEl.style.transitionDelay = `${i * 60}ms`;
        for (const d of FA) { const s = document.createElement('span'); s.textContent = d; stripEl.append(s); }
        col.append(stripEl);
        this.el.append(col);
        return stripEl;
      });
      this.shape = shape;
      this.el.getBoundingClientRect(); // commit the zero position so the next set() rolls
    }
  }

  /* ─── charts ─── */
  let chartSeq = 0;
  function niceStep(range, count) {
    const raw = range / count;
    const p = Math.pow(10, Math.floor(Math.log10(raw)));
    const f = raw / p;
    return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p;
  }
  function axisFormatter(maxAbs, step) {
    let div = 1, suffix = '';
    if (maxAbs >= 1e9) { div = 1e9; suffix = ' میلیارد'; }
    else if (maxAbs >= 1e7) { div = 1e6; suffix = ' میلیون'; }
    const dec = Math.max(0, Math.min(3, -Math.floor(Math.log10(step / div) + 1e-9)));
    return v => fmt(v / div, dec) + suffix;
  }

  function renderChart(box, pts, o) {
    box._chart = null;
    box.classList.toggle('anim', !!o.animate && animOK());
    if (!pts || pts.length < 2) { box.innerHTML = `<p class="chart-empty">${esc(o.empty)}</p>`; return; }
    const W = Math.max(240, Math.floor(box.clientWidth));
    const H = Math.max(150, Math.floor(box.clientHeight));
    const padL = 6, padT = 14, padB = 28;
    const vals = pts.map(p => p.v);
    let lo = Math.min(...vals), hi = Math.max(...vals);
    if (hi - lo < 1e-9) { const d = Math.abs(hi) * 0.002 || 1; lo -= d; hi += d; }
    const step = niceStep(hi - lo, 4);
    const y0 = Math.floor(lo / step) * step, y1 = Math.ceil(hi / step) * step;
    const fy = axisFormatter(Math.max(Math.abs(y0), Math.abs(y1)), step);
    const ticks = [];
    for (let v = y0; v <= y1 + step / 2; v += step) ticks.push(v);
    const padR = Math.min(112, Math.max(46, Math.max(...ticks.map(v => fy(v).length)) * 7 + 16));
    const iw = W - padL - padR, ih = H - padT - padB;
    const X = i => padL + (i / (pts.length - 1)) * iw;
    const Y = v => padT + (1 - (v - y0) / (y1 - y0)) * ih;
    const color = o.color || 'var(--gold)';
    const gid = 'cg' + (++chartSeq);

    let grid = '', ylab = '', xlab = '';
    for (const v of ticks) {
      const y = Y(v).toFixed(1);
      grid += `<line x1="${padL}" x2="${(padL + iw).toFixed(1)}" y1="${y}" y2="${y}"/>`;
      ylab += `<text x="${(padL + iw + 10).toFixed(1)}" y="${y}" dy="4">${esc(fy(v))}</text>`;
    }
    const n = Math.min(pts.length, W < 440 ? 3 : 5);
    for (let k = 0; k < n; k++) {
      const i = n === 1 ? 0 : Math.round((k * (pts.length - 1)) / (n - 1));
      const anchor = k === 0 ? 'start' : k === n - 1 ? 'end' : 'middle';
      xlab += `<text x="${X(i).toFixed(1)}" y="${H - 7}" text-anchor="${anchor}">${esc(pts[i].label || '')}</text>`;
    }
    const line = pts.map((p, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(p.v).toFixed(1)}`).join('');
    const base = (padT + ih).toFixed(1);
    const area = `${line}L${X(pts.length - 1).toFixed(1)},${base}L${padL},${base}Z`;
    const lx = X(pts.length - 1).toFixed(1), ly = Y(vals[vals.length - 1]).toFixed(1);

    box.innerHTML =
      `<svg class="chart-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.label || 'نمودار قیمت')}">` +
      `<defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:${color};stop-opacity:.32"/><stop offset="1" style="stop-color:${color};stop-opacity:0"/></linearGradient></defs>` +
      `<g class="grid">${grid}</g>` +
      `<path class="area" d="${area}" fill="url(#${gid})"/>` +
      `<path class="line" d="${line}" pathLength="1" style="stroke:${color}"/>` +
      `<g class="ylab">${ylab}</g><g class="xlab">${xlab}</g>` +
      `<g class="cross" style="display:none"><line y1="${padT}" y2="${base}"/><circle r="5" style="fill:${color}"/></g>` +
      `<circle class="halo" cx="${lx}" cy="${ly}" r="5" style="fill:${color}"/>` +
      `<circle class="dot" cx="${lx}" cy="${ly}" r="4" style="fill:${color}"/>` +
      `</svg><div class="tip" hidden><b></b><span></span></div>`;
    box._chart = { pts, X, Y, padL, iw, W, fmtV: o.fmtV };
    attachHover(box);
  }

  function attachHover(box) {
    if (box._hoverBound) return;
    box._hoverBound = true;
    const show = e => {
      const c = box._chart;
      const svg = box.querySelector('svg');
      if (!c || !svg) return;
      const r = svg.getBoundingClientRect();
      if (!r.width) return;
      const x = (e.clientX - r.left) * (c.W / r.width);
      const i = Math.max(0, Math.min(c.pts.length - 1, Math.round(((x - c.padL) / c.iw) * (c.pts.length - 1))));
      const p = c.pts[i], cx = c.X(i), cy = c.Y(p.v);
      const g = svg.querySelector('.cross');
      g.style.display = '';
      const ln = g.querySelector('line');
      ln.setAttribute('x1', cx);
      ln.setAttribute('x2', cx);
      const dot = g.querySelector('circle');
      dot.setAttribute('cx', cx);
      dot.setAttribute('cy', cy);
      const tip = box.querySelector('.tip');
      tip.hidden = false;
      tip.querySelector('b').textContent = c.fmtV(p.v);
      tip.querySelector('span').textContent = p.tip || p.label || '';
      const k = r.width / c.W;
      tip.style.left = `${Math.min(Math.max(cx * k, 80), r.width - 80)}px`;
      tip.style.top = `${cy * k}px`;
    };
    const hide = () => {
      const g = box.querySelector('.cross');
      if (g) g.style.display = 'none';
      const t = box.querySelector('.tip');
      if (t) t.hidden = true;
    };
    box.addEventListener('pointermove', show);
    box.addEventListener('pointerdown', show);
    box.addEventListener('pointerleave', hide);
  }

  function sparkSVG(vals) {
    const W = 120, H = 40, pad = 4;
    let lo = Math.min(...vals), hi = Math.max(...vals);
    if (hi - lo < 1e-9) { lo -= 1; hi += 1; }
    const X = i => (i / (vals.length - 1)) * W;
    const Y = v => pad + (1 - (v - lo) / (hi - lo)) * (H - pad * 2);
    const d = vals.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(2)},${Y(v).toFixed(2)}`).join('');
    const trend = vals[vals.length - 1] - vals[0];
    const cls = trend > 0 ? 'up' : trend < 0 ? 'down' : 'flat';
    const grad = trend > 0 ? 'spUp' : trend < 0 ? 'spDown' : 'spFlat';
    return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><path d="${d}L${W},${H}L0,${H}Z" fill="url(#${grad})"/><path class="sp-l ${cls}" d="${d}"/></svg>`;
  }

  /* ─── history ─── */
  const histCache = new Map();
  async function getHistory(key, days) {
    const ck = `${key}:${days}`, hit = histCache.get(ck);
    if (hit && Date.now() - hit.at < 300000) return hit.pts;
    const j = await getJSON(API.history(key, days), 10000);
    const pts = (j.data || [])
      .map(r => ({ v: num(r[3]), date: strip(r[7]), g: strip(r[6]) }))
      .filter(p => Number.isFinite(p.v))
      .reverse();
    histCache.set(ck, { at: Date.now(), pts });
    return pts;
  }
  async function getToday(key) {
    const j = await getJSON(API.today(key, 1000), 10000);
    return (j.data || [])
      .map(r => ({ v: num(r[0]), time: enNum(strip(r[1])) }))
      .filter(p => Number.isFinite(p.v))
      .reverse();
  }

  /* ─── the dollar board ─── */
  function renderUSD() {
    const u = S.usd;
    if (!Number.isFinite(u.price)) return;
    $('#usd-odo').classList.remove('is-loading');
    odo.set(fmt(toUnit(u.price), 0));
    setChip($('#usd-chg'), u.pct);
    const abs = $('#usd-chg-abs');
    abs.textContent = u.change ? `${money(Math.abs(u.change))} ${unitName()}` : '';
    abs.style.color = u.change > 0 ? 'var(--up)' : u.change < 0 ? 'var(--down)' : '';
    const lo = Number.isFinite(u.low) ? Math.min(u.low, u.price) : u.price;
    const hi = Number.isFinite(u.high) ? Math.max(u.high, u.price) : u.price;
    $('#usd-low').textContent = money(lo);
    $('#usd-high').textContent = money(hi);
    $('#usd-knob').style.right = `${((hi > lo ? (u.price - lo) / (hi - lo) : 0.5) * 100).toFixed(2)}%`;
    $('#usd-time').textContent = timeLabel(u.time, true);
    $('#usd-prev').textContent = Number.isFinite(u.prev) ? money(u.prev) : '—';
  }

  function announce() {
    const u = S.usd;
    const word = u.pct > 0 ? 'افزایش' : u.pct < 0 ? 'کاهش' : 'بدون تغییر';
    $('#usd-sr').textContent = `قیمت دلار ${money(u.price)} ${unitName()}، ${word} ${u.pct ? fmtPct(u.pct) : ''}`;
  }

  function spinRing() {
    const r = $('#live .ring');
    r.classList.remove('go');
    r.getBoundingClientRect();
    r.classList.add('go');
  }

  function applyUSD(row) {
    const u = S.usd, before = u.price;
    Object.assign(u, { price: row.price, change: row.change, pct: row.pct, high: row.high, low: row.low, time: row.time, prev: row.price - row.change });
    upsert('price_dollar_rl', { ...row, kind: 'fx', order: 0 });
    renderUSD();
    if (before !== row.price) {
      if (Number.isFinite(before)) {
        flash($('#usd-price-row'), row.price > before ? 1 : -1);
        announce();
      }
      updateTape();
      updateConverter();
    }
    syncChartLive();
  }

  let usdLen = 1;
  async function pollUSD() {
    const j = await getJSON(API.list(CAT_FX, usdLen), 6000);
    const row = (j.data || []).map(parseRow).find(r => r && r.key === 'price_dollar_rl');
    if (!row) { usdLen = Math.min(usdLen * 4, 64); throw new Error('dollar row not found'); }
    S.usd.okAt = Date.now();
    spinRing();
    applyUSD(row);
  }

  /* ─── Tether, second by second ─── */
  async function pollUSDT() {
    const j = await getJSON(API.book('USDT_IRT'), 6000);
    const bids = (j.bids || []).map(x => +x[0]).filter(Number.isFinite);
    const asks = (j.asks || []).map(x => +x[0]).filter(Number.isFinite);
    if (!bids.length || !asks.length) throw new Error('empty order book');
    const u = S.usdt, before = u.mid;
    u.bid = Math.max(...bids) * 10;
    u.ask = Math.min(...asks) * 10;
    u.mid = Math.round((u.bid + u.ask) / 20) * 10;
    u.okAt = Date.now();
    u.series.push({ t: u.okAt, v: u.mid });
    while (u.series.length && u.okAt - u.series[0].t > 125000) u.series.shift();
    upsert('USDT_IRT', { price: u.mid });
    renderUSDT(before);
  }

  function renderUSDT(before, silent) {
    const u = S.usdt;
    if (!Number.isFinite(u.mid)) return;
    $('#tether').classList.remove('is-loading');
    const priceEl = $('#usdt-price');
    tweenNum(priceEl, u.mid, money, silent);
    $('#usdt-bid').textContent = money(u.bid);
    $('#usdt-ask').textContent = money(u.ask);
    $('#usdt-spread').textContent = money(Math.max(0, u.ask - u.bid));
    if (!silent && Number.isFinite(before) && before !== u.mid) {
      flash(priceEl, u.mid > before ? 1 : -1);
      updateCard('USDT_IRT');
      if (S.conv.key === 'USDT_IRT') updateConverter();
      updateTape();
    }
    drawMicro();
  }

  function drawMicro() {
    const s = S.usdt.series, box = $('#usdt-micro');
    if (s.length < 2) return;
    const svg = box.querySelector('svg'), line = svg.querySelector('.l'), area = svg.querySelector('.a'), dot = box.querySelector('.micro-dot');
    const W = 300, H = 70, pad = 9, now = s[s.length - 1].t, win = 120000;
    let lo = Infinity, hi = -Infinity;
    for (const p of s) { lo = Math.min(lo, p.v); hi = Math.max(hi, p.v); }
    if (hi - lo < 600) { const mid = (hi + lo) / 2; lo = mid - 300; hi = mid + 300; }
    const X = t => W - ((now - t) / win) * W;
    const Y = v => pad + (1 - (v - lo) / (hi - lo)) * (H - pad * 2);
    let d = '';
    s.forEach((p, i) => { d += `${i ? 'L' : 'M'}${X(p.t).toFixed(1)},${Y(p.v).toFixed(1)}`; });
    line.setAttribute('d', d);
    area.setAttribute('d', `${d}L${W},${H}L${X(s[0].t).toFixed(1)},${H}Z`);
    dot.hidden = false;
    dot.style.left = '100%';
    dot.style.top = `${(Y(s[s.length - 1].v) / H) * 100}%`;
  }

  /* ─── currency, gold and crypto lists ─── */
  let fxReady = false;
  async function pollFX() {
    const j = await getJSON(API.list(CAT_FX, 200), 12000);
    const rows = (j.data || []).map(parseRow).filter(Boolean);
    if (!rows.length) throw new Error('empty currency list');
    rows.forEach((r, idx) => {
      if (r.key === 'price_dollar_dt') return;
      const perM = /\(\s*(\d+)/.exec(enNum(r.name));
      const clean = r.name.replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();
      upsert(r.key, { ...r, kind: 'fx', fa: clean, per: perM ? +perM[1] : 1, order: idx });
    });
    const usdRow = rows.find(r => r.key === 'price_dollar_rl');
    if (usdRow && Date.now() - S.usd.okAt > 5000) { S.usd.okAt = Date.now(); applyUSD(usdRow); }
    POPULAR.forEach(k => updateCard(k));
    updateTable();
    updateTape();
    updateConverter();
    refreshDetail();
    if (!fxReady) { fxReady = true; sizeTape(); }
  }

  async function pollGold() {
    const j = await getJSON(API.list(CAT_GOLD, 60), 12000);
    const rows = (j.data || []).map(parseRow).filter(Boolean);
    if (!rows.length) throw new Error('empty gold list');
    rows.forEach(r => upsert(r.key, r));
    GOLD.forEach(g => updateCard(g.key));
    updateTape();
    updateConverter();
    refreshDetail();
  }

  async function pollCrypto() {
    const list = await getJSON(API.tickers, 15000);
    if (!Array.isArray(list)) throw new Error('unexpected tickers payload');
    const by = new Map(list.map(t => [t.symbol, t]));
    for (const c of CRYPTO) {
      const t = by.get(c.key);
      if (!t) continue;
      const patch = { pct: parseFloat(t.daily_change_price) || 0, high: parseFloat(t.high) * 10, low: parseFloat(t.low) * 10 };
      if (c.key !== 'USDT_IRT' || !Number.isFinite(S.usdt.mid)) patch.price = parseFloat(t.price) * 10;
      upsert(c.key, patch);
    }
    const usdt = items.get('USDT_IRT');
    if (usdt) setChip($('#usdt-chg'), usdt.pct);
    CRYPTO.forEach(c => updateCard(c.key));
    updateTape();
    updateConverter();
  }

  /* ─── cards ─── */
  const cardEls = new Map();
  function cardHTML(key, idx, clickable) {
    const i = info(key);
    const tag = clickable ? 'button' : 'div';
    const viz = i.kind === 'crypto'
      ? '<span class="mini-range" aria-hidden="true"><span class="bar"><span class="knob"></span></span><i>جایگاه قیمت در بازه ۲۴ ساعته</i></span>'
      : '<span class="spark" aria-hidden="true"></span>';
    return `<${tag} class="card enter is-loading" data-key="${esc(key)}" style="--i:${idx}"${clickable ? ' type="button"' : ''}>` +
      `<span class="card-top">${iconHTML(key, 40)}<span class="card-names"><b>${esc(i.fa)}</b><small>${esc(i.sub || '')}</small></span></span>` +
      `<span class="card-price"><span class="num">—</span><span class="unit">${esc(unitOf(i))}</span><span class="chip flat">—</span></span>` +
      viz +
      '<span class="card-foot"><span><i>کمترین</i><b class="lo">—</b></span><span><i>بیشترین</i><b class="hi">—</b></span></span>' +
      `</${tag}>`;
  }

  function buildCards() {
    const fill = (grid, keys, clickable) => {
      grid.innerHTML = keys.map((k, n) => cardHTML(k, n, clickable)).join('');
      $$('.card', grid).forEach(c => cardEls.set(c.dataset.key, c));
    };
    fill($('#pop-grid'), POPULAR, true);
    fill($('#gold-grid'), GOLD.map(g => g.key), true);
    fill($('#crypto-grid'), CRYPTO.map(c => c.key), false);
    for (const id of ['#pop-grid', '#gold-grid']) {
      $(id).addEventListener('click', e => { const c = e.target.closest('.card'); if (c) openDetail(c.dataset.key); });
    }
    setTimeout(() => $$('.card.enter').forEach(c => c.classList.remove('enter')), 1800);
  }

  function updateCard(key, silent) {
    const card = cardEls.get(key), it = items.get(key);
    if (!card || !it || !Number.isFinite(it.price)) return;
    const i = info(key);
    const numEl = card.querySelector('.num');
    const before = numEl._v;
    tweenNum(numEl, it.price, v => priceText(i, v), silent);
    card.querySelector('.unit').textContent = unitOf(i);
    setChip(card.querySelector('.chip'), it.pct);
    card.querySelector('.lo').textContent = Number.isFinite(it.low) ? priceText(i, it.low) : '—';
    card.querySelector('.hi').textContent = Number.isFinite(it.high) ? priceText(i, it.high) : '—';
    const knob = card.querySelector('.knob');
    if (knob) {
      const lo = Number.isFinite(it.low) ? Math.min(it.low, it.price) : it.price;
      const hi = Number.isFinite(it.high) ? Math.max(it.high, it.price) : it.price;
      knob.style.right = `${((hi > lo ? (it.price - lo) / (hi - lo) : 0.5) * 100).toFixed(1)}%`;
    }
    card.classList.remove('is-loading');
    if (!silent && Number.isFinite(before) && before !== it.price) {
      flash(card, it.price > before ? 1 : -1);
      drawCardSpark(key, true);
    }
  }

  function drawCardSpark(key, quiet) {
    const card = cardEls.get(key), it = items.get(key);
    if (!card || !it || !it.hist || !it.hist.length) return;
    const box = card.querySelector('.spark');
    if (!box) return;
    const hist = it.hist.slice();
    const today = todayISO();
    if (Number.isFinite(it.price) && !it.usd) {
      const last = hist[hist.length - 1];
      if (last && last.g.replace(/\//g, '-') === today) hist[hist.length - 1] = { ...last, v: it.price };
      else if (last && last.v !== it.price) hist.push({ v: it.price });
    }
    const vals = hist.map(p => p.v);
    if (vals.length < 2) return;
    box.innerHTML = sparkSVG(vals);
    if (!quiet && animOK()) { box.classList.remove('reveal'); void box.offsetWidth; box.classList.add('reveal'); }
  }

  async function loadSparks() {
    for (const key of [...POPULAR, ...GOLD.map(g => g.key)]) {
      try {
        const h = await getHistory(key, 30);
        upsert(key, { hist: h });
        drawCardSpark(key);
      } catch { /* a missing sparkline is fine */ }
      await sleep(140);
    }
  }

  /* ─── ticker tape ─── */
  function buildTape() {
    const one = TAPE.map(k =>
      `<span class="tape-item" data-k="${esc(k)}">${iconHTML(k, 20)}<b>${esc(info(k).fa)}</b><span class="num">—</span><span class="chip flat">—</span></span>`).join('');
    $('#tape-track').innerHTML = one + one;
    sizeTape();
  }
  function sizeTape() {
    const track = $('#tape-track');
    requestAnimationFrame(() => {
      const half = track.scrollWidth / 2;
      if (half > 0) track.style.setProperty('--tape-dur', `${Math.max(40, half / 38).toFixed(1)}s`);
    });
  }
  function updateTape() {
    for (const k of TAPE) {
      const it = items.get(k);
      if (!it || !Number.isFinite(it.price)) continue;
      const i = info(k);
      $$(`.tape-item[data-k="${k}"]`).forEach(el => {
        el.querySelector('.num').textContent = `${priceText(i, it.price)} ${unitOf(i)}`;
        setChip(el.querySelector('.chip'), it.pct, true);
      });
    }
  }

  /* ─── converter ─── */
  const QUICK_FWD = [1, 10, 100, 1000];
  const QUICK_REV = [1e6, 1e7, 1e8, 1e9];
  const quickLabel = v => (v >= 1e9 ? `${faNum(v / 1e9)} میلیارد` : v >= 1e6 ? `${faNum(v / 1e6)} میلیون` : fmt(v, 0));

  function rateRial(key) {
    if (key === 'USDT_IRT' && Number.isFinite(S.usdt.mid)) return S.usdt.mid;
    const it = items.get(key);
    if (!it || !Number.isFinite(it.price)) return NaN;
    const i = info(key);
    if (i.usd) {
      const d = items.get('price_dollar_rl');
      return d && Number.isFinite(d.price) ? it.price * d.price : NaN;
    }
    return it.price / (i.per || 1);
  }
  function parseAmount(s) {
    const t = enNum(String(s || '')).replace(/[٬,\s]/g, '').replace(/٫/g, '.');
    if (!t) return NaN;
    const v = Number(t);
    return Number.isFinite(v) ? v : NaN;
  }

  function initConverter() {
    const sel = $('#conv-sel'), amt = $('#conv-amt');
    sel.innerHTML = CONVERT.map(([label, keys]) =>
      `<optgroup label="${esc(label)}">${keys.map(k => `<option value="${esc(k)}">${esc(info(k).fa)}</option>`).join('')}</optgroup>`).join('');
    const saved = store.get('convKey', 'price_dollar_rl');
    sel.value = CONVERT.some(([, ks]) => ks.includes(saved)) ? saved : 'price_dollar_rl';
    S.conv.key = sel.value;
    const savedAmt = store.get('convAmt', '۱۰۰');
    amt.value = typeof savedAmt === 'string' && savedAmt.length < 24 ? savedAmt : '۱۰۰';

    sel.addEventListener('change', () => { S.conv.key = sel.value; store.set('convKey', sel.value); updateConverter(); });
    amt.addEventListener('input', () => { store.set('convAmt', amt.value); updateConverter(); });
    $('#conv-swap').addEventListener('click', () => {
      const prev = $('#conv-out')._v;
      S.conv.reverse = !S.conv.reverse;
      store.set('convRev', S.conv.reverse);
      if (Number.isFinite(prev)) {
        amt.value = S.conv.reverse ? fmt(Math.round(toUnit(prev)), 0) : fmt(prev, prev >= 100 ? 2 : 4);
        store.set('convAmt', amt.value);
      }
      placeConverter(true);
      updateConverter(true);
    });
    $('#conv-quick').addEventListener('click', e => {
      const b = e.target.closest('button[data-v]');
      if (!b) return;
      amt.value = faNum(b.dataset.v);
      store.set('convAmt', amt.value);
      updateConverter();
    });
    $('#conv-form').addEventListener('submit', e => e.preventDefault());
    placeConverter(false);
    updateConverter(true);
  }

  function placeConverter(anim) {
    const sel = $('#conv-sel'), tag = $('#conv-unit-tag');
    if (S.conv.reverse) { $('#conv-in-slot').replaceChildren(tag); $('#conv-out-slot').replaceChildren(sel); }
    else { $('#conv-in-slot').replaceChildren(sel); $('#conv-out-slot').replaceChildren(tag); }
    $('#conv-lbl').textContent = S.conv.reverse ? `مبلغ به ${unitName()}` : 'مقدار';
    const q = S.conv.reverse ? QUICK_REV : QUICK_FWD;
    $('#conv-quick').innerHTML = q.map(v => `<button type="button" data-v="${v}">${esc(quickLabel(v))}</button>`).join('');
    if (anim && animOK()) {
      const b = $('#conv-swap');
      b.classList.remove('spin');
      void b.offsetWidth;
      b.classList.add('spin');
    }
  }

  function updateConverter(silent) {
    const key = S.conv.key, i = info(key);
    const amt = parseAmount($('#conv-amt').value), rr = rateRial(key);
    const out = $('#conv-out'), eq = $('#conv-eq');
    $('#conv-unit-tag').textContent = unitName();
    if (S.conv.reverse) $('#conv-lbl').textContent = `مبلغ به ${unitName()}`;
    if (!Number.isFinite(amt) || amt < 0) { out._v = NaN; out.textContent = '—'; eq.textContent = 'یک عدد وارد کنید؛ مثلاً ۱۰۰'; return; }
    if (!Number.isFinite(rr)) { out._v = NaN; out.textContent = '—'; eq.textContent = 'در انتظار دریافت قیمت…'; return; }
    const name = i.amountName || i.fa;
    if (!S.conv.reverse) {
      const r = amt * rr;
      tweenNum(out, r, money, silent);
      eq.textContent = `${fmt(amt)} ${name} = ${money(r)} ${unitName()}`;
    } else {
      const units = (unit === 'toman' ? amt * 10 : amt) / rr;
      const f = v => fmt(v, Math.abs(v) >= 100 ? 2 : 4);
      tweenNum(out, units, f, silent);
      eq.textContent = `${fmt(amt)} ${unitName()} = ${f(units)} ${name}`;
    }
  }

  /* ─── every currency table ─── */
  const rowEls = new Map();
  const norm = s => String(s || '').toLowerCase().replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/[‌\s]/g, '');
  const fxList = () => [...items.values()]
    .filter(it => it.kind === 'fx' && Number.isFinite(it.price))
    .sort((a, b) => (a.order ?? 999) - (b.order ?? 999));

  function makeRow(key) {
    const i = info(key), tr = document.createElement('tr');
    tr.dataset.key = key;
    tr.tabIndex = 0;
    tr.innerHTML =
      `<td><span class="nm">${iconHTML(key, 28)}<span><b>${esc(i.fa)}${i.per > 1 ? ` · ${esc(i.note)}` : ''}</b><small>${esc(i.code)}</small></span></span></td>` +
      '<td class="pr"><span class="num">—</span></td><td><span class="chip flat">—</span></td>' +
      '<td class="hide-sm lo">—</td><td class="hide-sm hi">—</td><td class="hide-sm tm">—</td>';
    return tr;
  }
  function updateRow(tr, key, silent) {
    const it = items.get(key), i = info(key);
    const numEl = tr.querySelector('.num');
    const before = numEl._v;
    tweenNum(numEl, it.price, v => priceText(i, v), silent);
    setChip(tr.querySelector('.chip'), it.pct);
    tr.querySelector('.lo').textContent = Number.isFinite(it.low) ? priceText(i, it.low) : '—';
    tr.querySelector('.hi').textContent = Number.isFinite(it.high) ? priceText(i, it.high) : '—';
    tr.querySelector('.tm').textContent = timeLabel(it.time);
    if (!silent && Number.isFinite(before) && before !== it.price) flash(tr, it.price > before ? 1 : -1);
  }
  function updateTable(silent) {
    for (const it of fxList()) {
      let tr = rowEls.get(it.key);
      if (!tr) { tr = makeRow(it.key); rowEls.set(it.key, tr); }
      updateRow(tr, it.key, silent);
    }
    renderTableView();
  }
  function renderTableView() {
    const all = fxList();
    if (!all.length) return;
    const q = norm(S.table.q);
    const list = q
      ? all.filter(it => { const i = info(it.key); return norm(i.fa).includes(q) || i.code.toLowerCase().includes(q) || norm(i.en).includes(q); })
      : all.slice();
    const { sort, dir } = S.table;
    if (sort) {
      list.sort((a, b) => {
        if (sort === 'name') return info(a.key).fa.localeCompare(info(b.key).fa, 'fa') * dir;
        const va = Number.isFinite(a[sort]) ? a[sort] : -Infinity, vb = Number.isFinite(b[sort]) ? b[sort] : -Infinity;
        return (va - vb) * dir;
      });
    }
    const limit = q || S.table.expanded ? list.length : 20;
    const frag = document.createDocumentFragment();
    for (const it of list.slice(0, limit)) { const tr = rowEls.get(it.key); if (tr) frag.append(tr); }
    $('#all-body').replaceChildren(frag);
    $('#all-empty').hidden = list.length > 0;
    const more = $('#all-more');
    more.hidden = Boolean(q) || S.table.expanded || list.length <= limit;
    more.textContent = `نمایش همه ${faNum(all.length)} ارز`;
    $('#all-count').textContent = q ? `${faNum(list.length)} نتیجه` : `${faNum(all.length)} ارز`;
    $$('#all-table th[data-col]').forEach(th => {
      if (th.dataset.col === sort) th.setAttribute('aria-sort', dir > 0 ? 'ascending' : 'descending');
      else th.removeAttribute('aria-sort');
    });
  }
  function initTable() {
    $('#all-q').addEventListener('input', e => { S.table.q = e.target.value; renderTableView(); });
    $$('.th-btn').forEach(b => b.addEventListener('click', () => {
      const col = b.dataset.sort;
      if (S.table.sort === col) S.table.dir *= -1;
      else { S.table.sort = col; S.table.dir = col === 'name' ? 1 : -1; }
      renderTableView();
    }));
    const body = $('#all-body');
    body.addEventListener('click', e => { const tr = e.target.closest('tr[data-key]'); if (tr) openDetail(tr.dataset.key); });
    body.addEventListener('keydown', e => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const tr = e.target.closest('tr[data-key]');
      if (tr) { e.preventDefault(); openDetail(tr.dataset.key); }
    });
    $('#all-more').addEventListener('click', () => { S.table.expanded = true; renderTableView(); });
  }

  /* ─── charts on the board and in the sheet ─── */
  function syncTabs(box, val) { $$('[data-range]', box).forEach(b => b.setAttribute('aria-selected', String(b.dataset.range === val))); }

  let usdChartSeq = 0;
  async function loadUSDChart(animate) {
    const seq = ++usdChartSeq, range = S.chart.range, box = $('#usd-chart');
    box.classList.add('busy');
    try {
      let pts;
      if (range === 'today') {
        const ticks = await getToday('price_dollar_rl');
        pts = ticks.map(p => ({ v: p.v, label: faNum(p.time.slice(0, 5)), tip: `ساعت ${faNum(p.time)}` }));
        if (pts.length && Number.isFinite(S.usd.prev)) pts.unshift({ v: S.usd.prev, label: 'روز قبل', tip: 'پایانی روز قبل' });
      } else {
        const h = await getHistory('price_dollar_rl', +range);
        const today = todayISO();
        pts = h.map(p => ({ v: p.v, label: jLabel(p.date, +range > 120), tip: jLabel(p.date, false, true), live: p.g.replace(/\//g, '-') === today }));
      }
      if (seq !== usdChartSeq) return;
      S.chart.pts = pts;
      syncChartLive(true);
      drawUSDChart(animate);
    } catch {
      if (seq !== usdChartSeq) return;
      S.chart.pts = null;
      box.innerHTML = '<p class="chart-empty">دریافت نمودار ممکن نشد؛ چند ثانیه دیگر دوباره تلاش می‌کنیم.</p>';
      setTimeout(() => { if (seq === usdChartSeq) loadUSDChart(true); }, 8000);
    } finally {
      if (seq === usdChartSeq) box.classList.remove('busy');
    }
  }

  // keep the newest chart point equal to the live price; returns true when points changed
  function syncChartLive(noDraw) {
    const c = S.chart, u = S.usd;
    if (!c.pts || !Number.isFinite(u.price)) return false;
    let changed = false;
    if (c.range === 'today') {
      const t = enNum(u.time);
      const last = c.pts[c.pts.length - 1];
      if (/^\d{1,2}:\d{2}/.test(t) && (!last || last.v !== u.price)) {
        if (!c.pts.length && Number.isFinite(u.prev)) c.pts.push({ v: u.prev, label: 'روز قبل', tip: 'پایانی روز قبل' });
        c.pts.push({ v: u.price, label: faNum(t.slice(0, 5)), tip: `ساعت ${faNum(t)}` });
        changed = true;
      }
    } else {
      const last = c.pts[c.pts.length - 1];
      if (last && last.live) { if (last.v !== u.price) { last.v = u.price; changed = true; } }
      else if (last && last.v !== u.price) { c.pts.push({ v: u.price, label: 'اکنون', tip: 'قیمت لحظه‌ای', live: true }); changed = true; }
    }
    if (changed && !noDraw) drawUSDChart(false);
    return changed;
  }

  function drawUSDChart(animate) {
    if (!S.chart.pts) return;
    renderChart($('#usd-chart'), S.chart.pts.map(p => ({ ...p, v: toUnit(p.v) })), {
      animate,
      label: 'نمودار قیمت دلار',
      fmtV: v => `${fmt(v, 0)} ${unitName()}`,
      empty: S.chart.range === 'today'
        ? 'امروز هنوز تغییری در قیمت دلار ثبت نشده است. با اولین تغییر، نمودار همین‌جا رسم می‌شود.'
        : 'داده‌ای برای این بازه پیدا نشد.',
    });
  }

  function initRanges() {
    const tabs = $('#usd-ranges');
    syncTabs(tabs, S.chart.range);
    tabs.addEventListener('click', e => {
      const b = e.target.closest('[data-range]');
      if (!b || b.dataset.range === S.chart.range) return;
      S.chart.range = b.dataset.range;
      store.set('range', S.chart.range);
      syncTabs(tabs, S.chart.range);
      loadUSDChart(true);
    });
  }

  /* ─── detail sheet ─── */
  const dlg = $('#detail');
  let detailSeq = 0;

  function openDetail(key) {
    S.detail.key = key;
    S.detail.pts = null;
    fillDetail(true);
    syncTabs($('#d-ranges'), S.detail.range);
    $('#d-chart').innerHTML = '<p class="chart-empty">در حال بارگذاری نمودار…</p>';
    if (!dlg.open) dlg.showModal();
    loadDetailChart(true);
  }

  function fillDetail(silent) {
    const key = S.detail.key;
    if (!key) return;
    const it = items.get(key) || {}, i = info(key);
    const icon = $('#d-icon');
    if (icon.dataset.key !== key) { icon.innerHTML = iconHTML(key, 52); icon.dataset.key = key; }
    $('#d-name').textContent = i.fa;
    $('#d-sub').textContent = i.sub || '';
    tweenNum($('#d-price'), it.price, v => priceText(i, v), silent);
    $('#d-unit').textContent = unitOf(i);
    setChip($('#d-chg'), it.pct);
    $('#d-low').textContent = Number.isFinite(it.low) ? priceText(i, it.low) : '—';
    $('#d-high').textContent = Number.isFinite(it.high) ? priceText(i, it.high) : '—';
    $('#d-time').textContent = timeLabel(it.time, true);
    const rr = rateRial(key);
    const amounts = i.kind === 'gold' || i.kind === 'metal' ? [1, 2, 5, 10] : i.per > 1 ? [100, 1000, 10000, 100000] : [1, 10, 100, 1000];
    const word = i.word || i.fa;
    $('#d-conv').innerHTML = amounts.map(a =>
      `<div><span>${esc(fmt(a))} ${esc(word)}</span><b>${Number.isFinite(rr) ? esc(money(rr * a)) : '—'}</b><small>${esc(unitName())}</small></div>`).join('');
  }
  function refreshDetail() { if (dlg.open && S.detail.key) fillDetail(false); }

  async function loadDetailChart(animate) {
    const seq = ++detailSeq, key = S.detail.key, range = S.detail.range, box = $('#d-chart');
    box.classList.add('busy');
    try {
      const h = await getHistory(key, +range);
      if (seq !== detailSeq) return;
      S.detail.pts = h.map(p => ({ v: p.v, label: jLabel(p.date, +range > 120), tip: jLabel(p.date, false, true) }));
      drawDetailChart(animate);
    } catch {
      if (seq === detailSeq) box.innerHTML = '<p class="chart-empty">دریافت نمودار ممکن نشد. چند لحظه بعد دوباره امتحان کنید.</p>';
    } finally {
      if (seq === detailSeq) box.classList.remove('busy');
    }
  }
  function drawDetailChart(animate) {
    if (!S.detail.pts || !S.detail.key) return;
    const i = info(S.detail.key);
    renderChart($('#d-chart'), S.detail.pts.map(p => ({ ...p, v: i.usd ? p.v : toUnit(p.v) })), {
      animate,
      label: `نمودار ${i.fa}`,
      fmtV: v => `${i.usd ? fmt(v, 2) : fmt(v)} ${unitOf(i)}`,
      empty: 'داده‌ای برای این بازه پیدا نشد.',
    });
  }

  function initDialog() {
    $('#d-close').addEventListener('click', () => dlg.close());
    dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
    dlg.addEventListener('close', () => { S.detail.key = null; S.detail.pts = null; });
    $('#d-ranges').addEventListener('click', e => {
      const b = e.target.closest('[data-range]');
      if (!b || b.dataset.range === S.detail.range) return;
      S.detail.range = b.dataset.range;
      syncTabs($('#d-ranges'), S.detail.range);
      loadDetailChart(true);
    });
  }

  /* ─── theme, unit, header ─── */
  function initTheme() {
    const btn = $('#theme-btn'), root = document.documentElement;
    const current = () => root.dataset.theme || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
    const sync = () => {
      const t = current();
      btn.dataset.mode = t;
      btn.setAttribute('aria-label', t === 'dark' ? 'رفتن به پوسته روشن' : 'رفتن به پوسته تیره');
      const meta = $('meta[name="theme-color"]');
      if (meta) meta.content = getComputedStyle(root).getPropertyValue('--ground').trim() || '#0A1119';
    };
    btn.addEventListener('click', () => {
      const next = current() === 'dark' ? 'light' : 'dark';
      root.dataset.theme = next;
      store.set('theme', next);
      sync();
    });
    matchMedia('(prefers-color-scheme: light)').addEventListener('change', sync);
    sync();
  }

  function initUnit() {
    const btns = $$('.seg [data-unit]');
    const sync = () => {
      btns.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.unit === unit)));
      $$('[data-unit-label]').forEach(el => { el.textContent = unitName(); });
    };
    btns.forEach(b => b.addEventListener('click', () => {
      if (unit === b.dataset.unit) return;
      unit = b.dataset.unit;
      store.set('unit', unit);
      sync();
      rerenderAll();
    }));
    sync();
  }

  function rerenderAll() {
    renderUSD();
    renderUSDT(NaN, true);
    for (const key of cardEls.keys()) updateCard(key, true);
    for (const [key, tr] of rowEls) if (items.get(key)) updateRow(tr, key, true);
    updateTape();
    placeConverter(false);
    updateConverter(true);
    drawUSDChart(false);
    if (dlg.open) { fillDetail(true); drawDetailChart(false); }
  }

  function initNavSpy() {
    const links = $$('.nav a');
    const byId = new Map(links.map(a => [a.getAttribute('href').slice(1), a]));
    const io = new IntersectionObserver(entries => {
      for (const e of entries) {
        if (e.isIntersecting) links.forEach(a => a.classList.toggle('active', a === byId.get(e.target.id)));
      }
    }, { rootMargin: '-40% 0px -55% 0px' });
    byId.forEach((_, id) => { const s = document.getElementById(id); if (s) io.observe(s); });
  }

  function initSpotlight() {
    document.addEventListener('pointermove', e => {
      const card = e.target.closest && e.target.closest('button.card');
      if (!card) return;
      const r = card.getBoundingClientRect();
      card.style.setProperty('--mx', `${e.clientX - r.left}px`);
      card.style.setProperty('--my', `${e.clientY - r.top}px`);
    }, { passive: true });
  }

  function initResize() {
    if (!('ResizeObserver' in window)) return;
    let raf = 0;
    const ro = new ResizeObserver(entries => {
      let usd = false, det = false;
      for (const e of entries) {
        const w = Math.round(e.contentRect.width);
        if (e.target._w === w) continue;
        const first = e.target._w === undefined;
        e.target._w = w;
        if (first) continue;
        if (e.target.id === 'usd-chart') usd = true; else det = true;
      }
      if (!usd && !det) return;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        if (usd) drawUSDChart(false);
        if (det && dlg.open) drawDetailChart(false);
      });
    });
    ro.observe($('#usd-chart'));
    ro.observe($('#d-chart'));
  }

  /* ─── heartbeat: clock and connection health, every second ─── */
  const LIVE_TEXT = { ok: 'زنده · هر ثانیه', slow: 'اتصال کند شده', down: 'اتصال قطع است', connecting: 'در حال اتصال…' };
  function updateHealth(now) {
    const u = S.usd;
    let st = 'connecting';
    if (u.okAt) { const age = now - u.okAt; st = age < 5000 ? 'ok' : age < 25000 ? 'slow' : 'down'; }
    else if (P.usd && P.usd.fails >= 3) st = 'down';
    const live = $('#live');
    if (live.dataset.state !== st) { live.dataset.state = st; $('#live-text').textContent = LIVE_TEXT[st]; }
    $('#alert').hidden = st !== 'down';
    $('#usd-checked').textContent = u.okAt ? clockFmt.format(new Date(u.okAt)) : '—';
    const t = S.usdt.okAt;
    $('#usdt-age').textContent = t
      ? `دریافت: ${clockFmt.format(new Date(t))}`
      : (P.usdt && P.usdt.fails >= 3 ? 'اتصال به بیت‌پین برقرار نشد' : 'در حال اتصال…');
  }
  function jalaliDate(now) {
    try {
      const p = Object.fromEntries(dateFmt.formatToParts(now).map(x => [x.type, x.value]));
      if (p.weekday && p.day && p.month && p.year) return `${p.weekday} ${p.day} ${p.month} ${p.year}`;
    } catch { /* fall through */ }
    return dateFmt.format(now);
  }
  function everySecond() {
    const now = new Date();
    $('#clock-time').textContent = clockFmt.format(now);
    const d = jalaliDate(now), dateEl = $('#clock-date');
    if (dateEl.textContent !== d) dateEl.textContent = d;
    updateHealth(now.getTime());
  }
  function startClock() {
    everySecond();
    setTimeout(() => { everySecond(); setInterval(everySecond, 1000); }, 1005 - (Date.now() % 1000));
  }

  /* ─── polling ───
     Each feed runs on its own timer. Network errors back off exponentially.
     A 429 (rate limited) doubles the interval instead, and every success eases it
     back toward the base rate, so a 1-second feed settles just under the server's limit. */
  function poller(fn, every, { max = 60000, hidden = 20000 } = {}) {
    let timer = 0, busy = false, fails = 0, slow = 1;
    const run = async () => {
      clearTimeout(timer);
      if (busy) return;
      busy = true;
      const t0 = performance.now();
      try {
        await fn();
        fails = 0;
        slow = Math.max(1, slow * 0.93);
      } catch (err) {
        if (err && err.status === 429) slow = Math.min(slow * 2, 8);
        else fails += 1;
        console.warn('[نبض ارز]', err && err.message ? err.message : err);
      }
      busy = false;
      const base = (document.hidden ? Math.max(every, hidden) : every) * slow;
      const wait = fails ? Math.min(base * 2 ** Math.min(fails, 6), max) : Math.max(150, base - (performance.now() - t0));
      timer = setTimeout(run, wait);
    };
    return { run, get fails() { return fails; } };
  }

  /* ─── boot ─── */
  function boot() {
    odo = new Odometer($('#usd-odo'));
    odo.set('۰۰۰٬۰۰۰');
    initTheme();
    initUnit();
    initRanges();
    initConverter();
    buildCards();
    buildTape();
    initTable();
    initDialog();
    initNavSpy();
    initSpotlight();
    initResize();
    startClock();

    P.usd = poller(pollUSD, 1000, { max: 15000 });
    P.usdt = poller(pollUSDT, 1000, { max: 15000 });
    P.fx = poller(pollFX, 10000);
    P.gold = poller(pollGold, 15000);
    P.crypto = poller(pollCrypto, 30000, { hidden: 60000 });
    Object.values(P).forEach(p => p.run());

    loadUSDChart(true);
    setTimeout(loadSparks, 1000);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) Object.values(P).forEach(p => p.run());
    });
  }

  boot();
})();
