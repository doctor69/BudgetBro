import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { applyRules, classify, isIncome, isTransfer, loadRules } from '../src/services/categorize';
import type { PlaidTransaction } from '../src/services/plaid';

function txn(overrides: Partial<PlaidTransaction> = {}): PlaidTransaction {
  return {
    transaction_id: 'tx_1',
    account_id: 'acc_1',
    amount: 25,
    date: '2026-03-01',
    name: 'PURCHASE',
    merchant_name: null,
    pending: false,
    ...overrides,
  };
}

const pfc = (primary: string, detailed: string) => ({
  personal_finance_category: { primary, detailed },
});

describe('built-in rules', () => {
  it('are seeded by the migrations', async () => {
    const rules = await loadRules(env.DB, 'usr_nobody');
    expect(rules.length).toBeGreaterThan(100);
    // Loaded in priority order, so the first match always wins.
    expect(rules.map((r) => r.priority)).toEqual([...rules.map((r) => r.priority)].sort((a, b) => a - b));
  });

  it('maps rent and utilities to needs', async () => {
    const rules = await loadRules(env.DB, 'usr_nobody');
    expect(applyRules(txn(pfc('RENT_AND_UTILITIES', 'RENT_AND_UTILITIES_RENT')), rules)).toBe('needs');
    expect(
      applyRules(txn(pfc('RENT_AND_UTILITIES', 'RENT_AND_UTILITIES_GAS_AND_ELECTRICITY')), rules),
    ).toBe('needs');
  });

  it('splits groceries from restaurants', async () => {
    const rules = await loadRules(env.DB, 'usr_nobody');
    expect(applyRules(txn(pfc('FOOD_AND_DRINK', 'FOOD_AND_DRINK_GROCERIES')), rules)).toBe('needs');
    expect(applyRules(txn(pfc('FOOD_AND_DRINK', 'FOOD_AND_DRINK_RESTAURANT')), rules)).toBe('wants');
  });

  it('treats a mortgage as shelter but other loans as debt paydown', async () => {
    const rules = await loadRules(env.DB, 'usr_nobody');
    expect(applyRules(txn(pfc('LOAN_PAYMENTS', 'LOAN_PAYMENTS_MORTGAGE_PAYMENT')), rules)).toBe('needs');
    expect(applyRules(txn(pfc('LOAN_PAYMENTS', 'LOAN_PAYMENTS_STUDENT_LOAN_PAYMENT')), rules)).toBe(
      'debt_savings',
    );
  });

  it('lets a merchant keyword beat the Plaid category', async () => {
    const rules = await loadRules(env.DB, 'usr_nobody');
    // Plaid files Netflix under general merchandise here; the keyword rule
    // (priority 20) still calls it a want.
    const netflix = txn({
      merchant_name: 'Netflix',
      ...pfc('GENERAL_MERCHANDISE', 'GENERAL_MERCHANDISE_OTHER_GENERAL_MERCHANDISE'),
    });
    expect(applyRules(netflix, rules)).toBe('wants');
  });

  it('matches the merchant name in preference to the raw description', async () => {
    const rules = await loadRules(env.DB, 'usr_nobody');
    // A Kroger purchase whose description still mentions the in-store Starbucks
    // is groceries, not coffee.
    const groceries = txn({ merchant_name: 'Kroger', name: 'KROGER STARBUCKS KIOSK' });
    expect(applyRules(groceries, rules)).toBe('needs');
    // With no merchant name we fall back to the description.
    expect(applyRules(txn({ merchant_name: null, name: 'SQ *STARBUCKS' }), rules)).toBe('wants');
  });

  it('falls back to the primary category when no detailed rule matches', async () => {
    const rules = await loadRules(env.DB, 'usr_nobody');
    expect(applyRules(txn(pfc('MEDICAL', 'MEDICAL_SOMETHING_NEW')), rules)).toBe('needs');
  });

  it('leaves genuinely ambiguous categories for the AI pass', async () => {
    const rules = await loadRules(env.DB, 'usr_nobody');
    expect(
      applyRules(txn(pfc('GENERAL_MERCHANDISE', 'GENERAL_MERCHANDISE_SUPERSTORES')), rules),
    ).toBeNull();
  });

  it('prefers a user rule over every built-in', async () => {
    await env.DB.prepare(
      `INSERT OR IGNORE INTO users (id, email, password_hash) VALUES ('usr_rules', 'r@example.com', 'x')`,
    ).run();
    await env.DB.prepare(
      `INSERT OR REPLACE INTO category_rules (id, match_type, pattern, category_assigned, priority, user_id)
       VALUES ('rule_test', 'keyword', 'NETFLIX', 'needs', 10, 'usr_rules')`,
    ).run();

    const rules = await loadRules(env.DB, 'usr_rules');
    expect(applyRules(txn({ merchant_name: 'NETFLIX.COM' }), rules)).toBe('needs');
    // Other users are unaffected.
    expect(applyRules(txn({ merchant_name: 'NETFLIX.COM' }), await loadRules(env.DB, 'usr_other'))).toBe(
      'wants',
    );
  });
});

describe('income and transfer detection', () => {
  it('treats payroll as income, not spending', () => {
    const paycheck = txn({ amount: -2400, ...pfc('INCOME', 'INCOME_WAGES') });
    expect(isIncome(paycheck)).toBe(true);
    expect(classify(paycheck, []).category).toBeNull();
  });

  it('treats money landing from another account as income', () => {
    expect(isIncome(txn({ amount: -500, ...pfc('TRANSFER_IN', 'TRANSFER_IN_DEPOSIT') }))).toBe(true);
  });

  it('excludes plain account transfers from the budget', () => {
    const transfer = txn({ amount: 300, ...pfc('TRANSFER_OUT', 'TRANSFER_OUT_ACCOUNT_TRANSFER') });
    expect(isTransfer(transfer)).toBe(true);
    expect(classify(transfer, [])).toMatchObject({ isTransfer: true, category: null });
  });

  it('counts a savings transfer as debt_savings rather than a transfer', async () => {
    const rules = await loadRules(env.DB, 'usr_nobody');
    const savings = txn({ amount: 300, ...pfc('TRANSFER_OUT', 'TRANSFER_OUT_SAVINGS') });
    expect(isTransfer(savings)).toBe(false);
    expect(classify(savings, rules).category).toBe('debt_savings');
  });
});
