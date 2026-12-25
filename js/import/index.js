/**
 * import/index.js — turn a pasted link into a reviewable draft watch.
 *
 * Pipeline:
 *   fetch page → site parser + generic strategies → merge by confidence
 *     → cross-match our local reference catalog → score → draft
 *
 * The cross-match step is the single biggest accuracy win. Listing pages are
 * reliable about *which* watch they're selling (brand, reference, price) and
 * unreliable about its specifications, which are often copy-paste or absent.
 * Our catalog is the reverse: no price intelligence, but correct specs. So we
 * take identity and price from the page, and specs from the catalog whenever
 * the reference matches.
 */

import { fetchPage, normalizeUrl } from './fetchPage.js';
import { extractFromHtml, CONF } from './extract.js';
import { parserFor, siteNameFor } from './sites.js';
import { getCatalogWatches, findByCatalogId } from '../store.js';

/** Normalise a reference for comparison: 126610LN === 126610-LN === 126610 ln */
function refKey(ref) {
  return String(ref || '')
    .toUpperCase()
    .replace(/[\s._/-]/g, '');
}

function tokenise(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 1);
}

/**
 * Find the catalog entry a set of extracted fields refers to.
 * Returns {watch, score, how} or null. Score is 0–1.
 */
export function matchCatalog(fields) {
  const watches = getCatalogWatches();
  if (!watches.length) return null;

  const key = refKey(fields.reference);
  const brand = String(fields.brand || '').toLowerCase();

  // 1. Exact reference match — the strongest signal there is.
  if (key.length >= 4) {
    const exact = watches.filter((w) => refKey(w.reference) === key);
    if (exact.length === 1) return { watch: exact[0], score: 1, how: 'exact reference match' };
    if (exact.length > 1) {
      const byBrand = exact.find((w) => brand && w.brand.toLowerCase().includes(brand));
      if (byBrand) return { watch: byBrand, score: 1, how: 'reference and brand match' };
      return { watch: exact[0], score: 0.9, how: 'reference match' };
    }

    // 2. Reference contained in, or containing, a catalog reference. Catches
    //    "126610LN-0001" style retailer suffixes and truncations.
    const partial = watches.filter((w) => {
      const wk = refKey(w.reference);
      return wk.length >= 4 && (wk.startsWith(key) || key.startsWith(wk));
    });
    if (partial.length === 1) return { watch: partial[0], score: 0.85, how: 'partial reference match' };
  }

  // 3. Brand plus model-token overlap.
  if (brand) {
    const titleTokens = new Set([...tokenise(fields.model), ...tokenise(fields.title)]);
    if (titleTokens.size) {
      let best = null;
      for (const w of watches) {
        if (!w.brand.toLowerCase().includes(brand) && !brand.includes(w.brand.toLowerCase())) continue;
        const modelTokens = [...tokenise(w.model), ...tokenise(w.nickname)];
        if (!modelTokens.length) continue;
        const hits = modelTokens.filter((t) => titleTokens.has(t)).length;
        const score = hits / modelTokens.length;
        if (score > 0.5 && (!best || score > best.score)) {
          best = { watch: w, score: Math.min(0.75, 0.4 + score * 0.4), how: 'brand and model name match' };
        }
      }
      if (best) return best;
    }
  }

  return null;
}

/** Specification fields we're willing to take from the catalog. */
const SPEC_FIELDS = [
  'caseMm', 'thicknessMm', 'lugToLug', 'lugWidth', 'caseMaterial', 'crystal',
  'dial', 'movement', 'movementType', 'powerReserve', 'waterResistance',
  'bracelet', 'productionYears', 'category', 'nickname',
];

/**
 * Build the draft the review screen edits, merging page data with catalog data.
 */
function buildDraft(fields, provenance, match, context) {
  const spec = {
    brand: fields.brand || '',
    model: fields.model || '',
    reference: fields.reference || '',
    nickname: '',
    category: '',
    caseMm: null,
    thicknessMm: null,
    lugToLug: null,
    lugWidth: null,
    caseMaterial: '',
    crystal: '',
    dial: '',
    movement: '',
    movementType: '',
    powerReserve: null,
    waterResistance: null,
    bracelet: '',
    productionYears: '',
    retail: fields.retail ?? null,
    marketPrice: fields.marketPrice ?? null,
  };

  const sources = {};
  for (const [k, v] of Object.entries(fields)) {
    if (k in spec && v !== null && v !== undefined && v !== '') {
      spec[k] = v;
      sources[k] = provenance[k]?.source || 'page';
    }
  }

  // Fill gaps from the catalog; never overwrite something the page stated.
  if (match && match.score >= 0.75) {
    const w = match.watch;
    for (const key of SPEC_FIELDS) {
      const empty = spec[key] === '' || spec[key] === null || spec[key] === undefined;
      const weak = (provenance[key]?.confidence ?? 0) <= CONF.LOOSE;
      if ((empty || weak) && w[key] !== undefined && w[key] !== null && w[key] !== '') {
        spec[key] = w[key];
        sources[key] = `reference catalog (${match.how})`;
      }
    }
    if (!spec.brand) { spec.brand = w.brand; sources.brand = 'reference catalog'; }
    if (!spec.model) { spec.model = w.model; sources.model = 'reference catalog'; }
    if (!spec.reference) { spec.reference = w.reference; sources.reference = 'reference catalog'; }
    if (spec.retail == null && w.retail != null) { spec.retail = w.retail; sources.retail = 'reference catalog'; }
    if (spec.marketPrice == null && w.marketPrice != null) {
      spec.marketPrice = w.marketPrice;
      sources.marketPrice = 'reference catalog estimate';
    }
  }

  // The listing's asking price is the best available current value, and it's
  // more current than any catalog estimate, so it wins for valuation.
  const listingPrice = fields.price ?? null;

  return {
    spec,
    sources,
    listing: {
      url: context.finalUrl,
      site: context.site,
      price: listingPrice,
      currency: fields.currency || null,
      condition: fields.condition || '',
      boxPapers: fields.boxPapers || '',
      year: fields.year ?? null,
      imageUrl: fields.imageUrl || null,
      title: fields.title || '',
    },
    catalogId: match && match.score >= 0.85 ? match.watch.id : null,
    match: match ? { id: match.watch.id, how: match.how, score: match.score, label: `${match.watch.brand} ${match.watch.model} ${match.watch.reference}` } : null,
  };
}

/**
 * How much of this should the user double-check? Drives the review screen's
 * banner. We're deliberately conservative: a confident-looking import that is
 * quietly wrong is worse than one that asks for a glance.
 */
function assess(draft, provenance, diagnostics) {
  const problems = [];
  const notes = [];

  if (!draft.spec.brand) problems.push('No brand could be read from the page.');
  if (!draft.spec.model && !draft.listing.title) problems.push('No model name could be read from the page.');
  if (!draft.spec.reference) notes.push('No reference number found — specs could not be verified against the catalog.');
  if (draft.listing.price == null) notes.push('No price found on the page.');

  if (diagnostics.likelyJsRendered) {
    problems.push(
      'This page appears to build itself in JavaScript, so very little of it could be read. ' +
      'Opening the listing and using "Paste page text" will usually work better.'
    );
  }
  if (!diagnostics.hadJsonLdProduct && !draft.match) {
    notes.push('This page carries no structured product data, so fields were inferred from its text.');
  }
  if (draft.match && draft.match.score < 0.85) {
    notes.push(`Matched to "${draft.match.label}" by ${draft.match.how} — confirm it is the right reference.`);
  }

  const lowConfidence = Object.entries(provenance)
    .filter(([, p]) => p.confidence <= CONF.LOOSE)
    .map(([k]) => k);

  // Identity is what matters; a missing lug width is not a quality problem.
  const identityFields = ['brand', 'model', 'reference', 'price'];
  const identityKnown = identityFields.filter((k) =>
    k === 'price' ? draft.listing.price != null : Boolean(draft.spec[k])
  ).length;

  let quality = 'good';
  if (problems.length) quality = 'poor';
  else if (identityKnown <= 2 || lowConfidence.length > 4) quality = 'fair';
  else if (draft.match && draft.match.score >= 0.85 && identityKnown === 4) quality = 'excellent';

  return { quality, problems, notes, lowConfidence };
}

/* ------------------------------------------------------------------ *
 * Entry points
 * ------------------------------------------------------------------ */

/** Parse already-obtained HTML. Shared by the link and paste paths. */
export function buildFromHtml(html, url, { transportLabel = null } = {}) {
  const site = siteNameFor(url);
  const { fields, provenance, diagnostics } = extractFromHtml(html, url, parserFor(url));
  const match = matchCatalog(fields);
  const draft = buildDraft(fields, provenance, match, { finalUrl: url, site });
  const report = assess(draft, provenance, diagnostics);

  return {
    draft,
    report,
    provenance,
    diagnostics,
    transportLabel,
    duplicate: draft.catalogId ? findByCatalogId(draft.catalogId) : null,
  };
}

/** The main path: a pasted link. */
export async function importFromUrl(rawUrl) {
  const url = normalizeUrl(rawUrl);
  const page = await fetchPage(url);
  return buildFromHtml(page.html, page.finalUrl || url, { transportLabel: page.transportLabel });
}

/**
 * Fallback path: the user pasted the page's text or HTML. Works when a site
 * blocks fetching entirely, or renders purely client-side.
 */
export function importFromPastedText(text, url = 'https://example.invalid/') {
  const trimmed = String(text || '').trim();
  if (!trimmed) throw new Error('Paste the listing text first.');
  // Wrap plain text so the DOM parser and text strategies still work on it.
  const html = /<\s*(html|body|div|script|meta)\b/i.test(trimmed)
    ? trimmed
    : `<html><body><p>${trimmed.replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]))}</p></body></html>`;
  return buildFromHtml(html, url, { transportLabel: 'text you pasted' });
}

export { siteNameFor, normalizeUrl };
