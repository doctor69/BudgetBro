# Staying at $0

Every service here has a permanent free tier, not a trial. This is where the
ceilings actually are and which one you would hit first.

## The allowances

| Service | Free tier | What BudgetBro uses it for |
|---|---|---|
| Workers | 100,000 requests/day, 10ms CPU per request | the whole API |
| D1 | 5 GB, 5M rows read/day, 100k rows written/day | all persistent data |
| KV | 1 GB, 100k reads/day, 1,000 writes/day | revoked session ids |
| Cron Triggers | included | nightly sync, weekly insight |
| Plaid Trial | 10 linked Items, production data | bank sync |
| Gemini Flash-Lite | 1,500 requests/day | ambiguous categories, insights |
| Expo | free | building and running the app |

## Steady-state usage, one user, ten institutions

**Requests.** The nightly cron makes 2–3 Plaid calls per institution, so ~30
outbound calls but only 1 Worker invocation. App usage is the real driver: the
dashboard costs 3 requests, and heavy use lands somewhere around 100/day.
Against 100,000, this is noise.

**D1 writes.** Each synced transaction is one upsert. A typical household
generates 10–30 transactions a day across all accounts, plus ~30 account-balance
upserts. Call it 100 writes/day against an allowance of 100,000.

**D1 reads.** The rule set is 133 rows, read once per institution per sync
(~1,300 rows), plus a few hundred rows per dashboard load. Thousands against
5,000,000.

**KV writes.** One per logout. The allowance is 1,000/day, which is why
sessions are JWTs with a revocation list rather than KV-backed sessions — a
login costs zero KV writes.

**Gemini.** Rules resolve the large majority of transactions. The AI pass is
capped at 2 batches of 25 per institution per sync, so the absolute ceiling is
20 requests/day for 10 institutions, plus 1 insight per user per week. Against
1,500/day there is roughly two orders of magnitude of headroom.

## What breaks first

**The initial backfill, on the day you link everything.** Plaid's first
`/transactions/sync` returns up to two years of history — commonly 2,000–5,000
transactions per institution. Linking all ten on one day means up to ~50,000 D1
writes, which is half the daily allowance in a single afternoon. Link them over
a few days if you are near the limit; steady state afterwards is trivial.

**Plaid's 10-Item cap** is the real product limit. Ten institutions covers most
households, but it is a hard stop on the Trial plan and the reason this is a
personal-use app rather than something you run for other people.

**The 10ms CPU limit** shapes the auth design rather than throughput — it is
why password stretching happens on the client. See [AUTH.md](AUTH.md).

## What would cost money

- More than 10 linked institutions (Plaid's next plan up).
- Serving other users at any real scale — the Workers Paid plan at $5/month
  lifts CPU to 30s and requests to 10M/month, and is the first thing you would
  buy.
- A custom domain, if you want one instead of `*.workers.dev`.

None of these are needed for the app as built.

## Keeping it honest

- The AI cap lives in `apps/api/src/services/sync.ts`
  (`AI_BATCH_SIZE`, `MAX_AI_BATCHES`). Raising it raises Gemini usage
  proportionally.
- Sync pagination stops at `MAX_PAGES` (20 pages × 500 transactions), which
  bounds the worst case of a single run.
- `npx wrangler d1 insights budgetbro --remote` shows real read/write counts if
  you want to check rather than trust this page.
