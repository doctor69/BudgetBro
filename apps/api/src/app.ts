import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { HTTPException } from 'hono/http-exception';
import type { AppBindings } from './types';
import { requireAuth } from './middleware/auth';
import { authRoutes } from './routes/auth';
import { plaidRoutes } from './routes/plaid';
import { accountRoutes } from './routes/accounts';
import { transactionRoutes } from './routes/transactions';
import { budgetRoutes } from './routes/budget';
import { goalRoutes } from './routes/goals';
import { insightRoutes } from './routes/insights';

export function createApp() {
  const app = new Hono<AppBindings>();

  // The Expo app talks to this from a device, and Plaid Link's web fallback
  // runs in a webview, so the API has to be callable cross-origin.
  app.use('*', cors({ origin: '*', allowHeaders: ['Content-Type', 'Authorization'] }));

  app.get('/health', (c) => c.json({ ok: true, service: 'budgetbro-api' }));

  app.route('/auth', authRoutes);
  app.use('/plaid/*', requireAuth);
  app.route('/plaid', plaidRoutes);
  app.use('/accounts/*', requireAuth);
  app.route('/accounts', accountRoutes);
  app.use('/transactions/*', requireAuth);
  app.route('/transactions', transactionRoutes);
  app.use('/budget/*', requireAuth);
  app.route('/budget', budgetRoutes);
  app.use('/goals/*', requireAuth);
  app.route('/goals', goalRoutes);
  app.use('/insights/*', requireAuth);
  app.route('/insights', insightRoutes);

  app.notFound((c) => c.json({ error: { code: 'not_found', message: 'No such route' } }, 404));

  app.onError((error, c) => {
    if (error instanceof HTTPException) {
      return error.getResponse();
    }
    // Anything reaching here is a bug; log it but never leak internals.
    console.error('unhandled error', error);
    return c.json(
      { error: { code: 'internal_error', message: 'Something went wrong' } },
      500,
    );
  });

  return app;
}
