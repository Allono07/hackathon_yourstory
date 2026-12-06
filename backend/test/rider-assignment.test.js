const test = require('node:test');
const assert = require('node:assert/strict');
process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://example.supabase.co';
process.env.SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY || 'test-only';

const { db } = require('../src/services/userStore');
const assignment = require('../src/services/riderAssignmentService');

test('findMatchingZone matches bounding boxes and radius zones and picks nearest center on overlap', () => {
  const zones = [
    {
      id: 'zone-box',
      rider_id: 'rider-sg-palya',
      label: 'SG Palya Box',
      zone_type: 'box',
      min_lat: 12.928,
      max_lat: 12.938,
      min_lng: 77.600,
      max_lng: 77.612,
      active: true,
    },
    {
      id: 'zone-radius',
      rider_id: 'rider-koramangala',
      label: 'Koramangala Edge',
      zone_type: 'radius',
      center_lat: 12.936,
      center_lng: 77.615,
      radius_meters: 1500,
      active: true,
    },
  ];
  const activeRiders = new Set(['rider-sg-palya', 'rider-koramangala']);

  // Point near center of SG Palya box (12.933, 77.606)
  const sgMatch = assignment.findMatchingZone(12.933, 77.606, zones, activeRiders);
  assert.equal(sgMatch?.zone.rider_id, 'rider-sg-palya');

  // Outside box, inside Koramangala radius
  const koraMatch = assignment.findMatchingZone(12.936, 77.616, zones, activeRiders);
  assert.equal(koraMatch?.zone.rider_id, 'rider-koramangala');

  // Outside all zones
  assert.equal(assignment.findMatchingZone(13.02, 77.55, zones, activeRiders), null);
});

test('autoAssignResident assigns by geo zone, backfills unassigned open requests, and preserves manual admin overrides', async () => {
  const client = db();
  const origFrom = client.from;
  let upserted = null;
  let backfilled = null;
  let deleted = false;
  let existingRow = null;

  client.from = (table) => {
    if (table === 'app_resident_rider_assignments') {
      return {
        select() { return this; },
        eq() { return this; },
        maybeSingle: async () => ({ data: existingRow, error: null }),
        upsert: async (row) => { upserted = row; return { data: row, error: null }; },
        delete() {
          return {
            eq() { return this; },
            then(resolve) { deleted = true; return Promise.resolve({ data: [], error: null }).then(resolve); },
          };
        },
      };
    }
    if (table === 'app_rider_zones') {
      return {
        select() { return this; },
        eq() { return this; },
        order: async () => ({
          data: [{
            id: 'z-1',
            rider_id: 'rider-sg-1',
            label: 'SG Palya',
            zone_type: 'box',
            min_lat: 12.928,
            max_lat: 12.938,
            min_lng: 77.600,
            max_lng: 77.612,
            active: true,
          }],
          error: null,
        }),
      };
    }
    if (table === 'app_riders') {
      return {
        select() { return this; },
        eq: async () => ({ data: [{ id: 'rider-sg-1' }], error: null }),
      };
    }
    if (table === 'app_service_requests') {
      return {
        update(patch) { backfilled = patch; return this; },
        eq() { return this; },
        is() { return this; },
        in: async () => ({ data: [], error: null }),
      };
    }
    throw new Error(`Unexpected table ${table}`);
  };

  try {
    // 1. New resident inside SG Palya box -> auto_geo assignment + open request backfill
    const res1 = await assignment.autoAssignResident({
      id: 'res-1',
      latitude: 12.933,
      longitude: 77.605,
    });
    assert.equal(res1.status, 'assigned');
    assert.equal(upserted.rider_id, 'rider-sg-1');
    assert.equal(upserted.assigned_by, 'auto_geo');
    assert.equal(backfilled.assigned_rider_id, 'rider-sg-1');

    // 2. Manual admin override is preserved even if resident coordinates change
    upserted = null;
    existingRow = { resident_id: 'res-1', rider_id: 'rider-manual', assigned_by: 'admin' };
    const res2 = await assignment.autoAssignResident({
      id: 'res-1',
      latitude: 12.933,
      longitude: 77.605,
    });
    assert.equal(res2.status, 'manual_override');
    assert.equal(res2.riderId, 'rider-manual');
    assert.equal(upserted, null);

    // 3. Stale auto_geo assignment is cleared if resident moves outside all coverage zones
    existingRow = { resident_id: 'res-1', rider_id: 'rider-sg-1', assigned_by: 'auto_geo' };
    const res3 = await assignment.autoAssignResident({
      id: 'res-1',
      latitude: 13.05,
      longitude: 77.50,
    });
    assert.equal(res3.status, 'unassigned');
    assert.equal(deleted, true);
  } finally {
    client.from = origFrom;
  }
});
