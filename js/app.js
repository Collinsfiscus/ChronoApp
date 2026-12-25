/**
 * app.js — boot, routing, and the one place the DOM is swapped.
 */

import { el, clear, append, toast, icon } from './ui.js';
import { loadCatalog, loadState, subscribe, flush } from './store.js';
import { ownView, wantView } from './views/collection.js';
import { wearView, statsView } from './views/insights.js';
import { detailView } from './views/detail.js';
import { settingsView } from './views/settings.js';
import { openImport } from './views/importView.js';

const viewRoot = document.getElementById('view');
const tabsRoot = document.getElementById('tabs');
const fab = document.getElementById('fab');

/** Scratch state that should survive a re-render but not a reload. */
const uiState = { sort: 'recent', query: '', wantSort: 'recent' };

const ROUTES = [
  { re: /^#\/own\/?$/,            tab: 'own',   render: ownView },
  { re: /^#\/want\/?$/,           tab: 'want',  render: wantView },
  { re: /^#\/wear\/?$/,           tab: 'wear',  render: wearView },
  { re: /^#\/stats\/?$/,          tab: 'stats', render: statsView },
  { re: /^#\/settings\/?$/,       tab: null,    render: settingsView },
  { re: /^#\/watch\/([^/]+)\/?$/, tab: null,    render: detailView, params: ['id'] },
];

function navigate(hash) {
  if (location.hash === hash) render();
  else location.hash = hash;
}

function currentRoute() {
  const hash = location.hash || '#/own';
  for (const route of ROUTES) {
    const m = route.re.exec(hash);
    if (!m) continue;
    const params = {};
    (route.params || []).forEach((name, i) => {
      params[name] = decodeURIComponent(m[i + 1]);
    });
    return { route, params };
  }
  return { route: ROUTES[0], params: {} };
}

let renderToken = 0;

function render() {
  const token = ++renderToken;
  const { route, params } = currentRoute();

  // Highlight the active tab.
  tabsRoot.querySelectorAll('.tab').forEach((tab) => {
    tab.classList.toggle('is-active', tab.dataset.tab === route.tab);
    if (tab.dataset.tab === route.tab) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  });

  // The add button is for collection screens, not for settings or a detail page.
  fab.style.display = route.tab ? '' : 'none';

  let node;
  try {
    node = route.render({
      navigate,
      params,
      state: uiState,
      rerender: () => {
        if (token === renderToken) render();
      },
    });
  } catch (err) {
    console.error('View failed to render', err);
    node = el('div.empty', {}, [
      el('h2', { text: 'Something went wrong drawing this page' }),
      el('p', { text: err.message }),
      el('button.btn', { type: 'button', text: 'Back to your collection', onclick: () => navigate('#/own') }),
    ]);
  }

  if (token !== renderToken) return;
  clear(viewRoot);
  append(viewRoot, node);
  viewRoot.scrollTop = 0;
  window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
}

/* ------------------------------------------------------------------ *
 * Boot
 * ------------------------------------------------------------------ */

async function boot() {
  clear(viewRoot);
  append(viewRoot, el('div.loading-block', {}, [el('span.spin'), 'Opening your collection…']));

  // The catalog is a nicety (it enriches imports); the collection is not.
  // Failing to load the former must never block the app.
  const [stateResult, catalogResult] = await Promise.allSettled([loadState(), loadCatalog()]);

  if (stateResult.status === 'rejected') {
    clear(viewRoot);
    append(viewRoot, el('div.empty', {}, [
      el('h2', { text: 'Your collection could not be opened' }),
      el('p', { text: String(stateResult.reason?.message || stateResult.reason) }),
      el('p.hint', { text: 'Private browsing windows often block local storage. Try a normal window.' }),
    ]));
    return;
  }

  if (catalogResult.status === 'rejected') {
    console.warn('Reference catalog unavailable', catalogResult.reason);
  }

  // Add a Settings entry to the tab bar once we know the app works.
  tabsRoot.append(
    el('a.tab', { href: '#/settings', 'data-tab': 'settings', 'aria-label': 'Settings' }, [icon('cog')])
  );

  render();
  handleShareTarget();
}

/* ------------------------------------------------------------------ *
 * Wiring
 * ------------------------------------------------------------------ */

window.addEventListener('hashchange', () => {
  // A dialog left open across a route change (browser Back, a shortcut, a
  // shared link) would float over the wrong page. Dismiss it first.
  const scrim = document.querySelector('#modal-root .scrim');
  if (scrim) {
    scrim.remove();
    document.body.style.overflow = '';
  }
  render();
});

window.addEventListener('chrono:navigate', (e) => {
  const hash = e.detail?.hash;
  if (hash) navigate(hash);
  else render();
});

window.addEventListener('chrono:save-error', () => {
  toast('Could not save to this device. Your browser may be out of space.', { bad: true });
});

// Re-render on any store change so every view stays in step.
subscribe(() => render());

fab.addEventListener('click', () => {
  const onWant = (location.hash || '').startsWith('#/want');
  openImport({ status: onWant ? 'wishlist' : 'owned' });
});

// Flush pending writes when the page goes away.
window.addEventListener('pagehide', () => { flush().catch(() => {}); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flush().catch(() => {});
});

/**
 * Android share target and ?url= deep links: opening the app with a link
 * drops you straight into the importer with it filled in.
 */
function handleShareTarget() {
  const params = new URLSearchParams(location.search);
  const shared = params.get('url') || params.get('text') || params.get('share');
  if (!shared) return;

  history.replaceState(null, '', location.pathname + location.hash);
  openImport({ status: 'owned' });

  requestAnimationFrame(() => {
    const box = document.querySelector('.sheet input[name="url"]');
    if (box instanceof HTMLInputElement) {
      box.value = shared.trim();
      box.focus();
    }
  });
}

/* Offline support. Harmless if it fails (e.g. opened from file://). */
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  });
}

boot();
