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
     2. Sélecteur de paires (Forex / Or / indices synthétiques Deriv)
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
  let isDual = false;       // mode 2 graphiques
  let currentSymbol = 'frxXAUUSD';
  let candleBuffers = new Map(); // symbol → [] de bougies {time,open,high,low,close,volume}

  /* ---------- Configuration ---------- */
  const SYMBOLS = {
    // Forex & Or (symboles Deriv)
    'XAUUSD (Or)': 'frxXAUUSD',
    'EURUSD': 'frxEURUSD',
    'GBPUSD': 'frxGBPUSD',
    'USDJPY': 'frxUSDJPY',
    'GBPJPY': 'frxGBPJPY',
    // Indices synthétiques Deriv
    'HZ10V (Deriv 10)': '1HZ10V',
    'HZ25V (Deriv 25)': '1HZ25V',
    'HZ50V (Deriv 50)': '1HZ50V',
    'HZ75V (Deriv 75)': '1HZ75V',
    'HZ100V (Deriv 100)': '1HZ100V',
    'BOOM 1000': '1BOOM1000',
    'CRASH 1000': '1CRASH1000',
  };

  const DERIV_WS = 'wss://ws.derivws.com/websockets/v3';
  const DERIV_APP_ID = 68873;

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

  /* ---------- WebSocket Deriv ---------- */

  function connectWS() {
    ws = new WebSocket(DERIV_WS);
    ws.onopen = () => {
      console.log('[Terminal] WebSocket Deriv ouvert');
      charts.forEach(ch => subscribe(ch.symbol));
    };
    ws.onmessage = (e) => {
      try {
        const m = JSON.parse(e.data);
        if (m.msg_type === 'tick') onTick(m);
        else if (m.msg_type === 'candles') onCandles(m);
        else if (m.error) console.error('[Terminal] Erreur Deriv :', m.error);
      } catch (err) { console.error('[Terminal] Parse WS', err); }
    };
    ws.onclose = () => {
      console.log('[Terminal] WebSocket fermé, reconnexion dans 5 s');
      setTimeout(connectWS, 5000);
    };
    ws.onerror = (err) => console.error('[Terminal] WS error', err);
  }

  function subscribe(symbol) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    // Flux temps réel (ticks)
    ws.send(JSON.stringify({ ticks: symbol, subscribe: 1 }));
    // Historique des 300 dernières bougies 1 minute
    const end = Math.floor(Date.now() / 1000);
    ws.send(JSON.stringify({
      ticks_history: symbol, adjust_start_time: 1, count: 300,
      end, start: end - 300 * 60, interval: 60,
    }));
  }

  function onTick(m) {
    const t = m.tick; if (!t) return;
    const sym = t.symbol, price = t.quote, time = Math.floor(t.epoch);
    let buf = candleBuffers.get(sym) || [];
    const last = buf[buf.length - 1];
    const min = Math.floor(time / 60) * 60;

    if (last && last.time === min) {
      last.close = price; last.high = Math.max(last.high, price); last.low = Math.min(last.low, price);
    } else {
      if (last) buf.push({ time: last.time + 60, open: last.close, high: last.close, low: last.close, close: last.close, volume: 0 });
      buf.push({ time: min, open: price, high: price, low: price, close: price, volume: 0 });
    }
    if (buf.length > 300) buf = buf.slice(-300);
    candleBuffers.set(sym, buf);

    charts.forEach(ch => { if (ch.symbol === sym) updateChart(ch, buf); });

    const el = document.getElementById(`tp-${sym}`);
    if (el) el.textContent = price.toFixed(2);
  }

  function onCandles(m) {
    if (!m.candles) return;
    // Deriv ne renvoie pas le symbole dans candles_history : on applique au premier graphique sans buffer
    const candles = m.candles.map(c => ({
      time: c.epoch, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume || 0,
    }));
    for (const ch of charts) {
      if (!candleBuffers.get(ch.symbol)) {
        candleBuffers.set(ch.symbol, candles);
        updateChart(ch, candles);
        break;
      }
    }
  }
  /* ---------- Rendu de la vue ---------- */

  function render(view) {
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
                ${Object.entries(SYMBOLS).map(([n, s]) =>
                  `<option value="${s}" ${s === currentSymbol ? 'selected' : ''}>${esc(n)}</option>`
                ).join('')}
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
            <div id="terminal-prices-list">
              ${Object.entries(SYMBOLS).map(([n, s]) =>
                `<div class="terminal-price-row"><span>${esc(n)}</span><span id="tp-${s}" class="terminal-price-val">--</span></div>`
              ).join('')}
            </div>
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
      initChart(1, currentSymbol);
      if (isDual) initChart(2, currentSymbol);
    };
    $('#terminal-dual', view).onclick = () => {
      isDual = !isDual;
      render();
    };
    $('#t-ema', view).onchange = (e) => {
      settings.ema = e.target.checked;
      charts.forEach(ch => { if (!settings.ema && ch.ema) { ch.chart.removeSeries(ch.ema); ch.ema = null; } });
    };
    $('#t-vwap', view).onchange = (e) => { settings.vwap = e.target.checked; };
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
          symbol: currentSymbol.replace(/^frx/, ''),
          market: currentSymbol.startsWith('frx') ? 'Forex' : 'Synthétique',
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
        initChart(1, currentSymbol);
        if (isDual) initChart(2, currentSymbol);
        connectWS();
      } catch (err) {
        UI.toast('Chargement graphique : ' + err.message, 'err', 6000);
      }
    })();

    /* ---------- Nettoyage en quittant la page ---------- */
    return () => {
      if (ws) { ws.close(); ws = null; }
      charts.forEach(c => { try { c.chart.remove(); } catch {} });
      charts = [];
    };
  }

  function initChart(index, symbol) {
    const cid = `terminal-chart-${index}`;
    const existing = charts.find(c => c.containerId === cid);
    if (existing) {
      existing.chart.remove();
      charts = charts.filter(c => c.containerId !== cid);
    }
    createChartEl(cid, symbol);
    const obj = charts.find(c => c.containerId === cid);
    const buf = candleBuffers.get(symbol);
    if (buf) updateChart(obj, buf);
    else subscribe(symbol);
  }

  return { render };
})();