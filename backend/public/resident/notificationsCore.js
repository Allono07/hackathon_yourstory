'use strict';

export const NOTIF_FILTER_ALL = 'all';
export const NOTIF_FILTER_UPDATES = 'updates';
export const NOTIF_FILTER_ALERTS = 'alerts';

const DEFAULT_TITLES = {
  waste_collection_completed: 'Waste collected',
  waste_admin_broadcast: 'TrashBuddy broadcast',
  waste_collection_street_alert: 'Waste collection vehicle nearby',
  automated_call: 'Automated collection call',
  service_request_update: 'Service request update',
};

const CATEGORY_LABELS = {
  waste_collection_completed: 'Collected',
  waste_admin_broadcast: 'Broadcast',
  waste_route_issue: 'Route update',
  waste_collection_street_alert: 'Vehicle nearby',
  automated_call: 'Auto call',
  service_request_update: 'My report',
};

const STATUS_LABELS = {
  accepted: 'Delivered',
  received: 'Received',
  completed: 'Completed',
  reported: 'Reported',
  failed: 'Delivery failed',
  no_device: 'No active device',
  skipped: 'Muted',
  open: 'Open',
  acknowledged: 'Acknowledged',
  in_progress: 'In progress',
  resolved: 'Resolved',
  rejected: 'Closed',
};

export function normalizeNotificationItem(raw = {}) {
  const driverId = String(raw.driverId || '').trim();
  let type = String(raw.type || '').trim() || 'waste_route_issue';
  if (type === 'waste_route_issue' && driverId === 'admin-broadcast') {
    type = 'waste_admin_broadcast';
  }
  const titleText = String(raw.title || '').trim();
  const createdRaw = raw.createdAt || raw.timestamp || null;
  const parsedMs = createdRaw ? Date.parse(createdRaw) : NaN;
  const createdAt = Number.isFinite(parsedMs) ? new Date(parsedMs).toISOString() : null;

  return {
    id: String(raw.id || `${type}:${createdAt || Date.now()}`),
    source: String(raw.source || 'delivery'),
    type,
    title: titleText || DEFAULT_TITLES[type] || 'TrashBuddy collection update',
    body: String(raw.body || '').trim(),
    street: String(raw.street || '').trim(),
    reason: String(raw.reason || '').trim(),
    driverId,
    requestId: raw.requestId ? String(raw.requestId).trim() : null,
    requestStatus: raw.requestStatus ? String(raw.requestStatus).trim() : null,
    channel: String(raw.channel || 'push').trim() || 'push',
    deliveryStatus: String(raw.deliveryStatus || 'accepted').trim() || 'accepted',
    createdAt,
  };
}

export function isServiceUpdateType(type) {
  return (
    type === 'waste_collection_completed' ||
    type === 'waste_route_issue' ||
    type === 'waste_admin_broadcast' ||
    type === 'service_request_update'
  );
}

export function isProximityAlertType(type) {
  return type === 'waste_collection_street_alert' || type === 'automated_call';
}

export function getCategoryLabel(type) {
  return CATEGORY_LABELS[type] || 'Update';
}

export function getDeliveryStatusLabel(status) {
  const key = String(status || '').trim().toLowerCase();
  if (key in STATUS_LABELS) return STATUS_LABELS[key];
  return key ? key.replaceAll('_', ' ') : 'Received';
}

export function mergeNotifications(remoteList = [], localList = []) {
  const merged = remoteList.map(normalizeNotificationItem);
  for (const rawLocal of localList) {
    const loc = normalizeNotificationItem(rawLocal);
    const locMs = loc.createdAt ? Date.parse(loc.createdAt) : 0;
    const duplicate = merged.some((existing) => {
      if (existing.id === loc.id) return true;
      const sameType = existing.type === loc.type;
      const sameTitle = existing.title.toLowerCase() === loc.title.toLowerCase();
      const exMs = existing.createdAt ? Date.parse(existing.createdAt) : 0;
      const closeInTime = locMs > 0 && exMs > 0 && Math.abs(locMs - exMs) <= 180000;
      return sameType && sameTitle && closeInTime;
    });
    if (!duplicate) merged.push(loc);
  }
  merged.sort((a, b) => {
    const aMs = a.createdAt ? Date.parse(a.createdAt) : 0;
    const bMs = b.createdAt ? Date.parse(b.createdAt) : 0;
    return bMs - aMs;
  });
  return merged;
}

export function filterVisibleNotifications(items = [], { dismissedIds = [], clearedAtMs = 0 } = {}) {
  const dismissedSet = new Set(dismissedIds);
  return items.filter((item) => {
    if (dismissedSet.has(item.id)) return false;
    if (clearedAtMs > 0) {
      const ms = item.createdAt ? Date.parse(item.createdAt) : 0;
      if (ms <= clearedAtMs) return false;
    }
    return true;
  });
}

export function filterByCategoryTab(items = [], filter = NOTIF_FILTER_ALL) {
  if (filter === NOTIF_FILTER_UPDATES) {
    return items.filter((item) => isServiceUpdateType(item.type));
  }
  if (filter === NOTIF_FILTER_ALERTS) {
    return items.filter((item) => isProximityAlertType(item.type));
  }
  return items;
}

export function countUnreadNotifications(items = [], lastSeenMs = 0) {
  return items.filter((item) => {
    const ms = item.createdAt ? Date.parse(item.createdAt) : 0;
    return ms > lastSeenMs;
  }).length;
}

export function formatNotificationTimestamp(isoOrDate, { full = false, now = new Date() } = {}) {
  if (!isoOrDate) return '';
  const dt = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (Number.isNaN(dt.getTime())) return '';

  const hour12 = dt.getHours() % 12 || 12;
  const minute = String(dt.getMinutes()).padStart(2, '0');
  const period = dt.getHours() >= 12 ? 'PM' : 'AM';
  const timePart = `${hour12}:${minute} ${period}`;

  const sameDay =
    dt.getFullYear() === now.getFullYear() &&
    dt.getMonth() === now.getMonth() &&
    dt.getDate() === now.getDate();

  if (sameDay && !full) return timePart;

  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const datePart = `${months[dt.getMonth()]} ${dt.getDate()}`;
  return sameDay ? `Today, ${timePart}` : `${datePart}, ${timePart}`;
}

export function describeTodayStatus(status = {}) {
  if (!status.assigned) {
    return {
      tone: 'neutral',
      headline: 'No vehicle assigned yet',
    };
  }
  if (status.collectedToday) {
    return {
      tone: 'collected',
      headline: status.completedAtIst
        ? `Collected today at ${status.completedAtIst}`
        : 'Collected today',
    };
  }
  if (status.routeIssueToday) {
    return {
      tone: 'issue',
      headline: 'Route issue reported today',
    };
  }
  if (status.fresh) {
    const etaPart =
      Number.isFinite(status.estimatedMinutes) && status.estimatedMinutes !== null
        ? ` • approx. ${status.estimatedMinutes} min`
        : '';
    return {
      tone: 'active',
      headline: `Vehicle active nearby${etaPart}`,
    };
  }
  return {
    tone: 'scheduled',
    headline: 'Scheduled for today',
  };
}

export function mapRequestsToFallbackNotifications(requests = []) {
  return requests.slice(0, 15).map((r) => {
    const rawStatus = String(r.status || 'open').trim() || 'open';
    const rawCat = String(r.category || 'OTHER').trim() || 'OTHER';
    const human = (s) =>
      s
        .toLowerCase()
        .split('_')
        .filter(Boolean)
        .map((w) => w[0].toUpperCase() + w.slice(1))
        .join(' ') || 'Update';
    return normalizeNotificationItem({
      id: `request:${r.id || ''}`,
      source: 'service_request',
      type: 'service_request_update',
      title: `${human(rawCat)} • ${human(rawStatus)}`,
      body: String(r.resolution_note || r.description || '').trim(),
      street: [r.street_name, r.locality].filter(Boolean).join(', '),
      reason: String(r.resolution_note || '').trim(),
      requestId: r.id ? String(r.id) : null,
      requestStatus: rawStatus,
      channel: 'service_request',
      deliveryStatus: rawStatus,
      createdAt: r.updated_at || r.created_at || null,
    });
  });
}

export function createNotificationStorage(residentIdProvider, storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  const MAX_LOCAL = 50;
  const MAX_DISMISSED = 200;

  const key = (suffix) => `residentNotif_${suffix}_${residentIdProvider() || 'anon'}`;

  const readJson = (suffix, fallback) => {
    if (!storage) return fallback;
    try {
      const raw = storage.getItem(key(suffix));
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  };

  const writeJson = (suffix, value) => {
    if (!storage) return;
    try {
      storage.setItem(key(suffix), JSON.stringify(value));
    } catch {}
  };

  return {
    readPrefs() {
      return {
        dismissedIds: Array.isArray(readJson('dismissed', [])) ? readJson('dismissed', []) : [],
        clearedAtMs: Number(readJson('clearedAt', 0)) || 0,
        lastSeenMs: Number(readJson('lastSeen', 0)) || 0,
      };
    },
    readLocalHistory() {
      const arr = readJson('history', []);
      return Array.isArray(arr) ? arr.map(normalizeNotificationItem) : [];
    },
    recordIncoming(payload = {}) {
      const item = normalizeNotificationItem({
        ...payload,
        source: 'device',
        channel: payload.channel || 'web_push',
        deliveryStatus: payload.deliveryStatus || 'received',
        createdAt: payload.timestamp || payload.createdAt || new Date().toISOString(),
      });
      const existing = this.readLocalHistory();
      const merged = mergeNotifications([], [item, ...existing]).slice(0, MAX_LOCAL);
      writeJson('history', merged);
      return { item, history: merged };
    },
    removeItem(item) {
      const target = normalizeNotificationItem(item);
      const prefs = this.readPrefs();
      const nextDismissed = [target.id, ...prefs.dismissedIds.filter((id) => id !== target.id)].slice(0, MAX_DISMISSED);
      writeJson('dismissed', nextDismissed);

      const targetMs = target.createdAt ? Date.parse(target.createdAt) : 0;
      const remaining = this.readLocalHistory().filter((loc) => {
        if (loc.id === target.id) return false;
        const locMs = loc.createdAt ? Date.parse(loc.createdAt) : 0;
        const sameTuple =
          loc.type === target.type &&
          loc.title.toLowerCase() === target.title.toLowerCase() &&
          Math.abs(locMs - targetMs) <= 180000;
        return !sameTuple;
      });
      writeJson('history', remaining);
    },
    clearAll(items = []) {
      let cutoffMs = Date.now();
      for (const item of items) {
        const ms = item.createdAt ? Date.parse(item.createdAt) : 0;
        if (ms > cutoffMs) cutoffMs = ms;
      }
      writeJson('clearedAt', cutoffMs);
      writeJson('lastSeen', cutoffMs);
      writeJson('history', []);
      writeJson('dismissed', []);
      return cutoffMs;
    },
    markAllRead(items = []) {
      let latestMs = Date.now();
      for (const item of items) {
        const ms = item.createdAt ? Date.parse(item.createdAt) : 0;
        if (ms > latestMs) latestMs = ms;
      }
      writeJson('lastSeen', latestMs);
      return latestMs;
    },
  };
}
