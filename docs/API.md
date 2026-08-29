# API reference

Base URL is your Worker's URL. Every route except `/health` and the two auth
entry points needs `Authorization: Bearer <jwt>`.

Errors are always shaped:

```json
{ "error": { "code": "email_taken", "message": "An account with that email already exists" } }
```

## Auth

### `POST /auth/signup`

```json
{ "email": "you@example.com", "password": "<verifier>", "pay_schedule_type": "biweekly",
  "pay_amount": 2000, "pay_anchor_date": "2026-03-06" }
```

`password` is the client-derived verifier, not the raw password — see
[AUTH.md](AUTH.md). Everything after `password` is optional.

→ `201 { "token": "...", "user": { "id", "email" } }`

### `POST /auth/login`

`{ "email", "password" }` → `200 { "token", "user" }`.
Wrong password and unknown email return the identical 401.

### `POST /auth/logout`

Revokes the presented token. → `{ "ok": true }`

### `GET /auth/me` · `PATCH /auth/me`

Reads or updates the profile. PATCH accepts any of `pay_schedule_type`
(`weekly` | `biweekly` | `semimonthly` | `monthly`), `pay_amount`,
`pay_anchor_date`. → `{ "user": {...} }`

## Plaid

### `POST /plaid/link-token`

`{ "item_id": "itm_..." }` — optional; supplying it puts Link into update mode
to repair an institution that needs re-authentication.

→ `{ "link_token": "link-production-...", "expiration": "..." }`

### `POST /plaid/exchange-token`

`{ "public_token": "public-..." }`. Stores the access token encrypted, records
the institution, and starts the first sync in the background.

→ `201 { "item": { "id", "institution_name", "status" }, "sync": "started" }`

### `GET /plaid/items`

Linked institutions with `status`, `last_synced_at` and `last_sync_error`.

### `POST /plaid/items/:id/sync` · `POST /plaid/sync`

Pulls new transactions for one institution, or all of them. Returns per-item
counts:

```json
{ "results": [ { "itemId", "added", "modified", "removed", "aiCategorized", "status" } ] }
```

### `DELETE /plaid/items/:id`

Removes the Item at Plaid and deletes its accounts and transactions locally.
Local deletion happens even if Plaid's call fails, so a dead link never gets
stuck.

## Accounts

### `GET /accounts`

```json
{ "accounts": [ { "id", "name", "mask", "type", "current_balance",
                  "institution_name", "item_status" } ],
  "net_worth": 4200.5 }
```

`net_worth` subtracts credit and loan balances rather than adding them.

## Transactions

### `GET /transactions`

| Query | Meaning |
|---|---|
| `category` | `needs` \| `wants` \| `debt_savings` |
| `uncategorized=true` | the review queue; returned oldest-first |
| `account_id` | one account |
| `start`, `end` | `YYYY-MM-DD`, inclusive |
| `search` | substring of merchant or description |
| `pending=false` | settled transactions only |
| `include_transfers=true` | internal transfers, hidden by default |
| `limit`, `offset` | pagination; limit caps at 200 |

### `PATCH /transactions/:id`

```json
{ "category_assigned": "wants", "create_rule": "true" }
```

The swipe action. Marks the transaction `categorized_by: "user"`, which
protects it from being overwritten by later syncs. `create_rule` additionally
saves a keyword rule for that merchant, at a priority above every built-in.

### `GET /transactions/uncategorized/count`

→ `{ "count": 7 }` — the badge on the review tab.

## Budget

### `GET /budget/summary?date=YYYY-MM-DD`

The pay period containing `date` (default today).

```json
{ "summary": {
  "period": { "start", "end", "days_total", "days_remaining" },
  "income": { "expected": 4000, "actual": 4000 },
  "targets": { "needs": 2000, "wants": 1200, "debt_savings": 800 },
  "spent":   { "needs": 1200, "wants": 500,  "debt_savings": 300 },
  "remaining": { "needs": 800, "wants": 700, "debt_savings": 500 },
  "percent_of_income": { "needs": 30, "wants": 12.5, "debt_savings": 7.5 },
  "uncategorized": { "count": 3, "amount": 91.2 },
  "safe_to_spend": 700,
  "safe_to_spend_per_day": 35,
  "targets_source": "default_50_30_20"
} }
```

Notes on the numbers:

- **`expected` income** is `pay_amount` scaled to the period length, or what
  actually arrived if no paycheck amount is set.
- **Targets** are 50/30/20 of expected income unless overridden.
- **Spend sums signed amounts**, so refunds reduce the category they came from.
- **`safe_to_spend`** is the Wants budget remaining — the discretionary money
  left before the plan breaks. It goes negative when overspent.

### `GET /budget/previous`

The same shape for the preceding period.

### `PUT /budget/targets`

```json
{ "period_start": "2026-03-05", "needs_target": 2500,
  "wants_target": 900, "debt_savings_target": 600 }
```

Overrides the split for one period only. Returns the recomputed summary.

## Goals

- `GET /goals` — each goal with computed `progress` (percent) and `remaining`
- `POST /goals` — `{ name, target_amount, current_amount?, target_date? }`
- `PATCH /goals/:id` — any of those fields
- `DELETE /goals/:id`

## Insights

### `GET /insights?refresh=true`

Up to 12 stored summaries, newest first. `refresh=true` generates the current
week on demand instead of waiting for Monday's cron; if generation fails the
stored insights are returned with a `note` rather than an error.

```json
{ "insights": [ { "id", "period", "period_start", "period_end",
                  "summary", "highlights": ["..."], "created_at" } ] }
```

## Scheduled jobs

| Cron (UTC) | Job |
|---|---|
| `0 8 * * *` | Sync every active institution, categorize new transactions |
| `0 9 * * 1` | Write the weekly insight for every user with a linked bank |

Both are defined in `wrangler.toml` and dispatched in `src/index.ts`. A failing
institution is logged and skipped; it never stops the rest of the run.
