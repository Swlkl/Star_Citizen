import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY, GROUP_NAME, LOGIN_DOMAIN } from './config.js?v=202612062116';
import * as adminMod from './admin.js?v=202612062116';
import * as sessionsMod from './sessions.js?v=202612062116';
import * as statsMod from './stats.js?v=202612062116';
import * as tradeMod from './trade.js?v=202612062116';
import * as patchMod from './patchnotes.js?v=202612062116';
import * as notifyMod from './notify.js?v=202612062116';
import * as profilesMod from './profiles.js?v=202612062116';
import * as treasuryMod from './treasury.js?v=202612062116';
import * as payoutMod from './payout.js?v=202612062116';
import * as logsyncMod from './logsync.js?v=202612062116';
import { openEquipment } from './equipment.js?v=202612062116';
import { loadShips, filterShips, shipFacets, priceOf, RENT_DAYS } from './ships.js?v=202612062116';
import { openMining, openSalvage, ensureMiningModel, oresRanked, oreById, refiningPlan, miningSystems, setCalcHooks } from './mining.js?v=202612062116';

const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const SC_API = 'https://api.star-citizen.wiki/api/vehicles';

// ---------------------------------------------------------------- état
const state = {
  user: null,
  profiles: [],
  goals: [],
  gains: [],
  period: 'today',
  goalKind: 'ship',
  pickedShip: null,
  channel: null,
};

// ---------------------------------------------------------------- utilitaires
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/** N'accepte que les liens http(s) et neutralise les caractères dangereux dans un url('...') CSS */
function safeUrl(u) {
  try {
    const url = new URL(String(u || '').trim());
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
    return url.href.replace(/['"()\\\s<>]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0'));
  } catch { return ''; }
}
const nf = new Intl.NumberFormat('fr-FR');
const fmt = (n) => nf.format(Math.round(n || 0));
const fmtShort = (n) => (n >= 1e9 ? `${(n / 1e9).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Md`
  : n >= 1e6 ? `${(n / 1e6).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} M`
  : n >= 1e3 ? `${Math.round(n / 1e3)} k` : String(Math.round(n || 0)));
const localDate = (d = new Date()) => d.toLocaleDateString('sv-SE'); // AAAA-MM-JJ, heure locale
const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return localDate(d); };
const prettyDate = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' });

/** "250k" -> 250000, "1,5M" -> 1500000, "34 398 000" -> 34398000 */
function parseAmount(str) {
  const s = String(str).toLowerCase().replace(/[\s  ]/g, '').replace(',', '.');
  const m = s.match(/^(\d+(?:\.\d+)?)(k|m|b)?$/);
  if (!m) return NaN;
  const mult = { k: 1e3, m: 1e6, b: 1e9 }[m[2]] || 1;
  return Math.round(parseFloat(m[1]) * mult);
}

const pseudo = (id) => state.profiles.find((p) => p.id === id)?.pseudo ?? '???';
const goalById = (id) => state.goals.find((g) => g.id === id);

// ---------------------------------------------------------------- grades (spécialité + niveau)
const SPECIALTIES = [
  { id: 'Salvage', label: 'Salvage', icon: '♻', color: '#3ddc97' },
  { id: 'Minage', label: 'Minage', icon: '⛏', color: '#39c6ff' },
  { id: 'Cargo / Commerce', label: 'Cargo', icon: '📦', color: '#ffb547' },
  { id: 'Primes', label: 'Chasse de primes', icon: '⚔', color: '#ff5d6c' },
  { id: 'Missions', label: 'Missions', icon: '📜', color: '#b98cff' },
  { id: 'Récupération / Loot', label: 'Récupération', icon: '🧰', color: '#c9d6e3' },
];
// seuils = aUEC gagnés au total dans les tâches de ce secteur
const LEVELS = [
  { n: 1, name: 'Recrue', min: 0 },
  { n: 2, name: 'Apprenti', min: 1e6 },
  { n: 3, name: 'Opérateur', min: 5e6 },
  { n: 4, name: 'Confirmé', min: 15e6 },
  { n: 5, name: 'Expert', min: 40e6 },
  { n: 6, name: 'Vétéran', min: 100e6 },
  { n: 7, name: 'Maître', min: 250e6 },
  { n: 8, name: 'Légende', min: 500e6 },
];
const specById = (id) => SPECIALTIES.find((x) => x.id === id);

function levelFor(amount) {
  let i = LEVELS.length - 1;
  while (i > 0 && amount < LEVELS[i].min) i--;
  const cur = LEVELS[i];
  const next = LEVELS[i + 1] || null;
  const pct = next ? Math.min(100, ((amount - cur.min) / (next.min - cur.min)) * 100) : 100;
  return { ...cur, next, pct, amount };
}

/** aUEC gagnés par un joueur dans un secteur (toutes ses tâches, perso comprises) */
function earnedIn(playerId, specId) {
  return state.gains.filter((g) => g.player_id === playerId && g.activity === specId).reduce((t, g) => t + Number(g.amount), 0);
}

/** Grade d'un joueur dans un secteur */
function gradeOf(playerId, specId) {
  const spec = specById(specId);
  if (!spec) return null;
  return { spec, ...levelFor(earnedIn(playerId, specId)) };
}
const mainGrade = (playerId) => gradeOf(playerId, state.profiles.find((p) => p.id === playerId)?.specialty);

/** Petite pastille de grade (secteur principal) */
function gradeBadge(playerId, big = false) {
  const g = mainGrade(playerId);
  if (!g) return '';
  return `<span class="grade-badge ${big ? 'big' : ''}" style="--gc:${g.spec.color}" title="${esc(g.spec.label)} · ${g.name} (niveau ${g.n})">${g.spec.icon} ${big ? `${esc(g.spec.label)} · ${g.name}` : g.n}</span>`;
}
/** Pseudo + pastille de grade (HTML) */
const who = (id, strong = true) => `<span class="who">${strong ? `<strong>${esc(pseudo(id))}</strong>` : esc(pseudo(id))}${gradeBadge(id)}</span>`;

let toastTimer;
function toast(msg, isError = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.toggle('err', isError);
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 3000);
}

// ---------------------------------------------------------------- authentification
function showLogin() {
  $('#app-view').hidden = true;
  $('#login-view').hidden = false;
}

async function enter(user) {
  state.user = user;
  requestAnimationFrame(() => document.documentElement.style.setProperty('--top-h', `${$('.topbar').offsetHeight}px`));
  $('#login-view').hidden = true;
  $('#app-view').hidden = false;
  resetEndTime();
  try {
    await loadAll();
    let last = 'today';
    try { last = localStorage.getItem('last-tab') || 'today'; } catch { /* indisponible */ }
    if (last === 'admin' && !isOfficer()) last = 'today';
    const spec = me().specialty;
    if (spec && [...$('#gain-activity').options].some((o) => o.value === spec)) $('#gain-activity').value = spec;
    showTab(last);
  } catch (e) {
    console.error(e);
    toast('Erreur de chargement : ' + e.message, true);
  }
  subscribe();
  loadChat().catch(console.error);
}

function leave() {
  state.user = null;
  if (state.channel) { sb.removeChannel(state.channel); state.channel = null; }
  if (chat.channel) { sb.removeChannel(chat.channel); chat.channel = null; }
  chat.msgs = []; chat.unread = 0;
  renderChat();
  showLogin();
}

/** "Nova" -> "nova@sark.local" ; un email complet est gardé tel quel */
function toEmail(id) {
  const v = id.trim().toLowerCase();
  return v.includes('@') ? v : `${v}@${LOGIN_DOMAIN || 'sark.local'}`;
}

$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('#login-btn');
  const err = $('#login-error');
  btn.disabled = true;
  err.hidden = true;
  const { error } = await sb.auth.signInWithPassword({
    email: toEmail($('#login-email').value),
    password: $('#login-password').value,
  });
  btn.disabled = false;
  if (error) {
    err.textContent = error.message.includes('Invalid login') ? 'Pseudo ou mot de passe incorrect.' : error.message;
    err.hidden = false;
  }
});

$('#logout-btn').addEventListener('click', () => sb.auth.signOut());

// ---------------------------------------------------------------- profil
const me = () => state.profiles.find((p) => p.id === state.user?.id) || {};
const isOfficer = () => ['officer', 'admin'].includes(me().role);
const isAdmin = () => me().role === 'admin';
const ROLE_LABEL = { admin: '👑 Admin', officer: '⭐ Officier', member: 'Membre' };
const DB_UPDATE_MSG = 'La base doit être mise à jour pour le profil (script SQL dans le chat).';

function openProfile() {
  const p = me();
  $('#pf-pseudo').value = p.pseudo || '';
  $('#pf-discord').value = p.discord || '';
  $('#pf-balance').value = p.balance ? fmt(p.balance) : '';
  $('#pf-pledge').value = p.pledge ? fmt(p.pledge) : '';
  $('#pw-user').value = state.user?.email || '';
  $('#password-form').reset();
  $('#pw-user').value = state.user?.email || '';
  renderProfileSummary();
  renderGroupFunds();
  $('#mf-search').value = '';
  $('#mf-results').hidden = true;
  renderMyFleet();
  renderSpecialtyForm();
  $('#profile-modal').hidden = false;
  document.body.classList.add('modal-open');
  setTimeout(() => $('#pf-balance').focus(), 50);
}

function closeProfile() {
  $('#profile-modal').hidden = true;
  document.body.classList.remove('modal-open');
}

function readMoney(sel) {
  const raw = $(sel).value.trim();
  if (!raw) return 0;
  return parseAmount(raw);
}

function renderProfileSummary() {
  const balance = readMoney('#pf-balance');
  const pledge = readMoney('#pf-pledge');
  const el = $('#pf-summary');
  if (Number.isNaN(balance) || Number.isNaN(pledge)) {
    el.className = 'pf-summary err';
    el.textContent = 'Montant invalide (ex : 1M, 250k, 1500000).';
    return;
  }
  if (pledge > balance) {
    el.className = 'pf-summary err';
    el.textContent = `Tu ne peux pas donner plus que ce que tu as (${fmt(balance)} aUEC).`;
    return;
  }
  el.className = 'pf-summary';
  el.textContent = balance
    ? `Tu gardes ${fmt(balance - pledge)} aUEC pour toi et mets ${fmt(pledge)} aUEC à disposition des projets (${Math.round((pledge / balance) * 100)} %).`
    : 'Indique combien d\'aUEC a ton personnage.';
}

function renderGroupFunds() {
  const list = state.profiles.filter((p) => Number(p.pledge) > 0).sort((a, b) => b.pledge - a.pledge);
  const total = list.reduce((s, p) => s + Number(p.pledge), 0);
  $('#pf-group-list').innerHTML = list.length
    ? list.map((p) => `<li><span>${esc(p.pseudo)}</span><strong>${fmt(p.pledge)} aUEC</strong></li>`).join('') +
      `<li class="total"><span>Total du groupe</span><strong>${fmt(total)} aUEC</strong></li>`
    : `<li class="muted">Personne n'a encore mis d'argent à disposition.</li>`;
}

$('#me-btn').addEventListener('click', openProfile);
$('#profile-close').addEventListener('click', closeProfile);
$('#profile-modal').addEventListener('click', (e) => { if (e.target.id === 'profile-modal') closeProfile(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#profile-modal').hidden) closeProfile(); });
['#pf-balance', '#pf-pledge'].forEach((sel) => $(sel).addEventListener('input', renderProfileSummary));

$('.pledge-quick').addEventListener('click', (e) => {
  const b = e.target.closest('[data-pct]');
  if (!b) return;
  const balance = readMoney('#pf-balance');
  if (!balance || Number.isNaN(balance)) return toast('Indique d\'abord l\'argent de ton personnage', true);
  const pct = Number(b.dataset.pct);
  $('#pf-pledge').value = pct ? fmt(Math.round((balance * pct) / 100)) : '';
  renderProfileSummary();
});

$('#profile-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = $('#pf-pseudo').value.trim().slice(0, 32);
  const balance = readMoney('#pf-balance');
  const pledge = readMoney('#pf-pledge');
  if (!name) return toast('Le pseudo ne peut pas être vide', true);
  if (Number.isNaN(balance) || Number.isNaN(pledge)) return toast('Montant invalide (ex : 1M, 250k)', true);
  if (pledge > balance) return toast('Tu ne peux pas donner plus que ce que tu as', true);
  const btn = e.submitter;
  btn.disabled = true;
  const specialty = $('#pf-spec').value || null;
  const secondary = $$('#pf-secondary input:checked').map((i) => i.value).filter((v) => v !== specialty);
  const discord = $('#pf-discord').value.trim().slice(0, 40) || null;
  let { error } = await sb.from('profiles')
    .update({ pseudo: name, balance, pledge, specialty, secondary, discord, updated_at: new Date().toISOString() })
    .eq('id', state.user.id);
  if (error && /discord/i.test(error.message)) {
    ({ error } = await sb.from('profiles').update({ pseudo: name, balance, pledge, specialty, secondary, updated_at: new Date().toISOString() }).eq('id', state.user.id));
    if (!error) toast('Pseudo Discord non enregistré : lance le script SQL « base complète ».', true);
  }
  btn.disabled = false;
  if (error) {
    if (/specialty|secondary/i.test(error.message)) return toast('La base doit être mise à jour pour les grades (script SQL dans le chat).', true);
    return toast(/balance|pledge|updated_at/i.test(error.message) ? DB_UPDATE_MSG : error.message, true);
  }
  await loadAll();
  renderGroupFunds();
  toast('Profil enregistré ✔');
});

$('#password-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const current = $('#pw-current').value;
  const next = $('#pw-new').value;
  if (next.length < 6) return toast('Le nouveau mot de passe doit faire au moins 6 caractères', true);
  if (next !== $('#pw-confirm').value) return toast('Les deux nouveaux mots de passe ne correspondent pas', true);
  if (next === current) return toast('Le nouveau mot de passe est identique à l\'actuel', true);
  const btn = e.submitter;
  btn.disabled = true;
  // on vérifie d'abord le mot de passe actuel
  const check = await sb.auth.signInWithPassword({ email: state.user.email, password: current });
  if (check.error) { btn.disabled = false; return toast('Mot de passe actuel incorrect', true); }
  const { error } = await sb.auth.updateUser({ password: next });
  btn.disabled = false;
  if (error) return toast('Impossible de changer le mot de passe : ' + error.message, true);
  $('#password-form').reset();
  $('#pw-user').value = state.user?.email || '';
  toast('Mot de passe changé ✔');
});

// ---- spécialité (profil)
function gradeRow(g, main = false) {
  return `
    <div class="grade-row ${main ? 'main' : ''}" style="--gc:${g.spec.color}">
      <div class="grade-head">
        <span><span class="grade-icon">${g.spec.icon}</span> <strong>${esc(g.spec.label)}</strong>${main ? ' <small class="muted">(principale)</small>' : ''}</span>
        <span class="grade-level">Niv. ${g.n} · ${g.name}</span>
      </div>
      <div class="grade-bar"><span style="width:${g.pct}%"></span></div>
      <div class="muted small">${fmt(g.amount)} aUEC gagnés${g.next ? ` · prochain niveau (${g.next.name}) à ${fmt(g.next.min)}` : ' · niveau maximum atteint 🏆'}</div>
    </div>`;
}

function renderSpecialtyForm() {
  const p = me();
  const sel = $('#pf-spec');
  sel.innerHTML = `<option value="">— Choisir ma spécialité —</option>` + SPECIALTIES.map((x) => `<option value="${esc(x.id)}">${x.icon} ${esc(x.label)}</option>`).join('');
  sel.value = p.specialty || '';
  const sec = new Set(p.secondary || []);
  $('#pf-secondary').innerHTML = SPECIALTIES.map((x) => `
    <label class="spec-chip" data-spec="${esc(x.id)}" ${x.id === sel.value ? 'hidden' : ''}>
      <input type="checkbox" value="${esc(x.id)}" ${sec.has(x.id) ? 'checked' : ''}> ${x.icon} ${esc(x.label)}
    </label>`).join('');
  renderMyGrades();
}

function renderMyGrades() {
  const main = $('#pf-spec').value;
  const secs = $$('#pf-secondary input:checked').map((i) => i.value).filter((v) => v !== main);
  const rows = [main && gradeRow(gradeOf(state.user.id, main), true), ...secs.map((sId) => gradeRow(gradeOf(state.user.id, sId)))].filter(Boolean);
  $('#pf-grades').innerHTML = rows.length ? rows.join('') : '<p class="muted small">Choisis ta spécialité : tu commences au niveau 1 (Recrue) et tu montes en enregistrant des tâches de ce secteur.</p>';
}

$('#pf-spec').addEventListener('change', () => {
  const main = $('#pf-spec').value;
  $$('#pf-secondary .spec-chip').forEach((l) => {
    const isMain = l.dataset.spec === main;
    l.hidden = isMain;
    if (isMain) l.querySelector('input').checked = false;
  });
  renderMyGrades();
});
$('#pf-secondary').addEventListener('change', renderMyGrades);

// ---------------------------------------------------------------- données
async function fetchAll(table, orderCol) {
  const size = 1000;
  let from = 0;
  let rows = [];
  for (;;) {
    const { data, error } = await sb.from(table).select('*').order(orderCol, { ascending: false }).range(from, from + size - 1);
    if (error) throw error;
    rows = rows.concat(data);
    if (data.length < size) break;
    from += size;
  }
  return rows;
}

async function loadAll() {
  const opt = (table, order, flag) => fetchAll(table, order).then((r) => { state[flag] = false; return r; })
    .catch(() => { state[flag] = true; return []; });
  const [profiles, goals, gains, fleet, activity, contribs, events, rsvps, seasons, treasury, allocations, allocVotes, notifications, rentals, payrolls] = await Promise.all([
    fetchAll('profiles', 'pseudo'),
    fetchAll('goals', 'created_at'),
    fetchAll('gains', 'earned_on'),
    fetchAll('fleet', 'created_at').then((r) => { state.fleetMissing = false; return r; })
      .catch(() => { state.fleetMissing = true; return []; }),
    (async () => {
      try {
        const { data, error } = await sb.from('activity').select('*').order('created_at', { ascending: false }).limit(300);
        state.activityMissing = !!error;
        return data || [];
      } catch { state.activityMissing = true; return []; }
    })(),
    fetchAll('goal_contributions', 'created_at').then((r) => { state.contribsMissing = false; return r; })
      .catch(() => { state.contribsMissing = true; return []; }),
    opt('events', 'starts_at', 'eventsMissing'),
    opt('event_rsvps', 'updated_at', 'rsvpsMissing'),
    opt('seasons', 'started_at', 'seasonsMissing'),
    opt('treasury', 'created_at', 'treasuryMissing'),
    opt('allocations', 'created_at', 'allocationsMissing'),
    opt('allocation_votes', 'created_at', 'votesMissing'),
    opt('notifications', 'created_at', 'notificationsMissing'),
    opt('rental_requests', 'created_at', 'rentalsMissing'),
    opt('payrolls', 'created_at', 'payrollsMissing'),
  ]);
  state.profiles = profiles.sort((a, b) => a.pseudo.localeCompare(b.pseudo, 'fr'));
  state.goals = goals;
  state.gains = gains.sort((a, b) => (b.earned_on + b.created_at).localeCompare(a.earned_on + a.created_at));
  state.fleet = fleet;
  state.contribs = contribs;
  state.activity = activity.sort((a, b) => b.created_at.localeCompare(a.created_at));
  state.events = events;
  state.rsvps = rsvps;
  state.seasons = seasons;
  state.treasury = treasury;
  state.allocations = allocations;
  state.allocVotes = allocVotes;
  state.notifications = notifications;
  state.rentals = rentals;
  state.payrolls = payrolls;
  lastFullLoad = Date.now();
  renderAll();
  fixMissingImages();
}

// ---------------------------------------------------------------- temps réel : on applique les changements reçus
let lastFullLoad = 0;
const TABLE_KEY = {
  gains: 'gains', goals: 'goals', profiles: 'profiles', fleet: 'fleet', goal_contributions: 'contribs',
  events: 'events', event_rsvps: 'rsvps', seasons: 'seasons', activity: 'activity',
  treasury: 'treasury', allocations: 'allocations', allocation_votes: 'allocVotes',
  notifications: 'notifications', rental_requests: 'rentals', payrolls: 'payrolls',
};
const rowKey = (table, r) => (table === 'event_rsvps' ? `${r.event_id}:${r.player_id}` : table === 'allocation_votes' ? `${r.allocation_id}:${r.player_id}` : r.id);
function resortState(key) {
  if (key === 'profiles') state.profiles.sort((a, b) => a.pseudo.localeCompare(b.pseudo, 'fr'));
  if (key === 'gains') state.gains.sort((a, b) => (b.earned_on + b.created_at).localeCompare(a.earned_on + a.created_at));
  if (key === 'activity') { state.activity.sort((a, b) => b.created_at.localeCompare(a.created_at)); state.activity.length = Math.min(state.activity.length, 300); }
  if (key === 'events') state.events.sort((a, b) => a.starts_at.localeCompare(b.starts_at));
}
function applyRealtime(table, payload) {
  const key = TABLE_KEY[table];
  if (!key || !state.user) return;
  const list = state[key] || (state[key] = []);
  const { eventType, new: nw, old } = payload;
  if (eventType === 'INSERT' && nw) {
    if (!list.some((r) => rowKey(table, r) === rowKey(table, nw))) list.push(nw);
  } else if (eventType === 'UPDATE' && nw) {
    const i = list.findIndex((r) => rowKey(table, r) === rowKey(table, nw));
    if (i >= 0) list[i] = { ...list[i], ...nw }; else list.push(nw);
  } else if (eventType === 'DELETE' && old) {
    const k = rowKey(table, old);
    state[key] = list.filter((r) => rowKey(table, r) !== k);
  }
  resortState(key);
  renderSoon();
}
let renderTimer;
function renderSoon() {
  clearTimeout(renderTimer);
  renderTimer = setTimeout(() => { try { renderAll(); } catch (e) { console.error(e); } }, 150);
}
// filet de sécurité : rechargement complet si l'onglet revient après une absence, et toutes les 5 min
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && state.user && Date.now() - lastFullLoad > 2 * 60000) loadAll().catch(console.error);
});
setInterval(() => {
  if (state.user && document.visibilityState === 'visible' && Date.now() - lastFullLoad > 5 * 60000) loadAll().catch(console.error);
}, 60000);

function subscribe() {
  if (state.channel) return;
  let ch = sb.channel('tracker');
  for (const table of Object.keys(TABLE_KEY)) {
    ch = ch.on('postgres_changes', { event: table === 'activity' ? 'INSERT' : '*', schema: 'public', table }, (p) => applyRealtime(table, p));
  }
  state.channel = ch.subscribe();
}

// ---------------------------------------------------------------- calculs
function totalsByPlayer(gains) {
  const map = new Map();
  for (const g of gains) map.set(g.player_id, (map.get(g.player_id) || 0) + Number(g.amount));
  return [...map.entries()].map(([id, total]) => ({ id, total })).sort((a, b) => b.total - a.total);
}

function gainsForPeriod(period, { withPersonal = false } = {}) {
  const today = localDate();
  const start = {
    today,
    week: daysAgo(6),
    month: today.slice(0, 8) + '01',
    all: currentSeasonStart(),
  }[period];
  return (withPersonal ? state.gains : groupGains()).filter((g) => g.earned_on >= start && g.earned_on <= today);
}

/** Saison en cours (wipe) : date de début AAAA-MM-JJ */
const currentSeason = () => (state.seasons || []).filter((x) => !x.ended_at).sort((a, b) => b.started_at.localeCompare(a.started_at))[0] || null;
const currentSeasonStart = () => (currentSeason() ? localDate(new Date(currentSeason().started_at)) : '0000-00-00');

/** Gains rapportés au groupe (hors gains personnels) */
const groupGains = () => state.gains.filter((g) => !g.personal);
window.__who = (id) => who(id);

const sum = (arr) => arr.reduce((s, g) => s + Number(g.amount), 0);

const isCount = (goal) => goal.kind === 'missions';
/** Tâches qui alimentent un objectif (salvage : automatique par activité et date) */
function goalGains(goal) {
  if (goal.kind === 'salvage') {
    const since = goal.details?.since || (goal.created_at || '').slice(0, 10);
    return state.gains.filter((g) => g.goal_id === goal.id || (g.activity === 'Salvage' && g.earned_on >= since
      && (!goal.personal || g.player_id === goal.created_by)));
  }
  return state.gains.filter((g) => g.goal_id === goal.id);
}
function goalProgress(goal) {
  const gains = goalGains(goal);
  if (isCount(goal)) {
    const parts = gains.map((g) => ({ player_id: g.player_id, amount: Math.max(1, Number(g.missions) || 1) }));
    const collected = sum(parts);
    return { collected, pct: Math.min(100, (collected / goal.target) * 100), contributors: totalsByPlayer(parts), pending: [], pendingTotal: 0 };
  }
  const contribs = (state.contribs || []).filter((c) => c.goal_id === goal.id);
  const confirmed = contribs.filter((c) => c.status === 'confirmed');
  const pending = contribs.filter((c) => c.status === 'pending');
  // cagnotte de l'orga affectée par vote : part du compte de l'orga + part de chaque joueur
  const allocParts = goal.personal ? [] : (state.allocations || []).filter((a) => a.goal_id === goal.id && a.status === 'approved').flatMap((a) => {
    const d = a.details || {};
    const list = (d.from_pledges || []).map((x) => ({ player_id: x.player, amount: Number(x.amount) }));
    const org = d.from_cash != null ? Number(d.from_cash) : Number(a.amount) - list.reduce((t, x) => t + x.amount, 0);
    return org > 0 ? [{ player_id: '__org', amount: org }, ...list] : list;
  });
  // contributions confirmées (argent du propriétaire, dons reçus) comptées comme des gains
  const parts = [...gains, ...confirmed.map((c) => ({ player_id: c.from_id, amount: c.amount })), ...allocParts];
  const collected = sum(parts);
  return {
    collected,
    pct: Math.min(100, (collected / goal.target) * 100),
    contributors: totalsByPlayer(parts),
    pending,
    pendingTotal: sum(pending),
  };
}
const isOwner = (goal) => goal.created_by === state.user?.id;
/** Objectif personnel d'un autre joueur : pas de contribution directe ni de validation */
const lockedFor = (goal) => goal.personal && !isOwner(goal);

// ---------------------------------------------------------------- rendu
function renderAll() {
  $('#me-btn').dataset.me = state.user.id;
  $('#me-btn').innerHTML = `${esc(pseudo(state.user.id))}${gradeBadge(state.user.id)}`;
  renderSelects();
  renderStats();
  renderLeaderboard();
  renderGoals();
  renderHistory();
  renderActivity();
  renderTaskSuggestions();
  renderCalendar();
  renderDonInbox();
  treasuryMod.render();
  notifyMod.renderBadge();
  if (!$('#tab-notifications').hidden) notifyMod.render();
  if (!$('#tab-profile').hidden) profilesMod.render();
  if (chat.loaded) renderChat();
  $('#admin-tab').hidden = !isOfficer();
  sessionsMod.renderBadges();
  if (!$('#tab-sessions').hidden) sessionsMod.render();
  if (!$('#tab-stats').hidden) statsMod.render();
  if (!$('#tab-admin').hidden) adminMod.render();
  if (!$('#tab-calendar').hidden) logsyncMod.render();
  renderFleet();
  renderFleetRoi();
  renderGainShips();
  renderMembers();
  if (!$('#profile-modal').hidden) renderMyFleet();
  if (goalForm.ships && !$('#goal-ship-panel').hidden) renderCatalog();
}

function renderSelects() {
  // la tâche est toujours attribuée au joueur connecté
  $('#gain-player').textContent = pseudo(state.user.id);

  // objectifs actifs
  const goalSel = $('#gain-goal');
  let prevGoal = goalSel.value;
  if (!prevGoal) { try { prevGoal = localStorage.getItem('gain-target') || 'personal'; } catch { prevGoal = 'personal'; } }
  const active = state.goals.filter((g) => !g.completed && !g.personal && g.kind !== 'salvage');
  const minePerso = state.goals.filter((g) => !g.completed && g.personal && isOwner(g) && g.kind !== 'salvage');
  const othersPerso = state.goals.filter((g) => !g.completed && g.personal && !isOwner(g) && !isCount(g) && g.kind !== 'salvage');
  goalSel.innerHTML = `<option value="personal">👤 Gain personnel (pour moi, pas pour le groupe)</option>
    <option value="pot">🏦 Cagnotte du groupe (aucun objectif précis)</option>` +
    (minePerso.length ? `<optgroup label="Mes objectifs perso">${minePerso.map((g) => `<option value="${g.id}">${isCount(g) ? '📜' : '👤'} ${esc(g.title)}</option>`).join('')}</optgroup>` : '') +
    (active.length ? `<optgroup label="Contribuer à un projet du groupe">${active.map((g) => `<option value="${g.id}">${isCount(g) ? '📜' : '🎯'} ${esc(g.title)}</option>`).join('')}</optgroup>` : '') +
    (othersPerso.length ? `<optgroup label="🎁 Faire un don à… (objectif perso d'un autre joueur)">${othersPerso.map((g) => `<option value="${g.id}">🎁 ${esc(pseudo(g.created_by))} — ${esc(g.title)}</option>`).join('')}</optgroup>` : '');
  goalSel.value = ['personal', 'pot'].includes(prevGoal) || [...active, ...minePerso, ...othersPerso].some((g) => String(g.id) === prevGoal) ? prevGoal : 'personal';
  updateMissionsField();
  syncGoalActivity();

  // filtre historique
  const histSel = $('#history-player');
  const prevHist = histSel.value || 'all';
  histSel.innerHTML = `<option value="all">Tous les joueurs</option>` +
    state.profiles.map((p) => `<option value="${p.id}">${esc(p.pseudo)}</option>`).join('');
  histSel.value = prevHist;
}

function renderStats() {
  const today = gainsForPeriod('today');
  const ranking = totalsByPlayer(today);
  $('#stat-today').textContent = fmt(sum(today));
  $('#stat-count').textContent = today.length;
  $('#stat-all').textContent = fmt(sum(groupGains()));
  // projets perso
  const perso = state.gains.filter((g) => g.personal);
  $('#stat-perso-today').textContent = fmt(sum(perso.filter((g) => g.earned_on === localDate())));
  $('#stat-perso-all').textContent = fmt(sum(perso));
  const pGoals = state.goals.filter((g) => g.personal && !g.completed);
  const mine = pGoals.filter((g) => g.created_by === state.user?.id).length;
  $('#stat-perso-goals').textContent = pGoals.length;
  $('#stat-perso-goals-sub').textContent = pGoals.length ? `dont ${mine} à toi` : '';
  // temps de jeu : durée de toutes les tâches avec heure de début et de fin
  const mins = state.gains.reduce((t, g) => t + (g.started_at && g.ended_at ? minutesBetween(hhmm(g.started_at), hhmm(g.ended_at)) || 0 : 0), 0);
  $('#stat-minutes').textContent = fmt(mins);
  $('#stat-minutes-sub').textContent = mins >= 60 ? `minutes · soit ${fmt(Math.floor(mins / 60))} h ${String(mins % 60).padStart(2, '0')}` : 'minutes';
  if (ranking.length) {
    $('#stat-top').textContent = '🏆 ' + pseudo(ranking[0].id);
    $('#stat-top-amount').textContent = fmt(ranking[0].total) + ' aUEC';
  } else {
    $('#stat-top').textContent = '—';
    $('#stat-top-amount').textContent = '';
  }
}

function renderLeaderboard() {
  // le classement compte tout ce que chacun a gagné, projets perso compris
  const gains = gainsForPeriod(state.period, { withPersonal: true });
  const ranking = totalsByPlayer(gains);
  const persoOf = (id) => gains.filter((g) => g.player_id === id && g.personal).reduce((t, g) => t + Number(g.amount), 0);
  const total = sum(gains);
  const max = ranking[0]?.total || 1;
  const el = $('#leaderboard');
  if (!ranking.length) {
    el.innerHTML = `<li class="empty">Personne n'a encore rien rapporté sur cette période.</li>`;
    return;
  }
  el.innerHTML = ranking.map((r, i) => `
    <li class="lb-item">
      <span class="lb-rank">${i + 1}</span>
      <div>
        <div class="lb-name"><span>${who(r.id, false)}</span><span class="lb-share">${Math.round((r.total / total) * 100)} %</span></div>
        <div class="lb-bar" title="Groupe : ${fmt(r.total - persoOf(r.id))} · Perso : ${fmt(persoOf(r.id))}"><span style="width:${((r.total - persoOf(r.id)) / max) * 100}%"></span><span class="lb-perso" style="width:${(persoOf(r.id) / max) * 100}%"></span></div>
        ${persoOf(r.id) ? `<div class="lb-split muted">dont ${fmt(persoOf(r.id))} en perso</div>` : ''}
      </div>
      <span class="lb-amount">${fmt(r.total)}</span>
    </li>`).join('');
}

function goalCard(goal, { compact = false } = {}) {
  const { collected, pct, contributors, pending, pendingTotal } = goalProgress(goal);
  const reached = collected >= goal.target;
  const remaining = Math.max(0, goal.target - collected);
  const k = KIND[goal.kind] || KIND.money;
  const unit = isCount(goal) ? (goal.target > 1 ? 'missions' : 'mission') : 'aUEC';
  const extra = goal.kind === 'missions' && goal.details?.mission_type ? `<div class="goal-detail">📜 ${esc(goal.details.mission_type)}</div>`
    : goal.kind === 'salvage' ? `<div class="goal-detail">♻ Compte les tâches Salvage depuis le ${prettyDate(goal.details?.since || (goal.created_at || '').slice(0, 10))}${goal.personal ? ' (les tiennes)' : ''}</div>` : '';
  const imgUrl = safeUrl(goal.image_url);
  const img = imgUrl
    ? `<div class="goal-img"><img src="${esc(imgUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-goal-img="${goal.id}"><span class="goal-badge">${k.label}</span></div>`
    : `<div class="goal-img money ${goal.kind === 'mining' ? 'mining' : ''}"><span class="sym">${k.sym}</span><span class="goal-badge">${k.label}</span></div>`;
  const canStar = !goal.completed && !lockedFor(goal);
  const star = goal.completed ? '' : canStar
    ? `<button type="button" class="goal-star ${goal.priority ? 'on' : ''}" data-act="priority" data-id="${goal.id}" title="${goal.priority ? 'Retirer des prioritaires' : 'Marquer comme prioritaire'}" aria-pressed="${!!goal.priority}">${goal.priority ? '⭐' : '☆'}</button>`
    : (goal.priority ? '<span class="goal-star on" title="Prioritaire">⭐</span>' : '');
  const ownerBadge = goal.personal ? `<div class="goal-owner">👤 Objectif perso de <strong>${esc(pseudo(goal.created_by))}</strong>${isOwner(goal) ? ' (toi)' : ''}</div>` : '';
  const myPending = pending.filter((c) => c.from_id === state.user?.id);
  const sd = goal.kind === 'ship' && goal.details;
  const shipDetail = sd ? `<div class="goal-detail">${sd.mode === 'rent' ? `🔑 Location ${esc((RENT_DAYS.find((x) => x.days === sd.days) || RENT_DAYS[0]).label)}` : '🛒 Achat'}${sd.qty > 1 ? ` · <strong>${sd.qty} vaisseaux</strong>${sd.unit_price ? ` à ${fmt(sd.unit_price)} l'unité` : ''}` : ''}${sd.where ? ` · ${esc(sd.where)}` : ''}</div>` : '';
  const qtyBadge = sd && sd.qty > 1 ? `<span class="goal-qty">×${sd.qty}</span>` : '';
  const d = goal.kind === 'mining' && goal.details;
  const detail = d ? `<div class="goal-detail">
      ${d.refinery ? `⚗ ${esc(d.method)} · ${esc(d.refinery)}${d.bonus ? ` (${d.bonus > 0 ? '+' : ''}${d.bonus} %)` : ''}<br>` : `${esc(d.method)}<br>`}
      💰 Vente : ${esc(d.sell || '—')}${d.refined ? ` · ${String(d.refined).replace('.', ',')} SCU` : ''}
    </div>` : '';
  const chips = contributors.slice(0, compact ? 3 : 6)
    .map((c) => `<span class="chip">${c.id === '__org' ? '🏦 Cagnotte' : who(c.id, false)} · ${fmt(c.total)}</span>`).join('');
  let actions = '';
  if (!compact && !goal.personal) {
    actions = `
    <div class="goal-actions">
      ${goal.completed || isCount(goal) || goal.kind === 'salvage' ? '' : `<button class="btn btn-sm" data-act="group-add" data-id="${goal.id}">＋ Mon argent</button>`}
      <button class="btn btn-sm" data-act="toggle" data-id="${goal.id}">${goal.completed ? 'Réactiver' : goal.kind === 'ship' ? '✓ Acheté / terminé' : '✓ Terminé'}</button>
      <button class="btn btn-sm btn-ghost" data-act="del-goal" data-id="${goal.id}">Supprimer</button>
    </div>`;
  } else if (!compact && isOwner(goal)) {
    actions = `
    ${pending.length ? `<div class="don-list"><div class="don-title">🎁 Dons à confirmer</div>${pending.map((c) => `
      <div class="don-row"><span><strong>${esc(pseudo(c.from_id))}</strong> · ${fmt(c.amount)} aUEC</span>
        <span><button class="btn btn-sm" data-act="confirm-don" data-id="${c.id}" title="J'ai bien reçu l'argent en jeu">✓ Reçu</button>
        <button class="icon-btn" data-act="reject-don" data-id="${c.id}" title="Refuser / pas reçu">✕</button></span></div>`).join('')}</div>` : ''}
    <div class="goal-actions">
      ${goal.completed || isCount(goal) || goal.kind === 'salvage' ? '' : `<button class="btn btn-sm" data-act="own-add" data-id="${goal.id}">＋ Mon argent</button>`}
      <button class="btn btn-sm" data-act="toggle" data-id="${goal.id}">${goal.completed ? 'Réactiver' : '✓ Terminé'}</button>
      <button class="btn btn-sm btn-ghost" data-act="del-goal" data-id="${goal.id}">Supprimer</button>
    </div>`;
  } else if (!compact) {
    actions = `
    ${myPending.length ? `<div class="don-wait">⏳ Ton don de ${fmt(sum(myPending))} aUEC attend la confirmation de ${esc(pseudo(goal.created_by))}
      <button class="icon-btn" data-act="cancel-don" data-id="${myPending[0].id}" title="Annuler mon don">✕</button></div>` : ''}
    <div class="goal-actions">
      ${goal.completed ? '<span class="muted small">Objectif terminé par son propriétaire.</span>'
        : isCount(goal) || goal.kind === 'salvage' ? '<span class="muted small">Objectif perso : seul son propriétaire le fait avancer.</span>'
        : `<button class="btn btn-sm" data-act="donate" data-id="${goal.id}">🎁 Faire un don</button>`}
    </div>`;
  }
  return `
    <article class="goal ${goal.completed ? 'complete' : ''} ${reached ? 'reached' : ''} ${goal.personal ? 'personal' : ''} ${goal.priority && !goal.completed ? 'priority' : ''}" data-goal="${goal.id}">
      <div class="goal-media">${img}${star}${qtyBadge}${goal.priority && !goal.completed ? '<span class="goal-prio-tag">Prioritaire</span>' : ''}</div>
      <div class="goal-body">
        <div class="goal-title">${esc(goal.title)}</div>
        ${ownerBadge}${detail}${shipDetail}${extra}
        <div class="goal-progress"><span style="width:${pct}%"></span></div>
        <div class="goal-nums"><span><strong>${fmt(collected)}</strong> / ${fmt(goal.target)} ${unit}</span><span class="goal-pct">${Math.floor(pct)} %</span></div>
        <div class="goal-remaining">${reached ? '🎉 Objectif atteint !' : `Reste ${fmt(remaining)} ${unit}`}${pendingTotal ? ` <span class="muted">· ${fmt(pendingTotal)} en attente</span>` : ''}</div>
        ${chips ? `<div class="goal-contrib">${chips}</div>` : ''}
        ${compact ? '' : contribList(goal)}
        ${actions}
      </div>
    </article>`;
}

/** Liste dépliable de toutes les contributions d'un objectif (supprimables par tous) */
function contribList(goal) {
  const items = [
    ...goalGains(goal).map((g) => ({
      type: 'gain', id: g.id, who: g.player_id, amount: g.amount, date: g.earned_on,
      label: (g.task || g.activity || 'Tâche') + (isCount(goal) ? ` · ${Math.max(1, Number(g.missions) || 1)} mission${(Number(g.missions) || 1) > 1 ? 's' : ''}` : ''),
    })),
    ...(state.contribs || []).filter((c) => c.goal_id === goal.id && c.status !== 'rejected').map((c) => ({
      type: 'contrib', id: c.id, who: c.from_id, amount: c.amount, date: (c.created_at || '').slice(0, 10),
      label: c.kind === 'own' ? 'Argent perso' : c.status === 'pending' ? 'Don (en attente)' : 'Don reçu',
    })),
  ].sort((a, b) => b.date.localeCompare(a.date));
  if (!items.length) return '';
  return `
    <details class="contrib-details">
      <summary>Contributions (${items.length})</summary>
      <ul>${items.map((it) => `
        <li>
          <span class="muted small">${/^\d{4}-\d{2}-\d{2}$/.test(it.date) ? prettyDate(it.date) : ''}</span>
          <span><strong>${esc(pseudo(it.who))}</strong> · ${esc(it.label)}</span>
          <span class="num">${fmt(it.amount)}</span>
          <button type="button" class="icon-btn" title="Supprimer cette contribution" data-act="del-contrib" data-type="${it.type}" data-id="${it.id}">✕</button>
        </li>`).join('')}</ul>
    </details>`;
}

/** Tri et filtres des objectifs en cours ; les prioritaires toujours en tête */
const goalUI = { type: 'all', sort: 'recent', owner: 'all' };
try { Object.assign(goalUI, JSON.parse(localStorage.getItem('goal-ui')) || {}); } catch { /* rien */ }
function sortGoals(list, { filter = true } = {}) {
  let out = list;
  if (filter) {
    if (goalUI.type !== 'all') out = out.filter((g) => g.kind === goalUI.type);
    if (goalUI.owner === 'group') out = out.filter((g) => !g.personal);
    if (goalUI.owner === 'personal') out = out.filter((g) => g.personal);
    if (goalUI.owner === 'mine') out = out.filter((g) => g.personal && isOwner(g));
  }
  const prog = (g) => goalProgress(g);
  const by = {
    recent: (a, b) => String(b.created_at).localeCompare(String(a.created_at)),
    old: (a, b) => String(a.created_at).localeCompare(String(b.created_at)),
    pct: (a, b) => prog(b).pct - prog(a).pct,
    left: (a, b) => Math.max(0, a.target - prog(a).collected) - Math.max(0, b.target - prog(b).collected),
    big: (a, b) => b.target - a.target,
    name: (a, b) => a.title.localeCompare(b.title, 'fr'),
  }[goalUI.sort] || (() => 0);
  return out.slice().sort((a, b) => (b.priority ? 1 : 0) - (a.priority ? 1 : 0) || by(a, b));
}
function renderGoalTools(active) {
  const counts = active.reduce((m, g) => ({ ...m, [g.kind]: (m[g.kind] || 0) + 1 }), {});
  const types = [['all', 'Tous', active.length], ...Object.entries(KIND).filter(([k]) => counts[k]).map(([k, v]) => [k, `${v.sym} ${v.label}`, counts[k]])];
  if (goalUI.type !== 'all' && !counts[goalUI.type]) goalUI.type = 'all';
  const html = types.map(([k, label, n]) => `<button type="button" data-gtype="${k}" class="${goalUI.type === k ? 'active' : ''}">${label} <small>${n}</small></button>`).join('');
  $$('[data-goal-types]').forEach((el) => { el.innerHTML = html; });
  $$('[data-goal-sort]').forEach((el) => { el.value = goalUI.sort; });
  $$('[data-goal-owner]').forEach((el) => { el.value = goalUI.owner; if (el.value !== goalUI.owner) el.value = 'mine'; });
}

function renderGoals() {
  const active = sortGoals(state.goals.filter((g) => !g.completed), { filter: false });
  const done = state.goals.filter((g) => g.completed);
  const emptyActive = `<p class="empty">Aucun objectif en cours. Crée-en un dans l'onglet Objectifs.</p>`;
  // accueil : pas les objectifs perso des autres (visibles seulement sur la page Objectifs)
  const homeList = sortGoals(active.filter((g) => !g.personal || isOwner(g)));
  $('#goals-mini').innerHTML = homeList.length ? homeList.map((g) => goalCard(g, { compact: true })).join('')
    : active.length ? '<p class="empty">Aucun objectif ne correspond à ce tri.</p>' : emptyActive;
  const open = new Set($$('#tab-goals .contrib-details[open]').map((d) => d.closest('.goal')?.dataset.goal));
  renderGoalTools(active);
  const shown = sortGoals(active);
  $('#goals-active').innerHTML = shown.length ? shown.map((g) => goalCard(g)).join('')
    : `<p class="empty">${active.length ? 'Aucun objectif ne correspond à ce tri.' : 'Aucun objectif en cours.'}</p>`;
  $('#goals-done').innerHTML = done.length ? done.map((g) => goalCard(g)).join('') : `<p class="empty">Rien pour l'instant.</p>`;
  $$('#tab-goals .goal').forEach((el) => { if (open.has(el.dataset.goal)) el.querySelector('.contrib-details')?.setAttribute('open', ''); });
}

let historyShown = 100;
function renderHistory() {
  const filter = $('#history-player').value;
  const rows = state.gains.filter((g) => filter === 'all' || g.player_id === filter);
  const shown = rows.slice(0, historyShown);
  $('#history-body').innerHTML = shown.length ? shown.map((g) => `
    <tr>
      <td>${prettyDate(g.earned_on)}</td>
      <td>${who(g.player_id, false)}</td>
      <td class="num">${fmt(g.amount)}</td>
      <td>${g.task ? `<strong>${esc(g.task)}</strong>${g.started_at ? ` <small class="muted">${hhmm(g.started_at)}–${hhmm(g.ended_at)}</small>` : ''}<br>` : ''}<small class="muted">${esc(g.activity || '')}</small></td>
      <td>${g.personal ? '<span class="chip perso">👤 Perso</span>' : esc(goalById(g.goal_id)?.title || 'Cagnotte')}</td>
      <td class="note">${esc(g.note || '')}</td>
      <td><button class="icon-btn" title="Supprimer" data-act="del-gain" data-id="${g.id}">✕</button></td>
    </tr>`).join('') : `<tr><td colspan="7" class="empty">Aucun gain enregistré.</td></tr>`;
  const more = $('#history-more');
  more.hidden = rows.length <= historyShown;
  $('#history-count').textContent = `${shown.length} gains affichés sur ${rows.length}`;
}

// ---------------------------------------------------------------- navigation
// menu latéral : groupes dépliants (Menu → Orga → Membres), tiroir sur mobile
const DRAWER_MQ = window.matchMedia('(max-width: 1100px)');
const sideOpenGroups = new Set((() => { try { return JSON.parse(localStorage.getItem('side-groups')) || []; } catch { return []; } })());
function setGroup(g, open) {
  g.querySelector('.side-sub').hidden = !open;
  g.querySelector('.side-group-btn').setAttribute('aria-expanded', String(open));
  g.classList.toggle('open', open);
  if (open) sideOpenGroups.add(g.dataset.group); else sideOpenGroups.delete(g.dataset.group);
  try { localStorage.setItem('side-groups', JSON.stringify([...sideOpenGroups])); } catch { /* indisponible */ }
}
function setSidebar(open) {
  document.body.classList.toggle('side-open', open);
  $('#menu-btn').setAttribute('aria-expanded', String(open));
  $('#side-backdrop').hidden = !(open && DRAWER_MQ.matches);
  if (!DRAWER_MQ.matches) { try { localStorage.setItem('side-collapsed', open ? '0' : '1'); } catch { /* indisponible */ } }
}
function closeMenus() { if (DRAWER_MQ.matches) setSidebar(false); }
function showTab(name) {
  if (!$('#tab-' + name)) name = 'today';
  $$('.tab').forEach((x) => x.classList.toggle('active', x.dataset.tab === name));
  $$('.side-group').forEach((g) => {
    const has = !!g.querySelector(`.tab[data-tab="${name}"]`);
    g.classList.toggle('active', has);
    if (has) setGroup(g, true);
  });
  $$('.panel').forEach((p) => (p.hidden = p.id !== 'tab-' + name));
  closeMenus();
  try { localStorage.setItem('last-tab', name); } catch { /* indisponible */ }
  if (name === 'mining') openMining();
  if (name === 'salvage') openSalvage();
  if (name === 'fleet') renderFleet();
  if (name === 'members') renderMembers();
  if (name === 'equipment') openEquipment();
  if (name === 'goals' && state.goalKind === 'ship' && !$('#goal-create').hidden) initShipCatalog();
  if (name === 'sessions') sessionsMod.render();
  if (name === 'stats') statsMod.render();
  if (name === 'trade') tradeMod.open();
  if (name === 'payout') payoutMod.render();
  if (name === 'ships') openShipsTab();
  if (name === 'notifications') notifyMod.render();
  if (name === 'patchnotes') patchMod.open();
  if (name === 'profile') profilesMod.render();
  if (name === 'admin') adminMod.open();
  if (name === 'calendar') { renderCalendar(); logsyncMod.render(); }
  window.scrollTo({ top: 0 });
}
$$('.tab').forEach((t) => t.addEventListener('click', () => showTab(t.dataset.tab)));
$$('.side-group').forEach((g) => {
  setGroup(g, sideOpenGroups.has(g.dataset.group));
  g.querySelector('.side-group-btn').addEventListener('click', () => setGroup(g, g.querySelector('.side-sub').hidden));
});
$('#menu-btn').addEventListener('click', () => setSidebar(!document.body.classList.contains('side-open')));
$('#side-backdrop').addEventListener('click', () => setSidebar(false));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenus(); });
// ordinateur : menu ouvert par défaut (sauf si replié) ; mobile : fermé
const topH = () => document.documentElement.style.setProperty('--top-h', `${$('.topbar').offsetHeight}px`);
window.addEventListener('resize', topH);
const initSidebar = () => { topH(); let collapsed = '0'; try { collapsed = localStorage.getItem('side-collapsed') || '0'; } catch { /* indisponible */ } setSidebar(!DRAWER_MQ.matches && collapsed !== '1'); };
initSidebar();
DRAWER_MQ.addEventListener('change', initSidebar);

$$('#period-seg button').forEach((b) => b.addEventListener('click', () => {
  state.period = b.dataset.period;
  $$('#period-seg button').forEach((x) => x.classList.toggle('active', x === b));
  renderLeaderboard();
}));

// même tri sur l'accueil et sur la page Objectifs
const saveGoalUI = () => { try { localStorage.setItem('goal-ui', JSON.stringify(goalUI)); } catch { /* indisponible */ } renderGoals(); };
$$('[data-goal-types]').forEach((el) => el.addEventListener('click', (e) => {
  const b = e.target.closest('[data-gtype]');
  if (b) { goalUI.type = b.dataset.gtype; saveGoalUI(); }
}));
$$('[data-goal-sort]').forEach((el) => el.addEventListener('change', () => { goalUI.sort = el.value; saveGoalUI(); }));
$$('[data-goal-owner]').forEach((el) => el.addEventListener('change', () => { goalUI.owner = el.value; saveGoalUI(); }));

$('#history-player').addEventListener('change', () => { renderHistory(); renderActivity(); });

// ---------------------------------------------------------------- ajout d'un gain
/** Durée en minutes entre deux heures "HH:MM" (passe minuit si besoin) */
function minutesBetween(start, end) {
  if (!start || !end) return null;
  const [h1, m1] = start.split(':').map(Number);
  const [h2, m2] = end.split(':').map(Number);
  let d = (h2 * 60 + m2) - (h1 * 60 + m1);
  if (d <= 0) d += 24 * 60;
  return d;
}
const fmtDuration = (min) => {
  if (min == null) return '';
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h ? `${h} h${m ? ' ' + String(m).padStart(2, '0') : ''}` : `${m} min`;
};
const hhmm = (t) => (t ? String(t).slice(0, 5) : '');

// ---- heure de fin : automatiquement l'heure actuelle (tant qu'on ne la modifie pas)
const nowHHMM = () => new Date().toTimeString().slice(0, 5);
function resetEndTime() {
  $('#gain-end').value = nowHHMM();
  $('#gain-end').dataset.auto = '1';
  $('#gain-date').value = localDate();
}
$('#gain-end').addEventListener('input', () => { $('#gain-end').dataset.auto = ''; });
setInterval(() => {
  if ($('#gain-end').dataset.auto === '1') { $('#gain-end').value = nowHHMM(); updateGainHint(); }
}, 30000);

function updateMissionsField() {
  const v = $('#gain-goal').value;
  const g = /^\d+$/.test(v) ? goalById(Number(v)) : null;
  $('#gain-missions-wrap').hidden = !(g && isCount(g));
}
/** Activité correspondant à un objectif (ex : objectif « 12 missions de cargo » → Cargo / Commerce) */
function activityForGoal(g) {
  if (!g) return null;
  if (g.kind === 'mining') return 'Minage';
  if (g.kind === 'salvage') return 'Salvage';
  if (g.kind !== 'missions') return null;
  const t = String(g.details?.mission_type || g.title || '').toLowerCase();
  if (/cargo|livraison|colis|transport|commerce/.test(t)) return 'Cargo / Commerce';
  if (/prime|mercenaire|bounty/.test(t)) return 'Primes';
  if (/salvage|récup/.test(t)) return 'Salvage';
  if (/minage|mining/.test(t)) return 'Minage';
  return 'Missions';
}
/** Un objectif de missions / minage impose l'activité (pour que les grades montent dans le bon secteur) */
function syncGoalActivity() {
  const v = $('#gain-goal').value;
  const act = activityForGoal(/^\d+$/.test(v) ? goalById(Number(v)) : null);
  const sel = $('#gain-activity');
  const forced = act && goalById(Number(v))?.kind !== 'ship' && goalById(Number(v))?.kind !== 'money' ? act : null;
  if (forced) sel.value = forced;
  sel.disabled = !!forced;
  sel.title = forced ? 'Activité fixée par l\'objectif choisi' : '';
}
$('#gain-goal').addEventListener('change', () => {
  updateMissionsField();
  syncGoalActivity();
});

function updateGainHint() {
  const min = minutesBetween($('#gain-start').value, $('#gain-end').value);
  const amount = parseAmount($('#gain-amount').value);
  const parts = [];
  if (min != null) parts.push(`Durée : ${fmtDuration(min)}`);
  if (min && amount > 0) parts.push(`${fmt(amount / (min / 60))} aUEC/h`);
  $('#gain-hint').textContent = parts.join(' · ');
}
['#gain-start', '#gain-end', '#gain-amount'].forEach((sel) => $(sel).addEventListener('input', updateGainHint));

const DEFAULT_TASKS = ['Run de minage', 'Salvage d\'épave', 'Livraison cargo', 'Contrat de prime', 'Mission de transport', 'Récupération de loot'];
function renderTaskSuggestions() {
  const names = [...new Set(state.gains.map((g) => g.task).filter(Boolean))].slice(0, 40);
  $('#task-suggestions').innerHTML = [...new Set([...names, ...DEFAULT_TASKS])].map((n) => `<option value="${esc(n)}">`).join('');
}

$('#gain-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const amount = parseAmount($('#gain-amount').value);
  if (!amount || amount <= 0) return toast('Montant invalide (ex : 250000, 250k, 1.5M)', true);
  const task = $('#gain-task').value.trim();
  if (!task) return toast('Donne un nom à la tâche', true);
  const start = $('#gain-start').value || null;
  // fin remplie automatiquement à l'heure actuelle : ignorée s'il n'y a pas d'heure de début
  const end = start ? ($('#gain-end').value || nowHHMM()) : null;
  const btn = e.submitter;
  btn.disabled = true;
  const goalVal = $('#gain-goal').value;
  const targetGoal = /^\d+$/.test(goalVal) ? goalById(Number(goalVal)) : null;
  // objectif perso d'un autre joueur : la tâche reste mon gain perso + un don en attente
  const donationTo = targetGoal && lockedFor(targetGoal) ? targetGoal : null;
  const personal = goalVal === 'personal' || !!targetGoal?.personal;
  try { localStorage.setItem('gain-target', ['personal', 'pot'].includes(goalVal) ? goalVal : 'pot'); } catch { /* indisponible */ }
  const row = {
    player_id: state.user.id,
    amount,
    task,
    started_at: start,
    ended_at: end,
    activity: activityForGoal(targetGoal) && !['ship', 'money'].includes(targetGoal?.kind) ? activityForGoal(targetGoal) : $('#gain-activity').value,
    goal_id: /^\d+$/.test(goalVal) && !donationTo ? Number(goalVal) : null,
    earned_on: $('#gain-date').value || localDate(),
    note: $('#gain-note').value.trim() || null,
  };
  if (personal) row.personal = true;
  const shipVal = $('#gain-ship').value;
  const shipId = /^\d+$/.test(shipVal) ? Number(shipVal) : null;
  if (shipId) row.fleet_id = shipId;
  if (/^r\d+$/.test(shipVal)) row.rental_id = Number(shipVal.slice(1));
  try { localStorage.setItem('gain-ship', shipVal || ''); } catch { /* indisponible */ }
  if (targetGoal && isCount(targetGoal)) {
    const n = parseInt($('#gain-missions').value, 10);
    if (!(n >= 1 && n <= 999)) { btn.disabled = false; return toast('Nombre de missions invalide (1 à 999)', true); }
    row.missions = n;
  }
  let { error } = await sb.from('gains').insert(row);
  if (error && row.fleet_id && /fleet_id/i.test(error.message)) {
    delete row.fleet_id;
    ({ error } = await sb.from('gains').insert(row));
    toast('Lance le script SQL « base complète » pour suivre la rentabilité des vaisseaux.', true);
  }
  if (error && row.missions && /missions/i.test(error.message)) {
    btn.disabled = false;
    return toast('La base doit être mise à jour pour les objectifs de missions (script SQL dans le chat).', true);
  }
  let warn = '';
  if (error && personal && /personal/i.test(error.message)) {
    btn.disabled = false;
    return toast('La base doit être mise à jour pour les gains personnels (script SQL dans le chat).', true);
  }
  if (error && /task|started_at|ended_at/i.test(error.message)) {
    // base pas encore à jour : on enregistre le gain sans le nom ni les horaires
    const { task: t, started_at, ended_at, ...old } = row;
    old.note = [t, row.note].filter(Boolean).join(' — ');
    ({ error } = await sb.from('gains').insert(old));
    warn = ' (horaires non enregistrés : base à mettre à jour)';
  }
  if (error) { btn.disabled = false; return toast(error.message, true); }
  if (donationTo) {
    const { error: dErr } = await sb.from('goal_contributions').insert({
      goal_id: donationTo.id, from_id: state.user.id, amount, kind: 'donation', status: 'pending', note: task,
    });
    btn.disabled = false;
    ['#gain-amount', '#gain-note', '#gain-task', '#gain-start'].forEach((sel) => { $(sel).value = ''; });
    resetEndTime();
    updateGainHint();
    if (dErr) { toast(`Tâche enregistrée, mais le don n'a pas pu être créé : ${dErr.message}`, true); await loadAll(); return; }
    toast(`Tâche enregistrée et don de ${fmt(amount)} aUEC envoyé à ${pseudo(donationTo.created_by)} (en attente) 🎁`);
    await loadAll();
    return;
  }
  btn.disabled = false;
  ['#gain-amount', '#gain-note', '#gain-task', '#gain-start'].forEach((sel) => { $(sel).value = ''; });
  resetEndTime();
  $('#gain-missions').value = '1';
  updateGainHint();
  const usedShip = row.fleet_id && (state.fleet || []).find((r) => r.id === row.fleet_id);
  const roiNow = usedShip && Number(usedShip.price) ? ((fleetEarned(usedShip.id) + amount) / Number(usedShip.price)) * 100 : null;
  toast(`+${fmt(amount)} aUEC ${personal ? 'perso ' : ''}pour ${pseudo(row.player_id)}${row.missions ? ` · ${row.missions} mission${row.missions > 1 ? 's' : ''}` : ''} 💰${roiNow != null ? ` · ${usedShip.ship_name} rentabilisé à ${fmtPct(roiNow)}${roiNow >= 100 ? ' 🎉' : ''}` : ''}${warn}`, !!warn);
  await loadAll();
});

// ---------------------------------------------------------------- calendrier (kanban par semaine)
const DAY_NAMES = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];
const cal = { player: null, weekStart: null };

function mondayOf(d) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const day = (x.getDay() + 6) % 7; // lundi = 0
  x.setDate(x.getDate() - day);
  return x;
}
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

function renderCalendar() {
  if (!$('#cal-board')) return;
  if (!cal.weekStart) cal.weekStart = mondayOf(new Date());
  // joueurs
  const sel = $('#cal-player');
  if (!cal.player || !state.profiles.some((p) => p.id === cal.player)) cal.player = state.user.id;
  sel.innerHTML = state.profiles.map((p) => `<option value="${p.id}">${esc(p.pseudo)}</option>`).join('');
  sel.value = cal.player;

  const days = [...Array(7)].map((_, i) => addDays(cal.weekStart, i));
  const iso = days.map((d) => localDate(d));
  const today = localDate();
  const rows = state.gains.filter((g) => g.player_id === cal.player && g.earned_on >= iso[0] && g.earned_on <= iso[6]);
  const total = sum(rows);
  const timed = rows.filter((g) => g.started_at && g.ended_at);
  const minutes = timed.reduce((t, g) => t + (minutesBetween(hhmm(g.started_at), hhmm(g.ended_at)) || 0), 0);
  const timedTotal = sum(timed);
  const end = days[6];
  $('#cal-week').textContent = `Semaine du ${days[0].toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })} au ${end.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}`;
  $('#cal-stats').innerHTML = `
    <div class="stat"><span class="stat-label">Gagné cette semaine</span><span class="stat-value">${fmt(total)}</span><span class="stat-unit">aUEC</span></div>
    <div class="stat"><span class="stat-label">Tâches</span><span class="stat-value">${rows.length}</span></div>
    <div class="stat"><span class="stat-label">Temps de jeu noté</span><span class="stat-value small">${minutes ? fmtDuration(minutes) : '—'}</span></div>
    <div class="stat"><span class="stat-label">Rendement</span><span class="stat-value small">${minutes ? fmt(timedTotal / (minutes / 60)) : '—'}</span><span class="stat-unit">${minutes ? 'aUEC / heure' : ''}</span></div>`;

  $('#cal-board').innerHTML = days.map((d, i) => {
    const list = rows.filter((g) => g.earned_on === iso[i])
      .sort((a, b) => (hhmm(a.started_at) || '99').localeCompare(hhmm(b.started_at) || '99') || a.created_at.localeCompare(b.created_at));
    const dayTotal = sum(list);
    return `
      <section class="kb-col ${iso[i] === today ? 'today' : ''}" data-day="${iso[i]}">
        <header class="kb-head">
          <div><strong>${DAY_NAMES[i]}</strong> <span>${d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}</span></div>
          ${dayTotal ? `<span class="kb-total">${fmt(dayTotal)}</span>` : ''}
        </header>
        <div class="kb-list">
          ${sessionsMod.eventsOn(iso[i]).map((ev) => {
            const going = ev.rsvps.find((r) => r.player_id === cal.player)?.status;
            return `<div class="kb-event ${going === 'yes' ? 'going' : ''}" title="Session${ev.location ? ' · ' + esc(ev.location) : ''}">
              <div class="kb-time">📅 ${new Date(ev.starts_at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })} · session</div>
              <div class="kb-name">${esc(ev.title)}</div>
              <div class="muted small">${going === 'yes' ? '✅ présent' : going === 'maybe' ? '🤔 peut-être' : going === 'no' ? '❌ absent' : `${ev.rsvps.filter((r) => r.status === 'yes').length} présent(s)`}</div>
            </div>`;
          }).join('')}
          ${list.map((g) => {
            const min = minutesBetween(hhmm(g.started_at), hhmm(g.ended_at));
            const goal = goalById(g.goal_id);
            return `
              <article class="kb-card ${g.personal ? 'personal' : ''}" draggable="true" data-gain="${g.id}" title="${esc(g.note || '')}">
                ${g.started_at ? `<div class="kb-time">🕒 ${hhmm(g.started_at)} → ${hhmm(g.ended_at)} <span>${fmtDuration(min)}</span></div>` : ''}
                <div class="kb-name">${esc(g.task || g.activity || 'Gain')}</div>
                <div class="kb-amount">+${fmt(g.amount)} <small>aUEC</small>${min ? ` <span class="muted small">· ${fmt(g.amount / (min / 60))}/h</span>` : ''}</div>
                <div class="kb-tags">${g.activity ? `<span class="chip">${esc(g.activity)}</span>` : ''}${goal ? `<span class="chip goal">🎯 ${esc(goal.title)}</span>` : ''}${g.personal ? '<span class="chip perso">👤 Perso</span>' : ''}${g.fleet_id ? `<span class="chip">🚀 ${esc((state.fleet || []).find((r) => r.id === g.fleet_id)?.ship_name || 'vaisseau')}</span>` : ''}</div>
              </article>`;
          }).join('') || '<div class="kb-empty">—</div>'}
        </div>
      </section>`;
  }).join('');
}

$('#cal-player').addEventListener('change', (e) => { cal.player = e.target.value; renderCalendar(); });
$$('.cal-nav button').forEach((b) => b.addEventListener('click', () => {
  const n = Number(b.dataset.cal);
  cal.weekStart = n === 0 ? mondayOf(new Date()) : addDays(cal.weekStart || mondayOf(new Date()), 7 * n);
  renderCalendar();
}));

// glisser-déposer : changer le jour d'une tâche
let dragGain = null;
$('#cal-board').addEventListener('dragstart', (e) => {
  const card = e.target.closest('[data-gain]');
  if (!card) return;
  dragGain = Number(card.dataset.gain);
  card.classList.add('dragging');
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', String(dragGain));
});
$('#cal-board').addEventListener('dragend', (e) => { e.target.closest('[data-gain]')?.classList.remove('dragging'); $$('.kb-col.over').forEach((c) => c.classList.remove('over')); });
$('#cal-board').addEventListener('dragover', (e) => {
  const col = e.target.closest('[data-day]');
  if (!col || dragGain == null) return;
  e.preventDefault();
  $$('.kb-col.over').forEach((c) => c !== col && c.classList.remove('over'));
  col.classList.add('over');
});
$('#cal-board').addEventListener('drop', async (e) => {
  const col = e.target.closest('[data-day]');
  if (!col || dragGain == null) return;
  e.preventDefault();
  col.classList.remove('over');
  const g = state.gains.find((x) => x.id === dragGain);
  dragGain = null;
  if (!g || g.earned_on === col.dataset.day) return;
  const { error } = await sb.from('gains').update({ earned_on: col.dataset.day }).eq('id', g.id);
  if (error) return toast(error.message, true);
  toast(`Tâche déplacée au ${new Date(col.dataset.day + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}`);
  await loadAll();
});

// ---------------------------------------------------------------- actions (délégation)
document.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  const id = Number(btn.dataset.id);
  const act = btn.dataset.act;

  if (act === 'del-gain') {
    const g = state.gains.find((x) => x.id === id);
    if (!confirm(`Supprimer le gain de ${fmt(g?.amount)} aUEC (${pseudo(g?.player_id)}) ?`)) return;
    const { data, error } = await sb.from('gains').delete().eq('id', id).select('id');
    if (error) return toast(error.message, true);
    if (Array.isArray(data) && !data.length) return toast('Suppression refusée par la base : lance le script SQL « suppression des contributions » (dans le chat).', true);
    toast('Gain supprimé');
  }

  if (act === 'priority') {
    const g = goalById(id);
    if (!g || lockedFor(g)) return toast('Seul le joueur qui a créé cet objectif perso peut le rendre prioritaire', true);
    const { error } = await sb.from('goals').update({ priority: !g.priority }).eq('id', id);
    if (error) return toast(/priority/i.test(error.message) ? 'Lance le script SQL « base complète » pour activer les objectifs prioritaires.' : error.message, true);
    g.priority = !g.priority;
    renderGoals();
    toast(g.priority ? `⭐ « ${g.title} » est prioritaire` : `« ${g.title} » n'est plus prioritaire`);
    return;
  }
  if ((act === 'del-goal' || act === 'toggle') && lockedFor(goalById(id) || {})) {
    return toast('Seul le joueur qui a créé cet objectif perso peut le valider ou le supprimer', true);
  }

  if (act === 'group-add') {
    const g = goalById(id);
    const { collected } = goalProgress(g);
    const left = Math.max(0, g.target - collected);
    const bal = Number(me().balance) || 0;
    if (!bal) return toast('Indique d\'abord l\'argent de ton personnage dans ton profil (clic sur ton pseudo).', true);
    const amount = await askAmount({
      title: `Mettre de mon argent dans « ${g.title} »`,
      text: `L'argent est retiré de ton compte (${fmt(bal)} aUEC) et fait avancer l'objectif tout de suite. Reste à trouver : ${fmt(left)} aUEC. Pense à donner l'argent en jeu à celui qui fera l'achat.`,
      confirm: 'Mettre cet argent', max: Math.min(bal, left || bal), slider: Math.min(bal, left || bal),
    });
    if (!amount) return;
    const { error } = await sb.from('goal_contributions').insert({ goal_id: id, from_id: state.user.id, amount, kind: 'group', status: 'confirmed' });
    if (error) return toast(/objectifs personnels|kind_check/i.test(error.message) ? 'Lance le script SQL « base complète » pour pouvoir financer les objectifs de groupe.' : error.message, true);
    toast(`+${fmt(amount)} aUEC pour « ${g.title} » 💰`);
  }
  if (act === 'own-add' || act === 'donate') {
    const g = goalById(id);
    const { pending, collected } = goalProgress(g);
    const left = Math.max(0, g.target - collected - (act === 'donate' ? 0 : 0));
    const mine = me();
    const amount = await askAmount({
      title: act === 'own-add' ? `Ajouter de mon argent à « ${g.title} »` : `Faire un don à ${pseudo(g.created_by)}`,
      text: act === 'own-add'
        ? `Indique combien de ton argent tu mets de côté pour cet objectif. Reste à trouver : ${fmt(left)} aUEC.`
        : `Envoie d'abord l'argent à ${pseudo(g.created_by)} dans le jeu, puis déclare ton don ici : il comptera dès que ${pseudo(g.created_by)} aura confirmé l'avoir reçu.${mine.pledge ? ` Tu as ${fmt(mine.pledge)} aUEC à disposition des projets.` : ''}${pending.length ? ` ${fmt(sum(pending))} aUEC de dons sont déjà en attente.` : ''}`,
      confirm: act === 'own-add' ? 'Ajouter' : 'Déclarer mon don',
      max: act === 'donate' && mine.balance ? mine.balance : null,
      slider: Number(mine.balance) || null,
    });
    if (!amount) return;
    const { error } = await sb.from('goal_contributions').insert({ goal_id: id, from_id: state.user.id, amount, kind: act === 'own-add' ? 'own' : 'donation', status: act === 'own-add' ? 'confirmed' : 'pending' });
    if (error) return toast(/goal_contributions|relation|schema cache/i.test(error.message) ? 'La base doit être mise à jour pour les objectifs perso (script SQL dans le chat).' : error.message, true);
    toast(act === 'own-add' ? `+${fmt(amount)} aUEC sur ton objectif 💰` : `Don de ${fmt(amount)} aUEC envoyé, en attente de confirmation 🎁`);
  }

  if (act === 'confirm-don' || act === 'reject-don') {
    const c = state.contribs.find((x) => x.id === id);
    if (!c) return;
    if (act === 'confirm-don' && !confirm(`Confirmer que tu as bien reçu ${fmt(c.amount)} aUEC de ${pseudo(c.from_id)} dans le jeu ?`)) return;
    if (act === 'reject-don' && !confirm(`Refuser le don de ${fmt(c.amount)} aUEC de ${pseudo(c.from_id)} (pas reçu) ?`)) return;
    const { error } = await sb.from('goal_contributions').update({ status: act === 'confirm-don' ? 'confirmed' : 'rejected' }).eq('id', id);
    if (error) return toast(error.message, true);
    toast(act === 'confirm-don' ? 'Don confirmé, merci ! 🎉' : 'Don refusé');
  }

  if (act === 'del-contrib') {
    const isGain = btn.dataset.type === 'gain';
    const row = isGain ? state.gains.find((x) => x.id === id) : state.contribs.find((x) => x.id === id);
    if (!row) return;
    const who = pseudo(isGain ? row.player_id : row.from_id);
    if (!confirm(`Supprimer la contribution de ${fmt(row.amount)} aUEC de ${who} ?${isGain ? '\nLa tâche sera aussi retirée de son calendrier et de son solde.' : ''}`)) return;
    const { data, error } = await sb.from(isGain ? 'gains' : 'goal_contributions').delete().eq('id', id).select('id');
    if (error) return toast(error.message, true);
    if (Array.isArray(data) && !data.length) return toast('Suppression refusée par la base : lance le script SQL « suppression des contributions » (dans le chat).', true);
    toast('Contribution supprimée');
  }

  if (act === 'cancel-don') {
    if (!confirm('Annuler ton don en attente ?')) return;
    const { error } = await sb.from('goal_contributions').delete().eq('id', id);
    if (error) return toast(error.message, true);
    toast('Don annulé');
  }

  if (act === 'del-goal') {
    const g = goalById(id);
    if (!confirm(`Supprimer l'objectif « ${g?.title} » ?\nLes gains liés resteront, mais iront dans la cagnotte générale.`)) return;
    const { error } = await sb.from('goals').delete().eq('id', id);
    if (error) return toast(error.message, true);
    toast('Objectif supprimé');
  }

  if (act === 'toggle') {
    const g = goalById(id);
    const { error } = await sb.from('goals').update({ completed: !g.completed }).eq('id', id);
    if (error) return toast(error.message, true);
    toast(g.completed ? 'Objectif réactivé' : 'Bravo, objectif terminé ! 🚀');
    // vaisseau acheté/loué : il va directement dans la flotte de celui qui termine l objectif
    const sd = g.details || {};
    if (!g.completed && g.kind === 'ship' && sd.mode === 'rent' && !state.fleetMissing) {
      const qty = Math.max(1, Number(sd.qty) || 1);
      const name = g.title.replace(/^Location\s+/i, '').replace(/\s*\([^)]*\)\s*$/, '').replace(/^\d+\s*×\s*/, '');
      const days = Number(sd.days) || 1;
      const start = new Date();
      const end = new Date(start.getTime() + days * 86400000);
      { // le joueur qui termine l'objectif reçoit le vaisseau loué dans sa flotte
        const known = goalForm.ships?.find((x) => x.id === sd.ship_id);
        const unit = Number(sd.unit_price) || Math.round(g.target / qty);
        const rows = Array.from({ length: qty }, () => ({
          owner_id: state.user.id, ship_id: sd.ship_id || null, ship_name: name, maker: known?.maker || null,
          image_url: g.image_url || null, roles: (known?.roles || []).filter((r) => r !== 'Autre'), scu: known?.scu || 0,
          price: unit, rental_start: start.toISOString(), rental_end: end.toISOString(),
        }));
        const { error: fErr } = await sb.from('fleet').insert(rows);
        if (fErr) toast(/rental/i.test(fErr.message) ? 'Lance le script SQL « base complète » pour afficher les locations dans la flotte.' : fErr.message, true);
        else toast(`🔑 ${name} est dans ta flotte, loué jusqu'au ${dt(end.toISOString())}`);
      }
    }
    if (!g.completed && g.kind === 'ship' && sd.mode !== 'rent' && !state.fleetMissing) {
      const qty = Math.max(1, Number(sd.qty) || 1);
      const name = g.title.replace(/^\d+\s*×\s*/, '');
      const unit = Number(sd.unit_price) || Math.round(g.target / qty);
      { // le joueur qui termine l'objectif reçoit le vaisseau dans sa flotte (avec son prix, pour la rentabilité)
        const known = goalForm.ships?.find((x) => x.id === sd.ship_id);
        const rows = Array.from({ length: qty }, () => ({
          owner_id: state.user.id, ship_id: sd.ship_id || null, ship_name: name, maker: known?.maker || null,
          image_url: g.image_url || null, roles: (known?.roles || []).filter((r) => r !== 'Autre'), scu: known?.scu || 0, price: unit,
        }));
        let { error: fErr } = await sb.from('fleet').insert(rows);
        if (fErr && /price/i.test(fErr.message)) { rows.forEach((r) => delete r.price); ({ error: fErr } = await sb.from('fleet').insert(rows)); }
        if (fErr) toast(fErr.message, true); else toast(`🚀 ${qty > 1 ? `${qty} × ` : ''}${name} ajouté${qty > 1 ? 's' : ''} à ta flotte`);
      }
    }
  }

  await loadAll();
});

// ---------------------------------------------------------------- création d'objectif
const goalForm = { ships: null, shown: 48, miningReady: false, mining: { method: null, refinery: null, sell: null } };
const KIND = {
  ship: { label: 'Vaisseau', sym: '🚀', hint: 'Choisis un vaisseau dans la liste ci-dessus : le prix en jeu est repris automatiquement.', ph: 'ex : Anvil Carrack' },
  mining: { label: 'Minage', sym: '⛏', hint: 'Titre et montant calculés à partir du plan de minage ci-dessus (modifiables).', ph: 'ex : 32 SCU de Quantainium' },
  money: { label: 'Objectif', sym: '¤', hint: 'Donne un titre et le montant à atteindre.', ph: 'ex : Fonds pour le prochain vaisseau' },
  missions: { label: 'Missions', sym: '📜', hint: 'Choisis le type et le nombre de missions ci-dessus : le titre se remplit tout seul.', ph: 'ex : 12 missions de cargo planétaire' },
  salvage: { label: 'Salvage', sym: '♻', hint: 'Indique le montant à générer en salvage.', ph: 'ex : Générer 130 000 aUEC en salvage' },
};

function setGoalKind(kind) {
  state.goalKind = kind;
  state.goalDetails = null;
  $$('#goal-kind-seg button').forEach((b) => b.classList.toggle('active', b.dataset.kind === kind));
  $('#goal-ship-panel').hidden = kind !== 'ship';
  $('#goal-mining-panel').hidden = kind !== 'mining';
  $('#goal-missions-panel').hidden = kind !== 'missions';
  $('#goal-salvage-panel').hidden = kind !== 'salvage';
  $('#goal-target-wrap').hidden = kind === 'missions';
  $('#goal-target-label').textContent = kind === 'salvage' ? 'Montant à générer en salvage (aUEC)' : 'Montant à atteindre (aUEC)';
  $('#goal-target').readOnly = kind === 'ship';
  $('#goal-target').classList.toggle('locked', kind === 'ship');
  $('#goal-pick-hint').textContent = KIND[kind].hint;
  $('#goal-title').placeholder = KIND[kind].ph;
  $('#goal-target').placeholder = kind === 'ship' ? 'Prix repris du vaisseau choisi' : 'ex : 34M';
  $('#goal-title').value = '';
  $('#goal-target').value = '';
  clearPickedShip();
  if (kind === 'ship') initShipCatalog();
  if (kind === 'mining') initMiningGoal();
  if (kind === 'missions') updateMissionsTitle();
}

// ---- objectif « missions »
const missionType = () => ($('#ms-type').value === '__other' ? $('#ms-other').value.trim() : $('#ms-type').value);
function updateMissionsTitle() {
  $('#ms-other-wrap').hidden = $('#ms-type').value !== '__other';
  const n = Math.max(1, Math.min(999, parseInt($('#ms-count').value, 10) || 0));
  const t = missionType();
  $('#goal-title').value = t ? `${n} mission${n > 1 ? 's' : ''} de ${t.toLowerCase()}` : '';
}
['#ms-type', '#ms-other', '#ms-count'].forEach((sel) => $(sel).addEventListener('input', updateMissionsTitle));
// ---- objectif « salvage » : titre proposé à partir du montant
$('#goal-target').addEventListener('input', () => {
  if (state.goalKind !== 'salvage') return;
  const v = parseAmount($('#goal-target').value);
  const t = $('#goal-title');
  if (!t.value || t.dataset.auto === '1') { t.value = v > 0 ? `Générer ${fmt(v)} aUEC en salvage` : ''; t.dataset.auto = '1'; }
});
$('#goal-title').addEventListener('input', () => { $('#goal-title').dataset.auto = ''; });
$$('#goal-kind-seg button').forEach((b) => b.addEventListener('click', () => setGoalKind(b.dataset.kind)));

function clearPickedShip() {
  state.pickedShip = null;
  setPreview('');
  if (typeof updateShipPick === 'function') updateShipPick();
}

function setPreview(url) {
  state.previewUrl = url || '';
  $('#goal-preview').hidden = !url;
  if (url) $('#goal-preview img').src = url;
}

$('#goal-preview img').referrerPolicy = 'no-referrer';
$('#goal-preview img').addEventListener('error', () => {
  $('#goal-preview').hidden = true;
  const ship = state.pickedShip;
  if (!ship) return;
  brokenPhotos.add(ship.id);
  lookupShip(ship.name).then((r) => {
    const url = safeUrl(r?.image);
    if (url && state.pickedShip?.id === ship.id && url !== state.previewUrl) {
      imgCache[ship.name] = url; saveImgCache();
      ship.image = url; ship.slug = r.slug;
      setPreview(url);
    }
  });
});

// ---- images de vaisseaux via l'API Star Citizen Wiki (secours si UEX n'a pas de photo)
function shipFromApi(v) {
  const prices = (v.uex_prices?.purchase || []).map((p) => Number(p.price_buy)).filter((n) => n > 0);
  return {
    slug: v.slug,
    name: v.name,
    manufacturer: v.manufacturer?.name || '',
    image: v.images?.[0]?.thumbnail_url || v.images?.[0]?.original_url || '',
    price: prices.length ? Math.min(...prices) : null,
  };
}

/** Cherche un vaisseau par nom dans l'API et renvoie le meilleur résultat (ou null) */
async function lookupShip(name) {
  try {
    const res = await fetch(`${SC_API}?${new URLSearchParams({ 'filter[name]': name })}`, { headers: { Accept: 'application/json' } });
    if (!res.ok) return undefined;
    const ships = ((await res.json()).data || []).map(shipFromApi);
    const n = name.toLowerCase();
    return ships.find((s) => s.name.toLowerCase() === n)
      || ships.find((s) => n.includes(s.name.toLowerCase()) || s.name.toLowerCase().includes(n))
      || ships[0] || null;
  } catch { return undefined; }
}

// ---- images des vaisseaux du catalogue (UEX, sinon Star Citizen Wiki, mises en cache)
const IMG_KEY = 'ship-img-cache-v1';
let imgCache = {};
try { imgCache = JSON.parse(localStorage.getItem(IMG_KEY)) || {}; } catch { /* indisponible */ }
const saveImgCache = () => { try { localStorage.setItem(IMG_KEY, JSON.stringify(imgCache)); } catch { /* plein */ } };
const imgQueue = [];
let imgActive = 0;

const brokenPhotos = new Set(); // photos UEX qui ne se chargent pas
function shipImage(s) {
  return (!brokenPhotos.has(s.id) && safeUrl(s.photo)) || safeUrl(imgCache[s.name]);
}

/** Vérifie qu'une image se charge vraiment (sans référent), avec délai max */
function imageLoads(url, timeout = 6000) {
  return new Promise((resolve) => {
    if (!url) return resolve(false);
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    const t = setTimeout(() => resolve(false), timeout);
    img.onload = () => { clearTimeout(t); resolve(img.naturalWidth > 0); };
    img.onerror = () => { clearTimeout(t); resolve(false); };
    img.src = url;
  });
}

// Image du catalogue qui ne charge pas -> on passe à l'image du wiki
document.addEventListener('error', (e) => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement)) return;
  if (img.dataset.shipImg) {
    const id = Number(img.dataset.shipImg);
    const s = goalForm.ships?.find((x) => x.id === id);
    if (img.dataset.fallback || !s) { img.parentElement.innerHTML = '<span>🚀</span>'; return; }
    brokenPhotos.add(id);
    if (safeUrl(imgCache[s.name])) { img.dataset.fallback = '1'; img.src = safeUrl(imgCache[s.name]); return; }
    img.parentElement.innerHTML = '<span>🚀</span>';
    queueShipImage(s);
    if (state.pickedShip?.id === id) { state.pickedShip.image = ''; setPreview(''); }
  } else if (img.dataset.goalImg) {
    repairGoalImage(Number(img.dataset.goalImg), img);
  } else if (img.dataset.imgName) {
    fallbackImage(img);
  }
}, true);

/** Image de vaisseau qui ne charge pas -> image du wiki, sinon une fusée */
async function fallbackImage(img) {
  const name = img.dataset.imgName;
  const rocket = () => { if (img.isConnected) img.outerHTML = '<span class="rocket">🚀</span>'; };
  if (img.dataset.fallback) return rocket();
  img.dataset.fallback = '1';
  let url = safeUrl(imgCache[name]);
  if (!url && !(name in imgCache)) {
    const r = await lookupShip(name);
    if (r !== undefined) { imgCache[name] = r?.image || ''; saveImgCache(); }
    url = safeUrl(r?.image);
  }
  if (url && url !== img.src) img.src = url; else rocket();
}

function queueShipImage(s) {
  if (s.name in imgCache || imgQueue.some((x) => x.id === s.id)) return;
  imgQueue.push(s);
  pumpShipImages();
}

function pumpShipImages() {
  while (imgActive < 3 && imgQueue.length) {
    const s = imgQueue.shift();
    imgActive++;
    lookupShip(s.name).then((r) => {
      if (r === undefined) return; // erreur réseau : on réessaiera plus tard
      imgCache[s.name] = r?.image || '';
      saveImgCache();
      const url = safeUrl(imgCache[s.name]);
      if (!url) return;
      $$(`[data-ship="${s.id}"] .ship-card-img`).forEach((el) => { el.innerHTML = `<img src="${esc(url)}" alt="" referrerpolicy="no-referrer" data-ship-img="${s.id}" data-fallback="1">`; });
      if (state.pickedShip?.id === s.id && !state.pickedShip.image) {
        state.pickedShip.image = url;
        setPreview(url);
      }
    }).finally(() => { imgActive--; pumpShipImages(); });
  }
}

/** Image d'objectif cassée : on affiche le symbole et on tente l'image du wiki */
const repairedGoals = new Set();
async function repairGoalImage(goalId, imgEl) {
  const goal = goalById(goalId);
  const box = imgEl.parentElement;
  imgEl.remove();
  box.classList.add('money');
  box.insertAdjacentHTML('afterbegin', `<span class="sym">${(KIND[goal?.kind] || KIND.money).sym}</span>`);
  if (!goal || goal.kind !== 'ship' || repairedGoals.has(goalId)) return;
  repairedGoals.add(goalId);
  const name = goal.title.replace(/^Location\s+/, '').replace(/\s*\([^)]*\)\s*$/, '');
  const found = await lookupShip(name);
  const url = safeUrl(found?.image);
  if (url && url !== goal.image_url && await imageLoads(url)) {
    const { error } = await sb.from('goals').update({ image_url: url }).eq('id', goalId);
    if (!error) { goal.image_url = url; renderGoals(); }
  }
}

/** Objectifs vaisseau sans image : on tente de la retrouver automatiquement (une fois par session) */
const triedImages = new Set();
async function fixMissingImages() {
  const missing = state.goals.filter((g) => g.kind === 'ship' && !g.image_url && !triedImages.has(g.id));
  let changed = false;
  for (const g of missing) {
    triedImages.add(g.id);
    const ship = await lookupShip(g.title);
    if (ship?.image) {
      const { error } = await sb.from('goals').update({ image_url: ship.image, ship_slug: ship.slug }).eq('id', g.id);
      if (!error) { g.image_url = ship.image; changed = true; }
    }
  }
  if (changed) renderGoals();
}

// ---- catalogue des vaisseaux
async function initShipCatalog() {
  if (goalForm.ships) { renderCatalog(); return; }
  const box = $('#ship-catalog');
  box.innerHTML = `<p class="empty">Chargement des vaisseaux…</p>`;
  try {
    goalForm.ships = await loadShips();
    const { makers, roles } = shipFacets(goalForm.ships);
    $('#sf-maker').innerHTML = `<option value="">Tous les fabricants</option>` + makers.map((m) => `<option>${esc(m)}</option>`).join('');
    $('#sf-role').innerHTML = `<option value="">Tous les rôles</option>` + roles.map((r) => `<option>${esc(r)}</option>`).join('');
    renderCatalog();
  } catch (e) {
    console.error(e);
    box.innerHTML = `<p class="empty">Impossible de charger la liste des vaisseaux (${esc(e.message)}).<br>Tu peux remplir le formulaire à la main.</p>`;
  }
}

function catalogFilters() {
  return {
    q: $('#sf-q').value,
    maker: $('#sf-maker').value,
    role: $('#sf-role').value,
    min: parseAmount($('#sf-min').value) || 0,
    max: parseAmount($('#sf-max').value) || 0,
    available: $('#sf-buyable').checked,
    sort: $('#sf-sort').value,
    scu: $('#sf-scu').value,
    mode: state.shipMode,
  };
}

function renderCatalog() {
  if (!goalForm.ships) return;
  const list = filterShips(goalForm.ships, catalogFilters());
  const shown = list.slice(0, goalForm.shown);
  $('#sf-count').textContent = `${list.length} vaisseau${list.length > 1 ? 'x' : ''} trouvé${list.length > 1 ? 's' : ''}`;
  const rent = state.shipMode === 'rent';
  $('#ship-catalog').innerHTML = shown.length ? shown.map((s) => {
    const url = shipImage(s);
    const price = priceOf(s, state.shipMode);
    const where = rent ? s.rentWhere : s.where;
    const shops = rent ? s.rentShops : s.shops;
    const owned = myFleetCount(s.id);
    return `
      <div class="ship-card ${state.pickedShip?.id === s.id ? 'active' : ''}" data-ship="${s.id}" role="button" tabindex="0">
        <div class="ship-card-media">
          <div class="ship-card-img">${url ? `<img src="${esc(url)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-ship-img="${s.id}">` : '<span>🚀</span>'}</div>
          <button type="button" class="card-fleet-btn ${owned ? 'owned' : ''}" data-fleet-add="${s.id}" title="Ajouter à ma flotte">${owned ? `✓ ×${owned} · ＋` : '＋ Ma flotte'}</button>
        </div>
        <div class="ship-card-body">
          <div class="ship-card-maker">${esc(s.maker)}</div>
          <div class="ship-card-name">${esc(s.name)}</div>
          <div class="ship-card-roles">${s.roles.slice(0, 3).map((r) => `<span class="chip">${esc(r)}</span>`).join('')}</div>
          <div class="ship-card-scu">📦 ${s.scu ? `${fmt(s.scu)} SCU` : 'pas de soute'}</div>
          <div class="ship-card-price">${price ? `${fmt(price)} <small>aUEC${rent ? ' / jour' : ''}</small>` : `<small>${rent ? 'Pas en location en jeu' : 'Pas en vente en jeu'}</small>`}</div>
          ${where ? `<div class="ship-card-where">${esc(where)}${shops > 1 ? ` · +${shops - 1} autre${shops > 2 ? 's' : ''}` : ''}</div>` : ''}
        </div>
      </div>`;
  }).join('') : `<p class="empty">Aucun vaisseau ne correspond à ces filtres.</p>`;
  $('#sf-more').hidden = list.length <= goalForm.shown;
  shown.filter((s) => !shipImage(s)).forEach(queueShipImage);
}

// ---- acheter / louer
state.shipMode = 'buy';
state.rentDays = 1;
$$('#ship-mode-seg button').forEach((b) => b.addEventListener('click', () => {
  state.shipMode = b.dataset.mode;
  $$('#ship-mode-seg button').forEach((x) => x.classList.toggle('active', x === b));
  const rent = state.shipMode === 'rent';
  $('#sf-buyable-label').textContent = rent ? 'Louable en jeu' : 'Achetable en jeu';
  $('#ship-mode-hint').textContent = rent ? 'Prix de location en jeu pour 1 jour (aUEC)' : 'Prix d\'achat en jeu (aUEC)';
  $('#sf-min').placeholder = rent ? 'Prix/jour min (ex : 10k)' : 'Prix min (ex : 500k)';
  $('#sf-max').placeholder = rent ? 'Prix/jour max (ex : 100k)' : 'Prix max (ex : 10M)';
  clearPickedShip();
  goalForm.shown = 48;
  renderCatalog();
}));

/** Prix et titre de l'objectif vaisseau selon achat / location et durée */
const shipQty = () => Math.max(1, Math.min(50, parseInt(state.shipQty, 10) || 1));
function shipGoalValues(ship) {
  const q = shipQty();
  const n = q > 1 ? `${q}× ` : '';
  if (state.shipMode === 'rent') {
    const d = RENT_DAYS.find((x) => x.days === state.rentDays) || RENT_DAYS[0];
    const unit = Math.round(ship.rent * d.factor);
    return { unit, qty: q, target: unit * q, title: `Location ${n}${ship.full} (${d.label})`, where: ship.rentWhere, days: d.days };
  }
  return { unit: ship.price, qty: q, target: ship.price * q, title: `${n}${ship.full}`, where: ship.where, days: null };
}
/** Met à jour titre et montant sans redessiner (garde le focus dans le champ quantité) */
function refreshShipTotals() {
  const ship = state.pickedShip;
  if (!ship) return;
  const v = shipGoalValues(ship);
  $('#goal-title').value = v.title;
  $('#goal-target').value = fmt(v.target);
  const pr = $('#ship-pick .ship-pick-price');
  if (pr) pr.innerHTML = `${fmt(v.target)} <small>aUEC</small>${v.qty > 1 ? `<small class="ship-pick-unit">${v.qty} × ${fmt(v.unit)}</small>` : ''}`;
}

function updateShipPick() {
  const box = $('#ship-pick');
  const ship = state.pickedShip;
  if (state.goalKind !== 'ship' || !ship) {
    box.hidden = true;
    box.innerHTML = '';
    if (state.goalKind === 'ship') { $('#goal-title').value = ''; $('#goal-target').value = ''; }
    return;
  }
  const v = shipGoalValues(ship);
  $('#goal-title').value = v.title;
  $('#goal-target').value = fmt(v.target);
  const rent = state.shipMode === 'rent';
  box.hidden = false;
  box.innerHTML = `
    <div class="ship-pick-head">
      <div><span class="ship-card-maker">${esc(ship.maker)}</span><br><strong>${esc(ship.name)}</strong></div>
      <div class="ship-pick-price">${fmt(v.target)} <small>aUEC</small>${v.qty > 1 ? `<small class="ship-pick-unit">${v.qty} × ${fmt(v.unit)}</small>` : ''}</div>
    </div>
    <div class="ship-qty">
      <span class="field-label">Nombre de vaisseaux</span>
      <div class="qty-stepper">
        <button type="button" class="btn btn-sm btn-ghost" data-qty="-1" aria-label="Un de moins">−</button>
        <input type="number" id="ship-qty" min="1" max="50" value="${v.qty}" inputmode="numeric" aria-label="Nombre de vaisseaux">
        <button type="button" class="btn btn-sm btn-ghost" data-qty="1" aria-label="Un de plus">＋</button>
      </div>
      <span class="muted small">${rent ? 'prix de location' : 'prix'} à l'unité : ${fmt(v.unit)} aUEC</span>
    </div>
    ${rent ? `
      <div class="seg rent-days">
        ${RENT_DAYS.map((d) => `<button type="button" data-days="${d.days}" class="${d.days === state.rentDays ? 'active' : ''}">${d.label}<small>${fmt(Math.round(ship.rent * d.factor))} aUEC</small></button>`).join('')}
      </div>` : ''}
    <div class="ship-pick-foot">
      <span class="muted small">${rent ? 'Location' : 'Achat'}${v.where ? ` chez ${esc(v.where)}` : ''} · prix en jeu relevé sur UEX Corp</span>
      <button type="button" class="btn btn-sm btn-ghost" data-fleet-add="${ship.id}">${myFleetCount(ship.id) ? `✓ Déjà ×${myFleetCount(ship.id)} · ＋ Ajouter` : '＋ Ajouter à ma flotte'}</button>
    </div>`;
}

$('#ship-pick').addEventListener('click', (e) => {
  const fb = e.target.closest('[data-fleet-add]');
  if (fb && state.pickedShip) { addShipToFleet(goalForm.ships.find((x) => x.id === state.pickedShip.id) || state.pickedShip, fb).then(updateShipPick); return; }
  const qb = e.target.closest('[data-qty]');
  if (qb) { state.shipQty = Math.max(1, Math.min(50, shipQty() + Number(qb.dataset.qty))); updateShipPick(); return; }
  const b = e.target.closest('[data-days]');
  if (!b) return;
  state.rentDays = Number(b.dataset.days);
  updateShipPick();
});
$('#ship-pick').addEventListener('input', (e) => {
  if (e.target.id !== 'ship-qty') return;
  state.shipQty = e.target.value;
  refreshShipTotals();
});
$('#ship-pick').addEventListener('change', (e) => { if (e.target.id === 'ship-qty') { state.shipQty = shipQty(); updateShipPick(); } });

let catalogTimer;
['sf-q', 'sf-min', 'sf-max'].forEach((id) => $('#' + id).addEventListener('input', () => {
  clearTimeout(catalogTimer);
  catalogTimer = setTimeout(() => { goalForm.shown = 48; renderCatalog(); }, 200);
}));
['sf-maker', 'sf-role', 'sf-sort', 'sf-scu', 'sf-buyable'].forEach((id) => $('#' + id).addEventListener('change', () => { goalForm.shown = 48; renderCatalog(); }));
$('#sf-more').addEventListener('click', () => { goalForm.shown += 48; renderCatalog(); });

// ---------------------------------------------------------------- onglet Outils → Vaisseaux (tous les vaisseaux)
const shipsTab = { shown: 48, ready: false };
const orgFleetCount = (id) => activeFleet().filter((r) => r.ship_id === id).length;
async function openShipsTab() {
  if (shipsTab.ready) { renderShipsTab(); return; }
  $('#sh-grid').innerHTML = '<p class="empty">Chargement des vaisseaux…</p>';
  try {
    goalForm.ships = goalForm.ships || await loadShips();
    const { makers, roles } = shipFacets(goalForm.ships);
    $('#sh-maker').innerHTML = `<option value="">Tous les fabricants</option>` + makers.map((m) => `<option>${esc(m)}</option>`).join('');
    $('#sh-role').innerHTML = `<option value="">Tous les rôles</option>` + roles.map((r) => `<option>${esc(r)}</option>`).join('');
    shipsTab.ready = true;
    renderShipsTab();
  } catch (e) {
    console.error(e);
    $('#sh-grid').innerHTML = `<p class="empty">Impossible de charger la liste des vaisseaux (${esc(e.message)}).</p>`;
  }
}
function renderShipsTab() {
  if (!goalForm.ships) return;
  const avail = $('#sh-avail').value;
  const sort = $('#sh-sort').value;
  let list = filterShips(goalForm.ships, {
    q: $('#sh-q').value, maker: $('#sh-maker').value, role: $('#sh-role').value, scu: $('#sh-scu').value,
    sort: sort === 'rent-asc' ? 'name' : sort, mode: 'buy',
  });
  if (avail === 'buy') list = list.filter((s) => s.price);
  if (avail === 'rent') list = list.filter((s) => s.rent);
  if (avail === 'owned') list = list.filter((s) => orgFleetCount(s.id));
  if (avail === 'concept') list = list.filter((s) => s.concept);
  if (sort === 'rent-asc') list = list.slice().sort((a, b) => (a.rent || Infinity) - (b.rent || Infinity) || a.full.localeCompare(b.full, 'fr'));
  const shown = list.slice(0, shipsTab.shown);
  $('#sh-count').textContent = `${list.length} vaisseau${list.length > 1 ? 'x' : ''}`;
  $('#sh-grid').innerHTML = shown.length ? shown.map((s) => {
    const url = shipImage(s);
    const mine = myFleetCount(s.id);
    const org = orgFleetCount(s.id);
    return `
      <div class="ship-card" data-ship="${s.id}">
        <div class="ship-card-media">
          <div class="ship-card-img">${url ? `<img src="${esc(url)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-ship-img="${s.id}">` : '<span>🚀</span>'}</div>
          <button type="button" class="card-fleet-btn ${mine ? 'owned' : ''}" data-sh-fleet="${s.id}" title="Ajouter à ma flotte">${mine ? `✓ ×${mine} · ＋` : '＋ Ma flotte'}</button>
          ${s.concept ? '<span class="sh-concept">Concept</span>' : ''}
        </div>
        <div class="ship-card-body">
          <div class="ship-card-maker">${esc(s.maker)}</div>
          <div class="ship-card-name">${esc(s.name)}</div>
          <div class="ship-card-roles">${s.roles.slice(0, 3).map((r) => `<span class="chip">${esc(r)}</span>`).join('')}</div>
          <div class="ship-card-scu">📦 ${s.scu ? `${fmt(s.scu)} SCU` : 'pas de soute'}${s.crew ? ` · 👥 ${esc(String(s.crew))}` : ''}</div>
          <div class="sh-prices">
            <div>🛒 ${s.price ? `<b>${fmt(s.price)}</b> <small>aUEC</small>${s.where ? `<br><small class="muted">${esc(s.where)}${s.shops > 1 ? ` · +${s.shops - 1}` : ''}</small>` : ''}` : '<small class="muted">pas en vente en jeu</small>'}</div>
            <div>🔑 ${s.rent ? `<b>${fmt(s.rent)}</b> <small>/ jour</small>${s.rentWhere ? `<br><small class="muted">${esc(s.rentWhere)}</small>` : ''}` : '<small class="muted">pas en location</small>'}</div>
          </div>
          ${org ? `<div class="sh-org">🏛 ${org} dans la flotte de l'orga</div>` : ''}
          ${s.price || s.rent ? `<button type="button" class="btn btn-sm btn-ghost sh-goal" data-sh-goal="${s.id}">🎯 En faire un objectif</button>` : ''}
        </div>
      </div>`;
  }).join('') : '<p class="empty">Aucun vaisseau ne correspond à ces filtres.</p>';
  $('#sh-more').hidden = list.length <= shipsTab.shown;
  shown.filter((s) => !shipImage(s)).forEach(queueShipImage);
}
let shTimer;
$('#sh-q').addEventListener('input', () => { clearTimeout(shTimer); shTimer = setTimeout(() => { shipsTab.shown = 48; renderShipsTab(); }, 200); });
['sh-maker', 'sh-role', 'sh-scu', 'sh-avail', 'sh-sort'].forEach((id) => $('#' + id).addEventListener('change', () => { shipsTab.shown = 48; renderShipsTab(); }));
$('#sh-more').addEventListener('click', () => { shipsTab.shown += 48; renderShipsTab(); });
// ---- fiche descriptive d'un vaisseau (clic sur une carte de Outils → Vaisseaux)
const wikiDetails = new Map();
async function wikiShip(name) {
  if (wikiDetails.has(name)) return wikiDetails.get(name);
  try {
    const res = await fetch(`${SC_API}?${new URLSearchParams({ 'filter[name]': name })}`, { headers: { Accept: 'application/json' } });
    if (!res.ok) return null;
    const list = (await res.json()).data || [];
    const n = name.toLowerCase();
    const v = list.find((x) => (x.name || '').toLowerCase() === n) || list.find((x) => n.includes((x.name || '').toLowerCase()) || (x.name || '').toLowerCase().includes(n)) || list[0] || null;
    wikiDetails.set(name, v);
    return v;
  } catch { return null; }
}
const tr = (o) => (o && typeof o === 'object' ? o.fr_FR || o.en_EN || Object.values(o)[0] || '' : o || '');
const STATUS_FR = { 'flight-ready': 'Jouable en jeu', 'in-concept': 'Concept', 'in-production': 'En production' };
const SIZE_FR = { Vehicle: 'Véhicule', Snub: 'Très petit', Small: 'Petit', Medium: 'Moyen', Large: 'Grand', Capital: 'Capital' };
async function openShipSheet(s) {
  let m = document.getElementById('ship-sheet');
  if (!m) { m = document.createElement('div'); m.id = 'ship-sheet'; m.className = 'modal'; document.body.appendChild(m); m.addEventListener('click', (e) => { if (e.target === m || e.target.closest('[data-sheet-close]')) m.hidden = true; }); }
  const img = shipImage(s);
  const base = (v) => {
    const spec = [];
    const add = (label, val) => { if (val !== undefined && val !== null && val !== '' && val !== 0 && val !== '0') spec.push(`<div class="spec"><span>${label}</span><b>${val}</b></div>`); };
    add('Fabricant', esc(s.maker));
    add('Rôles', esc(s.roles.join(', ')));
    if (v) {
      add('Rôle précis', esc(tr(v.foci?.[0]) || v.role || ''));
      add('Taille', esc(SIZE_FR[tr(v.size)] || tr(v.size)));
      add('Statut', esc(STATUS_FR[tr(v.production_status)] || tr(v.production_status)));
      add('Équipage', v.crew ? (v.crew.max && v.crew.max !== v.crew.min ? `${v.crew.min} à ${v.crew.max}` : v.crew.min) : '');
      const m1 = (x) => Number(x).toLocaleString('fr-FR', { maximumFractionDigits: 1 });
      add('Dimensions', v.sizes?.length ? `${m1(v.sizes.length)} × ${m1(v.sizes.beam)} × ${m1(v.sizes.height)} m (L × l × h)` : '');
      add('Masse', v.mass_total || v.mass ? `${fmt(Math.round((v.mass_total || v.mass) / 1000))} t` : '');
      add('Vitesse', v.speed?.scm ? `${fmt(v.speed.scm)} m/s (max ${fmt(v.speed.max)} m/s)` : '');
      add('Coque', v.health ? `${fmt(v.health)} PV` : '');
      add('Bouclier', v.shield?.hp ? `${fmt(v.shield.hp)} PV` : '');
      add('Saut quantique', v.quantum?.quantum_speed ? `${fmt(Math.round(v.quantum.quantum_speed / 1000))} km/s` : '');
      add('Minerai', v.ore_capacity ? `${fmt(v.ore_capacity)} SCU` : '');
      add('Prix en boutique RSI', v.msrp ? `${fmt(v.msrp)} $` : '');
    }
    add('Cargo', s.scu ? `${fmt(s.scu)} SCU` : (v?.cargo_capacity ? `${fmt(v.cargo_capacity)} SCU` : 'pas de soute'));
    const shops = (v?.uex_prices?.purchase || []).filter((x) => Number(x.price_buy) > 0).sort((a, b) => a.price_buy - b.price_buy).slice(0, 6);
    const desc = tr(v?.game_description) || tr(v?.description);
    const owners = activeFleet().filter((r) => r.ship_id === s.id);
    return `
      <div class="modal-card ship-sheet" role="dialog" aria-modal="true" aria-label="Fiche ${esc(s.full)}">
        <button type="button" class="modal-close" data-sheet-close title="Fermer">✕</button>
        <div class="sheet-img">${img ? `<img src="${esc(img)}" alt="" referrerpolicy="no-referrer">` : '<span>🚀</span>'}${s.concept ? '<span class="sh-concept">Concept</span>' : ''}</div>
        <div class="sheet-head"><div class="ship-card-maker">${esc(s.maker)}</div><h2>${esc(s.name)}</h2>
          <div class="ship-card-roles">${s.roles.map((r) => `<span class="chip">${esc(r)}</span>`).join('')}</div></div>
        ${desc ? `<p class="sheet-desc">${esc(desc)}</p>` : v === undefined ? '<p class="muted small">Chargement de la description…</p>' : '<p class="muted small">Pas de description disponible.</p>'}
        <div class="sheet-specs">${spec.join('')}</div>
        <h3 class="ls-title">Prix en jeu</h3>
        <div class="sh-prices sheet-prices">
          <div>🛒 ${s.price ? `<b>${fmt(s.price)}</b> aUEC<br><small class="muted">${esc(s.where || '')}</small>` : '<small class="muted">pas en vente en jeu</small>'}</div>
          <div>🔑 ${s.rent ? `<b>${fmt(s.rent)}</b> / jour<br><small class="muted">${esc(s.rentWhere || '')}</small>` : '<small class="muted">pas en location</small>'}</div>
        </div>
        ${shops.length > 1 ? `<ul class="ls-list sheet-shops">${shops.map((x) => `<li><span>${esc(x.terminal_name || x.terminal || x.city_name || x.space_station_name || 'Terminal')}</span><b>${fmt(x.price_buy)} aUEC</b></li>`).join('')}</ul>` : ''}
        ${owners.length ? `<p class="sh-org">🏛 Dans la flotte de : ${[...new Set(owners.map((r) => r.owner_id))].map((id) => esc(pseudo(id))).join(', ')}</p>` : ''}
        <div class="modal-actions">
          ${v?.web_url ? `<a class="btn btn-ghost btn-sm" href="${esc(safeUrl(v.web_url) || '#')}" target="_blank" rel="noopener">Fiche complète (wiki)</a>` : ''}
          <button type="button" class="btn btn-sm" data-sh-fleet="${s.id}">＋ Ma flotte</button>
          ${s.price || s.rent ? `<button type="button" class="btn btn-sm btn-primary" data-sh-goal="${s.id}">🎯 En faire un objectif</button>` : ''}
        </div>
      </div>`;
  };
  m.innerHTML = base(wikiDetails.has(s.name) ? wikiDetails.get(s.name) : undefined);
  m.hidden = false;
  if (!wikiDetails.has(s.name)) {
    const v = await wikiShip(s.name);
    if (!m.hidden) m.innerHTML = base(v || null);
  }
}
document.addEventListener('click', (e) => {
  const sheet = e.target.closest('#ship-sheet');
  if (!sheet) return;
  const fb = e.target.closest('[data-sh-fleet]');
  const gb = e.target.closest('[data-sh-goal]');
  if (!fb && !gb) return;
  sheet.hidden = true;
  const card = $(`#sh-grid [${fb ? 'data-sh-fleet' : 'data-sh-goal'}="${(fb || gb).dataset[fb ? 'shFleet' : 'shGoal']}"]`);
  if (card) card.click();
});

$('#sh-grid').addEventListener('click', (e) => {
  const fb = e.target.closest('[data-sh-fleet]');
  if (fb) {
    const ship = goalForm.ships.find((x) => x.id === Number(fb.dataset.shFleet));
    if (ship) addShipToFleet(ship, fb).then(renderShipsTab);
    return;
  }
  const gb = e.target.closest('[data-sh-goal]');
  if (!gb) {
    const card = e.target.closest('.ship-card[data-ship]');
    const ship = card && goalForm.ships.find((x) => x.id === Number(card.dataset.ship));
    if (ship) openShipSheet(ship);
    return;
  }
  if (gb) {
    const s = goalForm.ships.find((x) => x.id === Number(gb.dataset.shGoal));
    if (!s) return;
    showTab('goals');
    showGoalCreate(true);
    setGoalKind('ship');
    if (!s.price && s.rent) $('#ship-mode-seg button[data-mode="rent"]')?.click();
    else if (state.shipMode !== 'buy') $('#ship-mode-seg button[data-mode="buy"]')?.click();
    initShipCatalog().then(() => {
      $(`#ship-catalog [data-ship="${s.id}"]`) ? $(`#ship-catalog [data-ship="${s.id}"]`).click() : (() => { $('#sf-q').value = s.name; renderCatalog(); $(`#ship-catalog [data-ship="${s.id}"]`)?.click(); })();
      $('#goal-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }
});

$('#ship-catalog').addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[data-ship]')) { e.preventDefault(); e.target.click(); }
});
$('#ship-catalog').addEventListener('click', (e) => {
  const fb = e.target.closest('[data-fleet-add]');
  if (fb) {
    const ship = goalForm.ships.find((x) => x.id === Number(fb.dataset.fleetAdd));
    if (ship) addShipToFleet(ship, fb);
    return;
  }
  const card = e.target.closest('[data-ship]');
  if (!card) return;
  const s = goalForm.ships.find((x) => x.id === Number(card.dataset.ship));
  if (!s) return;
  if (!priceOf(s, state.shipMode)) {
    return toast(state.shipMode === 'rent' ? 'Ce vaisseau ne se loue pas en jeu' : 'Ce vaisseau ne s\'achète pas en jeu : essaie la location ou un objectif « Montant libre »', true);
  }
  state.pickedShip = { ...s, slug: null, image: shipImage(s) };
  state.rentDays = 1;
  state.shipQty = 1;
  setPreview(state.pickedShip.image);
  updateShipPick();
  if (!state.pickedShip.image) {
    lookupShip(s.name).then((r) => {
      if (state.pickedShip?.id === s.id && r?.image) {
        state.pickedShip.image = safeUrl(r.image);
        state.pickedShip.slug = r.slug;
        setPreview(state.pickedShip.image);
      }
    });
  }
  renderCatalog();
  $('#goal-form').scrollIntoView({ behavior: 'smooth', block: 'center' });
});

// ---- objectif de minage
const fmtHours = (h) => {
  if (!h) return '—';
  if (h < 1) return `${Math.max(1, Math.round(h * 60))} min`;
  if (h < 48) return `${h.toFixed(h < 10 ? 1 : 0).replace('.', ',')} h`;
  return `${(h / 24).toFixed(1).replace('.', ',')} j`;
};
const dots = (n) => '●'.repeat(n || 0) + '○'.repeat(Math.max(0, 3 - (n || 0)));

async function initMiningGoal() {
  const box = $('#mg-plan');
  if (!goalForm.miningReady) {
    box.innerHTML = `<p class="empty">Chargement des données de minage…</p>`;
    try {
      await ensureMiningModel();
    } catch (e) {
      console.error(e);
      box.innerHTML = `<p class="empty">Impossible de charger les données UEX (${esc(e.message)}).</p>`;
      return;
    }
    $('#mg-ore').innerHTML = oresRanked()
      .map((o) => `<option value="${o.id}">[${o.tier}] ${esc(o.name)} — ${fmt(o.best)} aUEC/SCU</option>`).join('');
    $('#mg-system').innerHTML = `<option value="all">Tous les systèmes</option>` + miningSystems().map((x) => `<option>${esc(x)}</option>`).join('');
    goalForm.miningReady = true;
  }
  resetMiningChoices();
  renderMiningPlan();
}

function resetMiningChoices() {
  Object.assign(goalForm.mining, { method: null, refinery: null, sell: null });
}

function renderMiningPlan() {
  const box = $('#mg-plan');
  const ore = oreById(Number($('#mg-ore').value));
  const qty = parseAmount($('#mg-qty').value);
  if (!ore) return;
  if (!qty || qty <= 0) { box.innerHTML = `<p class="empty">Indique une quantité valide (ex : 32, 96, 1.5k).</p>`; state.goalDetails = null; return; }

  const mg = goalForm.mining;
  const plan = refiningPlan(ore, qty, { system: $('#mg-system').value, refinery: mg.refinery, sell: mg.sell });
  const chosen = plan.options.find((o) => o.key === mg.method) || plan.best;
  if (!chosen) { box.innerHTML = `<p class="empty">Pas assez de données pour ce minerai dans ce système.</p>`; state.goalDetails = null; return; }
  const isRaw = chosen.key === 'raw';
  const isDirect = chosen.key === 'direct';

  const refineSel = ore.refinable && plan.refineries.length ? `
    <label>Raffinerie <small class="muted">(meilleur bonus par défaut)</small>
      <select id="mg-refinery" ${isRaw ? 'disabled' : ''}>
        ${plan.refineries.map((r) => `<option value="${esc(r.tn)}" ${r.tn === plan.refinery?.tn ? 'selected' : ''}>${esc(r.tn)}${r.system ? ' · ' + esc(r.system) : ''} — ${r.value > 0 ? '+' : ''}${r.value} %</option>`).join('')}
      </select>
    </label>` : '';
  const sellSel = plan.sells.length ? `
    <label>Revendre à <small class="muted">(meilleur prix par défaut)</small>
      <select id="mg-sell" ${isRaw ? 'disabled' : ''}>
        ${plan.sells.map((p) => `<option value="${p.t}" ${p.t === plan.sell?.t ? 'selected' : ''}>${esc(p.name)}${p.place ? ' — ' + esc(p.place) : ''}${p.system ? ' · ' + esc(p.system) : ''} — ${fmt(p.price)} aUEC/SCU</option>`).join('')}
      </select>
    </label>` : `<p class="muted small">Aucun point de vente connu pour ce minerai${$('#mg-system').value !== 'all' ? ' dans ce système' : ''}.</p>`;

  const rows = plan.options.map((o, i) => {
    const m = o.method;
    const pct = o.refined / qty * 100;
    const est = m && (m.estimated || m.costPerScu == null);
    return `
      <tr class="plan-row ${o.key === chosen.key ? 'chosen' : ''}" data-method="${o.key}">
        <td><input type="radio" name="mg-method" ${o.key === chosen.key ? 'checked' : ''}></td>
        <td>
          <strong>${esc(o.name)}</strong> ${i === 0 ? '<span class="best-tag">⭐ Plus rentable</span>' : ''}
          ${m ? `<br><small class="muted">Rendement ${dots(m.ry)} · Coût ${dots(m.rc)} · Vitesse ${dots(m.rs)}${m.samples ? ` · ${m.samples} rapport${m.samples > 1 ? 's' : ''}` : ''}</small>` : ''}
          ${o.rawAt ? `<br><small class="muted">Rachat : ${esc(o.rawAt.name)}</small>` : ''}
        </td>
        <td class="num">${est ? '≈ ' : ''}${Math.round(pct)} %</td>
        <td class="num">${o.refined.toFixed(1).replace('.', ',')} SCU</td>
        <td class="num">${o.cost ? fmt(o.cost) : (m && m.costPerScu == null ? '?' : '0')}</td>
        <td class="num">${fmtHours(o.hours)}</td>
        <td class="num strong">${fmt(o.net)}</td>
      </tr>`;
  }).join('');

  box.innerHTML = `
    <div class="row">${refineSel}${sellSel}</div>
    <div class="table-wrap">
      <table class="table compact plan-table">
        <thead><tr><th></th><th>Méthode</th><th class="num">Rendement</th><th class="num">Raffiné</th><th class="num">Coût</th><th class="num">Durée</th><th class="num">Gain net (aUEC)</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
    <div class="plan-summary"><span>
      ⛏ Miner <strong>${fmt(qty)} SCU</strong> de <strong>${esc(ore.name)}</strong>
      ${isRaw ? `→ vendre brut à <strong>${esc(chosen.rawAt.name)}</strong>`
        : isDirect ? `→ vendre à <strong>${esc(plan.sell?.name || '—')}</strong>`
        : `→ raffiner (<strong>${esc(chosen.name)}</strong>${plan.refinery ? ` à <strong>${esc(plan.refinery.tn)}</strong>, ${plan.bonus > 0 ? '+' : ''}${plan.bonus} %` : ''})
           → vendre ${chosen.refined.toFixed(1).replace('.', ',')} SCU à <strong>${esc(plan.sell?.name || '—')}</strong>`}
      </span><span class="plan-total">≈ ${fmt(chosen.net)} aUEC</span>
    </div>
    <p class="muted small">Estimation à partir des rapports de raffinage et des prix envoyés par les joueurs sur UEX Corp. ≈ = pas assez de rapports, valeur approximative.</p>`;

  state.goalDetails = {
    ore: ore.name,
    ore_id: ore.id,
    qty,
    method: chosen.name,
    refinery: isRaw || isDirect ? null : plan.refinery?.tn || null,
    bonus: isRaw || isDirect ? 0 : plan.bonus,
    sell: isRaw ? chosen.rawAt.name : plan.sell?.name || null,
    sell_price: isRaw ? chosen.rawAt.price : plan.price,
    refined: Math.round(chosen.refined * 10) / 10,
    cost: Math.round(chosen.cost),
    hours: Math.round(chosen.hours * 10) / 10,
    net: Math.round(chosen.net),
  };
  $('#goal-title').value = `${fmt(qty)} SCU de ${ore.name}`;
  $('#goal-target').value = fmt(chosen.net);
}

let miningTimer;
$('#mg-ore').addEventListener('change', () => { resetMiningChoices(); renderMiningPlan(); });
$('#mg-system').addEventListener('change', () => { resetMiningChoices(); renderMiningPlan(); });
$('#mg-qty').addEventListener('input', () => { clearTimeout(miningTimer); miningTimer = setTimeout(renderMiningPlan, 250); });
$('#mg-plan').addEventListener('change', (e) => {
  if (e.target.id === 'mg-refinery') goalForm.mining.refinery = e.target.value;
  if (e.target.id === 'mg-sell') goalForm.mining.sell = Number(e.target.value);
  if (e.target.id === 'mg-refinery' || e.target.id === 'mg-sell') renderMiningPlan();
});
$('#mg-plan').addEventListener('click', (e) => {
  const row = e.target.closest('[data-method]');
  if (!row) return;
  goalForm.mining.method = row.dataset.method;
  renderMiningPlan();
});

// ---- enregistrement
// clic sur la carte d'un objectif : mettre de son argent (groupe), ajouter à son objectif perso, ou faire un don
document.addEventListener('click', (e) => {
  const card = e.target.closest('article.goal[data-goal]');
  if (!card || e.target.closest('button, a, input, select, textarea, label, .don-list, .chip')) return;
  const g = goalById(Number(card.dataset.goal));
  if (!g || g.completed || isCount(g) || g.kind === 'salvage') return;
  const act = !g.personal ? 'group-add' : isOwner(g) ? 'own-add' : 'donate';
  const b = document.createElement('button');
  b.dataset.act = act;
  b.dataset.id = String(g.id);
  b.hidden = true;
  card.appendChild(b);
  b.click();
  b.remove();
});

// le formulaire de création n'apparaît qu'après un clic sur ＋
function showGoalCreate(open) {
  $('#goal-create').hidden = !open;
  $('#goal-new-btn').setAttribute('aria-expanded', String(open));
  $('#goal-new-btn').classList.toggle('open', open);
  $('#goal-new-label').textContent = open ? 'Fermer' : 'Nouvel objectif';
  if (open && state.goalKind === 'ship') initShipCatalog();
}
$('#goal-new-btn').addEventListener('click', () => showGoalCreate($('#goal-create').hidden));
$('#goal-create-close').addEventListener('click', () => showGoalCreate(false));

$('#goal-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const kind = state.goalKind;
  const ship = kind === 'ship' ? state.pickedShip : null;
  if (kind === 'ship' && !ship) return toast('Choisis un vaisseau dans la liste', true);
  if (kind === 'mining' && !state.goalDetails) return toast('Choisis un minerai et une quantité', true);
  const v = ship ? shipGoalValues(ship) : null;
  let target = ship ? v.target : parseAmount($('#goal-target').value);
  if (kind === 'missions') {
    target = parseInt($('#ms-count').value, 10);
    if (!(target >= 1 && target <= 999)) return toast('Nombre de missions invalide (1 à 999)', true);
    if (!missionType()) return toast('Indique le type de mission', true);
  }
  if (!target || target <= 0) return toast('Montant invalide (ex : 34M, 2500000)', true);
  const title = ($('#goal-title').value.trim() || v?.title || '').slice(0, 80);
  if (!title) return toast('Donne un titre à l\'objectif', true);
  let image = '';
  if (ship) {
    image = safeUrl(ship.image);
    if (image && !(await imageLoads(image))) image = '';
    if (!image) {
      const found = await lookupShip(ship.name);
      image = safeUrl(found?.image);
      if (found) ship.slug = found.slug;
    }
  }
  const row = { kind, title, ship_slug: ship?.slug || null, image_url: image || null, target };
  if ($('#goal-personal').checked) row.personal = true;
  if (kind === 'mining') row.details = state.goalDetails;
  if (kind === 'missions') row.details = { mission_type: missionType(), count: target };
  if (kind === 'salvage') row.details = { activity: 'Salvage', since: localDate() };
  if (ship) row.details = { mode: state.shipMode, days: v.days, where: v.where || null, ship_id: ship.id, qty: v.qty, unit_price: v.unit };
  let { error } = await sb.from('goals').insert(row);
  // base pas encore mise à jour (colonne details absente) : on enregistre sans le détail
  if (error && kind === 'ship' && /details/i.test(error.message)) {
    delete row.details;
    ({ error } = await sb.from('goals').insert(row));
  }
  if (error) {
    if (row.personal && /personal/i.test(error.message)) return toast('La base doit être mise à jour pour les objectifs perso (script SQL dans le chat).', true);
    if (/goals_kind_check|details/i.test(error.message)) return toast('La base doit être mise à jour pour ce type d\'objectif (script SQL dans le chat).', true);
    return toast(error.message, true);
  }
  $('#goal-form').reset();
  setGoalKind(kind);
  showGoalCreate(false);
  toast(row.personal ? 'Objectif perso créé 👤' : 'Objectif créé 🎯');
  await loadAll();
});

// ---------------------------------------------------------------- dons à confirmer
const seenDonations = new Set();
let donInboxReady = false;

/** Dons en attente sur MES objectifs perso */
function myPendingDonations() {
  const mine = new Set(state.goals.filter((g) => g.personal && isOwner(g)).map((g) => g.id));
  return (state.contribs || []).filter((c) => c.status === 'pending' && mine.has(c.goal_id))
    .sort((a, b) => (a.created_at || '').localeCompare(b.created_at || ''));
}

function renderDonInbox() {
  const list = myPendingDonations();
  const box = $('#don-inbox');
  const badge = $('#don-badge');
  badge.hidden = !list.length;
  badge.textContent = list.length;
  box.hidden = !list.length;
  if (list.length) {
    box.innerHTML = `
      <div class="card-head"><h2>🎁 Dons à confirmer (${list.length})</h2>
        <span class="muted small">Vérifie en jeu que tu as bien reçu l'argent avant de confirmer.</span></div>
      <ul class="don-inbox-list">${list.map((c) => {
        const g = goalById(c.goal_id);
        return `
        <li>
          <span class="don-who"><strong>${esc(pseudo(c.from_id))}</strong> t'a envoyé <strong class="act-money">${fmt(c.amount)} aUEC</strong>
            pour <strong class="act-title">${esc(g?.title || '?')}</strong>${c.note ? ` <span class="muted">(« ${esc(c.note)} »)</span>` : ''}
            <br><small class="muted">${c.created_at ? timeAgo(c.created_at) : ''}</small></span>
          <span class="don-btns">
            <button class="btn btn-sm btn-primary" data-act="confirm-don" data-id="${c.id}">✓ Reçu</button>
            <button class="btn btn-sm btn-ghost" data-act="reject-don" data-id="${c.id}">✕ Pas reçu</button>
          </span>
        </li>`;
      }).join('')}</ul>`;
  }
  // notification pour les nouveaux dons (pas au premier chargement)
  const fresh = list.filter((c) => !seenDonations.has(c.id));
  fresh.forEach((c) => seenDonations.add(c.id));
  if (donInboxReady && fresh.length) {
    const c = fresh[fresh.length - 1];
    toast(`🎁 ${pseudo(c.from_id)} t'a fait un don de ${fmt(c.amount)} aUEC : confirme-le sur l'accueil`);
  }
  donInboxReady = true;
}

// ---------------------------------------------------------------- chat
const CHAT_DAYS = 7;
const chat = { msgs: [], open: false, unread: 0, channel: null, missing: false, loaded: false };
try { chat.open = localStorage.getItem('chat-open') === '1'; } catch { /* indisponible */ }

async function loadChat() {
  const since = new Date(Date.now() - CHAT_DAYS * 86400000).toISOString();
  const { data, error } = await sb.from('chat_messages').select('*').gte('created_at', since).order('created_at', { ascending: false }).limit(200);
  chat.missing = !!error;
  chat.msgs = (data || []).sort((a, b) => a.created_at.localeCompare(b.created_at));
  chat.loaded = true;
  renderChat(true);
  if (!chat.channel && !error) {
    chat.channel = sb.channel('chat')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_messages' }, (p) => {
        if (chat.msgs.some((m) => m.id === p.new.id)) return;
        chat.msgs.push(p.new);
        if (!chat.open && p.new.author_id !== state.user?.id) chat.unread++;
        renderChat(true);
      })
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'chat_messages' }, (p) => {
        chat.msgs = chat.msgs.filter((m) => m.id !== p.old.id);
        renderChat();
      })
      .subscribe();
  }
}

function chatTime(iso) {
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay ? d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric' }) + ' ' + d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
}

function renderChat(scroll = false) {
  $('#chat-fab').hidden = !state.user || chat.open;
  $('#chat-panel').hidden = !state.user || !chat.open;
  const badge = $('#chat-unread');
  badge.hidden = !chat.unread;
  badge.textContent = chat.unread > 99 ? '99+' : chat.unread;
  const list = $('#chat-list');
  if (chat.missing) { list.innerHTML = '<li class="chat-empty">La base doit être mise à jour pour le chat (script SQL dans le chat).</li>'; return; }
  const limit = Date.now() - CHAT_DAYS * 86400000;
  const msgs = chat.msgs.filter((m) => new Date(m.created_at).getTime() >= limit);
  const nearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 60;
  let prevAuthor = null;
  let prevTime = 0;
  list.innerHTML = msgs.length ? msgs.map((m) => {
    const t = new Date(m.created_at).getTime();
    const grouped = m.author_id === prevAuthor && t - prevTime < 5 * 60000;
    prevAuthor = m.author_id; prevTime = t;
    const mine = m.author_id === state.user?.id;
    return `
      <li class="chat-msg ${mine ? 'mine' : ''} ${grouped ? 'grouped' : ''}">
        ${grouped ? '' : `<div class="chat-meta">${who(m.author_id)}<time>${chatTime(m.created_at)}</time></div>`}
        <div class="chat-body">${esc(m.body)}</div>
      </li>`;
  }).join('') : '<li class="chat-empty">Aucun message ces 7 derniers jours. Lance la discussion !</li>';
  if (scroll || nearBottom) list.scrollTop = list.scrollHeight;
}

function setChatOpen(open) {
  chat.open = open;
  if (open) chat.unread = 0;
  try { localStorage.setItem('chat-open', open ? '1' : '0'); } catch { /* indisponible */ }
  renderChat(true);
  if (open) setTimeout(() => $('#chat-input').focus(), 50);
}
$('#chat-fab').addEventListener('click', () => setChatOpen(true));
$('#chat-close').addEventListener('click', () => setChatOpen(false));

$('#chat-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $('#chat-input');
  const body = input.value.trim().slice(0, 500);
  if (!body) return;
  input.value = '';
  const { data, error } = await sb.from('chat_messages').insert({ author_id: state.user.id, body }).select().single();
  if (error) {
    input.value = body;
    return toast(/chat_messages|relation|schema cache/i.test(error.message) ? 'La base doit être mise à jour pour le chat (script SQL dans le chat).' : error.message, true);
  }
  if (data && !chat.msgs.some((m) => m.id === data.id)) chat.msgs.push(data);
  renderChat(true);
});

// ---------------------------------------------------------------- fenêtre « texte »
/** Demande un texte (ou mot de passe) ; renvoie la valeur ou null */
function askText({ title, text = '', value = '', placeholder = '', confirm: okLabel = 'Valider', type = 'text', min = 1 }) {
  return new Promise((resolve) => {
    const m = $('#prompt-modal');
    $('#pm-title').textContent = title;
    $('#pm-text').textContent = text;
    $('#pm-ok').textContent = okLabel;
    const input = $('#pm-input');
    input.type = type;
    input.value = value;
    input.placeholder = placeholder;
    $('#pm-error').textContent = '';
    m.hidden = false;
    setTimeout(() => { input.focus(); input.select(); }, 50);
    const done = (v) => { m.hidden = true; $('#pm-form').onsubmit = null; $('#pm-cancel').onclick = null; m.onclick = null; resolve(v); };
    $('#pm-form').onsubmit = (e) => {
      e.preventDefault();
      const v = input.value.trim();
      if (v.length < min) { $('#pm-error').textContent = min > 1 ? `${min} caractères minimum.` : 'Champ vide.'; return; }
      done(v);
    };
    $('#pm-cancel').onclick = () => done(null);
    m.onclick = (e) => { if (e.target === m) done(null); };
  });
}

/** Pré-remplit « Tâche effectuée » et affiche l'accueil */
function prefillTask({ task = '', activity = '', amount = 0, note = '', missions = null } = {}) {
  showTab('today');
  if (task) $('#gain-task').value = task;
  if (activity && [...$('#gain-activity').options].some((o) => o.value === activity)) $('#gain-activity').value = activity;
  if (amount) $('#gain-amount').value = fmt(amount);
  if (note) $('#gain-note').value = note;
  if (missions) $('#gain-missions').value = String(missions);
  updateGainHint();
  $('#gain-form').scrollIntoView({ behavior: 'smooth', block: 'center' });
  setTimeout(() => $(amount ? '#gain-start' : '#gain-amount').focus(), 300);
}

// ---------------------------------------------------------------- fenêtre « montant »
/** Demande un montant (aUEC) dans une petite fenêtre ; renvoie le nombre ou null */
function askAmount({ title, text, confirm: okLabel = 'Valider', max = null, slider = null, allowZero = false }) {
  return new Promise((resolve) => {
    const m = $('#amount-modal');
    $('#am-title').textContent = title;
    $('#am-text').textContent = text || '';
    $('#am-ok').textContent = okLabel;
    $('#am-input').value = '';
    $('#am-error').textContent = '';
    // barre de 0 au maximum (l'argent du joueur)
    const top = Number(slider) || 0;
    $('#am-slider').hidden = !top;
    $('#am-noslider').hidden = !!top;
    if (top) {
      const range = $('#am-range');
      const step = top >= 1e7 ? 10000 : top >= 1e6 ? 1000 : top >= 1e5 ? 100 : 1;
      range.max = String(top);
      range.step = String(step);
      range.value = '0';
      $('#am-max').textContent = `${fmt(top)} aUEC`;
      paintRange();
    }
    m.hidden = false;
    setTimeout(() => $('#am-input').focus(), 50);
    const done = (v) => { m.hidden = true; $('#am-form').onsubmit = null; $('#am-cancel').onclick = null; m.onclick = null; resolve(v); };
    $('#am-form').onsubmit = (e) => {
      e.preventDefault();
      const v = parseAmount($('#am-input').value);
      const raw = $('#am-input').value.trim();
      if (allowZero && (raw === '0' || raw === '')) { done(0); return; }
      if (!v || v <= 0) { $('#am-error').textContent = 'Montant invalide (ex : 250k, 1.5M)'; return; }
      if (max && v > max) { $('#am-error').textContent = `C'est plus que ton argent déclaré (${fmt(max)} aUEC).`; return; }
      done(v);
    };
    $('#am-cancel').onclick = () => done(null);
    m.onclick = (e) => { if (e.target === m) done(null); };
  });
}

/** Colore la partie remplie de la barre */
function paintRange() {
  const r = $('#am-range');
  const pct = Number(r.max) ? (Number(r.value) / Number(r.max)) * 100 : 0;
  r.style.setProperty('--fill', `${pct}%`);
}
$('#am-range').addEventListener('input', () => {
  const v = Number($('#am-range').value);
  $('#am-input').value = v ? fmt(v) : '';
  $('#am-error').textContent = '';
  paintRange();
});
$('#am-input').addEventListener('input', () => {
  const v = parseAmount($('#am-input').value);
  const r = $('#am-range');
  if (!$('#am-slider').hidden && Number.isFinite(v)) { r.value = String(Math.min(Number(r.max), Math.max(0, v))); paintRange(); }
});
$('#am-slider').addEventListener('click', (e) => {
  const b = e.target.closest('[data-pct]');
  if (!b) return;
  const r = $('#am-range');
  const v = Number(b.dataset.pct) === 100 ? Number(r.max) : Math.round((Number(r.max) * Number(b.dataset.pct)) / 100 / Number(r.step)) * Number(r.step);
  r.value = String(v);
  $('#am-input').value = fmt(v);
  paintRange();
});

// ---------------------------------------------------------------- fil d'activité
const ACTIVITY_DB_MSG = 'La base doit être mise à jour pour le fil d\'activité (script SQL dans le chat).';
let activityShown = 40;

function timeAgo(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const s = (Date.now() - d.getTime()) / 1000;
  if (s < 60) return 'à l\'instant';
  if (s < 3600) return `il y a ${Math.floor(s / 60)} min`;
  if (s < 86400) return `il y a ${Math.floor(s / 3600)} h`;
  const hm = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  if (s < 172800) return `hier à ${hm}`;
  return `${d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })} à ${hm}`;
}

function activityLine(a) {
  const who = a.actor_id ? window.__who(a.actor_id) : '<strong>Quelqu\'un</strong>';
  const what = a.title ? `<strong class="act-title">${esc(a.title)}</strong>` : '';
  const money = a.amount ? `<strong class="act-money">${fmt(a.amount)} aUEC</strong>` : '';
  const d = a.details || {};
  switch (a.kind) {
    case 'goal_created': {
      const k = { ship: 'vaisseau', mining: 'minage', money: 'montant libre', missions: 'missions', salvage: 'salvage' }[d.goal_kind];
      if (d.personal) return { icon: '👤', text: `${who} a créé l'objectif perso ${what}${a.amount ? ` <span class="muted">(${fmt(a.amount)} aUEC)</span>` : ''}` };
      return { icon: '🎯', text: `${who} a ajouté ${what} comme nouveau projet${k ? ` <span class="muted">(${k}${a.amount && d.goal_kind !== 'missions' ? ` · objectif ${fmt(a.amount)} aUEC` : ''})</span>` : ''}` };
    }
    case 'goal_completed': return { icon: '🎉', text: `Le projet ${what} est atteint ! <span class="muted">(validé par ${who})</span>` };
    case 'treasury_withdraw': return { icon: '↩', text: `${who} a retiré <strong class="act-money">${fmt(a.amount)} aUEC</strong> de la cagnotte (son propre argent)` };
    case 'treasury_deposit': return { icon: '🏦', text: `${who} a déposé <strong class="act-money">${fmt(a.amount)} aUEC</strong> dans la cagnotte de l'orga` };
    case 'allocation_proposed': return { icon: '🗳', text: `${who} propose d'affecter <strong class="act-money">${fmt(a.amount)} aUEC</strong> de la cagnotte au projet ${what} : à vous de voter sur l'accueil` };
    case 'allocation_approved': return { icon: '🏦', text: `Vote unanime : <strong class="act-money">${fmt(a.amount)} aUEC</strong> de la cagnotte vont au projet ${what}` };
    case 'allocation_reverted': return { icon: '↩', text: `${who} a annulé l'affectation de ${fmt(a.amount)} aUEC au projet ${what} : l'argent revient dans la cagnotte` };
    case 'allocation_rejected': return { icon: '❌', text: `L'affectation de ${fmt(a.amount)} aUEC au projet ${what} a été refusée` };
    case 'goal_priority': return { icon: '⭐', text: `${who} a mis le projet ${what} en prioritaire` };
    case 'goal_reopened': return { icon: '↩', text: `${who} a réactivé le projet ${what}` };
    case 'goal_deleted': return { icon: '🗑', text: `${who} a supprimé le projet ${what}` };
    case 'gain': {
      const by = a.by_id && a.by_id !== a.actor_id ? ` <span class="muted">(noté par ${esc(pseudo(a.by_id))})</span>` : '';
      const act = d.activity ? ` <span class="muted">· ${esc(d.activity)}</span>` : '';
      const task = d.task ? `a terminé « ${esc(d.task)} » et ` : 'a ';
      if (d.personal) return { icon: '👤', text: `${who} ${task}gagné ${money} pour lui${act}${by}` };
      return a.title
        ? { icon: '💰', text: `${who} ${task}contribué ${money} au projet ${what}${act}${by}` }
        : { icon: '💰', text: `${who} ${task}rapporté ${money}${d.task ? '' : ' à la cagnotte'}${act}${by}` };
    }
    case 'fleet_added': return { icon: '🚀', text: `${who} a ajouté ${what} à sa flotte` };
    case 'gain_deleted': return { icon: '🗑', text: `${who} a supprimé la contribution de ${money} de <strong>${esc(pseudo(a.by_id))}</strong>${a.title ? ` (${what})` : ''}` };
    case 'contribution_deleted': return { icon: '🗑', text: `${who} a supprimé ${d.kind === 'own' ? 'l\'argent perso' : 'le don'} de ${money} de <strong>${esc(pseudo(a.by_id))}</strong> pour ${what}` };
    case 'group_contribution': return { icon: '💰', text: `${who} a mis ${money} de son compte dans le projet ${what}` };
    case 'own_contribution': return { icon: '💰', text: `${who} a mis ${money} de côté pour son objectif perso ${what}` };
    case 'donation_sent': return { icon: '🎁', text: `${who} a fait un don de ${money} à ${esc(pseudo(a.by_id))} pour ${what} <span class="muted">(en attente)</span>` };
    case 'donation_confirmed': return { icon: '🤝', text: `${who} a bien reçu le don de ${money} de <strong>${esc(pseudo(a.by_id))}</strong> pour ${what}` };
    case 'donation_rejected': return { icon: '✕', text: `${who} a refusé le don de ${money} de <strong>${esc(pseudo(a.by_id))}</strong> pour ${what}` };
    case 'fleet_removed': return { icon: '🛠', text: `${who} a retiré ${what} de sa flotte` };
    default: return { icon: '•', text: `${who} : ${esc(a.kind)} ${what}` };
  }
}

function renderActivity() {
  const box = $('#activity-feed');
  if (!box) return;
  if (state.activityMissing) { box.innerHTML = `<li class="empty">${ACTIVITY_DB_MSG}</li>`; $('#activity-more').hidden = true; return; }
  const filter = $('#history-player').value;
  const rows = (state.activity || []).filter((a) => filter === 'all' || a.actor_id === filter || a.by_id === filter);
  box.innerHTML = rows.length ? rows.slice(0, activityShown).map((a) => {
    const l = activityLine(a);
    return `<li class="act act-${esc(a.kind)}"><span class="act-icon">${l.icon}</span><span class="act-text">${l.text}</span><time title="${esc(new Date(a.created_at).toLocaleString('fr-FR'))}">${timeAgo(a.created_at)}</time></li>`;
  }).join('') : `<li class="empty">Rien pour l'instant : les ajouts de projets, contributions et vaisseaux apparaîtront ici.</li>`;
  $('#activity-more').hidden = rows.length <= activityShown;
}

$('#history-more-btn').addEventListener('click', () => { historyShown += 100; renderHistory(); });
$('#activity-more').addEventListener('click', () => { activityShown += 40; renderActivity(); });
// rafraîchit les « il y a … » chaque minute
setInterval(() => { if (state.user && !$('#tab-history').hidden) renderActivity(); }, 60000);

// ---------------------------------------------------------------- membres
function renderMembers() {
  const box = $('#members-groups');
  if (!box) return;
  $('#levels-ladder').innerHTML = LEVELS.map((l) => `<li><b>${l.n}</b> ${l.name}<span>${l.min ? `dès ${fmtShort(l.min)}` : 'départ'}</span></li>`).join('');
  const groups = [...SPECIALTIES.map((sp) => ({ sp, list: state.profiles.filter((p) => p.specialty === sp.id) })),
    { sp: null, list: state.profiles.filter((p) => !specById(p.specialty)) }].filter((g) => g.list.length);
  box.innerHTML = groups.map(({ sp, list }) => `
    <section class="member-group" style="--gc:${sp ? sp.color : 'var(--muted)'}">
      <h3>${sp ? `${sp.icon} ${esc(sp.label)}` : 'Sans spécialité'} <small class="muted">(${list.length})</small></h3>
      <div class="member-grid">${list
        .map((p) => ({ p, g: gradeOf(p.id, p.specialty) }))
        .sort((a, b) => (b.g?.amount || 0) - (a.g?.amount || 0) || a.p.pseudo.localeCompare(b.p.pseudo, 'fr'))
        .map(({ p, g }) => {
          const secs = (p.secondary || []).filter((x) => x !== p.specialty).map((x) => gradeOf(p.id, x)).filter(Boolean);
          const total = state.gains.filter((x) => x.player_id === p.id).reduce((t, x) => t + Number(x.amount), 0);
          const ships = (state.fleet || []).filter((r) => r.owner_id === p.id).length;
          return `
          <article class="member-card ${p.id === state.user.id ? 'me' : ''}" data-profile="${p.id}" role="button" tabindex="0" title="Voir le profil">
            <div class="member-head">
              <strong class="member-name">${esc(p.pseudo)}</strong>
              ${g ? `<span class="member-level" style="--gc:${g.spec.color}">Niv. ${g.n}</span>` : ''}
            </div>
            ${g ? `
              <div class="member-rank">${g.spec.icon} ${esc(g.spec.label)} · <b>${g.name}</b></div>
              <div class="grade-bar" style="--gc:${g.spec.color}"><span style="width:${g.pct}%"></span></div>
              <div class="muted small">${fmt(g.amount)} aUEC${g.next ? ` / ${fmtShort(g.next.min)} pour ${g.next.name}` : ' · niveau max 🏆'}</div>`
              : `<div class="muted small">${p.id === state.user.id ? 'Choisis ta spécialité dans ton profil.' : 'Pas encore de spécialité.'}</div>`}
            ${secs.length ? `<div class="member-secs">${secs.map((x) => `<span class="grade-badge" style="--gc:${x.spec.color}" title="${esc(x.spec.label)} · ${x.name}">${x.spec.icon} ${esc(x.spec.label)} ${x.n}</span>`).join('')}</div>` : ''}
            <div class="member-stats"><span>💰 ${fmtShort(total)}</span><span>🚀 ${ships}</span></div>
          </article>`;
        }).join('')}</div>
    </section>`).join('');
}

// ---------------------------------------------------------------- flotte
const FLEET_DB_MSG = 'La base doit être mise à jour pour la flotte (script SQL dans le chat).';
const fleetUI = { q: '', owner: '', role: '', sort: 'count' };

// ---- locations : début, fin, temps restant
const rentalOver = (r) => !!r.rental_end && new Date(r.rental_end) <= new Date();
const activeFleet = () => (state.fleet || []).filter((r) => !rentalOver(r));
function timeLeft(iso) {
  const ms = new Date(iso) - new Date();
  if (ms <= 0) return 'terminée';
  const m = Math.floor(ms / 60000);
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  return d ? `${d} j ${h} h` : h ? `${h} h ${String(m % 60).padStart(2, '0')}` : `${m % 60} min`;
}
const dt = (iso) => new Date(iso).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
function rentalLine(r) {
  if (!r.rental_end) return '';
  if (rentalOver(r)) return `<div class="rental over">🔑 Location terminée le ${dt(r.rental_end)}</div>`;
  const total = new Date(r.rental_end) - new Date(r.rental_start || r.created_at);
  const done = Math.min(100, Math.max(0, ((new Date() - new Date(r.rental_start || r.created_at)) / total) * 100));
  return `<div class="rental">🔑 Loué du ${dt(r.rental_start || r.created_at)} au ${dt(r.rental_end)} · <b>reste ${timeLeft(r.rental_end)}</b>
    <div class="rental-bar"><span style="width:${done}%"></span></div></div>`;
}

// ---- rentabilité : gains des tâches faites avec le vaisseau ÷ prix payé
const fleetEarned = (id) => state.gains.filter((g) => g.fleet_id === id).reduce((t, g) => t + Number(g.amount), 0);
function roiOf(r) {
  const earned = fleetEarned(r.id);
  const price = Number(r.price) || 0;
  return { earned, price, pct: price ? (earned / price) * 100 : null, tasks: state.gains.filter((g) => g.fleet_id === r.id).length };
}
const fmtPct = (p) => `${(p >= 100 ? Math.floor(p) : Math.round(p * 10) / 10).toLocaleString('fr-FR')} %`;
/** Barre + texte de rentabilité d'un vaisseau */
function roiBlock(r, { mine = false } = {}) {
  const x = roiOf(r);
  if (!x.price) {
    return `<div class="roi muted small">${x.earned ? `${fmt(x.earned)} aUEC gagnés · ` : ''}${mine ? '<button type="button" class="link small roi-set" data-fleet-price="' + r.id + '">💰 Indiquer le prix payé</button> pour voir la rentabilité' : 'prix payé non indiqué'}</div>`;
  }
  const ok = x.pct >= 100;
  return `<div class="roi ${ok ? 'paid' : ''}">
      <div class="roi-head"><span>${ok ? '✅ Rentabilisé' : '📈 Rentabilité'} <b>${fmtPct(x.pct)}</b></span>
        <span class="muted small">${fmt(x.earned)} / ${fmt(x.price)} aUEC${mine ? ` <button type="button" class="link small roi-set" data-fleet-price="${r.id}" title="Modifier le prix payé">✎</button>` : ''}</span></div>
      <div class="roi-bar"><span style="width:${Math.min(100, x.pct)}%"></span></div>
      ${ok ? `<div class="good small">Bénéfice net : +${fmt(x.earned - x.price)} aUEC</div>` : `<div class="muted small">Encore ${fmt(x.price - x.earned)} aUEC pour le rentabiliser</div>`}
    </div>`;
}
function renderGainShips() {
  const sel = $('#gain-ship');
  const mine = activeFleet().filter((r) => r.owner_id === state.user?.id).sort((a, b) => a.ship_name.localeCompare(b.ship_name, 'fr') || a.id - b.id);
  const rented = notifyMod.myActiveRentals();
  $('#gain-ship-wrap').hidden = !mine.length && !rented.length;
  if (!mine.length && !rented.length) { sel.innerHTML = ''; return; }
  const cur = sel.value || (() => { try { return localStorage.getItem('gain-ship') || ''; } catch { return ''; } })();
  const total = {}; const seen = {};
  mine.forEach((r) => { total[r.ship_name] = (total[r.ship_name] || 0) + 1; });
  sel.innerHTML = '<option value="">— Aucun (à pied, vaisseau d\'un autre…) —</option>' + mine.map((r) => {
    const x = roiOf(r);
    seen[r.ship_name] = (seen[r.ship_name] || 0) + 1;
    const nb = total[r.ship_name] > 1 ? ` n°${seen[r.ship_name]}` : '';
    return `<option value="${r.id}">${esc(r.ship_name)}${nb}${r.rental_end ? ' (loué)' : ''}${x.pct != null ? ` · ${fmtPct(x.pct)} rentabilisé` : ''}</option>`;
  }).join('') + rented.map((r) => `<option value="r${r.id}">🔑 ${esc(r.ship_name)} de ${esc(pseudo(r.owner_id))}${r.mode === 'share' ? ` (${r.share_pct} % pour lui)` : ''}</option>`).join('');
  sel.value = mine.some((r) => String(r.id) === cur) || rented.some((r) => `r${r.id}` === cur) ? cur : '';
}
/** Rentabilité sur la page Flotte : seulement quand on affiche « Ma flotte » */
function renderFleetRoi() {
  const card = $('#fleet-roi-card');
  if (fleetUI.owner !== state.user?.id) { card.hidden = true; return; }
  const rows = (state.fleet || []).filter((r) => r.owner_id === state.user.id);
  card.hidden = !rows.length;
  if (!rows.length) return;
  rows.sort((a, b) => (roiOf(b).pct ?? -1) - (roiOf(a).pct ?? -1));
  $('#fleet-roi').innerHTML = rows.map((r) => `
    <div class="roi-item">
      <div class="mf-thumb">${shipImgTag(safeUrl(r.image_url), r.ship_name)}</div>
      <div class="roi-main"><div><strong>${esc(r.ship_name)}</strong> <span class="muted small">· ${roiOf(r).tasks} tâche(s)</span></div>${roiBlock(r, { mine: true })}</div>
    </div>`).join('');
}
const shipImgTag = (url, name, cls = '') => url
  ? `<img class="${cls}" src="${esc(url)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-img-name="${esc(name)}">`
  : `<span class="rocket">🚀</span>`;

/** Regroupe la flotte par modèle de vaisseau */
function fleetModels(rows) {
  const map = new Map();
  for (const r of rows) {
    const key = r.ship_id ? `id:${r.ship_id}` : `n:${r.ship_name.toLowerCase()}`;
    if (!map.has(key)) map.set(key, { key, name: r.ship_name, maker: r.maker || '', image: r.image_url, roles: r.roles || [], scu: Number(r.scu) || 0, owners: new Map(), count: 0, rentals: [] });
    const m = map.get(key);
    m.count++;
    if (r.rental_end) m.rentals.push(r);
    if (!m.image && r.image_url) m.image = r.image_url;
    m.owners.set(r.owner_id, (m.owners.get(r.owner_id) || 0) + 1);
  }
  return [...map.values()];
}

/** Locations entre membres sur une carte de la flotte : en cours, ou bouton pour demander */
function fleetRentLines(m) {
  const rows = activeFleet().filter((r) => (r.ship_id ? `id:${r.ship_id}` : `n:${r.ship_name.toLowerCase()}`) === m.key && !r.rental_end);
  const out = [];
  const asked = new Set();
  for (const r of rows) {
    const act = notifyMod.activeRentalOf(r.id);
    if (act) { out.push(`<div class="rental-chip">🔑 ${esc(pseudo(r.owner_id))} le loue à ${esc(pseudo(act.renter_id))} · reste <b>${timeLeft(act.ends_at)}</b></div>`); continue; }
    if (r.owner_id === state.user.id || asked.has(r.owner_id)) continue;
    asked.add(r.owner_id);
    const both = notifyMod.inGame(me()) && notifyMod.inGame(state.profiles.find((p) => p.id === r.owner_id));
    out.push(`<button type="button" class="btn btn-sm btn-ghost rent-ask ${both ? '' : 'off'}" data-rent-ask="${r.id}" title="${both ? 'Demander à louer ce vaisseau' : 'Possible seulement quand vous êtes tous les deux en jeu (bouton 🎮)'}">🔑 Louer à ${esc(pseudo(r.owner_id))}</button>`);
  }
  return out.length ? `<div class="fleet-rent">${out.join('')}</div>` : '';
}

function renderFleet() {
  const all = activeFleet();
  const grid = $('#fleet-grid');
  if (!grid) return;
  if (state.fleetMissing) {
    $('#fleet-stats').innerHTML = '';
    grid.innerHTML = `<p class="empty">${FLEET_DB_MSG}</p>`;
    return;
  }
  // stats
  const models = fleetModels(all);
  const owners = new Set(all.map((r) => r.owner_id));
  const scu = all.reduce((t, r) => t + (Number(r.scu) || 0), 0);
  $('#fleet-stats').innerHTML = `
    <div class="stat"><span class="stat-label">Vaisseaux</span><span class="stat-value">${all.length}</span></div>
    <div class="stat"><span class="stat-label">Modèles différents</span><span class="stat-value">${models.length}</span></div>
    <div class="stat"><span class="stat-label">Capacité cargo totale</span><span class="stat-value">${fmt(scu)}</span><span class="stat-unit">SCU</span></div>
    <div class="stat"><span class="stat-label">Membres équipés</span><span class="stat-value">${owners.size}</span><span class="stat-unit">sur ${state.profiles.length}</span></div>`;

  // rôles (pastilles cliquables)
  const roleCount = new Map();
  all.forEach((r) => (r.roles || []).forEach((x) => roleCount.set(x, (roleCount.get(x) || 0) + 1)));
  $('#fleet-roles').innerHTML = [...roleCount.entries()].sort((a, b) => b[1] - a[1])
    .map(([r, n]) => `<button type="button" class="role-chip ${fleetUI.role === r ? 'active' : ''}" data-role="${esc(r)}">${esc(r)} <b>${n}</b></button>`).join('');

  // filtre propriétaires
  const ownerSel = $('#fleet-owner');
  const meId = state.user?.id;
  ownerSel.innerHTML = `<option value="">Tous les membres</option>` +
    (owners.has(meId) ? `<option value="${meId}">🚀 Ma flotte</option>` : '') +
    state.profiles.filter((p) => owners.has(p.id) && p.id !== meId).map((p) => `<option value="${p.id}">${esc(p.pseudo)}</option>`).join('');
  ownerSel.value = owners.has(fleetUI.owner) ? fleetUI.owner : '';

  // liste filtrée
  const q = fleetUI.q.toLowerCase();
  const rows = all.filter((r) => (!fleetUI.owner || r.owner_id === fleetUI.owner)
    && (!fleetUI.role || (r.roles || []).includes(fleetUI.role))
    && (!q || `${r.ship_name} ${r.maker}`.toLowerCase().includes(q)));
  let list = fleetModels(rows);
  if (fleetUI.sort === 'name') list.sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  else if (fleetUI.sort === 'scu') list.sort((a, b) => b.scu - a.scu);
  else list.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'fr'));

  grid.innerHTML = list.length ? list.map((m) => `
    <article class="fleet-card">
      <div class="fleet-img">${shipImgTag(safeUrl(m.image), m.name)}${m.count > 1 ? `<span class="fleet-count">×${m.count}</span>` : ''}</div>
      <div class="fleet-body">
        <div class="ship-card-maker">${esc(m.maker)}</div>
        <div class="ship-card-name">${esc(m.name)}</div>
        <div class="ship-card-roles">${m.roles.slice(0, 3).map((r) => `<span class="chip">${esc(r)}</span>`).join('')}</div>
        ${m.scu ? `<div class="muted small">📦 ${fmt(m.scu)} SCU</div>` : ''}
        ${m.rentals.map((r) => `<div class="rental-chip">🔑 ${m.rentals.length < m.count || m.count > 1 ? `${esc(pseudo(r.owner_id))} : ` : ''}loué, reste <b>${timeLeft(r.rental_end)}</b> <span class="muted">(jusqu'au ${dt(r.rental_end)})</span></div>`).join('')}
        <div class="fleet-owners">${[...m.owners.entries()].map(([id, n]) => `<span class="owner-chip ${id === state.user.id ? 'me' : ''}" data-profile="${id}">${notifyMod.inGame(state.profiles.find((p) => p.id === id)) ? '<span class="ig-dot on" title="En jeu"></span>' : ''}${who(id, false)}${n > 1 ? ` ×${n}` : ''}</span>`).join('')}</div>
        ${fleetRentLines(m)}
      </div>
    </article>`).join('')
    : `<p class="empty">${all.length ? 'Aucun vaisseau ne correspond à ces filtres.' : 'La flotte est vide. Ajoute tes vaisseaux depuis ton profil (clic sur ton pseudo).'}</p>`;
}

$('#fleet-search').addEventListener('input', (e) => { fleetUI.q = e.target.value.trim(); renderFleet(); });
$('#fleet-owner').addEventListener('change', (e) => { fleetUI.owner = e.target.value; renderFleet(); renderFleetRoi(); });
$('#fleet-sort').addEventListener('change', (e) => { fleetUI.sort = e.target.value; renderFleet(); });
$('#fleet-roles').addEventListener('click', (e) => {
  const b = e.target.closest('[data-role]');
  if (!b) return;
  fleetUI.role = fleetUI.role === b.dataset.role ? '' : b.dataset.role;
  renderFleet();
});
$('#fleet-add-btn').addEventListener('click', () => { openProfile(); setTimeout(() => $('#mf-search').focus(), 80); });

// ---- Ma flotte (profil)
function renderMyFleet() {
  const box = $('#mf-list');
  if (state.fleetMissing) { box.innerHTML = `<li class="muted">${FLEET_DB_MSG}</li>`; return; }
  const mine = (state.fleet || []).filter((r) => r.owner_id === state.user.id)
    .sort((a, b) => a.ship_name.localeCompare(b.ship_name, 'fr'));
  $('#mf-count').textContent = mine.length ? `${mine.length} vaisseau${mine.length > 1 ? 'x' : ''}` : '';
  box.innerHTML = mine.length ? mine.map((r) => `
    <li>
      <div class="mf-thumb">${shipImgTag(safeUrl(r.image_url), r.ship_name)}</div>
      <div class="mf-name"><strong>${esc(r.ship_name)}</strong><small class="muted">${esc(r.maker || '')}</small>${rentalLine(r)}${rentalOver(r) ? '' : roiBlock(r, { mine: true })}</div>
      <button type="button" class="icon-btn" title="Retirer de ma flotte" data-fleet-del="${r.id}">✕</button>
    </li>`).join('') : `<li class="muted">Tu n'as encore ajouté aucun vaisseau.</li>`;
}

let mfTimer;
$('#mf-search').addEventListener('input', () => {
  clearTimeout(mfTimer);
  mfTimer = setTimeout(renderFleetSearch, 200);
});
$('#mf-search').addEventListener('focus', () => { if ($('#mf-search').value.trim().length >= 2) renderFleetSearch(); });

async function renderFleetSearch() {
  const q = $('#mf-search').value.trim();
  const box = $('#mf-results');
  if (q.length < 2) { box.hidden = true; return; }
  box.hidden = false;
  if (!goalForm.ships) {
    box.innerHTML = `<div class="msg">Chargement des vaisseaux…</div>`;
    try { goalForm.ships = await loadShips(); } catch (e) { box.innerHTML = `<div class="msg">Liste des vaisseaux indisponible (${esc(e.message)}).</div>`; return; }
  }
  const list = filterShips(goalForm.ships, { q, sort: 'name' }).slice(0, 10);
  box.innerHTML = list.length ? list.map((s) => `
    <button type="button" class="mf-result" data-add-ship="${s.id}">
      <div class="mf-thumb">${shipImgTag(shipImage(s), s.name)}</div>
      <div class="mf-name"><strong>${esc(s.name)}</strong><small class="muted">${esc(s.maker)}${s.roles[0] && s.roles[0] !== 'Autre' ? ' · ' + esc(s.roles.slice(0, 2).join(', ')) : ''}</small></div>
      <span class="mf-add">＋ Ajouter</span>
    </button>`).join('') : `<div class="msg">Aucun vaisseau trouvé.</div>`;
}

const myFleetCount = (shipId) => (state.fleet || []).filter((r) => r.owner_id === state.user?.id && r.ship_id === shipId).length;

/** Ajoute un vaisseau du catalogue à la flotte de l'utilisateur */
async function addShipToFleet(s, btn) {
  if (btn?.disabled) return;
  if (state.fleetMissing) return toast(FLEET_DB_MSG, true);
  const label = btn ? btn.innerHTML : '';
  if (btn) { btn.disabled = true; btn.textContent = '…'; }
  // image : photo UEX si elle se charge, sinon wiki
  let image = shipImage(s);
  if (image && !(await imageLoads(image, 4000))) image = '';
  if (!image) { const r = await lookupShip(s.name); image = safeUrl(r?.image); }
  const row = {
    owner_id: state.user.id,
    ship_id: s.id,
    ship_name: s.full || s.name,
    maker: s.maker || null,
    image_url: image || null,
    roles: s.roles.filter((r) => r !== 'Autre'),
    scu: s.scu || 0,
    ...(s.price ? { price: s.price } : {}),
  };
  let { error } = await sb.from('fleet').insert(row);
  if (error && /price/i.test(error.message)) { delete row.price; ({ error } = await sb.from('fleet').insert(row)); }
  if (btn) { btn.disabled = false; btn.innerHTML = label; }
  if (error) return toast(/fleet|relation|schema cache/i.test(error.message) ? FLEET_DB_MSG : error.message, true);
  toast(`${s.name} ajouté à ta flotte 🚀`);
  await loadAll();
  return true;
}

$('#mf-results').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-add-ship]');
  if (!b || b.disabled) return;
  const s = goalForm.ships.find((x) => x.id === Number(b.dataset.addShip));
  if (!s) return;
  const ok = await addShipToFleet(s, b.querySelector('.mf-add'));
  if (ok) { $('#mf-results').hidden = true; $('#mf-search').value = ''; }
});

$('#mf-list').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-fleet-del]');
  if (!b) return;
  const row = state.fleet.find((r) => r.id === Number(b.dataset.fleetDel));
  if (!confirm(`Retirer ${row?.ship_name || 'ce vaisseau'} de ta flotte ?`)) return;
  const { error } = await sb.from('fleet').delete().eq('id', row.id);
  if (error) return toast(error.message, true);
  toast('Vaisseau retiré');
  await loadAll();
});

// prix payé d'un vaisseau (rentabilité)
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-fleet-price]');
  if (!b) return;
  const row = (state.fleet || []).find((r) => r.id === Number(b.dataset.fleetPrice));
  if (!row || row.owner_id !== state.user.id) return;
  const v = await askAmount({ title: `Prix payé pour ${row.ship_name}`, text: 'Ce que le vaisseau t\'a coûté en jeu (0 pour un vaisseau offert ou du pledge).', confirm: 'Enregistrer', allowZero: true });
  if (v == null) return;
  const { error } = await sb.from('fleet').update({ price: v || null }).eq('id', row.id);
  if (error) return toast(/price/i.test(error.message) ? 'Lance le script SQL « base complète » pour suivre la rentabilité des vaisseaux.' : error.message, true);
  row.price = v || null;
  renderAll();
  toast(v ? `Prix de ${row.ship_name} : ${fmt(v)} aUEC` : 'Prix retiré');
});

document.addEventListener('click', (e) => {
  if (!e.target.closest('.mf-search-wrap')) $('#mf-results').hidden = true;
});

// ---------------------------------------------------------------- modules (admin, sessions, stats, commerce, synchro)
const ctx = {
  sb, state, $, $$, esc, fmt, fmtShort, toast, pseudo, who, gradeBadge, specById, SPECIALTIES, LEVELS, levelFor,
  loadAll, parseAmount, localDate, me, isOfficer, isAdmin, ROLE_LABEL, timeAgo, prettyDate, toEmail, askText, askAmount,
  showTab, groupGains, sum, minutesBetween, hhmm, fmtDuration, prefillTask, currentSeason, safeUrl, LOGIN_DOMAIN,
  fetchAll, renderAll, goalProgress, keepInGame: () => notifyMod.keepInGame(), openProfile: (id) => profilesMod.open(id),
};
setCalcHooks({ prefillTask });
[adminMod, sessionsMod, statsMod, tradeMod, logsyncMod, payoutMod, treasuryMod, notifyMod, profilesMod, patchMod].forEach((mod) => { try { mod.init(ctx); } catch (e) { console.error(e); } });

// ---------------------------------------------------------------- démarrage
document.title = `${GROUP_NAME} — Tracker`;
$$('.group-name').forEach((el) => (el.textContent = GROUP_NAME));

const configured = !SUPABASE_URL.includes('VOTRE-PROJET') && !SUPABASE_ANON_KEY.includes('VOTRE_CLE');
if (!configured) {
  showLogin();
  $('#login-error').textContent = 'Site pas encore configuré : renseigne SUPABASE_URL et SUPABASE_ANON_KEY dans config.js.';
  $('#login-error').hidden = false;
  $('#login-btn').disabled = true;
}

if (configured) sb.auth.onAuthStateChange((_event, session) => {
  // setTimeout : évite d'appeler Supabase à l'intérieur du callback d'auth
  setTimeout(() => {
    if (session?.user) {
      if (state.user?.id !== session.user.id) enter(session.user);
    } else {
      leave();
    }
  }, 0);
});
