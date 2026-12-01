import { useEffect, useRef, useState } from 'react';
import { BackHandler, Platform, SafeAreaView, StyleSheet } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as Updates from 'expo-updates';
import { WebView } from 'react-native-webview';
import { WEB_APP_HTML, WEB_APP_ORIGIN } from './src/webapp.generated';

const INK = '#2E2A27';
const YELLOW_SOFT = '#FDF3C7';

// Over-the-air updates: on launch, fetch and apply a newer JavaScript bundle published with `eas update`.
// Native changes still need a new build. Skipped in development.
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

export default function App() {
  const webRef = useRef(null);
  const [canGoBack, setCanGoBack] = useState(false);

  useEffect(() => {
    applyUpdateIfAvailable();
  }, []);

  // Android back button: move back through the app's screens before leaving it.
  useEffect(() => {
    if (Platform.OS !== 'android') return undefined;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (canGoBack && webRef.current) {
        webRef.current.goBack();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [canGoBack]);

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar style="dark" backgroundColor={YELLOW_SOFT} />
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
          // Only the app's own pages load inside the app. Anything else is refused.
          request.url.startsWith(WEB_APP_ORIGIN) || request.url.startsWith('about:blank')
        }
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: YELLOW_SOFT },
  web: { flex: 1, backgroundColor: YELLOW_SOFT },
});
