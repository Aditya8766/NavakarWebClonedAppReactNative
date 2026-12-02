import React, {useEffect, useState} from 'react';
import {
  ActivityIndicator,
  Image,
  SafeAreaView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

type Props = {
  busy: boolean;
  error: string;
  initialMobile?: string;
  canCancel?: boolean;
  onCancel?: () => void;
  onContinue: (mobile: string) => void;
};

export default function MobileRegistrationScreen({
  busy,
  error,
  initialMobile = '',
  canCancel = false,
  onCancel,
  onContinue,
}: Props): React.JSX.Element {
  const [mobile, setMobile] = useState(initialMobile);

  useEffect(() => setMobile(initialMobile), [initialMobile]);

  const submit = () => {
    const digits = mobile.replace(/\D/g, '');
    if (!busy && digits.length === 10) onContinue(digits);
  };

  return (
    <SafeAreaView style={styles.screen}>
      <StatusBar barStyle="dark-content" backgroundColor="#fff" />
      <View style={styles.content}>
        <Image source={require('../../assets/navkar_logo.png')} style={styles.logo} />
        <Text style={styles.brand}>Navkar Agencies</Text>
        <Text style={styles.heading}>Your mobile number</Text>
        <Text style={styles.subtitle}>
          Enter your 10-digit Indian mobile number to continue to Furniture &amp; Electronics.
        </Text>
        <Text style={styles.label}>Indian mobile number</Text>
        <View style={styles.phoneInput}>
          <Text style={styles.countryCode}>+91</Text>
          <TextInput
            value={mobile}
            onChangeText={value => setMobile(value.replace(/\D/g, '').slice(0, 10))}
            keyboardType="phone-pad"
            placeholder="10-digit mobile number"
            maxLength={10}
            returnKeyType="done"
            onSubmitEditing={submit}
            editable={!busy}
            style={styles.mobileField}
            accessibilityLabel="10-digit Indian mobile number"
          />
        </View>
        {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
        <TouchableOpacity
          disabled={busy || mobile.length !== 10}
          style={[styles.button, (busy || mobile.length !== 10) && styles.buttonDisabled]}
          onPress={submit}
          accessibilityRole="button">
          {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Continue to store</Text>}
        </TouchableOpacity>
        {canCancel && onCancel ? (
          <TouchableOpacity style={styles.cancelButton} onPress={onCancel} disabled={busy}>
            <Text style={styles.cancelText}>Cancel</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: {flex: 1, backgroundColor: '#fff'},
  content: {flex: 1, justifyContent: 'center', paddingHorizontal: 28},
  logo: {width: 118, height: 118, alignSelf: 'center', marginBottom: 2},
  brand: {textAlign: 'center', color: '#173b1b', fontSize: 21, fontWeight: '800', marginBottom: 30},
  heading: {color: '#202520', fontSize: 22, fontWeight: '700'},
  subtitle: {color: '#657067', fontSize: 14, lineHeight: 21, marginTop: 8},
  label: {fontSize: 14, fontWeight: '700', color: '#173b1b', marginTop: 24, marginBottom: 8},
  phoneInput: {height: 52, borderWidth: 1, borderColor: '#cbd6cb', borderRadius: 8, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14},
  countryCode: {fontSize: 16, fontWeight: '700', color: '#173b1b', paddingRight: 12, borderRightWidth: 1, borderRightColor: '#ddd'},
  mobileField: {flex: 1, paddingHorizontal: 12, fontSize: 16, color: '#222'},
  error: {marginTop: 12, color: '#b52020', fontSize: 13},
  button: {height: 50, marginTop: 22, borderRadius: 8, backgroundColor: '#1b5e20', alignItems: 'center', justifyContent: 'center'},
  buttonDisabled: {opacity: 0.55},
  buttonText: {color: '#fff', fontWeight: '700', fontSize: 16},
  cancelButton: {alignSelf: 'center', padding: 14, marginTop: 5},
  cancelText: {color: '#1b5e20', fontWeight: '700'},
});
