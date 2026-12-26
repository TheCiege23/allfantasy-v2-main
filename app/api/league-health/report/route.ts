import { NextRequest, NextResponse } from 'next/server'

import { recordReportViewed } from '@/lib/analytics/recordUsernameSubmitted'
import { normalizeSleeperLeagueId } from '@/lib/league-report/leagueId'
import { buildLeagueReport } from '@/lib/league-report/report'
import { buildRateLimit429, consumeRateLimit, getClientIp } from '@/lib/rate-limit'
import { withApiUsage } from '@/lib/telemetry/usage'

export const dynamic = 'force-dynamic'

/**
 * POST /api/league-health/report — one Sleeper league's public League Health report.
 *
 * No account, so the visitor's limit comes before any read; `buildLeagueReport` caps how many cold
 * reports this server builds in a minute. The report carries counts only, never a manager's name.
 */

const NO_STORE = { 'Cache-Control': 'no-store' }

const reject = (status: number, error: string, extra: Record<string, string> = {}) =>
  NextResponse.json({ ok: false, error, ...extra }, { status, headers: NO_STORE })

export const POST = withApiUsage({ endpoint: '/api/league-health/report', tool: 'LeagueHealthReport' })(
  async (request: NextRequest) => {
    const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
    const leagueId = normalizeSleeperLeagueId(body.leagueId)
    if (!leagueId) return reject(400, 'INVALID_LEAGUE')

    // Enough to go through a commissioner's own leagues one after another; not enough to crawl.
    const rl = consumeRateLimit({
      scope: 'league_report',
      action: 'report_ip',
      sleeperUsername: null,
      ip: getClientIp(request),
      includeIpInKey: true,
      maxRequests: 40,
      windowMs: 10 * 60_000,
    })
    if (!rl.success) return NextResponse.json(buildRateLimit429({ rl }), { status: 429, headers: NO_STORE })

    const result = await buildLeagueReport(leagueId)
    switch (result.status) {
      case 'ok':
        recordReportViewed(request)
        return NextResponse.json({ ok: true, report: result.report }, { headers: NO_STORE })
      case 'not_found':
        return reject(404, 'NOT_FOUND')
      case 'no_season':
        return reject(422, 'NO_SEASON', { leagueName: result.leagueName })
      case 'not_nfl':
        return reject(422, 'NOT_NFL', { leagueName: result.leagueName })
      case 'busy':
        return reject(503, 'BUSY')
      default:
        return reject(503, 'SLEEPER_UNAVAILABLE')
    }
  },
)
