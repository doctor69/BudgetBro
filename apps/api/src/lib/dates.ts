/**
 * Date helpers. Everything is a YYYY-MM-DD string in UTC -- budget periods are
 * calendar concepts, so dragging timezones into them only creates off-by-one
 * bugs at month boundaries.
 */
import type { PayScheduleType } from '../types';

export interface Period {
  start: string;
  end: string;
}

const DAY_MS = 86_400_000;

export function toISODate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function parseISODate(iso: string): Date {
  return new Date(`${iso}T00:00:00Z`);
}

export function addDays(iso: string, days: number): string {
  return toISODate(new Date(parseISODate(iso).getTime() + days * DAY_MS));
}

export function daysBetween(fromISO: string, toISO: string): number {
  return Math.round((parseISODate(toISO).getTime() - parseISODate(fromISO).getTime()) / DAY_MS);
}

export function startOfMonth(iso: string): string {
  return `${iso.slice(0, 7)}-01`;
}

export function endOfMonth(iso: string): string {
  const d = parseISODate(iso);
  return toISODate(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)));
}

export function addMonths(iso: string, months: number): string {
  const d = parseISODate(iso);
  const targetMonth = d.getUTCMonth() + months;
  const year = d.getUTCFullYear() + Math.floor(targetMonth / 12);
  const month = ((targetMonth % 12) + 12) % 12;
  // Clamp so 31 Jan + 1 month lands on 28/29 Feb rather than overflowing.
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const day = Math.min(d.getUTCDate(), lastDay);
  return toISODate(new Date(Date.UTC(year, month, day)));
}

/** Number of paychecks in a year, used to annualise a per-paycheck amount. */
export function paychecksPerYear(schedule: PayScheduleType): number {
  switch (schedule) {
    case 'weekly':
      return 52;
    case 'biweekly':
      return 26;
    case 'semimonthly':
      return 24;
    case 'monthly':
      return 12;
  }
}

/**
 * The budget period containing `onISO`, aligned to the user's pay schedule.
 *
 * Weekly/biweekly periods are projected from `anchorISO` (a date a paycheck
 * actually landed) in fixed 7- or 14-day strides, so they stay aligned
 * indefinitely in both directions. Semimonthly splits each month at the 15th.
 * Monthly follows the anchor's day-of-month, falling back to calendar months
 * when the user has not told us when they get paid.
 */
export function payPeriodFor(
  onISO: string,
  schedule: PayScheduleType,
  anchorISO: string | null | undefined,
): Period {
  if (schedule === 'semimonthly') {
    const day = parseISODate(onISO).getUTCDate();
    const first = startOfMonth(onISO);
    return day <= 15
      ? { start: first, end: addDays(`${onISO.slice(0, 7)}-16`, -1) }
      : { start: `${onISO.slice(0, 7)}-16`, end: endOfMonth(onISO) };
  }

  if (schedule === 'monthly') {
    if (!anchorISO) return { start: startOfMonth(onISO), end: endOfMonth(onISO) };
    const anchorDay = parseISODate(anchorISO).getUTCDate();
    // This month's payday, or last month's if we have not reached it yet.
    // Each candidate is clamped from the original anchor day rather than from
    // an already-clamped date, so a 31st anchor survives passing through
    // February instead of drifting to the 28th.
    let start = clampToDay(onISO, anchorDay);
    if (start > onISO) start = clampToDay(addMonths(startOfMonth(onISO), -1), anchorDay);
    const end = addDays(clampToDay(addMonths(startOfMonth(start), 1), anchorDay), -1);
    return { start, end };
  }

  const stride = schedule === 'weekly' ? 7 : 14;
  const anchor = anchorISO ?? startOfMonth(onISO);
  const elapsed = daysBetween(anchor, onISO);
  const start = addDays(anchor, Math.floor(elapsed / stride) * stride);
  return { start, end: addDays(start, stride - 1) };
}

function clampToDay(iso: string, day: number): string {
  const d = parseISODate(iso);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  return `${iso.slice(0, 7)}-${String(Math.min(day, lastDay)).padStart(2, '0')}`;
}

/** The period immediately before the one starting at `period.start`. */
export function previousPeriod(period: Period, schedule: PayScheduleType, anchorISO?: string | null): Period {
  return payPeriodFor(addDays(period.start, -1), schedule, anchorISO);
}
