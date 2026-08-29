import { describe, expect, it } from 'vitest';
import { addDays, addMonths, endOfMonth, payPeriodFor, paychecksPerYear } from '../src/lib/dates';

describe('payPeriodFor', () => {
  it('projects biweekly periods forwards from the anchor paycheck', () => {
    // 2026-03-10 is 11 days after the anchor, so it is still the first period.
    expect(payPeriodFor('2026-03-10', 'biweekly', '2026-02-27')).toEqual({
      start: '2026-02-27',
      end: '2026-03-12',
    });
  });

  it('projects biweekly periods backwards from the anchor', () => {
    expect(payPeriodFor('2026-02-20', 'biweekly', '2026-02-27')).toEqual({
      start: '2026-02-13',
      end: '2026-02-26',
    });
  });

  it('keeps weekly periods exactly seven days long', () => {
    const period = payPeriodFor('2026-05-06', 'weekly', '2026-01-02');
    expect(addDays(period.start, 6)).toBe(period.end);
  });

  it('splits semimonthly periods at the 15th', () => {
    expect(payPeriodFor('2026-04-03', 'semimonthly', null)).toEqual({
      start: '2026-04-01',
      end: '2026-04-15',
    });
    expect(payPeriodFor('2026-04-16', 'semimonthly', null)).toEqual({
      start: '2026-04-16',
      end: '2026-04-30',
    });
  });

  it('falls back to calendar months when monthly has no anchor', () => {
    expect(payPeriodFor('2026-02-17', 'monthly', null)).toEqual({
      start: '2026-02-01',
      end: '2026-02-28',
    });
  });

  it('follows the anchor day-of-month for monthly schedules', () => {
    expect(payPeriodFor('2026-06-20', 'monthly', '2026-01-15')).toEqual({
      start: '2026-06-15',
      end: '2026-07-14',
    });
    // Before this month's payday, so we are still in last month's period.
    expect(payPeriodFor('2026-06-10', 'monthly', '2026-01-15')).toEqual({
      start: '2026-05-15',
      end: '2026-06-14',
    });
  });

  it('clamps a 31st anchor into short months', () => {
    const period = payPeriodFor('2026-02-15', 'monthly', '2026-01-31');
    expect(period.start).toBe('2026-01-31');
    expect(period.end).toBe('2026-02-27');
  });

  it('produces contiguous, non-overlapping periods', () => {
    let period = payPeriodFor('2026-01-05', 'biweekly', '2026-01-02');
    for (let i = 0; i < 12; i++) {
      const next = payPeriodFor(addDays(period.end, 1), 'biweekly', '2026-01-02');
      expect(next.start).toBe(addDays(period.end, 1));
      period = next;
    }
  });
});

describe('date arithmetic', () => {
  it('clamps month addition instead of overflowing', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2024-01-31', 1)).toBe('2024-02-29');
  });

  it('finds the last day of the month', () => {
    expect(endOfMonth('2026-02-10')).toBe('2026-02-28');
    expect(endOfMonth('2026-12-01')).toBe('2026-12-31');
  });

  it('annualises each pay schedule', () => {
    expect(paychecksPerYear('weekly')).toBe(52);
    expect(paychecksPerYear('biweekly')).toBe(26);
    expect(paychecksPerYear('semimonthly')).toBe(24);
    expect(paychecksPerYear('monthly')).toBe(12);
  });
});
