# Navkar Agencies Low-Stock Alerts

The existing Vyapar WebView and Android deep link are unchanged. The new alert layer is optional: when the backend is unavailable, the store still opens normally and no banner is shown.

## 1. Start the backend and admin dashboard

Use Node 22.5 or newer because the backend uses Node's built-in SQLite driver.

```powershell
cd "C:\Link App ReactNative\server"
Copy-Item .env.example .env
notepad .env
npm.cmd install --ignore-scripts
npm.cmd start
```

Set a real username, password, and long random `ADMIN_JWT_SECRET` in `.env` before sharing the dashboard. Open:

```text
http://localhost:4000/admin/
```

The dashboard supports create, edit, activate, deactivate, delete, expiry, manual remaining-days updates, optional image URL, custom message, and customer banner preview.

## 2. Point the app at the backend

The root `app.json` currently uses this computer's LAN address for testing on a physical phone:

```json
"alertApiBaseUrl": "http://192.168.1.4:4000/api"
```

For a physical phone on the same Wi-Fi, change it to the computer's LAN address, for example:

```json
"alertApiBaseUrl": "http://192.168.1.20:4000/api"
```

For an Android emulator, use `http://10.0.2.2:4000/api` instead. The local test build permits HTTP; production should always use HTTPS.

Allow Node through the Windows firewall. For production, deploy `server/` behind HTTPS and set the value to `https://your-domain.example/api` before building.

## 3. Expo Push Notifications

The app requests Android notification permission, creates the `low-stock-alerts` channel, obtains an Expo Push Token, and posts it to `POST /api/push-tokens`. The backend sends Expo notifications only to tokens that registered after permission was granted and removes tokens reported by Expo as unregistered.

To enable real Expo tokens, associate the app with an Expo project and configure Android FCM credentials:

```powershell
npx eas-cli@latest login
npx eas-cli@latest init
npx eas-cli@latest credentials -p android
```

Use the resulting Expo project ID in `app.json`:

```json
"eas": { "projectId": "YOUR_EXPO_PROJECT_ID" }
```

Then rebuild the APK. A project ID and Android push credentials are required for Expo's service to deliver notifications; the alert banner itself does not depend on push credentials.

## 4. Build the APK

From the project root:

```powershell
cd "C:\Link App ReactNative"
$env:JAVA_HOME="C:\Users\Aditya\.gradle\jdks\eclipse_adoptium-17-amd64-windows.2"
$env:GRADLE_USER_HOME="C:\Users\Aditya\.gradle"
$env:ANDROID_HOME="C:\Users\Aditya\AppData\Local\Android\Sdk"
$env:ANDROID_SDK_ROOT=$env:ANDROID_HOME
$env:NODE_ENV="production"
npm.cmd install
.\android\gradlew.bat :app:assembleRelease --no-daemon
```

APK output:

The Android project pins NDK `26.1.10909125` so the Expo and React Native native C++ libraries use a compatible runtime.

```text
android\app\build\outputs\apk\release\app-release.apk
```

Install over an existing test build:

```powershell
adb install -r .\android\app\build\outputs\apk\release\app-release.apk
```
