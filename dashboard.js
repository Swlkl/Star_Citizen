// =====================================================================
//  Version « tableau de bord » : comportements ajoutés par-dessus app.js
//  - pull-down buttons (menu « Nouveau » et menu du compte), au clavier et à la souris
//  - titre de la page courante dans la barre d'outils
//  - raccourci Ctrl/⌘ + B pour afficher/masquer le menu latéral
//  Ce fichier ne modifie aucune donnée : il déclenche les boutons existants.
// =====================================================================
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

// ---------------------------------------------------------------- pull-down buttons
let current = null;

const items = (menu) => $$('[role="menuitem"]', menu).filter((b) => !b.disabled && !b.hidden);

function close(restoreFocus = false) {
  if (!current) return;
  const { trigger, menu } = current;
  menu.hidden = true;
  trigger.setAttribute('aria-expanded', 'false');
  if (restoreFocus) trigger.focus();
  current = null;
}

function open(root, focusFirst) {
  close();
  const trigger = $('[aria-haspopup="menu"]', root);
  const menu = $('.pd-menu', root);
  menu.hidden = false;
  trigger.setAttribute('aria-expanded', 'true');
  current = { root, trigger, menu };
  if (focusFirst) items(menu)[0]?.focus();
}

document.addEventListener('click', (e) => {
  const root = e.target.closest('[data-pd]');
  if (root && e.target.closest('[aria-haspopup="menu"]')) {
    if (current?.root === root) close();
    else open(root, e.detail === 0);      // detail 0 = ouverture au clavier : on place le focus sur le 1er élément
    return;
  }
  const item = e.target.closest('.pd-menu [role="menuitem"]');
  if (item) {
    const action = item.dataset.action;
    close();
    if (action && actions[action]) actions[action]();
    return;
  }
  if (!e.target.closest('.pd-menu')) close();
});

document.addEventListener('keydown', (e) => {
  // Ctrl/⌘ + B : afficher / masquer le menu latéral
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'b' && !$('#app-view').hidden) {
    e.preventDefault();
    $('#menu-btn').click();
    return;
  }
  const trigger = e.target.closest?.('[data-pd] [aria-haspopup="menu"]');
  if (trigger && !current && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
    e.preventDefault();
    open(trigger.closest('[data-pd]'), true);
    return;
  }
  if (!current) return;
  const list = items(current.menu);
  const i = list.indexOf(document.activeElement);
  if (e.key === 'Escape') { e.preventDefault(); close(true); }
  else if (e.key === 'ArrowDown') { e.preventDefault(); list[(i + 1) % list.length]?.focus(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); list[(i - 1 + list.length) % list.length]?.focus(); }
  else if (e.key === 'Home') { e.preventDefault(); list[0]?.focus(); }
  else if (e.key === 'End') { e.preventDefault(); list[list.length - 1]?.focus(); }
  else if (e.key === 'Tab') close();
});

window.addEventListener('resize', () => close());

// ---------------------------------------------------------------- actions des menus
const go = (tab) => $(`.tab[data-tab="${tab}"]`)?.click();
const later = (fn, ms = 60) => setTimeout(fn, ms);

const actions = {
  'new-task': () => { go('today'); later(() => $('#gain-task')?.focus()); },
  'new-goal': () => {
    go('goals');
    if ($('#goal-create')?.hidden) $('#goal-new-btn')?.click();
    later(() => $('#goal-create')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  },
  'new-session': () => { go('sessions'); later(() => $('#ev-title')?.focus()); },
  'new-ship': () => $('#fleet-add-btn')?.click(),            // ouvre le profil sur la recherche de vaisseau
  'edit-profile': () => $('#me-btn')?.click(),               // le bouton d'origine (masqué) ouvre la fenêtre de profil
  'my-profile': () => {
    const id = $('#me-btn')?.dataset.me;
    if (!id) return go('profile');
    const el = document.createElement('span');               // profiles.js ouvre le profil de tout élément [data-profile]
    el.hidden = true; el.dataset.profile = id;
    document.body.append(el); el.click(); el.remove();
  },
};

// ---------------------------------------------------------------- compte : copie du pseudo et du grade rendus par app.js
const me = $('#me-btn');
function syncAccount() {
  const first = me.firstChild;
  const name = (first && first.nodeType === 3 ? first.textContent : me.textContent).trim();
  const initial = (name[0] || '?').toUpperCase();
  $('#acct-name').textContent = name;
  $('#acct-name-lg').textContent = name;
  $('#acct-avatar').textContent = initial;
  $('#acct-avatar-lg').textContent = initial;
  $('#acct-grade').innerHTML = $('.grade-badge', me)?.outerHTML || '';
  $('#account-btn').setAttribute('aria-label', `Mon compte : ${name}`);
}
new MutationObserver(syncAccount).observe(me, { childList: true, characterData: true, subtree: true });
syncAccount();

// ---------------------------------------------------------------- titre de la page courante
const nav = $('#main-nav');
const title = $('#page-title');
function syncTitle() {
  const active = $('.tab.active', nav);
  if (!active) return;
  title.textContent = $('.tab-label', active)?.textContent || active.textContent.trim();
  $$('.tab', nav).forEach((t) => (t === active ? t.setAttribute('aria-current', 'page') : t.removeAttribute('aria-current')));
}
new MutationObserver(syncTitle).observe(nav, { subtree: true, attributes: true, attributeFilter: ['class'] });
syncTitle();

// ---------------------------------------------------------------- première visite : toutes les sections du menu sont dépliées
try {
  if (!localStorage.getItem('dash-groups-v1')) {
    $$('.side-group').forEach((g) => { if ($('.side-sub', g).hidden) $('.side-group-btn', g).click(); });
    localStorage.setItem('dash-groups-v1', '1');
  }
} catch { /* stockage indisponible */ }
