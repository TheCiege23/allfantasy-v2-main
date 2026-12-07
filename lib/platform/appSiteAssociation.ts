/**
 * The apple-app-site-association document: which links on this site open the iOS app. PURE.
 *
 * Served at /.well-known/apple-app-site-association (next.config rewrite → app/api/ios/
 * app-site-association). Apple fetches it from the host named in the app's
 * `com.apple.developer.associated-domains` entitlement (ios-app/ios/App/App/App.entitlements):
 * `www.allfantasy.ai`, the site's canonical origin, which is the host every emailed link uses.
 * `allfantasy.ai` is redirected to www by Cloudflare, and Apple refuses a redirected association.
 *
 * Claim only email verification and individual Find a League team listings. Ordinary site links
 * continue to use the browser. The team link uses the same public preview in the app and on the web.
 *
 * `webcredentials` (2026-11-24) is a DIFFERENT claim and opens no links: it lets the app use this
 * site's passkeys (Face ID sign-in, lib/auth/passkeys.ts — rpID www.allfantasy.ai), so a passkey
 * made on the website signs in inside the app and the reverse. The app asks for it with
 * `webcredentials:www.allfantasy.ai` in its associated-domains entitlement (ios-testflight.yml,
 * `passkeys` input). Serving it to a build that does not ask is harmless.
 */

const IOS_APP_BUNDLE_ID = 'ai.allfantasy.app'

/** The paths that open the app. `*` matches any suffix, including the query string. */
export const IOS_APP_LINK_PATHS = ['/verify/email*', '/find-league/open-team/*'] as const

/** Apple Team IDs are 10 upper-case letters or digits. */
export function isAppleTeamId(v: string | null | undefined): v is string {
  return typeof v === 'string' && /^[A-Z0-9]{10}$/.test(v.trim())
}

export function appSiteAssociation(teamId: string) {
  const appId = `${teamId.trim()}.${IOS_APP_BUNDLE_ID}`
  return {
    webcredentials: { apps: [appId] },
    applinks: {
      details: [
        {
          appIDs: [appId],
          components: IOS_APP_LINK_PATHS.map((path) => ({
            '/': path,
            comment: path === '/verify/email*'
              ? 'Email verification links reopen the app that asked for them.'
              : 'An open team listing opens its public preview in the app.',
          })),
        },
      ],
    },
  }
}
