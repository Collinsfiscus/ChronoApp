/**
 * fetchPage.js — retrieving a listing page's HTML.
 *
 * Transport is pluggable because reliability here is mostly a function of how
 * the page is fetched, not how it's parsed. Order of preference:
 *
 *   1. The user's own Cloudflare Worker  — best fidelity, no third party.
 *   2. A public reader/proxy fallback    — works with zero setup.
 *   3. Pasted HTML or text               — always works, never blocked.
 *
 * Each attempt reports which transport produced the page so the import screen
 * can tell the user why a result looks thin.
 */

import { getSettings } from '../store.js';

/** Public fallbacks, tried in order. Kept few and boring on purpose. */
const PUBLIC_FALLBACKS = [
  {
    id: 'allorigins',
    label: 'AllOrigins',
    build: (url) => `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`,
    extract: async (res) => ({ html: await res.text() }),
  },
  {
    id: 'codetabs',
    label: 'CodeTabs',
    build: (url) => `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(url)}`,
    extract: async (res) => ({ html: await res.text() }),
  },
];

export function normalizeUrl(input) {
  let raw = String(input || '').trim();
  if (!raw) throw new Error('Paste a link first.');

  // People paste links with surrounding text, markdown, or angle brackets.
  const found = /https?:\/\/[^\s<>"')\]]+/i.exec(raw);
  if (found) raw = found[0];
  else if (/^[\w.-]+\.[a-z]{2,}(\/|$)/i.test(raw)) raw = `https://${raw}`;

  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('That does not look like a web address.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Only http and https links can be imported.');
  }

  // Strip the tracking junk that makes two links to the same watch look
  // different, so duplicate detection works.
  const drop = [
    'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content',
    'gclid', 'fbclid', 'msclkid', 'mc_cid', 'mc_eid', 'ref', 'referrer',
    '_gl', 'igshid', 'si', 'srsltid',
  ];
  drop.forEach((k) => url.searchParams.delete(k));
  return url.toString();
}

async function tryWorker(url, workerUrl, signal) {
  const endpoint = `${workerUrl.replace(/\/+$/, '')}/?url=${encodeURIComponent(url)}`;
  const res = await fetch(endpoint, { signal });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body) {
    throw new Error(body?.error || `Fetch service returned HTTP ${res.status}.`);
  }
  if (body.error) throw new Error(body.error);
  return {
    html: body.html,
    finalUrl: body.finalUrl || url,
    truncated: Boolean(body.truncated),
    transport: 'worker',
    transportLabel: 'your fetch Worker',
  };
}

async function tryFallback(url, entry, signal) {
  const res = await fetch(entry.build(url), { signal });
  if (!res.ok) throw new Error(`${entry.label} returned HTTP ${res.status}.`);
  const { html } = await entry.extract(res);
  if (!html || html.length < 200) throw new Error(`${entry.label} returned an empty page.`);
  return {
    html,
    finalUrl: url,
    truncated: false,
    transport: entry.id,
    transportLabel: entry.label,
  };
}

/**
 * Fetch a page, trying each transport until one yields usable HTML.
 * Throws with a combined explanation when every route fails.
 */
export async function fetchPage(rawUrl, { timeoutMs = 25000 } = {}) {
  const url = normalizeUrl(rawUrl);
  const { workerUrl, allowPublicProxies = true } = getSettings();
  const attempts = [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    if (workerUrl) {
      try {
        return await tryWorker(url, workerUrl, controller.signal);
      } catch (err) {
        attempts.push(`your Worker (${err.message})`);
      }
    }

    if (allowPublicProxies) {
      for (const entry of PUBLIC_FALLBACKS) {
        try {
          return await tryFallback(url, entry, controller.signal);
        } catch (err) {
          attempts.push(`${entry.label} (${err.message})`);
        }
      }
    }

    const tried = attempts.length ? ` Tried: ${attempts.join('; ')}.` : '';
    const hint = workerUrl
      ? ''
      : ' Setting up your own fetch Worker in Settings makes this far more reliable.';
    throw new Error(`Could not read that page.${tried}${hint}`);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetch a listing's photo as a Blob so it can be stored locally.
 *
 * Tried in order: the user's Worker in image mode, then a direct fetch (which
 * works for the minority of CDNs that send permissive CORS headers), then the
 * public proxies. Returns null rather than throwing — a missing photo should
 * never fail an otherwise good import.
 */
export async function fetchImageBlob(imageUrl, { timeoutMs = 20000 } = {}) {
  if (!imageUrl) return null;
  let url;
  try {
    url = new URL(imageUrl).toString();
  } catch {
    return null;
  }

  const { workerUrl, allowPublicProxies = true } = getSettings();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const asBlob = async (endpoint) => {
    const res = await fetch(endpoint, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    if (!blob.type.startsWith('image/')) throw new Error('not an image');
    if (blob.size < 1024) throw new Error('image too small to be real');
    return blob;
  };

  try {
    if (workerUrl) {
      try {
        return await asBlob(`${workerUrl.replace(/\/+$/, '')}/?image=1&url=${encodeURIComponent(url)}`);
      } catch {
        /* fall through */
      }
    }
    try {
      return await asBlob(url);
    } catch {
      /* fall through */
    }
    if (allowPublicProxies) {
      for (const entry of PUBLIC_FALLBACKS) {
        try {
          return await asBlob(entry.build(url));
        } catch {
          /* try the next one */
        }
      }
    }
    return null;
  } finally {
    clearTimeout(timer);
  }
}
