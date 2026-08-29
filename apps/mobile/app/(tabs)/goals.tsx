import { useCallback, useState } from 'react';
import { Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, type Goal } from '../../src/api';
import { useAuth } from '../../src/auth';
import { useApiData } from '../../src/useApi';
import { Button, Card, EmptyState, ErrorBanner, Loading, TextField } from '../../src/components/ui';
import { colors, formatDate, formatMoney, radius, spacing } from '../../src/theme';

export default function GoalsScreen() {
  const { token } = useAuth();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [target, setTarget] = useState('');
  const [current, setCurrent] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (authToken: string) => (await api.goals(authToken)).goals, []);
  const { data, error, loading, refreshing, refresh } = useApiData<Goal[]>(load);

  const create = async () => {
    const targetAmount = Number(target);
    if (!name.trim()) return setFormError('Give the goal a name.');
    if (!Number.isFinite(targetAmount) || targetAmount <= 0) {
      return setFormError('Enter a target amount greater than zero.');
    }
    const currentAmount = current ? Number(current) : 0;
    if (!Number.isFinite(currentAmount) || currentAmount < 0) {
      return setFormError('Saved so far must be zero or more.');
    }
    if (!token) return;

    setFormError(null);
    setBusy(true);
    try {
      await api.createGoal(token, {
        name: name.trim(),
        target_amount: targetAmount,
        current_amount: currentAmount,
      });
      setName('');
      setTarget('');
      setCurrent('');
      setAdding(false);
      await refresh();
    } catch (caught) {
      setFormError(caught instanceof Error ? caught.message : 'Could not save the goal');
    } finally {
      setBusy(false);
    }
  };

  const addToGoal = async (goal: Goal, amount: number) => {
    if (!token) return;
    await api.updateGoal(token, goal.id, {
      current_amount: Math.max(0, goal.current_amount + amount),
    });
    await refresh();
  };

  const remove = (goal: Goal) => {
    Alert.alert('Delete goal', `Delete "${goal.name}"? This cannot be undone.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          if (!token) return;
          await api.deleteGoal(token, goal.id);
          await refresh();
        },
      },
    ]);
  };

  if (loading && !data) return <Loading label="Loading your goals…" />;

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.accent} />
        }
      >
        <ErrorBanner message={error} />

        {data && data.length === 0 && !adding ? (
          <Card>
            <EmptyState
              title="No goals yet"
              body="Give your savings a destination — an emergency fund, a trip, a debt payoff date."
              action={<Button title="Add a goal" onPress={() => setAdding(true)} />}
            />
          </Card>
        ) : null}

        {data?.map((goal) => (
          <Card key={goal.id}>
            <View style={styles.goalHeader}>
              <View style={styles.goalTitleBlock}>
                <Text style={styles.goalName}>{goal.name}</Text>
                {goal.target_date ? (
                  <Text style={styles.goalDate}>by {formatDate(goal.target_date)}</Text>
                ) : null}
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Delete ${goal.name}`}
                onPress={() => remove(goal)}
              >
                <Text style={styles.delete}>Delete</Text>
              </Pressable>
            </View>

            <View style={styles.track}>
              <View style={[styles.fill, { width: `${Math.min(100, goal.progress)}%` }]} />
            </View>

            <View style={styles.goalNumbers}>
              <Text style={styles.goalAmount}>
                {formatMoney(goal.current_amount, { cents: false })}
                <Text style={styles.goalTarget}>
                  {' '}
                  of {formatMoney(goal.target_amount, { cents: false })}
                </Text>
              </Text>
              <Text style={styles.goalProgress}>{goal.progress.toFixed(0)}%</Text>
            </View>

            <View style={styles.quickAdd}>
              {[25, 50, 100].map((amount) => (
                <Pressable
                  key={amount}
                  accessibilityRole="button"
                  onPress={() => addToGoal(goal, amount)}
                  style={({ pressed }) => [styles.quickAddButton, pressed && styles.pressed]}
                >
                  <Text style={styles.quickAddText}>+{formatMoney(amount, { cents: false })}</Text>
                </Pressable>
              ))}
            </View>
          </Card>
        ))}

        {adding ? (
          <Card>
            <ErrorBanner message={formError} />
            <TextField label="Goal name" value={name} onChangeText={setName} placeholder="Emergency fund" />
            <TextField
              label="Target amount"
              value={target}
              onChangeText={setTarget}
              keyboardType="decimal-pad"
              placeholder="5000"
            />
            <TextField
              label="Saved so far (optional)"
              value={current}
              onChangeText={setCurrent}
              keyboardType="decimal-pad"
              placeholder="0"
            />
            <View style={styles.formActions}>
              <View style={styles.formAction}>
                <Button title="Cancel" variant="secondary" onPress={() => setAdding(false)} />
              </View>
              <View style={styles.formAction}>
                <Button title="Save goal" onPress={create} loading={busy} />
              </View>
            </View>
          </Card>
        ) : data && data.length > 0 ? (
          <Button title="Add a goal" variant="secondary" onPress={() => setAdding(true)} />
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.md, gap: spacing.md, paddingBottom: spacing.xl },
  goalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  goalTitleBlock: { flex: 1 },
  goalName: { color: colors.text, fontSize: 17, fontWeight: '700' },
  goalDate: { color: colors.textMuted, fontSize: 13, marginTop: 2 },
  delete: { color: colors.danger, fontSize: 13 },
  track: {
    height: 10,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.sm,
    marginTop: spacing.md,
    overflow: 'hidden',
  },
  fill: { height: '100%', backgroundColor: colors.accent, borderRadius: radius.sm },
  goalNumbers: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: spacing.sm,
  },
  goalAmount: { color: colors.text, fontSize: 15, fontWeight: '600' },
  goalTarget: { color: colors.textMuted, fontWeight: '400' },
  goalProgress: { color: colors.accent, fontSize: 15, fontWeight: '700' },
  quickAdd: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md },
  quickAddButton: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingVertical: 10,
    alignItems: 'center',
    backgroundColor: colors.surfaceAlt,
  },
  quickAddText: { color: colors.text, fontSize: 14, fontWeight: '600' },
  pressed: { opacity: 0.7 },
  formActions: { flexDirection: 'row', gap: spacing.sm },
  formAction: { flex: 1 },
});
