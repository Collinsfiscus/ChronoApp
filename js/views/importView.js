/**
 * importView.js — paste a link, review what was read, save it.
 *
 * The review step is deliberate rather than a convenience. An importer that
 * writes straight to the collection quietly accumulates wrong references and
 * stale prices; one that shows its working, and says which field came from
 * where, stays trustworthy. Every field is editable before anything is saved.
 */

import {
  el, icon, field, input, textarea, select, toast, openSheet,
  money, today, dialMark, append, clear,
} from '../ui.js';
import { importFromUrl, importFromPastedText, siteNameFor } from '../import/index.js';
import { fetchImageBlob } from '../import/fetchPage.js';
import { addItem, addPhotoBlob, getSettings, specFor, getItems } from '../store.js';

const STYLES = [
  '', 'Dive', 'GMT', 'Chronograph', 'Dress', 'Field', 'Pilot',
  'Sports', 'Racing', 'Travel', 'Digital', 'Other',
];

const MOVEMENT_TYPES = [
  '', 'Automatic', 'Manual', 'Quartz', 'Solar Quartz', 'Spring Drive',
  'Kinetic', 'Mecaquartz', 'Automatic Chronograph', 'Manual Chronograph', 'Digital',
];

const ACQUISITIONS = [
  { value: 'purchase', label: 'Bought it' },
  { value: 'gift', label: 'Gift' },
  { value: 'inherited', label: 'Inherited' },
  { value: 'trade', label: 'Traded for it' },
];

const CONDITIONS = ['', 'Unworn', 'New', 'Excellent', 'Very good', 'Good', 'Fair', 'For parts'];

/* ------------------------------------------------------------------ *
 * Entry point
 * ------------------------------------------------------------------ */

export function openImport({ status = 'owned' } = {}) {
  openSheet({
    title: 'Add a watch',
    subtitle: 'Paste a link from any watch site and it will be read for you.',
    wide: true,
    build: (close) => buildPasteStage(close, status),
  });
}

/* ------------------------------------------------------------------ *
 * Stage 1 — paste
 * ------------------------------------------------------------------ */

function buildPasteStage(close, status) {
  const host = el('div');

  const urlInput = input({
    name: 'url',
    placeholder: 'https://www.chrono24.com/...',
    autocomplete: 'off',
    autocapitalize: 'off',
    spellcheck: 'false',
    inputmode: 'url',
  });

  const statusLine = el('div.hint', { style: { minHeight: '18px' } });
  const goBtn = el('button.btn.btn-gold', { type: 'button' }, [icon('link'), 'Read this link']);

  const setBusy = (busy, message) => {
    goBtn.disabled = busy;
    clear(statusLine);
    if (busy) {
      append(statusLine, [el('span.spin', { style: { display: 'inline-block', verticalAlign: '-3px', marginRight: '8px' } }), message]);
    } else if (message) {
      statusLine.textContent = message;
    }
  };

  const run = async () => {
    const raw = urlInput.value.trim();
    if (!raw) {
      toast('Paste a link first.', { bad: true });
      urlInput.focus();
      return;
    }
    setBusy(true, `Reading ${siteNameFor(raw)}…`);
    try {
      const result = await importFromUrl(raw);
      clear(host);
      append(host, buildReviewStage(result, close, status));
      host.closest('.sheet')?.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setBusy(false, '');
      showFailure(host, err, raw, close, status);
    }
  };

  urlInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      run();
    }
  });
  goBtn.addEventListener('click', run);

  // Offer whatever is already on the clipboard — the common case is that the
  // user copied the link a second ago.
  const pasteBtn = el('button.btn.btn-sm.btn-quiet', {
    type: 'button',
    text: 'Paste from clipboard',
    onclick: async () => {
      try {
        const text = await navigator.clipboard.readText();
        if (text) {
          urlInput.value = text.trim();
          urlInput.focus();
        } else toast('Nothing on the clipboard.', { bad: true });
      } catch {
        toast('Your browser would not share the clipboard — paste into the box instead.', { bad: true });
      }
    },
  });

  append(host, [
    field('Listing link', urlInput, {
      hint: 'Chrono24, WatchCharts, eBay, Hodinkee, Watchfinder, Bob\u2019s Watches, any Shopify store, and most other product pages.',
    }),
    el('div.btn-row', {}, [goBtn, pasteBtn]),
    statusLine,
    el('hr.divider'),
    el('details', {}, [
      el('summary', {
        style: { cursor: 'pointer', color: 'var(--ink-faint)', fontSize: '12.5px', letterSpacing: '.04em' },
        text: 'Site blocking the reader? Paste the page text instead',
      }),
      buildPasteTextFallback(host, close, status),
    ]),
    el('div.sheet-foot', {}, [
      el('button.btn.btn-quiet', { type: 'button', text: 'Add one by hand', onclick: () => {
        clear(host);
        append(host, buildReviewStage(blankResult(), close, status));
      } }),
    ]),
  ]);

  return host;
}

function buildPasteTextFallback(host, close, status) {
  const area = textarea({
    placeholder: 'Select the whole listing page (Ctrl+A), copy, and paste it here…',
    style: { minHeight: '120px', marginTop: '12px' },
  });
  const srcUrl = input({ placeholder: 'Link it came from (optional)', style: { marginTop: '8px' } });

  return el('div', {}, [
    area,
    srcUrl,
    el('div.btn-row', { style: { marginTop: '10px' } }, [
      el('button.btn.btn-sm', {
        type: 'button',
        text: 'Read pasted text',
        onclick: () => {
          try {
            const result = importFromPastedText(area.value, srcUrl.value.trim() || 'https://example.invalid/');
            clear(host);
            append(host, buildReviewStage(result, close, status));
          } catch (err) {
            toast(err.message, { bad: true });
          }
        },
      }),
    ]),
  ]);
}

function showFailure(host, err, rawUrl, close, status) {
  const existing = host.querySelector('.banner.poor');
  existing?.remove();

  const banner = el('div.banner.poor', {}, [
    el('div.quality.poor', { text: 'Could not read that link' }),
    el('div', { text: err.message }),
    el('div', { style: { marginTop: '10px' } }, [
      el('button.btn.btn-sm', {
        type: 'button',
        text: 'Add it by hand instead',
        onclick: () => {
          const blank = blankResult();
          blank.draft.listing.url = rawUrl;
          blank.draft.listing.site = siteNameFor(rawUrl);
          clear(host);
          append(host, buildReviewStage(blank, close, status));
        },
      }),
    ]),
  ]);
  host.prepend(banner);
}

function blankResult() {
  return {
    draft: {
      spec: {
        brand: '', model: '', reference: '', nickname: '', category: '',
        caseMm: null, thicknessMm: null, lugToLug: null, lugWidth: null,
        caseMaterial: '', crystal: '', dial: '', movement: '', movementType: '',
        powerReserve: null, waterResistance: null, bracelet: '',
        productionYears: '', retail: null, marketPrice: null,
      },
      sources: {},
      listing: { url: '', site: '', price: null, currency: null, condition: '', boxPapers: '', year: null, imageUrl: null, title: '' },
      catalogId: null,
      match: null,
    },
    report: { quality: 'manual', problems: [], notes: [], lowConfidence: [] },
    provenance: {},
    diagnostics: {},
    transportLabel: null,
    duplicate: null,
  };
}

/* ------------------------------------------------------------------ *
 * Stage 2 — review
 * ------------------------------------------------------------------ */

function buildReviewStage(result, close, defaultStatus) {
  const { draft, report, transportLabel } = result;
  const { spec, listing, sources } = draft;
  const currency = listing.currency || getSettings().currency || 'USD';

  const host = el('div');
  const src = (key) => sources[key] || null;
  const weak = (key) => /text|largest|pattern|inferred/i.test(sources[key] || '');

  /* ---- photo ---- */

  const photoBox = el('div.detail-hero', { style: { aspectRatio: '16 / 9', marginBottom: '16px' } });
  let pulledBlob = null;
  let usePhoto = true;

  const renderPhoto = (url) => {
    clear(photoBox);
    if (url) photoBox.append(el('img', { src: url, alt: '' }));
    else photoBox.append(dialMark(spec.brand));
  };
  renderPhoto(null);

  if (listing.imageUrl) {
    photoBox.append(el('div.pip', { text: 'Fetching photo…' }));
    fetchImageBlob(listing.imageUrl)
      .then((blob) => {
        if (!blob) {
          renderPhoto(null);
          photoBox.append(el('div.pip', { text: 'Photo unavailable' }));
          return;
        }
        pulledBlob = blob;
        renderPhoto(URL.createObjectURL(blob));
        const toggle = el('button.pip.right', {
          type: 'button',
          style: { cursor: 'pointer' },
          text: 'Using this photo',
          onclick: () => {
            usePhoto = !usePhoto;
            toggle.textContent = usePhoto ? 'Using this photo' : 'Photo skipped';
            photoBox.style.opacity = usePhoto ? '1' : '0.4';
          },
        });
        photoBox.append(toggle);
      })
      .catch(() => renderPhoto(null));
  }

  /* ---- quality banner ---- */

  const banner = buildBanner(report, transportLabel, draft, result.duplicate);

  /* ---- acquisition (the user's top priority) ---- */

  const acqSelect = select(ACQUISITIONS, { name: 'acquisition', value: 'purchase' });
  const dateInput = input({ name: 'purchaseDate', type: 'date', value: today() });
  const priceInput = input({
    name: 'purchasePrice',
    inputmode: 'decimal',
    placeholder: listing.price != null ? String(listing.price) : '0',
    value: listing.price != null ? String(listing.price) : '',
  });
  const fromInput = input({ name: 'acquiredFrom', placeholder: 'Who it came from' });

  const paidField = field('Amount paid', priceInput, {
    source: src('price') || (listing.price != null ? 'listing price' : null),
  });
  const fromField = field('From', fromInput, { hint: 'Optional — whose watch it was.' });
  fromField.style.display = 'none';

  acqSelect.addEventListener('change', () => {
    const v = acqSelect.value;
    const bought = v === 'purchase' || v === 'trade';
    paidField.style.display = bought ? '' : 'none';
    fromField.style.display = v === 'gift' || v === 'inherited' ? '' : 'none';
    dateLabelNode.textContent = v === 'purchase' ? 'Date bought' : 'Date acquired';
  });

  const dateField = field('Date acquired', dateInput);
  const dateLabelNode = dateField.querySelector('.label span');

  /* ---- the watch ---- */

  const brandInput = input({ name: 'brand', value: spec.brand || '', placeholder: 'Rolex' });
  const modelInput = input({ name: 'model', value: spec.model || '', placeholder: 'Submariner Date' });
  const refInput = input({ name: 'reference', class: 'input input-mono', value: spec.reference || '', placeholder: '126610LN' });
  const styleSelect = select(STYLES.map((s) => ({ value: s, label: s || '—' })), { name: 'category', value: spec.category || '' });
  const yearInput = input({
    name: 'year',
    inputmode: 'numeric',
    value: listing.year ?? '',
    placeholder: spec.productionYears || 'e.g. 2021',
  });

  /* ---- specifications ---- */

  const movTypeSelect = select(
    MOVEMENT_TYPES.map((s) => ({ value: s, label: s || '—' })),
    { name: 'movementType', value: MOVEMENT_TYPES.includes(spec.movementType) ? spec.movementType : '' }
  );
  const movInfoArea = textarea({
    name: 'movementInfo',
    placeholder: 'Calibre, power reserve, jewels, accuracy, anything worth remembering…',
    style: { minHeight: '70px' },
  });
  if (spec.movement || spec.powerReserve) {
    movInfoArea.value = [
      spec.movement && `Calibre ${spec.movement}`,
      spec.powerReserve && `${spec.powerReserve}h power reserve`,
    ].filter(Boolean).join(' · ');
  }
  // Keep the unmatched free-text movement string if the select could not take it.
  if (spec.movementType && !MOVEMENT_TYPES.includes(spec.movementType)) {
    movInfoArea.value = [spec.movementType, movInfoArea.value].filter(Boolean).join(' · ');
  }

  const caseMmInput = input({ name: 'caseMm', inputmode: 'decimal', value: spec.caseMm ?? '', placeholder: '41' });
  const caseMatInput = input({ name: 'caseMaterial', value: spec.caseMaterial || '', placeholder: 'Stainless steel' });
  const caseInfoArea = textarea({
    name: 'caseInfo',
    placeholder: 'Thickness, lug-to-lug, lug width, crystal, bezel, finishing…',
    style: { minHeight: '70px' },
  });
  caseInfoArea.value = [
    spec.thicknessMm && `${spec.thicknessMm}mm thick`,
    spec.lugToLug && `${spec.lugToLug}mm lug-to-lug`,
    spec.lugWidth && `${spec.lugWidth}mm lugs`,
    spec.crystal && `${spec.crystal} crystal`,
    spec.bracelet && `${spec.bracelet} bracelet`,
  ].filter(Boolean).join(' · ');

  const wrInput = input({ name: 'waterResistance', inputmode: 'numeric', value: spec.waterResistance ?? '', placeholder: '300' });
  const dialInput = input({ name: 'dial', value: spec.dial || '', placeholder: 'Black' });

  /* ---- value ---- */

  const valueInput = input({
    name: 'valueOverride',
    inputmode: 'decimal',
    value: listing.price ?? spec.marketPrice ?? '',
    placeholder: 'What it is worth today',
  });
  const condSelect = select(
    CONDITIONS.map((c) => ({ value: c, label: c || '—' })),
    { name: 'condition', value: CONDITIONS.find((c) => c && listing.condition?.toLowerCase().includes(c.toLowerCase())) || '' }
  );
  const boxInput = input({ name: 'boxPapers', value: listing.boxPapers || '', placeholder: 'Full set / watch only' });
  const notesArea = textarea({ name: 'notes', placeholder: 'Why you wanted it, where you were, what it reminds you of…' });

  /* ---- status ---- */

  let chosenStatus = defaultStatus;
  const statusSeg = el('div.seg', {}, [
    el('button', { type: 'button', class: defaultStatus === 'owned' ? 'on' : '', 'data-v': 'owned' }, [icon('own'), 'I own it']),
    el('button', { type: 'button', class: defaultStatus === 'wishlist' ? 'on' : '', 'data-v': 'wishlist' }, [icon('want'), 'I want it']),
  ]);
  statusSeg.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-v]');
    if (!btn) return;
    chosenStatus = btn.dataset.v;
    statusSeg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === btn));
    const owning = chosenStatus === 'owned';
    acquisitionBlock.style.display = owning ? '' : 'none';
    wishBlock.style.display = owning ? 'none' : '';
  });

  const targetInput = input({ name: 'targetPrice', inputmode: 'decimal', placeholder: 'What you would pay' });
  const wishBlock = el('div', { style: { display: defaultStatus === 'owned' ? 'none' : '' } }, [
    field('Target price', targetInput, { hint: 'What you consider a fair buy.' }),
  ]);

  const acquisitionBlock = el('div', { style: { display: defaultStatus === 'owned' ? '' : 'none' } }, [
    el('div.field-row', {}, [dateField, field('How', acqSelect)]),
    paidField,
    fromField,
  ]);

  /* ---- save ---- */

  const saveBtn = el('button.btn.btn-gold', { type: 'button' }, [icon('check'), 'Add to collection']);

  saveBtn.addEventListener('click', async () => {
    const brand = brandInput.value.trim();
    const model = modelInput.value.trim();
    if (!brand && !model) {
      toast('Give it at least a brand or a model name.', { bad: true });
      brandInput.focus();
      return;
    }

    saveBtn.disabled = true;
    clear(saveBtn);
    append(saveBtn, [el('span.spin'), 'Saving…']);

    try {
      const num = (v) => {
        const n = Number(String(v).replace(/[^0-9.-]/g, ''));
        return Number.isFinite(n) && String(v).trim() !== '' ? n : null;
      };

      const customSpec = {
        brand,
        model,
        reference: refInput.value.trim(),
        nickname: spec.nickname || '',
        category: styleSelect.value,
        caseMm: num(caseMmInput.value),
        thicknessMm: spec.thicknessMm ?? null,
        lugToLug: spec.lugToLug ?? null,
        lugWidth: spec.lugWidth ?? null,
        caseMaterial: caseMatInput.value.trim(),
        crystal: spec.crystal || '',
        dial: dialInput.value.trim(),
        movement: spec.movement || '',
        movementType: movTypeSelect.value,
        powerReserve: spec.powerReserve ?? null,
        waterResistance: num(wrInput.value),
        bracelet: spec.bracelet || '',
        productionYears: spec.productionYears || '',
        retail: spec.retail ?? null,
        marketPrice: spec.marketPrice ?? null,
        movementInfo: movInfoArea.value.trim(),
        caseInfo: caseInfoArea.value.trim(),
      };

      const acquisition = acqSelect.value;
      const owning = chosenStatus === 'owned';

      const item = addItem({
        catalogId: draft.catalogId,
        custom: customSpec,
        status: chosenStatus,
        acquisition,
        acquiredFrom: fromInput.value.trim(),
        purchaseDate: owning ? dateInput.value : '',
        purchasePrice: owning && (acquisition === 'purchase' || acquisition === 'trade') ? num(priceInput.value) : null,
        valueOverride: num(valueInput.value),
        targetPrice: owning ? null : num(targetInput.value),
        condition: condSelect.value,
        boxPapers: boxInput.value.trim(),
        year: num(yearInput.value),
        notes: notesArea.value.trim(),
        sourceUrl: listing.url && !listing.url.includes('example.invalid') ? listing.url : '',
        sourceSite: listing.site || '',
        sourceTitle: listing.title || '',
        remoteImageUrl: listing.imageUrl || '',
        importedAt: new Date().toISOString(),
        fieldSources: sources,
      });

      if (pulledBlob && usePhoto) {
        try {
          await addPhotoBlob(item.id, pulledBlob);
        } catch {
          toast('Saved, but the photo could not be stored.', { bad: true });
        }
      }

      toast(`${brand} ${model}`.trim() + (owning ? ' added to your collection.' : ' added to your wish list.'));
      close();
      window.dispatchEvent(new CustomEvent('chrono:navigate', { detail: { hash: owning ? '#/own' : '#/want' } }));
    } catch (err) {
      console.error(err);
      toast(err.message || 'Could not save that watch.', { bad: true });
      saveBtn.disabled = false;
      clear(saveBtn);
      append(saveBtn, [icon('check'), 'Add to collection']);
    }
  });

  /* ---- assemble, in the user's order of importance ---- */

  append(host, [
    banner,
    photoBox,
    el('div', { style: { display: 'flex', justifyContent: 'center', marginBottom: '20px' } }, statusSeg),

    acquisitionBlock,
    wishBlock,

    el('div.section-title', { text: 'The watch' }),
    el('div.field-row', {}, [
      field('Brand', brandInput, { source: src('brand'), weakSource: weak('brand') }),
      field('Model', modelInput, { source: src('model'), weakSource: weak('model') }),
    ]),
    el('div.field-row', {}, [
      field('Reference', refInput, { source: src('reference'), weakSource: weak('reference') }),
      field('Style', styleSelect, { source: src('category') }),
    ]),
    el('div.field-row', {}, [
      field('Year of production', yearInput, { source: src('year') }),
      field('Dial', dialInput, { source: src('dial') }),
    ]),

    el('div.section-title', { text: 'Movement' }),
    field('Type', movTypeSelect, { source: src('movementType'), weakSource: weak('movementType') }),
    field('Movement info', movInfoArea, { source: src('movement') }),

    el('div.section-title', { text: 'Case' }),
    el('div.field-row', {}, [
      field('Diameter (mm)', caseMmInput, { source: src('caseMm'), weakSource: weak('caseMm') }),
      field('Material', caseMatInput, { source: src('caseMaterial') }),
    ]),
    field('Case info', caseInfoArea),
    field('Water resistance (m)', wrInput, { source: src('waterResistance'), weakSource: weak('waterResistance') }),

    el('div.section-title', { text: 'Value & condition' }),
    el('div.field-row', {}, [
      field('Worth today', valueInput, {
        source: src('price') || src('marketPrice'),
        hint: spec.retail ? `Retail was ${money(spec.retail, currency)}.` : undefined,
      }),
      field('Condition', condSelect, { source: src('condition') }),
    ]),
    field('Box & papers', boxInput, { source: src('boxPapers'), weakSource: weak('boxPapers') }),

    el('div.section-title', { text: 'Your note' }),
    field('Note', notesArea),

    listing.url && !listing.url.includes('example.invalid')
      ? el('div', {}, [
          el('div.section-title', { text: 'Source' }),
          el('a.src-link', { href: listing.url, target: '_blank', rel: 'noopener noreferrer' }, [
            icon('link'),
            el('span', { text: listing.url }),
          ]),
          el('div.hint', { style: { marginTop: '6px' }, text: `Read from ${listing.site}${transportLabel ? ` via ${transportLabel}` : ''}. The link is kept with the watch.` }),
        ])
      : null,

    el('div.sheet-foot', {}, [
      el('button.btn.btn-quiet', { type: 'button', text: 'Cancel', onclick: close }),
      saveBtn,
    ]),
  ]);

  return host;
}

/* ------------------------------------------------------------------ *
 * Quality banner
 * ------------------------------------------------------------------ */

function buildBanner(report, transportLabel, draft, duplicate) {
  if (report.quality === 'manual') {
    return el('div.banner', { text: 'Fill in whatever you know. Only a brand or a model name is required.' });
  }

  const wording = {
    excellent: 'Read cleanly',
    good: 'Read successfully',
    fair: 'Read, but check it over',
    poor: 'Only partly read',
  }[report.quality] || 'Read';

  const children = [el('div', { class: `quality ${report.quality}`, text: wording })];

  if (draft.match && draft.match.score >= 0.85) {
    children.push(el('div', {}, [
      'Specifications verified against ',
      el('strong', { text: draft.match.label }),
      ' in the reference catalog.',
    ]));
  }

  const lines = [...report.problems, ...report.notes];
  if (lines.length) {
    children.push(el('ul', {}, lines.map((t) => el('li', { text: t }))));
  }

  if (duplicate) {
    const spec = specFor(duplicate);
    children.push(el('div', { style: { marginTop: '8px', color: 'var(--warn)' } }, [
      `You already have ${spec ? `${spec.brand} ${spec.model}` : 'this reference'} in your ${duplicate.status === 'wishlist' ? 'wish list' : 'collection'}. Adding it again will create a second entry.`,
    ]));
  }

  if (transportLabel && report.quality !== 'poor') {
    children.push(el('div.hint', { style: { marginTop: '8px' }, text: `Fetched via ${transportLabel}.` }));
  }

  return el('div', { class: `banner ${report.quality === 'excellent' ? 'good' : report.quality}` }, children);
}

/** Used by the empty states to jump straight in. */
export function hasAnyWatches() {
  return getItems().length > 0;
}
