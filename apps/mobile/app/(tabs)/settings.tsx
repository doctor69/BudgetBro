import { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, type LinkedItem, type User } from '../../src/api';
import { useAuth } from '../../src/auth';
import { useApiData } from '../../src/useApi';
import { Button, Card, ErrorBanner, Loading, SectionTitle, TextField } from '../../src/components/ui';
import { colors, formatMoney, radius, spacing } from '../../src/theme';

const SCHEDULES: { value: User['pay_schedule_type']; label: string }[] = [
  { value: 'weekly', label: 'Weekly' },
  { value: 'biweekly', label: 'Every 2 weeks' },
  { value: 'semimonthly', label: 'Twice a month' },
  { value: 'monthly', label: 'Monthly' },
];

export default function SettingsScreen() {
  const router = useRouter();
  const { token, user, signOut, refreshUser } = useAuth();
  const [schedule, setSchedule] = useState<User['pay_schedule_type']>('biweekly');
  const [payAmount, setPayAmount] = useState('');
  const [anchor, setAnchor] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!user) return;
    setSchedule(user.pay_schedule_type);
    setPayAmount(user.pay_amount == null ? '' : String(user.pay_amount));
    setAnchor(user.pay_anchor_date ?? '');
  }, [user]);

  const load = useCallback(async (authToken: string) => (await api.listItems(authToken)).items, []);
  const { data: items, error, loading, refresh } = useApiData<LinkedItem[]>(load);

  const savePaycheck = async () => {
    if (!token) return;
    if (anchor && !/^\d{4}-\d{2}-\d{2}$/.test(anchor)) {
      return setSaveError('Use YYYY-MM-DD for the payday, e.g. 2026-03-06.');
    }
    const amount = payAmount ? Number(payAmount) : undefined;
    if (payAmount && (!Number.isFinite(amount) || (amount as number) < 0)) {
      return setSaveError('Enter a take-home amount of zero or more.');
    }

    setSaveError(null);
    setSaving(true);
    try {
      await api.updateMe(token, {
        pay_schedule_type: schedule,
        ...(amount === undefined ? {} : { pay_amount: amount }),
        ...(anchor ? { pay_anchor_date: anchor } : {}),
      });
      await refreshUser();
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (caught) {
      setSaveError(caught instanceof Error ? caught.message : 'Could not save your settings');
    } finally {
      setSaving(false);
    }
  };

  const unlink = (item: LinkedItem) => {
    Alert.alert(
      'Unlink institution',
      `Remove ${item.institution_name ?? 'this bank'}? Its accounts and transactions are deleted from BudgetBro.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Unlink',
          style: 'destructive',
          onPress: async () => {
            if (!token) return;
            await api.unlinkItem(token, item.id);
            await refresh();
          },
        },
      ],
    );
  };

  if (loading && !items) return <Loading />;

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView contentContainerStyle={styles.content}>
        <ErrorBanner message={error ?? saveError} />

        <View style={styles.section}>
          <SectionTitle>Paycheck</SectionTitle>
          <Card>
            <Text style={styles.help}>
              Budget periods follow your paydays, so the numbers match the money you actually have.
            </Text>

            <Text style={styles.label}>How often are you paid?</Text>
            <View style={styles.chips}>
              {SCHEDULES.map((option) => (
                <Pressable
                  key={option.value}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: schedule === option.value }}
                  onPress={() => setSchedule(option.value)}
                  style={({ pressed }) => [
                    styles.chip,
                    schedule === option.value && styles.chipOn,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={[styles.chipText, schedule === option.value && styles.chipTextOn]}>
                    {option.label}
                  </Text>
                </Pressable>
              ))}
            </View>

            <View style={styles.spacer} />
            <TextField
              label="Take-home per paycheck"
              value={payAmount}
              onChangeText={setPayAmount}
              keyboardType="decimal-pad"
              placeholder="2000"
            />
            <TextField
              label="A recent payday (YYYY-MM-DD)"
              value={anchor}
              onChangeText={setAnchor}
              autoCapitalize="none"
              placeholder="2026-03-06"
            />
            <Button
              title={saved ? 'Saved' : 'Save paycheck settings'}
              onPress={savePaycheck}
              loading={saving}
            />
          </Card>
        </View>

        <View style={styles.section}>
          <SectionTitle>Linked institutions</SectionTitle>
          {items?.length ? (
            <Card>
              {items.map((item, index) => (
                <View key={item.id} style={[styles.itemRow, index > 0 && styles.itemDivider]}>
                  <View style={styles.itemInfo}>
                    <Text style={styles.itemName}>{item.institution_name ?? 'Bank'}</Text>
                    <Text style={styles.itemMeta}>
                      {item.status === 'login_required'
                        ? 'Needs reconnecting'
                        : item.last_synced_at
                          ? `Last synced ${item.last_synced_at}`
                          : 'Not synced yet'}
                    </Text>
                  </View>
                  <Pressable accessibilityRole="button" onPress={() => unlink(item)}>
                    <Text style={styles.unlink}>Unlink</Text>
                  </Pressable>
                </View>
              ))}
            </Card>
          ) : (
            <Card>
              <Text style={styles.help}>No institutions linked yet.</Text>
            </Card>
          )}
          <Button title="Link another bank" variant="secondary" onPress={() => router.push('/link')} />
        </View>

        <View style={styles.section}>
          <SectionTitle>Account</SectionTitle>
          <Card>
            <Text style={styles.email}>{user?.email}</Text>
            {user?.pay_amount != null ? (
              <Text style={styles.help}>
                Expecting {formatMoney(user.pay_amount, { cents: false })} per paycheck.
              </Text>
            ) : null}
          </Card>
          <Button title="Sign out" variant="danger" onPress={signOut} />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.md, gap: spacing.lg, paddingBottom: spacing.xl },
  section: { gap: spacing.sm },
  help: { color: colors.textMuted, fontSize: 14, lineHeight: 20, marginBottom: spacing.md },
  label: { color: colors.textMuted, fontSize: 13, fontWeight: '600', marginBottom: spacing.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: colors.surfaceAlt,
  },
  chipOn: { borderColor: colors.accent, backgroundColor: 'rgba(74,222,128,0.12)' },
  chipText: { color: colors.textMuted, fontSize: 14, fontWeight: '600' },
  chipTextOn: { color: colors.accent },
  pressed: { opacity: 0.7 },
  spacer: { height: spacing.md },
  itemRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: spacing.sm },
  itemDivider: { borderTopWidth: 1, borderTopColor: colors.border },
  itemInfo: { flex: 1 },
  itemName: { color: colors.text, fontSize: 15, fontWeight: '600' },
  itemMeta: { color: colors.textMuted, fontSize: 13, marginTop: 2 },
  unlink: { color: colors.danger, fontSize: 13 },
  email: { color: colors.text, fontSize: 15, fontWeight: '600', marginBottom: spacing.xs },
});
