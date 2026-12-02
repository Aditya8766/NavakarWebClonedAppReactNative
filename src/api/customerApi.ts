import Constants from 'expo-constants';

export const API_BASE_URL =
  Constants.expoConfig?.extra?.alertApiBaseUrl || 'http://10.0.2.2:4000/api';

type CustomerRegistration = {
  mobile: string;
  fcmToken: string | null;
  permissionGranted: boolean;
  deviceId: string;
  deviceInfo: Record<string, string | null>;
};

async function postJson<T>(path: string, body: unknown, accessToken?: string): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(accessToken ? {authorization: `Bearer ${accessToken}`} : {}),
    },
    body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(result.error || 'The server could not complete this request.');
  }
  return result as T;
}

export async function verifyShopkeeperPassword(
  password: string,
  deviceId: string,
): Promise<string> {
  const result = await postJson<{accessToken: string}>(
    '/customers/verify-access',
    {password, deviceId},
  );
  if (!result.accessToken) throw new Error('The server did not return an access session.');
  return result.accessToken;
}

export function registerCustomer(
  accessToken: string,
  customer: CustomerRegistration,
): Promise<{registered: boolean}> {
  return postJson('/customers/register', customer, accessToken);
}

export function logoutCustomer(accessToken: string, deviceId: string): Promise<void> {
  return postJson('/customers/logout', {deviceId}, accessToken);
}
