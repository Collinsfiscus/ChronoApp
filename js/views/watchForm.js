/**
 * watchForm.js — adding and editing a watch by hand.
 *
 * This is the only way watches get into ChronoApp, so it carries the weight:
 * one sheet, used for both new entries and edits, with a live preview of the
 * card you are building and an optional reference lookup that fills the
 * tedious specification fields for you.
 *
 * Nothing here requires a network.
 */

import {
  el, icon, field, input, textarea, select, toast, openSheet, confirmSheet,
  money, today, dialMark, append, clear, debounce, download,
} from '../ui.js';
import {
  addItem, updateItem, specFor, getCatalogWatches, getSettings,
  addPhoto, deletePhoto, setCoverPhoto, photoUrl, displayName,
} from '../store.js';
import { yearInterpretation, formatYear } from '../year.js';

/* ------------------------------------------------------------------ *
 * Vocabulary
 * ------------------------------------------------------------------ */

const STYLES = [
  'Dive', 'GMT', 'Chronograph', 'Dress', 'Field',
  'Pilot', 'Sports', 'Racing', 'Travel', 'Digital', 'Other',
];

const MOVEMENTS = [
  'Automatic', 'Manual', 'Quartz', 'Solar', 'Spring Drive', 'Digital',
];

const ACQUISITIONS = [
  { value: 'purchase', label: 'Bought', icon: 'own' },
  { value: 'gift', label: 'Gift', icon: 'gift' },
  { value: 'inherited', label: 'Inherited', icon: 'gift' },
  { value: 'trade', label: 'Traded', icon: 'sold' },
];

const CONDITIONS = ['', 'Unworn', 'New', 'Excellent', 'Very good', 'Good', 'Fair', 'For parts'];

/* ------------------------------------------------------------------ *
 * Small controls
 * ------------------------------------------------------------------ */

/** A row of selectable chips. Returns { node, get, set }. */
function chips(options, { value = '', allowEmpty = true, onChange } = {}) {
  let current = value;
  const node = el('div.chips');

  const buttons = options.map((opt) => {
    const o = typeof opt === 'string' ? { value: opt, label: opt } : opt;
    const btn = el('button.chip', {
      type: 'button',
      class: o.value === current ? 'on' : '',
      onclick: () => {
        current = allowEmpty && current === o.value ? '' : o.value;
        buttons.forEach((b) => b.classList.toggle('on', b.dataset.v === current));
        onChange?.(current);
      },
      dataset: { v: o.value },
    }, [o.icon && icon(o.icon), o.label]);
    node.append(btn);
    return btn;
  });

  return {
    node,
    get: () => current,
    set: (v) => {
      current = v || '';
      buttons.forEach((b) => b.classList.toggle('on', b.dataset.v === current));
    },
  };
}

/** A number input with a trailing unit. */
function unitInput(unit, props = {}) {
  const box = input({ inputmode: 'decimal', ...props });
  return {
    node: el('div.unit-field', {}, [box, el('span.unit', { text: unit })]),
    input: box,
  };
}

/** A money input with the currency symbol in front. */
function moneyInput(props = {}) {
  const currency = getSettings().currency || 'USD';
  let symbol = currency;
  try {
    symbol = (0)
      .toLocaleString(undefined, { style: 'currency', currency, maximumFractionDigits: 0 })
      .replace(/[\d\s.,]/g, '') || currency;
  } catch { /* keep the code */ }

  const box = input({ inputmode: 'decimal', placeholder: '0', ...props });
  return {
    node: el('div.money-field', {}, [el('span.sym', { text: symbol }), box]),
    input: box,
  };
}

const num = (v) => {
  const s = String(v ?? '').trim();
  if (!s) return null;
  const n = Number(s.replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? n : null;
};

/* ------------------------------------------------------------------ *
 * Reference lookup
 * ------------------------------------------------------------------ */

function searchCatalog(query, limit = 6) {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  const terms = q.split(/\s+/);
  const key = (s) => String(s || '').toLowerCase().replace(/[\s._/-]/g, '');
  const qKey = key(q);

  return getCatalogWatches()
    .map((w) => {
      const hay = `${w.brand} ${w.model} ${w.nickname} ${w.reference}`.toLowerCase();
      const refKey = key(w.reference);

      let score = 0;
      if (refKey === qKey) score = 100;
      else if (refKey.startsWith(qKey) && qKey.length >= 3) score = 80;
      else if (terms.every((t) => hay.includes(t))) score = 40 + (hay.startsWith(terms[0]) ? 10 : 0);
      else return null;

      return { watch: w, score };
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((r) => r.watch);
}

/* ------------------------------------------------------------------ *
 * The form
 * ------------------------------------------------------------------ */

/**
 * Open the add/edit sheet.
 * @param {object} opts
 * @param {object} [opts.item]    existing item to edit; omit to add
 * @param {string} [opts.status]  'owned' | 'wishlist' for a new entry
 * @param {Function} [opts.onDone]
 */
export function openWatchForm({ item = null, status = 'owned', onDone } = {}) {
  const editing = Boolean(item);
  const spec = editing ? specFor(item) || {} : {};
  const currency = getSettings().currency || 'USD';

  openSheet({
    title: editing ? 'Edit watch' : 'Add a watch',
    subtitle: editing ? displayName(item) : 'Only a brand or a model name is required.',
    wide: true,
    build: (close) => buildForm({ item, editing, spec, status, currency, close, onDone }),
  });
}

function buildForm({ item, editing, spec, status, currency, close, onDone }) {
  /* ---------------- state ---------------- */

  let chosenStatus = editing ? item.status : status;
  let pendingPhoto = null;        // File chosen before the item exists
  let pendingPhotoUrl = null;

  /* ---------------- live preview ---------------- */

  const pvMedia = el('div.wcard-media');
  const pvBrand = el('div.wcard-brand', { text: 'Brand' });
  const pvModel = el('div.wcard-model', { text: 'Model name' });
  const pvRef = el('div.wcard-ref');
  const pvValue = el('span.wcard-value', { text: '—' });

  const preview = el('div.form-preview', {}, [
    el('div.wcard.is-preview', {}, [
      pvMedia,
      el('div.wcard-body', {}, [pvBrand, pvModel, pvRef, el('div.wcard-foot', {}, pvValue)]),
    ]),
    el('div.form-preview-note', { text: 'This is how it will look in your collection.' }),
  ]);

  const refreshPreview = () => {
    const brand = f.brand.value.trim();
    const model = f.model.value.trim();
    pvBrand.textContent = brand || 'Brand';
    pvModel.textContent = model || 'Model name';
    pvRef.textContent = f.reference.value.trim();
    const v = num(f.value.input.value) ?? num(f.paid.input.value);
    pvValue.textContent = v != null ? money(v, currency, { compact: true }) : '—';
    if (!pvMedia.querySelector('img')) pvMedia.replaceChildren(dialMark(brand));
  };

  const setPreviewPhoto = (url) => {
    if (url) pvMedia.replaceChildren(el('img', { src: url, alt: '' }));
    else pvMedia.replaceChildren(dialMark(f.brand.value));
  };

  /* ---------------- photo ---------------- */

  const photoPicker = el('input', { type: 'file', accept: 'image/*', style: { display: 'none' } });
  const photoZone = el('button.photo-zone', {
    type: 'button',
    onclick: () => photoPicker.click(),
  }, [icon('camera'), el('span', { text: 'Add a photo' })]);

  const renderPhotoZone = (url) => {
    clear(photoZone);
    if (url) {
      photoZone.classList.add('has-photo');
      photoZone.append(
        el('img', { src: url, alt: '' }),
        el('span.photo-swap', { text: 'Change' })
      );
    } else {
      photoZone.classList.remove('has-photo');
      photoZone.append(icon('camera'), el('span', { text: 'Add a photo' }));
    }
  };

  photoPicker.addEventListener('change', () => {
    const file = photoPicker.files?.[0];
    if (!file) return;
    if (pendingPhotoUrl) URL.revokeObjectURL(pendingPhotoUrl);
    pendingPhoto = file;
    pendingPhotoUrl = URL.createObjectURL(file);
    renderPhotoZone(pendingPhotoUrl);
    setPreviewPhoto(pendingPhotoUrl);
  });

  // An existing watch shows its current cover.
  if (editing && item.coverPhotoId) {
    photoUrl(item.coverPhotoId).then((url) => {
      if (url) {
        renderPhotoZone(url);
        setPreviewPhoto(url);
      }
    });
  }

  /* ---------------- reference lookup ---------------- */

  const lookupInput = input({
    placeholder: 'e.g. Submariner, 126610LN, Speedmaster…',
    autocomplete: 'off',
    spellcheck: 'false',
  });
  const lookupList = el('div.lookup-list');
  const lookupWrap = el('div.lookup', {}, [lookupInput, lookupList]);

  const closeLookup = () => clear(lookupList);

  const applyCatalogWatch = (w) => {
    f.brand.value = w.brand;
    f.model.value = w.model;
    f.reference.value = w.reference;
    f.year.value = '';
    f.dial.value = w.dial || '';
    f.caseMm.input.value = w.caseMm ?? '';
    f.caseMaterial.value = w.caseMaterial || '';
    f.wr.input.value = w.waterResistance ?? '';
    styleChips.set(STYLES.includes(w.category) ? w.category : '');

    const movType = MOVEMENTS.find((m) => (w.movementType || '').toLowerCase().includes(m.toLowerCase()));
    movementChips.set(movType || '');

    f.movementInfo.value = [
      w.movement && `Calibre ${w.movement}`,
      w.powerReserve && `${w.powerReserve}h power reserve`,
      w.movementType && !movType && w.movementType,
    ].filter(Boolean).join(' · ');

    f.caseInfo.value = [
      w.thicknessMm && `${w.thicknessMm}mm thick`,
      w.lugToLug && `${w.lugToLug}mm lug-to-lug`,
      w.lugWidth && `${w.lugWidth}mm lugs`,
      w.crystal && `${w.crystal} crystal`,
      w.bracelet && `${w.bracelet} bracelet`,
    ].filter(Boolean).join(' · ');

    if (!f.value.input.value && w.marketPrice != null) f.value.input.value = w.marketPrice;

    catalogId = w.id;
    lookupInput.value = '';
    closeLookup();
    refreshPreview();
    refreshYear();
    toast(`Filled in ${w.brand} ${w.model}.`);
  };

  lookupInput.addEventListener('input', debounce(() => {
    const matches = searchCatalog(lookupInput.value);
    clear(lookupList);
    if (!matches.length) {
      if (lookupInput.value.trim().length >= 2) {
        lookupList.append(el('div.lookup-empty', { text: 'Not in the reference list — just fill the fields in below.' }));
      }
      return;
    }
    matches.forEach((w) => {
      lookupList.append(el('button.lookup-item', {
        type: 'button',
        onclick: () => applyCatalogWatch(w),
      }, [
        el('div', {}, [
          el('div.lookup-name', { text: `${w.brand} ${w.model}` }),
          el('div.lookup-meta', { text: [w.reference, w.caseMm && `${w.caseMm}mm`, w.movementType].filter(Boolean).join(' · ') }),
        ]),
        el('span.lookup-add', {}, icon('plus')),
      ]));
    });
  }, 140));

  lookupInput.addEventListener('blur', () => setTimeout(closeLookup, 180));

  /* ---------------- fields ---------------- */

  let catalogId = editing ? item.catalogId : null;

  const f = {
    brand: input({ value: spec.brand || '', placeholder: 'Rolex', autocapitalize: 'words' }),
    model: input({ value: spec.model || '', placeholder: 'Submariner Date', autocapitalize: 'words' }),
    reference: input({ class: 'input input-mono', value: spec.reference || '', placeholder: '126610LN' }),
    nickname: input({ value: spec.nickname || '', placeholder: 'Pepsi, Batman…' }),
    year: input({ value: editing ? formatYear(item.year) : '', placeholder: '2021, or 2019–2022' }),
    dial: input({ value: spec.dial || '', placeholder: 'Black' }),
    caseMm: unitInput('mm', { value: spec.caseMm ?? '', placeholder: '41' }),
    caseMaterial: input({ value: spec.caseMaterial || '', placeholder: 'Stainless steel' }),
    caseInfo: textarea({ value: spec.caseInfo || '', placeholder: 'Thickness, lug-to-lug, crystal, bezel, finishing…' }),
    wr: unitInput('m', { value: spec.waterResistance ?? '', placeholder: '300' }),
    movementInfo: textarea({ value: spec.movementInfo || '', placeholder: 'Calibre, power reserve, accuracy…' }),
    paid: moneyInput({ value: (editing ? item.purchasePrice : null) ?? '' }),
    value: moneyInput({ value: (editing ? item.valueOverride : null) ?? '', placeholder: 'What it is worth now' }),
    target: moneyInput({ value: (editing ? item.targetPrice : null) ?? '' }),
    date: input({ type: 'date', value: editing ? item.purchaseDate || '' : today() }),
    from: input({ value: editing ? item.acquiredFrom || item.dealer || '' : '', placeholder: 'Who it came from' }),
    condition: select(CONDITIONS.map((c) => ({ value: c, label: c || '—' })), { value: editing ? item.condition || '' : '' }),
    boxPapers: input({ value: editing ? item.boxPapers || '' : '', placeholder: 'Full set / watch only' }),
    serial: input({ class: 'input input-mono', value: editing ? item.serial || '' : '', placeholder: 'Optional' }),
    notes: textarea({ value: editing ? item.notes || '' : '', placeholder: 'Why you wanted it, where you were, what it reminds you of…' }),
    sourceUrl: input({ value: editing ? item.sourceUrl || '' : '', placeholder: 'https://… (optional)' }),
  };

  [f.brand, f.model, f.reference].forEach((n) => n.addEventListener('input', refreshPreview));
  [f.value.input, f.paid.input].forEach((n) => n.addEventListener('input', refreshPreview));

  /* ---------------- year of production ---------------- */

  // A production year is often a range or an estimate, so the field takes
  // whatever shape the user knows and echoes back how it was read.
  const yearNote = el('div.hint.year-note');
  const yearField = field('Year of production', f.year, {
    hint: 'Exact year, a range, or an estimate — 2021, 2019–2022, c. 1998, late 1960s.',
  });
  yearField.append(yearNote);

  const refreshYear = () => {
    const note = yearInterpretation(f.year.value);
    yearNote.textContent = note ? note.text : '';
    yearNote.classList.toggle('is-warn', Boolean(note && !note.ok));
  };
  f.year.addEventListener('input', debounce(refreshYear, 200));
  f.year.addEventListener('blur', () => {
    // Tidy the text to the canonical form once they move on.
    const tidy = formatYear(f.year.value);
    if (tidy && tidy !== f.year.value.trim()) f.year.value = tidy;
    refreshYear();
  });
  refreshYear();

  /* ---------------- chips ---------------- */

  const styleChips = chips(STYLES, { value: spec.category || '' });
  const movementChips = chips(MOVEMENTS, {
    value: MOVEMENTS.find((m) => (spec.movementType || '').toLowerCase().includes(m.toLowerCase())) || '',
  });

  const acqChips = chips(ACQUISITIONS, {
    value: editing ? item.acquisition || 'purchase' : 'purchase',
    allowEmpty: false,
    onChange: (v) => {
      const bought = v === 'purchase' || v === 'trade';
      paidField.style.display = bought ? '' : 'none';
      fromField.style.display = bought ? 'none' : '';
      dateLabel.textContent = bought ? 'Date bought' : 'Date acquired';
    },
  });

  const paidField = field('Amount paid', f.paid.node);
  const fromField = field('From', f.from, { hint: 'Whose watch it was.' });
  const dateField = field('Date acquired', f.date);
  const dateLabel = dateField.querySelector('.label span');

  const initialAcq = editing ? item.acquisition || 'purchase' : 'purchase';
  const initialBought = initialAcq === 'purchase' || initialAcq === 'trade';
  paidField.style.display = initialBought ? '' : 'none';
  fromField.style.display = initialBought ? 'none' : '';
  dateLabel.textContent = initialBought ? 'Date bought' : 'Date acquired';

  /* ---------------- own / want ---------------- */

  const statusSeg = el('div.seg.seg-lg', {}, [
    el('button', { type: 'button', class: chosenStatus === 'owned' ? 'on' : '', dataset: { v: 'owned' } }, [icon('own'), 'I own it']),
    el('button', { type: 'button', class: chosenStatus === 'wishlist' ? 'on' : '', dataset: { v: 'wishlist' } }, [icon('want'), 'I want it']),
  ]);

  const ownBlock = el('div.form-section');
  const wantBlock = el('div.form-section');

  const syncStatus = () => {
    const owning = chosenStatus === 'owned';
    ownBlock.style.display = owning ? '' : 'none';
    wantBlock.style.display = owning ? 'none' : '';
    statusSeg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === chosenStatus));
  };

  statusSeg.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-v]');
    if (!btn) return;
    chosenStatus = btn.dataset.v;
    syncStatus();
  });

  append(ownBlock, [
    el('div.field-row', {}, [dateField, field('How it came to you', acqChips.node)]),
    paidField,
    fromField,
    el('div.field-row', {}, [field('Condition', f.condition), field('Box & papers', f.boxPapers)]),
  ]);

  append(wantBlock, [
    field('Target price', f.target.node, { hint: 'What you would be happy to pay.' }),
  ]);

  syncStatus();

  /* ---------------- save ---------------- */

  const saveBtn = el('button.btn.btn-gold', { type: 'button' }, [
    icon('check'),
    editing ? 'Save changes' : 'Add to collection',
  ]);

  saveBtn.addEventListener('click', async () => {
    const brand = f.brand.value.trim();
    const model = f.model.value.trim();
    if (!brand && !model) {
      toast('Give it at least a brand or a model name.', { bad: true });
      f.brand.focus();
      f.brand.closest('.field')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    saveBtn.disabled = true;
    clear(saveBtn);
    append(saveBtn, [el('span.spin'), editing ? 'Saving…' : 'Adding…']);

    try {
      const owning = chosenStatus === 'owned';
      const acquisition = acqChips.get();
      const bought = acquisition === 'purchase' || acquisition === 'trade';

      const customSpec = {
        ...(editing && item.custom ? item.custom : {}),
        brand,
        model,
        reference: f.reference.value.trim(),
        nickname: f.nickname.value.trim(),
        category: styleChips.get(),
        caseMm: num(f.caseMm.input.value),
        caseMaterial: f.caseMaterial.value.trim(),
        caseInfo: f.caseInfo.value.trim(),
        dial: f.dial.value.trim(),
        movementType: movementChips.get(),
        movementInfo: f.movementInfo.value.trim(),
        waterResistance: num(f.wr.input.value),
      };

      const payload = {
        custom: customSpec,
        catalogId,
        status: chosenStatus,
        acquisition,
        acquiredFrom: bought ? '' : f.from.value.trim(),
        purchaseDate: owning ? f.date.value : '',
        purchasePrice: owning && bought ? num(f.paid.input.value) : null,
        valueOverride: num(f.value.input.value),
        targetPrice: owning ? null : num(f.target.input.value),
        condition: f.condition.value,
        boxPapers: f.boxPapers.value.trim(),
        serial: f.serial.value.trim(),
        year: f.year.value.trim(),
        notes: f.notes.value.trim(),
        sourceUrl: f.sourceUrl.value.trim(),
      };

      const saved = editing ? updateItem(item.id, payload) : addItem(payload);

      if (pendingPhoto && saved) {
        try {
          await addPhoto(saved.id, pendingPhoto);
        } catch {
          toast('Saved, but that photo could not be stored.', { bad: true });
        }
      }

      toast(editing
        ? 'Saved.'
        : `${brand} ${model}`.trim() + (owning ? ' added to your collection.' : ' added to your wish list.'));

      close();
      onDone?.(saved);
      if (!editing) {
        window.dispatchEvent(new CustomEvent('chrono:navigate', {
          detail: { hash: owning ? '#/own' : '#/want' },
        }));
      }
    } catch (err) {
      console.error(err);
      toast(err.message || 'Could not save that watch.', { bad: true });
      saveBtn.disabled = false;
      clear(saveBtn);
      append(saveBtn, [icon('check'), editing ? 'Save changes' : 'Add to collection']);
    } finally {
      if (pendingPhotoUrl) URL.revokeObjectURL(pendingPhotoUrl);
    }
  });

  refreshPreview();

  /* ---------------- layout ---------------- */

  return [
    el('div.form-top', {}, [preview, el('div.form-photo', {}, [photoZone, photoPicker])]),

    el('div', { style: { display: 'flex', justifyContent: 'center', margin: '4px 0 22px' } }, statusSeg),

    !editing && el('div.form-section', {}, [
      field('Start from a known reference', lookupWrap, {
        hint: 'Optional. Fills the specifications for you — everything stays editable.',
      }),
    ]),

    el('div.form-head', { text: 'The watch' }),
    el('div.form-section', {}, [
      el('div.field-row', {}, [field('Brand', f.brand), field('Model', f.model)]),
      el('div.field-row', {}, [field('Reference', f.reference), field('Nickname', f.nickname)]),
      field('Style', styleChips.node),
      el('div.field-row', {}, [yearField, field('Dial', f.dial)]),
    ]),

    el('div.form-head', { text: 'Movement' }),
    el('div.form-section', {}, [
      field('Type', movementChips.node),
      field('Movement info', f.movementInfo),
    ]),

    el('div.form-head', { text: 'Case' }),
    el('div.form-section', {}, [
      el('div.field-row', {}, [field('Diameter', f.caseMm.node), field('Material', f.caseMaterial)]),
      field('Case info', f.caseInfo),
      field('Water resistance', f.wr.node),
    ]),

    el('div.form-head', { text: chosenStatus === 'owned' ? 'How you got it' : 'The hunt' }),
    ownBlock,
    wantBlock,

    el('div.form-head', { text: 'Value' }),
    el('div.form-section', {}, [
      field('Worth today', f.value.node, { hint: 'Your own estimate. Leave blank to use what you paid.' }),
      field('Serial number', f.serial),
    ]),

    el('div.form-head', { text: 'Notes' }),
    el('div.form-section', {}, [
      field('Your note', f.notes),
      field('Link', f.sourceUrl, { hint: 'Where you found it, or a listing you are watching.' }),
    ]),

    el('div.sheet-foot', {}, [
      el('button.btn.btn-quiet', { type: 'button', text: 'Cancel', onclick: close }),
      saveBtn,
    ]),
  ];
}
