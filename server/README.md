# Navkar Agencies API

The API keeps the same Express routes and admin dashboard in both local development and AWS Lambda. Local development uses SQLite by default; the Lambda deployment selects DynamoDB using `DYNAMODB_TABLE_NAME`. AWS infrastructure is described in `template.yaml`; deployment steps are in `AWS_DEPLOYMENT.md`.

## Local development

```powershell
cd "C:\Link App ReactNative\server"
npm.cmd install
npm.cmd start
```

The local admin page is `http://localhost:4000/admin/`. Local-only data is stored in `server/data/navkar-alerts.sqlite`. The API still requires the local Firebase service-account file and settings in `server/.env` for actual FCM sends.

## AWS deployment

Deploy with AWS SAM in `ap-south-1`. The stack creates one on-demand DynamoDB table with customer and FCM-token indexes, an HTTP API, a Node.js 22 Lambda, and its least-privilege execution policy. Secrets are loaded from AWS Secrets Manager at runtime. Follow `AWS_DEPLOYMENT.md`; do not put AWS keys or the Firebase service-account JSON in the app or source control.

The AWS API keeps these routes:

- `GET /api/health`
- `GET /api/alerts`
- `POST /api/customers/verify-access` — validates the shopkeeper password and issues a device-bound customer JWT.
- `POST /api/customers/register` — requires the device JWT; records mobile and optional FCM registration.
- `POST /api/customers/logout` — requires the device JWT; disables that device's FCM token.
- `/api/admin/*` for authenticated admin operations
- `/admin/` for the web dashboard

Set `CUSTOMER_SUPER_PASSWORD` in local `server/.env` or the `navkar/admin-config` Secrets Manager JSON. The passcode must stay in backend configuration, never the app bundle. If you created the AWS secret before this customer gate was added, update that secret to include `CUSTOMER_SUPER_PASSWORD` before deploying the new Lambda code.
