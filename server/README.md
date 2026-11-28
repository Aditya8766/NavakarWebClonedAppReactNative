# Navkar Agencies Low Stock Alerts

This service provides manual low-stock alert management without assuming access to Vyapar's internal inventory. It uses Node's built-in SQLite driver, so use Node 22.5 or newer.

## Run locally

```powershell
cd server
Copy-Item .env.example .env
npm install
npm start
```

Open `http://localhost:4000/admin/` and sign in with the credentials from `server/.env`.

The public mobile endpoints are:

- `GET /api` — API information and endpoint summary.

- `GET /api/alerts` — active, scheduled-window alerts only; expired alerts are hidden automatically.
- `POST /api/push-tokens` — registers an Expo push token only after notification permission is granted.
- `GET /api/health` — health check.

Admin endpoints require `Authorization: Bearer <token>` from `POST /api/admin/login`. SQLite is stored in `server/data/navkar-alerts.sqlite` by default. Expo notification events are unique per alert version and device token, and invalid device tokens are removed when Expo reports them as unregistered.

## Connect the Android app

Set `expo.extra.alertApiBaseUrl` in the root `app.json` to the deployed API URL plus `/api`. For an Android emulator using the local server, use `http://10.0.2.2:4000/api`. For a physical phone on the same Wi-Fi, use the computer's LAN IP, for example `http://192.168.1.20:4000/api`; production should use HTTPS.

Expo push registration also requires an Expo project ID in `app.json` and Android push credentials configured for that Expo project. If permission is denied or the project ID is not configured, the store remains fully usable and the backend simply receives no token.
