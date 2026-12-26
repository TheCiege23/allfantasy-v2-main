/**
 * Pages that must not appear in search results: one person's league, account or a step inside a flow.
 *
 * The root layout declares `index: true`, so a page is searchable unless it opts out, and about 80
 * private pages never did (measured on production 2026-12-17: every Survivor and Zombie screen, the
 * wallet, messages, password reset, league invitations). `middleware.ts` sends `X-Robots-Tag: noindex`
 * for this list, which wins over the page's own tag and covers a screen added later.
 *
 * `__tests__/seo-private-pages.test.ts` fails when a new `[leagueId]` page is not covered here.
 * A page that should be found in search must never match (`/standings/[leagueId]` is public on purpose). robots.txt is not the tool for this: a
 * blocked page is never read, so a crawler cannot see that it asked not to be listed.
 */
const PRIVATE_SECTIONS = [
  // Accounts and sign-in steps. /login and /signup stay searchable.
  'admin', 'admin-login', 'auth', 'choose-username', 'forgot-password', 'logout', 'messages', 'onboarding',
  'reset-password', 'settings', 'verify', 'wallet', 'app-start', 'import-loading',
  // The signed-in app.
  'app', 'commissioner-hub', 'commissioner-os', 'core', 'createor', 'creator', 'dashboard', 'manager-hub', 'my-players',
  'waiver-wire',
  // One league, draft or bracket.
  'big-brother', 'brackets/leagues', 'draft', 'drafts', 'guilly', 'idp', 'league', 'leagues',
  'madness', 'survivor', 'survivor-guillotine', 'zombie', 'c2c', 'devy',
  // Invitations, receipts and dead ends.
  'blog/draft', 'brackets/join', 'donate/success', 'early-access', 'geo-blocked', 'invite', 'ios-app', 'join',
  'mock-draft/join', 'mock-draft/share', 'offline', 'paid-restricted', 'success', 'support/sign-in', 'support/success',
  'support/welcome', 'team-invitation', 'vpn-blocked',
]

/** Searchable themselves, private one level down: `/league-health` is a landing page, `/league-health/<id>` one league. */
const PRIVATE_BELOW = ['league-health']

export function isPrivatePage(pathname: string): boolean {
  const path = pathname.replace(/^\/+|\/+$/g, '').toLowerCase()
  return (
    PRIVATE_SECTIONS.some((section) => path === section || path.startsWith(`${section}/`)) ||
    PRIVATE_BELOW.some((section) => path.startsWith(`${section}/`))
  )
}
