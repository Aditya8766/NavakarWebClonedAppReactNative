# Navkar Agencies

Android-first Expo/React Native app for the Navkar Agencies store, backed by a Node.js API and a lightweight web admin dashboard.

## Start here

- [Project context for developers and coding agents](PROJECT_CONTEXT.md)
- [Customer app, Firebase, local setup, and APK instructions](ALERTS_SETUP.md)
- [Backend/API overview](server/README.md)
- [AWS Lambda, API Gateway, DynamoDB deployment](server/AWS_DEPLOYMENT.md)

## Architecture

- `App.tsx` hosts the Vyapar store in a React Native WebView and coordinates customer access, mobile registration, FCM, alerts, deep links, and logout.
- `src/components/` contains the shopkeeper password and mobile registration screens. `src/api/customerApi.ts` contains customer API calls.
- `server/` is an Express API and static admin dashboard. Local development uses SQLite; Lambda uses DynamoDB.
- `server/template.yaml` defines the AWS SAM stack. Runtime credentials belong in AWS Secrets Manager or the ignored local `server/.env`.

## Important security rule

Never commit `.env`, Firebase service-account JSON, `google-services.json`, AWS credentials, or customer/session tokens. The shared shopkeeper password is backend configuration; it must never be embedded in the app or source files.
