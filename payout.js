// =====================================================================
//  Calculateur de paye : partage équitable d'une session
//  1) chacun récupère d'abord l'argent qu'il a avancé (raffinage, carburant, location…)
//  2) le bénéfice restant est partagé selon le temps de présence et les rôles
//  3) on indique qui doit donner combien à qui (celui qui a encaissé la vente redistribue)
// =====================================================================
let c;
const KEY = 'sark-payout';
const ROLES = [
  { id: 'harvest', icon: '⛏', label: 'Récolte (minage, salvage…)', w: 1 },
  { id: 'refine', icon: '🔥', label: 'Raffinage / fonte', w: 0.5 },
  { id: 'sell', icon: '🚚', label: 'Transport et vente', w: 0.5 },
  { id: 'escort', icon: '🛡', label: 'Escorte / sécurité', w: 0.7 },
  { id: 'scout', icon: '🔭', label: 'Repérage / scan', w: 0.4 },
  { id: 'ship', icon: '🚀', label: 'Fournit le vaisseau', w: 0.5 },
];
const MODES = {
  roles: 'Temps de présence × rôles',
  time: 'Temps de présence seulement',
  equal: 'Parts égales',
};
const p = {
  title: '', revenue: '', duration: '3h', mode: 'roles', weights: Object.fromEntries(ROLES.map((r) => [r.id, r.w])),
  people: [],
};

const save = () => { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* plein */ } };

/** "1h30", "1 h 30", "90", "90min", "1,5h" -> minutes */
function minutes(v) {
  const t = String(v ?? '').toLowerCase().replace(/\s+/g, '').replace(',', '.');
  if (!t) return 0;
  let m = t.match(/^(\d+(?:\.\d+)?)h(?:(\d+)(?:min|m)?)?$/);
  if (m) return Math.round(parseFloat(m[1]) * 60 + (Number(m[2]) || 0));
  m = t.match(/^(\d+)(?::|h)(\d{1,2})$/);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  m = t.match(/^(\d+(?:\.\d+)?)(?:min|m)?$/);
  return m ? Math.round(parseFloat(m[1])) : 0;
}
const fmtMin = (m) => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ' ' + String(m % 60).padStart(2, '0') : ''}` : `${m} min`);
const pct = (f) => `${(Math.round(f * 1000) / 10).toLocaleString('fr-FR')} %`;
const money = (v) => { const n = c.parseAmount(v); return Number.isFinite(n) && n > 0 ? n : 0; };

export function init(ctx) {
  c = ctx;
  try { Object.assign(p, JSON.parse(localStorage.getItem(KEY)) || {}); } catch { /* rien */ }
  p.weights = { ...Object.fromEntries(ROLES.map((r) => [r.id, r.w])), ...(p.weights || {}) };
  const box = c.$('#tab-payout');
  box.addEventListener('input', onEdit);
  box.addEventListener('change', onEdit);
  box.addEventListener('click', onClick);
}

// ---------------------------------------------------------------- calcul
function compute() {
  const revenue = money(p.revenue);
  const session = Math.max(1, minutes(p.duration) || Math.max(1, ...p.people.map((x) => minutes(x.time))));
  const people = p.people.map((x) => {
    const mins = Math.min(session, minutes(x.time) || session);
    const roleW = (x.roles || []).reduce((t, r) => t + (Number(p.weights[r]) || 0), 0);
    const timeF = mins / session;
    const weight = p.mode === 'equal' ? 1 : p.mode === 'time' ? timeF : timeF * (x.roles?.length ? roleW : 1);
    return { ...x, name: nameOf(x), mins, timeF, roleW, weight, spent: money(x.spent), collected: money(x.collected) };
  });
  const spent = people.reduce((t, x) => t + x.spent, 0);
  // remboursement des frais d'abord (au prorata si la vente ne suffit pas)
  const refundRatio = spent > 0 ? Math.min(1, revenue / spent) : 0;
  const profit = Math.max(0, revenue - spent);
  const totalW = people.reduce((t, x) => t + x.weight, 0);
  for (const x of people) {
    x.refund = x.spent * refundRatio;
    x.sharePct = totalW > 0 ? x.weight / totalW : 0;
    x.share = profit * x.sharePct;
    x.total = Math.round(x.refund + x.share);
  }
  // arrondi : la somme doit faire exactement la vente
  const diff = Math.round(revenue) - people.reduce((t, x) => t + x.total, 0);
  if (people.length && diff) people.reduce((a, b) => (b.total > a.total ? b : a)).total += diff;
  // qui doit combien à qui : chacun doit finir avec sa part ; ceux qui ont encaissé redistribuent
  const collected = people.reduce((t, x) => t + x.collected, 0);
  const transfers = [];
  if (collected > 0) {
    const bal = people.map((x) => ({ name: x.name, v: x.collected - x.total }));
    const give = bal.filter((b) => b.v > 0.5).sort((a, b) => b.v - a.v);
    const get = bal.filter((b) => b.v < -0.5).sort((a, b) => a.v - b.v);
    let i = 0;
    let j = 0;
    while (i < give.length && j < get.length) {
      const amt = Math.min(give[i].v, -get[j].v);
      if (amt >= 1) transfers.push({ from: give[i].name, to: get[j].name, amount: Math.round(amt) });
      give[i].v -= amt;
      get[j].v += amt;
      if (give[i].v < 0.5) i++;
      if (get[j].v > -0.5) j++;
    }
  }
  return { revenue, session, people, spent, profit, collected, transfers, refundRatio };
}

const nameOf = (x) => (x.member ? c.pseudo(x.member) : (x.guest || '').trim() || 'Invité');

// ---------------------------------------------------------------- affichage
export function render() {
  if (!c?.state.user) return;
  const { $, esc, state } = c;
  if (!p.people.length) p.people.push({ member: state.user.id, time: '', roles: ['harvest'], spent: '', collected: '' });
  const last = ['mining', 'salvage'].map((k) => { try { return { k, ...JSON.parse(localStorage.getItem(`sark-calc-last-${k}`)) }; } catch { return null; } })
    .filter((x) => x && x.value > 0 && Date.now() - x.at < 2 * 86400000).sort((a, b) => b.at - a.at)[0];
  const memberOpts = (sel) => `<option value="">Invité…</option>` + state.profiles.map((m) => `<option value="${m.id}" ${m.id === sel ? 'selected' : ''}>${esc(m.pseudo)}</option>`).join('');
  $('#po-setup').innerHTML = `
    <div class="row">
      <label>Session (optionnel)
        <input type="text" data-p="title" value="${esc(p.title)}" maxlength="60" placeholder="ex : Minage Aberdeen du samedi"></label>
      <label>Argent de la vente (aUEC)
        <input type="text" inputmode="decimal" data-p="revenue" value="${esc(p.revenue)}" placeholder="ex : 8.2M"></label>
      <label>Durée de la session
        <input type="text" data-p="duration" value="${esc(p.duration)}" placeholder="ex : 3h, 2h30"></label>
      <label>Partage
        <select data-p="mode">${Object.entries(MODES).map(([k, v]) => `<option value="${k}" ${p.mode === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
    </div>
    ${last ? `<p class="muted small">🧮 Calculateur de vente (${last.k === 'mining' ? 'minage' : 'salvage'}) : ${c.fmt(last.value)} aUEC de vente${last.cost ? `, dont ${c.fmt(last.cost)} de frais de raffinage à rembourser à celui qui les a payés` : ''}. <button type="button" class="link small po-link" data-import>Reprendre ce montant</button></p>` : ''}`;
  $('#po-people').innerHTML = p.people.map((x, i) => `
    <div class="po-person" data-i="${i}">
      <div class="po-who">
        <select data-f="member" aria-label="Joueur">${memberOpts(x.member)}</select>
        ${x.member ? '' : `<input type="text" data-f="guest" value="${esc(x.guest || '')}" placeholder="Nom de l'invité" maxlength="30">`}
        <button type="button" class="icon-btn" data-del="${i}" title="Retirer">✕</button>
      </div>
      <div class="po-fields">
        <label>Présent pendant
          <input type="text" data-f="time" value="${esc(x.time)}" placeholder="toute la session"></label>
        <label>Frais avancés (aUEC)
          <input type="text" inputmode="decimal" data-f="spent" value="${esc(x.spent)}" placeholder="raffinage, carburant…"></label>
        <label>A encaissé (aUEC)
          <input type="text" inputmode="decimal" data-f="collected" value="${esc(x.collected)}" placeholder="s'il a fait la vente"></label>
      </div>
      ${p.mode === 'roles' ? `<div class="po-roles">${ROLES.map((r) => `<label class="spec-chip"><input type="checkbox" data-role="${r.id}" ${x.roles?.includes(r.id) ? 'checked' : ''}> ${r.icon} ${r.label}</label>`).join('')}</div>` : ''}
    </div>`).join('');
  $('#po-weights').innerHTML = ROLES.map((r) => `<label>${r.icon} ${r.label}<input type="number" min="0" max="5" step="0.1" data-w="${r.id}" value="${p.weights[r.id]}"></label>`).join('');
  $('#po-weights-wrap').hidden = p.mode !== 'roles';
  renderResult();
}

function explain(x, r) {
  if (p.mode === 'equal') return 'part égale';
  const t = x.mins >= r.session ? 'toute la session' : `${fmtMin(x.mins)} sur ${fmtMin(r.session)}`;
  if (p.mode === 'time') return t;
  const roles = (x.roles || []).map((id) => ROLES.find((y) => y.id === id)).filter(Boolean);
  return `${t} × ${roles.length ? roles.map((y) => `${y.icon} ${String(p.weights[y.id]).replace('.', ',')}`).join(' + ') : 'sans rôle (1)'}`;
}

function renderResult() {
  const { $, esc, fmt } = c;
  const r = compute();
  if (!r.revenue) { $('#po-result').innerHTML = '<p class="empty">Indique l\'argent de la vente pour voir la paye de chacun.</p>'; return; }
  $('#po-result').innerHTML = `
    <div class="table-wrap"><table class="table compact po-table">
      <thead><tr><th>Joueur</th><th>Calcul</th><th class="num">Part</th><th class="num">Frais remboursés</th><th class="num">Part du bénéfice</th><th class="num">À recevoir</th></tr></thead>
      <tbody>${r.people.map((x) => `<tr>
        <td><strong>${esc(x.name)}</strong></td>
        <td class="muted small">${esc(explain(x, r))}</td>
        <td class="num">${pct(x.sharePct)}</td>
        <td class="num">${x.refund ? fmt(x.refund) : '—'}</td>
        <td class="num">${fmt(x.share)}</td>
        <td class="num strong">${fmt(x.total)}</td></tr>`).join('')}</tbody>
    </table></div>
    <div class="calc-total">
      <div class="calc-lines">
        <span>Vente <b>${fmt(r.revenue)}</b></span>
        ${r.spent ? `<span>Frais remboursés d'abord <b class="bad-text">−${fmt(Math.min(r.spent, r.revenue))}</b></span>` : ''}
        <span>Bénéfice à partager <b>${fmt(r.profit)}</b></span>
        ${r.refundRatio && r.refundRatio < 1 ? '<span class="bad-text">La vente ne couvre pas tous les frais : ils sont remboursés au prorata.</span>' : ''}
      </div>
      <div class="po-transfers">
        <small>${r.collected ? 'Pour que chacun ait sa part :' : 'Indique qui a encaissé la vente pour savoir qui doit payer qui.'}</small>
        ${r.transfers.map((t) => `<div>💸 <b>${esc(t.from)}</b> donne <b class="po-amount">${fmt(t.amount)} aUEC</b> à <b>${esc(t.to)}</b></div>`).join('') || (r.collected ? '<div class="good">Rien à transférer, tout le monde a sa part.</div>' : '')}
        ${r.collected && Math.abs(r.collected - r.revenue) > 1 ? `<small class="bad-text">Encaissé (${fmt(r.collected)}) ≠ vente (${fmt(r.revenue)}) : vérifie les montants.</small>` : ''}
      </div>
    </div>
    <div class="am-actions left po-actions">
      <button type="button" class="btn btn-sm btn-primary" data-submit>📨 Envoyer à un admin pour validation</button>
      <button type="button" class="btn btn-sm" data-chat>💬 Envoyer le récap dans le chat</button>
      <button type="button" class="btn btn-sm" data-copy>📋 Copier le récap</button>
      ${r.people.some((x) => x.member === c.state.user.id) ? '<button type="button" class="btn btn-sm btn-ghost" data-mine>📝 Noter ma part comme tâche</button>' : ''}
    </div>`;
}

function recap(r) {
  const lines = [`💰 Paye${p.title ? ` · ${p.title}` : ''} : vente ${c.fmt(r.revenue)} aUEC${r.spent ? `, frais remboursés ${c.fmt(Math.min(r.spent, r.revenue))}` : ''}`];
  for (const x of r.people) lines.push(`• ${x.name} : ${c.fmt(x.total)}${x.refund ? ` (dont ${c.fmt(x.refund)} de frais)` : ''}`);
  for (const t of r.transfers) lines.push(`→ ${t.from} donne ${c.fmt(t.amount)} à ${t.to}`);
  return lines.join('\n');
}

// ---------------------------------------------------------------- événements
function onEdit(e) {
  const t = e.target;
  if (e.type === 'change' && t.tagName === 'INPUT' && t.type !== 'checkbox') return; // déjà pris en compte à la frappe
  const row = t.closest('[data-i]');
  let rebuild = false;
  if (t.dataset.p) { p[t.dataset.p] = t.value; rebuild = t.dataset.p === 'mode'; }
  else if (t.dataset.w) p.weights[t.dataset.w] = Math.max(0, Number(t.value) || 0);
  else if (row) {
    const x = p.people[Number(row.dataset.i)];
    if (t.dataset.role) {
      const set = new Set(x.roles || []);
      if (t.checked) set.add(t.dataset.role); else set.delete(t.dataset.role);
      x.roles = [...set];
    } else if (t.dataset.f) {
      x[t.dataset.f] = t.value;
      if (t.dataset.f === 'member') rebuild = true;
    }
  } else return;
  save();
  if (rebuild) render(); else renderResult();
}

async function onClick(e) {
  const { toast } = c;
  if (e.target.closest('[data-add]')) {
    const used = new Set(p.people.map((x) => x.member));
    const next = c.state.profiles.find((m) => !used.has(m.id));
    p.people.push({ member: next?.id || '', guest: '', time: '', roles: ['harvest'], spent: '', collected: '' });
    save(); render();
    return;
  }
  const del = e.target.closest('[data-del]');
  if (del) { p.people.splice(Number(del.dataset.del), 1); save(); render(); return; }
  if (e.target.closest('[data-import]')) {
    const last = ['mining', 'salvage'].map((k) => { try { return JSON.parse(localStorage.getItem(`sark-calc-last-${k}`)); } catch { return null; } }).filter(Boolean).sort((a, b) => b.at - a.at)[0];
    if (last) { p.revenue = c.fmt(last.value); if (!p.title && last.items) p.title = last.items.slice(0, 60); save(); render(); }
    return;
  }
  if (e.target.closest('[data-reset]')) {
    if (!confirm('Vider le calculateur pour une nouvelle session ?')) return;
    Object.assign(p, { title: '', revenue: '', people: [] });
    save(); render();
    return;
  }
  const r = compute();
  if (e.target.closest('[data-copy]')) {
    try { await navigator.clipboard.writeText(recap(r)); toast('Récap copié 📋'); } catch { toast('Copie impossible dans ce navigateur', true); }
    return;
  }
  if (e.target.closest('[data-chat]')) {
    const body = recap(r).slice(0, 500);
    const { error } = await c.sb.from('chat_messages').insert({ author_id: c.state.user.id, body });
    if (error) return toast(error.message, true);
    toast('Récap envoyé dans le chat 💬');
    return;
  }
  if (e.target.closest('[data-submit]')) {
    if (!r.people.length) return toast('Ajoute au moins un participant', true);
    const data = {
      title: p.title || null, revenue: Math.round(r.revenue), spent: Math.round(r.spent), profit: Math.round(r.profit), mode: p.mode,
      people: r.people.map((x) => ({ member: x.member || null, name: x.name, total: x.total, refund: Math.round(x.refund), share: Math.round(x.share), pct: Math.round(x.sharePct * 1000) / 10, explain: explain(x, r), collected: Math.round(x.collected) })),
      transfers: r.transfers,
    };
    const { error } = await c.sb.rpc('submit_payroll', { p_title: p.title || null, p_revenue: Math.round(r.revenue), p_data: data });
    if (error) return toast(/submit_payroll/i.test(error.message) ? 'Lance le script SQL « base complète » pour activer la validation des payes.' : error.message, true);
    toast('Fiche envoyée : un admin va la valider 📨');
    await c.loadAll();
    return;
  }
  if (e.target.closest('[data-mine]')) {
    const me = r.people.find((x) => x.member === c.state.user.id);
    if (!me) return;
    const gain = Math.round(me.share);
    if (gain <= 0) return toast('Ta part du bénéfice est nulle (seuls tes frais sont remboursés).', true);
    c.prefillTask({
      task: (p.title || 'Session de groupe').slice(0, 80),
      amount: gain,
      note: `Ma part : ${pct(me.sharePct)} du bénéfice (${c.fmt(r.profit)} aUEC)${me.refund ? ` · + ${c.fmt(me.refund)} de frais remboursés` : ''}`.slice(0, 300),
    });
  }
}
