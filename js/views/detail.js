/**
 * detail.js — a single watch: its photos, story, specs and history.
 */

import {
  el, icon, money, signedMoney, pct, dateLabel, relativeDays, today, append,
  toast, openSheet, confirmSheet, field, input, textarea, select, dialMark, clear,
} from '../ui.js';
import {
  getItem, specFor, currentValue, displayName, photoUrl, getSettings,
  updateItem, removeItem, setStatus, markSold, toggleWear, addService,
  removeService, addPhoto, deletePhoto, setCoverPhoto,
} from '../store.js';

const STYLES = ['', 'Dive', 'GMT', 'Chronograph', 'Dress', 'Field', 'Pilot', 'Sports', 'Racing', 'Travel', 'Digital', 'Other'];
const MOVEMENT_TYPES = ['', 'Automatic', 'Manual', 'Quartz', 'Solar Quartz', 'Spring Drive', 'Kinetic', 'Mecaquartz', 'Automatic Chronograph', 'Manual Chronograph', 'Digital'];
const CONDITIONS = ['', 'Unworn', 'New', 'Excellent', 'Very good', 'Good', 'Fair', 'For parts'];
const ACQ_LABEL = { purchase: 'Bought', gift: 'Gift', inherited: 'Inherited', trade: 'Traded for' };

export function detailView({ navigate, params, rerender }) {
  const item = getItem(params.id);
  if (!item) {
    return el('div.empty', {}, [
      el('h2', { text: 'That watch is no longer here' }),
      el('p', { text: 'It may have been deleted.' }),
      el('button.btn', { type: 'button', text: 'Back to your collection', onclick: () => navigate('#/own') }),
    ]);
  }

  const spec = specFor(item) || {};
  const currency = getSettings().currency || 'USD';
  const value = currentValue(item);
  const gain = value != null && item.purchasePrice != null ? value - item.purchasePrice : null;
  const gainPct = gain != null && item.purchasePrice ? (gain / item.purchasePrice) * 100 : null;

  const root = el('div');

  /* ---- back ---- */
  append(root, el('button.btn.btn-sm.btn-quiet', {
    type: 'button',
    style: { marginBottom: '16px' },
    onclick: () => navigate(item.status === 'wishlist' ? '#/want' : '#/own'),
  }, [icon('back'), item.status === 'wishlist' ? 'Wish list' : 'Collection']));

  /* ---- photos ---- */
  const hero = el('div.detail-hero', {}, dialMark(spec.brand));
  const thumbs = el('div.thumbs');

  const showPhoto = (id) => {
    if (!id) {
      hero.replaceChildren(dialMark(spec.brand));
      return;
    }
    photoUrl(id).then((url) => {
      if (url) hero.replaceChildren(el('img', { src: url, alt: displayName(item) }));
    });
  };

  if (item.coverPhotoId) showPhoto(item.coverPhotoId);
  else if (item.remoteImageUrl && getSettings().showRemoteImages) {
    hero.replaceChildren(el('img', { src: item.remoteImageUrl, alt: '', referrerpolicy: 'no-referrer' }));
  }

  const rebuildThumbs = () => {
    clear(thumbs);
    item.photoIds.forEach((pid) => {
      const btn = el('button.thumb', {
        type: 'button',
        class: pid === item.coverPhotoId ? 'on' : '',
        'aria-label': 'Show this photo',
        onclick: () => {
          showPhoto(pid);
          thumbs.querySelectorAll('.thumb').forEach((t) => t.classList.remove('on'));
          btn.classList.add('on');
        },
      });
      photoUrl(pid).then((url) => {
        if (url) btn.replaceChildren(el('img', { src: url, alt: '' }));
      });
      btn.addEventListener('contextmenu', async (e) => {
        e.preventDefault();
        openPhotoMenu(item, pid, rerender);
      });
      thumbs.append(btn);
    });

    const picker = el('input', { type: 'file', accept: 'image/*', style: { display: 'none' }, multiple: true });
    picker.addEventListener('change', async () => {
      const files = [...picker.files];
      if (!files.length) return;
      toast(`Adding ${files.length} photo${files.length === 1 ? '' : 's'}…`);
      for (const file of files) {
        try {
          await addPhoto(item.id, file);
        } catch (err) {
          toast(err.message || 'That photo could not be added.', { bad: true });
        }
      }
      rerender();
    });
    const addBtn = el('button.thumb', { type: 'button', 'aria-label': 'Add a photo', onclick: () => picker.click() }, icon('camera'));
    thumbs.append(addBtn, picker);
  };
  rebuildThumbs();

  append(root, [hero, thumbs]);

  /* ---- title ---- */
  append(root, el('div', { style: { marginBottom: '20px' } }, [
    el('div.wcard-brand', { style: { fontSize: '11px' }, text: spec.brand || 'Unbranded' }),
    el('h1', {
      style: { fontFamily: 'var(--serif)', fontWeight: '400', fontSize: 'clamp(26px,6.5vw,40px)', margin: '4px 0 6px', lineHeight: '1.15' },
      text: spec.model || item.sourceTitle || 'Untitled watch',
    }),
    el('div', { style: { display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' } }, [
      spec.reference && el('span.wcard-ref', { style: { fontSize: '12px' }, text: spec.reference }),
      spec.nickname && el('span.pip', { style: { position: 'static' }, text: spec.nickname }),
      item.status === 'wishlist' && el('span.pip', { style: { position: 'static' }, text: 'On the wish list' }),
      item.status === 'sold' && el('span.pip', { style: { position: 'static' }, text: `Sold ${dateLabel(item.sold?.date)}` }),
    ]),
  ]));

  /* ---- value ---- */
  if (value != null || item.purchasePrice != null || item.targetPrice != null) {
    append(root, el('div.stat-row', {}, [
      value != null && el('div.stat', {}, [
        el('div.stat-k', { text: item.status === 'wishlist' ? 'Asking' : 'Worth today' }),
        el('div.stat-v', { text: money(value, currency) }),
      ]),
      item.purchasePrice != null && el('div.stat', {}, [
        el('div.stat-k', { text: ACQ_LABEL[item.acquisition] === 'Bought' ? 'You paid' : 'Valued at' }),
        el('div.stat-v', { text: money(item.purchasePrice, currency) }),
        item.purchaseDate && el('div.stat-note', { text: dateLabel(item.purchaseDate) }),
      ]),
      gain != null && el('div.stat', {}, [
        el('div.stat-k', { text: 'Gain / loss' }),
        el('div', { class: `stat-v ${gain >= 0 ? 'up' : 'down'}`, text: signedMoney(gain, currency) }),
        gainPct != null && el('div.stat-note', { text: pct(gainPct) }),
      ]),
      item.targetPrice != null && el('div.stat', {}, [
        el('div.stat-k', { text: 'Your target' }),
        el('div.stat-v', { text: money(item.targetPrice, currency) }),
        value != null && el('div.stat-note', {
          text: value <= item.targetPrice ? 'Within reach' : `${money(value - item.targetPrice, currency)} over`,
        }),
      ]),
      item.wears.length > 0 && item.purchasePrice ? el('div.stat', {}, [
        el('div.stat-k', { text: 'Cost per wear' }),
        el('div.stat-v', { text: money(item.purchasePrice / item.wears.length, currency) }),
        el('div.stat-note', { text: `${item.wears.length} wear${item.wears.length === 1 ? '' : 's'}` }),
      ]) : null,
    ]));
  }

  /* ---- actions ---- */
  const wornToday = item.wears.includes(today());
  append(root, el('div.btn-row', { style: { marginBottom: '8px' } }, [
    item.status === 'owned' && el('button', {
      type: 'button',
      class: `btn ${wornToday ? 'btn-gold' : ''}`,
      onclick: () => {
        toggleWear(item.id);
        toast(wornToday ? 'Wear removed.' : 'Worn today.');
        rerender();
      },
    }, [icon('wear'), wornToday ? 'Worn today' : 'Wore it today']),

    el('button.btn', { type: 'button', onclick: () => openEdit(item, rerender) }, [icon('edit'), 'Edit']),

    item.status === 'wishlist' && el('button.btn', {
      type: 'button',
      onclick: () => {
        setStatus(item.id, 'owned');
        toast('Moved into your collection.');
        rerender();
      },
    }, [icon('own'), 'I bought it']),

    item.status === 'owned' && el('button.btn', {
      type: 'button',
      onclick: () => openSoldSheet(item, rerender),
    }, [icon('sold'), 'Mark as sold']),

    el('button.btn.btn-danger', {
      type: 'button',
      onclick: async () => {
        const ok = await confirmSheet({
          title: 'Delete this watch?',
          message: `${displayName(item)} and its photos, wear log and notes will be removed from this device. This cannot be undone.`,
          confirmLabel: 'Delete',
          danger: true,
        });
        if (!ok) return;
        await removeItem(item.id);
        toast('Deleted.');
        navigate(item.status === 'wishlist' ? '#/want' : '#/own');
      },
    }, [icon('trash'), 'Delete']),
  ]));

  /* ---- acquisition ---- */
  if (item.status !== 'wishlist') {
    const rows = [
      ['How', ACQ_LABEL[item.acquisition] || 'Bought'],
      ['Date acquired', item.purchaseDate ? dateLabel(item.purchaseDate) : null],
      ['From', item.acquiredFrom || item.dealer || null],
      ['Paid', item.purchasePrice != null ? money(item.purchasePrice, currency) : null],
      ['Condition', item.condition || null],
      ['Box & papers', item.boxPapers || null],
      ['Serial', item.serial || null],
    ].filter(([, v]) => v);

    if (rows.length) {
      append(root, [
        el('div.section-title', { text: 'Acquisition' }),
        el('div.spec-grid', {}, rows.map(([k, v]) => el('div.spec', {}, [
          el('div.spec-k', { text: k }),
          el('div.spec-v', { text: v }),
        ]))),
      ]);
    }
  }

  /* ---- specifications ---- */
  const specRows = [
    ['Style', spec.category],
    ['Year of production', item.year || spec.productionYears],
    ['Movement', spec.movementType],
    ['Calibre', spec.movement],
    ['Power reserve', spec.powerReserve ? `${spec.powerReserve} hours` : null],
    ['Case diameter', spec.caseMm ? `${spec.caseMm} mm` : null],
    ['Thickness', spec.thicknessMm ? `${spec.thicknessMm} mm` : null],
    ['Lug to lug', spec.lugToLug ? `${spec.lugToLug} mm` : null],
    ['Lug width', spec.lugWidth ? `${spec.lugWidth} mm` : null],
    ['Case material', spec.caseMaterial],
    ['Crystal', spec.crystal],
    ['Dial', spec.dial],
    ['Bracelet', spec.bracelet],
    ['Water resistance', spec.waterResistance ? `${spec.waterResistance} m` : null],
    ['Retail', spec.retail != null ? money(spec.retail, currency) : null],
  ].filter(([, v]) => v);

  if (specRows.length) {
    append(root, [
      el('div.section-title', { text: 'Specifications' }),
      el('div.spec-grid', {}, specRows.map(([k, v]) => el('div.spec', {}, [
        el('div.spec-k', { text: k }),
        el('div.spec-v', { text: String(v) }),
      ]))),
    ]);
  }

  if (spec.movementInfo) {
    append(root, [el('div.section-title', { text: 'Movement notes' }), el('div.prose', { text: spec.movementInfo })]);
  }
  if (spec.caseInfo) {
    append(root, [el('div.section-title', { text: 'Case notes' }), el('div.prose', { text: spec.caseInfo })]);
  }
  if (item.notes) {
    append(root, [el('div.section-title', { text: 'Your note' }), el('div.prose', { text: item.notes })]);
  }

  /* ---- wear log ---- */
  if (item.status === 'owned') {
    const recent = [...item.wears].sort().reverse().slice(0, 14);
    append(root, [
      el('div.section-title', {}, [
        el('span', { text: 'Wear log' }),
        el('span.muted', { style: { fontSize: '12px' }, text: `${item.wears.length} total` }),
      ]),
      recent.length
        ? el('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px' } },
            recent.map((d) => el('span.pip', { style: { position: 'static' }, text: dateLabel(d, { month: 'short' }) })))
        : el('div.hint', { text: 'Not worn yet. Tap “Wore it today” when you put it on.' }),
      item.wears.length ? el('div.hint', { style: { marginTop: '8px' }, text: `Last worn ${relativeDays([...item.wears].sort().at(-1))}.` }) : null,
    ]);
  }

  /* ---- service log ---- */
  append(root, [
    el('div.section-title', {}, [
      el('span', { text: 'Service history' }),
      el('button.btn.btn-sm.btn-quiet', { type: 'button', text: 'Add', onclick: () => openServiceSheet(item, rerender) }),
    ]),
    item.serviceLog.length
      ? el('div.rows', {}, item.serviceLog.map((s) => el('div.row', {}, [
          el('div.row-main', {}, [
            el('div.row-t', { text: s.what || 'Service' }),
            el('div.row-s', { text: [dateLabel(s.date), s.by].filter(Boolean).join(' · ') }),
          ]),
          s.cost != null && el('div.row-v', { text: money(s.cost, currency) }),
          el('button.icon-btn', {
            type: 'button',
            'aria-label': 'Remove this entry',
            onclick: () => { removeService(item.id, s.id); rerender(); },
          }, icon('close')),
        ])))
      : el('div.hint', { text: 'No services recorded.' }),
  ]);

  /* ---- source ---- */
  if (item.sourceUrl) {
    append(root, [
      el('div.section-title', { text: 'Where this came from' }),
      el('a.src-link', { href: item.sourceUrl, target: '_blank', rel: 'noopener noreferrer' }, [
        icon('link'),
        el('span', { text: item.sourceUrl }),
      ]),
      el('div.hint', {
        style: { marginTop: '8px' },
        text: [
          item.sourceSite && `Imported from ${item.sourceSite}`,
          item.importedAt && `on ${dateLabel(item.importedAt)}`,
        ].filter(Boolean).join(' ') + '.',
      }),
    ]);
  }

  return root;
}

/* ------------------------------------------------------------------ *
 * Sheets
 * ------------------------------------------------------------------ */

function openPhotoMenu(item, photoId, rerender) {
  openSheet({
    title: 'Photo',
    build: (close) => [
      el('div.btn-row', {}, [
        el('button.btn', {
          type: 'button', text: 'Make cover photo',
          onclick: () => { setCoverPhoto(item.id, photoId); close(); rerender(); },
        }),
        el('button.btn.btn-danger', {
          type: 'button', text: 'Delete photo',
          onclick: async () => { await deletePhoto(item.id, photoId); close(); rerender(); },
        }),
      ]),
    ],
  });
}

function openSoldSheet(item, rerender) {
  openSheet({
    title: 'Mark as sold',
    subtitle: 'It stays in your records under “previously owned”.',
    build: (close) => {
      const dateIn = input({ type: 'date', value: today() });
      const priceIn = input({ inputmode: 'decimal', placeholder: 'What you sold it for' });
      return [
        field('Date sold', dateIn),
        field('Sale price', priceIn),
        el('div.sheet-foot', {}, [
          el('button.btn.btn-quiet', { type: 'button', text: 'Cancel', onclick: close }),
          el('button.btn.btn-gold', {
            type: 'button', text: 'Mark as sold',
            onclick: () => {
              markSold(item.id, { date: dateIn.value, price: priceIn.value });
              close();
              rerender();
            },
          }),
        ]),
      ];
    },
  });
}

function openServiceSheet(item, rerender) {
  openSheet({
    title: 'Add a service',
    build: (close) => {
      const dateIn = input({ type: 'date', value: today() });
      const whatIn = input({ placeholder: 'Full service, crystal replacement, regulation…' });
      const byIn = input({ placeholder: 'Watchmaker or service centre' });
      const costIn = input({ inputmode: 'decimal', placeholder: '0' });
      return [
        field('Date', dateIn),
        field('What was done', whatIn),
        field('By', byIn),
        field('Cost', costIn),
        el('div.sheet-foot', {}, [
          el('button.btn.btn-quiet', { type: 'button', text: 'Cancel', onclick: close }),
          el('button.btn.btn-gold', {
            type: 'button', text: 'Add',
            onclick: () => {
              addService(item.id, { date: dateIn.value, what: whatIn.value, by: byIn.value, cost: costIn.value });
              close();
              rerender();
            },
          }),
        ]),
      ];
    },
  });
}

function openEdit(item, rerender) {
  const spec = specFor(item) || {};

  openSheet({
    title: 'Edit watch',
    wide: true,
    build: (close) => {
      const f = {
        brand: input({ value: spec.brand || '' }),
        model: input({ value: spec.model || '' }),
        reference: input({ class: 'input input-mono', value: spec.reference || '' }),
        nickname: input({ value: spec.nickname || '' }),
        category: select(STYLES.map((s) => ({ value: s, label: s || '—' })), { value: spec.category || '' }),
        year: input({ inputmode: 'numeric', value: item.year ?? '' }),
        movementType: select(MOVEMENT_TYPES.map((s) => ({ value: s, label: s || '—' })), { value: MOVEMENT_TYPES.includes(spec.movementType) ? spec.movementType : '' }),
        movementInfo: textarea({ value: spec.movementInfo || '' }),
        caseMm: input({ inputmode: 'decimal', value: spec.caseMm ?? '' }),
        caseMaterial: input({ value: spec.caseMaterial || '' }),
        caseInfo: textarea({ value: spec.caseInfo || '' }),
        waterResistance: input({ inputmode: 'numeric', value: spec.waterResistance ?? '' }),
        dial: input({ value: spec.dial || '' }),
        acquisition: select(
          [
            { value: 'purchase', label: 'Bought it' },
            { value: 'gift', label: 'Gift' },
            { value: 'inherited', label: 'Inherited' },
            { value: 'trade', label: 'Traded for it' },
          ],
          { value: item.acquisition || 'purchase' }
        ),
        acquiredFrom: input({ value: item.acquiredFrom || '' }),
        purchaseDate: input({ type: 'date', value: item.purchaseDate || '' }),
        purchasePrice: input({ inputmode: 'decimal', value: item.purchasePrice ?? '' }),
        valueOverride: input({ inputmode: 'decimal', value: item.valueOverride ?? '' }),
        targetPrice: input({ inputmode: 'decimal', value: item.targetPrice ?? '' }),
        condition: select(CONDITIONS.map((c) => ({ value: c, label: c || '—' })), { value: item.condition || '' }),
        boxPapers: input({ value: item.boxPapers || '' }),
        serial: input({ class: 'input input-mono', value: item.serial || '' }),
        notes: textarea({ value: item.notes || '' }),
        sourceUrl: input({ value: item.sourceUrl || '', placeholder: 'https://…' }),
      };

      const num = (v) => {
        const s = String(v).trim();
        if (!s) return null;
        const n = Number(s.replace(/[^0-9.-]/g, ''));
        return Number.isFinite(n) ? n : null;
      };

      return [
        el('div.section-title', { text: 'The watch' }),
        el('div.field-row', {}, [field('Brand', f.brand), field('Model', f.model)]),
        el('div.field-row', {}, [field('Reference', f.reference), field('Nickname', f.nickname)]),
        el('div.field-row', {}, [field('Style', f.category), field('Year of production', f.year)]),

        el('div.section-title', { text: 'Movement' }),
        field('Type', f.movementType),
        field('Movement info', f.movementInfo),

        el('div.section-title', { text: 'Case' }),
        el('div.field-row', {}, [field('Diameter (mm)', f.caseMm), field('Material', f.caseMaterial)]),
        field('Case info', f.caseInfo),
        el('div.field-row', {}, [field('Water resistance (m)', f.waterResistance), field('Dial', f.dial)]),

        el('div.section-title', { text: 'Acquisition' }),
        el('div.field-row', {}, [field('How', f.acquisition), field('Date acquired', f.purchaseDate)]),
        el('div.field-row', {}, [field('From', f.acquiredFrom), field('Amount paid', f.purchasePrice)]),
        el('div.field-row', {}, [field('Condition', f.condition), field('Box & papers', f.boxPapers)]),
        field('Serial number', f.serial),

        el('div.section-title', { text: 'Value' }),
        el('div.field-row', {}, [
          field('Worth today', f.valueOverride, { hint: 'Leave blank to use the catalog estimate.' }),
          field('Target price', f.targetPrice, { hint: 'Wish list only.' }),
        ]),

        el('div.section-title', { text: 'Notes & source' }),
        field('Your note', f.notes),
        field('Source link', f.sourceUrl),

        el('div.sheet-foot', {}, [
          el('button.btn.btn-quiet', { type: 'button', text: 'Cancel', onclick: close }),
          el('button.btn.btn-gold', {
            type: 'button', text: 'Save changes',
            onclick: () => {
              updateItem(item.id, {
                custom: {
                  ...(item.custom || {}),
                  brand: f.brand.value.trim(),
                  model: f.model.value.trim(),
                  reference: f.reference.value.trim(),
                  nickname: f.nickname.value.trim(),
                  category: f.category.value,
                  movementType: f.movementType.value,
                  movementInfo: f.movementInfo.value.trim(),
                  caseMm: num(f.caseMm.value),
                  caseMaterial: f.caseMaterial.value.trim(),
                  caseInfo: f.caseInfo.value.trim(),
                  waterResistance: num(f.waterResistance.value),
                  dial: f.dial.value.trim(),
                },
                acquisition: f.acquisition.value,
                acquiredFrom: f.acquiredFrom.value.trim(),
                purchaseDate: f.purchaseDate.value,
                purchasePrice: f.purchasePrice.value,
                valueOverride: f.valueOverride.value,
                targetPrice: f.targetPrice.value,
                condition: f.condition.value,
                boxPapers: f.boxPapers.value.trim(),
                serial: f.serial.value.trim(),
                year: f.year.value,
                notes: f.notes.value.trim(),
                sourceUrl: f.sourceUrl.value.trim(),
              });
              toast('Saved.');
              close();
              rerender();
            },
          }),
        ]),
      ];
    },
  });
}
