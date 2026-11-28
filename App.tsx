import React, {useEffect, useRef, useState} from 'react';
import {ActivityIndicator, BackHandler, Image, Linking, Platform, SafeAreaView, ScrollView, StatusBar, StyleSheet, Text, TouchableOpacity, View} from 'react-native';
import WebView from 'react-native-webview';
import * as Device from 'expo-device';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';

const STORE_URL = 'https://api1.vyaparapp.in/store/NavkarAgenciesFurnitureElectronics';
// Local test build uses the computer LAN address; use a deployed HTTPS API for production.
const API_BASE_URL = Constants.expoConfig?.extra?.alertApiBaseUrl || 'http://10.0.2.2:4000/api';
const StoreWebView: any = WebView;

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

async function registerExpoPushToken(): Promise<string | null> {
  if (!Device.isDevice) return null;
  const current = await Notifications.getPermissionsAsync();
  let permission = current.status;
  if (permission !== 'granted') {
    permission = (await Notifications.requestPermissionsAsync()).status;
  }
  if (permission !== 'granted') return null;

  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('low-stock-alerts', {
      name: 'Low Stock Alerts',
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: '#D32F2F',
    });
  }

  const projectId = Constants.expoConfig?.extra?.eas?.projectId || Constants.easConfig?.projectId;
  if (!projectId) return null;
  const result = await Notifications.getExpoPushTokenAsync({projectId});
  return result.data;
}

function LowStockBanner({alerts}: {alerts: LowStockAlert[]}): React.JSX.Element {
  return <View style={styles.alertStrip}>
    <View style={styles.alertHeading}><Text style={styles.alertHeadingText}>LOW STOCK ALERT</Text><Text style={styles.alertCount}>{alerts.length} active</Text></View>
    <ScrollView style={styles.alertList} nestedScrollEnabled showsVerticalScrollIndicator={alerts.length > 2}>
      {alerts.map(alert => <View key={alert.id} style={styles.alertCard}>
        {alert.imageUrl ? <Image source={{uri: alert.imageUrl}} style={styles.alertImage} /> : null}
        <View style={styles.alertCopy}><Text style={styles.alertProduct}>{alert.productName}</Text><Text style={styles.alertDuration}>{alert.durationText}</Text>{alert.message ? <Text style={styles.alertMessage}>{alert.message}</Text> : null}</View>
      </View>)}
    </ScrollView>
  </View>;
}

export default function App(): React.JSX.Element {
  const webView = useRef<any>(null);
  const [url, setUrl] = useState(STORE_URL);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [canGoBack, setCanGoBack] = useState(false);
  const [alerts, setAlerts] = useState<LowStockAlert[]>([]);

  useEffect(() => {
    let cancelled = false;
    const refreshAlerts = async () => {
      try {
        const response = await fetch(`${API_BASE_URL}/alerts`);
        if (!response.ok) return;
        const payload = await response.json();
        const now = Date.now();
        const activeAlerts = (payload.alerts || []).filter((alert: LowStockAlert) => new Date(alert.expiryDate).getTime() > now);
        if (!cancelled) setAlerts(activeAlerts);
      } catch {
        // The store remains usable when the optional alert service is offline.
      }
    };
    refreshAlerts();
    const interval = setInterval(refreshAlerts, 60_000);
    return () => { cancelled = true; clearInterval(interval); };
  }, []);

  useEffect(() => {
    registerExpoPushToken().then(async expoPushToken => {
      if (!expoPushToken) return;
      try {
        await fetch(`${API_BASE_URL}/push-tokens`, {
          method: 'POST',
          headers: {'content-type': 'application/json'},
          body: JSON.stringify({expoPushToken, permissionGranted: true, platform: Platform.OS}),
        });
      } catch {
        // Token registration is best-effort and must never block the store.
      }
    }).catch(() => undefined);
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
      if (canGoBack && webView.current) { webView.current.goBack(); return true; }
      return false;
    });
    return () => { subscription.remove(); back.remove(); };
  }, [canGoBack]);

  if (error) return <SafeAreaView style={styles.center}><Image source={require('./assets/navkar_logo.png')} style={styles.logo} /><Text style={styles.title}>Navkar Agencies</Text><Text style={styles.message}>Unable to load the store. Check your internet connection.</Text><TouchableOpacity style={styles.button} onPress={() => {setError(false); setLoading(true);}}><Text style={styles.buttonText}>Retry</Text></TouchableOpacity></SafeAreaView>;

  return <SafeAreaView style={styles.screen}>
    <StatusBar barStyle="dark-content" backgroundColor="#ffffff" />
    {alerts.length > 0 && <LowStockBanner alerts={alerts} />}
    <StoreWebView ref={webView} source={{uri: url}} javaScriptEnabled domStorageEnabled onLoad={() => setLoading(false)} onLoadEnd={() => setLoading(false)} onNavigationStateChange={(state: {canGoBack: boolean}) => setCanGoBack(state.canGoBack)} onError={() => {setLoading(false); setError(true);}} onHttpError={(event: {nativeEvent: {isForMainFrame?: boolean}}) => {if (event.nativeEvent.isForMainFrame !== false) setError(true);}} />
    {loading && <View style={styles.overlay}><Image source={require('./assets/navkar_logo.png')} style={styles.logo} /><Text style={styles.title}>Navkar Agencies</Text><Text style={styles.subtitle}>Furniture &amp; Electronics</Text><ActivityIndicator size="large" color="#1b5e20" /></View>}
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  screen: {flex: 1, backgroundColor: '#fff'}, center: {flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28, backgroundColor: '#fff'}, overlay: {position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff'}, logo: {width: 150, height: 150, marginBottom: 4}, title: {marginTop: 18, fontSize: 22, fontWeight: '700', color: '#173b1b'}, subtitle: {marginTop: 5, marginBottom: 24, fontSize: 15, color: '#5f6b60'}, message: {marginTop: 16, textAlign: 'center', color: '#555'}, button: {marginTop: 22, paddingHorizontal: 28, paddingVertical: 12, borderRadius: 7, backgroundColor: '#1b5e20'}, buttonText: {color: '#fff', fontWeight: '700'}, alertStrip: {backgroundColor: '#D32F2F', paddingHorizontal: 10, paddingTop: 8, paddingBottom: 7, maxHeight: 190}, alertHeading: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 5}, alertHeadingText: {color: '#fff', fontSize: 12, fontWeight: '800', letterSpacing: 0.6}, alertCount: {color: '#FFECEC', fontSize: 11, fontWeight: '600'}, alertList: {maxHeight: 150}, alertCard: {flexDirection: 'row', alignItems: 'center', backgroundColor: '#FFF2F2', borderRadius: 7, padding: 7, marginBottom: 5}, alertImage: {width: 42, height: 42, borderRadius: 5, marginRight: 8, backgroundColor: '#fff'}, alertCopy: {flex: 1}, alertProduct: {color: '#6F1515', fontSize: 14, fontWeight: '800'}, alertDuration: {color: '#B52020', fontSize: 13, fontWeight: '700', marginTop: 1}, alertMessage: {color: '#7D3A3A', fontSize: 11, marginTop: 2},
});
