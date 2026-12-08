// =====================================================================
//  Onglet Équipement — tous les objets du jeu (armures, armes, composants…)
//  Données : api.star-citizen.wiki (catalogue + filtres) et UEX Corp (prix)
// =====================================================================

const WIKI = 'https://api.star-citizen.wiki/api';
const UEX = 'https://api.uexcorp.uk/2.0';
const FILTERS_KEY = 'sc-items-filters-v2';
const PAGE_SIZE = 48;

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = new Intl.NumberFormat('fr-FR');
const fmt = (n) => nf.format(Math.round(n || 0));
function safeUrl(u) {
  try {
    const url = new URL(String(u || '').trim());
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
    return url.href.replace(/['"()\\\s<>]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0'));
  } catch { return ''; }
}

// Grandes catégories (regroupent les « types » du wiki)
const GROUPS = [
  { id: 'fps', label: 'Armes', icon: '🔫', test: (v) => /^WeaponPersonal$/.test(v) },
  { id: 'attach', label: 'Accessoires d\'armes', icon: '🔭', test: (v) => /^WeaponAttachment$/.test(v) },
  { id: 'armor', label: 'Armures', icon: '🛡', test: (v) => /^Char_Armor_|^Suit$/.test(v) },
  { id: 'clothing', label: 'Vêtements', icon: '👕', test: (v) => /^Char_Clothing_|^Char_Accessory_|^Char_Head_/.test(v) },
  { id: 'shipw', label: 'Armes de vaisseau', icon: '💥', test: (v) => /^(WeaponGun|WeaponDefensive|Missile|MissileLauncher|Bomb|BombLauncher|Turret|TurretBase|SpaceMine|GroundVehicleMissileLauncher|WeaponMount)$/.test(v) },
  { id: 'comp', label: 'Composants de vaisseau', icon: '⚙', test: (v) => /^(Shield|PowerPlant|Cooler|QuantumDrive|JumpDrive|Radar|LifeSupportGenerator|FuelTank|QuantumFuelTank|FuelIntake|ExternalFuelTank|EMP|QuantumInterdictionGenerator|SelfDestruct|FlightController|Armor|Battery|ManneuverThruster|MainThruster)$/.test(v) },
  { id: 'industry', label: 'Minage & salvage', icon: '⛏', test: (v) => /^(WeaponMining|MiningModifier|Module|SalvageHead|SalvageModifier|SalvageFillerStation|TractorBeam|TowingBeam|ToolArm|UtilityTurret)$/.test(v) },
  { id: 'tools', label: 'Outils & gadgets', icon: '🧰', test: (v) => /^(Gadget|Grenade|MobiGlas|RemovableChip|InventoryContainer)$/.test(v) },
  { id: 'consumable', label: 'Consommables', icon: '💊', test: (v) => /^(Food|Drink|FPS_Consumable|Bottle)$/.test(v) },
  { id: 'paint', label: 'Peintures', icon: '🎨', test: (v) => /^Paints$/.test(v) },
  { id: 'flair', label: 'Décorations', icon: '🖼', test: (v) => /^Flair_/.test(v) },
];
const OTHER = { id: 'other', label: 'Autres', icon: '📦' };
const groupOf = (type) => GROUPS.find((g) => g.test(type)) || OTHER;

const RARITY_COLORS = { Common: '#c9d6e3', Uncommon: '#3ddc97', Rare: '#39c6ff', Epic: '#b98cff', Legendary: '#ffb547' };
const GRADE_LABEL = { 1: 'A', 2: 'B', 3: 'C', 4: 'D', A: 'A', B: 'B', C: 'C', D: 'D' };

const st = {
  filters: null,
  group: 'fps',
  type: '',
  q: '',
  size: '', grade: '', klass: '', rarity: '', maker: '', subType: '',
  page: 1, items: [], total: 0, loading: false, reqId: 0,
  cache: new Map(),
};

// --------------------------------------------------------------- API
async function getJson(url) {
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function loadFilters() {
  try {
    const c = JSON.parse(localStorage.getItem(FILTERS_KEY));
    if (c && Date.now() - c.at < 24 * 3600 * 1000 && Array.isArray(c.f?.type)) return c.f;
  } catch { /* indisponible */ }
  const raw = await getJson(`${WIKI}/items/filters`);
  // le wiki renvoie { filters: { type: [...], size: [...], ... } }
  const f = raw.filters || raw.data?.filters || raw.data || raw;
  if (!Array.isArray(f?.type)) throw new Error('format des filtres inattendu');
  try { localStorage.setItem(FILTERS_KEY, JSON.stringify({ at: Date.now(), f })); } catch { /* plein */ }
  return f;
}
const opts = (key) => (st.filters?.[key] || []).filter((o) => o && o.value !== null && o.value !== '' && o.label !== 'Unknown');

function groupTypes(gid) {
  const all = opts('type');
  return gid === 'other' ? all.filter((o) => !GROUPS.some((g) => g.test(o.value))) : all.filter((o) => (GROUPS.find((g) => g.id === gid) || OTHER).test?.(o.value));
}

function queryUrl(page) {
  const p = new URLSearchParams();
  const types = st.type ? [st.type] : (st.q && st.group === 'all' ? [] : groupTypes(st.group).map((o) => o.value));
  if (st.group !== 'all' && types.length) p.set('filter[type]', types.join(','));
  if (st.q) p.set('filter[name]', st.q);
  if (st.size) p.set('filter[size]', st.size);
  if (st.grade) p.set('filter[grade]', st.grade);
  if (st.klass) p.set('filter[class]', st.klass);
  if (st.rarity) p.set('filter[rarity]', st.rarity);
  if (st.maker) p.set('filter[manufacturer]', st.maker);
  if (st.subType) p.set('filter[sub_type]', st.subType);
  p.set('page[size]', PAGE_SIZE);
  p.set('page[number]', page);
  return `${WIKI}/items?${p}`;
}

async function fetchPage(page) {
  const url = queryUrl(page);
  if (st.cache.has(url)) return st.cache.get(url);
  const json = await getJson(url);
  const out = { items: (json.data || []).map(slim), total: json.meta?.total ?? (json.data || []).length, last: json.meta?.last_page ?? 1 };
  st.cache.set(url, out);
  return out;
}

/** Description du jeu : retire les artefacts et sépare la fiche technique (« Clé : valeur ») du texte */
function cleanDesc(raw) {
  const text = String(raw || '').replace(/__NEWLINE_\d+__/g, ' ').replace(/\\n/g, '\n').replace(/\r/g, '');
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const stats = [];
  const lore = [];
  for (const l of lines) {
    const m = l.match(/^([^:]{2,40}?)\s*:\s*(.+)$/);
    if (m && !/[.!?]$/.test(m[1]) && m[2].length < 90) stats.push([m[1], m[2]]); else lore.push(l);
  }
  return { lore: lore.join('\n'), stats };
}

function slim(i) {
  const d = cleanDesc(pickLang(i.description));
  return {
    desc: d.lore,
    uuid: i.uuid,
    slug: i.slug,
    name: i.name,
    type: i.type, typeLabel: i.type_label || i.type,
    subType: i.sub_type_label && i.sub_type_label !== 'Undefined' ? i.sub_type_label : '',
    classification: i.classification_label || '',
    size: i.size, grade: GRADE_LABEL[i.grade] || i.grade || '',
    klass: i.class || '', rarity: i.rarity || '',
    maker: i.manufacturer?.name && i.manufacturer.name !== 'Unknown' ? i.manufacturer.name : '',
    thumb: i.images?.[0]?.thumbnail_url || i.images?.[0]?.original_url || '',
    price: Math.min(...((i.uex_prices?.purchase || []).map((p) => +p.price_buy).filter((n) => n > 0)), Infinity),
  };
}

// --------------------------------------------------------------- rendu
function renderGroups() {
  const counts = new Map();
  for (const o of opts('type')) { const g = groupOf(o.value).id; counts.set(g, (counts.get(g) || 0) + (o.count || 0)); }
  $('#eq-groups').innerHTML = [...GROUPS, OTHER, { id: 'all', label: 'Tout', icon: '🔎' }].map((g) => `
    <button type="button" class="eq-group ${st.group === g.id ? 'active' : ''}" data-group="${g.id}">
      <span class="eq-gicon">${g.icon}</span><span>${esc(g.label)}</span>${counts.get(g.id) ? `<small>${fmt(counts.get(g.id))}</small>` : ''}
    </button>`).join('');
}

function renderTypeChips() {
  const types = st.group === 'all' ? [] : groupTypes(st.group).sort((a, b) => (b.count || 0) - (a.count || 0));
  $('#eq-types').innerHTML = types.length > 1 ? [`<button type="button" class="role-chip ${!st.type ? 'active' : ''}" data-type="">Tous <b>${fmt(types.reduce((t, o) => t + (o.count || 0), 0))}</b></button>`,
    ...types.map((o) => `<button type="button" class="role-chip ${st.type === o.value ? 'active' : ''}" data-type="${esc(o.value)}">${esc(o.label)} <b>${fmt(o.count || 0)}</b></button>`)].join('') : '';
}

function fillSelect(sel, key, first, map = (o) => o.label) {
  const el = $(sel);
  const cur = el.value;
  el.innerHTML = `<option value="">${first}</option>` + opts(key).map((o) => `<option value="${esc(o.value)}">${esc(map(o))}${o.count ? ` (${fmt(o.count)})` : ''}</option>`).join('');
  el.value = cur;
}

function card(i) {
  const thumb = safeUrl(i.thumb);
  const rc = RARITY_COLORS[i.rarity];
  return `
    <button type="button" class="eq-card" data-uuid="${esc(i.uuid)}">
      <div class="eq-img">${thumb ? `<img src="${esc(thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span>${groupOf(i.type).icon}</span>`}
        ${i.size != null && i.size !== '' ? `<span class="eq-size" title="Taille">S${esc(i.size)}</span>` : ''}</div>
      <div class="eq-body">
        <div class="ship-card-maker">${esc(i.maker || '—')}</div>
        <div class="eq-name">${esc(i.name)}</div>
        <div class="eq-tags">
          <span class="chip">${esc(i.typeLabel)}</span>
          ${i.subType ? `<span class="chip">${esc(i.subType)}</span>` : ''}
          ${i.grade && i.grade !== 'A' || i.klass ? `<span class="chip">${i.klass ? esc(i.klass) + ' ' : ''}${i.grade ? 'Grade ' + esc(i.grade) : ''}</span>` : ''}
          ${rc ? `<span class="chip" style="color:${rc};border-color:${rc}55">${esc(i.rarity)}</span>` : ''}
        </div>
        ${i.desc ? `<p class="eq-desc-short">${esc(i.desc)}</p>` : ''}
        ${Number.isFinite(i.price) ? `<div class="ship-card-price">${fmt(i.price)} <small>aUEC</small></div>` : ''}
      </div>
    </button>`;
}

function renderList() {
  const grid = $('#eq-grid');
  $('#eq-count').textContent = st.loading && !st.items.length ? 'Recherche…' : `${fmt(st.total)} objet${st.total > 1 ? 's' : ''}`;
  grid.innerHTML = st.items.length ? st.items.map(card).join('')
    : st.loading ? '<p class="empty">Chargement…</p>' : '<p class="empty">Aucun objet ne correspond à ces critères.</p>';
  $('#eq-more').hidden = st.items.length >= st.total || st.loading;
}

async function search(reset = true) {
  const id = ++st.reqId;
  if (reset) { st.page = 1; st.items = []; }
  st.loading = true;
  renderList();
  try {
    const r = await fetchPage(st.page);
    if (id !== st.reqId) return;
    st.items = reset ? r.items : st.items.concat(r.items);
    st.total = r.total;
  } catch (e) {
    if (id !== st.reqId) return;
    console.error(e);
    $('#eq-grid').innerHTML = `<p class="empty">Impossible de charger les objets (${esc(e.message)}). Réessaie dans un moment.</p>`;
    st.loading = false;
    return;
  }
  st.loading = false;
  renderList();
}

// --------------------------------------------------------------- fiche détaillée
const pickLang = (d) => {
  if (!d) return '';
  if (typeof d === 'string') return d;
  const k = Object.keys(d);
  return d[k.find((x) => /fr/i.test(x))] || d[k.find((x) => /en/i.test(x))] || d[k[0]] || '';
};

function statsTable(item) {
  const rows = [];
  const dd = item.description_data;
  if (Array.isArray(dd)) dd.forEach((x) => x && (x.name || x.key) && rows.push([x.name || x.key, x.value]));
  else if (dd && typeof dd === 'object') Object.entries(dd).forEach(([k, v]) => rows.push([k, typeof v === 'object' ? JSON.stringify(v) : v]));
  const dim = item.dimension;
  if (item.size != null) rows.push(['Taille', `S${item.size}`]);
  if (item.grade) rows.push(['Grade', GRADE_LABEL[item.grade] || item.grade]);
  if (item.class) rows.push(['Classe', item.class]);
  if (item.mass) rows.push(['Masse', `${fmt(item.mass)} kg`]);
  if (dim?.volume) rows.push(['Volume', `${dim.volume} SCU`]);
  if (item.classification_label) rows.push(['Classification', item.classification_label]);
  return rows.length ? `<table class="table compact eq-stats"><tbody>${rows.map(([k, v]) => `<tr><td class="muted">${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</tbody></table>` : '';
}

async function openItem(uuid) {
  const m = $('#eq-modal');
  const box = $('#eq-detail');
  m.hidden = false;
  document.body.classList.add('modal-open');
  box.innerHTML = '<p class="empty">Chargement de la fiche…</p>';
  let item;
  try {
    const j = await getJson(`${WIKI}/items/${encodeURIComponent(uuid)}?include=shops`);
    item = j.data || j;
  } catch (e) {
    box.innerHTML = `<p class="empty">Fiche indisponible (${esc(e.message)}).</p>`;
    return;
  }
  const img = safeUrl(item.images?.[0]?.original_url || item.images?.[0]?.thumbnail_url);
  const gallery = (item.images || []).slice(1, 6).map((x) => safeUrl(x.thumbnail_url)).filter(Boolean);
  const cd = cleanDesc(pickLang(item.description));
  const desc = cd.lore;
  const hasData = Array.isArray(item.description_data) ? item.description_data.length : item.description_data && Object.keys(item.description_data).length;
  box.innerHTML = `
    <div class="eq-detail-head">
      ${img ? `<img class="eq-hero" src="${esc(img)}" alt="" referrerpolicy="no-referrer">` : ''}
      <div>
        <div class="ship-card-maker">${esc(item.manufacturer?.name || '')}</div>
        <h2 class="detail-title">${esc(item.name)}</h2>
        <div class="eq-tags">
          <span class="chip">${esc(item.type_label || item.type)}</span>
          ${item.sub_type_label && item.sub_type_label !== 'Undefined' ? `<span class="chip">${esc(item.sub_type_label)}</span>` : ''}
          ${item.rarity ? `<span class="chip" style="color:${RARITY_COLORS[item.rarity] || 'inherit'}">${esc(item.rarity)}</span>` : ''}
        </div>
        ${gallery.length ? `<div class="eq-gallery">${gallery.map((u) => `<img src="${esc(u)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-hero="${esc(u)}">`).join('')}</div>` : ''}
      </div>
    </div>
    <h3>Description</h3>
    ${desc ? `<p class="eq-desc">${esc(desc).replace(/\n/g, '<br>')}</p>` : '<p class="muted small">Le jeu ne donne pas de description pour cet objet.</p>'}
    ${!hasData && cd.stats.length ? `<table class="table compact eq-stats"><tbody>${cd.stats.map(([k, v]) => `<tr><td class="muted">${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</tbody></table>` : ''}
    <div class="detail-grid">
      <div><h3>Caractéristiques</h3>${statsTable(item) || '<p class="muted small">Pas de caractéristiques détaillées.</p>'}</div>
      <div><h3>Où l'acheter</h3><div id="eq-prices"><p class="muted small">Recherche des prix…</p></div></div>
    </div>
    <p class="muted small">Sources : <a href="${esc(safeUrl(item.web_url) || 'https://starcitizen.tools')}" target="_blank" rel="noopener">Star Citizen Wiki</a> · prix UEX Corp${item.version ? ` · version ${esc(item.version)}` : ''}</p>`;

  // prix : UEX (par uuid), sinon magasins du wiki
  let rows = [];
  try {
    const j = await getJson(`${UEX}/items_prices?uuid=${encodeURIComponent(uuid)}`);
    rows = (j.data || []).map((p) => ({
      where: p.terminal_name,
      place: [p.space_station_name || p.city_name || p.outpost_name || p.poi_name || p.moon_name || p.planet_name, p.star_system_name].filter(Boolean).join(' · '),
      buy: +p.price_buy || 0, sell: +p.price_sell || 0, at: p.date_modified,
    })).filter((r) => r.buy || r.sell);
  } catch { /* on tente le wiki */ }
  if (!rows.length && Array.isArray(item.shops)) {
    rows = item.shops.map((s) => ({ where: s.name || s.shop_name, place: s.position || s.location || '', buy: +(s.items?.[0]?.price_calculated || s.price || s.base_price || 0), sell: 0 })).filter((r) => r.where);
  }
  rows.sort((a, b) => (a.buy || Infinity) - (b.buy || Infinity));
  const pbox = $('#eq-prices');
  if (!pbox) return;
  pbox.innerHTML = rows.length ? `<table class="table compact"><thead><tr><th>Magasin</th><th class="num">Achat</th><th class="num">Revente</th></tr></thead><tbody>${rows.slice(0, 20).map((r, i) => `
    <tr><td><strong>${esc(r.where)}</strong>${i === 0 && r.buy ? ' <span class="best-tag">Moins cher</span>' : ''}<br><small class="muted">${esc(r.place)}</small></td>
    <td class="num">${r.buy ? fmt(r.buy) : '—'}</td><td class="num">${r.sell ? fmt(r.sell) : '—'}</td></tr>`).join('')}</tbody></table>`
    : '<p class="muted small">Aucun magasin connu : objet à looter, de récompense, ou pas encore relevé sur UEX.</p>';
}

function closeItem() {
  $('#eq-modal').hidden = true;
  if ($('#profile-modal').hidden && $('#amount-modal').hidden) document.body.classList.remove('modal-open');
}

// --------------------------------------------------------------- init
let ready = false;
export async function openEquipment() {
  if (ready) return;
  ready = true;
  $('#eq-grid').innerHTML = '<p class="empty">Chargement du catalogue…</p>';
  try {
    st.filters = await loadFilters();
  } catch (e) {
    ready = false;
    $('#eq-grid').innerHTML = `<p class="empty">Impossible de charger le catalogue (${esc(e.message)}).</p>`;
    return;
  }
  fillSelect('#eq-size', 'size', 'Toutes tailles', (o) => `Taille ${o.label}`);
  fillSelect('#eq-grade', 'grade', 'Tous grades', (o) => `Grade ${GRADE_LABEL[o.label] || o.label}`);
  fillSelect('#eq-class', 'class', 'Toutes classes');
  fillSelect('#eq-rarity', 'rarity', 'Toutes raretés');
  fillSelect('#eq-maker', 'manufacturer', 'Tous fabricants');
  fillSelect('#eq-subtype', 'sub_type', 'Tous sous-types');
  renderGroups();
  renderTypeChips();
  search();
}

let qTimer;
$('#eq-q').addEventListener('input', (e) => {
  clearTimeout(qTimer);
  qTimer = setTimeout(() => { st.q = e.target.value.trim(); search(); }, 400);
});
[['#eq-size', 'size'], ['#eq-grade', 'grade'], ['#eq-class', 'klass'], ['#eq-rarity', 'rarity'], ['#eq-maker', 'maker'], ['#eq-subtype', 'subType']].forEach(([sel, key]) =>
  $(sel).addEventListener('change', (e) => { st[key] = e.target.value; search(); }));
$('#eq-reset').addEventListener('click', () => {
  Object.assign(st, { q: '', size: '', grade: '', klass: '', rarity: '', maker: '', subType: '', type: '' });
  ['#eq-q', '#eq-size', '#eq-grade', '#eq-class', '#eq-rarity', '#eq-maker', '#eq-subtype'].forEach((s) => { $(s).value = ''; });
  renderTypeChips();
  search();
});
$('#eq-groups').addEventListener('click', (e) => {
  const b = e.target.closest('[data-group]');
  if (!b) return;
  st.group = b.dataset.group;
  st.type = '';
  renderGroups();
  renderTypeChips();
  search();
});
$('#eq-types').addEventListener('click', (e) => {
  const b = e.target.closest('[data-type]');
  if (!b) return;
  st.type = b.dataset.type;
  renderTypeChips();
  search();
});
$('#eq-more').addEventListener('click', () => { st.page++; search(false); });
$('#eq-grid').addEventListener('click', (e) => {
  const c = e.target.closest('[data-uuid]');
  if (c) openItem(c.dataset.uuid);
});
$('#eq-close').addEventListener('click', closeItem);
$('#eq-modal').addEventListener('click', (e) => {
  if (e.target.id === 'eq-modal') closeItem();
  const t = e.target.closest('[data-hero]');
  if (t) { const h = $('.eq-hero'); if (h) h.src = t.dataset.hero; }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#eq-modal').hidden) closeItem(); });
// image qui ne charge pas -> icône
document.addEventListener('error', (e) => {
  const img = e.target;
  if (img instanceof HTMLImageElement && img.closest('#eq-grid .eq-img')) img.replaceWith(Object.assign(document.createElement('span'), { textContent: '📦' }));
}, true);
