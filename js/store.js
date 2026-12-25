/**
 * store.js — application state.
 *
 * The whole collection lives in one in-memory object so views can render
 * synchronously. Every mutation goes through `commit()`, which persists to
 * IndexedDB and notifies subscribers. Nothing leaves the device.
 */

import { db } from './db.js';
import { parseYear } from './year.js';

const STATE_KEY = 'state';
const SCHEMA_VERSION = 1;

/** @typedef {'owned'|'wishlist'|'sold'} ItemStatus */

const DEFAULT_SETTINGS = {
  currency: 'USD',
  theme: 'dark',
  /** Treat catalog market price as current value when no override is set. */
  useCatalogValues: true,
  collectionView: 'grid',
};

function emptyState() {
  return {
    schemaVersion: SCHEMA_VERSION,
    items: [],
    /** User edits to catalog prices, keyed by catalog id. */
    priceOverrides: {},
    settings: { ...DEFAULT_SETTINGS },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

let state = emptyState();
let catalog = { meta: {}, watches: [] };
let catalogById = new Map();
const listeners = new Set();

/* ------------------------------------------------------------------ *
 * Lifecycle
 * ------------------------------------------------------------------ */

export async function loadCatalog() {
  const res = await fetch('data/catalog.json', { cache: 'no-cache' });
  if (!res.ok) throw new Error(`Could not load watch catalog (HTTP ${res.status}).`);
  catalog = await res.json();
  catalogById = new Map(catalog.watches.map((w) => [w.id, w]));
  return catalog;
}

export async function loadState() {
  const stored = await db.get(STATE_KEY);
  if (stored && typeof stored === 'object') {
    state = migrate(stored);
  }
  return state;
}

function migrate(stored) {
  const next = { ...emptyState(), ...stored };
  next.settings = { ...DEFAULT_SETTINGS, ...(stored.settings || {}) };
  next.items = Array.isArray(stored.items) ? stored.items.map(normalizeItem) : [];
  next.priceOverrides = stored.priceOverrides || {};
  next.schemaVersion = SCHEMA_VERSION;
  return next;
}

function normalizeItem(item) {
  return syncYearBounds({
    id: item.id || uid(),
    catalogId: item.catalogId || null,
    custom: item.custom || null,
    status: item.status === 'wishlist' || item.status === 'sold' ? item.status : 'owned',
    purchaseDate: item.purchaseDate || '',
    purchasePrice: numOrNull(item.purchasePrice),
    dealer: item.dealer || '',
    serial: item.serial || '',
    condition: item.condition || '',
    boxPapers: item.boxPapers || '',
    valueOverride: numOrNull(item.valueOverride),
    notes: item.notes || '',
    photoIds: Array.isArray(item.photoIds) ? item.photoIds : [],
    coverPhotoId: item.coverPhotoId || null,
    serviceLog: Array.isArray(item.serviceLog) ? item.serviceLog : [],
    wears: Array.isArray(item.wears) ? item.wears : [],
    strapsOwned: Array.isArray(item.strapsOwned) ? item.strapsOwned : [],
    sold: item.sold || null,
    targetPrice: numOrNull(item.targetPrice),
    priority: item.priority || 'medium',
    tags: Array.isArray(item.tags) ? item.tags : [],
    /** How it entered the collection: purchase, gift, inherited or trade. */
    acquisition: item.acquisition || 'purchase',
    /** Who it came from, when it was a gift or inheritance. */
    acquiredFrom: item.acquiredFrom || '',
    // Free text, because a production year is often a range or an estimate.
    // The parsed bounds ride alongside so an era can still be sorted on.
    year: item.year === null || item.year === undefined ? '' : String(item.year).trim(),
    yearFrom: null,
    yearTo: null,
    sourceUrl: item.sourceUrl || '',
    sourceSite: item.sourceSite || '',
    sourceTitle: item.sourceTitle || '',
    importedAt: item.importedAt || '',
    /** Where each spec field came from, so the user can audit an import. */
    fieldSources: item.fieldSources || {},
    createdAt: item.createdAt || new Date().toISOString(),
    updatedAt: item.updatedAt || new Date().toISOString(),
  });
}

/** Keep the numeric year bounds in step with the text the user typed. */
function syncYearBounds(item) {
  const parsed = parseYear(item.year);
  item.yearFrom = parsed ? parsed.from : null;
  item.yearTo = parsed ? parsed.to : null;
  return item;
}

/* ------------------------------------------------------------------ *
 * Subscriptions
 * ------------------------------------------------------------------ */

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

let saveTimer = null;

async function commit({ silent = false } = {}) {
  state.updatedAt = new Date().toISOString();
  // Debounce writes so rapid edits (e.g. typing in a notes field) don't
  // hammer IndexedDB, but never lose the final value.
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    db.set(STATE_KEY, structuredClone(state)).catch((err) => {
      console.error('Failed to save state', err);
      window.dispatchEvent(new CustomEvent('chrono:save-error', { detail: err }));
    });
  }, 150);
  if (!silent) listeners.forEach((fn) => fn(state));
}

/** Force an immediate flush — used before export and on page hide. */
export async function flush() {
  clearTimeout(saveTimer);
  await db.set(STATE_KEY, structuredClone(state));
}

/* ------------------------------------------------------------------ *
 * Reads
 * ------------------------------------------------------------------ */

export const getState = () => state;
export const getSettings = () => state.settings;
export const getCatalog = () => catalog;
export const getCatalogMeta = () => catalog.meta || {};
export const getCatalogWatches = () => catalog.watches;
export const getCatalogWatch = (id) => catalogById.get(id) || null;
export const getItems = () => state.items;
export const getItem = (id) => state.items.find((i) => i.id === id) || null;
export const getOwned = () => state.items.filter((i) => i.status === 'owned');
export const getWishlist = () => state.items.filter((i) => i.status === 'wishlist');
export const getSold = () => state.items.filter((i) => i.status === 'sold');

/** Has this catalog reference already been added, in any status? */
export function findByCatalogId(catalogId) {
  return state.items.find((i) => i.catalogId === catalogId) || null;
}

/**
 * The full watch spec behind an item: the catalog entry, a custom entry, or a
 * catalog entry with the user's local price override applied.
 */
export function specFor(item) {
  if (!item) return null;
  // An item's own spec always wins. Imports copy the merged result into
  // `custom`, so editing a watch never has to reason about whether a field
  // came from the catalog or from the listing it was imported from.
  if (item.custom) {
    const base = item.catalogId ? catalogById.get(item.catalogId) : null;
    return base ? { ...base, ...stripEmpty(item.custom) } : item.custom;
  }
  if (item.catalogId) {
    const base = catalogById.get(item.catalogId);
    if (base) {
      const override = state.priceOverrides[item.catalogId];
      return override ? { ...base, ...override } : base;
    }
  }
  return null;
}

/** Drop blank values so a catalog fallback can show through. */
function stripEmpty(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj || {})) {
    if (v !== '' && v !== null && v !== undefined) out[k] = v;
  }
  return out;
}

export function displayName(item) {
  const spec = specFor(item);
  if (!spec) return 'Unknown watch';
  return `${spec.brand} ${spec.model}`.trim();
}

/** Best current value estimate, in order of confidence. */
export function currentValue(item) {
  if (item.valueOverride != null) return item.valueOverride;
  const spec = specFor(item);
  if (state.settings.useCatalogValues && spec && spec.marketPrice != null) return spec.marketPrice;
  if (item.purchasePrice != null) return item.purchasePrice;
  return null;
}

/* ------------------------------------------------------------------ *
 * Derived statistics
 * ------------------------------------------------------------------ */

export function collectionStats() {
  const owned = getOwned();
  let value = 0;
  let cost = 0;
  let valued = 0;
  let costed = 0;

  for (const item of owned) {
    const v = currentValue(item);
    if (v != null) {
      value += v;
      valued += 1;
    }
    if (item.purchasePrice != null) {
      cost += item.purchasePrice;
      costed += 1;
    }
  }

  // Only compare against cost where we have both figures, otherwise the
  // gain/loss is comparing different subsets and is meaningless.
  let comparableValue = 0;
  let comparableCost = 0;
  for (const item of owned) {
    const v = currentValue(item);
    if (v != null && item.purchasePrice != null) {
      comparableValue += v;
      comparableCost += item.purchasePrice;
    }
  }

  const gain = comparableValue - comparableCost;

  return {
    count: owned.length,
    value,
    cost,
    valued,
    costed,
    comparableValue,
    comparableCost,
    gain,
    gainPct: comparableCost > 0 ? (gain / comparableCost) * 100 : null,
    complete: valued === owned.length && owned.length > 0,
    wishlistCount: getWishlist().length,
    wishlistValue: getWishlist().reduce((sum, i) => sum + (currentValue(i) || 0), 0),
    soldCount: getSold().length,
  };
}

export function brandBreakdown(status = 'owned') {
  const map = new Map();
  for (const item of state.items.filter((i) => i.status === status)) {
    const spec = specFor(item);
    if (!spec) continue;
    const key = spec.brand;
    const entry = map.get(key) || { brand: key, count: 0, value: 0 };
    entry.count += 1;
    entry.value += currentValue(item) || 0;
    map.set(key, entry);
  }
  return [...map.values()].sort((a, b) => b.value - a.value || b.count - a.count);
}

export function wearStats() {
  const owned = getOwned();
  const rows = owned
    .map((item) => {
      const wears = item.wears.length;
      const cost = item.purchasePrice;
      return {
        item,
        wears,
        lastWorn: item.wears.length ? item.wears.slice().sort().at(-1) : null,
        costPerWear: cost != null && wears > 0 ? cost / wears : null,
      };
    })
    .sort((a, b) => b.wears - a.wears);
  return {
    rows,
    totalWears: rows.reduce((s, r) => s + r.wears, 0),
    neverWorn: rows.filter((r) => r.wears === 0).length,
  };
}

/** Which watch was worn on a given ISO date, if any. */
export function wornOn(isoDate) {
  return state.items.filter((i) => i.wears.includes(isoDate));
}

/* ------------------------------------------------------------------ *
 * Mutations
 * ------------------------------------------------------------------ */

export function uid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

function numOrNull(v) {
  if (v === '' || v === null || v === undefined) return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? n : null;
}

export function addItem(partial) {
  const item = normalizeItem({ ...partial, id: uid(), createdAt: new Date().toISOString() });
  state.items.push(item);
  commit();
  return item;
}

export function addFromCatalog(catalogId, status = 'owned', extra = {}) {
  return addItem({ catalogId, status, ...extra });
}

export function updateItem(id, patch) {
  const item = getItem(id);
  if (!item) return null;
  const numericFields = ['purchasePrice', 'valueOverride', 'targetPrice'];
  for (const [key, value] of Object.entries(patch)) {
    item[key] = numericFields.includes(key) ? numOrNull(value) : value;
  }
  if ('year' in patch) syncYearBounds(item);
  item.updatedAt = new Date().toISOString();
  commit();
  return item;
}

export async function removeItem(id) {
  const item = getItem(id);
  if (!item) return;
  // Clean up the item's photo blobs so they don't orphan in IndexedDB.
  await Promise.all(item.photoIds.map((pid) => db.deletePhoto(pid).catch(() => {})));
  state.items = state.items.filter((i) => i.id !== id);
  commit();
}

export function setStatus(id, status) {
  const item = getItem(id);
  if (!item) return null;
  item.status = status;
  if (status === 'owned' && !item.purchaseDate) {
    item.purchaseDate = new Date().toISOString().slice(0, 10);
  }
  item.updatedAt = new Date().toISOString();
  commit();
  return item;
}

export function markSold(id, { date, price }) {
  const item = getItem(id);
  if (!item) return null;
  item.status = 'sold';
  item.sold = { date: date || new Date().toISOString().slice(0, 10), price: numOrNull(price) };
  item.updatedAt = new Date().toISOString();
  commit();
  return item;
}

export function toggleWear(id, isoDate) {
  const item = getItem(id);
  if (!item) return null;
  const date = isoDate || new Date().toISOString().slice(0, 10);
  const idx = item.wears.indexOf(date);
  if (idx >= 0) item.wears.splice(idx, 1);
  else item.wears.push(date);
  item.updatedAt = new Date().toISOString();
  commit();
  return item;
}

export function addService(id, entry) {
  const item = getItem(id);
  if (!item) return null;
  item.serviceLog.push({
    id: uid(),
    date: entry.date || new Date().toISOString().slice(0, 10),
    what: entry.what || '',
    cost: numOrNull(entry.cost),
    by: entry.by || '',
  });
  item.serviceLog.sort((a, b) => String(b.date).localeCompare(String(a.date)));
  item.updatedAt = new Date().toISOString();
  commit();
  return item;
}

export function removeService(id, serviceId) {
  const item = getItem(id);
  if (!item) return null;
  item.serviceLog = item.serviceLog.filter((s) => s.id !== serviceId);
  commit();
  return item;
}

export function setPriceOverride(catalogId, fields) {
  const clean = {};
  if (fields.retail !== undefined) clean.retail = numOrNull(fields.retail);
  if (fields.marketPrice !== undefined) clean.marketPrice = numOrNull(fields.marketPrice);
  state.priceOverrides[catalogId] = { ...(state.priceOverrides[catalogId] || {}), ...clean };
  commit();
}

export function clearPriceOverride(catalogId) {
  delete state.priceOverrides[catalogId];
  commit();
}

export function updateSettings(patch) {
  Object.assign(state.settings, patch);
  commit();
}

/* ------------------------------------------------------------------ *
 * Photos
 * ------------------------------------------------------------------ */

/** Downscale on the way in so a 12 MP phone photo doesn't eat the quota. */
async function compressImage(file, maxEdge = 1600, quality = 0.82) {
  if (!file.type.startsWith('image/')) throw new Error('That file is not an image.');
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d').drawImage(bitmap, 0, 0, w, h);
  bitmap.close?.();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
  return blob || file;
}

export async function addPhoto(itemId, file) {
  const item = getItem(itemId);
  if (!item) throw new Error('Watch not found.');
  const blob = await compressImage(file);
  const photoId = uid();
  await db.putPhoto(photoId, blob);
  item.photoIds.push(photoId);
  if (!item.coverPhotoId) item.coverPhotoId = photoId;
  item.updatedAt = new Date().toISOString();
  commit();
  return photoId;
}

/**
 * Store an already-fetched image Blob (e.g. a listing photo) against an item.
 * Goes through the same downscaling path as a camera upload.
 */
export async function addPhotoBlob(itemId, blob, { makeCover = true } = {}) {
  const item = getItem(itemId);
  if (!item) throw new Error('Watch not found.');
  let stored = blob;
  try {
    stored = await compressImage(blob);
  } catch {
    // Some formats (AVIF on older browsers, SVG) won't decode to a canvas.
    // Keeping the original is better than losing the photo.
  }
  const photoId = uid();
  await db.putPhoto(photoId, stored);
  item.photoIds.push(photoId);
  if (makeCover || !item.coverPhotoId) item.coverPhotoId = photoId;
  item.updatedAt = new Date().toISOString();
  commit();
  return photoId;
}

export async function deletePhoto(itemId, photoId) {
  const item = getItem(itemId);
  if (!item) return;
  await db.deletePhoto(photoId).catch(() => {});
  item.photoIds = item.photoIds.filter((p) => p !== photoId);
  if (item.coverPhotoId === photoId) item.coverPhotoId = item.photoIds[0] || null;
  commit();
}

export function setCoverPhoto(itemId, photoId) {
  const item = getItem(itemId);
  if (!item) return;
  item.coverPhotoId = photoId;
  commit();
}

const urlCache = new Map();

/** Object URL for a stored photo, cached so cards don't re-create them. */
export async function photoUrl(photoId) {
  if (!photoId) return null;
  if (urlCache.has(photoId)) return urlCache.get(photoId);
  const blob = await db.getPhoto(photoId);
  if (!blob) return null;
  const url = URL.createObjectURL(blob);
  urlCache.set(photoId, url);
  return url;
}

/* ------------------------------------------------------------------ *
 * Export / import — the user's escape hatch
 * ------------------------------------------------------------------ */

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function dataUrlToBlob(dataUrl) {
  const [header, body] = dataUrl.split(',');
  const mime = /:(.*?);/.exec(header)?.[1] || 'image/jpeg';
  const bytes = atob(body);
  const buf = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i += 1) buf[i] = bytes.charCodeAt(i);
  return new Blob([buf], { type: mime });
}

/**
 * Full backup, photos included. This is deliberately self-contained: the file
 * is everything, so it restores on any device with no other dependency.
 */
export async function exportBackup({ includePhotos = true } = {}) {
  await flush();
  const photos = {};
  if (includePhotos) {
    const ids = new Set(state.items.flatMap((i) => i.photoIds));
    for (const id of ids) {
      const blob = await db.getPhoto(id);
      if (blob) photos[id] = await blobToDataUrl(blob);
    }
  }
  return {
    app: 'ChronoApp',
    kind: 'chronoapp-backup',
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    state: structuredClone(state),
    photos,
  };
}

/** Collection as CSV, for spreadsheets and insurance schedules. */
export function exportCsv(status = 'owned') {
  const cols = [
    'Brand', 'Model', 'Reference', 'Nickname', 'Case (mm)', 'Movement',
    'Purchase Date', 'Purchase Price', 'Current Value', 'Gain/Loss',
    'Condition', 'Box & Papers', 'Serial', 'Dealer', 'Times Worn', 'Notes',
  ];
  const esc = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows = state.items
    .filter((i) => status === 'all' || i.status === status)
    .map((item) => {
      const spec = specFor(item) || {};
      const value = currentValue(item);
      const gain = value != null && item.purchasePrice != null ? value - item.purchasePrice : null;
      return [
        spec.brand, spec.model, spec.reference, spec.nickname, spec.caseMm, spec.movement,
        item.purchaseDate, item.purchasePrice, value, gain,
        item.condition, item.boxPapers, item.serial, item.dealer, item.wears.length, item.notes,
      ].map(esc).join(',');
    });
  return [cols.join(','), ...rows].join('\n');
}

/**
 * Restore a backup. `mode` 'replace' wipes first; 'merge' keeps existing items
 * and skips any whose id already exists.
 */
export async function importBackup(payload, { mode = 'replace' } = {}) {
  if (!payload || payload.kind !== 'chronoapp-backup' || !payload.state) {
    throw new Error('That file is not a ChronoApp backup.');
  }
  const incoming = migrate(payload.state);

  if (mode === 'replace') {
    await db.clearAll();
    urlCache.forEach((url) => URL.revokeObjectURL(url));
    urlCache.clear();
    state = incoming;
  } else {
    const existing = new Set(state.items.map((i) => i.id));
    state.items.push(...incoming.items.filter((i) => !existing.has(i.id)));
    state.priceOverrides = { ...incoming.priceOverrides, ...state.priceOverrides };
  }

  for (const [id, dataUrl] of Object.entries(payload.photos || {})) {
    try {
      await db.putPhoto(id, dataUrlToBlob(dataUrl));
    } catch (err) {
      console.warn('Skipped a photo that would not decode', id, err);
    }
  }

  await flush();
  listeners.forEach((fn) => fn(state));
  return state.items.length;
}

export async function wipeEverything() {
  await db.clearAll();
  urlCache.forEach((url) => URL.revokeObjectURL(url));
  urlCache.clear();
  state = emptyState();
  await flush();
  listeners.forEach((fn) => fn(state));
}
