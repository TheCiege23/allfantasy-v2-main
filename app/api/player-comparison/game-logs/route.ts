import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireLeagueApiAccess } from '@/lib/api/require-league-access'
import { prisma } from '@/lib/prisma'
import { SUPPORTED_SPORTS } from '@/lib/sport-scope'
import { loadRecentGameLogs } from '@/lib/player-comparison-lab/recentGameLogs'
import { buildRateLimit429, consumeRateLimit, getClientIp } from '@/lib/rate-limit'

const inputSchema = z.object({
  sport: z.string().refine((value) => SUPPORTED_SPORTS.some((sport) => sport === value)),
  players: z.array(z.object({
    name: z.string().trim().min(1).max(120),
    team: z.string().max(100).nullish(),
    position: z.string().max(50).nullish(),
  })).min(2).max(6),
  leagueId: z.string().trim().min(1).max(100).nullish(),
  scoringFormat: z.enum(['ppr', 'half_ppr', 'non_ppr']).default('ppr'),
})

export async function POST(req: Request) {
  const rl = consumeRateLimit({
    scope: 'players', action: 'compare-game-logs', ip: getClientIp(req), includeIpInKey: true,
    maxRequests: 30, windowMs: 60_000,
  })
  if (!rl.success) return NextResponse.json(buildRateLimit429({ message: 'Please slow down and try again.', rl }), { status: 429 })
  const parsed = inputSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Invalid game log comparison' }, { status: 400 })
  const { leagueId, ...input } = parsed.data

  try {
    let league = null
    if (leagueId) {
      const gate = await requireLeagueApiAccess(leagueId)
      if (!gate.ok) return gate.response
      const candidate = await prisma.league.findUnique({
        where: { id: gate.leagueId },
        select: { sport: true, settings: true, name: true, leagueType: true, platform: true, platformLeagueId: true },
      })
      // Devy and Campus-to-Canton may compare a college player pool from a pro league link.
      if (candidate?.sport === input.sport) league = candidate
    }
    return NextResponse.json(await loadRecentGameLogs({ ...input, league }))
  } catch (error) {
    console.error('[player-comparison game logs]', error)
    return NextResponse.json({ error: 'Could not load game logs' }, { status: 500 })
  }
}
