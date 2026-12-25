import { cookieReader } from '@/lib/analytics/attributionCookies'
import { ACQUISITION } from '@/lib/analytics/eventNames'
import { recordFunnelEvent } from '@/lib/analytics/recordFunnelEvent'
import { classifyDevice } from '@/lib/observability/requestContext'

/**
 * Counts one "typed a Sleeper username" from a public form, after that form's own bot checks and limits.
 *
 * Not awaited: these forms answer from Sleeper and must not wait on, or fail with, our database. The
 * username is deliberately not a parameter, so it cannot end up in an analytics row.
 */
export function recordUsernameSubmitted(request: Request, surface: 'check' | 'af_legacy'): void {
  const userAgent = request.headers.get('user-agent')
  if (classifyDevice(userAgent) === 'bot') return
  void recordFunnelEvent({
    event: ACQUISITION.USERNAME_SUBMITTED,
    userId: null,
    getCookie: cookieReader(request.headers.get('cookie')),
    userAgent,
    meta: { surface },
  })
}
