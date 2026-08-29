import { useCallback, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, type Insight } from '../../src/api';
import { useAuth } from '../../src/auth';
import { useApiData } from '../../src/useApi';
import { Button, Card, EmptyState, ErrorBanner, Loading } from '../../src/components/ui';
import { colors, formatDate, spacing } from '../../src/theme';

export default function InsightsScreen() {
  const { token } = useAuth();
  const [generating, setGenerating] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(async (authToken: string) => {
    const response = await api.insights(authToken);
    setNote(response.note ?? null);
    return response.insights;
  }, []);

  const { data, error, loading, refreshing, refresh } = useApiData<Insight[]>(load);

  // The weekly cron writes these on Mondays; this is the "I want it now" path.
  const generate = async () => {
    if (!token) return;
    setGenerating(true);
    try {
      const response = await api.insights(token, true);
      setNote(response.note ?? null);
      await refresh();
    } catch (caught) {
      setNote(caught instanceof Error ? caught.message : 'Could not generate an insight');
    } finally {
      setGenerating(false);
    }
  };

  if (loading && !data) return <Loading label="Loading your insights…" />;

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.accent} />
        }
      >
        <ErrorBanner message={error} />
        {note ? <Text style={styles.note}>{note}</Text> : null}

        {data && data.length === 0 ? (
          <Card>
            <EmptyState
              title="No insights yet"
              body="BudgetBro writes a summary of your spending every Monday. Generate this week's early if you cannot wait."
              action={
                <Button title="Generate now" onPress={generate} loading={generating} />
              }
            />
          </Card>
        ) : null}

        {data?.map((insight) => (
          <Card key={insight.id}>
            <Text style={styles.period}>
              {formatDate(insight.period_start)} – {formatDate(insight.period_end)}
            </Text>
            <Text style={styles.summary}>{insight.summary}</Text>
            {insight.highlights.length > 0 ? (
              <View style={styles.highlights}>
                {insight.highlights.map((highlight, index) => (
                  <View key={index} style={styles.highlightRow}>
                    <Text style={styles.bullet}>•</Text>
                    <Text style={styles.highlight}>{highlight}</Text>
                  </View>
                ))}
              </View>
            ) : null}
          </Card>
        ))}

        {data && data.length > 0 ? (
          <Button
            title="Generate this week's insight"
            variant="secondary"
            onPress={generate}
            loading={generating}
          />
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.md, gap: spacing.md, paddingBottom: spacing.xl },
  note: { color: colors.textMuted, fontSize: 13 },
  period: {
    color: colors.textMuted,
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  summary: { color: colors.text, fontSize: 16, lineHeight: 24, marginTop: spacing.sm },
  highlights: { marginTop: spacing.md, gap: spacing.xs },
  highlightRow: { flexDirection: 'row', gap: spacing.sm },
  bullet: { color: colors.accent, fontSize: 15, lineHeight: 21 },
  highlight: { color: colors.textMuted, fontSize: 14, lineHeight: 21, flex: 1 },
});
