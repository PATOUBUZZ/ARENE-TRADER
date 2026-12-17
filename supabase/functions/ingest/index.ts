// =====================================================================
// TradeArena — Fonction Edge Supabase « ingest »
// ---------------------------------------------------------------------
// Reçoit automatiquement les données envoyées par les plateformes de
// trading (Expert Advisor MetaTrader, cBot cTrader, alerte TradingView,
// script Python…) et les enregistre pour le trader propriétaire de la clé.
//
// Adresse : https://<projet>.supabase.co/functions/v1/ingest   (POST, JSON)
//
// Corps accepté :
//   { "apiKey": "ta_…", "type": "trade", "symbol": "EUR/USD", "direction": "long",
//     "pnl": 165, "fees": 3.5, "size": 0.5, "entry": 1.0812, "exit": 1.0845,
//     "sl": 1.079, "tp": 1.086, "setup": "Cassure", "notes": "…", "date": "2025-01-15T14:30:00Z" }
//   { "apiKey": "ta_…", "type": "balance", "balance": 12450.8 }
//   { "apiKey": "ta_…", "type": "deposit" | "withdrawal", "amount": 500, "note": "…" }
//
// Déploiement (Supabase CLI) :
//   supabase functions deploy ingest --no-verify-jwt
// (--no-verify-jwt : les plateformes de trading n'ont pas de jeton Supabase ;
//  l'authentification se fait par la clé API personnelle du trader.)
//
// SUPABASE_URL et SUPABASE_SERVICE_ROLE_KEY sont fournies automatiquement.
// =====================================================================
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

/** Nombre au format français ou anglais : "1 234,56" / "1,234.56" */
function num(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let s = String(v).replace(/[\s\u00a0\u202f]/g, '').replace(/[^\d,.\-+eE]/g, '');
  if (s.includes(',') && s.includes('.')) {
    s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else s = s.replace(',', '.');
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : null;
}

/** Date : timestamp (s ou ms), ISO, ou format MetaTrader "2025.01.15 14:30:00" */
function parseDate(v: unknown): number {
  if (typeof v === 'number') return v < 1e12 ? v * 1000 : v;
  if (typeof v === 'string' && v.trim()) {
    const m = v.trim().match(/^(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
    if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
    const t = Date.parse(v);
    if (Number.isFinite(t)) return t;
  }
  return Date.now();
}

const newId = () => Date.now().toString(36) + crypto.randomUUID().replace(/-/g, '').slice(0, 8);

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Méthode POST uniquement' }, 405);

  let p: Record<string, unknown>;
  try { p = await req.json(); } catch { return json({ error: 'JSON invalide' }, 400); }
  if (!p || typeof p.apiKey !== 'string' || !p.apiKey) return json({ error: 'Champ "apiKey" manquant' }, 401);

  // Clé service_role : contourne la RLS, uniquement côté serveur
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });

  // 1. Retrouver le trader grâce à sa clé API
  const { data: priv } = await sb.from('profile_private').select('id').eq('api_key', p.apiKey).maybeSingle();
  if (!priv) return json({ error: 'Clé API invalide' }, 401);
  const { data: prof } = await sb.from('profiles')
    .select('id, status, default_public, initial_capital').eq('id', priv.id).single();
  if (!prof || prof.status !== 'active') return json({ error: 'Compte inactif' }, 403);

  const type = String(p.type || 'trade');
  const date = parseDate(p.date ?? p.closeTime ?? p.time);
  const now = Date.now();

  // 2. Trade fermé
  if (type === 'trade') {
    const symbol = String(p.symbol || '').toUpperCase().trim();
    const pnl = num(p.pnl ?? p.profit);
    if (!symbol) return json({ error: 'Champ "symbol" manquant' }, 400);
    if (pnl === null) return json({ error: 'Champ "pnl" manquant' }, 400);
    const dir = String(p.direction ?? p.side ?? '').toLowerCase();
    const row = {
      id: newId(), user_id: prof.id, date, symbol,
      market: String(p.market || ''),
      direction: /^(short|sell|vente|s)$/.test(dir) ? 'short' : 'long',
      size: num(p.size ?? p.volume ?? p.lots), entry: num(p.entry ?? p.openPrice), exit: num(p.exit ?? p.closePrice),
      sl: num(p.sl), tp: num(p.tp), pnl, fees: Math.abs(num(p.fees ?? p.commission) ?? 0),
      setup: String(p.setup || ''), timeframe: String(p.timeframe || ''), notes: String(p.notes || ''),
      tags: [], images: [], likes: [], hidden: false,
      public: typeof p.public === 'boolean' ? p.public : prof.default_public,
      source: 'api', created_at: now,
    };
    const { error } = await sb.from('trades').insert(row);
    if (error) return json({ error: error.message }, 500);
    return json({ ok: true, type, id: row.id });
  }

  // 3. Synchronisation du solde : l'écart avec le capital calculé devient un ajustement
  if (type === 'balance') {
    const balance = num(p.balance);
    if (balance === null) return json({ error: 'Champ "balance" invalide' }, 400);
    const [{ data: trades }, { data: flows }] = await Promise.all([
      sb.from('trades').select('pnl, fees').eq('user_id', prof.id),
      sb.from('cashflows').select('type, amount').eq('user_id', prof.id),
    ]);
    let capital = Number(prof.initial_capital) || 0;
    for (const t of trades ?? []) capital += (Number(t.pnl) || 0) - (Number(t.fees) || 0);
    for (const c of flows ?? []) {
      const a = Number(c.amount) || 0;
      capital += c.type === 'withdrawal' ? -Math.abs(a) : c.type === 'deposit' ? Math.abs(a) : a;
    }
    const diff = balance - capital;
    if (Math.abs(diff) > 1e-9) {
      const { error } = await sb.from('cashflows').insert({
        id: newId(), user_id: prof.id, type: 'adjustment', amount: diff, date,
        note: 'Synchronisation automatique du solde', source: 'api', created_at: now,
      });
      if (error) return json({ error: error.message }, 500);
    }
    return json({ ok: true, type, adjustment: diff });
  }

  // 4. Dépôt / retrait
  if (type === 'deposit' || type === 'withdrawal') {
    const amount = Math.abs(num(p.amount) ?? 0);
    if (!amount) return json({ error: 'Champ "amount" invalide' }, 400);
    const { error } = await sb.from('cashflows').insert({
      id: newId(), user_id: prof.id, type, amount, date, note: String(p.note || 'Reçu via API'), source: 'api', created_at: now,
    });
    if (error) return json({ error: error.message }, 500);
    return json({ ok: true, type });
  }

  return json({ error: `Type inconnu : ${type}` }, 400);
});
