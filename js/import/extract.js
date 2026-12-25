/**
 * extract.js — pull watch data out of an arbitrary listing page.
 *
 * Accuracy here comes from layering, not from any single clever selector.
 * We run every strategy that applies, each emitting {value, confidence,
 * source} per field, then merge field-by-field taking the highest confidence.
 * That way a page with good JSON-LD gets near-perfect data, a page with only
 * OpenGraph still gets brand/model/price, and a page with neither still gets
 * something out of the visible text.
 *
 * Confidence scale (0–1):
 *   0.95  structured data explicitly labelled as this field
 *   0.80  site-specific parser we wrote for this exact layout
 *   0.65  microdata / OpenGraph
 *   0.45  inferred from the page title or a labelled spec table
 *   0.25  guessed from loose body text
 */

export const CONF = {
  STRUCTURED: 0.95,
  SITE: 0.8,
  META: 0.65,
  LABELLED: 0.45,
  LOOSE: 0.25,
};

/* ------------------------------------------------------------------ *
 * Small helpers
 * ------------------------------------------------------------------ */

export function parseDocument(html) {
  return new DOMParser().parseFromString(html, 'text/html');
}

const clean = (s) =>
  String(s ?? '')
    .replace(/\s+/g, ' ')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim();

const CURRENCY_SYMBOLS = {
  $: 'USD', '£': 'GBP', '€': 'EUR', '¥': 'JPY', 'CHF': 'CHF', 'C$': 'CAD', 'A$': 'AUD',
};

/**
 * Parse a price written any of the ways the web writes prices.
 * Handles "1.234,56" (European) as well as "1,234.56".
 */
export function parsePrice(input) {
  if (input === null || input === undefined) return null;
  if (typeof input === 'number') return Number.isFinite(input) ? { amount: input } : null;

  const raw = String(input);
  let currency = null;
  const codeMatch = /\b(USD|EUR|GBP|CHF|JPY|CAD|AUD|SEK|NOK|DKK|HKD|SGD|AED)\b/i.exec(raw);
  if (codeMatch) currency = codeMatch[1].toUpperCase();
  if (!currency) {
    for (const [sym, code] of Object.entries(CURRENCY_SYMBOLS)) {
      if (raw.includes(sym)) {
        currency = code;
        break;
      }
    }
  }

  const numeric = raw.replace(/[^\d.,]/g, '');
  if (!numeric) return null;

  let normalized = numeric;
  const lastComma = numeric.lastIndexOf(',');
  const lastDot = numeric.lastIndexOf('.');
  if (lastComma > -1 && lastDot > -1) {
    // Whichever separator comes last is the decimal point.
    normalized = lastComma > lastDot
      ? numeric.replace(/\./g, '').replace(',', '.')
      : numeric.replace(/,/g, '');
  } else if (lastComma > -1) {
    const tail = numeric.slice(lastComma + 1);
    // "1,234" is thousands; "1,23" is a decimal.
    normalized = tail.length === 3 ? numeric.replace(/,/g, '') : numeric.replace(',', '.');
  } else {
    normalized = numeric.replace(/,/g, '');
  }

  const amount = Number.parseFloat(normalized);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  return currency ? { amount, currency } : { amount };
}

/** A field candidate. */
function f(value, confidence, source) {
  if (value === null || value === undefined || value === '') return null;
  return { value, confidence, source };
}

/** Push non-null candidates onto the bag. */
function put(bag, field, candidate) {
  if (!candidate) return;
  (bag[field] ||= []).push(candidate);
}

/* ------------------------------------------------------------------ *
 * Reference-number recognition
 * ------------------------------------------------------------------ */

/**
 * Brand-specific reference shapes. Checked before the generic pattern because
 * a generic alphanumeric match will happily grab a SKU, a size, or a lug width.
 */
const REFERENCE_PATTERNS = [
  // Omega: 310.30.42.50.01.001
  { brands: ['omega'], re: /\b\d{3}\.\d{2}\.\d{2}\.\d{2}\.\d{2}\.\d{3}\b/ },
  // Rolex: 126610LN, 116500LN, 124270
  { brands: ['rolex', 'tudor'], re: /\b(?:m)?\d{5,6}(?:[A-Z]{2,4})?\b/ },
  // Seiko / Grand Seiko: SBGA211, SPB143J1, SKX007K
  { brands: ['seiko', 'grand seiko', 'king seiko'], re: /\b(?:S[A-Z]{2,3}\d{3,4}[A-Z]?\d?)\b/ },
  // IWC: IW328201
  { brands: ['iwc'], re: /\bIW\d{6}\b/ },
  // Panerai: PAM01312 / PAM 01312
  { brands: ['panerai'], re: /\bPAM\s?\d{5}\b/ },
  // Cartier: WSSA0018
  { brands: ['cartier'], re: /\b[WC][A-Z]{2,3}\d{4,6}\b/ },
  // JLC: Q2548520
  { brands: ['jaeger-lecoultre', 'jaeger lecoultre'], re: /\bQ\d{7}\b/ },
  // Patek: 5711/1A-010
  { brands: ['patek philippe', 'patek'], re: /\b\d{4}[A-Z]?(?:\/\d{1,3}[A-Z]?)?(?:-\d{3})?\b/ },
  // Breitling: AB0138241B1P1
  { brands: ['breitling'], re: /\b[A-Z]{1,2}\d{6,9}[A-Z]\d[A-Z]\d\b/ },
  // Tissot / Longines / Hamilton / Certina: T137.407.11.041.00, L3.812.4.53.6, H69439931
  { brands: ['tissot', 'certina', 'mido'], re: /\bT\d{3}\.\d{3}\.\d{2}\.\d{3}\.\d{2}\b/ },
  { brands: ['longines'], re: /\bL\d\.\d{3}\.\d\.\d{2}\.\d\b/ },
  { brands: ['hamilton'], re: /\bH\d{8}\b/ },
  // A. Lange & Söhne: 191.032
  { brands: ['a. lange & söhne', 'a lange sohne', 'lange'], re: /\b\d{3}\.\d{3}\b/ },
  // Zenith / Hublot / Glashütte: dotted or slashed long refs
  { brands: ['zenith', 'hublot', 'glashütte original'], re: /\b[\d]{2}\.[\d]{4}\.[\d]{3,4}[\/.][\d]{2}\.[A-Z]?\d{3,4}\b/ },
];

/** Generic shapes, used when the brand is unknown or has no pattern. */
const GENERIC_REFERENCE = [
  /\b[A-Z]{1,3}[-.]?\d{3,6}[-.]?[A-Z0-9]{0,6}\b/,
  /\b\d{3}\.\d{2}\.\d{2}\.\d{2}\.\d{2}\.\d{3}\b/,
  /\b\d{4,6}[A-Z]{0,4}\b/,
];

/** Labels that precede a reference number on a spec table. */
const REFERENCE_LABELS = [
  'reference number', 'reference no', 'reference', 'ref no', 'ref.', 'ref',
  'model number', 'model no', 'mpn', 'manufacturer part number',
  'item number', 'article number', 'part number', 'sku', 'caliber number',
];

export function extractReference(text, brand) {
  const hay = String(text || '');
  if (!hay) return null;

  const brandKey = String(brand || '').toLowerCase();
  if (brandKey) {
    for (const entry of REFERENCE_PATTERNS) {
      if (!entry.brands.some((b) => brandKey.includes(b))) continue;
      const m = entry.re.exec(hay);
      if (m) return m[0].replace(/\s+/g, ' ').trim();
    }
  }
  for (const re of GENERIC_REFERENCE) {
    const m = re.exec(hay);
    if (m) return m[0];
  }
  return null;
}

/* ------------------------------------------------------------------ *
 * Strategy 1 — JSON-LD (schema.org)
 * ------------------------------------------------------------------ */

function collectJsonLd(doc) {
  const out = [];
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    out.push(node);
    if (node['@graph']) walk(node['@graph']);
    // Product pages often nest the real Product under mainEntity / itemOffered.
    ['mainEntity', 'mainEntityOfPage', 'itemOffered', 'item', 'subjectOf'].forEach((k) => {
      if (node[k]) walk(node[k]);
    });
  };

  doc.querySelectorAll('script[type="application/ld+json"]').forEach((el) => {
    const raw = el.textContent || '';
    if (!raw.trim()) return;
    try {
      walk(JSON.parse(raw));
    } catch {
      // Some sites emit several concatenated objects, or trailing commas.
      const repaired = raw.replace(/}\s*{/g, '},{');
      try {
        walk(JSON.parse(`[${repaired}]`));
      } catch {
        /* give up on this block */
      }
    }
  });
  return out;
}

const typeOf = (node) => {
  const t = node['@type'];
  return (Array.isArray(t) ? t : [t]).filter(Boolean).map((x) => String(x).toLowerCase());
};

function firstOffer(product) {
  let offers = product.offers;
  if (!offers) return null;
  if (Array.isArray(offers)) {
    // Prefer an in-stock offer with a price over the first one listed.
    offers = offers.find((o) => o && o.price && /instock/i.test(String(o.availability || ''))) || offers[0];
  }
  if (offers && Array.isArray(offers.offers)) return firstOffer(offers);
  return offers || null;
}

function fromJsonLd(doc, bag) {
  const nodes = collectJsonLd(doc);
  const product = nodes.find((n) => typeOf(n).some((t) => ['product', 'individualproduct', 'productmodel'].includes(t)));
  if (!product) return { found: false, nodes };

  const C = CONF.STRUCTURED;
  put(bag, 'title', f(clean(product.name), C, 'JSON-LD name'));

  const brand = product.brand;
  const brandName = typeof brand === 'string' ? brand : brand?.name;
  put(bag, 'brand', f(clean(brandName), C, 'JSON-LD brand'));

  put(bag, 'reference', f(clean(product.mpn), C, 'JSON-LD mpn'));
  if (!product.mpn) put(bag, 'reference', f(clean(product.sku), CONF.META, 'JSON-LD sku'));
  put(bag, 'description', f(clean(product.description), C, 'JSON-LD description'));

  const image = Array.isArray(product.image) ? product.image[0] : product.image;
  const imageUrl = typeof image === 'string' ? image : image?.url || image?.contentUrl;
  put(bag, 'imageUrl', f(imageUrl, C, 'JSON-LD image'));

  const offer = firstOffer(product);
  if (offer) {
    const price = parsePrice(offer.price ?? offer.lowPrice ?? offer.highPrice);
    if (price) {
      put(bag, 'price', f(price.amount, C, 'JSON-LD offer price'));
      put(bag, 'currency', f(offer.priceCurrency || price.currency, C, 'JSON-LD offer currency'));
    }
    if (offer.itemCondition) {
      const cond = /used|refurb/i.test(offer.itemCondition) ? 'Pre-owned'
        : /new/i.test(offer.itemCondition) ? 'New' : null;
      put(bag, 'condition', f(cond, C, 'JSON-LD condition'));
    }
  }

  // Spec tables are often exposed as additionalProperty.
  const props = Array.isArray(product.additionalProperty) ? product.additionalProperty : [];
  for (const prop of props) {
    const name = clean(prop.name).toLowerCase();
    const value = clean(prop.value);
    if (!name || !value) continue;
    mapSpecLabel(name, value, bag, CONF.STRUCTURED, 'JSON-LD additionalProperty');
  }

  return { found: true, nodes };
}

/* ------------------------------------------------------------------ *
 * Strategy 2 — microdata and RDFa
 * ------------------------------------------------------------------ */

function fromMicrodata(doc, bag) {
  const pick = (prop) => {
    const el = doc.querySelector(`[itemprop="${prop}"]`);
    if (!el) return null;
    return clean(el.getAttribute('content') || el.getAttribute('datetime') || el.textContent);
  };

  put(bag, 'title', f(pick('name'), CONF.META, 'microdata name'));
  put(bag, 'brand', f(pick('brand'), CONF.META, 'microdata brand'));
  put(bag, 'reference', f(pick('mpn') || pick('sku'), CONF.META, 'microdata mpn'));
  put(bag, 'description', f(pick('description'), CONF.META, 'microdata description'));

  const price = parsePrice(pick('price'));
  if (price) {
    put(bag, 'price', f(price.amount, CONF.META, 'microdata price'));
    put(bag, 'currency', f(pick('priceCurrency') || price.currency, CONF.META, 'microdata currency'));
  }
}

/* ------------------------------------------------------------------ *
 * Strategy 3 — OpenGraph / Twitter / product meta
 * ------------------------------------------------------------------ */

function fromMeta(doc, bag) {
  const meta = (name) => {
    const el =
      doc.querySelector(`meta[property="${name}"]`) ||
      doc.querySelector(`meta[name="${name}"]`);
    return el ? clean(el.getAttribute('content')) : null;
  };

  put(bag, 'title', f(meta('og:title') || meta('twitter:title'), CONF.META, 'og:title'));
  put(bag, 'description', f(meta('og:description') || meta('description'), CONF.META, 'og:description'));
  put(bag, 'imageUrl', f(meta('og:image') || meta('twitter:image'), CONF.META, 'og:image'));
  put(bag, 'siteName', f(meta('og:site_name'), CONF.META, 'og:site_name'));
  put(bag, 'brand', f(meta('product:brand') || meta('og:brand'), CONF.META, 'product:brand'));

  const priceMeta =
    meta('product:price:amount') || meta('og:price:amount') || meta('twitter:data1');
  const price = parsePrice(priceMeta);
  if (price) {
    put(bag, 'price', f(price.amount, CONF.META, 'product:price:amount'));
    put(
      bag,
      'currency',
      f(meta('product:price:currency') || meta('og:price:currency') || price.currency, CONF.META, 'product:price:currency')
    );
  }

  const docTitle = clean(doc.querySelector('title')?.textContent);
  put(bag, 'title', f(docTitle, CONF.LABELLED, 'document title'));
}

/* ------------------------------------------------------------------ *
 * Strategy 4 — labelled spec tables
 * ------------------------------------------------------------------ */

/** Map a human spec label to one of our fields. */
function mapSpecLabel(labelRaw, valueRaw, bag, confidence, source) {
  const label = labelRaw.toLowerCase().replace(/[:\s]+$/, '').trim();
  const value = clean(valueRaw);
  if (!value || value.length > 200) return;

  const is = (...keys) => keys.some((k) => label === k || label.includes(k));

  if (REFERENCE_LABELS.some((k) => label === k || label.startsWith(k))) {
    put(bag, 'reference', f(value, confidence, `${source}: ${labelRaw}`));
  } else if (is('brand', 'manufacturer', 'marke')) {
    put(bag, 'brand', f(value, confidence, `${source}: ${labelRaw}`));
  } else if (is('model', 'modell', 'series', 'collection', 'family')) {
    put(bag, 'model', f(value, confidence, `${source}: ${labelRaw}`));
  } else if (is('case diameter', 'diameter', 'case size', 'case width')) {
    const mm = /([\d.]+)\s*mm/i.exec(value);
    put(bag, 'caseMm', f(mm ? Number(mm[1]) : null, confidence, `${source}: ${labelRaw}`));
  } else if (is('case thickness', 'thickness', 'height')) {
    const mm = /([\d.]+)\s*mm/i.exec(value);
    put(bag, 'thicknessMm', f(mm ? Number(mm[1]) : null, confidence, `${source}: ${labelRaw}`));
  } else if (is('lug to lug', 'lug-to-lug')) {
    const mm = /([\d.]+)\s*mm/i.exec(value);
    put(bag, 'lugToLug', f(mm ? Number(mm[1]) : null, confidence, `${source}: ${labelRaw}`));
  } else if (is('lug width', 'strap width', 'band width', 'bracelet width')) {
    const mm = /([\d.]+)\s*mm/i.exec(value);
    put(bag, 'lugWidth', f(mm ? Number(mm[1]) : null, confidence, `${source}: ${labelRaw}`));
  } else if (is('case material', 'case', 'material')) {
    put(bag, 'caseMaterial', f(value, confidence, `${source}: ${labelRaw}`));
  } else if (is('crystal', 'glass')) {
    put(bag, 'crystal', f(value, confidence, `${source}: ${labelRaw}`));
  } else if (is('dial colour', 'dial color', 'dial')) {
    put(bag, 'dial', f(value, confidence, `${source}: ${labelRaw}`));
  } else if (is('movement type', 'winding', 'caliber type')) {
    put(bag, 'movementType', f(value, confidence, `${source}: ${labelRaw}`));
  } else if (is('movement', 'caliber', 'calibre')) {
    put(bag, 'movement', f(value, confidence, `${source}: ${labelRaw}`));
  } else if (is('power reserve')) {
    const h = /([\d.]+)\s*(?:h|hour)/i.exec(value);
    put(bag, 'powerReserve', f(h ? Number(h[1]) : null, confidence, `${source}: ${labelRaw}`));
  } else if (is('water resistance', 'water resistant', 'waterproof')) {
    const m = /([\d.]+)\s*(?:m\b|meters|metres)/i.exec(value);
    const atm = /([\d.]+)\s*(?:atm|bar)/i.exec(value);
    const metres = m ? Number(m[1]) : atm ? Math.round(Number(atm[1]) * 10) : null;
    put(bag, 'waterResistance', f(metres, confidence, `${source}: ${labelRaw}`));
  } else if (is('bracelet', 'strap', 'band')) {
    put(bag, 'bracelet', f(value, confidence, `${source}: ${labelRaw}`));
  } else if (is('year of production', 'year', 'production year', 'vintage')) {
    const y = /\b(19\d{2}|20\d{2})\b/.exec(value);
    put(bag, 'year', f(y ? Number(y[1]) : null, confidence, `${source}: ${labelRaw}`));
  } else if (is('condition', 'zustand')) {
    put(bag, 'condition', f(value, confidence, `${source}: ${labelRaw}`));
  } else if (is('scope of delivery', 'box and papers', 'box & papers', 'delivery contents', 'includes')) {
    put(bag, 'boxPapers', f(value, confidence, `${source}: ${labelRaw}`));
  } else if (is('gender', 'sex')) {
    put(bag, 'gender', f(value, confidence, `${source}: ${labelRaw}`));
  }
}

function fromSpecTables(doc, bag) {
  // Definition lists and two-column tables carry most spec sheets.
  doc.querySelectorAll('tr').forEach((row) => {
    const cells = row.querySelectorAll('th, td');
    if (cells.length < 2) return;
    mapSpecLabel(clean(cells[0].textContent), clean(cells[1].textContent), bag, CONF.LABELLED, 'spec table');
  });

  doc.querySelectorAll('dl').forEach((dl) => {
    const terms = [...dl.querySelectorAll('dt')];
    const defs = [...dl.querySelectorAll('dd')];
    terms.forEach((dt, i) => {
      if (!defs[i]) return;
      mapSpecLabel(clean(dt.textContent), clean(defs[i].textContent), bag, CONF.LABELLED, 'spec list');
    });
  });

  // Flat "Label: Value" lines inside list items and small divs.
  doc.querySelectorAll('li, .spec, .specs div, [class*="attribute"], [class*="detail"]').forEach((el) => {
    if (el.children.length > 2) return;
    const text = clean(el.textContent);
    if (text.length > 120) return;
    const m = /^([A-Za-z][A-Za-z\s&./-]{2,34}?)\s*[:\u2013-]\s*(.+)$/.exec(text);
    if (m) mapSpecLabel(m[1], m[2], bag, CONF.LABELLED, 'labelled text');
  });
}

/* ------------------------------------------------------------------ *
 * Strategy 5 — loose body text
 * ------------------------------------------------------------------ */

const KNOWN_BRANDS = [
  'Rolex', 'Tudor', 'Omega', 'Grand Seiko', 'Seiko', 'Cartier', 'IWC',
  'Jaeger-LeCoultre', 'Audemars Piguet', 'Patek Philippe', 'Vacheron Constantin',
  'A. Lange & Söhne', 'Breitling', 'Zenith', 'Panerai', 'Hublot', 'Chopard',
  'Blancpain', 'Breguet', 'Glashütte Original', 'Nomos Glashütte', 'Nomos',
  'Sinn', 'Oris', 'Longines', 'Hamilton', 'Tissot', 'Certina', 'Mido',
  'Rado', 'Bremont', 'Christopher Ward', 'Doxa', 'Baltic', 'Lorier', 'Halios',
  'Monta', 'Farer', 'Vaer', 'Timex', 'Citizen', 'Casio', 'G-Shock', 'Orient',
  'Ball', 'Alpina', 'Frederique Constant', 'Montblanc', 'Chanel', 'Bell & Ross',
  'TAG Heuer', 'Heuer', 'Girard-Perregaux', 'Ulysse Nardin', 'Piaget',
  'Parmigiani Fleurier', 'H. Moser & Cie', 'Moser', 'Laurent Ferrier',
  'F.P. Journe', 'Richard Mille', 'MB&F', 'Urwerk', 'Czapek', 'Kurono',
  'Ming', 'Anordain', 'Studio Underd0g', 'Serica', 'Yema', 'Zodiac',
  'Seagull', 'Steinhart', 'Squale', 'Marathon', 'Victorinox', 'Swatch',
];

function detectBrand(text) {
  const hay = String(text || '');
  // Longest match first so "Grand Seiko" beats "Seiko".
  const sorted = [...KNOWN_BRANDS].sort((a, b) => b.length - a.length);
  for (const brand of sorted) {
    const re = new RegExp(`\\b${brand.replace(/[.*+?^${}()|[\]\\&]/g, '\\$&')}\\b`, 'i');
    if (re.test(hay)) return brand;
  }
  return null;
}

function fromText(doc, bag, pageText) {
  const text = pageText || clean(doc.body?.textContent).slice(0, 20000);

  put(bag, 'brand', f(detectBrand(text), CONF.LOOSE, 'brand name found in page text'));

  const caseMm = /\b(\d{2}(?:\.\d)?)\s*mm\b/i.exec(text);
  if (caseMm) {
    const n = Number(caseMm[1]);
    // Only plausible case diameters; filters out lug widths and strap sizes.
    if (n >= 26 && n <= 50) put(bag, 'caseMm', f(n, CONF.LOOSE, 'first mm figure in text'));
  }

  const wr = /(\d{2,4})\s*(?:m|meters|metres)\s*(?:water|wr\b)/i.exec(text) ||
    /water\s*(?:resistan\w+)?\s*(?:to|:)?\s*(\d{2,4})\s*m\b/i.exec(text);
  if (wr) put(bag, 'waterResistance', f(Number(wr[1]), CONF.LOOSE, 'water resistance in text'));

  if (/\bautomatic\b/i.test(text)) put(bag, 'movementType', f('Automatic', CONF.LOOSE, 'text mentions automatic'));
  else if (/\bhand[- ]?wound\b|\bmanual[- ]?wind/i.test(text)) put(bag, 'movementType', f('Manual', CONF.LOOSE, 'text mentions hand-wound'));
  else if (/\bquartz\b/i.test(text)) put(bag, 'movementType', f('Quartz', CONF.LOOSE, 'text mentions quartz'));
  else if (/spring\s*drive/i.test(text)) put(bag, 'movementType', f('Spring Drive', CONF.LOOSE, 'text mentions Spring Drive'));

  if (/\bfull\s*set\b|box\s*(?:and|&|\+)\s*papers/i.test(text)) {
    put(bag, 'boxPapers', f('Full set', CONF.LOOSE, 'text mentions full set'));
  } else if (/\bwatch\s*only\b|\bno\s*box\b/i.test(text)) {
    put(bag, 'boxPapers', f('Watch only', CONF.LOOSE, 'text mentions watch only'));
  }

  if (/\b(?:pre[- ]?owned|second[- ]?hand|used)\b/i.test(text)) {
    put(bag, 'condition', f('Pre-owned', CONF.LOOSE, 'text mentions pre-owned'));
  } else if (/\b(?:brand[- ]?new|unworn|new old stock|NOS)\b/i.test(text)) {
    put(bag, 'condition', f('Unworn', CONF.LOOSE, 'text mentions unworn'));
  }

  const year = /\b(?:year|circa|c\.)\s*(19[5-9]\d|20[0-4]\d)\b/i.exec(text);
  if (year) put(bag, 'year', f(Number(year[1]), CONF.LOOSE, 'year in text'));

  // Last-resort price: the largest currency-looking figure on the page is
  // usually the asking price, but it's a guess, so it scores low.
  if (!bag.price) {
    const prices = [
      ...text.matchAll(/(?:[$£€¥]|USD|EUR|GBP|CHF|CAD|AUD|JPY)\s?([\d][\d.,]{2,12})/gi),
      ...text.matchAll(/([\d][\d.,]{2,12})\s?(?:[$£€¥]|USD|EUR|GBP|CHF|CAD|AUD|JPY)\b/gi),
    ]
      .map((m) => parsePrice(m[0]))
      .filter(Boolean)
      .map((p) => p.amount)
      .filter((n) => n >= 50 && n <= 5000000);
    if (prices.length) {
      put(bag, 'price', f(Math.max(...prices), CONF.LOOSE, 'largest price-like figure in text'));
    }
  }
}

/* ------------------------------------------------------------------ *
 * Merging
 * ------------------------------------------------------------------ */

/** Resolve each field to its highest-confidence candidate. */
function resolve(bag) {
  const fields = {};
  const provenance = {};
  for (const [key, candidates] of Object.entries(bag)) {
    const best = candidates
      .filter((c) => c && c.value !== null && c.value !== undefined && c.value !== '')
      .sort((a, b) => b.confidence - a.confidence)[0];
    if (!best) continue;
    fields[key] = best.value;
    provenance[key] = {
      confidence: best.confidence,
      source: best.source,
      alternatives: candidates
        .filter((c) => c !== best && c.value !== best.value)
        .slice(0, 4)
        .map((c) => ({ value: c.value, source: c.source, confidence: c.confidence })),
    };
  }
  return { fields, provenance };
}

/**
 * Split a product title into brand and model once we know the brand, e.g.
 * "Omega Speedmaster Moonwatch Professional 310.30.42.50.01.001" →
 * model "Speedmaster Moonwatch Professional".
 */
function deriveModel(fields) {
  if (fields.model || !fields.title) return null;
  let rest = fields.title;

  if (fields.brand) {
    rest = rest.replace(new RegExp(`\\b${fields.brand.replace(/[.*+?^${}()|[\]\\&]/g, '\\$&')}\\b`, 'i'), ' ');
  }
  if (fields.reference) {
    rest = rest.replace(new RegExp(fields.reference.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'), 'i'), ' ');
  }
  // Drop the retailer suffix sites append to <title>.
  rest = rest.split(/\s[|–—]\s|\s-\s(?=[A-Z][a-z]+\s*$)/)[0];
  rest = rest
    .replace(/\b(?:for sale|buy|new|used|pre[- ]?owned|unworn|watch|watches|mens|men's|ladies)\b/gi, ' ')
    .replace(/[|–—]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s,.-]+|[\s,.-]+$/g, '');

  return rest.length >= 2 && rest.length <= 80 ? rest : null;
}

/* ------------------------------------------------------------------ *
 * Entry point
 * ------------------------------------------------------------------ */

/**
 * Run every applicable strategy over a page.
 *
 * @param {string} html      raw page source
 * @param {string} url       the final URL the HTML came from
 * @param {Function} [siteParser]  optional site-specific parser
 */
export function extractFromHtml(html, url, siteParser) {
  const doc = parseDocument(html);
  const bag = {};

  const jsonLd = fromJsonLd(doc, bag);
  fromMicrodata(doc, bag);
  fromMeta(doc, bag);
  fromSpecTables(doc, bag);

  if (typeof siteParser === 'function') {
    try {
      siteParser({ doc, html, url, bag, put, f, clean, parsePrice, CONF });
    } catch (err) {
      console.warn('Site parser failed, falling back to generic extraction', err);
    }
  }

  const pageText = clean(doc.body?.textContent).slice(0, 20000);
  fromText(doc, bag, pageText);

  const { fields, provenance } = resolve(bag);

  // Brand is frequently absent from the body but sitting in the page title or
  // the OpenGraph description. Recover it before deriving anything from it,
  // because both the model name and the reference pattern depend on knowing it.
  if (!fields.brand) {
    const hay = [fields.title, fields.description, fields.siteName].filter(Boolean).join(' ');
    const brand = detectBrand(hay);
    if (brand) {
      fields.brand = brand;
      provenance.brand = { confidence: CONF.LABELLED, source: 'brand name in page title', alternatives: [] };
    }
  }

  // Reference often only exists inside the title or description.
  if (!fields.reference) {
    const hay = [fields.title, fields.description, pageText.slice(0, 4000)].filter(Boolean).join(' ');
    const ref = extractReference(hay, fields.brand);
    if (ref) {
      fields.reference = ref;
      provenance.reference = { confidence: CONF.LOOSE, source: 'pattern match in title/description', alternatives: [] };
    }
  }

  const model = deriveModel(fields);
  if (model) {
    fields.model = model;
    provenance.model = { confidence: CONF.LABELLED, source: 'derived from product title', alternatives: [] };
  }

  // Resolve a relative image URL against the page it came from.
  if (fields.imageUrl) {
    try {
      fields.imageUrl = new URL(fields.imageUrl, url).toString();
    } catch {
      delete fields.imageUrl;
    }
  }

  return {
    fields,
    provenance,
    diagnostics: {
      hadJsonLdProduct: jsonLd.found,
      jsonLdNodeCount: jsonLd.nodes.length,
      htmlLength: html.length,
      textLength: pageText.length,
      // A page that renders entirely in JavaScript gives us almost no text.
      // Only worth warning about when we also failed to identify the watch —
      // a short page we read correctly is not a problem.
      likelyJsRendered:
        pageText.length < 500 &&
        !jsonLd.found &&
        !fields.brand &&
        fields.price === undefined,
    },
  };
}
