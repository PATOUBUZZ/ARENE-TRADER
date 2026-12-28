/* =====================================================================
   src/router.js — aiguillage de toutes les requêtes /api/*
   ---------------------------------------------------------------------
   Appelé par functions/api/[[route]].js (Cloudflare Pages Functions).

   Route                          Accès        Rôle
   ─────────────────────────────  ───────────  ──────────────────────────
   GET    /api/health             public       état de la configuration
   GET    /api/bootstrap          public       toutes les données visibles
   GET    /api/version            public       compteur de changements
   GET    /api/quotes?symbols=    public       cours réels (bandeau)
   POST   /api/auth/request       public       envoi du code par e-mail
   POST   /api/auth/verify        public       vérification → session
   POST   /api/auth/logout        connecté     déconnexion
   POST   /api/data/:coll         connecté     ajout(s)
   PATCH  /api/data/:coll/:id     connecté     modification
   DELETE /api/data/:coll         connecté     suppression(s) { ids }
   PUT    /api/settings           admin        réglages du site
   POST   /api/trades/:id/like    connecté     j'aime / je n'aime plus
   DELETE /api/me                 connecté     suppression de son compte
   DELETE /api/admin/users/:id    admin        suppression d'un compte
   POST   /api/admin/clear        admin        vider la plateforme
   POST   /api/images             connecté     envoi d'une capture
   GET    /api/images/:key        public       lecture d'une capture
   DELETE /api/images/:key        proprio      suppression d'une capture
   POST   /api/ingest             clé API      webhook d'import auto
   ===================================================================== */
import { HttpError, json, readJson } from './util.js';
import { getSql, getVersion } from './db.js';
import { getSession, requestCode, verifyCode, verifyGoogle, logout, mailProvider, clearCookieHeader } from './auth.js';
import { insertData, updateData, deleteData, saveSettings, toggleLike, clearAll, deleteUser } from './rules.js';
import { bootstrap } from './bootstrap.js';
import { getQuotes } from './quotes.js';
import { ingest } from './ingest.js';
import { uploadImage, getImage, deleteImage, validKey } from './images.js';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

/** Protection CSRF : une écriture doit venir du site lui-même */
function checkOrigin(request) {
  const origin = request.headers.get('Origin');
  if (!origin) return;
  let host;
  try { host = new URL(origin).host; } catch { throw new HttpError(403, 'Origine invalide'); }
  if (host !== new URL(request.url).host) throw new HttpError(403, 'Requête refusée (origine différente)');
}

export async function handle({ request, env }) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api\/?/, '').replace(/\/+$/, '');
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
  const method = request.method.toUpperCase();
  const isIngest = parts[0] === 'ingest';

  try {
    if (method === 'OPTIONS') return new Response(null, { status: 204, headers: isIngest ? CORS : {} });
    if (method !== 'GET' && method !== 'HEAD' && !isIngest) checkOrigin(request);

    /* ---------- Routes sans base de données ---------- */
    if (parts[0] === 'quotes' && method === 'GET') {
      const list = (url.searchParams.get('symbols') || '').split(',');
      return json(await getQuotes(list, env), 200, { 'Cache-Control': 'public, max-age=30' });
    }
    if (parts[0] === 'images' && parts.length > 1 && method === 'GET') {
      const key = parts.slice(1).join('/');
      if (!validKey(key)) return new Response('Identifiant invalide', { status: 400 });
      return getImage(env, key);
    }

    const sql = getSql(env);

    if (parts[0] === 'health') {
      let db = 'ok';
      try { await getVersion(sql); } catch (e) { db = /does not exist/.test(e.message) ? 'tables absentes : exécutez db/schema.sql' : 'erreur : ' + e.message; }
      return json({
        ok: db === 'ok', database: db, images: !!env.IMAGES, mail: mailProvider(env) || (String(env.OTP_DEV_MODE) === 'true' ? 'mode test (code affiché)' : 'non configuré'),
        mailFrom: !!env.MAIL_FROM, admins: String(env.ADMIN_EMAILS || '').split(',').filter(Boolean).length,
        twelveData: !!env.TWELVEDATA_API_KEY, coingeckoKey: !!env.COINGECKO_API_KEY,
      });
    }
    if (parts[0] === 'version' && method === 'GET') return json({ v: await getVersion(sql) });

    if (isIngest && method === 'POST') {
      return json(await ingest(sql, await readJson(request)), 200, CORS);
    }

    /* ---------- Connexion ---------- */
    if (parts[0] === 'auth' && method === 'POST') {
      const body = parts[1] === 'logout' ? {} : await readJson(request);
      if (parts[1] === 'request') return json(await requestCode(request, env, sql, body));
      if (parts[1] === 'verify') return await verifyCode(request, env, sql, body);
      if (parts[1] === 'google') return await verifyGoogle(request, env, sql, body);
      if (parts[1] === 'logout') return await logout(request, env, sql);
    }

    const me = await getSession(request, env, sql);

    if (parts[0] === 'bootstrap' && method === 'GET') {
      const data = await bootstrap(sql, me);
      return json(data);
    }

    /* ---------- À partir d'ici : connexion obligatoire ---------- */
    if (!me) throw new HttpError(401, 'Session expirée : reconnectez-vous.');

    const st = (await sql.query('select data from settings where id = 1'))[0]?.data || {};
    if (st.maintenance && !me.isAdmin) throw new HttpError(503, st.maintenanceMessage || 'Site en maintenance');

    if (parts[0] === 'data' && parts[1]) {
      if (method === 'POST' && parts.length === 2) return json(await insertData(sql, me, parts[1], await readJson(request, 20_000_000)));
      if (method === 'PATCH' && parts.length === 3) return json(await updateData(sql, me, parts[1], parts[2], await readJson(request)));
      if (method === 'DELETE' && parts.length === 2) return json(await deleteData(sql, me, parts[1], await readJson(request)));
    }
    if (parts[0] === 'settings' && method === 'PUT') return json(await saveSettings(sql, me, await readJson(request)));
    if (parts[0] === 'trades' && parts[2] === 'like' && method === 'POST') return json(await toggleLike(sql, me, parts[1]));

    if (parts[0] === 'me' && method === 'DELETE') {
      return json(await deleteUser(sql, env, me.id), 200, clearCookieHeader(request));
    }
    if (parts[0] === 'admin') {
      if (!me.isAdmin) throw new HttpError(403, 'Réservé aux administrateurs');
      if (parts[1] === 'clear' && method === 'POST') return json(await clearAll(sql, me));
      if (parts[1] === 'users' && parts[2] && method === 'DELETE') {
        if (parts[2] === me.id) throw new HttpError(400, 'Supprimez votre propre compte depuis « Réglages ».');
        return json(await deleteUser(sql, env, parts[2]));
      }
    }
    if (parts[0] === 'images') {
      if (method === 'POST' && parts.length === 1) return await uploadImage(request, env, me);
      if (method === 'DELETE' && parts.length > 1) {
        const key = parts.slice(1).join('/');
        if (!validKey(key)) throw new HttpError(400, 'Identifiant invalide');
        return await deleteImage(env, me, key);
      }
    }

    throw new HttpError(404, `Route inconnue : ${method} /api/${path}`);
  } catch (err) {
    const headers = isIngest ? CORS : {};
    if (err instanceof HttpError) return json({ error: err.message }, err.status, headers);
    console.error('Erreur API', method, path, err);
    let msg = err?.message || String(err);
    if (/relation .* does not exist/i.test(msg)) msg = 'Base de données non initialisée : exécutez db/schema.sql dans Neon (guide, étape 3).';
    else if (/password authentication failed|invalid connection string|getaddrinfo|ENOTFOUND/i.test(msg)) msg = 'Connexion à Neon impossible : vérifiez DATABASE_URL (guide, étape 4).';
    return json({ error: 'Erreur serveur : ' + msg }, 500, headers);
  }
}
