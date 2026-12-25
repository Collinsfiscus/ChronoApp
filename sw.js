/**
 * sw.js — offline support.
 *
 * The app shell is cached so ChronoApp opens with no network at all. Imports
 * obviously need the network, and those requests are never cached: a stale
 * listing price would be worse than an honest failure.
 */

const VERSION = 'chronoapp-v1';

const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/app.css',
  './js/app.js',
  './js/ui.js',
  './js/db.js',
  './js/store.js',
  './js/views/collection.js',
  './js/views/detail.js',
  './js/views/insights.js',
  './js/views/settings.js',
  './js/views/importView.js',
  './js/import/index.js',
  './js/import/extract.js',
  './js/import/sites.js',
  './js/import/fetchPage.js',
  './data/catalog.json',
  './assets/icon.svg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(VERSION)
      // addAll is all-or-nothing; one missing optional file should not stop
      // the whole install, so add them individually.
      .then((cache) => Promise.all(SHELL.map((url) => cache.add(url).catch(() => {}))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Only ever serve our own files from cache.
  if (url.origin !== self.location.origin) return;

  // Network-first for the document so a deployed update is picked up promptly.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((res) => {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put('./index.html', copy));
          return res;
        })
        .catch(() => caches.match('./index.html').then((r) => r || caches.match('./')))
    );
    return;
  }

  // Cache-first for the shell, refreshing in the background.
  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(VERSION).then((c) => c.put(request, copy));
          }
          return res;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});
