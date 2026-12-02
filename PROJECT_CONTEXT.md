# Navkar Agencies Project Context

This document records the product, architecture, setup, and deployment conventions for future maintainers and coding agents. Read it before changing app navigation, registration, notifications, backend storage, or Android links.

## Product

- App display name: **Navkar Agencies – Furniture & Electronics**.
- Main store: `https://api1.vyaparapp.in/store/NavkarAgenciesFurnitureElectronics`.
- Android application ID: `com.navkaragenciesapp`.
- Expo slug: `navkar-agencies-app`.
- Expo project ID: `1b0490f6-d6f4-40ea-a15b-9b96583439e7`.
- The Vyapar store is rendered inside the existing React Native WebView. The app does not own or synchronize Vyapar inventory.
- Keep login/registration screens native and keep the store page itself unchanged.

## Customer flow

1. On a device without a saved customer access session, show the native **Shopkeeper access** password screen.
2. The app sends the entered password and local device ID to `POST /api/customers/verify-access`. The password is checked only by the backend against `CUSTOMER_SUPER_PASSWORD` from local environment configuration or the `navkar/admin-config` Secrets Manager value. Never put the password in React Native code, app config, or committed docs.
3. The backend returns a device-bound customer JWT with a 10-year lifetime. The app stores it using Expo SecureStore (Android Keystore-backed) so the shared password is needed once per installation/device session.
4. Show the Indian mobile registration screen. Mobile numbers are validated as 10 digits beginning with 6–9. FCM permission is optional; a customer can still use the store without granting notification permission.
5. After backend registration, open the existing Vyapar store. The app remembers the mobile number and opens the store on later launches.
6. **Change** opens the number screen while keeping the current access session. **Log out** invalidates that device’s backend FCM association, clears the saved mobile number, and returns to mobile entry. It preserves the one-time shopkeeper access session, so logout does not ask for the shared password again.

The shared passphrase is a shop access gate, not phone ownership verification. The current flow does not send OTPs or prove that a user owns the entered mobile number.

## React Native application

- Entry point: `App.tsx`.
- Native password and mobile screens: `src/components/ShopkeeperPasswordScreen.tsx`, `src/components/MobileRegistrationScreen.tsx`.
- Customer API client: `src/api/customerApi.ts`.
- Store URL, app ID, Expo project ID, native plugins, and local API URL: `app.json` and `app.config.js`.
- `EXPO_PUBLIC_ALERT_API_URL` overrides the app API URL at build time. Production APKs must use the deployed HTTPS endpoint; rebuild after changing it.
- Android push setup uses React Native Firebase Messaging and `google-services.json`. The Android Firebase package must remain `com.navkaragenciesapp` and Firebase project `navkar-agencies-5f8f3`.
- `scripts/copy-google-services.js` validates the Firebase project and Android package before installing the EAS secret file into `android/app`.
- Android App Links are declared in `android/app/src/main/AndroidManifest.xml` with `android:autoVerify="true"` for the Vyapar store URL. The hosting domain must serve a correct `/.well-known/assetlinks.json` containing the release signing SHA-256 fingerprint for verified links to work.
- App handles launch and runtime store links, notification taps, WebView back navigation, retry/error UI, low-stock banners, and FCM token refresh.

## Backend and admin

- Runtime: Node.js 22; Express 4; `serverless-http` adapts Express to AWS Lambda.
- Admin page: `server/public/admin/`; local URL `http://localhost:4000/admin/`; AWS URL is the SAM `AdminDashboardUrl` output.
- Local development defaults to SQLite at `server/data/navkar-alerts.sqlite`.
- Lambda uses DynamoDB whenever `AWS_LAMBDA_FUNCTION_NAME` or `DYNAMODB_TABLE_NAME` is set.
- Firebase Admin credentials are read from `FIREBASE_SERVICE_ACCOUNT_PATH` locally and `FIREBASE_SECRET_ARN` in Lambda. Never put service-account credentials in Expo or Android client config.
- Admin APIs use a signed JWT and credentials from local `.env` or the `navkar/admin-config` secret.
- Customer routes:
  - `POST /api/customers/verify-access` — validates the shared shop password and returns a device-bound JWT.
  - `POST /api/customers/register` — requires that device JWT; saves the mobile, device information, and optional FCM token.
  - `POST /api/customers/logout` — requires the device JWT; clears its FCM token and disables push delivery for that device.
- Other routes include `GET /api/health`, `GET /api/alerts`, `POST /api/push-tokens`, `/api/admin/*`, and `/admin/`.
- Admin functions include manual low-stock alerts, expiry, customer search, FCM push sending, and notification history.

## AWS data model

`server/template.yaml` defines an on-demand DynamoDB single table named `navkar-agencies-data` in `ap-south-1` (Mumbai), an API Gateway HTTP API, and a Node.js Lambda. The Lambda role can access the table and the two configured Secrets Manager secrets.

- Table primary key: string `pk` + string `sk`.
- `GSI1`: customer lookup by mobile (`gsi1pk`, `gsi1sk`).
- `GSI2`: customer lookup by FCM token (`gsi2pk`, `gsi2sk`).
- TTL attribute: `ttl`, used for deduplication records.
- Alert/customer/history records share the table using typed partition-key prefixes.
- `server/scripts/migrate-sqlite-to-dynamodb.js` copies supported existing local records without deleting the SQLite source.

### Secrets Manager values

Create these in `ap-south-1` before deploying:

- `navkar/admin-config`: JSON fields `ADMIN_USERNAME`, `ADMIN_PASSWORD`, `ADMIN_JWT_SECRET`, and `CUSTOMER_SUPER_PASSWORD`.
- `navkar/firebase-admin`: the full Firebase Admin service-account JSON for project `navkar-agencies-5f8f3`.

The value of `CUSTOMER_SUPER_PASSWORD` is selected by the shopkeeper and is supplied directly in Secrets Manager or local `server/.env`. Do not commit it. `google-services.json` is not the Firebase Admin credential.

## Local development

1. Install Node.js 22.5 or newer.
2. In `server/`, copy `.env.example` to `.env`, set admin credentials, `ADMIN_JWT_SECRET`, `CUSTOMER_SUPER_PASSWORD`, and local Firebase Admin credentials, then run `npm.cmd install` and `npm.cmd start`.
3. Set the app API to the computer’s LAN IPv4 URL in `app.json` for a physical phone, or use `http://10.0.2.2:4000/api` for an Android emulator.
4. Start Metro with `npm.cmd start`; run Android with `npm.cmd run android`.

Local `.env`, Firebase service-account JSON, Google Services config, and SQLite files are gitignored.

## AWS deployment

See `server/AWS_DEPLOYMENT.md` for the complete workflow. In brief: configure an AWS CLI identity with deployment permissions, store both secrets in Secrets Manager, build and deploy the SAM template in `ap-south-1`, migrate any local records if needed, then use the stack’s API output with `/api` as `EXPO_PUBLIC_ALERT_API_URL` before building the APK.

The AWS CLI profile must be available in the same shell running SAM/Node commands. IAM Identity Center is the recommended source of temporary CLI credentials; do not create root-user access keys.

## APK builds

Local release APK:

```powershell
cd "C:\Link App ReactNative"
$env:EXPO_PUBLIC_ALERT_API_URL="https://YOUR_API_ID.execute-api.ap-south-1.amazonaws.com/prod/api"
$env:NODE_ENV="production"
.\android\gradlew.bat :app:assembleRelease --no-daemon
```

Output: `android/app/build/outputs/apk/release/app-release.apk`.

EAS internal APK: configure `GOOGLE_SERVICES_JSON` as an EAS Secret File and run `npx eas-cli@latest build --platform android --profile preview` after signing in to the Expo account with access to the configured project.

## Change boundaries

- Preserve `STORE_URL`, Android package ID, Expo project ID, and existing WebView/deep-link behavior unless the owner explicitly changes them.
- Never expose AWS credentials, admin credentials, Firebase service-account JSON, shared shop password, or customer JWTs.
- Keep manual stock alerts independent of Vyapar inventory; no official inventory integration is configured.
- A custom passcode is not OTP verification. Do not describe mobile registration as verified identity.
- Confirm actual AWS stack state and outputs in the customer account before documenting the API as deployed.
