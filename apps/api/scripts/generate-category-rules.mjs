// Generates migrations/0002_seed_category_rules.sql from the mapping below.
// Run with: node scripts/generate-category-rules.mjs
// Adding rules later means a NEW migration -- 0002 only runs once per database.
//
// The mapping is the answer to the spec's open question:
// "Plaid personal finance category taxonomy -> Needs/Wants/Debt-Savings".
// Anything deliberately left out of this list falls through to the Gemini
// classifier at sync time, which is where the genuinely ambiguous categories
// (superstores, misc services) belong.
import { writeFileSync } from 'node:fs';

const NEEDS = 'needs', WANTS = 'wants', DEBT = 'debt_savings';

// Plaid personal_finance_category.detailed -> bucket. Priority 40.
const detailed = {
  // Housing & utilities are needs across the board.
  RENT_AND_UTILITIES_RENT: NEEDS,
  RENT_AND_UTILITIES_GAS_AND_ELECTRICITY: NEEDS,
  RENT_AND_UTILITIES_WATER: NEEDS,
  RENT_AND_UTILITIES_SEWAGE_AND_WASTE_MANAGEMENT: NEEDS,
  RENT_AND_UTILITIES_TELEPHONE: NEEDS,
  RENT_AND_UTILITIES_INTERNET_AND_CABLE: NEEDS,
  RENT_AND_UTILITIES_OTHER_UTILITIES: NEEDS,

  // A mortgage payment replaces rent, so it is shelter (a need) rather than
  // discretionary debt paydown. Every other loan payment is debt_savings.
  LOAN_PAYMENTS_MORTGAGE_PAYMENT: NEEDS,
  LOAN_PAYMENTS_CAR_PAYMENT: DEBT,
  LOAN_PAYMENTS_CREDIT_CARD_PAYMENT: DEBT,
  LOAN_PAYMENTS_PERSONAL_LOAN_PAYMENT: DEBT,
  LOAN_PAYMENTS_STUDENT_LOAN_PAYMENT: DEBT,
  LOAN_PAYMENTS_OTHER_PAYMENT: DEBT,

  // Groceries feed you; restaurants entertain you.
  FOOD_AND_DRINK_GROCERIES: NEEDS,
  FOOD_AND_DRINK_RESTAURANT: WANTS,
  FOOD_AND_DRINK_FAST_FOOD: WANTS,
  FOOD_AND_DRINK_COFFEE: WANTS,
  FOOD_AND_DRINK_BEER_WINE_AND_LIQUOR: WANTS,
  FOOD_AND_DRINK_VENDING_MACHINES: WANTS,
  FOOD_AND_DRINK_OTHER_FOOD_AND_DRINK: WANTS,

  // Getting to work is a need; the convenience version of it is a want.
  TRANSPORTATION_GAS: NEEDS,
  TRANSPORTATION_PUBLIC_TRANSIT: NEEDS,
  TRANSPORTATION_PARKING: NEEDS,
  TRANSPORTATION_TOLLS: NEEDS,
  TRANSPORTATION_TAXIS_AND_RIDE_SHARES: WANTS,
  TRANSPORTATION_BIKES_AND_SCOOTERS: WANTS,
  TRANSPORTATION_OTHER_TRANSPORTATION: NEEDS,

  GENERAL_SERVICES_INSURANCE: NEEDS,
  GENERAL_SERVICES_EDUCATION: NEEDS,
  GENERAL_SERVICES_CHILDCARE: NEEDS,
  GENERAL_SERVICES_ACCOUNTING_AND_FINANCIAL_PLANNING: NEEDS,
  GENERAL_SERVICES_AUTOMOTIVE: NEEDS,
  GENERAL_SERVICES_CONSULTING_AND_LEGAL: NEEDS,
  GENERAL_SERVICES_POSTAGE_AND_SHIPPING: NEEDS,
  GENERAL_SERVICES_STORAGE: WANTS,

  PERSONAL_CARE_LAUNDRY_AND_DRY_CLEANING: NEEDS,
  PERSONAL_CARE_HAIR_AND_BEAUTY: WANTS,
  PERSONAL_CARE_GYMS_AND_FITNESS_CENTERS: WANTS,
  PERSONAL_CARE_OTHER_PERSONAL_CARE: WANTS,

  HOME_IMPROVEMENT_SECURITY: NEEDS,
  HOME_IMPROVEMENT_REPAIR_AND_MAINTENANCE: NEEDS,
  HOME_IMPROVEMENT_FURNITURE: WANTS,
  HOME_IMPROVEMENT_HARDWARE: WANTS,
  HOME_IMPROVEMENT_OTHER_HOME_IMPROVEMENT: WANTS,

  GOVERNMENT_AND_NON_PROFIT_TAX_PAYMENT: NEEDS,
  GOVERNMENT_AND_NON_PROFIT_GOVERNMENT_DEPARTMENTS_AND_AGENCIES: NEEDS,
  GOVERNMENT_AND_NON_PROFIT_DONATIONS: WANTS,

  GENERAL_MERCHANDISE_PET_SUPPLIES: NEEDS,
  GENERAL_MERCHANDISE_CLOTHING_AND_ACCESSORIES: WANTS,
  GENERAL_MERCHANDISE_ELECTRONICS: WANTS,
  GENERAL_MERCHANDISE_SPORTING_GOODS: WANTS,
  GENERAL_MERCHANDISE_BOOKSTORES_AND_NEWSSTANDS: WANTS,
  GENERAL_MERCHANDISE_GIFTS_AND_NOVELTIES: WANTS,
  GENERAL_MERCHANDISE_OFFICE_SUPPLIES: WANTS,
  GENERAL_MERCHANDISE_ONLINE_MARKETPLACES: WANTS,
  GENERAL_MERCHANDISE_TOBACCO_AND_VAPE: WANTS,
  GENERAL_MERCHANDISE_CONVENIENCE_STORES: WANTS,
  GENERAL_MERCHANDISE_DISCOUNT_STORES: WANTS,

  // Money the user moved into savings or investments counts as the
  // "20" of 50/30/20; plain account transfers are handled as transfers.
  TRANSFER_OUT_SAVINGS: DEBT,
  TRANSFER_OUT_INVESTMENT_AND_RETIREMENT_FUNDS: DEBT,
};

// Plaid personal_finance_category.primary -> bucket. Priority 60, used only
// when no detailed rule matched. Deliberately omitted: GENERAL_MERCHANDISE and
// GENERAL_SERVICES (too broad to guess), plus INCOME/TRANSFER_* which are
// excluded from the budget entirely.
const primary = {
  RENT_AND_UTILITIES: NEEDS,
  MEDICAL: NEEDS,
  BANK_FEES: NEEDS,
  TRANSPORTATION: NEEDS,
  LOAN_PAYMENTS: DEBT,
  ENTERTAINMENT: WANTS,
  TRAVEL: WANTS,
  FOOD_AND_DRINK: WANTS,
  PERSONAL_CARE: WANTS,
  HOME_IMPROVEMENT: WANTS,
  GOVERNMENT_AND_NON_PROFIT: WANTS,
};

// Merchant-name substrings, matched case-insensitively. Priority 20, so a
// recognised merchant beats whatever category Plaid guessed.
const keyword = {
  // Subscriptions and streaming are the classic "wants" leak.
  NETFLIX: WANTS, SPOTIFY: WANTS, HULU: WANTS, DISNEY: WANTS, 'HBO MAX': WANTS,
  MAX: WANTS, PARAMOUNT: WANTS, PEACOCK: WANTS, 'APPLE TV': WANTS,
  'YOUTUBE PREMIUM': WANTS, AUDIBLE: WANTS, TWITCH: WANTS, PATREON: WANTS,
  STEAM: WANTS, PLAYSTATION: WANTS, XBOX: WANTS, NINTENDO: WANTS,
  DOORDASH: WANTS, UBEREATS: WANTS, 'UBER EATS': WANTS, GRUBHUB: WANTS,
  INSTACART: NEEDS, STARBUCKS: WANTS, DUNKIN: WANTS, CHIPOTLE: WANTS,
  // Groceries.
  KROGER: NEEDS, SAFEWAY: NEEDS, ALDI: NEEDS, PUBLIX: NEEDS, WEGMANS: NEEDS,
  'WHOLE FOODS': NEEDS, TRADER: NEEDS, 'FOOD LION': NEEDS, HEB: NEEDS,
  // Utilities, telecom and insurance.
  COMCAST: NEEDS, XFINITY: NEEDS, VERIZON: NEEDS, 'AT&T': NEEDS, 'T-MOBILE': NEEDS,
  SPECTRUM: NEEDS, GEICO: NEEDS, 'STATE FARM': NEEDS, PROGRESSIVE: NEEDS,
  ALLSTATE: NEEDS,
  // Brokerages and savings destinations.
  VANGUARD: DEBT, FIDELITY: DEBT, SCHWAB: DEBT, BETTERMENT: DEBT,
  WEALTHFRONT: DEBT, ACORNS: DEBT, ROBINHOOD: DEBT, COINBASE: DEBT,
  'ALLY BANK': DEBT, 'MARCUS BY GOLDMAN': DEBT,
  // Lenders.
  NAVIENT: DEBT, NELNET: DEBT, MOHELA: DEBT, SOFI: DEBT, 'GREAT LAKES': DEBT,
  // Pharmacies / health.
  CVS: NEEDS, WALGREENS: NEEDS, 'RITE AID': NEEDS,
};

const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
const rows = [];
const push = (type, pattern, cat, priority) =>
  rows.push(`  (${q(`builtin_${type}_${pattern}`.toLowerCase().replace(/[^a-z0-9_]+/g, '_'))}, ${q(type)}, ${q(pattern)}, ${q(cat)}, ${priority}, NULL)`);

for (const [k, v] of Object.entries(keyword)) push('keyword', k, v, 20);
for (const [k, v] of Object.entries(detailed)) push('pfc', k, v, 40);
for (const [k, v] of Object.entries(primary)) push('pfc', k, v, 60);

const sql = `-- Generated by scripts/generate-category-rules.mjs -- do not edit by hand.
-- Built-in Plaid-category and merchant rules for the 50/30/20 split.
-- Safe to re-run: rows are keyed by (match_type, pattern, user_id).
INSERT OR IGNORE INTO category_rules (id, match_type, pattern, category_assigned, priority, user_id) VALUES
${rows.join(',\n')};
`;
writeFileSync(new URL('../migrations/0002_seed_category_rules.sql', import.meta.url), sql);
console.log(`wrote ${rows.length} rules`);
