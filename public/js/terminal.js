'use strict';

/* =====================================================================
   public/js/terminal.js — TERMINAL D'ANALYSE (route #/terminal)
   ---------------------------------------------------------------------
   Onglet léger, 100 % côté client, intégré à l'espace trader existant.
   Aucune dépendance serveur dédiée : tout s'exécute dans le navigateur.

   Dépendances :
     • configs.js (Store, Auth, UI, Backend, App, Utils) — déjà chargé
     • TradingView Lightweight Charts — chargé via CDN (unpkg)

   Fonctionnalités :
     1. Graphique(s) en chandeliers (1 ou 2 côte à côte)
     2. Sélecteur de paires (Forex, métaux, crypto, indices boursiers)
     3. Indicateurs : EMA, VWAP, zones horaires exclues (22:00–04:00, 13:00–14:00)
     4. Flux WebSocket (Deriv API publique — ticks + historique bougies 1 min)
     5. Bouton "Enregistrer le setup dans le journal" → POST /api/data/trades
   ===================================================================== */

const Terminal = (() => {
  /* ---------- Références Lightweight Charts (chargées asynchronously) ---------- */
  let lc = null; // window.LightweightCharts

  /* ---------- État ---------- */
  let charts = [];          // { chart, series, ema, vwap, symbol, containerId }
  let ws = null;            // WebSocket Deriv
  let retry = null;         // minuterie de reconnexion
  let generation = 0;       // ignore un chargement devenu obsolète
  let currentView = null;
  let isDual = false;       // mode 2 graphiques
  let currentSymbol = 'frxXAUUSD';
  let candleBuffers = new Map(); // symbol → [] de bougies {time,open,high,low,close,volume}

  /* ---------- Configuration ---------- */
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

  const settings = { ema: true, vwap: true, zones: true, emaPeriod: 20 };

  /* ---------- Utilitaires ---------- */
  const esc = UI.esc;

  /** Charge Lightweight Charts depuis le CDN (une seule fois) */
  function loadChartsLib() {
    return new Promise((resolve, reject) => {
      if (window.LightweightCharts) return resolve(window.LightweightCharts);
      const s = document.createElement('script');
      s.src = 'https://unpkg.com/lightweight-charts@4.2.0/dist/lightweight-charts.standalone.production.js';
      s.onload = () => resolve(window.LightweightCharts);
      s.onerror = () => reject(new Error('Chargement de Lightweight Charts impossible'));
      document.head.appendChild(s);
    });
  }

  /* ---------- Indicateurs ---------- */

  /** EMA (moyenne mobile exponentielle) simple */
  function computeEMA(prices, period) {
    if (!prices.length) return [];
    const k = 2 / (period + 1);
    const out = [prices[0]];
    for (let i = 1; i < prices.length; i++) {
      out.push(prices[i] * k + out[i - 1] * (1 - k));
    }
    return out;
  }

  /** VWAP cumulative : Σ(prix typique × volume) / Σ volume.
     Deriv ne fournit pas de volume réel sur les ticks : volume = 1 par défaut.
     Remplacez par le volume réel si votre flux Forex/Or le fournit. */
  function computeVWAP(candles) {
    let ctpv = 0, cv = 0;
    return candles.map(c => {
      const tp = (c.high + c.low + c.close) / 3;
      const v = c.volume || 1;
      ctpv += tp * v; cv += v;
      return cv > 0 ? ctpv / cv : c.close;
    });
  }

  /** Vérifie si un timestamp (secondes UTC) est dans une zone exclue */
  function isExcludedZone(ts) {
    const d = new Date(ts * 1000);
    const t = d.getUTCHours() * 60 + d.getUTCMinutes();
    // 22:00–04:00 (nuit) ou 13:00–14:00 (pause)
    return (t >= 22 * 60 || t < 4 * 60) || (t >= 13 * 60 && t < 14 * 60);
  }
  /* ---------- Graphiques ---------- */

  function createChartEl(containerId, symbol) {
    const container = document.getElementById(containerId);
    if (!container) return null;
    container.innerHTML = '';

    const chart = lc.createChart(container, {
      layout: { background: { type: 'solid', color: '#0b0f17' }, textColor: '#e2e7f0' },
      grid: { vertLines: { color: '#1c2536' }, horzLines: { color: '#1c2536' } },
      width: container.clientWidth || 560,
      height: container.clientHeight || 360,
      rightPriceScale: { scaleMargins: { top: 0.08, bottom: 0.08 } },
      timeScale: { timeVisible: true, secondsVisible: false, borderColor: '#1c2536' },
    });

    const cs = chart.addCandlestickSeries({
      upColor: '#16c784', downColor: '#ea3943', borderVisible: false,
      wickUpColor: '#16c784', wickDownColor: '#ea3943',
    });

    let ema = null, vwap = null;
    if (settings.ema) ema = chart.addLineSeries({ color: '#4c8dff', lineWidth: 1.5 });
    if (settings.vwap) vwap = chart.addLineSeries({ color: '#f0b90b', lineWidth: 1.5 });

    const obj = { chart, series: cs, ema, vwap, symbol, containerId };
    charts.push(obj);
    return obj;
  }

  function updateChart(obj, candles) {
    obj.series.setData(candles);
    if (obj.ema && settings.ema) {
      const emas = computeEMA(candles.map(c => c.close), settings.emaPeriod);
      obj.ema.setData(candles.map((c, i) => ({ time: c.time, value: emas[i] })));
    }
    if (obj.vwap && settings.vwap) {
      const vwaps = computeVWAP(candles);
      obj.vwap.setData(candles.map((c, i) => ({ time: c.time, value: vwaps[i] })));
    }
  }

  /* ---------- WebSocket Deriv (API publique, sans authentification) ---------- */

  function closeWS() {
    clearTimeout(retry);
    if (!ws) return;
    ws.onopen = ws.onmessage = ws.onclose = null;   // pas de reconnexion fantôme
    ws.close();
    ws = null;
  }

  /** (Re)ouvre le flux pour les symboles affichés */
  function connectWS() {
    closeWS();
    ws = new WebSocket(DERIV_WS);
    ws.onopen = () => new Set(charts.map(c => c.symbol)).forEach(subscribe);
    ws.onmessage = e => {
      try { onMessage(JSON.parse(e.data)); }
      catch (err) { console.error('[Terminal] Message Deriv', err); }
    };
    ws.onclose = () => { retry = setTimeout(connectWS, 5000); };
  }

  /** Historique des 300 dernières bougies M1, puis mises à jour en direct */
  function subscribe(symbol) {
    ws.send(JSON.stringify({
      ticks_history: symbol, style: 'candles', granularity: 60,
      count: 300, end: 'latest', subscribe: 1,
    }));
  }

  const toCandle = (c, time) => ({
    time: Number(time), open: Number(c.open), high: Number(c.high),
    low: Number(c.low), close: Number(c.close),
  });

  function onMessage(m) {
    const symbol = m.echo_req?.ticks_history;
    if (m.error) {
      console.error('[Terminal] Erreur Deriv :', m.error);
      UI.toast(`${symbol || 'Deriv'} : ${m.error.message}`, 'err', 6000);
      return;
    }
    if (!symbol) return;
    let buf = candleBuffers.get(symbol) || [];
    if (m.msg_type === 'candles') {
      buf = m.candles.map(c => toCandle(c, c.epoch));
    } else if (m.msg_type === 'ohlc') {
      const c = toCandle(m.ohlc, m.ohlc.open_time);
      const last = buf[buf.length - 1];
      if (last && last.time === c.time) buf[buf.length - 1] = c;
      else if (!last || c.time > last.time) buf.push(c);
      buf = buf.slice(-300);
    } else return;

    candleBuffers.set(symbol, buf);
    charts.forEach(ch => { if (ch.symbol === symbol) updateChart(ch, buf); });
    const el = document.getElementById(`tp-${symbol}`);
    const price = buf[buf.length - 1]?.close;
    if (el && price !== undefined) el.textContent = String(price);
  }

  /* ---------- Rendu de la vue ---------- */

  function render(view) {
    currentView = view;
    const gen = ++generation;
    const me = App.me();
    const dualCls = isDual ? '' : 'hidden';

    view.innerHTML = `
      <div class="terminal-wrap">
        <aside class="terminal-sidebar">
          <div class="terminal-brand">
            <span class="terminal-title">🖥️ Terminal d'analyse</span>
          </div>

          <div class="terminal-section">
            <label class="field"><span>Marché</span>
              <select id="terminal-pair" class="input">
                ${Object.entries(GROUPS).map(([g, list]) => `<optgroup label="${esc(g)}">${Object.entries(list).map(([n, s]) =>
                  `<option value="${s}" ${s === currentSymbol ? 'selected' : ''}>${esc(n)}</option>`
                ).join('')}</optgroup>`).join('')}
              </select>
            </label>
            <div class="row">
              <button class="btn btn-primary btn-sm btn-block" id="terminal-dual">
                ${isDual ? '1 graphique' : '2 graphiques'}
              </button>
            </div>
          </div>

          <div class="terminal-section">
            <h4>Indicateurs</h4>
            <label class="check"><input type="checkbox" id="t-ema" ${settings.ema ? 'checked' : ''}> EMA ${settings.emaPeriod}</label>
            <label class="check"><input type="checkbox" id="t-vwap" ${settings.vwap ? 'checked' : ''}> VWAP</label>
            <label class="check"><input type="checkbox" id="t-zones" ${settings.zones ? 'checked' : ''}>
              Zones exclues (22:00–04:00, 13:00–14:00)
            </label>
          </div>

          <div class="terminal-section terminal-prices">
            <h4>Prix en direct</h4>
            <div class="terminal-price-row"><span id="tp-name">${esc(nameOf(currentSymbol))}</span><span id="tp-${currentSymbol}" class="terminal-price-val">--</span></div>
          </div>

          <div class="terminal-actions">
            <button class="btn btn-primary btn-block" id="terminal-save">
              💾 Enregistrer le setup dans le journal
            </button>
            <p class="small muted">Symbole, prix et heure envoyés à votre journal de trading.</p>
          </div>
        </aside>

        <div class="terminal-main">
          <div class="terminal-charts">
            <div id="terminal-chart-1" class="terminal-chart"></div>
            <div id="terminal-chart-2" class="terminal-chart ${dualCls}"></div>
          </div>
        </div>
      </div>
    `;

    /* ---------- Événements ---------- */
    $('#terminal-pair', view).onchange = (e) => {
      currentSymbol = e.target.value;
      closeCharts();
      render(currentView);
    };
    $('#terminal-dual', view).onclick = () => {
      isDual = !isDual;
      closeCharts();
      render(currentView);
    };
    $('#t-ema', view).onchange = (e) => {
      settings.ema = e.target.checked;
      redraw();
    };
    $('#t-vwap', view).onchange = (e) => { settings.vwap = e.target.checked; redraw(); };
    $('#t-zones', view).onchange = (e) => { settings.zones = e.target.checked; };

    $('#terminal-save', view).onclick = async () => {
      if (!me) return UI.toast('Connectez-vous pour enregistrer', 'err');
      const el = document.getElementById(`tp-${currentSymbol}`);
      const price = el ? parseFloat(el.textContent) : 0;
      if (!price) return UI.toast('Aucun prix disponible pour ce symbole', 'err');

      try {
        await Store.insert('trades', {
          userId: me.id,
          date: Date.now(),
          symbol: nameOf(currentSymbol),
          market: marketOf(currentSymbol),
          direction: 'long',
          entry: price,
          exit: price,
          pnl: 0,
          fees: 0,
          setup: 'Terminal',
          timeframe: 'M1',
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
    };

    /* ---------- Initialisation graphiques ---------- */
    (async () => {
      try {
        await loadChartsLib();
        if (gen !== generation) return;          // page quittée entre-temps
        lc = window.LightweightCharts;
        initChart(1, currentSymbol);
        if (isDual) initChart(2, currentSymbol);
        connectWS();
      } catch (err) {
        UI.toast('Chargement graphique : ' + err.message, 'err', 6000);
      }
    })();

    /* ---------- Nettoyage en quittant la page ---------- */
    return () => {
      generation++;
      closeCharts();
    };
  }

  function initChart(index, symbol) {
    const cid = `terminal-chart-${index}`;
    const existing = charts.find(c => c.containerId === cid);
    if (existing) {
      existing.chart.remove();
      charts = charts.filter(c => c.containerId !== cid);
    }
    const obj = createChartEl(cid, symbol);
    const buf = candleBuffers.get(symbol);
    if (obj && buf) updateChart(obj, buf);
  }

  function redraw() {
    charts.map(c => Number(c.containerId.slice(-1))).forEach(i => initChart(i, currentSymbol));
  }

  function closeCharts() {
    closeWS();
    charts.forEach(c => { try { c.chart.remove(); } catch {} });
    charts = [];
  }

  return { render };
})();