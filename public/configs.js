/* =====================================================================
   configs.js — NOYAU PARTAGÉ de TradeArena
   ---------------------------------------------------------------------
   Chargé en PREMIER par index.html (site public) et trader.html
   (espace trader + administration). Il contient :

     1. CONFIG ........ réglages techniques de l'application
     2. Utilitaires ... $, uid, dates, nombres, CSV, téléchargement
     3. Store ......... base de données : NEON PostgreSQL via l'API
                        Cloudflare (/api) ou navigateur (mode démo)
     4. Images ........ captures d'écran : Cloudflare R2 ou IndexedDB
     5. Auth .......... connexion SANS mot de passe (code à usage unique)
     6. Stats ......... calcul du capital, performance, drawdown, score
     7. Social ........ likes et commentaires sur les trades
     8. Ingest ........ réception automatique de données (webhook / API)
     9. UI ............ toasts, modales, avatars, fiche détaillée d'un trade
    10. Charts ........ graphiques canvas (courbes, course animée, barres)
    11. Ticker ........ bandeau défilant (COURS RÉELS + annonces)
    12. Seed .......... données de démonstration

   🔌 BASE DE DONNÉES (détection automatique, CONFIG.backend = 'auto')
   • Site hébergé sur Cloudflare Pages avec l'API (dossier functions/) →
     mode SERVEUR : données dans Neon PostgreSQL, partagées entre tous
     les visiteurs, connexion par code e-mail, captures dans R2.
   • Fichier ouvert en local (file://) ou API absente → mode DÉMO :
     tout reste dans ce navigateur.
   Installation : voir GUIDE-CLOUDFLARE-NEON.md.
   ⚠️ Aucun secret dans ce fichier : il est public. Les clés (Neon,
      e-mail, Twelve Data) sont des variables Cloudflare côté serveur.

   Le démarrage est asynchrone : les pages attendent la promesse `Ready`
   (déclarée à la fin de ce fichier) avant d'afficher quoi que ce soit.
   ===================================================================== */
'use strict';

/* =====================================================================
   1. CONFIGURATION
   ===================================================================== */
const CONFIG = {
  appName: 'TradeArena',
  version: '2.0.0',

  /* ---------------------------------------------------------------
     BACKEND
       'auto'  : utilise l'API /api si elle répond (Cloudflare Pages),
                 sinon le mode démo navigateur  ← recommandé
       'api'   : API obligatoire (erreur affichée si elle ne répond pas)
       'local' : toujours le mode démo navigateur
     --------------------------------------------------------------- */
  backend: 'auto',
  apiBase: '/api',
  pollSeconds: 30,              // vérification des nouveautés (0 = désactivé)
  quotesRefreshSeconds: 60,     // rafraîchissement des cours du bandeau

  // Clés de stockage navigateur
  storageKey: 'tradearena-db-v1',
  sessionKey: 'tradearena-session',
  imageDbName: 'tradearena-images',

  // MODE DÉMO uniquement : adresse du compte administrateur d'essai.
  // En ligne, les administrateurs sont définis par la variable
  // ADMIN_EMAILS côté serveur (wrangler.toml / tableau de bord Cloudflare).
  adminEmails: ['admin@tradearena.local'],

  // Connexion sans mot de passe
  otpLength: 6,
  otpTTL: 10 * 60 * 1000,      // le code expire après 10 minutes
  otpMaxTries: 5,
  sessionDays: 30,             // durée de session si « se souvenir de moi »

  // Google Sign-In (OAuth 2.0 — Google Cloud Console, gratuit)
  // Remplacez par votre Client ID : https://console.cloud.google.com → APIs & Services → Identifiants
  googleClientId: '67641581687-cg2ecfuchvhugckt4i309bsg1sghgfc9.apps.googleusercontent.com',

  // Captures d'écran (compressées avant stockage)
  maxImageSize: 1600,          // px (côté le plus long)
  imageQuality: 0.82,
  maxImagesPerTrade: 6,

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
    // Symboles du bandeau (cours RÉELS). Cryptos et Forex : gratuits sans clé.
    // Or / indices / actions : clé Twelve Data côté serveur (voir le guide).
    tickerSymbols: 'BTC/USD, ETH/USD, SOL/USD, BNB/USD, XRP/USD, EUR/USD, GBP/USD, USD/JPY, EUR/XOF, XAU/USD',
  },
};

/* =====================================================================
   2. UTILITAIRES
   ===================================================================== */
const DAY = 864e5;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
/** UUID v4 : identifiant des profils (colonne users.id de la base Neon) */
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

   • Mode SERVEUR (Cloudflare Pages + Neon) :
       - au démarrage, GET /api/bootstrap renvoie toutes les données
         que l'utilisateur a le droit de voir ;
       - les écritures sont appliquées tout de suite au cache (interface
         instantanée) puis envoyées à l'API, dans l'ordre ;
       - toutes les 30 s (onglet visible), GET /api/version indique si
         quelqu'un d'autre a modifié quelque chose → rechargement.
   • Mode DÉMO : le cache est sauvegardé dans localStorage.

   Dans les deux cas, chaque changement déclenche l'événement
   "store:change" → les pages se mettent à jour sans rechargement.

   Collections (= tables Neon, voir db/schema.sql) :
     users ........ profils (traders + administrateurs)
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
  mode: 'local',                              // 'api' ou 'local' (fixé par Store.init)
  get remote() { return this.mode === 'api'; },

  /** Appel de l'API : Backend.api('data/trades', { method: 'POST', body: {...} }) */
  async api(path, { method = 'GET', body, raw, headers = {} } = {}) {
    const opt = { method, credentials: 'same-origin', headers: { ...headers } };
    if (raw !== undefined) opt.body = raw;
    else if (body !== undefined) { opt.body = JSON.stringify(body); opt.headers['Content-Type'] = 'application/json'; }
    let res;
    try { res = await fetch(CONFIG.apiBase + '/' + String(path).replace(/^\//, ''), opt); }
    catch { throw Object.assign(new Error('Connexion au serveur impossible : vérifiez votre connexion Internet.'), { status: 0 }); }
    const isJson = (res.headers.get('content-type') || '').includes('json');
    const data = isJson ? await res.json().catch(() => null) : null;
    if (!res.ok || !isJson) {
      const err = new Error(data?.error || `Erreur serveur (${res.status})`);
      err.status = res.ok ? 404 : res.status; err.notApi = !isJson;
      throw err;
    }
    return data;
  },

  /** Adresse du webhook d'import automatique */
  get ingestUrl() {
    const origin = /^https?:/.test(location.protocol) ? location.origin : 'https://votre-site.pages.dev';
    return origin + CONFIG.apiBase + '/ingest';
  },
  label() { return this.remote ? 'Neon PostgreSQL (via Cloudflare)' : 'Navigateur (mode démo)'; },
};

const Store = (() => {
  const COLS = ['users', 'trades', 'cashflows', 'courses', 'battles', 'announcements', 'comments', 'logs', 'otps'];
  const REMOTE = new Set(['users', 'trades', 'cashflows', 'courses', 'battles', 'announcements', 'comments', 'logs']);
  const KEY = CONFIG.storageKey;
  let db = null, batching = false, pending = null, version = 0;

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

  /* ---------- Écritures vers l'API (file d'attente ordonnée) ---------- */
  let queue = Promise.resolve(), busy = 0, failed = false;
  const run = (label, fn) => {
    busy++;
    queue = queue.then(fn)
      .then(r => { if (r && r.v && r.v === version + 1) version = r.v; })   // notre propre écriture : pas besoin de recharger
      .catch(err => {
        console.error(label, err);
        failed = true;
        UI.toast(`${label} : ${err.message || err}`, 'err', 7000);
      })
      .finally(() => {
        if (--busy === 0 && failed) { failed = false; reload().then(emit).catch(() => {}); }   // resynchronise le cache
      });
    return queue;
  };
  const chunk = (arr, n) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));
  const clean = o => { const x = { ...o }; delete x.stub; return x; };

  async function pushRows(c, objs, upsert = false) {
    let r = null;
    for (const part of chunk(objs.map(clean), 500)) r = await Backend.api('data/' + c, { method: 'POST', body: { rows: part, upsert } });
    return r;
  }
  function remoteInsert(c, objs) {
    if (!Backend.remote || !REMOTE.has(c)) return;
    if (batching) { (pending[c] ||= []).push(...objs); return; }
    run('Enregistrement', () => pushRows(c, objs));
  }
  function remoteUpdate(c, id, patch) {
    if (!Backend.remote || !REMOTE.has(c)) return;
    run('Modification', () => Backend.api(`data/${c}/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch }));
  }
  function remoteDelete(c, ids) {
    if (!Backend.remote || !REMOTE.has(c) || !ids.length) return;
    run('Suppression', async () => {
      let r = null;
      for (const part of chunk(ids, 1000)) r = await Backend.api('data/' + c, { method: 'DELETE', body: { ids: part } });
      return r;
    });
  }

  /* ---------- Chargement complet depuis l'API ---------- */
  async function reload() {
    const b = await Backend.api('bootstrap');
    const d = empty();
    ['users', 'trades', 'cashflows', 'courses', 'battles', 'announcements', 'comments', 'logs'].forEach(c => d[c] = b[c] || []);
    d.trades.forEach(t => { t.tags ||= []; t.images ||= []; t.likes ||= []; });
    d.users.forEach(u => { u.completedCourses ||= []; u.email ||= ''; });
    d.settings = { ...CONFIG.defaultSettings, ...(b.settings || {}) };
    db = d;
    Auth._uid = b.me || null;
    version = b.v || 0;
  }

  /* ---------- « Temps réel » : vérification périodique de la version ---------- */
  let checking = false;
  async function check() {
    if (checking || busy || document.hidden || !Backend.remote) return;
    checking = true;
    try {
      const { v } = await Backend.api('version');
      if (v !== version) { await reload(); emit(); }
    } catch (e) { console.warn('Vérification des nouveautés impossible', e.message); }
    finally { checking = false; }
  }
  function startPolling() {
    if (!CONFIG.pollSeconds) return;
    setInterval(check, CONFIG.pollSeconds * 1000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
  }

  const api = {
    async init() {
      const wantApi = CONFIG.backend === 'api' || (CONFIG.backend === 'auto' && /^https?:$/.test(location.protocol));
      if (wantApi) {
        try {
          Backend.mode = 'api';
          await reload();
          startPolling();
          return;
        } catch (e) {
          // API absente (site statique, fichier local…) → mode démo
          const absent = e.notApi || e.status === 404 || e.status === 405 || e.status === 0;
          if (CONFIG.backend === 'api' || !absent) { Backend.mode = 'api'; throw e; }
          console.info('API indisponible : passage en mode démo navigateur.', e.message);
          Backend.mode = 'local';
        }
      }
      db = loadLocal();
      if (!db) { db = empty(); api.batch(() => Seed.run()); }
    },
    reload: async () => { if (Backend.remote) { await reload(); emit(); } },
    flush: () => queue,                         // attendre la fin des envois vers l'API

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
    /** Retire du cache SANS appeler l'API (le serveur a déjà supprimé) */
    forget(c, fn) { db[c] = db[c].filter(x => !fn(x)); persist(); },
    /** Regroupe plusieurs écritures (une seule sauvegarde / insertions groupées) */
    batch(fn) {
      batching = true; pending = {};
      try { fn(); }
      finally {
        batching = false;
        const p = pending; pending = null;
        ['users', 'courses', 'trades', 'cashflows', 'battles', 'announcements', 'comments', 'logs']
          .forEach(c => p[c]?.length && run('Enregistrement groupé', () => pushRows(c, p[c])));
        persist();
      }
    },

    settings: () => db.settings,
    setSettings(patch) {
      Object.assign(db.settings, patch);
      if (Backend.remote) run('Réglages', () => Backend.api('settings', { method: 'PUT', body: { data: db.settings } }));
      persist();
    },

    log(action, detail = '') {
      const u = Auth.current();
      const entry = { id: uid(), createdAt: Date.now(), userId: u?.id || null, action, detail: String(detail || '') };
      db.logs.unshift(entry);
      if (db.logs.length > 500) db.logs.length = 500;
      if (u) remoteInsert('logs', [entry]);
      persist();
    },

    exportAll: () => JSON.stringify({ ...db, otps: [], trades: db.trades.filter(t => !t.stub) }, null, 2),
    async importAll(json) {
      const d = JSON.parse(json);
      if (!d || d.v !== 1 || !Array.isArray(d.users)) throw new Error('Fichier de sauvegarde invalide');
      if (!Backend.remote) { localStorage.setItem(KEY, JSON.stringify(d)); db = loadLocal(); emit(); return; }
      await queue;
      for (const c of ['users', 'courses', 'trades', 'cashflows', 'battles', 'announcements', 'comments']) {
        const objs = (d[c] || []).filter(o => !o.stub);
        if (objs.length) await pushRows(c, objs, true);
      }
      if (d.settings) await Backend.api('settings', { method: 'PUT', body: { data: d.settings } });
      await api.reload();
    },
    /** Vide la plateforme (les administrateurs sont conservés) */
    async clearAll() {
      if (!Backend.remote) { const admins = db.users.filter(u => u.role === 'admin'); db = empty(); db.users = admins; persist(); return; }
      await queue;
      await Backend.api('admin/clear', { method: 'POST' });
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
   • mode serveur : envoyées à POST /api/images → stockées dans
     Cloudflare R2 (identifiant = "idUtilisateur/xxxx.jpg") ;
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
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);   // fond blanc (PNG transparents)
      ctx.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      c.toBlob(b => b ? res(b) : rej(new Error('Compression impossible')), 'image/jpeg', CONFIG.imageQuality);
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('Image illisible')); };
    img.src = url;
  });
  const remoteUrl = id => CONFIG.apiBase + '/images/' + String(id).split('/').map(encodeURIComponent).join('/');

  const api = {
    async save(file) {
      if (!file || !file.type.startsWith('image/')) throw new Error('Seules les images sont acceptées');
      const blob = await compress(file);
      if (Backend.remote) {
        const r = await Backend.api('images', { method: 'POST', raw: blob, headers: { 'Content-Type': 'image/jpeg' } });
        return r.id;
      }
      const id = 'img_' + uid();
      await tx('readwrite', st => st.put(blob, id));
      return id;
    },
    async url(id) {
      if (cache.has(id)) return cache.get(id);
      let u = null;
      if (isRemoteId(id)) u = remoteUrl(id);
      else { const blob = await tx('readonly', st => st.get(id)); if (blob) u = URL.createObjectURL(blob); }
      if (u) cache.set(id, u);
      return u;
    },
    async remove(id) {
      try {
        if (isRemoteId(id)) { if (Backend.remote) await Backend.api('images/' + String(id).split('/').map(encodeURIComponent).join('/'), { method: 'DELETE' }); }
        else await tx('readwrite', st => st.delete(id));
        cache.delete(id);
      } catch {}
    },
    /** Vide les images locales (en ligne, les captures R2 sont supprimées avec les comptes) */
    async clear() { try { await tx('readwrite', st => st.clear()); } catch {} cache.clear(); },
    hydrate(root = document) {
      $$('img[data-img]:not([src])', root).forEach(async el => {
        el.loading = 'lazy'; el.decoding = 'async';
        el.onerror = () => el.classList.add('img-missing');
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
   • Mode serveur : le code est envoyé par e-mail (Resend ou Brevo) par
     l'API ; la session est un cookie sécurisé HttpOnly. Le rôle admin
     et le statut sont décidés CÔTÉ SERVEUR (variable ADMIN_EMAILS).
   • Mode démo : le code est généré ici et affiché à l'écran.
   Toutes les fonctions sont asynchrones (await Auth.requestCode(...)).
   ===================================================================== */
const Auth = {
  _uid: null,                       // identifiant de l'utilisateur connecté (mode serveur)
  normalize: e => String(e || '').trim().toLowerCase(),
  validEmail: e => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e),
  isAdminEmail: e => CONFIG.adminEmails.map(Auth.normalize).includes(Auth.normalize(e)),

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

  /**
   * Étape 1 : demande d'un code.
   * Retourne le code en mode démo (ou si le serveur est en OTP_DEV_MODE),
   * null quand le code est envoyé par e-mail.
   */
  async requestCode(email) {
    email = Auth.normalize(email);
    if (!Auth.validEmail(email)) throw new Error('Adresse e-mail invalide');

    if (Backend.remote) {
      const r = await Backend.api('auth/request', { method: 'POST', body: { email } });
      return r.devCode || null;
    }

    const st = Store.settings();
    const user = Store.all('users').find(u => u.email === email);
    const admin = Auth.isAdminEmail(email) || user?.role === 'admin';
    if (st.maintenance && !admin) throw new Error(st.maintenanceMessage);
    if (user?.status === 'banned') throw new Error('Ce compte a été suspendu. Contactez un administrateur.');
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

    if (Backend.remote) {
      const r = await Backend.api('auth/verify', { method: 'POST', body: { email, code } });
      await Store.reload();                     // données privées désormais visibles
      return { user: Store.get('users', r.user.id) || r.user, isNew: !!r.isNew };
    }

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

  newUser(email, extra = {}) {
    const st = Store.settings();
    const admin = !Backend.remote && Auth.isAdminEmail(email);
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
    if (Backend.remote) {
      try { await Backend.api('auth/logout', { method: 'POST' }); } catch {}
      Auth._uid = null;
      try { await Store.reload(); } catch {}      // retire du cache les données privées
      return;
    }
    localStorage.removeItem(CONFIG.sessionKey);
    sessionStorage.removeItem(CONFIG.sessionKey);
  },

  /** Suppression définitive du compte connecté (et de toutes ses données) */
  async deleteAccount() {
    if (Backend.remote) {
      await Store.flush();
      await Backend.api('me', { method: 'DELETE' });
      Auth._uid = null;
      return;
    }
    const me = Auth.current(); if (!me) return;
    purgeLocalUser(me.id);
    await Auth.logout();
  },
};

/** Mode démo : supprime un utilisateur et tout ce qui lui appartient (même règles que la base) */
function purgeLocalUser(id) {
  const trades = Store.where('trades', t => t.userId === id);
  const tradeIds = new Set(trades.map(t => t.id));
  trades.forEach(t => (t.images || []).forEach(Images.remove));
  Store.batch(() => {
    Store.removeWhere('comments', c => c.userId === id || tradeIds.has(c.tradeId));
    Store.removeWhere('trades', t => t.userId === id);
    Store.removeWhere('cashflows', c => c.userId === id);
    Store.all('battles').forEach(b => { if (b.participants.includes(id)) Store.update('battles', b.id, { participants: b.participants.filter(p => p !== id) }); });
    Store.removeWhere('battles', b => b.participants.length < 2);
    Store.remove('users', id);
  });
}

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
      // Un trader ne peut pas modifier le trade d'un autre : l'API dédiée
      // ajoute / retire le « j'aime » côté serveur ; le cache est mis à jour tout de suite.
      Store.update('trades', tradeId, { likes: [...likes] }, { remote: false });
      Backend.api(`trades/${encodeURIComponent(tradeId)}/like`, { method: 'POST' })
        .then(r => Array.isArray(r.likes) && Store.update('trades', tradeId, { likes: r.likes }, { remote: false }))
        .catch(err => UI.toast('J\'aime : ' + err.message, 'err'));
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
    // Souris ET doigt (pointer events) : survol sur PC, toucher / glisser sur mobile
    const move = e => {
      const r = canvas.getBoundingClientRect();
      canvas._st.hover = { x: e.clientX - r.left, y: e.clientY - r.top }; draw(canvas);
    };
    const leave = () => { canvas._st.hover = null; draw(canvas); };
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerdown', move);
    canvas.addEventListener('pointerleave', leave);
    canvas.addEventListener('pointercancel', leave);
    canvas.addEventListener('pointerup', e => { if (e.pointerType !== 'mouse') setTimeout(leave, 1800); });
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
    const small = W < 520;                       // mobile : marges réduites
    const P = { l: 8, r: o.endLabels ? (small ? 104 : 150) : (small ? 58 : 74), t: 14, b: 26 };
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
    const nx = small ? 3 : 5;
    for (let i = 0; i <= nx; i++) {
      const t = tmin + span * i / nx, x = X(t);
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
      ends.forEach((e, i) => { e.ly = i ? Math.max(e.y, ends[i - 1].ly + (small ? 26 : 18)) : e.y; });
      const over = ends.length ? ends[ends.length - 1].ly - (H - P.b) : 0;
      if (over > 0) ends.forEach(e => e.ly -= over);
      ends.forEach((e, i) => {
        ctx.save(); ctx.shadowColor = e.s.color; ctx.shadowBlur = 14;
        ctx.fillStyle = e.s.color; ctx.beginPath(); ctx.arc(e.x, e.y, 5, 0, Math.PI * 2); ctx.fill(); ctx.restore();
        ctx.strokeStyle = e.s.color; ctx.globalAlpha = .5; ctx.beginPath(); ctx.moveTo(e.x + 6, e.y); ctx.lineTo(W - P.r + 4, e.ly); ctx.stroke(); ctx.globalAlpha = 1;
        const rank = vis.length > 1 ? `${[...ends].sort((a, b) => b.v - a.v).indexOf(e) + 1}. ` : '';
        ctx.textAlign = 'left'; ctx.fillStyle = e.s.color; ctx.font = '600 12px "Segoe UI", system-ui';
        if (small) {   // mobile : nom puis valeur sur deux lignes
          const first = `${rank}${e.s.name.split(' ')[0]}`.slice(0, 12);
          ctx.font = '600 11px "Segoe UI", system-ui'; ctx.fillText(first, W - P.r + 8, e.ly - 6);
          ctx.font = '10px "Segoe UI", system-ui'; ctx.fillStyle = cFg; ctx.fillText(yFmt(e.v), W - P.r + 8, e.ly + 6);
          return;
        }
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
    const small = W < 520;
    const L = small ? 74 : 96, R = items.some(i => i.extra) ? (small ? 130 : 190) : (small ? 76 : 100), rowH = (H - 8) / items.length;
    const max = Math.max(...items.map(i => Math.abs(i.v)), 1e-9);
    const neg = items.some(i => i.v < 0);
    const zeroX = neg ? L + (W - L - R) / 2 : L;
    const scale = (neg ? (W - L - R) / 2 : W - L - R) / max;
    ctx.textBaseline = 'middle';
    ctx.strokeStyle = cGrid; ctx.beginPath(); ctx.moveTo(zeroX + .5, 0); ctx.lineTo(zeroX + .5, H); ctx.stroke();
    items.forEach((it, i) => {
      const y = 4 + i * rowH, bh = Math.min(18, rowH * .62), cy = y + rowH / 2;
      ctx.fillStyle = cText; ctx.textAlign = 'right'; ctx.fillText(String(it.label).slice(0, small ? 10 : 14), L - 10, cy);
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
   11. TICKER — bandeau défilant : COURS RÉELS + annonces
   ---------------------------------------------------------------------
   Les symboles sont réglés dans Admin › Bandeau (ex. "BTC/USD, EUR/USD").
   • En ligne : GET /api/quotes (le serveur interroge CoinGecko/Binance,
     la BCE via Frankfurter et Twelve Data, avec mise en cache).
   • Mode démo : le navigateur interroge directement CoinGecko et
     Frankfurter (cryptos + Forex uniquement).
   Les cours sont rafraîchis toutes les 60 s (CONFIG.quotesRefreshSeconds).
   Aucun prix n'est inventé : un symbole sans cours affiche « — ».
   ===================================================================== */
const Quotes = (() => {
  const CG = { BTC: 'bitcoin', ETH: 'ethereum', SOL: 'solana', BNB: 'binancecoin', XRP: 'ripple', ADA: 'cardano', DOGE: 'dogecoin',
    AVAX: 'avalanche-2', DOT: 'polkadot', LTC: 'litecoin', TRX: 'tron', LINK: 'chainlink', TON: 'the-open-network', SHIB: 'shiba-inu', PAXG: 'pax-gold' };
  const XOF_PER_EUR = 655.957;
  let data = {}, at = 0, inflight = null, lastKey = '';

  const split = s => { const [base, quote = ''] = s.split('/'); return { base, quote }; };

  /** Mode démo : appels directs depuis le navigateur */
  async function direct(syms) {
    const out = {};
    const crypto = syms.filter(s => CG[split(s).base] || (split(s).base === 'XAU'));
    const fx = syms.filter(s => !crypto.includes(s) && /^[A-Z]{3}\/[A-Z]{3}$/.test(s));
    const jobs = [];
    if (crypto.length) {
      const ids = [...new Set(crypto.map(s => split(s).base === 'XAU' ? 'pax-gold' : CG[split(s).base]))];
      jobs.push(fetch(`https://api.coingecko.com/api/v3/simple/price?ids=${ids.join(',')}&vs_currencies=usd,eur&include_24hr_change=true`)
        .then(r => r.json()).then(d => crypto.forEach(s => {
          const { base, quote } = split(s), x = d[base === 'XAU' ? 'pax-gold' : CG[base]]; if (!x) return;
          const c = quote === 'EUR' ? 'eur' : 'usd';
          out[s] = { price: x[c], change: x[c + '_24h_change'], src: base === 'XAU' ? 'PAXG (≈ or)' : 'CoinGecko' };
        })));
    }
    if (fx.length) {
      const from = new Date(Date.now() - 10 * DAY).toISOString().slice(0, 10);
      jobs.push(fetch(`https://api.frankfurter.dev/v1/${from}..?base=EUR`).then(r => r.json()).then(d => {
        const dates = Object.keys(d.rates || {}).sort(); if (!dates.length) return;
        const last = d.rates[dates[dates.length - 1]], prev = d.rates[dates[dates.length - 2]] || last;
        const k = (r, c) => c === 'EUR' ? 1 : c === 'XOF' ? XOF_PER_EUR : r[c];
        fx.forEach(s => {
          const { base, quote } = split(s);
          const a = k(last, base), b = k(last, quote), pa = k(prev, base), pb = k(prev, quote);
          if (a && b) out[s] = { price: b / a, change: ((b / a) / (pb / pa) - 1) * 100, src: 'BCE ' + dates[dates.length - 1] };
        });
      }));
    }
    await Promise.allSettled(jobs);
    return out;
  }

  async function load(syms) {
    const key = syms.join(',');
    const fresh = Date.now() - at < CONFIG.quotesRefreshSeconds * 1000 * 0.9;
    if (key === lastKey && fresh) return data;
    if (inflight && key === lastKey) return inflight;
    lastKey = key;
    inflight = (async () => {
      try {
        const r = Backend.remote ? (await Backend.api('quotes?symbols=' + encodeURIComponent(key))).quotes : await direct(syms);
        data = { ...data, ...r }; at = Date.now();
      } catch (e) { console.warn('Cours indisponibles', e.message); }
      inflight = null;
      return data;
    })();
    return inflight;
  }
  return { load, get: s => data[s] };
})();

const Ticker = {
  /** "BTC/USD, eurusd, XAU/USD:2645" → ['BTC/USD', 'EURUSD', 'XAU/USD'] (les anciens « :prix » sont ignorés) */
  symbols(str = Store.settings().tickerSymbols) {
    return [...new Set(String(str || '').split(',').map(x => x.split(':')[0].trim().toUpperCase()).filter(Boolean)
      .map(s => /^[A-Z]{6}$/.test(s) ? s.slice(0, 3) + '/' + s.slice(3) : s))];
  },
  fmt(v) {
    if (v == null || !Number.isFinite(+v)) return '—';
    const a = Math.abs(v);
    return UI.num(v, a >= 1000 ? 2 : a >= 10 ? 2 : a >= 1 ? 4 : a >= 0.01 ? 5 : 8);
  },
  paint(el) {
    $$('.tk-item[data-s]', el).forEach(n => {
      const q = Quotes.get(n.dataset.s);
      const p = $('.tk-p', n), c = $('.tk-c', n);
      const prev = p.dataset.v ? +p.dataset.v : null;
      if (!q || q.price == null) { p.textContent = '—'; c.textContent = ''; n.title = 'Cours indisponible'; return; }
      p.textContent = Ticker.fmt(q.price);
      if (prev != null && prev !== q.price) { n.classList.remove('flash-up', 'flash-down'); void n.offsetWidth; n.classList.add(q.price > prev ? 'flash-up' : 'flash-down'); }
      p.dataset.v = q.price;
      c.textContent = q.change == null ? '' : UI.pct(q.change);
      c.className = 'tk-c ' + UI.cls(q.change);
      n.title = `Source : ${q.src || '—'}`;
    });
  },
  mount(el) {
    if (!el) return;
    const st = Store.settings();
    const anns = Store.where('announcements', a => a.active);
    const syms = Ticker.symbols(st.tickerSymbols);
    if (!st.tickerEnabled || (!syms.length && !anns.length)) { clearInterval(el._iv); el.hidden = true; el._sig = ''; return; }
    el.hidden = false;
    // Contenu identique (rechargement des données) : on garde l'animation en cours
    const sig = JSON.stringify([syms, anns.map(a => a.text)]);
    if (el._sig === sig && $('.tk-track', el)) { Ticker.paint(el); return; }
    clearInterval(el._iv);
    el._sig = sig;
    const items = [];
    syms.forEach((s, i) => {
      items.push(`<span class="tk-item" data-s="${UI.esc(s)}"><b>${UI.esc(s)}</b> <span class="tk-p">…</span> <span class="tk-c"></span></span>`);
      if (anns.length && i % 3 === 2) items.push(`<span class="tk-ann">📣 ${UI.esc(anns[(i / 3 | 0) % anns.length].text)}</span>`);
    });
    if (!syms.length || syms.length < 3) anns.forEach(a => items.push(`<span class="tk-ann">📣 ${UI.esc(a.text)}</span>`));
    const html = items.join('');
    el.innerHTML = `<span class="tk-label">MARCHÉS</span><div class="tk-viewport"><div class="tk-track" style="--dur:${Math.max(30, items.length * 6)}s">${html}<span aria-hidden="true" class="tk-dup">${html}</span></div></div>`;
    if (!syms.length) return;
    const refresh = () => Quotes.load(syms).then(() => el.isConnected && Ticker.paint(el));
    Ticker.paint(el);
    refresh();
    el._iv = setInterval(() => { if (!el.isConnected) return clearInterval(el._iv); if (!document.hidden) refresh(); }, CONFIG.quotesRefreshSeconds * 1000);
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

    // Administrateur de démo (mode navigateur uniquement : en ligne,
    // l'admin est un vrai compte dont l'e-mail figure dans ADMIN_EMAILS)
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
   (API Neon ou navigateur). js.js et trader.js attendent Ready.
   En cas d'échec, UI.fatal() affiche l'erreur dans la page.
   ===================================================================== */
UI.fatal = (el, err) => {
  console.error(err);
  if (el) el.innerHTML = `<div class="empty-state"><div class="big">⚠️</div><h2>Impossible de charger les données</h2>
    <p>${UI.esc(err.message || err)}</p><p class="small">Base de données : ${UI.esc(Backend.label())}</p>
    <button class="btn btn-primary" onclick="location.reload()">Réessayer</button></div>`;
};
const Ready = Store.init().then(() => UI.applyTheme());
