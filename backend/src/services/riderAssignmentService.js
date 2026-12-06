const geolib = require("geolib");
const store = require("./userStore");

let warnedMissingTable = false;

function isMissingZonesTable(error) {
  const msg = String(error?.message || "");
  return (
    error?.code === "42P01" ||
    error?.code === "PGRST205" ||
    msg.includes("app_rider_zones")
  );
}

function zoneCenter(zone) {
  if (zone.zone_type === "box") {
    return {
      latitude: (Number(zone.min_lat) + Number(zone.max_lat)) / 2,
      longitude: (Number(zone.min_lng) + Number(zone.max_lng)) / 2,
    };
  }
  return {
    latitude: Number(zone.center_lat),
    longitude: Number(zone.center_lng),
  };
}

function pointMatchesZone(latitude, longitude, zone) {
  const lat = Number(latitude);
  const lng = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || zone?.active === false) {
    return { matches: false, distanceMeters: Infinity };
  }
  if (zone.zone_type === "box") {
    const minLat = Number(zone.min_lat);
    const maxLat = Number(zone.max_lat);
    const minLng = Number(zone.min_lng);
    const maxLng = Number(zone.max_lng);
    if (
      ![minLat, maxLat, minLng, maxLng].every(Number.isFinite) ||
      lat < minLat ||
      lat > maxLat ||
      lng < minLng ||
      lng > maxLng
    ) {
      return { matches: false, distanceMeters: Infinity };
    }
    return {
      matches: true,
      distanceMeters: geolib.getDistance(
        { latitude: lat, longitude: lng },
        zoneCenter(zone),
      ),
    };
  }
  if (zone.zone_type === "radius") {
    const centerLat = Number(zone.center_lat);
    const centerLng = Number(zone.center_lng);
    const radius = Number(zone.radius_meters);
    if (![centerLat, centerLng, radius].every(Number.isFinite) || radius <= 0) {
      return { matches: false, distanceMeters: Infinity };
    }
    const distanceMeters = geolib.getDistance(
      { latitude: lat, longitude: lng },
      { latitude: centerLat, longitude: centerLng },
    );
    return { matches: distanceMeters <= radius, distanceMeters };
  }
  return { matches: false, distanceMeters: Infinity };
}

function findMatchingZone(latitude, longitude, zones, activeRiderIds = null) {
  if (
    latitude == null ||
    longitude == null ||
    !Number.isFinite(Number(latitude)) ||
    !Number.isFinite(Number(longitude))
  ) {
    return null;
  }
  let best = null;
  for (const zone of zones || []) {
    if (!zone || zone.active === false) continue;
    if (activeRiderIds && !activeRiderIds.has(zone.rider_id)) continue;
    const check = pointMatchesZone(latitude, longitude, zone);
    if (!check.matches) continue;
    if (
      !best ||
      check.distanceMeters < best.distanceMeters ||
      (check.distanceMeters === best.distanceMeters &&
        String(zone.rider_id).localeCompare(String(best.zone.rider_id)) < 0)
    ) {
      best = { zone, distanceMeters: check.distanceMeters };
    }
  }
  return best;
}

function validateZonePayload(input = {}) {
  const zoneType = String(input.zoneType || input.zone_type || "").trim().toLowerCase();
  if (!["box", "radius"].includes(zoneType)) {
    throw Object.assign(new Error("zoneType must be 'box' or 'radius'"), {
      statusCode: 400,
    });
  }
  const label = String(input.label || "").trim().slice(0, 160);
  const locality = String(input.locality || "").trim().slice(0, 160);

  if (zoneType === "box") {
    const minLat = Number(input.minLat ?? input.min_lat);
    const maxLat = Number(input.maxLat ?? input.max_lat);
    const minLng = Number(input.minLng ?? input.min_lng);
    const maxLng = Number(input.maxLng ?? input.max_lng);
    if (
      ![minLat, maxLat, minLng, maxLng].every(Number.isFinite) ||
      Math.abs(minLat) > 90 ||
      Math.abs(maxLat) > 90 ||
      Math.abs(minLng) > 180 ||
      Math.abs(maxLng) > 180 ||
      minLat > maxLat ||
      minLng > maxLng
    ) {
      throw Object.assign(
        new Error("Provide valid min/max latitude and longitude bounds"),
        { statusCode: 400 },
      );
    }
    return {
      zone_type: "box",
      label,
      locality,
      min_lat: minLat,
      max_lat: maxLat,
      min_lng: minLng,
      max_lng: maxLng,
      center_lat: null,
      center_lng: null,
      radius_meters: null,
    };
  }

  const centerLat = Number(input.centerLat ?? input.center_lat);
  const centerLng = Number(input.centerLng ?? input.center_lng);
  const radiusMeters = Number(input.radiusMeters ?? input.radius_meters);
  if (
    ![centerLat, centerLng, radiusMeters].every(Number.isFinite) ||
    Math.abs(centerLat) > 90 ||
    Math.abs(centerLng) > 180 ||
    radiusMeters <= 0 ||
    radiusMeters > 50000
  ) {
    throw Object.assign(
      new Error("Provide a valid center latitude/longitude and radius (1-50000m)"),
      { statusCode: 400 },
    );
  }
  return {
    zone_type: "radius",
    label,
    locality,
    min_lat: null,
    max_lat: null,
    min_lng: null,
    max_lng: null,
    center_lat: centerLat,
    center_lng: centerLng,
    radius_meters: radiusMeters,
  };
}

async function backfillUnassignedOpenRequests(residentId, riderId) {
  if (!residentId || !riderId) return;
  await store.result(
    store
      .db()
      .from("app_service_requests")
      .update({
        assigned_rider_id: riderId,
        updated_at: new Date().toISOString(),
      })
      .eq("resident_id", residentId)
      .is("assigned_rider_id", null)
      .in("status", ["open", "acknowledged", "in_progress"]),
  );
}

async function loadActiveZonesAndRiders() {
  const [zones, riders] = await Promise.all([
    store.result(
      store
        .db()
        .from("app_rider_zones")
        .select("*")
        .eq("active", true)
        .order("created_at", { ascending: true }),
    ),
    store.result(
      store.db().from("app_riders").select("id").eq("enabled", true),
    ),
  ]);
  const activeRiderIds = new Set((riders || []).map((r) => r.id));
  return { zones: zones || [], activeRiderIds };
}

async function autoAssignResident(resident, preloaded = null) {
  if (!resident?.id) return { status: "skipped" };
  try {
    const existing =
      preloaded?.existingByResident?.get(resident.id) ??
      (await store.result(
        store
          .db()
          .from("app_resident_rider_assignments")
          .select("resident_id,rider_id,assigned_by")
          .eq("resident_id", resident.id)
          .maybeSingle(),
      ));

    // Preserve manual admin overrides when residents sign in or edit their address.
    if (existing?.assigned_by === "admin") {
      return { status: "manual_override", riderId: existing.rider_id };
    }

    if (resident.latitude == null || resident.longitude == null) {
      return { status: "no_coordinates" };
    }

    const { zones, activeRiderIds } =
      preloaded || (await loadActiveZonesAndRiders());
    const match = findMatchingZone(
      resident.latitude,
      resident.longitude,
      zones,
      activeRiderIds,
    );

    if (match) {
      await store.result(
        store
          .db()
          .from("app_resident_rider_assignments")
          .upsert(
            {
              resident_id: resident.id,
              rider_id: match.zone.rider_id,
              assigned_by: "auto_geo",
              updated_at: new Date().toISOString(),
            },
            { onConflict: "resident_id" },
          ),
      );
      await backfillUnassignedOpenRequests(resident.id, match.zone.rider_id);
      return {
        status: "assigned",
        riderId: match.zone.rider_id,
        zoneId: match.zone.id,
        label: match.zone.label || match.zone.locality || "",
      };
    }

    if (existing?.assigned_by === "auto_geo") {
      await store.result(
        store
          .db()
          .from("app_resident_rider_assignments")
          .delete()
          .eq("resident_id", resident.id)
          .eq("assigned_by", "auto_geo"),
      );
      return { status: "unassigned" };
    }

    return { status: "no_match" };
  } catch (error) {
    if (isMissingZonesTable(error)) {
      if (!warnedMissingTable) {
        warnedMissingTable = true;
        console.warn(
          "[Rider auto-assignment] app_rider_zones table not found; skipping geo auto-assignment.",
        );
      }
      return { status: "skipped" };
    }
    throw error;
  }
}

async function syncAutoAssignments() {
  const { zones, activeRiderIds } = await loadActiveZonesAndRiders();
  const [residents, assignments] = await Promise.all([
    store.allRows(() =>
      store
        .db()
        .from("app_residents")
        .select("id,latitude,longitude")
        .order("id"),
    ),
    store.allRows(() =>
      store
        .db()
        .from("app_resident_rider_assignments")
        .select("resident_id,rider_id,assigned_by")
        .order("resident_id"),
    ),
  ]);

  const existingByResident = new Map(
    (assignments || []).map((row) => [row.resident_id, row]),
  );

  let assigned = 0;
  let unassigned = 0;
  let preservedManual = 0;

  for (const resident of residents || []) {
    const outcome = await autoAssignResident(resident, {
      zones,
      activeRiderIds,
      existingByResident,
    });
    if (outcome.status === "assigned") assigned += 1;
    else if (outcome.status === "unassigned") unassigned += 1;
    else if (outcome.status === "manual_override") preservedManual += 1;
  }

  return {
    evaluated: (residents || []).length,
    assigned,
    unassigned,
    preservedManual,
  };
}

module.exports = {
  pointMatchesZone,
  findMatchingZone,
  validateZonePayload,
  backfillUnassignedOpenRequests,
  autoAssignResident,
  syncAutoAssignments,
};
