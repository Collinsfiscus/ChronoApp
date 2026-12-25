/**
 * sites.js — per-site parsers, plus two generic miners that do most of the work.
 *
 * A note on strategy. Hand-written CSS selectors for a specific retailer are
 * the most accurate thing you can do and also the first thing to break, since
 * the site can redesign at any time. So the site parsers here deliberately:
 *
 *   - try several candidate selectors per field rather than one,
 *   - prefer the site's own embedded JSON over its markup, because that is
 *     usually generated from the same database the page renders from, and
 *   - never throw; a failed site parser just leaves the generic layers to it.
 *
 * The two generic miners below (embedded app state, and Shopify product JSON)
 * between them cover a large share of watch retail, including every Shopify
 * storefront, which is most microbrands and several big dealers.
 */

/* ------------------------------------------------------------------ *
 * Generic miner 1 — embedded application state
 * ------------------------------------------------------------------ */

/** Pull the first balanced JSON object/array starting at `from`. */
function sliceJson(text, from) {
  const open = text[from];
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = from; i < text.length; i += 1) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === open) depth += 1;
    else if (ch === close) {
      depth -= 1;
      if (depth === 0) return text.slice(from, i + 1);
    }
  }
  return null;
}

/** Walk a parsed object tree looking for product-shaped nodes. */
function findProductNodes(root, limit = 40) {
  const found = [];
  const seen = new Set();
  const stack = [root];
  while (stack.length && found.length < limit) {
    const node = stack.pop();
    if (!node || typeof node !== 'object' || seen.has(node)) continue;
    seen.add(node);
    if (Array.isArray(node)) {
      stack.push(...node.slice(0, 200));
      continue;
    }
    const keys = Object.keys(node);
    const lower = keys.map((k) => k.toLowerCase());
    const hasName = lower.some((k) => ['name', 'title', 'productname', 'producttitle'].includes(k));
    const hasPrice = lower.some((k) => k.includes('price') || k === 'amount');
    if (hasName && hasPrice) found.push(node);
    for (const key of keys) {
      const v = node[key];
      if (v && typeof v === 'object') stack.push(v);
    }
  }
  return found;
}

const STATE_MARKERS = [
  '__NEXT_DATA__',
  '__PRELOADED_STATE__',
  '__INITIAL_STATE__',
  '__NUXT__',
  '__APOLLO_STATE__',
  'window.dataLayer',
  'ShopifyAnalytics.meta',
  'var meta =',
];

export function mineEmbeddedState({ doc, html, bag, put, f, clean, parsePrice, CONF }) {
  const scripts = [...doc.querySelectorAll('script')].map((s) => s.textContent || '');
  const haystacks = scripts.filter((s) => s.length > 40 && STATE_MARKERS.some((m) => s.includes(m)));

  // __NEXT_DATA__ is a clean JSON script tag; take it directly.
  const nextEl = doc.querySelector('script#__NEXT_DATA__');
  if (nextEl?.textContent) haystacks.unshift(nextEl.textContent);

  const candidates = [];
  for (const script of haystacks.slice(0, 12)) {
    for (const marker of STATE_MARKERS) {
      let idx = script.indexOf(marker);
      while (idx !== -1 && candidates.length < 24) {
        const brace = script.indexOf('{', idx);
        const bracket = script.indexOf('[', idx);
        const start =
          brace === -1 ? bracket : bracket === -1 ? brace : Math.min(brace, bracket);
        if (start !== -1 && start - idx < 200) {
          const json = sliceJson(script, start);
          if (json && json.length > 20 && json.length < 4_000_000) {
            try {
              candidates.push(JSON.parse(json));
            } catch {
              /* not valid on its own; ignore */
            }
          }
        }
        idx = script.indexOf(marker, idx + marker.length);
      }
    }
    // A bare JSON script tag with no marker at all.
    if (!haystacks.length && /^\s*[{[]/.test(script)) {
      try {
        candidates.push(JSON.parse(script));
      } catch {
        /* ignore */
      }
    }
  }

  for (const root of candidates) {
    for (const node of findProductNodes(root)) {
      const name = node.name || node.title || node.productName || node.productTitle;
      put(bag, 'title', f(clean(name), CONF.SITE, 'embedded app state'));

      const brand = node.brand || node.vendor || node.manufacturer || node.brandName;
      put(bag, 'brand', f(clean(typeof brand === 'object' ? brand?.name : brand), CONF.SITE, 'embedded app state'));

      const ref = node.mpn || node.sku || node.referenceNumber || node.reference || node.modelNumber;
      put(bag, 'reference', f(clean(ref), CONF.SITE, 'embedded app state'));

      // Shopify and several others store minor units (cents).
      const rawPrice = node.price ?? node.priceV2?.amount ?? node.currentPrice ?? node.amount;
      const price = parsePrice(typeof rawPrice === 'object' ? rawPrice?.amount : rawPrice);
      if (price) {
        const looksMinor = typeof rawPrice === 'number' && Number.isInteger(rawPrice) && rawPrice > 100000;
        put(bag, 'price', f(looksMinor ? rawPrice / 100 : price.amount, CONF.SITE, 'embedded app state'));
      }
      const cur = node.currency || node.currencyCode || node.priceCurrency || node.priceV2?.currencyCode;
      put(bag, 'currency', f(clean(cur), CONF.SITE, 'embedded app state'));

      if (node.year) put(bag, 'year', f(Number(node.year) || null, CONF.SITE, 'embedded app state'));
      if (node.condition) put(bag, 'condition', f(clean(node.condition), CONF.SITE, 'embedded app state'));
    }
  }

  void html;
}

/* ------------------------------------------------------------------ *
 * Generic miner 2 — Shopify storefronts
 * ------------------------------------------------------------------ */

/**
 * Nearly every Shopify store exposes the product as JSON at the same path the
 * page lives at plus `.js`. We can't fetch that from here (CORS again), but the
 * page itself almost always inlines the same object, so mine that.
 */
export function shopify({ doc, html, bag, put, f, clean, parsePrice, CONF }) {
  if (!/Shopify|cdn\.shopify\.com/i.test(html)) return;

  const scripts = [...doc.querySelectorAll('script')].map((s) => s.textContent || '');
  for (const script of scripts) {
    const idx = script.indexOf('"product"');
    if (idx === -1) continue;
    const start = script.indexOf('{', idx + 9);
    if (start === -1) continue;
    const json = sliceJson(script, start);
    if (!json) continue;
    let product;
    try {
      product = JSON.parse(json);
    } catch {
      continue;
    }
    if (!product || (!product.title && !product.handle)) continue;

    put(bag, 'title', f(clean(product.title), CONF.SITE, 'Shopify product JSON'));
    put(bag, 'brand', f(clean(product.vendor), CONF.SITE, 'Shopify vendor'));
    put(bag, 'description', f(clean(product.description || product.body_html?.replace(/<[^>]+>/g, ' ')), CONF.SITE, 'Shopify description'));

    const variant = (product.variants || [])[0];
    if (variant) {
      put(bag, 'reference', f(clean(variant.sku), CONF.SITE, 'Shopify variant SKU'));
      // Shopify prices are integer cents.
      const amount = typeof variant.price === 'number' ? variant.price / 100 : parsePrice(variant.price)?.amount;
      put(bag, 'price', f(amount, CONF.SITE, 'Shopify variant price'));
    }
    const image = product.featured_image || product.images?.[0];
    put(bag, 'imageUrl', f(typeof image === 'string' ? image : image?.src, CONF.SITE, 'Shopify image'));
    break;
  }
}

/* ------------------------------------------------------------------ *
 * Site-specific parsers
 * ------------------------------------------------------------------ */

/** Try a list of selectors, return the first non-empty text. */
function firstText(doc, selectors, clean) {
  for (const sel of selectors) {
    const el = doc.querySelector(sel);
    const text = clean(el?.getAttribute?.('content') || el?.textContent);
    if (text) return text;
  }
  return null;
}

/** Find the value next to a label, anywhere in the document. */
function valueForLabel(doc, labels, clean) {
  const wanted = labels.map((l) => l.toLowerCase());
  const nodes = doc.querySelectorAll('td, th, dt, dd, span, div, li, p');
  for (let i = 0; i < nodes.length; i += 1) {
    const text = clean(nodes[i].textContent).toLowerCase().replace(/[:\s]+$/, '');
    if (!wanted.includes(text)) continue;
    // The value is the next sibling, the next cell, or the parent's second child.
    const candidates = [
      nodes[i].nextElementSibling,
      nodes[i].parentElement?.children?.[1],
      nodes[i].parentElement?.nextElementSibling,
    ];
    for (const c of candidates) {
      const v = clean(c?.textContent);
      if (v && v.toLowerCase() !== text && v.length < 160) return v;
    }
  }
  return null;
}

function chrono24(ctx) {
  const { doc, bag, put, f, clean, parsePrice, CONF } = ctx;

  const price = parsePrice(
    firstText(doc, [
      '[data-testid="price"]',
      '.js-price-shipping-country',
      '.price-shipping-country',
      '.h1.text-bold',
      'meta[itemprop="price"]',
      '.js-watch-price',
    ], clean)
  );
  if (price) {
    put(bag, 'price', f(price.amount, CONF.SITE, 'Chrono24 price'));
    put(bag, 'currency', f(price.currency, CONF.SITE, 'Chrono24 price'));
  }

  const ref = valueForLabel(doc, ['reference number', 'reference', 'ref.'], clean);
  put(bag, 'reference', f(ref, CONF.SITE, 'Chrono24 reference field'));

  const brand = valueForLabel(doc, ['brand'], clean);
  put(bag, 'brand', f(brand, CONF.SITE, 'Chrono24 brand field'));

  const model = valueForLabel(doc, ['model'], clean);
  put(bag, 'model', f(model, CONF.SITE, 'Chrono24 model field'));

  const year = valueForLabel(doc, ['year of production', 'year'], clean);
  const yearNum = /\b(19\d{2}|20\d{2})\b/.exec(year || '');
  put(bag, 'year', f(yearNum ? Number(yearNum[1]) : null, CONF.SITE, 'Chrono24 year field'));

  const condition = valueForLabel(doc, ['condition'], clean);
  put(bag, 'condition', f(condition, CONF.SITE, 'Chrono24 condition field'));

  const delivery = valueForLabel(doc, ['scope of delivery'], clean);
  put(bag, 'boxPapers', f(delivery, CONF.SITE, 'Chrono24 scope of delivery'));

  const movement = valueForLabel(doc, ['movement'], clean);
  put(bag, 'movementType', f(movement, CONF.SITE, 'Chrono24 movement field'));

  const caliber = valueForLabel(doc, ['caliber/movement', 'calibre/movement', 'caliber'], clean);
  put(bag, 'movement', f(caliber, CONF.SITE, 'Chrono24 caliber field'));

  const caseMaterial = valueForLabel(doc, ['case material'], clean);
  put(bag, 'caseMaterial', f(caseMaterial, CONF.SITE, 'Chrono24 case material'));

  const diameter = valueForLabel(doc, ['case diameter', 'diameter'], clean);
  const dm = /([\d.]+)\s*mm/i.exec(diameter || '');
  put(bag, 'caseMm', f(dm ? Number(dm[1]) : null, CONF.SITE, 'Chrono24 case diameter'));

  const dial = valueForLabel(doc, ['dial'], clean);
  put(bag, 'dial', f(dial, CONF.SITE, 'Chrono24 dial field'));

  const bracelet = valueForLabel(doc, ['bracelet material', 'bracelet/strap'], clean);
  put(bag, 'bracelet', f(bracelet, CONF.SITE, 'Chrono24 bracelet field'));

  const wr = valueForLabel(doc, ['water resistance'], clean);
  const wrm = /([\d.]+)\s*(?:atm|bar|m)\b/i.exec(wr || '');
  if (wrm) {
    const n = Number(wrm[1]);
    const metres = /atm|bar/i.test(wr) ? Math.round(n * 10) : n;
    put(bag, 'waterResistance', f(metres, CONF.SITE, 'Chrono24 water resistance'));
  }
}

function watchcharts(ctx) {
  const { doc, bag, put, f, clean, parsePrice, CONF } = ctx;

  // WatchCharts is the best source for a market value rather than one seller's
  // asking price, so map its market figure onto marketPrice specifically.
  const market = parsePrice(
    firstText(doc, [
      '[data-testid="market-price"]',
      '.market-price',
      '.price-value',
      '.chart-price',
    ], clean) || valueForLabel(doc, ['market price', 'median price', 'average price'], clean)
  );
  if (market) {
    put(bag, 'marketPrice', f(market.amount, CONF.SITE, 'WatchCharts market price'));
    put(bag, 'currency', f(market.currency, CONF.SITE, 'WatchCharts market price'));
  }

  const retail = parsePrice(valueForLabel(doc, ['retail price', 'msrp', 'list price'], clean));
  if (retail) put(bag, 'retail', f(retail.amount, CONF.SITE, 'WatchCharts retail price'));

  const ref = valueForLabel(doc, ['reference number', 'reference', 'model number'], clean);
  put(bag, 'reference', f(ref, CONF.SITE, 'WatchCharts reference'));

  const brand = valueForLabel(doc, ['brand'], clean);
  put(bag, 'brand', f(brand, CONF.SITE, 'WatchCharts brand'));
}

function ebay(ctx) {
  const { doc, bag, put, f, clean, parsePrice, CONF } = ctx;

  const price = parsePrice(
    firstText(doc, [
      '[data-testid="x-price-primary"] .ux-textspans',
      '.x-price-primary .ux-textspans',
      '#prcIsum',
      '#mm-saleDscPrc',
      'meta[itemprop="price"]',
    ], clean)
  );
  if (price) {
    put(bag, 'price', f(price.amount, CONF.SITE, 'eBay price'));
    put(bag, 'currency', f(price.currency, CONF.SITE, 'eBay price'));
  }

  put(bag, 'title', f(firstText(doc, ['.x-item-title__mainTitle .ux-textspans', 'h1.x-item-title__mainTitle', '#itemTitle'], clean), CONF.SITE, 'eBay title'));

  // eBay item specifics render as paired label/value spans.
  doc.querySelectorAll('.ux-labels-values').forEach((row) => {
    const label = clean(row.querySelector('.ux-labels-values__labels')?.textContent).replace(/:$/, '');
    const value = clean(row.querySelector('.ux-labels-values__values')?.textContent);
    if (!label || !value) return;
    const l = label.toLowerCase();
    if (l.includes('reference') || l.includes('model number') || l === 'mpn') put(bag, 'reference', f(value, CONF.SITE, `eBay: ${label}`));
    else if (l === 'brand') put(bag, 'brand', f(value, CONF.SITE, `eBay: ${label}`));
    else if (l === 'model') put(bag, 'model', f(value, CONF.SITE, `eBay: ${label}`));
    else if (l.includes('case size') || l.includes('case diameter')) {
      const mm = /([\d.]+)/.exec(value);
      put(bag, 'caseMm', f(mm ? Number(mm[1]) : null, CONF.SITE, `eBay: ${label}`));
    } else if (l.includes('case material')) put(bag, 'caseMaterial', f(value, CONF.SITE, `eBay: ${label}`));
    else if (l.includes('movement')) put(bag, 'movementType', f(value, CONF.SITE, `eBay: ${label}`));
    else if (l.includes('year')) {
      const y = /\b(19\d{2}|20\d{2})\b/.exec(value);
      put(bag, 'year', f(y ? Number(y[1]) : null, CONF.SITE, `eBay: ${label}`));
    } else if (l === 'condition') put(bag, 'condition', f(value, CONF.SITE, `eBay: ${label}`));
    else if (l.includes('dial color')) put(bag, 'dial', f(value, CONF.SITE, `eBay: ${label}`));
    else if (l.includes('water resistance')) {
      const m = /([\d.]+)/.exec(value);
      put(bag, 'waterResistance', f(m ? Number(m[1]) : null, CONF.SITE, `eBay: ${label}`));
    }
  });

  const cond = firstText(doc, ['[data-testid="x-item-condition-value"] .ux-textspans', '#vi-itm-cond'], clean);
  put(bag, 'condition', f(cond, CONF.SITE, 'eBay condition'));
}

function bobswatches(ctx) {
  const { doc, bag, put, f, clean, CONF } = ctx;
  const ref = valueForLabel(doc, ['model', 'model number', 'reference'], clean);
  put(bag, 'reference', f(ref, CONF.SITE, "Bob's Watches model field"));
  put(bag, 'brand', f('Rolex', CONF.LABELLED, "Bob's Watches is Rolex-focused"));
  const year = valueForLabel(doc, ['year', 'circa'], clean);
  const y = /\b(19\d{2}|20\d{2})\b/.exec(year || '');
  put(bag, 'year', f(y ? Number(y[1]) : null, CONF.SITE, "Bob's Watches year field"));
}

function jomashop(ctx) {
  const { doc, bag, put, f, clean, CONF } = ctx;
  const ref = valueForLabel(doc, ['model', 'model number', 'item no.', 'sku'], clean);
  put(bag, 'reference', f(ref, CONF.SITE, 'Jomashop model field'));
  const brand = valueForLabel(doc, ['brand'], clean);
  put(bag, 'brand', f(brand, CONF.SITE, 'Jomashop brand field'));
}

function watchfinder(ctx) {
  const { doc, bag, put, f, clean, CONF } = ctx;
  const ref = valueForLabel(doc, ['model number', 'reference', 'reference number'], clean);
  put(bag, 'reference', f(ref, CONF.SITE, 'Watchfinder reference field'));
  const year = valueForLabel(doc, ['year', 'year of manufacture'], clean);
  const y = /\b(19\d{2}|20\d{2})\b/.exec(year || '');
  put(bag, 'year', f(y ? Number(y[1]) : null, CONF.SITE, 'Watchfinder year field'));
  const papers = valueForLabel(doc, ['box', 'papers', 'box and papers'], clean);
  put(bag, 'boxPapers', f(papers, CONF.SITE, 'Watchfinder box/papers field'));
}

function crownandcaliber(ctx) {
  const { doc, bag, put, f, clean, CONF } = ctx;
  const ref = valueForLabel(doc, ['reference number', 'model number', 'reference'], clean);
  put(bag, 'reference', f(ref, CONF.SITE, 'Crown & Caliber reference field'));
  const papers = valueForLabel(doc, ['box & papers', 'included', 'accessories'], clean);
  put(bag, 'boxPapers', f(papers, CONF.SITE, 'Crown & Caliber accessories field'));
}

/* ------------------------------------------------------------------ *
 * Registry
 * ------------------------------------------------------------------ */

const SITES = [
  { match: /(^|\.)chrono24\./i, name: 'Chrono24', parse: chrono24 },
  { match: /(^|\.)watchcharts\./i, name: 'WatchCharts', parse: watchcharts },
  { match: /(^|\.)ebay\./i, name: 'eBay', parse: ebay },
  { match: /(^|\.)bobswatches\./i, name: "Bob's Watches", parse: bobswatches },
  { match: /(^|\.)jomashop\./i, name: 'Jomashop', parse: jomashop },
  { match: /(^|\.)watchfinder\./i, name: 'Watchfinder', parse: watchfinder },
  { match: /(^|\.)crownandcaliber\./i, name: 'Crown & Caliber', parse: crownandcaliber },
  { match: /(^|\.)hodinkee\./i, name: 'Hodinkee', parse: shopify },
  { match: /(^|\.)teddybaldassarre\./i, name: 'Teddy Baldassarre', parse: shopify },
  { match: /(^|\.)analogshift\./i, name: 'Analog/Shift', parse: shopify },
  { match: /(^|\.)christopherward\./i, name: 'Christopher Ward', parse: shopify },
  { match: /(^|\.)baltic-watches\./i, name: 'Baltic', parse: shopify },
  { match: /(^|\.)lorierwatches\./i, name: 'Lorier', parse: shopify },
  { match: /(^|\.)montawatch\./i, name: 'Monta', parse: shopify },
  { match: /(^|\.)farer\./i, name: 'Farer', parse: shopify },
  { match: /(^|\.)vaerwatches\./i, name: 'Vaer', parse: shopify },
  { match: /(^|\.)windupwatchshop\./i, name: 'Windup Watch Shop', parse: shopify },
];

/** Friendly name for the site a URL points at. */
export function siteNameFor(url) {
  try {
    const host = new URL(url).hostname;
    const hit = SITES.find((s) => s.match.test(host));
    if (hit) return hit.name;
    return host.replace(/^www\./, '');
  } catch {
    return 'that site';
  }
}

/**
 * The parser for a URL: the site-specific one where we have it, always
 * preceded by the two generic miners.
 */
export function parserFor(url) {
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    /* fall through to generic */
  }
  const hit = SITES.find((s) => s.match.test(host));

  return (ctx) => {
    mineEmbeddedState(ctx);
    shopify(ctx);
    if (hit && hit.parse !== shopify) hit.parse(ctx);
  };
}

export const SUPPORTED_SITES = SITES.map((s) => s.name);
