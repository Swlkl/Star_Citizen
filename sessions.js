// =====================================================================
//  Sessions planifiées : proposer une sortie, présent / peut-être / absent,
//  prochaine session sur l'accueil, rappels navigateur
// =====================================================================
let c;
const NOTIFIED_KEY = 'sark-ev-notified';
const RSVP = { yes: { label: 'Présent', icon: '✅' }, maybe: { label: 'Peut-être', icon: '🤔' }, no: { label: 'Absent', icon: '❌' } };

export function init(ctx) {
  c = ctx;
  const { $ } = c;
  $('#ev-date').value = c.localDate();
  $('#ev-activity').innerHTML = c.SPECIALTIES.map((s) => `<option value="${c.esc(s.id)}">${s.icon} ${c.esc(s.label)}</option>`).join('') + '<option value="Autre">🎲 Autre</option>';
  $('#ev-form').addEventListener('submit', create);
  document.addEventListener('click', onClick);
  $('#ev-notify').addEventListener('click', enableNotifications);
  setInterval(checkReminders, 30000);
  setInterval(() => { if (c.state.user) { renderBadges(); if (!$('#tab-sessions').hidden) render(); } }, 60000);
}

const events = () => (c.state.events || []);
const rsvpsOf = (id) => (c.state.rsvps || []).filter((r) => r.event_id === id);
const myRsvp = (id) => rsvpsOf(id).find((r) => r.player_id === c.state.user?.id)?.status || null;
const endOf = (e) => new Date(new Date(e.starts_at).getTime() + (e.duration_min || 120) * 60000);
const notOver = () => events().filter((e) => endOf(e) > new Date()).sort((a, b) => a.starts_at.localeCompare(b.starts_at));
const upcoming = () => notOver().filter((e) => !e.canceled);

function countdown(e) {
  const now = Date.now();
  const start = new Date(e.starts_at).getTime();
  if (e.canceled) return '<span class="ev-state bad">Annulée</span>';
  if (now >= start && now < endOf(e).getTime()) return '<span class="ev-state live">● En cours</span>';
  if (now >= endOf(e).getTime()) return '<span class="ev-state">Terminée</span>';
  const min = Math.round((start - now) / 60000);
  if (min < 60) return `<span class="ev-state soon">dans ${min} min</span>`;
  if (min < 24 * 60) return `<span class="ev-state soon">dans ${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}</span>`;
  const d = Math.round(min / 1440);
  return `<span class="ev-state">dans ${d} jour${d > 1 ? 's' : ''}</span>`;
}

function card(e, { compact = false } = {}) {
  const { esc, who, specById, isOfficer, state } = c;
  const d = new Date(e.starts_at);
  const sp = specById(e.activity);
  const rs = rsvpsOf(e.id);
  const yes = rs.filter((r) => r.status === 'yes');
  const maybe = rs.filter((r) => r.status === 'maybe');
  const no = rs.filter((r) => r.status === 'no');
  const mine = myRsvp(e.id);
  const full = e.max_players && yes.length >= e.max_players;
  const canEdit = e.created_by === state.user?.id || isOfficer();
  const past = endOf(e) < new Date();
  return `
    <article class="ev-card ${e.canceled ? 'canceled' : ''} ${past ? 'past' : ''}" style="--gc:${sp?.color || 'var(--accent)'}">
      <div class="ev-date">
        <span class="ev-day">${d.toLocaleDateString('fr-FR', { weekday: 'short' })}</span>
        <span class="ev-num">${d.getDate()}</span>
        <span class="ev-month">${d.toLocaleDateString('fr-FR', { month: 'short' })}</span>
        <span class="ev-hour">${d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</span>
      </div>
      <div class="ev-body">
        <div class="ev-head">
          <strong class="ev-title">${sp ? sp.icon + ' ' : ''}${esc(e.title)}</strong>
          ${countdown(e)}
        </div>
        <div class="muted small">Par ${who(e.created_by)} · ${Math.round((e.duration_min || 120) / 60 * 10) / 10} h${e.location ? ` · 📍 ${esc(e.location)}` : ''}${e.max_players ? ` · ${yes.length}/${e.max_players} places` : ''}</div>
        ${!compact && e.description ? `<p class="ev-desc">${esc(e.description)}</p>` : ''}
        <div class="ev-people">
          ${yes.length ? `<span class="ev-group">✅ ${yes.map((r) => who(r.player_id, false)).join(' ')}</span>` : '<span class="muted small">Personne n\'a encore répondu « présent ».</span>'}
          ${maybe.length ? `<span class="ev-group">🤔 ${maybe.map((r) => who(r.player_id, false)).join(' ')}</span>` : ''}
          ${no.length ? `<span class="ev-group muted">❌ ${no.length}</span>` : ''}
        </div>
        ${e.canceled || past ? '' : `
        <div class="ev-actions">
          ${Object.entries(RSVP).map(([k, v]) => `<button type="button" class="btn btn-sm ${mine === k ? 'btn-primary' : 'btn-ghost'}" data-rsvp="${k}" data-ev="${e.id}" ${k === 'yes' && full && mine !== 'yes' ? 'disabled title="Complet"' : ''}>${v.icon} ${v.label}</button>`).join('')}
          ${!compact && canEdit ? `<button type="button" class="btn btn-sm btn-ghost" data-ev-cancel="${e.id}">Annuler</button>` : ''}
        </div>`}
        ${!compact && canEdit && (e.canceled || past) ? `<div class="ev-actions"><button type="button" class="btn btn-sm btn-ghost" data-ev-del="${e.id}">Supprimer</button></div>` : ''}
      </div>
    </article>`;
}

export function render() {
  if (!c) return;
  const { $, state } = c;
  if (state.eventsMissing) {
    $('#ev-upcoming').innerHTML = '<p class="empty">Lance le script SQL « base complète » pour activer les sessions.</p>';
    return;
  }
  // les sessions annulées restent visibles (barrées) jusqu'à leur date, pour prévenir les inscrits
  const up = notOver();
  $('#ev-upcoming').innerHTML = up.length ? up.map((e) => card(e)).join('') : '<p class="empty">Aucune session prévue. Propose la première !</p>';
  const past = events().filter((e) => endOf(e) <= new Date()).sort((a, b) => b.starts_at.localeCompare(a.starts_at)).slice(0, 15);
  $('#ev-past').innerHTML = past.length ? past.map((e) => card(e)).join('') : '<p class="empty">Rien pour l\'instant.</p>';
  renderNotifyState();
}

/** Pastille de l'onglet + prochaine session sur l'accueil */
export function renderBadges() {
  if (!c?.state.user) return;
  const { $ } = c;
  const soon = upcoming().filter((e) => new Date(e.starts_at) - new Date() < 7 * 86400000);
  const unanswered = soon.filter((e) => !myRsvp(e.id)).length;
  const badge = $('#session-badge');
  badge.hidden = !unanswered;
  badge.textContent = unanswered;
  const next = soon[0];
  const box = $('#next-session');
  box.hidden = !next;
  if (next) box.innerHTML = `<div class="card-head"><h2>📅 Prochaine session</h2><button type="button" class="btn btn-sm btn-ghost" data-goto-sessions>Toutes les sessions</button></div>${card(next, { compact: true })}`;
}

// ---------------------------------------------------------------- actions
async function create(e) {
  e.preventDefault();
  const { $, toast, sb } = c;
  const date = $('#ev-date').value;
  const time = $('#ev-time').value;
  if (!date || !time) return toast('Indique la date et l\'heure', true);
  const starts = new Date(`${date}T${time}`);
  if (starts < new Date(Date.now() - 3600000)) return toast('Cette date est déjà passée', true);
  const row = {
    title: $('#ev-title').value.trim(),
    activity: $('#ev-activity').value,
    starts_at: starts.toISOString(),
    duration_min: Number($('#ev-duration').value),
    location: $('#ev-location').value.trim() || null,
    description: $('#ev-desc').value.trim() || null,
    max_players: Number($('#ev-max').value) || null,
    created_by: c.state.user.id,
  };
  if (!row.title) return toast('Donne un titre à la session', true);
  const btn = e.submitter;
  btn.disabled = true;
  const { data, error } = await sb.from('events').insert(row).select().single();
  btn.disabled = false;
  if (error) return toast(/events|relation|schema cache/i.test(error.message) ? 'Lance le script SQL « base complète » pour activer les sessions.' : error.message, true);
  // l'organisateur est présent d'office
  if (data?.id) await sb.from('event_rsvps').upsert({ event_id: data.id, player_id: c.state.user.id, status: 'yes', updated_at: new Date().toISOString() });
  ['#ev-title', '#ev-location', '#ev-desc', '#ev-max'].forEach((s) => { $(s).value = ''; });
  toast('Session proposée 📅');
  await c.loadAll();
}

async function onClick(e) {
  if (!c?.state.user) return;
  const { toast, sb } = c;
  if (e.target.closest('[data-goto-sessions]')) { c.showTab('sessions'); return; }
  const r = e.target.closest('[data-rsvp]');
  if (r) {
    const id = Number(r.dataset.ev);
    const status = r.dataset.rsvp;
    const { error } = myRsvp(id) === status
      ? await sb.from('event_rsvps').delete().eq('event_id', id).eq('player_id', c.state.user.id)
      : await sb.from('event_rsvps').upsert({ event_id: id, player_id: c.state.user.id, status, updated_at: new Date().toISOString() });
    if (error) return toast(error.message, true);
    await c.loadAll();
    return;
  }
  const cancel = e.target.closest('[data-ev-cancel]');
  if (cancel) {
    if (!confirm('Annuler cette session ? Les participants la verront comme annulée.')) return;
    const { error } = await sb.from('events').update({ canceled: true }).eq('id', Number(cancel.dataset.evCancel));
    if (error) return toast(error.message, true);
    toast('Session annulée');
    await c.loadAll();
    return;
  }
  const del = e.target.closest('[data-ev-del]');
  if (del) {
    if (!confirm('Supprimer définitivement cette session ?')) return;
    const { error } = await sb.from('events').delete().eq('id', Number(del.dataset.evDel));
    if (error) return toast(error.message, true);
    await c.loadAll();
  }
}

// ---------------------------------------------------------------- rappels
function renderNotifyState() {
  const { $ } = c;
  const ok = 'Notification' in window;
  $('#ev-notify').hidden = !ok || Notification.permission === 'granted';
  $('#ev-notify-state').textContent = !ok ? 'Ton navigateur ne gère pas les notifications : les rappels s\'afficheront dans le site.'
    : Notification.permission === 'granted' ? '🔔 Rappels activés sur cet appareil.'
    : Notification.permission === 'denied' ? 'Notifications bloquées : autorise-les dans les réglages du navigateur pour ce site.' : '';
}

async function enableNotifications() {
  if (!('Notification' in window)) return;
  const p = await Notification.requestPermission();
  renderNotifyState();
  if (p === 'granted') new Notification('SARK MAGELAN', { body: 'Les rappels de sessions sont activés.', icon: 'logo.svg' });
}

function checkReminders() {
  if (!c?.state.user) return;
  let done = {};
  try { done = JSON.parse(localStorage.getItem(NOTIFIED_KEY)) || {}; } catch { /* indisponible */ }
  const now = Date.now();
  for (const e of upcoming()) {
    const start = new Date(e.starts_at).getTime();
    const mine = myRsvp(e.id);
    if (mine !== 'yes' && mine !== 'maybe') continue;
    if (start - now > 15 * 60000 || start - now < -5 * 60000 || done[e.id]) continue;
    done[e.id] = now;
    const body = `${e.title} commence ${start > now ? `dans ${Math.max(1, Math.round((start - now) / 60000))} min` : 'maintenant'}${e.location ? ` · ${e.location}` : ''}`;
    c.toast(`📅 ${body}`);
    if ('Notification' in window && Notification.permission === 'granted') {
      try { new Notification('Session SARK MAGELAN', { body, icon: 'logo.svg', tag: `ev-${e.id}` }); } catch { /* mobile */ }
    }
  }
  try { localStorage.setItem(NOTIFIED_KEY, JSON.stringify(done)); } catch { /* plein */ }
}

/** Sessions d'un jour (pour le calendrier kanban) */
export function eventsOn(isoDay) {
  if (!c) return [];
  return events().filter((e) => !e.canceled && c.localDate(new Date(e.starts_at)) === isoDay)
    .map((e) => ({ ...e, rsvps: rsvpsOf(e.id) }));
}
