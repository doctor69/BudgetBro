/**
 * Plaid REST client.
 *
 * The official plaid-node SDK is built on axios and Node streams, neither of
 * which belong in a Worker bundle. The five endpoints we need are plain JSON
 * POSTs, so we call them directly.
 */
import { upstreamError } from '../lib/errors';
import type { Env } from '../types';

export interface PlaidAccount {
  account_id: string;
  name: string;
  official_name?: string | null;
  mask?: string | null;
  type?: string | null;
  subtype?: string | null;
  balances: {
    current?: number | null;
    available?: number | null;
    iso_currency_code?: string | null;
  };
}

export interface PlaidTransaction {
  transaction_id: string;
  account_id: string;
  amount: number;
  iso_currency_code?: string | null;
  date: string;
  name?: string | null;
  merchant_name?: string | null;
  pending: boolean;
  personal_finance_category?: { primary?: string | null; detailed?: string | null } | null;
}

export interface TransactionsSyncPage {
  added: PlaidTransaction[];
  modified: PlaidTransaction[];
  removed: { transaction_id: string }[];
  next_cursor: string;
  has_more: boolean;
}

const PLAID_HOSTS: Record<string, string> = {
  sandbox: 'https://sandbox.plaid.com',
  development: 'https://development.plaid.com',
  production: 'https://production.plaid.com',
};

export class PlaidClient {
  constructor(
    private readonly clientId: string,
    private readonly secret: string,
    private readonly env: string,
  ) {}

  static fromEnv(env: Env): PlaidClient {
    return new PlaidClient(env.PLAID_CLIENT_ID, env.PLAID_SECRET, env.PLAID_ENV || 'production');
  }

  private get host(): string {
    return PLAID_HOSTS[this.env] ?? PLAID_HOSTS.production!;
  }

  private async post<T>(path: string, body: Record<string, unknown>): Promise<T> {
    const response = await fetch(`${this.host}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'PLAID-CLIENT-ID': this.clientId,
        'PLAID-SECRET': this.secret,
      },
      body: JSON.stringify(body),
    });

    const text = await response.text();
    let payload: unknown;
    try {
      payload = text ? JSON.parse(text) : {};
    } catch {
      throw upstreamError(`Plaid returned a non-JSON response for ${path}`, 'plaid_error');
    }

    if (!response.ok) {
      const err = payload as { error_code?: string; error_message?: string };
      throw new PlaidApiError(
        err.error_code ?? 'PLAID_ERROR',
        err.error_message ?? `Plaid ${path} failed with ${response.status}`,
      );
    }
    return payload as T;
  }

  createLinkToken(input: {
    userId: string;
    /** Set when re-authenticating an existing Item after ITEM_LOGIN_REQUIRED. */
    accessToken?: string;
    webhookUrl?: string;
    redirectUri?: string;
  }): Promise<{ link_token: string; expiration: string }> {
    return this.post('/link/token/create', {
      client_name: 'BudgetBro',
      language: 'en',
      country_codes: ['US'],
      user: { client_user_id: input.userId },
      // Update mode (an access_token without products) re-authorises an Item;
      // a fresh link needs the transactions product.
      ...(input.accessToken
        ? { access_token: input.accessToken }
        : { products: ['transactions'] }),
      ...(input.webhookUrl ? { webhook: input.webhookUrl } : {}),
      ...(input.redirectUri ? { redirect_uri: input.redirectUri } : {}),
    });
  }

  exchangePublicToken(publicToken: string): Promise<{ access_token: string; item_id: string }> {
    return this.post('/item/public_token/exchange', { public_token: publicToken });
  }

  getAccounts(accessToken: string): Promise<{
    accounts: PlaidAccount[];
    item: { item_id: string; institution_id?: string | null };
  }> {
    return this.post('/accounts/get', { access_token: accessToken });
  }

  getInstitution(institutionId: string): Promise<{ institution: { name: string } }> {
    return this.post('/institutions/get_by_id', {
      institution_id: institutionId,
      country_codes: ['US'],
    });
  }

  syncTransactions(accessToken: string, cursor: string | null): Promise<TransactionsSyncPage> {
    return this.post('/transactions/sync', {
      access_token: accessToken,
      ...(cursor ? { cursor } : {}),
      count: 500,
    });
  }

  removeItem(accessToken: string): Promise<{ request_id: string }> {
    return this.post('/item/remove', { access_token: accessToken });
  }
}

export class PlaidApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'PlaidApiError';
  }

  /** True when the user has to re-run Link to restore the connection. */
  get requiresReauth(): boolean {
    return this.code === 'ITEM_LOGIN_REQUIRED' || this.code === 'PENDING_EXPIRATION';
  }
}
