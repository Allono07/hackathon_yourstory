const geolib = require('geolib');
const store = require('./userStore');
const { refreshSignedPhotoUrl } = require('./photoTriageService');
const { db, result, allRows } = store;

const CATEGORIES = new Set(['MISSED_COLLECTION', 'OVERFLOWING_BIN', 'COLLECTION_ACCESS_ISSUE', 'OTHER', 'ROUTE_ISSUE']);
const VALID_SEVERITIES = new Set(['low', 'medium', 'high', 'critical']);
const RIDER_ALLOWED_REQUEST_STATUSES = new Set(['in_progress', 'resolved']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function finiteCoord(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function isMissingColumnError(error) {
  const msg = String(error?.message || '').toLowerCase();
  return error?.code === '42703' || error?.code === 'PGRST204' || msg.includes('column') && msg.includes('does not exist');
}

function toIstMinutes(isoTimestamp) {
  const ms = Date.parse(isoTimestamp);
  if (!Number.isFinite(ms)) return null;
  const ist = new Date(ms + 330 * 60 * 1000);
  return ist.getUTCHours() * 60 + ist.getUTCMinutes();
}

function formatMinutesAsTime(totalMinutes) {
  const mins = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const hours24 = Math.floor(mins / 60);
  const minute = mins % 60;
  const suffix = hours24 >= 12 ? 'PM' : 'AM';
  const hours12 = hours24 % 12 || 12;
  return `${hours12}:${String(minute).padStart(2, '0')} ${suffix}`;
}

function compactGeoText(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/\bsecond\b/g, '2nd')
    .replace(/\bfirst\b/g, '1st')
    .replace(/\bthird\b/g, '3rd')
    .replace(/\bfourth\b/g, '4th')
    .replace(/\bst\b/g, 'street')
    .replace(/\brd\b/g, 'road')
    .replace(/\bln\b/g, 'lane')
    .replace(/[^a-z0-9]/g, '');
}

function splitStreetParts(text) {
  return String(text || '')
    .split(',')
    .map((part) => compactGeoText(part))
    .filter((part) => part.length >= 2);
}

function resolveAssignedStreet(streets, { streetId, streetName } = {}) {
  const id = String(streetId || '').trim();
  if (id) {
    const byId = streets.find((s) => s.id === id);
    if (byId) return byId;
  }
  const spokenCompact = compactGeoText(streetName || id);
  if (!spokenCompact) return null;

  let best = null;
  let bestScore = 0;
  for (const s of streets) {
    const streetCompact = compactGeoText(s.street_name);
    const locCompact = compactGeoText(s.locality);
    const fullCompact = `${streetCompact}${locCompact}`;
    let score = 0;
    if (spokenCompact === streetCompact || spokenCompact === fullCompact) score = 100;
    else if (streetCompact && (spokenCompact.includes(streetCompact) || streetCompact.includes(spokenCompact))) score = 70;
    else {
      const spokenParts = splitStreetParts(streetName || id);
      const streetParts = splitStreetParts(`${s.street_name},${s.locality || ''}`);
      const matched = streetParts.filter((p) => spokenParts.some((sp) => sp === p || sp.includes(p) || p.includes(sp)));
      if (matched.length) score = matched.length * 25;
    }
    if (score > 0 && locCompact && spokenCompact.includes(locCompact)) score += 15;
    if (score > bestScore) {
      bestScore = score;
      best = s;
    }
  }
  return bestScore >= 25 ? best : null;
}

function residentMatchesStreet(resident, street) {
  if (!resident || !street) return false;
  const riderPrimaryParts = splitStreetParts(street.street_name);
  const riderPrimary = riderPrimaryParts[0] || compactGeoText(street.street_name);
  if (!riderPrimary) return false;

  const residentFull = compactGeoText([resident.street, resident.lane, resident.locality, resident.address].filter(Boolean).join(' '));
  const residentStreet = compactGeoText(resident.street);
  const resLoc = compactGeoText(resident.locality);
  const ridLoc = compactGeoText(street.locality);

  if (residentStreet && (residentStreet === compactGeoText(street.street_name) || residentStreet === riderPrimary)) {
    if (!resLoc || !ridLoc || residentFull.includes(ridLoc) || resLoc.includes(ridLoc) || ridLoc.includes(resLoc)) {
      return true;
    }
    return false;
  }

  if (!residentFull.includes(riderPrimary)) return false;

  const areaHints = [...riderPrimaryParts.slice(1), ...splitStreetParts(street.locality)].filter(Boolean);
  if (!areaHints.length) return true;
  return areaHints.some((hint) => residentFull.includes(hint));
}

async function residentTodayCollectionStatus(residentOrId) {
  const resident =
    residentOrId && typeof residentOrId === 'object'
      ? residentOrId
      : await store.getResidentById(residentOrId);
  if (!resident) return { assigned: false, collectedToday: false, eventsToday: [] };

  const assignment = await assignedRider(resident.id);
  if (!assignment) {
    return {
      assigned: false,
      collectedToday: false,
      matchingStreets: [],
      eventsToday: [],
      summary: 'No rider is currently assigned to your location.',
    };
  }

  const streets = await riderStreets(assignment.rider_id);
  const matchingStreets = streets.filter((s) => residentMatchesStreet(resident, s));
  const now = Date.now();
  const istNow = new Date(now + 330 * 60 * 1000);
  const istMidnightUtc = new Date(
    Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate()) - 330 * 60 * 1000,
  ).toISOString();

  let events = await allRows(() =>
    db()
      .from('app_collection_events')
      .select('id,street_id,status,note,created_at')
      .eq('rider_id', assignment.rider_id)
      .gte('created_at', istMidnightUtc)
      .order('created_at', { ascending: false }),
  );

  if (matchingStreets.length) {
    const matchIds = new Set(matchingStreets.map((s) => s.id));
    events = events.filter((ev) => matchIds.has(ev.street_id));
  }

  const streetById = new Map(streets.map((s) => [s.id, s]));
  const formattedEvents = events.map((ev) => {
    const st = streetById.get(ev.street_id);
    const mins = toIstMinutes(ev.created_at);
    return {
      id: ev.id,
      status: ev.status,
      streetName: st?.street_name || resident.street || '',
      locality: st?.locality || resident.locality || '',
      note: ev.note || '',
      timeIst: mins !== null ? formatMinutesAsTime(mins) : null,
      createdAt: ev.created_at,
    };
  });

  const completed = formattedEvents.find((ev) => ev.status === 'completed');
  const routeIssue = formattedEvents.find((ev) => ev.status !== 'completed');
  return {
    assigned: true,
    riderName: assignment.app_riders?.name || '',
    vehicleNumber: assignment.app_riders?.vehicle_number || '',
    matchingStreets: matchingStreets.map((s) => s.street_name),
    collectedToday: Boolean(completed),
    completedAtIst: completed?.timeIst || null,
    routeIssueToday: routeIssue || null,
    eventsToday: formattedEvents,
  };
}

async function assignedRider(residentId) {
  const row = await result(db().from('app_resident_rider_assignments')
    .select('rider_id,app_riders(id,name,vehicle_number)')
    .eq('resident_id', residentId).maybeSingle());
  return row || null;
}

async function residentVehicleStatus(residentOrId) {
  const resident =
    residentOrId && typeof residentOrId === 'object'
      ? residentOrId
      : await store.getResidentById(residentOrId);
  if (!resident) return { assigned: false, vehicles: [], resident: null };
  const residentSummary = {
    latitude: resident.latitude ?? null,
    longitude: resident.longitude ?? null,
    street: resident.street || '',
    locality: resident.locality || '',
  };
  const assignment = await assignedRider(resident.id);
  if (!assignment) return { assigned: false, vehicles: [], resident: residentSummary };
  const location = await result(db().from('app_rider_locations')
    .select('state,received_at').eq('rider_id', assignment.rider_id).maybeSingle());
  const rider = assignment.app_riders;
  const updatedAt = location?.received_at || null;
  const fresh = !!updatedAt && Date.now() - Date.parse(updatedAt) < 90000;
  const locState = location?.state || null;
  const distanceMeters =
    resident.latitude != null &&
    resident.longitude != null &&
    locState?.latitude != null &&
    locState?.longitude != null
      ? geolib.getDistance(
          { latitude: resident.latitude, longitude: resident.longitude },
          { latitude: Number(locState.latitude), longitude: Number(locState.longitude) },
        )
      : null;
  return {
    assigned: true,
    resident: residentSummary,
    vehicle: rider ? { riderId: rider.id, riderName: rider.name, vehicleNumber: rider.vehicle_number } : null,
    location: locState,
    distanceMeters,
    lastUpdatedAt: updatedAt,
    fresh,
    status: fresh ? 'active' : 'stale',
  };
}

async function residentRequests(residentId) {
  let rows;
  try {
    rows = await result(
      db()
        .from('app_service_requests')
        .select('id,category,status,description,street_name,locality,photo_url,photo_path,severity,latitude,longitude,ai_summary,duplicate_of,created_at,updated_at,resolved_at,resolution_note')
        .eq('resident_id', residentId)
        .order('created_at', { ascending: false })
        .limit(30),
    );
  } catch (error) {
    if (!isMissingColumnError(error)) throw error;
    rows = await result(
      db()
        .from('app_service_requests')
        .select('id,category,status,description,street_name,locality,created_at,updated_at,resolved_at,resolution_note')
        .eq('resident_id', residentId)
        .order('created_at', { ascending: false })
        .limit(30),
    );
  }
  return Promise.all(
    (rows || []).map(async (row) => {
      if (row.photo_path && !row.photo_url) {
        const refreshed = await refreshSignedPhotoUrl(row.photo_path);
        if (refreshed) return { ...row, photo_url: refreshed };
      }
      return row;
    }),
  );
}

async function residentPredictedArrival(residentOrId) {
  const vehicleStatus = await residentVehicleStatus(residentOrId);
  if (!vehicleStatus.assigned) {
    return {
      assigned: false,
      fresh: false,
      status: 'unassigned',
      vehicleNumber: null,
      distanceMeters: null,
      speedKmh: null,
      estimatedMinutes: null,
      historicalWindow: { sampleCount: 0, scope: 'none', label: null },
      summary: 'No collection vehicle is currently assigned to your home.',
    };
  }

  const riderId = vehicleStatus.vehicle?.riderId || null;
  let historicalEvents = [];
  if (riderId) {
    try {
      historicalEvents = await result(
        db()
          .from('app_collection_events')
          .select('created_at,status,app_rider_streets(street_name,locality)')
          .eq('rider_id', riderId)
          .eq('status', 'completed')
          .order('created_at', { ascending: false })
          .limit(30),
      );
    } catch (_) {
      historicalEvents = [];
    }
  }

  const residentStreet = String(vehicleStatus.resident?.street || '').trim().toLowerCase();
  const streetMatches = (historicalEvents || []).filter((evt) => {
    const s = String(evt?.app_rider_streets?.street_name || '').trim().toLowerCase();
    return Boolean(residentStreet && s && (s.includes(residentStreet) || residentStreet.includes(s)));
  });
  const selectedEvents = streetMatches.length >= 2 ? streetMatches : (historicalEvents || []);
  const scope = streetMatches.length >= 2 ? 'street' : (selectedEvents.length ? 'rider_route' : 'none');

  const minuteValues = selectedEvents
    .map((evt) => toIstMinutes(evt.created_at))
    .filter((m) => m !== null)
    .sort((a, b) => a - b);

  let historicalWindow = { sampleCount: minuteValues.length, scope, earliestTime: null, latestTime: null, medianTime: null, label: null };
  if (minuteValues.length) {
    const earliest = minuteValues[0];
    const latest = minuteValues[minuteValues.length - 1];
    const median = minuteValues[Math.floor(minuteValues.length / 2)];
    const earliestTime = formatMinutesAsTime(earliest);
    const latestTime = formatMinutesAsTime(latest);
    const medianTime = formatMinutesAsTime(median);
    historicalWindow = {
      sampleCount: minuteValues.length,
      scope,
      earliestTime,
      latestTime,
      medianTime,
      label: earliestTime === latestTime ? `Around ${medianTime}` : `${earliestTime} – ${latestTime}`,
    };
  }

  const rawSpeedMs = Number(vehicleStatus.location?.speed);
  const hasLiveSpeed = Number.isFinite(rawSpeedMs) && rawSpeedMs >= 0.8;
  const effectiveSpeedMs = hasLiveSpeed ? rawSpeedMs : 3.89; // ~14 km/h typical Bengaluru urban pickup pace
  const speedKmh = Number.isFinite(rawSpeedMs) && rawSpeedMs >= 0
    ? Math.round(rawSpeedMs * 3.6)
    : null;

  let estimatedMinutes = null;
  if (vehicleStatus.fresh && Number.isFinite(vehicleStatus.distanceMeters)) {
    estimatedMinutes = vehicleStatus.distanceMeters <= 40
      ? 1
      : Math.max(1, Math.round(vehicleStatus.distanceMeters / effectiveSpeedMs / 60));
  }

  const parts = [];
  const vehicleLabel = vehicleStatus.vehicle?.vehicleNumber || vehicleStatus.vehicle?.riderName || 'Assigned vehicle';
  if (vehicleStatus.fresh && estimatedMinutes !== null) {
    parts.push(`${vehicleLabel} is ${Math.round(vehicleStatus.distanceMeters)} m away (approx. ${estimatedMinutes} min${speedKmh != null ? ` at ${speedKmh} km/h` : ''}).`);
  } else {
    parts.push(`${vehicleLabel} is not broadcasting fresh live movement right now.`);
  }
  if (historicalWindow.label) {
    parts.push(`Based on ${historicalWindow.sampleCount} recent collection${historicalWindow.sampleCount === 1 ? '' : 's'}, typical arrival is ${historicalWindow.label}.`);
  } else {
    parts.push('No past collection timestamps recorded on this route yet.');
  }

  return {
    assigned: true,
    fresh: Boolean(vehicleStatus.fresh),
    status: vehicleStatus.status,
    vehicleNumber: vehicleStatus.vehicle?.vehicleNumber || null,
    distanceMeters: vehicleStatus.distanceMeters ?? null,
    speedKmh,
    heading: vehicleStatus.location?.heading ?? null,
    estimatedMinutes,
    usedDefaultUrbanSpeed: Boolean(vehicleStatus.fresh && !hasLiveSpeed),
    historicalWindow,
    summary: parts.join(' '),
  };
}

async function createRequest(resident, input) {
  const category = normalizeIssueCategory(input.category, 'MISSED_COLLECTION');
  const description = String(input.description || '').trim().slice(0, 2000);
  if (!CATEGORIES.has(category) || description.length < 3) throw Object.assign(new Error('Provide a valid request category and description'), { statusCode: 400 });
  const assignment = await assignedRider(resident.id);
  const severity = VALID_SEVERITIES.has(String(input.severity || '').toLowerCase())
    ? String(input.severity).toLowerCase()
    : null;
  const lat = finiteCoord(input.latitude) ?? finiteCoord(resident.latitude);
  const lng = finiteCoord(input.longitude) ?? finiteCoord(resident.longitude);
  const duplicateOf = UUID_RE.test(String(input.duplicateOf || '')) ? String(input.duplicateOf) : null;

  const corePayload = {
    resident_id: resident.id,
    assigned_rider_id: assignment?.rider_id || null,
    category,
    description,
    street_name: String(input.streetName || resident.street || '').trim().slice(0, 160) || null,
    locality: String(input.locality || resident.locality || '').trim().slice(0, 160) || null,
  };
  const extendedPayload = {
    ...corePayload,
    ...(input.photoUrl ? { photo_url: String(input.photoUrl).slice(0, 2048) } : {}),
    ...(input.photoPath ? { photo_path: String(input.photoPath).slice(0, 500) } : {}),
    ...(severity ? { severity } : {}),
    ...(lat !== null ? { latitude: lat } : {}),
    ...(lng !== null ? { longitude: lng } : {}),
    ...(input.aiSummary ? { ai_summary: String(input.aiSummary).slice(0, 500) } : {}),
    ...(duplicateOf ? { duplicate_of: duplicateOf } : {}),
  };

  try {
    return await result(
      db()
        .from('app_service_requests')
        .insert(extendedPayload)
        .select('id,category,status,description,street_name,locality,photo_url,photo_path,severity,latitude,longitude,ai_summary,duplicate_of,created_at')
        .single(),
    );
  } catch (error) {
    if (!isMissingColumnError(error)) throw error;
    return result(
      db()
        .from('app_service_requests')
        .insert(corePayload)
        .select('id,category,status,description,street_name,locality,created_at')
        .single(),
    );
  }
}

async function riderStreets(riderId) {
  return result(db().from('app_rider_streets').select('id,street_name,locality,active').eq('rider_id', riderId).eq('active', true).order('street_name'));
}

async function pendingRequests(riderId, riderCoordsOverride = null) {
  let rows;
  try {
    rows = await result(
      db()
        .from('app_service_requests')
        .select('id,category,status,description,street_name,locality,photo_url,severity,latitude,longitude,resolution_note,created_at,updated_at,app_residents(latitude,longitude)')
        .eq('assigned_rider_id', riderId)
        .in('status', ['open', 'acknowledged', 'in_progress'])
        .order('created_at', { ascending: true })
        .limit(50),
    );
  } catch (error) {
    if (!isMissingColumnError(error)) throw error;
    rows = await result(
      db()
        .from('app_service_requests')
        .select('id,category,status,description,street_name,locality,resolution_note,created_at,updated_at,app_residents(latitude,longitude)')
        .eq('assigned_rider_id', riderId)
        .in('status', ['open', 'acknowledged', 'in_progress'])
        .order('created_at', { ascending: true })
        .limit(50),
    );
  }

  let riderLat = finiteCoord(riderCoordsOverride?.latitude);
  let riderLng = finiteCoord(riderCoordsOverride?.longitude);
  if (riderLat === null || riderLng === null) {
    const loc = await result(
      db()
        .from('app_rider_locations')
        .select('state')
        .eq('rider_id', riderId)
        .maybeSingle(),
    );
    riderLat = finiteCoord(loc?.state?.latitude);
    riderLng = finiteCoord(loc?.state?.longitude);
  }
  const hasRiderCoords = riderLat !== null && riderLng !== null;

  const enriched = (rows || []).map((row) => {
    const reqLat = finiteCoord(row.latitude) ?? finiteCoord(row.app_residents?.latitude);
    const reqLng = finiteCoord(row.longitude) ?? finiteCoord(row.app_residents?.longitude);
    const hasReqCoords = reqLat !== null && reqLng !== null;
    const distanceMeters = hasRiderCoords && hasReqCoords
      ? geolib.getDistance(
          { latitude: riderLat, longitude: riderLng },
          { latitude: reqLat, longitude: reqLng },
        )
      : null;
    const { app_residents: _residentMeta, ...cleanRow } = row;
    return {
      ...cleanRow,
      latitude: hasReqCoords ? reqLat : null,
      longitude: hasReqCoords ? reqLng : null,
      distanceMeters,
      nearbyPromptCandidate: distanceMeters !== null && distanceMeters <= 60,
    };
  });

  enriched.sort((a, b) => {
    const distA = a.distanceMeters ?? Number.POSITIVE_INFINITY;
    const distB = b.distanceMeters ?? Number.POSITIVE_INFINITY;
    if (distA !== distB) return distA - distB;
    return Date.parse(a.created_at || 0) - Date.parse(b.created_at || 0);
  });
  return enriched;
}

async function findNearbyPromptCandidate(riderId, coords = {}) {
  const requests = await pendingRequests(riderId, coords);
  const candidate = requests.find((item) => item.nearbyPromptCandidate) || null;
  return { candidate };
}

async function notifyAssignedStreetResidents(riderId, street, sendFn) {
  try {
    const assignments = await result(
      db()
        .from('app_resident_rider_assignments')
        .select('resident_id,app_residents(id,name,street,lane,locality,address,phone_number,communications_enabled,notification_preference,web_calls_enabled)')
        .eq('rider_id', riderId),
    );
    const affected = (assignments || [])
      .map((a) => a.app_residents)
      .filter((r) => residentMatchesStreet(r, street));
    if (!affected.length) return 0;
    const deliveries = await Promise.allSettled(
      affected.map((resRow) =>
        sendFn({
          id: resRow.id,
          name: resRow.name,
          street: resRow.street,
          locality: resRow.locality,
          phoneNumber: resRow.phone_number,
          communicationsEnabled: resRow.communications_enabled !== false,
          notificationPreference: resRow.notification_preference || 'push',
          webCallsEnabled: Boolean(resRow.web_calls_enabled),
        }),
      ),
    );
    return deliveries.filter((d) => d.status === 'fulfilled' && d.value?.sent).length;
  } catch (_) {
    return 0;
  }
}

async function recordRouteIssue(riderId, input) {
  const streetId = String(input?.streetId || '');
  const street = await result(
    db()
      .from('app_rider_streets')
      .select('id,street_name,locality')
      .eq('id', streetId)
      .eq('rider_id', riderId)
      .eq('active', true)
      .maybeSingle(),
  );
  if (!street) throw Object.assign(new Error('That street is not assigned to your rider account'), { statusCode: 403 });
  const reason = String(input?.reason || input?.note || '').trim().slice(0, 1000);
  if (reason.length < 3) throw Object.assign(new Error('Provide a short reason for skipping or reporting a route issue'), { statusCode: 400 });

  const event = await result(
    db()
      .from('app_collection_events')
      .insert({ rider_id: riderId, street_id: streetId, status: 'issue', note: reason })
      .select('id,status,note,created_at,street_id')
      .single(),
  );

  const notificationService = require('./notificationService');
  const notifiedResidentsCount = await notifyAssignedStreetResidents(riderId, street, (resident) =>
    notificationService.sendRouteIssueNotification(resident, riderId, street.street_name, reason),
  );

  return {
    recorded: true,
    event,
    streetName: street.street_name,
    locality: street.locality || '',
    reason,
    notifiedResidentsCount,
  };
}

async function recordCollection(riderId, input) {
  const streetId = String(input.streetId || '');
  const street = await result(db().from('app_rider_streets').select('id,street_name,locality')
    .eq('id', streetId).eq('rider_id', riderId).eq('active', true).maybeSingle());
  if (!street) throw Object.assign(new Error('That street is not assigned to your rider account'), { statusCode: 403 });
  const note = String(input.note || '').trim().slice(0,1000);
  const event = await result(db().from('app_collection_events').insert({ rider_id:riderId, street_id:streetId, status:'completed', note })
    .select('id,status,created_at,street_id').single());

  const notificationService = require('./notificationService');
  const streetLabel = street.locality ? `${street.street_name}, ${street.locality}` : street.street_name;
  const notifiedResidentsCount = await notifyAssignedStreetResidents(riderId, street, (resident) =>
    notificationService.sendCollectionCompletedNotification(resident, riderId, streetLabel, note),
  );

  return {
    ...event,
    streetName: street.street_name,
    locality: street.locality || '',
    notifiedResidentsCount,
  };
}

async function getAssignableRiderRequest(riderId, requestId) {
  const id = String(requestId || '');
  if (!UUID_RE.test(id)) {
    throw Object.assign(new Error('Invalid service request ID'), { statusCode: 400 });
  }
  const row = await result(db().from('app_service_requests')
    .select('id,assigned_rider_id,category,status,description,street_name,locality,resolution_note')
    .eq('id', id).maybeSingle());
  if (!row) throw Object.assign(new Error('Service request not found'), { statusCode: 404 });
  if (row.assigned_rider_id !== riderId) {
    throw Object.assign(new Error('That service request is not assigned to your rider account'), { statusCode: 403 });
  }
  if (row.status === 'resolved' || row.status === 'rejected') {
    throw Object.assign(new Error('This service request is already closed'), { statusCode: 409 });
  }
  return row;
}

async function updateRiderRequestStatus(riderId, input) {
  const status = String(input?.status || '').trim().toLowerCase();
  if (!RIDER_ALLOWED_REQUEST_STATUSES.has(status)) {
    throw Object.assign(new Error('Riders can only mark service requests as in_progress or resolved'), { statusCode: 400 });
  }
  const existing = await getAssignableRiderRequest(riderId, input?.requestId);
  const now = new Date().toISOString();
  const noteInput = input?.note !== undefined ? input.note : input?.resolutionNote;
  const note = noteInput !== undefined ? (String(noteInput || '').trim().slice(0, 1000) || null) : existing.resolution_note;
  const update = { status, updated_at: now, resolution_note: note };
  if (status === 'resolved') update.resolved_at = now;
  const updated = await result(db().from('app_service_requests').update(update)
    .eq('id', existing.id).eq('assigned_rider_id', riderId)
    .in('status', ['open', 'acknowledged', 'in_progress'])
    .select('id,category,status,street_name,locality,resolution_note,updated_at,resolved_at').maybeSingle());
  if (!updated) throw Object.assign(new Error('Service request could not be updated'), { statusCode: 409 });
  return updated;
}

async function prepareConfirmation(identity, role, operation, payload, summary) {
  const row = await result(db().from('app_ai_confirmations').insert({
    auth_user_id: identity.user.id, role, operation, payload,
    summary: String(summary).slice(0,500), expires_at: new Date(Date.now()+5*60_000).toISOString(),
  }).select('id,summary,expires_at').single());
  return row;
}

const CATEGORY_LABELS = new Map([
  ['MISSED_COLLECTION', 'Missed collection'],
  ['OVERFLOWING_BIN', 'Overflowing bin'],
  ['COLLECTION_ACCESS_ISSUE', 'Collection access issue'],
  ['ROUTE_ISSUE', 'Route / road issue'],
  ['OTHER', 'Civic / service issue'],
]);

function normalizeIssueCategory(value, fallback = 'OTHER') {
  const raw = String(value || '').trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (CATEGORIES.has(raw)) return raw;
  if (/POTHOLE|ROAD|BLOCK|OBSTRUCT|TRAFFIC|BROKEN_STREET/.test(raw)) return 'ROUTE_ISSUE';
  if (/BIN|OVERFLOW|GARBAGE_PILE|BLACK_SPOT|DUMP/.test(raw)) return 'OVERFLOWING_BIN';
  if (/ACCESS|GATE|LOCK/.test(raw)) return 'COLLECTION_ACCESS_ISSUE';
  if (/MISS|SKIP|PICKUP/.test(raw)) return 'MISSED_COLLECTION';
  return CATEGORIES.has(fallback) ? fallback : 'OTHER';
}

async function prepareResidentIssueConfirmation(identity, args = {}, fallbackCategory = 'OTHER') {
  const category = normalizeIssueCategory(args.category, fallbackCategory);
  const payload = {
    category,
    description: String(args.description || ''),
    streetName: args.streetName,
    locality: args.locality,
  };
  const description = payload.description.trim();
  if (description.length < 3 || description.length > 2000) {
    throw Object.assign(new Error('Describe the issue in 3 to 2000 characters'), { statusCode: 400 });
  }
  const details = [description, payload.streetName, payload.locality].filter(Boolean).join(', ').slice(0, 410);
  const label = CATEGORY_LABELS.get(category) || 'Service issue';
  return {
    requiresConfirmation: true,
    category,
    confirmation: await prepareConfirmation(
      identity,
      'resident',
      'create_service_request',
      payload,
      `${label} report: ${details}`,
    ),
  };
}

async function runTool(identity, role, riderId, name, args={}) {
  if(role==='resident') {
    const resident=await store.getByAuth(identity.user.id);
    if(!resident)throw Object.assign(new Error('Complete your resident profile first'),{statusCode:404});
    if(name==='getVehicleStatus')return residentVehicleStatus(resident);
    if(name==='getPredictedArrival')return residentPredictedArrival(resident);
    if(name==='getTodayCollectionStatus')return residentTodayCollectionStatus(resident);
    if(name==='prepareMissedCollectionReport'){
      return prepareResidentIssueConfirmation(identity, args, 'MISSED_COLLECTION');
    }
    if(name==='prepareServiceRequestReport'){
      return prepareResidentIssueConfirmation(identity, args, 'OTHER');
    }
  }
  if(role==='rider'){
    if(name==='getAssignedRoute'){
      const streets=await riderStreets(riderId);
      return {count:streets.length,streets};
    }
    if(name==='getPendingRequests'){
      const requests=await pendingRequests(riderId);
      return {count:requests.length,requests};
    }
    if(name==='prepareCollectionStatusUpdate'){
      const streetId=String(args.streetId||'');
      const streets=await riderStreets(riderId);
      const street=streets.find(item=>item.id===streetId);
      if(!street)throw Object.assign(new Error('That street is not assigned to your rider account'),{statusCode:403});
      const note=String(args.note||'').trim().slice(0,1000);
      const streetLabel=street.locality?`${street.street_name}, ${street.locality}`:street.street_name;
      const summary=`Mark ${streetLabel} as collected${note?` (note: ${note})`:''}`;
      return {
        requiresConfirmation:true,
        streetName:street.street_name,
        locality:street.locality||'',
        note,
        confirmation:await prepareConfirmation(identity,'rider','complete_street',{riderId,streetId,note},summary),
      };
    }
    if(name==='prepareServiceRequestStatusUpdate'){
      const status=String(args.status||'').trim().toLowerCase();
      if(!RIDER_ALLOWED_REQUEST_STATUSES.has(status)){
        throw Object.assign(new Error('Riders can only mark service requests as in_progress or resolved'),{statusCode:400});
      }
      const requestRow=await getAssignableRiderRequest(riderId,args.requestId);
      const note=String(args.note||args.resolutionNote||'').trim().slice(0,1000);
      const location=[requestRow.street_name,requestRow.locality].filter(Boolean).join(', ');
      const statusLabel=status==='in_progress'?'in progress':'resolved';
      const summary=`Mark ${requestRow.category.toLowerCase().replaceAll('_',' ')} request${location?` at ${location}`:''} as ${statusLabel}${note?` (note: ${note})`:''}`;
      return {
        requiresConfirmation:true,
        requestId:requestRow.id,
        status,
        streetName:requestRow.street_name||'',
        locality:requestRow.locality||'',
        note,
        confirmation:await prepareConfirmation(identity,'rider','update_service_request',{riderId,requestId:requestRow.id,status,note},summary),
      };
    }
    if(name==='prepareRouteIssue'){
      const streets=await riderStreets(riderId);
      const street=resolveAssignedStreet(streets,{streetId:args.streetId,streetName:args.streetName});
      if(!street)throw Object.assign(new Error('That street is not assigned to your rider account'),{statusCode:403});
      const reason=String(args.reason||args.note||'').trim().slice(0,1000);
      if(reason.length<3)throw Object.assign(new Error('State the reason for skipping the street (at least 3 characters)'),{statusCode:400});
      const streetLabel=street.locality?`${street.street_name}, ${street.locality}`:street.street_name;
      const summary=`Skip ${streetLabel} due to route issue (${reason}) and notify residents`;
      return {
        requiresConfirmation:true,
        streetName:street.street_name,
        locality:street.locality||'',
        reason,
        confirmation:await prepareConfirmation(identity,'rider','report_route_issue',{riderId,streetId:street.id,reason},summary),
      };
    }
  }
  throw Object.assign(new Error('Tool is not allowed for this account'),{statusCode:403});
}

async function confirm(identity, confirmationId, role, riderId = null) {
  if (!UUID_RE.test(String(confirmationId || ''))) {
    throw Object.assign(new Error('Invalid confirmation ID'), { statusCode: 400 });
  }
  const query = db().from('app_ai_confirmations').select('*').eq('id', confirmationId)
    .eq('auth_user_id', identity.user.id).eq('role', role).is('consumed_at', null).gt('expires_at', new Date().toISOString());
  const action = await result(query.maybeSingle());
  if (!action) throw Object.assign(new Error('Confirmation expired or already used'), { statusCode: 409 });
  if (role === 'rider' && (!riderId || action.payload?.riderId !== riderId)) {
    throw Object.assign(new Error('This confirmation does not belong to your rider account'), { statusCode: 403 });
  }
  const claimed = await result(db().from('app_ai_confirmations').update({ consumed_at:new Date().toISOString() })
    .eq('id', action.id).eq('auth_user_id', identity.user.id).is('consumed_at', null).select('id').maybeSingle());
  if (!claimed) throw Object.assign(new Error('Confirmation expired or already used'), { statusCode: 409 });
  try {
    if (role === 'resident' && action.operation === 'create_service_request') {
      const resident = await store.getByAuth(identity.user.id);
      if (!resident) throw Object.assign(new Error('Complete your profile first'), { statusCode:404 });
      return await createRequest(resident, action.payload);
    }
    if (role === 'rider' && action.operation === 'complete_street')
      return await recordCollection(riderId, action.payload);
    if (role === 'rider' && action.operation === 'update_service_request')
      return await updateRiderRequestStatus(riderId, action.payload);
    if (role === 'rider' && action.operation === 'report_route_issue')
      return await recordRouteIssue(riderId, action.payload);
    throw Object.assign(new Error('Unsupported confirmation operation'), { statusCode:400 });
  } catch (error) {
    const { error: restoreError } = await db().from('app_ai_confirmations')
      .update({ consumed_at:null }).eq('id', action.id);
    if (restoreError) console.error('[AI confirmation] could not restore failed operation', restoreError.code);
    throw error;
  }
}

async function getAdminAnalytics() {
  const [residents, riders, riderLocations, assignments, requests, streets] = await Promise.all([
    allRows(() => db().from('app_residents').select('id,locality,latitude,longitude,notification_preference,communications_enabled').order('id')),
    allRows(() => db().from('app_riders').select('id,name,enabled,vehicle_number').order('id')),
    allRows(() => db().from('app_rider_locations').select('rider_id,received_at,state').order('rider_id')),
    allRows(() => db().from('app_resident_rider_assignments').select('resident_id,rider_id,assigned_by').order('resident_id')),
    allRows(() => db().from('app_service_requests').select('id,status,category,assigned_rider_id').order('id')),
    allRows(() => db().from('app_rider_streets').select('id,rider_id,active').order('id')),
  ]);

  let zones = [];
  try {
    zones = await allRows(() => db().from('app_rider_zones').select('id,active,label').order('id'));
  } catch (error) {
    const msg = String(error?.message || '');
    if (error?.code !== '42P01' && error?.code !== 'PGRST205' && !msg.includes('app_rider_zones')) {
      throw error;
    }
  }

  const now = Date.now();
  const istNow = new Date(now + 330 * 60 * 1000);
  const istMidnightUtc = new Date(
    Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate()) - 330 * 60 * 1000,
  ).toISOString();

  let collectionEventsCount = 0;
  let todayCompletedEvents = [];
  try {
    const [{ count }, todayRows] = await Promise.all([
      db().from('app_collection_events').select('id', { count: 'exact', head: true }),
      allRows(() =>
        db()
          .from('app_collection_events')
          .select('rider_id,street_id,status,created_at')
          .eq('status', 'completed')
          .gte('created_at', istMidnightUtc)
          .order('id'),
      ),
    ]);
    collectionEventsCount = Number(count || 0);
    todayCompletedEvents = todayRows || [];
  } catch (_) {}

  const assignedStreetsByRider = new Map();
  for (const s of streets) {
    if (!s.active || !s.rider_id) continue;
    assignedStreetsByRider.set(s.rider_id, (assignedStreetsByRider.get(s.rider_id) || 0) + 1);
  }
  const completedStreetsTodayByRider = new Map();
  for (const ev of todayCompletedEvents) {
    if (!ev.rider_id || !ev.street_id) continue;
    if (!completedStreetsTodayByRider.has(ev.rider_id)) {
      completedStreetsTodayByRider.set(ev.rider_id, new Set());
    }
    completedStreetsTodayByRider.get(ev.rider_id).add(ev.street_id);
  }

  const localityCounts = {};
  let geocoded = 0;
  let communicationsEnabled = 0;
  for (const r of residents) {
    if (r.latitude != null && r.longitude != null) geocoded += 1;
    if (r.communications_enabled !== false) communicationsEnabled += 1;
    const loc = String(r.locality || '').trim() || 'Unspecified';
    localityCounts[loc] = (localityCounts[loc] || 0) + 1;
  }

  let activeTracking = 0;
  let staleTracking = 0;
  for (const loc of riderLocations) {
    const isFresh = Boolean(loc.received_at) && now - Date.parse(loc.received_at) < 90000;
    if (loc.state?.status === 'active' && isFresh) activeTracking += 1;
    else staleTracking += 1;
  }

  let manualOverride = 0;
  let autoGeo = 0;
  for (const a of assignments) {
    if (a.assigned_by === 'admin') manualOverride += 1;
    else if (a.assigned_by === 'auto_geo') autoGeo += 1;
  }

  const byStatus = { open: 0, acknowledged: 0, in_progress: 0, resolved: 0, rejected: 0 };
  const byCategory = {};
  let unassignedOpen = 0;
  for (const req of requests) {
    if (req.status in byStatus) byStatus[req.status] += 1;
    byCategory[req.category] = (byCategory[req.category] || 0) + 1;
    if (!req.assigned_rider_id && ['open', 'acknowledged', 'in_progress'].includes(req.status)) {
      unassignedOpen += 1;
    }
  }

  const enabledRiders = riders.filter((r) => r.enabled).length;
  const riderListWithProgress = riders.map((r) => {
    const assignedStreets = assignedStreetsByRider.get(r.id) || 0;
    const completedStreetsToday = completedStreetsTodayByRider.get(r.id)?.size || 0;
    return {
      id: r.id,
      name: r.name || '',
      vehicleNumber: r.vehicle_number || '',
      enabled: Boolean(r.enabled),
      assignedStreets,
      completedStreetsToday,
      allStreetsCompletedToday: assignedStreets > 0 && completedStreetsToday >= assignedStreets,
    };
  });
  const ridersCompletedAllTasksToday = riderListWithProgress.filter((r) => r.allStreetsCompletedToday).length;

  return {
    generatedAt: new Date(now).toISOString(),
    totalUsers: residents.length + riders.length,
    residents: {
      total: residents.length,
      geocoded,
      communicationsEnabled,
      byLocality: Object.entries(localityCounts)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 20)
        .map(([locality, count]) => ({ locality, count })),
    },
    riders: {
      total: riders.length,
      enabled: enabledRiders,
      disabled: riders.length - enabledRiders,
      activeTracking,
      staleOrStoppedTracking: staleTracking,
      completedAllTasksToday: ridersCompletedAllTasksToday,
      list: riderListWithProgress,
    },
    assignments: {
      totalAssigned: assignments.length,
      unassignedResidents: Math.max(0, residents.length - assignments.length),
      manualOverride,
      autoGeo,
    },
    coverage: {
      activeStreets: streets.filter((s) => s.active).length,
      totalStreets: streets.length,
      activeZones: zones.filter((z) => z.active).length,
      totalZones: zones.length,
    },
    serviceRequests: {
      total: requests.length,
      unassignedOpen,
      byStatus,
      byCategory,
    },
    collectionEventsTotal: collectionEventsCount,
  };
}

async function adminListResidents({ search = '', limit = 15 } = {}) {
  const max = Math.min(Math.max(Number(limit) || 15, 1), 50);
  const q = String(search || '').trim().toLowerCase();
  const residents = await store.getAllResidents();
  const filtered = q
    ? residents.filter((r) =>
        [r.name, r.phone, r.street, r.locality, r.id]
          .filter(Boolean)
          .some((val) => String(val).toLowerCase().includes(q)),
      )
    : residents;
  const slice = filtered.slice(0, max);
  const notificationService = require('./notificationService');
  const enriched = await Promise.all(
    slice.map(async (r) => {
      let pushDevicesCount = 0;
      try {
        const internal = await store.getResidentInternalById(r.id);
        if (internal) {
          const { sessions } = await notificationService.eligible(internal);
          pushDevicesCount = sessions.filter((s) => s.push_enabled && s.fcm_token).length;
        }
      } catch (_) {}
      return {
        id: r.id,
        name: r.name || '',
        phone: r.phone || '',
        street: r.street || '',
        locality: r.locality || '',
        communicationsEnabled: r.communicationsEnabled !== false,
        pushDevicesCount,
      };
    }),
  );
  return { totalMatched: filtered.length, residents: enriched };
}

async function adminSendTestNotification({ residentId = '', query = '', channel = 'push', confirm = false } = {}) {
  const notificationService = require('./notificationService');
  let targetId = String(residentId || '').trim();
  if (!UUID_RE.test(targetId)) {
    const searchKey = String(query || residentId || '').trim().toLowerCase();
    if (!searchKey) {
      throw Object.assign(new Error('Specify a residentId or resident name/phone'), { statusCode: 400 });
    }
    const all = await store.getAllResidents();
    const matches = all.filter((r) =>
      [r.name, r.phone].filter(Boolean).some((v) => String(v).toLowerCase().includes(searchKey)),
    );
    if (!matches.length) throw Object.assign(new Error(`No resident found matching "${query || residentId}"`), { statusCode: 404 });
    if (matches.length > 1) {
      return {
        sent: false,
        ambiguous: true,
        matches: matches.slice(0, 5).map((r) => ({ id: r.id, name: r.name, phone: r.phone, locality: r.locality })),
        message: 'Multiple residents matched. Ask the admin which one to notify.',
      };
    }
    targetId = matches[0].id;
  }

  const resident = await store.getResidentInternalById(targetId);
  if (!resident) throw Object.assign(new Error('Resident not found'), { statusCode: 404 });

  const { sessions } = await notificationService.eligible(resident);
  const activeSessions = sessions.filter((s) => s.push_enabled && s.fcm_token);
  const selectedChannel = channel === 'web_push' ? 'web_push' : 'push';

  if (!confirm) {
    return {
      sent: false,
      requiresConfirmation: true,
      resident: { id: resident.id, name: resident.name || '', phone: resident.phone || '', locality: resident.locality || '' },
      channel: selectedChannel,
      eligiblePushDevices: activeSessions.length,
      message: 'Ask the admin to confirm before sending the test notification.',
    };
  }

  if (selectedChannel === 'web_push') {
    const res = await notificationService.sendTestWebPush(resident);
    return { sent: Boolean(res.success), channel: 'web_push', resident: { id: resident.id, name: resident.name || '' }, result: res };
  }

  const device = activeSessions[0];
  if (!device) {
    return {
      sent: false,
      channel: 'push',
      resident: { id: resident.id, name: resident.name || '' },
      error: 'This resident has no active enabled mobile push token.',
    };
  }
  const res = await notificationService.sendTestPush(resident, device.installation_id);
  return {
    sent: Boolean(res.success),
    channel: 'push',
    resident: { id: resident.id, name: resident.name || '' },
    installationId: device.installation_id,
    result: res,
  };
}

async function adminListOpenRequests({ status = '', severity = '', unassignedOnly = false, limit = 20 } = {}) {
  const max = Math.min(Math.max(Number(limit) || 20, 1), 50);
  const allowedStatuses = ['open', 'acknowledged', 'in_progress'];
  const statusFilter = allowedStatuses.includes(String(status || '').toLowerCase())
    ? [String(status).toLowerCase()]
    : allowedStatuses;

  const [rows, riders] = await Promise.all([
    allRows(() =>
      db()
        .from('app_service_requests')
        .select('id,category,status,severity,description,street_name,locality,assigned_rider_id,created_at,updated_at')
        .in('status', statusFilter)
        .order('created_at', { ascending: true }),
    ),
    allRows(() => db().from('app_riders').select('id,name,vehicle_number').order('id')),
  ]);

  const riderMap = new Map(riders.map((r) => [r.id, r]));
  const sevFilter = String(severity || '').trim().toLowerCase();
  const now = Date.now();

  const filtered = rows.filter((r) => {
    if (sevFilter && String(r.severity || '').toLowerCase() !== sevFilter) return false;
    if (unassignedOnly && r.assigned_rider_id) return false;
    return true;
  });

  return {
    totalMatched: filtered.length,
    requests: filtered.slice(0, max).map((r) => {
      const rider = r.assigned_rider_id ? riderMap.get(r.assigned_rider_id) : null;
      const ageHours = r.created_at ? Math.round(((now - Date.parse(r.created_at)) / 3600000) * 10) / 10 : null;
      return {
        id: r.id,
        category: r.category,
        status: r.status,
        severity: r.severity || 'medium',
        description: r.description || '',
        street: r.street_name || '',
        locality: r.locality || '',
        assignedRiderId: r.assigned_rider_id || null,
        assignedRiderName: rider?.name || null,
        ageHours,
        createdAt: r.created_at,
      };
    }),
  };
}

async function adminSyncAutoAssignments({ confirm = false } = {}) {
  const [residents, assignments] = await Promise.all([
    allRows(() => db().from('app_residents').select('id').order('id')),
    allRows(() => db().from('app_resident_rider_assignments').select('resident_id').order('resident_id')),
  ]);
  const unassignedCount = Math.max(0, residents.length - assignments.length);
  if (!confirm) {
    return {
      synced: false,
      requiresConfirmation: true,
      totalResidents: residents.length,
      currentlyAssigned: assignments.length,
      unassignedCount,
      message: 'Ask the admin to confirm before running auto-geo assignment sync.',
    };
  }
  const assignmentService = require('./riderAssignmentService');
  const syncResult = await assignmentService.syncAutoAssignments();
  return { synced: true, ...syncResult };
}

async function adminSendDelayBroadcast({ locality = '', street = '', allUsers = false, title = '', message = '', confirm = false } = {}) {
  const locFilter = String(locality || '').trim().toLowerCase();
  const streetFilter = String(street || '').trim().toLowerCase();
  const cleanMessage = String(message || '').trim().slice(0, 300);
  if (cleanMessage.length < 5) {
    throw Object.assign(new Error('Provide a short broadcast message (at least 5 characters)'), { statusCode: 400 });
  }

  const allAlias = /^(all|all users|all residents|everyone|everybody)$/i;
  const broadcastAll =
    Boolean(allUsers) ||
    (!locFilter && !streetFilter) ||
    (allAlias.test(locFilter) && !streetFilter);

  const all = await store.getAllResidents();
  const matched = broadcastAll
    ? all
    : all.filter((r) => {
        const resLoc = String(r.locality || '').toLowerCase();
        const resStreet = [r.street, r.lane, r.address].filter(Boolean).join(' ').toLowerCase();
        const locOk = !locFilter || resLoc.includes(locFilter) || resStreet.includes(locFilter);
        const streetOk = !streetFilter || resStreet.includes(streetFilter);
        return locOk && streetOk;
      });

  const notificationService = require('./notificationService');
  const internals = await Promise.all(matched.map((r) => store.getResidentInternalById(r.id).catch(() => null)));
  const validInternals = internals.filter(Boolean);
  const label = broadcastAll ? 'all residents' : [street, locality].filter(Boolean).join(', ');
  const customTitle = String(title || '').trim().slice(0, 120);
  const notificationTitle =
    customTitle || (broadcastAll ? 'TrashBuddy collection update' : `Collection delay on ${label}`);

  if (!confirm) {
    let eligibleResidents = 0;
    for (const res of validInternals) {
      try {
        if (await notificationService.hasPushEligibleToken(res)) {
          eligibleResidents += 1;
        }
      } catch (_) {}
    }
    return {
      sent: false,
      requiresConfirmation: true,
      scope: broadcastAll ? 'all' : 'location',
      matchedResidents: validInternals.length,
      eligiblePushResidents: eligibleResidents,
      targetLabel: label,
      titlePreview: notificationTitle,
      messagePreview: cleanMessage,
      message: 'Ask the admin to confirm before broadcasting this alert.',
    };
  }

  let residentsNotified = 0;
  let devicesSent = 0;
  for (const res of validInternals) {
    const out = await notificationService.sendRouteIssueNotification(
      res,
      'admin-broadcast',
      broadcastAll ? 'all areas' : label,
      cleanMessage,
      notificationTitle,
    );
    if (out.sent) {
      residentsNotified += 1;
      devicesSent += out.count || 0;
    }
  }
  return {
    sent: residentsNotified > 0,
    scope: broadcastAll ? 'all' : 'location',
    matchedResidents: validInternals.length,
    residentsNotified,
    devicesSent,
    targetLabel: label,
    title: notificationTitle,
    message: cleanMessage,
  };
}

function formatCodeLabel(raw, fallback = 'Update') {
  const words = String(raw || '')
    .trim()
    .toLowerCase()
    .split('_')
    .filter(Boolean);
  if (!words.length) return fallback;
  return words.map((word) => word[0].toUpperCase() + word.slice(1)).join(' ');
}

function mapDeliveryNotification(row) {
  const detail = row?.detail && typeof row.detail === 'object' ? row.detail : {};
  const channel = String(row?.channel || '').trim();
  const riderId = String(detail.driverId || row?.rider_id || '').trim();
  let type = String(detail.type || '').trim();
  if (!type) {
    if (channel === 'call') type = 'automated_call';
    else if (channel === 'push' || channel === 'web_push') type = 'waste_collection_street_alert';
    else type = channel || 'waste_route_issue';
  }
  if (type === 'waste_route_issue' && riderId === 'admin-broadcast') {
    type = 'waste_admin_broadcast';
  }

  let title = String(detail.title || '').trim();
  let body = String(detail.body || '').trim();
  if (!title) {
    if (type === 'waste_collection_street_alert') title = 'Waste collection vehicle nearby';
    else if (type === 'automated_call') title = 'Automated collection call';
    else if (type === 'waste_collection_completed') title = 'Waste collected';
    else if (type === 'waste_admin_broadcast') title = 'TrashBuddy broadcast';
    else title = 'TrashBuddy collection update';
  }
  if (!body) {
    if (type === 'waste_collection_street_alert') {
      body = riderId
        ? `Collection vehicle (${riderId}) approached your street.`
        : 'Collection vehicle approached your street.';
    } else if (type === 'automated_call') {
      body = row?.status === 'accepted'
        ? 'An automated voice call alert was placed to your phone.'
        : 'Automated voice call alert was attempted for your phone.';
    } else {
      body = detail.message || detail.reason || 'Service update sent for your street.';
    }
  }

  return {
    id: `delivery:${row.id}`,
    source: 'delivery',
    type,
    title,
    body,
    street: String(detail.street || ''),
    reason: String(detail.reason || ''),
    driverId: riderId,
    channel: channel || 'push',
    deliveryStatus: String(row?.status || 'accepted'),
    createdAt: detail.timestamp || row?.created_at || null,
  };
}

async function residentNotificationCenter(residentOrId) {
  const resident =
    residentOrId && typeof residentOrId === 'object'
      ? residentOrId
      : await store.getResidentById(residentOrId);
  if (!resident) return null;

  const [todayRes, vehicleRes, etaRes, requestsRes, deliveriesRes, assignmentRes] =
    await Promise.allSettled([
      residentTodayCollectionStatus(resident),
      residentVehicleStatus(resident),
      residentPredictedArrival(resident),
      residentRequests(resident.id),
      result(
        db()
          .from('app_notification_deliveries')
          .select('id,resident_id,rider_id,channel,status,detail,created_at')
          .eq('resident_id', resident.id)
          .order('created_at', { ascending: false })
          .limit(50),
      ),
      assignedRider(resident.id),
    ]);

  const todayStatus = todayRes.status === 'fulfilled' ? todayRes.value : { assigned: false, collectedToday: false, matchingStreets: [], eventsToday: [] };
  const vehicleStatus = vehicleRes.status === 'fulfilled' ? vehicleRes.value : { assigned: false, fresh: false, status: 'unassigned' };
  const predictedArrival = etaRes.status === 'fulfilled' ? etaRes.value : { assigned: false };
  const requests = requestsRes.status === 'fulfilled' && Array.isArray(requestsRes.value) ? requestsRes.value : [];
  const deliveries = deliveriesRes.status === 'fulfilled' && Array.isArray(deliveriesRes.value) ? deliveriesRes.value : [];
  const assignment = assignmentRes.status === 'fulfilled' ? assignmentRes.value : null;

  const items = deliveries.map(mapDeliveryNotification);

  if (assignment?.rider_id) {
    try {
      const streets = await riderStreets(assignment.rider_id);
      const matchingStreets = streets.filter((s) => residentMatchesStreet(resident, s));
      const streetById = new Map(streets.map((s) => [s.id, s]));
      const rawEvents = await result(
        db()
          .from('app_collection_events')
          .select('id,street_id,status,note,created_at')
          .eq('rider_id', assignment.rider_id)
          .order('created_at', { ascending: false })
          .limit(25),
      );
      const filteredEvents = matchingStreets.length
        ? (rawEvents || []).filter((ev) => matchingStreets.some((s) => s.id === ev.street_id))
        : (rawEvents || []);

      for (const ev of filteredEvents) {
        const type = ev.status === 'completed' ? 'waste_collection_completed' : 'waste_route_issue';
        const evMs = Date.parse(ev.created_at || '');
        const hasMatchingDelivery = items.some((item) => {
          if (item.source !== 'delivery' || item.type !== type) return false;
          const itemMs = Date.parse(item.createdAt || '');
          return Number.isFinite(evMs) && Number.isFinite(itemMs) && Math.abs(evMs - itemMs) < 180000;
        });
        if (hasMatchingDelivery) continue;

        const st = streetById.get(ev.street_id);
        const streetLabel = [st?.street_name, st?.locality].filter(Boolean).join(', ') || resident.street || 'your street';
        items.push({
          id: `collection:${ev.id}`,
          source: 'collection_event',
          type,
          title: ev.status === 'completed'
            ? `Waste collected on ${streetLabel}`
            : `Collection update on ${streetLabel}`,
          body: ev.note
            ? ev.note
            : ev.status === 'completed'
              ? `Your assigned BBMP vehicle completed collection on ${streetLabel}.`
              : `A collection route issue was logged for ${streetLabel}.`,
          street: streetLabel,
          reason: ev.note || '',
          driverId: String(assignment.rider_id || ''),
          channel: 'route_status',
          deliveryStatus: ev.status === 'completed' ? 'completed' : 'reported',
          createdAt: ev.created_at || null,
        });
      }
    } catch (_) {}
  }

  for (const req of requests.slice(0, 15)) {
    const statusLabel = formatCodeLabel(req.status, 'Open');
    const categoryLabel = formatCodeLabel(req.category, 'Service request');
    items.push({
      id: `request:${req.id}`,
      source: 'service_request',
      type: 'service_request_update',
      title: `${categoryLabel} • ${statusLabel}`,
      body: String(req.resolution_note || req.description || 'Service request update'),
      street: [req.street_name, req.locality].filter(Boolean).join(', '),
      reason: String(req.resolution_note || ''),
      requestId: req.id,
      requestStatus: String(req.status || 'open'),
      driverId: '',
      channel: 'service_request',
      deliveryStatus: String(req.status || 'open'),
      createdAt: req.updated_at || req.created_at || null,
    });
  }

  items.sort((a, b) => (Date.parse(b.createdAt || '') || 0) - (Date.parse(a.createdAt || '') || 0));

  return {
    status: {
      assigned: Boolean(todayStatus?.assigned),
      riderName: todayStatus?.riderName || vehicleStatus?.vehicle?.riderName || '',
      vehicleNumber: todayStatus?.vehicleNumber || vehicleStatus?.vehicle?.vehicleNumber || '',
      vehicleStatus: vehicleStatus?.status || 'unassigned',
      fresh: Boolean(vehicleStatus?.fresh),
      distanceMeters: vehicleStatus?.distanceMeters ?? null,
      lastUpdatedAt: vehicleStatus?.lastUpdatedAt || null,
      estimatedMinutes: predictedArrival?.estimatedMinutes ?? null,
      arrivalWindowLabel: predictedArrival?.historicalWindow?.label || null,
      etaSummary: predictedArrival?.summary || '',
      collectedToday: Boolean(todayStatus?.collectedToday),
      completedAtIst: todayStatus?.completedAtIst || null,
      routeIssueToday: todayStatus?.routeIssueToday || null,
      matchingStreets: todayStatus?.matchingStreets || [],
      activeRequestsCount: requests.filter((r) =>
        ['open', 'acknowledged', 'in_progress'].includes(String(r.status || '').toLowerCase()),
      ).length,
      totalRequestsCount: requests.length,
    },
    notifications: items.slice(0, 60),
  };
}

module.exports = { assignedRider, residentVehicleStatus, residentPredictedArrival, residentTodayCollectionStatus, residentNotificationCenter, residentRequests, createRequest, riderStreets, pendingRequests, findNearbyPromptCandidate, resolveAssignedStreet, residentMatchesStreet, recordCollection, recordRouteIssue, updateRiderRequestStatus, getAdminAnalytics, adminListResidents, adminSendTestNotification, adminListOpenRequests, adminSyncAutoAssignments, adminSendDelayBroadcast, prepareConfirmation, runTool, confirm };
