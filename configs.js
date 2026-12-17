/* =====================================================================
   configs.js — NOYAU PARTAGÉ de TradeArena
   ---------------------------------------------------------------------
   Chargé en PREMIER par index.html (site public) et trader.html
   (espace trader + administration). Il contient :

     1. CONFIG ........ réglages techniques de l'application
     2. Utilitaires ... $, uid, dates, nombres, CSV, téléchargement
     3. Store ......... base de données : SUPABASE (PostgreSQL + temps réel)
                        ou navigateur (localStorage) en mode démo
     4. Images ........ captures d'écran : Supabase Storage ou IndexedDB
     5. Auth .......... connexion SANS mot de passe (code à usage unique)
     6. Stats ......... calcul du capital, performance, drawdown, score
     7. Social ........ likes et commentaires sur les trades
     8. Ingest ........ réception automatique de données (webhook / API)
     9. UI ............ toasts, modales, avatars, fiche détaillée d'un trade
    10. Charts ........ graphiques canvas (courbes, course animée, barres)
    11. Ticker ........ bandeau défilant (cours + annonces)
    12. Seed .......... données de démonstration

   🔌 BASE DE DONNÉES
   • CONFIG.supabase.url + anonKey renseignés → mode SUPABASE : données
     partagées entre tous les visiteurs, connexion par code e-mail,
     captures dans Supabase Storage, mises à jour en temps réel.
   • Laissés vides → mode DÉMO : tout reste dans ce navigateur.
   Installation de Supabase : voir README.md et supabase/schema.sql.

   Le démarrage est asynchrone : les pages attendent la promesse `Ready`
   (déclarée à la fin de ce fichier) avant d'afficher quoi que ce soit.
   ===================================================================== */
'use strict';

/* =====================================================================
   1. CONFIGURATION
   ===================================================================== */
const CONFIG = {
  appName: 'TradeArena',
  version: '1.1.0',

  /* ---------------------------------------------------------------
     SUPABASE — à remplir avec les valeurs de votre projet :
     Supabase › Project Settings › API (ou « Data API » / « API Keys »)
       url     : Project URL      ex. https://abcdxyz.supabase.co
       anonKey : clé « anon public » (ou « publishable »). Elle peut être
                 publique : la sécurité repose sur les règles RLS de
                 supabase/schema.sql.
     ⚠️ Ne mettez JAMAIS la clé « service_role » ici.
     --------------------------------------------------------------- */
  supabase: {
    url: '',
    anonKey: '',
    bucket: 'screenshots',      // bucket Storage des captures d'écran
  },

  // Clés de stockage navigateur
  storageKey: 'tradearena-db-v1',
  sessionKey: 'tradearena-session',
  imageDbName: 'tradearena-images',

  // Adresses e-mail qui deviennent automatiquement administrateurs
  // 👉 Remplacez par votre propre adresse.
  adminEmails: ['admin@tradearena.local'],

  // Connexion sans mot de passe
  otpLength: 6,
  otpTTL: 10 * 60 * 1000,      // le code expire après 10 minutes
  otpMaxTries: 5,
  sessionDays: 30,             // durée de session si « se souvenir de moi »

  // Captures d'écran (compressées avant stockage)
  maxImageSize: 1600,          // px (côté le plus long)
  imageQuality: 0.82,
  maxImagesPerTrade: 6,

  // URL de votre futur backend (utilisée dans la doc d'automatisation)
  apiBaseUrl: 'https://api.votre-domaine.com',

  // Listes utilisées dans les formulaires
  currencies: ['USD', 'EUR', 'XOF', 'GBP', 'USDT'],
  markets: ['Forex', 'Crypto', 'Indices', 'Actions', 'Matières premières'],
  setups: ['Cassure', 'Pullback', 'Range', 'Tendance', 'Retournement', 'News', 'Scalping', 'Autre'],
  timeframes: ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1', 'W1'],
  emotions: ['😌 Calme', '🎯 Confiant', '😰 Stressé', '😤 Frustré', '🤑 Avide', '😨 FOMO', '😴 Fatigué'],
  courseLevels: ['Débutant', 'Intermédiaire', 'Avancé'],
  courseCategories: ['Gestion du risque', 'Psychologie', 'Analyse technique', 'Journal de trading', 'Stratégies'],
  palette: ['#4c8dff', '#16c784', '#f0b90b', '#ea3943', '#b07cff', '#00c2d1', '#ff7a45', '#ff4fa3', '#9ccc65', '#8d99ff'],

  // Réglages du site par défaut (modifiables dans Admin › Réglages)
  defaultSettings: {
    siteName: 'TradeArena',
    tagline: 'Le journal de trading qui transforme votre progression en compétition.',
    allowSignup: true,          // inscriptions ouvertes
    requireApproval: false,     // les nouveaux comptes doivent être validés
    battleApproval: false,      // les affrontements créés par les traders doivent être validés
    maintenance: false,
    maintenanceMessage: 'Le site est en maintenance, revenez dans quelques minutes.',
    scoreWeightDD: 0.5,         // Score = Performance % − poids × Drawdown max %
    defaultCurrency: 'USD',
    feedPageSize: 12,
    tickerEnabled: true,
    tickerSymbols: 'BTC/USD:96500, ETH/USD:3450, EUR/USD:1.0480, GBP/USD:1.2650, XAU/USD:2645, US30:43800, NAS100:21450, USD/JPY:153.20',
  },
};

/* =====================================================================
   2. UTILITAIRES
   ===================================================================== */
const DAY = 864e5;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
/** UUID v4 : identifiant des profils (compatible avec les comptes Supabase Auth) */
const newUUID = () => crypto.randomUUID ? crypto.randomUUID()
  : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); });
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const startOfDay = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const debounce = (fn, ms = 250) => { let h; return (...a) => { clearTimeout(h); h = setTimeout(() => fn(...a), ms); }; };

const Utils = {
  /** Lit un nombre écrit à la française ou à l'anglaise : "1 234,56" / "1,234.56" */
  parseNum(v) {
    if (typeof v === 'number') return v;
    let s = String(v ?? '').replace(/[\s\u00a0\u202f]/g, '').replace(/[^\d,.\-+eE]/g, '');
    if (s.includes(',') && s.includes('.')) {
      s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
    } else s = s.replace(',', '.');
    const n = parseFloat(s);
    return Number.isFinite(n) ? n : NaN;
  },

  /** Lit une date : timestamp, ISO, "2024.05.03 14:22" (MetaTrader), "03/05/2024 14:22" */
  parseDate(v) {
    if (v == null || v === '') return NaN;
    if (typeof v === 'number') return v < 1e12 ? v * 1000 : v;
    const s = String(v).trim();
    let m = s.match(/^(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
    if (m) return new Date(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)).getTime();
    m = s.match(/^(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
    if (m) return new Date(+m[3], m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)).getTime();
    return Date.parse(s);
  },

  /** Valeur pour <input type="datetime-local"> */
  toLocalInput(t) {
    const d = new Date(t), p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  },
  toDateInput(t) { return Utils.toLocalInput(t).slice(0, 10); },

  /** Analyse un CSV (séparateur ; , ou tabulation détecté automatiquement) */
  parseCSV(text) {
    text = text.replace(/^\ufeff/, '');
    const first = text.split(/\r?\n/)[0] || '';
    const delim = [';', ',', '\t'].sort((a, b) => first.split(b).length - first.split(a).length)[0];
    const rows = []; let row = [], f = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
        else f += c;
      } else if (c === '"') q = true;
      else if (c === delim) { row.push(f); f = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(f); rows.push(row); row = []; f = '';
      } else f += c;
    }
    if (f || row.length) { row.push(f); rows.push(row); }
    return rows.filter(r => r.some(x => x.trim() !== '')).map(r => r.map(x => x.trim()));
  },

  /** Génère un CSV compatible Excel français (séparateur ; + BOM) */
  toCSV(rows) {
    return '\ufeff' + rows.map(r => r.map(v => {
      const s = String(v ?? '');
      return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    }).join(';')).join('\r\n');
  },

  download(filename, content, mime = 'text/plain') {
    const blob = content instanceof Blob ? content : new Blob([content], { type: mime + ';charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = filename;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  },

  /** Convertit un lien YouTube / Vimeo en lien intégrable */
  embedUrl(url) {
    if (!url) return null;
    let m = url.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{6,})/);
    if (m) return { kind: 'iframe', src: `https://www.youtube-nocookie.com/embed/${m[1]}` };
    m = url.match(/vimeo\.com\/(\d+)/);
    if (m) return { kind: 'iframe', src: `https://player.vimeo.com/video/${m[1]}` };
    if (/\.(mp4|webm|ogg)(\?|$)/i.test(url)) return { kind: 'video', src: url };
    return { kind: 'link', src: url };
  },

  /** Petit générateur aléatoire reproductible (pour les données de démo) */
  rng(seed) {
    return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  },

  /** Plage de dates pour les sélecteurs de période */
  periodRange(key) {
    const now = Date.now();
    const map = { '7j': 7, '30j': 30, '90j': 90, '1an': 365 };
    return map[key] ? { from: startOfDay(now - map[key] * DAY), to: now } : { from: null, to: null };
  },
  periods: [['7j', '7 j'], ['30j', '30 j'], ['90j', '90 j'], ['1an', '1 an'], ['tout', 'Tout']],
};

/* =====================================================================
   3. BACKEND & STORE — base de données
   ---------------------------------------------------------------------
   Le Store garde TOUTES les données lisibles en mémoire (cache) : les
   vues lisent de façon synchrone (Store.all / get / where) et écrivent
   via insert / update / remove.

   • Mode SUPABASE : au démarrage, chaque table est chargée (dans la
     limite des droits RLS de l'utilisateur), puis un abonnement
     « Realtime » applique au cache les changements faits par les autres
     visiteurs. Les écritures sont appliquées tout de suite au cache
     (interface instantanée) puis envoyées à Supabase dans l'ordre.
   • Mode DÉMO : le cache est sauvegardé dans localStorage.

   Dans les deux cas, chaque changement déclenche l'événement
   "store:change" → les pages se mettent à jour sans rechargement.

   Collections (→ tables Supabase) :
     users ........ profils (→ profiles + profile_private pour e-mail/clé API)
     trades ....... entrées du journal
     cashflows .... dépôts, retraits, ajustements de solde
     courses ...... formations en ligne
     battles ...... affrontements entre traders
     announcements  messages du bandeau
     comments ..... commentaires sur les trades
     logs ......... journal d'activité (admin)
     otps ......... codes de connexion (mode démo uniquement)
   ===================================================================== */
const Backend = {
  mode: CONFIG.supabase.url && CONFIG.supabase.anonKey ? 'supabase' : 'local',
  get remote() { return this.mode === 'supabase'; },
  sb: null,                                   // client Supabase (créé dans Store.init)
  get ingestUrl() {                            // adresse du webhook d'import automatique
    return this.remote ? `${CONFIG.supabase.url.replace(/\/$/, '')}/functions/v1/ingest` : `${CONFIG.apiBaseUrl}/v1/ingest`;
  },
  label() { return this.remote ? `Supabase (${CONFIG.supabase.url.replace(/^https?:\/\//, '')})` : 'Navigateur (mode démo)'; },
};

/* Correspondance objets JS (camelCase) ↔ colonnes PostgreSQL (snake_case) */
const Schema = {
  table: { users: 'profiles', trades: 'trades', cashflows: 'cashflows', courses: 'courses', battles: 'battles', announcements: 'announcements', comments: 'comments', logs: 'logs' },
  columns: {
    profiles: ['id', 'name', 'role', 'status', 'bio', 'market', 'strategy', 'color', 'currency', 'initial_capital', 'start_date', 'goal_capital', 'public', 'show_amounts', 'default_public', 'theme', 'completed_courses', 'last_login', 'created_at', 'updated_at'],
    profile_private: ['id', 'email', 'api_key', 'created_at', 'updated_at'],
    trades: ['id', 'user_id', 'date', 'market', 'symbol', 'direction', 'size', 'entry', 'exit', 'sl', 'tp', 'multiplier', 'pnl', 'fees', 'setup', 'timeframe', 'emotion', 'discipline', 'tags', 'notes', 'lessons', 'images', 'public', 'hidden', 'likes', 'source', 'created_at', 'updated_at'],
    cashflows: ['id', 'user_id', 'type', 'amount', 'date', 'note', 'source', 'created_at', 'updated_at'],
    courses: ['id', 'title', 'description', 'category', 'level', 'duration', 'video_url', 'content', 'published', 'members_only', 'position', 'created_at', 'updated_at'],
    battles: ['id', 'title', 'description', 'participants', 'start_at', 'end_at', 'metric', 'public', 'approved', 'created_by', 'created_at', 'updated_at'],
    announcements: ['id', 'text', 'active', 'created_at', 'updated_at'],
    comments: ['id', 'trade_id', 'user_id', 'text', 'created_at', 'updated_at'],
    logs: ['id', 'user_id', 'action', 'detail', 'created_at'],
  },
  rename: { order: 'position', start: 'start_at', end: 'end_at' },     // mots réservés SQL
  unrename: { position: 'order', start_at: 'start', end_at: 'end' },
  toRow(table, obj) {
    const row = {}, cols = this.columns[table];
    for (const [k, v] of Object.entries(obj)) {
      if (v === undefined) continue;
      const c = this.rename[k] || k.replace(/[A-Z]/g, m => '_' + m.toLowerCase());
      if (cols.includes(c)) row[c] = v;
    }
    return row;
  },
  fromRow(row) {
    const o = {};
    for (const [k, v] of Object.entries(row)) o[Schema.unrename[k] || k.replace(/_([a-z])/g, (_, c) => c.toUpperCase())] = v;
    return o;
  },
};

const Store = (() => {
  const COLS = ['users', 'trades', 'cashflows', 'courses', 'battles', 'announcements', 'comments', 'logs', 'otps'];
  const KEY = CONFIG.storageKey;
  let db = null, batching = false, pending = null;

  const empty = () => {
    const d = { v: 1, settings: { ...CONFIG.defaultSettings } };
    COLS.forEach(c => d[c] = []);
    return d;
  };
  const loadLocal = () => {
    try {
      const d = JSON.parse(localStorage.getItem(KEY));
      if (d && d.v === 1) {
        COLS.forEach(c => d[c] = d[c] || []);
        d.settings = { ...CONFIG.defaultSettings, ...d.settings };
        return d;
      }
    } catch (e) { console.warn('Base locale illisible, réinitialisation', e); }
    return null;
  };
  const emit = () => window.dispatchEvent(new CustomEvent('store:change'));
  const persist = () => {
    if (batching) return;
    if (!Backend.remote) {
      try { localStorage.setItem(KEY, JSON.stringify(db)); }
      catch (e) { UI.toast('Stockage du navigateur plein : exportez puis nettoyez vos données.', 'err', 6000); }
    }
    emit();
  };

  /* ---------- Écritures vers Supabase (file d'attente ordonnée) ---------- */
  let queue = Promise.resolve();
  const run = (label, fn) => {
    queue = queue.then(fn).then(r => { if (r && r.error) throw r.error; })
      .catch(err => { console.error(label, err); UI.toast(`Supabase (${label}) : ${err.message || err}`, 'err', 7000); });
    return queue;
  };
  const chunk = (arr, n) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));

  async function pushRows(c, objs, upsert = false) {
    const t = Schema.table[c]; if (!t) return null;
    let r = null;
    for (const part of chunk(objs, 400)) {
      const rows = part.map(o => Schema.toRow(t, o));
      r = await (upsert ? Backend.sb.from(t).upsert(rows) : Backend.sb.from(t).insert(rows));
      if (r.error) return r;
      if (c === 'users') {
        const priv = part.filter(o => o.email || o.apiKey).map(o => Schema.toRow('profile_private', o));
        if (priv.length) { r = await (upsert ? Backend.sb.from('profile_private').upsert(priv) : Backend.sb.from('profile_private').insert(priv)); if (r.error) return r; }
      }
    }
    return r;
  }
  function remoteInsert(c, objs) {
    if (!Backend.remote || !Schema.table[c]) return;
    if (batching) { (pending[c] ||= []).push(...objs); return; }
    run('ajout', () => pushRows(c, objs));
  }
  function remoteUpdate(c, id, patch) {
    if (!Backend.remote || !Schema.table[c]) return;
    run('modification', async () => {
      const t = Schema.table[c], row = Schema.toRow(t, patch);
      let r = Object.keys(row).length ? await Backend.sb.from(t).update(row).eq('id', id) : null;
      if (r?.error) return r;
      if (c === 'users') {
        const p = Schema.toRow('profile_private', patch);
        if (p.email || p.api_key) r = await Backend.sb.from('profile_private').update(p).eq('id', id);
      }
      return r;
    });
  }
  function remoteDelete(c, ids) {
    if (!Backend.remote || !Schema.table[c] || !ids.length) return;
    run('suppression', async () => {
      let r = null;
      for (const part of chunk(ids, 150)) { r = await Backend.sb.from(Schema.table[c]).delete().in('id', part); if (r.error) return r; }
      return r;
    });
  }

  /* ---------- Chargement complet depuis Supabase ---------- */
  async function reload() {
    const sb = Backend.sb;
    const all = async t => {
      const out = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await sb.from(t).select('*').order('id').range(from, from + 999);
        if (error) throw new Error(`table « ${t} » : ${error.message}`);
        out.push(...data);
        if (data.length < 1000) break;
      }
      return out;
    };
    const one = (q, t) => q.then(r => { if (r.error) throw new Error(`table « ${t} » : ${r.error.message}`); return r.data; });
    const [profiles, priv, trades, stats, cashflows, courses, battles, anns, comments, logs, settings] = await Promise.all([
      all('profiles'), all('profile_private'), all('trades'), all('trade_stats'), all('cashflows'), all('courses'),
      all('battles'), all('announcements'), all('comments'),
      one(sb.from('logs').select('*').order('created_at', { ascending: false }).limit(500), 'logs'),
      one(sb.from('settings').select('data').eq('id', 1).maybeSingle(), 'settings'),
    ]);
    const F = Schema.fromRow, d = empty();
    const privMap = new Map(priv.map(p => [p.id, p]));
    d.users = profiles.map(r => { const u = F(r), p = privMap.get(r.id); u.email = p?.email || ''; if (p) u.apiKey = p.api_key; return u; });
    d.trades = trades.map(F);
    // Trades privés des autres traders : seuls les chiffres (vue trade_stats) sont lus,
    // pour que les courbes de capital et les classements restent justes.
    const have = new Set(d.trades.map(t => t.id));
    stats.forEach(s => { if (!have.has(s.id)) d.trades.push({ ...F(s), public: false, hidden: false, stub: true, images: [], tags: [], likes: [] }); });
    d.cashflows = cashflows.map(F); d.courses = courses.map(F); d.battles = battles.map(F);
    d.announcements = anns.map(F); d.comments = comments.map(F); d.logs = logs.map(F);
    d.settings = { ...CONFIG.defaultSettings, ...(settings?.data || {}) };
    db = d;
  }

  /* ---------- Temps réel : changements faits par les autres visiteurs ---------- */
  function subscribe() {
    const inv = Object.fromEntries(Object.entries(Schema.table).map(([c, t]) => [t, c]));
    const ch = Backend.sb.channel('tradearena-db');
    [...Object.values(Schema.table), 'profile_private', 'settings'].forEach(t =>
      ch.on('postgres_changes', { event: '*', schema: 'public', table: t }, pl => {
        if (t === 'settings') { if (pl.new?.data) Object.assign(db.settings, pl.new.data); return emit(); }
        if (t === 'profile_private') {
          const u = api.get('users', (pl.new || pl.old)?.id);
          if (u && pl.new?.id) { u.email = pl.new.email; u.apiKey = pl.new.api_key; }
          return emit();
        }
        const c = inv[t];
        if (pl.eventType === 'DELETE') db[c] = db[c].filter(x => x.id !== pl.old.id);
        else {
          const o = Schema.fromRow(pl.new);
          if (c === 'trades') o.stub = false;
          const ex = api.get(c, o.id);
          if (ex) Object.assign(ex, o); else if (c === 'logs') db.logs.unshift(o); else db[c].push(o);
        }
        emit();
      }));
    ch.subscribe();
  }

  const api = {
    async init() {
      if (!Backend.remote) {
        db = loadLocal();
        if (!db) { db = empty(); api.batch(() => Seed.run()); }
        return;
      }
      if (!window.supabase?.createClient) throw new Error('La bibliothèque Supabase n\'a pas pu être chargée (vérifiez la connexion Internet).');
      Backend.sb = window.supabase.createClient(CONFIG.supabase.url, CONFIG.supabase.anonKey);
      await Auth.init();
      await reload();
      subscribe();
    },
    reload: async () => { if (Backend.remote) { await reload(); emit(); } },
    flush: () => queue,                         // attendre la fin des envois vers Supabase

    all: c => db[c],
    get: (c, id) => db[c].find(x => x.id === id),
    where: (c, fn) => db[c].filter(fn),
    insert(c, o) {
      o.id = o.id || (c === 'users' ? newUUID() : uid());
      o.createdAt = o.createdAt || Date.now();
      db[c].push(o);
      remoteInsert(c, [o]); persist(); return o;
    },
    /** remote:false → ne modifie que le cache (la base est déjà à jour) */
    update(c, id, patch, { remote = true } = {}) {
      const o = api.get(c, id); if (!o) return null;
      const p = { ...patch, updatedAt: Date.now() };
      Object.assign(o, p);
      if (remote) remoteUpdate(c, id, p);
      persist(); return o;
    },
    remove(c, id) { db[c] = db[c].filter(x => x.id !== id); remoteDelete(c, [id]); persist(); },
    removeWhere(c, fn) {
      const ids = db[c].filter(fn).map(x => x.id);
      db[c] = db[c].filter(x => !fn(x));
      remoteDelete(c, ids); persist();
    },
    /** Regroupe plusieurs écritures (une seule sauvegarde / insertions groupées) */
    batch(fn) {
      batching = true; pending = {};
      try { fn(); }
      finally {
        batching = false;
        const p = pending; pending = null;
        ['users', 'courses', 'trades', 'cashflows', 'battles', 'announcements', 'comments', 'logs']
          .forEach(c => p[c]?.length && run('ajout groupé', () => pushRows(c, p[c])));
        persist();
      }
    },

    settings: () => db.settings,
    setSettings(patch) {
      Object.assign(db.settings, patch);
      if (Backend.remote) run('réglages', () => Backend.sb.from('settings').upsert({ id: 1, data: db.settings }));
      persist();
    },

    log(action, detail = '') {
      const u = Auth.current();
      const entry = { id: uid(), createdAt: Date.now(), userId: u?.id || null, action, detail: String(detail || '') };
      db.logs.unshift(entry);
      if (db.logs.length > 500) db.logs.length = 500;
      remoteInsert('logs', [entry]); persist();
    },

    exportAll: () => JSON.stringify({ ...db, otps: [] }, null, 2),
    async importAll(json) {
      const d = JSON.parse(json);
      if (!d || d.v !== 1 || !Array.isArray(d.users)) throw new Error('Fichier de sauvegarde invalide');
      if (!Backend.remote) { localStorage.setItem(KEY, JSON.stringify(d)); db = loadLocal(); emit(); return; }
      for (const c of ['users', 'courses', 'trades', 'cashflows', 'battles', 'announcements', 'comments']) {
        const objs = (d[c] || []).filter(o => !o.stub);
        if (objs.length) { const r = await pushRows(c, objs, true); if (r?.error) throw new Error(`${c} : ${r.error.message}`); }
      }
      if (d.settings) { const r = await Backend.sb.from('settings').upsert({ id: 1, data: d.settings }); if (r.error) throw r.error; }
      await api.reload();
    },
    /** Vide la plateforme (les administrateurs sont conservés) */
    async clearAll() {
      if (!Backend.remote) { const admins = db.users.filter(u => u.role === 'admin'); db = empty(); db.users = admins; persist(); return; }
      await queue;
      for (const t of ['comments', 'trades', 'cashflows', 'battles', 'courses', 'announcements', 'logs']) {
        const { error } = await Backend.sb.from(t).delete().not('id', 'is', null);
        if (error) throw new Error(`${t} : ${error.message}`);
      }
      const { error } = await Backend.sb.from('profiles').delete().neq('role', 'admin');
      if (error) throw new Error(error.message);
      await api.reload();
    },
    /** Remplace tout par les données de démonstration */
    async resetDemo() {
      if (!Backend.remote) { db = empty(); api.batch(() => Seed.run()); return; }
      await api.clearAll();
      api.batch(() => Seed.run());
      await queue;
      await api.reload();
    },
    sizeKB: () => Backend.remote ? null : Math.round((localStorage.getItem(KEY) || '').length / 1024),
  };
  return api;
})();

/* =====================================================================
   4. IMAGES — captures d'écran
   ---------------------------------------------------------------------
   Les images sont d'abord compressées en JPEG (1600 px max), puis :
   • mode Supabase : envoyées dans le bucket Storage « screenshots »,
     dans un dossier au nom de l'utilisateur (identifiant = chemin) ;
   • mode démo : rangées dans IndexedDB (identifiant = "img_…").
   Un trade ne garde que les identifiants des images.
   Dans le HTML : <img data-img="ID"> puis Images.hydrate(conteneur).
   ===================================================================== */
const Images = (() => {
  let dbp = null;
  const cache = new Map();
  const isRemoteId = id => String(id).includes('/');
  const open = () => dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open(CONFIG.imageDbName, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('img');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  const tx = async (mode, fn) => {
    const idb = await open();
    return new Promise((res, rej) => {
      const t = idb.transaction('img', mode);
      const req = fn(t.objectStore('img'));
      t.oncomplete = () => res(req && req.result);
      t.onerror = () => rej(t.error);
    });
  };
  const compress = file => new Promise((res, rej) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const s = Math.min(1, CONFIG.maxImageSize / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      c.toBlob(b => b ? res(b) : rej(new Error('Compression impossible')), 'image/jpeg', CONFIG.imageQuality);
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('Image illisible')); };
    img.src = url;
  });
  const bucket = () => Backend.sb.storage.from(CONFIG.supabase.bucket);

  const api = {
    async save(file) {
      if (!file || !file.type.startsWith('image/')) throw new Error('Seules les images sont acceptées');
      const blob = await compress(file);
      if (Backend.remote) {
        const path = `${Auth.current()?.id || 'anonyme'}/${uid()}.jpg`;
        const { error } = await bucket().upload(path, blob, { contentType: 'image/jpeg', upsert: false });
        if (error) throw new Error('Envoi de l\'image impossible : ' + error.message);
        return path;
      }
      const id = 'img_' + uid();
      await tx('readwrite', st => st.put(blob, id));
      return id;
    },
    async url(id) {
      if (cache.has(id)) return cache.get(id);
      let u = null;
      if (isRemoteId(id)) { if (Backend.remote) u = bucket().getPublicUrl(id).data.publicUrl; }
      else { const blob = await tx('readonly', st => st.get(id)); if (blob) u = URL.createObjectURL(blob); }
      if (u) cache.set(id, u);
      return u;
    },
    async remove(id) {
      try {
        if (isRemoteId(id)) { if (Backend.remote) await bucket().remove([id]); }
        else await tx('readwrite', st => st.delete(id));
        cache.delete(id);
      } catch {}
    },
    /** Vide les images locales (en mode Supabase, gérer le bucket depuis le tableau de bord) */
    async clear() { try { await tx('readwrite', st => st.clear()); } catch {} cache.clear(); },
    hydrate(root = document) {
      $$('img[data-img]:not([src])', root).forEach(async el => {
        try { const u = await api.url(el.dataset.img); if (u) el.src = u; else el.classList.add('img-missing'); }
        catch { el.classList.add('img-missing'); }
      });
    },
  };
  return api;
})();

/* =====================================================================
   5. AUTH — connexion sans mot de passe
   ---------------------------------------------------------------------
   1) l'utilisateur saisit son e-mail → un code à usage unique est envoyé
   2) il saisit le code → session créée (profil créé si nouvel e-mail)
   • Mode Supabase : Supabase Auth envoie le code par e-mail
     (signInWithOtp / verifyOtp). Le rôle admin et le statut sont fixés
     CÔTÉ SERVEUR (table admin_emails + trigger, voir schema.sql).
   • Mode démo : le code est généré ici et affiché à l'écran.
   Toutes les fonctions sont asynchrones (await Auth.requestCode(...)).
   ===================================================================== */
const Auth = {
  _uid: null,                       // identifiant de l'utilisateur connecté (mode Supabase)
  normalize: e => String(e || '').trim().toLowerCase(),
  validEmail: e => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e),
  isAdminEmail: e => CONFIG.adminEmails.map(Auth.normalize).includes(Auth.normalize(e)),

  /** Mode Supabase : récupère la session enregistrée et suit ses changements */
  async init() {
    const { data } = await Backend.sb.auth.getSession();
    Auth._uid = data.session?.user?.id || null;
    Backend.sb.auth.onAuthStateChange((_ev, s) => { Auth._uid = s?.user?.id || null; });
  },

  current() {
    if (Backend.remote) {
      const u = Auth._uid && Store.get('users', Auth._uid);
      return u && u.status === 'active' ? u : null;
    }
    let s; try { s = JSON.parse(localStorage.getItem(CONFIG.sessionKey) || sessionStorage.getItem(CONFIG.sessionKey)); } catch {}
    if (!s || s.exp < Date.now()) return null;
    const u = Store.get('users', s.userId);
    return u && u.status === 'active' ? u : null;
  },
  isAdmin(u = Auth.current()) { return !!u && u.role === 'admin'; },

  /** Étape 1 : demande d'un code. Retourne le code en mode démo, null avec Supabase (envoyé par e-mail). */
  async requestCode(email) {
    email = Auth.normalize(email);
    if (!Auth.validEmail(email)) throw new Error('Adresse e-mail invalide');
    const st = Store.settings();
    const user = Store.all('users').find(u => u.email === email);
    const admin = Auth.isAdminEmail(email) || user?.role === 'admin';
    if (st.maintenance && !admin && !Backend.remote) throw new Error(st.maintenanceMessage);
    if (user?.status === 'banned') throw new Error('Ce compte a été suspendu. Contactez un administrateur.');

    if (Backend.remote) {
      const { error } = await Backend.sb.auth.signInWithOtp({ email, options: { shouldCreateUser: !!st.allowSignup || admin } });
      if (error) {
        if (/signups? not allowed|not found/i.test(error.message)) throw new Error('Les inscriptions sont actuellement fermées.');
        if (/rate|security purposes|seconds/i.test(error.message)) throw new Error('Trop de demandes : patientez une minute avant de redemander un code.');
        throw new Error(error.message);
      }
      return null;
    }

    if (!user && !st.allowSignup && !admin) throw new Error('Les inscriptions sont actuellement fermées.');
    const code = Array.from({ length: CONFIG.otpLength }, () => Math.floor(Math.random() * 10)).join('');
    Store.batch(() => {
      Store.removeWhere('otps', o => o.email === email || o.exp < Date.now());
      Store.insert('otps', { email, code, exp: Date.now() + CONFIG.otpTTL, tries: 0 });
    });
    return code;
  },

  /** Étape 2 : vérification du code → { user, isNew } */
  async verify(email, code, remember = true) {
    email = Auth.normalize(email);
    code = String(code || '').replace(/\D/g, '');
    if (Backend.remote) return Auth._verifyRemote(email, code);

    const otp = Store.all('otps').find(o => o.email === email);
    if (!otp || otp.exp < Date.now()) throw new Error('Code expiré : demandez-en un nouveau.');
    if (otp.code !== code) {
      const tries = otp.tries + 1;
      if (tries >= CONFIG.otpMaxTries) { Store.remove('otps', otp.id); throw new Error('Trop d\'essais : demandez un nouveau code.'); }
      Store.update('otps', otp.id, { tries });
      throw new Error(`Code incorrect (${CONFIG.otpMaxTries - tries} essai(s) restant(s))`);
    }
    Store.remove('otps', otp.id);

    let user = Store.all('users').find(u => u.email === email), isNew = false;
    if (!user) {
      user = Store.insert('users', Auth.newUser(email)); isNew = true;
      Store.log('Inscription', email);
    }
    if (user.status === 'pending') throw new Error('Votre compte est en attente de validation par un administrateur.');
    if (user.status === 'banned') throw new Error('Ce compte a été suspendu.');

    const session = JSON.stringify({ userId: user.id, exp: Date.now() + (remember ? CONFIG.sessionDays * DAY : DAY) });
    if (remember) localStorage.setItem(CONFIG.sessionKey, session);
    else sessionStorage.setItem(CONFIG.sessionKey, session);
    Store.update('users', user.id, { lastLogin: Date.now() });
    return { user, isNew };
  },

  async _verifyRemote(email, code) {
    const sb = Backend.sb;
    const { data, error } = await sb.auth.verifyOtp({ email, token: code, type: 'email' });
    if (error || !data?.user) throw new Error('Code incorrect ou expiré : vérifiez le dernier e-mail reçu.');
    const userId = data.user.id;
    Auth._uid = userId;

    let { data: prof, error: e1 } = await sb.from('profiles').select('*').eq('id', userId).maybeSingle();
    if (e1) throw new Error(e1.message);
    let isNew = false;
    if (!prof) {
      // Premier passage : création du profil (rôle et statut imposés par le trigger SQL)
      const nu = Auth.newUser(email, { id: userId, createdAt: Date.now() });
      const r1 = await sb.from('profiles').insert(Schema.toRow('profiles', nu)).select().single();
      if (r1.error) throw new Error(r1.error.message);
      const r2 = await sb.from('profile_private').insert(Schema.toRow('profile_private', nu));
      if (r2.error) throw new Error(r2.error.message);
      prof = r1.data; isNew = true;
      await sb.from('logs').insert({ id: uid(), user_id: userId, action: 'Inscription', detail: email, created_at: Date.now() });
    }
    if (prof.status !== 'active') {
      await sb.auth.signOut();
      throw new Error(prof.status === 'pending' ? 'Votre compte est en attente de validation par un administrateur.' : 'Ce compte a été suspendu.');
    }
    await sb.from('profiles').update({ last_login: Date.now() }).eq('id', userId);
    const user = { ...Schema.fromRow(prof), email };
    if (!Store.get('users', userId)) Store.all('users').push(user);
    return { user, isNew };
  },

  newUser(email, extra = {}) {
    const st = Store.settings();
    const admin = Auth.isAdminEmail(email);
    return {
      email,
      name: email.split('@')[0].replace(/[._-]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase()),
      role: admin ? 'admin' : 'trader',
      status: st.requireApproval && !admin ? 'pending' : 'active',
      bio: '', market: '', strategy: '',
      color: CONFIG.palette[Math.floor(Math.random() * CONFIG.palette.length)],
      currency: st.defaultCurrency,
      initialCapital: 1000,
      startDate: startOfDay(Date.now()),
      goalCapital: 0,
      public: true,           // profil visible publiquement
      showAmounts: true,      // montants visibles (sinon uniquement des %)
      defaultPublic: true,    // visibilité par défaut des nouveaux trades
      theme: 'dark',
      apiKey: 'ta_' + uid() + uid(),
      completedCourses: [],
      ...extra,
    };
  },

  async logout() {
    if (Backend.remote) { await Backend.sb.auth.signOut(); Auth._uid = null; return; }
    localStorage.removeItem(CONFIG.sessionKey);
    sessionStorage.removeItem(CONFIG.sessionKey);
  },
};

/* =====================================================================
   6. STATS — capital, performance et score
   ---------------------------------------------------------------------
   • Capital   = capital initial + P&L nets des trades + dépôts − retraits
                 + ajustements de solde.
   • Performance (%) : rendement « pondéré dans le temps ». Chaque trade
     fait varier un indice (base 100) de P&L / capital avant le trade.
     Les dépôts / retraits ne faussent donc PAS la performance : on peut
     comparer équitablement des traders de capitaux différents.
   • Drawdown max (%) : plus forte baisse de l'indice depuis un sommet.
   • Score = Performance − poids × Drawdown max (poids réglable en admin).
     → « Meilleure progression » = meilleure performance
     → « Meilleure gestion du capital » = meilleur score
   ===================================================================== */
const Stats = (() => {
  const memo = new Map();
  window.addEventListener('store:change', () => memo.clear());

  const netPnl = t => (+t.pnl || 0) - (+t.fees || 0);
  const rMultiple = t => {
    const risk = Math.abs((+t.entry) - (+t.sl));
    if (!t.sl || !t.entry || !t.exit || !risk) return null;
    return ((+t.exit) - (+t.entry)) * (t.direction === 'short' ? -1 : 1) / risk;
  };

  /** Événements de capital triés chronologiquement */
  function events(userId) {
    const ev = [];
    Store.where('trades', t => t.userId === userId).forEach(t => ev.push({ t: t.date, kind: 'trade', amount: netPnl(t), ref: t }));
    Store.where('cashflows', c => c.userId === userId).forEach(c => ev.push({
      t: c.date, kind: c.type, ref: c,
      amount: c.type === 'withdrawal' ? -Math.abs(c.amount) : c.type === 'deposit' ? Math.abs(c.amount) : +c.amount,
    }));
    return ev.sort((a, b) => a.t - b.t);
  }

  function compute(userId, { from = null, to = null } = {}) {
    const key = `${userId}|${from}|${to}`;
    if (memo.has(key)) return memo.get(key);
    const u = Store.get('users', userId);
    if (!u) return null;

    const start = from ?? Math.min(u.startDate, ...events(userId).map(e => e.t).slice(0, 1));
    const end = to ?? Date.now();
    let capital = +u.initialCapital || 0, index = 100;
    let base = null, peak = 100, maxDD = 0, deposits = 0, withdrawals = 0;
    const points = [], tradePct = {}, periodTrades = [];

    const begin = () => { base = { index, capital }; peak = index; points.push({ t: start, capital, perf: 0 }); };
    const mark = t => {
      if (index > peak) peak = index;
      maxDD = Math.max(maxDD, (peak - index) / peak * 100);
      points.push({ t, capital, perf: (index / base.index - 1) * 100 });
    };

    for (const e of events(userId)) {
      if (e.t > end) break;
      if (!base && e.t >= start) begin();
      if (e.kind === 'trade' || e.kind === 'adjustment') {
        const pct = capital > 0 ? e.amount / capital : 0;
        index *= 1 + pct;
        if (e.kind === 'trade') tradePct[e.ref.id] = pct * 100;
      } else if (base) {
        if (e.kind === 'deposit') deposits += e.amount; else withdrawals -= e.amount;
      }
      capital += e.amount;
      if (base) { mark(e.t); if (e.kind === 'trade') periodTrades.push(e.ref); }
    }
    if (!base) begin();
    points.push({ t: Math.max(end, points[points.length - 1].t), capital, perf: (index / base.index - 1) * 100 });

    // Statistiques de trading sur la période
    let wins = 0, losses = 0, grossWin = 0, grossLoss = 0, best = null, worst = null;
    const bySetup = {}, byDay = {}, rs = [];
    periodTrades.forEach(t => {
      const n = netPnl(t);
      if (n > 0) { wins++; grossWin += n; } else if (n < 0) { losses++; grossLoss -= n; }
      if (!best || n > netPnl(best)) best = t;
      if (!worst || n < netPnl(worst)) worst = t;
      const s = t.setup || 'Autre';
      (bySetup[s] ||= { n: 0, pnl: 0, wins: 0 }); bySetup[s].n++; bySetup[s].pnl += n; if (n > 0) bySetup[s].wins++;
      const d = Utils.toDateInput(t.date);
      byDay[d] = (byDay[d] || 0) + n;
      const r = rMultiple(t); if (r != null) rs.push(r);
    });
    const n = periodTrades.length;
    const ret = points[points.length - 1].perf;
    const res = {
      user: u, points, capital, startCapital: base.capital, ret, maxDD,
      score: ret - (+Store.settings().scoreWeightDD || 0) * maxDD,
      trades: n, wins, losses,
      winrate: n ? wins / n * 100 : 0,
      profitFactor: grossLoss ? grossWin / grossLoss : (grossWin ? Infinity : 0),
      totalPnl: grossWin - grossLoss,
      avgWin: wins ? grossWin / wins : 0,
      avgLoss: losses ? grossLoss / losses : 0,
      expectancy: n ? (grossWin - grossLoss) / n : 0,
      avgR: rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : null,
      best, worst, bySetup, byDay, deposits, withdrawals, tradePct,
    };
    memo.set(key, res);
    return res;
  }

  /** Classement d'une liste de traders sur une période */
  function ranking(users, period = {}) {
    return users.map(u => compute(u.id, period)).filter(Boolean);
  }

  return { netPnl, rMultiple, events, compute, ranking };
})();

/* Statut d'un affrontement selon les dates */
const Battles = {
  status(b) {
    const now = Date.now();
    return now < b.start ? 'upcoming' : now > b.end ? 'finished' : 'live';
  },
  statusLabel: { upcoming: 'À venir', live: 'En direct', finished: 'Terminé' },
  metricLabel: { ret: 'Meilleure progression', score: 'Meilleure gestion du capital' },
  results(b) {
    const period = { from: b.start, to: Math.min(b.end, Date.now()) };
    const rows = b.participants.map(id => Store.get('users', id)).filter(Boolean).map(u => Stats.compute(u.id, period));
    const key = b.metric === 'score' ? 'score' : 'ret';
    return rows.sort((a, b2) => b2[key] - a[key]);
  },
  isVisible(b) { return b.approved !== false && b.public !== false; },
};

/* Helpers d'affichage public */
const Visibility = {
  isTraderPublic: u => !!u && u.status === 'active' && u.public,
  isTradePublic(t) {
    const u = Store.get('users', t.userId);
    return t.public && !t.hidden && Visibility.isTraderPublic(u);
  },
  publicTraders: () => Store.where('users', u => Visibility.isTraderPublic(u) && u.role !== 'admin'),
};

/* =====================================================================
   7. SOCIAL — likes & commentaires
   ===================================================================== */
const Social = {
  toggleLike(tradeId) {
    const me = Auth.current(); if (!me) return UI.toast('Connectez-vous pour aimer un trade', 'err');
    const t = Store.get('trades', tradeId); if (!t) return;
    const likes = new Set(t.likes || []);
    likes.has(me.id) ? likes.delete(me.id) : likes.add(me.id);
    if (Backend.remote) {
      // Un trader ne peut pas modifier le trade d'un autre (RLS) : la fonction SQL
      // toggle_like le fait côté serveur, le cache est mis à jour tout de suite.
      Store.update('trades', tradeId, { likes: [...likes] }, { remote: false });
      Backend.sb.rpc('toggle_like', { p_trade: tradeId }).then(({ data, error }) => {
        if (error) UI.toast('J\'aime : ' + error.message, 'err');
        else if (Array.isArray(data)) Store.update('trades', tradeId, { likes: data }, { remote: false });
      });
      return;
    }
    Store.update('trades', tradeId, { likes: [...likes] });
  },
  comment(tradeId, text) {
    const me = Auth.current(); if (!me) throw new Error('Connectez-vous pour commenter');
    text = String(text || '').trim();
    if (!text) throw new Error('Commentaire vide');
    if (text.length > 1000) throw new Error('Commentaire trop long (1000 caractères max)');
    return Store.insert('comments', { tradeId, userId: me.id, text });
  },
};

/* =====================================================================
   8. TRADES & INGEST — normalisation + réception automatique
   ---------------------------------------------------------------------
   Ingest.handle(payload) contient EXACTEMENT la logique qu'un endpoint
   serveur exécuterait à la réception d'un webhook (MetaTrader, cTrader,
   TradingView, script Python…). Voir README › « Saisie automatique ».
   ===================================================================== */
const Trades = {
  normalize(o) {
    const num = v => { const n = Utils.parseNum(v); return Number.isFinite(n) ? n : null; };
    const date = Utils.parseDate(o.date ?? o.closeTime ?? o.time);
    return {
      userId: o.userId,
      date: Number.isFinite(date) ? date : Date.now(),
      market: o.market || '',
      symbol: String(o.symbol || '').toUpperCase().trim(),
      direction: /^(short|sell|vente|s)$/i.test(String(o.direction ?? o.side ?? o.type ?? '')) ? 'short' : 'long',
      size: num(o.size ?? o.volume ?? o.lots),
      entry: num(o.entry ?? o.openPrice), exit: num(o.exit ?? o.closePrice),
      sl: num(o.sl), tp: num(o.tp),
      pnl: num(o.pnl ?? o.profit) ?? 0,
      fees: Math.abs(num(o.fees ?? o.commission) ?? 0),
      setup: o.setup || '', timeframe: o.timeframe || '', emotion: o.emotion || '',
      discipline: clamp(+o.discipline || 0, 0, 5),
      tags: Array.isArray(o.tags) ? o.tags : String(o.tags || '').split(',').map(s => s.trim()).filter(Boolean),
      notes: o.notes || '', lessons: o.lessons || '',
      images: o.images || [], public: o.public !== false,
      hidden: false, likes: o.likes || [], source: o.source || 'manual',
    };
  },
};

const Ingest = {
  handle(payload) {
    if (typeof payload === 'string') payload = JSON.parse(payload);
    const u = Store.all('users').find(x => x.apiKey && x.apiKey === payload.apiKey);
    if (!u) throw new Error('Clé API invalide');
    if (u.status !== 'active') throw new Error('Compte inactif');
    const type = payload.type || 'trade';
    const date = Number.isFinite(Utils.parseDate(payload.date)) ? Utils.parseDate(payload.date) : Date.now();

    if (type === 'trade') {
      if (!payload.symbol) throw new Error('Champ "symbol" manquant');
      const t = Store.insert('trades', Trades.normalize({ ...payload, userId: u.id, source: 'api', public: payload.public ?? u.defaultPublic }));
      return { ok: true, type, id: t.id };
    }
    if (type === 'balance') {
      const bal = Utils.parseNum(payload.balance);
      if (!Number.isFinite(bal)) throw new Error('Champ "balance" invalide');
      const diff = bal - Stats.compute(u.id).capital;
      if (Math.abs(diff) > 1e-9) Store.insert('cashflows', { userId: u.id, type: 'adjustment', amount: diff, date, note: 'Synchronisation automatique du solde', source: 'api' });
      return { ok: true, type, adjustment: diff };
    }
    if (type === 'deposit' || type === 'withdrawal') {
      const amount = Math.abs(Utils.parseNum(payload.amount));
      if (!amount) throw new Error('Champ "amount" invalide');
      Store.insert('cashflows', { userId: u.id, type, amount, date, note: payload.note || 'Reçu via API', source: 'api' });
      return { ok: true, type };
    }
    throw new Error(`Type inconnu : ${type}`);
  },
};

/* =====================================================================
   9. UI — composants d'interface partagés
   ===================================================================== */
const UI = {
  esc: s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
  num: (v, d = 2) => Number(v || 0).toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d }),
  money(v, cur = 'USD') {
    const n = +v || 0, d = cur === 'XOF' ? 0 : 2;
    try { return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: cur, minimumFractionDigits: d, maximumFractionDigits: d }).format(n); }
    catch { return UI.num(n, d) + ' ' + cur; }
  },
  signedMoney: (v, cur) => (v > 0 ? '+' : '') + UI.money(v, cur),
  pct: (v, d = 2) => (v > 0 ? '+' : '') + UI.num(v, d) + ' %',
  pf: v => v === Infinity ? '∞' : UI.num(v, 2),
  cls: v => v > 0 ? 'up' : v < 0 ? 'down' : '',
  price: v => v == null ? '—' : UI.num(v, Math.abs(v) >= 100 ? 2 : Math.abs(v) >= 1 ? 4 : 5),
  date: t => new Date(t).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' }),
  dateShort: t => new Date(t).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' }),
  datetime: t => UI.date(t) + ' · ' + new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
  ago(t) {
    const s = (Date.now() - t) / 1000;
    if (s < 60) return 'à l\'instant';
    if (s < 3600) return `il y a ${Math.floor(s / 60)} min`;
    if (s < 86400) return `il y a ${Math.floor(s / 3600)} h`;
    if (s < 86400 * 30) return `il y a ${Math.floor(s / 86400)} j`;
    return UI.date(t);
  },
  initials: n => String(n || '?').split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase(),
  avatar: (u, size = 32) => `<span class="avatar" style="--c:${UI.esc(u?.color || '#4c8dff')};--s:${size}px" title="${UI.esc(u?.name)}">${UI.esc(UI.initials(u?.name))}</span>`,
  stars: n => `<span class="stars">${'★'.repeat(n || 0)}<span>${'★'.repeat(5 - (n || 0))}</span></span>`,
  dirTag: d => d === 'short' ? '<span class="tag tag-short">▼ Vente</span>' : '<span class="tag tag-long">▲ Achat</span>',
  statusTag: s => `<span class="tag tag-${s}">${Battles.statusLabel[s]}</span>`,
  segmented: (name, options, value) => `<div class="segmented" data-seg="${name}">${options.map(([v, l]) => `<button type="button" data-v="${v}" class="${v === value ? 'active' : ''}">${l}</button>`).join('')}</div>`,

  /** Résultat d'un trade : montant si autorisé, sinon % du capital */
  tradeResult(t, owner = Store.get('users', t.userId)) {
    const net = Stats.netPnl(t), me = Auth.current();
    if (owner?.showAmounts || (me && me.id === owner?.id)) return `<span class="${UI.cls(net)}">${UI.signedMoney(net, owner?.currency)}</span>`;
    const p = Stats.compute(owner.id)?.tradePct[t.id];
    return `<span class="${UI.cls(net)}">${p == null ? (net >= 0 ? 'Gagnant' : 'Perdant') : UI.pct(p)}</span>`;
  },

  toast(msg, kind = 'info', ms = 3500) {
    let box = $('#toasts');
    if (!box) { box = document.createElement('div'); box.id = 'toasts'; document.body.append(box); }
    const el = document.createElement('div');
    el.className = 'toast ' + kind; el.textContent = msg;
    box.append(el);
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 300); }, ms);
  },

  modal({ title = '', body = '', wide = false, onClose } = {}) {
    const wrap = document.createElement('div');
    wrap.className = 'modal-backdrop';
    wrap.innerHTML = `<div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true">
      <div class="modal-head"><h3>${UI.esc(title)}</h3><button class="icon-btn" data-close aria-label="Fermer">✕</button></div>
      <div class="modal-body"></div></div>`;
    const bodyEl = $('.modal-body', wrap);
    typeof body === 'string' ? bodyEl.innerHTML = body : bodyEl.append(body);
    document.body.append(wrap);
    document.body.classList.add('modal-open');
    const onKey = e => { if (e.key === 'Escape' && wrap === $$('.modal-backdrop').pop()) close(); };
    const close = () => {
      if (!wrap.isConnected) return;
      wrap.remove(); document.removeEventListener('keydown', onKey);
      if (!$('.modal-backdrop')) document.body.classList.remove('modal-open');
      onClose && onClose();
    };
    wrap.addEventListener('mousedown', e => { if (e.target === wrap) close(); });
    wrap.addEventListener('click', e => { if (e.target.closest('[data-close]')) close(); });
    document.addEventListener('keydown', onKey);
    return { el: wrap, body: bodyEl, close };
  },

  confirm(message, { ok = 'Confirmer', danger = false } = {}) {
    return new Promise(res => {
      let done = false;
      const m = UI.modal({
        title: 'Confirmation',
        body: `<p>${UI.esc(message)}</p><div class="modal-actions"><button class="btn btn-ghost" data-close>Annuler</button><button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-ok>${UI.esc(ok)}</button></div>`,
        onClose: () => { if (!done) res(false); },
      });
      $('[data-ok]', m.el).onclick = () => { done = true; res(true); m.close(); };
    });
  },

  lightbox(src) {
    const el = document.createElement('div');
    el.className = 'lightbox';
    el.innerHTML = `<img src="${UI.esc(src)}" alt="Capture d'écran"><button class="icon-btn" aria-label="Fermer">✕</button>`;
    el.onclick = () => el.remove();
    document.body.append(el);
  },

  /** Fiche détaillée d'un trade (public ou propriétaire) */
  tradeDetail(tradeId, { onEdit, onDelete } = {}) {
    const m = UI.modal({ title: 'Détail du trade', wide: true });
    const render = () => {
      const t = Store.get('trades', tradeId);
      if (!t) return m.close();
      const owner = Store.get('users', t.userId), me = Auth.current();
      const isOwner = me && me.id === t.userId;
      const r = Stats.rMultiple(t);
      const comments = Store.where('comments', c => c.tradeId === t.id).sort((a, b) => a.createdAt - b.createdAt);
      const liked = me && (t.likes || []).includes(me.id);
      const fact = (k, v) => `<div class="fact"><span>${k}</span><b>${v}</b></div>`;
      const showAmt = owner.showAmounts || isOwner;
      m.body.innerHTML = `
        <div class="td-head">
          <a class="td-user" href="index.html#/trader/${owner.id}">${UI.avatar(owner, 40)}<div><b>${UI.esc(owner.name)}</b><small>${UI.datetime(t.date)}</small></div></a>
          <div class="td-result">${UI.tradeResult(t, owner)}${r != null ? `<small>${UI.num(r, 2)} R</small>` : ''}</div>
        </div>
        <div class="td-title"><h2>${UI.esc(t.symbol)}</h2>${UI.dirTag(t.direction)}${t.setup ? `<span class="tag">${UI.esc(t.setup)}</span>` : ''}${t.public ? '' : '<span class="tag">🔒 Privé</span>'}${t.hidden ? '<span class="tag tag-short">Masqué par la modération</span>' : ''}</div>
        <div class="facts">
          ${fact('Marché', UI.esc(t.market || '—'))}
          ${fact('Unité de temps', UI.esc(t.timeframe || '—'))}
          ${fact('Taille', t.size == null || !showAmt ? '—' : UI.num(t.size, 2))}
          ${fact('Entrée', UI.price(t.entry))}
          ${fact('Sortie', UI.price(t.exit))}
          ${fact('Stop loss', UI.price(t.sl))}
          ${fact('Objectif', UI.price(t.tp))}
          ${fact('Frais', showAmt ? UI.money(t.fees, owner.currency) : '—')}
          ${fact('Émotion', UI.esc(t.emotion || '—'))}
          ${fact('Respect du plan', t.discipline ? UI.stars(t.discipline) : '—')}
        </div>
        ${t.tags?.length ? `<div class="chips">${t.tags.map(x => `<span class="chip">#${UI.esc(x)}</span>`).join('')}</div>` : ''}
        ${t.notes ? `<h4>Analyse & déroulement</h4><p class="prose">${UI.esc(t.notes)}</p>` : ''}
        ${t.lessons ? `<h4>Leçons retenues</h4><p class="prose">${UI.esc(t.lessons)}</p>` : ''}
        ${t.images?.length ? `<h4>Captures d'écran</h4><div class="gallery">${t.images.map(id => `<img data-img="${id}" alt="Capture" class="zoomable">`).join('')}</div>` : ''}
        <div class="td-actions">
          <button class="btn btn-ghost btn-sm ${liked ? 'liked' : ''}" data-like>❤ ${(t.likes || []).length}</button>
          ${isOwner && onEdit ? '<button class="btn btn-ghost btn-sm" data-edit>✎ Modifier</button>' : ''}
          ${isOwner && onDelete ? '<button class="btn btn-danger btn-sm" data-del>Supprimer</button>' : ''}
        </div>
        <h4>Commentaires (${comments.length})</h4>
        <div class="comments">
          ${comments.map(c => { const cu = Store.get('users', c.userId); return `<div class="comment">${UI.avatar(cu, 28)}<div><b>${UI.esc(cu?.name || 'Utilisateur supprimé')}</b> <small class="muted">${UI.ago(c.createdAt)}</small><p>${UI.esc(c.text)}</p></div>${me && (me.id === c.userId || me.role === 'admin') ? `<button class="icon-btn" data-delc="${c.id}" title="Supprimer">✕</button>` : ''}</div>`; }).join('') || '<p class="muted">Aucun commentaire pour le moment.</p>'}
        </div>
        ${me ? `<form class="comment-form" data-cform><input name="text" placeholder="Écrire un commentaire constructif…" maxlength="1000" autocomplete="off"><button class="btn btn-primary btn-sm">Envoyer</button></form>` : '<p class="muted"><a href="index.html#/connexion">Connectez-vous</a> pour commenter.</p>'}`;
      Images.hydrate(m.body);
    };
    m.body.addEventListener('click', e => {
      if (e.target.closest('[data-like]')) { Social.toggleLike(tradeId); render(); }
      else if (e.target.closest('[data-edit]')) { m.close(); onEdit(tradeId); }
      else if (e.target.closest('[data-del]')) { m.close(); onDelete(tradeId); }
      else if (e.target.closest('[data-delc]')) { Store.remove('comments', e.target.closest('[data-delc]').dataset.delc); render(); }
      else if (e.target.matches('img.zoomable[src]')) UI.lightbox(e.target.src);
    });
    m.body.addEventListener('submit', e => {
      e.preventDefault();
      try { Social.comment(tradeId, e.target.text.value); render(); $('[data-cform] input', m.body)?.focus(); }
      catch (err) { UI.toast(err.message, 'err'); }
    });
    render();
    return m;
  },

  /** Lie les boutons d'un .segmented à une fonction */
  bindSegmented(root, name, onChange) {
    const seg = $(`[data-seg="${name}"]`, root); if (!seg) return;
    seg.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      $$('button', seg).forEach(x => x.classList.toggle('active', x === b));
      onChange(b.dataset.v);
    });
  },

  applyTheme(u = Auth.current()) { document.documentElement.dataset.theme = u?.theme || 'dark'; },
};

/* =====================================================================
   10. CHARTS — graphiques canvas (sans librairie)
   ---------------------------------------------------------------------
   Charts.line(canvas, {
     series: [{ name, color, points: [{t, v}] }],
     yFmt: v => texte,        // format de l'axe Y / infobulle
     area: true,              // remplissage dégradé (1 seule série)
     zero: true,              // inclure 0 dans l'axe (utile pour les %)
     endLabels: true,         // étiquette au bout de chaque courbe
     progress: 1,             // 0→1 : pour l'animation « course »
   })  →  { update(opts), play(ms) }
   ===================================================================== */
const Charts = (() => {
  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const niceStep = r => { const e = Math.pow(10, Math.floor(Math.log10(r || 1))), f = r / e; return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * e; };
  const ease = k => k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;

  function setup(canvas) {
    const W = canvas.clientWidth, H = canvas.clientHeight, dpr = window.devicePixelRatio || 1;
    if (!W || !H) return null;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.font = '11px "Segoe UI", system-ui, sans-serif';
    return { ctx, W, H };
  }

  function bind(canvas, draw) {
    if (canvas._bound) return;
    canvas._bound = true;
    canvas.addEventListener('mousemove', e => {
      const r = canvas.getBoundingClientRect();
      canvas._st.hover = { x: e.clientX - r.left, y: e.clientY - r.top }; draw(canvas);
    });
    canvas.addEventListener('mouseleave', () => { canvas._st.hover = null; draw(canvas); });
    new ResizeObserver(() => draw(canvas)).observe(canvas);
  }

  function drawLine(canvas) {
    const st = canvas._st, o = st.opts, s0 = setup(canvas); if (!s0) return;
    const { ctx, W, H } = s0;
    const cText = css('--muted') || '#7c879b', cGrid = css('--chart-grid') || '#1e2636', cPanel = css('--panel2') || '#171d2a', cFg = css('--text') || '#fff';
    const yFmt = o.yFmt || (v => UI.num(v));
    const series = (o.series || []).filter(s => s.points && s.points.length);
    if (!series.length) {
      ctx.fillStyle = cText; ctx.textAlign = 'center'; ctx.font = '13px system-ui';
      ctx.fillText(o.empty || 'Pas encore de données', W / 2, H / 2); return;
    }
    const P = { l: 8, r: o.endLabels ? 150 : 74, t: 14, b: 26 };
    let tmin = Infinity, tmax = -Infinity, vmin = Infinity, vmax = -Infinity;
    series.forEach(s => s.points.forEach(p => {
      tmin = Math.min(tmin, p.t); tmax = Math.max(tmax, p.t); vmin = Math.min(vmin, p.v); vmax = Math.max(vmax, p.v);
    }));
    if (o.zero) { vmin = Math.min(vmin, 0); vmax = Math.max(vmax, 0); }
    if (tmax === tmin) tmax = tmin + DAY;
    if (vmax === vmin) { vmax += Math.abs(vmax) * 0.05 || 1; vmin -= Math.abs(vmin) * 0.05 || 1; }
    const pad = (vmax - vmin) * 0.08; vmax += pad; vmin -= pad;

    const pw = W - P.l - P.r, ph = H - P.t - P.b;
    const X = t => P.l + (t - tmin) / (tmax - tmin) * pw;
    const Y = v => P.t + (vmax - v) / (vmax - vmin) * ph;
    const prog = o.progress ?? 1, tcut = tmin + (tmax - tmin) * prog;

    // Grille horizontale + axe Y
    const step = niceStep((vmax - vmin) / 5);
    ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    for (let v = Math.ceil(vmin / step) * step; v <= vmax; v += step) {
      const y = Math.round(Y(v)) + .5;
      ctx.strokeStyle = cGrid; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(P.l, y); ctx.lineTo(W - P.r, y); ctx.stroke();
      ctx.fillStyle = cText; ctx.fillText(yFmt(v), W - P.r + 8, y);
    }
    // Axe X (dates)
    ctx.textAlign = 'center';
    const span = tmax - tmin;
    for (let i = 0; i <= 5; i++) {
      const t = tmin + span * i / 5, x = X(t);
      ctx.fillStyle = cText;
      ctx.fillText(span < 2 * DAY ? new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : UI.dateShort(t), clamp(x, P.l + 24, W - P.r - 24), H - 10);
    }
    // Ligne zéro
    if (vmin < 0 && vmax > 0) {
      ctx.setLineDash([4, 4]); ctx.strokeStyle = cText; ctx.globalAlpha = .5;
      ctx.beginPath(); ctx.moveTo(P.l, Y(0)); ctx.lineTo(W - P.r, Y(0)); ctx.stroke();
      ctx.setLineDash([]); ctx.globalAlpha = 1;
    }

    // Points visibles (coupés à tcut pour l'animation)
    const vis = series.map(s => {
      const pts = [];
      for (const p of s.points) {
        if (p.t <= tcut) pts.push(p);
        else { const prev = pts[pts.length - 1]; if (prev) pts.push({ t: tcut, v: prev.v + (p.v - prev.v) * (tcut - prev.t) / (p.t - prev.t) }); break; }
      }
      return { ...s, pts };
    });

    // Courbes
    vis.forEach(s => {
      if (!s.pts.length) return;
      ctx.beginPath();
      s.pts.forEach((p, j) => j ? ctx.lineTo(X(p.t), Y(p.v)) : ctx.moveTo(X(p.t), Y(p.v)));
      if (o.area && vis.length === 1) {
        const g = ctx.createLinearGradient(0, P.t, 0, H - P.b);
        g.addColorStop(0, s.color + '55'); g.addColorStop(1, s.color + '00');
        ctx.save(); ctx.lineTo(X(s.pts[s.pts.length - 1].t), H - P.b); ctx.lineTo(X(s.pts[0].t), H - P.b); ctx.closePath();
        ctx.fillStyle = g; ctx.fill(); ctx.restore();
        ctx.beginPath(); s.pts.forEach((p, j) => j ? ctx.lineTo(X(p.t), Y(p.v)) : ctx.moveTo(X(p.t), Y(p.v)));
      }
      ctx.strokeStyle = s.color; ctx.lineWidth = s.width || 2; ctx.lineJoin = 'round'; ctx.stroke();
    });

    // Étiquettes de fin de courbe (anti-chevauchement)
    if (o.endLabels) {
      const ends = vis.filter(s => s.pts.length).map(s => { const p = s.pts[s.pts.length - 1]; return { s, x: X(p.t), y: Y(p.v), v: p.v }; })
        .sort((a, b) => a.y - b.y);
      ends.forEach((e, i) => { e.ly = i ? Math.max(e.y, ends[i - 1].ly + 18) : e.y; });
      const over = ends.length ? ends[ends.length - 1].ly - (H - P.b) : 0;
      if (over > 0) ends.forEach(e => e.ly -= over);
      ends.forEach((e, i) => {
        ctx.save(); ctx.shadowColor = e.s.color; ctx.shadowBlur = 14;
        ctx.fillStyle = e.s.color; ctx.beginPath(); ctx.arc(e.x, e.y, 5, 0, Math.PI * 2); ctx.fill(); ctx.restore();
        ctx.strokeStyle = e.s.color; ctx.globalAlpha = .5; ctx.beginPath(); ctx.moveTo(e.x + 6, e.y); ctx.lineTo(W - P.r + 4, e.ly); ctx.stroke(); ctx.globalAlpha = 1;
        const rank = vis.length > 1 ? `${[...ends].sort((a, b) => b.v - a.v).indexOf(e) + 1}. ` : '';
        ctx.textAlign = 'left'; ctx.fillStyle = e.s.color; ctx.font = '600 12px "Segoe UI", system-ui';
        ctx.fillText(`${rank}${e.s.name}`.slice(0, 16), W - P.r + 8, e.ly - 1);
        ctx.font = '11px "Segoe UI", system-ui'; ctx.fillStyle = cFg;
        ctx.fillText(yFmt(e.v), W - P.r + 8 + Math.min(ctx.measureText(`${rank}${e.s.name}`.slice(0, 16)).width + 30, 100), e.ly - 1);
      });
    }

    // Infobulle au survol
    const h = st.hover;
    if (h && h.x >= P.l && h.x <= W - P.r) {
      const t = tmin + (h.x - P.l) / pw * (tmax - tmin);
      if (t <= tcut) {
        ctx.setLineDash([3, 3]); ctx.strokeStyle = cText;
        ctx.beginPath(); ctx.moveTo(h.x, P.t); ctx.lineTo(h.x, H - P.b); ctx.stroke(); ctx.setLineDash([]);
        const rows = vis.map(s => {
          let p = null; for (const q of s.pts) { if (q.t <= t) p = q; else break; }
          return p && { s, v: p.v };
        }).filter(Boolean).sort((a, b) => b.v - a.v);
        rows.forEach(r => { ctx.fillStyle = r.s.color; ctx.beginPath(); ctx.arc(h.x, Y(r.v), 3.5, 0, Math.PI * 2); ctx.fill(); });
        if (rows.length) {
          ctx.font = '12px "Segoe UI", system-ui';
          const lines = rows.map(r => `${r.s.name} : ${yFmt(r.v)}`);
          const bw = Math.max(...lines.map(l => ctx.measureText(l).width), 90) + 30, bh = 26 + rows.length * 18;
          let bx = h.x + 14; if (bx + bw > W - 4) bx = h.x - bw - 14;
          const by = clamp(h.y - bh / 2, 4, H - bh - 4);
          ctx.fillStyle = cPanel; ctx.strokeStyle = cGrid; ctx.lineWidth = 1;
          ctx.beginPath(); ctx.roundRect ? ctx.roundRect(bx, by, bw, bh, 8) : ctx.rect(bx, by, bw, bh); ctx.fill(); ctx.stroke();
          ctx.textAlign = 'left'; ctx.fillStyle = cText;
          ctx.fillText(UI.datetime(t), bx + 10, by + 14);
          rows.forEach((r, i) => {
            ctx.fillStyle = r.s.color; ctx.fillRect(bx + 10, by + 28 + i * 18, 8, 8);
            ctx.fillStyle = cFg; ctx.fillText(lines[i], bx + 24, by + 32 + i * 18);
          });
        }
      }
    }
  }

  function drawBars(canvas) {
    const o = canvas._st.opts, s0 = setup(canvas); if (!s0) return;
    const { ctx, W, H } = s0;
    const items = o.items || [], fmt = o.fmt || (v => UI.num(v));
    const cText = css('--muted'), cFg = css('--text'), cGrid = css('--chart-grid');
    if (!items.length) { ctx.fillStyle = cText; ctx.textAlign = 'center'; ctx.fillText(o.empty || 'Pas encore de données', W / 2, H / 2); return; }
    const L = 96, R = items.some(i => i.extra) ? 190 : 100, rowH = (H - 8) / items.length;
    const max = Math.max(...items.map(i => Math.abs(i.v)), 1e-9);
    const neg = items.some(i => i.v < 0);
    const zeroX = neg ? L + (W - L - R) / 2 : L;
    const scale = (neg ? (W - L - R) / 2 : W - L - R) / max;
    ctx.textBaseline = 'middle';
    ctx.strokeStyle = cGrid; ctx.beginPath(); ctx.moveTo(zeroX + .5, 0); ctx.lineTo(zeroX + .5, H); ctx.stroke();
    items.forEach((it, i) => {
      const y = 4 + i * rowH, bh = Math.min(18, rowH * .62), cy = y + rowH / 2;
      ctx.fillStyle = cText; ctx.textAlign = 'right'; ctx.fillText(String(it.label).slice(0, 14), L - 10, cy);
      const w = it.v * scale;
      ctx.fillStyle = it.color || (it.v >= 0 ? css('--green') : css('--red'));
      ctx.beginPath(); ctx.roundRect ? ctx.roundRect(Math.min(zeroX, zeroX + w), cy - bh / 2, Math.abs(w) || 1, bh, 4) : ctx.rect(Math.min(zeroX, zeroX + w), cy - bh / 2, Math.abs(w) || 1, bh); ctx.fill();
      // Valeur toujours à droite : au bout de la barre si positive, après l'axe zéro si négative
      ctx.fillStyle = cFg; ctx.textAlign = 'left';
      ctx.fillText(fmt(it.v) + (it.extra ? '  ' + it.extra : ''), (w >= 0 ? zeroX + w : zeroX) + 6, cy);
    });
  }

  return {
    line(canvas, opts) {
      canvas._st = { opts: { ...opts }, hover: canvas._st?.hover || null };
      canvas._draw = drawLine; bind(canvas, c => c._draw(c)); drawLine(canvas);
      return {
        update(p) { Object.assign(canvas._st.opts, p); drawLine(canvas); },
        play(ms = 5000) {
          cancelAnimationFrame(canvas._raf);
          const t0 = performance.now();
          const step = now => {
            const k = Math.min(1, (now - t0) / ms);
            canvas._st.opts.progress = ease(k); drawLine(canvas);
            if (k < 1) canvas._raf = requestAnimationFrame(step);
          };
          canvas._raf = requestAnimationFrame(step);
        },
      };
    },
    bars(canvas, opts) {
      canvas._st = { opts }; canvas._draw = drawBars; bind(canvas, c => c._draw(c)); drawBars(canvas);
    },
  };
})();

/* =====================================================================
   11. TICKER — bandeau défilant (cours + annonces)
   ---------------------------------------------------------------------
   Les cours sont SIMULÉS à partir des prix saisis en admin. Pour des
   cours réels, remplacez tick() par un appel à une API de marché
   (voir README › Bandeau).
   ===================================================================== */
const Ticker = {
  mount(el) {
    if (!el) return;
    clearInterval(el._iv);
    const st = Store.settings();
    const anns = Store.where('announcements', a => a.active);
    const syms = String(st.tickerSymbols || '').split(',').map(x => x.split(':').map(s => s.trim()))
      .filter(([s, p]) => s && Number.isFinite(Utils.parseNum(p)))
      .map(([s, p]) => ({ s, p0: Utils.parseNum(p), p: Utils.parseNum(p) }));
    if (!st.tickerEnabled || (!syms.length && !anns.length)) { el.hidden = true; return; }
    el.hidden = false;
    const items = [];
    syms.forEach((x, i) => {
      items.push(`<span class="tk-item"><b>${UI.esc(x.s)}</b> <span class="tk-p" data-i="${i}">${UI.price(x.p)}</span> <span class="tk-c" data-i="${i}">0,00 %</span></span>`);
      if (anns.length && i % 3 === 2) items.push(`<span class="tk-ann">📣 ${UI.esc(anns[(i / 3 | 0) % anns.length].text)}</span>`);
    });
    if (!syms.length) anns.forEach(a => items.push(`<span class="tk-ann">📣 ${UI.esc(a.text)}</span>`));
    if (syms.length && syms.length < 3) anns.forEach(a => items.push(`<span class="tk-ann">📣 ${UI.esc(a.text)}</span>`));
    const html = items.join('');
    el.innerHTML = `<span class="tk-label">EN DIRECT</span><div class="tk-viewport"><div class="tk-track" style="--dur:${Math.max(25, items.length * 5)}s">${html}<span aria-hidden="true" class="tk-dup">${html}</span></div></div>`;
    el._iv = setInterval(() => syms.forEach((x, i) => {
      x.p *= 1 + (Math.random() - 0.5) * 0.0016;
      const ch = (x.p / x.p0 - 1) * 100;
      $$(`.tk-p[data-i="${i}"]`, el).forEach(n => n.textContent = UI.price(x.p));
      $$(`.tk-c[data-i="${i}"]`, el).forEach(n => { n.textContent = UI.pct(ch); n.className = 'tk-c ' + UI.cls(ch); });
    }), 2000);
  },
};

/* =====================================================================
   12. SEED — données de démonstration
   ---------------------------------------------------------------------
   Crée 1 admin, 5 traders aux profils différents, ~4 mois de trades,
   des formations, des affrontements et des annonces.
   Comptes de démo : admin@tradearena.local, alex@demo.local, sarah@demo.local…
   ===================================================================== */
const Seed = {
  run() {
    const rnd = Utils.rng(42);
    const pick = a => a[Math.floor(rnd() * a.length)];
    const today = startOfDay(Date.now());
    const start = today - 120 * DAY;

    const SYMBOLS = [
      ['EUR/USD', 1.08, 'Forex'], ['GBP/USD', 1.27, 'Forex'], ['USD/JPY', 151, 'Forex'], ['XAU/USD', 2450, 'Matières premières'],
      ['BTC/USD', 65000, 'Crypto'], ['ETH/USD', 3200, 'Crypto'], ['NAS100', 19500, 'Indices'], ['US30', 40000, 'Indices'],
    ];
    const NOTES = [
      'Entrée sur cassure confirmée après la clôture de la bougie H1. Plan respecté.',
      'Entrée un peu précipitée, j\'aurais dû attendre le retest de la zone.',
      'Stop déplacé au point mort après +1R, sortie partielle sur la résistance.',
      'Trade de vengeance après la perte précédente. À ne pas reproduire.',
      'Setup très propre, alignement des unités de temps H4 / H1.',
      'Stop touché, mais le risque était maîtrisé (1 % du capital).',
      'Annonce économique pendant le trade, forte volatilité.',
      'Patience récompensée : entrée sur le pullback au niveau clé.',
    ];
    const LESSONS = ['Attendre la confirmation.', 'Respecter la taille de position.', 'Ne pas déplacer le stop.', 'Bonne patience, à reproduire.', 'Éviter de trader pendant les news.', ''];
    const TAGS = ['plan', 'londres', 'new-york', 'asie', 'news', 'erreur', 'a-revoir', 'top'];

    // Administrateur de démo (mode navigateur uniquement : avec Supabase,
    // l'admin est un vrai compte déclaré dans la table admin_emails)
    if (!Backend.remote) Store.insert('users', Auth.newUser(CONFIG.adminEmails[0], {
      name: 'Administrateur', role: 'admin', status: 'active', public: false, color: '#f0b90b',
      initialCapital: 5000, startDate: start, createdAt: start,
    }));

    const PROFILES = [
      { name: 'Alex Martin', email: 'alex@demo.local', cap: 10000, cur: 'USD', win: .58, rr: 1.7, risk: .008, freq: 1.3, color: '#4c8dff', market: 'Forex', strategy: 'Swing trading', bio: 'Swing trader Forex depuis 5 ans. Gestion du risque stricte : jamais plus de 1 % par trade.' },
      { name: 'Sarah Koné', email: 'sarah@demo.local', cap: 5000, cur: 'EUR', win: .44, rr: 2.7, risk: .028, freq: 1.1, color: '#ff4fa3', market: 'Indices', strategy: 'Day trading', bio: 'Day trader agressive sur le NASDAQ. Je vise les gros mouvements.' },
      { name: 'Moussa Diallo', email: 'moussa@demo.local', cap: 3000000, cur: 'XOF', win: .53, rr: 1.4, risk: .012, freq: 1.2, color: '#16c784', market: 'Matières premières', strategy: 'Price action', bio: 'Trader de l\'or (XAU/USD) basé à Lomé. Price action pure.' },
      { name: 'Julie Renard', email: 'julie@demo.local', cap: 8000, cur: 'USD', win: .41, rr: 1.3, risk: .015, freq: 1.0, color: '#ff7a45', market: 'Crypto', strategy: 'Tendance', bio: 'Crypto & tendances long terme. En apprentissage, je partage tout !' },
      { name: 'Kevin Traoré', email: 'kevin@demo.local', cap: 3000, cur: 'USD', win: .63, rr: .9, risk: .006, freq: 2.6, color: '#b07cff', market: 'Forex', strategy: 'Scalping', bio: 'Scalpeur sur EUR/USD et GBP/USD pendant la session de Londres.' },
    ];

    const users = PROFILES.map(p => Store.insert('users', Auth.newUser(p.email, {
      name: p.name, color: p.color, currency: p.cur, initialCapital: p.cap, startDate: start, createdAt: start,
      bio: p.bio, market: p.market, strategy: p.strategy, status: 'active', role: 'trader', lastLogin: Date.now() - rnd() * 3 * DAY,
    })));

    users.forEach((u, ui) => {
      const p = PROFILES[ui];
      let capital = p.cap;
      for (let d = 0; d < 120; d++) {
        const day = start + d * DAY, wd = new Date(day).getDay();
        if (wd === 0 || wd === 6) continue;
        const n = Math.floor(rnd() * p.freq * 2);
        for (let k = 0; k < n; k++) {
          const [sym, base, market] = pick(SYMBOLS);
          const dir = rnd() < .55 ? 'long' : 'short', sgn = dir === 'long' ? 1 : -1;
          const win = rnd() < p.win;
          const R = win ? p.rr * (.6 + rnd() * .8) : -(.7 + rnd() * .35);
          const entry = base * (.95 + rnd() * .1), stopDist = entry * .004;
          const riskAmt = capital * p.risk, size = riskAmt / stopDist;
          const pnl = riskAmt * R, fees = Math.abs(riskAmt) * .03;
          capital += pnl - fees;
          Store.insert('trades', Trades.normalize({
            userId: u.id, date: day + (8 + rnd() * 10) * 3600e3, market, symbol: sym, direction: dir,
            size: +size.toFixed(2), entry: +entry.toFixed(5), exit: +(entry + sgn * stopDist * R).toFixed(5),
            sl: +(entry - sgn * stopDist).toFixed(5), tp: +(entry + sgn * stopDist * p.rr).toFixed(5),
            pnl: +pnl.toFixed(2), fees: +fees.toFixed(2),
            setup: p.strategy === 'Scalping' ? 'Scalping' : pick(CONFIG.setups.slice(0, 6)),
            timeframe: p.strategy === 'Scalping' ? pick(['M1', 'M5']) : pick(['M15', 'H1', 'H4']),
            emotion: win ? pick(CONFIG.emotions.slice(0, 2)) : pick(CONFIG.emotions),
            discipline: win ? 3 + Math.floor(rnd() * 3) : 1 + Math.floor(rnd() * 4),
            tags: rnd() < .5 ? [pick(TAGS)] : [], notes: pick(NOTES), lessons: pick(LESSONS),
            public: rnd() < .85, source: 'demo',
            likes: users.filter(() => rnd() < .15).map(x => x.id),
          }));
        }
      }
    });

    // Dépôts / retraits de démo
    Store.insert('cashflows', { userId: users[0].id, type: 'deposit', amount: 2000, date: start + 60 * DAY, note: 'Ajout de capital' });
    Store.insert('cashflows', { userId: users[1].id, type: 'withdrawal', amount: 1000, date: start + 90 * DAY, note: 'Retrait des gains' });

    // Quelques commentaires
    const someTrades = Store.where('trades', t => t.public).slice(-40);
    [['Belle exécution, le stop était bien placé 👌', 0], ['Pourquoi pas une sortie partielle ici ?', 4], ['Même analyse que toi sur ce niveau !', 2]]
      .forEach(([text, ui], i) => someTrades[i * 7] && Store.insert('comments', { tradeId: someTrades[i * 7].id, userId: users[ui].id, text, createdAt: Date.now() - (i + 1) * 3600e3 }));

    // Formations
    const courses = [
      { title: 'Les bases de la gestion du risque', category: 'Gestion du risque', level: 'Débutant', duration: 25,
        description: 'Calculer sa taille de position, définir son risque par trade et survivre aux séries de pertes.',
        content: 'La règle n°1 du trading : protéger son capital.\n\n1. Risque par trade : la plupart des traders professionnels risquent entre 0,5 % et 2 % de leur capital par position.\n\n2. Taille de position = (capital × risque %) ÷ distance du stop.\nExemple : 10 000 $ × 1 % = 100 $ de risque. Stop à 50 pips sur EUR/USD (10 $/pip pour 1 lot) → 0,2 lot.\n\n3. Ratio risque/rendement : visez au minimum 1:1,5. Avec un ratio de 1:2, un taux de réussite de 40 % suffit pour être rentable.\n\n4. Drawdown : une perte de 50 % nécessite +100 % pour revenir à l\'équilibre. Limitez vos pertes journalières (ex. 3 %).' },
      { title: 'Construire un journal de trading efficace', category: 'Journal de trading', level: 'Débutant', duration: 15,
        description: 'Que noter, quand et comment analyser son journal pour progresser chaque semaine.',
        content: 'Un journal de trading n\'est utile que s\'il est rempli à CHAQUE trade.\n\nÀ noter systématiquement :\n• le setup et la raison d\'entrée,\n• la capture d\'écran avant / après,\n• l\'émotion ressentie,\n• le respect du plan (note sur 5),\n• la leçon retenue.\n\nChaque week-end : filtrez par setup dans « Mon journal » et identifiez ce qui fonctionne. Supprimez les setups dont le profit factor est inférieur à 1.' },
      { title: 'Psychologie : gérer une série de pertes', category: 'Psychologie', level: 'Intermédiaire', duration: 20,
        description: 'Reconnaître le tilt, éviter le trading de vengeance et garder la discipline.',
        content: 'Les séries de pertes sont statistiquement normales : avec 50 % de réussite, 6 pertes d\'affilée arrivent régulièrement sur 200 trades.\n\nRègles conseillées :\n• Après 3 pertes consécutives, arrêtez pour la journée.\n• Réduisez la taille de moitié après un drawdown de 5 %.\n• Notez votre émotion avant chaque trade : TradeArena vous montrera la corrélation avec vos résultats.' },
      { title: 'Price action : structures de marché', category: 'Analyse technique', level: 'Avancé', duration: 40, membersOnly: true,
        description: 'Tendances, cassures de structure, zones d\'offre et de demande.',
        content: 'Une tendance haussière est une succession de sommets et de creux ascendants.\n\nLa cassure de structure (BOS) confirme la continuation ; le changement de caractère (CHoCH) signale un possible retournement.\n\nExercice : sur 20 graphiques H4, marquez les structures puis comparez avec vos trades du journal.' },
    ];
    courses.forEach((c, i) => Store.insert('courses', { videoUrl: '', published: true, membersOnly: false, order: i, ...c, createdAt: start + i * DAY }));

    // Affrontements
    const ids = users.map(u => u.id);
    Store.insert('battles', { title: 'Duel du mois : Alex vs Sarah', description: 'Prudence contre agressivité : qui l\'emporte ?', participants: [ids[0], ids[1]], start: today - 30 * DAY, end: today + 3 * DAY, metric: 'score', public: true, approved: true, createdBy: ids[0] });
    Store.insert('battles', { title: 'Battle Royale — Saison 1', description: 'Les 5 traders de la communauté s\'affrontent sur 3 mois.', participants: ids, start: today - 95 * DAY, end: today - 5 * DAY, metric: 'ret', public: true, approved: true, createdBy: null });
    Store.insert('battles', { title: 'Défi du mois prochain', description: 'Kevin, Julie et Moussa sur le mois à venir.', participants: [ids[4], ids[3], ids[2]], start: today + 5 * DAY, end: today + 35 * DAY, metric: 'score', public: true, approved: true, createdBy: ids[4] });

    // Annonces du bandeau
    ['Bienvenue sur TradeArena : publiez votre journal et défiez les autres traders !',
     'Nouvelle formation disponible : Psychologie, gérer une série de pertes',
     'Battle Royale Saison 1 terminée : découvrez le podium dans l\'Arène']
      .forEach(text => Store.insert('announcements', { text, active: true }));
  },
};

/* =====================================================================
   DÉMARRAGE DU NOYAU
   ---------------------------------------------------------------------
   `Ready` est une promesse résolue quand les données sont chargées
   (Supabase ou navigateur). js.js et trader.js attendent Ready.
   En cas d'échec, UI.fatal() affiche l'erreur dans la page.
   ===================================================================== */
UI.fatal = (el, err) => {
  console.error(err);
  if (el) el.innerHTML = `<div class="empty-state"><div class="big">⚠️</div><h2>Impossible de charger les données</h2>
    <p>${UI.esc(err.message || err)}</p><p class="small">Base de données : ${UI.esc(Backend.label())}</p>
    <button class="btn btn-primary" onclick="location.reload()">Réessayer</button></div>`;
};
const Ready = Store.init().then(() => UI.applyTheme());
