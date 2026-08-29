/** One place for colour and spacing so screens stay visually consistent. */
export const colors = {
  background: '#0B0F14',
  surface: '#151C24',
  surfaceAlt: '#1E2732',
  border: '#27313D',
  text: '#F2F5F8',
  textMuted: '#94A3B2',
  accent: '#4ADE80',
  danger: '#F87171',
  warning: '#FBBF24',
  // One colour per 50/30/20 bucket, reused everywhere a category appears.
  needs: '#60A5FA',
  wants: '#C084FC',
  debt_savings: '#4ADE80',
} as const;

export const categoryMeta = {
  needs: { label: 'Needs', color: colors.needs, share: 50 },
  wants: { label: 'Wants', color: colors.wants, share: 30 },
  debt_savings: { label: 'Debt & Savings', color: colors.debt_savings, share: 20 },
} as const;

export const spacing = { xs: 4, sm: 8, md: 16, lg: 24, xl: 32 } as const;
export const radius = { sm: 8, md: 12, lg: 20 } as const;

export function formatMoney(value: number | null | undefined, options: { cents?: boolean } = {}): string {
  const amount = value ?? 0;
  const sign = amount < 0 ? '-' : '';
  const absolute = Math.abs(amount);
  return `${sign}$${absolute.toLocaleString('en-US', {
    minimumFractionDigits: options.cents === false ? 0 : 2,
    maximumFractionDigits: options.cents === false ? 0 : 2,
  })}`;
}

/** "Mar 4" / "Mar 4, 2025" -- year only when it is not the current one. */
export function formatDate(iso: string): string {
  const date = new Date(`${iso}T00:00:00`);
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}
