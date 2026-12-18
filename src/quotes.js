/* =====================================================================
   src/quotes.js — COURS RÉELS pour le bandeau défilant
   GET /api/quotes?symbols=BTC/USD,EUR/USD,XAU/USD
   ---------------------------------------------------------------------
   Sources (gratuites) :
   • Cryptos ...... CoinGecko (prix + variation 24 h), secours : Binance
   • Forex ........ Frankfurter = taux officiels de la Banque centrale
                    européenne (mis à jour chaque jour ouvré ~16 h CET).
                    XOF (franc CFA) : parité fixe 1 EUR = 655,957 XOF.
                    Option FOREX_SOURCE=twelvedata (+ clé) : Forex en
                    temps réel via Twelve Data.
   • Or, argent,
     indices,
     actions ...... Twelve Data (clé gratuite TWELVEDATA_API_KEY, 800
                    crédits/jour). Sans clé, XAU/USD est estimé via le
                    jeton PAXG (adossé à 1 once d'or) de CoinGecko.

   Les réponses sont mises en cache (mémoire de l'isolat + Cache API de
   Cloudflare) pour ne pas dépasser les quotas gratuits :
   cryptos 60 s, Twelve Data 10 min, BCE 1 h.
   ===================================================================== */

const CG_IDS = {
  BTC: 'bitcoin', ETH: 'ethereum', SOL: 'solana', BNB: 'binancecoin', XRP: 'ripple', ADA: 'cardano',
  DOGE: 'dogecoin', AVAX: 'avalanche-2', DOT: 'polkadot', LTC: 'litecoin', TRX: 'tron', LINK: 'chainlink',
  TON: 'the-open-network', SHIB: 'shiba-inu', MATIC: 'matic-network', POL: 'polygon-ecosystem-token',
  PAXG: 'pax-gold', USDT: 'tether', USDC: 'usd-coin', NEAR: 'near', ATOM: 'cosmos', UNI: 'uniswap', SUI: 'sui', PEPE: 'pepe',
};
// Devises publiées par la BCE (+ XOF calculé)
const FIAT = new Set(['USD', 'EUR', 'JPY', 'GBP', 'CHF', 'CAD', 'AUD', 'NZD', 'CNY', 'HKD', 'SGD', 'SEK', 'NOK', 'DKK', 'PLN',
  'CZK', 'HUF', 'RON', 'TRY', 'ZAR', 'MXN', 'BRL', 'INR', 'KRW', 'IDR', 'ILS', 'MYR', 'PHP', 'THB', 'ISK', 'BGN', 'XOF']);
const XOF_PER_EUR = 655.957;
// Noms courants des indices → symboles Twelve Data (certains exigent un plan payant)
const INDEX_MAP = { US30: 'DJI', DJ30: 'DJI', NAS100: 'NDX', US100: 'NDX', SPX500: 'SPX', US500: 'SPX', SP500: 'SPX', GER40: 'GDAXI', DE40: 'GDAXI', UK100: 'FTSE', FRA40: 'FCHI', JP225: 'N225' };

const TTL = { crypto: 60, td: 600, ecb: 3600 };
const mem = new Map();   // cache mémoire de l'isolat

async function cached(key, ttl, loader) {
  const now = Date.now();
  const m = mem.get(key);
  if (m && m.exp > now) return m.data;
  const cacheKey = new Request('https://quotes.tradearena.cache/' + encodeURIComponent(key));
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  if (cache) {
    try {
      const hit = await cache.match(cacheKey);
      if (hit) { const data = await hit.json(); mem.set(key, { data, exp: now + ttl * 500 }); return data; }
    } catch {}
  }
  const data = await loader();
  mem.set(key, { data, exp: now + ttl * 1000 });
  if (cache) {
    try { await cache.put(cacheKey, new Response(JSON.stringify(data), { headers: { 'Cache-Control': `public, max-age=${ttl}`, 'Content-Type': 'application/json' } })); } catch {}
  }
  return data;
}

async function getJson(url, headers = {}) {
  const res = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'TradeArena/1.0', ...headers } });
  if (!res.ok) throw new Error(`${new URL(url).host} ${res.status}`);
  return res.json();
}

/** Découpe "BTC/USD", "BTCUSDT", "EURUSD", "US30" → { base, quote } */
export function splitSymbol(sym) {
  const s = String(sym).toUpperCase().replace(/\s+/g, '').split(':')[0];
  if (s.includes('/')) { const [base, quote] = s.split('/'); return { s, base, quote }; }
  if (/^[A-Z]{6}$/.test(s) && FIAT.has(s.slice(0, 3)) && FIAT.has(s.slice(3))) return { s, base: s.slice(0, 3), quote: s.slice(3) };
  const m = s.match(/^([A-Z0-9]+?)(USDT|USDC|USD|EUR)$/);
  if (m && CG_IDS[m[1]]) return { s, base: m[1], quote: m[2] };
  return { s, base: s, quote: '' };
}

function classify(sym, hasTD, fxLive) {
  const { base, quote } = splitSymbol(sym);
  if (CG_IDS[base] && ['USD', 'USDT', 'USDC', 'EUR', ''].includes(quote)) return 'crypto';
  // FOREX_SOURCE=twelvedata : Forex en temps réel via Twelve Data (sauf XOF, parité fixe)
  if (FIAT.has(base) && FIAT.has(quote)) return fxLive && hasTD && base !== 'XOF' && quote !== 'XOF' ? 'td' : 'fx';
  if ((base === 'XAU' || base === 'GOLD') && !hasTD) return 'paxg';
  return hasTD ? 'td' : 'none';
}

/* ---------- Cryptos ---------- */
async function cryptoQuotes(syms, env) {
  const ids = [...new Set(syms.map(s => CG_IDS[splitSymbol(s).base]).filter(Boolean))].sort();
  if (!ids.length) return {};
  let data;
  try {
    data = await cached('cg:' + ids.join(','), TTL.crypto, () => {
      const headers = env.COINGECKO_API_KEY ? { 'x-cg-demo-api-key': env.COINGECKO_API_KEY } : {};
      return getJson(`https://api.coingecko.com/api/v3/simple/price?ids=${ids.join(',')}&vs_currencies=usd,eur&include_24hr_change=true`, headers);
    });
  } catch (e) {
    console.warn('CoinGecko indisponible, secours Binance', e.message);
    data = await binanceFallback(ids);
  }
  const out = {};
  for (const sym of syms) {
    const { base, quote } = splitSymbol(sym);
    const d = data[CG_IDS[base]]; if (!d) continue;
    const cur = quote === 'EUR' ? 'eur' : 'usd';
    if (d[cur] != null) out[sym] = { price: d[cur], change: d[cur + '_24h_change'] ?? null, src: d.src || 'CoinGecko' };
  }
  return out;
}

async function binanceFallback(ids) {
  const inv = Object.fromEntries(Object.entries(CG_IDS).map(([k, v]) => [v, k]));
  const pairs = ids.map(id => inv[id]).filter(b => b && !['USDT', 'USDC'].includes(b)).map(b => b + 'USDT');
  if (!pairs.length) return {};
  const list = await cached('bn:' + pairs.join(','), TTL.crypto, () =>
    getJson(`https://data-api.binance.vision/api/v3/ticker/24hr?symbols=${encodeURIComponent(JSON.stringify(pairs))}`));
  const out = {};
  list.forEach(t => {
    const id = CG_IDS[t.symbol.replace(/USDT$/, '')];
    if (id) out[id] = { usd: +t.lastPrice, usd_24h_change: +t.priceChangePercent, src: 'Binance' };
  });
  return out;
}

/* ---------- Forex (BCE via Frankfurter) ---------- */
async function fxQuotes(syms) {
  const from = new Date(Date.now() - 10 * 864e5).toISOString().slice(0, 10);
  const data = await cached('ecb:' + from, TTL.ecb, () => getJson(`https://api.frankfurter.dev/v1/${from}..?base=EUR`));
  const dates = Object.keys(data.rates || {}).sort();
  if (!dates.length) return {};
  const last = data.rates[dates[dates.length - 1]], prev = data.rates[dates[dates.length - 2]] || last;
  const eurTo = (r, c) => c === 'EUR' ? 1 : c === 'XOF' ? XOF_PER_EUR : r[c];
  const out = {};
  for (const sym of syms) {
    const { base, quote } = splitSymbol(sym);
    const a = eurTo(last, base), b = eurTo(last, quote), pa = eurTo(prev, base), pb = eurTo(prev, quote);
    if (!a || !b) continue;
    const price = b / a, p0 = pb / pa;
    out[sym] = { price, change: p0 ? (price / p0 - 1) * 100 : null, src: 'BCE ' + dates[dates.length - 1] };
  }
  return out;
}

/* ---------- Twelve Data (or, indices, actions) ---------- */
async function tdQuotes(syms, env) {
  const map = {};
  syms.forEach(s => { const x = splitSymbol(s); map[s] = INDEX_MAP[x.base] || (x.quote ? `${x.base}/${x.quote}` : x.base); });
  const list = [...new Set(Object.values(map))].sort();
  if (!list.length) return {};
  const data = await cached('td:' + list.join(','), TTL.td, () =>
    getJson(`https://api.twelvedata.com/quote?symbol=${encodeURIComponent(list.join(','))}&apikey=${encodeURIComponent(env.TWELVEDATA_API_KEY)}`));
  const get = k => list.length === 1 ? data : data[k];
  const out = {};
  for (const sym of syms) {
    const d = get(map[sym]);
    if (!d || d.status === 'error' || d.code || d.close == null) continue;
    out[sym] = { price: +d.close, change: d.percent_change != null ? +d.percent_change : null, src: 'Twelve Data' };
  }
  return out;
}

async function paxgQuotes(syms, env) {
  const r = await cryptoQuotes(['PAXG/USD'], env);
  const out = {};
  if (r['PAXG/USD']) syms.forEach(s => { out[s] = { ...r['PAXG/USD'], src: 'PAXG (≈ or)' }; });
  return out;
}

/** Point d'entrée : liste de symboles → cours */
export async function getQuotes(symbols, env) {
  const hasTD = !!env.TWELVEDATA_API_KEY;
  const syms = [...new Set(symbols.map(s => String(s).trim().toUpperCase().split(':')[0]).filter(Boolean))].slice(0, 40);
  const groups = { crypto: [], fx: [], td: [], paxg: [], none: [] };
  const fxLive = String(env.FOREX_SOURCE || '').toLowerCase() === 'twelvedata';
  syms.forEach(s => groups[classify(s, hasTD, fxLive)].push(s));
  const jobs = [
    groups.crypto.length && cryptoQuotes(groups.crypto, env),
    groups.fx.length && fxQuotes(groups.fx),
    groups.td.length && tdQuotes(groups.td, env),
    groups.paxg.length && paxgQuotes(groups.paxg, env),
  ].filter(Boolean);
  const results = await Promise.allSettled(jobs);
  const quotes = {}, errors = [];
  results.forEach(r => r.status === 'fulfilled' ? Object.assign(quotes, r.value) : errors.push(String(r.reason?.message || r.reason)));
  syms.forEach(s => { if (!quotes[s]) quotes[s] = null; });
  return { quotes, ts: Date.now(), errors, unsupported: groups.none };
}
