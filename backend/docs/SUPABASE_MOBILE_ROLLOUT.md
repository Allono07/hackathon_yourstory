# Supabase + resident mobile rollout

Implemented in the backend and sibling resident and rider Flutter repositories. No live database migration, SMS, notification, call, or deployment has been executed by this change.

## Setup order

1. Back up any existing Supabase data. Apply `supabase/resident_platform.sql` once in Supabase SQL Editor as the project database owner. It creates dedicated `app_*` tables, leaving the old prototype tables and beta signups untouched. PostGIS must be in the `extensions` schema (the script creates it there if absent).
2. Configure backend `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, and a strong `ADMIN_USERNAME` / `ADMIN_PASSWORD`. Configure Firebase Admin and Twilio credentials if delivering push/calls. Previously embedded secret defaults have been removed from `constants.js`; rotate previously committed secrets before deployment.
3. For manual mock login, set `AUTH_MOCK_OTP_ENABLED=true` and `AUTH_MOCK_SESSION_SECRET` (at least 32 random characters), then apply `supabase/mock_sessions.sql` and `supabase/mock_otp_requests.sql`. The backend generates a random six-digit code, valid for three minutes, and the admin panel shows pending codes for web/PWA, resident-app, and rider-app sign-ins. Share those codes with users manually. When an SMS provider is ready, set the flag to `false`, enable Supabase Phone Auth, and configure its provider and OTP limits.
4. Optionally run `npm run import:residents` to copy the old hardcoded residents/rider IDs. It does not import passwords or FCM tokens. Check international phone normalization and duplicate numbers first. Admin-created/imported residents are claimed only by a verified matching phone. Existing registered users must sign in with OTP.
5. Start the backend with `npm start`. It checks the settings table on startup and fails if the migration/configuration is missing; it never silently falls back to memory.
6. In the admin panel, add rider names, phone numbers and vehicle numbers. Rider login uses the authenticated backend `/auth/v1` flow; the rider's verified phone must match its admin-managed rider record before `/api/location/update` or `/api/location/stop` is accepted. Rebuild and distribute the updated rider app with this backend deployment.
7. Build each mobile app from its own Flutter project using `API_BASE_URL`. Never put a Supabase secret/service-role key in either mobile build.

```json
{
  "API_BASE_URL": "https://YOUR-BACKEND-HOST",
  "MAP_TILE_URL": "https://tile.openstreetmap.org/{z}/{x}/{y}.png"
}
```

All resident and rider apps use the backend `/auth/v1` endpoints; the browser/PWA also uses those endpoints. In manual mode, pending codes appear in the admin panel. Configure `SUPPORT_WHATSAPP` as an international number containing digits only when the support contact is ready. Browser push is off by default; keep `WEB_PUSH_ENABLED=false` to show only automated calls in web/PWA and hide browser-push controls and admin actions. Native app push remains available independently.

## Data and access model

- Residents use a UUID internally and a normalized unique international phone for login. Phone changes on claimed profiles are deliberately rejected until a verified number-change flow is implemented. Profile editing includes name, address, locality, street, lane, PIN code and coordinates.
- One collection address per resident is stored in `app_residents` for this release, rather than adding a separate address table before multiple addresses are needed. Coordinates generate an indexed PostGIS geography point.
- Rider IDs remain stable text primary keys; profiles and latest positions are durable.
- Mobile never directly reads/writes the application tables. RLS is enabled with no mobile table grants. Backend validates Supabase tokens, checks active auth sessions, and chooses the resident from the verified identity. Admin routes use the existing admin-login session mechanism (admin sessions still reset on backend restart).
- Global settings persist in Supabase and are cached within one backend process. Run one backend instance for this release. A shared Socket.IO adapter and settings invalidation are required before horizontal scaling.
- Admin residents paginate in batches of 50 and display signed-in/push-enabled device counts, without exposing raw FCM tokens. The dashboard map loads up to 200 residents; live riders are separate from that display limit.
- Current live-map authorization is city-wide for any signed-in resident; no ward/area restrictions are implemented yet.

## Mobile API contract

All authenticated requests below require `Authorization: Bearer <access token returned by the backend auth endpoints>`.

| Method / path | Behavior |
| --- | --- |
| GET `/api/me` | `{data: profile|null}`; claims matching pre-created profile after OTP verification |
| POST `/api/me/profile` | Create profile; phone comes from verified session |
| PATCH `/api/me/profile` | Edit owned profile/preferences; cannot change phone or admin communications switch |
| PUT `/api/me/devices/:installationId` | Register `{fcmToken, pushEnabled}` against current auth session |
| POST `/api/me/logout` | Revoke current session's device record and disconnect its sockets; the app then revokes the backend auth session |
| GET `/api/riders/live` | Current rider snapshot; empty when tracking is disabled |

Socket.IO handshake: `{auth:{token: accessToken}}`. `driverState` is an initial/full array or a single stop update; `locationUpdate` is a single position; `driverOffline` removes a stale/stopped rider. The client reconnects on token refresh and discards stale displayed positions on disconnect. Internal proximity events are admin-room-only. The web dashboard now requires the admin token from `/admin`.

## Notification lifecycle

- No token/debug screen and no keep-alive timer. Android legacy WorkManager jobs are canceled and old worker instances terminate without requests.
- Device registration runs after login/profile fetch, app resume, notification permission changes, and foreground token refresh. Native background token refresh is picked up on next app launch/resume (no unauthenticated background upload).
- FCM tokens are associated with an installation and authenticated session, not one field on a resident. Duplicate token ownership moves to the current authenticated session.
- Eligible devices must be unrevoked, within a 30-day registration lease, and linked to an existing non-expired Supabase auth session. This lease renews when the app registers again. Closing the app does not log out; 30 days without renewal suspends notifications until reopening.
- Push additionally requires OS permission, a valid token, resident preference and global enablement. Calls require the call preference and at least one eligible session. Global communications disabled means neither is sent.
- Logout must reach the backend before credentials are removed. When offline the app retains a retryable signed-in state and explains the failure. Revocation tombstones prevent in-flight registration from undoing logout. Already accepted provider messages/calls cannot be recalled.
- Database cooldown claims are atomic across concurrent rider updates. Failed attempts retain the cooldown to avoid repeated calls/provider floods; there is no retry queue in this release. Delivery logs record provider acceptance, not confirmed end-user delivery.
- Existing native FCM support is Android-only. iOS uses the account/map/profile flows but requires an APNs/FCM native integration before push delivery is available.

## Verification

- `npm test`: phone/profile validation, ownership binding, incomplete onboarding, and verified/expired/forged/revoked session checks.
- `test/database-invariants.sql`: run only on a disposable migrated database; checks spatial queries, unique phones, coordinate constraints, cooldowns, direct table access, and revoked Auth sessions.
- Flutter: `flutter analyze`, `flutter test`, `flutter build apk --debug`.
- Before release, test actual OTP, profile create/edit/restart, two-device logout, denied push permission, token refresh, real push/call opt-ins, rider stop/timeouts, global tracking off, reconnect and expired sessions against staging. Live provider credentials and a device are required for these checks.

## Current mock OTP behavior
Mock OTPs are random six-digit values, persisted in `app_mock_otp_requests`, expire after three minutes, and cannot be requested again for that phone during the same three-minute window. Five invalid attempts consume a challenge. The admin panel displays only unexpired, unused requests and their client type. A successfully verified code is single-use. Mock sessions are backend-signed; retain the same `AUTH_MOCK_SESSION_SECRET` across restarts. Set `WEB_PUSH_ENABLED=true` only if you intentionally re-enable browser push; this flag does not affect native mobile push.
