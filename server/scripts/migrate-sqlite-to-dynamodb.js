require('dotenv').config({path: require('node:path').join(__dirname, '..', '.env')});
const db = require('../src/db');
const store = require('../src/store');

async function main() {
  store.table();
  let migrated = 0;

  for (const row of db.prepare('SELECT * FROM alerts').all()) {
    await store.saveAlert({...row, active: Boolean(row.active)});
    migrated++;
  }

  for (const row of db.prepare('SELECT * FROM customers').all()) {
    const tokenIsActive = Boolean(row.fcm_token) && row.permission_granted === 1 && row.token_status === 'active';
    const customer = await store.upsertCustomer({
      mobile: row.mobile,
      deviceId: row.device_id,
      fcmToken: tokenIsActive ? row.fcm_token : null,
      permissionGranted: tokenIsActive,
      deviceInfo: row.device_info || '{}',
      now: row.updated_at,
      tokenStatus: tokenIsActive ? 'active' : row.token_status,
    });
    await store.saveCustomer({...customer, registered_at: row.registered_at});
    migrated++;
  }

  for (const row of db.prepare('SELECT * FROM device_tokens').all()) {
    await store.saveExpoToken(row.expo_push_token, {
      platform: row.platform,
      permission_granted: row.permission_granted,
      last_seen_at: row.last_seen_at,
      created_at: row.created_at,
    });
    migrated++;
  }

  for (const row of db.prepare('SELECT * FROM notification_events').all()) {
    if (await store.reserveExpoEvent(row.alert_id, row.alert_version, row.expo_push_token, row.created_at)) {
      await store.updateExpoEvent(row.alert_id, row.alert_version, row.expo_push_token, row.status, row.sent_at || row.created_at);
    }
    migrated++;
  }

  for (const row of db.prepare('SELECT * FROM customer_notifications').all()) {
    const id = `legacy-${row.id}`;
    await store.addCustomerNotification({
      id,
      title: row.title,
      body: row.body,
      deep_link: row.deep_link,
      target_mobile: row.target_mobile,
      device_id: row.device_id,
      fcm_token: row.fcm_token,
      status: row.status,
      error: row.error,
      sent_at: row.sent_at,
    });
    migrated++;
  }

  console.log(`Migration complete. ${migrated} existing records were copied. The SQLite source was left unchanged.`);
  db.close();
}

main().catch(error => {
  console.error('Migration failed:', error.message);
  db.close();
  process.exitCode = 1;
});
