const { db, result } = require('./userStore');

const JUDGE_PHONE = '+911234567890';
const JUDGE_OTP = '1122';
const JUDGE_RIDER_ID = 'KA123';
const JUDGE_VEHICLE_NUMBER = 'KA123';

function isJudgeDemoEnabled() {
  return process.env.JUDGE_DEMO_LOGIN_ENABLED !== 'false';
}

function isJudgePhone(phoneNumber) {
  return phoneNumber === JUDGE_PHONE;
}

async function getOrCreateJudgeAuthUser() {
  const client = db();
  const digits = JUDGE_PHONE.replace(/^\+/, '');
  let found;
  try {
    found = await client.rpc('app_auth_user_by_phone', { number: digits });
  } catch (_) {
    found = { data: null, error: null };
  }
  if (!found.error && found.data) {
    const existing = await client.auth.admin.getUserById(found.data);
    if (!existing.error && existing.data?.user) {
      return existing.data.user;
    }
  }
  const created = await client.auth.admin.createUser({
    phone: JUDGE_PHONE,
    phone_confirm: true,
  });
  if (created.error) throw created.error;
  return created.data.user;
}

async function ensureJudgeDemoProvisioned(authUser) {
  const client = db();
  const nowIso = new Date().toISOString();

  // 1. Ensure Judge Rider (KA123 / plate KA123) bound to Judge phone & auth user.
  await result(
    client.from('app_riders').upsert({
      id: JUDGE_RIDER_ID,
      name: 'Judge Demo Rider',
      phone_number: JUDGE_PHONE,
      vehicle_number: JUDGE_VEHICLE_NUMBER,
      enabled: true,
      auth_user_id: authUser.id,
      updated_at: nowIso,
    }),
  );

  // 2. Ensure Judge Rider assigned streets exist (idempotent upsert).
  await result(
    client.from('app_rider_streets').upsert(
      [
        {
          rider_id: JUDGE_RIDER_ID,
          street_name: '2nd Cross, Bharathi Layout',
          locality: 'SG Palya',
          active: true,
        },
        {
          rider_id: JUDGE_RIDER_ID,
          street_name: '1st Cross, Bharathi Layout',
          locality: 'SG Palya',
          active: true,
        },
        {
          rider_id: JUDGE_RIDER_ID,
          street_name: 'Church Street',
          locality: 'MG Road',
          active: true,
        },
      ],
      { onConflict: 'rider_id,street_name,locality' },
    ),
  );

  // 3. Ensure Judge Resident exists and is linked to Judge Rider KA123.
  let resident = await result(
    client
      .from('app_residents')
      .select('id,auth_user_id')
      .eq('phone_number', JUDGE_PHONE)
      .maybeSingle(),
  );
  if (!resident) {
    resident = await result(
      client
        .from('app_residents')
        .insert({
          auth_user_id: authUser.id,
          name: 'Judge Reviewer',
          phone_number: JUDGE_PHONE,
          address: '12, 2nd Cross, Bharathi Layout',
          street: '2nd Cross',
          lane: 'Bharathi Layout',
          locality: 'SG Palya',
          pincode: '560029',
          latitude: 12.933529,
          longitude: 77.608091,
          notification_preference: 'both',
          communications_enabled: true,
          web_calls_enabled: true,
        })
        .select('id,auth_user_id')
        .single(),
    );
  } else if (resident.auth_user_id !== authUser.id) {
    await result(
      client
        .from('app_residents')
        .update({ auth_user_id: authUser.id, updated_at: nowIso })
        .eq('id', resident.id),
    );
  }

  await result(
    client.from('app_resident_rider_assignments').upsert({
      resident_id: resident.id,
      rider_id: JUDGE_RIDER_ID,
      assigned_by: 'judge_demo',
      updated_at: nowIso,
    }),
  );

  // 4. Seed one open service request if Judge Resident has none yet.
  const existingReqs = await result(
    client
      .from('app_service_requests')
      .select('id')
      .eq('resident_id', resident.id)
      .limit(1),
  );
  if (!existingReqs || existingReqs.length === 0) {
    await result(
      client.from('app_service_requests').insert({
        resident_id: resident.id,
        assigned_rider_id: JUDGE_RIDER_ID,
        category: 'MISSED_COLLECTION',
        status: 'open',
        description: 'Morning dry-waste pickup skipped near gate 2.',
        street_name: '2nd Cross, Bharathi Layout',
        locality: 'SG Palya',
      }),
    );
  }

  return { residentId: resident.id, riderId: JUDGE_RIDER_ID };
}

module.exports = {
  JUDGE_PHONE,
  JUDGE_OTP,
  JUDGE_RIDER_ID,
  JUDGE_VEHICLE_NUMBER,
  isJudgeDemoEnabled,
  isJudgePhone,
  getOrCreateJudgeAuthUser,
  ensureJudgeDemoProvisioned,
};
