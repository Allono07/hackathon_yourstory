const crypto = require('crypto');
const geolib = require('geolib');
const store = require('./userStore');

const { db, result } = store;

const PHOTO_BUCKET = process.env.SERVICE_REQUEST_PHOTO_BUCKET || 'service-request-photos';
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Map([
  ['image/jpeg', 'jpg'],
  ['image/jpg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
]);
const VALID_CATEGORIES = new Set([
  'MISSED_COLLECTION',
  'OVERFLOWING_BIN',
  'COLLECTION_ACCESS_ISSUE',
  'ROUTE_ISSUE',
  'OTHER',
]);
const VALID_SEVERITIES = new Set(['low', 'medium', 'high', 'critical']);

let bucketReadyPromise = null;

function parsePhotoPayload(rawBase64, mimeType) {
  let cleanMime = String(mimeType || '').trim().toLowerCase();
  let cleanBase64 = String(rawBase64 || '').trim();

  const dataUrlMatch = cleanBase64.match(/^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i);
  if (dataUrlMatch) {
    if (!cleanMime) cleanMime = dataUrlMatch[1].toLowerCase();
    cleanBase64 = dataUrlMatch[2];
  }
  if (!cleanMime) cleanMime = 'image/jpeg';

  const ext = ALLOWED_MIME_TYPES.get(cleanMime);
  if (!ext) {
    throw Object.assign(new Error('Photo must be JPEG, PNG, or WebP'), { statusCode: 400 });
  }
  const normalizedBase64 = cleanBase64.replace(/\s+/g, '');
  if (!normalizedBase64 || !/^[A-Za-z0-9+/=]+$/.test(normalizedBase64)) {
    throw Object.assign(new Error('Invalid image encoding'), { statusCode: 400 });
  }
  const buffer = Buffer.from(normalizedBase64, 'base64');
  if (!buffer.length || buffer.length > MAX_PHOTO_BYTES) {
    throw Object.assign(new Error('Photo must be between 1 byte and 5 MB'), { statusCode: 400 });
  }
  return {
    mimeType: cleanMime === 'image/jpg' ? 'image/jpeg' : cleanMime,
    ext,
    base64: normalizedBase64,
    buffer,
  };
}

async function ensurePhotoBucket(supabaseClient) {
  if (!bucketReadyPromise) {
    bucketReadyPromise = (async () => {
      const storage = supabaseClient.storage;
      const { error: getErr } = await storage.getBucket(PHOTO_BUCKET);
      if (!getErr) return;
      const { error: createErr } = await storage.createBucket(PHOTO_BUCKET, {
        public: false,
        fileSizeLimit: MAX_PHOTO_BYTES,
        allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
      });
      if (createErr && !String(createErr.message || '').toLowerCase().includes('already exists')) {
        throw Object.assign(new Error(`Photo storage unavailable: ${createErr.message}`), { statusCode: 503 });
      }
    })().catch((error) => {
      bucketReadyPromise = null;
      throw error;
    });
  }
  return bucketReadyPromise;
}

async function uploadServiceRequestPhoto({
  residentId,
  imageBase64,
  mimeType,
  supabaseClient = db(),
}) {
  const parsed = parsePhotoPayload(imageBase64, mimeType);
  await ensurePhotoBucket(supabaseClient);

  const photoPath = `residents/${residentId}/${Date.now()}-${crypto.randomUUID()}.${parsed.ext}`;
  const bucket = supabaseClient.storage.from(PHOTO_BUCKET);
  const { error: uploadError } = await bucket.upload(photoPath, parsed.buffer, {
    contentType: parsed.mimeType,
    upsert: false,
  });
  if (uploadError) {
    throw Object.assign(new Error(`Could not persist photo: ${uploadError.message}`), { statusCode: 502 });
  }

  let photoUrl = null;
  const { data: signedData, error: signedError } = await bucket.createSignedUrl(photoPath, 60 * 60 * 24 * 7);
  if (!signedError && signedData?.signedUrl) {
    photoUrl = signedData.signedUrl;
  } else {
    const publicData = bucket.getPublicUrl(photoPath)?.data;
    photoUrl = publicData?.publicUrl || null;
  }

  return { photoPath, photoUrl, mimeType: parsed.mimeType };
}

async function refreshSignedPhotoUrl(photoPath, supabaseClient = null) {
  if (!photoPath) return null;
  try {
    const client = supabaseClient || db();
    const { data, error } = await client.storage
      .from(PHOTO_BUCKET)
      .createSignedUrl(photoPath, 60 * 60 * 24 * 7);
    if (!error && data?.signedUrl) return data.signedUrl;
  } catch (_) {}
  return null;
}

function parseJsonFromGeminiText(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : raw;
  try {
    return JSON.parse(candidate);
  } catch (_) {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1));
      } catch (_) {}
    }
    return null;
  }
}

async function analyzeIssuePhoto({
  imageBase64,
  mimeType,
  notes = '',
  streetName = '',
  locality = '',
  fetchImpl = fetch,
}) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw Object.assign(new Error('Gemini vision triage is not configured on the server'), { statusCode: 503 });
  }
  const model = process.env.GEMINI_TEST_MODEL || 'gemini-2.5-flash';
  const parsedPhoto = parsePhotoPayload(imageBase64, mimeType);
  const contextLines = [
    'Analyze this citizen civic or waste-management photo from Bengaluru for TrashBuddy (such as overflowing bins, missed waste collection, potholes/roadblocks, or street issues).',
    'Return ONLY valid JSON with keys: category, severity, summary, landmarkHint.',
    'Allowed category values: OVERFLOWING_BIN, MISSED_COLLECTION, COLLECTION_ACCESS_ISSUE, ROUTE_ISSUE (use for potholes, road damage, or blocked streets), OTHER.',
    'Allowed severity values: low, medium, high, critical.',
    'summary must be concise (1-2 factual sentences, <= 220 chars) describing the issue visible.',
    'landmarkHint must name any visible street sign, gate, bin, or shop landmark, or empty string if none.',
  ];
  if (notes) contextLines.push(`Resident note: ${String(notes).trim().slice(0, 300)}`);
  if (streetName || locality) contextLines.push(`Location context: ${[streetName, locality].filter(Boolean).join(', ')}`);

  let response;
  try {
    response = await fetchImpl(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: contextLines.join('\n') },
                { inlineData: { mimeType: parsedPhoto.mimeType, data: parsedPhoto.base64 } },
              ],
            },
          ],
          generationConfig: {
            temperature: 0.2,
            responseMimeType: 'application/json',
          },
        }),
        signal: AbortSignal.timeout(20000),
      },
    );
  } catch (error) {
    if (error.name === 'TimeoutError' || error.name === 'AbortError') {
      throw Object.assign(new Error('Photo analysis timed out. Please try again.'), { statusCode: 504 });
    }
    throw Object.assign(new Error('Could not reach Gemini vision service'), { statusCode: 502 });
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw Object.assign(new Error(data?.error?.message || 'Could not analyze issue photo'), { statusCode: 502 });
  }

  const rawText = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('\n') || '';
  const structured = parseJsonFromGeminiText(rawText) || {};
  const category = VALID_CATEGORIES.has(String(structured.category || '').toUpperCase())
    ? String(structured.category).toUpperCase()
    : 'OVERFLOWING_BIN';
  const severity = VALID_SEVERITIES.has(String(structured.severity || '').toLowerCase())
    ? String(structured.severity).toLowerCase()
    : 'medium';
  const summary =
    String(structured.summary || notes || 'Reported waste collection issue from photo.').trim().slice(0, 300);
  const landmarkHint = String(structured.landmarkHint || '').trim().slice(0, 120);

  return { category, severity, summary, landmarkHint };
}

function finiteCoord(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

async function findNearbyDuplicateRequests({
  resident,
  latitude = null,
  longitude = null,
  radiusMeters = 100,
}) {
  const targetLat = finiteCoord(latitude) ?? finiteCoord(resident?.latitude);
  const targetLng = finiteCoord(longitude) ?? finiteCoord(resident?.longitude);
  if (targetLat === null || targetLng === null) {
    return [];
  }

  const rows = await result(
    db()
      .from('app_service_requests')
      .select('id,category,status,description,street_name,locality,created_at,latitude,longitude,app_residents(latitude,longitude)')
      .in('status', ['open', 'acknowledged', 'in_progress'])
      .order('created_at', { ascending: false })
      .limit(100),
  );

  const matches = [];
  for (const row of rows || []) {
    const lat = finiteCoord(row.latitude) ?? finiteCoord(row.app_residents?.latitude);
    const lng = finiteCoord(row.longitude) ?? finiteCoord(row.app_residents?.longitude);
    if (lat === null || lng === null) continue;
    const distanceMeters = geolib.getDistance(
      { latitude: targetLat, longitude: targetLng },
      { latitude: lat, longitude: lng },
    );
    if (distanceMeters <= radiusMeters) {
      matches.push({
        id: row.id,
        category: row.category,
        status: row.status,
        description: row.description,
        streetName: row.street_name || '',
        locality: row.locality || '',
        createdAt: row.created_at,
        distanceMeters,
      });
    }
  }
  matches.sort((a, b) => a.distanceMeters - b.distanceMeters);
  return matches.slice(0, 5);
}

module.exports = {
  PHOTO_BUCKET,
  parsePhotoPayload,
  uploadServiceRequestPhoto,
  refreshSignedPhotoUrl,
  analyzeIssuePhoto,
  findNearbyDuplicateRequests,
};
