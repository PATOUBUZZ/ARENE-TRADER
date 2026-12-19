/* =====================================================================
   src/auth.js — connexion SANS mot de passe : Google via Cloudflare Access
   ---------------------------------------------------------------------
   Principe :
   1. Le bouton « Continuer avec Google » ouvre GET /api/auth/login.
      Ce chemin (et lui seul) est protégé par une application
      Cloudflare Access (Zero Trust) dont le fournisseur d'identité est
      Google. Cloudflare affiche l'écran de connexion Google, puis laisse
      passer la requête en ajoutant l'en-tête signé
      « Cf-Access-Jwt-Assertion » (jeton JWT RS256).
   2. Le serveur VÉRIFIE ce jeton (signature avec les clés publiques de
      votre équipe Access, audience ACCESS_AUD, émetteur, expiration),
      lit l'adresse Gmail, crée le compte si besoin et ouvre une session :
      cookie « ta_session » HttpOnly (inaccessible au JavaScript).
   3. POST /api/auth/logout → supprime la session.

   Variables d'environnement :
     ACCESS_TEAM_DOMAIN  ex. « monequipe.cloudflareaccess.com »
     ACCESS_AUD          « Application Audience (AUD) Tag » de l'application
     ADMIN_EMAILS        adresses administrateurs (séparées par des virgules)
     AUTH_DEV_MODE       "true" = connexion sans Google, UNIQUEMENT sur
                         localhost (wrangler pages dev). Ignoré en ligne.
   ===================================================================== */
import {
  HttpError, json, uid, newUUID, randomToken, sha256, getCookie, cookie,
  normEmail, validEmail, isAdminEmail,
} from './util.js';
import { toRow, fromRow, insertRows, settingsWithDefaults, bumpVersion } from './db.js';

export const SESSION_COOKIE = 'ta_session';
const SESSION_DAYS = 30;
const PALETTE = ['#4c8dff', '#16c784', '#f0b90b', '#ea3943', '#b07cff', '#00c2d1', '#ff7a45', '#ff4fa3', '#9ccc65', '#8d99ff'];

/** Utilisateur connecté (ou null) d'après le cookie de session */
export async function getSession(request, env, sql) {
  const token = getCookie(request, SESSION_COOKIE);
  if (!token || token.length < 32) return null;
  const rows = await sql.query(
    `select u.* from sessions s join users u on u.id = s.user_id
     where s.token_hash = $1 and s.exp > $2`, [await sha256(token), Date.now()]);
  if (!rows[0]) return null;
  const me = fromRow(rows[0]);
  if (me.status !== 'active') return null;
  // ADMIN_EMAILS fait foi (même si la colonne role n'est pas encore à jour)
  if (isAdminEmail(env, me.email)) me.role = 'admin';
  me.isAdmin = me.role === 'admin';
  return me;
}

/* ---------------------------------------------------------------------
   Vérification du jeton Cloudflare Access (JWT RS256)
   --------------------------------------------------------------------- */
export function teamDomain(env) {
  const d = String(env.ACCESS_TEAM_DOMAIN || '').trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (!d) return '';
  return d.includes('.') ? d : `${d}.cloudflareaccess.com`;
}

/** État de la configuration (pour /api/health) */
export function authStatus(env) {
  if (teamDomain(env) && env.ACCESS_AUD) return 'google (cloudflare access)';
  if (String(env.AUTH_DEV_MODE).toLowerCase() === 'true') return 'mode test (localhost uniquement)';
  return 'non configuré';
}

const b64url = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=')), c => c.charCodeAt(0));
const b64urlJson = s => JSON.parse(new TextDecoder().decode(b64url(s)));

let certsCache = { domain: '', at: 0, keys: [] };
async function accessKeys(domain, force = false) {
  if (!force && certsCache.domain === domain && Date.now() - certsCache.at < 3600e3) return certsCache.keys;
  const res = await fetch(`https://${domain}/cdn-cgi/access/certs`);
  if (!res.ok) throw new HttpError(502, `Clés Cloudflare Access introuvables (${res.status}) : vérifiez ACCESS_TEAM_DOMAIN.`);
  const { keys = [] } = await res.json();
  certsCache = { domain, at: Date.now(), keys };
  return keys;
}

async function verifyAccessJwt(env, token) {
  const domain = teamDomain(env);
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new HttpError(401, 'Jeton Cloudflare Access invalide.');
  let header, payload;
  try { header = b64urlJson(parts[0]); payload = b64urlJson(parts[1]); }
  catch { throw new HttpError(401, 'Jeton Cloudflare Access illisible.'); }
  if (header.alg !== 'RS256') throw new HttpError(401, 'Algorithme de jeton non accepté.');

  let jwk = (await accessKeys(domain)).find(k => k.kid === header.kid);
  if (!jwk) jwk = (await accessKeys(domain, true)).find(k => k.kid === header.kid);   // rotation des clés
  if (!jwk) throw new HttpError(401, 'Jeton signé par une clé inconnue.');

  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64url(parts[2]),
    new TextEncoder().encode(parts[0] + '.' + parts[1]));
  if (!ok) throw new HttpError(401, 'Signature du jeton invalide.');

  const now = Math.floor(Date.now() / 1000);
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!aud.includes(env.ACCESS_AUD)) throw new HttpError(401, 'Jeton destiné à une autre application (ACCESS_AUD).');
  if (payload.iss !== `https://${domain}`) throw new HttpError(401, 'Émetteur du jeton inattendu.');
  if (!payload.exp || payload.exp < now - 30) throw new HttpError(401, 'Connexion expirée : recommencez.');
  if (payload.nbf && payload.nbf > now + 30) throw new HttpError(401, 'Jeton pas encore valide.');
  const email = normEmail(payload.email);
  if (!validEmail(email)) throw new HttpError(401, 'Aucune adresse e-mail dans le jeton (connexion par jeton de service refusée).');
  return email;
}

const isLocalhost = request => /^(localhost|127\.0\.0\.1|\[::1\])$/.test(new URL(request.url).hostname);

/** Adresse e-mail authentifiée par Cloudflare Access (ou mode test local) */
async function authenticatedEmail(request, env, url) {
  const jwt = request.headers.get('Cf-Access-Jwt-Assertion') || getCookie(request, 'CF_Authorization');
  if (jwt && teamDomain(env) && env.ACCESS_AUD) return verifyAccessJwt(env, jwt);

  if (String(env.AUTH_DEV_MODE).toLowerCase() === 'true' && isLocalhost(request)) {
    const email = normEmail(url.searchParams.get('email'));
    return validEmail(email) ? email : null;          // null → formulaire de test
  }
  if (!teamDomain(env) || !env.ACCESS_AUD) {
    throw new HttpError(500, 'Connexion Google non configurée : ACCESS_TEAM_DOMAIN et ACCESS_AUD sont requis (guide, étape 6).');
  }
  throw new HttpError(401, 'Le chemin /api/auth/login n\'est pas protégé par Cloudflare Access (guide, étape 6).');
}

/* ---------------------------------------------------------------------
   Connexion : GET /api/auth/login → redirection vers le site
   --------------------------------------------------------------------- */
const redirect = (location, headers = {}) => new Response(null, { status: 302, headers: { Location: location, 'Cache-Control': 'no-store', ...headers } });
const loginError = msg => redirect('/index.html#/connexion?erreur=' + encodeURIComponent(msg));

const devForm = () => new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Connexion de test</title><body style="font-family:system-ui;max-width:420px;margin:60px auto;padding:0 16px">
<h2>Connexion de test (localhost)</h2><p>AUTH_DEV_MODE est actif : en ligne, cette étape est remplacée par Google.</p>
<form method="get"><input name="email" type="email" required placeholder="vous@gmail.com" style="width:100%;padding:10px;font-size:16px">
<button style="margin-top:12px;padding:10px 16px;font-size:16px">Se connecter</button></form></body>`,
  { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });

export async function login(request, env, sql) {
  const url = new URL(request.url);
  let email;
  try { email = await authenticatedEmail(request, env, url); }
  catch (err) { if (err instanceof HttpError) return loginError(err.message); throw err; }
  if (!email) return devForm();

  const st = await settingsWithDefaults(sql);
  const adminByEnv = isAdminEmail(env, email);
  let [row] = await sql.query('select * from users where email = $1', [email]);
  const admin = adminByEnv || row?.role === 'admin';
  if (st.maintenance && !admin) return loginError(st.maintenanceMessage || 'Site en maintenance');
  if (row?.status === 'banned') return loginError('Ce compte a été suspendu. Contactez un administrateur.');
  if (!row && !st.allowSignup && !admin) return loginError('Les inscriptions sont actuellement fermées.');

  let isNew = false;
  const now = Date.now();
  if (!row) {
    const today = new Date(); today.setUTCHours(0, 0, 0, 0);
    const user = {
      id: newUUID(), email,
      name: email.split('@')[0].replace(/[._-]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase()).slice(0, 60),
      role: adminByEnv ? 'admin' : 'trader',
      status: st.requireApproval && !adminByEnv ? 'pending' : 'active',
      color: PALETTE[Math.floor(Math.random() * PALETTE.length)],
      currency: st.defaultCurrency || 'USD', initialCapital: 1000, startDate: today.getTime(), goalCapital: 0,
      public: true, showAmounts: true, defaultPublic: true, theme: 'dark',
      apiKey: 'ta_' + randomToken(16), completedCourses: [], createdAt: now,
    };
    await insertRows(sql, 'users', [toRow('users', user)]);
    await insertRows(sql, 'logs', [{ id: uid(), user_id: user.id, action: 'Inscription', detail: email, created_at: now }]);
    [row] = await sql.query('select * from users where id = $1', [user.id]);
    isNew = true;
    await bumpVersion(sql);
  } else if (adminByEnv && row.role !== 'admin') {
    await sql.query(`update users set role = 'admin' where id = $1`, [row.id]);
    row.role = 'admin';
  }
  if (row.status === 'pending') return loginError('Votre compte est en attente de validation par un administrateur.');
  if (row.status === 'banned') return loginError('Ce compte a été suspendu.');

  const token = randomToken(32);
  await sql.query('insert into sessions (token_hash, user_id, exp, created_at) values ($1, $2, $3, $4)',
    [await sha256(token), row.id, now + SESSION_DAYS * 864e5, now]);
  await sql.query('update users set last_login = $2 where id = $1', [row.id, now]);
  await insertRows(sql, 'logs', [{ id: uid(), user_id: row.id, action: 'Connexion', detail: email, created_at: now }]);
  if (Math.random() < 0.05) await sql.query('delete from sessions where exp < $1', [now]);

  const dest = isNew ? '/trader.html#/reglages?bienvenue=1' : row.role === 'admin' ? '/trader.html#/admin' : '/trader.html';
  return redirect(dest, { 'Set-Cookie': cookie(SESSION_COOKIE, token, { maxAge: SESSION_DAYS * 86400, request }) });
}

export async function logout(request, env, sql) {
  const token = getCookie(request, SESSION_COOKIE);
  if (token) await sql.query('delete from sessions where token_hash = $1', [await sha256(token)]);
  return json({ ok: true }, 200, { 'Set-Cookie': cookie(SESSION_COOKIE, '', { maxAge: 0, request }) });
}

export const clearCookieHeader = request => ({ 'Set-Cookie': cookie(SESSION_COOKIE, '', { maxAge: 0, request }) });
