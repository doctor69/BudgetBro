# Setup

Roughly 30 minutes end to end, most of it waiting on Plaid's dashboard.

## 1. Prerequisites

- Node 20+
- A Cloudflare account (free)
- A Plaid account (free Trial plan)
- A Google AI Studio API key (free, no card)

```bash
git clone <your fork> budgetbro && cd budgetbro
npm install
```

## 2. Cloudflare resources

```bash
cd apps/api
npx wrangler login
npx wrangler d1 create budgetbro
npx wrangler kv namespace create SESSIONS
```

Both commands print an id. Paste them into `wrangler.toml`, replacing
`REPLACE_WITH_YOUR_D1_DATABASE_ID` and `REPLACE_WITH_YOUR_KV_NAMESPACE_ID`.

Create the schema:

```bash
npm run db:migrate:local    # the local replica wrangler dev uses
npm run db:migrate:remote   # the real database
```

Migration `0001` builds the tables; `0002` seeds the categorization rules.

## 3. Plaid

1. Sign up at [dashboard.plaid.com](https://dashboard.plaid.com) and request
   the **Trial** plan. It gives you production access to real institutions,
   capped at 10 linked Items — enough for personal use.
2. Copy `client_id` and the **production** secret from Team Settings → Keys.
3. Under API → Allowed redirect URIs, nothing is needed for the webview flow
   this app uses.

If you want to try it without a bank first, set `PLAID_ENV=sandbox` in
`wrangler.toml` and use the sandbox secret. Sandbox credentials are
`user_good` / `pass_good`.

## 4. Gemini

Create a key at [aistudio.google.com](https://aistudio.google.com/apikey). The
free tier allows 1,500 requests/day on Flash-Lite, which is far more than this
app needs — see [COSTS.md](COSTS.md).

The app degrades gracefully without a key: rule-based categorization still
runs, ambiguous transactions simply stay in the review queue, and the insights
screen stays empty.

## 5. Secrets

Locally, copy the example file and fill it in:

```bash
cp .dev.vars.example .dev.vars
```

Generate the two you make yourself:

```bash
openssl rand -base64 32   # JWT_SECRET
openssl rand -base64 32   # ENCRYPTION_KEY -- must decode to exactly 32 bytes
```

`ENCRYPTION_KEY` encrypts Plaid access tokens at rest with AES-256-GCM. If you
lose it, every linked institution has to be re-linked; rotating it means
re-encrypting the `plaid_items` rows.

For production, the same values go in as Worker secrets:

```bash
npx wrangler secret put PLAID_CLIENT_ID
npx wrangler secret put PLAID_SECRET
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put JWT_SECRET
npx wrangler secret put ENCRYPTION_KEY
```

## 6. Run the API

```bash
npm run dev      # http://localhost:8787
curl http://localhost:8787/health
```

Deploy when you are ready:

```bash
npm run deploy
```

Wrangler prints your `*.workers.dev` URL. The two cron triggers in
`wrangler.toml` activate on deploy; test them without waiting:

```bash
# with `npm run dev` running
curl "http://localhost:8787/__scheduled?cron=0+8+*+*+*"
```

## 7. Run the app

```bash
cd ../mobile
echo "EXPO_PUBLIC_API_URL=https://budgetbro-api.<you>.workers.dev" > .env
npm start
```

Scan the QR code with Expo Go. Against a local API, use your machine's LAN
address rather than `localhost` — the phone cannot resolve `localhost` to your
laptop.

## 8. First run

1. Create an account.
2. Settings → set how often you are paid, your take-home per paycheck, and a
   recent payday. Budget periods are projected from that date, so the dashboard
   matches the money you actually have.
3. Link a bank. The first sync pulls up to two years of history in the
   background and usually finishes within a minute.
4. Review whatever the rules could not place, then watch the bars on the budget
   tab.

## Troubleshooting

**`D1_ERROR: no such table`** — migrations have not run against the database
you are hitting. `--local` and `--remote` are separate.

**Plaid Link shows a blank screen** — the link token failed to create. Check
the Worker logs (`npx wrangler tail`); usually `PLAID_ENV` does not match the
secret you used.

**Login works locally but not against production** — `JWT_SECRET` differs
between the two, so tokens issued by one are rejected by the other.

**Sign-in feels slow on an older phone** — that is the 200k-iteration PBKDF2
running on device, by design. See [AUTH.md](AUTH.md).

**An institution shows "Reconnect needed"** — Plaid returned
`ITEM_LOGIN_REQUIRED`. Unlink and link it again; a dedicated update-mode flow
is on the roadmap and the API already supports it (`POST /plaid/link-token`
with `item_id`).
