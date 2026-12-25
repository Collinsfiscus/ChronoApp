/**
 * collection.js — the Own and Want grids.
 *
 * This is the heart of the app, so it leads with the collection's own story:
 * how long you have been collecting, how many watches, what they are worth.
 */

import {
  el, icon, money, signedMoney, monthYear, dialMark, append, toast, debounce,
} from '../ui.js';
import {
  getOwned, getWishlist, getSold, specFor, currentValue, collectionStats,
  photoUrl, getSettings, displayName,
} from '../store.js';
import { openImport } from './importView.js';

/* ------------------------------------------------------------------ *
 * Cards
 * ------------------------------------------------------------------ */

export function watchCard(item, { onOpen }) {
  const spec = specFor(item) || {};
  const currency = getSettings().currency || 'USD';
  const value = currentValue(item);
  const gain = value != null && item.purchasePrice != null ? value - item.purchasePrice : null;

  const media = el('div.wcard-media', {}, dialMark(spec.brand));

  // Photos live in IndexedDB, so fill them in once they arrive.
  if (item.coverPhotoId) {
    photoUrl(item.coverPhotoId).then((url) => {
      if (!url) return;
      media.replaceChildren(el('img', { src: url, alt: '', loading: 'lazy' }));
    });
  } else if (item.remoteImageUrl && getSettings().showRemoteImages) {
    const img = el('img', { src: item.remoteImageUrl, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
    img.addEventListener('load', () => media.replaceChildren(img));
    img.addEventListener('error', () => {});
  }

  if (item.acquisition === 'gift' || item.acquisition === 'inherited') {
    media.append(el('div.pip', {}, [icon('gift'), item.acquisition === 'gift' ? 'Gift' : 'Inherited']));
  }
  if (item.status === 'sold') {
    media.append(el('div.pip', {}, [icon('sold'), 'Sold']));
  }

  const card = el('button.wcard', {
    type: 'button',
    'aria-label': `Open ${displayName(item)}`,
    onclick: () => onOpen(item.id),
  }, [
    media,
    el('div.wcard-body', {}, [
      el('div.wcard-brand', { text: spec.brand || 'Unbranded' }),
      el('div.wcard-model', { text: spec.model || item.sourceTitle || 'Untitled watch' }),
      spec.reference && el('div.wcard-ref', { text: spec.reference }),
      el('div.wcard-foot', {}, [
        el('span.wcard-value', { text: money(value, currency, { compact: true }) }),
        gain != null && gain !== 0
          ? el('span', { class: `wcard-delta ${gain > 0 ? 'up' : 'down'}`, text: signedMoney(gain, currency) })
          : null,
      ]),
    ]),
  ]);

  return card;
}

/* ------------------------------------------------------------------ *
 * Sorting and filtering
 * ------------------------------------------------------------------ */

const SORTS = {
  recent: { label: 'Recently added', fn: (a, b) => String(b.createdAt).localeCompare(String(a.createdAt)) },
  value: { label: 'Value', fn: (a, b) => (currentValue(b) ?? -1) - (currentValue(a) ?? -1) },
  brand: { label: 'Brand', fn: (a, b) => (specFor(a)?.brand || '').localeCompare(specFor(b)?.brand || '') },
  acquired: { label: 'Date acquired', fn: (a, b) => String(b.purchaseDate || '').localeCompare(String(a.purchaseDate || '')) },
  worn: { label: 'Most worn', fn: (a, b) => b.wears.length - a.wears.length },
};

function matchesQuery(item, q) {
  if (!q) return true;
  const spec = specFor(item) || {};
  const hay = [spec.brand, spec.model, spec.reference, spec.nickname, spec.category, item.notes, item.sourceSite]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return q.toLowerCase().split(/\s+/).every((t) => hay.includes(t));
}

function controls({ sort, onSort, onSearch, count }) {
  const searchInput = el('input.input', {
    type: 'search',
    placeholder: 'Search your watches…',
    'aria-label': 'Search watches',
    oninput: debounce((e) => onSearch(e.target.value.trim()), 180),
    style: { paddingLeft: '36px' },
  });

  const searchWrap = el('div', { style: { position: 'relative', flex: '1 1 200px', minWidth: '0' } }, [
    el('span', {
      style: {
        position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)',
        color: 'var(--ink-ghost)', fontSize: '15px', pointerEvents: 'none', display: 'flex',
      },
    }, icon('search')),
    searchInput,
  ]);

  const sortSelect = el('select.select', {
    'aria-label': 'Sort by',
    style: { width: 'auto', flex: '0 0 auto' },
    onchange: (e) => onSort(e.target.value),
  });
  for (const [key, { label }] of Object.entries(SORTS)) {
    sortSelect.append(el('option', { value: key, text: label, selected: key === sort || undefined }));
  }
  sortSelect.value = sort;

  return el('div', {
    style: { display: 'flex', gap: '10px', alignItems: 'center', marginBottom: '20px', flexWrap: 'wrap' },
  }, [searchWrap, sortSelect, count]);
}

/* ------------------------------------------------------------------ *
 * Own
 * ------------------------------------------------------------------ */

export function ownView({ navigate, state }) {
  const owned = getOwned();
  const sold = getSold();
  const stats = collectionStats();
  const currency = getSettings().currency || 'USD';

  const root = el('div');

  if (!owned.length && !sold.length) {
    return append(root, emptyOwn(navigate));
  }

  const firstAcquired = owned
    .map((i) => i.purchaseDate)
    .filter(Boolean)
    .sort()[0];

  append(root, el('div.page-head', {}, [
    el('h1.display', {}, ['Your Collection,', el('em', { text: 'beautifully kept.' })]),
    el('div.meta-line', {}, [
      firstAcquired && el('span', {}, ['Since ', el('b', { text: monthYear(firstAcquired) })]),
      el('span', {}, [el('b', { text: String(owned.length) }), ` watch${owned.length === 1 ? '' : 'es'}`]),
      stats.value > 0 && el('span', {}, [el('b', { text: money(stats.value, currency, { compact: true }) }), ' tracked']),
      sold.length ? el('span', {}, [el('b', { text: String(sold.length) }), ' sold']) : null,
    ]),
  ]));

  // Value summary, but only where it is actually meaningful.
  if (stats.valued > 0) {
    append(root, el('div.stat-row', {}, [
      el('div.stat', {}, [
        el('div.stat-k', { text: 'Collection value' }),
        el('div.stat-v', { text: money(stats.value, currency) }),
        stats.valued < owned.length
          ? el('div.stat-note', { text: `${stats.valued} of ${owned.length} valued` })
          : null,
      ]),
      stats.costed > 0 && el('div.stat', {}, [
        el('div.stat-k', { text: 'Total paid' }),
        el('div.stat-v', { text: money(stats.cost, currency) }),
        el('div.stat-note', { text: `${stats.costed} of ${owned.length} with a price` }),
      ]),
      stats.comparableCost > 0 && el('div.stat', {}, [
        el('div.stat-k', { text: 'Gain / loss' }),
        el('div', { class: `stat-v ${stats.gain >= 0 ? 'up' : 'down'}`, text: signedMoney(stats.gain, currency) }),
        el('div.stat-note', {
          text: stats.comparableCost === stats.cost
            ? `${stats.gainPct >= 0 ? '+' : '−'}${Math.abs(stats.gainPct).toFixed(1)}% on what you paid`
            : 'Across watches with both figures',
        }),
      ]),
    ]));
  }

  const gridHost = el('div');
  let sort = state.sort || 'recent';
  let query = state.query || '';

  const countNode = el('div.muted', { style: { fontSize: '12px', letterSpacing: '.1em', textTransform: 'uppercase' } });

  const render = () => {
    const list = owned.filter((i) => matchesQuery(i, query)).sort(SORTS[sort].fn);
    countNode.textContent = query ? `${list.length} match${list.length === 1 ? '' : 'es'}` : '';
    gridHost.replaceChildren(
      list.length
        ? el('div.grid', {}, list.map((item) => watchCard(item, { onOpen: (id) => navigate(`#/watch/${id}`) })))
        : el('div.empty', {}, [
            el('h2', { text: 'Nothing matches that' }),
            el('p', { text: 'Try a brand, a model, or a reference number.' }),
          ])
    );
  };

  append(root, controls({
    sort,
    count: countNode,
    onSort: (v) => { sort = v; state.sort = v; render(); },
    onSearch: (v) => { query = v; state.query = v; render(); },
  }));
  append(root, gridHost);
  render();

  if (sold.length) {
    append(root, [
      el('div.section-title', {}, [
        el('span', { text: 'Previously owned' }),
        el('span.muted', { style: { fontSize: '12px' }, text: `${sold.length}` }),
      ]),
      el('div.grid', {}, sold
        .sort((a, b) => String(b.sold?.date || '').localeCompare(String(a.sold?.date || '')))
        .map((item) => watchCard(item, { onOpen: (id) => navigate(`#/watch/${id}`) }))),
    ]);
  }

  return root;
}

function emptyOwn(navigate) {
  return [
    el('div.page-head', {}, [
      el('h1.display', {}, ['Your Collection,', el('em', { text: 'beautifully kept.' })]),
      el('p.page-sub', { text: 'Specs, stories, value and cost per wear — kept on your device, for as many watches as you like.' }),
    ]),
    el('div.empty', {}, [
      el('div.empty-mark', {}, icon('own')),
      el('h2', { text: 'Add your first watch' }),
      el('p', { text: 'Paste a link from Chrono24, eBay, Hodinkee or almost any watch site, and its details will be read for you. You can also add one by hand.' }),
      el('div.btn-row', { style: { justifyContent: 'center' } }, [
        el('button.btn.btn-gold', { type: 'button', onclick: () => openImport({ status: 'owned' }) }, [icon('link'), 'Paste a link']),
        el('button.btn', { type: 'button', text: 'Settings', onclick: () => navigate('#/settings') }),
      ]),
    ]),
  ];
}

/* ------------------------------------------------------------------ *
 * Want
 * ------------------------------------------------------------------ */

export function wantView({ navigate, state }) {
  const list = getWishlist();
  const currency = getSettings().currency || 'USD';
  const root = el('div');

  if (!list.length) {
    return append(root, [
      el('div.page-head', {}, [
        el('h1.display', {}, ['The ones', el('em', { text: 'you are after.' })]),
        el('p.page-sub', { text: 'Keep the hunt in one place: what you want, what it costs, and what you would pay.' }),
      ]),
      el('div.empty', {}, [
        el('div.empty-mark', {}, icon('want')),
        el('h2', { text: 'Your wish list is empty' }),
        el('p', { text: 'Paste a link to a watch you are chasing and set the price you would be happy to pay.' }),
        el('div.btn-row', { style: { justifyContent: 'center' } }, [
          el('button.btn.btn-gold', { type: 'button', onclick: () => openImport({ status: 'wishlist' }) }, [icon('link'), 'Add one to the list']),
        ]),
      ]),
    ]);
  }

  const total = list.reduce((sum, i) => sum + (currentValue(i) || 0), 0);
  const withinReach = list.filter((i) => {
    const v = currentValue(i);
    return i.targetPrice != null && v != null && v <= i.targetPrice;
  });

  append(root, el('div.page-head', {}, [
    el('h1.display', {}, ['The ones', el('em', { text: 'you are after.' })]),
    el('div.meta-line', {}, [
      el('span', {}, [el('b', { text: String(list.length) }), ` watch${list.length === 1 ? '' : 'es'}`]),
      total > 0 && el('span', {}, [el('b', { text: money(total, currency, { compact: true }) }), ' to go']),
      withinReach.length ? el('span', {}, [el('b', { text: String(withinReach.length) }), ' at your price']) : null,
    ]),
  ]));

  let sort = state.wantSort || 'recent';
  let query = state.wantQuery || '';
  const gridHost = el('div');
  const countNode = el('div.muted', {
    style: { fontSize: '12px', letterSpacing: '.1em', textTransform: 'uppercase' },
  });

  const render = () => {
    const sorted = list.filter((i) => matchesQuery(i, query)).sort(SORTS[sort].fn);
    countNode.textContent = query ? `${sorted.length} match${sorted.length === 1 ? '' : 'es'}` : '';
    if (!sorted.length) {
      gridHost.replaceChildren(el('div.empty', {}, [
        el('h2', { text: 'Nothing matches that' }),
        el('p', { text: 'Try a brand, a model, or a reference number.' }),
      ]));
      return;
    }
    gridHost.replaceChildren(el('div.grid', {}, sorted.map((item) => {
      const card = watchCard(item, { onOpen: (id) => navigate(`#/watch/${id}`) });
      const value = currentValue(item);
      if (item.targetPrice != null && value != null) {
        const diff = value - item.targetPrice;
        card.querySelector('.wcard-foot')?.append(
          el('span', {
            class: `wcard-delta ${diff <= 0 ? 'up' : 'down'}`,
            text: diff <= 0 ? 'At your price' : `${money(diff, currency, { compact: true })} over`,
            title: `Target ${money(item.targetPrice, currency)}`,
          })
        );
      }
      return card;
    })));
  };

  append(root, controls({
    sort,
    count: countNode,
    onSort: (v) => { sort = v; state.wantSort = v; render(); },
    onSearch: (v) => { query = v; state.wantQuery = v; render(); },
  }));
  append(root, gridHost);
  render();

  return root;
}
