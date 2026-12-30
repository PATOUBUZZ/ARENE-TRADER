'use strict';

/* =====================================================================
   public/js/terminal.js — TERMINAL D'ANALYSE (route #/terminal)
   Forex, métaux, crypto, indices boursiers (API publique Deriv).
   1 ou 2 graphiques indépendants, liste de suivi en direct, plein écran.
   Les réglages sont gardés dans ce navigateur.
   ===================================================================== */

const Terminal = (() => {
  const GROUPS = {
    'Forex — majeures': { 'EUR/USD': 'frxEURUSD', 'GBP/USD': 'frxGBPUSD', 'USD/JPY': 'frxUSDJPY', 'USD/CHF': 'frxUSDCHF', 'USD/CAD': 'frxUSDCAD', 'AUD/USD': 'frxAUDUSD', 'NZD/USD': 'frxNZDUSD' },
    'Forex — croisées': { 'EUR/GBP': 'frxEURGBP', 'EUR/JPY': 'frxEURJPY', 'EUR/CHF': 'frxEURCHF', 'EUR/AUD': 'frxEURAUD', 'EUR/CAD': 'frxEURCAD', 'EUR/NZD': 'frxEURNZD', 'GBP/JPY': 'frxGBPJPY', 'GBP/CHF': 'frxGBPCHF', 'GBP/AUD': 'frxGBPAUD', 'GBP/CAD': 'frxGBPCAD', 'GBP/NZD': 'frxGBPNZD', 'AUD/JPY': 'frxAUDJPY', 'AUD/CAD': 'frxAUDCAD', 'AUD/CHF': 'frxAUDCHF', 'AUD/NZD': 'frxAUDNZD', 'NZD/JPY': 'frxNZDJPY' },
    'Forex — autres': { 'USD/MXN': 'frxUSDMXN', 'USD/NOK': 'frxUSDNOK', 'USD/PLN': 'frxUSDPLN', 'USD/SEK': 'frxUSDSEK' },
    'Métaux': { 'Or (XAU/USD)': 'frxXAUUSD', 'Argent (XAG/USD)': 'frxXAGUSD', 'Platine (XPT/USD)': 'frxXPTUSD', 'Palladium (XPD/USD)': 'frxXPDUSD' },
    'Crypto': { 'BTC/USD': 'cryBTCUSD', 'ETH/USD': 'cryETHUSD' },
    'Indices': { 'DAX 40': 'OTC_GDAXI', 'US 30': 'OTC_DJI', 'US 500': 'OTC_SPC', 'US Tech 100': 'OTC_NDX', 'UK 100': 'OTC_FTSE', 'France 40': 'OTC_FCHI', 'Japon 225': 'OTC_N225' },
  };
  const SYMBOLS = Object.assign({}, ...Object.values(GROUPS));
  const nameOf = code => Object.keys(SYMBOLS).find(n => SYMBOLS[n] === code) || code;
  const marketOf = code => Object.keys(GROUPS).find(g => Object.values(GROUPS[g]).includes(code)).split(' — ')[0].replace('Métaux', 'Matières premières');

  const DERIV_WS = 'wss://api.derivws.com/trading/v1/options/ws/public';
  const LIB = 'https://unpkg.com/lightweight-charts@4.2.0/dist/lightweight-charts.standalone.production.js';
  const TIMEFRAMES = { M1: 60, M5: 300, M15: 900, H1: 3600, H4: 14400, D1: 86400 };
  const tfName = s => Object.keys(TIMEFRAMES).find(k => TIMEFRAMES[k] === s);
  const KEY = 'ta_terminal';
  const DEFAULTS = {
    dual: false, active: 0, list: true, ema: true, ema50: false, zones: false,
    charts: [{ symbol: 'frxXAUUSD', tf: 300 }, { symbol: 'frxEURUSD', tf: 900 }],
    watch: ['frxXAUUSD', 'frxEURUSD', 'frxGBPUSD', 'frxUSDJPY', 'frxGBPJPY', 'cryBTCUSD', 'OTC_GDAXI', 'OTC_DJI', 'OTC_NDX'],
  };

  const known = s => Object.values(SYMBOLS).includes(s);
  function loadPrefs() {
    let p = {};
    try { p = JSON.parse(localStorage.getItem(KEY)) || {}; } catch {}
    const out = { ...DEFAULTS, ...p };
    out.charts = DEFAULTS.charts.map((d, i) => {
      const c = { ...d, ...(p.charts?.[i] || {}) };
      return known(c.symbol) && tfName(c.tf) ? c : { ...d };
    });
    out.watch = (Array.isArray(out.watch) ? out.watch : DEFAULTS.watch).filter(known);
    return out;
  }
  const savePrefs = () => { try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch {} };

  let prefs, root = null, full = false, generation = 0, onKey = null, onFs = null;
  let panes = [];              // { index, chart, candle, ema, ema50, zone, feed, data }
  let watchFeed = null;
  const quotes = new Map();    // symbole → { price, change }
  const esc = UI.esc;

  const digits = (s, p) => s.startsWith('frx') && !/X(AU|AG|PT|PD)/.test(s) ? (/JPY|MXN|NOK|SEK|PLN/.test(s) ? 3 : 5) : 2;
  const fmt = (s, p) => Number(p).toFixed(digits(s, p));
  /* Heure affichée = heure locale du navigateur (le flux est en UTC) */
  const local = t => t - new Date(t * 1000).getTimezoneOffset() * 60;

  function loadChartsLib() {
    return new Promise((resolve, reject) => {
      if (window.LightweightCharts) return resolve();
      const s = document.createElement('script');
      s.src = LIB;
      s.onload = () => resolve();
      s.onerror = () => { s.remove(); reject(new Error('Chargement de la bibliothèque graphique impossible')); };
      document.head.appendChild(s);
    });
  }

  /* ---------- Flux Deriv : une connexion par usage, reconnexion automatique ---------- */
  function openFeed(requests, onData, onState) {
    let ws, retry, closed = false;
    const timers = [];
    const connect = () => {
      ws = new WebSocket(DERIV_WS);
      ws.onopen = () => {
        onState?.(true);
        // envois espacés pour ne pas dépasser la limite de requêtes
        requests.forEach((r, i) => timers.push(setTimeout(() => ws.readyState === 1 && ws.send(JSON.stringify(r)), i * 120)));
      };
      ws.onmessage = e => { try { onData(JSON.parse(e.data)); } catch (err) { console.error('[Terminal]', err); } };
      ws.onclose = () => {
        onState?.(false);
        timers.splice(0).forEach(clearTimeout);
        if (!closed) retry = setTimeout(connect, 5000);
      };
    };
    connect();
    return () => { closed = true; clearTimeout(retry); timers.forEach(clearTimeout); ws.onclose = ws.onmessage = ws.onopen = null; ws.close(); };
  }

  const history = (symbol, granularity, count) => ({
    ticks_history: symbol, style: 'candles', granularity, count, end: 'latest', subscribe: 1,
  });
  const toCandle = (c, t) => ({ time: Number(t), open: +c.open, high: +c.high, low: +c.low, close: +c.close });

  /* Fusionne un message (historique ou bougie en cours) dans une série */
  function merge(data, m) {
    if (m.msg_type === 'candles') return m.candles.map(c => toCandle(c, c.epoch));
    if (m.msg_type !== 'ohlc') return null;
    const c = toCandle(m.ohlc, m.ohlc.open_time), last = data[data.length - 1];
    if (last && c.time < last.time) return null;
    if (last && last.time === c.time) data[data.length - 1] = c; else data.push(c);
    if (data.length > 1000) data.shift();
    return data;
  }

  /* ---------- Indicateurs ---------- */
  function ema(data, period) {
    const k = 2 / (period + 1);
    let v = data[0]?.close;
    return data.map(c => ({ time: local(c.time), value: (v = c.close * k + v * (1 - k)) }));
  }
  const excluded = t => { const h = new Date(t * 1000).getUTCHours(); return h >= 22 || h < 4 || h === 13; };

  /* ---------- Graphiques ---------- */
  function paint(p) {
    const { symbol, tf } = prefs.charts[p.index];
    if (!p.data.length) return;
    p.candle.setData(p.data.map(c => ({ ...c, time: local(c.time) })));
    p.ema.setData(prefs.ema ? ema(p.data, 20) : []);
    p.ema50.setData(prefs.ema50 ? ema(p.data, 50) : []);
    p.zone.setData(prefs.zones && tf < 14400 ? p.data.map(c => ({ time: local(c.time), value: excluded(c.time) ? 1 : 0 })) : []);
    const last = p.data[p.data.length - 1];
    root.querySelector(`[data-pane="${p.index}"] .tm-last`).textContent = fmt(symbol, last.close);
  }

  function createPane(index) {
    const box = root.querySelector(`[data-pane="${index}"] .tm-canvas`);
    const { symbol, tf } = prefs.charts[index];
    const css = getComputedStyle(document.documentElement);
    const v = (n, d) => css.getPropertyValue(n).trim() || d;
    const chart = LightweightCharts.createChart(box, {
      autoSize: true,
      layout: { background: { type: 'solid', color: v('--panel', '#0f1521') }, textColor: v('--text', '#e2e7f0') },
      grid: { vertLines: { color: v('--border', '#1c2536') }, horzLines: { color: v('--border', '#1c2536') } },
      crosshair: { mode: 0 },
      rightPriceScale: { borderColor: v('--border', '#1c2536') },
      timeScale: { timeVisible: true, secondsVisible: false, borderColor: v('--border', '#1c2536') },
    });
    const zone = chart.addHistogramSeries({ priceScaleId: 'zones', color: 'rgba(148,163,184,.16)', priceLineVisible: false, lastValueVisible: false });
    chart.priceScale('zones').applyOptions({ scaleMargins: { top: 0, bottom: 0 } });
    const d = digits(symbol);
    const candle = chart.addCandlestickSeries({
      upColor: '#16c784', downColor: '#ea3943', borderVisible: false, wickUpColor: '#16c784', wickDownColor: '#ea3943',
      priceFormat: { type: 'price', precision: d, minMove: 1 / 10 ** d },
    });
    const line = color => chart.addLineSeries({ color, lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
    const p = { index, chart, candle, zone, ema: line('#4c8dff'), ema50: line('#f0b90b'), data: [] };
    const status = root.querySelector(`[data-pane="${index}"] .tm-status`);
    status.textContent = 'Chargement…';
    p.feed = openFeed([history(symbol, tf, 500)], m => {
      if (m.error) { status.textContent = `${nameOf(symbol)} : ${m.error.message}`; return; }
      const data = merge(p.data, m);
      if (!data) return;
      const first = !p.data.length;
      p.data = data; status.textContent = '';
      paint(p);
      if (first) p.chart.timeScale().setVisibleLogicalRange({ from: data.length - 90, to: data.length + 3 });
    }, up => { if (!up) status.textContent = 'Connexion perdue, nouvelle tentative…'; });
    return p;
  }

  function closePanes() {
    panes.forEach(p => { p.feed(); p.chart.remove(); });
    panes = [];
  }

  function buildPanes() {
    closePanes();
    if (!window.LightweightCharts) return;
    if (!prefs.dual) prefs.active = 0;
    panes = (prefs.dual ? [0, 1] : [0]).map(createPane);
  }

  /* ---------- Liste de suivi ---------- */
  function renderWatch() {
    const ul = root.querySelector('.tm-rows');
    const current = prefs.charts[prefs.active].symbol;
    ul.innerHTML = prefs.watch.map(s => {
      const q = quotes.get(s);
      return `<li class="${s === current ? 'on' : ''}">
        <button class="tm-pick" data-symbol="${s}"><span>${esc(nameOf(s))}</span><span>${q?.price != null ? fmt(s, q.price) : '--'}</span>
        <span class="${q?.change > 0 ? 'up' : q?.change < 0 ? 'down' : ''}">${q?.change != null ? (q.change > 0 ? '+' : '') + q.change.toFixed(2) + ' %' : (q?.error ? 'indisponible' : '')}</span></button>
        <button class="tm-del" data-del="${s}" aria-label="Retirer ${esc(nameOf(s))}">×</button></li>`;
    }).join('') || '<li class="tm-empty">Ajoutez un actif avec le menu ci-dessus.</li>';
  }

  function updateRow(s) {
    const b = root?.querySelector(`.tm-pick[data-symbol="${s}"]`), q = quotes.get(s);
    if (!b || !q) return;
    const [, price, change] = b.children;
    price.textContent = q.price != null ? fmt(s, q.price) : '--';
    change.textContent = q.change != null ? (q.change > 0 ? '+' : '') + q.change.toFixed(2) + ' %' : q.error ? 'indisponible' : '';
    change.className = q.change > 0 ? 'up' : q.change < 0 ? 'down' : '';
  }

  function startWatch() {
    watchFeed?.();
    watchFeed = null;
    if (!prefs.watch.length) return;
    const days = new Map();
    watchFeed = openFeed(prefs.watch.map(s => history(s, 86400, 2)), m => {
      const s = m.echo_req?.ticks_history;
      if (!s) return;
      if (m.error) { quotes.set(s, { error: true }); return updateRow(s); }
      const data = merge(days.get(s) || [], m);
      if (!data?.length) return;
      days.set(s, data);
      const last = data[data.length - 1], ref = data[data.length - 2]?.close ?? last.open;
      quotes.set(s, { price: last.close, change: (last.close / ref - 1) * 100 });
      updateRow(s);
    });
  }

  /* ---------- Plein écran (palettes et menus masqués) ---------- */
  function setFull(on) {
    full = on;
    root.classList.toggle('full', on);
    document.body.classList.toggle('tm-lock', on);
    root.querySelector('[data-act="full"]').textContent = on ? 'Quitter le plein écran' : 'Plein écran';
    // iPhone n'a pas l'API plein écran : la classe CSS suffit alors
    if (on && !document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
    if (!on && document.fullscreenElement) document.exitFullscreen?.();
  }

  async function saveSetup() {
    const me = App.me();
    const chart = prefs.charts[prefs.active];
    const symbol = chart.symbol;
    if (!me) return UI.toast('Connectez-vous pour enregistrer', 'err');
    const data = panes[prefs.active]?.data;
    const price = data?.[data.length - 1]?.close;
    if (!price) return UI.toast('Aucun prix disponible pour ce symbole', 'err');
      try {
        await Store.insert('trades', {
          userId: me.id,
          date: Date.now(),
          symbol: nameOf(symbol),
          market: marketOf(symbol),
          direction: 'long',
          entry: price,
          exit: price,
          pnl: 0,
          fees: 0,
          setup: 'Terminal',
          timeframe: tfName(chart.tf),
          emotion: '🎯 Confiant',
          discipline: 5,
          notes: `Setup capturé depuis le Terminal d'analyse`,
          lessons: '',
          tags: ['terminal'],
          images: [],
          public: me.defaultPublic,
          source: 'terminal',
        });
        UI.toast('Setup enregistré dans votre journal ✔', 'ok');
        if (Backend.remote) await Store.flush();
      } catch (err) {
        UI.toast('Erreur enregistrement : ' + err.message, 'err', 6000);
      }
  }

  /* ---------- Vue ---------- */
  const options = selected => Object.entries(GROUPS).map(([g, list]) => `<optgroup label="${esc(g)}">${Object.entries(list)
    .map(([n, s]) => `<option value="${s}" ${s === selected ? 'selected' : ''}>${esc(n)}</option>`).join('')}</optgroup>`).join('');

  const paneHtml = i => `
    <section class="tm-pane" data-pane="${i}">
      <header>
        <select class="input tm-symbol" aria-label="Actif du graphique ${i + 1}">${options(prefs.charts[i].symbol)}</select>
        <select class="input tm-tf" aria-label="Unité de temps">${Object.entries(TIMEFRAMES)
          .map(([n, s]) => `<option value="${s}" ${s === prefs.charts[i].tf ? 'selected' : ''}>${n}</option>`).join('')}</select>
        <b class="tm-last">--</b>
      </header>
      <div class="tm-canvas"></div>
      <p class="tm-status" role="status"></p>
    </section>`;

  function layout() {
    root.classList.toggle('dual', prefs.dual);
    root.classList.toggle('nolist', !prefs.list);
    root.querySelectorAll('[data-toggle]').forEach(b => b.setAttribute('aria-pressed', !!prefs[b.dataset.toggle]));
  }

  function renderCharts() {
    closePanes();
    if (!prefs.dual) prefs.active = 0;
    root.querySelector('.tm-grid').innerHTML = (prefs.dual ? [0, 1] : [0]).map(paneHtml).join('');
    layout(); markActive(); buildPanes();
  }

  function markActive() {
    root.querySelectorAll('.tm-pane').forEach(el => el.classList.toggle('active', prefs.dual && +el.dataset.pane === prefs.active));
  }

  function render(view) {
    const gen = ++generation;
    prefs = loadPrefs();
    view.innerHTML = `
      <div class="tm">
        <div class="tm-bar">
          <button class="tm-btn" data-toggle="dual">2 graphiques</button>
          <button class="tm-btn" data-toggle="ema">EMA 20</button>
          <button class="tm-btn" data-toggle="ema50">EMA 50</button>
          <button class="tm-btn" data-toggle="zones" title="Grise 22h–04h et 13h–14h (UTC)">Zones exclues</button>
          <button class="tm-btn" data-toggle="list">Liste</button>
          <span class="tm-space"></span>
          <button class="tm-btn" data-act="save">Noter au journal</button>
          <button class="tm-btn primary" data-act="full">Plein écran</button>
        </div>
        <div class="tm-grid"></div>
        <aside class="tm-watch">
          <select class="input tm-add" aria-label="Ajouter un actif à la liste"><option value="">+ Ajouter un actif</option>${options()}</select>
          <div class="tm-head"><span>Actif</span><span>Prix</span><span>Jour</span></div>
          <ul class="tm-rows"></ul>
        </aside>
      </div>`;
    root = view.querySelector('.tm');

    root.onclick = e => {
      const t = e.target.closest('button');
      const pane = e.target.closest('.tm-pane');
      if (pane) { prefs.active = +pane.dataset.pane; markActive(); renderWatch(); savePrefs(); }
      if (!t) return;
      const { toggle, act, symbol, del } = t.dataset;
      if (toggle) {
        prefs[toggle] = !prefs[toggle];
        if (toggle === 'dual') { renderCharts(); renderWatch(); }
        else { layout(); panes.forEach(paint); }
      }
      if (act === 'full') setFull(!full);
      if (act === 'save') saveSetup();
      if (symbol) { prefs.charts[prefs.active].symbol = symbol; renderCharts(); renderWatch(); }
      if (del) { prefs.watch = prefs.watch.filter(s => s !== del); renderWatch(); startWatch(); }
      savePrefs();
    };
    root.onchange = e => {
      const el = e.target;
      if (el.classList.contains('tm-add')) {
        if (el.value && !prefs.watch.includes(el.value)) { prefs.watch.push(el.value); startWatch(); }
        el.value = '';
      } else {
        const i = +el.closest('.tm-pane').dataset.pane;
        prefs.active = i;
        if (el.classList.contains('tm-symbol')) prefs.charts[i].symbol = el.value;
        else prefs.charts[i].tf = +el.value;
        renderCharts();
      }
      renderWatch(); savePrefs();
    };

    onKey = e => { if (e.key === 'Escape' && full) setFull(false); };
    onFs = () => { if (!document.fullscreenElement && full) setFull(false); };
    document.addEventListener('keydown', onKey);
    document.addEventListener('fullscreenchange', onFs);

    renderCharts(); renderWatch(); startWatch();
    loadChartsLib()
      .then(() => { if (gen === generation) buildPanes(); })
      .catch(err => UI.toast(err.message, 'err', 6000));

    return () => {
      generation++;
      if (full) setFull(false);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('fullscreenchange', onFs);
      closePanes();
      watchFeed?.(); watchFeed = null;
      root = null;
    };
  }

  return { render };
})();
