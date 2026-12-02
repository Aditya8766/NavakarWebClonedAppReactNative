import React, {useEffect, useRef, useState} from 'react';
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  Image,
  Linking,
  Platform,
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import WebView from 'react-native-webview';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  getMessaging,
  requestPermission,
  hasPermission,
  getToken,
  onMessage,
  onNotificationOpenedApp,
  getInitialNotification,
  AuthorizationStatus,
} from '@react-native-firebase/messaging';
import ShopkeeperPasswordScreen from './src/components/ShopkeeperPasswordScreen';
import MobileRegistrationScreen from './src/components/MobileRegistrationScreen';
import {
  API_BASE_URL,
  logoutCustomer as logoutCustomerApi,
  registerCustomer,
  verifyShopkeeperPassword,
} from './src/api/customerApi';

const STORE_URL = 'https://api1.vyaparapp.in/store/NavkarAgenciesFurnitureElectronics';
const StoreWebView: any = WebView;
const permissionIsGranted = (status: number) =>
  status === AuthorizationStatus.AUTHORIZED ||
  status === AuthorizationStatus.PROVISIONAL ||
  status === AuthorizationStatus.EPHEMERAL;

type LowStockAlert = {
  id: number;
  productName: string;
  imageUrl?: string | null;
  durationDays: number;
  durationText: string;
  message?: string | null;
  expiryDate: string;
};

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

async function getOrCreateDeviceId(): Promise<string> {
  let deviceId = await AsyncStorage.getItem('navkar_device_id');
  if (!deviceId) {
    deviceId = `navkar-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    await AsyncStorage.setItem('navkar_device_id', deviceId);
  }
  return deviceId;
}

function LowStockBanner({alerts}: {alerts: LowStockAlert[]}): React.JSX.Element {
  return (
    <View style={styles.alertStrip}>
      <View style={styles.alertHeading}>
        <Text style={styles.alertHeadingText}>LOW STOCK ALERT</Text>
        <Text style={styles.alertCount}>{alerts.length} active</Text>
      </View>
      <ScrollView style={styles.alertList} nestedScrollEnabled showsVerticalScrollIndicator={alerts.length > 2}>
        {alerts.map(alert => (
          <View key={alert.id} style={styles.alertCard}>
            {alert.imageUrl ? <Image source={{uri: alert.imageUrl}} style={styles.alertImage} /> : null}
            <View style={styles.alertCopy}>
              <Text style={styles.alertProduct}>{alert.productName}</Text>
              <Text style={styles.alertDuration}>{alert.durationText}</Text>
              {alert.message ? <Text style={styles.alertMessage}>{alert.message}</Text> : null}
            </View>
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

export default function App(): React.JSX.Element {
  const webView = useRef<any>(null);
  const skipNextCustomerSync = useRef(false);
  const [url, setUrl] = useState(STORE_URL);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [canGoBack, setCanGoBack] = useState(false);
  const [alerts, setAlerts] = useState<LowStockAlert[]>([]);
  const [authReady, setAuthReady] = useState(false);
  const [customerAccessToken, setCustomerAccessToken] = useState<string | null>(null);
  const [registeredMobile, setRegisteredMobile] = useState<string | null>(null);
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const [registrationBusy, setRegistrationBusy] = useState(false);
  const [registrationError, setRegistrationError] = useState('');
  const [editingMobile, setEditingMobile] = useState(false);
  const [logoutBusy, setLogoutBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const loadSession = async () => {
      try {
        let accessToken = await SecureStore.getItemAsync('navkar_customer_access_token');
        const mobile = await AsyncStorage.getItem('navkar_registered_mobile');
        if (!accessToken) {
          const legacyToken = await AsyncStorage.getItem('navkar_customer_access_token');
          if (legacyToken) {
            await SecureStore.setItemAsync('navkar_customer_access_token', legacyToken);
            await AsyncStorage.removeItem('navkar_customer_access_token');
            accessToken = legacyToken;
          }
        }
        if (cancelled) return;
        setCustomerAccessToken(accessToken);
        setRegisteredMobile(accessToken ? mobile : null);
      } catch {
        if (!cancelled) setPasswordError('Unable to read this device’s saved session. Restart the app and try again.');
      } finally {
        if (!cancelled) setAuthReady(true);
      }
    };
    void loadSession();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!registeredMobile || !customerAccessToken) return;
    if (skipNextCustomerSync.current) {
      skipNextCustomerSync.current = false;
      return;
    }

    let cancelled = false;
    let unsubscribe = () => {};
    const syncCustomer = async (refreshedToken?: string) => {
      try {
        let fcmToken: string | null = refreshedToken || null;
        let permissionGranted: boolean | null = null;
        try {
          const messaging = getMessaging();
          permissionGranted = permissionIsGranted(await hasPermission(messaging));
          if (permissionGranted) fcmToken = refreshedToken || await getToken(messaging);
        } catch {
          // Keep the mobile registration even when Firebase cannot provide a token.
        }
        if (cancelled) return;
        await registerCustomer(customerAccessToken, {
          mobile: registeredMobile,
          fcmToken,
          permissionGranted: permissionGranted === true,
          deviceId: await getOrCreateDeviceId(),
          deviceInfo: {
            platform: Platform.OS,
            brand: Device.brand,
            modelName: Device.modelName,
            osVersion: Device.osVersion,
          },
        });
      } catch {
        // A later app launch or FCM token refresh retries backend synchronization.
      }
    };

    void syncCustomer();
    try {
      unsubscribe = getMessaging().onTokenRefresh(token => { void syncCustomer(token); });
    } catch {
      // Firebase may be unavailable; the WebView store still works.
    }
    return () => { cancelled = true; unsubscribe(); };
  }, [registeredMobile, customerAccessToken]);

  useEffect(() => {
    let cancelled = false;
    const refreshAlerts = async () => {
      try {
        const response = await fetch(`${API_BASE_URL}/alerts`);
        if (!response.ok) return;
        const payload = await response.json();
        const now = Date.now();
        const activeAlerts = (payload.alerts || []).filter(
          (alert: LowStockAlert) => new Date(alert.expiryDate).getTime() > now,
        );
        if (!cancelled) setAlerts(activeAlerts);
      } catch {
        // The store remains usable when the optional alert service is offline.
      }
    };
    void refreshAlerts();
    const interval = setInterval(refreshAlerts, 60_000);
    return () => { cancelled = true; clearInterval(interval); };
  }, []);

  useEffect(() => {
    const useDeepLink = (event: {url: string}) => {
      if (event.url.startsWith('https://api1.vyaparapp.in/store/')) setUrl(event.url);
    };
    Linking.getInitialURL().then(initialUrl => {
      if (initialUrl?.startsWith('https://api1.vyaparapp.in/store/')) setUrl(initialUrl);
    });
    const subscription = Linking.addEventListener('url', useDeepLink);
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (registeredMobile && canGoBack && webView.current) {
        webView.current.goBack();
        return true;
      }
      return false;
    });
    return () => { subscription.remove(); back.remove(); };
  }, [canGoBack, registeredMobile]);

  useEffect(() => {
    if (!registeredMobile || !customerAccessToken) return;
    let unsubscribe = () => {};
    try {
      const messagingInstance = getMessaging();
      unsubscribe = onMessage(messagingInstance, async remoteMessage => {
        await Notifications.scheduleNotificationAsync({
          content: {
            title: remoteMessage.notification?.title || 'Navkar Agencies',
            body: remoteMessage.notification?.body || '',
            data: remoteMessage.data || {},
          },
          trigger: null,
        });
      });
      const openMessage = (message: any) => {
        const deepLink = message?.data?.deepLink;
        if (typeof deepLink === 'string' && deepLink.startsWith('https://api1.vyaparapp.in/store/')) setUrl(deepLink);
      };
      onNotificationOpenedApp(messagingInstance, openMessage);
      getInitialNotification(messagingInstance).then(openMessage).catch(() => undefined);
    } catch {
      // Notification handling must not prevent the WebView from rendering.
    }
    return unsubscribe;
  }, [registeredMobile, customerAccessToken]);

  const submitShopkeeperPassword = async (password: string) => {
    setPasswordBusy(true);
    setPasswordError('');
    try {
      const deviceId = await getOrCreateDeviceId();
      const accessToken = await verifyShopkeeperPassword(password, deviceId);
      await SecureStore.setItemAsync('navkar_customer_access_token', accessToken);
      await AsyncStorage.removeItem('navkar_registered_mobile');
      setCustomerAccessToken(accessToken);
      setRegisteredMobile(null);
    } catch (cause) {
      setPasswordError(cause instanceof Error ? cause.message : 'Unable to verify the shopkeeper password.');
    } finally {
      setPasswordBusy(false);
    }
  };

  const submitRegistration = async (mobile: string) => {
    if (!customerAccessToken) {
      setRegistrationError('Complete shopkeeper access first.');
      return;
    }
    if (!/^[6-9]\d{9}$/.test(mobile)) {
      setRegistrationError('Enter a valid 10-digit Indian mobile number.');
      return;
    }

    setRegistrationBusy(true);
    setRegistrationError('');
    try {
      let fcmToken: string | null = null;
      let permissionGranted = false;
      try {
        const messaging = getMessaging();
        let status = await hasPermission(messaging);
        if (!permissionIsGranted(status)) status = await requestPermission(messaging);
        permissionGranted = permissionIsGranted(status);
        if (permissionGranted) fcmToken = await getToken(messaging);
      } catch {
        // Mobile registration is allowed even if notification permission is declined.
      }

      await registerCustomer(customerAccessToken, {
        mobile,
        fcmToken,
        permissionGranted,
        deviceId: await getOrCreateDeviceId(),
        deviceInfo: {
          platform: Platform.OS,
          brand: Device.brand,
          modelName: Device.modelName,
          osVersion: Device.osVersion,
        },
      });
      await AsyncStorage.setItem('navkar_registered_mobile', mobile);
      if (registeredMobile !== mobile) skipNextCustomerSync.current = true;
      setRegisteredMobile(mobile);
      setEditingMobile(false);
    } catch (cause) {
      setRegistrationError(cause instanceof Error ? cause.message : 'Unable to register this mobile number.');
    } finally {
      setRegistrationBusy(false);
    }
  };

  const performLogout = async () => {
    if (!customerAccessToken || logoutBusy) return;
    setLogoutBusy(true);
    try {
      await logoutCustomerApi(customerAccessToken, await getOrCreateDeviceId());
      await AsyncStorage.removeItem('navkar_registered_mobile');
      setRegisteredMobile(null);
      setEditingMobile(false);
      setRegistrationError('');
    } catch (cause) {
      Alert.alert(
        'Could not log out',
        cause instanceof Error ? cause.message : 'Connect to the internet and try again.',
      );
    } finally {
      setLogoutBusy(false);
    }
  };

  const confirmLogout = () => Alert.alert(
    'Log out of Navkar Agencies?',
    'You will enter a mobile number again. The shopkeeper password will not be requested again on this device.',
    [
      {text: 'Cancel', style: 'cancel'},
      {text: 'Log out', style: 'destructive', onPress: () => { void performLogout(); }},
    ],
  );

  if (!authReady) {
    return (
      <SafeAreaView style={styles.center}>
        <StatusBar barStyle="dark-content" backgroundColor="#fff" />
        <Image source={require('./assets/navkar_logo.png')} style={styles.logo} />
        <ActivityIndicator size="small" color="#1b5e20" />
      </SafeAreaView>
    );
  }

  if (!customerAccessToken) {
    return <ShopkeeperPasswordScreen busy={passwordBusy} error={passwordError} onContinue={submitShopkeeperPassword} />;
  }

  if (!registeredMobile || editingMobile) {
    return (
      <MobileRegistrationScreen
        busy={registrationBusy}
        error={registrationError}
        initialMobile={editingMobile ? registeredMobile || '' : ''}
        canCancel={editingMobile}
        onCancel={() => { setEditingMobile(false); setRegistrationError(''); }}
        onContinue={submitRegistration}
      />
    );
  }

  if (error) {
    return (
      <SafeAreaView style={styles.center}>
        <Image source={require('./assets/navkar_logo.png')} style={styles.logo} />
        <Text style={styles.title}>Navkar Agencies</Text>
        <Text style={styles.message}>Unable to load the store. Check your internet connection.</Text>
        <TouchableOpacity style={styles.button} onPress={() => { setError(false); setLoading(true); }}>
          <Text style={styles.buttonText}>Retry</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.screen}>
      <StatusBar barStyle="dark-content" backgroundColor="#ffffff" />
      <View style={styles.accountRow}>
        <Text style={styles.accountText}>+91 {registeredMobile}</Text>
        <TouchableOpacity onPress={() => { setEditingMobile(true); setRegistrationError(''); }}>
          <Text style={styles.changeNumber}>Change</Text>
        </TouchableOpacity>
        <TouchableOpacity disabled={logoutBusy} onPress={confirmLogout}>
          <Text style={[styles.changeNumber, logoutBusy && styles.disabledText]}>
            {logoutBusy ? 'Logging out…' : 'Log out'}
          </Text>
        </TouchableOpacity>
      </View>
      {alerts.length > 0 && <LowStockBanner alerts={alerts} />}
      <StoreWebView
        ref={webView}
        source={{uri: url}}
        javaScriptEnabled
        domStorageEnabled
        onLoad={() => setLoading(false)}
        onLoadEnd={() => setLoading(false)}
        onNavigationStateChange={(state: {canGoBack: boolean}) => setCanGoBack(state.canGoBack)}
        onError={() => { setLoading(false); setError(true); }}
        onHttpError={(event: {nativeEvent: {isForMainFrame?: boolean}}) => {
          if (event.nativeEvent.isForMainFrame !== false) setError(true);
        }}
      />
      {loading && (
        <View style={styles.overlay}>
          <Image source={require('./assets/navkar_logo.png')} style={styles.logo} />
          <Text style={styles.title}>Navkar Agencies</Text>
          <Text style={styles.subtitle}>Furniture &amp; Electronics</Text>
          <ActivityIndicator size="large" color="#1b5e20" />
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: {flex: 1, backgroundColor: '#fff'},
  center: {flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28, backgroundColor: '#fff'},
  accountRow: {minHeight: 38, paddingHorizontal: 12, flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: 12},
  accountText: {fontSize: 11, color: '#666'},
  changeNumber: {fontSize: 12, color: '#1b5e20', fontWeight: '700'},
  disabledText: {opacity: 0.5},
  overlay: {position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff'},
  logo: {width: 150, height: 150, marginBottom: 4},
  title: {marginTop: 18, fontSize: 22, fontWeight: '700', color: '#173b1b'},
  subtitle: {marginTop: 5, marginBottom: 24, fontSize: 15, color: '#5f6b60'},
  message: {marginTop: 16, textAlign: 'center', color: '#555'},
  button: {marginTop: 22, paddingHorizontal: 28, paddingVertical: 12, borderRadius: 7, backgroundColor: '#1b5e20'},
  buttonText: {color: '#fff', fontWeight: '700'},
  alertStrip: {backgroundColor: '#D32F2F', paddingHorizontal: 10, paddingTop: 8, paddingBottom: 7, maxHeight: 190},
  alertHeading: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 5},
  alertHeadingText: {color: '#fff', fontSize: 12, fontWeight: '800', letterSpacing: 0.6},
  alertCount: {color: '#FFECEC', fontSize: 11, fontWeight: '600'},
  alertList: {maxHeight: 150},
  alertCard: {flexDirection: 'row', alignItems: 'center', backgroundColor: '#FFF2F2', borderRadius: 7, padding: 7, marginBottom: 5},
  alertImage: {width: 42, height: 42, borderRadius: 5, marginRight: 8, backgroundColor: '#fff'},
  alertCopy: {flex: 1},
  alertProduct: {color: '#6F1515', fontSize: 14, fontWeight: '800'},
  alertDuration: {color: '#B52020', fontSize: 13, fontWeight: '700', marginTop: 1},
  alertMessage: {color: '#7D3A3A', fontSize: 11, marginTop: 2},
});
