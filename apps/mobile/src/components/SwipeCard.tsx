/**
 * One transaction, swipeable in three directions:
 *   left  -> wants        right -> needs        up -> debt & savings
 * Buttons below the card do the same thing for anyone who cannot swipe.
 */
import { Dimensions, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import type { Category, Transaction } from '../api';
import { categoryMeta, colors, formatDate, formatMoney, radius, spacing } from '../theme';

const SCREEN_WIDTH = Dimensions.get('window').width;
/** How far a drag has to travel before it counts as a decision. */
const SWIPE_THRESHOLD = SCREEN_WIDTH * 0.28;
const VERTICAL_THRESHOLD = 120;

export function SwipeCard({
  transaction,
  onDecide,
}: {
  transaction: Transaction;
  onDecide: (category: Category) => void;
}) {
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);

  const fling = (category: Category, toX: number, toY: number) => {
    'worklet';
    translateX.value = withTiming(toX, { duration: 180 });
    translateY.value = withTiming(toY, { duration: 180 }, () => {
      runOnJS(onDecide)(category);
    });
  };

  const pan = Gesture.Pan()
    .onUpdate((event) => {
      translateX.value = event.translationX;
      translateY.value = event.translationY;
    })
    .onEnd((event) => {
      if (event.translationY < -VERTICAL_THRESHOLD) {
        fling('debt_savings', event.translationX, -SCREEN_WIDTH);
      } else if (event.translationX > SWIPE_THRESHOLD) {
        fling('needs', SCREEN_WIDTH * 1.5, event.translationY);
      } else if (event.translationX < -SWIPE_THRESHOLD) {
        fling('wants', -SCREEN_WIDTH * 1.5, event.translationY);
      } else {
        translateX.value = withSpring(0);
        translateY.value = withSpring(0);
      }
    });

  const cardStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: translateX.value },
      { translateY: translateY.value },
      // A little rotation makes the direction of travel obvious.
      { rotate: `${interpolate(translateX.value, [-SCREEN_WIDTH, SCREEN_WIDTH], [-8, 8])}deg` },
    ],
  }));

  // Each hint fades in as the card travels towards its bucket.
  const needsBadge = useAnimatedStyle(() => ({
    opacity: interpolate(translateX.value, [0, SWIPE_THRESHOLD], [0, 1], 'clamp'),
  }));
  const wantsBadge = useAnimatedStyle(() => ({
    opacity: interpolate(translateX.value, [-SWIPE_THRESHOLD, 0], [1, 0], 'clamp'),
  }));
  const savingsBadge = useAnimatedStyle(() => ({
    opacity: interpolate(translateY.value, [-VERTICAL_THRESHOLD, 0], [1, 0], 'clamp'),
  }));

  return (
    <GestureDetector gesture={pan}>
      <Animated.View style={[styles.card, cardStyle]}>
        <Animated.View style={[styles.badge, styles.badgeRight, needsBadge]}>
          <Text style={[styles.badgeText, { color: categoryMeta.needs.color }]}>NEEDS</Text>
        </Animated.View>
        <Animated.View style={[styles.badge, styles.badgeLeft, wantsBadge]}>
          <Text style={[styles.badgeText, { color: categoryMeta.wants.color }]}>WANTS</Text>
        </Animated.View>
        <Animated.View style={[styles.badge, styles.badgeTop, savingsBadge]}>
          <Text style={[styles.badgeText, { color: categoryMeta.debt_savings.color }]}>
            DEBT / SAVINGS
          </Text>
        </Animated.View>

        <Text style={styles.amount}>{formatMoney(Math.abs(transaction.amount))}</Text>
        <Text style={styles.merchant} numberOfLines={2}>
          {transaction.merchant_name ?? transaction.name ?? 'Unknown merchant'}
        </Text>
        <View style={styles.metaRow}>
          <Text style={styles.meta}>{formatDate(transaction.date)}</Text>
          <Text style={styles.metaDot}>•</Text>
          <Text style={styles.meta} numberOfLines={1}>
            {transaction.account_name}
          </Text>
        </View>
        {transaction.category_raw ? (
          <Text style={styles.rawCategory}>{prettifyCategory(transaction.category_raw)}</Text>
        ) : null}
        {transaction.pending ? <Text style={styles.pending}>Pending</Text> : null}
      </Animated.View>
    </GestureDetector>
  );
}

/** FOOD_AND_DRINK_FAST_FOOD -> "Food and drink · fast food" */
export function prettifyCategory(raw: string): string {
  const words = raw.toLowerCase().split('_');
  const text = words.join(' ').replace(/\band\b/g, 'and');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    minHeight: 260,
    justifyContent: 'center',
    gap: spacing.xs,
  },
  amount: { color: colors.text, fontSize: 40, fontWeight: '800', textAlign: 'center' },
  merchant: {
    color: colors.text,
    fontSize: 20,
    fontWeight: '600',
    textAlign: 'center',
    marginTop: spacing.sm,
  },
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: spacing.xs,
    marginTop: spacing.xs,
  },
  meta: { color: colors.textMuted, fontSize: 14 },
  metaDot: { color: colors.textMuted, fontSize: 14 },
  rawCategory: { color: colors.textMuted, fontSize: 13, textAlign: 'center', marginTop: spacing.xs },
  pending: { color: colors.warning, fontSize: 12, textAlign: 'center', marginTop: spacing.xs },
  badge: {
    position: 'absolute',
    borderWidth: 2,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
  },
  badgeRight: { top: spacing.md, left: spacing.md },
  badgeLeft: { top: spacing.md, right: spacing.md },
  badgeTop: { bottom: spacing.md, alignSelf: 'center' },
  badgeText: { fontSize: 14, fontWeight: '800', letterSpacing: 1 },
});
