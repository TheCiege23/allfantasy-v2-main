import { cookieReader } from '@/lib/analytics/attributionCookies'
import { ACQUISITION } from '@/lib/analytics/eventNames'
import { recordFunnelEvent } from '@/lib/analytics/recordFunnelEvent'
import { classifyDevice } from '@/lib/observability/requestContext'

/**
 * One funnel step taken by a visitor who may have no account.
 *
 * Not awaited: these routes answer from Sleeper and must not wait on, or fail with, our database.
 */
function recordVisitorStep(request: Request, event: string, surface: string): void {
  const userAgent = request.headers.get('user-agent')
  if (classifyDevice(userAgent) === 'bot') return
  void recordFunnelEvent({
    event,
    userId: null,
    getCookie: cookieReader(request.headers.get('cookie')),
    userAgent,
    meta: { surface },
  })
}

/**
 * Counts one "typed a Sleeper username" from a public form, after that form's own bot checks and limits.
 * The username is deliberately not a parameter, so it cannot end up in an analytics row.
 */
export function recordUsernameSubmitted(request: Request, surface: 'check' | 'af_legacy' | 'league_health' | 'shared_report'): void {
  recordVisitorStep(request, ACQUISITION.USERNAME_SUBMITTED, surface)
}

/** Counts one League Health report shown. Which league it was is not recorded, for the same reason. */
export function recordReportViewed(request: Request): void {
  recordVisitorStep(request, ACQUISITION.REPORT_VIEWED, 'league_health')
}
