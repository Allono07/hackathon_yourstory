'use strict';

// This worker is registered only when the backend enables browser push and a
// resident turns it on. Keep Firebase imports at top level for classic workers.
importScripts('https://www.gstatic.com/firebasejs/13.1.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/13.1.0/firebase-messaging-compat.js');

self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));

let messaging;
async function initializeMessaging() {
  if (messaging) return messaging;
  const response = await fetch('/api/public/config', {cache: 'no-store'});
  if (!response.ok) throw new Error('Could not load notification settings.');
  const config = await response.json();
  if (config.webPush?.enabled !== true) throw new Error('Browser push is disabled.');
  const firebaseConfig = config.firebaseWeb || {};
  if (!firebaseConfig.apiKey || !firebaseConfig.projectId || !firebaseConfig.messagingSenderId || !firebaseConfig.appId)
    throw new Error('Firebase web configuration is incomplete.');
  const app = firebase.apps.length ? firebase.app() : firebase.initializeApp(firebaseConfig);
  messaging = firebase.messaging(app);
  messaging.onBackgroundMessage(payload => {
    const note = payload.notification || payload.data || {};
    if ('BroadcastChannel' in self) {
      try {
        const ch = new BroadcastChannel('trashbuddy-notifications');
        ch.postMessage({ ...(payload.data || {}), title: note.title || '', body: note.body || '' });
        ch.close();
      } catch (_) {}
    }
    if (!note.title) return;
    return self.registration.showNotification(note.title, {
      body: note.body || '',
      icon: '/resident/icons/icon-192.png',
      badge: '/resident/icons/icon-192.png',
      tag: payload.data?.type || 'trashbuddy-alert',
    });
  });
  return messaging;
}

self.addEventListener('activate', event => {
  event.waitUntil(Promise.all([
    self.clients.claim(),
    initializeMessaging().catch(error => console.warn('Web push worker initialization skipped', error)),
  ]));
});
