/* =====================================================================
   js.js — SITE PUBLIC de TradeArena (index.html)
   ---------------------------------------------------------------------
   Application monopage : chaque section est rendue en JavaScript selon
   l'adresse (#/classement, #/arene/ID…) sans recharger la page.
   Les données se mettent à jour automatiquement (événement store:change)
   quand un trader publie depuis un autre onglet.

   Routes :
     #/                 Accueil (course au capital, tops, derniers trades)
     #/classement       Classement des traders (période + tri)
     #/arene            Liste des affrontements
     #/arene/ID         Affrontement : course animée + podium + trophées
     #/journaux         Journaux publiés (filtres, likes, commentaires)
     #/trader/ID        Profil public d'un trader
     #/formations       Catalogue des formations
     #/formations/ID    Lecture d'une formation (vidéo + contenu)
     #/connexion        Connexion sans mot de passe
   Dépend de : configs.js
   ===================================================================== */
'use strict';

const Site = (() => {
  const app = $('#app');
  const esc = UI.esc;
  let entering = true;           // true quand on arrive sur une route (déclenche les animations)
  let currentNav = '';

  /* État des vues (conservé entre deux rendus) */
  const state = {
    homePeriod: '30j',
    rankPeriod: '30j', rankSort: 'score',
    profilePeriod: 'tout', profileMode: 'capital',
    feed: { q: '', dir: '', res: '', setup: '', sort: 'recent', limit: 0 },
    courses: { cat: '', level: '' },
    login: { step: 'email', email: '', code: '', remember: true },
  };

  /* ---------- Table des routes ---------- */
  const routes = [
    [/^\/?$/, viewHome, 'home'],
    [/^\/classement$/, viewRanking, 'classement'],
    [/^\/arene$/, viewArena, 'arene'],
    [/^\/arene\/(\w+)$/, viewBattle, 'arene'],
    [/^\/journaux$/, viewFeed, 'journaux'],
    [/^\/trader\/(\w+)$/, viewProfile, ''],
    [/^\/formations$/, viewCourses, 'formations'],
    [/^\/formations\/(\w+)$/, viewCourse, 'formations'],
    [/^\/connexion$/, viewLogin, 'login'],
  ];

  function render() {
    const path = (location.hash.replace(/^#/, '') || '/').split('?')[0];
    renderHeader();
    for (const [re, fn, nav] of routes) {
      const m = path.match(re);
      if (m) {
        currentNav = nav;
        $$('[data-nav]').forEach(a => a.classList.toggle('active', a.dataset.nav === nav));
        fn(...m.slice(1));
        Images.hydrate(app);
        entering = false;
        return;
      }
    }
    notFound();
  }

  function notFound(msg = 'Cette page n\'existe pas ou n\'est plus disponible.') {
    app.innerHTML = `<div class="empty-state"><div class="big">🧭</div><h2>Page introuvable</h2><p>${esc(msg)}</p><a class="btn btn-primary" href="#/">Retour à l'accueil</a></div>`;
  }

  /* ---------- En-tête, bandeau, maintenance ---------- */
  function renderHeader() {
    const st = Store.settings(), me = Auth.current();
    $('#site-name').textContent = st.siteName;
    $('#auth-slot').innerHTML = me
      ? `<a class="btn btn-primary btn-sm" href="trader.html">Mon espace</a>
         <a class="hdr-user" href="#/trader/${me.id}" title="Mon profil public">${UI.avatar(me, 32)}</a>
         <button class="btn btn-ghost btn-sm" data-logout>Déconnexion</button>`
      : `<a class="btn btn-primary btn-sm" href="#/connexion">Connexion</a>`;
    const mt = $('#maintenance');
    mt.hidden = !st.maintenance;
    mt.textContent = '🛠️ ' + st.maintenanceMessage;
  }

  /* ---------- Composants réutilisables ---------- */
  const perfSeries = rows => {
    const used = new Set();
    return rows.map((s, i) => {
      let color = s.user.color;
      if (used.has(color)) color = CONFIG.palette.find(c => !used.has(c)) || color;
      used.add(color);
      return { name: s.user.name, color, points: s.points.map(p => ({ t: p.t, v: p.perf })) };
    });
  };

  const kpi = (label, value, cls = '', hint = '') =>
    `<div class="kpi"><span>${label}</span><b class="${cls}">${value}</b>${hint ? `<small>${hint}</small>` : ''}</div>`;

  const rankList = (rows, valueFn, empty = 'Aucun trader pour cette période') => rows.length ? `<ol class="rank-list">${rows.map((s, i) => `
      <li><a href="#/trader/${s.user.id}">
        <span class="rank rank-${i + 1}">${i + 1}</span>${UI.avatar(s.user, 34)}
        <span class="rl-name"><b>${esc(s.user.name)}</b><small>${esc(s.user.strategy || s.user.market || 'Trader')} · ${s.trades} trades</small></span>
        <span class="rl-val">${valueFn(s)}</span></a></li>`).join('')}</ol>` : `<p class="muted">${empty}</p>`;

  function tradeCard(t) {
    const u = Store.get('users', t.userId);
    const nCom = Store.where('comments', c => c.tradeId === t.id).length;
    const r = Stats.rMultiple(t);
    return `<article class="trade-card" data-trade="${t.id}" tabindex="0">
      ${t.images?.length
        ? `<div class="tc-img"><img data-img="${t.images[0]}" alt="Capture ${esc(t.symbol)}">${t.images.length > 1 ? `<span class="tc-count">+${t.images.length - 1}</span>` : ''}</div>`
        : `<div class="tc-img tc-noimg ${UI.cls(Stats.netPnl(t))}"><b>${esc(t.symbol)}</b><span>${r != null ? UI.num(r, 1) + ' R' : ''}</span></div>`}
      <div class="tc-body">
        <div class="tc-top">${UI.avatar(u, 24)}<b>${esc(u?.name)}</b><small>${UI.ago(t.date)}</small></div>
        <div class="tc-main"><b>${esc(t.symbol)}</b>${UI.dirTag(t.direction)}<span class="tc-res">${UI.tradeResult(t, u)}</span></div>
        <p class="tc-notes">${esc((t.notes || '').slice(0, 120))}${(t.notes || '').length > 120 ? '…' : ''}</p>
        <div class="tc-foot"><span>${esc(t.setup || '—')}${t.timeframe ? ' · ' + esc(t.timeframe) : ''}</span><span>❤ ${(t.likes || []).length} · 💬 ${nCom}</span></div>
      </div></article>`;
  }

  function battleCard(b) {
    const s = Battles.status(b);
    const res = s === 'upcoming' ? [] : Battles.results(b);
    const users = b.participants.map(id => Store.get('users', id)).filter(Boolean);
    const leader = res[0];
    return `<a class="battle-card status-${s}" href="#/arene/${b.id}">
      <div class="bc-top">${UI.statusTag(s)}<span class="muted small">${Battles.metricLabel[b.metric] || ''}</span></div>
      <h3>${esc(b.title)}</h3>
      <p class="muted">${esc(b.description || '')}</p>
      <div class="avatar-stack">${users.map(u => UI.avatar(u, 30)).join('')}<span class="muted small">${users.length} traders</span></div>
      <div class="bc-foot"><span class="small muted">${UI.dateShort(b.start)} → ${UI.dateShort(b.end)}</span>
        ${leader ? `<span class="small">${s === 'finished' ? '🏆' : '🔥'} <b>${esc(leader.user.name)}</b> <span class="${UI.cls(leader.ret)}">${UI.pct(leader.ret, 1)}</span></span>` : `<span class="small">Début ${UI.ago(b.start).replace('il y a', 'dans')}</span>`}
      </div></a>`;
  }

  /* =================================================================
     ACCUEIL
     ================================================================= */
  function viewHome() {
    const st = Store.settings(), me = Auth.current();
    const traders = Visibility.publicTraders();
    const rows = Stats.ranking(traders, Utils.periodRange(state.homePeriod));
    const byRet = [...rows].sort((a, b) => b.ret - a.ret);
    const byScore = [...rows].sort((a, b) => b.score - a.score);
    const pubTrades = Store.where('trades', Visibility.isTradePublic).sort((a, b) => b.date - a.date);
    const battles = Store.where('battles', Battles.isVisible);
    const live = battles.filter(b => Battles.status(b) === 'live');
    const courses = Store.where('courses', c => c.published).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).slice(0, 3);

    app.innerHTML = `
      <section class="hero">
        <div class="hero-text">
          <span class="eyebrow">Journal · Suivi du capital · Compétition</span>
          <h1>${esc(st.siteName)}</h1>
          <p class="lead">${esc(st.tagline)}</p>
          <div class="hero-cta">
            ${me ? '<a class="btn btn-primary btn-lg" href="trader.html#/nouveau">+ Ajouter un trade</a>' : '<a class="btn btn-primary btn-lg" href="#/connexion">Créer mon journal gratuitement</a>'}
            <a class="btn btn-ghost btn-lg" href="#/arene">⚔️ Entrer dans l'arène</a>
          </div>
        </div>
        <div class="hero-kpis">
          ${kpi('Traders actifs', traders.length)}
          ${kpi('Trades publiés', pubTrades.length)}
          ${kpi('Affrontements', battles.length, '', live.length ? `${live.length} en direct` : '')}
          ${kpi('Formations', Store.where('courses', c => c.published).length)}
        </div>
      </section>

      <section class="card">
        <div class="card-head">
          <div><h2>🏁 Course au capital</h2><p class="muted small">Performance en % des 5 meilleurs traders (dépôts et retraits exclus : comparaison équitable).</p></div>
          <div class="row">${UI.segmented('home-period', Utils.periods, state.homePeriod)}<button class="btn btn-ghost btn-sm" data-replay="home-chart">▶ Rejouer</button></div>
        </div>
        <canvas class="chart chart-lg" id="home-chart"></canvas>
      </section>

      <div class="grid-2">
        <section class="card"><div class="card-head"><h2>🚀 Meilleure progression</h2><a class="small" href="#/classement">Classement complet →</a></div>
          ${rankList(byRet.slice(0, 5), s => `<span class="${UI.cls(s.ret)}">${UI.pct(s.ret, 1)}</span>`)}</section>
        <section class="card"><div class="card-head"><h2>🛡️ Meilleure gestion du capital</h2><span class="small muted" title="Score = Performance − ${st.scoreWeightDD} × Drawdown max">Score ⓘ</span></div>
          ${rankList(byScore.slice(0, 5), s => `<span class="${UI.cls(s.score)}">${UI.num(s.score, 1)}</span><small class="muted"> DD ${UI.num(s.maxDD, 1)} %</small>`)}</section>
      </div>

      ${live.length ? `<section><div class="section-head"><h2>🔥 Affrontements en direct</h2><a href="#/arene">Toute l'arène →</a></div><div class="battle-grid">${live.map(battleCard).join('')}</div></section>` : ''}

      <section>
        <div class="section-head"><h2>📓 Derniers trades publiés</h2><a href="#/journaux">Tous les journaux →</a></div>
        <div class="trade-grid">${pubTrades.slice(0, 6).map(tradeCard).join('') || '<p class="muted">Aucun trade publié.</p>'}</div>
      </section>

      ${courses.length ? `<section><div class="section-head"><h2>🎓 Formations</h2><a href="#/formations">Toutes les formations →</a></div>
        <div class="course-grid">${courses.map(courseCard).join('')}</div></section>` : ''}`;

    const chart = Charts.line($('#home-chart'), { series: perfSeries(byRet.slice(0, 5)), yFmt: v => UI.pct(v, 1), zero: true, endLabels: true });
    if (entering) chart.play(3500);
    $('[data-replay]', app).onclick = () => chart.play(3500);
    UI.bindSegmented(app, 'home-period', v => { state.homePeriod = v; entering = true; render(); });
  }

  /* =================================================================
     CLASSEMENT
     ================================================================= */
  function viewRanking() {
    const st = Store.settings();
    const rows = Stats.ranking(Visibility.publicTraders(), Utils.periodRange(state.rankPeriod));
    const k = state.rankSort, val = v => v === Infinity ? 1e12 : v;
    rows.sort((a, b) => k === 'maxDD' ? a.maxDD - b.maxDD : val(b[k]) - val(a[k]));
    const cols = [['ret', 'Performance'], ['maxDD', 'Drawdown max'], ['score', 'Score gestion'], ['winrate', 'Réussite'], ['profitFactor', 'Profit factor'], ['trades', 'Trades']];

    app.innerHTML = `
      <div class="page-head"><div><h1>🏆 Classement des traders</h1><p class="muted">Cliquez sur une colonne pour trier. Les dépôts/retraits n'influencent pas la performance.</p></div>
        ${UI.segmented('rank-period', Utils.periods, state.rankPeriod)}</div>
      <section class="card no-pad">
        <div class="table-wrap"><table class="table">
          <thead><tr><th>#</th><th>Trader</th>${cols.map(([c, l]) => `<th class="r sortable ${k === c ? 'sorted' : ''}" data-sort="${c}">${l}${k === c ? (c === 'maxDD' ? ' ▲' : ' ▼') : ''}</th>`).join('')}<th class="r">Capital</th></tr></thead>
          <tbody>${rows.map((s, i) => `
            <tr class="clickable" data-href="#/trader/${s.user.id}">
              <td><span class="rank rank-${i + 1}">${i + 1}</span></td>
              <td><div class="user-cell">${UI.avatar(s.user, 30)}<div><b>${esc(s.user.name)}</b><small class="muted">${esc(s.user.strategy || '')} ${s.user.market ? '· ' + esc(s.user.market) : ''}</small></div></div></td>
              <td class="r ${UI.cls(s.ret)}"><b>${UI.pct(s.ret)}</b></td>
              <td class="r down">${UI.num(s.maxDD)} %</td>
              <td class="r ${UI.cls(s.score)}">${UI.num(s.score, 1)}</td>
              <td class="r">${UI.num(s.winrate, 1)} %</td>
              <td class="r">${UI.pf(s.profitFactor)}</td>
              <td class="r">${s.trades}</td>
              <td class="r">${s.user.showAmounts ? UI.money(s.capital, s.user.currency) : '<span class="muted">Privé</span>'}</td>
            </tr>`).join('') || '<tr><td colspan="9" class="empty">Aucun trader public.</td></tr>'}</tbody>
        </table></div>
      </section>
      <section class="card info-card">
        <h3>Comment sont calculés les indicateurs ?</h3>
        <ul>
          <li><b>Performance</b> : rendement composé des trades sur la période, indépendant des dépôts et retraits.</li>
          <li><b>Drawdown max</b> : plus forte baisse du capital depuis un sommet ; plus il est faible, mieux le risque est maîtrisé.</li>
          <li><b>Score gestion</b> = Performance − ${st.scoreWeightDD} × Drawdown max : il récompense la progression <em>régulière</em>.</li>
          <li><b>Profit factor</b> = gains bruts ÷ pertes brutes (supérieur à 1 = rentable).</li>
        </ul>
      </section>`;
    UI.bindSegmented(app, 'rank-period', v => { state.rankPeriod = v; render(); });
    $$('[data-sort]', app).forEach(th => th.onclick = () => { state.rankSort = th.dataset.sort; render(); });
  }

  /* =================================================================
     ARÈNE
     ================================================================= */
  function viewArena() {
    const order = { live: 0, upcoming: 1, finished: 2 };
    const battles = Store.where('battles', Battles.isVisible)
      .sort((a, b) => order[Battles.status(a)] - order[Battles.status(b)] || b.start - a.start);
    const me = Auth.current();
    app.innerHTML = `
      <div class="page-head"><div><h1>⚔️ L'Arène</h1><p class="muted">Des traders s'affrontent sur la gestion et la croissance de leur capital. Qui gère le mieux ? Qui progresse le plus ?</p></div>
        <a class="btn btn-primary" href="${me ? 'trader.html#/defis' : '#/connexion'}">+ Lancer un affrontement</a></div>
      ${['live', 'upcoming', 'finished'].map(s => {
        const list = battles.filter(b => Battles.status(b) === s);
        return list.length ? `<section><h2 class="section-title">${{ live: '🔥 En direct', upcoming: '⏳ À venir', finished: '🏁 Terminés' }[s]}</h2><div class="battle-grid">${list.map(battleCard).join('')}</div></section>` : '';
      }).join('') || '<div class="empty-state"><div class="big">⚔️</div><p>Aucun affrontement pour le moment.</p></div>'}`;
  }

  function viewBattle(id) {
    const b = Store.get('battles', id);
    if (!b || (!Battles.isVisible(b) && !Auth.isAdmin())) return notFound('Affrontement introuvable.');
    const s = Battles.status(b);
    const users = b.participants.map(x => Store.get('users', x)).filter(Boolean);

    if (s === 'upcoming') {
      const days = Math.ceil((b.start - Date.now()) / DAY);
      app.innerHTML = `<a class="back" href="#/arene">← Retour à l'arène</a>
        <section class="card battle-hero"><div>${UI.statusTag(s)}<h1>${esc(b.title)}</h1><p class="muted">${esc(b.description || '')}</p>
          <p>Du <b>${UI.date(b.start)}</b> au <b>${UI.date(b.end)}</b> · Critère : <b>${Battles.metricLabel[b.metric]}</b></p></div>
          <div class="countdown"><b>${days}</b><span>jour${days > 1 ? 's' : ''} avant le départ</span></div></section>
        <section class="card"><h2>Participants</h2><div class="participants">${users.map(u => `<a href="#/trader/${u.id}" class="participant">${UI.avatar(u, 56)}<b>${esc(u.name)}</b><small class="muted">${esc(u.strategy || '')}</small></a>`).join('<span class="vs">VS</span>')}</div></section>`;
      return;
    }

    const res = Battles.results(b);
    if (!res.length) return notFound('Cet affrontement n\'a plus de participants.');
    const bestRet = [...res].sort((a, c) => c.ret - a.ret)[0];
    const bestScore = [...res].sort((a, c) => c.score - a.score)[0];
    const lowDD = [...res].sort((a, c) => a.maxDD - c.maxDD)[0];
    const key = b.metric === 'score' ? 'score' : 'ret';
    const fmtKey = r => key === 'score' ? UI.num(r.score, 1) + ' pts' : UI.pct(r.ret, 1);
    const podium = res.slice(0, 3);

    app.innerHTML = `
      <a class="back" href="#/arene">← Retour à l'arène</a>
      <section class="card battle-hero">
        <div>${UI.statusTag(s)}<h1>${esc(b.title)}</h1><p class="muted">${esc(b.description || '')}</p>
          <p class="small">Du <b>${UI.date(b.start)}</b> au <b>${UI.date(b.end)}</b> · Classement : <b>${Battles.metricLabel[b.metric]}</b></p></div>
        <div class="podium">${[1, 0, 2].map(i => podium[i] ? `
          <a class="podium-step p${i + 1}" href="#/trader/${podium[i].user.id}">
            ${i === 0 ? '<span class="crown">👑</span>' : ''}${UI.avatar(podium[i].user, i === 0 ? 64 : 50)}
            <b>${esc(podium[i].user.name)}</b><span class="${UI.cls(podium[i][key])}">${fmtKey(podium[i])}</span>
            <div class="step">${i + 1}</div></a>` : '').join('')}</div>
      </section>

      <section class="card">
        <div class="card-head"><div><h2>📈 La course</h2><p class="muted small">Performance de chaque trader depuis le début de l'affrontement (en %).</p></div>
          <button class="btn btn-primary btn-sm" id="replay">▶ Rejouer la course</button></div>
        <canvas class="chart chart-xl" id="battle-chart"></canvas>
      </section>

      <div class="awards">
        <div class="award"><span class="aw-icon">🚀</span><div><small>Meilleure progression</small><b>${esc(bestRet.user.name)}</b><span class="${UI.cls(bestRet.ret)}">${UI.pct(bestRet.ret)}</span></div></div>
        <div class="award"><span class="aw-icon">🛡️</span><div><small>Meilleure gestion du capital</small><b>${esc(bestScore.user.name)}</b><span>Score ${UI.num(bestScore.score, 1)}</span></div></div>
        <div class="award"><span class="aw-icon">🧊</span><div><small>Drawdown le plus faible</small><b>${esc(lowDD.user.name)}</b><span>${UI.num(lowDD.maxDD)} %</span></div></div>
      </div>

      <section class="card no-pad"><div class="table-wrap"><table class="table">
        <thead><tr><th>#</th><th>Trader</th><th class="r">Performance</th><th class="r">Drawdown max</th><th class="r">Score</th><th class="r">Réussite</th><th class="r">Profit factor</th><th class="r">Trades</th></tr></thead>
        <tbody>${res.map((r, i) => `<tr class="clickable" data-href="#/trader/${r.user.id}">
          <td><span class="rank rank-${i + 1}">${i + 1}</span></td>
          <td><div class="user-cell">${UI.avatar(r.user, 28)}<b>${esc(r.user.name)}</b></div></td>
          <td class="r ${UI.cls(r.ret)}"><b>${UI.pct(r.ret)}</b></td><td class="r down">${UI.num(r.maxDD)} %</td>
          <td class="r ${UI.cls(r.score)}">${UI.num(r.score, 1)}</td><td class="r">${UI.num(r.winrate, 1)} %</td>
          <td class="r">${UI.pf(r.profitFactor)}</td><td class="r">${r.trades}</td></tr>`).join('')}</tbody>
      </table></div></section>`;

    const chart = Charts.line($('#battle-chart'), { series: perfSeries(res), yFmt: v => UI.pct(v, 1), zero: true, endLabels: true });
    if (entering) chart.play(6000);
    $('#replay').onclick = () => chart.play(6000);
  }

  /* =================================================================
     JOURNAUX PUBLICS
     ================================================================= */
  function viewFeed() {
    const f = state.feed;
    f.limit = f.limit || Store.settings().feedPageSize;
    app.innerHTML = `
      <div class="page-head"><div><h1>📓 Journaux des traders</h1><p class="muted">Analyses, captures d'écran et leçons partagées par la communauté.</p></div></div>
      <div class="filters card">
        <input class="input" id="f-q" placeholder="🔍 Symbole ou trader…" value="${esc(f.q)}">
        <select class="input" id="f-dir"><option value="">Achat & vente</option><option value="long">Achat</option><option value="short">Vente</option></select>
        <select class="input" id="f-res"><option value="">Tous les résultats</option><option value="win">Gagnants</option><option value="loss">Perdants</option></select>
        <select class="input" id="f-setup"><option value="">Tous les setups</option>${CONFIG.setups.map(s => `<option>${s}</option>`).join('')}</select>
        <select class="input" id="f-sort"><option value="recent">Plus récents</option><option value="likes">Plus aimés</option><option value="best">Meilleurs résultats</option></select>
      </div>
      <div id="feed-grid"></div>`;
    $('#f-dir').value = f.dir; $('#f-res').value = f.res; $('#f-setup').value = f.setup; $('#f-sort').value = f.sort;
    const upd = () => { f.q = $('#f-q').value; f.dir = $('#f-dir').value; f.res = $('#f-res').value; f.setup = $('#f-setup').value; f.sort = $('#f-sort').value; f.limit = Store.settings().feedPageSize; renderFeedGrid(); };
    $('#f-q').addEventListener('input', debounce(upd, 200));
    ['#f-dir', '#f-res', '#f-setup', '#f-sort'].forEach(s => $(s).addEventListener('change', upd));
    renderFeedGrid();
  }

  function renderFeedGrid() {
    const f = state.feed, q = f.q.trim().toLowerCase();
    let list = Store.where('trades', Visibility.isTradePublic).filter(t => {
      const u = Store.get('users', t.userId), n = Stats.netPnl(t);
      return (!q || t.symbol.toLowerCase().includes(q) || u.name.toLowerCase().includes(q))
        && (!f.dir || t.direction === f.dir) && (!f.setup || t.setup === f.setup)
        && (!f.res || (f.res === 'win' ? n > 0 : n < 0));
    });
    const sorters = {
      recent: (a, b) => b.date - a.date,
      likes: (a, b) => (b.likes?.length || 0) - (a.likes?.length || 0) || b.date - a.date,
      best: (a, b) => (Stats.compute(b.userId).tradePct[b.id] || 0) - (Stats.compute(a.userId).tradePct[a.id] || 0),
    };
    list.sort(sorters[f.sort]);
    const grid = $('#feed-grid');
    grid.innerHTML = list.length
      ? `<p class="muted small">${list.length} trade(s)</p><div class="trade-grid">${list.slice(0, f.limit).map(tradeCard).join('')}</div>
         ${list.length > f.limit ? '<div class="center"><button class="btn btn-ghost" id="more">Charger plus</button></div>' : ''}`
      : '<div class="empty-state"><p>Aucun trade ne correspond à ces filtres.</p></div>';
    $('#more')?.addEventListener('click', () => { f.limit += Store.settings().feedPageSize; renderFeedGrid(); });
    Images.hydrate(grid);
  }

  /* =================================================================
     PROFIL PUBLIC
     ================================================================= */
  function viewProfile(id) {
    const u = Store.get('users', id), me = Auth.current();
    const isMe = me && me.id === id;
    if (!u || (!Visibility.isTraderPublic(u) && !isMe && !Auth.isAdmin())) return notFound('Ce profil est privé ou n\'existe pas.');
    const s = Stats.compute(id, Utils.periodRange(state.profilePeriod));
    const showAmt = u.showAmounts || isMe;
    const mode = showAmt ? state.profileMode : 'perf';
    const trades = Store.where('trades', t => t.userId === id && (isMe || Visibility.isTradePublic(t))).sort((a, b) => b.date - a.date);
    const battles = Store.where('battles', b => Battles.isVisible(b) && b.participants.includes(id));
    const setups = Object.entries(s.bySetup).sort((a, b) => b[1].pnl - a[1].pnl);

    app.innerHTML = `
      <section class="card profile-hero">
        ${UI.avatar(u, 84)}
        <div class="ph-info"><h1>${esc(u.name)} ${u.role === 'admin' ? '<span class="tag">Admin</span>' : ''}</h1>
          <p class="muted">${esc([u.strategy, u.market].filter(Boolean).join(' · ') || 'Trader')} · Membre depuis ${UI.date(u.createdAt)}</p>
          ${u.bio ? `<p>${esc(u.bio)}</p>` : ''}
          ${!u.public ? '<p class="tag">🔒 Profil privé (visible par vous uniquement)</p>' : ''}</div>
        ${isMe ? '<a class="btn btn-ghost" href="trader.html#/reglages">Modifier mon profil</a>' : ''}
      </section>
      <div class="page-head"><h2>Statistiques</h2>${UI.segmented('profile-period', Utils.periods, state.profilePeriod)}</div>
      <div class="kpis">
        ${kpi('Performance', UI.pct(s.ret), UI.cls(s.ret))}
        ${showAmt ? kpi('Capital', UI.money(s.capital, u.currency)) : ''}
        ${kpi('Drawdown max', UI.num(s.maxDD) + ' %', 'down')}
        ${kpi('Score gestion', UI.num(s.score, 1), UI.cls(s.score))}
        ${kpi('Taux de réussite', UI.num(s.winrate, 1) + ' %')}
        ${kpi('Profit factor', UI.pf(s.profitFactor))}
        ${kpi('Trades', s.trades)}
      </div>
      <section class="card">
        <div class="card-head"><h2>📈 Progression du capital</h2>${showAmt ? UI.segmented('profile-mode', [['capital', 'Capital'], ['perf', 'Performance %']], mode) : '<span class="muted small">Montants masqués par le trader</span>'}</div>
        <canvas class="chart chart-lg" id="profile-chart"></canvas>
      </section>
      <div class="grid-2">
        <section class="card"><h2>Résultats par setup</h2><canvas class="chart" id="setup-chart" style="height:${Math.max(120, setups.length * 34)}px"></canvas></section>
        <section class="card"><h2>⚔️ Affrontements</h2>${battles.length ? `<ul class="simple-list">${battles.map(b => `<li><a href="#/arene/${b.id}">${esc(b.title)}</a> ${UI.statusTag(Battles.status(b))}</li>`).join('')}</ul>` : '<p class="muted">Aucun affrontement.</p>'}</section>
      </div>
      <section><div class="section-head"><h2>📓 Journal ${isMe ? '' : 'public'} (${trades.length})</h2></div>
        <div class="trade-grid">${trades.slice(0, 12).map(tradeCard).join('') || '<p class="muted">Aucun trade publié.</p>'}</div></section>`;

    Charts.line($('#profile-chart'), {
      series: [{ name: u.name, color: u.color, points: s.points.map(p => ({ t: p.t, v: mode === 'perf' ? p.perf : p.capital })) }],
      yFmt: mode === 'perf' ? v => UI.pct(v, 1) : v => UI.money(v, u.currency), area: true, zero: mode === 'perf',
    });
    Charts.bars($('#setup-chart'), {
      items: setups.map(([k, v]) => ({ label: k, v: showAmt ? v.pnl : v.wins / v.n * 100 - 50, extra: `${v.n} trades` })),
      fmt: showAmt ? v => UI.signedMoney(v, u.currency) : v => `${UI.num(v + 50, 0)} % réussite`,
    });
    UI.bindSegmented(app, 'profile-period', v => { state.profilePeriod = v; render(); });
    UI.bindSegmented(app, 'profile-mode', v => { state.profileMode = v; render(); });
  }

  /* =================================================================
     FORMATIONS
     ================================================================= */
  function courseCard(c) {
    const me = Auth.current(), done = me?.completedCourses?.includes(c.id);
    return `<a class="course-card" href="#/formations/${c.id}">
      <div class="cc-top"><span class="tag">${esc(c.category || 'Formation')}</span>${c.membersOnly ? '<span class="tag">🔒 Membres</span>' : ''}${done ? '<span class="tag tag-long">✓ Terminé</span>' : ''}</div>
      <h3>${esc(c.title)}</h3><p class="muted">${esc(c.description || '')}</p>
      <div class="cc-foot small muted"><span>${esc(c.level || '')}</span><span>${c.videoUrl ? '🎬 Vidéo · ' : ''}${c.duration ? c.duration + ' min' : ''}</span></div></a>`;
  }

  function viewCourses() {
    const f = state.courses;
    const all = Store.where('courses', c => c.published).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    const list = all.filter(c => (!f.cat || c.category === f.cat) && (!f.level || c.level === f.level));
    const cats = [...new Set(all.map(c => c.category).filter(Boolean))];
    const me = Auth.current();
    const done = me ? all.filter(c => me.completedCourses?.includes(c.id)).length : 0;
    app.innerHTML = `
      <div class="page-head"><div><h1>🎓 Formations</h1><p class="muted">Apprenez à gérer votre risque, votre psychologie et votre journal.</p></div>
        ${me ? `<div class="progress-box"><span class="small">Votre progression : ${done}/${all.length}</span><div class="progress"><i style="width:${all.length ? done / all.length * 100 : 0}%"></i></div></div>` : ''}</div>
      <div class="filters card">
        ${UI.segmented('course-cat', [['', 'Toutes'], ...cats.map(c => [c, c])], f.cat)}
        <select class="input" id="c-level"><option value="">Tous niveaux</option>${CONFIG.courseLevels.map(l => `<option ${l === f.level ? 'selected' : ''}>${l}</option>`).join('')}</select>
      </div>
      <div class="course-grid">${list.map(courseCard).join('') || '<p class="muted">Aucune formation dans cette catégorie.</p>'}</div>`;
    UI.bindSegmented(app, 'course-cat', v => { f.cat = v; render(); });
    $('#c-level').onchange = e => { f.level = e.target.value; render(); };
  }

  function viewCourse(id) {
    const c = Store.get('courses', id), me = Auth.current();
    if (!c || (!c.published && !Auth.isAdmin())) return notFound('Formation introuvable.');
    const locked = c.membersOnly && !me;
    const done = me?.completedCourses?.includes(id);
    const emb = Utils.embedUrl(c.videoUrl);
    const others = Store.where('courses', x => x.published && x.id !== id).slice(0, 4);
    const media = !emb ? '' : emb.kind === 'iframe'
      ? `<div class="video"><iframe src="${esc(emb.src)}" title="${esc(c.title)}" allow="accelerometer; encrypted-media; picture-in-picture; fullscreen" allowfullscreen loading="lazy"></iframe></div>`
      : emb.kind === 'video' ? `<div class="video"><video src="${esc(emb.src)}" controls preload="metadata"></video></div>`
      : `<p><a class="btn btn-ghost" href="${esc(emb.src)}" target="_blank" rel="noopener">▶ Ouvrir la vidéo</a></p>`;
    app.innerHTML = `
      <a class="back" href="#/formations">← Toutes les formations</a>
      <div class="course-layout">
        <article class="card course-body">
          <div class="cc-top"><span class="tag">${esc(c.category || '')}</span><span class="tag">${esc(c.level || '')}</span>${c.duration ? `<span class="tag">⏱ ${c.duration} min</span>` : ''}</div>
          <h1>${esc(c.title)}</h1><p class="lead">${esc(c.description || '')}</p>
          ${locked ? `<div class="locked"><div class="big">🔒</div><h3>Formation réservée aux membres</h3><p>Connectez-vous gratuitement (sans mot de passe) pour y accéder.</p><a class="btn btn-primary" href="#/connexion">Se connecter</a></div>`
            : `${media}<div class="prose">${esc(c.content || '').split(/\n{2,}/).map(p => `<p>${p.replace(/\n/g, '<br>')}</p>`).join('')}</div>
               ${me ? `<button class="btn ${done ? 'btn-ghost' : 'btn-primary'}" id="toggle-done">${done ? '✓ Terminé — marquer comme non lu' : 'Marquer comme terminé'}</button>` : ''}`}
        </article>
        <aside class="card"><h3>À suivre</h3><ul class="simple-list">${others.map(o => `<li><a href="#/formations/${o.id}">${esc(o.title)}</a><small class="muted">${esc(o.level || '')}</small></li>`).join('')}</ul></aside>
      </div>`;
    $('#toggle-done')?.addEventListener('click', () => {
      const set = new Set(me.completedCourses || []);
      done ? set.delete(id) : set.add(id);
      Store.update('users', me.id, { completedCourses: [...set] });
      UI.toast(done ? 'Formation marquée comme non lue' : 'Bravo, formation terminée ! 🎉', 'ok');
      render();
    });
  }

  /* =================================================================
     CONNEXION SANS MOT DE PASSE
     ================================================================= */
  function viewLogin() {
    const me = Auth.current(), L = state.login;
    if (me) {
      app.innerHTML = `<div class="auth-box card"><h1>Vous êtes connecté</h1><p>${UI.avatar(me, 40)} ${esc(me.name)} (${esc(me.email)})</p><a class="btn btn-primary" href="trader.html">Aller dans mon espace</a></div>`;
      return;
    }
    if (L.step === 'email') {
      app.innerHTML = `
        <div class="auth-box card">
          <h1>Connexion</h1>
          <p class="muted">Pas de mot de passe : saisissez votre e-mail, vous recevrez un <b>code à usage unique</b>. Si vous n'avez pas de compte, il sera créé automatiquement.</p>
          <form id="login-form" class="form">
            <label class="field"><span>Adresse e-mail</span><input class="input" type="email" name="email" required autocomplete="email" placeholder="vous@exemple.com" value="${esc(L.email)}"></label>
            ${Backend.remote ? '' : `<label class="check"><input type="checkbox" name="remember" ${L.remember ? 'checked' : ''}> Rester connecté ${CONFIG.sessionDays} jours</label>`}
            <button class="btn btn-primary btn-lg btn-block">Recevoir mon code</button>
          </form>
          ${Backend.remote ? '<div class="row between small" style="margin-top:14px"><div id="google-btn"></div></div><p class="small muted" style="margin-top:8px">ou continuez avec votre compte Google (sans mot de passe).</p>' : ''}
          ${Backend.remote ? '' : `<div class="demo-accounts"><p class="small muted">Mode démo (données dans ce navigateur) : comptes d'essai</p>
            ${['admin@tradearena.local', 'alex@demo.local', 'sarah@demo.local', 'moussa@demo.local'].map(e => `<button class="chip" data-demo="${e}">${e}</button>`).join('')}</div>`}
        </div>`;
      $$('[data-demo]', app).forEach(b => b.onclick = () => { $('[name=email]', app).value = b.dataset.demo; });

      /* ---------- Google Sign-In ---------- */
      if (Backend.remote && CONFIG.googleClientId && !CONFIG.googleClientId.includes('VOTRE_GOOGLE_CLIENT_ID')) {
        const initGoogle = (essais = 0) => {
          const zone = document.getElementById('google-btn');
          if (!zone) return;                          // l'utilisateur a quitté la page
          if (!window.google?.accounts?.id) {         // script Google pas encore chargé
            if (essais < 50) setTimeout(() => initGoogle(essais + 1), 100);
            else zone.textContent = 'Bouton Google indisponible : rechargez la page.';
            return;
          }
          google.accounts.id.initialize({
          client_id: CONFIG.googleClientId,
          callback: async ({ credential }) => {
            try {
              const r = await Backend.api('auth/google', { method: 'POST', body: { credential } });
              await Store.reload();
              state.login = { step: 'email', email: '', code: '', remember: true };
              location.href = r.isNew ? 'trader.html#/reglages?bienvenue=1' : r.user.role === 'admin' ? 'trader.html#/admin' : 'trader.html';
            } catch (err) { UI.toast('Connexion Google échouée : ' + err.message, 'err', 6000); }
          },
        });
        google.accounts.id.renderButton(zone, {
          theme: 'outline',
          size: 'large',
          width: Math.min(zone.parentElement.clientWidth || 320, 400),
          logo_alignment: 'center',
          text: 'signin_with',
        });
        };
        initGoogle();
      }
      $('#login-form').onsubmit = async e => {
        e.preventDefault();
        const btn = $('button.btn-primary', e.target);
        L.email = e.target.email.value; L.remember = e.target.remember ? e.target.remember.checked : true;
        btn.disabled = true; btn.textContent = 'Envoi du code…';
        try { L.code = await Auth.requestCode(L.email); L.step = 'code'; render(); }
        catch (err) { UI.toast(err.message, 'err', 6000); btn.disabled = false; btn.textContent = 'Recevoir mon code'; }
      };
    } else {
      app.innerHTML = `
        <div class="auth-box card">
          <h1>Saisissez votre code</h1>
          <p class="muted">Un code a été envoyé à <b>${esc(L.email)}</b>. Il est valable quelques minutes.</p>
          ${L.code
            ? `<div class="demo-inbox"><span class="small">📬 Boîte de réception de démonstration</span><p>Votre code TradeArena : <b class="otp">${esc(L.code)}</b></p><small class="muted">${Backend.remote ? '⚠️ Mode test serveur (OTP_DEV_MODE) : désactivez-le avant d\'ouvrir le site au public.' : 'Mode démo : une fois en ligne, ce code est envoyé par e-mail et n\'apparaît jamais ici.'}</small></div>`
            : `<div class="demo-inbox"><span class="small">📬 Consultez votre boîte mail</span><p class="small">Copiez le code reçu (pensez à regarder dans les courriers indésirables).</p></div>`}
          <form id="code-form" class="form">
            <input class="input otp-input" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="10" placeholder="••••••" required>
            <button class="btn btn-primary btn-lg btn-block">Se connecter</button>
          </form>
          <div class="row between small"><button class="link" id="resend">Renvoyer un code</button><button class="link" id="change">Changer d'adresse</button></div>
        </div>`;
      $('#code-form').onsubmit = async e => {
        e.preventDefault();
        const btn = $('button', e.target);
        btn.disabled = true; btn.textContent = 'Vérification…';
        try {
          const { user, isNew } = await Auth.verify(L.email, e.target.code.value, L.remember);
          Store.log('Connexion', user.email);
          await Store.flush();
          state.login = { step: 'email', email: '', code: '', remember: true };
          location.href = isNew ? 'trader.html#/reglages?bienvenue=1' : user.role === 'admin' ? 'trader.html#/admin' : 'trader.html';
        } catch (err) { UI.toast(err.message, 'err', 6000); btn.disabled = false; btn.textContent = 'Se connecter'; }
      };
      $('#resend').onclick = async () => { try { L.code = await Auth.requestCode(L.email); UI.toast('Nouveau code envoyé', 'ok'); render(); } catch (err) { UI.toast(err.message, 'err', 6000); } };
      $('#change').onclick = () => { L.step = 'email'; render(); };
      $('[name=code]', app).focus();
    }
  }

  /* =================================================================
     ÉVÉNEMENTS GLOBAUX
     ================================================================= */
  function bindGlobal() {
    window.addEventListener('hashchange', () => { entering = true; $('#site-nav').classList.remove('open'); render(); window.scrollTo(0, 0); });

    // Rechargement dynamique : nouvelles données → nouveau rendu (sauf saisie en cours)
    window.addEventListener('store:change', debounce(() => {
      const a = document.activeElement;
      if (currentNav === 'login' || document.body.classList.contains('modal-open') || (a && /INPUT|TEXTAREA|SELECT/.test(a.tagName))) return;
      const y = window.scrollY; render(); window.scrollTo(0, y); Ticker.mount($('#ticker'));
    }, 400));

    document.addEventListener('click', e => {
      const tr = e.target.closest('[data-trade]');
      if (tr) return UI.tradeDetail(tr.dataset.trade);
      const row = e.target.closest('[data-href]');
      if (row) return location.hash = row.dataset.href;
      if (e.target.closest('[data-logout]')) (async () => {
        Store.log('Déconnexion'); await Store.flush(); await Auth.logout();
        UI.toast('Vous êtes déconnecté'); render();
      })();
    });
    document.addEventListener('keydown', e => {
      if (e.key === 'Enter' && e.target.matches('[data-trade]')) UI.tradeDetail(e.target.dataset.trade);
    });
    $('#nav-toggle').onclick = () => $('#site-nav').classList.toggle('open');
  }

  function start() {
    $('#year').textContent = new Date().getFullYear();
    bindGlobal();
    Ticker.mount($('#ticker'));
    render();
  }
  return { start, render };
})();

// Démarrage quand les données (API Neon ou navigateur) sont chargées
Ready.then(Site.start).catch(err => UI.fatal($('#app'), err));
