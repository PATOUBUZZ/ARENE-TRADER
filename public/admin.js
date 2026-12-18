/* =====================================================================
   admin.js — INTERFACE ADMINISTRATEUR de TradeArena
   ---------------------------------------------------------------------
   Chargé par trader.html APRÈS trader.js. Ajoute un groupe
   « Administration » au menu, visible uniquement pour le rôle admin.

   Pages :
     #/admin               Vue d'ensemble (KPI, validations en attente, activité)
     #/admin/utilisateurs  Comptes : valider, suspendre, promouvoir, supprimer
     #/admin/moderation    Trades publics & commentaires : masquer / supprimer
     #/admin/formations    Formations en ligne : créer, modifier, ordonner, publier
     #/admin/affrontements Affrontements : créer, valider, modifier, supprimer
     #/admin/bandeau       Bandeau défilant : cours affichés + annonces
     #/admin/reglages      Réglages du site (inscriptions, maintenance, score…)
     #/admin/donnees       Sauvegarde / restauration / réinitialisation + journal d'activité

   🔒 En ligne, CHAQUE action admin est revérifiée par le serveur
   (src/rules.js : rôle admin issu de la variable ADMIN_EMAILS ou de la
   base). Masquer ce menu ne suffirait pas à protéger les données.
   En mode démo, la protection est faite côté navigateur.
   Dépend de : configs.js, trader.js (App, kpi)
   ===================================================================== */
'use strict';

(() => {
  const esc = UI.esc;
  const A = { userQ: '', userStatus: '', modTab: 'trades', modQ: '', logQ: '' };
  const userName = id => Store.get('users', id)?.name || '—';

  /** Supprime un utilisateur et toutes ses données */
  async function purgeUser(id) {
    if (Backend.remote) {
      // Serveur : supprime le compte (cascade SQL sur trades, capital, commentaires,
      // sessions), le retire des affrontements (trigger) et efface ses captures R2.
      await Store.flush();
      try { await Backend.api('admin/users/' + encodeURIComponent(id), { method: 'DELETE' }); }
      catch (err) { return UI.toast('Suppression impossible : ' + err.message, 'err', 6000); }
      await Store.reload();
      return;
    }
    purgeLocalUser(id);
  }

  /* ===================================================================
     VUE D'ENSEMBLE
     =================================================================== */
  function viewHome(view) {
    const users = Store.all('users'), trades = Store.all('trades');
    const pending = users.filter(u => u.status === 'pending');
    const pendingBattles = Store.where('battles', b => b.approved === false);
    const active7 = users.filter(u => u.lastLogin > Date.now() - 7 * DAY).length;
    const pub = trades.filter(t => t.public);
    const withImg = trades.filter(t => t.images?.length).length;

    // Courbes cumulées : inscriptions et trades
    const cumul = (list, key) => { let n = 0; return list.map(x => x[key]).sort((a, b) => a - b).map(t => ({ t, v: ++n })); };

    view.innerHTML = `
      <div class="kpis">
        ${kpi('Utilisateurs', users.length, '', `${active7} actifs sur 7 j`)}
        ${kpi('En attente', pending.length, pending.length ? 'down' : '', 'comptes à valider')}
        ${kpi('Suspendus', users.filter(u => u.status === 'banned').length)}
        ${kpi('Trades', trades.length, '', `${pub.length} publics`)}
        ${kpi('Avec captures', withImg)}
        ${kpi('Commentaires', Store.all('comments').length)}
        ${kpi('Affrontements', Store.all('battles').length, '', pendingBattles.length ? `${pendingBattles.length} à valider` : '')}
        ${kpi('Base de données', Backend.remote ? 'Neon' : 'Navigateur', '', Backend.remote ? 'PostgreSQL partagé' : `démo · ${Store.sizeKB()} Ko`)}
      </div>
      <section class="card"><h2>📈 Croissance de la plateforme</h2>
        <canvas class="chart" id="growth"></canvas></section>
      <div class="grid-2">
        <section class="card"><h2>⏳ À valider</h2>
          ${pending.length || pendingBattles.length ? `<ul class="simple-list">
            ${pending.map(u => `<li><span class="user-cell">${UI.avatar(u, 28)}<span><b>${esc(u.name)}</b><small class="muted">${esc(u.email)}</small></span></span>
              <span class="row"><button class="btn btn-success btn-sm" data-approve="${u.id}">Valider</button><button class="btn btn-danger btn-sm" data-refuse="${u.id}">Refuser</button></span></li>`).join('')}
            ${pendingBattles.map(b => `<li><span>⚔️ <b>${esc(b.title)}</b><small class="muted"> par ${esc(userName(b.createdBy))}</small></span>
              <span class="row"><button class="btn btn-success btn-sm" data-approveb="${b.id}">Publier</button><button class="btn btn-danger btn-sm" data-refuseb="${b.id}">Refuser</button></span></li>`).join('')}
          </ul>` : '<p class="muted">Rien à valider 🎉</p>'}</section>
        <section class="card"><div class="card-head"><h2>🕑 Activité récente</h2><a class="small" href="#/admin/donnees">Tout voir →</a></div>
          <ul class="activity">${Store.all('logs').slice(0, 10).map(l => `<li><b>${esc(l.action)}</b> <span class="muted">${esc(l.detail)}</span><small>${esc(userName(l.userId))} · ${UI.ago(l.createdAt)}</small></li>`).join('') || '<li class="muted">Aucune activité.</li>'}</ul></section>
      </div>`;

    Charts.line($('#growth', view), {
      series: [
        { name: 'Utilisateurs', color: '#4c8dff', points: cumul(users, 'createdAt') },
        { name: 'Trades (÷10)', color: '#16c784', points: cumul(trades, 'date').map(p => ({ t: p.t, v: p.v / 10 })) },
      ], yFmt: v => UI.num(v, 0), endLabels: true,
    });

    view.addEventListener('click', async e => {
      const t = e.target.closest('button'); if (!t) return;
      const d = t.dataset;
      if (d.approve) { Store.update('users', d.approve, { status: 'active' }); Store.log('Compte validé', userName(d.approve)); UI.toast('Compte validé', 'ok'); }
      else if (d.refuse && await UI.confirm('Refuser et supprimer cette demande ?', { danger: true, ok: 'Refuser' })) { Store.log('Compte refusé', userName(d.refuse)); await purgeUser(d.refuse); }
      else if (d.approveb) { Store.update('battles', d.approveb, { approved: true }); Store.log('Affrontement publié'); UI.toast('Affrontement publié', 'ok'); }
      else if (d.refuseb && await UI.confirm('Refuser cet affrontement ?', { danger: true, ok: 'Refuser' })) Store.remove('battles', d.refuseb);
    });
  }

  /* ===================================================================
     UTILISATEURS
     =================================================================== */
  function viewUsers(view) {
    const me = App.me();
    view.innerHTML = `
      <div class="filters card">
        <input class="input" id="u-q" placeholder="🔍 Nom ou e-mail…" value="${esc(A.userQ)}">
        <select class="input" id="u-status"><option value="">Tous les statuts</option><option value="active">Actifs</option><option value="pending">En attente</option><option value="banned">Suspendus</option></select>
        <button class="btn btn-primary btn-sm" id="u-add">+ Inviter un utilisateur</button>
      </div>
      <section class="card no-pad"><div class="table-wrap" id="u-table"></div></section>`;
    $('#u-status', view).value = A.userStatus;

    const draw = () => {
      const q = A.userQ.trim().toLowerCase();
      const list = Store.where('users', u => (!q || (u.name + ' ' + u.email).toLowerCase().includes(q)) && (!A.userStatus || u.status === A.userStatus))
        .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      const st = { active: 'Actif', pending: 'En attente', banned: 'Suspendu' };
      $('#u-table', view).innerHTML = `<table class="table"><thead><tr><th>Utilisateur</th><th>Rôle</th><th>Statut</th><th class="r">Trades</th><th class="r">Performance</th><th>Dernière connexion</th><th>Inscrit le</th><th class="r">Actions</th></tr></thead><tbody>
        ${list.map(u => { const s = Stats.compute(u.id), self = u.id === me.id; return `<tr>
          <td><div class="user-cell">${UI.avatar(u, 32)}<div><b>${esc(u.name)}</b><small class="muted">${esc(u.email)}</small></div></div></td>
          <td>${u.role === 'admin' ? '<span class="tag">👑 Admin</span>' : '<span class="tag">Trader</span>'}</td>
          <td><span class="tag tag-${u.status}">${st[u.status]}</span>${u.public ? '' : ' <span class="tag">🔒</span>'}</td>
          <td class="r">${s.trades}</td><td class="r ${UI.cls(s.ret)}">${UI.pct(s.ret, 1)}</td>
          <td>${u.lastLogin ? UI.ago(u.lastLogin) : '<span class="muted">Jamais</span>'}</td><td>${UI.date(u.createdAt)}</td>
          <td class="r"><div class="row nowrap end">
            <a class="btn btn-ghost btn-sm" href="index.html#/trader/${u.id}" title="Profil">👁</a>
            ${u.status === 'pending' ? `<button class="btn btn-success btn-sm" data-act="approve" data-id="${u.id}">Valider</button>` : ''}
            ${!self && u.status === 'active' ? `<button class="btn btn-ghost btn-sm" data-act="ban" data-id="${u.id}">Suspendre</button>` : ''}
            ${u.status === 'banned' ? `<button class="btn btn-success btn-sm" data-act="unban" data-id="${u.id}">Réactiver</button>` : ''}
            ${!self ? `<button class="btn btn-ghost btn-sm" data-act="role" data-id="${u.id}">${u.role === 'admin' ? 'Retirer admin' : 'Rendre admin'}</button>` : ''}
            ${!self ? `<button class="btn btn-danger btn-sm" data-act="delete" data-id="${u.id}" title="Supprimer">🗑</button>` : ''}
          </div></td></tr>`; }).join('') || '<tr><td colspan="8" class="empty">Aucun utilisateur.</td></tr>'}
      </tbody></table>`;
    };

    $('#u-q', view).addEventListener('input', debounce(e => { A.userQ = e.target.value; draw(); }, 200));
    $('#u-status', view).onchange = e => { A.userStatus = e.target.value; draw(); };
    $('#u-add', view).onclick = () => {
      const m = UI.modal({ title: 'Inviter un utilisateur', body: `<form class="form" id="inv">
        <label class="field"><span>E-mail</span><input name="email" type="email" required></label>
        <label class="field"><span>Nom</span><input name="name" required></label>
        <label class="field"><span>Rôle</span><select name="role"><option value="trader">Trader</option><option value="admin">Administrateur</option></select></label>
        <p class="small muted">Le compte est créé directement actif. L'utilisateur se connecte avec son e-mail et un code (aucun mot de passe).</p>
        <div class="modal-actions"><button type="button" class="btn btn-ghost" data-close>Annuler</button><button class="btn btn-primary">Créer le compte</button></div></form>` });
      $('#inv', m.el).onsubmit = e => {
        e.preventDefault();
        const email = Auth.normalize(e.target.email.value);
        if (!Auth.validEmail(email)) return UI.toast('E-mail invalide', 'err');
        if (Store.all('users').some(u => u.email === email)) return UI.toast('Cet e-mail existe déjà', 'err');
        Store.insert('users', Auth.newUser(email, { name: e.target.name.value.trim(), role: e.target.role.value, status: 'active' }));
        Store.log('Utilisateur créé', email); m.close(); UI.toast('Compte créé', 'ok'); draw();
      };
    };
    view.addEventListener('click', async e => {
      const b = e.target.closest('[data-act]'); if (!b) return;
      const id = b.dataset.id, u = Store.get('users', id); if (!u) return;
      switch (b.dataset.act) {
        case 'approve': Store.update('users', id, { status: 'active' }); Store.log('Compte validé', u.email); break;
        case 'ban': if (await UI.confirm(`Suspendre ${u.name} ? Son profil et ses trades seront masqués.`, { danger: true, ok: 'Suspendre' })) { Store.update('users', id, { status: 'banned' }); Store.log('Compte suspendu', u.email); } break;
        case 'unban': Store.update('users', id, { status: 'active' }); Store.log('Compte réactivé', u.email); break;
        case 'role': Store.update('users', id, { role: u.role === 'admin' ? 'trader' : 'admin' }); Store.log('Rôle modifié', `${u.email} → ${u.role === 'admin' ? 'trader' : 'admin'}`); break;
        case 'delete': if (await UI.confirm(`Supprimer définitivement ${u.name} et toutes ses données ?`, { danger: true, ok: 'Supprimer' })) { Store.log('Compte supprimé', u.email); await purgeUser(id); } break;
      }
      draw();
    });
    draw();
  }

  /* ===================================================================
     MODÉRATION
     =================================================================== */
  function viewModeration(view) {
    view.innerHTML = `
      <div class="filters card">${UI.segmented('mod-tab', [['trades', '📓 Trades publics'], ['comments', '💬 Commentaires']], A.modTab)}
        <input class="input" id="m-q" placeholder="🔍 Rechercher…" value="${esc(A.modQ)}"></div>
      <section class="card no-pad"><div class="table-wrap" id="m-table"></div></section>`;

    const draw = () => {
      const q = A.modQ.trim().toLowerCase();
      if (A.modTab === 'trades') {
        const list = Store.where('trades', t => t.public && (!q || [t.symbol, t.notes, t.lessons, userName(t.userId)].join(' ').toLowerCase().includes(q))).sort((a, b) => b.date - a.date).slice(0, 200);
        $('#m-table', view).innerHTML = `<table class="table"><thead><tr><th>Date</th><th>Trader</th><th>Symbole</th><th class="r">Résultat</th><th>Notes</th><th class="c">📷</th><th>Statut</th><th class="r">Actions</th></tr></thead><tbody>
          ${list.map(t => `<tr><td>${UI.dateShort(t.date)}</td><td>${esc(userName(t.userId))}</td><td><b>${esc(t.symbol)}</b></td><td class="r">${UI.tradeResult(t)}</td>
            <td class="ellipsis">${esc((t.notes || '').slice(0, 80))}</td><td class="c">${t.images?.length || ''}</td>
            <td>${t.hidden ? '<span class="tag tag-banned">Masqué</span>' : '<span class="tag tag-active">Visible</span>'}</td>
            <td class="r"><div class="row nowrap end"><button class="btn btn-ghost btn-sm" data-view="${t.id}">Voir</button>
              <button class="btn btn-ghost btn-sm" data-hide="${t.id}">${t.hidden ? 'Afficher' : 'Masquer'}</button>
              <button class="btn btn-danger btn-sm" data-deltrade="${t.id}">🗑</button></div></td></tr>`).join('') || '<tr><td colspan="8" class="empty">Aucun trade public.</td></tr>'}
        </tbody></table>`;
      } else {
        const list = Store.where('comments', c => !q || (c.text + ' ' + userName(c.userId)).toLowerCase().includes(q)).sort((a, b) => b.createdAt - a.createdAt);
        $('#m-table', view).innerHTML = `<table class="table"><thead><tr><th>Date</th><th>Auteur</th><th>Commentaire</th><th>Trade</th><th class="r">Actions</th></tr></thead><tbody>
          ${list.map(c => { const t = Store.get('trades', c.tradeId); return `<tr><td>${UI.ago(c.createdAt)}</td><td>${esc(userName(c.userId))}</td><td>${esc(c.text)}</td>
            <td>${t ? `<button class="link" data-view="${t.id}">${esc(t.symbol)} · ${esc(userName(t.userId))}</button>` : '<span class="muted">supprimé</span>'}</td>
            <td class="r"><button class="btn btn-danger btn-sm" data-delcom="${c.id}">Supprimer</button></td></tr>`; }).join('') || '<tr><td colspan="5" class="empty">Aucun commentaire.</td></tr>'}
        </tbody></table>`;
      }
    };
    UI.bindSegmented(view, 'mod-tab', v => { A.modTab = v; draw(); });
    $('#m-q', view).addEventListener('input', debounce(e => { A.modQ = e.target.value; draw(); }, 200));
    view.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b) return;
      const d = b.dataset;
      if (d.view) UI.tradeDetail(d.view);
      else if (d.hide) { const t = Store.get('trades', d.hide); Store.update('trades', t.id, { hidden: !t.hidden }); Store.log(t.hidden ? 'Trade masqué' : 'Trade réaffiché', t.symbol); draw(); }
      else if (d.deltrade && await UI.confirm('Supprimer ce trade définitivement ?', { danger: true, ok: 'Supprimer' })) {
        const t = Store.get('trades', d.deltrade); (t.images || []).forEach(Images.remove);
        Store.batch(() => { Store.removeWhere('comments', c => c.tradeId === t.id); Store.remove('trades', t.id); });
        Store.log('Trade supprimé (modération)', t.symbol); draw();
      } else if (d.delcom) { Store.remove('comments', d.delcom); Store.log('Commentaire supprimé'); draw(); }
    });
    draw();
  }

  /* ===================================================================
     FORMATIONS EN LIGNE
     =================================================================== */
  function courseForm(c) {
    const isNew = !c;
    c = c || { published: true, level: CONFIG.courseLevels[0], category: CONFIG.courseCategories[0], membersOnly: false };
    const opt = (list, sel) => list.map(x => `<option ${x === sel ? 'selected' : ''}>${esc(x)}</option>`).join('');
    const m = UI.modal({ title: isNew ? 'Nouvelle formation' : 'Modifier la formation', wide: true, body: `
      <form class="form" id="cf">
        <label class="field"><span>Titre *</span><input name="title" value="${esc(c.title || '')}" required maxlength="120"></label>
        <label class="field"><span>Résumé</span><input name="description" value="${esc(c.description || '')}" maxlength="250"></label>
        <div class="grid-3">
          <label class="field"><span>Catégorie</span><input name="category" list="cat-list" value="${esc(c.category || '')}"><datalist id="cat-list">${CONFIG.courseCategories.map(x => `<option value="${esc(x)}">`).join('')}</datalist></label>
          <label class="field"><span>Niveau</span><select name="level">${opt(CONFIG.courseLevels, c.level)}</select></label>
          <label class="field"><span>Durée (minutes)</span><input name="duration" inputmode="numeric" value="${c.duration || ''}"></label>
        </div>
        <label class="field"><span>Vidéo (YouTube, Vimeo ou lien .mp4)</span><input name="videoUrl" value="${esc(c.videoUrl || '')}" placeholder="https://www.youtube.com/watch?v=…"><small id="vid-check"></small></label>
        <label class="field"><span>Contenu de la leçon</span><textarea name="content" rows="10" placeholder="Paragraphes séparés par une ligne vide.">${esc(c.content || '')}</textarea></label>
        <div class="row"><label class="check"><input type="checkbox" name="published" ${c.published ? 'checked' : ''}> Publiée</label>
          <label class="check"><input type="checkbox" name="membersOnly" ${c.membersOnly ? 'checked' : ''}> Réservée aux membres connectés</label></div>
        <div class="modal-actions"><button type="button" class="btn btn-ghost" data-close>Annuler</button><button class="btn btn-primary">${isNew ? 'Créer' : 'Enregistrer'}</button></div>
      </form>` });
    const f = $('#cf', m.el);
    const check = () => { const e = Utils.embedUrl(f.videoUrl.value.trim()); $('#vid-check', m.el).textContent = !f.videoUrl.value.trim() ? '' : e.kind === 'link' ? '⚠️ Lien non reconnu : il sera proposé en lien externe.' : '✔ Vidéo reconnue, elle sera intégrée dans la page.'; };
    f.videoUrl.oninput = check; check();
    f.onsubmit = e => {
      e.preventDefault();
      const data = {
        title: f.title.value.trim(), description: f.description.value.trim(), category: f.category.value.trim(), level: f.level.value,
        duration: parseInt(f.duration.value) || 0, videoUrl: f.videoUrl.value.trim(), content: f.content.value,
        published: f.published.checked, membersOnly: f.membersOnly.checked,
      };
      if (!data.title) return UI.toast('Titre obligatoire', 'err');
      if (isNew) Store.insert('courses', { ...data, order: Store.all('courses').length });
      else Store.update('courses', c.id, data);
      Store.log(isNew ? 'Formation créée' : 'Formation modifiée', data.title);
      m.close(); UI.toast('Formation enregistrée', 'ok');
    };
  }

  function viewCourses(view) {
    const list = [...Store.all('courses')].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    view.innerHTML = `
      <div class="toolbar"><p class="muted">Les formations publiées apparaissent dans la section « Formations » du site public.</p><button class="btn btn-primary" id="c-new">+ Nouvelle formation</button></div>
      <section class="card no-pad"><div class="table-wrap"><table class="table">
        <thead><tr><th>Ordre</th><th>Titre</th><th>Catégorie</th><th>Niveau</th><th>Vidéo</th><th>Accès</th><th>Statut</th><th class="r">Terminée par</th><th class="r">Actions</th></tr></thead>
        <tbody>${list.map((c, i) => `<tr>
          <td class="nowrap"><button class="icon-btn" data-up="${c.id}" ${i ? '' : 'disabled'} title="Monter">▲</button><button class="icon-btn" data-down="${c.id}" ${i < list.length - 1 ? '' : 'disabled'} title="Descendre">▼</button></td>
          <td><b>${esc(c.title)}</b><br><small class="muted">${esc(c.description || '')}</small></td><td>${esc(c.category || '')}</td><td>${esc(c.level || '')}</td>
          <td>${c.videoUrl ? '🎬' : '—'}</td><td>${c.membersOnly ? '🔒 Membres' : '🌐 Tous'}</td>
          <td><button class="btn btn-sm ${c.published ? 'btn-success' : 'btn-ghost'}" data-pub="${c.id}">${c.published ? 'Publiée' : 'Brouillon'}</button></td>
          <td class="r">${Store.where('users', u => u.completedCourses?.includes(c.id)).length}</td>
          <td class="r"><div class="row nowrap end"><a class="btn btn-ghost btn-sm" href="index.html#/formations/${c.id}">👁</a><button class="btn btn-ghost btn-sm" data-edit="${c.id}">✎</button><button class="btn btn-danger btn-sm" data-del="${c.id}">🗑</button></div></td>
        </tr>`).join('') || '<tr><td colspan="9" class="empty">Aucune formation.</td></tr>'}</tbody>
      </table></div></section>`;

    $('#c-new', view).onclick = () => courseForm();
    view.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b) return;
      const d = b.dataset;
      if (d.edit) courseForm(Store.get('courses', d.edit));
      else if (d.pub) { const c = Store.get('courses', d.pub); Store.update('courses', c.id, { published: !c.published }); }
      else if (d.del && await UI.confirm('Supprimer cette formation ?', { danger: true, ok: 'Supprimer' })) { Store.log('Formation supprimée', Store.get('courses', d.del)?.title); Store.remove('courses', d.del); }
      else if (d.up || d.down) {
        const id = d.up || d.down, i = list.findIndex(c => c.id === id), j = d.up ? i - 1 : i + 1;
        [list[i], list[j]] = [list[j], list[i]];
        Store.batch(() => list.forEach((c, k) => { if (c.order !== k) Store.update('courses', c.id, { order: k }); }));
      }
    });
  }

  /* ===================================================================
     AFFRONTEMENTS
     =================================================================== */
  function battleForm(b) {
    const isNew = !b;
    b = b || { participants: [], start: startOfDay(Date.now()), end: startOfDay(Date.now()) + 30 * DAY, metric: 'score', public: true, approved: true };
    const traders = Store.where('users', u => u.status === 'active');
    const m = UI.modal({ title: isNew ? 'Nouvel affrontement' : 'Modifier l\'affrontement', wide: true, body: `
      <form class="form" id="bfa">
        <label class="field"><span>Titre *</span><input name="title" value="${esc(b.title || '')}" required></label>
        <label class="field"><span>Description</span><textarea name="description" rows="2">${esc(b.description || '')}</textarea></label>
        <div class="field"><span>Participants (2 minimum)</span><div class="pick-list">${traders.map(u => `<label class="pick">${UI.avatar(u, 26)}<span>${esc(u.name)}</span><input type="checkbox" name="p" value="${u.id}" ${b.participants.includes(u.id) ? 'checked' : ''}></label>`).join('')}</div></div>
        <div class="grid-3">
          <label class="field"><span>Début</span><input type="date" name="start" value="${Utils.toDateInput(b.start)}"></label>
          <label class="field"><span>Fin</span><input type="date" name="end" value="${Utils.toDateInput(b.end)}"></label>
          <label class="field"><span>Critère</span><select name="metric"><option value="score" ${b.metric === 'score' ? 'selected' : ''}>Meilleure gestion (score)</option><option value="ret" ${b.metric === 'ret' ? 'selected' : ''}>Meilleure progression (%)</option></select></label>
        </div>
        <div class="row"><label class="check"><input type="checkbox" name="public" ${b.public !== false ? 'checked' : ''}> Public</label><label class="check"><input type="checkbox" name="approved" ${b.approved !== false ? 'checked' : ''}> Validé</label></div>
        <div class="modal-actions"><button type="button" class="btn btn-ghost" data-close>Annuler</button><button class="btn btn-primary">${isNew ? 'Créer' : 'Enregistrer'}</button></div>
      </form>` });
    $('#bfa', m.el).onsubmit = e => {
      e.preventDefault();
      const f = e.target, participants = $$('input[name=p]:checked', f).map(x => x.value);
      const start = startOfDay(Utils.parseDate(f.start.value)), end = startOfDay(Utils.parseDate(f.end.value)) + DAY - 1;
      if (!f.title.value.trim()) return UI.toast('Titre obligatoire', 'err');
      if (participants.length < 2) return UI.toast('Au moins 2 participants', 'err');
      if (!(end > start)) return UI.toast('Dates invalides', 'err');
      const data = { title: f.title.value.trim(), description: f.description.value.trim(), participants, start, end, metric: f.metric.value, public: f.public.checked, approved: f.approved.checked };
      if (isNew) Store.insert('battles', { ...data, createdBy: App.me().id }); else Store.update('battles', b.id, data);
      Store.log(isNew ? 'Affrontement créé (admin)' : 'Affrontement modifié', data.title);
      m.close(); UI.toast('Affrontement enregistré', 'ok');
    };
  }

  function viewBattles(view) {
    const list = [...Store.all('battles')].sort((a, b) => b.start - a.start);
    view.innerHTML = `
      <div class="toolbar"><p class="muted">Créez des compétitions officielles ou validez celles proposées par les traders.</p><button class="btn btn-primary" id="b-new">+ Nouvel affrontement</button></div>
      <section class="card no-pad"><div class="table-wrap"><table class="table">
        <thead><tr><th>Titre</th><th>Statut</th><th>Période</th><th>Participants</th><th>Critère</th><th>Leader</th><th>Visibilité</th><th class="r">Actions</th></tr></thead>
        <tbody>${list.map(b => { const s = Battles.status(b), lead = s !== 'upcoming' ? Battles.results(b)[0] : null; return `<tr>
          <td><b>${esc(b.title)}</b><br><small class="muted">par ${b.createdBy ? esc(userName(b.createdBy)) : 'l\'équipe'}</small></td>
          <td>${UI.statusTag(s)}</td><td class="nowrap">${UI.dateShort(b.start)} → ${UI.dateShort(b.end)}</td>
          <td><div class="avatar-stack">${b.participants.map(id => Store.get('users', id)).filter(Boolean).map(u => UI.avatar(u, 24)).join('')}</div></td>
          <td>${b.metric === 'score' ? '🛡️ Gestion' : '🚀 Progression'}</td>
          <td>${lead ? `${esc(lead.user.name)} <span class="${UI.cls(lead.ret)}">${UI.pct(lead.ret, 1)}</span>` : '—'}</td>
          <td>${b.approved === false ? '<span class="tag tag-pending">À valider</span>' : b.public === false ? '<span class="tag">Privé</span>' : '<span class="tag tag-active">Public</span>'}</td>
          <td class="r"><div class="row nowrap end">
            ${b.approved === false ? `<button class="btn btn-success btn-sm" data-approve="${b.id}">Valider</button>` : ''}
            <a class="btn btn-ghost btn-sm" href="index.html#/arene/${b.id}">👁</a><button class="btn btn-ghost btn-sm" data-edit="${b.id}">✎</button><button class="btn btn-danger btn-sm" data-del="${b.id}">🗑</button></div></td>
        </tr>`; }).join('') || '<tr><td colspan="8" class="empty">Aucun affrontement.</td></tr>'}</tbody>
      </table></div></section>`;
    $('#b-new', view).onclick = () => battleForm();
    view.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b) return;
      const d = b.dataset;
      if (d.edit) battleForm(Store.get('battles', d.edit));
      else if (d.approve) { Store.update('battles', d.approve, { approved: true }); UI.toast('Affrontement validé', 'ok'); }
      else if (d.del && await UI.confirm('Supprimer cet affrontement ?', { danger: true, ok: 'Supprimer' })) { Store.log('Affrontement supprimé', Store.get('battles', d.del)?.title); Store.remove('battles', d.del); }
    });
  }

  /* ===================================================================
     BANDEAU DÉFILANT
     =================================================================== */
  function viewTicker(view) {
    const st = Store.settings(), anns = Store.all('announcements');
    view.innerHTML = `
      <section class="card"><h2>Aperçu</h2><div class="ticker ticker-preview" id="tk-preview"></div></section>
      <div class="grid-2">
        <form class="card form" id="tk-form"><h2>📈 Cours affichés</h2>
          <label class="check"><input type="checkbox" name="tickerEnabled" ${st.tickerEnabled ? 'checked' : ''}> Afficher le bandeau sur le site public</label>
          <label class="field"><span>Symboles (cours réels)</span><textarea name="tickerSymbols" rows="4">${esc(Ticker.symbols(st.tickerSymbols).join(', '))}</textarea>
            <small>Séparés par des virgules, ex. <code>BTC/USD, ETH/EUR, EUR/USD, USD/XOF, XAU/USD</code>. Les cours sont réels et rafraîchis toutes les ${CONFIG.quotesRefreshSeconds} s.</small></label>
          <div class="sources small">
            <p><b>🪙 Cryptos</b> (BTC, ETH, SOL, BNB, XRP, ADA, DOGE, AVAX, DOT, LTC, TRX, LINK, TON, SHIB… en /USD ou /EUR) : CoinGecko, secours Binance. Variation sur 24 h. <span class="tag tag-long">gratuit</span></p>
            <p><b>💱 Forex</b> (EUR/USD, GBP/USD, USD/JPY, USD/XOF…) : taux officiels de la Banque centrale européenne, 1 mise à jour par jour ouvré (~16 h). XOF = parité fixe 655,957 / EUR. <span class="tag tag-long">gratuit</span> Pour du Forex en temps réel : variable <code>FOREX_SOURCE=twelvedata</code> + clé Twelve Data.</p>
            <p><b>🥇 Or, indices, actions</b> (XAU/USD, US30, NAS100, SPX500, AAPL…) : Twelve Data, nécessite la clé <code>TWELVEDATA_API_KEY</code> côté serveur ${Backend.remote ? '' : '(mode en ligne uniquement)'}. Sans clé, XAU/USD est estimé via le jeton PAXG. Certains indices exigent un plan Twelve Data payant.</p>
            <p class="muted">Survolez un cours dans le bandeau pour voir sa source. « — » = cours indisponible.</p>
          </div>
          <button class="btn btn-primary">Enregistrer</button></form>
        <section class="card"><h2>📣 Annonces</h2>
          <form class="comment-form" id="ann-form"><input name="text" placeholder="Nouvelle annonce…" maxlength="160" required><button class="btn btn-primary btn-sm">Ajouter</button></form>
          <ul class="simple-list ann-list">${anns.map(a => `<li><label class="check"><input type="checkbox" data-toggle="${a.id}" ${a.active ? 'checked' : ''}><span>${esc(a.text)}</span></label><span class="row nowrap"><button class="icon-btn" data-edit="${a.id}" title="Modifier">✎</button><button class="icon-btn" data-del="${a.id}" title="Supprimer">🗑</button></span></li>`).join('') || '<li class="muted">Aucune annonce.</li>'}</ul>
        </section>
      </div>`;
    Ticker.mount($('#tk-preview', view));
    $('#tk-form', view).onsubmit = e => {
      e.preventDefault();
      Store.setSettings({ tickerEnabled: e.target.tickerEnabled.checked, tickerSymbols: Ticker.symbols(e.target.tickerSymbols.value).join(', ') });
      Store.log('Bandeau modifié'); UI.toast('Bandeau mis à jour', 'ok'); App.route(false);
    };
    $('#ann-form', view).onsubmit = e => {
      e.preventDefault();
      Store.insert('announcements', { text: e.target.text.value.trim(), active: true });
      Store.log('Annonce ajoutée'); App.route(false);
    };
    view.addEventListener('change', e => { const id = e.target.dataset.toggle; if (id) { Store.update('announcements', id, { active: e.target.checked }); Ticker.mount($('#tk-preview', view)); } });
    view.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.edit) {
        const a = Store.get('announcements', b.dataset.edit), text = prompt('Modifier l\'annonce :', a.text);
        if (text && text.trim()) { Store.update('announcements', a.id, { text: text.trim() }); App.route(false); }
      } else if (b.dataset.del && await UI.confirm('Supprimer cette annonce ?', { danger: true, ok: 'Supprimer' })) { Store.remove('announcements', b.dataset.del); App.route(false); }
    });
    // En quittant la page : arrêter l'animation des cours de l'aperçu
    const preview = $('#tk-preview', view);
    return () => clearInterval(preview._iv);
  }

  /* ===================================================================
     RÉGLAGES DU SITE
     =================================================================== */
  function viewSettings(view) {
    const st = Store.settings();
    view.innerHTML = `
      <form class="form" id="as">
        <section class="card"><h2>🏷️ Identité</h2><div class="grid-2">
          <label class="field"><span>Nom du site</span><input name="siteName" value="${esc(st.siteName)}" maxlength="40" required></label>
          <label class="field"><span>Devise par défaut des nouveaux comptes</span><select name="defaultCurrency">${CONFIG.currencies.map(c => `<option ${c === st.defaultCurrency ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
        </div><label class="field"><span>Slogan (page d'accueil)</span><input name="tagline" value="${esc(st.tagline)}" maxlength="160"></label></section>

        <section class="card"><h2>👥 Inscriptions & validation</h2>
          <label class="check"><input type="checkbox" name="allowSignup" ${st.allowSignup ? 'checked' : ''}> Inscriptions ouvertes (un nouvel e-mail crée un compte)</label>
          <label class="check"><input type="checkbox" name="requireApproval" ${st.requireApproval ? 'checked' : ''}> Les nouveaux comptes doivent être validés par un administrateur</label>
          <label class="check"><input type="checkbox" name="battleApproval" ${st.battleApproval ? 'checked' : ''}> Les affrontements créés par les traders doivent être validés</label>
        </section>

        <section class="card"><h2>⚔️ Calcul du score « gestion du capital »</h2>
          <label class="field"><span>Poids du drawdown : <b id="w-val">${st.scoreWeightDD}</b></span><input type="range" name="scoreWeightDD" min="0" max="2" step="0.1" value="${st.scoreWeightDD}"></label>
          <p class="small muted">Score = Performance % − poids × Drawdown max %. À 0, seul le rendement compte ; à 2, la prudence est fortement récompensée.</p>
        </section>

        <section class="card"><h2>🛠️ Maintenance & affichage</h2>
          <label class="check"><input type="checkbox" name="maintenance" ${st.maintenance ? 'checked' : ''}> Mode maintenance (seuls les administrateurs peuvent se connecter)</label>
          <label class="field"><span>Message de maintenance</span><input name="maintenanceMessage" value="${esc(st.maintenanceMessage)}"></label>
          <label class="field"><span>Trades par page dans les journaux publics</span><input name="feedPageSize" type="number" min="6" max="60" value="${st.feedPageSize}"></label>
        </section>
        <div class="form-actions card"><span class="muted small">Les changements s'appliquent immédiatement à tous les onglets ouverts.</span><button class="btn btn-primary">Enregistrer</button></div>
      </form>`;
    const f = $('#as', view);
    f.scoreWeightDD.oninput = () => $('#w-val', view).textContent = f.scoreWeightDD.value;
    f.onsubmit = e => {
      e.preventDefault();
      Store.setSettings({
        siteName: f.siteName.value.trim() || 'TradeArena', tagline: f.tagline.value.trim(), defaultCurrency: f.defaultCurrency.value,
        allowSignup: f.allowSignup.checked, requireApproval: f.requireApproval.checked, battleApproval: f.battleApproval.checked,
        scoreWeightDD: +f.scoreWeightDD.value, maintenance: f.maintenance.checked, maintenanceMessage: f.maintenanceMessage.value.trim(),
        feedPageSize: clamp(parseInt(f.feedPageSize.value) || 12, 6, 60),
      });
      Store.log('Réglages du site modifiés'); UI.toast('Réglages enregistrés', 'ok'); App.route(false);
    };
  }

  /* ===================================================================
     DONNÉES & JOURNAL D'ACTIVITÉ
     =================================================================== */
  function viewData(view) {
    view.innerHTML = `
      <section class="card info-card"><h3>🔌 Base de données : ${esc(Backend.label())}</h3>
        <p class="muted small">${Backend.remote
          ? 'Données partagées entre tous les visiteurs, stockées dans Neon PostgreSQL. Toutes les écritures passent par l\'API Cloudflare qui vérifie les droits. Les captures sont dans Cloudflare R2 (liaison « IMAGES »). <a href="/api/health" target="_blank" rel="noopener">Vérifier la configuration du serveur ↗</a>'
          : 'Mode démo : les données restent dans ce navigateur. Déployez le projet sur Cloudflare Pages avec une base Neon pour les partager (voir GUIDE-CLOUDFLARE-NEON.md).'}</p></section>
      <div class="grid-3">
        <section class="card"><h3>⬇ Sauvegarde complète</h3><p class="muted small">Toutes les données (hors images) au format JSON.</p><button class="btn btn-primary" id="d-export">Télécharger la sauvegarde</button></section>
        <section class="card"><h3>⬆ Restaurer une sauvegarde</h3><p class="muted small">Remplace toutes les données actuelles.</p><input type="file" id="d-import" accept=".json,application/json" class="input file-input"></section>
        <section class="card"><h3>♻️ Réinitialisation</h3><p class="muted small">Recharge les données de démonstration ou vide la plateforme (les comptes admin sont conservés).</p>
          <div class="row"><button class="btn btn-ghost" id="d-demo">Données de démo</button><button class="btn btn-danger" id="d-clear">Tout vider</button></div></section>
      </div>
      <section class="card no-pad"><div class="card-head pad"><h2>📜 Journal d'activité</h2><input class="input" id="l-q" placeholder="Filtrer…" value="${esc(A.logQ)}" style="max-width:240px"></div>
        <div class="table-wrap" id="l-table"></div></section>`;

    const drawLogs = () => {
      const q = A.logQ.toLowerCase();
      const logs = Store.all('logs').filter(l => !q || (l.action + ' ' + l.detail + ' ' + userName(l.userId)).toLowerCase().includes(q)).slice(0, 200);
      $('#l-table', view).innerHTML = `<table class="table"><thead><tr><th>Date</th><th>Utilisateur</th><th>Action</th><th>Détail</th></tr></thead><tbody>
        ${logs.map(l => `<tr><td class="nowrap">${UI.datetime(l.createdAt)}</td><td>${esc(userName(l.userId))}</td><td><b>${esc(l.action)}</b></td><td>${esc(l.detail)}</td></tr>`).join('') || '<tr><td colspan="4" class="empty">Aucune activité.</td></tr>'}
      </tbody></table>`;
    };
    $('#l-q', view).addEventListener('input', debounce(e => { A.logQ = e.target.value; drawLogs(); }, 200));
    $('#d-export', view).onclick = () => Utils.download(`tradearena-sauvegarde-${Utils.toDateInput(Date.now())}.json`, Store.exportAll(), 'application/json');
    $('#d-import', view).onchange = async e => {
      const file = e.target.files[0]; if (!file) return;
      if (!(await UI.confirm('Remplacer TOUTES les données par cette sauvegarde ?', { danger: true, ok: 'Restaurer' }))) { e.target.value = ''; return; }
      try { UI.toast('Restauration en cours…'); await Store.importAll(await file.text()); UI.toast('Sauvegarde restaurée', 'ok'); setTimeout(() => location.reload(), 800); }
      catch (err) { UI.toast(err.message, 'err', 6000); }
    };
    $('#d-demo', view).onclick = async () => {
      const msg = Backend.remote
        ? 'Remplacer toutes les données de la base Neon par les données de démonstration ? Les traders (non admin) et leurs données seront supprimés.'
        : 'Remplacer toutes les données par les données de démonstration ? Vous serez déconnecté.';
      if (!(await UI.confirm(msg, { danger: true, ok: 'Réinitialiser' }))) return;
      try {
        UI.toast('Réinitialisation en cours…');
        await Images.clear(); await Store.resetDemo();
        if (Backend.remote) { UI.toast('Données de démonstration chargées', 'ok'); App.route(false); }
        else { await Auth.logout(); location.href = 'index.html#/connexion'; }
      } catch (err) { UI.toast(err.message, 'err', 6000); }
    };
    $('#d-clear', view).onclick = async () => {
      if (!(await UI.confirm('Supprimer tous les traders, trades, formations et affrontements ? (Les administrateurs sont conservés.)', { danger: true, ok: 'Tout vider' }))) return;
      try { await Images.clear(); await Store.clearAll(); Store.log('Plateforme vidée'); UI.toast('Plateforme vidée', 'ok'); App.route(false); }
      catch (err) { UI.toast(err.message, 'err', 6000); }
    };
    drawLogs();
  }

  /* ===================================================================
     DÉCLARATION DES PAGES ADMIN
     =================================================================== */
  const G = 'Administration';
  const pendingCount = () => Store.where('users', u => u.status === 'pending').length + Store.where('battles', b => b.approved === false).length;
  App.register({ path: '/admin', title: 'Administration', render: viewHome, nav: 'Vue d\'ensemble', icon: '🛡️', group: G, admin: true, badge: pendingCount });
  App.register({ path: '/admin/utilisateurs', title: 'Utilisateurs', render: viewUsers, nav: 'Utilisateurs', icon: '👥', group: G, admin: true, live: false });
  App.register({ path: '/admin/moderation', title: 'Modération', render: viewModeration, nav: 'Modération', icon: '🧹', group: G, admin: true, live: false });
  App.register({ path: '/admin/formations', title: 'Formations', render: viewCourses, nav: 'Formations', icon: '🎓', group: G, admin: true });
  App.register({ path: '/admin/affrontements', title: 'Affrontements', render: viewBattles, nav: 'Affrontements', icon: '⚔️', group: G, admin: true });
  App.register({ path: '/admin/bandeau', title: 'Bandeau & annonces', render: viewTicker, nav: 'Bandeau', icon: '📣', group: G, admin: true, live: false });
  App.register({ path: '/admin/reglages', title: 'Réglages du site', render: viewSettings, nav: 'Réglages du site', icon: '🔧', group: G, admin: true, live: false });
  App.register({ path: '/admin/donnees', title: 'Données & activité', render: viewData, nav: 'Données', icon: '💾', group: G, admin: true });
})();
