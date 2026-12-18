/* =====================================================================
   src/ingest.js — SAISIE AUTOMATIQUE : POST /api/ingest
   ---------------------------------------------------------------------
   Reçoit les données envoyées par une plateforme de trading (EA
   MetaTrader, cBot cTrader, alerte TradingView, script Python…).
   Authentification : la clé API personnelle du trader (champ "apiKey").

   Types acceptés :
     { "apiKey": "ta_…", "type": "trade", "symbol": "EUR/USD", "direction": "long",
       "entry": 1.08, "exit": 1.085, "pnl": 50, "fees": 2, "date": "2025-01-15 14:30" }
     { "apiKey": "ta_…", "type": "balance", "balance": 12450.8 }
            → crée un ajustement = solde reçu − capital calculé
     { "apiKey": "ta_…", "type": "deposit"   | "withdrawal", "amount": 500 }
   ===================================================================== */
import { HttpError, uid, parseNum, parseDate } from './util.js';
import { toRow, insertRows, bumpVersion } from './db.js';

const num = v => { const n = parseNum(v); return Number.isFinite(n) ? n : null; };
const clip = (s, n) => String(s ?? '').slice(0, n);

function normalizeTrade(o, user) {
  const d = parseDate(o.date ?? o.closeTime ?? o.time);
  return {
    id: uid(),
    userId: user.id,
    date: Number.isFinite(d) ? d : Date.now(),
    market: clip(o.market, 40),
    symbol: clip(o.symbol, 30).toUpperCase().trim(),
    direction: /^(short|sell|vente|s)$/i.test(String(o.direction ?? o.side ?? '')) ? 'short' : 'long',
    size: num(o.size ?? o.volume ?? o.lots),
    entry: num(o.entry ?? o.openPrice), exit: num(o.exit ?? o.closePrice),
    sl: num(o.sl), tp: num(o.tp),
    pnl: num(o.pnl ?? o.profit) ?? 0,
    fees: Math.abs(num(o.fees ?? o.commission) ?? 0),
    setup: clip(o.setup, 40), timeframe: clip(o.timeframe, 10), emotion: clip(o.emotion, 40),
    discipline: Math.max(0, Math.min(5, Math.round(+o.discipline || 0))),
    tags: (Array.isArray(o.tags) ? o.tags : String(o.tags || '').split(',')).map(s => clip(s, 30).trim()).filter(Boolean).slice(0, 10),
    notes: clip(o.notes, 20000), lessons: clip(o.lessons, 5000),
    images: [], public: o.public != null ? !!o.public : user.default_public !== false,
    hidden: false, likes: [], source: 'api', createdAt: Date.now(),
  };
}

export async function ingest(sql, payload) {
  if (!payload || typeof payload !== 'object') throw new HttpError(400, 'JSON attendu');
  const key = String(payload.apiKey || '');
  if (!/^ta_[a-z0-9]{10,60}$/.test(key)) throw new HttpError(401, 'Clé API invalide');
  const [user] = await sql.query('select id, status, default_public from users where api_key = $1', [key]);
  if (!user) throw new HttpError(401, 'Clé API invalide');
  if (user.status !== 'active') throw new HttpError(403, 'Compte inactif');

  const type = String(payload.type || 'trade');
  const d = parseDate(payload.date);
  const date = Number.isFinite(d) ? d : Date.now();
  let result;

  if (type === 'trade') {
    if (!payload.symbol) throw new HttpError(400, 'Champ "symbol" manquant');
    const t = normalizeTrade(payload, user);
    await insertRows(sql, 'trades', [toRow('trades', t)]);
    result = { ok: true, type, id: t.id };
  } else if (type === 'balance') {
    const bal = parseNum(payload.balance);
    if (!Number.isFinite(bal)) throw new HttpError(400, 'Champ "balance" invalide');
    // Capital calculé = capital initial + P&L nets + mouvements (même formule que le navigateur)
    const [{ capital }] = await sql.query(
      `select u.initial_capital
        + coalesce((select sum(pnl - fees) from trades where user_id = u.id), 0)
        + coalesce((select sum(case when "type" = 'withdrawal' then -abs(amount)
                                    when "type" = 'deposit' then abs(amount) else amount end)
                    from cashflows where user_id = u.id), 0) as capital
       from users u where u.id = $1`, [user.id]);
    const diff = bal - Number(capital);
    if (Math.abs(diff) > 1e-9) {
      await insertRows(sql, 'cashflows', [toRow('cashflows', { id: uid(), userId: user.id, type: 'adjustment', amount: diff, date, note: 'Synchronisation automatique du solde', source: 'api', createdAt: Date.now() })]);
    }
    result = { ok: true, type, adjustment: diff };
  } else if (type === 'deposit' || type === 'withdrawal') {
    const amount = Math.abs(parseNum(payload.amount));
    if (!amount) throw new HttpError(400, 'Champ "amount" invalide');
    await insertRows(sql, 'cashflows', [toRow('cashflows', { id: uid(), userId: user.id, type, amount, date, note: clip(payload.note, 200) || 'Reçu via API', source: 'api', createdAt: Date.now() })]);
    result = { ok: true, type };
  } else {
    throw new HttpError(400, `Type inconnu : ${type}`);
  }
  await bumpVersion(sql);
  return result;
}
