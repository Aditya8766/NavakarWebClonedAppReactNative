const db = require('./db');

async function getAlert(id) {
  return db.prepare('SELECT * FROM alerts WHERE id = ?').get(id) || null;
}

async function listAlerts() {
  return db.prepare('SELECT * FROM alerts').all();
}

async function saveAlert(alert) {
  db.prepare(`INSERT INTO alerts(id,product_name,image_url,duration_days,message,start_date,expiry_date,active,version,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET product_name=excluded.product_name,image_url=excluded.image_url,duration_days=excluded.duration_days,message=excluded.message,start_date=excluded.start_date,expiry_date=excluded.expiry_date,active=excluded.active,version=excluded.version,updated_at=excluded.updated_at`)
    .run(alert.id,alert.product_name,alert.image_url,alert.duration_days,alert.message,alert.start_date,alert.expiry_date,alert.active?1:0,alert.version,alert.created_at,alert.updated_at);
}

async function deleteAlert(id) {
  const result = db.prepare('DELETE FROM alerts WHERE id=?').run(id);
  return result.changes ? {id} : null;
}

async function expireAlerts(now) {
  db.prepare('UPDATE alerts SET active=0,updated_at=? WHERE active=1 AND expiry_date<=?').run(now,now);
}

async function listExpoTokens() {
  return db.prepare('SELECT * FROM device_tokens WHERE permission_granted=1').all();
}

async function saveExpoToken(token, fields) {
  db.prepare(`INSERT INTO device_tokens(expo_push_token,platform,permission_granted,last_seen_at,created_at)
    VALUES(?,?,1,?,?) ON CONFLICT(expo_push_token) DO UPDATE SET platform=excluded.platform,permission_granted=1,last_seen_at=excluded.last_seen_at`)
    .run(token,fields.platform,fields.last_seen_at,fields.created_at);
}

async function deleteExpoToken(token) {
  db.prepare('DELETE FROM device_tokens WHERE expo_push_token=?').run(token);
}

async function reserveExpoEvent(alertId, version, token, now) {
  return db.prepare(`INSERT OR IGNORE INTO notification_events(alert_id,alert_version,expo_push_token,status,created_at)
    VALUES(?,?,?,'queued',?)`).run(alertId,version,token,now).changes > 0;
}

async function updateExpoEvent(alertId, version, token, status, sentAt) {
  db.prepare('UPDATE notification_events SET status=?,sent_at=? WHERE alert_id=? AND alert_version=? AND expo_push_token=?')
    .run(status,sentAt,alertId,version,token);
}

async function upsertCustomer({mobile,deviceId,fcmToken,permissionGranted,deviceInfo,now,tokenStatus}) {
  if (fcmToken) db.prepare('DELETE FROM customers WHERE fcm_token=? AND device_id<>?').run(fcmToken,deviceId);
  db.prepare(`INSERT INTO customers(mobile,device_id,fcm_token,permission_granted,device_info,token_status,registered_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(device_id) DO UPDATE SET mobile=excluded.mobile,fcm_token=COALESCE(excluded.fcm_token,customers.fcm_token),permission_granted=CASE WHEN excluded.fcm_token IS NOT NULL THEN 1 WHEN excluded.token_status='permission_denied' THEN 0 ELSE customers.permission_granted END,device_info=excluded.device_info,token_status=CASE WHEN excluded.fcm_token IS NOT NULL THEN 'active' WHEN excluded.token_status='permission_denied' THEN 'permission_denied' WHEN customers.fcm_token IS NOT NULL AND customers.permission_granted=1 THEN 'active' ELSE 'unavailable' END,updated_at=excluded.updated_at`)
    .run(mobile,deviceId,fcmToken,permissionGranted?1:0,deviceInfo,tokenStatus,now,now);
  return db.prepare('SELECT * FROM customers WHERE device_id=?').get(deviceId);
}

async function logoutCustomer(deviceId, now) {
  db.prepare("UPDATE customers SET fcm_token=NULL,permission_granted=0,token_status='logged_out',updated_at=? WHERE device_id=?")
    .run(now, deviceId);
  return db.prepare('SELECT * FROM customers WHERE device_id=?').get(deviceId) || null;
}

async function listCustomers(search = '') {
  let digits = String(search).replace(/\D/g,'');
  if (digits.length===12 && digits.startsWith('91')) digits=digits.slice(2);
  return digits
    ? db.prepare('SELECT * FROM customers WHERE mobile LIKE ? ORDER BY registered_at DESC').all(`%${digits.slice(0,10)}%`)
    : db.prepare('SELECT * FROM customers ORDER BY registered_at DESC').all();
}

async function notificationTargets(mobile) {
  const customers=await listCustomers(mobile || '');
  return customers.filter(customer=>customer.token_status==='active'&&customer.permission_granted&&customer.fcm_token);
}

async function reserveCustomerNotification(dedupe, ttl) {
  db.prepare('DELETE FROM notification_dedupes WHERE expires_at<=?').run(Math.floor(Date.now()/1000));
  return db.prepare('INSERT OR IGNORE INTO notification_dedupes(dedupe_key,expires_at) VALUES(?,?)').run(dedupe,ttl).changes>0;
}

async function addCustomerNotification(notification) {
  const result=db.prepare(`INSERT INTO customer_notifications(title,body,deep_link,target_mobile,device_id,fcm_token,status,error,sent_at)
    VALUES(?,?,?,?,?,?,?,?,?)`).run(notification.title,notification.body,notification.deep_link,notification.target_mobile,notification.device_id,notification.fcm_token,notification.status,notification.error,notification.sent_at);
  return {...notification,id:Number(result.lastInsertRowid)};
}

async function listCustomerNotifications() {
  return db.prepare('SELECT id,title,body,deep_link,target_mobile,device_id,fcm_token,status,error,sent_at FROM customer_notifications ORDER BY id DESC LIMIT 200').all();
}

async function markCustomerTokenInvalid(deviceId, now) {
  db.prepare("UPDATE customers SET token_status='invalid',permission_granted=0,updated_at=? WHERE device_id=?").run(now,deviceId);
}

module.exports = {
  getAlert,listAlerts,saveAlert,deleteAlert,expireAlerts,listExpoTokens,saveExpoToken,deleteExpoToken,
  reserveExpoEvent,updateExpoEvent,upsertCustomer,logoutCustomer,listCustomers,notificationTargets,
  reserveCustomerNotification,addCustomerNotification,listCustomerNotifications,markCustomerTokenInvalid,
};
