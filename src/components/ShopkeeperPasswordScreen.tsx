import React, {useState} from 'react';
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
  onContinue: (password: string) => void;
};

export default function ShopkeeperPasswordScreen({busy, error, onContinue}: Props): React.JSX.Element {
  const [password, setPassword] = useState('');

  const submit = () => {
    if (!busy && password.trim()) onContinue(password);
  };

  return (
    <SafeAreaView style={styles.screen}>
      <StatusBar barStyle="dark-content" backgroundColor="#fff" />
      <View style={styles.content}>
        <Image source={require('../../assets/navkar_logo.png')} style={styles.logo} />
        <Text style={styles.brand}>Navkar Agencies</Text>
        <Text style={styles.heading}>Shopkeeper access</Text>
        <Text style={styles.subtitle}>
          Enter the access password provided by the shopkeeper. This step is needed once on this device.
        </Text>
        <Text style={styles.label}>Access password</Text>
        <TextInput
          value={password}
          onChangeText={setPassword}
          placeholder="Enter password"
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="password"
          returnKeyType="go"
          onSubmitEditing={submit}
          editable={!busy}
          style={styles.input}
          accessibilityLabel="Shopkeeper access password"
        />
        {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
        <TouchableOpacity
          disabled={busy || !password.trim()}
          style={[styles.button, (busy || !password.trim()) && styles.buttonDisabled]}
          onPress={submit}
          accessibilityRole="button">
          {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Continue</Text>}
        </TouchableOpacity>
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
  input: {height: 52, borderWidth: 1, borderColor: '#cbd6cb', borderRadius: 8, paddingHorizontal: 14, fontSize: 16, color: '#222'},
  error: {marginTop: 12, color: '#b52020', fontSize: 13},
  button: {height: 50, marginTop: 22, borderRadius: 8, backgroundColor: '#1b5e20', alignItems: 'center', justifyContent: 'center'},
  buttonDisabled: {opacity: 0.55},
  buttonText: {color: '#fff', fontWeight: '700', fontSize: 16},
});
