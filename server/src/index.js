const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const jwt = require('jsonwebtoken');
const {getApps, initializeApp, cert, applicationDefault} = require('firebase-admin/app');
const {getMessaging} = require('firebase-admin/messaging');
const {SecretsManagerClient, GetSecretValueCommand} = require('@aws-sdk/client-secrets-manager');
const serverless = require('serverless-http');
require('dotenv').config({path: path.join(__dirname, '..', '.env')});

const store = process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.DYNAMODB_TABLE_NAME
  ? require('./store')
  : require('./sqlite-store');

const app = express();
const port = Number(process.env.PORT || 4000);
const secretsClient = new SecretsManagerClient({region: process.env.AWS_REGION || 'ap-south-1'});
let adminUsername;
let adminPassword;
let jwtSecret;
let customerSuperPassword;
let firebaseReady = false;
let runtimeInitialization;

async function secretValue(secretId) {
  const result = await secretsClient.send(new GetSecretValueCommand({SecretId: secretId}));
  return result.SecretString || Buffer.from(result.SecretBinary || '').toString('utf8');
}

async function initializeRuntime() {
  if (!runtimeInitialization) runtimeInitialization = (async () => {
    if (process.env.ADMIN_SECRET_ARN) {
      const config = JSON.parse(await secretValue(process.env.ADMIN_SECRET_ARN));
      process.env.ADMIN_USERNAME = config.ADMIN_USERNAME;
      process.env.ADMIN_PASSWORD = config.ADMIN_PASSWORD;
      process.env.ADMIN_JWT_SECRET = config.ADMIN_JWT_SECRET;
      if (config.CUSTOMER_SUPER_PASSWORD) process.env.CUSTOMER_SUPER_PASSWORD = config.CUSTOMER_SUPER_PASSWORD;
    }
    adminUsername = process.env.ADMIN_USERNAME;
    adminPassword = process.env.ADMIN_PASSWORD;
    jwtSecret = process.env.ADMIN_JWT_SECRET;
    customerSuperPassword = process.env.CUSTOMER_SUPER_PASSWORD || '';
    if (!adminUsername || !adminPassword || !jwtSecret) throw new Error('Admin credentials are not configured.');
    if (process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.DYNAMODB_TABLE_NAME) store.table();

    if (!getApps().length) {
      if (process.env.FIREBASE_SECRET_ARN) {
        initializeApp({credential: cert(JSON.parse(await secretValue(process.env.FIREBASE_SECRET_ARN)))});
      } else if (process.env.FIREBASE_SERVICE_ACCOUNT_PATH) {
        const serviceAccountPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH;
        const resolvedPath = path.isAbsolute(serviceAccountPath) ? serviceAccountPath : path.resolve(__dirname, '..', serviceAccountPath);
        initializeApp({credential: cert(require(resolvedPath))});
      } else if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
        initializeApp({credential: cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON))});
      } else if (process.env.AWS_LAMBDA_FUNCTION_NAME) {
        initializeApp({credential: applicationDefault()});
      } else {
        throw new Error('Firebase Admin credentials are not configured.');
      }
    }
    firebaseReady = true;
    console.log('Firebase Admin configured successfully.');
  })();
  return runtimeInitialization;
}

app.use(helmet({contentSecurityPolicy: false}));
const configuredOrigins = (process.env.CORS_ORIGIN || '*').split(',').map(value => value.trim());
app.use(cors({origin: configuredOrigins.includes('*') ? true : configuredOrigins}));
app.use(express.json({limit: '256kb'}));
app.use(express.urlencoded({extended: false}));
app.use((req, res, next) => {
  initializeRuntime().then(() => next()).catch(error => {
    console.error('Server initialization failed:', error.message);
    res.status(503).json({error: 'Server configuration is incomplete. Check the Lambda secrets and DynamoDB table settings.'});
  });
});

const isoNow = () => new Date().toISOString();
const isValidDate = value => value instanceof Date && !Number.isNaN(value.getTime());
const asyncRoute = handler => (req,res,next) => Promise.resolve(handler(req,res,next)).catch(next);

function parseDate(value, fallback) {
  const parsed = value === undefined || value === null || value === '' ? fallback : new Date(value);
  if (!isValidDate(parsed)) throw new Error('Dates must be valid ISO or datetime-local values.');
  return parsed.toISOString();
}

function asBoolean(value, fallback = false) {
  if (value === undefined) return fallback;
  if (value === true || value === 1 || value === '1' || value === 'true' || value === 'on') return true;
  return false;
}

function normalizeAlertInput(body, existing = {}) {
  const productName = String(body.productName ?? existing.product_name ?? '').trim();
  if (!productName) throw new Error('Product name is required.');

  const rawDays = body.durationDays ?? existing.duration_days ?? 0;
  const durationDays = Number(rawDays);
  if (!Number.isInteger(durationDays) || durationDays < 0 || durationDays > 3650) {
    throw new Error('Remaining stock duration must be a whole number between 0 and 3650 days.');
  }

  const startDate = parseDate(body.startDate ?? existing.start_date, new Date());
  const expiryDate = parseDate(body.expiryDate ?? existing.expiry_date, new Date(Date.now() + 2 * 86400000));
  if (new Date(expiryDate) <= new Date(startDate)) throw new Error('Expiry date must be after the start date.');

  const imageUrl = String(body.imageUrl ?? existing.image_url ?? '').trim() || null;
  const message = String(body.message ?? existing.message ?? '').trim() || null;
  const active = asBoolean(body.active, existing.active === undefined ? true : Boolean(existing.active));

  return {productName, imageUrl, durationDays, message, startDate, expiryDate, active};
}

function rowToAlert(row) {
  const now = new Date();
  const starts = new Date(row.start_date);
  const expires = new Date(row.expiry_date);
  const isExpired = expires <= now;
  const isInWindow = !isExpired && starts <= now;
  const days = Number(row.duration_days);
  return {
    id: row.id,
    productName: row.product_name,
    imageUrl: row.image_url,
    durationDays: days,
    durationText: days === 0 ? 'Low stock now' : `Only ${days} day${days === 1 ? '' : 's'} left`,
    message: row.message,
    startDate: row.start_date,
    expiryDate: row.expiry_date,
    active: Boolean(row.active),
    status: isExpired ? 'expired' : (row.active && isInWindow ? 'active' : (row.active ? 'scheduled' : 'inactive')),
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function expireDueAlerts() {
  await store.expireAlerts(isoNow());
}

async function getAlert(id) {
  return store.getAlert(id);
}

function requireAdmin(req, res, next) {
  const value = req.get('authorization') || '';
  const token = value.startsWith('Bearer ') ? value.slice(7) : '';
  try {
    const admin = jwt.verify(token, jwtSecret);
    if (admin.role !== 'admin' || admin.sub !== adminUsername) throw new Error('Invalid admin session.');
    req.admin = admin;
    next();
  } catch {
    res.status(401).json({error: 'Admin authentication required.'});
  }
}

function requireCustomerDevice(req, res, next) {
  const value = req.get('authorization') || '';
  const token = value.startsWith('Bearer ') ? value.slice(7) : '';
  const deviceId = String(req.body?.deviceId || '').trim();
  try {
    const customer = jwt.verify(token, jwtSecret);
    if (customer.role !== 'customer-device' || customer.sub !== deviceId || !deviceId) throw new Error('Invalid device session.');
    req.customerDeviceId = deviceId;
    next();
  } catch {
    res.status(401).json({error: 'Customer access is required. Re-enter the shopkeeper password if this device session has expired.'});
  }
}

function safeEqual(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function validExpoToken(token) {
  return /^(Expo|Exponent)PushToken\[[^\]]+\]$/.test(token);
}

async function sendExpoNotifications(alert) {
  const rows = (await store.listExpoTokens()).filter(row => row.permission_granted);
  const freshRows = [];

  for (const row of rows) {
    if (!validExpoToken(row.expo_push_token)) {
      await store.deleteExpoToken(row.expo_push_token);
      continue;
    }
    if (await store.reserveExpoEvent(alert.id, alert.version, row.expo_push_token, isoNow())) freshRows.push(row.expo_push_token);
  }

  for (let offset = 0; offset < freshRows.length; offset += 100) {
    const tokens = freshRows.slice(offset, offset + 100);
    const messages = tokens.map(to => ({
      to,
      sound: 'default',
      title: `Low stock: ${alert.product_name}`,
      body: alert.duration_days > 0 ? `Only ${alert.duration_days} day${alert.duration_days === 1 ? '' : 's'} left${alert.message ? ` — ${alert.message}` : ''}` : (alert.message || 'Stock is running low.'),
      data: {type: 'LOW_STOCK_ALERT', alertId: String(alert.id)},
      channelId: 'low-stock-alerts',
    }));

    try {
      const response = await fetch('https://exp.host/--/api/v2/push/send', {
        method: 'POST',
        headers: {'content-type': 'application/json'},
        body: JSON.stringify(messages),
      });
      const payload = await response.json();
      const tickets = Array.isArray(payload.data) ? payload.data : [];
      await Promise.all(tokens.map(async (token, index) => {
        const ticket = tickets[index];
        const errorCode = ticket?.details?.error;
        if (errorCode === 'DeviceNotRegistered' || errorCode === 'InvalidCredentials') {
          await store.deleteExpoToken(token);
        }
        await store.updateExpoEvent(alert.id, alert.version, token, ticket?.status === 'ok' ? 'sent' : 'error', isoNow());
      }));
    } catch (error) {
      console.error('Expo push request failed:', error.message);
      await Promise.all(tokens.map(token => store.updateExpoEvent(alert.id, alert.version, token, 'error', isoNow())));
    }
  }
}

app.get('/api', (_req, res) => res.json({
  ok: true,
  service: 'navkar-alerts',
  message: 'Low-stock alert API is running.',
  endpoints: {
    health: 'GET /api/health',
    activeAlerts: 'GET /api/alerts',
    registerPushToken: 'POST /api/push-tokens',
    verifyCustomerAccess: 'POST /api/customers/verify-access',
    registerCustomer: 'POST /api/customers/register',
    logoutCustomer: 'POST /api/customers/logout',
    adminDashboard: '/admin/',
  },
}));

app.get('/api/health', (_req, res) => res.json({ok: true, service: 'navkar-alerts'}));

app.get('/api/alerts', asyncRoute(async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  await expireDueAlerts();
  const now = isoNow();
  const rows = (await store.listAlerts())
    .filter(alert => alert.active && alert.start_date <= now && alert.expiry_date > now)
    .sort((a, b) => a.expiry_date.localeCompare(b.expiry_date) || b.id - a.id);
  res.json({alerts: rows.map(rowToAlert), refreshedAt: now});
}));

app.post('/api/push-tokens', asyncRoute(async (req, res) => {
  const token = String(req.body?.expoPushToken || '').trim();
  const permissionGranted = req.body?.permissionGranted === true;
  if (!token || !validExpoToken(token)) return res.status(400).json({error: 'A valid Expo push token is required.'});
  if (!permissionGranted) {
    await store.deleteExpoToken(token);
    return res.json({registered: false, reason: 'permission-not-granted'});
  }
  const now = isoNow();
  await store.saveExpoToken(token, {platform: String(req.body?.platform || 'unknown'), permission_granted: 1, last_seen_at: now, created_at: now});
  res.status(201).json({registered: true});
}));

app.post('/api/customers/verify-access', (req, res) => {
  const password = String(req.body?.password || '');
  const deviceId = String(req.body?.deviceId || '').trim();
  if (!customerSuperPassword) return res.status(503).json({error: 'Shopkeeper access password is not configured on the backend.'});
  if (!deviceId || deviceId.length > 200) return res.status(400).json({error: 'A valid device ID is required.'});
  if (!password || password.length > 256 || !safeEqual(password, customerSuperPassword)) {
    return res.status(401).json({error: 'Incorrect shopkeeper password.'});
  }
  const accessToken = jwt.sign({role: 'customer-device'}, jwtSecret, {subject: deviceId, expiresIn: '3650d'});
  res.set('Cache-Control', 'no-store').json({accessToken, expiresIn: 315360000});
});

app.post('/api/customers/register', requireCustomerDevice, asyncRoute(async (req, res) => {
  const mobile = String(req.body?.mobile || '').replace(/\D/g, '');
  const fcmToken = String(req.body?.fcmToken || '').trim() || null;
  const deviceId = String(req.body?.deviceId || '').trim();
  if (!/^[6-9]\d{9}$/.test(mobile)) return res.status(400).json({error: 'Enter a valid 10-digit Indian mobile number.'});
  if (fcmToken && fcmToken.length > 4096) return res.status(400).json({error: 'Invalid FCM token.'});
  if (!deviceId || deviceId.length > 200) return res.status(400).json({error: 'A valid device ID is required.'});
  const permissionGranted = req.body?.permissionGranted === true && Boolean(fcmToken);
  const tokenStatus = permissionGranted ? 'active' : req.body?.permissionGranted === false ? 'permission_denied' : 'unavailable';
  const now = isoNow();
  const deviceInfo = JSON.stringify(req.body?.deviceInfo || {});
  const customer = await store.upsertCustomer({mobile,deviceId,fcmToken:permissionGranted?fcmToken:null,permissionGranted,deviceInfo,now,tokenStatus});
  res.status(201).json({registered:true,pushEnabled:customer.token_status === 'active',tokenStatus:customer.token_status});
}));

app.post('/api/customers/logout', requireCustomerDevice, asyncRoute(async (req, res) => {
  const now = isoNow();
  const customer = await store.logoutCustomer(req.customerDeviceId, now);
  res.set('Cache-Control', 'no-store').json({loggedOut: true, tokenDisabled: Boolean(customer)});
}));

app.post('/api/admin/login', (req, res) => {
  const username = String(req.body?.username || '');
  const password = String(req.body?.password || '');
  if (!safeEqual(username, adminUsername) || !safeEqual(password, adminPassword)) {
    return res.status(401).json({error: 'Invalid admin credentials.'});
  }
  const token = jwt.sign({sub: adminUsername, role: 'admin'}, jwtSecret, {expiresIn: '12h'});
  res.json({token, expiresIn: 43200});
});

app.get('/api/admin/customers', requireAdmin, asyncRoute(async (req, res) => {
  let search = String(req.query.search || '').replace(/\D/g, '');
  if (search.length === 12 && search.startsWith('91')) search = search.slice(2);
  search = search.slice(0,10);
  const customers = (await store.listCustomers(search)).sort((a,b)=>b.registered_at.localeCompare(a.registered_at));
  res.set('Cache-Control','no-store').json({customers: customers.map(row=>({
    id:row.device_id,mobile:row.mobile,device_id:row.device_id,token_status:row.token_status,
    permission_granted:row.permission_granted,has_fcm_token:Boolean(row.fcm_token),
    registered_at:row.registered_at,updated_at:row.updated_at,
    deviceInfo:JSON.parse(row.device_info||'{}'),
  }))});
}));

app.get('/api/admin/notifications', requireAdmin, asyncRoute(async (_req,res)=>{
  const rows=await store.listCustomerNotifications();
  res.set('Cache-Control','no-store').json({notifications:rows.map(row=>({
    id:row.id,title:row.title,body:row.body,deepLink:row.deep_link,targetMobile:row.target_mobile,
    status:row.status,error:row.error?.includes('; dedupe:')?row.error.split('; dedupe:')[0]:row.error,
    sentAt:row.sent_at,
  }))});
}));

app.post('/api/admin/notifications', requireAdmin, asyncRoute(async (req,res)=>{
  const title=String(req.body?.title||'').trim(); const body=String(req.body?.body||'').trim();
  let targetMobile=req.body?.targetMobile ? String(req.body.targetMobile).replace(/\D/g,'') : null;
  if(targetMobile?.length===12 && targetMobile.startsWith('91')) targetMobile=targetMobile.slice(2);
  const deepLink=String(req.body?.deepLink||'').trim()||null;
  if(!title||title.length>120||!body||body.length>1000) return res.status(400).json({error:'Title (1–120) and message (1–1000) are required.'});
  if(targetMobile&&!/^[6-9]\d{9}$/.test(targetMobile)) return res.status(400).json({error:'Target mobile must be a valid 10-digit Indian number.'});
  if(deepLink&&!/^https:\/\/(api1\.vyaparapp\.in\/store\/|[\w.-]+\/)/i.test(deepLink)) return res.status(400).json({error:'Deep link must be a valid HTTPS URL.'});
  if(!firebaseReady) return res.status(503).json({error:'Firebase Admin is not configured on this backend.'});
  const registered=await store.listCustomers(targetMobile || '');
  const targets=await store.notificationTargets(targetMobile);
  const registeredCount=registered.length;
  if(!targets.length) return res.status(409).json({error:targetMobile
    ? registeredCount
      ? 'This number is registered, but has no active FCM token. Open the app, allow notifications, and try again.'
      : 'This number is not registered yet. Open the app on that phone and submit the number first.'
    : registeredCount
      ? 'No registered customers currently have an active FCM token. Open the app and allow notifications first.'
      : 'No customers are registered yet. Open the app and submit a mobile number first.',registered:registeredCount,eligible:0});
  const multicast=[];
  for(const device of targets){
    const dedupe=crypto.createHash('sha256').update(`${title}\n${body}\n${deepLink||''}\n${device.device_id}\n${Math.floor(Date.now()/60000)}`).digest('hex');
    if(await store.reserveCustomerNotification(dedupe,Math.floor(Date.now()/1000)+120)) multicast.push({...device,dedupe});
  }
  if(!multicast.length) return res.status(409).json({error:'An identical notification was already sent to this audience within the last minute.'});
  let ok=0,failed=0;
  for(const target of multicast){
    const notificationBase={id:crypto.randomUUID(),title,body,deep_link:deepLink,target_mobile:targetMobile,device_id:target.device_id,fcm_token:target.fcm_token,sent_at:isoNow()};
    try {
      await getMessaging().send({token:target.fcm_token,notification:{title,body},data:deepLink?{deepLink}:{},android:{priority:'high'}});
      await store.addCustomerNotification({...notificationBase,status:'sent',error:null}); ok++;
    } catch(error){
      const stale=['messaging/registration-token-not-registered','messaging/invalid-registration-token'].includes(error.code);
      if(stale) await store.markCustomerTokenInvalid(target.device_id,isoNow());
      await store.addCustomerNotification({...notificationBase,status:'failed',error:`${stale?'stale-token:':''}${error.message}`}); failed++;
    }
  }
  res.status(201).json({targeted:multicast.length,sent:ok,failed});
}));

app.get('/api/admin/alerts', requireAdmin, asyncRoute(async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  await expireDueAlerts();
  const rows = (await store.listAlerts()).sort((a,b)=>b.created_at.localeCompare(a.created_at));
  res.json({alerts: rows.map(rowToAlert)});
}));

app.post('/api/admin/alerts', requireAdmin, asyncRoute(async (req, res) => {
  try {
    const input = normalizeAlertInput(req.body);
    const now = isoNow();
    const created = {id:Date.now(),product_name:input.productName,image_url:input.imageUrl,duration_days:input.durationDays,message:input.message,start_date:input.startDate,expiry_date:input.expiryDate,active:input.active,version:1,created_at:now,updated_at:now};
    await store.saveAlert(created);
    if (input.active) sendExpoNotifications(created).catch(error => console.error('Notification error:', error.message));
    res.status(201).json({alert: rowToAlert(created)});
  } catch (error) {
    res.status(400).json({error: error.message});
  }
}));

app.put('/api/admin/alerts/:id', requireAdmin, asyncRoute(async (req, res) => {
  const existing = await getAlert(req.params.id);
  if (!existing) return res.status(404).json({error: 'Alert not found.'});
  try {
    const input = normalizeAlertInput(req.body, existing);
    const changed = ['productName', 'imageUrl', 'durationDays', 'message', 'startDate', 'expiryDate', 'active'].some(key => {
      const oldValue = key === 'productName' ? existing.product_name : key === 'imageUrl' ? existing.image_url : key === 'durationDays' ? existing.duration_days : key === 'message' ? existing.message : key === 'startDate' ? existing.start_date : key === 'expiryDate' ? existing.expiry_date : Boolean(existing.active);
      const newValue = input[key];
      return String(oldValue ?? '') !== String(newValue ?? '');
    });
    const version = changed ? existing.version + 1 : existing.version;
    const now = isoNow();
    const updated = {...existing,product_name:input.productName,image_url:input.imageUrl,duration_days:input.durationDays,message:input.message,start_date:input.startDate,expiry_date:input.expiryDate,active:input.active,version,updated_at:now};
    await store.saveAlert(updated);
    if (input.active && changed) sendExpoNotifications(updated).catch(error => console.error('Notification error:', error.message));
    res.json({alert: rowToAlert(updated)});
  } catch (error) {
    res.status(400).json({error: error.message});
  }
}));

app.delete('/api/admin/alerts/:id', requireAdmin, asyncRoute(async (req, res) => {
  const result = await store.deleteAlert(req.params.id);
  if (!result) return res.status(404).json({error: 'Alert not found.'});
  res.status(204).end();
}));

app.use('/api', (_req, res) => res.status(404).json({error: 'API endpoint not found.'}));

app.use('/admin', express.static(path.join(__dirname, '..', 'public', 'admin'), {
  setHeaders: response => response.set('Cache-Control', 'no-store'),
}));
app.get('/', (_req, res) => res.redirect('/admin/'));
app.use((error, _req, res, _next) => {
  console.error('API request failed:', error.message);
  if (!res.headersSent) res.status(500).json({error: 'Internal server error.'});
});

const lambdaApp = serverless(app);
module.exports.handler = async (event, context) => {
  await initializeRuntime();
  return lambdaApp(event, context);
};

if (require.main === module) {
  initializeRuntime().then(() => {
    app.listen(port, () => {
      console.log(`Navkar alert server listening on http://localhost:${port}`);
      console.log(`Admin dashboard: http://localhost:${port}/admin/`);
    });
  }).catch(error => {
    console.error('Server startup failed:', error.message);
    process.exitCode = 1;
  });
}
