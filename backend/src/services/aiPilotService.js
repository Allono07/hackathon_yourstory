const geolib = require('geolib');
const store = require('./userStore');
const { db, result, allRows } = store;

const CATEGORIES = new Set(['MISSED_COLLECTION', 'OVERFLOWING_BIN', 'COLLECTION_ACCESS_ISSUE', 'OTHER', 'ROUTE_ISSUE']);
const RIDER_ALLOWED_REQUEST_STATUSES = new Set(['in_progress', 'resolved']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
  return result(db().from('app_service_requests').select('id,category,status,description,street_name,locality,created_at,updated_at,resolved_at,resolution_note')
    .eq('resident_id', residentId).order('created_at', { ascending: false }).limit(30));
}

async function createRequest(resident, input) {
  const category = String(input.category || 'MISSED_COLLECTION').toUpperCase();
  const description = String(input.description || '').trim().slice(0, 2000);
  if (!CATEGORIES.has(category) || description.length < 3) throw Object.assign(new Error('Provide a valid request category and description'), { statusCode: 400 });
  const assignment = await assignedRider(resident.id);
  const row = await result(db().from('app_service_requests').insert({
    resident_id: resident.id, assigned_rider_id: assignment?.rider_id || null,
    category, description, street_name: String(input.streetName || resident.street || '').trim().slice(0,160) || null,
    locality: String(input.locality || resident.locality || '').trim().slice(0,160) || null,
  }).select('id,category,status,description,street_name,locality,created_at').single());
  return row;
}

async function riderStreets(riderId) {
  return result(db().from('app_rider_streets').select('id,street_name,locality,active').eq('rider_id', riderId).eq('active', true).order('street_name'));
}

async function pendingRequests(riderId) {
  return result(db().from('app_service_requests')
    .select('id,category,status,description,street_name,locality,resolution_note,created_at,updated_at')
    .eq('assigned_rider_id',riderId).in('status',['open','acknowledged','in_progress'])
    .order('created_at',{ascending:true}).limit(50));
}

async function recordCollection(riderId, input) {
  const streetId = String(input.streetId || '');
  const street = await result(db().from('app_rider_streets').select('id,street_name,locality')
    .eq('id', streetId).eq('rider_id', riderId).eq('active', true).maybeSingle());
  if (!street) throw Object.assign(new Error('That street is not assigned to your rider account'), { statusCode: 403 });
  const note = String(input.note || '').trim().slice(0,1000);
  return result(db().from('app_collection_events').insert({ rider_id:riderId, street_id:streetId, status:'completed', note })
    .select('id,status,created_at,street_id').single());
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

async function runTool(identity, role, riderId, name, args={}) {
  if(role==='resident') {
    const resident=await store.getByAuth(identity.user.id);
    if(!resident)throw Object.assign(new Error('Complete your resident profile first'),{statusCode:404});
    if(name==='getVehicleStatus')return residentVehicleStatus(resident);
    if(name==='prepareMissedCollectionReport'){
      const payload={category:'MISSED_COLLECTION',description:String(args.description||''),streetName:args.streetName,locality:args.locality};
      const description=payload.description.trim();
      if(description.length<3||description.length>2000)throw Object.assign(new Error('Describe the missed collection in 3 to 2000 characters'),{statusCode:400});
      const details=[description,payload.streetName,payload.locality].filter(Boolean).join(', ').slice(0,430);
      return {requiresConfirmation:true,confirmation:await prepareConfirmation(identity,'resident','create_service_request',payload,`Missed collection report: ${details}`)};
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
    allRows(() => db().from('app_rider_streets').select('id,active').order('id')),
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

  let collectionEventsCount = 0;
  try {
    const { count } = await db().from('app_collection_events').select('id', { count: 'exact', head: true });
    collectionEventsCount = Number(count || 0);
  } catch (_) {}

  const localityCounts = {};
  let geocoded = 0;
  let communicationsEnabled = 0;
  for (const r of residents) {
    if (r.latitude != null && r.longitude != null) geocoded += 1;
    if (r.communications_enabled !== false) communicationsEnabled += 1;
    const loc = String(r.locality || '').trim() || 'Unspecified';
    localityCounts[loc] = (localityCounts[loc] || 0) + 1;
  }

  const now = Date.now();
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
      list: riders.map((r) => ({
        id: r.id,
        name: r.name || '',
        vehicleNumber: r.vehicle_number || '',
        enabled: Boolean(r.enabled),
      })),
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

module.exports = { assignedRider, residentVehicleStatus, residentRequests, createRequest, riderStreets, pendingRequests, recordCollection, updateRiderRequestStatus, getAdminAnalytics, prepareConfirmation, runTool, confirm };
