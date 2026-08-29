import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, type Category, type Transaction } from '../../src/api';
import { useAuth } from '../../src/auth';
import { useApiData } from '../../src/useApi';
import { SwipeCard } from '../../src/components/SwipeCard';
import { Button, Card, EmptyState, ErrorBanner, Loading } from '../../src/components/ui';
import { categoryMeta, colors, spacing, radius } from '../../src/theme';

const QUEUE_SIZE = 25;

export default function ReviewScreen() {
  const router = useRouter();
  const { token } = useAuth();
  const [index, setIndex] = useState(0);
  const [remember, setRemember] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const load = useCallback(async (authToken: string) => {
    setIndex(0);
    const { transactions } = await api.transactions(authToken, {
      uncategorized: true,
      limit: QUEUE_SIZE,
    });
    return transactions;
  }, []);

  const { data, error, loading, refresh } = useApiData<Transaction[]>(load);
  const queue = data ?? [];
  const current = queue[index];

  const decide = useCallback(
    (transaction: Transaction, category: Category) => {
      if (!token) return;
      // Advance immediately: waiting on the network would stall the swipe.
      setIndex((value) => value + 1);
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      api
        .categorize(token, transaction.id, category, remember)
        .catch(() =>
          setSaveError('One change could not be saved. Pull to refresh and try it again.'),
        );
    },
    [token, remember],
  );

  if (loading && !data) return <Loading label="Loading your review queue…" />;

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.content}>
        <ErrorBanner message={error ?? saveError} />

        {!current ? (
          <Card>
            <EmptyState
              title={queue.length === 0 ? 'Nothing to review' : 'Queue cleared'}
              body={
                queue.length === 0
                  ? 'Every transaction has a category. New ones land here after each sync.'
                  : `You sorted ${queue.length} transaction${queue.length === 1 ? '' : 's'}. Nice work.`
              }
              action={
                <View style={styles.emptyActions}>
                  <Button title="Check for more" variant="secondary" onPress={refresh} />
                  <Button title="Back to budget" onPress={() => router.push('/(tabs)')} />
                </View>
              }
            />
          </Card>
        ) : (
          <>
            <View style={styles.header}>
              <Text style={styles.progress}>
                {index + 1} of {queue.length}
              </Text>
              <Pressable
                accessibilityRole="switch"
                accessibilityState={{ checked: remember }}
                onPress={() => setRemember((value) => !value)}
                style={styles.rememberToggle}
              >
                <View style={[styles.checkbox, remember && styles.checkboxOn]} />
                <Text style={styles.rememberText}>Remember this merchant</Text>
              </Pressable>
            </View>

            {/* Keyed so each transaction gets a fresh card with reset gestures. */}
            <SwipeCard
              key={current.id}
              transaction={current}
              onDecide={(category) => decide(current, category)}
            />

            <Text style={styles.hint}>
              Swipe right for Needs, left for Wants, up for Debt &amp; Savings.
            </Text>

            <View style={styles.buttons}>
              {(Object.keys(categoryMeta) as Category[]).map((category) => (
                <Pressable
                  key={category}
                  accessibilityRole="button"
                  accessibilityLabel={`Categorize as ${categoryMeta[category].label}`}
                  onPress={() => decide(current, category)}
                  style={({ pressed }) => [
                    styles.categoryButton,
                    { borderColor: categoryMeta[category].color },
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={[styles.categoryText, { color: categoryMeta[category].color }]}>
                    {categoryMeta[category].label}
                  </Text>
                </Pressable>
              ))}
            </View>
          </>
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  content: { flex: 1, padding: spacing.md, justifyContent: 'center', gap: spacing.md },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  progress: { color: colors.textMuted, fontSize: 14, fontWeight: '600' },
  rememberToggle: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  checkbox: {
    width: 18,
    height: 18,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceAlt,
  },
  checkboxOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  rememberText: { color: colors.textMuted, fontSize: 13 },
  hint: { color: colors.textMuted, fontSize: 13, textAlign: 'center' },
  buttons: { flexDirection: 'row', gap: spacing.sm },
  categoryButton: {
    flex: 1,
    borderWidth: 1,
    borderRadius: radius.sm,
    paddingVertical: 12,
    alignItems: 'center',
    backgroundColor: colors.surface,
  },
  categoryText: { fontSize: 13, fontWeight: '700', textAlign: 'center' },
  pressed: { opacity: 0.7 },
  emptyActions: { gap: spacing.sm, alignSelf: 'stretch' },
});
