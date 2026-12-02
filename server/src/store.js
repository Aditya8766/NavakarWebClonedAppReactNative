const {DynamoDBClient} = require('@aws-sdk/client-dynamodb');
const {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  DeleteCommand,
  QueryCommand,
  ScanCommand,
  UpdateCommand,
} = require('@aws-sdk/lib-dynamodb');

const tableName = process.env.DYNAMODB_TABLE_NAME;
const documentClient = DynamoDBDocumentClient.from(new DynamoDBClient({
  region: process.env.AWS_REGION || 'ap-south-1',
  ...(process.env.DYNAMODB_ENDPOINT ? {endpoint: process.env.DYNAMODB_ENDPOINT} : {}),
}));

function table() {
  if (!tableName) throw new Error('DYNAMODB_TABLE_NAME is not configured.');
  return tableName;
}

async function get(pk, sk = 'META') {
  const result = await documentClient.send(new GetCommand({TableName: table(), Key: {pk, sk}, ConsistentRead: true}));
  return result.Item || null;
}

async function put(item, condition) {
  await documentClient.send(new PutCommand({
    TableName: table(),
    Item: item,
    ...(condition ? {ConditionExpression: condition} : {}),
  }));
}

async function scanEntity(entityType) {
  const items = [];
  let ExclusiveStartKey;
  do {
    const result = await documentClient.send(new ScanCommand({
      TableName: table(),
      FilterExpression: 'entityType = :type',
      ExpressionAttributeValues: {':type': entityType},
      ExclusiveStartKey,
    }));
    items.push(...(result.Items || []));
    ExclusiveStartKey = result.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return items;
}

async function getAlert(id) {
  return get(`ALERT#${id}`);
}

async function listAlerts() {
  return scanEntity('ALERT');
}

async function saveAlert(alert) {
  await put({...alert, pk: `ALERT#${alert.id}`, sk: 'META', entityType: 'ALERT'});
}

async function deleteAlert(id) {
  const result = await documentClient.send(new DeleteCommand({
    TableName: table(),
    Key: {pk: `ALERT#${id}`, sk: 'META'},
    ReturnValues: 'ALL_OLD',
  }));
  return result.Attributes || null;
}

async function expireAlerts(nowIso) {
  const alerts = await listAlerts();
  const due = alerts.filter(alert => alert.active && alert.expiry_date <= nowIso);
  await Promise.all(due.map(alert => saveAlert({...alert, active: false, updated_at: nowIso})));
}

async function listExpoTokens() {
  return scanEntity('EXPO_TOKEN');
}

async function saveExpoToken(token, fields) {
  await put({pk: `EXPO#${token}`, sk: 'META', entityType: 'EXPO_TOKEN', expo_push_token: token, ...fields});
}

async function deleteExpoToken(token) {
  await documentClient.send(new DeleteCommand({TableName: table(), Key: {pk: `EXPO#${token}`, sk: 'META'}}));
}

async function reserveExpoEvent(alertId, version, token, createdAt) {
  try {
    await put({
      pk: `ALERT#${alertId}`,
      sk: `EVENT#${version}#${token}`,
      entityType: 'EXPO_NOTIFICATION_EVENT',
      alert_id: alertId,
      alert_version: version,
      expo_push_token: token,
      status: 'queued',
      created_at: createdAt,
    }, 'attribute_not_exists(pk) AND attribute_not_exists(sk)');
    return true;
  } catch (error) {
    if (error.name === 'ConditionalCheckFailedException') return false;
    throw error;
  }
}

async function updateExpoEvent(alertId, version, token, status, sentAt) {
  await documentClient.send(new UpdateCommand({
    TableName: table(),
    Key: {pk: `ALERT#${alertId}`, sk: `EVENT#${version}#${token}`},
    UpdateExpression: 'SET #status = :status, sent_at = :sentAt',
    ExpressionAttributeNames: {'#status': 'status'},
    ExpressionAttributeValues: {':status': status, ':sentAt': sentAt},
  }));
}

async function findCustomerByToken(fcmToken) {
  const result = await documentClient.send(new QueryCommand({
    TableName: table(),
    IndexName: 'GSI2',
    KeyConditionExpression: 'gsi2pk = :token',
    ExpressionAttributeValues: {':token': `FCM#${fcmToken}`},
  }));
  return result.Items || [];
}

async function getCustomer(deviceId) {
  return get(`CUSTOMER#${deviceId}`, 'PROFILE');
}

async function saveCustomer(customer) {
  await put(customer);
}

async function logoutCustomer(deviceId, now) {
  const existing = await getCustomer(deviceId);
  if (!existing) return null;
  const customer = {...existing, permission_granted: 0, token_status: 'logged_out', updated_at: now};
  delete customer.fcm_token;
  delete customer.gsi2pk;
  delete customer.gsi2sk;
  await saveCustomer(customer);
  return customer;
}

async function upsertCustomer({mobile, deviceId, fcmToken, permissionGranted, deviceInfo, now, tokenStatus}) {
  if (fcmToken) {
    const duplicates = await findCustomerByToken(fcmToken);
    await Promise.all(duplicates.filter(item => item.device_id !== deviceId).map(item =>
      documentClient.send(new DeleteCommand({TableName: table(), Key: {pk: item.pk, sk: item.sk}}))));
  }

  const existing = await getCustomer(deviceId);
  const preserveToken = !fcmToken && tokenStatus !== 'permission_denied' && existing?.fcm_token;
  const chosenToken = fcmToken || (preserveToken ? existing.fcm_token : null);
  const effectiveStatus = fcmToken ? 'active' : tokenStatus === 'permission_denied' ? 'permission_denied' : preserveToken && existing.permission_granted ? 'active' : 'unavailable';
  const item = {
    pk: `CUSTOMER#${deviceId}`,
    sk: 'PROFILE',
    entityType: 'CUSTOMER',
    device_id: deviceId,
    mobile,
    device_info: deviceInfo,
    permission_granted: fcmToken ? 1 : effectiveStatus === 'active' ? 1 : 0,
    token_status: effectiveStatus,
    registered_at: existing?.registered_at || now,
    updated_at: now,
    gsi1pk: `MOBILE#${mobile}`,
    gsi1sk: deviceId,
  };
  if (chosenToken) {
    item.fcm_token = chosenToken;
    item.gsi2pk = `FCM#${chosenToken}`;
    item.gsi2sk = deviceId;
  }
  await saveCustomer(item);
  return item;
}

async function listCustomers(search = '') {
  const digits = String(search).replace(/\D/g, '');
  if (digits.length === 10) {
    const result = await documentClient.send(new QueryCommand({
      TableName: table(),
      IndexName: 'GSI1',
      KeyConditionExpression: 'gsi1pk = :mobile',
      ExpressionAttributeValues: {':mobile': `MOBILE#${digits}`},
    }));
    return result.Items || [];
  }
  const customers = await scanEntity('CUSTOMER');
  return digits ? customers.filter(customer => customer.mobile.includes(digits)) : customers;
}

async function notificationTargets(mobile) {
  const customers = mobile ? await listCustomers(mobile) : await scanEntity('CUSTOMER');
  return customers.filter(customer => customer.token_status === 'active' && customer.permission_granted && customer.fcm_token);
}

async function reserveCustomerNotification(dedupe, ttl) {
  try {
    await put({pk: `DEDUP#${dedupe}`, sk: 'META', entityType: 'NOTIFICATION_DEDUPE', expires_at: ttl, ttl}, 'attribute_not_exists(pk)');
    return true;
  } catch (error) {
    if (error.name === 'ConditionalCheckFailedException') return false;
    throw error;
  }
}

async function addCustomerNotification(notification) {
  const id = notification.id;
  await put({...notification, pk: `CUSTOMER_NOTIFICATION#${id}`, sk: 'META', entityType: 'CUSTOMER_NOTIFICATION'});
}

async function listCustomerNotifications() {
  const rows = await scanEntity('CUSTOMER_NOTIFICATION');
  return rows.sort((a, b) => b.sent_at.localeCompare(a.sent_at)).slice(0, 200);
}

async function markCustomerTokenInvalid(deviceId, now) {
  const item = await getCustomer(deviceId);
  if (!item) return;
  await saveCustomer({...item, token_status: 'invalid', permission_granted: 0, updated_at: now});
}

module.exports = {
  table,
  getAlert,
  listAlerts,
  saveAlert,
  deleteAlert,
  expireAlerts,
  listExpoTokens,
  saveExpoToken,
  deleteExpoToken,
  reserveExpoEvent,
  updateExpoEvent,
  upsertCustomer,
  saveCustomer,
  logoutCustomer,
  listCustomers,
  notificationTargets,
  reserveCustomerNotification,
  addCustomerNotification,
  listCustomerNotifications,
  markCustomerTokenInvalid,
};
