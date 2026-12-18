/* =====================================================================
   src/db.js — accès à la base NEON (PostgreSQL)
   ---------------------------------------------------------------------
   Utilise le pilote officiel @neondatabase/serverless en mode HTTP :
   chaque requête SQL est un simple appel HTTPS, idéal pour Cloudflare
   (pas de connexion TCP à maintenir).

   Le navigateur manipule des objets « camelCase » (userId, createdAt…)
   alors que les colonnes SQL sont en « snake_case » (user_id,
   created_at…). toRow() / fromRow() font la conversion.
   ===================================================================== */
import { neon } from '@neondatabase/serverless';
import { HttpError } from './util.js';

let cached = null;

/** Client SQL (réutilisé tant que l'isolat Cloudflare reste chaud) */
export function getSql(env) {
  const url = env.DATABASE_URL;
  if (!url) throw new HttpError(500, 'Configuration incomplète : la variable DATABASE_URL (chaîne de connexion Neon) est absente. Voir le guide, étape 4.');
  if (!cached || cached.url !== url) cached = { url, sql: neon(url) };
  return cached.sql;
}

/* ---------------------------------------------------------------------
   Description des collections exposées au navigateur
   --------------------------------------------------------------------- */
export const TABLES = {
  users: ['id', 'email', 'name', 'role', 'status', 'bio', 'market', 'strategy', 'color', 'currency', 'initial_capital', 'start_date', 'goal_capital', 'public', 'show_amounts', 'default_public', 'theme', 'api_key', 'completed_courses', 'last_login', 'created_at', 'updated_at'],
  trades: ['id', 'user_id', 'date', 'market', 'symbol', 'direction', 'size', 'entry', 'exit', 'sl', 'tp', 'multiplier', 'pnl', 'fees', 'setup', 'timeframe', 'emotion', 'discipline', 'tags', 'notes', 'lessons', 'images', 'public', 'hidden', 'likes', 'source', 'created_at', 'updated_at'],
  cashflows: ['id', 'user_id', 'type', 'amount', 'date', 'note', 'source', 'created_at', 'updated_at'],
  courses: ['id', 'title', 'description', 'category', 'level', 'duration', 'video_url', 'content', 'published', 'members_only', 'position', 'created_at', 'updated_at'],
  battles: ['id', 'title', 'description', 'participants', 'start_at', 'end_at', 'metric', 'public', 'approved', 'created_by', 'created_at', 'updated_at'],
  announcements: ['id', 'text', 'active', 'created_at', 'updated_at'],
  comments: ['id', 'trade_id', 'user_id', 'text', 'created_at', 'updated_at'],
  logs: ['id', 'user_id', 'action', 'detail', 'created_at'],
};
const JSON_COLS = new Set(['tags', 'images', 'likes', 'participants', 'completed_courses']);
const BIGINT_COLS = new Set(['created_at', 'updated_at', 'date', 'start_date', 'last_login', 'start_at', 'end_at']);
const NUM_COLS = new Set(['initial_capital', 'goal_capital', 'size', 'entry', 'exit', 'sl', 'tp', 'multiplier', 'pnl', 'fees', 'amount', 'discipline', 'duration', 'position']);
const BOOL_COLS = new Set(['public', 'show_amounts', 'default_public', 'hidden', 'published', 'members_only', 'approved', 'active']);
// Noms réservés en SQL / en JavaScript
const RENAME = { order: 'position', start: 'start_at', end: 'end_at' };
const UNRENAME = { position: 'order', start_at: 'start', end_at: 'end' };

export const q = c => `"${c}"`;          // identifiant SQL entre guillemets
const snake = k => RENAME[k] || k.replace(/[A-Z]/g, m => '_' + m.toLowerCase());
const camel = k => UNRENAME[k] || k.replace(/_([a-z])/g, (_, c) => c.toUpperCase());

/** Valeur JS → paramètre SQL */
function toValue(col, v) {
  if (v === undefined) return undefined;
  if (JSON_COLS.has(col)) return JSON.stringify(Array.isArray(v) ? v : (v == null ? [] : v));
  if (v === null) return null;
  if (BIGINT_COLS.has(col)) { const n = Math.round(Number(v)); return Number.isFinite(n) ? n : null; }
  if (NUM_COLS.has(col)) { const n = Number(v); return Number.isFinite(n) ? n : null; }
  if (BOOL_COLS.has(col)) return !!v;
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

/** Objet navigateur (camelCase) → ligne SQL (snake_case), colonnes inconnues ignorées */
export function toRow(coll, obj) {
  const cols = TABLES[coll], row = {};
  for (const [k, v] of Object.entries(obj || {})) {
    const c = snake(k);
    if (!cols.includes(c)) continue;
    const val = toValue(c, v);
    if (val !== undefined) row[c] = val;
  }
  return row;
}

/** Ligne SQL → objet navigateur */
export function fromRow(row) {
  const o = {};
  for (const [k, v] of Object.entries(row)) {
    o[camel(k)] = BIGINT_COLS.has(k) && v != null ? Number(v) : v;
  }
  return o;
}

/**
 * Insertion groupée. Les lignes peuvent avoir des colonnes différentes :
 * les colonnes absentes prennent la valeur par défaut (DEFAULT).
 * upsert = true → remplace les lignes existantes (même id).
 */
export async function insertRows(sql, coll, rows, { upsert = false } = {}) {
  if (!rows.length) return 0;
  let total = 0;
  for (let i = 0; i < rows.length; i += 200) {
    const part = rows.slice(i, i + 200);
    const cols = [...new Set(part.flatMap(r => Object.keys(r)))];
    const params = [];
    const values = part.map(r => '(' + cols.map(c => {
      if (!(c in r)) return 'DEFAULT';
      params.push(r[c]); return '$' + params.length;
    }).join(', ') + ')');
    let text = `insert into ${q(coll)} (${cols.map(q).join(', ')}) values ${values.join(', ')}`;
    const upd = cols.filter(c => c !== 'id');
    if (upsert) text += upd.length ? ` on conflict (id) do update set ${upd.map(c => `${q(c)} = excluded.${q(c)}`).join(', ')}` : ' on conflict (id) do nothing';
    await sql.query(text, params);
    total += part.length;
  }
  return total;
}

/** Mise à jour d'une ligne → ligne modifiée (ou null) */
export async function updateRow(sql, coll, id, row) {
  const cols = Object.keys(row).filter(c => c !== 'id');
  if (!cols.length) return null;
  const params = cols.map(c => row[c]);
  params.push(id);
  const rows = await sql.query(
    `update ${q(coll)} set ${cols.map((c, i) => `${q(c)} = $${i + 1}`).join(', ')} where id = $${params.length} returning *`, params);
  return rows[0] || null;
}

export async function getRow(sql, coll, id) {
  const rows = await sql.query(`select * from ${q(coll)} where id = $1`, [id]);
  return rows[0] || null;
}

/** Incrémente le compteur de version (prévenir les navigateurs ouverts) */
export async function bumpVersion(sql) {
  const rows = await sql.query('update meta set v = v + 1 where id = 1 returning v');
  return rows[0] ? Number(rows[0].v) : 0;
}

export async function getVersion(sql) {
  const rows = await sql.query('select v from meta where id = 1');
  return rows[0] ? Number(rows[0].v) : 0;
}

export async function getSettings(sql) {
  const rows = await sql.query('select data from settings where id = 1');
  return rows[0]?.data || {};
}

/** Valeurs par défaut des réglages (identiques à CONFIG.defaultSettings côté navigateur) */
export const DEFAULT_SETTINGS = {
  allowSignup: true,
  requireApproval: false,
  battleApproval: false,
  maintenance: false,
  maintenanceMessage: 'Le site est en maintenance, revenez dans quelques minutes.',
  defaultCurrency: 'USD',
};
export async function settingsWithDefaults(sql) {
  return { ...DEFAULT_SETTINGS, ...(await getSettings(sql)) };
}
