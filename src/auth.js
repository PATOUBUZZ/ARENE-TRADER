/* =====================================================================
   src/auth.js — connexion SANS mot de passe (code à usage unique)
   ---------------------------------------------------------------------
   1. POST /api/auth/request { email }
        → génère un code à 6 chiffres, le stocke HACHÉ (table otps)
          et l'envoie par e-mail (Resend ou Brevo).
   2. POST /api/auth/verify { email, code }
        → vérifie le code (5 essais max, valable 10 min), crée le compte
          si besoin, ouvre une session : cookie « ta_session » HttpOnly
          (inaccessible au JavaScript, donc protégé contre le vol XSS).
   3. POST /api/auth/logout → supprime la session.

   Le rôle administrateur est attribué CÔTÉ SERVEUR aux adresses listées
   dans la variable d'environnement ADMIN_EMAILS.
   ===================================================================== */
import {
  HttpError, json, uid, newUUID, randomToken, randomDigits, sha256, getCookie, cookie,
  normEmail, validEmail, isAdminEmail,
} from './util.js';
import { toRow, fromRow, insertRows, settingsWithDefaults, bumpVersion } from './db.js';

export const SESSION_COOKIE = 'ta_session';
const SESSION_DAYS = 30;
const OTP_TTL = 10 * 60 * 1000;
const OTP_MAX_TRIES = 5;
const OTP_MAX_PER_HOUR = 5;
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
   Envoi d'e-mail : Resend (prioritaire) ou Brevo
   --------------------------------------------------------------------- */
function parseFrom(from) {
  const m = String(from || '').match(/^\s*(.*?)\s*<([^>]+)>\s*$/);
  return m ? { name: m[1].replace(/^"|"$/g, '') || 'TradeArena', email: m[2] } : { name: 'TradeArena', email: String(from || '').trim() };
}

export function mailProvider(env) {
  return env.RESEND_API_KEY ? 'resend' : env.BREVO_API_KEY ? 'brevo' : null;
}

async function sendMail(env, { to, subject, html, text }) {
  const provider = mailProvider(env);
  if (!provider) return false;
  if (!env.MAIL_FROM) throw new HttpError(500, 'Configuration incomplète : MAIL_FROM est absent (ex. "TradeArena <connexion@votre-domaine.com>").');
  let res;
  if (provider === 'resend') {
    res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: env.MAIL_FROM, to: [to], subject, html, text }),
    });
  } else {
    res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': env.BREVO_API_KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ sender: parseFrom(env.MAIL_FROM), to: [{ email: to }], subject, htmlContent: html, textContent: text }),
    });
  }
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 300);
    console.error('Envoi e-mail impossible', provider, res.status, detail);
    throw new HttpError(502, `L'e-mail n'a pas pu être envoyé (${provider} ${res.status}). Vérifiez la clé API et le domaine d'envoi.`);
  }
  return true;
}

function codeEmail(code, siteName) {
  const text = `Votre code de connexion ${siteName} : ${code}\n\nIl est valable 10 minutes. Si vous n'avez rien demandé, ignorez cet e-mail.`;
  const html = `<div style="font-family:Segoe UI,Arial,sans-serif;max-width:460px;margin:auto;padding:24px;color:#1b2333">
    <h2 style="margin:0 0 12px">${siteName}</h2>
    <p>Voici votre code de connexion :</p>
    <p style="font-size:32px;letter-spacing:8px;font-weight:700;background:#f1f4fa;padding:14px 0;text-align:center;border-radius:10px">${code}</p>
    <p style="color:#667">Il est valable 10 minutes. Si vous n'avez rien demandé, ignorez simplement cet e-mail.</p></div>`;
  return { text, html };
}

/* ---------------------------------------------------------------------
   Étape 1 : demande de code
   --------------------------------------------------------------------- */
export async function requestCode(request, env, sql, body) {
  const email = normEmail(body.email);
  if (!validEmail(email)) throw new HttpError(400, 'Adresse e-mail invalide');
  const st = await settingsWithDefaults(sql);
  const [userRow] = await sql.query('select id, role, status from users where email = $1', [email]);
  const admin = isAdminEmail(env, email) || userRow?.role === 'admin';
  if (st.maintenance && !admin) throw new HttpError(503, st.maintenanceMessage);
  if (userRow?.status === 'banned') throw new HttpError(403, 'Ce compte a été suspendu. Contactez un administrateur.');
  if (!userRow && !st.allowSignup && !admin) throw new HttpError(403, 'Les inscriptions sont actuellement fermées.');

  // Limitation : 5 demandes par heure et par adresse
  const now = Date.now();
  const [{ n }] = await sql.query('select count(*)::int as n from otp_requests where email = $1 and at > $2', [email, now - 3600e3]);
  if (n >= OTP_MAX_PER_HOUR) throw new HttpError(429, 'Trop de demandes de code : réessayez dans une heure.');

  const code = randomDigits(6);
  await sql.query(
    `insert into otps (email, code_hash, exp, tries, created_at) values ($1, $2, $3, 0, $4)
     on conflict (email) do update set code_hash = excluded.code_hash, exp = excluded.exp, tries = 0, created_at = excluded.created_at`,
    [email, await sha256(email + ':' + code), now + OTP_TTL, now]);
  await sql.query('insert into otp_requests (email, at) values ($1, $2)', [email, now]);
  // Ménage occasionnel des anciennes demandes
  if (Math.random() < 0.05) await sql.query('delete from otp_requests where at < $1', [now - 86400e3]);

  const sent = await sendMail(env, { to: email, subject: `Votre code de connexion : ${code}`, ...codeEmail(code, st.siteName || 'TradeArena') });
  if (sent) return { ok: true };
  if (String(env.OTP_DEV_MODE).toLowerCase() === 'true') return { ok: true, devCode: code };   // tests uniquement !
  throw new HttpError(500, 'Aucun service d\'e-mail configuré (RESEND_API_KEY ou BREVO_API_KEY). Voir le guide, étape 6.');
}

/* ---------------------------------------------------------------------
   Étape 2 : vérification du code → session
   --------------------------------------------------------------------- */
export async function verifyCode(request, env, sql, body) {
  const email = normEmail(body.email);
  const code = String(body.code || '').replace(/\D/g, '');
  const [otp] = await sql.query('select * from otps where email = $1', [email]);
  if (!otp || Number(otp.exp) < Date.now()) throw new HttpError(400, 'Code expiré : demandez-en un nouveau.');
  if (otp.code_hash !== await sha256(email + ':' + code)) {
    const tries = otp.tries + 1;
    if (tries >= OTP_MAX_TRIES) {
      await sql.query('delete from otps where email = $1', [email]);
      throw new HttpError(400, 'Trop d\'essais : demandez un nouveau code.');
    }
    await sql.query('update otps set tries = $2 where email = $1', [email, tries]);
    throw new HttpError(400, `Code incorrect (${OTP_MAX_TRIES - tries} essai(s) restant(s))`);
  }
  await sql.query('delete from otps where email = $1', [email]);

  const st = await settingsWithDefaults(sql);
  const adminByEnv = isAdminEmail(env, email);
  let [row] = await sql.query('select * from users where email = $1', [email]);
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
  if (row.status === 'pending') throw new HttpError(403, 'Votre compte est en attente de validation par un administrateur.');
  if (row.status === 'banned') throw new HttpError(403, 'Ce compte a été suspendu.');

  const token = randomToken(32);
  await sql.query('insert into sessions (token_hash, user_id, exp, created_at) values ($1, $2, $3, $4)',
    [await sha256(token), row.id, now + SESSION_DAYS * 864e5, now]);
  await sql.query('update users set last_login = $2 where id = $1', [row.id, now]);
  if (Math.random() < 0.05) await sql.query('delete from sessions where exp < $1', [now]);

  return json({ ok: true, isNew, user: { id: row.id, name: row.name, role: row.role } }, 200,
    { 'Set-Cookie': cookie(SESSION_COOKIE, token, { maxAge: SESSION_DAYS * 86400, request }) });
}

/* ---------------------------------------------------------------------
   Connexion Google (ID Token) — sans mot de passe
   POST /api/auth/google { credential }
   Vérifie le jeton Google via oauth2.googleapis.com/tokeninfo (gratuit)
   --------------------------------------------------------------------- */
export async function verifyGoogle(request, env, sql, body) {
  const credential = String(body.credential || '');
  if (!credential) throw new HttpError(400, 'Jeton Google manquant');

  // Vérification du jeton ID auprès de Google (endpoint public, sans clé API)
  const res = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`);
  if (!res.ok) throw new HttpError(401, 'Jeton Google invalide');
  const payload = await res.json();

  // Sécurité : le jeton doit avoir été émis par Google POUR CE SITE
  const clientId = String(env.GOOGLE_CLIENT_ID || '').trim().replace(/^["']|["']$/g, '');
  if (!clientId) throw new HttpError(500, 'Configuration incomplète : GOOGLE_CLIENT_ID est absent.');
  if (payload.aud !== clientId) throw new HttpError(401, 'Jeton Google destiné à une autre application');
  if (!['accounts.google.com', 'https://accounts.google.com'].includes(payload.iss)) throw new HttpError(401, 'Émetteur du jeton invalide');
  if (String(payload.email_verified) !== 'true') throw new HttpError(401, 'E-mail Google non vérifié');

  const email = normEmail(payload.email);
  if (!email) throw new HttpError(401, 'E-mail non fourni par Google');
  const name = payload.name || email.split('@')[0].replace(/[._-]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase()).slice(0, 60);
  const picture = payload.picture || null;

  const st = await settingsWithDefaults(sql);
  const adminByEnv = isAdminEmail(env, email);
  const now = Date.now();

  let [row] = await sql.query('select * from users where email = $1', [email]);
  let isNew = false;
  if (st.maintenance && !adminByEnv && row?.role !== 'admin') throw new HttpError(503, st.maintenanceMessage);

  if (!row) {
    // Création du compte depuis Google
    if (!st.allowSignup && !adminByEnv) throw new HttpError(403, 'Les inscriptions sont actuellement fermées.');
    const today = new Date(); today.setUTCHours(0, 0, 0, 0);
    const user = {
      id: newUUID(), email, name,
      role: adminByEnv ? 'admin' : 'trader',
      status: st.requireApproval && !adminByEnv ? 'pending' : 'active',
      color: PALETTE[Math.floor(Math.random() * PALETTE.length)],
      currency: st.defaultCurrency || 'USD', initialCapital: 1000, startDate: today.getTime(), goalCapital: 0,
      public: true, showAmounts: true, defaultPublic: true, theme: 'dark',
      apiKey: 'ta_' + randomToken(16), completedCourses: [], createdAt: now,
    };
    await insertRows(sql, 'users', [toRow('users', user)]);
    await insertRows(sql, 'logs', [{ id: uid(), user_id: user.id, action: 'Inscription Google', detail: email, created_at: now }]);
    [row] = await sql.query('select * from users where id = $1', [user.id]);
    isNew = true;
    await bumpVersion(sql);
  } else if (adminByEnv && row.role !== 'admin') {
    await sql.query(`update users set role = 'admin' where id = $1`, [row.id]);
    row.role = 'admin';
  }
  if (row.status === 'pending') throw new HttpError(403, 'Votre compte est en attente de validation par un administrateur.');
  if (row.status === 'banned') throw new HttpError(403, 'Ce compte a été suspendu.');

  const token = randomToken(32);
  await sql.query('insert into sessions (token_hash, user_id, exp, created_at) values ($1, $2, $3, $4)',
    [await sha256(token), row.id, now + SESSION_DAYS * 864e5, now]);
  await sql.query('update users set last_login = $2 where id = $1', [row.id, now]);

  return json({ ok: true, isNew, user: { id: row.id, name: row.name, role: row.role } }, 200,
    { 'Set-Cookie': cookie(SESSION_COOKIE, token, { maxAge: SESSION_DAYS * 86400, request }) });
}

export async function logout(request, env, sql) {
  const token = getCookie(request, SESSION_COOKIE);
  if (token) await sql.query('delete from sessions where token_hash = $1', [await sha256(token)]);
  return json({ ok: true }, 200, { 'Set-Cookie': cookie(SESSION_COOKIE, '', { maxAge: 0, request }) });
}

export const clearCookieHeader = request => ({ 'Set-Cookie': cookie(SESSION_COOKIE, '', { maxAge: 0, request }) });
