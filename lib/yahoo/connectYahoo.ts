/**
 * Links and words for connecting a Yahoo account, shared by every screen that offers it. Browser-safe.
 * The sign-in itself is `/api/auth/yahoo`.
 */

/** Starts Yahoo sign-in and comes back to `returnTo` with `yahoo_connected=1` or `yahoo_error` added. */
export function connectYahooHref(returnTo: string): string {
  return `/api/auth/yahoo?returnTo=${encodeURIComponent(returnTo)}`
}

/**
 * The paste screen, opened on this league. `provider` is not optional: without it `/import` opens on its
 * platform picker, where the paste panel is not on the page to read the league id.
 */
export function pasteYahooLeagueHref(yahooLeagueId: string): string {
  return `/import?provider=yahoo&yahooLeague=${encodeURIComponent(yahooLeagueId)}`
}

/**
 * Why a Yahoo sign-in came back without connecting, for the person who tried it. `code` and `description` are the
 * `yahoo_error` and `yahoo_error_desc` the callback puts on the page it returns to.
 *
 * Yahoo's own description is the useful half. "This application is not authorized to
 * perform this action" names the exact missing permission and is actionable in the
 * Yahoo console; `user_fetch_failed` is actionable by nobody. Prefer Yahoo's words,
 * and only fall back to our own when it gave none.
 */
export function describeYahooError(code: string, description?: string): string {
  const detail = description?.trim() ?? ''
  if (/application is not authorized/i.test(detail)) {
    return 'Yahoo sign-in worked, but Yahoo turned down AllFantasy’s request to read fantasy leagues. Nothing is wrong with your account, and this is ours to fix.'
  }
  if (detail) return detail
  switch (code) {
    case 'not_configured':
      return 'Yahoo is not configured on this deployment yet.'
    case 'invalid_state':
      return 'That Yahoo sign-in expired before it finished. Please try again.'
    case 'no_code':
      return 'Yahoo did not send back an authorisation code. Please try again.'
    case 'token_failed':
      return 'Yahoo would not exchange that sign-in for a token. Please try again.'
    case 'user_fetch_failed':
      return 'Yahoo signed you in, but would not share your fantasy account.'
    /*
     * ⚠ THE ONLY CODE HERE THE MANAGER CANNOT FIX, AND THE ONLY ONE WE RAISE OURSELVES.
     * Every other case above is Yahoo answering; this one is `/api/auth/yahoo` refusing to
     * start because the configured redirect_uri is not one Yahoo has registered. So it must
     * NOT say "please try again" — retrying is guaranteed to fail and the manager would keep
     * paying for the attempt. Say it is ours and that nothing on their side is wrong. The
     * operator gets the specific reason (which host was configured versus served) in the
     * server log, where the config detail belongs.
     */
    case 'redirect_uri_not_registered':
      return 'Yahoo sign-in is misconfigured on our side, so we stopped before sending you to Yahoo. Nothing is wrong with your account — we are on it.'
    default:
      return `Yahoo returned an error: ${code}`
  }
}
