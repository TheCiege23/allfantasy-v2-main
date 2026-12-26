import { NextRequest, NextResponse } from 'next/server'

import { recordUsernameSubmitted } from '@/lib/analytics/recordUsernameSubmitted'
import { listReportLeagues } from '@/lib/league-report/report'
import { buildRateLimit429, consumeRateLimit, getClientIp } from '@/lib/rate-limit'
import { normalizeSleeperUsername } from '@/lib/sleeper-check/username'
import { withApiUsage } from '@/lib/telemetry/usage'

export const dynamic = 'force-dynamic'

/**
 * POST /api/league-health/leagues — the NFL leagues behind one Sleeper username, for `/league-health`.
 *
 * ⚠ UNAUTHENTICATED ON PURPOSE, SO EVERY GUARD HERE IS LOAD-BEARING: the same honeypot, minimum fill time
 * and per-visitor limits as `/api/sleeper-check`, all BEFORE any Sleeper read.
 *
 * The screen words every failure itself, in the reader's language, from `error`.
 */

const MIN_HUMAN_FILL_TIME_MS = 1200
const NO_STORE = { 'Cache-Control': 'no-store' }

const reject = (status: number, error: string) => NextResponse.json({ ok: false, error }, { status, headers: NO_STORE })

export const POST = withApiUsage({ endpoint: '/api/league-health/leagues', tool: 'LeagueHealthReport' })(
  async (request: NextRequest) => {
    const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>

    // A hidden field a person never fills in, and a form sent faster than a person can type.
    if (typeof body.website === 'string' && body.website.trim()) return reject(400, 'REJECTED')
    const renderedAt = body.form_rendered_at
    if (typeof renderedAt === 'number' && Number.isFinite(renderedAt)) {
      const elapsed = Date.now() - renderedAt
      if (elapsed >= 0 && elapsed < MIN_HUMAN_FILL_TIME_MS) return reject(400, 'REJECTED')
    }

    const username = normalizeSleeperUsername(body.username)
    if (!username) return reject(400, 'INVALID_USERNAME')

    const ip = getClientIp(request)
    const limits = [
      { action: 'list_ip', sleeperUsername: null, maxRequests: 12, windowMs: 10 * 60_000 },
      { action: 'list_user', sleeperUsername: username.toLowerCase(), maxRequests: 6, windowMs: 5 * 60_000 },
    ]
    for (const limit of limits) {
      const rl = consumeRateLimit({ scope: 'league_report', ip, includeIpInKey: true, ...limit })
      if (!rl.success) return NextResponse.json(buildRateLimit429({ rl }), { status: 429, headers: NO_STORE })
    }

    // Only a typed name, here or on the homepage: opening somebody's link is not submitting a username.
    if (body.typed === true) recordUsernameSubmitted(request, 'league_health')

    const result = await listReportLeagues(username)
    if (result.status === 'not_found') return reject(404, 'NOT_FOUND')
    if (result.status === 'unavailable') return reject(503, 'SLEEPER_UNAVAILABLE')
    return NextResponse.json({ ok: true, ...result }, { headers: NO_STORE })
  },
)
