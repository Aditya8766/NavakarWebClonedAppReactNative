import React, {useEffect, useRef, useState} from 'react';
import {ActivityIndicator, BackHandler, Image, Linking, Platform, SafeAreaView, ScrollView, StatusBar, StyleSheet, Text, TextInput, TouchableOpacity, View} from 'react-native';
import WebView from 'react-native-webview';
import * as Device from 'expo-device';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {getMessaging, requestPermission, hasPermission, getToken, onMessage, onNotificationOpenedApp, getInitialNotification, AuthorizationStatus} from '@react-native-firebase/messaging';

const STORE_URL = 'https://api1.vyaparapp.in/store/NavkarAgenciesFurnitureElectronics';
// Local test build uses the computer LAN address; use a deployed HTTPS API for production.
const API_BASE_URL = Constants.expoConfig?.extra?.alertApiBaseUrl || 'http://10.0.2.2:4000/api';
const StoreWebView: any = WebView;
const permissionIsGranted = (status: number) => status === AuthorizationStatus.AUTHORIZED || status === AuthorizationStatus.PROVISIONAL || status === AuthorizationStatus.EPHEMERAL;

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
  const [registeredMobile, setRegisteredMobile] = useState<string | null>(null);
  const [mobileInput, setMobileInput] = useState('');
  const [registrationBusy, setRegistrationBusy] = useState(false);
  const [registrationError, setRegistrationError] = useState('');
  const [editingMobile, setEditingMobile] = useState(false);

  useEffect(() => { AsyncStorage.getItem('navkar_registered_mobile').then(value => setRegisteredMobile(value)); }, []);

  useEffect(() => {
    if (!registeredMobile) return;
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
          // Keep the mobile registration even when Firebase is unavailable.
        }
        let deviceId = await AsyncStorage.getItem('navkar_device_id');
        if (!deviceId) {
          deviceId = `navkar-${Date.now()}-${Math.random().toString(36).slice(2)}`;
          await AsyncStorage.setItem('navkar_device_id', deviceId);
        }
        if (!cancelled) await fetch(`${API_BASE_URL}/customers/register`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({mobile:registeredMobile,fcmToken,permissionGranted,deviceId,deviceInfo:{platform:Platform.OS,brand:Device.brand,modelName:Device.modelName,osVersion:Device.osVersion}})});
      } catch {
        // Backend registration is retried on the next app launch.
      }
    };
    void syncCustomer();
    try {
      unsubscribe = getMessaging().onTokenRefresh(token => { void syncCustomer(token); });
    } catch {
      // Firebase may be unavailable on a device; the WebView store still works.
    }
    return ()=>{cancelled=true;unsubscribe();};
  }, [registeredMobile]);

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

  const submitRegistration = async () => {
    const mobile = mobileInput.replace(/\D/g, '');
    if (!/^[6-9]\d{9}$/.test(mobile)) { setRegistrationError('Enter a valid 10-digit Indian mobile number.'); return; }
    setRegistrationBusy(true); setRegistrationError('');
    try {
      // Notification permission and backend registration are best effort. The
      // customer should still reach the existing store if either is unavailable.
      let fcmToken: string | null = null;
      try {
        const messagingInstance = getMessaging();
        await requestPermission(messagingInstance);
        if (permissionIsGranted(await hasPermission(messagingInstance))) fcmToken = await getToken(messagingInstance);
      } catch {
        // Continue into the store even if Firebase or notification permission fails.
      }
      let deviceId = await AsyncStorage.getItem('navkar_device_id');
      if (!deviceId) { deviceId = `navkar-${Date.now()}-${Math.random().toString(36).slice(2)}`; await AsyncStorage.setItem('navkar_device_id', deviceId); }
      await AsyncStorage.setItem('navkar_registered_mobile', mobile);
      setRegisteredMobile(mobile); setEditingMobile(false);
    } catch (e) { setRegistrationError(e instanceof Error ? e.message : 'Unable to save this number on the device.'); }
    finally { setRegistrationBusy(false); }
  };

  useEffect(() => {
    if (!registeredMobile) return;
    let unsubscribe = () => {};
    try {
      const messagingInstance = getMessaging();
      unsubscribe = onMessage(messagingInstance, async remoteMessage => {
        await Notifications.scheduleNotificationAsync({content:{title:remoteMessage.notification?.title||'Navkar Agencies',body:remoteMessage.notification?.body||'',data:remoteMessage.data||{}},trigger:null});
      });
      const openMessage = (message: any) => { const deepLink = message?.data?.deepLink; if (typeof deepLink === 'string' && deepLink.startsWith('https://api1.vyaparapp.in/store/')) setUrl(deepLink); };
      onNotificationOpenedApp(messagingInstance, openMessage);
      getInitialNotification(messagingInstance).then(openMessage).catch(()=>undefined);
    } catch {
      // Notification handling must not prevent the WebView from rendering.
    }
    return unsubscribe;
  }, [registeredMobile]);

  if (!registeredMobile || editingMobile) return <SafeAreaView style={styles.screen}>
    <StatusBar barStyle="dark-content" backgroundColor="#fff" />
    <View style={styles.registration}><Image source={require('./assets/navkar_logo.png')} style={styles.logo}/><Text style={styles.title}>Welcome to Navkar Agencies</Text><Text style={styles.subtitle}>Register your mobile number to receive store updates and notifications.</Text>
      <Text style={styles.inputLabel}>Indian mobile number</Text><View style={styles.phoneInput}><Text style={styles.countryCode}>+91</Text><TextInput value={mobileInput} onChangeText={value=>setMobileInput(value.replace(/\D/g,'').slice(0,10))} keyboardType="phone-pad" placeholder="10-digit mobile number" maxLength={10} style={styles.mobileField}/></View>
      {!!registrationError && <Text style={styles.message}>{registrationError}</Text>}
      <TouchableOpacity disabled={registrationBusy} style={styles.button} onPress={submitRegistration}><Text style={styles.buttonText}>{registrationBusy?'Registering…':'Continue'}</Text></TouchableOpacity>
      {registeredMobile && <TouchableOpacity onPress={()=>setEditingMobile(false)}><Text style={styles.keepNumber}>Continue with +91 {registeredMobile}</Text></TouchableOpacity>}
    </View>
  </SafeAreaView>;

  if (error) return <SafeAreaView style={styles.center}><Image source={require('./assets/navkar_logo.png')} style={styles.logo} /><Text style={styles.title}>Navkar Agencies</Text><Text style={styles.message}>Unable to load the store. Check your internet connection.</Text><TouchableOpacity style={styles.button} onPress={() => {setError(false); setLoading(true);}}><Text style={styles.buttonText}>Retry</Text></TouchableOpacity></SafeAreaView>;

  return <SafeAreaView style={styles.screen}>
    <StatusBar barStyle="dark-content" backgroundColor="#ffffff" />
    <View style={styles.accountRow}><Text style={styles.accountText}>+91 {registeredMobile}</Text><TouchableOpacity onPress={()=>{setMobileInput(registeredMobile);setEditingMobile(true);}}><Text style={styles.changeNumber}>Change</Text></TouchableOpacity></View>
    {alerts.length > 0 && <LowStockBanner alerts={alerts} />}
    <StoreWebView ref={webView} source={{uri: url}} javaScriptEnabled domStorageEnabled onLoad={() => setLoading(false)} onLoadEnd={() => setLoading(false)} onNavigationStateChange={(state: {canGoBack: boolean}) => setCanGoBack(state.canGoBack)} onError={() => {setLoading(false); setError(true);}} onHttpError={(event: {nativeEvent: {isForMainFrame?: boolean}}) => {if (event.nativeEvent.isForMainFrame !== false) setError(true);}} />
    {loading && <View style={styles.overlay}><Image source={require('./assets/navkar_logo.png')} style={styles.logo} /><Text style={styles.title}>Navkar Agencies</Text><Text style={styles.subtitle}>Furniture &amp; Electronics</Text><ActivityIndicator size="large" color="#1b5e20" /></View>}
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  registration:{flex:1,justifyContent:'center',padding:28},inputLabel:{fontSize:14,fontWeight:'700',color:'#173b1b',marginTop:20,marginBottom:8},phoneInput:{height:52,borderWidth:1,borderColor:'#cbd6cb',borderRadius:8,flexDirection:'row',alignItems:'center',paddingHorizontal:14},countryCode:{fontSize:16,fontWeight:'700',color:'#173b1b',paddingRight:12,borderRightWidth:1,borderRightColor:'#ddd'},mobileField:{flex:1,paddingHorizontal:12,fontSize:16,color:'#222'},keepNumber:{marginTop:20,textAlign:'center',color:'#1b5e20',fontWeight:'600'},accountRow:{height:34,paddingHorizontal:12,flexDirection:'row',justifyContent:'flex-end',alignItems:'center',gap:10},accountText:{fontSize:11,color:'#666'},changeNumber:{fontSize:12,color:'#1b5e20',fontWeight:'700'},
  screen: {flex: 1, backgroundColor: '#fff'}, center: {flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28, backgroundColor: '#fff'}, overlay: {position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff'}, logo: {width: 150, height: 150, marginBottom: 4}, title: {marginTop: 18, fontSize: 22, fontWeight: '700', color: '#173b1b'}, subtitle: {marginTop: 5, marginBottom: 24, fontSize: 15, color: '#5f6b60'}, message: {marginTop: 16, textAlign: 'center', color: '#555'}, button: {marginTop: 22, paddingHorizontal: 28, paddingVertical: 12, borderRadius: 7, backgroundColor: '#1b5e20'}, buttonText: {color: '#fff', fontWeight: '700'}, alertStrip: {backgroundColor: '#D32F2F', paddingHorizontal: 10, paddingTop: 8, paddingBottom: 7, maxHeight: 190}, alertHeading: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 5}, alertHeadingText: {color: '#fff', fontSize: 12, fontWeight: '800', letterSpacing: 0.6}, alertCount: {color: '#FFECEC', fontSize: 11, fontWeight: '600'}, alertList: {maxHeight: 150}, alertCard: {flexDirection: 'row', alignItems: 'center', backgroundColor: '#FFF2F2', borderRadius: 7, padding: 7, marginBottom: 5}, alertImage: {width: 42, height: 42, borderRadius: 5, marginRight: 8, backgroundColor: '#fff'}, alertCopy: {flex: 1}, alertProduct: {color: '#6F1515', fontSize: 14, fontWeight: '800'}, alertDuration: {color: '#B52020', fontSize: 13, fontWeight: '700', marginTop: 1}, alertMessage: {color: '#7D3A3A', fontSize: 11, marginTop: 2},
});
