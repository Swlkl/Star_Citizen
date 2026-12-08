// =====================================================================
//  Catalogue des vaisseaux — données UEX Corp (publiques, sans clé)
//  vehicles + vehicles_purchases_prices_all + vehicles_rentals_prices_all
// =====================================================================

const UEX = 'https://api.uexcorp.uk/2.0';
const CACHE_KEY = 'uex-ships-cache-v2';
const CACHE_TTL = 12 * 60 * 60 * 1000; // 12 h

// Location : prix UEX = 1 jour ; remise en jeu de 10 % sur 3 jours et 25 % sur 7 jours
export const RENT_DAYS = [
  { days: 1, label: '1 jour', factor: 1 },
  { days: 3, label: '3 jours', factor: 3 * 0.9 },
  { days: 7, label: '1 semaine', factor: 7 * 0.75 },
];

// Drapeaux UEX -> rôle affiché
const ROLES = {
  is_cargo: 'Cargo',
  is_mining: 'Minage',
  is_salvage: 'Salvage',
  is_military: 'Combat',
  is_bomber: 'Bombardier',
  is_interdiction: 'Interdiction',
  is_stealth: 'Furtif',
  is_boarding: 'Abordage',
  is_emp: 'EMP',
  is_exploration: 'Exploration',
  is_scanning: 'Scan',
  is_science: 'Science',
  is_research: 'Science',
  is_datarunner: 'Data',
  is_passenger: 'Passagers',
  is_medical: 'Médical',
  is_racing: 'Course',
  is_refinery: 'Raffinerie',
  is_refuel: 'Ravitaillement',
  is_repair: 'Réparation',
  is_construction: 'Construction',
  is_carrier: 'Porte-vaisseaux',
  is_industrial: 'Industriel',
  is_starter: 'Débutant',
  is_ground_vehicle: 'Véhicule terrestre',
};

async function uex(path) {
  const res = await fetch(`${UEX}/${path}`, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`UEX ${path} : HTTP ${res.status}`);
  const json = await res.json();
  if (json.status !== 'ok') throw new Error(`UEX ${path} : ${json.message || json.status}`);
  return json.data || [];
}

function readCache() {
  try {
    const c = JSON.parse(localStorage.getItem(CACHE_KEY));
    if (c && Date.now() - c.at < CACHE_TTL) return c.ships;
  } catch { /* indisponible */ }
  return null;
}
function writeCache(ships) {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), ships })); } catch { /* trop gros */ }
}

async function fetchShips() {
  const cached = readCache();
  if (cached) return cached;

  const [vehicles, prices, rentals] = await Promise.all([
    uex('vehicles'),
    uex('vehicles_purchases_prices_all').catch(() => []),
    uex('vehicles_rentals_prices_all').catch(() => []),
  ]);

  // prix en jeu par vaisseau (achat et location)
  const group = (rows, field) => {
    const map = new Map();
    for (const p of rows) {
      const price = +p[field];
      if (!(price > 0)) continue;
      const list = map.get(p.id_vehicle) || [];
      list.push({ price, where: p.terminal_name });
      map.set(p.id_vehicle, list);
    }
    return map;
  };
  const byVehicle = group(prices, 'price_buy');
  const byRental = group(rentals, 'price_rent');

  const ships = vehicles
    .filter((v) => +v.is_spaceship === 1 || +v.is_ground_vehicle === 1 || (v.is_spaceship == null && v.is_ground_vehicle == null))
    .map((v) => {
      const buy = (byVehicle.get(v.id) || []).sort((a, b) => a.price - b.price);
      const rent = (byRental.get(v.id) || []).sort((a, b) => a.price - b.price);
      const roles = [...new Set(Object.entries(ROLES).filter(([k]) => +v[k] === 1).map(([, label]) => label))];
      const maker = v.company_name || '';
      const name = v.name || v.name_full || '';
      return {
        id: v.id,
        name,
        full: v.name_full || (maker && !name.startsWith(maker) ? `${maker} ${name}` : name),
        maker,
        photo: v.url_photo || '',
        roles: roles.length ? roles : ['Autre'],
        scu: +v.scu || 0,
        crew: v.crew || '',
        concept: +v.is_concept === 1,
        price: buy[0]?.price || null,
        where: buy[0]?.where || '',
        shops: buy.length,
        rent: rent[0]?.price || null,
        rentWhere: rent[0]?.where || '',
        rentShops: rent.length,
      };
    })
    .sort((a, b) => a.full.localeCompare(b.full, 'fr'));

  writeCache(ships);
  return ships;
}

let shipsPromise = null;
export function loadShips() {
  if (!shipsPromise) shipsPromise = fetchShips().catch((e) => { shipsPromise = null; throw e; });
  return shipsPromise;
}

/** Prix affiché selon le mode : achat, ou location (prix pour 1 jour) */
export const priceOf = (s, mode) => (mode === 'rent' ? s.rent : s.price);

/** Filtre + tri. f = { q, maker, role, min, max, available, sort, mode } */
export function filterShips(ships, f) {
  const q = (f.q || '').trim().toLowerCase();
  const pr = (s) => priceOf(s, f.mode);
  let out = ships.filter((s) => {
    if (q && !`${s.full} ${s.maker}`.toLowerCase().includes(q)) return false;
    if (f.maker && s.maker !== f.maker) return false;
    if (f.role && !s.roles.includes(f.role)) return false;
    if (f.available && !pr(s)) return false;
    if (f.min && (!pr(s) || pr(s) < f.min)) return false;
    if (f.max && (!pr(s) || pr(s) > f.max)) return false;
    if (f.scu && f.scu !== '0') {
      const [lo, hi] = String(f.scu).split('-').map(Number);
      if (s.scu < lo || (hi && s.scu > hi)) return false;
    }
    return true;
  });
  const byPrice = (dir) => (a, b) => {
    if (!pr(a) && !pr(b)) return a.full.localeCompare(b.full, 'fr');
    if (!pr(a)) return 1;
    if (!pr(b)) return -1;
    return dir * (pr(a) - pr(b));
  };
  if (f.sort === 'price-asc') out = out.sort(byPrice(1));
  else if (f.sort === 'price-desc') out = out.sort(byPrice(-1));
  else if (f.sort === 'scu-desc') out = out.sort((a, b) => b.scu - a.scu || a.full.localeCompare(b.full, 'fr'));
  else if (f.sort === 'scu-asc') out = out.sort((a, b) => (a.scu || Infinity) - (b.scu || Infinity) || a.full.localeCompare(b.full, 'fr'));
  else out = out.sort((a, b) => a.full.localeCompare(b.full, 'fr'));
  return out;
}

export function shipFacets(ships) {
  const makers = [...new Set(ships.map((s) => s.maker).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fr'));
  const roles = [...new Set(ships.flatMap((s) => s.roles))].sort((a, b) => a.localeCompare(b, 'fr'));
  return { makers, roles };
}
