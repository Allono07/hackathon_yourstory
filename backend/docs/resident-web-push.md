# Resident PWA browser notifications

Browser push is opt-in per browser installation. It remains enabled if the resident signs out; the Home and Profile switches disable it. Browser subscriptions are stored separately from mobile device sessions.

## Firebase and Render setup

1. In the Firebase project used by the backend, add a Web app and copy its public Web configuration values.
2. In Firebase Console → Project settings → Cloud Messaging → Web configuration → Web Push certificates, generate a VAPID key pair. Put only its public key in the website configuration.
3. Confirm Firebase Cloud Messaging API and FCM Registration API are enabled for the same Firebase project.
4. Add these Render environment variables:
   - `FIREBASE_WEB_API_KEY`
   - `FIREBASE_WEB_AUTH_DOMAIN`
   - `FIREBASE_WEB_PROJECT_ID`
   - `FIREBASE_WEB_MESSAGING_SENDER_ID`
   - `FIREBASE_WEB_APP_ID`
   - `FIREBASE_WEB_VAPID_PUBLIC_KEY`
5. Set `FIREBASE_SERVICE_ACCOUNT_JSON` to the private Firebase Admin service account JSON in Render if the service account file is not part of the deployed backend. Keep it backend only; never put it in the website or these `FIREBASE_WEB_*` values.
6. Apply `supabase/web_push_subscriptions.sql` in the Supabase SQL Editor, then deploy the backend.
7. Open `/resident/` on HTTPS, sign in, and turn on **Browser push alerts**. Allow the browser permission prompt. Use the PWA or browser app in the background to check delivery.

The Firebase Web configuration and VAPID public key are served by `/api/public/config`. They are public client values; the VAPID private key and Firebase Admin credentials must remain secret.

## Delivery behavior

The backend sends browser alerts through Firebase Cloud Messaging from the same proximity alert path used for mobile push. It records deliveries as `web_push`, disables registrations Firebase reports as invalid, and uses `/resident/` as the notification click target. Existing global communications and cooldown settings still apply. The existing resident `notification_preference = 'none'` setting suppresses alerts.

Push requires HTTPS, browser notification permission, Firebase configuration, and the database migration. Turning browser alerts off immediately disables the server-side subscription; the browser token is also deleted when the Firebase SDK is available.
