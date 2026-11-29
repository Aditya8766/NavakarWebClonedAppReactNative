const path = require('node:path');
const {DatabaseSync} = require('node:sqlite');
require('dotenv').config({path: path.join(__dirname, '..', '.env')});

const configuredPath = process.env.DB_PATH || './data/navkar-alerts.sqlite';
const databasePath = path.isAbsolute(configuredPath)
  ? configuredPath
  : path.resolve(__dirname, '..', configuredPath);

const db = new DatabaseSync(databasePath);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
  CREATE TABLE IF NOT EXISTS alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_name TEXT NOT NULL,
    image_url TEXT,
    duration_days INTEGER NOT NULL DEFAULT 0,
    message TEXT,
    start_date TEXT NOT NULL,
    expiry_date TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_alerts_public_window
    ON alerts(active, start_date, expiry_date);

  CREATE TABLE IF NOT EXISTS device_tokens (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    expo_push_token TEXT NOT NULL UNIQUE,
    platform TEXT,
    permission_granted INTEGER NOT NULL DEFAULT 1,
    last_seen_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS notification_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    alert_id INTEGER NOT NULL,
    alert_version INTEGER NOT NULL,
    expo_push_token TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued',
    sent_at TEXT,
    created_at TEXT NOT NULL,
    UNIQUE(alert_id, alert_version, expo_push_token),
    FOREIGN KEY(alert_id) REFERENCES alerts(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS customers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    mobile TEXT NOT NULL,
    device_id TEXT NOT NULL UNIQUE,
    fcm_token TEXT UNIQUE,
    permission_granted INTEGER NOT NULL DEFAULT 0,
    device_info TEXT NOT NULL DEFAULT '{}',
    token_status TEXT NOT NULL DEFAULT 'unavailable',
    registered_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_customers_mobile ON customers(mobile);

  CREATE TABLE IF NOT EXISTS customer_notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    deep_link TEXT,
    target_mobile TEXT,
    device_id TEXT NOT NULL,
    fcm_token TEXT NOT NULL,
    status TEXT NOT NULL,
    error TEXT,
    sent_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_customer_notifications_sent_at ON customer_notifications(sent_at DESC);

  CREATE TABLE IF NOT EXISTS notification_dedupes (
    dedupe_key TEXT PRIMARY KEY,
    expires_at INTEGER NOT NULL
  );
`);

// Older builds required an FCM token before a customer could be stored. Rebuild
// that table once so the number remains visible even when push permission is off.
const customerColumns = db.prepare('PRAGMA table_info(customers)').all();
const fcmTokenColumn = customerColumns.find(column => column.name === 'fcm_token');
if (fcmTokenColumn?.notnull) {
  db.exec(`
    ALTER TABLE customers RENAME TO customers_required_fcm_token;
    CREATE TABLE customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      mobile TEXT NOT NULL,
      device_id TEXT NOT NULL UNIQUE,
      fcm_token TEXT UNIQUE,
      permission_granted INTEGER NOT NULL DEFAULT 0,
      device_info TEXT NOT NULL DEFAULT '{}',
      token_status TEXT NOT NULL DEFAULT 'unavailable',
      registered_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    INSERT INTO customers (id,mobile,device_id,fcm_token,permission_granted,device_info,token_status,registered_at,updated_at)
      SELECT id,mobile,device_id,fcm_token,1,device_info,token_status,registered_at,updated_at FROM customers_required_fcm_token;
    DROP TABLE customers_required_fcm_token;
    CREATE INDEX IF NOT EXISTS idx_customers_mobile ON customers(mobile);
  `);
}

module.exports = db;
