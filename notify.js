// =====================================================================
//  Notifications, présence « en jeu » et locations de vaisseaux entre membres
// =====================================================================
let c;
const seen = new Set();
let firstLoad = true;
const HOURS = [1, 2, 3, 4, 6, 12, 24, 48, 72, 168];
const hLabel = (h) => (h >= 168 ? '1 semaine' : h >= 24 ? `${h / 24} jour${h > 24 ? 's' : ''}` : `${h} h`);

export const inGame = (p) => !!p?.in_game_until && new Date(p.in_game_until) > new Date();
export const unread = () => (c?.state.notifications || []).filter((n) => !n.read_at).length;
/** Locations en cours pour un vaisseau de la flotte */
export const activeRentalOf = (fleetId) => (c?.state.rentals || []).find((r) => r.fleet_id === fleetId && r.status === 'active' && new Date(r.ends_at) > new Date());
/** Mes locations en cours (je suis le locataire) */
export const myActiveRentals = () => (c?.state.rentals || []).filter((r) => r.renter_id === c.state.user?.id && r.status === 'active' && new Date(r.ends_at) > new Date());

export function init(ctx) {
  c = ctx;
  c.$('#ingame-btn').addEventListener('click', toggleInGame);
  c.$('#bell-btn').addEventListener('click', () => c.showTab('notifications'));
  c.$('#tab-notifications').addEventListener('click', onClick);
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-rent-ask]');
    if (b) openRentModal(Number(b.dataset.rentAsk));
  });
  setInterval(() => { renderPresence(); }, 60000);
}

// ---------------------------------------------------------------- présence en jeu
async function toggleInGame() {
  const { sb, state, toast } = c;
  const on = !inGame(c.me());
  const until = on ? new Date(Date.now() + 4 * 3600000).toISOString() : null;
  const { error } = await sb.from('profiles').update({ in_game_until: until }).eq('id', state.user.id);
  if (error) return toast(/in_game/i.test(error.message) ? 'Lance le script SQL « base complète » pour activer le statut en jeu.' : error.message, true);
  c.me().in_game_until = until;
  c.renderAll();
  toast(on ? '🎮 Tu es indiqué en jeu pour 4 h' : 'Tu n\'es plus indiqué en jeu');
}
/** Appelé par la synchro Game.log : prolonge le statut tant que le jeu tourne */
export async function keepInGame() {
  const p = c?.me();
  if (!p || (inGame(p) && new Date(p.in_game_until) - new Date() > 3 * 3600000)) return;
  const until = new Date(Date.now() + 4 * 3600000).toISOString();
  const { error } = await c.sb.from('profiles').update({ in_game_until: until }).eq('id', c.state.user.id);
  if (!error) { p.in_game_until = until; renderPresence(); }
}
function renderPresence() {
  if (!c?.state.user) return;
  const on = inGame(c.me());
  const b = c.$('#ingame-btn');
  b.classList.toggle('on', on);
  b.title = on ? `En jeu jusqu'à ${new Date(c.me().in_game_until).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })} (clic pour arrêter)` : 'Indiquer que je suis connecté en jeu';
  b.querySelector('.ig-text').textContent = on ? 'En jeu' : 'Hors jeu';
}

// ---------------------------------------------------------------- rendu
export function renderBadge() {
  if (!c?.state.user) return;
  const n = unread();
  for (const id of ['#notif-badge', '#bell-count']) { const el = c.$(id); el.hidden = !n; el.textContent = n > 99 ? '99+' : n; }
  renderPresence();
  // nouvelles notifications : petit message (et notification du navigateur si autorisée)
  for (const x of c.state.notifications || []) {
    if (seen.has(x.id)) continue;
    seen.add(x.id);
    if (firstLoad || x.read_at) continue;
    c.toast(`🔔 ${x.title}`);
    try { if (document.hidden && 'Notification' in window && Notification.permission === 'granted') new Notification(x.title, { body: x.body || '', icon: 'logo.svg' }); } catch { /* indisponible */ }
  }
  firstLoad = false;
}

const ICON = { rental_request: '🔑', rental_accepted: '✅', rental_refused: '❌', rental_ended: '⏹', rental_share: '💰', payroll_pending: '📨', payslip: '💵', payroll_rejected: '❌', payroll_approved: '✅', allocation_reverted: '↩' };

export function render() {
  if (!c?.state.user) return;
  const { $, esc, timeAgo, state } = c;
  renderBadge();
  if (state.notificationsMissing) { $('#notif-list').innerHTML = '<p class="empty">Lance le script SQL « base complète » pour activer les notifications.</p>'; return; }
  const list = (state.notifications || []).slice().sort((a, b) => b.created_at.localeCompare(a.created_at));
  $('#notif-list').innerHTML = list.length ? list.map((n) => `
    <article class="notif ${n.read_at ? '' : 'unread'}" data-notif="${n.id}">
      <div class="notif-icon">${ICON[n.kind] || '🔔'}</div>
      <div class="notif-body">
        <div class="notif-head"><strong>${esc(n.title)}</strong><small class="muted">${timeAgo(n.created_at)}</small></div>
        ${n.body ? `<div class="muted">${esc(n.body)}</div>` : ''}
        ${extra(n)}
      </div>
      <button type="button" class="icon-btn" data-notif-del="${n.id}" title="Supprimer">✕</button>
    </article>`).join('') : '<p class="empty">Aucune notification pour l\'instant.</p>';
  // tout est lu dès que la page est affichée
  if (!$('#tab-notifications').hidden && list.some((n) => !n.read_at)) markAllRead();
}

function extra(n) {
  const { esc, fmt, state } = c;
  const d = n.data || {};
  if (n.kind === 'rental_request') {
    const r = (state.rentals || []).find((x) => x.id === d.rental_id);
    if (!r) return '';
    if (r.message) return `<div class="notif-msg">« ${esc(r.message)} »</div>${rentalActions(r)}`;
    return rentalActions(r);
  }
  if (['rental_accepted', 'rental_share'].includes(n.kind)) {
    const r = (state.rentals || []).find((x) => x.id === d.rental_id);
    if (r && r.status === 'active' && new Date(r.ends_at) > new Date()) return `<div class="notif-actions"><button type="button" class="btn btn-sm btn-ghost" data-rent-end="${r.id}">⏹ Terminer la location</button></div>`;
    return '';
  }
  if (n.kind === 'payroll_pending') return c.isAdmin() ? '<div class="notif-actions"><button type="button" class="btn btn-sm" data-goto="admin">Ouvrir dans Admin</button></div>' : '';
  if (n.kind === 'payslip') {
    const pr = (state.payrolls || []).find((x) => x.id === d.payroll_id);
    if (!pr) return '';
    const me = (pr.data?.people || []).find((x) => x.member === state.user.id);
    if (!me) return '';
    const transfers = (pr.data?.transfers || []).filter((t) => t.from === me.name || t.to === me.name);
    return `<details class="payslip"><summary>Voir ma fiche de paie</summary>
      <table class="table compact"><tbody>
        <tr><td>Session</td><td class="num">${esc(pr.title || '—')}</td></tr>
        <tr><td>Vente totale</td><td class="num">${fmt(pr.revenue)} aUEC</td></tr>
        ${me.refund ? `<tr><td>Frais remboursés</td><td class="num">${fmt(me.refund)}</td></tr>` : ''}
        ${me.share != null ? `<tr><td>Part du bénéfice${me.pct != null ? ` (${String(me.pct).replace('.', ',')} %)` : ''}</td><td class="num">${fmt(me.share)}</td></tr>` : ''}
        ${me.explain ? `<tr><td>Calcul</td><td class="num muted">${esc(me.explain)}</td></tr>` : ''}
        <tr class="payslip-total"><td>À recevoir</td><td class="num">${fmt(me.total)} aUEC</td></tr>
      </tbody></table>
      ${me.edited ? '<p class="muted small">Montant ajusté par un admin.</p>' : ''}
      ${pr.review_note ? `<p class="muted small">Note de l'admin : ${esc(pr.review_note)}</p>` : ''}
      ${transfers.map((t) => `<div>💸 ${t.from === me.name ? `Tu donnes <b>${fmt(t.amount)}</b> à ${esc(t.to)}` : `${esc(t.from)} te donne <b>${fmt(t.amount)}</b>`}</div>`).join('')}
    </details>`;
  }
  return '';
}

function rentalActions(r) {
  const { fmt, state } = c;
  const label = { active: `✅ Acceptée · jusqu'au ${new Date(r.ends_at).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`, refused: '❌ Refusée', canceled: '↩ Annulée', ended: '⏹ Terminée' };
  if (r.status !== 'pending') return `<div class="muted small">${label[r.status] || r.status}</div>`;
  if (r.owner_id !== state.user.id) return '<div class="muted small">En attente de réponse…</div>';
  return `<div class="notif-actions">
    <span class="muted small">${r.mode === 'fixed' ? `Prix fixe : <b>${fmt(r.amount)} aUEC</b>` : `Part des gains : <b>${r.share_pct} %</b>`} · ${hLabel(r.hours)}</span>
    <button type="button" class="btn btn-sm btn-primary" data-rent-yes="${r.id}">✅ Accepter</button>
    <button type="button" class="btn btn-sm btn-ghost" data-rent-no="${r.id}">❌ Refuser</button>
  </div>`;
}

async function markAllRead() {
  const { sb, state } = c;
  const now = new Date().toISOString();
  (state.notifications || []).forEach((n) => { if (!n.read_at) n.read_at = now; });
  renderBadge();
  await sb.from('notifications').update({ read_at: now }).eq('user_id', state.user.id).is('read_at', null);
}

async function onClick(e) {
  const { sb, toast, loadAll, state } = c;
  const del = e.target.closest('[data-notif-del]');
  if (del) {
    const id = Number(del.dataset.notifDel);
    state.notifications = state.notifications.filter((n) => n.id !== id);
    render();
    await sb.from('notifications').delete().eq('id', id);
    return;
  }
  if (e.target.closest('[data-notif-clear]')) {
    if (!confirm('Supprimer toutes tes notifications ?')) return;
    state.notifications = [];
    render();
    await sb.from('notifications').delete().eq('user_id', state.user.id);
    return;
  }
  if (e.target.closest('[data-notif-perm]')) {
    if ('Notification' in window) Notification.requestPermission().then((p) => toast(p === 'granted' ? 'Notifications du navigateur activées 🔔' : 'Notifications du navigateur refusées', p !== 'granted'));
    return;
  }
  const g = e.target.closest('[data-goto]');
  if (g) { c.showTab(g.dataset.goto); return; }
  const yes = e.target.closest('[data-rent-yes]');
  const no = e.target.closest('[data-rent-no]');
  if (yes || no) {
    const { data, error } = await sb.rpc('respond_ship_rental', { p_id: Number((yes || no).dataset[yes ? 'rentYes' : 'rentNo']), p_accept: !!yes });
    if (error) return toast(error.message, true);
    toast(data === 'active' ? 'Location acceptée 🔑' : 'Demande refusée');
    await loadAll();
    return;
  }
  const end = e.target.closest('[data-rent-end]');
  if (end) {
    if (!confirm('Terminer cette location maintenant ?')) return;
    const { error } = await sb.rpc('cancel_ship_rental', { p_id: Number(end.dataset.rentEnd) });
    if (error) return toast(error.message, true);
    toast('Location terminée');
    await loadAll();
  }
}

// ---------------------------------------------------------------- demande de location
function openRentModal(fleetId) {
  const { state, esc, fmt, toast } = c;
  const row = (state.fleet || []).find((r) => r.id === fleetId);
  if (!row) return;
  const owner = state.profiles.find((p) => p.id === row.owner_id);
  if (!inGame(c.me())) return toast('Indique d\'abord que tu es en jeu (bouton 🎮 en haut) : la location n\'est possible que si vous êtes connectés tous les deux.', true);
  if (!inGame(owner)) return toast(`${owner?.pseudo || 'Le propriétaire'} n'est pas en jeu en ce moment : la location n'est possible que si vous êtes connectés tous les deux.`, true);
  let m = document.getElementById('rent-modal');
  if (!m) { m = document.createElement('div'); m.id = 'rent-modal'; m.className = 'modal'; document.body.appendChild(m); }
  m.innerHTML = `
    <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="rent-title">
      <button type="button" class="modal-close" data-rent-close title="Fermer">✕</button>
      <h2 id="rent-title">Louer le ${esc(row.ship_name)} de ${esc(owner.pseudo)}</h2>
      <form id="rent-form">
        <div class="seg rent-mode">
          <button type="button" data-mode="fixed" class="active">💰 Prix fixe</button>
          <button type="button" data-mode="share">📈 Part de mes gains</button>
        </div>
        <label class="rent-fixed">Prix de la location (aUEC)
          <input type="text" id="rent-amount" inputmode="decimal" placeholder="ex : 150k"></label>
        <label class="rent-share" hidden>Part de mes gains pour ${esc(owner.pseudo)} (%)
          <input type="number" id="rent-share" min="1" max="90" value="20"></label>
        <label>Durée
          <select id="rent-hours">${HOURS.map((h) => `<option value="${h}" ${h === 3 ? 'selected' : ''}>${hLabel(h)}</option>`).join('')}</select></label>
        <label>Message (optionnel)
          <input type="text" id="rent-msg" maxlength="150" placeholder="ex : pour un run de cargo vers Area 18"></label>
        <p class="muted small" id="rent-hint">Prix fixe : retiré de ton solde (${fmt(c.me().balance || 0)} aUEC) et ajouté à celui de ${esc(owner.pseudo)} quand il accepte.</p>
        <div class="modal-actions"><button type="button" class="btn btn-ghost" data-rent-close>Annuler</button><button type="submit" class="btn btn-primary">Envoyer la demande</button></div>
      </form>
    </div>`;
  m.hidden = false;
  let mode = 'fixed';
  m.onclick = (e) => {
    if (e.target === m || e.target.closest('[data-rent-close]')) { m.hidden = true; return; }
    const b = e.target.closest('.rent-mode [data-mode]');
    if (b) {
      mode = b.dataset.mode;
      m.querySelectorAll('.rent-mode button').forEach((x) => x.classList.toggle('active', x === b));
      m.querySelector('.rent-fixed').hidden = mode !== 'fixed';
      m.querySelector('.rent-share').hidden = mode !== 'share';
      m.querySelector('#rent-hint').textContent = mode === 'fixed'
        ? `Prix fixe : retiré de ton solde (${fmt(c.me().balance || 0)} aUEC) et ajouté à celui de ${owner.pseudo} quand il accepte.`
        : `Part des gains : pendant la location, choisis ce vaisseau dans « Vaisseau utilisé » en notant tes tâches ; ${owner.pseudo} reçoit automatiquement sa part.`;
    }
  };
  m.querySelector('#rent-form').onsubmit = async (e) => {
    e.preventDefault();
    const amount = c.parseAmount(m.querySelector('#rent-amount').value || '');
    const share = parseInt(m.querySelector('#rent-share').value, 10);
    if (mode === 'fixed' && !(amount > 0)) return toast('Indique le prix de la location (ex : 150k)', true);
    const { error } = await c.sb.rpc('request_ship_rental', {
      p_fleet: fleetId, p_mode: mode, p_amount: mode === 'fixed' ? amount : null, p_share: mode === 'share' ? share : null,
      p_hours: Number(m.querySelector('#rent-hours').value), p_message: m.querySelector('#rent-msg').value.trim() || null,
    });
    if (error) return toast(/request_ship_rental/i.test(error.message) ? 'Lance le script SQL « base complète » pour activer les locations.' : error.message, true);
    m.hidden = true;
    toast(`Demande envoyée à ${owner.pseudo} 🔑`);
    await c.loadAll();
  };
}
