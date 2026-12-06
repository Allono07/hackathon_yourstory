# Resident web app

Served by the existing Express backend at `/resident/` (same-origin APIs and Socket.IO).

Before deployment, apply `supabase/web_call_subscriptions.sql` in the Supabase SQL editor. Then deploy this repository to Render. Share `https://beta.trashbuddy.in/resident/` when that domain points to this deployment.

Uses the backend `/auth/v1` endpoints. When `AUTH_MOCK_OTP_ENABLED=true`, the server generates random six-digit codes, exposes active requests only in the authenticated admin panel, and enforces a three-minute expiry and resend cooldown. Otherwise the backend delegates OTP verification to the configured Supabase Phone Auth provider. Browser credentials are stored securely in local browser storage; Supabase keys are not exposed to the client. Browser push is disabled unless `WEB_PUSH_ENABLED=true`.

Web call subscription is explicit and defaults off. Enabling it records consent time. It continues independently of browser/app sessions, including after sign-out, until disabled here or communications are disabled by an administrator. The page explains this beside the switch and on sign-out. Existing app push and session-dependent calls remain supported; web calls are separate and must be disabled on the website. Twilio credentials, proximity settings and cooldowns apply as before.

The website requests location only on the user's action, and saves a chosen collection point, not continuous resident tracking. HTTPS is required for browser geolocation. The live map uses authenticated Socket.IO and clears stale vehicles on disconnect. Leaflet assets load from unpkg and OSM map tiles directly from OpenStreetMap.

Deploy verification: OTP login, new profile save and edit, location denial/manual pin, call opt-in/out, websocket reconnect and vehicle updates, sign-out, and mobile viewport in light/dark themes. Live SMS/call tests contact real users and must be done with a designated test account.
