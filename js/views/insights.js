/**
 * insights.js — the Wear log and the Stats view.
 */

import { el, icon, money, signedMoney, pct, dateLabel, relativeDays, today, append, toast } from '../ui.js';
import {
  getOwned, getSold, getWishlist, specFor, currentValue, collectionStats,
  brandBreakdown, wearStats, toggleWear, getSettings, displayName, photoUrl,
} from '../store.js';

/* ------------------------------------------------------------------ *
 * Wear
 * ------------------------------------------------------------------ */

export function wearView({ navigate, rerender }) {
  const owned = getOwned();
  const root = el('div');

  if (!owned.length) {
    return append(root, el('div.empty', {}, [
      el('div.empty-mark', {}, icon('wear')),
      el('h2', { text: 'Nothing to wear yet' }),
      el('p', { text: 'Add a watch to your collection and you can start logging what you put on each day.' }),
      el('button.btn.btn-gold', { type: 'button', text: 'Go to your collection', onclick: () => navigate('#/own') }),
    ]));
  }

  const { rows, totalWears, neverWorn } = wearStats();
  const currency = getSettings().currency || 'USD';
  const t = today();
  const wornToday = owned.filter((i) => i.wears.includes(t));

  append(root, el('div.page-head', {}, [
    el('h1.display', {}, ['What you', el('em', { text: 'actually wear.' })]),
    el('div.meta-line', {}, [
      el('span', {}, [el('b', { text: String(totalWears) }), ' wears logged']),
      neverWorn ? el('span', {}, [el('b', { text: String(neverWorn) }), ' never worn']) : null,
      wornToday.length ? el('span', {}, ['Today: ', el('b', { text: displayName(wornToday[0]) })]) : null,
    ]),
  ]));

  /* Today's picker */
  append(root, [
    el('div.section-title', { text: "What are you wearing today?" }),
    el('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '8px' } },
      owned.map((item) => {
        const on = item.wears.includes(t);
        return el('button', {
          type: 'button',
          class: `btn btn-sm ${on ? 'btn-gold' : ''}`,
          text: displayName(item),
          onclick: () => {
            toggleWear(item.id);
            toast(on ? 'Removed.' : `${displayName(item)} — worn today.`);
            rerender();
          },
        });
      })),
  ]);

  /* Leaderboard */
  const max = Math.max(1, ...rows.map((r) => r.wears));
  append(root, [
    el('div.section-title', { text: 'Most worn' }),
    el('div.rows', {}, rows.map(({ item, wears, lastWorn, costPerWear }) => {
      const spec = specFor(item) || {};
      return el('div.row', {
        style: { cursor: 'pointer' },
        onclick: () => navigate(`#/watch/${item.id}`),
      }, [
        el('div.row-main', {}, [
          el('div.row-t', { text: `${spec.brand || ''} ${spec.model || ''}`.trim() || 'Untitled' }),
          el('div.row-s', {
            text: wears
              ? `${wears} wear${wears === 1 ? '' : 's'} · last ${relativeDays(lastWorn)}`
              : 'Never worn',
          }),
          el('div.bar', {}, el('i', { style: { width: `${(wears / max) * 100}%` } })),
        ]),
        costPerWear != null
          ? el('div.row-v', { title: 'Cost per wear', text: money(costPerWear, currency) })
          : null,
      ]);
    })),
  ]);

  return root;
}

/* ------------------------------------------------------------------ *
 * Stats
 * ------------------------------------------------------------------ */

export function statsView({ navigate }) {
  const stats = collectionStats();
  const owned = getOwned();
  const sold = getSold();
  const wish = getWishlist();
  const currency = getSettings().currency || 'USD';
  const root = el('div');

  if (!owned.length && !sold.length) {
    return append(root, el('div.empty', {}, [
      el('div.empty-mark', {}, icon('stats')),
      el('h2', { text: 'No numbers yet' }),
      el('p', { text: 'Once you have a watch or two, this is where the value, spread and habits show up.' }),
      el('button.btn.btn-gold', { type: 'button', text: 'Add a watch', onclick: () => navigate('#/own') }),
    ]));
  }

  append(root, el('div.page-head', {}, [
    el('h1.display', {}, ['The shape of', el('em', { text: 'your collection.' })]),
  ]));

  /* Headline figures */
  append(root, el('div.stat-row', {}, [
    el('div.stat', {}, [
      el('div.stat-k', { text: 'Watches owned' }),
      el('div.stat-v', { text: String(owned.length) }),
      wish.length ? el('div.stat-note', { text: `${wish.length} on the wish list` }) : null,
    ]),
    el('div.stat', {}, [
      el('div.stat-k', { text: 'Collection value' }),
      el('div.stat-v', { text: money(stats.value, currency) }),
      stats.valued < owned.length ? el('div.stat-note', { text: `${owned.length - stats.valued} unvalued` }) : null,
    ]),
    stats.costed > 0 && el('div.stat', {}, [
      el('div.stat-k', { text: 'Total paid' }),
      el('div.stat-v', { text: money(stats.cost, currency) }),
    ]),
    stats.comparableCost > 0 && el('div.stat', {}, [
      el('div.stat-k', { text: 'Gain / loss' }),
      el('div', { class: `stat-v ${stats.gain >= 0 ? 'up' : 'down'}`, text: signedMoney(stats.gain, currency) }),
      el('div.stat-note', { text: pct(stats.gainPct) }),
    ]),
  ]));

  /* Averages */
  const values = owned.map(currentValue).filter((v) => v != null).sort((a, b) => a - b);
  if (values.length) {
    const median = values[Math.floor(values.length / 2)];
    const dearest = owned.reduce((best, i) => ((currentValue(i) ?? -1) > (currentValue(best) ?? -1) ? i : best), owned[0]);
    append(root, el('div.stat-row', {}, [
      el('div.stat', {}, [
        el('div.stat-k', { text: 'Average watch' }),
        el('div.stat-v', { text: money(stats.value / values.length, currency) }),
      ]),
      el('div.stat', {}, [
        el('div.stat-k', { text: 'Median' }),
        el('div.stat-v', { text: money(median, currency) }),
      ]),
      el('div.stat', {}, [
        el('div.stat-k', { text: 'Most valuable' }),
        el('div.stat-v', { style: { fontSize: '19px' }, text: displayName(dearest) }),
        el('div.stat-note', { text: money(currentValue(dearest), currency) }),
      ]),
    ]));
  }

  /* By brand */
  const brands = brandBreakdown('owned');
  if (brands.length) {
    const maxValue = Math.max(...brands.map((b) => b.value), 1);
    append(root, [
      el('div.section-title', {}, [
        el('span', { text: 'By brand' }),
        el('span.muted', { style: { fontSize: '12px' }, text: `${brands.length} brand${brands.length === 1 ? '' : 's'}` }),
      ]),
      el('div.rows', {}, brands.map((b) => el('div.row', {}, [
        el('div.row-main', {}, [
          el('div.row-t', { text: b.brand }),
          el('div.row-s', { text: `${b.count} watch${b.count === 1 ? '' : 'es'}` }),
          el('div.bar', {}, el('i', { style: { width: `${(b.value / maxValue) * 100}%` } })),
        ]),
        el('div.row-v', { text: money(b.value, currency, { compact: true }) }),
      ]))),
    ]);
  }

  /* By style */
  const styles = new Map();
  for (const item of owned) {
    const key = specFor(item)?.category || 'Unsorted';
    const entry = styles.get(key) || { count: 0, value: 0 };
    entry.count += 1;
    entry.value += currentValue(item) || 0;
    styles.set(key, entry);
  }
  if (styles.size > 1) {
    const maxCount = Math.max(...[...styles.values()].map((s) => s.count));
    append(root, [
      el('div.section-title', { text: 'By style' }),
      el('div.rows', {}, [...styles.entries()]
        .sort((a, b) => b[1].count - a[1].count)
        .map(([name, s]) => el('div.row', {}, [
          el('div.row-main', {}, [
            el('div.row-t', { text: name }),
            el('div.row-s', { text: `${s.count} watch${s.count === 1 ? '' : 'es'}` }),
            el('div.bar', {}, el('i', { style: { width: `${(s.count / maxCount) * 100}%` } })),
          ]),
          el('div.row-v', { text: money(s.value, currency, { compact: true }) }),
        ]))),
    ]);
  }

  /* Case sizes */
  const sizes = owned.map((i) => specFor(i)?.caseMm).filter((n) => Number.isFinite(n));
  if (sizes.length >= 2) {
    const avg = sizes.reduce((a, b) => a + b, 0) / sizes.length;
    append(root, [
      el('div.section-title', { text: 'On the wrist' }),
      el('div.stat-row', {}, [
        el('div.stat', {}, [
          el('div.stat-k', { text: 'Average case' }),
          el('div.stat-v', { text: `${avg.toFixed(1)} mm` }),
        ]),
        el('div.stat', {}, [
          el('div.stat-k', { text: 'Smallest' }),
          el('div.stat-v', { text: `${Math.min(...sizes)} mm` }),
        ]),
        el('div.stat', {}, [
          el('div.stat-k', { text: 'Largest' }),
          el('div.stat-v', { text: `${Math.max(...sizes)} mm` }),
        ]),
      ]),
    ]);
  }

  /* Sold */
  if (sold.length) {
    const realised = sold.reduce((sum, i) => {
      if (i.sold?.price != null && i.purchasePrice != null) return sum + (i.sold.price - i.purchasePrice);
      return sum;
    }, 0);
    append(root, [
      el('div.section-title', { text: 'Previously owned' }),
      el('div.stat-row', {}, [
        el('div.stat', {}, [
          el('div.stat-k', { text: 'Watches sold' }),
          el('div.stat-v', { text: String(sold.length) }),
        ]),
        realised !== 0 && el('div.stat', {}, [
          el('div.stat-k', { text: 'Realised' }),
          el('div', { class: `stat-v ${realised >= 0 ? 'up' : 'down'}`, text: signedMoney(realised, currency) }),
          el('div.stat-note', { text: 'On sales with both figures' }),
        ]),
      ]),
    ]);
  }

  return root;
}
