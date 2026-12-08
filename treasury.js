// =====================================================================
//  Cagnotte de l'orga
//  - chacun peut déposer de l'argent de son compte dans le compte de l'orga
//  - cagnotte disponible = argent déposé + argent mis à disposition (promesses) par les joueurs
//  - l'affecter à un projet de GROUPE demande un vote à l'unanimité
//  - impossible de l'utiliser pour un projet perso (bloqué aussi par la base)
// =====================================================================
let c;
const ELIGIBLE = new Set(['ship', 'money', 'mining']);

export function init(ctx) {
  c = ctx;
  const box = c.$('#treasury-card');
  box.addEventListener('click', onClick);
  box.addEventListener('input', (e) => { if (e.target.id === 'tr-alloc-amount' || e.target.id === 'tr-alloc-goal') hint(); });
  box.addEventListener('change', (e) => { if (e.target.id === 'tr-alloc-goal') hint(); });
}

const cash = () => (c.state.treasury || []).reduce((t, r) => t + (r.kind === 'deposit' ? Number(r.amount) : -Number(r.amount)), 0);
const pledges = () => c.state.profiles.reduce((t, p) => t + (Number(p.pledge) || 0), 0);
/** Ce qui appartient encore à chaque déposant (comme la fonction treasury_shares de la base) */
function shares() {
  const net = new Map();
  for (const r of c.state.treasury || []) {
    if (!r.player_id) continue;
    net.set(r.player_id, (net.get(r.player_id) || 0) + (r.kind === 'deposit' ? Number(r.amount) : -Number(r.amount)));
  }
  const tot = [...net.values()].reduce((t, v) => t + Math.max(0, v), 0);
  const cs = Math.max(0, cash());
  const out = new Map();
  for (const [id, v] of net) out.set(id, tot > 0 ? Math.min(Math.max(0, v), Math.floor((Math.max(0, v) * cs) / tot)) : 0);
  return out;
}
const myShare = () => shares().get(c.state.user?.id) || 0;
export const available = () => Math.max(0, cash()) + pledges();
const pending = () => (c.state.allocations || []).filter((a) => a.status === 'pending').sort((a, b) => a.created_at.localeCompare(b.created_at));
const votesOf = (id) => (c.state.allocVotes || []).filter((v) => v.allocation_id === id);
/** Votes que j'ai encore à donner */
export function myPendingVotes() {
  if (!c?.state.user) return 0;
  return pending().filter((a) => !votesOf(a.id).some((v) => v.player_id === c.state.user.id)).length;
}
function eligibleGoals() {
  return c.state.goals.filter((g) => !g.personal && !g.completed && ELIGIBLE.has(g.kind))
    .map((g) => ({ g, left: Math.max(0, g.target - c.goalProgress(g).collected) }))
    .filter((x) => x.left > 0 && !pending().some((a) => a.goal_id === x.g.id));
}

export function render() {
  if (!c?.state.user) return;
  const { $, esc, fmt, state, who, timeAgo, isOfficer } = c;
  const box = $('#treasury-card');
  const badge = $('#vote-badge');
  const mine = myPendingVotes();
  badge.hidden = !mine;
  badge.textContent = mine;
  if (state.treasuryMissing) {
    box.innerHTML = '<h2>🏦 Cagnotte de l\'orga</h2><p class="empty">Lance le script SQL « base complète » pour activer la cagnotte.</p>';
    return;
  }
  const keep = { goal: $('#tr-alloc-goal')?.value, amount: $('#tr-alloc-amount')?.value, note: $('#tr-alloc-note')?.value };
  const cs = Math.max(0, cash());
  const pl = pledges();
  const goals = eligibleGoals();
  const members = state.profiles.length;
  const recent = (state.allocations || []).filter((a) => a.status !== 'pending').sort((a, b) => (b.decided_at || '').localeCompare(a.decided_at || '')).slice(0, 5);
  const label = { approved: '✅ Accordé', rejected: '❌ Refusé', canceled: '↩ Annulé', failed: '⚠ Pas assez d\'argent', reverted: '↩ Annulé par un admin' };
  box.innerHTML = `
    <div class="card-head">
      <h2>🏦 Cagnotte de l'orga</h2>
      <div class="am-actions">
        ${myShare() > 0 ? '<button type="button" class="btn btn-sm btn-ghost" data-tr="withdraw">↩ Retirer mon argent</button>' : ''}
        <button type="button" class="btn btn-sm" data-tr="deposit">💰 Déposer de mon argent</button>
      </div>
    </div>
    <div class="treasury-top">
      <div class="treasury-total"><small>Cagnotte disponible</small><strong>${fmt(cs + pl)} aUEC</strong></div>
      <div class="treasury-split">
        <span>🏦 Déposé dans le compte de l'orga <b>${fmt(cs)}</b>${myShare() > 0 ? ` <small class="muted">· dont ${fmt(myShare())} à toi</small>` : ''}</span>
        <span>🤝 Mis de côté pour les projets par les joueurs <b>${fmt(pl)}</b></span>
        <small class="muted">Utilisable uniquement pour les projets de groupe, après un vote où tout le monde dit oui. Jamais pour un projet perso.</small>
      </div>
    </div>
    ${pending().map((a) => {
      const g = state.goals.find((x) => x.id === a.goal_id);
      const vs = votesOf(a.id);
      const yes = vs.filter((v) => v.vote).map((v) => v.player_id);
      const waiting = state.profiles.filter((p) => !vs.some((v) => v.player_id === p.id));
      const me = vs.find((v) => v.player_id === state.user.id);
      return `<div class="alloc">
        <div class="alloc-head"><span>🗳 <strong>${fmt(a.amount)} aUEC</strong> pour <strong class="act-title">${esc(g?.title || 'projet supprimé')}</strong></span>
          <span class="muted small">proposé par ${who(a.proposed_by, false)} · ${timeAgo(a.created_at)}</span></div>
        ${a.note ? `<div class="muted small">« ${esc(a.note)} »</div>` : ''}
        <div class="alloc-votes"><span>✅ ${yes.length} / ${members}</span> ${yes.map((id) => who(id, false)).join(' ')}
          ${waiting.length ? `<span class="muted">· en attente : ${waiting.map((p) => esc(p.pseudo)).join(', ')}</span>` : ''}</div>
        <div class="alloc-actions">
          ${me ? `<span class="muted small">Tu as voté ${me.vote ? 'oui' : 'non'}.</span>` : `
            <button type="button" class="btn btn-sm btn-primary" data-vote="yes" data-id="${a.id}">✅ Oui</button>
            <button type="button" class="btn btn-sm btn-ghost" data-vote="no" data-id="${a.id}">❌ Non</button>`}
          ${a.proposed_by === state.user.id || isOfficer() ? `<button type="button" class="link small" data-cancel="${a.id}">Annuler la proposition</button>` : ''}
        </div>
      </div>`;
    }).join('')}
    <form class="alloc-form" id="tr-alloc-form">
      <label>Affecter à un projet de groupe
        <select id="tr-alloc-goal">${goals.length ? goals.map((x) => `<option value="${x.g.id}">${esc(x.g.title)} · manque ${fmt(x.left)}</option>`).join('') : '<option value="">Aucun projet de groupe à financer</option>'}</select></label>
      <label>Montant (aUEC)
        <input type="text" id="tr-alloc-amount" inputmode="decimal" placeholder="ex : 2M"></label>
      <label>Pourquoi (optionnel)
        <input type="text" id="tr-alloc-note" maxlength="120" placeholder="ex : on l'achète ce soir"></label>
      <button type="submit" class="btn btn-primary btn-sm" ${goals.length ? '' : 'disabled'}>🗳 Proposer au vote</button>
    </form>
    <p class="muted small" id="tr-alloc-hint"></p>
    ${recent.length ? `<details class="ls-tx"><summary>Derniers votes</summary><ul class="ls-list">${recent.map((a) => {
      const g = state.goals.find((x) => x.id === a.goal_id);
      return `<li><span>${label[a.status] || a.status} · <strong>${fmt(a.amount)}</strong> pour ${esc(g?.title || 'projet supprimé')}</span><span><small class="muted">${a.decided_at ? timeAgo(a.decided_at) : ''}</small>${a.status === 'approved' && c.isAdmin() ? ` <button type="button" class="link small" data-revert="${a.id}" title="L'argent revient dans la cagnotte et à chaque joueur">↩ Annuler</button>` : ''}</span></li>`;
    }).join('')}</ul></details>` : ''}`;
  if (keep.goal && goals.some((x) => String(x.g.id) === keep.goal)) $('#tr-alloc-goal').value = keep.goal;
  if (keep.amount) $('#tr-alloc-amount').value = keep.amount;
  if (keep.note) $('#tr-alloc-note').value = keep.note;
  $('#tr-alloc-form').onsubmit = propose;
  hint();
}

function hint() {
  const { $, fmt, parseAmount } = c;
  const el = $('#tr-alloc-hint');
  if (!el) return;
  const id = Number($('#tr-alloc-goal')?.value);
  const x = eligibleGoals().find((y) => y.g.id === id);
  const v = parseAmount($('#tr-alloc-amount').value || '');
  const av = available();
  if (!x) { el.textContent = ''; return; }
  if (v > 0) {
    const fromCash = Math.min(Math.max(0, cash()), v);
    el.textContent = v > x.left ? `Il ne manque que ${fmt(x.left)} aUEC à ce projet.`
      : v > av ? `La cagnotte disponible n'est que de ${fmt(av)} aUEC.`
      : `Si tout le monde vote oui : ${fmt(fromCash)} pris dans le compte de l'orga${v - fromCash > 0 ? ` et ${fmt(v - fromCash)} sur l'argent mis de côté par les joueurs (au prorata de ce que chacun a mis de côté)` : ''}.`;
  } else {
    el.textContent = `Maximum possible pour ce projet : ${fmt(Math.min(x.left, av))} aUEC.`;
  }
}

async function propose(e) {
  e.preventDefault();
  const { $, toast, parseAmount, sb } = c;
  const goal = Number($('#tr-alloc-goal').value);
  const amount = parseAmount($('#tr-alloc-amount').value);
  if (!goal) return;
  if (!(amount > 0)) return toast('Montant invalide (ex : 2M, 500k)', true);
  const g = c.state.goals.find((x) => x.id === goal);
  if (!g || g.personal) return toast('La cagnotte ne peut pas servir à un projet perso', true);
  const { error } = await sb.rpc('propose_allocation', { p_goal: goal, p_amount: amount, p_note: $('#tr-alloc-note').value.trim() || null });
  if (error) return toast(error.message, true);
  $('#tr-alloc-amount').value = '';
  $('#tr-alloc-note').value = '';
  toast('Proposition envoyée : chaque membre doit voter 🗳');
  await c.loadAll();
}

async function onClick(e) {
  const { toast, sb, fmt, askAmount, me } = c;
  if (e.target.closest('[data-tr="deposit"]')) {
    const bal = Number(me().balance) || 0;
    if (!bal) return toast('Indique d\'abord l\'argent de ton personnage dans ton profil (clic sur ton pseudo).', true);
    const v = await askAmount({ title: 'Déposer dans la cagnotte de l\'orga', text: `L'argent quitte ton compte (${fmt(bal)} aUEC) pour le compte de l'orga. Pense à le transférer en jeu au trésorier.`, confirm: 'Déposer', max: bal, slider: bal });
    if (!v) return;
    const { error } = await sb.rpc('treasury_deposit', { p_amount: v, p_note: null });
    if (error) return toast(/treasury/i.test(error.message) && /function|exist/i.test(error.message) ? 'Lance le script SQL « base complète » pour activer la cagnotte.' : error.message, true);
    toast(`${fmt(v)} aUEC déposés dans la cagnotte 🏦`);
    await c.loadAll();
    return;
  }
  if (e.target.closest('[data-tr="withdraw"]')) {
    const mine = myShare();
    if (!mine) return toast('Tu n\'as pas d\'argent à toi dans la cagnotte.', true);
    const v = await askAmount({ title: 'Retirer mon argent de la cagnotte', text: `Tu peux retirer uniquement l'argent que tu as déposé et qui n'a pas encore servi à un projet : ${fmt(mine)} aUEC. Il revient sur ton compte ; le trésorier te le rend en jeu.`, confirm: 'Retirer', max: mine, slider: mine });
    if (!v) return;
    const { error } = await sb.rpc('treasury_withdraw', { p_amount: v, p_note: null });
    if (error) return toast(/treasury_withdraw/i.test(error.message) ? 'Lance le script SQL « base complète » pour pouvoir retirer ton argent.' : error.message, true);
    toast(`${fmt(v)} aUEC retirés de la cagnotte ↩`);
    await c.loadAll();
    return;
  }
  const vb = e.target.closest('[data-vote]');
  if (vb) {
    const yes = vb.dataset.vote === 'yes';
    if (!yes && !confirm('Voter non ? Un seul « non » suffit pour refuser la proposition.')) return;
    const { data, error } = await sb.rpc('vote_allocation', { p_id: Number(vb.dataset.id), p_vote: yes });
    if (error) return toast(error.message, true);
    toast(data === 'approved' ? 'Vote unanime : l\'argent est affecté au projet 🎉' : data === 'rejected' ? 'Proposition refusée' : data === 'failed' ? 'Pas assez d\'argent dans la cagnotte : proposition annulée' : 'Vote enregistré');
    await c.loadAll();
    return;
  }
  const rv = e.target.closest('[data-revert]');
  if (rv) {
    if (!confirm('Annuler cette affectation déjà accordée ? L\'argent sort du projet et revient dans la cagnotte et sur le compte de chaque joueur concerné.')) return;
    const { error } = await sb.rpc('revert_allocation', { p_id: Number(rv.dataset.revert) });
    if (error) return toast(/revert_allocation/i.test(error.message) ? 'Lance le script SQL « base complète » pour pouvoir annuler une affectation.' : error.message, true);
    toast('Affectation annulée, l\'argent est revenu ↩');
    await c.loadAll();
    return;
  }
  const cb = e.target.closest('[data-cancel]');
  if (cb) {
    if (!confirm('Annuler cette proposition ?')) return;
    const { error } = await sb.rpc('cancel_allocation', { p_id: Number(cb.dataset.cancel) });
    if (error) return toast(error.message, true);
    await c.loadAll();
  }
}
