import { Hono } from 'hono';
import type { AppBindings } from '../types';
import { decryptSecret, encryptSecret, randomId } from '../lib/crypto';
import { badRequest, notFound, upstreamError } from '../lib/errors';
import { optional, parse, readJson, str } from '../lib/validate';
import { PlaidApiError, PlaidClient } from '../services/plaid';
import { loadSyncableItems, syncItem, type PlaidItemRow } from '../services/sync';

export const plaidRoutes = new Hono<AppBindings>();

const ITEM_COLUMNS = `id, user_id, plaid_item_id, access_token_encrypted, institution_name, sync_cursor`;

/**
 * Creates a Link token for the in-app Plaid Link flow. Passing `item_id`
 * switches Link into update mode to repair an item that needs re-auth.
 */
plaidRoutes.post('/link-token', async (c) => {
  const body = parse(await readJson(c.req.raw).catch(() => ({})), {
    item_id: optional(str({ max: 100 })),
    redirect_uri: optional(str({ max: 500 })),
  });

  let accessToken: string | undefined;
  if (body.item_id) {
    const item = await c.env.DB.prepare(
      'SELECT access_token_encrypted FROM plaid_items WHERE id = ?1 AND user_id = ?2',
    )
      .bind(body.item_id, c.get('user').id)
      .first<{ access_token_encrypted: string }>();
    if (!item) throw notFound('No such linked institution');
    accessToken = await decryptSecret(item.access_token_encrypted, c.env.ENCRYPTION_KEY);
  }

  try {
    const token = await PlaidClient.fromEnv(c.env).createLinkToken({
      userId: c.get('user').id,
      accessToken,
      redirectUri: body.redirect_uri,
    });
    return c.json({ link_token: token.link_token, expiration: token.expiration });
  } catch (error) {
    throw toHttpError(error);
  }
});

/** Exchanges the public token Link returns, then kicks off the first sync. */
plaidRoutes.post('/exchange-token', async (c) => {
  const body = parse(await readJson(c.req.raw), {
    public_token: str({ min: 10, max: 200 }),
  });

  const plaid = PlaidClient.fromEnv(c.env);
  let exchanged: { access_token: string; item_id: string };
  try {
    exchanged = await plaid.exchangePublicToken(body.public_token);
  } catch (error) {
    throw toHttpError(error);
  }

  const existing = await c.env.DB.prepare(
    'SELECT id, user_id FROM plaid_items WHERE plaid_item_id = ?1',
  )
    .bind(exchanged.item_id)
    .first<{ id: string; user_id: string }>();
  if (existing && existing.user_id !== c.get('user').id) {
    throw badRequest('That institution is already linked to another account', 'item_taken');
  }

  // Institution lookup is best-effort -- a missing name should not block linking.
  let institutionId: string | null = null;
  let institutionName: string | null = null;
  try {
    const accountsResponse = await plaid.getAccounts(exchanged.access_token);
    institutionId = accountsResponse.item.institution_id ?? null;
    if (institutionId) {
      institutionName = (await plaid.getInstitution(institutionId)).institution.name;
    }
  } catch (error) {
    console.error('plaid: institution lookup failed', error);
  }

  const id = existing?.id ?? randomId('itm');
  const encrypted = await encryptSecret(exchanged.access_token, c.env.ENCRYPTION_KEY);
  await c.env.DB.prepare(
    `INSERT INTO plaid_items (id, user_id, plaid_item_id, access_token_encrypted,
                              institution_id, institution_name, status)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'active')
     ON CONFLICT (plaid_item_id) DO UPDATE SET
       access_token_encrypted = excluded.access_token_encrypted,
       institution_id = excluded.institution_id,
       institution_name = excluded.institution_name,
       status = 'active',
       last_sync_error = NULL`,
  )
    .bind(id, c.get('user').id, exchanged.item_id, encrypted, institutionId, institutionName)
    .run();

  const item = await c.env.DB.prepare(`SELECT ${ITEM_COLUMNS} FROM plaid_items WHERE id = ?1`)
    .bind(id)
    .first<PlaidItemRow>();
  // The first sync can pull two years of history; run it after responding so
  // the app can move straight to the dashboard.
  if (item) c.executionCtx.waitUntil(syncItem(c.env, item).then(() => undefined));

  return c.json(
    { item: { id, institution_name: institutionName, status: 'active' }, sync: 'started' },
    201,
  );
});

plaidRoutes.get('/items', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT id, institution_name, status, last_synced_at, last_sync_error, created_at
       FROM plaid_items WHERE user_id = ?1 ORDER BY created_at DESC`,
  )
    .bind(c.get('user').id)
    .all();
  return c.json({ items: results ?? [] });
});

/** Manual refresh, wired to pull-to-refresh in the app. */
plaidRoutes.post('/items/:id/sync', async (c) => {
  const item = await c.env.DB.prepare(
    `SELECT ${ITEM_COLUMNS} FROM plaid_items WHERE id = ?1 AND user_id = ?2`,
  )
    .bind(c.req.param('id'), c.get('user').id)
    .first<PlaidItemRow>();
  if (!item) throw notFound('No such linked institution');
  return c.json({ result: await syncItem(c.env, item) });
});

/** Syncs every institution the caller has linked. */
plaidRoutes.post('/sync', async (c) => {
  const items = await loadSyncableItems(c.env, c.get('user').id);
  const results = [];
  for (const item of items) results.push(await syncItem(c.env, item));
  return c.json({ results });
});

plaidRoutes.delete('/items/:id', async (c) => {
  const item = await c.env.DB.prepare(
    `SELECT ${ITEM_COLUMNS} FROM plaid_items WHERE id = ?1 AND user_id = ?2`,
  )
    .bind(c.req.param('id'), c.get('user').id)
    .first<PlaidItemRow>();
  if (!item) throw notFound('No such linked institution');

  // Tell Plaid first so we stop being billed for the Item, but delete our rows
  // even if that call fails -- otherwise the user is stuck with a dead link.
  try {
    const accessToken = await decryptSecret(item.access_token_encrypted, c.env.ENCRYPTION_KEY);
    await PlaidClient.fromEnv(c.env).removeItem(accessToken);
  } catch (error) {
    console.error('plaid: item/remove failed, deleting locally anyway', error);
  }

  // Explicit cascade: D1 enforces foreign keys, but deleting children first
  // keeps this correct even if the pragma is ever off for a local replica.
  await c.env.DB.batch([
    c.env.DB.prepare(
      `DELETE FROM transactions WHERE account_id IN
         (SELECT id FROM accounts WHERE plaid_item_id = ?1)`,
    ).bind(item.id),
    c.env.DB.prepare('DELETE FROM accounts WHERE plaid_item_id = ?1').bind(item.id),
    c.env.DB.prepare('DELETE FROM plaid_items WHERE id = ?1').bind(item.id),
  ]);
  return c.json({ ok: true });
});

function toHttpError(error: unknown) {
  if (error instanceof PlaidApiError) {
    return upstreamError(error.message, `plaid_${error.code.toLowerCase()}`);
  }
  return error;
}
