// =====================================================================
//  Page « Patch notes » : notes de mise à jour de Star Citizen
//  Source : comm-links RSI recopiés par l'API du Star Citizen Wiki (titres « Star Citizen Alpha … »)
// =====================================================================
let c;
const API = 'https://api.star-citizen.wiki/api/comm-links';
const SEEN_KEY = 'sark-patch-seen';
const p = { list: [], page: 0, last: 1, loading: false, error: '', open: null, q: '', checked: false };

export function init(ctx) {
  c = ctx;
  const box = c.$('#tab-patchnotes');
  box.addEventListener('click', (e) => {
    const t = e.target.closest('[data-patch]');
    if (t) { p.open = p.open === t.dataset.patch ? null : t.dataset.patch; render(); return; }
    if (e.target.closest('#pn-more')) load();
    if (e.target.closest('#pn-refresh')) { p.list = []; p.page = 0; load(); }
  });
  c.$('#pn-q').addEventListener('input', (e) => { p.q = e.target.value.trim().toLowerCase(); render(); });
  // vérifie s'il y a une nouvelle mise à jour peu après la connexion
  setTimeout(checkNew, 4000);
}

const short = (t) => String(t || '').replace(/^Star Citizen\s+/i, '');
const isPatch = (x) => /^Star Citizen Alpha\s+\d/i.test(x.title || '');

async function fetchPage(n) {
  const url = `${API}?${new URLSearchParams({ 'filter[title]': 'Star Citizen Alpha', 'page[size]': '10', 'page[number]': String(n) })}`;
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** Les mêmes notes existent parfois en double (canal Patch-Notes et Transmission) : on garde une seule version */
function merge(items) {
  for (const x of items.filter(isPatch)) {
    const i = p.list.findIndex((y) => y.title === x.title);
    const better = /Patch-Notes/i.test(x.rsi_url || '');
    if (i < 0) p.list.push(x); else if (better) p.list[i] = x;
  }
  p.list.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
}

async function load() {
  if (p.loading || p.page >= p.last) return;
  p.loading = true; p.error = '';
  render();
  try {
    const j = await fetchPage(p.page + 1);
    p.page = j.meta?.current_page || p.page + 1;
    p.last = j.meta?.last_page || p.page;
    merge(j.data || []);
  } catch (e) {
    p.error = e.message;
  }
  p.loading = false;
  render();
  markSeen();
}

function markSeen() {
  const top = p.list[0];
  if (!top || c.$('#tab-patchnotes').hidden) return;
  try { localStorage.setItem(SEEN_KEY, String(top.id)); } catch { /* indisponible */ }
  c.$('#patch-badge').hidden = true;
}

async function checkNew() {
  if (!c.state.user) { setTimeout(checkNew, 5000); return; }
  if (p.checked) return;
  p.checked = true;
  setTimeout(() => { p.checked = false; checkNew(); }, 6 * 3600 * 1000); // revérifie toutes les 6 h
  try {
    const j = await fetchPage(1);
    const latest = (j.data || []).filter(isPatch).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
    if (!latest) return;
    let seen = null;
    try { seen = localStorage.getItem(SEEN_KEY); } catch { /* indisponible */ }
    if (!seen) { try { localStorage.setItem(SEEN_KEY, String(latest.id)); } catch { /* indisponible */ } return; }
    if (String(latest.id) !== seen && Number(latest.id) > Number(seen)) {
      c.$('#patch-badge').hidden = false;
      c.toast(`🆕 Nouvelle mise à jour : ${short(latest.title)} — voir les patch notes`);
    }
  } catch { /* hors ligne */ }
}

export function open() {
  if (!p.list.length && !p.loading) load(); else { render(); markSeen(); }
}

/** Texte brut des notes -> HTML lisible (titres, listes, paragraphes) */
function format(text) {
  const { esc } = c;
  const lines = String(text || '').replace(/\\n/g, '\n').replace(/\r/g, '').split('\n')
    .map((l) => l.replace(/^(?:h[1-6]\s+)+/i, '').replace(/\s+/g, ' ').trim())
    .filter((l) => l && !/^h[1-6]$/i.test(l));
  let html = '';
  let inList = false;
  const close = () => { if (inList) { html += '</ul>'; inList = false; } };
  for (const l of lines) {
    const bullet = l.match(/^[-•*–]\s*(.+)$/);
    if (bullet) {
      if (!inList) { html += '<ul>'; inList = true; }
      html += `<li>${esc(bullet[1])}</li>`;
      continue;
    }
    close();
    const heading = l.length < 70 && !/[.!?:,]$/.test(l) && /^[A-ZÀ-Ý0-9]/.test(l) && l.split(' ').length <= 9;
    html += heading ? `<h4>${esc(l)}</h4>` : `<p>${esc(l)}</p>`;
  }
  close();
  return html;
}

export function render() {
  if (!c) return;
  const { $, esc, timeAgo } = c;
  const list = p.list.filter((x) => !p.q || x.title.toLowerCase().includes(p.q) || (x.translations?.en_EN || '').toLowerCase().includes(p.q));
  $('#pn-list').innerHTML = (list.length ? list.map((x, i) => {
    const isOpen = p.open === String(x.id) || (p.open === null && i === 0 && !p.q);
    const text = x.translations?.fr_FR && x.translations.fr_FR !== x.translations.en_EN ? x.translations.fr_FR : x.translations?.en_EN || '';
    return `<article class="patch ${isOpen ? 'open' : ''}">
      <button type="button" class="patch-head" data-patch="${x.id}" aria-expanded="${isOpen}">
        <span class="patch-title">${i === 0 && !p.q ? '<span class="patch-new">Dernière</span>' : ''}${esc(short(x.title))}</span>
        <span class="muted small">${x.created_at ? `${new Date(x.created_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })} · ${timeAgo(x.created_at)}` : ''}</span>
        <span class="chev" aria-hidden="true">▸</span>
      </button>
      ${isOpen ? `<div class="patch-body">${format(text) || '<p class="muted">Texte indisponible.</p>'}
        <p class="muted small">Notes officielles (en anglais) : <a href="${esc(c.safeUrl(x.rsi_url) || '#')}" target="_blank" rel="noopener">robertsspaceindustries.com</a></p></div>` : ''}
    </article>`;
  }).join('') : p.loading ? '' : `<p class="empty">${p.error ? `Impossible de charger les patch notes (${esc(p.error)}).` : 'Aucune note trouvée.'}</p>`)
    + (p.loading ? '<p class="empty">Chargement des notes de mise à jour…</p>' : '');
  $('#pn-more').hidden = p.loading || p.page >= p.last || !!p.q;
}
