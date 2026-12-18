/* =====================================================================
   src/rules.js — écritures dans la base + RÈGLES D'ACCÈS
   ---------------------------------------------------------------------
   Le navigateur n'a JAMAIS accès directement à la base : il envoie ses
   demandes à l'API, qui vérifie ici qui a le droit de faire quoi.

     Collection     Lire (voir bootstrap.js)   Créer / modifier / supprimer
     ───────────    ────────────────────────   ─────────────────────────────
     users          tous (champs privés        soi-même (champs autorisés)
                    masqués)                   admin : tout
     trades         publics + les siens        propriétaire ou admin
     cashflows      profils publics + siens    propriétaire ou admin
     comments       sur trades visibles        auteur (suppr. : + proprio du
                                               trade) ou admin
     battles        publiés + les siens        créateur ou admin
     courses        publiés                    admin
     announcements  actives                    admin
     logs           admin                      tous (ajout), admin (suppr.)
   ===================================================================== */
import { HttpError, uid } from './util.js';
import { TABLES, toRow, fromRow, insertRows, updateRow, getRow, bumpVersion, settingsWithDefaults, q } from './db.js';

/** Champs qu'un trader peut modifier sur SON profil */
const SELF_FIELDS = ['name', 'bio', 'market', 'strategy', 'color', 'currency', 'initialCapital', 'startDate', 'goalCapital',
  'public', 'showAmounts', 'defaultPublic', 'theme', 'completedCourses', 'apiKey'];

const need = (cond, msg = 'Action non autorisée') => { if (!cond) throw new HttpError(403, msg); };
const pick = (o, keys) => Object.fromEntries(Object.entries(o).filter(([k]) => keys.includes(k)));
const clip = (s, n) => String(s ?? '').slice(0, n);

function checkColl(coll) {
  if (!TABLES[coll]) throw new HttpError(404, `Collection inconnue : ${coll}`);
}

/** Nettoie un objet à créer selon les droits de l'utilisateur */
function prepareInsert(coll, o, me, st) {
  const admin = me.isAdmin;
  o = { ...o };
  if (!o.id || typeof o.id !== 'string' || o.id.length > 64) o.id = uid();
  o.createdAt = Number(o.createdAt) || Date.now();
  switch (coll) {
    case 'users':
      need(admin, 'Seul un administrateur peut créer des comptes');
      if (o.email) o.email = String(o.email).trim().toLowerCase();
      break;
    case 'trades':
      if (!admin) { o.userId = me.id; o.hidden = false; o.likes = []; }
      if (o.notes) o.notes = clip(o.notes, 20000);
      if (o.lessons) o.lessons = clip(o.lessons, 5000);
      if (Array.isArray(o.images)) o.images = o.images.slice(0, 10);
      break;
    case 'cashflows':
      if (!admin) o.userId = me.id;
      break;
    case 'comments':
      if (!admin) o.userId = me.id;
      o.text = clip(o.text, 1000).trim();
      need(o.text, 'Commentaire vide');
      break;
    case 'battles':
      if (!admin) {
        o.createdBy = me.id;
        o.approved = !st.battleApproval;
      }
      need(Array.isArray(o.participants) && o.participants.length >= 2, 'Un affrontement demande au moins 2 participants');
      break;
    case 'courses':
    case 'announcements':
      need(admin, 'Réservé aux administrateurs');
      break;
    case 'logs':
      if (!admin) { o.userId = me.id; o.createdAt = Date.now(); }
      o.action = clip(o.action, 120); o.detail = clip(o.detail, 500);
      break;
  }
  return toRow(coll, o);
}

/** POST /api/data/:coll  { rows: [...], upsert?: bool } */
export async function insertData(sql, me, coll, body) {
  checkColl(coll);
  const rows = Array.isArray(body.rows) ? body.rows : [];
  if (!rows.length) return { ok: true, n: 0 };
  if (rows.length > 5000) throw new HttpError(413, 'Trop de lignes en une fois (5000 max)');
  const upsert = !!body.upsert;
  need(!upsert || me.isAdmin, 'Remplacement réservé aux administrateurs');
  const st = await settingsWithDefaults(sql);
  const prepared = rows.map(o => prepareInsert(coll, o, me, st));
  try {
    await insertRows(sql, coll, prepared, { upsert });
  } catch (e) {
    if (/duplicate key/i.test(e.message)) throw new HttpError(409, 'Cet élément existe déjà (identifiant ou e-mail en double).');
    if (/foreign key/i.test(e.message)) throw new HttpError(409, 'Élément lié introuvable (trader ou trade supprimé ?).');
    throw e;
  }
  return { ok: true, n: prepared.length, v: await bumpVersion(sql) };
}

/** PATCH /api/data/:coll/:id  { ...champs } */
export async function updateData(sql, me, coll, id, patch) {
  checkColl(coll);
  const admin = me.isAdmin;
  const cur = await getRow(sql, coll, id);
  if (!cur) throw new HttpError(404, 'Élément introuvable');
  const ex = fromRow(cur);
  let p = { ...patch };
  delete p.id; delete p.createdAt;

  switch (coll) {
    case 'users':
      if (!admin) {
        need(ex.id === me.id);
        p = pick(p, SELF_FIELDS);
        if ('apiKey' in p) need(/^ta_[a-z0-9]{10,60}$/.test(String(p.apiKey)), 'Clé API invalide');
      }
      if (p.email) p.email = String(p.email).trim().toLowerCase();
      if (p.name != null) p.name = clip(p.name, 60);
      if (p.bio != null) p.bio = clip(p.bio, 1000);
      break;
    case 'trades':
      if (!admin) { need(ex.userId === me.id); delete p.userId; delete p.hidden; delete p.likes; }
      break;
    case 'cashflows':
      if (!admin) { need(ex.userId === me.id); delete p.userId; }
      break;
    case 'comments':
      need(admin || ex.userId === me.id);
      p = pick(p, ['text', 'updatedAt']);
      break;
    case 'battles':
      need(admin || ex.createdBy === me.id);
      if (!admin) { delete p.approved; delete p.createdBy; }
      if ('participants' in p) need(Array.isArray(p.participants) && p.participants.length >= 2, 'Au moins 2 participants');
      break;
    case 'courses':
    case 'announcements':
    case 'logs':
      need(admin, 'Réservé aux administrateurs');
      break;
  }
  if (coll !== 'logs') p.updatedAt = Date.now();
  const row = toRow(coll, p);
  const updated = await updateRow(sql, coll, id, row);
  return { ok: true, row: updated && fromRow(updated), v: await bumpVersion(sql) };
}

/** DELETE /api/data/:coll  { ids: [...] } */
export async function deleteData(sql, me, coll, body) {
  checkColl(coll);
  const ids = (Array.isArray(body.ids) ? body.ids : []).map(String).slice(0, 5000);
  if (!ids.length) return { ok: true, n: 0 };
  const admin = me.isAdmin;
  let rows;
  if (admin) {
    rows = await sql.query(`delete from ${q(coll)} where id = any($1::text[]) returning id`, [ids]);
  } else {
    switch (coll) {
      case 'trades':
      case 'cashflows':
        rows = await sql.query(`delete from ${q(coll)} where id = any($1::text[]) and user_id = $2 returning id`, [ids, me.id]);
        break;
      case 'comments':   // auteur du commentaire OU propriétaire du trade commenté
        rows = await sql.query(
          `delete from comments c where c.id = any($1::text[])
           and (c.user_id = $2 or exists (select 1 from trades t where t.id = c.trade_id and t.user_id = $2)) returning c.id`, [ids, me.id]);
        break;
      case 'battles':
        rows = await sql.query('delete from battles where id = any($1::text[]) and created_by = $2 returning id', [ids, me.id]);
        break;
      default:
        throw new HttpError(403, 'Réservé aux administrateurs');
    }
  }
  return { ok: true, n: rows.length, v: await bumpVersion(sql) };
}

/** PUT /api/settings { data } — admin */
export async function saveSettings(sql, me, body) {
  need(me.isAdmin, 'Réservé aux administrateurs');
  const data = body.data && typeof body.data === 'object' ? body.data : {};
  await sql.query('update settings set data = $1 where id = 1', [JSON.stringify(data)]);
  return { ok: true, v: await bumpVersion(sql) };
}

/** POST /api/trades/:id/like — ajoute / retire « j'aime » */
export async function toggleLike(sql, me, tradeId) {
  const rows = await sql.query(
    `update trades set likes = case when likes ? $2::text then likes - $2::text else likes || jsonb_build_array($2::text) end
     where id = $1 returning likes`, [tradeId, me.id]);
  if (!rows[0]) throw new HttpError(404, 'Trade introuvable');
  return { ok: true, likes: rows[0].likes, v: await bumpVersion(sql) };
}

/** POST /api/admin/clear — vide la plateforme (les administrateurs sont conservés) */
export async function clearAll(sql, me) {
  need(me.isAdmin, 'Réservé aux administrateurs');
  for (const t of ['comments', 'trades', 'cashflows', 'battles', 'courses', 'announcements', 'logs']) {
    await sql.query(`delete from ${q(t)}`);
  }
  await sql.query(`delete from users where role <> 'admin' and id <> $1`, [me.id]);
  return { ok: true, v: await bumpVersion(sql) };
}

/** Suppression d'un compte (et de ses captures R2) */
export async function deleteUser(sql, env, userId) {
  if (env.IMAGES) {
    try {
      let cursor;
      do {
        const list = await env.IMAGES.list({ prefix: userId + '/', cursor });
        if (list.objects.length) await env.IMAGES.delete(list.objects.map(o => o.key));
        cursor = list.truncated ? list.cursor : undefined;
      } while (cursor);
    } catch (e) { console.error('Nettoyage R2', e); }
  }
  const rows = await sql.query('delete from users where id = $1 returning id', [userId]);
  if (!rows[0]) throw new HttpError(404, 'Utilisateur introuvable');
  return { ok: true, v: await bumpVersion(sql) };
}
