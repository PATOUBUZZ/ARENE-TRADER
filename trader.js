/* =====================================================================
   trader.js — ESPACE TRADER de TradeArena (trader.html)
   ---------------------------------------------------------------------
   Contient :
     • App : petit routeur (#/dashboard, #/nouveau, #/trade/ID…), menu
       latéral, rafraîchissement dynamique. admin.js y ajoute ses pages
       via App.register({...}).
     • Les vues du trader :
         #/dashboard   Tableau de bord (KPI, courbe, calendrier, analyses)
         #/nouveau     Nouveau trade (+ captures d'écran)
         #/trade/ID    Modifier un trade
         #/journal     Mon journal (filtres, export CSV)
         #/capital     Suivi du capital (dépôts, retraits, solde)
         #/import      Import CSV, export, automatisation (API/webhook)
         #/defis       Mes affrontements (création, suivi)
         #/reglages    Profil, capital, confidentialité, apparence, compte
   Dépend de : configs.js
   ===================================================================== */
'use strict';

/* =====================================================================
   ROUTEUR / COQUILLE DE L'APPLICATION
   ===================================================================== */
const App = (() => {
  const routes = [];
  let view = $('#view');
  let me = null, cleanup = null, current = null;

  /**
   * Déclare une page.
   * { path:'/trade/:id', title, render(view, ctx), nav:'Libellé du menu',
   *   icon, group, admin:false, live:true, badge:()=>n, href }
   * live:false → la page n'est pas re-rendue automatiquement (formulaires).
   */
  function register(r) {
    const keys = [];
    const re = new RegExp('^' + r.path.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([\\w-]+)'; }) + '$');
    routes.push({ group: 'Mon trading', live: true, ...r, re, keys });
  }

  const parse = () => {
    const [path, qs = ''] = (location.hash.replace(/^#/, '') || '/dashboard').split('?');
    return { path, query: new URLSearchParams(qs) };
  };

  function route(entering = true) {
    me = Auth.current();
    if (!me) { location.replace('index.html#/connexion'); return; }
    UI.applyTheme(me);
    const { path, query } = parse();
    let r = null; const params = {};
    for (const x of routes) {
      const m = path.match(x.re);
      if (m) { r = x; x.keys.forEach((k, i) => params[k] = m[i + 1]); break; }
    }
    if (!r) { location.replace('#/dashboard'); return; }
    if (r.admin && me.role !== 'admin') { UI.toast('Accès réservé aux administrateurs', 'err'); location.replace('#/dashboard'); return; }

    if (cleanup) { try { cleanup(); } catch {} cleanup = null; }
    current = r;
    renderSidebar(path);
    $('#page-title').textContent = r.title;
    document.title = `${r.title} — ${Store.settings().siteName}`;
    const y = window.scrollY;
    // Conteneur neuf à chaque rendu : les anciens écouteurs d'événements disparaissent
    const fresh = view.cloneNode(false);
    view.replaceWith(fresh); view = fresh;
    const c = r.render(view, { params, query, entering });
    cleanup = typeof c === 'function' ? c : null;
    Images.hydrate(view);
    if (entering) { window.scrollTo(0, 0); closeMenu(); } else window.scrollTo(0, y);
  }

  function renderSidebar(path) {
    const st = Store.settings(), s = Stats.compute(me.id);
    $('#site-name').textContent = st.siteName;
    $('#side-user').innerHTML = `
      <a href="index.html#/trader/${me.id}" class="su-card" title="Voir mon profil public">${UI.avatar(me, 40)}
        <div><b>${UI.esc(me.name)}</b><small>${me.role === 'admin' ? '👑 Administrateur' : 'Trader'}</small></div></a>
      <div class="su-stats">
        <div><small>Capital</small><b>${UI.money(s.capital, me.currency)}</b></div>
        <div><small>Performance</small><b class="${UI.cls(s.ret)}">${UI.pct(s.ret, 1)}</b></div>
      </div>`;
    const groups = {};
    routes.filter(r => r.nav && (!r.admin || me.role === 'admin')).forEach(r => (groups[r.group] ||= []).push(r));
    $('#side-nav').innerHTML = Object.entries(groups).map(([g, items]) => `
      <div class="nav-group"><span class="nav-group-title">${g}</span>
        ${items.map(r => {
          const active = path === r.path || (r.activeFor && r.activeFor.test(path));
          const n = r.badge ? r.badge() : 0;
          const href = typeof r.href === 'function' ? r.href() : r.href || '#' + r.path;
          return `<a href="${href}" class="${active ? 'active' : ''}"><span class="nav-ico">${r.icon || '•'}</span>${r.nav}${n ? `<span class="badge">${n}</span>` : ''}</a>`;
        }).join('')}</div>`).join('');
  }

  const closeMenu = () => { $('#sidebar').classList.remove('open'); $('#side-overlay').classList.remove('show'); };

  function flashSync() {
    const d = $('#sync-dot');
    d.classList.remove('flash'); void d.offsetWidth; d.classList.add('flash');
  }

  function start() {
    me = Auth.current();
    if (!me) { location.replace('index.html#/connexion'); return; }
    window.addEventListener('hashchange', () => route(true));

    // Rechargement dynamique : une donnée change (ici ou dans un autre onglet)
    window.addEventListener('store:change', debounce(() => {
      flashSync();
      const u = Auth.current();
      if (!u) { location.replace('index.html#/connexion'); return; }
      me = u;
      const a = document.activeElement;
      const typing = a && /INPUT|TEXTAREA|SELECT/.test(a.tagName);
      if (current?.live === false || typing || document.body.classList.contains('modal-open')) { renderSidebar(parse().path); return; }
      route(false);
    }, 300));

    $('#logout').onclick = async () => { Store.log('Déconnexion'); await Store.flush(); await Auth.logout(); location.href = 'index.html'; };
    $('#menu-btn').onclick = () => { $('#sidebar').classList.add('open'); $('#side-overlay').classList.add('show'); };
    $('#side-overlay').onclick = closeMenu;
    route(true);
  }

  return { register, start, route, me: () => me, go: h => { location.hash = h; } };
})();

/* =====================================================================
   OUTILS COMMUNS AUX VUES
   ===================================================================== */
const esc = UI.esc;
const T = {   // état des vues (conservé pendant la session)
  dashPeriod: '30j', dashMode: 'capital', calMonth: null,
  journal: { q: '', period: 'tout', res: '', setup: '', vis: '', limit: 25 },
};
const kpi = (label, value, cls = '', hint = '') =>
  `<div class="kpi"><span>${label}</span><b class="${cls}">${value}</b>${hint ? `<small>${hint}</small>` : ''}</div>`;
const myTrades = () => Store.where('trades', t => t.userId === App.me().id);
const shortMoney = (v, cur) => Math.abs(v) >= 10000 ? (v > 0 ? '+' : '') + UI.num(v / 1000, 1) + 'k' : (v > 0 ? '+' : '') + UI.num(v, cur === 'XOF' ? 0 : 0);
const notFoundHTML = msg => `<div class="empty-state"><div class="big">🧭</div><h2>Introuvable</h2><p>${esc(msg)}</p><a class="btn btn-primary" href="#/dashboard">Retour au tableau de bord</a></div>`;

async function deleteTrade(id) {
  const t = Store.get('trades', id);
  if (!t || !(await UI.confirm(`Supprimer définitivement le trade ${t.symbol} du ${UI.date(t.date)} ?`, { ok: 'Supprimer', danger: true }))) return;
  (t.images || []).forEach(Images.remove);
  Store.batch(() => {
    Store.removeWhere('comments', c => c.tradeId === id);
    Store.remove('trades', id);
  });
  UI.toast('Trade supprimé', 'ok');
}
const openTrade = id => UI.tradeDetail(id, { onEdit: x => App.go('#/trade/' + x), onDelete: deleteTrade });

/* =====================================================================
   TABLEAU DE BORD
   ===================================================================== */
function viewDashboard(view) {
  const me = App.me(), cur = me.currency, M = v => UI.money(v, cur);
  const hasData = myTrades().length || Store.where('cashflows', c => c.userId === me.id).length;
  if (!hasData) return viewOnboarding(view);

  const period = Utils.periodRange(T.dashPeriod);
  const s = Stats.compute(me.id, period);
  const all = Stats.compute(me.id);
  const goal = +me.goalCapital > 0
    ? `<section class="card goal"><div class="row between"><b>🎯 Objectif : ${M(me.goalCapital)}</b><span class="muted small">${UI.num(Math.min(100, all.capital / me.goalCapital * 100), 1)} % atteint</span></div>
       <div class="progress"><i style="width:${clamp(all.capital / me.goalCapital * 100, 0, 100)}%"></i></div></section>` : '';
  const recent = myTrades().sort((a, b) => b.date - a.date).slice(0, 6);

  view.innerHTML = `
    <div class="toolbar">${UI.segmented('period', Utils.periods, T.dashPeriod)}<span class="muted small">Période depuis le ${UI.date(s.points[0].t)}</span></div>
    ${goal}
    <div class="kpis">
      ${kpi('Capital actuel', M(all.capital), '', `Initial : ${M(me.initialCapital)}`)}
      ${kpi('Performance', UI.pct(s.ret), UI.cls(s.ret), 'hors dépôts / retraits')}
      ${kpi('P&L net', UI.signedMoney(s.totalPnl, cur), UI.cls(s.totalPnl), `${s.trades} trades`)}
      ${kpi('Taux de réussite', UI.num(s.winrate, 1) + ' %', '', `${s.wins} G · ${s.losses} P`)}
      ${kpi('Profit factor', UI.pf(s.profitFactor), s.profitFactor >= 1 ? 'up' : 'down')}
      ${kpi('Drawdown max', UI.num(s.maxDD) + ' %', 'down')}
      ${kpi('Espérance / trade', UI.signedMoney(s.expectancy, cur), UI.cls(s.expectancy))}
      ${kpi('R moyen', s.avgR == null ? '—' : UI.num(s.avgR, 2) + ' R', UI.cls(s.avgR), 'si stop renseigné')}
    </div>
    <section class="card">
      <div class="card-head"><h2>📈 Progression du capital</h2>${UI.segmented('mode', [['capital', 'Capital'], ['perf', 'Performance %']], T.dashMode)}</div>
      <canvas class="chart chart-lg" id="cap-chart"></canvas>
    </section>
    <div class="grid-2">
      <section class="card">
        <div class="card-head"><h2>📅 Calendrier</h2><div class="row"><button class="icon-btn" data-cal="-1" aria-label="Mois précédent">‹</button><b id="cal-title"></b><button class="icon-btn" data-cal="1" aria-label="Mois suivant">›</button></div></div>
        <div id="calendar"></div>
      </section>
      <section class="card"><h2>🎯 Résultats par setup</h2><canvas class="chart" id="setup-chart"></canvas></section>
    </div>
    <div class="grid-2">
      <section class="card"><h2>💡 Analyse automatique</h2><ul class="insights">${insights(me, period).map(x => `<li>${x}</li>`).join('') || '<li class="muted">Ajoutez plus de trades pour obtenir des analyses.</li>'}</ul></section>
      <section class="card no-pad"><div class="card-head pad"><h2>🕑 Derniers trades</h2><a class="small" href="#/journal">Tout le journal →</a></div>
        <table class="table"><tbody>${recent.map(t => `<tr class="clickable" data-open="${t.id}"><td>${UI.dateShort(t.date)}</td><td><b>${esc(t.symbol)}</b></td><td>${UI.dirTag(t.direction)}</td><td class="r">${UI.tradeResult(t, me)}</td></tr>`).join('')}</tbody></table></section>
    </div>`;

  Charts.line($('#cap-chart', view), {
    series: [{ name: T.dashMode === 'perf' ? 'Performance' : 'Capital', color: me.color, points: s.points.map(p => ({ t: p.t, v: T.dashMode === 'perf' ? p.perf : p.capital })) }],
    yFmt: T.dashMode === 'perf' ? v => UI.pct(v, 1) : M, area: true, zero: T.dashMode === 'perf',
  });
  const setups = Object.entries(s.bySetup).sort((a, b) => b[1].pnl - a[1].pnl);
  const sc = $('#setup-chart', view); sc.style.height = Math.max(160, setups.length * 34) + 'px';
  Charts.bars(sc, { items: setups.map(([k, v]) => ({ label: k, v: v.pnl, extra: `${v.n} tr. · ${UI.num(v.wins / v.n * 100, 0)} %` })), fmt: v => UI.signedMoney(v, cur) });

  const drawCal = () => {
    const d = T.calMonth || new Date();
    const { html, title } = calendarHTML(all.byDay, d.getFullYear(), d.getMonth(), cur);
    $('#calendar', view).innerHTML = html; $('#cal-title', view).textContent = title;
  };
  $$('[data-cal]', view).forEach(b => b.onclick = () => {
    const d = T.calMonth || new Date();
    T.calMonth = new Date(d.getFullYear(), d.getMonth() + +b.dataset.cal, 1); drawCal();
  });
  drawCal();
  UI.bindSegmented(view, 'period', v => { T.dashPeriod = v; App.route(false); });
  UI.bindSegmented(view, 'mode', v => { T.dashMode = v; App.route(false); });
  view.addEventListener('click', e => { const r = e.target.closest('[data-open]'); if (r) openTrade(r.dataset.open); });
}

function viewOnboarding(view) {
  const me = App.me();
  view.innerHTML = `
    <section class="card onboarding">
      <h2>👋 Bienvenue ${esc(me.name)} !</h2>
      <p class="muted">Votre journal est vide. Voici comment démarrer en 4 étapes :</p>
      <ol class="steps">
        <li><b>Définissez votre capital de départ</b><span>Montant, devise et date de début.</span><a class="btn btn-ghost btn-sm" href="#/reglages">Réglages</a></li>
        <li><b>Ajoutez votre premier trade</b><span>Avec captures d'écran, émotion et leçon.</span><a class="btn btn-primary btn-sm" href="#/nouveau">+ Nouveau trade</a></li>
        <li><b>Ou importez votre historique</b><span>Export CSV de MetaTrader, cTrader, Binance…</span><a class="btn btn-ghost btn-sm" href="#/import">Importer</a></li>
        <li><b>Défiez d'autres traders</b><span>Comparez votre gestion du capital dans l'arène.</span><a class="btn btn-ghost btn-sm" href="#/defis">Affrontements</a></li>
      </ol>
    </section>`;
}

/** Calendrier mensuel des P&L (vert = gain, rouge = perte) */
function calendarHTML(byDay, y, m, cur) {
  const first = new Date(y, m, 1), days = new Date(y, m + 1, 0).getDate();
  const offset = (first.getDay() + 6) % 7, todayKey = Utils.toDateInput(Date.now());
  const vals = Array.from({ length: days }, (_, i) => byDay[Utils.toDateInput(new Date(y, m, i + 1))]);
  const max = Math.max(1e-9, ...vals.filter(v => v != null).map(Math.abs));
  const total = vals.reduce((a, v) => a + (v || 0), 0);
  let html = '<div class="cal-grid">' + ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'].map(d => `<span class="cal-dow">${d}</span>`).join('') + '<span></span>'.repeat(offset);
  vals.forEach((v, i) => {
    const key = Utils.toDateInput(new Date(y, m, i + 1));
    const a = v == null ? 0 : .18 + .62 * Math.abs(v) / max;
    const bg = v == null ? '' : `background:rgba(${v >= 0 ? '22,199,132' : '234,57,67'},${a.toFixed(2)})`;
    html += `<div class="cal-day ${key === todayKey ? 'today' : ''}" style="${bg}" title="${v == null ? 'Aucun trade' : UI.signedMoney(v, cur)}"><span>${i + 1}</span>${v != null ? `<b>${shortMoney(v, cur)}</b>` : ''}</div>`;
  });
  html += `</div><p class="small muted cal-total">Total du mois : <b class="${UI.cls(total)}">${UI.signedMoney(total, cur)}</b></p>`;
  return { html, title: first.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }) };
}

/** Analyses automatiques : points forts / faibles détectés dans le journal */
function insights(me, { from, to }) {
  const trades = myTrades().filter(t => (!from || t.date >= from) && (!to || t.date <= to)).sort((a, b) => a.date - b.date);
  if (trades.length < 5) return [];
  const out = [], n = Stats.netPnl, wr = arr => arr.length ? arr.filter(t => n(t) > 0).length / arr.length * 100 : 0;
  const group = key => {
    const g = {}; trades.forEach(t => { const k = key(t); if (k) (g[k] ||= []).push(t); });
    return Object.entries(g).filter(([, a]) => a.length >= 3).map(([k, a]) => ({ k, n: a.length, wr: wr(a), pnl: a.reduce((s, t) => s + n(t), 0) }));
  };
  const setups = group(t => t.setup).sort((a, b) => b.pnl - a.pnl);
  if (setups.length >= 2) {
    out.push(`✅ Votre meilleur setup est <b>${esc(setups[0].k)}</b> (${UI.num(setups[0].wr, 0)} % de réussite, ${UI.signedMoney(setups[0].pnl, me.currency)}).`);
    const w = setups[setups.length - 1];
    if (w.pnl < 0) out.push(`⚠️ Le setup <b>${esc(w.k)}</b> vous coûte ${UI.money(-w.pnl, me.currency)} : à revoir ou à abandonner.`);
  }
  const emo = group(t => t.emotion).sort((a, b) => a.wr - b.wr);
  if (emo.length >= 2 && emo[emo.length - 1].wr - emo[0].wr > 10)
    out.push(`🧠 Quand vous êtes <b>${esc(emo[0].k)}</b>, votre taux de réussite tombe à ${UI.num(emo[0].wr, 0)} % (contre ${UI.num(emo[emo.length - 1].wr, 0)} % en état « ${esc(emo[emo.length - 1].k)} »).`);
  const disc = trades.filter(t => t.discipline >= 4), undisc = trades.filter(t => t.discipline && t.discipline <= 2);
  if (disc.length >= 3 && undisc.length >= 3)
    out.push(`📏 Plan respecté (≥ 4★) : <b>${UI.num(wr(disc), 0)} %</b> de réussite, contre <b>${UI.num(wr(undisc), 0)} %</b> quand vous ne le respectez pas.`);
  const dows = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
  const days = group(t => dows[new Date(t.date).getDay()]).sort((a, b) => b.pnl - a.pnl);
  if (days.length >= 3) out.push(`📆 Votre meilleur jour est le <b>${days[0].k}</b>, le plus difficile le <b>${days[days.length - 1].k}</b>.`);
  let streak = 0; for (let i = trades.length - 1; i >= 0 && n(trades[i]) < 0; i--) streak++;
  if (streak >= 3) out.push(`🛑 Vous êtes sur une série de <b>${streak} pertes</b>. Faites une pause et relisez votre plan.`);
  const s = Stats.compute(me.id, { from, to });
  if (s.avgLoss && s.avgWin / s.avgLoss < 1 && s.winrate < 60) out.push(`📉 Votre gain moyen (${UI.money(s.avgWin, me.currency)}) est inférieur à votre perte moyenne (${UI.money(s.avgLoss, me.currency)}) : laissez davantage courir vos gains.`);
  if (s.maxDD > 20) out.push(`🚨 Drawdown de ${UI.num(s.maxDD, 1)} % : pensez à réduire votre risque par trade.`);
  return out;
}

/* =====================================================================
   FORMULAIRE DE TRADE (création / modification)
   ===================================================================== */
function viewTradeForm(view, { params }) {
  const me = App.me(), cur = me.currency;
  const edit = params.id ? Store.get('trades', params.id) : null;
  if (params.id && (!edit || edit.userId !== me.id)) { view.innerHTML = notFoundHTML('Ce trade n\'existe pas ou ne vous appartient pas.'); return; }

  const t = edit || { date: Date.now(), direction: 'long', market: me.market || '', public: me.defaultPublic, discipline: 0, images: [], tags: [] };
  let images = [...(t.images || [])], direction = t.direction, discipline = t.discipline || 0, saved = false;
  const added = [], removed = [];
  const symbols = [...new Set(myTrades().map(x => x.symbol))];
  const val = x => x == null ? '' : esc(x);
  const opt = (list, sel) => list.map(x => `<option ${x === sel ? 'selected' : ''}>${esc(x)}</option>`).join('');

  view.innerHTML = `
    <form class="form trade-form" id="tf" novalidate>
      <section class="card"><h2>1. Informations</h2><div class="grid-3">
        <label class="field"><span>Date & heure de clôture *</span><input type="datetime-local" name="date" value="${Utils.toLocalInput(t.date)}" required></label>
        <label class="field"><span>Marché</span><select name="market"><option value="">—</option>${opt(CONFIG.markets, t.market)}</select></label>
        <label class="field"><span>Symbole *</span><input name="symbol" list="sym-list" value="${val(t.symbol)}" placeholder="EUR/USD, BTC/USD, NAS100…" autocomplete="off" required>
          <datalist id="sym-list">${symbols.map(s => `<option value="${esc(s)}">`).join('')}</datalist></label>
        <div class="field"><span>Sens</span>${UI.segmented('direction', [['long', '▲ Achat (long)'], ['short', '▼ Vente (short)']], direction)}</div>
        <label class="field"><span>Unité de temps</span><select name="timeframe"><option value="">—</option>${opt(CONFIG.timeframes, t.timeframe)}</select></label>
        <label class="field"><span>Setup / stratégie</span><input name="setup" list="setup-list" value="${val(t.setup)}" autocomplete="off"><datalist id="setup-list">${CONFIG.setups.map(s => `<option value="${s}">`).join('')}</datalist></label>
      </div></section>

      <section class="card"><h2>2. Exécution & résultat</h2><div class="grid-4">
        <label class="field"><span>Taille (lots / unités)</span><input name="size" inputmode="decimal" value="${val(t.size)}"></label>
        <label class="field"><span>Prix d'entrée</span><input name="entry" inputmode="decimal" value="${val(t.entry)}"></label>
        <label class="field"><span>Prix de sortie</span><input name="exit" inputmode="decimal" value="${val(t.exit)}"></label>
        <label class="field"><span>Valeur du point</span><input name="multiplier" inputmode="decimal" value="${val(t.multiplier ?? 1)}"><small>Ex. 100 000 pour 1 lot Forex</small></label>
        <label class="field"><span>Stop loss</span><input name="sl" inputmode="decimal" value="${val(t.sl)}"></label>
        <label class="field"><span>Take profit</span><input name="tp" inputmode="decimal" value="${val(t.tp)}"></label>
        <label class="field"><span>P&L brut (${cur}) *</span><div class="input-group"><input name="pnl" inputmode="decimal" value="${val(t.pnl)}" placeholder="+150 ou -80" required><button type="button" class="btn btn-ghost btn-sm" id="calc" title="Calculer depuis les prix">Calculer</button></div></label>
        <label class="field"><span>Frais / commissions</span><input name="fees" inputmode="decimal" value="${val(t.fees)}"></label>
      </div><div class="calc-line" id="calc-line"></div></section>

      <section class="card"><h2>3. Psychologie</h2><div class="grid-2">
        <label class="field"><span>Émotion pendant le trade</span><select name="emotion"><option value="">—</option>${opt(CONFIG.emotions, t.emotion)}</select></label>
        <div class="field"><span>Respect du plan de trading</span><div class="star-input" id="stars">${[1, 2, 3, 4, 5].map(i => `<button type="button" data-star="${i}" aria-label="${i} étoile(s)">★</button>`).join('')}</div></div>
      </div></section>

      <section class="card"><h2>4. Analyse</h2>
        <label class="field"><span>Analyse & déroulement</span><textarea name="notes" rows="4" placeholder="Pourquoi êtes-vous entré ? Comment s'est déroulé le trade ?">${val(t.notes)}</textarea></label>
        <label class="field"><span>Leçons retenues</span><textarea name="lessons" rows="2" placeholder="Qu'allez-vous refaire ou éviter ?">${val(t.lessons)}</textarea></label>
        <label class="field"><span>Étiquettes</span><input name="tags" value="${val((t.tags || []).join(', '))}" placeholder="londres, news, erreur…"><small>Séparées par des virgules</small></label>
      </section>

      <section class="card"><h2>5. Captures d'écran</h2>
        <div class="dropzone" id="dz" tabindex="0">
          <input type="file" id="file" accept="image/*" multiple hidden>
          <div class="dz-icon">📷</div>
          <p>Glissez vos captures ici, <button type="button" class="link" id="pick">parcourez vos fichiers</button> ou collez une image (Ctrl+V).</p>
          <small class="muted">${CONFIG.maxImagesPerTrade} images maximum · compressées automatiquement</small>
        </div>
        <div class="thumbs" id="thumbs"></div>
      </section>

      <section class="card form-actions">
        <label class="check"><input type="checkbox" name="public" ${t.public ? 'checked' : ''}> 🌐 Publier dans le journal public</label>
        <div class="row">
          <button type="button" class="btn btn-ghost" id="cancel">Annuler</button>
          ${edit ? '' : '<button type="submit" class="btn btn-ghost" data-again>Enregistrer et nouveau</button>'}
          <button type="submit" class="btn btn-primary">${edit ? 'Enregistrer les modifications' : 'Enregistrer le trade'}</button>
        </div>
      </section>
    </form>`;

  const form = $('#tf', view);
  const F = name => Utils.parseNum(form[name].value);

  /* --- Sens, étoiles --- */
  UI.bindSegmented(view, 'direction', v => { direction = v; updateCalc(); });
  const drawStars = () => $$('[data-star]', view).forEach(b => b.classList.toggle('on', +b.dataset.star <= discipline));
  $('#stars', view).onclick = e => { const b = e.target.closest('[data-star]'); if (!b) return; discipline = +b.dataset.star === discipline ? 0 : +b.dataset.star; drawStars(); };
  drawStars();

  /* --- Calculs en direct : P&L net, R, risque en % du capital --- */
  function updateCalc() {
    const pnl = F('pnl'), fees = F('fees') || 0, entry = F('entry'), sl = F('sl'), size = F('size'), mult = F('multiplier') || 1;
    const parts = [];
    if (Number.isFinite(pnl)) parts.push(`P&L net : <b class="${UI.cls(pnl - fees)}">${UI.signedMoney(pnl - fees, cur)}</b>`);
    const r = Stats.rMultiple({ entry, exit: F('exit'), sl, direction });
    if (r != null && Number.isFinite(r)) parts.push(`Résultat : <b class="${UI.cls(r)}">${UI.num(r, 2)} R</b>`);
    if (entry && sl && size) {
      const risk = Math.abs(entry - sl) * size * mult, capital = Stats.compute(me.id).capital;
      parts.push(`Risque : <b>${UI.money(risk, cur)}</b> (${UI.num(capital > 0 ? risk / capital * 100 : 0, 2)} % du capital)`);
    }
    $('#calc-line', view).innerHTML = parts.join('<span class="sep">·</span>');
  }
  form.addEventListener('input', updateCalc);
  $('#calc', view).onclick = () => {
    const entry = F('entry'), exit = F('exit'), size = F('size'), mult = F('multiplier') || 1;
    if (![entry, exit, size].every(Number.isFinite)) return UI.toast('Renseignez la taille, l\'entrée et la sortie', 'err');
    form.pnl.value = +((exit - entry) * size * mult * (direction === 'short' ? -1 : 1)).toFixed(2);
    updateCalc();
  };
  updateCalc();

  /* --- Captures d'écran --- */
  const drawThumbs = () => {
    $('#thumbs', view).innerHTML = images.map(id => `<div class="thumb"><img data-img="${id}" alt="Capture"><button type="button" class="thumb-rm" data-rm="${id}" title="Retirer">✕</button></div>`).join('');
    Images.hydrate($('#thumbs', view));
  };
  async function addFiles(files) {
    for (const f of [...files].filter(f => f.type.startsWith('image/'))) {
      if (images.length >= CONFIG.maxImagesPerTrade) { UI.toast(`Maximum ${CONFIG.maxImagesPerTrade} images`, 'err'); break; }
      try { const id = await Images.save(f); images.push(id); added.push(id); drawThumbs(); }
      catch (err) { UI.toast(err.message, 'err'); }
    }
  }
  const dz = $('#dz', view), fileInput = $('#file', view);
  $('#pick', view).onclick = () => fileInput.click();
  dz.addEventListener('keydown', e => { if (e.key === 'Enter') fileInput.click(); });
  fileInput.onchange = () => { addFiles(fileInput.files); fileInput.value = ''; };
  ['dragenter', 'dragover'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.remove('over'); }));
  dz.addEventListener('drop', e => addFiles(e.dataTransfer.files));
  const onPaste = e => { const files = [...(e.clipboardData?.files || [])]; if (files.length) { e.preventDefault(); addFiles(files); } };
  document.addEventListener('paste', onPaste);
  $('#thumbs', view).onclick = e => {
    const b = e.target.closest('[data-rm]');
    if (b) { images = images.filter(x => x !== b.dataset.rm); removed.push(b.dataset.rm); drawThumbs(); }
    else if (e.target.matches('img[src]')) UI.lightbox(e.target.src);
  };
  drawThumbs();

  /* --- Enregistrement --- */
  form.onsubmit = e => {
    e.preventDefault();
    const again = e.submitter?.hasAttribute('data-again');
    const symbol = form.symbol.value.trim(), date = Utils.parseDate(form.date.value), pnl = F('pnl');
    if (!symbol) return UI.toast('Le symbole est obligatoire', 'err'), form.symbol.focus();
    if (!Number.isFinite(date)) return UI.toast('Date invalide', 'err');
    if (date > Date.now() + 60e3) return UI.toast('La date ne peut pas être dans le futur', 'err');
    if (!Number.isFinite(pnl)) return UI.toast('Le P&L est obligatoire (positif ou négatif)', 'err'), form.pnl.focus();

    const data = Trades.normalize({
      userId: me.id, date, symbol, direction, market: form.market.value, timeframe: form.timeframe.value, setup: form.setup.value.trim(),
      size: form.size.value, entry: form.entry.value, exit: form.exit.value, sl: form.sl.value, tp: form.tp.value,
      pnl, fees: form.fees.value, emotion: form.emotion.value, discipline,
      notes: form.notes.value.trim(), lessons: form.lessons.value.trim(), tags: form.tags.value,
      images, public: form.public.checked, source: edit?.source || 'manual', likes: edit?.likes,
    });
    data.multiplier = F('multiplier') || 1;
    if (edit) { delete data.hidden; Store.update('trades', edit.id, data); }
    else Store.insert('trades', data);
    removed.filter(id => !images.includes(id)).forEach(Images.remove);
    saved = true;
    Store.log(edit ? 'Trade modifié' : 'Trade ajouté', `${symbol} ${UI.signedMoney(pnl, cur)}`);
    UI.toast(edit ? 'Trade mis à jour ✔' : 'Trade enregistré ✔', 'ok');
    if (again) { App.route(true); } else App.go('#/journal');
  };
  $('#cancel', view).onclick = () => history.length > 1 ? history.back() : App.go('#/journal');

  // Nettoyage en quittant la page : écouteur de collage + images non enregistrées
  return () => {
    document.removeEventListener('paste', onPaste);
    if (!saved) added.forEach(Images.remove);
  };
}

/* =====================================================================
   MON JOURNAL
   ===================================================================== */
function viewJournal(view) {
  const me = App.me(), f = T.journal, cur = me.currency;
  view.innerHTML = `
    <div class="filters card">
      <input class="input" id="j-q" placeholder="🔍 Symbole, étiquette, note…" value="${esc(f.q)}">
      ${UI.segmented('j-period', Utils.periods, f.period)}
      <select class="input" id="j-res"><option value="">Tous résultats</option><option value="win">Gagnants</option><option value="loss">Perdants</option></select>
      <select class="input" id="j-setup"><option value="">Tous setups</option>${[...new Set(myTrades().map(t => t.setup).filter(Boolean))].map(s => `<option>${esc(s)}</option>`).join('')}</select>
      <select class="input" id="j-vis"><option value="">Public & privé</option><option value="pub">Publics</option><option value="priv">Privés</option></select>
      <button class="btn btn-ghost btn-sm" id="j-export">⬇ Export CSV</button>
    </div>
    <div class="kpis" id="j-sum"></div>
    <section class="card no-pad"><div class="table-wrap" id="j-table"></div></section>`;
  $('#j-res', view).value = f.res; $('#j-setup', view).value = f.setup; $('#j-vis', view).value = f.vis;

  const filtered = () => {
    const { from } = Utils.periodRange(f.period), q = f.q.trim().toLowerCase();
    return myTrades().filter(t => {
      const n = Stats.netPnl(t);
      return (!from || t.date >= from)
        && (!q || [t.symbol, t.setup, t.notes, t.lessons, ...(t.tags || [])].join(' ').toLowerCase().includes(q))
        && (!f.res || (f.res === 'win' ? n > 0 : n < 0)) && (!f.setup || t.setup === f.setup)
        && (!f.vis || (f.vis === 'pub' ? t.public : !t.public));
    }).sort((a, b) => b.date - a.date);
  };

  function draw() {
    const list = filtered(), total = list.reduce((a, t) => a + Stats.netPnl(t), 0);
    const wins = list.filter(t => Stats.netPnl(t) > 0).length;
    $('#j-sum', view).innerHTML = kpi('Trades', list.length) + kpi('P&L net', UI.signedMoney(total, cur), UI.cls(total))
      + kpi('Taux de réussite', UI.num(list.length ? wins / list.length * 100 : 0, 1) + ' %') + kpi('Avec captures', list.filter(t => t.images?.length).length);
    $('#j-table', view).innerHTML = list.length ? `<table class="table">
      <thead><tr><th>Date</th><th>Symbole</th><th>Sens</th><th>Setup</th><th class="r">R</th><th class="r">P&L net</th><th>Psychologie</th><th class="c">📷</th><th class="c">Visibilité</th><th></th></tr></thead>
      <tbody>${list.slice(0, f.limit).map(t => { const r = Stats.rMultiple(t); return `<tr class="clickable" data-open="${t.id}">
        <td>${UI.datetime(t.date)}</td><td><b>${esc(t.symbol)}</b>${t.source && t.source !== 'manual' ? ` <span class="tag">${esc(t.source)}</span>` : ''}</td><td>${UI.dirTag(t.direction)}</td>
        <td>${esc(t.setup || '—')}</td><td class="r ${UI.cls(r)}">${r == null ? '—' : UI.num(r, 2)}</td>
        <td class="r"><b>${UI.tradeResult(t, me)}</b></td><td>${esc(t.emotion || '')} ${t.discipline ? UI.stars(t.discipline) : ''}</td>
        <td class="c">${t.images?.length || ''}</td>
        <td class="c"><button class="btn btn-ghost btn-sm" data-vis="${t.id}" title="Changer la visibilité">${t.public ? '🌐 Public' : '🔒 Privé'}</button>${t.hidden ? ' <span class="tag tag-short">Modéré</span>' : ''}</td>
        <td class="r nowrap"><a class="btn btn-ghost btn-sm" href="#/trade/${t.id}" title="Modifier">✎</a></td></tr>`; }).join('')}</tbody></table>
      ${list.length > f.limit ? '<div class="center"><button class="btn btn-ghost" id="j-more">Afficher plus</button></div>' : ''}`
      : `<div class="empty-state"><p>Aucun trade ne correspond.</p><a class="btn btn-primary" href="#/nouveau">+ Ajouter un trade</a></div>`;
    $('#j-more', view)?.addEventListener('click', () => { f.limit += 25; draw(); });
  }

  $('#j-q', view).addEventListener('input', debounce(e => { f.q = e.target.value; f.limit = 25; draw(); }, 200));
  UI.bindSegmented(view, 'j-period', v => { f.period = v; draw(); });
  [['#j-res', 'res'], ['#j-setup', 'setup'], ['#j-vis', 'vis']].forEach(([s, k]) => $(s, view).onchange = e => { f[k] = e.target.value; draw(); });
  view.addEventListener('click', e => {
    const vis = e.target.closest('[data-vis]');
    if (vis) { e.stopPropagation(); const t = Store.get('trades', vis.dataset.vis); Store.update('trades', t.id, { public: !t.public }); draw(); return; }
    if (e.target.closest('a')) return;
    const row = e.target.closest('[data-open]'); if (row) openTrade(row.dataset.open);
  });
  $('#j-export', view).onclick = () => exportTradesCSV(filtered());
  draw();
}

/** Export CSV (ouvrable dans Excel) d'une liste de trades */
function exportTradesCSV(list) {
  const rows = [['Date', 'Marché', 'Symbole', 'Sens', 'Taille', 'Entrée', 'Sortie', 'Stop', 'Objectif', 'P&L', 'Frais', 'P&L net', 'R', 'Setup', 'UT', 'Émotion', 'Discipline', 'Étiquettes', 'Notes', 'Leçons', 'Public']];
  list.forEach(t => rows.push([Utils.toLocalInput(t.date).replace('T', ' '), t.market, t.symbol, t.direction, t.size, t.entry, t.exit, t.sl, t.tp, t.pnl, t.fees, Stats.netPnl(t).toFixed(2), Stats.rMultiple(t)?.toFixed(2) ?? '', t.setup, t.timeframe, t.emotion, t.discipline, (t.tags || []).join(','), t.notes, t.lessons, t.public ? 'oui' : 'non']));
  Utils.download(`journal-${Utils.toDateInput(Date.now())}.csv`, Utils.toCSV(rows), 'text/csv');
}

/* =====================================================================
   SUIVI DU CAPITAL
   ===================================================================== */
function viewCapital(view) {
  const me = App.me(), cur = me.currency, M = v => UI.money(v, cur);
  const s = Stats.compute(me.id);
  const flows = Store.where('cashflows', c => c.userId === me.id).sort((a, b) => b.date - a.date);
  const sum = type => flows.filter(c => c.type === type).reduce((a, c) => a + Math.abs(c.amount), 0);
  const adj = flows.filter(c => c.type === 'adjustment').reduce((a, c) => a + c.amount, 0);
  const typeLabel = { deposit: '⬇ Dépôt', withdrawal: '⬆ Retrait', adjustment: '⚖ Ajustement de solde' };
  const today = Utils.toLocalInput(Date.now());

  view.innerHTML = `
    <div class="kpis">
      ${kpi('Capital actuel', M(s.capital))}
      ${kpi('Capital initial', M(me.initialCapital), '', 'le ' + UI.date(me.startDate))}
      ${kpi('Dépôts', M(sum('deposit')), 'up')}
      ${kpi('Retraits', M(sum('withdrawal')), 'down')}
      ${kpi('P&L des trades', UI.signedMoney(s.totalPnl, cur), UI.cls(s.totalPnl))}
      ${kpi('Ajustements', UI.signedMoney(adj, cur), UI.cls(adj), 'P&L non détaillé')}
    </div>
    <section class="card"><h2>📈 Évolution du capital (depuis le début)</h2><canvas class="chart" id="cap-chart"></canvas></section>
    <div class="grid-3">
      <form class="card form" data-flow="deposit"><h3>⬇ Enregistrer un dépôt</h3>
        <label class="field"><span>Montant (${cur})</span><input name="amount" inputmode="decimal" required></label>
        <label class="field"><span>Date</span><input type="datetime-local" name="date" value="${today}"></label>
        <label class="field"><span>Note</span><input name="note" placeholder="Virement, bonus…"></label>
        <button class="btn btn-success">Ajouter le dépôt</button><small class="muted">N'influence pas votre performance %.</small></form>
      <form class="card form" data-flow="withdrawal"><h3>⬆ Enregistrer un retrait</h3>
        <label class="field"><span>Montant (${cur})</span><input name="amount" inputmode="decimal" required></label>
        <label class="field"><span>Date</span><input type="datetime-local" name="date" value="${today}"></label>
        <label class="field"><span>Note</span><input name="note" placeholder="Retrait des gains…"></label>
        <button class="btn btn-danger">Ajouter le retrait</button><small class="muted">N'influence pas votre performance %.</small></form>
      <form class="card form" data-flow="balance"><h3>⚖ Mettre à jour mon solde</h3>
        <label class="field"><span>Solde réel du compte (${cur})</span><input name="amount" inputmode="decimal" placeholder="${UI.num(s.capital, 2)}" required></label>
        <label class="field"><span>Date</span><input type="datetime-local" name="date" value="${today}"></label>
        <label class="field"><span>Note</span><input name="note" placeholder="Relevé de fin de journée"></label>
        <button class="btn btn-primary">Synchroniser</button><small class="muted">L'écart avec le capital calculé est enregistré comme P&L (compte dans la performance).</small></form>
    </div>
    <section class="card no-pad"><div class="card-head pad"><h2>Historique des mouvements</h2></div>
      ${flows.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Date</th><th>Type</th><th class="r">Montant</th><th>Note</th><th>Source</th><th></th></tr></thead><tbody>
        ${flows.map(c => { const amt = c.type === 'withdrawal' ? -Math.abs(c.amount) : c.type === 'deposit' ? Math.abs(c.amount) : c.amount; return `<tr><td>${UI.datetime(c.date)}</td><td>${typeLabel[c.type]}</td><td class="r ${UI.cls(amt)}"><b>${UI.signedMoney(amt, cur)}</b></td><td>${esc(c.note || '')}</td><td><span class="tag">${esc(c.source || 'manuel')}</span></td><td class="r"><button class="icon-btn" data-delflow="${c.id}" title="Supprimer">🗑</button></td></tr>`; }).join('')}
      </tbody></table></div>` : '<p class="muted pad">Aucun mouvement enregistré.</p>'}</section>`;

  Charts.line($('#cap-chart', view), { series: [{ name: 'Capital', color: me.color, points: s.points.map(p => ({ t: p.t, v: p.capital })) }], yFmt: M, area: true });

  $$('form[data-flow]', view).forEach(form => form.onsubmit = e => {
    e.preventDefault();
    const type = form.dataset.flow, amount = Utils.parseNum(form.amount.value), date = Utils.parseDate(form.date.value) || Date.now();
    if (!Number.isFinite(amount) || (type !== 'balance' && amount <= 0)) return UI.toast('Montant invalide', 'err');
    if (type === 'balance') {
      const capAtDate = Stats.compute(me.id, { to: date }).capital, diff = amount - capAtDate;
      if (Math.abs(diff) < 0.005) return UI.toast('Votre solde est déjà à jour ✔', 'ok');
      Store.insert('cashflows', { userId: me.id, type: 'adjustment', amount: diff, date, note: form.note.value || 'Mise à jour du solde', source: 'manuel' });
      UI.toast(`Solde synchronisé (écart ${UI.signedMoney(diff, cur)})`, 'ok');
    } else {
      Store.insert('cashflows', { userId: me.id, type, amount, date, note: form.note.value, source: 'manuel' });
      UI.toast(type === 'deposit' ? 'Dépôt enregistré' : 'Retrait enregistré', 'ok');
    }
    App.route(false);
  });
  view.addEventListener('click', async e => {
    const b = e.target.closest('[data-delflow]');
    if (b && await UI.confirm('Supprimer ce mouvement ?', { ok: 'Supprimer', danger: true })) Store.remove('cashflows', b.dataset.delflow);
  });
}

/* =====================================================================
   IMPORT / EXPORT / AUTOMATISATION
   ===================================================================== */
const IMPORT_FIELDS = [
  ['date', 'Date de clôture *', /close.?time|fermeture|date|time|heure/i],
  ['symbol', 'Symbole *', /symbol|symbole|instrument|item|pair|paire|actif|ticker/i],
  ['direction', 'Sens', /^type$|side|direction|sens|action/i],
  ['size', 'Taille', /volume|size|lot|taille|quantit|qty/i],
  ['entry', 'Prix d\'entrée', /open.?price|entry|entr[ée]e|prix.?ouv|^price$/i],
  ['exit', 'Prix de sortie', /close.?price|exit|sortie|prix.?ferm/i],
  ['sl', 'Stop loss', /^s\s?\/?\s?l$|stop/i],
  ['tp', 'Take profit', /^t\s?\/?\s?p$|take|target|objectif/i],
  ['pnl', 'P&L *', /profit|p&l|pnl|gain|r[ée]sultat|result/i],
  ['fees', 'Frais', /commission|fee|frais/i],
  ['setup', 'Setup', /setup|strat/i],
  ['notes', 'Notes', /note|comment/i],
];

function viewImport(view) {
  const me = App.me();
  let rows = null, headers = [], map = {};
  const exampleTrade = JSON.stringify({ apiKey: me.apiKey, type: 'trade', date: new Date().toISOString(), symbol: 'EUR/USD', direction: 'long', size: 0.5, entry: 1.0812, exit: 1.0845, sl: 1.0790, pnl: 165, fees: 3.5, setup: 'Cassure', notes: 'Envoyé automatiquement par mon EA' }, null, 2);
  const exampleBalance = JSON.stringify({ apiKey: me.apiKey, type: 'balance', balance: 12450.8 }, null, 2);

  view.innerHTML = `
    <section class="card info-card">
      <h2>3 façons d'alimenter votre courbe de capital</h2>
      <div class="grid-3 modes">
        <div><b>✍️ Manuelle</b><p class="muted small">Saisie de chaque trade (+ captures) ou simple mise à jour du solde dans « Capital ».</p></div>
        <div><b>📄 Semi-automatique</b><p class="muted small">Import CSV de l'historique exporté depuis MetaTrader 4/5, cTrader, TradingView, Binance…</p></div>
        <div><b>⚡ Automatique</b><p class="muted small">Votre plateforme envoie chaque trade fermé ou votre solde à l'API via votre clé personnelle.</p></div>
      </div>
    </section>

    <section class="card">
      <div class="card-head"><div><h2>📄 Importer un fichier CSV</h2><p class="muted small">Séparateur détecté automatiquement (; , ou tabulation). Les doublons (même date, symbole et P&L) sont ignorés.</p></div>
        <button class="btn btn-ghost btn-sm" id="tpl">⬇ Modèle CSV</button></div>
      <input type="file" id="csv" accept=".csv,.txt,text/csv" class="input file-input">
      <div id="mapping"></div>
    </section>

    <section class="card">
      <h2>⬇ Exporter / sauvegarder</h2>
      <div class="row"><button class="btn btn-ghost" id="exp-csv">Mes trades (CSV / Excel)</button><button class="btn btn-ghost" id="exp-json">Sauvegarde complète de mon compte (JSON)</button></div>
    </section>

    <section class="card">
      <h2>⚡ Automatisation (API / webhook)</h2>
      <p class="muted">Chaque requête doit contenir votre clé API personnelle. Ne la partagez jamais.</p>
      <div class="api-key"><code id="api-key">${esc(me.apiKey)}</code><button class="btn btn-ghost btn-sm" id="copy-key">Copier</button><button class="btn btn-danger btn-sm" id="regen-key">Régénérer</button></div>
      <div class="grid-2">
        <div><h4>Envoyer un trade fermé</h4><pre class="code">POST ${esc(Backend.ingestUrl)}
Content-Type: application/json

${esc(exampleTrade)}</pre></div>
        <div><h4>Synchroniser le solde (ex. chaque soir)</h4><pre class="code">POST ${esc(Backend.ingestUrl)}

${esc(exampleBalance)}</pre>
          <h4>Exemple cURL</h4><pre class="code">curl -X POST ${esc(Backend.ingestUrl)} \\
  -H "Content-Type: application/json" \\
  -d '{"apiKey":"${esc(me.apiKey)}","type":"balance","balance":12450.8}'</pre></div>
      </div>
      <h4>🧪 Testeur de webhook ${Backend.remote ? '(envoi réel à la fonction Supabase « ingest »)' : '(simulation locale)'}</h4>
      <p class="muted small">${Backend.remote ? 'Le JSON est envoyé à l\'adresse ci-dessus, exactement comme le ferait votre plateforme de trading.' : 'Collez un JSON et envoyez-le : il est traité par la même logique que la fonction serveur.'}</p>
      <textarea class="input code-input" id="hook" rows="9">${esc(exampleTrade)}</textarea>
      <div class="row" style="margin-top:10px"><button class="btn btn-primary" id="send-hook">Envoyer</button><button class="btn btn-ghost btn-sm" data-ex="trade">Exemple trade</button><button class="btn btn-ghost btn-sm" data-ex="balance">Exemple solde</button></div>
    </section>`;

  /* --- CSV --- */
  $('#tpl', view).onclick = () => Utils.download('modele-import-tradearena.csv', Utils.toCSV([
    ['Date', 'Symbole', 'Sens', 'Taille', 'Entrée', 'Sortie', 'Stop', 'Objectif', 'Profit', 'Commission', 'Setup', 'Notes'],
    ['2025-01-15 14:30', 'EUR/USD', 'buy', '0.5', '1.0812', '1.0845', '1.0790', '1.0860', '165', '3.5', 'Cassure', 'Exemple'],
  ]), 'text/csv');

  $('#csv', view).onchange = async e => {
    const file = e.target.files[0]; if (!file) return;
    const parsed = Utils.parseCSV(await file.text());
    if (parsed.length < 2) return UI.toast('Fichier vide ou illisible', 'err');
    headers = parsed[0]; rows = parsed.slice(1);
    map = {};
    IMPORT_FIELDS.forEach(([k, , re]) => {
      const pref = k === 'date' ? headers.findIndex(h => /close|ferm/i.test(h) && /time|date|heure/i.test(h)) : k === 'exit' ? headers.findIndex((h, i) => /^price$/i.test(h) && i > headers.findIndex(x => /^price$/i.test(x))) : -1;
      const i = pref >= 0 ? pref : headers.findIndex((h, j) => re.test(h) && !Object.values(map).includes(j));
      if (i >= 0) map[k] = i;
    });
    drawMapping();
  };

  function buildTrades() {
    return rows.map(r => {
      const g = k => map[k] != null ? r[map[k]] : undefined;
      const o = {}; IMPORT_FIELDS.forEach(([k]) => o[k] = g(k));
      return Trades.normalize({ ...o, userId: me.id, source: 'csv', public: $('#imp-public', view)?.checked ?? me.defaultPublic });
    }).filter(t => t.symbol && Number.isFinite(Utils.parseNum(t.pnl)) && Number.isFinite(t.date) && !/^(balance|deposit|credit)$/i.test(t.symbol));
  }

  function drawMapping() {
    const box = $('#mapping', view);
    box.innerHTML = `<p class="small">${rows.length} ligne(s) détectée(s). Vérifiez la correspondance des colonnes :</p>
      <div class="map-grid">${IMPORT_FIELDS.map(([k, label]) => `<label class="field"><span>${label}</span><select class="input" data-map="${k}"><option value="">— ignorer —</option>${headers.map((h, i) => `<option value="${i}" ${map[k] === i ? 'selected' : ''}>${esc(h || 'Colonne ' + (i + 1))}</option>`).join('')}</select></label>`).join('')}</div>
      <label class="check"><input type="checkbox" id="imp-public" ${me.defaultPublic ? 'checked' : ''}> Rendre ces trades publics</label>
      <h4>Aperçu</h4><div class="table-wrap" id="preview"></div>
      <div class="row" style="margin-top:12px"><button class="btn btn-primary" id="do-import">Importer</button></div>`;
    $$('[data-map]', box).forEach(s => s.onchange = () => { s.value === '' ? delete map[s.dataset.map] : map[s.dataset.map] = +s.value; drawPreview(); });
    $('#do-import', box).onclick = doImport;
    drawPreview();
  }
  function drawPreview() {
    const list = buildTrades();
    $('#preview', view).innerHTML = `<table class="table"><thead><tr><th>Date</th><th>Symbole</th><th>Sens</th><th class="r">Taille</th><th class="r">P&L</th><th class="r">Frais</th></tr></thead><tbody>
      ${list.slice(0, 6).map(t => `<tr><td>${UI.datetime(t.date)}</td><td>${esc(t.symbol)}</td><td>${UI.dirTag(t.direction)}</td><td class="r">${t.size ?? '—'}</td><td class="r ${UI.cls(t.pnl)}">${UI.num(t.pnl)}</td><td class="r">${UI.num(t.fees)}</td></tr>`).join('') || '<tr><td colspan="6" class="empty">Aucune ligne valide : vérifiez les colonnes Date, Symbole et P&L.</td></tr>'}
      </tbody></table><p class="small muted">${list.length} trade(s) valide(s) sur ${rows.length} ligne(s).</p>`;
  }
  function doImport() {
    const list = buildTrades();
    const existing = new Set(myTrades().map(t => `${t.date}|${t.symbol}|${(+t.pnl).toFixed(2)}`));
    let n = 0;
    Store.batch(() => list.forEach(t => {
      const k = `${t.date}|${t.symbol}|${(+t.pnl).toFixed(2)}`;
      if (!existing.has(k)) { Store.insert('trades', t); existing.add(k); n++; }
    }));
    Store.log('Import CSV', `${n} trades`);
    UI.toast(`${n} trade(s) importé(s), ${list.length - n} doublon(s) ignoré(s)`, 'ok', 5000);
    App.go('#/journal');
  }

  /* --- Export --- */
  $('#exp-csv', view).onclick = () => exportTradesCSV(myTrades().sort((a, b) => b.date - a.date));
  $('#exp-json', view).onclick = () => Utils.download(`tradearena-${me.name.replace(/\W+/g, '-')}-${Utils.toDateInput(Date.now())}.json`, JSON.stringify({
    exportedAt: new Date().toISOString(), user: { ...me, apiKey: undefined },
    trades: myTrades(), cashflows: Store.where('cashflows', c => c.userId === me.id),
  }, null, 2), 'application/json');

  /* --- API --- */
  $('#copy-key', view).onclick = () => navigator.clipboard?.writeText(me.apiKey).then(() => UI.toast('Clé copiée', 'ok'));
  $('#regen-key', view).onclick = async () => {
    if (!(await UI.confirm('Régénérer la clé ? Les intégrations existantes cesseront de fonctionner.', { ok: 'Régénérer', danger: true }))) return;
    Store.update('users', me.id, { apiKey: 'ta_' + uid() + uid() }); App.route(false);
  };
  $$('[data-ex]', view).forEach(b => b.onclick = () => $('#hook', view).value = b.dataset.ex === 'trade' ? exampleTrade.replace(/"date": "[^"]+"/, `"date": "${new Date().toISOString()}"`) : exampleBalance);
  $('#send-hook', view).onclick = async () => {
    try {
      let r;
      if (Backend.remote) {
        // Appel réel de la fonction Edge (supabase/functions/ingest)
        const res = await fetch(Backend.ingestUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', apikey: CONFIG.supabase.anonKey, Authorization: 'Bearer ' + CONFIG.supabase.anonKey },
          body: $('#hook', view).value,
        });
        r = await res.json().catch(() => ({ error: `Réponse invalide (HTTP ${res.status})` }));
        if (!res.ok || r.error) throw new Error(r.error || `HTTP ${res.status}`);
      } else r = Ingest.handle($('#hook', view).value);
      UI.toast('✔ Reçu : ' + JSON.stringify(r), 'ok', 5000);
    } catch (err) { UI.toast('✖ ' + (err.message === 'Failed to fetch' ? 'Fonction « ingest » injoignable : est-elle déployée ?' : err.message), 'err', 6000); }
  };
}

/* =====================================================================
   MES AFFRONTEMENTS
   ===================================================================== */
function viewBattles(view) {
  const me = App.me(), st = Store.settings();
  const mine = Store.where('battles', b => b.participants.includes(me.id) || b.createdBy === me.id).sort((a, b) => b.start - a.start);
  const others = Visibility.publicTraders().filter(u => u.id !== me.id);
  const d0 = Utils.toDateInput(Date.now()), d1 = Utils.toDateInput(Date.now() + 30 * DAY);

  view.innerHTML = `
    <div class="grid-2 battles-layout">
      <section class="card">
        <h2>⚔️ Lancer un affrontement</h2>
        <p class="muted small">Comparez la gestion de votre capital avec d'autres traders. Le classement est visible par tous les visiteurs dans l'Arène.</p>
        <form class="form" id="bf">
          <label class="field"><span>Titre *</span><input name="title" required maxlength="80" placeholder="Duel de janvier"></label>
          <label class="field"><span>Description</span><textarea name="description" rows="2" maxlength="300"></textarea></label>
          <div class="field"><span>Adversaires * (vous participez automatiquement)</span>
            <div class="pick-list">${others.map(u => `<label class="pick">${UI.avatar(u, 28)}<span>${esc(u.name)}<small class="muted">${esc(u.strategy || '')}</small></span><input type="checkbox" name="p" value="${u.id}"></label>`).join('') || '<p class="muted small">Aucun autre trader public pour le moment.</p>'}</div></div>
          <div class="grid-2">
            <label class="field"><span>Début</span><input type="date" name="start" value="${d0}" required></label>
            <label class="field"><span>Fin</span><input type="date" name="end" value="${d1}" required></label>
          </div>
          <label class="field"><span>Critère de victoire</span><select name="metric"><option value="score">🛡️ Meilleure gestion du capital (score)</option><option value="ret">🚀 Meilleure progression (performance %)</option></select></label>
          <label class="check"><input type="checkbox" name="public" checked> Visible publiquement dans l'Arène</label>
          <button class="btn btn-primary">Lancer l'affrontement</button>
          ${st.battleApproval && me.role !== 'admin' ? '<small class="muted">Les affrontements sont validés par un administrateur avant publication.</small>' : ''}
        </form>
      </section>
      <section>
        <h2 class="section-title">Mes affrontements</h2>
        <div class="my-battles">${mine.map(b => {
          const s = Battles.status(b), res = s === 'upcoming' ? [] : Battles.results(b);
          const pos = res.findIndex(r => r.user.id === me.id);
          return `<div class="card my-battle">
            <div class="row between">${UI.statusTag(s)}${b.approved === false ? '<span class="tag tag-pending">En attente de validation</span>' : ''}</div>
            <h3>${esc(b.title)}</h3>
            <p class="small muted">${UI.date(b.start)} → ${UI.date(b.end)} · ${Battles.metricLabel[b.metric]}</p>
            <div class="avatar-stack">${b.participants.map(id => Store.get('users', id)).filter(Boolean).map(u => UI.avatar(u, 26)).join('')}</div>
            ${pos >= 0 ? `<p>Votre position : <b>${pos + 1}<sup>${pos ? 'e' : 'er'}</sup> / ${res.length}</b> · <span class="${UI.cls(res[pos].ret)}">${UI.pct(res[pos].ret)}</span></p>` : ''}
            <div class="row"><a class="btn btn-ghost btn-sm" href="index.html#/arene/${b.id}">Voir la course →</a>
              ${b.createdBy === me.id && s === 'upcoming' ? `<button class="btn btn-danger btn-sm" data-delb="${b.id}">Annuler</button>` : ''}</div>
          </div>`;
        }).join('') || '<div class="card empty-state"><p>Vous ne participez à aucun affrontement.</p></div>'}</div>
      </section>
    </div>`;

  $('#bf', view).onsubmit = e => {
    e.preventDefault();
    const f = e.target, participants = [me.id, ...$$('input[name=p]:checked', f).map(x => x.value)];
    const start = startOfDay(Utils.parseDate(f.start.value)), end = startOfDay(Utils.parseDate(f.end.value)) + DAY - 1;
    if (!f.title.value.trim()) return UI.toast('Titre obligatoire', 'err');
    if (participants.length < 2) return UI.toast('Choisissez au moins un adversaire', 'err');
    if (!(end > start)) return UI.toast('La date de fin doit être après le début', 'err');
    const approved = !st.battleApproval || me.role === 'admin';
    Store.insert('battles', { title: f.title.value.trim(), description: f.description.value.trim(), participants, start, end, metric: f.metric.value, public: f.public.checked, approved, createdBy: me.id });
    Store.log('Affrontement créé', f.title.value);
    UI.toast(approved ? 'Affrontement lancé ⚔️' : 'Affrontement envoyé pour validation', 'ok');
    App.route(false);
  };
  view.addEventListener('click', async e => {
    const b = e.target.closest('[data-delb]');
    if (b && await UI.confirm('Annuler cet affrontement ?', { ok: 'Annuler l\'affrontement', danger: true })) Store.remove('battles', b.dataset.delb);
  });
}

/* =====================================================================
   RÉGLAGES DU COMPTE
   ===================================================================== */
function viewSettings(view, { query }) {
  const me = App.me();
  const opt = (list, sel) => list.map(x => `<option ${x === sel ? 'selected' : ''}>${esc(x)}</option>`).join('');
  view.innerHTML = `
    ${query.get('bienvenue') ? `<section class="card welcome"><h2>🎉 Bienvenue sur ${esc(Store.settings().siteName)} !</h2><p>Complétez votre profil et votre capital de départ pour que vos statistiques soient justes.</p></section>` : ''}
    <form class="form settings" id="sf">
      <section class="card"><h2>👤 Profil</h2><div class="grid-2">
        <label class="field"><span>Nom affiché *</span><input name="name" value="${esc(me.name)}" maxlength="40" required></label>
        <label class="field"><span>Style de trading</span><input name="strategy" value="${esc(me.strategy || '')}" placeholder="Scalping, swing, day trading…" maxlength="40"></label>
        <label class="field"><span>Marché principal</span><select name="market"><option value="">—</option>${opt(CONFIG.markets, me.market)}</select></label>
        <div class="field"><span>Couleur (avatar & courbe)</span><div class="colors">${CONFIG.palette.map(c => `<label class="color-dot" style="--c:${c}"><input type="radio" name="color" value="${c}" ${c === me.color ? 'checked' : ''}></label>`).join('')}</div></div>
      </div>
        <label class="field"><span>Bio</span><textarea name="bio" rows="3" maxlength="400" placeholder="Présentez-vous en quelques mots…">${esc(me.bio || '')}</textarea></label>
      </section>

      <section class="card"><h2>💰 Capital</h2><div class="grid-4">
        <label class="field"><span>Devise</span><select name="currency">${opt(CONFIG.currencies, me.currency)}</select></label>
        <label class="field"><span>Capital de départ</span><input name="initialCapital" inputmode="decimal" value="${me.initialCapital}"></label>
        <label class="field"><span>Date de départ</span><input type="date" name="startDate" value="${Utils.toDateInput(me.startDate)}"></label>
        <label class="field"><span>Objectif de capital</span><input name="goalCapital" inputmode="decimal" value="${me.goalCapital || ''}" placeholder="Optionnel"></label>
      </div></section>

      <section class="card"><h2>🔒 Confidentialité</h2>
        <label class="check"><input type="checkbox" name="public" ${me.public ? 'checked' : ''}> Profil public (apparaît dans le classement, l'arène et les journaux)</label>
        <label class="check"><input type="checkbox" name="showAmounts" ${me.showAmounts ? 'checked' : ''}> Afficher mes montants (sinon seuls les pourcentages sont visibles)</label>
        <label class="check"><input type="checkbox" name="defaultPublic" ${me.defaultPublic ? 'checked' : ''}> Nouveaux trades publics par défaut</label>
      </section>

      <section class="card"><h2>🎨 Apparence</h2>${UI.segmented('theme', [['dark', '🌙 Sombre'], ['light', '☀️ Clair']], me.theme || 'dark')}</section>

      <div class="form-actions card"><span class="muted small">Connecté avec <b>${esc(me.email)}</b> · membre depuis le ${UI.date(me.createdAt)}</span>
        <button class="btn btn-primary">Enregistrer</button></div>
    </form>

    <section class="card danger-zone"><h2>⚠️ Zone sensible</h2>
      <p class="muted small">La suppression efface définitivement votre compte, vos trades, vos captures et vos mouvements de capital.</p>
      <button class="btn btn-danger" id="del-account">Supprimer mon compte</button></section>`;

  let theme = me.theme || 'dark';
  UI.bindSegmented(view, 'theme', v => { theme = v; document.documentElement.dataset.theme = v; });
  $('#sf', view).onsubmit = e => {
    e.preventDefault();
    const f = e.target, name = f.name.value.trim();
    const cap = Utils.parseNum(f.initialCapital.value), goal = Utils.parseNum(f.goalCapital.value);
    if (!name) return UI.toast('Le nom est obligatoire', 'err');
    if (!Number.isFinite(cap) || cap < 0) return UI.toast('Capital de départ invalide', 'err');
    Store.update('users', me.id, {
      name, strategy: f.strategy.value.trim(), market: f.market.value, bio: f.bio.value.trim(),
      color: f.color.value || me.color, currency: f.currency.value, initialCapital: cap,
      startDate: startOfDay(Utils.parseDate(f.startDate.value) || me.startDate), goalCapital: Number.isFinite(goal) ? goal : 0,
      public: f.public.checked, showAmounts: f.showAmounts.checked, defaultPublic: f.defaultPublic.checked, theme,
    });
    UI.toast('Réglages enregistrés ✔', 'ok');
    if (query.get('bienvenue')) App.go('#/dashboard'); else App.route(false);
  };
  $('#del-account', view).onclick = async () => {
    if (!(await UI.confirm('Supprimer définitivement votre compte et toutes vos données ?', { ok: 'Supprimer mon compte', danger: true }))) return;
    myTrades().forEach(t => (t.images || []).forEach(Images.remove));
    if (Backend.remote) {
      // Supabase : la fonction SQL supprime le compte de connexion et, en cascade, toutes les données
      await Store.flush();
      const { error } = await Backend.sb.rpc('delete_my_account');
      if (error) return UI.toast('Suppression impossible : ' + error.message, 'err', 6000);
      await Auth.logout(); location.href = 'index.html'; return;
    }
    const tradeIds = new Set(myTrades().map(t => t.id));
    Store.batch(() => {
      Store.removeWhere('trades', t => t.userId === me.id);
      Store.removeWhere('cashflows', c => c.userId === me.id);
      Store.removeWhere('comments', c => c.userId === me.id || tradeIds.has(c.tradeId));
      Store.all('battles').forEach(b => { b.participants = b.participants.filter(id => id !== me.id); });
      Store.removeWhere('battles', b => b.participants.length < 2);
      Store.remove('users', me.id);
    });
    Auth.logout();
    location.href = 'index.html';
  };
}

/* =====================================================================
   DÉCLARATION DES PAGES DU TRADER
   ===================================================================== */
App.register({ path: '/dashboard', title: 'Tableau de bord', render: viewDashboard, nav: 'Tableau de bord', icon: '📊' });
App.register({ path: '/nouveau', title: 'Nouveau trade', render: viewTradeForm, nav: 'Nouveau trade', icon: '➕', live: false });
App.register({ path: '/trade/:id', title: 'Modifier le trade', render: viewTradeForm, live: false });
App.register({ path: '/journal', title: 'Mon journal', render: viewJournal, nav: 'Mon journal', icon: '📓', activeFor: /^\/trade\// });
App.register({ path: '/capital', title: 'Suivi du capital', render: viewCapital, nav: 'Capital', icon: '💰' });
App.register({ path: '/defis', title: 'Mes affrontements', render: viewBattles, nav: 'Affrontements', icon: '⚔️', group: 'Communauté' });
App.register({ path: '/profil', title: 'Profil public', render: () => {}, nav: 'Mon profil public', icon: '🌐', group: 'Communauté', href: () => 'index.html#/trader/' + (App.me()?.id || '') });
App.register({ path: '/import', title: 'Import, export & automatisation', render: viewImport, nav: 'Import & API', icon: '🔄', group: 'Outils', live: false });
App.register({ path: '/reglages', title: 'Réglages', render: viewSettings, nav: 'Réglages', icon: '⚙️', group: 'Outils', live: false });

// Démarrage une fois admin.js chargé (DOMContentLoaded) ET les données prêtes (Ready)
document.addEventListener('DOMContentLoaded', () => Ready.then(App.start).catch(err => UI.fatal($('#view'), err)));
