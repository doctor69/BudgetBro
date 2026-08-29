import { useCallback, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, type Account, type BudgetSummary } from '../../src/api';
import { useAuth } from '../../src/auth';
import { useApiData } from '../../src/useApi';
import { BudgetBars } from '../../src/components/BudgetBars';
import { Button, Card, EmptyState, ErrorBanner, Loading, SectionTitle } from '../../src/components/ui';
import { colors, formatDate, formatMoney, radius, spacing } from '../../src/theme';

interface Dashboard {
  summary: BudgetSummary;
  accounts: Account[];
  netWorth: number;
  toReview: number;
}

export default function BudgetScreen() {
  const router = useRouter();
  const { token } = useAuth();
  const [syncing, setSyncing] = useState(false);

  const load = useCallback(async (authToken: string): Promise<Dashboard> => {
    const [budget, accounts, review] = await Promise.all([
      api.budgetSummary(authToken),
      api.accounts(authToken),
      api.uncategorizedCount(authToken),
    ]);
    return {
      summary: budget.summary,
      accounts: accounts.accounts,
      netWorth: accounts.net_worth,
      toReview: review.count,
    };
  }, []);

  const { data, error, loading, refreshing, refresh } = useApiData(load);

  // Pull-to-refresh only re-reads; this button actually asks Plaid for more.
  const syncNow = async () => {
    if (!token) return;
    setSyncing(true);
    try {
      await api.syncAll(token);
      await refresh();
    } finally {
      setSyncing(false);
    }
  };

  if (loading && !data) return <Loading label="Crunching your numbers…" />;

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.accent} />
        }
      >
        <ErrorBanner message={error} />

        {data && data.accounts.length === 0 ? (
          <Card>
            <EmptyState
              title="Link your first account"
              body="BudgetBro pulls your transactions from your bank and sorts them into Needs, Wants, and Debt & Savings automatically."
              action={<Button title="Link a bank" onPress={() => router.push('/link')} />}
            />
          </Card>
        ) : null}

        {data ? (
          <>
            <Card style={styles.hero}>
              <Text style={styles.heroLabel}>Safe to spend</Text>
              <Text style={[styles.heroValue, data.summary.safe_to_spend < 0 && styles.heroValueOver]}>
                {formatMoney(data.summary.safe_to_spend)}
              </Text>
              <Text style={styles.heroMeta}>
                {formatMoney(data.summary.safe_to_spend_per_day)}/day for{' '}
                {data.summary.period.days_remaining} more{' '}
                {data.summary.period.days_remaining === 1 ? 'day' : 'days'}
              </Text>
              <Text style={styles.heroPeriod}>
                {formatDate(data.summary.period.start)} – {formatDate(data.summary.period.end)}
              </Text>
            </Card>

            <View style={styles.section}>
              <SectionTitle>This period</SectionTitle>
              <Card>
                <BudgetBars summary={data.summary} />
                <View style={styles.incomeRow}>
                  <Text style={styles.incomeLabel}>Income</Text>
                  <Text style={styles.incomeValue}>
                    {formatMoney(data.summary.income.actual, { cents: false })}
                    <Text style={styles.incomeExpected}>
                      {' '}
                      of {formatMoney(data.summary.income.expected, { cents: false })} expected
                    </Text>
                  </Text>
                </View>
              </Card>
            </View>

            {data.toReview > 0 ? (
              <Card style={styles.reviewCard}>
                <Text style={styles.reviewTitle}>
                  {data.toReview} transaction{data.toReview === 1 ? '' : 's'} to review
                </Text>
                <Text style={styles.reviewBody}>
                  We could not place {data.toReview === 1 ? 'it' : 'them'} confidently. Swipe to sort.
                </Text>
                <Button
                  title="Review now"
                  variant="secondary"
                  onPress={() => router.push('/(tabs)/review')}
                />
              </Card>
            ) : null}

            {data.accounts.length > 0 ? (
              <View style={styles.section}>
                <SectionTitle>Accounts</SectionTitle>
                <Card>
                  {data.accounts.map((account, index) => (
                    <View
                      key={account.id}
                      style={[styles.accountRow, index > 0 && styles.accountRowDivider]}
                    >
                      <View style={styles.accountInfo}>
                        <Text style={styles.accountName}>{account.name}</Text>
                        <Text style={styles.accountMeta}>
                          {account.institution_name ?? 'Bank'}
                          {account.mask ? ` ••${account.mask}` : ''}
                        </Text>
                        {account.item_status === 'login_required' ? (
                          <Text style={styles.accountWarning}>Reconnect needed</Text>
                        ) : null}
                      </View>
                      <Text style={styles.accountBalance}>
                        {formatMoney(account.current_balance)}
                      </Text>
                    </View>
                  ))}
                  <View style={styles.netWorthRow}>
                    <Text style={styles.netWorthLabel}>Net worth</Text>
                    <Text style={styles.netWorthValue}>{formatMoney(data.netWorth)}</Text>
                  </View>
                </Card>

                <View style={styles.actions}>
                  <Button
                    title={syncing ? 'Syncing…' : 'Sync now'}
                    variant="secondary"
                    loading={syncing}
                    onPress={syncNow}
                  />
                </View>
              </View>
            ) : null}
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.md, gap: spacing.md, paddingBottom: spacing.xl },
  hero: { alignItems: 'center', paddingVertical: spacing.lg },
  heroLabel: { color: colors.textMuted, fontSize: 13, fontWeight: '600', letterSpacing: 0.8, textTransform: 'uppercase' },
  heroValue: { color: colors.accent, fontSize: 44, fontWeight: '800', marginTop: spacing.xs },
  heroValueOver: { color: colors.danger },
  heroMeta: { color: colors.text, fontSize: 14, marginTop: spacing.xs },
  heroPeriod: { color: colors.textMuted, fontSize: 13, marginTop: spacing.xs },
  section: { gap: spacing.sm },
  incomeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: spacing.md,
    paddingTop: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  incomeLabel: { color: colors.textMuted, fontSize: 14, fontWeight: '600' },
  incomeValue: { color: colors.text, fontSize: 15, fontWeight: '600' },
  incomeExpected: { color: colors.textMuted, fontWeight: '400', fontSize: 13 },
  reviewCard: { gap: spacing.sm, borderColor: colors.warning },
  reviewTitle: { color: colors.text, fontSize: 16, fontWeight: '700' },
  reviewBody: { color: colors.textMuted, fontSize: 14 },
  accountRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: spacing.sm },
  accountRowDivider: { borderTopWidth: 1, borderTopColor: colors.border },
  accountInfo: { flex: 1, paddingRight: spacing.sm },
  accountName: { color: colors.text, fontSize: 15, fontWeight: '600' },
  accountMeta: { color: colors.textMuted, fontSize: 13, marginTop: 2 },
  accountWarning: { color: colors.warning, fontSize: 12, marginTop: 2 },
  accountBalance: { color: colors.text, fontSize: 15, fontWeight: '600' },
  netWorthRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: spacing.sm,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  netWorthLabel: { color: colors.textMuted, fontSize: 14, fontWeight: '600' },
  netWorthValue: { color: colors.text, fontSize: 16, fontWeight: '700' },
  actions: { marginTop: spacing.sm },
  cardRadius: { borderRadius: radius.md },
});
