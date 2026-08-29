/**
 * Plaid Link, run inside a WebView.
 *
 * Plaid's native SDKs need a custom dev client; the documented webview flow
 * works in Expo Go and on both platforms, which keeps the whole project on the
 * free path. Link signals back by navigating to plaidlink:// URLs, which we
 * intercept instead of loading.
 */
import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView, type WebViewNavigation } from 'react-native-webview';
import { api } from '../src/api';
import { useAuth } from '../src/auth';
import { Button, Card, ErrorBanner, Loading } from '../src/components/ui';
import { colors, spacing } from '../src/theme';

const LINK_BASE = 'https://cdn.plaid.com/link/v2/stable/link.html';

export default function LinkScreen() {
  const router = useRouter();
  const { token } = useAuth();
  const [linkToken, setLinkToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exchanging, setExchanging] = useState(false);

  useEffect(() => {
    if (!token) return;
    (async () => {
      try {
        const { link_token } = await api.createLinkToken(token);
        setLinkToken(link_token);
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : 'Could not start Plaid Link');
      }
    })();
  }, [token]);

  const finish = useCallback(
    async (publicToken: string) => {
      if (!token) return;
      setExchanging(true);
      try {
        await api.exchangePublicToken(token, publicToken);
        // The first sync runs server-side after the response; the dashboard
        // picks it up on its next focus.
        router.back();
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : 'Could not finish linking');
        setExchanging(false);
      }
    },
    [token, router],
  );

  /** Returning false stops the WebView from actually navigating. */
  const handleNavigation = useCallback(
    (request: WebViewNavigation): boolean => {
      const url = request.url;
      if (!url.startsWith('plaidlink://')) return true;

      const action = url.replace('plaidlink://', '').split('?')[0];
      const params = new URLSearchParams(url.split('?')[1] ?? '');

      if (action === 'connected') {
        const publicToken = params.get('public_token');
        if (publicToken) void finish(publicToken);
        else setError('Plaid did not return a public token.');
      } else if (action === 'exit') {
        const message = params.get('error_message');
        if (message) setError(message);
        else router.back();
      }
      // 'event' notifications are progress pings; nothing to do with them.
      return false;
    },
    [finish, router],
  );

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.header}>
        <Text style={styles.title}>Link your bank</Text>
        <Pressable accessibilityRole="button" onPress={() => router.back()}>
          <Text style={styles.close}>Close</Text>
        </Pressable>
      </View>

      {error ? (
        <View style={styles.padded}>
          <ErrorBanner message={error} />
          <Card>
            <Text style={styles.body}>
              Plaid could not start. Check that the API has PLAID_CLIENT_ID and PLAID_SECRET set for
              the right environment, then try again.
            </Text>
          </Card>
          <View style={styles.spacer} />
          <Button title="Back" variant="secondary" onPress={() => router.back()} />
        </View>
      ) : exchanging ? (
        <Loading label="Connecting your accounts…" />
      ) : linkToken ? (
        <WebView
          source={{ uri: `${LINK_BASE}?isWebview=true&token=${encodeURIComponent(linkToken)}` }}
          onShouldStartLoadWithRequest={handleNavigation}
          originWhitelist={['https://*', 'plaidlink://*']}
          startInLoadingState
          style={styles.webview}
        />
      ) : (
        <Loading label="Starting Plaid…" />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: spacing.md,
  },
  title: { color: colors.text, fontSize: 18, fontWeight: '700' },
  close: { color: colors.accent, fontSize: 15 },
  webview: { flex: 1, backgroundColor: colors.background },
  padded: { padding: spacing.md },
  body: { color: colors.textMuted, fontSize: 14, lineHeight: 20 },
  spacer: { height: spacing.md },
});
