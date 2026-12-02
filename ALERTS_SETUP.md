# Navkar Agencies App Setup

The existing Vyapar WebView and Android deep link are unchanged. The new alert layer is optional: when the backend is unavailable, the store still opens normally and no banner is shown.

## 1. Start the backend and admin dashboard

Use Node 22.5 or newer because the backend uses Node's built-in SQLite driver.

```powershell
cd "C:\Link App ReactNative\server"
if (!(Test-Path .env)) { Copy-Item .env.example .env }
notepad .env
npm.cmd install --ignore-scripts
npm.cmd start
```

Set a real username, admin password, long random `ADMIN_JWT_SECRET`, and the shopkeeper-selected `CUSTOMER_SUPER_PASSWORD` in `.env`. The shared customer access password is validated by the backend and must not be added to the app source. Open:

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

## 3. Firebase FCM registration and notification delivery

The Firebase Android app must use package ID `com.navkaragenciesapp` and project ID `navkar-agencies-5f8f3`. The supplied `google-services.json` is installed locally at the project root and `android/app/google-services.json`; both paths are ignored by Git. The EAS build hook checks these IDs before copying the file into the Android app.

The backend service account is separate from `google-services.json`. Keep the private JSON at `backend/secrets/navkar-agencies-5f8f3-firebase-adminsdk-fbsvc-9f02c3221d.json`; `server/.env` points to it with `FIREBASE_SERVICE_ACCOUNT_PATH`. The `.gitignore` excludes this directory and `.env`. On deployment, store the service account in the host's secret manager and set `FIREBASE_SERVICE_ACCOUNT_PATH` or `FIREBASE_SERVICE_ACCOUNT_JSON` there. Never put the service account in Expo or the app.

The first launch asks for the shopkeeper access password, then an Indian mobile number. The backend validates the password and issues a device-bound session. The app stores that session in SecureStore and remembers the number locally. It sends the mobile number, FCM token, device ID and device details to `POST /api/customers/register`. Logging out clears the server-side FCM association and local mobile number; the device-bound access session remains, so the next sign-in asks only for a mobile number. Admin customer search and notification controls are at `http://localhost:4000/admin/`.

The app is a bare Expo/React Native project using React Native Firebase 21.14.0, which matches this project's React Native 0.76.9 base. `expo-secure-store` keeps the device session encrypted with Android Keystore. For cloud builds, add `GOOGLE_SERVICES_JSON` to the EAS project's **preview** environment as a **Secret file** and upload the supplied `google-services.json`. `app.config.js` reads its path and the EAS post-install hook copies it to the Android module. The EAS project ID is already configured. Then run:

```powershell
npx eas-cli@latest login
npx eas-cli@latest build --platform android --profile preview
```

The preview profile produces an installable APK. The signed-in Expo account must have access to project `1b0490f6-d6f4-40ea-a15b-9b96583439e7`; otherwise sign in as the project owner or have them grant access. For local Android builds, keep the supplied file at `android/app/google-services.json` and build with Gradle as below.

The notification dashboard can target all registered numbers or one 10-digit number, keeps send history/status, rejects invalid mobile numbers, and marks/removes stale FCM registrations when Firebase reports them invalid. Notifications with a store URL include that URL as tap data.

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

## 5. Test the end-to-end notification flow

1. Start the backend and dashboard, then install the APK on an Android phone. The phone and computer must be on the same Wi-Fi for the current `http://192.168.1.4:4000/api` test URL. Allow notifications when prompted and submit a 10-digit number.
2. In the admin dashboard, search for that number and confirm its device token is active. Send a test notification to that number, first with no link, then with the store URL as the optional link.
3. Confirm the notification appears while the app is backgrounded, tap it, and confirm the app opens the store. Open the app again and confirm its registration is remembered. Use the app's change-number option to test a second number.
4. If the phone cannot reach the backend, replace `192.168.1.4` in `app.json` with the computer's current LAN IPv4 address, rebuild and reinstall. For an Android emulator use `10.0.2.2`. Allow Node.js through Windows Firewall. The backend must have valid Firebase Admin credentials and internet access for delivery.
