/* =====================================================================
   src/util.js — petits outils partagés par le code serveur
   (Cloudflare Pages Functions, environnement « Workers »)
   ===================================================================== */

/** Erreur HTTP « attendue » : renvoyée telle quelle au navigateur */
export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

/** Réponse JSON */
export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
  });
}

/** Lit le corps JSON d'une requête (erreur 400 si invalide) */
export async function readJson(request, maxBytes = 2_000_000) {
  const text = await request.text();
  if (text.length > maxBytes) throw new HttpError(413, 'Requête trop volumineuse');
  if (!text) return {};
  try { return JSON.parse(text); } catch { throw new HttpError(400, 'JSON invalide'); }
}

/** Identifiant court (même format que le navigateur) */
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
export const newUUID = () => crypto.randomUUID();

/** Jeton aléatoire cryptographiquement sûr (hexadécimal) */
export function randomToken(bytes = 32) {
  const a = crypto.getRandomValues(new Uint8Array(bytes));
  return [...a].map(b => b.toString(16).padStart(2, '0')).join('');
}

/** Code numérique à n chiffres */
export function randomDigits(n = 6) {
  const a = crypto.getRandomValues(new Uint32Array(n));
  return [...a].map(x => x % 10).join('');
}

/** SHA-256 en hexadécimal */
export async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/** Lecture d'un cookie */
export function getCookie(request, name) {
  const raw = request.headers.get('Cookie') || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

/** En-tête Set-Cookie (Secure sauf en local http://) */
export function cookie(name, value, { maxAge, request } = {}) {
  const secure = request && new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax${secure}` +
    (maxAge != null ? `; Max-Age=${maxAge}` : '');
}

/** Nombre écrit à la française ou à l'anglaise : "1 234,56" / "1,234.56" */
export function parseNum(v) {
  if (typeof v === 'number') return v;
  let s = String(v ?? '').replace(/[\s\u00a0\u202f]/g, '').replace(/[^\d,.\-+eE]/g, '');
  if (s.includes(',') && s.includes('.')) {
    s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else s = s.replace(',', '.');
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : NaN;
}

/** Date : timestamp (s ou ms), ISO, "2024.05.03 14:22" (MetaTrader), "03/05/2024 14:22" (UTC) */
export function parseDate(v) {
  if (v == null || v === '') return NaN;
  if (typeof v === 'number') return v < 1e12 ? v * 1000 : v;
  const s = String(v).trim();
  if (/^\d+$/.test(s)) { const n = +s; return n < 1e12 ? n * 1000 : n; }
  let m = s.match(/^(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (m) return Date.UTC(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  m = s.match(/^(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (m) return Date.UTC(+m[3], m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  return Date.parse(s);
}

export const normEmail = e => String(e || '').trim().toLowerCase();
export const validEmail = e => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 254;

/** Liste des e-mails administrateurs (variable ADMIN_EMAILS, séparés par des virgules) */
export function adminEmails(env) {
  return String(env.ADMIN_EMAILS || '').split(/[,;\s]+/).map(normEmail).filter(Boolean);
}
export const isAdminEmail = (env, email) => adminEmails(env).includes(normEmail(email));
