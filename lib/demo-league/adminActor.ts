import 'server-only'

import { getAppSessionAdminCandidate, type AdminUser } from '@/lib/adminAuth'

/**
 * WHO is acting on the demo admin screen.
 *
 * `requireAdmin()` answers "is this an administrator". It does not always say which ACCOUNT. An admin
 * session made by the shared admin password names nobody, and one made by the emailed sign-in link
 * names an email and no account id. Every demo write needs an account id, because the next check is
 * "does this person commission the league". On 2026-12-22 that refused two freezes on production while
 * the owner's account was signed in to the same browser the whole time, with a message ("not only the
 * admin password") that did not say what was missing. The only way through was to sign in to the
 * account and then enter the admin code a second time.
 *
 * So when the admin session names no account, the account signed in to this browser supplies the id,
 * but only an account that could be an administrator in its own right: an allowlisted handle, or an
 * allowlisted email the account has PROVEN (`getAppSessionAdminCandidate`). An ordinary account signed
 * in beside an admin session is refused, and so is no account at all, each with a message that says
 * which of the two it was.
 *
 * Nothing here grants admin access: that was decided before this runs. Nothing here weakens the
 * league check either: the caller still asks whether this account commissions the league.
 *
 * The email used for the demo's own allowlist (DEMO_LEAGUE_ADMIN_EMAILS) is the admin session's when
 * it has one, exactly as before, and the account's only when the admin session names no email.
 */
export type DemoAdminActor = { ok: true; id: string; email: string | undefined } | { ok: false; say: string }

export const NO_ACCOUNT_SIGNED_IN =
  'Your admin sign-in worked, but this browser is not signed in to an AllFantasy account. Sign in to your AllFantasy account, then try again.'
export const NOT_AN_ADMIN_ACCOUNT =
  'Your admin sign-in worked, but the AllFantasy account signed in to this browser is not an admin account. Sign in to your admin account, then try again.'

export async function resolveDemoAdminActor(admin: AdminUser | undefined): Promise<DemoAdminActor> {
  if (admin?.id) return { ok: true, id: admin.id, email: admin.email ?? undefined }

  // Any failure to read the account reads as "no account": refuse, never guess.
  const account = await getAppSessionAdminCandidate().catch(() => null)
  const accountId = account?.user?.id
  if (!account || !accountId) return { ok: false, say: NO_ACCOUNT_SIGNED_IN }
  if (account.status !== 'admin') return { ok: false, say: NOT_AN_ADMIN_ACCOUNT }
  return { ok: true, id: accountId, email: admin?.email ?? account.user?.email ?? undefined }
}
