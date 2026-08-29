# Authentication

Resolving the spec's open question: *roll-your-own JWT vs. a library, and how
to hash passwords inside a Worker.*

## The constraint that decides it

Workers on the free plan get **10ms of CPU per request**. A modern password KDF
is deliberately far more expensive than that — OWASP's floor for
PBKDF2-HMAC-SHA256 is 600,000 iterations, which is tens of milliseconds of
pure CPU. Running that server-side means either exceeding the free limit on
every login or hashing so weakly that a stolen database is trivially cracked.

## What BudgetBro does

Split the work: the phone pays the expensive cost, the Worker pays a cheap one.

```
                        client                         server
password ──PBKDF2(200k, salt=email)──> verifier ──PBKDF2(10k, random salt)──> stored hash
```

1. **On device** (`apps/mobile/src/crypto.ts`), the raw password is stretched
   with PBKDF2-SHA256, 200,000 iterations, salted with
   `budgetbro|v1|<lowercased email>`. The result is a 32-byte verifier, base64
   encoded. This takes a few hundred milliseconds and always runs behind a
   spinner.
2. **The verifier is what travels** as the `password` field, over TLS. The raw
   password never leaves the device.
3. **On the server** (`apps/api/src/lib/crypto.ts`), the verifier is salted
   with 16 random bytes and hashed with PBKDF2-SHA256 at 10,000 iterations —
   a few milliseconds, comfortably inside the budget. Stored as
   `pbkdf2$<iterations>$<salt>$<hash>`.

An attacker who steals the database faces the *combined* work: 10,000
iterations to test a verifier, and 200,000 more to get from a candidate
password to that verifier. An attacker who intercepts a verifier gets an
account-specific credential, not a password to try on the user's other sites.

### The trade-off

The verifier is password-equivalent for *this* service: anyone who captures one
in transit can authenticate as that user. TLS is what prevents that, exactly as
it is for a plain password. What this design buys is (a) fitting a real KDF
into a free-tier CPU budget and (b) never handling the user's actual password
server-side.

The cost is that **clients must agree on the derivation**. A client that sends
a raw password produces a different stored hash and will not be able to log in
against an account created by the app. Both test suites pin the same
known-answer vector so the two implementations cannot drift:

```
password "hunter2", email "user@example.com"
  -> WGBOTi4hNKDqaxeDxeG7mo2Ek/h5sL05QppF8mMEDTM=
```

Asserted in `apps/api/test/crypto.test.ts` (WebCrypto) and
`apps/mobile/test/crypto.test.ts` (`@noble/hashes`).

The salt carries a `v1` marker so a future change to the iteration count can be
rolled out per account without locking anyone out.

## Sessions

HS256 JWTs, signed with WebCrypto HMAC in about 40 lines
(`apps/api/src/lib/jwt.ts`). A JWT library would be a dependency, a supply
chain risk and a Workers-compatibility question in exchange for code we use two
functions of.

- 30-day expiry, so the app rarely re-prompts.
- Stored on device in the keychain via `expo-secure-store`, never AsyncStorage.
- Every token carries a `jti`. Logging out writes that id to KV with a TTL
  matching the token's remaining life, and auth middleware rejects anything on
  that list.

Revocation-on-logout rather than sessions-in-KV is what keeps this inside KV's
1,000 writes/day: a login costs zero writes, and only an explicit logout costs
one.

## What is deliberately not here

- **Password reset.** It needs an email provider; nothing in the free tier
  sends mail without a domain. Reset by direct database access for now.
- **Refresh tokens.** A 30-day access token with server-side revocation is a
  reasonable posture for a single-user self-hosted app; refresh tokens add a
  second store and rotation logic for little gain here.
- **Rate limiting on login.** Cloudflare's free WAF can rate-limit the route at
  the edge, which is a better place for it than application code that costs D1
  writes.
