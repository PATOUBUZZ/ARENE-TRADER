/* =====================================================================
   src/bootstrap.js — GET /api/bootstrap
   ---------------------------------------------------------------------
   Renvoie en UNE requête toutes les données que le visiteur a le droit
   de voir. Le navigateur les garde en mémoire (cache du Store) : les
   pages s'affichent ensuite instantanément, sans aller-retour serveur.

   Règles de lecture :
   • e-mail et clé API : uniquement pour soi-même ou un admin ;
   • profils privés : seulement nom, couleur, rôle (pour les commentaires
     et affrontements) ;
   • trades : publics (non masqués, profil public actif), les siens, ou
     tout pour un admin. Les trades PRIVÉS des profils publics sont
     envoyés en version « résumé » (date, symbole, résultat… sans notes
     ni captures) pour que courbes de capital et classements restent
     justes ;
   • formations : publiées (contenu « membres » masqué aux visiteurs) ;
   • affrontements : publiés + ceux où l'on participe / qu'on a créés ;
   • journal d'activité : admin uniquement (500 dernières lignes).
   ===================================================================== */
import { fromRow, getVersion, getSettings } from './db.js';

const STUB_FIELDS = ['id', 'userId', 'date', 'symbol', 'direction', 'setup', 'pnl', 'fees', 'entry', 'exit', 'sl', 'market'];
const PUBLIC_PROFILE_HIDE = ['email', 'apiKey'];

export async function bootstrap(sql, me) {
  const myId = me?.id || '';
  const admin = !!me?.isAdmin;

  const [users, trades, cashflows, courses, battles, anns, comments, logs, settings, v] = await Promise.all([
    sql.query('select * from users order by created_at nulls first, id'),
    sql.query(
      `select t.* from trades t join users u on u.id = t.user_id
       where $2::boolean or t.user_id = $1::text or (u.status = 'active' and u."public")
       order by t."date"`, [myId, admin]),
    sql.query(
      `select c.* from cashflows c join users u on u.id = c.user_id
       where $2::boolean or c.user_id = $1::text or (u.status = 'active' and u."public")
       order by c."date"`, [myId, admin]),
    sql.query('select * from courses where $1::boolean or published order by "position", created_at', [admin]),
    sql.query(
      `select * from battles where $2::boolean or created_by = $1::text or participants ? $1::text
       or (approved and "public") order by start_at`, [myId, admin]),
    sql.query('select * from announcements where $1::boolean or active order by created_at', [admin]),
    sql.query('select * from comments order by created_at'),
    admin ? sql.query('select * from logs order by created_at desc limit 500') : Promise.resolve([]),
    getSettings(sql),
    getVersion(sql),
  ]);

  // Profils
  const U = users.map(fromRow).map(u => {
    if (admin || u.id === myId) return u;
    PUBLIC_PROFILE_HIDE.forEach(k => delete u[k]);
    if (u.status === 'active' && u.public) return u;
    return { id: u.id, name: u.name, color: u.color, role: u.role, status: u.status, public: false, currency: u.currency, initialCapital: 0, startDate: u.startDate, showAmounts: false, createdAt: u.createdAt };
  });

  // Trades (complets ou résumés)
  const T = trades.map(fromRow).map(t => {
    if (admin || t.userId === myId || (t.public && !t.hidden)) return t;
    const s = { stub: true, public: false, hidden: false, images: [], tags: [], likes: [] };
    STUB_FIELDS.forEach(k => { s[k] = t[k]; });
    return s;
  });
  const visibleTrades = new Set(T.filter(t => !t.stub).map(t => t.id));

  // Formations réservées aux membres : contenu masqué aux visiteurs non connectés
  const C = courses.map(fromRow).map(c => (c.membersOnly && !me) ? { ...c, content: '', videoUrl: '' } : c);

  return {
    me: me ? me.id : null,
    v,
    settings,
    users: U,
    trades: T,
    cashflows: cashflows.map(fromRow),
    courses: C,
    battles: battles.map(fromRow),
    announcements: anns.map(fromRow),
    comments: comments.map(fromRow).filter(c => visibleTrades.has(c.tradeId)),
    logs: logs.map(fromRow),
  };
}
