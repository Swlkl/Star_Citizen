// =====================================================================
//  Outil de routes commerciales (données publiques UEX Corp)
//  Pour chaque marchandise : meilleur trajet achat → revente selon
//  la soute (SCU), le capital, le système, le point de départ et la légalité.
// =====================================================================
let c;
const UEX = 'https://api.uexcorp.uk/2.0';
const CACHE_KEY = 'uex-trade-cache-v1';
const TTL = 30 * 60 * 1000;
const t = { data: null, loading: false, routes: [] };

export function init(ctx) {
  c = ctx;
  const { $ } = c;
  ['#tr-scu', '#tr-capital'].forEach((s) => $(s).addEventListener('input', debounce(compute, 250)));
  ['#tr-system', '#tr-origin', '#tr-same', '#tr-illegal'].forEach((s) => $(s).addEventListener('change', () => { if (s === '#tr-system') fillOrigins(); compute(); }));
  $('#tr-ship').addEventListener('change', () => {
    const v = Number($('#tr-ship').value);
    if (v) { $('#tr-scu').value = String(v); compute(); }
  });
  $('#tr-refresh').addEventListener('click', () => load(true));
  $('#tr-body').addEventListener('click', (e) => {
    const b = e.target.closest('[data-route]');
    if (!b) return;
    const r = t.routes[Number(b.dataset.route)];
    if (!r) return;
    c.prefillTask({ task: `Cargo : ${r.name} ${short(r.buy.tn)} → ${short(r.sell.tn)}`, activity: 'Cargo / Commerce', amount: Math.round(r.profit), note: `${c.fmt(r.qty)} SCU · achat ${c.fmt(r.buy.price)} / vente ${c.fmt(r.sell.price)} aUEC par SCU` });
  });
}

const debounce = (fn, ms) => { let h; return () => { clearTimeout(h); h = setTimeout(fn, ms); }; };
const short = (name) => String(name || '').replace(/^(Admin|TDD|Commodity Shop|Trade Terminal)\s*-\s*/i, '');

async function uex(path) {
  const res = await fetch(`${UEX}/${path}`, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`UEX ${path} : HTTP ${res.status}`);
  const j = await res.json();
  if (j.status !== 'ok') throw new Error(`UEX ${path} : ${j.message || j.status}`);
  return j.data || [];
}

async function fetchData(force) {
  if (!force) {
    try {
      const cached = JSON.parse(localStorage.getItem(CACHE_KEY));
      if (cached && Date.now() - cached.at < TTL) return cached;
    } catch { /* indisponible */ }
  }
  const [commodities, prices] = await Promise.all([uex('commodities'), uex('commodities_prices_all')]);
  let terminals = [];
  try {
    const systems = (await uex('star_systems')).filter((s) => Number(s.is_available_live) === 1).slice(0, 6);
    const lists = await Promise.all(systems.map((s) => uex(`terminals?id_star_system=${s.id}`).catch(() => [])));
    terminals = lists.flat().map((x) => ({ id: x.id, system: x.star_system_name || '', place: x.space_station_name || x.city_name || x.outpost_name || x.moon_name || x.planet_name || '' }));
  } catch { /* sans systèmes */ }
  const data = {
    at: Date.now(),
    commodities: commodities.map((x) => ({ id: x.id, name: x.name, illegal: +x.is_illegal === 1 })),
    prices: prices.filter((p) => +p.price_buy > 0 || +p.price_sell > 0).map((p) => ({
      c: p.id_commodity, t: p.id_terminal, tn: p.terminal_name,
      buy: +p.price_buy || 0, sell: +p.price_sell || 0,
      stock: +p.scu_buy || +p.scu_buy_avg || 0, demand: +p.scu_sell || +p.scu_sell_avg || 0,
      at: p.date_modified,
    })),
    terminals,
  };
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(data)); } catch { /* trop gros */ }
  return data;
}

async function load(force = false) {
  const { $, esc } = c;
  if (t.loading) return;
  t.loading = true;
  $('#tr-status').textContent = 'Chargement des prix UEX…';
  try {
    t.data = await fetchData(force);
    t.term = new Map(t.data.terminals.map((x) => [x.id, x]));
    t.names = new Map(t.data.commodities.map((x) => [x.id, x]));
    const systems = [...new Set(t.data.terminals.map((x) => x.system).filter(Boolean))].sort();
    const sel = $('#tr-system');
    const cur = sel.value;
    sel.innerHTML = '<option value="all">Tous</option>' + systems.map((s) => `<option>${esc(s)}</option>`).join('');
    sel.value = systems.includes(cur) ? cur : 'all';
    fillOrigins();
    compute();
  } catch (e) {
    console.error(e);
    $('#tr-status').textContent = `Impossible de charger les prix UEX (${e.message}).`;
  }
  t.loading = false;
}

export function open() {
  if (!c) return;
  const { $, state, esc, fmt, me } = c;
  // vaisseaux de ma flotte avec soute
  const mine = (state.fleet || []).filter((r) => r.owner_id === state.user.id && Number(r.scu) > 0);
  const seen = new Set();
  $('#tr-ship').innerHTML = '<option value="">— choisir —</option>' + mine.filter((r) => !seen.has(r.ship_name) && seen.add(r.ship_name))
    .map((r) => `<option value="${r.scu}">${esc(r.ship_name)} (${fmt(r.scu)} SCU)</option>`).join('');
  if (!$('#tr-capital').value && me().balance > 0) $('#tr-capital').value = fmt(me().balance);
  if (!t.data) load(); else compute();
}

function fillOrigins() {
  const { $, esc } = c;
  if (!t.data) return;
  const sys = $('#tr-system').value;
  const ids = new Set(t.data.prices.filter((p) => p.buy > 0).map((p) => p.t));
  const list = [...ids].map((id) => {
    const p = t.data.prices.find((x) => x.t === id);
    return { id, name: short(p?.tn), system: t.term.get(id)?.system || '' };
  }).filter((x) => sys === 'all' || !x.system || x.system === sys).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  const cur = $('#tr-origin').value;
  $('#tr-origin').innerHTML = '<option value="">N\'importe où</option>' + list.map((x) => `<option value="${x.id}">${esc(x.name)}${x.system ? ' · ' + esc(x.system) : ''}</option>`).join('');
  $('#tr-origin').value = list.some((x) => String(x.id) === cur) ? cur : '';
}

function compute() {
  const { $, fmt, parseAmount, esc, timeAgo } = c;
  if (!t.data) return;
  const scu = Math.max(1, parseInt($('#tr-scu').value, 10) || 1);
  const capRaw = $('#tr-capital').value.trim();
  const capital = capRaw ? parseAmount(capRaw) : Infinity;
  const sys = $('#tr-system').value;
  const origin = Number($('#tr-origin').value) || null;
  const same = $('#tr-same').checked;
  const illegal = $('#tr-illegal').checked;
  const sysOf = (id) => t.term.get(id)?.system || '';
  const byC = new Map();
  for (const p of t.data.prices) {
    const o = byC.get(p.c) || { buys: [], sells: [] };
    if (p.buy > 0) o.buys.push(p);
    if (p.sell > 0) o.sells.push(p);
    byC.set(p.c, o);
  }
  const routes = [];
  for (const [cid, o] of byC) {
    const com = t.names.get(cid);
    if (!com || (!illegal && com.illegal) || !o.buys.length || !o.sells.length) continue;
    const local = [];
    for (const b of o.buys) {
      if (origin && b.t !== origin) continue;
      if (sys !== 'all' && sysOf(b.t) && sysOf(b.t) !== sys) continue;
      let best = null;
      for (const s of o.sells) {
        if (s.t === b.t) continue;
        if (sys !== 'all' && sysOf(s.t) && sysOf(s.t) !== sys) continue;
        if (same && sysOf(s.t) !== sysOf(b.t)) continue;
        const margin = s.sell - b.buy;
        if (margin <= 0) continue;
        let qty = scu;
        if (Number.isFinite(capital)) qty = Math.min(qty, Math.floor(capital / b.buy));
        if (b.stock > 0) qty = Math.min(qty, b.stock);
        if (s.demand > 0) qty = Math.min(qty, s.demand);
        if (qty <= 0) continue;
        const profit = qty * margin;
        if (!best || profit > best.profit) best = { name: com.name, illegal: com.illegal, buy: { ...b, price: b.buy }, sell: { ...s, price: s.sell }, margin, qty, profit, cost: qty * b.buy };
      }
      if (best) local.push(best);
    }
    local.sort((a, b) => b.profit - a.profit);
    routes.push(...local.slice(0, 2));
  }
  routes.sort((a, b) => b.profit - a.profit);
  t.routes = routes.slice(0, 40);
  const place = (p) => { const x = t.term.get(p.t); return [x?.place, x?.system].filter(Boolean).join(' · '); };
  const stale = (p) => p.at && (Date.now() / 1000 - p.at) > 3 * 86400;
  $('#tr-status').textContent = `${fmt(t.routes.length)} meilleures routes · soute ${fmt(scu)} SCU · capital ${Number.isFinite(capital) ? fmt(capital) + ' aUEC' : 'illimité'} · prix chargés ${timeAgo(new Date(t.data.at).toISOString())}`;
  $('#tr-body').innerHTML = t.routes.length ? t.routes.map((r, i) => `
    <tr>
      <td class="rank">${i + 1}</td>
      <td class="tr-name"><strong>${esc(r.name)}</strong>${r.illegal ? ' <span title="Illégal dans certaines juridictions">⚠</span>' : ''}</td>
      <td class="tr-buy" data-label="Acheter à"><strong>${esc(short(r.buy.tn))}</strong> <span class="muted">${fmt(r.buy.price)}</span><br><small class="muted">${esc(place(r.buy))}${r.buy.stock ? ` · stock ${fmt(r.buy.stock)}` : ''}${stale(r.buy) ? ' · ⏳ prix ancien' : ''}</small></td>
      <td class="tr-sell" data-label="Revendre à"><strong>${esc(short(r.sell.tn))}</strong> <span class="muted">${fmt(r.sell.price)}</span><br><small class="muted">${esc(place(r.sell))}${r.sell.demand ? ` · demande ${fmt(r.sell.demand)}` : ''}${stale(r.sell) ? ' · ⏳ prix ancien' : ''}</small></td>
      <td class="num">${fmt(r.margin)}</td>
      <td class="num tr-qty">${fmt(r.qty)} SCU<span class="tr-cost"> · mise ${fmt(r.cost)}</span></td>
      <td class="num">${fmt(r.cost)}</td>
      <td class="num strong tr-profit">${fmt(r.profit)}<br><small class="good">+${Math.round((r.profit / r.cost) * 100)} %</small></td>
      <td class="tr-act"><button type="button" class="btn btn-sm btn-ghost" data-route="${i}" title="Pré-remplir une tâche avec ce run">📝</button></td>
    </tr>`).join('') : '<tr><td colspan="9" class="empty">Aucune route rentable avec ces critères.</td></tr>';
}
