// =====================================================================
//  Page Statistiques : graphiques SVG (barres), indicateurs, saisons passées
//  Couleur des barres validée sur la surface sombre (#2aa9e6, L dans la bande, contraste ≥ 3:1)
// =====================================================================
let c;
const BAR = '#2aa9e6';
const BAR_HOVER = '#5cc3f0';
const INK = '#dbe7f3';
const INK2 = '#8a9db3';
const GRID = 'rgba(110, 200, 255, 0.10)';
const BASE = 'rgba(110, 200, 255, 0.28)';
const DAYS = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];
const tables = {}; // vue tableau de chaque graphique

export function init(ctx) {
  c = ctx;
  const { $ } = c;
  ['#st-period', '#st-player', '#st-personal'].forEach((s) => $(s).addEventListener('change', render));
  let t;
  window.addEventListener('resize', () => { clearTimeout(t); t = setTimeout(() => { if (!$('#tab-stats').hidden) render(); }, 200); });
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-table-toggle]');
    if (b) toggleTable(b.dataset.tableToggle);
  });
}

// ---------------------------------------------------------------- données filtrées
function filtered() {
  const { $, state, localDate } = c;
  const period = $('#st-period').value;
  const player = $('#st-player').value;
  const withPersonal = $('#st-personal').checked;
  let start = '0000-00-00';
  if (period === 'season') { const s = c.currentSeason(); if (s) start = localDate(new Date(s.started_at)); }
  if (period === '30' || period === '90') { const d = new Date(); d.setDate(d.getDate() - Number(period) + 1); start = localDate(d); }
  return state.gains.filter((g) => g.earned_on >= start && (player === 'all' || g.player_id === player) && (withPersonal || !g.personal));
}
const hoursOf = (g) => (c.minutesBetween(c.hhmm(g.started_at), c.hhmm(g.ended_at)) || 0) / 60;
const mondayIso = (iso) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return c.localDate(d); };

// ---------------------------------------------------------------- rendu
export function render() {
  if (!c?.state.user) return;
  const { $, state, esc, fmt, fmtShort } = c;
  const sel = $('#st-player');
  const cur = sel.value || 'all';
  sel.innerHTML = '<option value="all">Tout le groupe</option>' + state.profiles.map((p) => `<option value="${p.id}">${esc(p.pseudo)}</option>`).join('');
  sel.value = state.profiles.some((p) => p.id === cur) ? cur : 'all';

  const rows = filtered();
  const total = c.sum(rows);
  const timed = rows.filter((g) => g.started_at && g.ended_at);
  const hours = timed.reduce((t, g) => t + hoursOf(g), 0);
  const rate = hours ? c.sum(timed) / hours : 0;

  // rendement par activité
  const byAct = new Map();
  for (const g of rows) {
    const k = g.activity || 'Autre';
    const o = byAct.get(k) || { total: 0, tasks: 0, timedTotal: 0, hours: 0 };
    o.total += Number(g.amount); o.tasks++;
    if (g.started_at && g.ended_at) { o.timedTotal += Number(g.amount); o.hours += hoursOf(g); }
    byAct.set(k, o);
  }
  const rates = [...byAct.entries()].filter(([, o]) => o.hours >= 0.25)
    .map(([k, o]) => ({ label: labelAct(k), value: o.timedTotal / o.hours, tip: `${fmt(o.timedTotal / o.hours)} aUEC/h · ${fmtH(o.hours)} sur ${o.tasks} tâche(s)` }))
    .sort((a, b) => b.value - a.value);
  const best = rates[0];

  // joueurs
  const byPlayer = new Map();
  rows.forEach((g) => byPlayer.set(g.player_id, (byPlayer.get(g.player_id) || 0) + Number(g.amount)));
  const players = [...byPlayer.entries()].map(([id, v]) => ({ label: c.pseudo(id), value: v, tip: `${fmt(v)} aUEC` })).sort((a, b) => b.value - a.value);

  $('#st-kpis').innerHTML = [
    ['Argent gagné', fmt(total), 'aUEC'],
    ['Tâches', fmt(rows.length), ''],
    ['Heures notées', hours ? fmtH(hours) : '—', ''],
    ['Rendement moyen', rate ? fmtShort(rate) : '—', rate ? 'aUEC / heure' : 'ajoute des horaires aux tâches'],
    ['Activité la plus rentable', best ? esc(best.label) : '—', best ? `${fmtShort(best.value)} aUEC/h` : ''],
    ['Meilleur contributeur', players[0] ? esc(players[0].label) : '—', players[0] ? `${fmtShort(players[0].value)} aUEC` : ''],
  ].map(([l, v, u]) => `<div class="stat"><span class="stat-label">${l}</span><span class="stat-value ${String(v).length > 9 ? 'small' : ''}">${v}</span><span class="stat-unit">${u}</span></div>`).join('');

  // semaines (jusqu'à 16)
  const weeks = new Map();
  const weekHours = new Map();
  rows.forEach((g) => {
    const w = mondayIso(g.earned_on);
    weeks.set(w, (weeks.get(w) || 0) + Number(g.amount));
    if (g.started_at && g.ended_at) weekHours.set(w, (weekHours.get(w) || 0) + hoursOf(g));
  });
  const lastMonday = mondayIso(c.localDate());
  const keys = [];
  { const d = new Date(lastMonday + 'T12:00:00'); for (let i = 0; i < 16; i++) { keys.unshift(c.localDate(d)); d.setDate(d.getDate() - 7); } }
  const firstData = [...weeks.keys()].sort()[0];
  const shownWeeks = firstData ? keys.filter((k) => k >= mondayIso(firstData)) : keys.slice(-8);
  const wk = (shownWeeks.length >= 2 ? shownWeeks : keys.slice(-4));
  const wLabel = (k) => new Date(k + 'T12:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
  column('#st-weekly', wk.map((k) => ({ label: wLabel(k), value: weeks.get(k) || 0, tip: `Semaine du ${wLabel(k)} : ${fmt(weeks.get(k) || 0)} aUEC` })), { unit: 'aUEC', table: 'weekly' });
  column('#st-hours', wk.map((k) => ({ label: wLabel(k), value: Math.round((weekHours.get(k) || 0) * 10) / 10, tip: `Semaine du ${wLabel(k)} : ${fmtH(weekHours.get(k) || 0)}` })), { unit: 'h', table: 'hours', fmtVal: (v) => fmtH(v) });

  bars('#st-rate', rates, { empty: 'Ajoute l\'heure de début et de fin à tes tâches pour voir le rendement.', table: 'rate', fmtVal: (v) => fmtShort(v) });
  bars('#st-activity', [...byAct.entries()].map(([k, o]) => ({ label: labelAct(k), value: o.total, tip: `${fmt(o.total)} aUEC · ${o.tasks} tâche(s)` })).sort((a, b) => b.value - a.value), { table: 'activity', fmtVal: (v) => fmtShort(v) });
  bars('#st-players', players.slice(0, 12), { table: 'players', fmtVal: (v) => fmtShort(v) });

  const byDay = [0, 0, 0, 0, 0, 0, 0];
  rows.forEach((g) => { byDay[(new Date(g.earned_on + 'T12:00:00').getDay() + 6) % 7] += Number(g.amount); });
  column('#st-days', DAYS.map((d, i) => ({ label: d, value: byDay[i], tip: `${d} : ${fmt(byDay[i])} aUEC` })), { unit: 'aUEC', table: 'days' });

  renderSeasons();
}

const fmtH = (h) => { const m = Math.round(h * 60); return m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ' ' + String(m % 60).padStart(2, '0') : ''}` : `${m} min`; };
const labelAct = (k) => c.specById(k)?.label || k;

// ---------------------------------------------------------------- graphiques SVG
// échelle « ronde » : pas de 1, 2, 2,5 ou 5 × 10^n, 4 graduations au plus
function niceScale(maxVal, ticks = 4) {
  if (!(maxVal > 0)) return { max: 1, step: 0.25 };
  const raw = maxVal / ticks;
  const p = 10 ** Math.floor(Math.log10(raw));
  const n = raw / p;
  const step = (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
  return { max: step * Math.ceil(maxVal / step - 1e-9), step };
}
const tick = (v) => (v >= 1e4 ? c.fmtShort(v) : Number.isInteger(v) ? c.fmt(v) : v.toLocaleString('fr-FR', { maximumFractionDigits: 2 }));
const svgEl = (w, h) => `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" role="group" class="viz">`;
// barre arrondie (4px) côté donnée, carrée côté base
function colPath(x, y, w, h) {
  const r = Math.min(4, h, w / 2);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}
function barPath(x, y, w, h) {
  const r = Math.min(4, w, h / 2);
  return `M${x},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h - r}Q${x + w},${y + h} ${x + w - r},${y + h}H${x}Z`;
}

function column(sel, data, { unit = '', table, fmtVal } = {}) {
  const el = c.$(sel);
  tables[table] = { data, unit, fmtVal };
  if (!data.some((d) => d.value > 0)) { el.innerHTML = '<p class="empty">Pas encore de données sur cette période.</p>'; return; }
  const W = Math.max(280, el.clientWidth || 480);
  const H = 220;
  const m = { t: 18, r: 8, b: 26, l: 44 };
  const iw = W - m.l - m.r;
  const ih = H - m.t - m.b;
  const { max, step } = niceScale(Math.max(...data.map((d) => d.value)));
  const band = iw / data.length;
  const bw = Math.max(2, Math.min(24, band - 4));
  const y = (v) => m.t + ih - (v / max) * ih;
  let s = svgEl(W, H);
  for (let i = 0, v = 0; v <= max + step / 2; i++, v = step * i) {
    const yy = Math.round(y(v)) + 0.5;
    s += `<line x1="${m.l}" x2="${W - m.r}" y1="${yy}" y2="${yy}" stroke="${i ? GRID : BASE}" stroke-width="1"/>`;
    s += `<text x="${m.l - 6}" y="${yy + 4}" text-anchor="end" fill="${INK2}" font-size="11">${tick(v)}</text>`;
  }
  const every = Math.ceil(data.length / Math.max(1, Math.floor(iw / 46)));
  const maxIdx = data.reduce((bi, d, i) => (d.value > data[bi].value ? i : bi), 0);
  data.forEach((d, i) => {
    const x = m.l + band * i + (band - bw) / 2;
    const h = Math.max(0, (d.value / max) * ih);
    if (h > 0) s += `<path d="${colPath(x, y(d.value), bw, h)}" fill="${BAR}" class="mark"/>`;
    s += `<rect x="${m.l + band * i}" y="${m.t}" width="${band}" height="${ih}" fill="transparent" class="hit" tabindex="0" data-tip="${c.esc(d.tip)}" aria-label="${c.esc(d.tip)}"/>`;
    if (i % every === 0 || i === data.length - 1) s += `<text x="${x + bw / 2}" y="${H - 8}" text-anchor="middle" fill="${INK2}" font-size="11">${c.esc(d.label)}</text>`;
    if (i === maxIdx && d.value > 0) s += `<text x="${x + bw / 2}" y="${y(d.value) - 5}" text-anchor="middle" fill="${INK}" font-size="11" font-weight="600">${fmtVal ? fmtVal(d.value) : c.fmtShort(d.value)}</text>`;
  });
  el.innerHTML = s + '</svg>' + tableToggle(table);
  wireHover(el);
}

function bars(sel, data, { empty = 'Pas encore de données sur cette période.', table, fmtVal } = {}) {
  const el = c.$(sel);
  tables[table] = { data, fmtVal };
  if (!data.length || !data.some((d) => d.value > 0)) { el.innerHTML = `<p class="empty">${empty}</p>`; return; }
  const W = Math.max(280, el.clientWidth || 480);
  const rowH = 30;
  const m = { t: 6, r: 64, b: 6, l: 118 };
  const H = m.t + m.b + rowH * data.length;
  const iw = W - m.l - m.r;
  const max = Math.max(...data.map((d) => d.value)) || 1;
  let s = svgEl(W, H);
  s += `<line x1="${m.l}" x2="${m.l}" y1="${m.t}" y2="${H - m.b}" stroke="${BASE}" stroke-width="1"/>`;
  data.forEach((d, i) => {
    const yy = m.t + i * rowH;
    const bh = Math.min(20, rowH - 8);
    const w = Math.max(2, (d.value / max) * iw);
    const label = d.label.length > 16 ? d.label.slice(0, 15) + '…' : d.label;
    s += `<text x="${m.l - 8}" y="${yy + rowH / 2 + 4}" text-anchor="end" fill="${INK}" font-size="12">${c.esc(label)}</text>`;
    s += `<path d="${barPath(m.l, yy + (rowH - bh) / 2, w, bh)}" fill="${BAR}" class="mark"/>`;
    s += `<text x="${m.l + w + 6}" y="${yy + rowH / 2 + 4}" fill="${INK}" font-size="12" font-weight="600">${fmtVal ? fmtVal(d.value) : c.fmtShort(d.value)}</text>`;
    s += `<rect x="0" y="${yy}" width="${W}" height="${rowH}" fill="transparent" class="hit" tabindex="0" data-tip="${c.esc(d.label + ' — ' + (d.tip || c.fmt(d.value)))}" aria-label="${c.esc(d.label + ' : ' + (d.tip || c.fmt(d.value)))}"/>`;
  });
  el.innerHTML = s + '</svg>' + tableToggle(table);
  wireHover(el);
}

// infobulle (contenu en textContent) + surbrillance de la barre
let tipEl;
function wireHover(el) {
  if (!tipEl) { tipEl = document.createElement('div'); tipEl.className = 'viz-tip'; tipEl.hidden = true; document.body.appendChild(tipEl); }
  const marks = [...el.querySelectorAll('.mark')];
  el.querySelectorAll('.hit').forEach((h, i) => {
    const show = (x, y) => {
      tipEl.textContent = h.dataset.tip;
      tipEl.hidden = false;
      tipEl.style.left = `${Math.min(window.innerWidth - tipEl.offsetWidth - 8, x + 12)}px`;
      tipEl.style.top = `${y - tipEl.offsetHeight - 10}px`;
      marks.forEach((mk, j) => mk.setAttribute('fill', j === i ? BAR_HOVER : BAR));
    };
    const hide = () => { tipEl.hidden = true; marks.forEach((mk) => mk.setAttribute('fill', BAR)); };
    h.addEventListener('pointermove', (e) => show(e.clientX, e.clientY));
    h.addEventListener('pointerleave', hide);
    h.addEventListener('focus', () => { const r = h.getBoundingClientRect(); show(r.left + r.width / 2, r.top + 20); });
    h.addEventListener('blur', hide);
  });
}

// vue tableau (accessibilité : toutes les valeurs sans survol)
const tableToggle = (id) => `<button type="button" class="link small table-toggle" data-table-toggle="${id}">Voir le tableau</button><div class="viz-table" id="vt-${id}" hidden></div>`;
function toggleTable(id) {
  const box = c.$(`#vt-${id}`);
  if (!box) return;
  box.hidden = !box.hidden;
  if (box.hidden) return;
  const t = tables[id];
  box.innerHTML = `<table class="table compact"><tbody>${t.data.map((d) => `<tr><td>${c.esc(d.label)}</td><td class="num">${t.fmtVal ? t.fmtVal(d.value) : c.fmt(d.value)}${t.unit && !t.fmtVal ? ' ' + t.unit : ''}</td></tr>`).join('')}</tbody></table>`;
}

// ---------------------------------------------------------------- saisons passées
function renderSeasons() {
  const { $, state, esc, fmt } = c;
  const done = (state.seasons || []).filter((s) => s.ended_at && s.summary).sort((a, b) => b.ended_at.localeCompare(a.ended_at));
  const cur = c.currentSeason();
  $('#st-seasons').innerHTML = (cur ? `<p class="muted small">Saison en cours : <strong>${esc(cur.name)}</strong> depuis le ${new Date(cur.started_at).toLocaleDateString('fr-FR')}.</p>` : '')
    + (done.length ? done.map((s) => {
      const sm = s.summary || {};
      const pl = (sm.players || []).filter((p) => p.earned > 0 || p.balance > 0).sort((a, b) => b.earned - a.earned);
      return `
      <details class="season">
        <summary><strong>${esc(s.name)}</strong> <span class="muted">du ${new Date(s.started_at).toLocaleDateString('fr-FR')} au ${new Date(s.ended_at).toLocaleDateString('fr-FR')}</span>
          <span class="season-total">${fmt(sm.total)} aUEC · ${fmt(sm.tasks)} tâches</span></summary>
        <div class="table-wrap"><table class="table compact">
          <thead><tr><th>#</th><th>Joueur</th><th class="num">Gagné</th><th class="num">Rapporté au groupe</th><th class="num">Tâches</th><th class="num">Solde au wipe</th></tr></thead>
          <tbody>${pl.map((p, i) => `<tr><td class="rank">${i + 1}</td><td>${esc(p.pseudo)}</td><td class="num">${fmt(p.earned)}</td><td class="num">${fmt(p.group_earned)}</td><td class="num">${fmt(p.tasks)}</td><td class="num">${fmt(p.balance)}</td></tr>`).join('') || '<tr><td colspan="6" class="empty">Aucun gain sur cette saison.</td></tr>'}</tbody>
        </table></div>
        ${(sm.goals || []).length ? `<p class="muted small">Objectifs : ${(sm.goals || []).map((g) => `${g.completed ? '✓' : '○'} ${esc(g.title)}`).join(' · ')}</p>` : ''}
      </details>`;
    }).join('') : '<p class="empty">Aucune saison clôturée. Un officier peut clôturer la saison au prochain wipe (onglet Admin).</p>');
}
