import { useEffect, useRef, useState } from 'react';
import {
  AppState, BackHandler, Modal, Platform, Pressable, SafeAreaView, ScrollView,
  StyleSheet, Text, TextInput, View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as Updates from 'expo-updates';
import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';
import { WebView } from 'react-native-webview';
import { WEB_APP_HTML, WEB_APP_ORIGIN } from './src/webapp.generated';

const INK = '#2E2A27';
const MUTED = '#70685E';
const YELLOW_SOFT = '#FDF3C7';
const YELLOW = '#F5C518';
const GREEN = '#16834A';
const MODE_KEY = 'ew:device-protection:mode:v1';
const PIN_KEY = 'ew:device-protection:pin:v1';
const PIN_FAIL_KEY = 'ew:device-protection:failed-attempts:v1';
const PIN_BLOCK_KEY = 'ew:device-protection:blocked-until:v1';
const MODES = [
  { id: 'none', title: 'No app lock', detail: 'Open straight into Endo-Warrior.' },
  { id: 'pin', title: 'PIN only', detail: 'Use a private six-digit PIN.' },
  { id: 'biometric', title: 'Biometrics', detail: 'Use fingerprint or face recognition. Device passcode fallback may be offered by Android/iOS.' },
  { id: 'both', title: 'Biometrics + PIN', detail: 'Biometrics for convenience, with your PIN as a fallback.' },
];

async function applyUpdateIfAvailable() {
  if (__DEV__ || !Updates.isEnabled) return;
  try {
    const check = await Updates.checkForUpdateAsync();
    if (check.isAvailable) {
      await Updates.fetchUpdateAsync();
      await Updates.reloadAsync();
    }
  } catch {
    // No network or no update: keep running the bundled version.
  }
}

function ActionButton({ title, onPress, secondary = false, disabled = false }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled}
      style={[styles.button, secondary && styles.secondaryButton, disabled && styles.disabledButton]}
    >
      <Text style={[styles.buttonText, secondary && styles.secondaryButtonText]}>{title}</Text>
    </Pressable>
  );
}

export default function App() {
  const webRef = useRef(null);
  const [canGoBack, setCanGoBack] = useState(false);
  const [ready, setReady] = useState(false);
  const [mode, setMode] = useState('none');
  const [locked, setLocked] = useState(false);
  const [setupRequired, setSetupRequired] = useState(false);
  const [protectionOpen, setProtectionOpen] = useState(false);
  const [selectedMode, setSelectedMode] = useState('none');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [unlockPin, setUnlockPin] = useState('');
  const [error, setError] = useState('');
  const [bioAvailable, setBioAvailable] = useState(false);
  const [bioLabel, setBioLabel] = useState('Biometric authentication');
  const [saving, setSaving] = useState(false);
  const [failedPins, setFailedPins] = useState(0);
  const [cooldownUntil, setCooldownUntil] = useState(0);

  useEffect(() => {
    applyUpdateIfAvailable();
    let alive = true;
    (async () => {
      try {
        const [storedMode, storedFailures, storedBlock] = await Promise.all([
          SecureStore.getItemAsync(MODE_KEY),
          SecureStore.getItemAsync(PIN_FAIL_KEY),
          SecureStore.getItemAsync(PIN_BLOCK_KEY),
        ]);
        const nextMode = storedMode || 'none';
        setFailedPins(Math.min(4, Math.max(0, Number(storedFailures) || 0)));
        setCooldownUntil(Math.max(0, Number(storedBlock) || 0));
        if (!alive) return;
        setMode(nextMode);
        setSelectedMode(nextMode);
        setLocked(nextMode !== 'none');
        setSetupRequired(storedMode === null);
        setProtectionOpen(storedMode === null);
      } catch {
        if (!alive) return;
        setError('Secure device storage is unavailable. Protection settings could not be loaded.');
        setSetupRequired(true);
        setProtectionOpen(true);
      }
      try {
        const hasHardware = await LocalAuthentication.hasHardwareAsync();
        const enrolled = await LocalAuthentication.isEnrolledAsync();
        const types = await LocalAuthentication.supportedAuthenticationTypesAsync();
        if (!alive) return;
        setBioAvailable(hasHardware && enrolled);
        if (types.includes(LocalAuthentication.AuthenticationType.FINGERPRINT)) setBioLabel('Fingerprint');
        else if (types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION)) setBioLabel('Face recognition');
        else if (types.includes(LocalAuthentication.AuthenticationType.IRIS)) setBioLabel('Iris recognition');
      } catch {
        if (alive) setBioAvailable(false);
      }
      if (alive) setReady(true);
    })();
    return () => { alive = false; };
  }, []);

  // Re-lock whenever the app returns from the background. The WebView is unmounted
  // while locked so the health-data interface is not left visible behind the lock screen.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background' && mode !== 'none') {
        setLocked(true);
        setUnlockPin('');
        setError('');
        setCanGoBack(false);
      }
    });
    return () => sub.remove();
  }, [mode]);

  useEffect(() => {
    if (Platform.OS !== 'android') return undefined;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (protectionOpen) return true;
      if (locked) return true;
      if (canGoBack && webRef.current) {
        webRef.current.goBack();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [canGoBack, locked, protectionOpen]);

  async function saveProtection() {
    setError('');
    const needsPin = selectedMode === 'pin' || selectedMode === 'both';
    const needsBiometric = selectedMode === 'biometric' || selectedMode === 'both';
    if (needsPin && !/^\d{6}$/.test(newPin)) {
      setError('Choose a six-digit PIN.');
      return;
    }
    if (needsPin && newPin !== confirmPin) {
      setError('The PIN entries do not match.');
      return;
    }
    if (needsBiometric && !bioAvailable) {
      setError('No enrolled fingerprint or face biometric was detected. Enrol a biometric in your device settings, or choose PIN only.');
      return;
    }
    setSaving(true);
    try {
      if (needsPin) await SecureStore.setItemAsync(PIN_KEY, newPin);
      else await SecureStore.deleteItemAsync(PIN_KEY);
      await SecureStore.setItemAsync(MODE_KEY, selectedMode);
      setMode(selectedMode);
      setLocked(false);
      setSetupRequired(false);
      setProtectionOpen(false);
      setNewPin('');
      setConfirmPin('');
      setUnlockPin('');
      setError('');
      setFailedPins(0);
    } catch {
      setError('Could not save protection settings to the device secure store. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  async function unlockWithBiometrics() {
    setError('');
    try {
      const result = await LocalAuthentication.authenticateAsync({
        promptMessage: 'Unlock Endo-Warrior',
        cancelLabel: 'Cancel',
        fallbackLabel: 'Use device passcode',
        disableDeviceFallback: false,
      });
      if (result.success) {
        setLocked(false);
        setUnlockPin('');
        setFailedPins(0);
      } else if (result.error !== 'user_cancel' && result.error !== 'system_cancel' && result.error !== 'app_cancel') {
        setError('Biometric verification was not completed. Try again or use your PIN.');
      }
    } catch {
      setError('Biometric verification is unavailable. Use your PIN if you configured one.');
    }
  }

  async function unlockWithPin() {
    if (Date.now() < cooldownUntil) {
      setError('Too many attempts. Please wait before trying again.');
      return;
    }
    if (cooldownUntil > 0) {
      await SecureStore.deleteItemAsync(PIN_BLOCK_KEY);
      setCooldownUntil(0);
    }
    if (!/^\d{6}$/.test(unlockPin)) {
      setError('Enter your six-digit PIN.');
      return;
    }
    try {
      const savedPin = await SecureStore.getItemAsync(PIN_KEY);
      if (savedPin && savedPin === unlockPin) {
        await Promise.all([SecureStore.deleteItemAsync(PIN_FAIL_KEY), SecureStore.deleteItemAsync(PIN_BLOCK_KEY)]);
        setLocked(false);
        setUnlockPin('');
        setFailedPins(0);
        setCooldownUntil(0);
        setError('');
        return;
      }
      const nextFailures = failedPins + 1;
      setUnlockPin('');
      if (nextFailures >= 5) {
        const blockedUntil = Date.now() + 30000;
        await Promise.all([
          SecureStore.setItemAsync(PIN_FAIL_KEY, '0'),
          SecureStore.setItemAsync(PIN_BLOCK_KEY, String(blockedUntil)),
        ]);
        setCooldownUntil(blockedUntil);
        setFailedPins(0);
        setError('Five incorrect attempts. App unlock is paused for 30 seconds.');
      } else {
        await SecureStore.setItemAsync(PIN_FAIL_KEY, String(nextFailures));
        setFailedPins(nextFailures);
        setError('Incorrect PIN. Please try again.');
      }
    } catch {
      setError('Could not read the PIN from secure device storage. Restart the app and try again.');
    }
  }

  function openProtectionSettings() {
    setSelectedMode(mode);
    setNewPin('');
    setConfirmPin('');
    setError('');
    setProtectionOpen(true);
  }

  if (!ready) {
    return (
      <SafeAreaView style={styles.safe}>
        <StatusBar style="dark" backgroundColor={YELLOW_SOFT} />
        <View style={styles.center}><Text style={styles.brand}>Endo-Warrior</Text><Text style={styles.muted}>Preparing secure app access…</Text></View>
      </SafeAreaView>
    );
  }

  if (locked) {
    return (
      <SafeAreaView style={styles.safe}>
        <StatusBar style="dark" backgroundColor={YELLOW_SOFT} />
        <View style={styles.lockScreen}>
          <Text style={styles.ribbon}>🎗️</Text>
          <Text style={styles.brand}>Endo-Warrior</Text>
          <Text style={styles.lockTitle}>Your app is locked</Text>
          <Text style={styles.muted}>Verify it is you to view your private information.</Text>
          {(mode === 'biometric' || mode === 'both') && (
            <ActionButton title={bioLabel === 'Biometric authentication' ? 'Unlock with biometrics' : `Unlock with ${bioLabel.toLowerCase()}`} onPress={unlockWithBiometrics} />
          )}
          {(mode === 'pin' || mode === 'both') && (
            <View style={styles.pinArea}>
              {mode === 'both' && <Text style={styles.orText}>OR USE YOUR PIN</Text>}
              <TextInput
                accessibilityLabel="Six-digit app PIN"
                value={unlockPin}
                onChangeText={(v) => setUnlockPin(v.replace(/\D/g, '').slice(0, 6))}
                keyboardType="number-pad"
                secureTextEntry
                maxLength={6}
                placeholder="••••••"
                placeholderTextColor="#9A9187"
                style={styles.pinInput}
                returnKeyType="done"
                onSubmitEditing={unlockWithPin}
              />
              <ActionButton title="Unlock with PIN" onPress={unlockWithPin} secondary={mode === 'both'} />
            </View>
          )}
          {!!error && <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text>}
          <Text style={styles.footnote}>Your PIN is kept in Android Keystore / iOS Keychain through Expo SecureStore. It is not sent to ORIGENTEK.</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar style="dark" backgroundColor={YELLOW_SOFT} />
      <View style={styles.nativeBar}>
        <Text style={styles.nativeBrand}>🎗️ Endo-Warrior</Text>
        <Pressable accessibilityRole="button" onPress={openProtectionSettings} style={styles.securityButton}>
          <Text style={styles.securityButtonText}>App protection</Text>
        </Pressable>
      </View>
      <WebView
        ref={webRef}
        style={styles.web}
        source={{ html: WEB_APP_HTML, baseUrl: WEB_APP_ORIGIN }}
        originWhitelist={[WEB_APP_ORIGIN.replace(/\/$/, ''), 'about:blank']}
        javaScriptEnabled
        domStorageEnabled
        allowFileAccess={false}
        allowFileAccessFromFileURLs={false}
        allowUniversalAccessFromFileURLs={false}
        setSupportMultipleWindows={false}
        onNavigationStateChange={(state) => setCanGoBack(state.canGoBack)}
        onShouldStartLoadWithRequest={(request) =>
          request.url.startsWith(WEB_APP_ORIGIN) || request.url.startsWith('about:blank')
        }
      />
      <ModalProtection
        visible={protectionOpen}
        setupRequired={setupRequired}
        selectedMode={selectedMode}
        setSelectedMode={(value) => { setSelectedMode(value); setError(''); }}
        newPin={newPin}
        setNewPin={setNewPin}
        confirmPin={confirmPin}
        setConfirmPin={setConfirmPin}
        bioAvailable={bioAvailable}
        bioLabel={bioLabel}
        error={error}
        saving={saving}
        onSave={saveProtection}
        onCancel={() => { if (!setupRequired) { setProtectionOpen(false); setError(''); } }}
      />
    </SafeAreaView>
  );
}

function ModalProtection(props) {
  const {
    visible, setupRequired, selectedMode, setSelectedMode, newPin, setNewPin,
    confirmPin, setConfirmPin, bioAvailable, bioLabel, error, saving, onSave, onCancel,
  } = props;
  const needsPin = selectedMode === 'pin' || selectedMode === 'both';
  const needsBiometric = selectedMode === 'biometric' || selectedMode === 'both';
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onCancel}>
      <View style={styles.modalShade}>
        <View style={styles.modalCard}>
          <ScrollView keyboardShouldPersistTaps="handled">
            <Text style={styles.modalEyebrow}>{setupRequired ? 'FIRST-TIME SETUP' : 'PRIVACY & SECURITY'}</Text>
            <Text style={styles.modalTitle}>Protect your app</Text>
            <Text style={styles.muted}>Choose how you want to unlock Endo-Warrior. You can change this preference later using App protection.</Text>
            {MODES.map((item) => (
              <Pressable
                key={item.id}
                accessibilityRole="radio"
                accessibilityState={{ selected: selectedMode === item.id }}
                onPress={() => setSelectedMode(item.id)}
                style={[styles.modeCard, selectedMode === item.id && styles.modeCardSelected]}
              >
                <View style={[styles.radio, selectedMode === item.id && styles.radioSelected]} />
                <View style={styles.modeCopy}>
                  <Text style={styles.modeTitle}>{item.title}</Text>
                  <Text style={styles.modeDetail}>{item.detail}</Text>
                </View>
              </Pressable>
            ))}
            {needsBiometric && (
              <Text style={[styles.statusText, !bioAvailable && styles.error]}>
                {bioAvailable ? `${bioLabel} is available on this device.` : 'Biometrics are not enrolled or supported. Enrol a fingerprint/face in device settings, or choose PIN only.'}
              </Text>
            )}
            {needsPin && (
              <View style={styles.pinSetup}>
                <Text style={styles.fieldLabel}>Create six-digit PIN</Text>
                <TextInput value={newPin} onChangeText={(v) => setNewPin(v.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad" secureTextEntry maxLength={6} placeholder="New six-digit PIN" style={styles.fieldInput} />
                <Text style={styles.fieldLabel}>Confirm PIN</Text>
                <TextInput value={confirmPin} onChangeText={(v) => setConfirmPin(v.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad" secureTextEntry maxLength={6} placeholder="Repeat PIN" style={styles.fieldInput} />
              </View>
            )}
            {!!error && <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text>}
            <ActionButton title={saving ? 'Saving…' : 'Save protection preference'} onPress={onSave} disabled={saving || (needsBiometric && !bioAvailable)} />
            {!setupRequired && <ActionButton title="Cancel" onPress={onCancel} secondary />}
            <Text style={styles.footnote}>This is an app-access lock. It does not yet encrypt journal or health records stored in the WebView database. Keep your Android/iPhone screen lock enabled too.</Text>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: YELLOW_SOFT },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28 },
  lockScreen: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28 },
  ribbon: { fontSize: 42, marginBottom: 12 },
  brand: { color: INK, fontSize: 28, fontWeight: '800', marginBottom: 24 },
  lockTitle: { color: INK, fontSize: 22, fontWeight: '800', marginBottom: 8 },
  muted: { color: MUTED, fontSize: 14, lineHeight: 21, textAlign: 'center', marginBottom: 18 },
  button: { backgroundColor: GREEN, minHeight: 50, paddingHorizontal: 22, borderRadius: 14, alignItems: 'center', justifyContent: 'center', marginTop: 12, width: '100%' },
  buttonText: { color: '#FFFFFF', fontWeight: '800', fontSize: 16 },
  secondaryButton: { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#D7CDBE' },
  secondaryButtonText: { color: INK },
  disabledButton: { opacity: 0.45 },
  pinArea: { width: '100%', alignItems: 'center', marginTop: 18 },
  pinInput: { backgroundColor: '#FFFFFF', borderColor: '#D7CDBE', borderWidth: 1, borderRadius: 14, width: '100%', padding: 16, textAlign: 'center', fontSize: 25, letterSpacing: 12, color: INK, marginBottom: 4 },
  orText: { color: MUTED, fontSize: 11, fontWeight: '800', letterSpacing: 1.5, marginBottom: 8 },
  error: { color: '#B42318', fontSize: 13, lineHeight: 19, marginTop: 12, textAlign: 'center' },
  footnote: { color: MUTED, fontSize: 11, lineHeight: 16, marginTop: 20, textAlign: 'center' },
  nativeBar: { height: 52, paddingHorizontal: 14, backgroundColor: YELLOW_SOFT, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  nativeBrand: { color: INK, fontWeight: '800', fontSize: 16 },
  securityButton: { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E2D5AE', borderRadius: 20, paddingHorizontal: 12, paddingVertical: 8 },
  securityButtonText: { color: INK, fontSize: 12, fontWeight: '800' },
  web: { flex: 1, backgroundColor: YELLOW_SOFT },
  modalShade: { flex: 1, backgroundColor: 'rgba(24,20,16,0.55)', justifyContent: 'flex-end' },
  modalCard: { maxHeight: '92%', backgroundColor: '#FFFDF7', borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 22, paddingBottom: 32 },
  modalEyebrow: { color: GREEN, fontWeight: '800', fontSize: 11, letterSpacing: 1.5, marginBottom: 8 },
  modalTitle: { color: INK, fontSize: 25, fontWeight: '800', marginBottom: 8 },
  modeCard: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: '#E3DCCF', backgroundColor: '#FFFFFF', borderRadius: 14, padding: 13, marginTop: 9 },
  modeCardSelected: { borderColor: GREEN, backgroundColor: '#F0F8F2' },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: '#A79D90', marginRight: 12 },
  radioSelected: { borderColor: GREEN, backgroundColor: GREEN },
  modeCopy: { flex: 1 },
  modeTitle: { color: INK, fontSize: 14, fontWeight: '800', marginBottom: 3 },
  modeDetail: { color: MUTED, fontSize: 12, lineHeight: 17 },
  statusText: { color: GREEN, fontSize: 12, marginTop: 12 },
  pinSetup: { marginTop: 12 },
  fieldLabel: { color: INK, fontSize: 13, fontWeight: '700', marginTop: 9, marginBottom: 6 },
  fieldInput: { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#D7CDBE', borderRadius: 12, padding: 13, color: INK, fontSize: 16 },
});
