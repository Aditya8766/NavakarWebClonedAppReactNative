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
`);

module.exports = db;
