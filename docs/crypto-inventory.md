# Cryptography inventory

Work order 2026-12-12, §7.9. This was measured, not recalled. It is a census of every cryptographic call in
`lib`, `app`, `server`, `components`, `scripts` and `middleware.ts`, with tests excluded, taken on 2026-12-12
at the tip of `fix/broken-jobs`. Re-run the census before relying on these counts. The grep is at the end of
this file.

## What is used, and for what

| primitive | sites | used for | verdict |
|---|---:|---|---|
| bcrypt, cost 12 | 7 hash calls (11 files incl. seeds) | user passwords: register, login, reset, change, admin bootstrap, support guest | ✅ cost 12 is current guidance. Cost 6 only when `isE2ERequest`, which also needs `NODE_ENV !== "production"` or `ALLOW_E2E_SEED=1`, neither set in production |
| SHA-256 of a CSPRNG key | `lib/domain/apiKeys.ts` | Commissioner OS API keys | ✅ deliberate and documented in the file: a 256-bit random key has nothing to guess, so a slow KDF adds only CPU cost |
| HMAC-SHA256 | 27 calls, 18 files | signed tokens: Chimmy action tokens, trade-proposal evidence, paid-tool quotes, CFP invites, marketing/early-access unsubscribe links, push trade cards, admin session, webhooks (Resend, LeagueSafe inbound, outbound domain webhooks) | ✅ |
| HMAC-SHA1 | `lib/security/totp.ts` | TOTP codes | ✅ RFC 6238 default; authenticator apps expect it |
| `timingSafeEqual` | 24 files | every signature and shared-secret check above; `lib/security/secretCompare.ts` (`secretsMatch`) for cron/GraphQL/opponent-API secrets since §7.6 | ✅ Edge middleware uses `constantTimeEqual` in `lib/http/machineCredential.ts` (no `node:crypto` there) |
| AES-256-GCM | `lib/league-auth-crypto.ts`, `lib/google-play/billingConfig.ts` | stored league-platform credentials (Yahoo, ESPN, Discord, Drive OAuth, X publishing); Google Play receipts | ✅ authenticated mode with a random IV each time. See finding 3 on key derivation |
| PBKDF2-SHA256, 10,000 iterations | `lib/league-privacy/LeaguePrivacyResolver.ts`, `lib/league-invite/InviteValidationResolver.ts` | private-league join passwords | ⚠ finding 2 |
| JWT via `jose` | 5 files | HS256 guest-session token; ES256 developer/service tokens for App Store sales, Apple Music, Google Sheets/Drive reports | ✅ |
| WebCrypto (`crypto.subtle`) | 5 files | Apple/Google native sign-in, Chimmy request signing, internal hop, paid-tool client | ✅ |
| `randomBytes` / `randomUUID` / `getRandomValues` | 34 / 213 / 6 | ids, nonces, IVs, tokens | ✅ |
| `Math.random` for a code that grants access | 2 → **0** | league join codes; World Cup challenge invite codes | ✅ **fixed in this change** (finding 1) |
| SHA-1 / MD5 as plain hashes | 13 / 1 | cache keys, fingerprints, dedupe keys, and matching API-Sports' placeholder image by its MD5 | ✅ not a security use. One exception, finding 4 |

## Findings

1. **Fixed: access codes came from `Math.random`.** League join codes (`uniqueJoinCode` in
   `lib/league-creation/canonical/createCanonicalLeagueInTransaction.ts`) and World Cup challenge invite codes
   (`regenerate_invite` in `app/api/brackets/world-cup/[[...path]]/route.ts`) admit whoever holds them. V8's
   `Math.random` is not a CSPRNG, and its state can be recovered from a few outputs. Both now use
   `crypto.randomInt`. The code length and alphabet are unchanged, so existing codes keep working.
2. **Not changed: league passwords use PBKDF2 at 10,000 iterations.** That is about 60× below OWASP's 600,000
   for PBKDF2-SHA256. The salt falls back to a constant (`'league-privacy-salt'`, plus the league id) when
   `LEAGUE_PASSWORD_SALT` is unset. Raising the count changes every stored hash, so it needs a
   rehash-on-successful-join path rather than a constant edit. The real exposure is limited: these are
   join passwords for private leagues, not account passwords. **Your call.**
3. **Not changed: the league-credential key is derived with scrypt and a constant salt.**
   `scryptSync(LEAGUE_AUTH_ENCRYPTION_KEY, 'league-auth-salt', 32)` runs on every encrypt and decrypt. A
   constant salt is acceptable here because the input is a high-entropy secret, not a password. The cost is
   CPU, since the key is re-derived on each call. A rotation story (key id in the ciphertext) is missing.
   Worth doing before any key rotation, not urgent.
4. **Not changed: the Cloudinary upload signature is SHA-1** (`lib/world-cup/worldCupChatImageUpload.ts:54`,
   `sha1(payload + apiSecret)`). This is Cloudinary's legacy signing scheme. Cloudinary accepts SHA-256 when
   `signature_algorithm=sha256` is configured on the account, so this changes together with an account
   setting, which is your call.

## Not in scope here

- NextAuth session cookies and CSRF tokens: library-managed.
- Stripe webhook verification: done by the Stripe SDK (`constructEvent`). It does not appear in this census.
- TLS: terminated by Railway and Cloudflare.

## The census, to re-run

```bash
git grep -nE "createHash\(|createHmac\(|timingSafeEqual|randomBytes\(|randomUUID\(|createCipheriv|createDecipheriv|scrypt|pbkdf2|bcrypt|argon2|from 'jose'|crypto\.subtle|getRandomValues" \
  -- lib app server middleware.ts scripts components | grep -v "__tests__\|\.test\.\|\.spec\."
git grep -nE "Math\.random\(\)" -- lib app | grep -iE "token|code|invite|secret|password|otp|nonce|key"
```
