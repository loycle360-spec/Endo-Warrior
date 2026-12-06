import { useEffect, useRef, useState } from 'react';
import {
  AppState, BackHandler, Modal, Platform, Pressable, ScrollView,
  StyleSheet, Text, TextInput, View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as Updates from 'expo-updates';
import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';
import { checkPinAttempt, isValidPin, needsBiometricsFor, needsPinFor, readPinRetry } from './app-lock.mjs';
import { WEB_APP_HTML, WEB_APP_ORIGIN } from './src/webapp.generated.js';

const INK = '#2E2A27';
const MUTED = '#70685E';
const YELLOW_SOFT = '#FDF3C7';
const GREEN = '#16834A';
const PROTECTION_KEY = 'ew.device-protection.config.v1';
const PIN_RETRY_KEY = 'ew.device-protection.pin-retry.v1';
const MODES = [
  { id: 'none', title: 'No app lock', detail: 'Open straight into Endo-Warrior.' },
  { id: 'pin', title: 'PIN only', detail: 'Use a private six-digit PIN.' },
  { id: 'biometric', title: 'Biometrics', detail: 'Use fingerprint or face recognition. Device passcode fallback may be offered by Android/iOS.' },
  { id: 'both', title: 'Biometrics + PIN', detail: 'Biometrics for convenience, with your PIN as a fallback.' },
];

async function readProtection() {
  const stored = await SecureStore.getItemAsync(PROTECTION_KEY);
  if (stored === null) return null;
  const config = JSON.parse(stored);
  if (!MODES.some(({ id }) => id === config?.mode) ||
      (needsPinFor(config.mode) && !isValidPin(config.pin))) {
    throw new Error('Invalid protection settings');
  }
  return config;
}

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
  return (
    <SafeAreaProvider>
      <ProtectedApp />
    </SafeAreaProvider>
  );
}

function ProtectedApp() {
  const webRef = useRef(null);
  const [canGoBack, setCanGoBack] = useState(false);
  const [ready, setReady] = useState(false);
  const [mode, setMode] = useState('none');
  const [locked, setLocked] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const protection = useRef(null);
  const backgroundGeneration = useRef(0);
  const operationInProgress = useRef(false);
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
  const [unlocking, setUnlocking] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const config = await readProtection();
        if (!alive) return;
        const nextMode = config?.mode ?? 'none';
        protection.current = config;
        setMode(nextMode);
        setSelectedMode(nextMode);
        setLocked(nextMode !== 'none');
        setSetupRequired(config === null);
        setProtectionOpen(config === null);
        setReady(true);
      } catch {
        if (alive) setLoadError(true);
      }
    })();
    return () => { alive = false; };
  }, [loadAttempt]);

  useEffect(() => { void applyUpdateIfAvailable(); }, []);

  useEffect(() => {
    let activeRequest = 0;
    async function refreshBiometrics() {
      const request = ++activeRequest;
      try {
        const [hasHardware, enrolled, types] = await Promise.all([
          LocalAuthentication.hasHardwareAsync(),
          LocalAuthentication.isEnrolledAsync(),
          LocalAuthentication.supportedAuthenticationTypesAsync(),
        ]);
        if (request !== activeRequest) return;
        setBioAvailable(hasHardware && enrolled);
        if (types.includes(LocalAuthentication.AuthenticationType.FINGERPRINT)) setBioLabel('Fingerprint');
        else if (types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION)) setBioLabel('Face recognition');
        else if (types.includes(LocalAuthentication.AuthenticationType.IRIS)) setBioLabel('Iris recognition');
        else setBioLabel('Biometric authentication');
      } catch {
        if (request === activeRequest) setBioAvailable(false);
      }
    }
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refreshBiometrics();
      if (state === 'background') {
        activeRequest += 1;
        setBioAvailable(false);
      }
    });
    void refreshBiometrics();
    return () => { activeRequest += 1; sub.remove(); };
  }, []);

  // Re-lock whenever the app returns from the background. The WebView is unmounted
  // while locked so the health-data interface is not left visible behind the lock screen.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'background') return;
      backgroundGeneration.current += 1;
      if (protection.current && protection.current.mode !== 'none') {
        setLocked(true);
        setUnlockPin('');
        setProtectionOpen(false);
        setNewPin('');
        setConfirmPin('');
        setError('');
        setCanGoBack(false);
      }
    });
    return () => sub.remove();
  }, []);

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
    if (!ready || locked || !protectionOpen || operationInProgress.current) return;
    const generation = backgroundGeneration.current;
    setError('');
    const needsPin = needsPinFor(selectedMode);
    const needsBiometric = needsBiometricsFor(selectedMode);
    if (needsPin && !isValidPin(newPin)) {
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
    operationInProgress.current = true;
    setSaving(true);
    try {
      const config = { mode: selectedMode, pin: needsPin ? newPin : null };
      const previous = protection.current;
      const disabling = config.mode === 'none' && previous && previous.mode !== 'none';
      if (disabling) {
        // The durable record keeps requiring the previous credentials until
        // disablement can commit in the foreground or after authentication.
        const pending = { ...previous, pendingDisable: true };
        await SecureStore.setItemAsync(PROTECTION_KEY, JSON.stringify(pending));
        protection.current = pending;
        if (generation === backgroundGeneration.current) {
          try {
            commitDisablement();
          } catch {
            setLocked(true);
            setProtectionOpen(false);
            setError('Could not turn off app protection. Unlock to retry.');
            return;
          }
        }
      } else {
        await SecureStore.setItemAsync(PROTECTION_KEY, JSON.stringify(config));
        protection.current = config;
        setMode(config.mode);
      }
      if (generation === backgroundGeneration.current) setLocked(false);
      else if (selectedMode !== 'none') setLocked(true);
      setSetupRequired(false);
      setProtectionOpen(false);
      setNewPin('');
      setConfirmPin('');
      setUnlockPin('');
      setError('');
    } catch {
      if (generation === backgroundGeneration.current) {
        setError('Could not save protection settings to the device secure store. Please try again.');
      }
    } finally {
      operationInProgress.current = false;
      setSaving(false);
    }
  }

  function commitDisablement() {
    const config = { mode: 'none', pin: null };
    // Keep the final write in the same JS turn as the lifecycle check.
    SecureStore.setItem(PROTECTION_KEY, JSON.stringify(config));
    protection.current = config;
    setMode(config.mode);
  }

  function finishUnlock(generation) {
    if (generation !== backgroundGeneration.current) return;
    if (protection.current?.pendingDisable === true) {
      try {
        commitDisablement();
      } catch {
        setUnlockPin('');
        setError('Could not turn off app protection. Unlock to retry.');
        return;
      }
    }
    setLocked(false);
    setUnlockPin('');
    setError('');
  }

  async function unlockWithBiometrics() {
    if (!ready || !locked || !needsBiometricsFor(mode) || operationInProgress.current) return;
    const generation = backgroundGeneration.current;
    operationInProgress.current = true;
    setUnlocking(true);
    setError('');
    try {
      const result = await LocalAuthentication.authenticateAsync({
        promptMessage: 'Unlock Endo-Warrior',
        cancelLabel: 'Cancel',
        fallbackLabel: 'Use device passcode',
        disableDeviceFallback: false,
      });
      if (result.success === true) {
        finishUnlock(generation);
      } else if (generation === backgroundGeneration.current &&
          !['user_cancel', 'system_cancel', 'app_cancel'].includes(result.error)) {
        setError('Biometric verification was not completed. Try again or use your PIN.');
      }
    } catch {
      if (generation === backgroundGeneration.current) {
        setError('Biometric verification is unavailable. Use your PIN if you configured one.');
      }
    } finally {
      operationInProgress.current = false;
      setUnlocking(false);
    }
  }

  async function unlockWithPin() {
    const expectedPin = protection.current?.pin;
    if (!ready || !locked || !needsPinFor(mode) || !isValidPin(expectedPin) || operationInProgress.current) return;
    const generation = backgroundGeneration.current;
    operationInProgress.current = true;
    setUnlocking(true);
    const reportError = (message) => {
      if (generation === backgroundGeneration.current) setError(message);
    };
    try {
      const retry = readPinRetry(await SecureStore.getItemAsync(PIN_RETRY_KEY));
      const attempt = checkPinAttempt(retry, unlockPin, expectedPin, Date.now());
      switch (attempt.status) {
        case 'cooldown':
          reportError('Too many attempts. Please wait before trying again.');
          break;
        case 'invalid':
          reportError('Enter your six-digit PIN.');
          break;
        case 'verified':
          await SecureStore.deleteItemAsync(PIN_RETRY_KEY);
          finishUnlock(generation);
          break;
        case 'incorrect':
          await SecureStore.setItemAsync(PIN_RETRY_KEY, JSON.stringify(attempt.retry));
          setUnlockPin('');
          reportError(attempt.retry.blockedUntil
            ? 'Five incorrect attempts. App unlock is paused for 30 seconds.'
            : 'Incorrect PIN. Please try again.');
          break;
      }
    } catch {
      reportError('Could not access PIN verification data in secure device storage. Please try again.');
    } finally {
      operationInProgress.current = false;
      setUnlocking(false);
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
        <StatusBar style="dark" />
        <View style={styles.center}>
          <Text style={styles.brand}>Endo-Warrior</Text>
          {loadError ? (
            <>
              <Text accessibilityLiveRegion="polite" style={styles.error}>Secure device storage is unavailable. Protection settings could not be loaded.</Text>
              <ActionButton title="Retry" onPress={() => {
                setLoadError(false);
                setLoadAttempt((attempt) => attempt + 1);
              }} />
            </>
          ) : <Text style={styles.muted}>Preparing secure app access…</Text>}
        </View>
      </SafeAreaView>
    );
  }

  if (locked) {
    return (
      <SafeAreaView style={styles.safe}>
        <StatusBar style="dark" />
        <View style={styles.lockScreen}>
          <Text style={styles.ribbon}>🎗️</Text>
          <Text style={styles.brand}>Endo-Warrior</Text>
          <Text style={styles.lockTitle}>Your app is locked</Text>
          <Text style={styles.muted}>Verify it is you to view your private information.</Text>
          {needsBiometricsFor(mode) && (
            <ActionButton title={bioLabel === 'Biometric authentication' ? 'Unlock with biometrics' : `Unlock with ${bioLabel.toLowerCase()}`} onPress={unlockWithBiometrics} disabled={unlocking || saving} />
          )}
          {needsPinFor(mode) && (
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
                editable={!unlocking && !saving}
                onSubmitEditing={unlockWithPin}
              />
              <ActionButton title="Unlock with PIN" onPress={unlockWithPin} secondary={mode === 'both'} disabled={unlocking || saving} />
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
      <StatusBar style="dark" />
      {!setupRequired && (<>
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
      </>)}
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
        onCancel={() => { if (!setupRequired && !operationInProgress.current) { setProtectionOpen(false); setError(''); } }}
      />
    </SafeAreaView>
  );
}

function ModalProtection(props) {
  const {
    visible, setupRequired, selectedMode, setSelectedMode, newPin, setNewPin,
    confirmPin, setConfirmPin, bioAvailable, bioLabel, error, saving, onSave, onCancel,
  } = props;
  const needsPin = needsPinFor(selectedMode);
  const needsBiometric = needsBiometricsFor(selectedMode);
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
                disabled={saving}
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
                <TextInput accessibilityLabel="Create six-digit PIN" editable={!saving} value={newPin} onChangeText={(v) => setNewPin(v.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad" secureTextEntry maxLength={6} placeholder="New six-digit PIN" style={styles.fieldInput} />
                <Text style={styles.fieldLabel}>Confirm PIN</Text>
                <TextInput accessibilityLabel="Confirm PIN" editable={!saving} value={confirmPin} onChangeText={(v) => setConfirmPin(v.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad" secureTextEntry maxLength={6} placeholder="Repeat PIN" style={styles.fieldInput} />
              </View>
            )}
            {!!error && <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text>}
            <ActionButton title={saving ? 'Saving…' : 'Save protection preference'} onPress={onSave} disabled={saving || (needsBiometric && !bioAvailable)} />
            {!setupRequired && <ActionButton title="Cancel" onPress={onCancel} secondary disabled={saving} />}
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
