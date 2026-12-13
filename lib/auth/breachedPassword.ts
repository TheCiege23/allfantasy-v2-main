/**
 * Has this password appeared in a known data breach? (Work order 2026-12-12 §7.7.)
 *
 * HOW. Have I Been Pwned's range API, k-anonymity: the password is SHA-1 hashed here and only the
 * first 5 hex characters of the hash are sent. The service answers with every suffix sharing that
 * prefix (padded, so the response size reveals nothing) and the match is made locally. The
 * password, its full hash and the user never leave the server.
 *
 * FAILS OPEN. A timeout, an error or a disabled check returns `false`: a third-party outage must
 * never stop someone setting a password. `BREACHED_PASSWORD_CHECK_DISABLED=true` turns it off.
 *
 * Not a data-API provider, so outside scripts/check-db-first-api-boundary.mjs by design: it is a
 * per-request security check whose answer cannot come from Postgres.
 */
import { createHash } from 'node:crypto'

const RANGE_URL = 'https://api.pwnedpasswords.com/range/'
const TIMEOUT_MS = 1500

export type BreachedPasswordFetch = (url: string, init: RequestInit) => Promise<Response>

/** True only when the password is positively found in the breach corpus. */
export async function isPasswordBreached(
  password: string,
  fetchImpl: BreachedPasswordFetch = fetch,
): Promise<boolean> {
  if (!password) return false
  if (process.env.BREACHED_PASSWORD_CHECK_DISABLED === 'true') return false
  const hash = createHash('sha1').update(password, 'utf8').digest('hex').toUpperCase()
  const prefix = hash.slice(0, 5)
  const suffix = hash.slice(5)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const res = await fetchImpl(RANGE_URL + prefix, {
      headers: { 'Add-Padding': 'true', 'User-Agent': 'AllFantasy-password-check' },
      signal: controller.signal,
      cache: 'no-store',
    })
    if (!res.ok) return false
    const body = await res.text()
    for (const line of body.split('\n')) {
      const [s, count] = line.trim().split(':')
      if (s === suffix && Number(count) > 0) return true
    }
    return false
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

export const BREACHED_PASSWORD_MESSAGE =
  'This password has appeared in a known data breach. Please choose a different one.'
