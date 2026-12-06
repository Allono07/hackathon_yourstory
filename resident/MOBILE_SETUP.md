# Resident app setup

This app now uses Supabase phone OTP and authenticated backend APIs. Fake OTP login, local-login fallback, token-debug screens and keep-alive syncing have been removed.

Build with `flutter run --dart-define-from-file=config.json`, using:

```json
{
  "API_BASE_URL": "https://YOUR-BACKEND-HOST",
  "SUPABASE_URL": "https://YOUR-PROJECT.supabase.co",
  "SUPABASE_PUBLISHABLE_KEY": "YOUR-PUBLISHABLE-KEY"
}
```

Never include a Supabase secret/service-role key. Enable six-digit phone OTP and configure the SMS provider in Supabase. Apply the backend `supabase/resident_platform.sql` migration before running. See the backend `docs/SUPABASE_MOBILE_ROLLOUT.md` for deployment order, API contracts, notification/session semantics and staging checks.

Sessions use secure device storage. Reopening the app uses the saved session, not the previous local `isLoggedIn` flag. Profile/location data comes from the backend. Native push support is currently Android-only; iOS requires APNs/FCM setup. Background Android token changes sync when the app next opens/resumes. The old periodic worker is canceled on upgrade.

Run `flutter analyze`, `flutter test`, and `flutter build apk --debug` for local validation. A build without Supabase defines intentionally shows a configuration message.

## Backend-owned authentication
Mobile configuration now requires only API_BASE_URL (and optional MAP_TILE_URL). Remove SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY from mobile config. The authentication SDK routes requests through the backend /auth/v1 endpoints; it contains no Supabase project credentials. Backend AUTH_MOCK_OTP_ENABLED=true accepts code 1122 after requesting a code. Set false to use the configured SMS provider.
