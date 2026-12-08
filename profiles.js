// =====================================================================
//  Page « Profils » : le profil de n'importe quel membre
// =====================================================================
let c;
let current = null;
let shown = 10;

export function init(ctx) {
  c = ctx;
  c.$('#pr-select').addEventListener('change', (e) => { current = e.target.value; shown = 10; render(); });
  c.$('#tab-profile').addEventListener('change', async (e) => {
    const sel = e.target.closest('[data-task-act]');
    if (!sel) return;
    const { error } = await c.sb.from('gains').update({ activity: sel.value }).eq('id', Number(sel.dataset.taskAct));
    if (error) return c.toast(error.message, true);
    c.toast('Activité corrigée : l\'expérience passe dans le bon secteur');
    await c.loadAll();
  });
  document.addEventListener('click', (e) => {
    const p = e.target.closest('[data-profile]');
    if (!p || e.target.closest('button:not([data-profile]), a, input, select')) return;
    open(p.dataset.profile);
  });
  c.$('#tab-profile').addEventListener('click', async (e) => {
    if (e.target.closest('[data-task-more]')) { shown += 20; render(); return; }
    const del = e.target.closest('[data-task-del]');
    if (del) {
      if (!confirm('Supprimer cette tâche ? Son montant est retiré du solde du joueur et de son expérience (grades).')) return;
      const { error } = await c.sb.from('gains').delete().eq('id', Number(del.dataset.taskDel));
      if (error) return c.toast(error.message, true);
      c.toast('Tâche supprimée');
      await c.loadAll();
      return;
    }
    const b = e.target.closest('[data-copy-discord]');
    if (!b) return;
    try { await navigator.clipboard.writeText(b.dataset.copyDiscord); c.toast('Pseudo Discord copié 📋'); } catch { c.toast(b.dataset.copyDiscord); }
  });
}

/** Ouvre le profil d'un membre */
export function open(id) {
  current = id;
  c.showTab('profile');
}

export function render() {
  if (!c?.state.user) return;
  const { $, esc, fmt, fmtShort, state, gradeBadge, specById, SPECIALTIES, levelFor, ROLE_LABEL, timeAgo, prettyDate } = c;
  if (!current || !state.profiles.some((p) => p.id === current)) current = state.user.id;
  $('#pr-select').innerHTML = state.profiles.slice().sort((a, b) => a.pseudo.localeCompare(b.pseudo, 'fr'))
    .map((p) => `<option value="${p.id}" ${p.id === current ? 'selected' : ''}>${esc(p.pseudo)}${p.id === state.user.id ? ' (moi)' : ''}</option>`).join('');
  const p = state.profiles.find((x) => x.id === current);
  const isMe = p.id === state.user.id;
  const canEdit = isMe || c.isOfficer();
  const actOptions = (cur) => {
    const opts = [...c.$('#gain-activity').options].map((o) => o.value);
    if (cur && !opts.includes(cur)) opts.push(cur);
    return opts.map((v) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(specById(v)?.label || v)}</option>`).join('');
  };
  const gains = state.gains.filter((g) => g.player_id === p.id);
  const total = c.sum(gains);
  const sorted = gains.slice().sort((a, b) => String(b.earned_on).localeCompare(String(a.earned_on)) || String(b.created_at).localeCompare(String(a.created_at)));
  const timed = gains.filter((g) => g.started_at && g.ended_at);
  const hours = timed.reduce((t, g) => t + (c.minutesBetween(c.hhmm(g.started_at), c.hhmm(g.ended_at)) || 0) / 60, 0);
  const byAct = new Map();
  gains.forEach((g) => byAct.set(g.activity || 'Autre', (byAct.get(g.activity || 'Autre') || 0) + Number(g.amount)));
  const acts = [...byAct.entries()].sort((a, b) => b[1] - a[1]);
  const fleet = (state.fleet || []).filter((r) => r.owner_id === p.id && !(r.rental_end && new Date(r.rental_end) <= new Date()));
  const goals = state.goals.filter((g) => g.personal && g.created_by === p.id && !g.completed);
  const inGame = p.in_game_until && new Date(p.in_game_until) > new Date();
  // niveaux par secteur (comme les grades)
  const levels = SPECIALTIES.map((s) => {
    const earned = gains.filter((g) => g.activity === s.id).reduce((t, g) => t + Number(g.amount), 0);
    return { s, earned, lvl: levelFor(earned) };
  }).filter((x) => x.earned > 0 || x.s.id === p.specialty).sort((a, b) => b.earned - a.earned);

  $('#pr-body').innerHTML = `
    <div class="pr-head">
      <div class="pr-avatar">${esc(p.pseudo.slice(0, 1).toUpperCase())}</div>
      <div class="pr-id">
        <h2>${esc(p.pseudo)} ${gradeBadge(p.id)}</h2>
        <div class="pr-tags">
          <span class="role-tag role-${p.role || 'member'}">${ROLE_LABEL[p.role || 'member']}</span>
          <span class="status-tag ${inGame ? 'ok' : ''}">${inGame ? '🎮 En jeu' : 'Hors jeu'}</span>
          ${p.discord ? `<button type="button" class="discord-tag" data-copy-discord="${esc(p.discord)}" title="Copier le pseudo Discord"><span class="discord-logo">💬</span> ${esc(p.discord)}</button>` : `<span class="muted small">${isMe ? 'Ajoute ton pseudo Discord dans ton profil (clic sur ton pseudo en haut)' : 'Pas de pseudo Discord'}</span>`}
        </div>
        <div class="muted small">Membre depuis ${p.created_at ? new Date(p.created_at).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }) : '—'}</div>
      </div>
      ${isMe ? '<button type="button" class="btn btn-sm btn-ghost" id="pr-edit">✎ Modifier mon profil</button>' : ''}
    </div>
    <div class="stats pr-stats">
      <div class="stat"><span class="stat-label">Gagné au total</span><span class="stat-value">${fmtShort(total)}</span><span class="stat-unit">aUEC</span></div>
      <div class="stat"><span class="stat-label">Tâches</span><span class="stat-value">${fmt(gains.length)}</span><span class="stat-unit"></span></div>
      <div class="stat"><span class="stat-label">Heures notées</span><span class="stat-value">${hours ? Math.round(hours) : '—'}</span><span class="stat-unit">${hours ? 'h' : ''}</span></div>
      <div class="stat"><span class="stat-label">Vaisseaux</span><span class="stat-value">${fleet.length}</span><span class="stat-unit"></span></div>
    </div>
    <div class="grid-2">
      <div class="card">
        <h2>Grades</h2>
        ${levels.length ? levels.map((x) => `
          <div class="pr-level">
            <div class="pr-level-head"><span>${x.s.icon} ${esc(x.s.label)}${x.s.id === p.specialty ? ' <small class="muted">· spécialité</small>' : ''}</span><b style="color:${x.s.color}">Niv. ${x.lvl.n} · ${esc(x.lvl.name)}</b></div>
            <div class="roi-bar"><span style="width:${Math.round(x.lvl.pct)}%;background:${x.s.color}"></span></div>
            <small class="muted">${fmt(x.earned)} aUEC${x.lvl.next ? ` · ${fmtShort(x.lvl.next.min - x.earned)} pour le niveau suivant` : ' · niveau max'}</small>
          </div>`).join('') : '<p class="empty">Pas encore de grade.</p>'}
        ${acts.length ? `<h3 class="ls-title">Ses activités</h3><ul class="pr-acts">${acts.map(([a, v]) => `<li><span>${esc(specById(a)?.label || a)}</span><b>${fmt(v)}</b></li>`).join('')}</ul>` : ''}
      </div>
      <div class="card">
        <h2>Flotte</h2>
        ${fleet.length ? `<ul class="mf-list pr-fleet">${fleet.map((r) => `<li><div class="mf-name"><strong>${esc(r.ship_name)}</strong><small class="muted">${esc(r.maker || '')}${r.rental_end ? ' · 🔑 loué' : ''}</small></div>
          ${!isMe && !r.rental_end ? `<button type="button" class="btn btn-sm btn-ghost" data-rent-ask="${r.id}">🔑 Louer</button>` : ''}</li>`).join('')}</ul>` : '<p class="empty">Aucun vaisseau.</p>'}
        ${goals.length ? `<h3 class="ls-title">Objectifs perso en cours</h3><ul class="pr-acts">${goals.map((g) => `<li><span>${esc(g.title)}</span><b>${Math.round(c.goalProgress(g).pct)} %</b></li>`).join('')}</ul>` : ''}
      </div>
    </div>
    <div class="card">
      <div class="card-head"><h2>Tâches</h2>${canEdit ? '<span class="muted small">Corrige l\'activité ou supprime une tâche en cas d\'erreur : le solde et les grades se recalculent.</span>' : ''}</div>
      ${gains.length ? `<div class="table-wrap"><table class="table compact pr-tasks"><tbody>${sorted.slice(0, shown)
        .map((g) => `<tr><td>${prettyDate(g.earned_on)}</td><td>${esc(g.task || '—')}${g.personal ? ' <small class="muted">· perso</small>' : ''}</td>
          <td>${canEdit ? `<select data-task-act="${g.id}" aria-label="Activité">${actOptions(g.activity)}</select>` : esc(specById(g.activity)?.label || g.activity || '')}</td>
          <td class="num">${fmt(g.amount)}</td>${canEdit ? `<td><button type="button" class="icon-btn" data-task-del="${g.id}" title="Supprimer la tâche">✕</button></td>` : ''}</tr>`).join('')}</tbody></table></div>
        ${sorted.length > shown ? `<div class="center"><button type="button" class="btn btn-ghost btn-sm" data-task-more>Afficher plus (${sorted.length - shown})</button></div>` : ''}` : '<p class="empty">Aucune tâche notée.</p>'}
    </div>`;
  const ed = $('#pr-edit');
  if (ed) ed.onclick = () => c.$('#me-btn').click();
  void timeAgo;
}
