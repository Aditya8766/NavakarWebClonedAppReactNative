const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const jwt = require('jsonwebtoken');
require('dotenv').config({path: path.join(__dirname, '..', '.env')});

const db = require('./db');

const app = express();
const port = Number(process.env.PORT || 4000);
const adminUsername = process.env.ADMIN_USERNAME || 'admin';
const adminPassword = process.env.ADMIN_PASSWORD || 'change-me-now';
const jwtSecret = process.env.ADMIN_JWT_SECRET || 'change-this-development-secret';

app.use(helmet({contentSecurityPolicy: false}));
const configuredOrigins = (process.env.CORS_ORIGIN || '*').split(',').map(value => value.trim());
app.use(cors({origin: configuredOrigins.includes('*') ? true : configuredOrigins}));
app.use(express.json({limit: '256kb'}));
app.use(express.urlencoded({extended: false}));

const isoNow = () => new Date().toISOString();
const isValidDate = value => value instanceof Date && !Number.isNaN(value.getTime());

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

function expireDueAlerts() {
  const now = isoNow();
  db.prepare('UPDATE alerts SET active = 0, updated_at = ? WHERE active = 1 AND expiry_date <= ?').run(now, now);
}

function getAlert(id) {
  return db.prepare('SELECT * FROM alerts WHERE id = ?').get(id);
}

function requireAdmin(req, res, next) {
  const value = req.get('authorization') || '';
  const token = value.startsWith('Bearer ') ? value.slice(7) : '';
  try {
    req.admin = jwt.verify(token, jwtSecret);
    next();
  } catch {
    res.status(401).json({error: 'Admin authentication required.'});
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
  const rows = db.prepare('SELECT expo_push_token FROM device_tokens WHERE permission_granted = 1').all();
  const freshRows = [];
  const insertEvent = db.prepare(`
    INSERT OR IGNORE INTO notification_events
      (alert_id, alert_version, expo_push_token, status, created_at)
    VALUES (?, ?, ?, 'queued', ?)
  `);

  for (const row of rows) {
    if (!validExpoToken(row.expo_push_token)) {
      db.prepare('DELETE FROM device_tokens WHERE expo_push_token = ?').run(row.expo_push_token);
      continue;
    }
    const result = insertEvent.run(alert.id, alert.version, row.expo_push_token, isoNow());
    if (result.changes) freshRows.push(row.expo_push_token);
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
      tokens.forEach((token, index) => {
        const ticket = tickets[index];
        const errorCode = ticket?.details?.error;
        if (errorCode === 'DeviceNotRegistered' || errorCode === 'InvalidCredentials') {
          db.prepare('DELETE FROM device_tokens WHERE expo_push_token = ?').run(token);
        }
        db.prepare('UPDATE notification_events SET status = ?, sent_at = ? WHERE alert_id = ? AND alert_version = ? AND expo_push_token = ?')
          .run(ticket?.status === 'ok' ? 'sent' : 'error', isoNow(), alert.id, alert.version, token);
      });
    } catch (error) {
      console.error('Expo push request failed:', error.message);
      db.prepare(`UPDATE notification_events SET status = 'error', sent_at = ? WHERE alert_id = ? AND alert_version = ? AND expo_push_token IN (${tokens.map(() => '?').join(',')})`)
        .run(isoNow(), alert.id, alert.version, ...tokens);
    }
  }
}

setInterval(expireDueAlerts, 60_000).unref();

app.get('/api', (_req, res) => res.json({
  ok: true,
  service: 'navkar-alerts',
  message: 'Low-stock alert API is running.',
  endpoints: {
    health: 'GET /api/health',
    activeAlerts: 'GET /api/alerts',
    registerPushToken: 'POST /api/push-tokens',
    adminDashboard: '/admin/',
  },
}));

app.get('/api/health', (_req, res) => res.json({ok: true, service: 'navkar-alerts'}));

app.get('/api/alerts', (_req, res) => {
  res.set('Cache-Control', 'no-store');
  expireDueAlerts();
  const now = isoNow();
  const rows = db.prepare(`
    SELECT * FROM alerts
    WHERE active = 1 AND start_date <= ? AND expiry_date > ?
    ORDER BY expiry_date ASC, id DESC
  `).all(now, now);
  res.json({alerts: rows.map(rowToAlert), refreshedAt: now});
});

app.post('/api/push-tokens', (req, res) => {
  const token = String(req.body?.expoPushToken || '').trim();
  const permissionGranted = req.body?.permissionGranted === true;
  if (!token || !validExpoToken(token)) return res.status(400).json({error: 'A valid Expo push token is required.'});
  if (!permissionGranted) {
    db.prepare('DELETE FROM device_tokens WHERE expo_push_token = ?').run(token);
    return res.json({registered: false, reason: 'permission-not-granted'});
  }
  const now = isoNow();
  db.prepare(`
    INSERT INTO device_tokens (expo_push_token, platform, permission_granted, last_seen_at, created_at)
    VALUES (?, ?, 1, ?, ?)
    ON CONFLICT(expo_push_token) DO UPDATE SET platform = excluded.platform, permission_granted = 1, last_seen_at = excluded.last_seen_at
  `).run(token, String(req.body?.platform || 'unknown'), now, now);
  res.status(201).json({registered: true});
});

app.post('/api/admin/login', (req, res) => {
  const username = String(req.body?.username || '');
  const password = String(req.body?.password || '');
  if (!safeEqual(username, adminUsername) || !safeEqual(password, adminPassword)) {
    return res.status(401).json({error: 'Invalid admin credentials.'});
  }
  const token = jwt.sign({sub: adminUsername, role: 'admin'}, jwtSecret, {expiresIn: '12h'});
  res.json({token, expiresIn: 43200});
});

app.get('/api/admin/alerts', requireAdmin, (_req, res) => {
  res.set('Cache-Control', 'no-store');
  expireDueAlerts();
  const rows = db.prepare('SELECT * FROM alerts ORDER BY created_at DESC, id DESC').all();
  res.json({alerts: rows.map(rowToAlert)});
});

app.post('/api/admin/alerts', requireAdmin, (req, res) => {
  try {
    const input = normalizeAlertInput(req.body);
    const now = isoNow();
    const result = db.prepare(`
      INSERT INTO alerts (product_name, image_url, duration_days, message, start_date, expiry_date, active, version, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `).run(input.productName, input.imageUrl, input.durationDays, input.message, input.startDate, input.expiryDate, input.active ? 1 : 0, now, now);
    const created = getAlert(result.lastInsertRowid);
    if (input.active) sendExpoNotifications(created).catch(error => console.error('Notification error:', error.message));
    res.status(201).json({alert: rowToAlert(created)});
  } catch (error) {
    res.status(400).json({error: error.message});
  }
});

app.put('/api/admin/alerts/:id', requireAdmin, (req, res) => {
  const existing = getAlert(Number(req.params.id));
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
    db.prepare(`
      UPDATE alerts SET product_name = ?, image_url = ?, duration_days = ?, message = ?, start_date = ?, expiry_date = ?, active = ?, version = ?, updated_at = ? WHERE id = ?
    `).run(input.productName, input.imageUrl, input.durationDays, input.message, input.startDate, input.expiryDate, input.active ? 1 : 0, version, now, existing.id);
    const updated = getAlert(existing.id);
    if (input.active && changed) sendExpoNotifications(updated).catch(error => console.error('Notification error:', error.message));
    res.json({alert: rowToAlert(updated)});
  } catch (error) {
    res.status(400).json({error: error.message});
  }
});

app.delete('/api/admin/alerts/:id', requireAdmin, (req, res) => {
  const result = db.prepare('DELETE FROM alerts WHERE id = ?').run(Number(req.params.id));
  if (!result.changes) return res.status(404).json({error: 'Alert not found.'});
  res.status(204).end();
});

app.use('/api', (_req, res) => res.status(404).json({error: 'API endpoint not found.'}));

app.use('/admin', express.static(path.join(__dirname, '..', 'public', 'admin'), {
  setHeaders: response => response.set('Cache-Control', 'no-store'),
}));
app.get('/', (_req, res) => res.redirect('/admin/'));

app.listen(port, () => {
  console.log(`Navkar alert server listening on http://localhost:${port}`);
  console.log(`Admin dashboard: http://localhost:${port}/admin/`);
});
