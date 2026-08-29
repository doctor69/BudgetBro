/**
 * Gemini client (free tier: 1,500 requests/day, no card).
 *
 * Used for two things only: classifying the transactions our rules could not
 * place, and writing the weekly spending summary. Both callers treat a failure
 * as "no answer" rather than an error -- an AI outage must never block a sync.
 */
import type { Category, Env } from '../types';
import { CATEGORIES } from '../types';

const API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

export interface CategorizationCandidate {
  id: string;
  merchant: string;
  amount: number;
  categoryRaw: string | null;
}

export interface InsightResult {
  summary: string;
  highlights: string[];
}

export class GeminiClient {
  constructor(
    private readonly apiKey: string,
    private readonly model: string,
  ) {}

  static fromEnv(env: Env): GeminiClient {
    return new GeminiClient(env.GEMINI_API_KEY, env.GEMINI_MODEL || 'gemini-2.0-flash-lite');
  }

  get configured(): boolean {
    return Boolean(this.apiKey);
  }

  private async generate(
    prompt: string,
    responseSchema?: Record<string, unknown>,
  ): Promise<string | null> {
    if (!this.configured) return null;
    let response: Response;
    try {
      response = await fetch(`${API_BASE}/${this.model}:generateContent?key=${this.apiKey}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.2,
            maxOutputTokens: 1024,
            ...(responseSchema
              ? { responseMimeType: 'application/json', responseSchema }
              : {}),
          },
        }),
      });
    } catch (error) {
      console.error('gemini: request failed', error);
      return null;
    }

    if (!response.ok) {
      console.error('gemini: HTTP', response.status, (await response.text()).slice(0, 500));
      return null;
    }

    const payload = (await response.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
    };
    const text = payload.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('');
    return text?.trim() || null;
  }

  /**
   * Classifies transactions the rule engine could not place.
   * Returns only the ids Gemini answered for, with a valid category.
   */
  async categorize(candidates: CategorizationCandidate[]): Promise<Map<string, Category>> {
    const out = new Map<string, Category>();
    if (candidates.length === 0) return out;

    const prompt = [
      'You are categorizing bank transactions for a 50/30/20 budget.',
      '',
      'Buckets:',
      '- "needs": unavoidable living costs (housing, utilities, groceries, insurance, medical, commuting, childcare).',
      '- "wants": discretionary spending (restaurants, entertainment, travel, hobbies, subscriptions, shopping).',
      '- "debt_savings": debt paydown beyond a mortgage, plus transfers into savings or investments.',
      '',
      'Answer with one object per transaction, using the exact id given.',
      '',
      'Transactions:',
      ...candidates.map(
        (t) =>
          `- id=${t.id} | merchant=${t.merchant || 'unknown'} | amount=${t.amount.toFixed(2)} | plaid_category=${t.categoryRaw ?? 'none'}`,
      ),
    ].join('\n');

    const raw = await this.generate(prompt, {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          id: { type: 'STRING' },
          category: { type: 'STRING', enum: CATEGORIES },
        },
        required: ['id', 'category'],
      },
    });
    if (!raw) return out;

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      console.error('gemini: categorization response was not JSON');
      return out;
    }
    if (!Array.isArray(parsed)) return out;

    const known = new Set(candidates.map((candidate) => candidate.id));
    for (const entry of parsed) {
      const { id, category } = (entry ?? {}) as { id?: unknown; category?: unknown };
      if (typeof id !== 'string' || !known.has(id)) continue;
      if (typeof category !== 'string' || !CATEGORIES.includes(category as Category)) continue;
      out.set(id, category as Category);
    }
    return out;
  }

  /** Writes the natural-language summary shown on the insights screen. */
  async summarize(input: {
    periodLabel: string;
    income: number;
    totals: Record<Category, number>;
    targets: Record<Category, number>;
    topMerchants: { merchant: string; amount: number; category: Category }[];
    goals: { name: string; current: number; target: number }[];
  }): Promise<InsightResult | null> {
    const money = (value: number) => `$${value.toFixed(2)}`;
    const prompt = [
      'You are a blunt but supportive budgeting coach. Write a short review of',
      `the user's ${input.periodLabel} spending against a 50/30/20 plan.`,
      '',
      `Income this period: ${money(input.income)}`,
      `Needs: ${money(input.totals.needs)} (target ${money(input.targets.needs)})`,
      `Wants: ${money(input.totals.wants)} (target ${money(input.targets.wants)})`,
      `Debt/savings: ${money(input.totals.debt_savings)} (target ${money(input.targets.debt_savings)})`,
      '',
      'Biggest merchants:',
      ...input.topMerchants.map((m) => `- ${m.merchant}: ${money(m.amount)} (${m.category})`),
      ...(input.goals.length
        ? [
            '',
            'Savings goals:',
            ...input.goals.map((g) => `- ${g.name}: ${money(g.current)} of ${money(g.target)}`),
          ]
        : []),
      '',
      'Rules: 2-4 sentences in the summary, second person, name real numbers,',
      'no preamble, no markdown. Then 2-4 highlights, each under 100 characters,',
      'each either a specific win or a specific thing to fix next period.',
    ].join('\n');

    const raw = await this.generate(prompt, {
      type: 'OBJECT',
      properties: {
        summary: { type: 'STRING' },
        highlights: { type: 'ARRAY', items: { type: 'STRING' } },
      },
      required: ['summary', 'highlights'],
    });
    if (!raw) return null;

    try {
      const parsed = JSON.parse(raw) as { summary?: unknown; highlights?: unknown };
      if (typeof parsed.summary !== 'string' || !parsed.summary.trim()) return null;
      const highlights = Array.isArray(parsed.highlights)
        ? parsed.highlights.filter((h): h is string => typeof h === 'string')
        : [];
      return { summary: parsed.summary.trim(), highlights };
    } catch {
      console.error('gemini: insight response was not JSON');
      return null;
    }
  }
}
