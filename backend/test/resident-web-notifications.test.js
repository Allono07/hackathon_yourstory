const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function loadCore() {
  return import(pathToFileURL(path.resolve(__dirname, '../public/resident/notificationsCore.js')).href);
}

test('notificationsCore normalizes admin broadcast driverId and merges without duplicates', async () => {
  const core = await loadCore();
  const now = new Date().toISOString();
  const earlier = new Date(Date.now() - 10 * 60_000).toISOString();

  const remote = [
    {
      id: 'delivery:10',
      source: 'delivery',
      type: 'waste_route_issue',
      driverId: 'admin-broadcast',
      title: 'Public Holiday Collection Delay',
      body: 'No pickup scheduled today.',
      createdAt: now,
    },
    {
      id: 'delivery:9',
      source: 'delivery',
      type: 'waste_collection_street_alert',
      title: 'Waste collection vehicle nearby',
      body: 'Auto is 120m away',
      createdAt: earlier,
    },
  ];

  const local = [
    // Duplicate of delivery:10 within 3m -> omitted
    {
      id: 'local:dup',
      source: 'device',
      type: 'waste_admin_broadcast',
      title: 'Public Holiday Collection Delay',
      body: 'Duplicate foreground push',
      createdAt: now,
    },
    // Distinct local push -> preserved
    {
      id: 'local:call',
      source: 'device',
      type: 'automated_call',
      title: 'Automated collection call',
      body: 'Attempted call alert',
      createdAt: new Date(Date.now() - 2 * 60_000).toISOString(),
    },
  ];

  const merged = core.mergeNotifications(remote, local);
  assert.equal(merged.length, 3);
  assert.equal(merged[0].id, 'delivery:10');
  assert.equal(merged[0].type, 'waste_admin_broadcast');
  assert.equal(core.getCategoryLabel(merged[0].type), 'Broadcast');
  assert.equal(core.filterByCategoryTab(merged, core.NOTIF_FILTER_UPDATES).length, 1);
  assert.equal(core.filterByCategoryTab(merged, core.NOTIF_FILTER_ALERTS).length, 2);
});

test('createNotificationStorage persists per-resident dismissals, clearAll cutoff, and unread counts', async () => {
  const core = await loadCore();
  const mem = new Map();
  const mockStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
  };

  let activeResident = 'res-1';
  const store = core.createNotificationStorage(() => activeResident, mockStorage);
  const t1 = new Date(Date.now() - 120_000).toISOString();
  const t2 = new Date(Date.now() - 60_000).toISOString();
  const t3 = new Date(Date.now() + 60_000).toISOString();

  store.recordIncoming({ id: 'n1', type: 'waste_admin_broadcast', title: 'Delay', timestamp: t1 });
  store.recordIncoming({ id: 'n2', type: 'waste_collection_street_alert', title: 'Nearby', timestamp: t2 });

  const all = store.readLocalHistory();
  assert.equal(all.length, 2);
  assert.equal(core.countUnreadNotifications(all, store.readPrefs().lastSeenMs), 2);

  store.markAllRead(all);
  assert.equal(core.countUnreadNotifications(all, store.readPrefs().lastSeenMs), 0);

  store.removeItem(all[0]);
  const visibleAfterRemove = core.filterVisibleNotifications(
    core.mergeNotifications([{ id: 'n2', type: 'waste_collection_street_alert', title: 'Nearby', createdAt: t2 }, { id: 'n1', type: 'waste_admin_broadcast', title: 'Delay', createdAt: t1 }], store.readLocalHistory()),
    store.readPrefs(),
  );
  assert.deepEqual(visibleAfterRemove.map((x) => x.id), ['n1']);

  store.clearAll([{ id: 'n1', createdAt: t1 }, { id: 'n2', createdAt: t2 }]);
  const visibleAfterClear = core.filterVisibleNotifications(
    [{ id: 'n2', createdAt: t2 }, { id: 'n3', createdAt: t3 }].map(core.normalizeNotificationItem),
    store.readPrefs(),
  );
  // Newer event n3 arriving after clear cutoff remains visible; n2 before cutoff stays cleared
  assert.deepEqual(visibleAfterClear.map((x) => x.id), ['n3']);
});

test('describeTodayStatus and formatNotificationTimestamp handle status states safely', async () => {
  const core = await loadCore();
  assert.equal(core.describeTodayStatus({ assigned: false }).headline, 'No vehicle assigned yet');
  assert.equal(
    core.describeTodayStatus({ assigned: true, collectedToday: true, completedAtIst: '8:45 AM' }).headline,
    'Collected today at 8:45 AM',
  );
  assert.equal(
    core.describeTodayStatus({ assigned: true, fresh: true, estimatedMinutes: 4 }).headline,
    'Vehicle active nearby • approx. 4 min',
  );
  const now = new Date(2026, 11, 13, 15, 0, 0);
  const sameDay = new Date(2026, 11, 13, 9, 5, 0);
  assert.equal(core.formatNotificationTimestamp(sameDay, { now }), '9:05 AM');
  assert.equal(core.formatNotificationTimestamp(sameDay, { full: true, now }), 'Today, 9:05 AM');
});
