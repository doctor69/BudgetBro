/**
 * Two-pass categorization: deterministic rules first, Gemini only for what is
 * left. The rule pass handles the overwhelming majority of transactions, which
 * keeps us far inside the free Gemini quota and makes the common case instant.
 */
import type { Category } from '../types';
import type { PlaidTransaction } from './plaid';

export interface CategoryRule {
  match_type: 'pfc' | 'keyword';
  pattern: string;
  category_assigned: Category;
  priority: number;
}

/** Plaid primary categories that never belong in the 50/30/20 split. */
const INCOME_PRIMARIES = new Set(['INCOME']);
const TRANSFER_PRIMARIES = new Set(['TRANSFER_IN', 'TRANSFER_OUT']);
/** ...except these transfer subtypes, which really are savings contributions. */
const SAVINGS_TRANSFERS = new Set([
  'TRANSFER_OUT_SAVINGS',
  'TRANSFER_OUT_INVESTMENT_AND_RETIREMENT_FUNDS',
]);

export interface Classification {
  category: Category | null;
  isIncome: boolean;
  isTransfer: boolean;
}

export function isIncome(transaction: PlaidTransaction): boolean {
  const primary = transaction.personal_finance_category?.primary ?? '';
  if (INCOME_PRIMARIES.has(primary)) return true;
  // Plaid's sign convention: negative means money landed in the account.
  return primary === 'TRANSFER_IN' && transaction.amount < 0;
}

export function isTransfer(transaction: PlaidTransaction): boolean {
  const primary = transaction.personal_finance_category?.primary ?? '';
  const detailed = transaction.personal_finance_category?.detailed ?? '';
  if (SAVINGS_TRANSFERS.has(detailed)) return false;
  return TRANSFER_PRIMARIES.has(primary) && !isIncome(transaction);
}

/**
 * Applies the rule set. Rules are pre-sorted by priority, so the first match
 * wins: user rules (<100) beat merchant keywords (20) beat Plaid's detailed
 * category (40) beat its primary category (60).
 */
export function applyRules(
  transaction: PlaidTransaction,
  rules: CategoryRule[],
): Category | null {
  // Prefer Plaid's cleaned merchant name; fall back to the raw description
  // only when there is no merchant, so a description that happens to mention
  // another brand cannot outvote the real one.
  const haystack = (transaction.merchant_name || transaction.name || '').toUpperCase();
  const primary = transaction.personal_finance_category?.primary ?? '';
  const detailed = transaction.personal_finance_category?.detailed ?? '';

  for (const rule of rules) {
    if (rule.match_type === 'keyword') {
      if (haystack.includes(rule.pattern.toUpperCase())) return rule.category_assigned;
    } else if (rule.pattern === detailed || rule.pattern === primary) {
      return rule.category_assigned;
    }
  }
  return null;
}

export function classify(transaction: PlaidTransaction, rules: CategoryRule[]): Classification {
  if (isIncome(transaction)) return { category: null, isIncome: true, isTransfer: false };
  if (isTransfer(transaction)) return { category: null, isIncome: false, isTransfer: true };
  return { category: applyRules(transaction, rules), isIncome: false, isTransfer: false };
}

/** Loads the built-in rules plus this user's own, already ordered by priority. */
export async function loadRules(db: D1Database, userId: string): Promise<CategoryRule[]> {
  const { results } = await db
    .prepare(
      `SELECT match_type, pattern, category_assigned, priority
         FROM category_rules
        WHERE user_id IS NULL OR user_id = ?1
        ORDER BY priority ASC, length(pattern) DESC`,
    )
    .bind(userId)
    .all<CategoryRule>();
  return results ?? [];
}
