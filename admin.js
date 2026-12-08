// =====================================================================
//  Page Administration (officiers et admins)
//  Comptes : créer, mot de passe, bloquer, rôle, solde · Sauvegardes · Saisons (wipe)
// =====================================================================
let c; // contexte partagé (voir app.js)
const ui = { accounts: null, accountsAt: 0, loading: false, lastBackup: null };

export function init(ctx) {
  document.addEventListener('input', (e) => { const box = e.target.closest('#adm-payrolls .payroll'); if (box && e.target.matches('.pay-input')) updatePayroll(box); });
  document.addEventListener('click', (e) => {
    const del = e.target.closest('[data-pay-del]');
    if (del) {
      const box = del.closest('.payroll');
      if (box.querySelectorAll('[data-pay-line]').length <= 1) { c.toast('Il faut garder au moins un joueur (sinon refuse la fiche)', true); return; }
      del.closest('tr').remove();
      updatePayroll(box);
      return;
    }
    const ok = e.target.closest('[data-pay-ok]');
    const no = e.target.closest('[data-pay-no]');
    if (ok) reviewPayroll(Number(ok.dataset.payOk), true);
    if (no) reviewPayroll(Number(no.dataset.payNo), false);
  });
  c = ctx;
  const { $ } = c;
  $('#adm-gen').addEventListener('click', () => { $('#adm-pass').value = genPassword(); });
  $('#adm-create').addEventListener('submit', createMember);
  $('#adm-body').addEventListener('click', onAction);
  $('#adm-body').addEventListener('change', onRoleChange);
  $('#adm-export-json').addEventListener('click', () => exportData('json'));
  $('#adm-export-sql').addEventListener('click', () => exportData('sql'));
  $('#adm-wipe').addEventListener('submit', closeSeason);
}

export async function open() {
  if (!c.isOfficer()) { c.showTab('today'); return; }
  render();
  await Promise.all([loadAccounts(), loadLastBackup()]);
  render();
}

function genPassword() {
  const words = ['Nova', 'Orion', 'Vega', 'Lyra', 'Hydra', 'Atlas', 'Rigel', 'Sirius', 'Pyro', 'Nyx'];
  const w = words[Math.floor(Math.random() * words.length)];
  return `${w}-${Math.floor(1000 + Math.random() * 9000)}`;
}

async function loadAccounts() {
  const { data, error } = await c.sb.rpc('admin_list_accounts');
  if (error) {
    ui.accounts = null;
    ui.error = /admin_list_accounts|function/i.test(error.message)
      ? 'Lance le script SQL « base complète » pour activer l\'administration.' : error.message;
    return;
  }
  ui.error = '';
  ui.accounts = new Map((data || []).map((a) => [a.id, a]));
}

async function loadLastBackup() {
  const { data } = await c.sb.from('activity').select('created_at, actor_id').eq('kind', 'backup_exported')
    .order('created_at', { ascending: false }).limit(1);
  ui.lastBackup = data?.[0] || null;
}

const loginOf = (email) => (email || '').replace(new RegExp(`@${(c.LOGIN_DOMAIN || 'sark.local').replace('.', '\\.')}$`, 'i'), '');

// ---------------------------------------------------------------- fiches de paie
/** Qui donne combien à qui, d'après ce que chacun a encaissé et ce qu'il doit recevoir */
function transfersFor(people) {
  const bal = people.map((x) => ({ name: x.name, v: (Number(x.collected) || 0) - (Number(x.total) || 0) }));
  if (!people.some((x) => Number(x.collected) > 0)) return [];
  const give = bal.filter((b) => b.v > 0.5).sort((a, b) => b.v - a.v);
  const get = bal.filter((b) => b.v < -0.5).sort((a, b) => a.v - b.v);
  const out = [];
  let i = 0; let j = 0;
  while (i < give.length && j < get.length) {
    const amt = Math.min(give[i].v, -get[j].v);
    if (amt >= 1) out.push({ from: give[i].name, to: get[j].name, amount: Math.round(amt) });
    give[i].v -= amt; get[j].v += amt;
    if (give[i].v < 0.5) i++;
    if (get[j].v > -0.5) j++;
  }
  return out;
}
function renderPayrolls() {
  const { $, esc, fmt, state, who, isAdmin, timeAgo } = c;
  const card = $('#adm-payrolls-card');
  const list = (state.payrolls || []).filter((p) => p.status === 'pending').sort((a, b) => a.created_at.localeCompare(b.created_at));
  card.hidden = !isAdmin() || state.payrollsMissing;
  if (card.hidden) return;
  const done = (state.payrolls || []).filter((p) => p.status !== 'pending').sort((a, b) => (b.reviewed_at || '').localeCompare(a.reviewed_at || '')).slice(0, 5);
  $('#adm-payrolls').innerHTML = (list.length ? list.map((pr) => `
    <div class="payroll" data-payroll="${pr.id}">
      <div class="alloc-head"><span><strong>${esc(pr.title || 'Session')}</strong> · vente <b>${fmt(pr.revenue)} aUEC</b></span><span class="muted small">envoyée par ${who(pr.created_by, false)} · ${timeAgo(pr.created_at)}</span></div>
      <div class="table-wrap"><table class="table compact"><thead><tr><th>Joueur</th><th>Calcul</th><th class="num">Encaissé</th><th class="num">À recevoir</th></tr></thead><tbody>
        ${(pr.data?.people || []).map((x, i) => `<tr><td><strong>${esc(x.name)}</strong>${x.member ? '' : ' <small class="muted">(invité)</small>'}</td><td class="muted small">${esc(x.explain || '')}</td>
          <td class="num">${x.collected ? fmt(x.collected) : '—'}</td>
          <td class="num"><input type="text" inputmode="decimal" class="pay-input" data-pay-line="${i}" value="${fmt(x.total)}" data-orig="${x.total}"> <button type="button" class="icon-btn" data-pay-del="${i}" title="Retirer ce joueur de la fiche">✕</button></td></tr>`).join('')}
      </tbody></table></div>
      <div class="payroll-sum muted small"></div>
      <div class="payroll-transfers"></div>
      <div class="alloc-actions">
        <input type="text" class="pay-note" maxlength="150" placeholder="Note pour les joueurs (optionnel)">
        <button type="button" class="btn btn-sm btn-primary" data-pay-ok="${pr.id}">✅ Valider et envoyer les fiches</button>
        <button type="button" class="btn btn-sm btn-ghost" data-pay-no="${pr.id}">❌ Refuser</button>
      </div>
    </div>`).join('') : '<p class="empty">Aucune fiche en attente.</p>')
    + (done.length ? `<details class="ls-tx"><summary>Dernières fiches traitées</summary><ul class="ls-list">${done.map((p) => `<li><span>${p.status === 'approved' ? '✅' : '❌'} ${esc(p.title || 'Session')} · ${fmt(p.revenue)}</span><small class="muted">${p.reviewed_at ? timeAgo(p.reviewed_at) : ''}</small></li>`).join('')}</ul></details>` : '');
  $$('#adm-payrolls .payroll').forEach(updatePayroll);
}
const $$ = (sel) => [...document.querySelectorAll(sel)];
function payrollLines(box) {
  const pr = (c.state.payrolls || []).find((p) => p.id === Number(box.dataset.payroll));
  const people = (pr?.data?.people || []).map((x, i) => [x, i]).filter(([, i]) => box.querySelector(`[data-pay-line="${i}"]`)).map(([x, i]) => {
    const v = c.parseAmount(box.querySelector(`[data-pay-line="${i}"]`).value || '0');
    const total = Number.isFinite(v) && v >= 0 ? Math.round(v) : x.total;
    return { ...x, total, edited: total !== Number(x.total) || !!x.edited };
  });
  return { pr, people };
}
function updatePayroll(box) {
  const { fmt, esc } = c;
  const { pr, people } = payrollLines(box);
  if (!pr) return;
  const sum = people.reduce((t, x) => t + x.total, 0);
  box.querySelector('.payroll-sum').innerHTML = `Total réparti : <b>${fmt(sum)}</b> / ${fmt(pr.revenue)} aUEC${sum !== pr.revenue ? ` <span class="bad-text">(écart ${sum > pr.revenue ? '+' : ''}${fmt(sum - pr.revenue)})</span>` : ''}`;
  box.querySelector('.payroll-transfers').innerHTML = transfersFor(people).map((t) => `<div class="small">💸 ${esc(t.from)} donne <b>${fmt(t.amount)}</b> à ${esc(t.to)}</div>`).join('');
  box.querySelectorAll('.pay-input').forEach((inp) => inp.classList.toggle('edited', c.parseAmount(inp.value || '0') !== Number(inp.dataset.orig)));
}
async function reviewPayroll(id, approve) {
  const { sb, toast } = c;
  const box = document.querySelector(`[data-payroll="${id}"]`);
  const { pr, people } = payrollLines(box);
  const note = box.querySelector('.pay-note').value.trim() || null;
  if (!approve && !confirm('Refuser cette fiche de paie ?')) return;
  const data = { ...pr.data, people, transfers: transfersFor(people) };
  const { error } = await sb.rpc('review_payroll', { p_id: id, p_approve: approve, p_data: approve ? data : null, p_note: note });
  if (error) return toast(error.message, true);
  toast(approve ? 'Fiches de paie envoyées à chaque joueur 💵' : 'Fiche refusée');
  await c.loadAll();
}

export function render() {
  if (!c) return;
  const { $, esc, fmt, state, who, ROLE_LABEL, isAdmin, timeAgo } = c;
  renderPayrolls();
  const meRole = c.me().role || 'member';
  $('#adm-me').textContent = `Tu es ${ROLE_LABEL[meRole] || meRole}${isAdmin() ? ' : tu peux aussi changer les rôles.' : '.'}`;

  // membres
  const rows = state.profiles.map((p) => {
    const acc = ui.accounts?.get(p.id);
    const role = p.role || 'member';
    const roleCell = isAdmin()
      ? `<select data-role-for="${p.id}">${['member', 'officer', 'admin'].map((r) => `<option value="${r}" ${r === role ? 'selected' : ''}>${ROLE_LABEL[r]}</option>`).join('')}</select>`
      : `<span class="role-tag role-${role}">${ROLE_LABEL[role]}</span>`;
    const banned = acc?.banned;
    return `
      <tr class="${banned ? 'banned' : ''}">
        <td>${who(p.id)}${p.id === state.user.id ? ' <small class="muted">(toi)</small>' : ''}</td>
        <td>${roleCell}</td>
        <td class="muted">${acc ? esc(loginOf(acc.email)) : '—'}</td>
        <td>${acc ? (banned ? '<span class="status-tag bad">⛔ Bloqué</span>' : '<span class="status-tag ok">Actif</span>') : '—'}</td>
        <td class="muted small">${acc?.last_sign_in_at ? timeAgo(acc.last_sign_in_at) : 'jamais'}</td>
        <td class="num">${fmt(p.balance)}</td>
        <td class="adm-actions">
          <button class="btn btn-sm btn-ghost" data-adm="balance" data-id="${p.id}" title="Corriger le solde">💰</button>
          <button class="btn btn-sm btn-ghost" data-adm="pledge" data-id="${p.id}" title="Argent mis de côté pour les projets : ${fmt(p.pledge || 0)} aUEC">🤝</button>
          <button class="btn btn-sm btn-ghost" data-adm="password" data-id="${p.id}" title="Changer le mot de passe">🔑</button>
          ${p.id !== state.user.id ? `<button class="btn btn-sm btn-ghost" data-adm="ban" data-id="${p.id}" data-banned="${banned ? 1 : 0}" title="${banned ? 'Débloquer' : 'Bloquer'} le compte">${banned ? '✅' : '⛔'}</button>` : ''}
        </td>
      </tr>`;
  }).join('');
  $('#adm-body').innerHTML = rows || '<tr><td colspan="7" class="empty">Aucun membre.</td></tr>';
  $('#adm-note').textContent = ui.error || 'Un compte bloqué ne peut plus se connecter (ses données restent). Les officiers gèrent les membres ; seuls les admins gèrent les officiers.';

  // sauvegardes
  const lb = ui.lastBackup;
  const days = lb ? (Date.now() - new Date(lb.created_at).getTime()) / 86400000 : Infinity;
  $('#adm-backup-state').innerHTML = lb
    ? `Dernière sauvegarde : <strong>${timeAgo(lb.created_at)}</strong> par ${who(lb.actor_id)}${days > 7 ? ' · <span class="bad-text">pense à en refaire une</span>' : ''}`
    : '<span class="bad-text">Aucune sauvegarde pour l\'instant : fais-en une !</span>';

  // saison
  const s = c.currentSeason();
  $('#adm-season').textContent = s ? `En cours : ${s.name} (depuis le ${new Date(s.started_at).toLocaleDateString('fr-FR')})` : 'Aucune saison (lance le script SQL « base complète »)';
  if (!$('#adm-wipe-name').value) $('#adm-wipe-name').placeholder = s ? suggestNext(s.name) : 'Saison 2';

  // journal
  const log = (state.activity || []).filter((a) => /^admin_|^backup_|^season_/.test(a.kind)).slice(0, 30);
  $('#adm-log').innerHTML = log.length ? log.map((a) => `<li class="act"><span class="act-icon">⚙</span><span class="act-text">${adminLine(a)}</span><time>${timeAgo(a.created_at)}</time></li>`).join('')
    : '<li class="empty">Aucune action d\'administration pour l\'instant.</li>';
}

function suggestNext(name) {
  const m = String(name).match(/^(.*?)(\d+)(\D*)$/);
  return m ? `${m[1]}${Number(m[2]) + 1}${m[3]}` : `${name} (suite)`;
}

export function adminLine(a) {
  const { who, esc, fmt, ROLE_LABEL } = c;
  const actor = a.actor_id ? who(a.actor_id) : '<strong>?</strong>';
  const target = a.by_id ? who(a.by_id) : '';
  switch (a.kind) {
    case 'admin_member_created': return `${actor} a créé le compte de <strong>${esc(a.title || '')}</strong>`;
    case 'admin_password_reset': return `${actor} a changé le mot de passe de ${target}`;
    case 'admin_banned': return `${actor} a bloqué le compte de ${target}`;
    case 'admin_unbanned': return `${actor} a débloqué le compte de ${target}`;
    case 'admin_balance': return `${actor} a corrigé le solde de ${target} : ${fmt(a.details?.old)} → <strong>${fmt(a.amount)} aUEC</strong>${a.details?.reason ? ` <span class="muted">(${esc(a.details.reason)})</span>` : ''}`;
    case 'admin_role': return `${actor} a nommé ${target} ${ROLE_LABEL[a.title] || esc(a.title)}`;
    case 'backup_exported': return `${actor} a fait une sauvegarde${a.amount ? ` (${fmt(a.amount)} lignes)` : ''}`;
    case 'season_closed': return `${actor} a clôturé <strong>${esc(a.title)}</strong> → nouvelle saison <strong>${esc(a.details?.new || '')}</strong>${a.details?.reset_balances ? ' · soldes remis à 0' : ''}`;
    default: return `${actor} : ${esc(a.kind)}`;
  }
}

// ---------------------------------------------------------------- actions sur les comptes
async function createMember(e) {
  e.preventDefault();
  const { $, toEmail, toast, esc } = c;
  const pseudo = $('#adm-pseudo').value.trim();
  const pass = $('#adm-pass').value.trim();
  if (!pseudo || /\s/.test(pseudo)) return toast('Pseudo invalide (pas d\'espace)', true);
  if (pass.length < 6) return toast('Mot de passe : 6 caractères minimum', true);
  const btn = e.submitter;
  btn.disabled = true;
  const { error } = await c.sb.rpc('admin_create_member', { p_email: toEmail(pseudo), p_pseudo: pseudo, p_password: pass });
  btn.disabled = false;
  if (error) return toast(error.message, true);
  $('#adm-created').innerHTML = `✔ Compte créé. À transmettre à ${esc(pseudo)} : pseudo <strong>${esc(pseudo.toLowerCase())}</strong> · mot de passe <strong>${esc(pass)}</strong>`;
  $('#adm-pseudo').value = '';
  $('#adm-pass').value = '';
  toast(`Compte de ${pseudo} créé 👤`);
  await c.loadAll();
  await loadAccounts();
  render();
}

async function onAction(e) {
  const b = e.target.closest('[data-adm]');
  if (!b) return;
  const { toast, pseudo, fmt, askText, askAmount } = c;
  const id = b.dataset.id;
  const name = pseudo(id);
  if (b.dataset.adm === 'password') {
    const pw = await askText({ title: `Nouveau mot de passe pour ${name}`, text: 'Transmets-le-lui ensuite ; il pourra le changer dans son profil.', value: genPassword(), confirm: 'Changer', min: 6 });
    if (!pw) return;
    const { error } = await c.sb.rpc('admin_set_password', { p_user: id, p_password: pw });
    if (error) return toast(error.message, true);
    toast(`Mot de passe de ${name} changé : ${pw}`);
  }
  if (b.dataset.adm === 'ban') {
    const banned = b.dataset.banned === '1';
    if (!confirm(banned ? `Débloquer le compte de ${name} ?` : `Bloquer le compte de ${name} ? Il ne pourra plus se connecter (ses données restent).`)) return;
    const { error } = await c.sb.rpc('admin_set_banned', { p_user: id, p_banned: !banned });
    if (error) return toast(error.message, true);
    toast(banned ? `${name} débloqué` : `${name} bloqué ⛔`);
    await loadAccounts();
  }
  if (b.dataset.adm === 'pledge') {
    const p = c.state.profiles.find((x) => x.id === id);
    const v = await askAmount({ title: `Argent mis de côté par ${name}`, text: `Actuellement ${fmt(p?.pledge || 0)} aUEC mis de côté pour les projets (cagnotte). Mets 0 pour le supprimer.`, confirm: 'Enregistrer', allowZero: true, max: Number(p?.balance) || 0 });
    if (v == null) return;
    const { error } = await c.sb.from('profiles').update({ pledge: Math.min(v, Number(p?.balance) || 0) }).eq('id', id);
    if (error) return toast(error.message, true);
    toast(v ? `${name} met ${fmt(v)} aUEC de côté` : `Argent mis de côté par ${name} supprimé`);
  }
  if (b.dataset.adm === 'balance') {
    const cur = c.state.profiles.find((p) => p.id === id)?.balance || 0;
    const v = await askAmount({ title: `Corriger le solde de ${name}`, text: `Solde actuel : ${fmt(cur)} aUEC. Indique le nouveau solde (tel qu'il est en jeu).`, confirm: 'Enregistrer', allowZero: true });
    if (v == null) return;
    const reason = await askText({ title: 'Raison (optionnel)', text: 'Elle apparaîtra dans le journal d\'administration.', value: 'Correction', min: 0, confirm: 'OK' });
    const { error } = await c.sb.rpc('admin_set_balance', { p_user: id, p_balance: v, p_reason: reason || null });
    if (error) return toast(error.message, true);
    toast(`Solde de ${name} : ${fmt(v)} aUEC`);
  }
  await c.loadAll();
  render();
}

async function onRoleChange(e) {
  const sel = e.target.closest('[data-role-for]');
  if (!sel) return;
  const { toast, pseudo, ROLE_LABEL } = c;
  const id = sel.dataset.roleFor;
  const role = sel.value;
  if (!confirm(`Nommer ${pseudo(id)} ${ROLE_LABEL[role]} ?`)) { render(); return; }
  const { error } = await c.sb.rpc('admin_set_role', { p_user: id, p_role: role });
  if (error) { toast(error.message, true); render(); return; }
  toast(`${pseudo(id)} est maintenant ${ROLE_LABEL[role]}`);
  await c.loadAll();
}

// ---------------------------------------------------------------- sauvegardes
const BACKUP_TABLES = [
  ['profiles', 'pseudo'], ['goals', 'id'], ['gains', 'id'], ['goal_contributions', 'id'], ['fleet', 'id'],
  ['events', 'id'], ['event_rsvps', 'updated_at'], ['seasons', 'id'], ['activity', 'id'],
  ['treasury', 'id'], ['allocations', 'id'], ['allocation_votes', 'created_at'],
  ['rental_requests', 'id'], ['payrolls', 'id'],
];
const IDENTITY = new Set(['goals', 'gains', 'goal_contributions', 'fleet', 'events', 'seasons', 'activity', 'treasury', 'allocations', 'rental_requests', 'payrolls']);

async function exportData(format) {
  const { toast } = c;
  toast('Préparation de la sauvegarde…');
  const tables = {};
  let rows = 0;
  for (const [t, order] of BACKUP_TABLES) {
    try { tables[t] = await c.fetchAll(t, order); rows += tables[t].length; } catch { tables[t] = []; }
  }
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  if (format === 'json') {
    download(`SARK MAGELAN sauvegarde ${stamp}.json`, JSON.stringify({ app: 'sark-magelan', exported_at: new Date().toISOString(), tables }, null, 1), 'application/json');
  } else {
    download(`SARK MAGELAN restauration ${stamp}.sql`, toSql(tables), 'application/sql');
  }
  await c.sb.rpc('log_backup', { p_rows: rows });
  await loadLastBackup();
  render();
  toast(`Sauvegarde téléchargée (${rows} lignes) 💾`);
}

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function sqlValue(v) {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'null';
  if (Array.isArray(v)) return `array[${v.map((x) => sqlValue(String(x))).join(', ')}]::text[]`;
  if (typeof v === 'object') return `${sqlValue(JSON.stringify(v))}::jsonb`;
  return `'${String(v).replace(/'/g, "''")}'`;
}

function toSql(tables) {
  const tag = `$sark${Math.random().toString(36).slice(2, 8)}$`;
  const out = [
    '-- SARK MAGELAN — fichier de restauration généré par le site',
    `-- ${new Date().toLocaleString('fr-FR')}`,
    '-- À coller dans Supabase > SQL Editor > Run (après le script « base complète »).',
    '-- Ajoute les lignes manquantes sans toucher à celles qui existent ; les soldes des profils sont remis à leur valeur sauvegardée.',
    'reset role;',
    "select set_config('sark.restore', '1', false);",
    `do ${tag} begin`,
  ];
  for (const [t] of BACKUP_TABLES) {
    const list = tables[t] || [];
    if (!list.length) continue;
    out.push(`  -- ${t} (${list.length})`);
    for (const r of list) {
      const cols = Object.keys(r).filter((k) => !(t === 'profiles' && k === 'email'));
      const ins = `insert into public.${t} (${cols.join(', ')})${IDENTITY.has(t) ? ' overriding system value' : ''} values (${cols.map((k) => sqlValue(r[k])).join(', ')})`;
      const conflict = t === 'profiles'
        ? ` on conflict (id) do update set pseudo = excluded.pseudo, balance = excluded.balance, pledge = excluded.pledge${cols.includes('specialty') ? ', specialty = excluded.specialty, secondary = excluded.secondary' : ''}`
        : t === 'event_rsvps' ? ' on conflict (event_id, player_id) do nothing' : t === 'allocation_votes' ? ' on conflict (allocation_id, player_id) do nothing' : ' on conflict do nothing';
      out.push(`  begin ${ins}${conflict}; exception when others then raise notice 'ligne ignorée (${t}) : %', sqlerrm; end;`);
    }
  }
  out.push(`end ${tag};`);
  for (const t of IDENTITY) out.push(`select setval(pg_get_serial_sequence('public.${t}', 'id'), greatest((select max(id) from public.${t}), 1));`);
  out.push("select set_config('sark.restore', '0', false);");
  return out.join('\n') + '\n';
}

// ---------------------------------------------------------------- saison / wipe
async function closeSeason(e) {
  e.preventDefault();
  const { $, toast, askText } = c;
  const name = $('#adm-wipe-name').value.trim() || $('#adm-wipe-name').placeholder;
  const reset = $('#adm-wipe-reset').checked;
  const goals = $('#adm-wipe-goals').checked;
  const cur = c.currentSeason();
  const ok = await askText({
    title: 'Clôturer la saison ?',
    text: `« ${cur?.name || 'Saison en cours'} » sera archivée et « ${name} » commencera.${reset ? ' Les soldes seront remis à 0.' : ''}${goals ? ' Les objectifs en cours seront terminés.' : ''} Tape WIPE pour confirmer.`,
    placeholder: 'WIPE', confirm: 'Clôturer',
  });
  if (!ok || ok.toUpperCase() !== 'WIPE') return ok && toast('Confirmation incorrecte : rien n\'a été fait', true);
  const { error } = await c.sb.rpc('close_season', { p_new_name: name, p_reset_balances: reset, p_close_goals: goals });
  if (error) return toast(error.message, true);
  $('#adm-wipe-name').value = '';
  toast(`Nouvelle saison : ${name} 🚀`);
  await c.loadAll();
  render();
}
