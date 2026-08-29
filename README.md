# BudgetBro

A self-hosted 50/30/20 budgeting app with real bank sync, running entirely on
free tiers. Every transaction lands in **Needs**, **Wants**, or **Debt &
Savings**; the app tells you what is safe to spend for the rest of your pay
period.

| Layer | Service | Free allowance used |
|---|---|---|
| API | Cloudflare Workers | 100k requests/day, no cold starts |
| Database | Cloudflare D1 | 5 GB, 5M reads/day, 100k writes/day |
| Session revocation | Cloudflare KV | written only on logout |
| Scheduled sync | Cloudflare Cron Triggers | 2 crons |
| Bank data | Plaid (Trial) | up to 10 linked institutions, real data |
| AI | Gemini Flash-Lite | 1,500 requests/day |
| App | Expo / React Native | free to build and run |

Nothing here expires into a paid plan. See [docs/COSTS.md](docs/COSTS.md) for
where the ceilings actually are.

## Layout

```
apps/api      Cloudflare Worker: Hono routes, D1 schema, Plaid + Gemini clients
apps/mobile   Expo app: dashboard, swipe review, goals, insights, settings
docs/         Setup, auth design, API reference, cost analysis
```

## Quick start

```bash
npm install

# 1. Create the Cloudflare resources (once).
cd apps/api
npx wrangler d1 create budgetbro          # paste database_id into wrangler.toml
npx wrangler kv namespace create SESSIONS # paste id into wrangler.toml

# 2. Create the schema. Migration 0002 seeds 133 categorization rules,
#    so the app can sort transactions before you configure anything.
npm run db:migrate:local
npm run db:migrate:remote

# 3. Local secrets.
cp .dev.vars.example .dev.vars   # then fill it in

# 4. Run it.
npm run dev        # http://localhost:8787
npm test           # 80 tests, no network access needed
```

Then the app:

```bash
cd apps/mobile
echo "EXPO_PUBLIC_API_URL=http://<your-lan-ip>:8787" > .env   # a phone cannot reach localhost
npm start
```

Full walkthrough, including Plaid and Gemini keys: **[docs/SETUP.md](docs/SETUP.md)**.

## How categorization works

Two passes, cheapest first:

1. **Rules** (`category_rules` in D1). 133 seeded rules map Plaid's personal
   finance categories and common merchants to the three buckets — groceries to
   Needs, restaurants to Wants, student loans to Debt & Savings. A swipe in the
   app can add your own rule, which outranks every built-in one.
2. **Gemini**, only for what the rules could not place, batched and hard-capped
   at 50 transactions per institution per sync so a messy account cannot eat
   the daily quota.

Income and internal transfers are excluded from the split entirely; transfers
into savings or investments count as Debt & Savings.

The full Plaid-category mapping lives in
[`apps/api/scripts/generate-category-rules.mjs`](apps/api/scripts/generate-category-rules.mjs)
— edit it there and add a new migration, since `0002` only runs once per
database.

## Deploying

```bash
cd apps/api
npx wrangler secret put PLAID_CLIENT_ID
npx wrangler secret put PLAID_SECRET
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put JWT_SECRET       # openssl rand -base64 32
npx wrangler secret put ENCRYPTION_KEY   # openssl rand -base64 32
npm run db:migrate:remote
npm run deploy
```

Cron triggers deploy with the Worker: transactions sync at 08:00 UTC daily, and
the weekly insight is written at 09:00 UTC each Monday.

## Documentation

- [docs/SETUP.md](docs/SETUP.md) — Cloudflare, Plaid and Gemini, end to end
- [docs/API.md](docs/API.md) — every endpoint, with request and response shapes
- [docs/AUTH.md](docs/AUTH.md) — why password stretching happens on the client
- [docs/COSTS.md](docs/COSTS.md) — free-tier headroom and what breaks first
