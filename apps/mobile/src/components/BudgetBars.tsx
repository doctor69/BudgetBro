/** The 50/30/20 progress bars shown on the dashboard. */
import { StyleSheet, Text, View } from 'react-native';
import type { BudgetSummary, Category } from '../api';
import { categoryMeta, colors, formatMoney, radius, spacing } from '../theme';

export function BudgetBars({ summary }: { summary: BudgetSummary }) {
  return (
    <View style={{ gap: spacing.md }}>
      {(Object.keys(categoryMeta) as Category[]).map((category) => (
        <BudgetBar key={category} category={category} summary={summary} />
      ))}
    </View>
  );
}

function BudgetBar({ category, summary }: { category: Category; summary: BudgetSummary }) {
  const meta = categoryMeta[category];
  const spent = summary.spent[category];
  const target = summary.targets[category];
  const ratio = target > 0 ? spent / target : 0;
  const over = ratio > 1;

  return (
    <View>
      <View style={styles.row}>
        <View style={styles.labelRow}>
          <View style={[styles.dot, { backgroundColor: meta.color }]} />
          <Text style={styles.label}>{meta.label}</Text>
          <Text style={styles.share}>{meta.share}%</Text>
        </View>
        <Text style={styles.amount}>
          {formatMoney(spent, { cents: false })}
          <Text style={styles.target}> / {formatMoney(target, { cents: false })}</Text>
        </Text>
      </View>

      <View style={styles.track}>
        <View
          style={[
            styles.fill,
            {
              // Clamped so an overspent bar stays inside the track; the colour
              // change is what signals going over.
              width: `${Math.min(100, Math.max(0, ratio * 100))}%`,
              backgroundColor: over ? colors.danger : meta.color,
            },
          ]}
        />
      </View>

      <Text style={[styles.remaining, over && styles.remainingOver]}>
        {over
          ? `${formatMoney(Math.abs(summary.remaining[category]))} over`
          : `${formatMoney(summary.remaining[category])} left`}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  labelRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  dot: { width: 8, height: 8, borderRadius: 4 },
  label: { color: colors.text, fontSize: 15, fontWeight: '600' },
  share: { color: colors.textMuted, fontSize: 12 },
  amount: { color: colors.text, fontSize: 15, fontWeight: '600' },
  target: { color: colors.textMuted, fontWeight: '400' },
  track: {
    height: 8,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.sm,
    marginTop: spacing.xs,
    overflow: 'hidden',
  },
  fill: { height: '100%', borderRadius: radius.sm },
  remaining: { color: colors.textMuted, fontSize: 12, marginTop: spacing.xs },
  remainingOver: { color: colors.danger },
});
