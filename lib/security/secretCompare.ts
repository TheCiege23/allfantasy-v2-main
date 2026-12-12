import { createHash, timingSafeEqual } from "node:crypto"

/**
 * Compare a presented secret with the expected one in constant time (work order 2026-12-12 §7.6).
 *
 * Both sides are hashed first so `timingSafeEqual` always sees two 32-byte buffers: it throws on
 * unequal lengths, and an early length check would leak the secret's length. Empty values never
 * match, so an unset secret can never be "matched" by an empty header.
 *
 * ⚠ NODE ONLY. Middleware runs on the Edge runtime, which has no `node:crypto`; it uses
 * `constantTimeEqual` in lib/http/machineCredential.ts instead. Do not import this from middleware.
 */
export function secretsMatch(expected: string | null | undefined, presented: string | null | undefined): boolean {
  if (!expected || !presented) return false
  const a = createHash("sha256").update(expected, "utf8").digest()
  const b = createHash("sha256").update(presented, "utf8").digest()
  return timingSafeEqual(a, b)
}
