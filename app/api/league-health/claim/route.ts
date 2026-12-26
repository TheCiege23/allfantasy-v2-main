import { NextRequest, NextResponse } from 'next/server'

import { recordUsernameSubmitted } from '@/lib/analytics/recordUsernameSubmitted'
import { normalizeSleeperLeagueId } from '@/lib/league-report/leagueId'
import { findLeagueMember } from '@/lib/league-report/report'
import { filledByRobot } from '@/lib/league-report/robotForm'
import { buildRateLimit429, consumeRateLimit, getClientIp } from '@/lib/rate-limit'
import { normalizeSleeperUsername } from '@/lib/sleeper-check/username'
import { withApiUsage } from '@/lib/telemetry/usage'

export const dynamic = 'force-dynamic'

/**
 * POST /api/league-health/claim — is this Sleeper username in the league whose shared report they opened?
 *
 * It claims nothing. A yes sends them to `/league-health/save`, where the import proves the team is theirs
 * to connect. No account, so the bot checks and limits come before any Sleeper read, as on the other two.
 */

const NO_STORE = { 'Cache-Control': 'no-store' }
const reject = (status: number, error: string) => NextResponse.json({ ok: false, error }, { status, headers: NO_STORE })

export const POST = withApiUsage({ endpoint: '/api/league-health/claim', tool: 'LeagueHealthReport' })(
  async (request: NextRequest) => {
    const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
    if (filledByRobot(body)) return reject(400, 'REJECTED')
    const leagueId = normalizeSleeperLeagueId(body.leagueId)
    if (!leagueId) return reject(400, 'INVALID_LEAGUE')
    const username = normalizeSleeperUsername(body.username)
    if (!username) return reject(400, 'INVALID_USERNAME')

    const rl = consumeRateLimit({
      scope: 'league_report',
      action: 'claim_ip',
      sleeperUsername: null,
      ip: getClientIp(request),
      includeIpInKey: true,
      maxRequests: 12,
      windowMs: 10 * 60_000,
    })
    if (!rl.success) return NextResponse.json(buildRateLimit429({ rl }), { status: 429, headers: NO_STORE })
    recordUsernameSubmitted(request, 'shared_report')

    const found = await findLeagueMember(leagueId, username)
    if (found.status === 'ok') return NextResponse.json({ ok: true, username: found.username }, { headers: NO_STORE })
    if (found.status === 'not_found') return reject(404, 'NOT_FOUND')
    if (found.status === 'not_in_league') return reject(404, 'NOT_IN_LEAGUE')
    return reject(503, 'SLEEPER_UNAVAILABLE')
  },
)
