'use strict';
const CACHE = 'trashbuddy-resident-shell-v18';
const NETWORK_FIRST_PATHS = [
  '/resident/',
  '/resident/index.html',
  '/resident/style.css',
  '/resident/app.js',
  '/resident/notificationsCore.js',
  '/resident/aiAssistant.js',
];
const STATIC_ASSETS = [
  '/resident/mascot.png',
  '/resident/images/auto.webp',
  '/resident/manifest.webmanifest',
  '/resident/icons/icon-192.png',
  '/resident/icons/icon-512.png',
  '/support.png',
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => cache.addAll([...NETWORK_FIRST_PATHS, ...STATIC_ASSETS]))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(Promise.all([
    caches.keys().then(keys => Promise.all(
      keys.filter(key => key.startsWith('trashbuddy-resident-') && key !== CACHE).map(key => caches.delete(key)),
    )),
    self.clients.claim(),
  ]));
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // Auth, API, and socket traffic always goes directly to the backend.
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/auth/') || url.pathname.startsWith('/socket.io/')) return;
  if (request.mode === 'navigate' && url.pathname.startsWith('/resident/')) {
    event.respondWith(
      fetch(request)
        .then(response => {
          if (response.ok) caches.open(CACHE).then(cache => cache.put('/resident/index.html', response.clone()));
          return response;
        })
        .catch(() => caches.match('/resident/index.html')),
    );
    return;
  }
  if (NETWORK_FIRST_PATHS.includes(url.pathname)) {
    event.respondWith(
      fetch(request)
        .then(response => {
          if (response.ok) caches.open(CACHE).then(cache => cache.put(url.pathname, response.clone()));
          return response;
        })
        .catch(() => caches.match(url.pathname) || caches.match(request)),
    );
    return;
  }
  if (STATIC_ASSETS.includes(url.pathname)) {
    event.respondWith(caches.match(request).then(cached => {
      const update = fetch(request).then(response => {
        if (response.ok) caches.open(CACHE).then(cache => cache.put(request, response.clone()));
        return response;
      });
      return cached || update;
    }));
  }
});
