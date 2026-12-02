# AWS serverless deployment

The AWS deployment uses Lambda + API Gateway HTTP API + a single DynamoDB table in `ap-south-1`. The admin page is served by the same HTTPS API. The Lambda reads the admin configuration and Firebase service-account JSON from Secrets Manager; the DynamoDB table uses on-demand billing.

## 1. Set up secure AWS access

Use an AWS CLI identity with permissions to deploy the SAM stack. IAM Identity Center temporary credentials are recommended; IAM Identity Center is not required if you already have an authorized CLI profile. Avoid root-user access keys and routine root use: [AWS root-user best practices](https://docs.aws.amazon.com/IAM/latest/UserGuide/root-user-best-practices.html).

Install AWS CLI v2 and AWS SAM CLI on the deployment computer. If using IAM Identity Center, configure a profile with the values shown in the AWS access portal:

```powershell
aws configure sso --profile navkar-admin
aws sso login --profile navkar-admin
$env:AWS_PROFILE="navkar-admin"
$env:AWS_REGION="ap-south-1"
aws sts get-caller-identity
```

The selected IAM Identity Center permission set must allow SAM/CloudFormation to create the Lambda, HTTP API, DynamoDB table, IAM execution role, and the deployment artifact bucket. It also needs `iam:PassRole` for the Lambda execution role.

## 2. Create two Secrets Manager secrets

In **AWS Secrets Manager**, select region **Asia Pacific (Mumbai) `ap-south-1`**.

Create `navkar/admin-config` with a JSON secret value. Choose a strong admin password, a separate random JWT signing key, and set `CUSTOMER_SUPER_PASSWORD` to the shopkeeper-shared password. The customer passcode is backend-only; never put it in the app or source control. If the secret already exists, add this field and save a new secret version before deployment:

```json
{
  "ADMIN_USERNAME": "your-admin-name",
  "ADMIN_PASSWORD": "your-long-unique-admin-password",
  "ADMIN_JWT_SECRET": "a-separate-random-secret-at-least-64-characters",
  "CUSTOMER_SUPER_PASSWORD": "the-shopkeeper-selected-shared-password"
}
```

Create `navkar/firebase-admin` as another secret and upload the existing Firebase Admin service-account JSON file as its secret value. It must belong to Firebase project `navkar-agencies-5f8f3`. Keep this separate from `google-services.json`, which is the Android client configuration.

Copy both Secrets Manager **ARNs** for the next step. Do not paste the secret contents into the SAM template or app.

## 3. Build and deploy the stack

From the `server` directory:

```powershell
cd "C:\Link App ReactNative\server"
npm.cmd install
sam build --template-file template.yaml
sam deploy --guided --template-file template.yaml --region ap-south-1
```

For the guided prompts, use:

- Stack name: `navkar-agencies-api`
- Region: `ap-south-1`
- `AdminSecretArn`: ARN for `navkar/admin-config`
- `FirebaseSecretArn`: ARN for `navkar/firebase-admin`
- `CorsOrigin`: `*` for the first deployment; narrow this after adding a custom admin domain
- Allow SAM to create its deployment bucket and IAM role: yes

The stack outputs `ApiBaseUrl`, `AdminDashboardUrl`, and `DynamoDBTableName`. Its Lambda role can read only the two supplied secrets and read/write the table it creates. The mobile app needs a new APK build after you point `EXPO_PUBLIC_ALERT_API_URL` at this API.

## 4. Copy existing SQLite data once

The migration script copies alerts, customers, Expo tokens, and notification history to DynamoDB. It leaves the SQLite source intact. After deployment, from the `server` directory, use the same SSO profile:

```powershell
$env:AWS_PROFILE="navkar-admin"
$env:AWS_REGION="ap-south-1"
$env:DYNAMODB_TABLE_NAME="navkar-agencies-data"
npm.cmd run migrate:dynamodb
```

The table name is `navkar-agencies-data` in the supplied template. Run migration again only if you intentionally need to copy newly added local records; existing item keys are upserted.

## 5. Point the app and test

Use the stack's API output and append `/api`. For example:

```powershell
$env:EXPO_PUBLIC_ALERT_API_URL="https://YOUR_API_ID.execute-api.ap-south-1.amazonaws.com/prod/api"
```

Build a new APK so the app uses the deployed HTTPS URL:

```powershell
cd "C:\Link App ReactNative"
$env:EXPO_PUBLIC_ALERT_API_URL="https://YOUR_API_ID.execute-api.ap-south-1.amazonaws.com/prod/api"
$env:NODE_ENV="production"
$env:JAVA_HOME="C:\Users\Aditya\.gradle\jdks\eclipse_adoptium-17-amd64-windows.2"
$env:GRADLE_USER_HOME="C:\Users\Aditya\.gradle"
$env:ANDROID_HOME="C:\Users\Aditya\AppData\Local\Android\Sdk"
$env:ANDROID_SDK_ROOT=$env:ANDROID_HOME
.\android\gradlew.bat :app:assembleRelease --no-daemon
```

The app reads `EXPO_PUBLIC_ALERT_API_URL` from the dynamic Expo config at build time. No local Wi-Fi address is used in that APK.

Check `https://YOUR_API_ID.execute-api.ap-south-1.amazonaws.com/prod/api/health`, open the `AdminDashboardUrl`, install the rebuilt APK, register a phone number, and send a push to that number. FCM delivery still requires notification permission and an active token.
