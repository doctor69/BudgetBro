import { createApp } from './app';
import type { Env } from './types';
import { loadSyncableItems, syncItem } from './services/sync';
import { generateWeeklyInsights } from './services/insights';

const app = createApp();

/** Cron expressions from wrangler.toml, matched by their exact strings. */
const NIGHTLY_SYNC = '0 8 * * *';
const WEEKLY_INSIGHTS = '0 9 * * 1';

export default {
  fetch: app.fetch,

  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    if (event.cron === WEEKLY_INSIGHTS) {
      ctx.waitUntil(
        generateWeeklyInsights(env).then((result) =>
          console.log(`weekly insights: ${result.generated} generated, ${result.skipped} skipped`),
        ),
      );
      return;
    }

    if (event.cron === NIGHTLY_SYNC) {
      ctx.waitUntil(runNightlySync(env));
    }
  },
} satisfies ExportedHandler<Env>;

/**
 * Sync every linked institution. Items are processed one at a time: Plaid rate
 * limits per Item anyway, and a serial loop keeps memory flat no matter how
 * many users are on the instance.
 */
async function runNightlySync(env: Env): Promise<void> {
  const items = await loadSyncableItems(env);
  let ok = 0;
  let failed = 0;

  for (const item of items) {
    try {
      const result = await syncItem(env, item);
      if (result.status === 'ok') ok += 1;
      else {
        failed += 1;
        console.warn(`sync: item ${item.id} -> ${result.status}: ${result.error ?? ''}`);
      }
    } catch (error) {
      // One bad Item must not stop the rest of the run.
      failed += 1;
      console.error(`sync: item ${item.id} threw`, error);
    }
  }

  console.log(`nightly sync: ${ok} ok, ${failed} failed, ${items.length} total`);
}
